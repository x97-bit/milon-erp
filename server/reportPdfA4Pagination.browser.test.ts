/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// UIX-07 (Phase E Batch 10). Synthetic document only; html2canvas and jsPDF are stubbed so the
// test sees exactly which A4 rectangles the real exporter asks jsPDF to draw.
const longDoc: any = {
  key: "stock", title: "Synthetic stock", storeName: "Synthetic", periodLabel: "All time", generatedAt: "25/11/2026", metrics: [],
  tables: [{ title: "Count sheet", columns: [{ label: "Item", width: 20 }, { label: "Qty", kind: "number" }], rows: [["Synthetic item", 1]] }],
};
function accountingFixture(): any {
  return {
    generatedAt: "2026-09-06T12:30:00.000Z", store: { id: "store-a", name: "Synthetic" }, period: { startDate: "2026-09-01", endDate: "2026-09-30" },
    report: { revenue: { phoneSales: 500_000, phoneSalesUSD: 0, accessories: 0, externalMaintenance: 0, returns: 0, total: 500_000 }, costs: { phonePurchase: 300_000, accessories: 0, externalMaintenance: 0, expenses: 0, total: 300_000 }, profit: { gross: 200_000, net: 200_000, margin: "40.0" }, counts: { phoneSales: 1, accessories: 0, externalMaintenance: 0, returns: 0 }, expensesByCategory: [], dailySales: [] },
    cashFlow: { inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" },
    receivables: { debts: { items: [], total: 0 }, installments: { items: [], total: 0 }, delivery: { items: [], total: 0 }, aging: { current: 0, overdue_1_30: 0, overdue_31_60: 0, overdue_61_90: 0, overdue_90_plus: 0, undated: 0 }, collectionPriority: [], grandTotal: 0 },
    reconciliation: { status: "open", periods: [] },
  };
}
function harness(canvasSizes: Array<{ width: number; height: number }>) {
  let call = 0;
  const rendered = vi.fn(async () => ({ ...canvasSizes[Math.min(call++, canvasSizes.length - 1)], toDataURL: () => "data:image/jpeg;base64,page" }));
  const addPage = vi.fn();
  const pdf = { addPage, getNumberOfPages: () => 1 + addPage.mock.calls.length, setPage: vi.fn(), setFontSize: vi.fn(), setTextColor: vi.fn(), text: vi.fn(), addImage: vi.fn(), output: vi.fn(() => new Blob(["pdf"], { type: "application/pdf" })), save: vi.fn() };
  vi.doMock("html2canvas", () => ({ default: rendered }));
  vi.doMock("jspdf", () => ({ default: vi.fn(() => pdf) }));
  vi.doMock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "" }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: "" } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,slice");
  vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const iframeDocument = document.implementation.createHTMLDocument("pdf");
  Object.defineProperty(iframeDocument, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  const appendChild = document.body.appendChild.bind(document.body);
  vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
    if (node instanceof HTMLIFrameElement) Object.defineProperty(node, "contentDocument", { configurable: true, value: iframeDocument });
    return appendChild(node);
  });
  return { pdf, rendered };
}
const drawn = (pdf: { addImage: ReturnType<typeof vi.fn> }) => pdf.addImage.mock.calls.map((c) => ({ x: c[2], y: c[3], w: c[4], h: c[5] }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); vi.doUnmock("html2canvas"); vi.doUnmock("jspdf"); vi.doUnmock("@/utils/cairoFont"); });
describe("UIX-07 report PDF keeps A4 proportions", () => {
  it("continues the audited 794x3126 stock page on 3 A4 pages, none squeezed and none taller than 297mm", async () => {
    const { pdf } = harness([{ width: 1350, height: 5314 }]);
    const { downloadReportPdf } = await import("@/utils/reportsHubExports");
    await downloadReportPdf(longDoc, "synthetic.pdf");
    const rects = drawn(pdf);
    expect(rects).toHaveLength(3);
    expect(pdf.addPage).toHaveBeenCalledTimes(2);
    expect(pdf.setPage.mock.calls).toEqual([[1], [2], [3]]);
    expect(pdf.text.mock.calls.map(call => call[0])).toEqual(["1/3", "2/3", "3/3"]);
    const mmPerPx = 210 / 1350;
    let drawnSourceMm = 0;
    for (const r of rects) {
      expect(r.w).toBe(210);
      expect(r.y + r.h).toBeLessThanOrEqual(297 + 1);
      drawnSourceMm += r.h;
    }
    // Same total height as the natural page: the content is placed 1:1, never compressed.
    expect(drawnSourceMm).toBeCloseTo(5314 * mmPerPx, 3);
  });
  it("leaves a page that fits A4 as one page at its natural height", async () => {
    const { pdf } = harness([{ width: 1350, height: 1909 }, { width: 1350, height: 1909 }]);
    const { downloadReportPdf } = await import("@/utils/reportsHubExports");
    await downloadReportPdf(longDoc, "synthetic.pdf");
    const rects = drawn(pdf);
    expect(rects).toHaveLength(1);
    expect(rects[0]).toMatchObject({ x: 0, y: 0, w: 210 });
    expect(rects[0].h).toBeCloseTo((1909 * 210) / 1350, 6);
    expect(pdf.addPage).not.toHaveBeenCalled();
  });
  it("accounting PDF draws a short page at its natural height instead of stretching it to 297mm", async () => {
    const { pdf } = harness([{ width: 1350, height: 1000 }]);
    const { downloadConsolidatedAccountingPdf } = await import("@/utils/accountingReportExports");
    await downloadConsolidatedAccountingPdf(accountingFixture());
    const rects = drawn(pdf);
    expect(rects.length).toBeGreaterThan(0);
    expect(rects[0]).toMatchObject({ x: 0, y: 0, w: 210 });
    expect(rects[0].h).toBeCloseTo((1000 * 210) / 1350, 6);
    expect(pdf.save).toHaveBeenCalledOnce();
  });
  it("daily money PDF continues a long page on further A4 pages", async () => {
    const { pdf, rendered } = harness([{ width: 1350, height: 4000 }]);
    const { downloadDailyMoneyPdf } = await import("@/utils/dailyMoneyExports");
    const { buildDailyMoneyReport } = await import("../shared/dailyMoney");
    const report = buildDailyMoneyReport({ date: "2026-10-18", today: "2026-10-18", generatedAt: "2026-10-18T12:00:00.000Z", storeName: "Synthetic", tillDay: [], journalDay: [], journalForTill: [], tillForJournal: [], sources: {}, sessions: [], sessionTotals: [], names: {}, deferred: [], truncated: { till: false, journal: false } } as any);
    await downloadDailyMoneyPdf(report);
    const rects = drawn(pdf);
    expect(rects.length).toBeGreaterThanOrEqual(2);
    for (const r of rects) expect(r.y + r.h).toBeLessThanOrEqual(297 + 1);
    // Every rendered page (each 4000px tall here) is placed 1:1 across its A4 continuation pages.
    expect(rendered.mock.calls.length).toBeGreaterThan(0);
    expect(rects.length).toBeGreaterThanOrEqual(rendered.mock.calls.length * 2);
    expect(rects.reduce((sum, r) => sum + r.h, 0)).toBeCloseTo(rendered.mock.calls.length * (4000 * 210) / 1350, 3);
  });
  it("no exporter clamps or stretches a page image any more", () => {
    for (const file of ["reportsHubExports", "dailyMoneyExports", "accountingReportExports"]) {
      const source = readFileSync(resolve(process.cwd(), `client/src/utils/${file}.ts`), "utf8");
      expect(source, file).not.toMatch(/Math\.min\(297/);
      expect(source, file).not.toMatch(/addImage\([^)]*210, 297/);
      expect(source, file).toContain("addCanvasAsA4Pages(pdf, canvas");
    }
  });
});
