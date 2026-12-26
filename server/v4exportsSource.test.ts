import { describe, expect, it, vi } from "vitest";
import { assembleReportExport, ReportExportScopeRevision, type ReportExportReaders } from "@/utils/v4exportsSource";
import { collectCompleteReport, verifyCompleteReport } from "@/utils/reportsCompleteExport";
import { buildReportSheets, buildReportPdfHtml } from "@/utils/reportsHubExports";
import { buildReturnsDocument } from "@/utils/reportsHubDocuments";
import { createExcelWorkbook, addWorksheetFromRows, sanitizeSpreadsheetText } from "@/utils/excelWorkbook";
import { v4exportsFixtures, v4exportsRange as range } from "./v4exportsFixtures";
const ctx = { text: (ar: string) => ar, storeName: "متجر تجريبي", periodLabel: "2026-12-22 — 2026-12-24", generatedAt: "24/12/2026" };
const stockScope = { ...range, productType: "phone" as const, source: "manual" as const };
function setup(count = 2) {
  const facts = v4exportsFixtures(count);
  const readers: ReportExportReaders = {
    sales: vi.fn(async request => {
      const { offset, verifyOnly } = request.exportPage;
      const nextOffset = !verifyOnly && offset + 500 < count ? offset + 500 : null;
      return { ...structuredClone(facts.sales), rows: verifyOnly ? [] : facts.sales.rows.slice(offset, offset + 500), truncated: nextOffset !== null, exportPage: { snapshot: "a".repeat(64), rowCount: count, pageSize: 500, offset, nextOffset, verified: !!verifyOnly } } as never;
    }),
    purchases: vi.fn(async () => structuredClone(facts.purchases) as never),
    returns: vi.fn(async () => structuredClone(facts.returns) as never),
    stock: vi.fn(async () => structuredClone(facts.stock) as never),
  };
  return { facts, readers };
}
describe("V4 exports source assembly", () => {
  it.each(["sales", "purchases", "returns", "stock"] as const)("%s preserves every source row beyond the screen slice and both document formats", async key => {
    const { facts, readers } = setup(1001), before = structuredClone(facts);
    const assembled = await assembleReportExport(key, range, stockScope, ctx, readers, () => {});
    await assembled.beforeDownload();
    expect(facts).toEqual(before);
    const sheets = buildReportSheets(assembled.document), html = buildReportPdfHtml(assembled.document);
    const marker = ({ sales: "V4A1000", purchases: "V4P1000", returns: "V4R1000", stock: "V4S1000" })[key];
    expect(html).toContain(marker); expect(html).toContain("متجر تجريبي");
    expect(sheets.some(s => s.rows.some(r => r.some(c => String(c).includes(marker))))).toBe(true);
    expect(assembled.document.truncated).toBe(false);
    const source = assembled.document.tables.find(t => t.rows.some(r => r.some(c => String(c).includes(marker))))!;
    expect(source.rows).toHaveLength(1001);
    expect(readers[key]).toHaveBeenCalled();
    if (key !== "sales") {
      expect(vi.mocked(readers[key]).mock.calls[0][0]).toEqual({ ...(key === "stock" ? stockScope : range), completeExport: {} });
      expect(vi.mocked(readers[key]).mock.calls[1][0]).toEqual({ ...(key === "stock" ? stockScope : range), completeExport: { snapshot: "a".repeat(64) } });
    }
  });
  it.each(["truncated", "itemsTruncated", "maintenanceTruncated", "slowTruncated", "returnsTruncated", "exchangesTruncated"])("refuses independent %s even with a valid-looking snapshot", async flag => {
    const { facts } = setup();
    await expect(collectCompleteReport(range, async () => ({ ...facts.returns, [flag]: true }))).rejects.toThrow("REPORT_EXPORT_INCOMPLETE");
  });
  it.each(["purchases", "returns", "stock"] as const)("%s refuses missing rows even when flags and snapshot claim completeness", async key => {
    const { facts, readers } = setup();
    if (key === "purchases") facts.purchases.rows.pop();
    if (key === "returns") facts.returns.exchanges.pop();
    if (key === "stock") facts.stock.slowItems.pop();
    await expect(assembleReportExport(key, range, stockScope, ctx, readers, () => {})).rejects.toThrow("REPORT_EXPORT_SOURCE_ROWS_INCOMPLETE");
  });
  it("does not export a mismatching date range or lost stock filters", async () => {
    const { facts } = setup();
    await expect(collectCompleteReport({ ...range, endDate: "2026-12-23" }, async () => facts.purchases)).rejects.toThrow("REPORT_EXPORT_RANGE_CHANGED");
    await expect(collectCompleteReport(stockScope, async () => ({ ...facts.stock, source: "all" }))).rejects.toThrow("REPORT_EXPORT_FILTER_CHANGED");
    await expect(collectCompleteReport(range, async () => facts.stock)).rejects.toThrow("REPORT_EXPORT_FILTER_CHANGED");
  });
  it("checks values, not only snapshot identity, after serialization", async () => {
    const { facts } = setup();
    await expect(verifyCompleteReport(facts.returns, range, async () => ({ ...facts.returns, returns: [{ ...facts.returns.returns[0], refundUSD: 99 }, facts.returns.returns[1]] }))).rejects.toThrow("REPORT_EXPORT_CHANGED");
  });
  it("blocks fetch when cancelled and stops after the pending read before assembly", async () => {
    const { readers } = setup(); let cancelled = true;
    const guard = () => { if (cancelled) { const e = new Error("cancelled"); e.name = "AbortError"; throw e; } };
    await expect(assembleReportExport("purchases", range, stockScope, ctx, readers, guard)).rejects.toMatchObject({ name: "AbortError" });
    expect(readers.purchases).not.toHaveBeenCalled(); cancelled = false;
    const original = readers.purchases;
    readers.purchases = async r => { const d = await original(r); cancelled = true; return d; };
    await expect(assembleReportExport("purchases", range, stockScope, ctx, readers, guard)).rejects.toMatchObject({ name: "AbortError" });
  });
  it("permanently invalidates A → B → A and stable re-renders do not invalidate", () => {
    const scope = new ReportExportScopeRevision(); const revision = scope.update("A");
    expect(scope.update("A")).toBe(revision); scope.assert(revision);
    scope.update("B"); scope.update("A"); expect(() => scope.assert(revision)).toThrow("REPORT_EXPORT_FILTER_CHANGED");
  });
  it("preserves fifth business metrics as PDF/Excel rows and never labels partial USD as a full-period method total", async () => {
    const { facts, readers } = setup();
    for (const key of ["purchases", "stock"] as const) {
      const { document } = await assembleReportExport(key, range, stockScope, ctx, readers, () => {});
      const fifth = document.metrics[4];
      expect(document.tables.find(t => t.title === "ملخص إضافي")?.rows).toContainEqual([fifth.label, fifth.value, fifth.helper || ""]);
      expect(buildReportPdfHtml(document)).toContain(fifth.label);
    }
    const doc = buildReturnsDocument({ ...facts.returns, returns: facts.returns.returns.slice(0, 1), returnsTruncated: true } as never, ctx);
    expect(doc.tables[0].rows[0][3]).toBeNull();
  });
  it.each(["sales", "purchases", "returns", "stock"] as const)("reopens actual %s XLSX and compares every emitted cell with the assembled document", async key => {
    const { readers } = setup(); const { document } = await assembleReportExport(key, range, stockScope, ctx, readers, () => {});
    const sheets = buildReportSheets(document), workbook = await createExcelWorkbook();
    for (const sheet of sheets) addWorksheetFromRows(workbook, sheet.name, sheet.rows, sheet.widths);
    const bytes = await workbook.xlsx.writeBuffer(); expect(bytes.byteLength).toBeGreaterThan(1000);
    const reopened = await createExcelWorkbook(); await reopened.xlsx.load(bytes);
    expect(reopened.worksheets).toHaveLength(sheets.length);
    sheets.forEach((sheet, i) => sheet.rows.forEach((row, r) => row.forEach((cell, c) => {
      const expected = typeof cell === "string" ? sanitizeSpreadsheetText(cell) : cell ?? "";
      expect(reopened.worksheets[i].getRow(r + 1).getCell(c + 1).value ?? "").toEqual(expected);
    })));
    if (key === "returns") {
      expect(document.tables[0].columns.map(c => c.kind)).toEqual([undefined, "number", "iqd", "usd"]);
      expect(document.tables[0].rows[0].slice(-2)).toEqual([100, 1.25]);
      expect(document.tables[1].rows[0][2]).toBe("V4I0000 · 02/01/2025");
    }
    if (key === "purchases") expect(document.tables.flatMap(t => t.rows).some(r => r.some(c => String(c).includes("عُكست دفعة الشراء")))).toBe(true);
  });
});
