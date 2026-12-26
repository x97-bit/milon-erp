/* @vitest-environment jsdom */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { downloadReportPdf, type ReportDocument } from "@/utils/reportsHubExports";

const h = vi.hoisted(() => ({ raster: 0, downloads: 0, outputs: 0, canvases: [] as Array<{ width: number; height: number }>, events: [] as string[] }));
vi.mock("html2canvas", () => ({ default: async () => {
  h.raster++; const canvas = { width: 794, height: 1123, toDataURL: () => "data:image/jpeg;base64,AA" };
  h.canvases.push(canvas); return canvas;
} }));
vi.mock("jspdf", async importOriginal => {
  const actual = await importOriginal<typeof import("jspdf")>();
  return { ...actual, default: function () {
    const pdf = new actual.jsPDF({ compress: true, putOnlyUsedFonts: true });
    pdf.addImage = vi.fn(() => pdf);
    const output = pdf.output.bind(pdf);
    pdf.output = ((...args: any[]) => { h.outputs++; h.events.push("serialize"); return (output as any)(...args); }) as typeof pdf.output;
    return pdf;
  } };
});
function doc(count = 500): ReportDocument {
  return { key: "sales", storeName: "متجر اختبار", title: "تقرير المبيعات", periodLabel: "2026-12", generatedAt: "2026-12-24", metrics: [],
    salesExport1218: { snapshot: "a".repeat(64), rowCount: count }, tables: [
      { title: "ملخص", columns: [{ label: "وصف" }], rows: [] }, { title: "تجميع", columns: [{ label: "وصف" }], rows: [] },
      { title: "الفواتير", columns: [{ label: "رقم" }, { label: "العميل" }, { label: "مبلغ", kind: "iqd" }], rows: Array.from({ length: count }, (_, i) => [i + 1, "عميل عربي", 1000 + i]) }] };
}
const fast = { yieldToUi: async () => {} };
const clean = () => {
  expect(document.querySelectorAll("iframe,[data-report-pdf-progress]")).toHaveLength(0);
  expect(h.canvases.every(canvas => canvas.width === 0 && canvas.height === 0)).toBe(true);
};
beforeEach(() => {
  Object.assign(h, { raster: 0, downloads: 0, outputs: 0, canvases: [], events: [] });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { h.downloads++; h.events.push("download"); });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:test") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe("XM-15-04 download dispatch and final verification (jsdom, actual text PDF, rasterizer stubbed)", () => {
  it("defaults to vector at 500 rows, has no iframe/canvas and serializes before the final source check", async () => {
    const renderer = vi.fn(), seen = vi.fn(), verify = vi.fn(async () => {
      h.events.push("verify"); expect(h.outputs).toBe(1); expect(h.downloads).toBe(0); expect(h.raster).toBe(0);
      expect(document.querySelectorAll("iframe")).toHaveLength(0);
    });
    await downloadReportPdf(doc(), "test.pdf", verify, { ...fast, onRenderer: renderer, onRowRendered: seen });
    expect(renderer).toHaveBeenCalledWith({ renderer: "vector" }); expect(seen).toHaveBeenCalledTimes(500);
    expect(verify).toHaveBeenCalledTimes(1); expect(h.events).toEqual(["serialize", "verify", "download"]); clean();
  });

  it("preserves the small-report raster default and explicit raster override for comparison/regression", async () => {
    const renderer = vi.fn(); await downloadReportPdf(doc(30), "small.pdf", vi.fn(), { ...fast, onRenderer: renderer });
    expect(renderer).toHaveBeenCalledWith({ renderer: "raster" }); expect(h.raster).toBeGreaterThan(0); clean();
    h.raster = 0; renderer.mockClear();
    await downloadReportPdf(doc(), "legacy.pdf", vi.fn(), { ...fast, renderer: "raster", onRenderer: renderer });
    expect(renderer).toHaveBeenCalledWith({ renderer: "raster" }); expect(h.raster).toBeGreaterThan(10); clean();
  });

  it("can force vector for a small benchmark but falls back on missing Kurdish glyphs without truncating rows", async () => {
    const renderer = vi.fn(); await downloadReportPdf(doc(10), "small-vector.pdf", vi.fn(), { ...fast, renderer: "vector", onRenderer: renderer });
    expect(renderer).toHaveBeenCalledWith({ renderer: "vector" }); expect(h.raster).toBe(0); clean();
    renderer.mockClear(); const source = doc(); source.tables[2].rows[499][1] = "هەڵوەشاندنەوە";
    const before = JSON.stringify(source);
    await downloadReportPdf(source, "fallback.pdf", vi.fn(), { ...fast, onRenderer: renderer });
    expect(renderer).toHaveBeenCalledWith({ renderer: "raster", fallbackReason: "unsupported-text-or-font-glyph" });
    expect(h.raster).toBeGreaterThan(10); expect(JSON.stringify(source)).toBe(before); clean();
  });

  it.each(["changed", "abort", "progress-failure"])("does not download or restart raster on %s", async mode => {
    const controller = new AbortController(), verify = vi.fn(async () => { if (mode === "changed") throw new Error("SALES_EXPORT_CHANGED"); });
    await expect(downloadReportPdf(doc(), "bad.pdf", verify, { ...fast, signal: controller.signal, onProgress: progress => {
      if (progress.completed === 1) {
        if (mode === "abort") controller.abort();
        if (mode === "progress-failure") throw new Error("PAGE_FAILURE");
      }
    } })).rejects.toThrow(mode === "changed" ? "CHANGED" : mode === "abort" ? "CANCELLED" : "PAGE_FAILURE");
    expect(h.downloads).toBe(0); expect(h.raster).toBe(0); expect(verify).toHaveBeenCalledTimes(mode === "changed" ? 1 : 0); clean();
  });

  it("cancels using the existing accessible 44px progress control during preflight", async () => {
    let clicked = false;
    await expect(downloadReportPdf(doc(), "cancel.pdf", vi.fn(), { yieldToUi: async () => {
      const button = document.querySelector<HTMLButtonElement>("[data-report-pdf-progress] button");
      expect(button?.style.minHeight).toBe("44px"); button?.click(); clicked = true;
    } })).rejects.toMatchObject({ name: "AbortError", message: "REPORT_PDF_CANCELLED" });
    expect(clicked).toBe(true); expect(h.raster).toBe(0); expect(h.downloads).toBe(0); clean();
  });

  it("keeps completeness and verification guards before renderer setup", async () => {
    await expect(downloadReportPdf(doc(), "bad.pdf")).rejects.toThrow("VERIFICATION_REQUIRED");
    await expect(downloadReportPdf({ ...doc(), truncated: true }, "bad.pdf", vi.fn())).rejects.toThrow("INCOMPLETE");
    await expect(downloadReportPdf({ ...doc(), salesExport1218: { snapshot: "a".repeat(64), rowCount: 499 } }, "bad.pdf", vi.fn())).rejects.toThrow("INCOMPLETE");
    const controller = new AbortController(); controller.abort();
    await expect(downloadReportPdf(doc(), "bad.pdf", vi.fn(), { signal: controller.signal })).rejects.toThrow("CANCELLED");
    expect(h.outputs).toBe(0); expect(h.downloads).toBe(0); expect(h.raster).toBe(0); clean();
  });
});
