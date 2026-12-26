import { describe, expect, it } from "vitest";
import { resolveStatsRedirect } from "@/pages/StatsRedirect";
import { resolveReportRange, isReportPeriod } from "@/lib/reportsPeriod";
import { allowedReportDestinations } from "@/pages/Reports";
import { allowedFinancialAnalysisViews, isFinancialAnalysisView } from "@/lib/financialAnalysisViews";
import { buildPurchasesDocument, buildSalesDocument, buildStockDocument, type DocumentContext } from "@/utils/reportsHubDocuments";

const grants = (...pages: string[]) => (page: string) => pages.includes(page);

describe("/stats retirement redirect", () => {
  it.each([
    ["", "/reports"],
    ["?tab=unknown", "/reports"],
    ["?tab=sales", "/reports?tab=sales"],
    ["?tab=sellers", "/reports?tab=sales"],
    ["?tab=turnover&period=week", "/reports?tab=sales&period=week"],
    ["tab=purchases&period=bogus", "/reports?tab=purchases"],
    ["?tab=returns", "/reports?tab=returns"],
    ["?tab=inventory", "/reports?tab=stock"],
    ["?tab=pnl", "/accounting?section=analysis&tab=pnl"],
    ["?tab=daily", "/accounting?section=analysis&tab=daily"],
    ["?tab=maintenance", "/accounting?section=analysis&tab=maintenance"],
  ])("%s → %s", (search, target) => {
    expect(resolveStatsRedirect(search)).toBe(target);
  });
  it("never forwards arbitrary query values", () => {
    expect(resolveStatsRedirect("?tab=sales&next=https://evil.example&period=all")).toBe("/reports?tab=sales&period=all");
    expect(resolveStatsRedirect("?tab=javascript:alert(1)")).toBe("/reports");
  });
});

describe("report period resolution (Baghdad business day)", () => {
  const custom = { startDate: "", endDate: "" };
  it("maps fixed periods to explicit date ranges and all to no range", () => {
    expect(resolveReportRange("all", custom, "2026-11-24")).toEqual({ range: undefined, error: null });
    expect(resolveReportRange("today", custom, "2026-11-24").range).toEqual({ startDate: "2026-11-24", endDate: "2026-11-24" });
    expect(resolveReportRange("week", custom, "2026-11-24").range).toEqual({ startDate: "2026-11-18", endDate: "2026-11-24" });
    expect(resolveReportRange("month", custom, "2026-11-24").range).toEqual({ startDate: "2026-11-01", endDate: "2026-11-24" });
    expect(resolveReportRange("year", custom, "2026-11-24").range).toEqual({ startDate: "2026-01-01", endDate: "2026-11-24" });
  });
  it("rejects incomplete or reversed custom ranges instead of silently falling back", () => {
    expect(resolveReportRange("custom", { startDate: "2026-11-01", endDate: "" })).toEqual({ range: undefined, error: "incomplete" });
    expect(resolveReportRange("custom", { startDate: "2026-11-20", endDate: "2026-11-01" })).toEqual({ range: undefined, error: "order" });
    expect(resolveReportRange("custom", { startDate: "2026-11-01", endDate: "2026-11-20" })).toEqual({ range: { startDate: "2026-11-01", endDate: "2026-11-20" }, error: null });
  });
  it("accepts only known period keys", () => {
    expect(isReportPeriod("month")).toBe(true);
    expect(isReportPeriod("decade")).toBe(false);
    expect(isReportPeriod(null)).toBe(false);
  });
});

describe("report and analysis permission gating", () => {
  it("requires the reports grant plus each destination's own domain grant", () => {
    expect(allowedReportDestinations(grants("sales", "purchases", "returns", "inventory"))).toEqual([]);
    expect(allowedReportDestinations(grants("reports")).map((d) => d.key)).toEqual([]);
    expect(allowedReportDestinations(grants("reports", "sales")).map((d) => d.key)).toEqual(["sales"]);
    expect(allowedReportDestinations(grants("reports", "inventory", "returns")).map((d) => d.key)).toEqual(["returns", "stock"]);
    expect(allowedReportDestinations(() => true).map((d) => d.key)).toEqual(["sales", "purchases", "returns", "stock"]);
  });
  it("keeps each financial analysis behind its own existing grant", () => {
    expect(allowedFinancialAnalysisViews(grants("accounting")).map((v) => v.id)).toEqual(["pnl", "cashflow", "expenses", "receivables"]);
    expect(allowedFinancialAnalysisViews(grants("debts", "installments")).map((v) => v.id)).toEqual(["debts", "installments"]);
    expect(allowedFinancialAnalysisViews(grants("reports")).map((v) => v.id)).toEqual(["daily"]);
    expect(allowedFinancialAnalysisViews(grants()).length).toBe(0);
    expect(isFinancialAnalysisView("daily")).toBe(true);
    expect(isFinancialAnalysisView("sales")).toBe(false);
  });
});

describe("report documents keep IQD and USD separate", () => {
  const ctx: DocumentContext = { text: (ar) => ar, storeName: "متجر تجريبي", periodLabel: "2026-11-01 — 2026-11-24", generatedAt: "24/11/2026" };
  it("never converts or sums currencies in sales metrics and tables", () => {
    const doc = buildSalesDocument({
      range: { startDate: "2026-11-01", endDate: "2026-11-24" },
      summary: { salesCount: 2, totalDinar: 150000, totalUSD: 120.5, discountDinar: 0, itemsSold: 3, costDinar: 100000, profitDinar: 50000, marginPercent: 33.33, returnsCount: 0, refundDinar: 0, refundUSD: 0 },
      bySeller: [{ sellerName: "بائع ١", salesCount: 2, totalDinar: 150000, totalUSD: 120.5, profitDinar: 50000 }],
      topItems: [],
      rows: [],
      truncated: false,
    } as never, ctx);
    expect(doc.metrics[1]).toMatchObject({ value: "150,000 IQD" });
    expect(doc.metrics[2].value).toContain("120.5");
    expect(doc.metrics.some((m) => /150,?120|270,?500/.test(m.value))).toBe(false);
    const seller = doc.tables[0];
    expect(seller.columns.map((c) => c.kind)).toEqual([undefined, "number", "iqd", "usd", "iqd"]);
    expect(seller.rows[0]).toEqual(["بائع ١", 2, 150000, 120.5, 50000]);
  });
  it("shows supplier balances per currency side by side, not as one total", () => {
    const doc = buildPurchasesDocument({
      range: { startDate: null, endDate: null },
      summary: { purchasesCount: 1, quantity: 4, totalIQD: 400000, totalUSD: 300, paidIQD: 100000, paidUSD: 50, paymentsCount: 2, remainingIQD: 300000, remainingUSD: 250, warehouseCount: 1, maintenanceCount: 0 },
      suppliers: [], byType: [], rows: [], truncated: false,
    } as never, ctx);
    expect(doc.metrics.find(metric => metric.label === "المتبقي للموردين")?.value).toBe("300,000 IQD · $250");
  });
});
describe("stock report document is the complete count sheet", () => {
  const ctx: DocumentContext = { text: (ar) => ar, storeName: "متجر تجريبي", periodLabel: "كل الفترات", generatedAt: "24/11/2026" };
  const item = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `صنف ${id}`, productType: "accessory", color: "", storage: "", imei: "", barcode: "", quantity: 2, reservedQuantity: 0, lowStock: false, currency: "IQD", valueIQD: 2000, valueUSD: 0, inventoryBookValueIQD: 2000, salePriceDinar: 1500, itemStatus: "", purchaseDate: "", ...over });
  const data = (over: Record<string, unknown> = {}) => ({
    range: { startDate: null, endDate: null }, productType: "all", asOf: "2026-11-24", slowDays: 60,
    summary: { itemsCount: 3, quantity: 5, valueIQD: 4000, valueUSD: 650.25, inventoryBookValueIQD: 1006370, saleValueIQD: 0, lowStockCount: 1, inMaintenanceCount: 0, slowCount: 0, countsCount: 0, countShortage: 0, countSurplus: 0 },
    byType: [], slowItems: [], counts: [], truncated: false,
    items: [item("a"), item("b", { productType: "phone", imei: "35 123", color: "أسود", storage: "128GB", quantity: 1, currency: "USD", valueIQD: 0, valueUSD: 650.25, inventoryBookValueIQD: 1002370, lowStock: true }), item("c", { reservedQuantity: 1 })],
    itemsTruncated: false, maintenanceItems: [], maintenanceTruncated: false,
    ...over,
  });
  it("lists every item with its identity, quantities and per-currency value, never summed", () => {
    const doc = buildStockDocument(data() as never, ctx);
    const sheet = doc.tables.find((table) => table.title.startsWith("قائمة الجرد"))!;
    expect(sheet.rows).toHaveLength(3);
    expect(sheet.columns.map((column) => column.kind)).toEqual([undefined, undefined, undefined, undefined, "number", "number", "iqd", "usd", "iqd", "iqd", undefined]);
    expect(sheet.rows[1]).toEqual(["صنف b", "هاتف", "أسود · 128GB", "35 123", 1, 0, 0, 650.25, 1002370, 1500, "—"]);
    expect(doc.metrics.find(metric => metric.label === "القيمة الدفترية المرسملة")?.value).toBe("1,006,370 IQD");
    expect(sheet.note).toContain("القائمة كاملة");
    expect(doc.tables.some((table) => table.title.startsWith("أجهزة وقطع في الصيانة"))).toBe(false);
  });
  it("names the filter in the title, adds maintenance items apart and warns when the list is capped", () => {
    const doc = buildStockDocument(data({ productType: "phone", itemsTruncated: true, maintenanceItems: [item("m", { productType: "phone" })] }) as never, ctx);
    expect(doc.title).toBe("تقرير المخزن والجرد — هواتف");
    expect(doc.tables.find((table) => table.title.startsWith("قائمة الجرد"))!.note).toContain("لم تُعرض كاملة");
    expect(doc.tables.find((table) => table.title.startsWith("أجهزة وقطع في الصيانة"))!.rows).toHaveLength(1);
  });
});
