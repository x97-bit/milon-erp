import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { jsPDF } from "jspdf";
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";
import { buildReportSheets, paginateReport, type ReportDocument } from "@/utils/reportsHubExports";
import { reportPdfBenchmarkDocument } from "@/utils/reportsHubPdfBenchmark";
import { embedReportArabicFont, renderReportVectorPdf, reportVectorUnsupportedReason, vectorCellText } from "@/utils/reportsHubVectorPdf";
import { reportVectorColumnWidths, reportVectorLayout, reportVectorOrientation, type ReportPdfLayout } from "@/utils/v4pdfLayout";

const fast = { yieldToUi: async () => {} };
function setup(source: ReportDocument, layout: ReportPdfLayout = "compact", orientation?: "portrait" | "landscape") {
  const options = { ...fast, layout, orientation };
  const pdf = new jsPDF({ orientation: reportVectorOrientation(source, options), unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  return { pdf, options, metadata: embedReportArabicFont(pdf, CAIRO_FONT_BASE64)! };
}
function extracted(pdf: jsPDF, mode = "-raw") {
  return execFileSync("/usr/bin/pdftotext", [mode, "-", "-"], { input: Buffer.from(pdf.output("arraybuffer")), encoding: "utf8", maxBuffer: 4_000_000 })
    .normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

// Actual PDF page trees, not an estimated row budget or a hash surrogate.
describe("V4 PDF measured density and Arabic preservation (offline)", () => {
  it("reserves declared partial widths and retains proportional complete custom weights", () => {
    expect(reportVectorColumnWidths([{ label: "رقم" }, { label: "عميل", width: 60 }, { label: "قيمة" }], 190)).toEqual([38, 114, 38]);
    expect(reportVectorColumnWidths([{ label: "a", width: 1 }, { label: "b", width: 3 }], 180)).toEqual([45, 135]);
    expect(reportVectorColumnWidths([], 190)).toEqual([]);
    expect(reportVectorColumnWidths([{ label: "a", width: NaN }, { label: "b", width: -1 }], 180)).toEqual([90, 90]);
  });

  it.each([[100, 8, 5], [1000, 74, 40], [5000, 370, 195], [10000, 741, 385]])(
    "reduces actual default pages for the unchanged V3 %s-row benchmark (previous %s pages)", async (count, previous, maximum) => {
      const source = reportPdfBenchmarkDocument(count), before = JSON.stringify(source), sheets = buildReportSheets(source);
      const { pdf, metadata } = setup(source); const progress: number[] = [];
      expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBeUndefined();
      let total = 0, amount = 0; const ids: string[] = [];
      // No layout supplied: this is the active application's large-report default.
      await renderReportVectorPdf(source, pdf, { ...fast, onProgress: value => progress.push(value.completed), onRowRendered: ({ table, row }) => {
        if (table === source.tables[2]) { total++; ids.push(String(row[0])); amount += Number(row[2]); }
      } });
      expect(total).toBe(count); expect(ids).toEqual(source.tables[2].rows.map(row => String(row[0]))); expect(new Set(ids).size).toBe(count);
      expect(amount).toBe(source.tables[2].rows.reduce((sum, row) => sum + Number(row[2]), 0));
      expect(JSON.stringify(source)).toBe(before); expect(buildReportSheets(source)).toEqual(sheets);
      expect(progress).toEqual(Array.from({ length: paginateReport(source).length + 1 }, (_, index) => index));
      const output = Buffer.from(pdf.output("arraybuffer")).toString("latin1");
      expect(output.startsWith("%PDF-")).toBe(true); expect(output).toContain("/FontFile2"); expect(output).toContain("/ToUnicode"); expect(output).not.toMatch(/\/Subtype\s*\/Image/);
      const actual = (output.match(/\/Type\s*\/Page\b/g) ?? []).length;
      expect(actual).toBe(pdf.getNumberOfPages()); expect(actual).toBeLessThan(previous); expect(actual).toBeLessThanOrEqual(maximum);
      expect(output.length).toBeLessThan(2_000_000);
      console.info("V4PDF_OFFLINE", JSON.stringify({ count, layout: "compact", pages: actual, bytes: output.length, previousPages: previous, renderedRows: total, renderedIQD: amount }));
    }, 60000);

  it.each(["compact", "standard", "print"] as const)("keeps every mixed-currency source, readable font, page headers and numbering in %s", async layout => {
    const source = reportPdfBenchmarkDocument(100); source.tables[2] = {
      title: "الفواتير", note: "مرجع المرتجع RETURN-REF-0001", columns: [
        { label: "رقم", width: 20 }, { label: "العميل", width: 40 }, { label: "مبلغ", kind: "iqd", width: 20 }, { label: "مبلغ", kind: "usd", width: 20 }],
      rows: Array.from({ length: 100 }, (_, i) => [`INV-${String(i + 1).padStart(6, "0")}`, `عميل عربي رقم ${i + 1} (iPhone 15)`, 150000 + i, (1234 + i) / 100]) };
    const before = JSON.stringify(source), { pdf, metadata, options } = setup(source, layout);
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, options)).toBeUndefined();
    const text = vi.spyOn(pdf, "text"), font = vi.spyOn(pdf, "setFontSize"), seen = vi.fn();
    await renderReportVectorPdf(source, pdf, { ...options, onRowRendered: seen });
    expect(seen).toHaveBeenCalledTimes(100); expect(JSON.stringify(source)).toBe(before);
    const raw = extracted(pdf), rtl = extracted(pdf, "-layout");
    expect(raw.match(/INV-\d{6}/g)).toEqual(source.tables[2].rows.map(row => row[0]));
    for (const row of source.tables[2].rows) { expect(raw).toContain(vectorCellText(row[2], "iqd")); expect(raw).toContain(vectorCellText(row[3], "usd")); }
    expect(rtl).toContain(source.storeName); expect(rtl).toContain(source.title); expect(raw).toContain("RETURN-REF-0001");
    expect(text.mock.calls.filter(call => String(call[0]).includes("RETURN-REF-0001"))).toHaveLength(1);
    expect(text.mock.calls.filter(call => call[0] === source.storeName)).toHaveLength(pdf.getNumberOfPages());
    const numbers = text.mock.calls.filter(call => /^\d+\/\d+$/.test(String(call[0]))).map(call => call[0]);
    expect(numbers).toEqual(Array.from({ length: pdf.getNumberOfPages() }, (_, i) => `${i + 1}/${pdf.getNumberOfPages()}`));
    expect(Math.min(...font.mock.calls.map(call => call[0]))).toBeGreaterThanOrEqual(7.5);
    expect(reportVectorLayout(pdf, options).fontSize).toBeGreaterThanOrEqual(8.5);
    const customer = text.mock.calls.find(call => String(call[0]).includes("عميل عربي"));
    expect(customer?.[3]).toMatchObject({ align: "right", isInputRtl: true, isOutputRtl: false });
    expect(text.mock.calls.find(call => call[0] === "150,000")?.[3]).toMatchObject({ align: "left", isInputRtl: false });
    const geometry = reportVectorLayout(pdf, options);
    for (const call of text.mock.calls) { expect(Number(call[2])).toBeGreaterThan(0); expect(Number(call[2])).toBeLessThan(geometry.height); }
  });

  it("makes standard and print more spacious without discarding rows or changing totals", async () => {
    const source = reportPdfBenchmarkDocument(1000), pages: number[] = [];
    for (const layout of ["compact", "standard", "print"] as const) {
      const { pdf, options } = setup(source, layout); const seen = vi.fn();
      await renderReportVectorPdf(source, pdf, { ...options, onRowRendered: seen }); pages.push(pdf.getNumberOfPages()); expect(seen).toHaveBeenCalledTimes(1000);
    }
    expect(pages[0]).toBeLessThan(pages[1]); expect(pages[1]).toBeLessThan(pages[2]); expect(pages[2]).toBeLessThan(74);
  }, 30000);

  it("selects landscape for wide tables and respects an explicit portrait choice", async () => {
    const source = reportPdfBenchmarkDocument(100); source.tables[2].columns = Array.from({ length: 8 }, (_, i) => ({ label: `عمود ${i}` }));
    source.tables[2].rows = Array.from({ length: 100 }, (_, i) => Array.from({ length: 8 }, (_, j) => `C${j}-${i}`));
    expect(reportVectorOrientation(source)).toBe("landscape"); expect(reportVectorOrientation(source, { orientation: "portrait" })).toBe("portrait");
    for (const orientation of ["portrait", "landscape"] as const) {
      const { pdf, metadata, options } = setup(source, "print", orientation);
      expect(await reportVectorUnsupportedReason(source, pdf, metadata, options)).toBeUndefined();
      const seen = vi.fn(); await renderReportVectorPdf(source, pdf, { ...options, onRowRendered: seen }); expect(seen).toHaveBeenCalledTimes(100);
      const bytes = Buffer.from(pdf.output("arraybuffer")).toString("latin1"), boxes = [...bytes.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
      expect(boxes).toHaveLength(pdf.getNumberOfPages()); expect(boxes.every(box => orientation === "landscape" ? Number(box[1]) > Number(box[2]) : Number(box[1]) < Number(box[2]))).toBe(true);
      expect(extracted(pdf)).toContain("C7-99");
    }
  });

  it("keeps ordinary wrapped rows intact and carries every line of a pathological tall row exactly once", async () => {
    const source = reportPdfBenchmarkDocument(100); source.tables[2].columns = [{ label: "رقم", width: 20 }, { label: "النص", width: 80 }];
    source.tables[2].rows = Array.from({ length: 100 }, (_, i) => [`ROW-${i}`, `عربي WRAP${String(i).padStart(4, "0")} `.repeat(15)]);
    const { pdf, options } = setup(source), originalText = pdf.text.bind(pdf);
    const drawn: Array<{ value: string; page: number }> = [];
    vi.spyOn(pdf, "text").mockImplementation(((...args: Parameters<typeof pdf.text>) => {
      drawn.push({ value: String(args[0]), page: pdf.internal.getCurrentPageInfo().pageNumber });
      return originalText(...args);
    }) as typeof pdf.text);
    await renderReportVectorPdf(source, pdf, options);
    // Each normal row's ID and Arabic lines have exactly one page context.
    for (let index = 0; index < 100; index++) {
      const id = drawn.filter(call => call.value === `ROW-${index}`);
      const body = drawn.filter(call => call.value.includes(`WRAP${String(index).padStart(4, "0")}`));
      expect(id).toHaveLength(1); expect(body.length).toBeGreaterThan(1);
      expect(new Set([...id, ...body].map(call => call.page)).size).toBe(1);
    }
    const tall = reportPdfBenchmarkDocument(100); tall.tables[2].rows = [["TALL-ID", Array.from({ length: 500 }, (_, i) => `TOKEN${String(i).padStart(4, "0")}`).join(" "), 12345]]; tall.salesExport1218!.rowCount = 1;
    const second = setup(tall), seen = vi.fn(); await renderReportVectorPdf(tall, second.pdf, { ...second.options, onRowRendered: seen });
    expect(second.pdf.getNumberOfPages()).toBeGreaterThan(1); expect(seen).toHaveBeenCalledTimes(1);
    const raw = extracted(second.pdf); expect(raw.match(/TOKEN\d{4}/g)).toEqual(Array.from({ length: 500 }, (_, i) => `TOKEN${String(i).padStart(4, "0")}`)); expect(raw.match(/TALL-ID/g)).toHaveLength(1);
  });

  it.each(["compact", "standard", "print"] as const)("preserves fallback, cancellation and propagated failures under %s", async layout => {
    const source = reportPdfBenchmarkDocument(100), { pdf, metadata, options } = setup(source, layout);
    source.tables[2].rows[99][1] = "السَّلَامُ عليكم";
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, options)).toBe("unsupported-text-or-font-glyph");
    source.tables[2].rows[99][1] = "عميل عربي";
    const controller = new AbortController(); let rows = 0;
    await expect(renderReportVectorPdf(source, pdf, { ...options, signal: controller.signal, onRowRendered: () => { if (++rows === 3) controller.abort(); } })).rejects.toMatchObject({ name: "AbortError" }); expect(rows).toBe(3);
    const second = setup(source, layout);
    await expect(renderReportVectorPdf(source, second.pdf, { ...options, onRowRendered: () => { throw new Error("ROW_OBSERVER_FAILED"); } })).rejects.toThrow("ROW_OBSERVER_FAILED");
  });
});
