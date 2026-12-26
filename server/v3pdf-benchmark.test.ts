import { describe, expect, it } from "vitest";
import { benchmarkMedian, reportPdfBenchmarkDocument, repeatReportPdfBenchmarks } from "@/utils/reportsHubPdfBenchmark";
import { buildReportSheets, paginateReport } from "@/utils/reportsHubExports";

describe("XM-15-04 parent benchmark preparation only, no browser execution", () => {
  it.each([100, 1000, 5000, 10000])("uses the same complete Arabic dataset as V2 for %s rows", count => {
    const source = reportPdfBenchmarkDocument(count), invoices = source.tables[2].rows;
    expect(invoices).toHaveLength(count); expect(source.salesExport1218?.rowCount).toBe(count);
    expect(source.salesExport1218?.snapshot).toMatch(/^[a-f0-9]{64}$/);
    expect(invoices[0]).toEqual(["1", "عميل عربي اصطناعي طويل الاسم لاختبار التفاف الخلايا رقم 1", 1000]);
    expect(invoices[count - 1][0]).toBe(String(count)); expect(new Set(invoices.map(row => row[0])).size).toBe(count);
    const allRows = paginateReport(source).flatMap(page => page.flatMap(block => block.rows));
    expect(allRows).toEqual(invoices);
    expect(buildReportSheets(source)[3].rows.slice(1)).toEqual(invoices);
    const expected = count * 1000 + count * (count - 1) / 2;
    expect(invoices.reduce((sum, row) => sum + Number(row[2]), 0)).toBe(expected);
  });
  it("calculates medians without mutating observations and rejects missing/reduced repeated measurements", async () => {
    const observations = [100, 30, 10, 40]; expect(benchmarkMedian(observations)).toBe(35); expect(observations).toEqual([100, 30, 10, 40]);
    expect(benchmarkMedian([7, 1, 2])).toBe(2); expect(() => benchmarkMedian([])).toThrow("EMPTY_RUNS");
    await expect(repeatReportPdfBenchmarks(1)).rejects.toThrow("REPEATS");
    expect(() => reportPdfBenchmarkDocument(999)).toThrow("ROW_COUNT");
  });
});
