import { describe, expect, it } from "vitest";
import {
  buildConsolidatedAccountingPdfHtml,
  buildConsolidatedAccountingWorkbook,
  getAccountingExportDateRange,
} from "@/utils/accountingReportExports";

// Synthetic data only. UIX-02 / UIX-03 (Phase E Batch 4).
const data: any = {
  generatedAt: "2026-11-25T21:30:00Z",
  store: { id: "synthetic", name: "Synthetic" },
  period: { startDate: "2026-11-25", endDate: "2026-11-26" },
  report: {
    revenue: { phoneSales: 0, phoneSalesUSD: 120.49, accessories: 0, externalMaintenance: 0, returns: 0, total: 0 },
    costs: { phonePurchase: 0, accessories: 0, externalMaintenance: 0, expenses: 0, total: 0 },
    profit: { gross: 0, net: 0, margin: "0" },
    counts: { phoneSales: 1, accessories: 0, externalMaintenance: 0, returns: 0 },
    expensesByCategory: [],
  },
  cashFlow: { inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" },
  receivables: {
    debts: { total: 0, totalUSD: 120.49 }, installments: { total: 0, totalUSD: 0.49 }, delivery: { total: 0 },
    aging: {}, agingUSD: { current: 120.49 }, grandTotal: 0, grandTotalUSD: 120.98,
  },
  reconciliation: { status: "open", periods: [] },
};

describe("UIX-02 consolidated accounting export keeps USD cents", () => {
  it("PDF prints USD with two decimals and never rounds 120.49 to 120", () => {
    const html = buildConsolidatedAccountingPdfHtml(data);
    expect(html).toContain("120.49 USD");
    expect(html).toContain("$120.49</td>");
    expect(html).toContain("$0.49</td>");
    expect(html).toContain("$120.98</td>");
    expect(html).not.toContain("120 USD");
    expect(html).not.toContain("$120</td>");
  });
  it("workbook assigns a two-decimal format to USD cells and keeps IQD integer", async () => {
    const workbook = await buildConsolidatedAccountingWorkbook(data);
    const revenue = workbook.getWorksheet("الإيرادات")!;
    // row 10 = "مبيعات الأجهزة (USD)"
    expect(revenue.getCell("D10").value).toBe(120.49);
    expect(revenue.getCell("D10").numFmt).toBe("#,##0.00;(#,##0.00);-");
    expect(revenue.getCell("D9").numFmt).toBe("#,##0;(#,##0);-");
    const receivables = workbook.getWorksheet("الذمم")!;
    const usdCells: any[] = [];
    receivables.eachRow((row) => {
      if (String(row.getCell(3).value).includes("USD")) usdCells.push(row.getCell(5));
    });
    expect(usdCells.length).toBeGreaterThanOrEqual(4);
    for (const cell of usdCells) expect(cell.numFmt).toBe("#,##0.00;(#,##0.00);-");
    const summary = workbook.getWorksheet("الملخص")!;
    const usdSummary: any[] = [];
    summary.eachRow((row) => { if (String(row.getCell(3).value).includes("USD")) usdSummary.push(row.getCell(4)); });
    expect(usdSummary.length).toBe(1);
    expect(usdSummary[0].numFmt).toBe("#,##0.00;(#,##0.00);-");
  });
});

describe("UIX-03 export dates and timestamps follow the Baghdad business calendar", () => {
  it("'today' at 00:30 Baghdad is the Baghdad day, not the previous UTC day", () => {
    const reference = new Date("2026-11-25T21:30:00Z"); // 26 Nov 00:30 Baghdad
    expect(getAccountingExportDateRange("today", reference)).toEqual({ startDate: "2026-11-26", endDate: "2026-11-26" });
  });
  it("week, month and year ranges end on the Baghdad day", () => {
    const reference = new Date("2026-11-25T21:30:00Z");
    expect(getAccountingExportDateRange("week", reference)).toEqual({ startDate: "2026-11-20", endDate: "2026-11-26" });
    expect(getAccountingExportDateRange("month", reference)).toEqual({ startDate: "2026-11-01", endDate: "2026-11-26" });
    expect(getAccountingExportDateRange("year", reference)).toEqual({ startDate: "2026-01-01", endDate: "2026-11-26" });
  });
  it("the generated-at stamp is rendered in Baghdad time and labelled with the zone", () => {
    const html = buildConsolidatedAccountingPdfHtml(data);
    expect(html).toContain("26 Nov 2026");
    expect(html).toContain("00:30");
    expect(html).toContain("GMT+3");
  });
});
