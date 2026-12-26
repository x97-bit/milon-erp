/** Parent-only offline browser entry. Bundle with the existing esbuild aliases;
 * no app import, network, RPC, database or file writes. Physical counts/bytes
 * come from serialized PDF objects, not pagination estimates. */
import { benchmarkMedian, benchmarkReportPdf } from "./reportsHubPdfBenchmark";
import type { ReportPdfLayout, ReportPdfOrientation } from "./v4pdfLayout";

export async function benchmarkV4ReportPdf(count: number, options: Parameters<typeof benchmarkReportPdf>[1] = {}) {
  return benchmarkReportPdf(count, { ...options, renderer: options.renderer ?? "vector" });
}

export async function repeatV4ReportPdfLayouts(repeats = 3, options: { orientation?: ReportPdfOrientation; sampleMemory?: () => number | null } = {}) {
  if (!Number.isSafeInteger(repeats) || repeats < 3 || repeats > 9) throw new Error("BENCHMARK_REPEATS");
  const results = [];
  for (const count of [100, 1000, 5000, 10000]) {
    for (const layout of ["compact", "standard", "print"] as ReportPdfLayout[]) {
      const runs = [];
      for (let index = 0; index < repeats; index++) {
        const result = await benchmarkV4ReportPdf(count, { ...options, layout });
        if (result.error || result.chosenRenderer !== "vector" || !result.complete || !result.reconciled) throw new Error(`BENCHMARK_RUN_FAILED:${JSON.stringify(result)}`);
        runs.push(result);
      }
      results.push({ count, layout, runs, medianDurationMs: benchmarkMedian(runs.map(run => run.durationMs)),
        medianBytes: benchmarkMedian(runs.map(run => run.pdf!.bytes)), pages: runs.map(run => run.pdf!.pages),
        peakHeapBytes: Math.max(...runs.map(run => run.peakHeapBytes ?? 0)) || null,
        peakExternalBytes: Math.max(...runs.map(run => run.peakExternalBytes ?? 0)) || null,
        complete: runs.every(run => run.complete), reconciled: runs.every(run => run.reconciled) });
    }
  }
  return results;
}

export function installV4ReportPdfBenchmark(target: Window & typeof globalThis) {
  Object.assign(target, { v4pdfBenchmark: benchmarkV4ReportPdf, v4pdfRepeatLayouts: repeatV4ReportPdfLayouts });
}
