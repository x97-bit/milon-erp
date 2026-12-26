import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { jsPDF } from "jspdf";
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";
import { buildReportSheets, paginateReport, type ReportDocument } from "@/utils/reportsHubExports";
import { embedReportArabicFont, renderReportVectorPdf, reportVectorUnsupportedReason, vectorCellText, wrapReportVectorText } from "@/utils/reportsHubVectorPdf";

function doc(count = 100): ReportDocument {
  return { key: "sales", storeName: "متجر اختبار معزول", title: "تقرير المبيعات", periodLabel: "2026-12-01 / 2026-12-24", generatedAt: "2026-12-24 15:00",
    salesExport1218: { snapshot: "a".repeat(64), rowCount: count }, metrics: [{ label: "عدد الفواتير", value: String(count) }, { label: "الإجمالي", value: "1,234 IQD / $12.34" }],
    tables: [{ title: "ملخص", columns: [{ label: "البند" }], rows: [] }, { title: "تجميع", columns: [{ label: "الوصف" }], rows: [] },
      { title: "الفواتير", note: "المبالغ الأصلية دون تحويل العملات", columns: [{ label: "رقم", width: 12 }, { label: "العميل", width: 48 }, { label: "مبلغ", kind: "iqd", width: 20 }, { label: "مبلغ", kind: "usd", width: 20 }],
        rows: Array.from({ length: count }, (_, index) => [`INV-${String(index + 1).padStart(6, "0")}`, `عميل عربي رقم ${index + 1} (iPhone 15)`, index + 1000, (index + 1) / 100]) }] };
}
function setup(compress = true) {
  const pdf = new jsPDF({ compress, putOnlyUsedFonts: true });
  const metadata = embedReportArabicFont(pdf, CAIRO_FONT_BASE64)!;
  return { pdf, metadata };
}
const fast = { yieldToUi: async () => {} };

describe("XM-15-04 real text/vector PDF (offline, no browser or database)", () => {
  it("embeds Cairo and shapes Arabic joins/lam-alef; aliases only missing identical isolated glyphs", () => {
    const { pdf, metadata } = setup();
    expect(pdf.processArabic("مرحبا بالعالم")).toBe("ﻣﺮﺣﺒﺎ ﺑﺎﻟﻌﺎﻟﻢ");
    expect(pdf.processArabic("لا")).toBe("ﻻ");
    for (const original of ["متجر اختبار", "إجمالي المبيعات", "أرقام الفواتير", "السَّلَامُ عليكم"]) {
      const shaped = pdf.processArabic(original);
      expect(shaped).not.toBe(original);
      expect([...shaped].every(char => !!metadata.characterToGlyph(char.codePointAt(0)!))).toBe(true);
    }
    expect(metadata.characterToGlyph(0xfe8d)).toBe(metadata.characterToGlyph(0x627));
    expect(metadata.characterToGlyph(0xfe8e)).not.toBe(metadata.characterToGlyph(0x627));
  });

  it("accepts Arabic/Latin mixed text but safely refuses missing Kurdish, emoji, contextual scripts and bidi controls", async () => {
    const { pdf, metadata } = setup();
    expect(await reportVectorUnsupportedReason(doc(), pdf, metadata, fast)).toBeUndefined();
    for (const value of ["هەڵوەشاندنەوە", "السَّلَامُ عليكم", "العربية 😀", "हिन्दी", "abc\u202e123"]) {
      const source = doc(1); source.tables[2].rows[0][1] = value;
      expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBe("unsupported-text-or-font-glyph");
    }
    expect(await reportVectorUnsupportedReason(doc(), pdf, undefined, fast)).toBe("embedded-font-unavailable");
  });

  it("refuses unsupported table shapes and oversized cells without removing them", async () => {
    const { pdf, metadata } = setup(); const source = doc(1);
    source.tables[2].rows[0].push("extra source cell");
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBe("unsupported-table-shape");
    source.tables[2].rows[0].pop(); source.tables[2].rows[0][1] = "س".repeat(4001);
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBe("unsupported-text-or-font-glyph");
    expect(source.tables[2].rows[0][1]).toHaveLength(4001);
  });

  it.each([100, 1000])("generates an actual A4 font-embedded, non-image PDF with every one of %s source rows exactly once", async count => {
    const source = doc(count), before = JSON.stringify(source), { pdf, metadata } = setup();
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBeUndefined();
    const seen: Array<string> = [], progress: number[] = [];
    const text = vi.spyOn(pdf, "text");
    await renderReportVectorPdf(source, pdf, { ...fast, onProgress: value => progress.push(value.completed), onRowRendered: ({ row }) => seen.push(String(row[0])) });
    expect(seen).toEqual(source.tables[2].rows.map(row => String(row[0])));
    expect(new Set(seen).size).toBe(count);
    expect(progress).toEqual(Array.from({ length: paginateReport(source).length + 1 }, (_, index) => index));
    expect(JSON.stringify(source)).toBe(before);
    const bytes = pdf.output("arraybuffer"), output = Buffer.from(bytes).toString("latin1");
    expect(output.startsWith("%PDF-")).toBe(true); expect(output).toContain("/FontFile2"); expect(output).toContain("/ToUnicode");
    expect(output).not.toMatch(/\/Subtype\s*\/Image/);
    const pages = (output.match(/\/Type\s*\/Page\b/g) || []).length;
    expect(pages).toBe(pdf.getNumberOfPages());
    // Logical pagination still drives the progress contract above. Physical
    // vector pages now reflow the same rows; pin both density and readability.
    expect(pages).toBe(count === 1000 ? 24 : 3);
    expect(pages).toBeLessThan(paginateReport(source).length);
    expect(count / pages).toBeLessThanOrEqual(45);
    const boxes = [...output.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
    expect(boxes).toHaveLength(pages);
    expect(boxes.every(box => Math.abs(Number(box[1]) - 595.28) < 0.1 && Math.abs(Number(box[2]) - 841.89) < 0.1)).toBe(true);
    expect(bytes.byteLength).toBeLessThan(count === 1000 ? 2_000_000 : 500_000);
    const numbering = text.mock.calls.filter(call => /^\d+\/\d+$/.test(String(call[0]))).map(call => call[0]);
    expect(numbering).toEqual(Array.from({ length: pages }, (_, index) => `${index + 1}/${pages}`));
    const customer = text.mock.calls.find(call => String(call[0]).includes("عميل"));
    expect(customer?.[3]).toMatchObject({ align: "right", isInputVisual: false, isOutputVisual: true, isInputRtl: true, isOutputRtl: false });
    const amount = text.mock.calls.find(call => call[0] === "1,000");
    expect(amount?.[3]).toMatchObject({ align: "left", isInputRtl: false, isOutputRtl: false });
  }, 30000);

  it.each([5000, 10000])("retains every row and reconciles both currencies in a real %s-row PDF without canvas", async count => {
    const source = doc(count), { pdf, metadata } = setup();
    expect(await reportVectorUnsupportedReason(source, pdf, metadata, fast)).toBeUndefined();
    let rows = 0, iqd = 0, cents = 0; const seen = new Set<string>();
    await renderReportVectorPdf(source, pdf, { ...fast, onRowRendered: ({ row }) => {
      rows++; seen.add(String(row[0])); iqd += Number(row[2]); cents += Math.round(Number(row[3]) * 100);
    } });
    expect(rows).toBe(count); expect(seen.size).toBe(count);
    expect(iqd).toBe(source.tables[2].rows.reduce((sum, row) => sum + Number(row[2]), 0));
    expect(cents).toBe(source.tables[2].rows.reduce((sum, row) => sum + Math.round(Number(row[3]) * 100), 0));
    const bytes = pdf.output("arraybuffer"), output = Buffer.from(bytes).toString("latin1");
    expect(output.startsWith("%PDF-")).toBe(true); expect(output).toContain("/FontFile2"); expect(output).not.toMatch(/\/Subtype\s*\/Image/);
    expect((output.match(/\/Type\s*\/Page\b/g) || []).length).toBe(pdf.getNumberOfPages());
    expect(bytes.byteLength).toBeLessThan(10_000_000);
  }, 45000);

  it("independently reads actual PDF bytes and reconciles unique IDs and both currency columns", async () => {
    const source = doc(10), { pdf } = setup();
    await renderReportVectorPdf(source, pdf, fast);
    const bytes = Buffer.from(pdf.output("arraybuffer"));
    const extracted = execFileSync("/usr/bin/pdftotext", ["-raw", "-", "-"], { input: bytes, encoding: "utf8", maxBuffer: 200_000 })
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
    const identifiers = extracted.match(/INV-\d{6}/g) ?? [];
    expect(identifiers).toEqual(source.tables[2].rows.map(row => row[0]));
    expect(new Set(identifiers).size).toBe(10);
    for (const row of source.tables[2].rows) {
      expect(extracted).toContain(vectorCellText(row[2], "iqd"));
      expect(extracted).toContain(vectorCellText(row[3], "usd"));
    }
    expect(extracted).toMatch(/[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufeff]/);
    // Raw extraction follows PDF drawing order. Layout extraction reconstructs
    // RTL spatial reading order independently of jsPDF's content stream order.
    const layout = execFileSync("/usr/bin/pdftotext", ["-layout", "-", "-"], { input: bytes, encoding: "utf8", maxBuffer: 200_000 })
      .normalize("NFKC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
    expect(layout).toContain("متجر اختبار معزول"); expect(layout).toContain("تقرير المبيعات");
  });

  it("keeps monetary formatting identical to existing exporter and never converts or rounds source values", () => {
    expect(vectorCellText(1234.4, "iqd")).toBe("1,234"); expect(vectorCellText(12.345, "usd")).toBe("12.35");
    expect(vectorCellText(-1.234, "usd")).toBe("-1.23"); expect(vectorCellText(7, "signed")).toBe("+7");
    expect(vectorCellText(null, "text")).toBe("—"); expect(vectorCellText("<script>&", "text")).toBe("<script>&");
    const source = doc(10), before = buildReportSheets(source);
    const totalIQD = source.tables[2].rows.reduce((sum, row) => sum + Number(row[2]), 0);
    const totalCents = source.tables[2].rows.reduce((sum, row) => sum + Math.round(Number(row[3]) * 100), 0);
    expect(totalIQD).toBe(10045); expect(totalCents).toBe(55); expect(buildReportSheets(source)).toEqual(before);
  });

  it("wraps long identifiers without dropped characters and paginates a tall row without duplication", async () => {
    const { pdf } = setup(); pdf.setFontSize(8);
    const identifier = "IMEI0123456789".repeat(25), lines = wrapReportVectorText(pdf, identifier, 16);
    expect(lines.join("")).toBe(identifier); expect(lines.every(line => pdf.getTextWidth(line) <= 16)).toBe(true);
    expect(() => wrapReportVectorText(pdf, "M", 0.01)).toThrow("COLUMN_TOO_NARROW");
    const source = doc(1); source.tables[2].rows[0][1] = "عربي ".repeat(700).trim();
    const seen = vi.fn(); await renderReportVectorPdf(source, pdf, { ...fast, onRowRendered: seen });
    expect(pdf.getNumberOfPages()).toBeGreaterThan(paginateReport(source).length);
    expect(seen).toHaveBeenCalledTimes(1); expect(seen.mock.calls[0][0].row).toBe(source.tables[2].rows[0]);
  });

  it("yields and cancels in preflight as well as between rows without treating cancellation as compatibility fallback", async () => {
    const { pdf, metadata } = setup(), controller = new AbortController(), yielded = vi.fn(async () => controller.abort());
    await expect(reportVectorUnsupportedReason(doc(1000), pdf, metadata, { signal: controller.signal, yieldToUi: yielded })).rejects.toThrow("CANCELLED");
    expect(yielded).toHaveBeenCalledTimes(1);
    const second = new AbortController(); let rows = 0;
    await expect(renderReportVectorPdf(doc(100), pdf, { ...fast, signal: second.signal, onRowRendered: () => { if (++rows === 3) second.abort(); } })).rejects.toMatchObject({ name: "AbortError" });
    expect(rows).toBe(3);
  });

  it("propagates rendering/progress failures rather than silently rerendering and downloading incomplete output", async () => {
    const { pdf } = setup();
    await expect(renderReportVectorPdf(doc(10), pdf, { ...fast, onProgress: value => { if (value.completed === 1) throw new Error("PAGE_FAILURE"); } })).rejects.toThrow("PAGE_FAILURE");
  });
});
