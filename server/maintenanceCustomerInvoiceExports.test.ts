import { describe, expect, it } from "vitest";
import type {
  MaintenanceCustomerAccountInvoiceInput,
  MaintenanceCustomerAccountInvoiceOutput,
} from "../shared/maintenanceCustomerAccount";
import {
  MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES,
  MaintenanceCustomerInvoiceExportError,
  buildMaintenanceCustomerInvoiceHtml,
  collectMaintenanceCustomerInvoicePages,
} from "../client/src/utils/maintenanceCustomerInvoiceExports";

type MaintenanceCustomerAccountInvoiceLine =
  MaintenanceCustomerAccountInvoiceOutput["lines"][number];

const REVISION = "a".repeat(64);

const settings = {
  storeNameArabic: "متجر الشعار المخصص",
  storeNameEnglish: "Custom Shop",
  businessName: "اسم العمل الحقيقي",
  tagline: "",
  address: "",
  phone: "",
  email: "",
  website: "",
  logoUrl: "https://cdn.example.test/custom-logo.png",
  storeNumber: "",
};

function line(
  index: number,
  overrides: Partial<MaintenanceCustomerAccountInvoiceLine> = {}
): MaintenanceCustomerAccountInvoiceLine {
  return {
    maintenanceId: `repair-${index}`,
    deviceModel: `هاتف اختبار طويل ${index}`,
    receivedDate: "2026-10-20",
    deliveredAt: null,
    status: "delivered",
    totalIqd: 125_000 + index,
    paidIqd: 25_000 + index,
    remainingIqd: 100_000,
    amountState: "exact",
    review: { required: false, reasons: [] },
    ...overrides,
  };
}

function output(
  overrides: Partial<MaintenanceCustomerAccountInvoiceOutput> = {}
): MaintenanceCustomerAccountInvoiceOutput {
  return {
    documentKind: "maintenance_customer_account_statement",
    reference: "MCA-REF-20261028",
    issuedAt: "2026-10-28T10:30:00.000Z",
    customerKey: { kind: "phone", normalizedPhone: "9647700000000" },
    customerName: "زبون اختبار",
    customerPhone: "07700000000",
    currency: "IQD",
    lines: [line(1)],
    nextLineCursor: null,
    linesComplete: true,
    snapshotRevision: REVISION,
    totals: {
      currency: "IQD",
      deviceCount: 1,
      readyToSettleDeviceCount: 0,
      deliveredCreditDeviceCount: 0,
      settledDeviceCount: 1,
      reviewDeviceCount: 0,
      serviceTotalIqd: 125_001,
      statementPaidIqd: 25_001,
      statementRemainingIqd: 100_000,
      settledIqd: 125_001,
      readyToSettleIqd: 0,
      creditChargedIqd: 0,
      creditPaidAllocatedIqd: 0,
      creditRemainingExactIqd: 0,
      creditRemainingGroupAggregateIqd: null,
      allRemainingCollectibleIqd: 0,
      unconfirmedIqd: 0,
    },
    currentReceipt: null,
    review: { required: false, reasons: [] },
    ...overrides,
  };
}

function expectExportError(
  code: MaintenanceCustomerInvoiceExportError["code"]
) {
  return (error: unknown) =>
    error instanceof MaintenanceCustomerInvoiceExportError &&
    error.code === code;
}

describe("maintenance customer invoice exports", () => {
  it("collects every snapshot-consistent page, preserves first group totals, and sends the later snapshot revision", async () => {
    const first = output({
      lines: [line(1), line(2)],
      nextLineCursor: "cursor-2",
      linesComplete: false,
      totals: { ...output().totals, deviceCount: 3 },
    });
    const second = output({
      lines: [line(3)],
      nextLineCursor: null,
      linesComplete: true,
      totals: first.totals,
    });
    const calls: MaintenanceCustomerAccountInvoiceInput[] = [];
    const fetchPage = async (
      input: MaintenanceCustomerAccountInvoiceInput
    ): Promise<MaintenanceCustomerAccountInvoiceOutput> => {
      calls.push(input);
      return input.lineCursor ? second : first;
    };

    const collected = await collectMaintenanceCustomerInvoicePages(fetchPage, {
      customerKey: first.customerKey,
      receiptId: "receipt-1",
      lineLimit: 100,
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      lineCursor: "cursor-2",
      snapshotRevision: REVISION,
      receiptId: "receipt-1",
      lineLimit: 100,
    });
    expect(collected.lines.map(entry => entry.maintenanceId)).toEqual([
      "repair-1",
      "repair-2",
      "repair-3",
    ]);
    expect(collected.linesComplete).toBe(true);
    expect(collected.nextLineCursor).toBeNull();
    expect(collected.totals).toEqual(first.totals);
  });

  it("rejects source changes, foreign references, page-total changes, and cursor loops instead of exporting a mixed projection", async () => {
    const first = output({
      lines: [line(1)],
      nextLineCursor: "loop",
      linesComplete: false,
    });
    await expect(
      collectMaintenanceCustomerInvoicePages(async () => first, {
        customerKey: first.customerKey,
      })
    ).rejects.toSatisfy(
      expectExportError("MAINTENANCE_CUSTOMER_INVOICE_CURSOR_LOOP")
    );

    const changedReference = output({
      lines: [line(2)],
      reference: "MCA-FOREIGN",
      nextLineCursor: null,
      linesComplete: true,
    });
    await expect(
      collectMaintenanceCustomerInvoicePages(
        async input => (input.lineCursor ? changedReference : first),
        { customerKey: first.customerKey }
      )
    ).rejects.toSatisfy(
      expectExportError("MAINTENANCE_CUSTOMER_INVOICE_SOURCE_CHANGED")
    );

    const changedTotals = output({
      lines: [line(2)],
      totals: { ...first.totals, serviceTotalIqd: 999_999 },
      nextLineCursor: null,
      linesComplete: true,
    });
    await expect(
      collectMaintenanceCustomerInvoicePages(
        async input => (input.lineCursor ? changedTotals : first),
        { customerKey: first.customerKey }
      )
    ).rejects.toSatisfy(
      expectExportError("MAINTENANCE_CUSTOMER_INVOICE_SOURCE_CHANGED")
    );
  });

  it("rejects incomplete statements before print/PDF HTML is built", () => {
    expect(() =>
      buildMaintenanceCustomerInvoiceHtml(
        output({ linesComplete: false, nextLineCursor: "next" }),
        settings
      )
    ).toThrowError(MaintenanceCustomerInvoiceExportError);
    try {
      buildMaintenanceCustomerInvoiceHtml(
        output({ linesComplete: false, nextLineCursor: "next" }),
        settings
      );
    } catch (error) {
      expect(error).toSatisfy(
        expectExportError("MAINTENANCE_CUSTOMER_INVOICE_INCOMPLETE")
      );
    }
    expect(() =>
      buildMaintenanceCustomerInvoiceHtml(
        output({ linesComplete: true, nextLineCursor: "wrong" }),
        settings
      )
    ).toThrowError(MaintenanceCustomerInvoiceExportError);
  });

  it("renders long rows across multiple A4 pages, retains source totals, and does not manufacture null amounts as zero", () => {
    const lines = Array.from({ length: 72 }, (_, index) =>
      line(index + 1, {
        deviceModel: `جهاز طويل جداً ${index + 1} ${"ووصف طويل ".repeat(20)}`,
      })
    );
    const source = output({
      lines: [
        ...lines,
        line(99, {
          deviceModel: "جهاز بمبلغ غير مؤكد",
          totalIqd: null,
          paidIqd: null,
          remainingIqd: null,
          amountState: "needs_review",
          review: {
            required: true,
            reasons: ["invoice_amounts_not_confirmed"],
          },
        }),
      ],
      totals: {
        ...output().totals,
        deviceCount: 73,
        serviceTotalIqd: 9_999_999,
        statementPaidIqd: null,
        statementRemainingIqd: null,
        settledIqd: null,
        allRemainingCollectibleIqd: null,
        unconfirmedIqd: null,
      },
    });

    const html = buildMaintenanceCustomerInvoiceHtml(source, settings);
    const pages = html.match(/<section class="page">/g) ?? [];

    expect(pages.length).toBeGreaterThan(3);
    expect(html).toContain("9,999,999 IQD");
    expect(html).toContain("غير مؤكد — يحتاج مراجعة");
    expect(html).not.toContain("undefined IQD");
    expect(html).toContain("20/10/2026");
    expect(html).toContain("بتوقيت بغداد");
    expect(html).toContain("td.amount{display:table-cell}");
    expect(html).toContain("color:#111!important");
  });

  it("escapes all server text, uses actual business identity, and rejects raw external logo URLs from the print document", () => {
    const source = output({
      reference: "MCA-<script>alert(1)</script>",
      customerName: "<img src=x onerror=alert(1)>",
      lines: [line(1, { deviceModel: "<svg/onload=alert(1)>" })],
    });
    const html = buildMaintenanceCustomerInvoiceHtml(
      source,
      settings,
      "https://cdn.example.test/not-prepared.png"
    );

    expect(html).toContain("اسم العمل الحقيقي");
    expect(html).not.toContain("https://cdn.example.test/not-prepared.png");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("<svg/onload=alert(1)>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;svg/onload=alert(1)&gt;");
    expect(html).not.toContain("تكلفة قطع الغيار");
    expect(html).not.toContain("أجرة العمل");
    expect(html).not.toContain("مقابل الخدمة");
  });

  it("retains selected invoice membership on every page and uses full paid/remaining source totals", async () => {
    const totals = {
      ...output().totals,
      deviceCount: 2,
      serviceTotalIqd: 100_000,
      statementPaidIqd: 30_000,
      statementRemainingIqd: 70_000,
      settledIqd: 10_000,
      creditPaidAllocatedIqd: 20_000,
    };
    const first = output({
      lines: [line(1)],
      totals,
      nextLineCursor: "selected-next",
      linesComplete: false,
    });
    const second = output({
      lines: [line(2)],
      totals,
      issuedAt: "2026-10-28T10:30:01.000Z",
    });
    const calls: MaintenanceCustomerAccountInvoiceInput[] = [];
    const invoice = await collectMaintenanceCustomerInvoicePages(
      async input => {
        calls.push(input);
        return input.lineCursor ? second : first;
      },
      {
        customerKey: first.customerKey,
        maintenanceIds: ["repair-1", "repair-2"],
        lineLimit: 1,
      }
    );
    expect(calls[1].maintenanceIds).toEqual(["repair-1", "repair-2"]);
    expect(invoice.issuedAt).toBe(first.issuedAt);
    const html = buildMaintenanceCustomerInvoiceHtml(invoice, settings);
    expect(html).toContain('>المدفوع</span><b class="amount">30,000 IQD');
    expect(html).toContain('>المتبقي</span><b class="amount">70,000 IQD');
    expect(html).not.toContain("المسدّد نقداً/بطاقة المؤكد");
  });

  it("enforces a 10,000-line collector cap before an oversized statement can render", async () => {
    const many = Array.from(
      { length: MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES + 1 },
      (_, index) => line(index + 1)
    );
    await expect(
      collectMaintenanceCustomerInvoicePages(
        async () => output({ lines: many }),
        { customerKey: output().customerKey }
      )
    ).rejects.toSatisfy(
      expectExportError("MAINTENANCE_CUSTOMER_INVOICE_LINE_LIMIT")
    );
  });
});
