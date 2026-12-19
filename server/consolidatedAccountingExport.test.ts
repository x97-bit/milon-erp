import { describe, expect, it } from "vitest";
import { accountingRouter } from "./accountingRouter";
import { readFileSync } from "node:fs";
import { assembleConsolidatedAccountingExport, type ConsolidatedAccountingExport } from "./accountingExport";
import {
  buildConsolidatedAccountingPdfHtml,
  buildConsolidatedAccountingWorkbook,
  consolidatedAccountingFilename,
  getAccountingExportDateRange,
  hasConsolidatedAccountingActivity,
  validateAccountingExportDateRange,
} from "@/utils/accountingReportExports";

function fixture(): ConsolidatedAccountingExport {
  return {
    generatedAt: "2026-09-06T12:30:00.000Z",
    store: { id: "store-a", name: "متجر ميلون" },
    period: { startDate: "2026-09-01", endDate: "2026-09-30" },
    report: {
      revenue: { phoneSales: 500_000, phoneSalesUSD: 120, accessories: 100_000, externalMaintenance: 50_000, returns: 25_000, total: 625_000 },
      costs: { phonePurchase: 300_000, accessories: 40_000, externalMaintenance: 10_000, expenses: 75_000, total: 425_000 },
      profit: { gross: 275_000, net: 200_000, margin: "32.0" },
      counts: { phoneSales: 5, accessories: 8, externalMaintenance: 2, returns: 1 },
      expensesByCategory: [{ category: "rent", totalDinar: "75000", count: 1 }],
      dailySales: [{ date: "2026-09-03", revenue: 125_000, count: 2 }],
    },
    cashFlow: {
      inflows: [{ type: "maintenance_collection", total: 400_000, count: 4 }],
      outflows: [{ type: "expense", total: 75_000, count: 1 }],
      totalIn: 400_000,
      totalOut: 75_000,
      netFlow: 325_000,
      source: "direct",
    },
    receivables: {
      debts: { items: [], total: 30_000 },
      installments: { items: [], total: 20_000 },
      delivery: { items: [], total: 10_000 },
      aging: { current: 20_000, overdue_1_30: 40_000, overdue_31_60: 0, overdue_61_90: 0, overdue_90_plus: 0, undated: 0 },
      collectionPriority: [],
      grandTotal: 60_000,
    },
    reconciliation: {
      status: "closed",
      periods: [{ id: "period-a", status: "closed", periodStart: "2026-09-01", periodEnd: "2026-09-30", closingNotes: "تسوية شهرية", closedAt: "2026-10-01T08:00:00.000Z", reopenedAt: null }],
    },
  };
}

describe("consolidated accounting export", () => {
  it("uses the cash-register report basis instead of rebuilding cash collections from receivable tables", () => {
    const routerSource = readFileSync(new URL("./accountingRouter.ts", import.meta.url), "utf8");
    const cashFlow = routerSource.slice(routerSource.indexOf("cashFlow:"), routerSource.indexOf("receivables:"));
    expect(cashFlow).toContain("schema.cashRegisterTransactions");
    expect(cashFlow).toContain("eq(schema.cashRegisterTransactions.storeId, storeId)");
    expect(cashFlow).toContain('source: "direct" as const');
    expect(cashFlow).not.toContain("debtPayments");
    expect(cashFlow).not.toContain("installmentPayments");
  });

  it("derives reproducible quick ranges and validates custom boundaries", () => {
    const referenceDate = new Date("2026-09-06T12:00:00.000Z");
    expect(getAccountingExportDateRange("today", referenceDate)).toEqual({ startDate: "2026-09-06", endDate: "2026-09-06" });
    expect(getAccountingExportDateRange("week", referenceDate)).toEqual({ startDate: "2026-08-31", endDate: "2026-09-06" });
    expect(getAccountingExportDateRange("month", referenceDate)).toEqual({ startDate: "2026-09-01", endDate: "2026-09-06" });
    expect(getAccountingExportDateRange("year", referenceDate)).toEqual({ startDate: "2026-01-01", endDate: "2026-09-06" });
    expect(validateAccountingExportDateRange("2026-07-01", "2026-07-31")).toBeNull();
    expect(validateAccountingExportDateRange("", "2026-07-31")).toContain("حدد تاريخ");
    expect(validateAccountingExportDateRange("2026-08-05", "2026-08-01")).toContain("تاريخ النهاية");
  });

  it("rejects caller-supplied store scope and reversed dates before report database work", async () => {
    // root bypasses the live subscription lookup: these validation-only cases have no database fixture.
    const caller = accountingRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "root-a", storeId: "store-a", role: "root", name: "مدير النظام" } });
    await expect(caller.reports.consolidated({ startDate: "2026-09-01", endDate: "2026-09-30", storeId: "store-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.reports.consolidated({ startDate: "2026-10-01", endDate: "2026-09-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("passes through server report totals and adds only the reconciliation status", () => {
    const source = fixture();
    const output = assembleConsolidatedAccountingExport({
      generatedAt: source.generatedAt,
      store: source.store,
      startDate: source.period.startDate,
      endDate: source.period.endDate,
      report: source.report,
      cashFlowReport: source.cashFlow,
      receivablesReport: source.receivables,
      accountingPeriods: [{ id: "period-a", status: "closed", periodStart: "2026-09-01", periodEnd: "2026-09-30", closingNotes: "تسوية شهرية", closedAt: new Date("2026-10-01T08:00:00.000Z"), reopenedAt: null }],
    });

    expect(output.report).toBe(source.report);
    expect(output.cashFlow).toBe(source.cashFlow);
    expect(output.receivables).toBe(source.receivables);
    expect(output.report.profit.net).toBe(200_000);
    expect(output.reconciliation).toMatchObject({ status: "closed", periods: [{ id: "period-a", closedAt: "2026-10-01T08:00:00.000Z" }] });
  });

  it("renders formal Arabic PDF content, English dates, source basis, and deterministic filename", () => {
    const data = fixture();
    const html = buildConsolidatedAccountingPdfHtml(data);
    expect(html).toContain("تقرير المحاسبة المجمّع");
    expect(html).toContain("30 Sept 2026");
    expect(html).toContain("625,000 IQD");
    expect(html).toContain("accounting.reports.consolidated");
    expect(html).toContain("A4 portrait");
    expect(consolidatedAccountingFilename(data, "pdf")).toBe("Milon-Accounting-2026-09-01-2026-09-30.pdf");
    expect(consolidatedAccountingFilename(data, "xlsx")).toBe("Milon-Accounting-2026-09-01-2026-09-30.xlsx");
  });

  it("creates a valid six-sheet finance workbook with source notes and print settings", async () => {
    const workbook = await buildConsolidatedAccountingWorkbook(fixture());
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["الملخص", "الإيرادات", "التكاليف", "التدفق النقدي", "الذمم", "التسوية"]);
    const summary = workbook.getWorksheet("الملخص")!;
    expect(summary.getCell("C9").value).toBe("إجمالي الإيرادات");
    expect(summary.getCell("D9").value).toBe(625_000);
    expect(String(summary.getCell("D9").note)).toContain("accounting.reports.consolidated");
    expect(summary.pageSetup).toMatchObject({ orientation: "landscape", fitToWidth: 1 });
    const buffer = await workbook.xlsx.writeBuffer();
    expect(buffer.byteLength).toBeGreaterThan(5_000);
  });

  it("exports a zero-activity period honestly instead of inventing totals", async () => {
    const data = fixture();
    data.report.revenue = { phoneSales: 0, phoneSalesUSD: 0, accessories: 0, externalMaintenance: 0, returns: 0, total: 0 };
    data.report.costs = { phonePurchase: 0, accessories: 0, externalMaintenance: 0, expenses: 0, total: 0 };
    data.report.profit = { gross: 0, net: 0, margin: "0" };
    data.cashFlow = { inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" };
    data.receivables = { debts: { items: [], total: 0 }, installments: { items: [], total: 0 }, delivery: { items: [], total: 0 }, aging: {}, collectionPriority: [], grandTotal: 0 };
    expect(hasConsolidatedAccountingActivity(data)).toBe(false);
    expect(buildConsolidatedAccountingPdfHtml(data)).toContain("فترة بلا حركة");
    const workbook = await buildConsolidatedAccountingWorkbook(data);
    expect(workbook.getWorksheet("الملخص")?.getCell("D9").value).toBe(0);
  });
});
