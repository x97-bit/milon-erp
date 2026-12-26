/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadReportPdf } from "@/utils/reportsHubExports";
import { reportPdfBenchmarkDocument } from "@/utils/reportsHubPdfBenchmark";

const h = vi.hoisted(() => ({ pdfs: [] as any[], events: [] as string[], raster: 0, downloads: 0 }));
vi.mock("jspdf", async importOriginal => {
  const actual = await importOriginal<typeof import("jspdf")>();
  return { ...actual, default: function (options: any) {
    const pdf = new actual.jsPDF(options); h.pdfs.push(pdf);
    const output = pdf.output.bind(pdf);
    pdf.output = ((...args: any[]) => { h.events.push("serialize"); return (output as any)(...args); }) as typeof pdf.output;
    return pdf;
  } };
});
vi.mock("html2canvas", () => ({ default: vi.fn(async () => { h.raster++; throw new Error("RASTER_COMPATIBILITY_PATH_REACHED"); }) }));
const fast = { yieldToUi: async () => {} };
beforeEach(() => {
  Object.assign(h, { pdfs: [], events: [], raster: 0, downloads: 0 });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { h.downloads++; h.events.push("download"); });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:synthetic-v4") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });
const cleaned = () => expect(document.querySelectorAll("iframe,[data-report-pdf-progress]")).toHaveLength(0);

describe("V4 PDF active download integration (offline DOM, actual jsPDF)", () => {
  it.each(["compact", "standard", "print"] as const)("uses selected %s layout at 100 rows and revalidates after serialization before download", async layout => {
    const report = reportPdfBenchmarkDocument(100), before = JSON.stringify(report), seen = vi.fn(), renderer = vi.fn();
    const verify = vi.fn(async () => { h.events.push("verify"); expect(h.events).toEqual(["serialize", "verify"]); expect(h.downloads).toBe(0); });
    await downloadReportPdf(report, "synthetic.pdf", verify, { ...fast, layout, onRowRendered: seen, onRenderer: renderer });
    expect(renderer).toHaveBeenCalledWith({ renderer: "vector" }); expect(seen).toHaveBeenCalledTimes(100); expect(h.raster).toBe(0);
    expect(h.events).toEqual(["serialize", "verify", "download"]); expect(verify).toHaveBeenCalledTimes(1); expect(JSON.stringify(report)).toBe(before);
    const pdf = h.pdfs[0]; expect(pdf.getNumberOfPages()).toBeLessThan(8); expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(210, 1); cleaned();
  });

  it("defaults to compact in the unchanged large-report download call", async () => {
    const seen = vi.fn(); await downloadReportPdf(reportPdfBenchmarkDocument(1000), "default.pdf", vi.fn(), { ...fast, onRowRendered: seen });
    expect(seen).toHaveBeenCalledTimes(1000); expect(h.pdfs[0].getNumberOfPages()).toBeLessThan(74); expect(h.raster).toBe(0); expect(h.downloads).toBe(1); cleaned();
  });

  it("creates actual landscape pages and retains the explicit portrait override", async () => {
    for (const orientation of ["landscape", "portrait"] as const) {
      await downloadReportPdf(reportPdfBenchmarkDocument(100), "orientation.pdf", vi.fn(), { ...fast, layout: "print", orientation });
      const pdf = h.pdfs.at(-1); expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(orientation === "landscape" ? 297 : 210, 1);
      expect(pdf.internal.pageSize.getHeight()).toBeCloseTo(orientation === "landscape" ? 210 : 297, 1); cleaned();
    }
    expect(h.downloads).toBe(2); expect(h.raster).toBe(0);
  });

  it.each(["changed", "abort", "observer"] as const)("does not expose PDF bytes or substitute raster when %s interrupts a selected layout", async mode => {
    const controller = new AbortController();
    const verify = vi.fn(async () => { if (mode === "changed") throw new Error("SALES_EXPORT_CHANGED"); if (mode === "abort") controller.abort(); });
    await expect(downloadReportPdf(reportPdfBenchmarkDocument(100), "blocked.pdf", verify, { ...fast, layout: "print", signal: controller.signal,
      onRowRendered: () => { if (mode === "observer") throw new Error("ROW_CALLBACK_FAILED"); } })).rejects.toThrow(mode === "changed" ? "CHANGED" : mode === "abort" ? "CANCELLED" : "CALLBACK_FAILED");
    expect(h.downloads).toBe(0); expect(h.raster).toBe(0); cleaned();
  });

  it("refuses missing verification and incomplete sales before constructing any PDF", async () => {
    const report = reportPdfBenchmarkDocument(100);
    await expect(downloadReportPdf(report, "invalid.pdf", undefined, { ...fast, layout: "compact" })).rejects.toThrow("VERIFICATION_REQUIRED");
    await expect(downloadReportPdf({ ...report, truncated: true }, "invalid.pdf", vi.fn(), { ...fast, layout: "print" })).rejects.toThrow("INCOMPLETE");
    expect(h.pdfs).toHaveLength(0); expect(h.downloads).toBe(0); cleaned();
  });

  it("keeps unsupported vocalized Arabic on the compatibility renderer instead of discarding text", async () => {
    const report = reportPdfBenchmarkDocument(100); report.tables[2].rows[99][1] = "السَّلَامُ عليكم";
    const before = JSON.stringify(report), renderer = vi.fn();
    await expect(downloadReportPdf(report, "fallback.pdf", vi.fn(), { ...fast, layout: "compact", onRenderer: renderer })).rejects.toThrow("RASTER_COMPATIBILITY_PATH_REACHED");
    expect(renderer).toHaveBeenCalledWith({ renderer: "raster", fallbackReason: "unsupported-text-or-font-glyph" }); expect(h.raster).toBe(1);
    expect(JSON.stringify(report)).toBe(before); expect(h.downloads).toBe(0); cleaned();
  });
});
