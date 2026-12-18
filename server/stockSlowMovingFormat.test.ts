import { describe, expect, it } from "vitest";
import { buildStockDocument } from "@/utils/reportsHubDocuments";
import { buildReportPdfHtml, buildReportSheets } from "@/utils/reportsHubExports";

// Synthetic data only. UIX-05 (Phase E Batch 4).
const stock: any = {
  productType: "all", slowDays: 60,
  summary: { itemsCount: 2, quantity: 2, valueIQD: 250_000, valueUSD: 120.49, saleValueIQD: 0, lowStockCount: 0, slowCount: 2, countsCount: 0, countShortage: 0, countSurplus: 0 },
  byType: [], items: [], maintenanceItems: [], counts: [], truncated: false,
  slowItems: [
    { name: "Synthetic USD stock", productType: "accessory", quantity: 1, currency: "USD", value: 120.49, lastActivity: "2026-01-01", idleDays: 300 },
    { name: "Synthetic IQD stock", productType: "accessory", quantity: 1, currency: "IQD", value: 250_000, lastActivity: "2026-01-01", idleDays: 300 },
  ],
};
const ctx = { text: (_ar: string, en: string) => en, storeName: "Synthetic", periodLabel: "All time", generatedAt: "25/11/2026" };
const slowTable = () => buildStockDocument(stock, ctx).tables.find((t) => t.title === "Slow moving")!;

describe("UIX-05 slow-moving stock value keeps each currency's precision", () => {
  it("USD value is in a USD column and IQD value in an IQD column; the other cell is empty", () => {
    const table = slowTable();
    const iqdIndex = table.columns.findIndex((c) => c.kind === "iqd");
    const usdIndex = table.columns.findIndex((c) => c.kind === "usd");
    expect(iqdIndex).toBeGreaterThan(-1);
    expect(usdIndex).toBeGreaterThan(-1);
    expect(table.rows[0][usdIndex]).toBe(120.49);
    expect(table.rows[0][iqdIndex]).toBeNull();
    expect(table.rows[1][iqdIndex]).toBe(250_000);
    expect(table.rows[1][usdIndex]).toBeNull();
  });
  it("PDF prints 120.49 and never 120", () => {
    const html = buildReportPdfHtml({ ...buildStockDocument(stock, ctx), tables: [slowTable()] });
    expect(html).toContain('class="number">120.49</td>');
    expect(html).not.toContain('class="number">120</td>');
    expect(html).toContain("250,000");
  });
  it("Excel formats the USD column with two decimals and the IQD column as integer", () => {
    const table = slowTable();
    const sheet = buildReportSheets({ ...buildStockDocument(stock, ctx), tables: [slowTable()] })[1];
    const usdIndex = table.columns.findIndex((c) => c.kind === "usd") + 1;
    const iqdIndex = table.columns.findIndex((c) => c.kind === "iqd") + 1;
    expect(sheet.numberFormats).toContainEqual({ column: usdIndex, format: "#,##0.00" });
    expect(sheet.numberFormats).toContainEqual({ column: iqdIndex, format: "#,##0" });
  });
});
