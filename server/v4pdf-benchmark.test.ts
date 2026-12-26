import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/utils/reportsHubPdfBenchmark", () => ({ benchmarkReportPdf: h.run, benchmarkMedian: (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)];
} }));
import { benchmarkV4ReportPdf, installV4ReportPdfBenchmark, repeatV4ReportPdfLayouts } from "@/utils/v4pdfBenchmark";
beforeEach(() => {
  h.run.mockReset().mockImplementation(async (count, options) => ({ count, chosenRenderer: options.renderer, requestedLayout: options.layout,
    error: "", complete: true, reconciled: true, durationMs: 10, pdf: { bytes: 1000, pages: 3 }, peakHeapBytes: 100, peakExternalBytes: 200 }));
});
describe("V4 PDF parent benchmark contract only (no Chromium)", () => {
  it("passes through selected layout, orientation and memory/capture hooks without inventing measurements", async () => {
    const sampleMemory = vi.fn(), capturePdf = vi.fn();
    await benchmarkV4ReportPdf(100, { layout: "print", orientation: "landscape", sampleMemory, capturePdf });
    expect(h.run).toHaveBeenCalledWith(100, { renderer: "vector", layout: "print", orientation: "landscape", sampleMemory, capturePdf });
    await benchmarkV4ReportPdf(100, { renderer: "raster" }); expect(h.run).toHaveBeenLastCalledWith(100, { renderer: "raster" });
  });
  it("retains every repeated result for all four identical datasets and three layouts", async () => {
    const groups = await repeatV4ReportPdfLayouts(3, { orientation: "portrait" });
    expect(groups).toHaveLength(12); expect(h.run).toHaveBeenCalledTimes(36);
    expect(groups.map(group => [group.count, group.layout])).toEqual([100, 1000, 5000, 10000].flatMap(count => ["compact", "standard", "print"].map(layout => [count, layout])));
    for (const group of groups) { expect(group.runs).toHaveLength(3); expect(group.pages).toEqual([3, 3, 3]); expect(group.complete).toBe(true); expect(group.reconciled).toBe(true); }
  });
  it.each([0, 1, 2, 10, 3.5])("refuses %s repeats before running any measurement", async repeats => {
    await expect(repeatV4ReportPdfLayouts(repeats)).rejects.toThrow("REPEATS"); expect(h.run).not.toHaveBeenCalled();
  });
  it.each([{ error: "font failed" }, { chosenRenderer: "raster" }, { complete: false }, { reconciled: false }])("does not summarize an unsuccessful run as acceptance (%j)", async failure => {
    h.run.mockResolvedValueOnce({ chosenRenderer: "vector", error: "", complete: true, reconciled: true, ...failure });
    await expect(repeatV4ReportPdfLayouts(3)).rejects.toThrow("RUN_FAILED"); expect(h.run).toHaveBeenCalledTimes(1);
  });
  it("installs only the explicit parent V4 probe names", () => {
    const target = {} as Window & typeof globalThis; installV4ReportPdfBenchmark(target);
    expect(Object.keys(target)).toEqual(["v4pdfBenchmark", "v4pdfRepeatLayouts"]);
  });
});
