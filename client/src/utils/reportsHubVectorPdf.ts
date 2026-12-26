import type { jsPDF } from "jspdf";
import type { ReportCell, ReportColumn, ReportDocument, ReportPdfOptions, ReportTable } from "./reportsHubExports";
import { formatCount, formatSigned, paginateReport } from "./reportsHubExports";
import { reportVectorColumnWidths, reportVectorLayout } from "./v4pdfLayout";

const FONT = "MilonReportCairo";
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function check(signal?: AbortSignal) {
  if (signal?.aborted) { const error = new Error("REPORT_PDF_CANCELLED"); error.name = "AbortError"; throw error; }
}

type FontMetadata = {
  characterToGlyph: (code: number) => number;
  cmap: { unicode: { codeMap: Record<number, number> } };
};

/** Per-document font only. Cairo's subset lacks a few *isolated* presentation
 * codepoints although it contains their identical base glyph. Alias only those
 * proven isolated by jsPDF's Arabic shaper; never replace joining forms.
 */
export function embedReportArabicFont(pdf: jsPDF, base64: string): FontMetadata | undefined {
  if (!base64 || typeof pdf.processArabic !== "function") return;
  pdf.addFileToVFS("MilonReportCairo.ttf", base64);
  pdf.addFont("MilonReportCairo.ttf", FONT, "normal", "Identity-H");
  pdf.setFont(FONT, "normal");
  const metadata = pdf.getFont().metadata as unknown as FontMetadata;
  if (!metadata?.cmap?.unicode?.codeMap || typeof metadata.characterToGlyph !== "function") return;
  for (let code = 0xfe70; code <= 0xfeff; code++) {
    if (metadata.characterToGlyph(code)) continue;
    const form = String.fromCharCode(code), base = form.normalize("NFKC");
    if (base.length === 1 && pdf.processArabic(base) === form) {
      const glyph = metadata.characterToGlyph(base.charCodeAt(0));
      if (glyph) metadata.cmap.unicode.codeMap[code] = glyph;
    }
  }
  return metadata;
}

export function vectorCellText(value: ReportCell | undefined, kind: ReportColumn["kind"]): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "number") return value;
  if (kind === "iqd" || kind === "number") return formatCount(value);
  if (kind === "usd") return (Math.round(value * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (kind === "signed") return formatSigned(value);
  return String(value);
}
function headerText(column: ReportColumn) {
  return column.kind === "iqd" ? `${column.label} (IQD)` : column.kind === "usd" ? `${column.label} (USD)` : column.label;
}

/** Fail closed to the original DOM renderer for unsupported scripts, font
 * coverage, pathological cells or table shapes. This pass yields in bounded
 * row batches; it never filters, caps or changes source rows.
 */
export async function reportVectorUnsupportedReason(doc: ReportDocument, pdf: jsPDF,
  metadata: FontMetadata | undefined, options: ReportPdfOptions = {}): Promise<string | undefined> {
  if (!metadata) return "embedded-font-unavailable";
  const layout = reportVectorLayout(pdf, options), half = layout.contentWidth / 2 - 4;
  const covered = new Map<number, boolean>();
  const supported = (text: string) => {
    if (text.length > 4000 || /[\u200c-\u200f\u202a-\u202e\u2066-\u2069]/.test(text)) return false;
    // jsPDF's presentation-form shaper is not an OpenType mark-positioner.
    // Keep vocalized Arabic on the browser renderer rather than misplace marks.
    if (/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/.test(text)) return false;
    // jsPDF implements Arabic presentation shaping, not a universal OpenType
    // shaper. Devanagari, Thai and other contextual scripts stay on the DOM path.
    if (/[^\u0009\u000a\u000d\u0020-\u024f\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\u2000-\u2065\ufb50-\ufdff\ufe70-\ufeff]/.test(text)) return false;
    for (const char of pdf.processArabic(text.replace(/\s+/g, " "))) {
      const code = char.codePointAt(0)!;
      if (!covered.has(code)) covered.set(code, !!metadata.characterToGlyph(code));
      if (!covered.get(code)) return false;
    }
    return true;
  };
  const staticText = [doc.storeName, doc.title, doc.periodLabel, doc.generatedAt,
    "Powered by X-Milon", "الفترة:", "تقرير صادر من Milon ERP — للقراءة فقط", "لا توجد بيانات في هذه الفترة.", "(تابع)",
    "عرض أحدث 1000 سطر في الجداول؛ الإجماليات في البطاقات تشمل الفترة كاملة.",
    ...doc.metrics.slice(0, 4).flatMap(metric => [metric.label, metric.value, metric.helper || ""])];
  if (!staticText.every(supported)) return "unsupported-text-or-font-glyph";
  pdf.setFontSize(layout.headerFont);
  if (Math.max(wrapReportVectorText(pdf, doc.storeName || "—", half).length, wrapReportVectorText(pdf, doc.title, half).length) > 10) return "unsupported-header-height";
  pdf.setFontSize(layout.fontSize);
  if (wrapReportVectorText(pdf, `الفترة: ${doc.periodLabel}`, half).length > 6) return "unsupported-header-height";
  pdf.setFontSize(layout.footerFont);
  if (pdf.getTextWidth(doc.generatedAt) > half) return "unsupported-footer-width";
  let batch = 0;
  for (const table of doc.tables) {
    if (table.columns.length > 12 || (!table.columns.length && table.rows.length) || table.rows.some(row => row.length > table.columns.length)) return "unsupported-table-shape";
    const sizes = reportVectorColumnWidths(table.columns, layout.contentWidth);
    if (sizes.some(width => width < 8)) return "unsupported-column-width";
    if (![table.title, table.note || "", ...table.columns.map(headerText)].every(supported)) return "unsupported-text-or-font-glyph";
    pdf.setFontSize(layout.fontSize + 1); const titleHeight = wrapReportVectorText(pdf, `${table.title} (تابع)`, layout.contentWidth - layout.inset * 2).length * layout.line + layout.padding;
    pdf.setFontSize(layout.fontSize);
    const headerHeight = table.columns.length ? Math.max(...table.columns.map((column, index) => wrapReportVectorText(pdf, headerText(column), sizes[index] - layout.inset * 2).length)) * layout.line + layout.padding : 0;
    if (titleHeight + headerHeight > 100) return "unsupported-table-header-height";
    for (const row of table.rows) {
      check(options.signal);
      if (!table.columns.every((column, index) => supported(vectorCellText(row[index], column.kind)))) return "unsupported-text-or-font-glyph";
      if (++batch % 128 === 0) { await (options.yieldToUi ?? pause)(); check(options.signal); }
    }
  }
  check(options.signal);
}

/** Width is measured after real Arabic shaping. Split unbreakable identifiers
 * by Unicode codepoints; never ellipsize a financial value or discard text.
 */
export function wrapReportVectorText(pdf: jsPDF, value: string, width: number): string[] {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (pdf.getTextWidth(candidate) <= width) { line = candidate; continue; }
    if (line) { lines.push(line); line = ""; }
    let chars = Array.from(word);
    while (chars.length && pdf.getTextWidth(chars.join("")) > width) {
      let low = 1, high = chars.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (pdf.getTextWidth(chars.slice(0, mid).join("")) <= width) low = mid; else high = mid - 1;
      }
      // A column too narrow even for one glyph is not silently clipped.
      if (pdf.getTextWidth(chars[0]) > width) throw new Error("REPORT_PDF_VECTOR_COLUMN_TOO_NARROW");
      lines.push(chars.slice(0, low).join("")); chars = chars.slice(low);
    }
    line = chars.join("");
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export async function renderReportVectorPdf(doc: ReportDocument, pdf: jsPDF, options: ReportPdfOptions = {}) {
  const layout = reportVectorLayout(pdf, options);
  const { left: LEFT, right: RIGHT, bottom: BOTTOM, line: LINE, padding: PAD, inset: INSET } = layout;
  // Logical chunks remain a bounded progress/yield contract only. They are NOT
  // physical page breaks: applying both used to almost double printed pages.
  const pages = paginateReport(doc);
  let y = 0, physical = 0, first = true, bodyTop = 0;
  pdf.setR2L(false);
  pdf.setFont(FONT, "normal");
  const write = (text: string, x: number, baseline: number, align: "left" | "right" | "center" = "right", numeric = false) => {
    pdf.text(text, x, baseline, { align, isInputVisual: false, isOutputVisual: true,
      isInputRtl: !numeric && ARABIC.test(text), isOutputRtl: false, isSymmetricSwapping: true });
  };
  const lines = (text: string, width: number) => wrapReportVectorText(pdf, text, width);
  const newPage = () => {
    if (!first) pdf.addPage(); first = false; physical++;
    pdf.setFontSize(layout.headerFont); pdf.setTextColor(17, 24, 39);
    const half = layout.contentWidth / 2 - 4;
    const store = lines(doc.storeName || "—", half), title = lines(doc.title, half);
    const top = layout.margin + 5, headerHeight = Math.max(store.length, title.length) * layout.headerLine;
    store.forEach((line, index) => write(line, RIGHT, top + index * layout.headerLine));
    title.forEach((line, index) => write(line, LEFT + half, top + index * layout.headerLine));
    pdf.setFontSize(layout.fontSize);
    write("Powered by X-Milon", RIGHT, top + headerHeight, "right", true);
    const period = lines(`الفترة: ${doc.periodLabel}`, half);
    period.forEach((line, index) => write(line, LEFT + half, top + headerHeight + index * LINE));
    y = top + headerHeight + Math.max(0, period.length - 1) * LINE + 3;
    pdf.setDrawColor(17, 24, 39); pdf.setLineWidth(0.5); pdf.line(LEFT, y, RIGHT, y); y += layout.sectionGap + 2;
    bodyTop = y;
    if (y > BOTTOM - 20) throw new Error("REPORT_PDF_VECTOR_HEADER_TOO_TALL");
  };
  const ensure = (height: number) => { if (y + height > BOTTOM) newPage(); };
  const paragraph = (text: string, size: number = layout.fontSize) => {
    pdf.setFontSize(size); pdf.setTextColor(75, 85, 99);
    const paragraphLine = Math.max(LINE, size * 0.352778 * 1.25);
    for (const line of lines(text, layout.contentWidth - INSET * 2)) { ensure(paragraphLine + PAD); pdf.setFontSize(size); pdf.setTextColor(75, 85, 99); write(line, RIGHT - INSET, y + paragraphLine); y += paragraphLine; }
    y += layout.sectionGap;
  };
  const tableHeader = (table: ReportTable, continued: boolean, sizes: number[]) => {
    pdf.setFontSize(layout.fontSize + 1); const title = lines(`${table.title}${continued ? " (تابع)" : ""}`, layout.contentWidth - INSET * 2);
    pdf.setFontSize(layout.fontSize); const heads = table.columns.map((column, index) => lines(headerText(column), sizes[index] - INSET * 2));
    const titleHeight = title.length * LINE + PAD, headHeight = heads.length ? Math.max(...heads.map(head => head.length)) * LINE + PAD : 0;
    if (titleHeight + headHeight > 100) throw new Error("REPORT_PDF_VECTOR_TABLE_HEADER_TOO_TALL");
    ensure(titleHeight + headHeight + LINE + PAD);
    pdf.setFillColor(243, 244, 246); pdf.rect(LEFT, y, RIGHT - LEFT, titleHeight, "F");
    pdf.setFontSize(layout.fontSize + 1); pdf.setTextColor(17, 24, 39);
    title.forEach((line, index) => write(line, RIGHT - INSET, y + LINE + index * LINE)); y += titleHeight;
    pdf.setFontSize(layout.fontSize); pdf.setFillColor(31, 41, 55); pdf.rect(LEFT, y, RIGHT - LEFT, headHeight, "F"); pdf.setTextColor(255, 255, 255);
    let right = RIGHT;
    heads.forEach((head, index) => { head.forEach((line, lineIndex) => write(line, right - INSET, y + LINE + lineIndex * LINE)); right -= sizes[index]; });
    y += headHeight; pdf.setTextColor(17, 24, 39);
    return titleHeight + headHeight;
  };
  let tableRow = 0;
  options.onProgress?.({ completed: 0, total: pages.length });
  for (let index = 0; index < pages.length; index++) {
    await (options.yieldToUi ?? pause)(); check(options.signal);
    if (first) newPage();
    if (index === 0) {
      for (const metric of doc.metrics.slice(0, 4)) {
        paragraph(metric.label); paragraph(metric.value, layout.fontSize + 2); if (metric.helper) paragraph(metric.helper);
      }
    }
    for (const block of pages[index]) {
      const table = block.table, sizes = reportVectorColumnWidths(table.columns, layout.contentWidth);
      let headHeight: number;
      if (!block.continued) { tableRow = 0; y += layout.sectionGap; headHeight = tableHeader(table, false, sizes); }
      else {
        pdf.setFontSize(layout.fontSize + 1);
        const titleHeight = lines(`${table.title} (تابع)`, layout.contentWidth - INSET * 2).length * LINE + PAD;
        pdf.setFontSize(layout.fontSize);
        headHeight = titleHeight + (sizes.length ? Math.max(...table.columns.map((column, cellIndex) => lines(headerText(column), sizes[cellIndex] - INSET * 2).length)) * LINE + PAD : 0);
      }
      if (!block.rows.length) paragraph("لا توجد بيانات في هذه الفترة.");
      for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex++) {
        const row = block.rows[rowIndex]; check(options.signal); pdf.setFontSize(layout.fontSize);
        const cells = table.columns.map((column, cellIndex) => lines(vectorCellText(row[cellIndex], column.kind), sizes[cellIndex] - INSET * 2));
        const count = Math.max(1, ...cells.map(cell => cell.length));
        const rowHeight = count * LINE + PAD;
        // Keep a normal row intact; only a row taller than an entire fresh
        // page is split, with every cell's remaining lines carried forward.
        if (y + rowHeight > BOTTOM && rowHeight <= BOTTOM - bodyTop - headHeight) { newPage(); tableHeader(table, true, sizes); }
        let offset = 0;
        while (offset < count) {
          if (y + LINE + PAD > BOTTOM) { newPage(); tableHeader(table, true, sizes); }
          pdf.setFontSize(layout.fontSize);
          const take = Math.min(count - offset, Math.floor((BOTTOM - y - PAD + 1e-8) / LINE));
          if (take < 1) throw new Error("REPORT_PDF_VECTOR_ROW_NO_SPACE");
          const height = take * LINE + PAD;
          pdf.setFillColor(tableRow % 2 ? 249 : 255, tableRow % 2 ? 250 : 255, tableRow % 2 ? 251 : 255);
          pdf.rect(LEFT, y, RIGHT - LEFT, height, "F"); pdf.setTextColor(17, 24, 39);
          let right = RIGHT;
          cells.forEach((cell, cellIndex) => {
            const numeric = !!table.columns[cellIndex].kind && table.columns[cellIndex].kind !== "text";
            cell.slice(offset, offset + take).forEach((line, lineIndex) => write(line, numeric ? right - sizes[cellIndex] + INSET : right - INSET,
              y + LINE + lineIndex * LINE, numeric ? "left" : "right", numeric));
            right -= sizes[cellIndex];
          });
          pdf.setDrawColor(209, 213, 219); pdf.setLineWidth(0.15); pdf.line(LEFT, y + height, RIGHT, y + height);
          y += height; offset += take;
          if (offset < count) { await (options.yieldToUi ?? pause)(); check(options.signal); }
        }
        options.onRowRendered?.({ table, row, physicalPage: physical });
        tableRow++;
        if ((rowIndex + 1) % 8 === 0) { await (options.yieldToUi ?? pause)(); check(options.signal); }
      }
      if (table.note && (!table.rows.length || block.rows.at(-1) === table.rows.at(-1))) paragraph(table.note);
    }
    if (doc.truncated && index === pages.length - 1) paragraph("عرض أحدث 1000 سطر في الجداول؛ الإجماليات في البطاقات تشمل الفترة كاملة.");
    check(options.signal); options.onProgress?.({ completed: index + 1, total: pages.length });
  }
  // Number physical pages only after every tall row/section has been split.
  const total = pdf.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    check(options.signal); pdf.setPage(page); pdf.setFontSize(layout.footerFont); pdf.setTextColor(107, 114, 128); pdf.setDrawColor(209, 213, 219);
    pdf.line(LEFT, layout.footerLine, RIGHT, layout.footerLine);
    write("تقرير صادر من Milon ERP — للقراءة فقط", RIGHT, layout.footerText);
    write(doc.generatedAt, LEFT, layout.footerText, "left", true);
    write(`${page}/${total}`, layout.width / 2, layout.footerMeta, "center", true);
    if (page % 16 === 0) { await (options.yieldToUi ?? pause)(); check(options.signal); }
  }
}
