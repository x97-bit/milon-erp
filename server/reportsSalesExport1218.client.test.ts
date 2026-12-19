import { describe, expect, it, vi } from "vitest";
import { collectSalesExport1218, verifySalesExport1218, type SalesExportRequest1218 } from "@/utils/reportsSalesExport1218";
import { buildSalesDocument, type SalesReport } from "@/utils/reportsHubDocuments";
import { buildReportPdfHtml, buildReportSheets, downloadReportPdf, downloadReportExcel } from "@/utils/reportsHubExports";

const range = { startDate: "2026-12-01", endDate: "2026-12-18" };
const ctx = { text: (_ar: string, en: string) => en, storeName: "Synthetic", periodLabel: "2026-12-01 — 2026-12-18", generatedAt: "18/12/2026" };
function fixture(count = 1205) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: `id-${count - i}`, saleDate: "2026-12-10", invoiceNumber: `INV-${count - i}`, customerName: "زبون / Customer / کڕیار", sellerName: "بائع", saleType: "cash", paymentMethod: "cash", itemsCount: 1, totalDinar: 100, totalUSD: 1.25, profitDinar: 20 }));
  const report = {
    range,
    summary: { salesCount: count, totalDinar: count * 100, totalUSD: count * 1.25, discountDinar: 0, itemsSold: count, costDinar: count * 80, profitDinar: count * 20, marginPercent: 20, returnsCount: 0, refundDinar: 0, refundUSD: 0 },
    bySeller: [{ sellerName: "بائع", salesCount: count, totalDinar: count * 100, totalUSD: count * 1.25, profitDinar: count * 20 }],
    topItems: [], rows, truncated: false,
  } as SalesReport;
  const fetch = vi.fn(async (request: SalesExportRequest1218): Promise<SalesReport> => {
    const { offset, verifyOnly } = request.exportPage;
    const nextOffset = !verifyOnly && offset + 500 < count ? offset + 500 : null;
    return { ...structuredClone(report), rows: verifyOnly ? [] : rows.slice(offset, offset + 500), truncated: nextOffset !== null,
      exportPage: { snapshot: "a".repeat(64), rowCount: count, offset, pageSize: 500, nextOffset, verified: Boolean(verifyOnly) } };
  });
  return { report, rows, fetch };
}

describe("sales export 1218 complete client contract", () => {
  it.each([0, 1, 500, 1000, 1001, 1205, 10000])("collects all %i rows exactly, keeps currency values numeric, verifies and never mutates screen data", async (count) => {
    const { report, rows, fetch } = fixture(count);
    const before = structuredClone(report);
    const complete = await collectSalesExport1218(range, fetch);
    expect(complete.rows).toEqual(rows);
    expect(complete.summary).toEqual(report.summary);
    expect(complete.truncated).toBe(false);
    expect(complete.exportPage?.verified).toBe(true);
    expect(report).toEqual(before);
    expect(fetch).toHaveBeenCalledTimes(Math.max(1, Math.ceil(count / 500)) + 1);
    const calls = fetch.mock.calls.map(([request]) => request);
    expect(calls[0]).toEqual({ ...range, exportPage: { offset: 0 } });
    expect(calls.at(-1)).toEqual({ ...range, exportPage: { offset: 0, snapshot: "a".repeat(64), verifyOnly: true } });
    for (const request of calls) expect(request).toMatchObject(range);
  });
  it("PDF and Excel carry every invoice beyond 1000 without a false truncation notice", async () => {
    const { fetch } = fixture();
    const complete = await collectSalesExport1218(range, fetch);
    const doc = buildSalesDocument(complete, ctx);
    expect(doc.tables[2].rows).toHaveLength(1205);
    expect(doc.salesExport1218?.rowCount).toBe(1205);
    const html = buildReportPdfHtml(doc);
    expect(html).toContain("INV-1205");
    expect(html).toContain("INV-1</td>");
    expect(html).not.toContain("أحدث 1000");
    expect(html).not.toContain("latest 1,000");
    expect((html.match(/<td class="">INV-/g) ?? []).length).toBe(1205);
    const sheets = buildReportSheets(doc);
    const invoices = sheets.find((s) => s.name === "Invoices")!;
    expect(invoices.rows).toHaveLength(1206);
    expect(invoices.rows[1].slice(-3)).toEqual([100, 1.25, 20]);
    expect(invoices.rows.at(-1)?.[1]).toBe("INV-1");
  });
  it("blocks screen/latest-1000 documents in BOTH exporters even if someone bypasses the page collector", async () => {
    const { report } = fixture();
    const screen = { ...report, rows: report.rows.slice(0, 1000), truncated: true };
    const doc = buildSalesDocument(screen, ctx);
    expect(doc.tables[2].note).toContain("screen shows the latest 1,000");
    expect(() => buildReportSheets(doc)).toThrow("SALES_EXPORT_INCOMPLETE");
    expect(() => buildReportPdfHtml(doc)).toThrow("SALES_EXPORT_INCOMPLETE");
    await expect(downloadReportPdf(doc, "no.pdf")).rejects.toThrow("SALES_EXPORT_INCOMPLETE");
    await expect(downloadReportExcel(doc, "no.xlsx")).rejects.toThrow("SALES_EXPORT_INCOMPLETE");
  });
  it.each([
    ["changed snapshot", (page: SalesReport) => { page.exportPage!.snapshot = "b".repeat(64); }],
    ["changed totals", (page: SalesReport) => { page.summary.totalDinar += 1; }],
    ["changed count", (page: SalesReport) => { page.exportPage!.rowCount += 1; }],
    ["short page", (page: SalesReport) => { page.rows.pop(); }],
    ["repeated row", (page: SalesReport) => { page.rows[0].id = "id-1205"; }],
    ["stalled offset", (page: SalesReport) => { page.exportPage!.nextOffset = 500; }],
    ["wrong offset", (page: SalesReport) => { page.exportPage!.offset = 0; }],
    ["missing metadata", (page: SalesReport) => { delete page.exportPage; }],
    ["wrong range", (page: SalesReport) => { page.range.endDate = "2026-12-17"; }],
    ["wrong page size", (page: SalesReport) => { page.exportPage!.pageSize = 999999; }],
    ["premature end", (page: SalesReport) => { page.exportPage!.nextOffset = null; page.truncated = false; }],
    ["inconsistent truncation", (page: SalesReport) => { page.truncated = false; }],
  ] as Array<[string, (page: SalesReport) => void]>)("rejects %s with NO partial report result", async (_name, change) => {
    const { fetch } = fixture();
    const modified = vi.fn(async (request: SalesExportRequest1218) => {
      const page = await fetch(request);
      if (request.exportPage.offset === 500) change(page);
      return page;
    });
    await expect(collectSalesExport1218(range, modified)).rejects.toThrow("SALES_EXPORT_");
    expect(modified).toHaveBeenCalledTimes(2);
  });
  it.each(["network failure", "FORBIDDEN", "SQL failed", "CONFLICT"])("propagates mid-stream %s without a document", async (reason) => {
    const { fetch } = fixture();
    const modified = vi.fn(async (request: SalesExportRequest1218) => {
      if (request.exportPage.offset) throw new Error(reason);
      return fetch(request);
    });
    await expect(collectSalesExport1218(range, modified)).rejects.toThrow(reason);
    expect(modified).toHaveBeenCalledTimes(2);
  });
  it("fails safely on final verification change, even after the last page arrived", async () => {
    const { fetch } = fixture(1001);
    await expect(collectSalesExport1218(range, async (request) => {
      const page = await fetch(request);
      if (request.exportPage.verifyOnly) page.exportPage!.snapshot = "b".repeat(64);
      return page;
    })).rejects.toThrow("SALES_EXPORT_CHANGED");
  });
  it("detects a further change after rendering via pre-download verification", async () => {
    const { fetch } = fixture();
    const complete = await collectSalesExport1218(range, fetch);
    await expect(verifySalesExport1218(complete, range, async (request) => {
      const page = await fetch(request); page.summary.totalDinar += 10; return page;
    })).rejects.toThrow("SALES_EXPORT_CHANGED");
  });
  it("refuses >10000 before collecting more than the first fixed page", async () => {
    const { fetch } = fixture(10001);
    await expect(collectSalesExport1218(range, fetch)).rejects.toThrow("SALES_EXPORT_TOO_LARGE");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not label incomplete/unverified input as complete simply because truncated is false", async () => {
    const { report } = fixture(1);
    const doc = buildSalesDocument(report, ctx);
    expect(doc.salesExport1218).toBeUndefined();
    expect(() => buildReportPdfHtml(doc)).toThrow("SALES_EXPORT_INCOMPLETE");
  });
});
