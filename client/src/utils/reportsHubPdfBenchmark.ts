/** Offline synthetic browser probe for the parent runner. Not imported by the
 * application. Bundle this entry with the existing esbuild alias for @, then
 * call installReportPdfBenchmark(window) inside the parent's isolated page.
 * No RPC, fetch, database, credentials or file writes are performed here.
 */
import { downloadReportPdf, paginateReport, type ReportDocument, type ReportPdfOptions } from "./reportsHubExports";

export function reportPdfBenchmarkDocument(count: number): ReportDocument {
  if (![100, 1000, 5000, 10000].includes(count)) throw new Error("BENCHMARK_ROW_COUNT");
  return { key: "sales", title: "تقرير المبيعات الاصطناعي", storeName: "متجر اختبار معزول", periodLabel: "2026-12", generatedAt: "2026-12-24",
    metrics: [{ label: "عدد الفواتير", value: String(count) }], salesExport1218: { rowCount: count, snapshot: "a".repeat(64) },
    tables: [{ title: "ملخص", columns: [{ label: "وصف" }], rows: [] }, { title: "تجميع", columns: [{ label: "وصف" }], rows: [] },
      { title: "الفواتير", columns: [{ label: "رقم" }, { label: "العميل", width: 60 }, { label: "القيمة", kind: "iqd" }],
        rows: Array.from({ length: count }, (_, index) => [String(index + 1), `عميل عربي اصطناعي طويل الاسم لاختبار التفاف الخلايا رقم ${index + 1}`, 1000 + index]) }] };
}

type ProbeOptions = {
  renderer?: ReportPdfOptions["renderer"];
  layout?: ReportPdfOptions["layout"];
  orientation?: ReportPdfOptions["orientation"];
  signal?: AbortSignal;
  /** Parent can inject CDP/process sampling independently. JS heap is not RSS. */
  sampleMemory?: () => number | null;
  /** Opt-in only: exact PDF bytes for a parent-side pdftotext audit, not logs. */
  capturePdf?: (blob: Blob) => void | Promise<void>;
};
export async function benchmarkReportPdf(count: number, options: ProbeOptions = {}) {
  const report = reportPdfBenchmarkDocument(count), sourceBefore = JSON.stringify(report);
  const started = performance.now(); let lastTick = started, maxGapMs = 0, ticks = 0, peakHeapBytes: number | null = null;
  let peakExternalBytes: number | null = null, progress = 0, total = 0, verifyCalls = 0, downloads = 0, maxDomPages = 0;
  let generationDurationMs: number | undefined;
  let renderedRows = 0, renderedIQD = 0, chosenRenderer = "", fallbackReason = "", error = "";
  const seen = new Set<string>(), blobs: Blob[] = [];
  const expectedIQD = report.tables[2].rows.reduce((sum, row) => sum + Number(row[2]), 0);
  const createUrl = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function (object: Blob | MediaSource) {
    if (object instanceof Blob && object.type === "application/pdf") blobs.push(object);
    return createUrl.call(URL, object);
  };
  HTMLAnchorElement.prototype.click = function () { if (this.download) { downloads++; return; } return click.call(this); };
  const sample = () => {
    const now = performance.now(); maxGapMs = Math.max(maxGapMs, now - lastTick); lastTick = now; ticks++;
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    if (heap !== undefined) peakHeapBytes = Math.max(peakHeapBytes ?? 0, heap);
    const external = options.sampleMemory?.(); if (external != null) peakExternalBytes = Math.max(peakExternalBytes ?? 0, external);
    for (const frame of Array.from(document.querySelectorAll("iframe"))) maxDomPages = Math.max(maxDomPages, frame.contentDocument?.querySelectorAll(".page").length ?? 0);
  };
  const timer = setInterval(sample, 10);
  let pdf: null | { header: string; bytes: number; pages: number; a4: boolean; embeddedFont: boolean; images: boolean } = null;
  try {
    await downloadReportPdf(report, `v3pdf-${options.renderer ?? "auto"}-${count}.pdf`, async () => {
      verifyCalls++; if (JSON.stringify(report) !== sourceBefore) throw new Error("BENCHMARK_SOURCE_CHANGED");
    }, { renderer: options.renderer, layout: options.layout, orientation: options.orientation, signal: options.signal,
      onRenderer: selected => { chosenRenderer = selected.renderer; fallbackReason = selected.fallbackReason || ""; },
      onProgress: value => { progress = value.completed; total = value.total; },
      onRowRendered: ({ table, row }) => { if (table === report.tables[2]) { renderedRows++; seen.add(String(row[0])); renderedIQD += Number(row[2]); } } });
    // Capture the final synchronous serialization interval too, not just timer ticks.
    sample();
    generationDurationMs = performance.now() - started;
    clearInterval(timer);
    if (blobs.length === 1) {
      const bytes = await blobs[0].arrayBuffer(), text = new TextDecoder("latin1").decode(bytes);
      const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
      pdf = { header: text.slice(0, 5), bytes: bytes.byteLength, pages: (text.match(/\/Type\s*\/Page\b/g) || []).length,
        a4: boxes.length > 0 && boxes.every(box => Math.abs(Math.min(Number(box[1]), Number(box[2])) - 595.28) < 0.1 && Math.abs(Math.max(Number(box[1]), Number(box[2])) - 841.89) < 0.1),
        embeddedFont: text.includes("/FontFile2"), images: /\/Subtype\s*\/Image/.test(text) };
      await options.capturePdf?.(blobs[0]);
    }
  } catch (caught) { error = caught instanceof Error ? caught.message : String(caught); }
  finally { clearInterval(timer); URL.createObjectURL = createUrl; HTMLAnchorElement.prototype.click = click; }
  const result = { count, requestedRenderer: options.renderer ?? "auto", requestedLayout: options.layout ?? "compact", requestedOrientation: options.orientation ?? "auto", chosenRenderer, fallbackReason,
    durationMs: generationDurationMs ?? performance.now() - started, maxGapMs, ticks, peakHeapBytes, peakExternalBytes, progress, total,
    expectedLogicalPages: paginateReport(report).length, maxDomPages, verifyCalls, downloads, error, pdf,
    renderedRows, uniqueRenderedRows: seen.size, expectedIQD, renderedIQD,
    complete: renderedRows === count && seen.size === count && report.tables[2].rows.every(row => seen.has(String(row[0]))),
    reconciled: expectedIQD === renderedIQD, sourceUnchanged: JSON.stringify(report) === sourceBefore,
    cleanup: document.querySelectorAll("iframe,[data-report-pdf-progress]").length === 0 };
  if (!error && (!result.complete || !result.reconciled || !result.sourceUnchanged || !result.cleanup || downloads !== 1 || verifyCalls !== 1 || pdf?.header !== "%PDF-" || !pdf?.a4 || progress !== total)) {
    throw new Error(`BENCHMARK_CONTRACT_FAILED:${JSON.stringify(result)}`);
  }
  return result;
}

export function benchmarkMedian(values: number[]): number {
  if (!values.length) throw new Error("BENCHMARK_EMPTY_RUNS");
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
export async function repeatReportPdfBenchmarks(repeats = 3, options: Omit<ProbeOptions, "renderer"> = {}) {
  if (!Number.isSafeInteger(repeats) || repeats < 3 || repeats > 9) throw new Error("BENCHMARK_REPEATS");
  const groups = [];
  // Same immutable dataset on both engines; no global app-default changes.
  // The first iteration is retained, not silently excluded as a warmup.
  for (const count of [100, 1000, 5000, 10000]) {
    for (const renderer of ["raster", "vector"] as const) {
      const runs = [];
      for (let index = 0; index < repeats; index++) {
        const result = await benchmarkReportPdf(count, { ...options, renderer });
        if (result.error || result.chosenRenderer !== renderer) throw new Error(`BENCHMARK_RUN_FAILED:${JSON.stringify(result)}`);
        runs.push(result);
      }
      groups.push({ count, renderer, runs, medianDurationMs: benchmarkMedian(runs.map(run => run.durationMs)),
        medianBytes: benchmarkMedian(runs.map(run => run.pdf!.bytes)), longestUiIntervalMs: Math.max(...runs.map(run => run.maxGapMs)),
        peakHeapBytes: Math.max(...runs.map(run => run.peakHeapBytes ?? 0)) || null,
        peakExternalBytes: Math.max(...runs.map(run => run.peakExternalBytes ?? 0)) || null,
        pages: runs.map(run => run.pdf!.pages), complete: runs.every(run => run.complete), reconciled: runs.every(run => run.reconciled) });
    }
  }
  return groups;
}
export function installReportPdfBenchmark(target: Window & typeof globalThis) {
  Object.assign(target, { v3pdfBenchmark: benchmarkReportPdf, v3pdfRepeatBenchmarks: repeatReportPdfBenchmarks });
}
