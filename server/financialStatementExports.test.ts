import { describe, expect, it } from "vitest";
import type { FinancialStatement } from "../shared/financialStatement";
import {
  buildFinancialStatementHtml,
  FinancialStatementExportError,
  financialStatementExportErrorMessage,
  financialStatementPdfPageCount,
  formatStatementCurrency,
  formatStatementPaymentMethod,
  formatStatementStatus,
  statementCurrencyLabel,
  statementDirectionLabel,
} from "../client/src/utils/financialStatementExports";

function statement(overrides: Partial<FinancialStatement> = {}): FinancialStatement {
  return {
    kind: "debt",
    id: "debt-safe-1",
    title: "كشف حساب دين لنا",
    storeName: "ميلون <script>alert('store')</script>",
    storePhone: "0770-000-0000",
    storeAddress: "بغداد",
    partyName: "عميل <img src=x onerror=alert(1)>",
    partyPhone: "0770-000-0001",
    description: "وصف <b>غير موثوق</b>",
    direction: "receivable",
    currency: "IQD",
    status: "active",
    issuedAt: "2026-10-22T09:00:00.000Z",
    period: { dateFrom: "2026-10-01", dateTo: "2026-10-31" },
    openingBalance: 100_000,
    periodIncreases: 25_000,
    periodDecreases: 10_000,
    closingBalance: 115_000,
    currentBalance: 91_000,
    registeredTotal: 125_000,
    registeredPaid: 34_000,
    warnings: ["تنبيه <svg/onload=alert(1)>"] ,
    rows: [{
      id: "row-1",
      date: "2026-10-03",
      description: "قيد <iframe src=javascript:alert(1)>",
      reference: "REF-<unsafe>",
      increase: 25_000,
      decrease: 0,
      balance: 125_000,
      paymentMethod: "cash",
      notes: "ملاحظة <img src=x onerror=alert(1)>",
    }],
    schedule: null,
    ...overrides,
  };
}

describe("financial statement exports", () => {
  it("does not use platform identity as merchant fallback and keeps an external owner's same-basename logo", () => {
    const plain = buildFinancialStatementHtml(statement({ storeName: "Owner Shop" }));
    expect(plain).not.toMatch(/<img\b|<b>MILON<\/b>/);
    expect(plain).toContain("Owner Shop");
    expect(plain).toContain("Powered by X-Milon");
    const owner = "https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png";
    expect(buildFinancialStatementHtml(statement(), "", owner)).toContain(`src="${owner}"`);
  });
  it("escapes every untrusted text field in the printable document", () => {
    const html = buildFinancialStatementHtml(statement());

    expect(html).not.toContain("<script>alert('store')</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("<iframe src=javascript:alert(1)>");
    expect(html).toContain("&lt;script&gt;alert(&#039;store&#039;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;iframe src=javascript:alert(1)&gt;");
    expect(html).toContain("&lt;svg/onload=alert(1)&gt;");
  });

  it("keeps IQD and USD labels and Latin-number direction explicit", () => {
    expect(formatStatementCurrency(12_345, "IQD")).toBe("12,345 IQD");
    expect(formatStatementCurrency(12.5, "USD")).toBe("$12.50");
    expect(statementCurrencyLabel("IQD")).toBe("دينار عراقي (IQD)");
    expect(statementCurrencyLabel("USD")).toBe("دولار أمريكي (USD)");
    expect(statementDirectionLabel("receivable")).toContain("لنا");
    expect(statementDirectionLabel("payable")).toContain("علينا");
    expect(formatStatementStatus("active")).toBe("نشط");
    expect(formatStatementPaymentMethod("transfer")).toBe("تحويل");

    const html = buildFinancialStatementHtml(statement({ currency: "USD", openingBalance: 12.5 }));
    expect(html).toContain("$12.50");
    expect(html).toContain("direction:ltr");
  });

  it("prints the transparent opening-balance formula and separates period closing from current balance", () => {
    const html = buildFinancialStatementHtml(statement());

    expect(html).toContain("رصيد أول الفترة");
    expect(html).toContain("زيادات الفترة");
    expect(html).toContain("تخفيضات الفترة");
    expect(html).toContain("رصيد إقفال الفترة");
    expect(html).toContain("100,000 IQD");
    expect(html).toContain("115,000 IQD");
    expect(html).toContain("الرصيد الحالي");
    expect(html).toContain("91,000 IQD");
    expect(html).toContain("لا يساوي بالضرورة رصيد إقفال الفترة");
  });

  it("splits many and long ledger rows into independently headed A4 pages", () => {
    const rows = Array.from({ length: 75 }, (_, index) => ({
      id: `row-${index}`,
      date: "2026-10-10",
      description: `حركة ${index} ${"تفصيل ".repeat(20)}`,
      reference: `REF-${index}`,
      increase: index % 2 ? 0 : 1_000,
      decrease: index % 2 ? 1_000 : 0,
      balance: 100_000 + index,
      paymentMethod: "transfer",
      notes: `${"ملاحظة طويلة ".repeat(80)}${index}`,
    }));
    const subject = statement({ rows });
    const html = buildFinancialStatementHtml(subject);
    const pages = html.match(/class="page(?:\s|")/g) || [];

    expect(financialStatementPdfPageCount(subject)).toBeGreaterThan(4);
    expect(pages.length).toBe(financialStatementPdfPageCount(subject));
    expect((html.match(/سجل الحركات/g) || []).length).toBeGreaterThan(3);
    expect(html).toContain("تكملة الملاحظات");
    expect(html).toContain("الصفحة:");
    expect(html).toContain("صفحة <span class=\"ltr\">");
  });

  it("flows long overview text into an escaped appendix and labels partial periods explicitly", () => {
    const unsafeDescription = `${"بيان طويل جداً ".repeat(180)}<img src=x onerror=alert(1)>`;
    const unsafeWarning = `${"تنبيه طويل جداً ".repeat(180)}<svg/onload=alert(1)>`;
    const subject = statement({
      description: unsafeDescription,
      warnings: [unsafeWarning, unsafeWarning],
      period: { dateFrom: "2026-10-01", dateTo: null },
    });
    const html = buildFinancialStatementHtml(subject);
    const pages = html.match(/class="page(?:\s|")/g) || [];

    expect(financialStatementPdfPageCount(subject)).toBeGreaterThan(2);
    expect(pages.length).toBe(financialStatementPdfPageCount(subject));
    expect(html).toContain("ملحق البيان والتنبيهات");
    expect(html).toContain("من <span class=\"ltr\">01/10/2026</span>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("<svg/onload=alert(1)>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;svg/onload=alert(1)&gt;");

    expect(buildFinancialStatementHtml(statement({ period: { dateFrom: null, dateTo: "2026-10-31" } })))
      .toContain("حتى <span class=\"ltr\">31/10/2026</span>");
    expect(buildFinancialStatementHtml(statement({ period: { dateFrom: null, dateTo: null } })))
      .toContain("كل الفترة");
  });

  it("renders continuation prose without repeating ledger amounts or currency suffixes", () => {
    const subject = statement({
      currency: "USD",
      openingBalance: 1,
      periodIncreases: 2,
      periodDecreases: 3,
      closingBalance: 4,
      currentBalance: 5,
      registeredTotal: 6,
      registeredPaid: 7,
      rows: [{
        id: "long-usd-row",
        date: "2026-10-11",
        description: "تفاصيل ".repeat(140),
        reference: "LONG-USD",
        paymentMethod: "transfer",
        increase: 123.45,
        decrease: 0,
        balance: 9876.54,
        notes: "ملاحظات مطولة ".repeat(160),
      }],
    });
    const html = buildFinancialStatementHtml(subject);

    expect(financialStatementPdfPageCount(subject)).toBeGreaterThan(2);
    expect((html.match(/123\.45/g) || []).length).toBe(1);
    expect((html.match(/9,876\.54/g) || []).length).toBe(1);
    expect(html).not.toContain("$123.45");
    expect(html).toContain("تكملة البيان");
    expect(html).toContain("تكملة الملاحظات");
    expect(html).toContain("زيادة<br/><small>USD</small>");
  });

  it("returns purposeful errors for popup blocking, logo loading, and unavailable export environments", () => {
    expect(financialStatementExportErrorMessage(new FinancialStatementExportError("FINANCIAL_STATEMENT_PRINT_POPUP_BLOCKED"))).toContain("النوافذ المنبثقة");
    expect(financialStatementExportErrorMessage(new FinancialStatementExportError("FINANCIAL_STATEMENT_LOGO_UNAVAILABLE"))).toContain("شعار المتجر");
    expect(financialStatementExportErrorMessage(new FinancialStatementExportError("FINANCIAL_STATEMENT_EXPORT_UNAVAILABLE"))).toContain("تعذر إنشاء كشف الحساب");
  });
});
