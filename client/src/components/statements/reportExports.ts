import type { Workbook } from "exceljs";
import { formatReportMoney, reportDetailValue, reportDirection, reportLabels, reportScope, reportSummaryScope, selectReport } from "./reportModel";
import type { ReportData, ReportLanguage, ReportOptions } from "./reportModel";
import { englishStatementDate } from "./words";
export type { ReportData, ReportLanguage, ReportOptions, ReportMode, Money } from "./reportModel";

export function escapeReportHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
/** Strings beginning with spreadsheet formula triggers are forced to literal text. */
export function safeReportCsvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function metadata(data: ReportData, lang: ReportLanguage, options: ReportOptions): (string | number | null)[][] {
  const l = reportLabels(lang), s = selectReport(data, options);
  const cells: (string | number | null)[][] = [[data.title], [l.identity, data.identity], [l.period, englishStatementDate(data.period)], [l.status, l[data.status]], [l.scope, reportScope(data, lang, options)], [reportSummaryScope(data, lang)], [l.unchanged], ...data.warnings.map(w => [l.warnings, w]), ...s.summary.map(item => [l.summary, item.label, item.value]), ...(data.notes ?? []).map(n => [l.notes, n])];
  // Comparison warnings remain visible even when comparison display is disabled.
  if (data.comparison) cells.push([l.comparisonScope], ...data.comparison.warnings.map(w => [l.warnings, data.comparison!.period, w]));
  if (s.comparison) cells.push([l.comparison, englishStatementDate(s.comparison.period)], [l.status, l[s.comparison.status]], ...s.comparisonSummary.map(item => [l.comparison, item.label, item.value]));
  return cells;
}
function documentCells(data: ReportData, lang: ReportLanguage, options: ReportOptions, formatted = false) {
  const l = reportLabels(lang), s = selectReport(data, options);
  const finite = (value: number | null) => value === null || !Number.isFinite(value) ? l.unknown : value;
  return s.documents.map(d => [d.id, l[d.kind], englishStatementDate(d.date), d.reference, d.description, formatted ? formatReportMoney(d.iqd, "IQD", lang) : finite(d.iqd), formatted ? formatReportMoney(d.usd, "USD", lang) : finite(d.usd)]);
}
export function buildReportCsv(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): string {
  const l = reportLabels(lang), s = selectReport(data, options), cells = metadata(data, lang, options);
  if (s.showTransactions) cells.push([], [l.transactions], s.detailFields.map(field => l[field]), ...s.rows.map(row => s.detailFields.map(field => reportDetailValue(row, field, lang, false))));
  if (s.showDocuments) cells.push([], [l.documents], [l.documentsScope], [l.id, l.type, l.date, l.reference, l.description, "IQD", "USD"], ...documentCells(data, lang, options));
  return "\uFEFF" + cells.map(row => row.map(safeReportCsvCell).join(",")).join("\r\n") + "\r\n";
}

/** All supplied content is escaped; the print document has no script or external assets. */
export function buildReportHtml(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): string {
  const l = reportLabels(lang), s = selectReport(data, options), e = escapeReportHtml;
  const list = (title: string, values: string[]) => values.length ? `<section><h2>${e(title)}</h2><ul>${values.map(v => `<li>${e(v)}</li>`).join("")}</ul></section>` : "";
  const table = (headers: string[], rows: (string | number)[][]) => `<table><thead><tr>${headers.map(h => `<th scope="col">${e(h)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.map(row => `<tr>${row.map(cell => `<td>${e(cell)}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${headers.length}">${e(l.empty)}</td></tr>`}</tbody></table>`;
  const summary = s.showSummary ? `<section><h2>${e(l.summary)}</h2>${table([l.label, l.value], s.summary.map(v => [v.label, v.value]))}</section>` : "";
  const transactions = s.showTransactions ? `<section><h2>${e(l.transactions)}</h2>${table(s.detailFields.map(field => l[field]), s.rows.map(row => s.detailFields.map(field => reportDetailValue(row, field, lang))))}</section>` : "";
  const documents = s.showDocuments ? `<section><h2>${e(l.documents)}</h2><p>${e(l.documentsScope)}</p>${s.documents.length ? table([l.id, l.type, l.date, l.reference, l.description, "IQD", "USD"], documentCells(data, lang, options, true)) : `<p>${e(l.noDocuments)}</p>`}</section>` : "";
  const comparison = s.comparison ? `<section><h2>${e(l.comparison)}</h2><p>${e(englishStatementDate(s.comparison.period))}</p><p>${e(l.status)}: ${e(l[s.comparison.status])}</p><p>${e(l.comparisonScope)}</p>${s.showSummary ? table([l.label, l.value], s.comparisonSummary.map(v => [v.label, v.value])) : ""}</section>` : "";
  const comparisonWarnings = data.comparison ? list(`${l.comparison} · ${data.comparison.period} · ${l.warnings}`, data.comparison.warnings) : "";
  return `<!doctype html><html lang="${lang}" dir="${reportDirection(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${e(data.title)}</title><style>@page{size:A4 landscape;margin:14mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#000;background:#fff;margin:24px;line-height:1.6}h1{font-size:26px;margin:0}h2{font-size:16px;margin:22px 0 8px}p{margin:5px 0;white-space:pre-wrap;overflow-wrap:anywhere}.identity{font-size:16px;color:#000}.scope{padding:12px;border:1px solid #cad4df;background:#f5f7fa}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #d4dce5;padding:8px;text-align:start;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap;font-variant-numeric:tabular-nums}th{background:#eef2f7}thead{display:table-header-group}tr{break-inside:avoid}li{white-space:pre-wrap;overflow-wrap:anywhere}section{margin-top:16px}@media print{body{margin:0}h2{break-after:avoid}}</style></head><body><header><h1>${e(data.title)}</h1><p class="identity">${e(l.identity)}: ${e(data.identity)}</p><p><strong>${e(l.period)}:</strong> ${e(englishStatementDate(data.period))}</p><p><strong>${e(l.status)}:</strong> ${e(l[data.status])}</p></header><section class="scope"><p><strong>${e(l.scope)}:</strong> ${e(reportScope(data, lang, options))}</p><p>${e(reportSummaryScope(data, lang))}</p><p>${e(l.unchanged)}</p></section>${list(l.warnings, data.warnings)}${comparisonWarnings}${summary}${comparison}${transactions}${documents}${list(l.notes, data.notes ?? [])}</body></html>`;
}

/** Returns a real ExcelJS workbook with literal values only, never formulas. */
export async function buildReportWorkbook(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): Promise<Workbook> {
  const module = await import("exceljs"), Excel = module.default ?? module;
  const workbook = new Excel.Workbook();
  workbook.creator = "X-Milon ERP"; workbook.title = data.title;
  const l = reportLabels(lang), s = selectReport(data, options);
  workbook.addWorksheet(l.summary).addRows(metadata(data, lang, options));
  if (s.showTransactions) {
    const sheet = workbook.addWorksheet(l.transactions);
    sheet.addRow(s.detailFields.map(field => l[field]));
    s.rows.forEach(r => {
      const row = sheet.addRow(s.detailFields.map(field => reportDetailValue(r, field, lang, false)));
      s.detailFields.forEach((field, index) => {
        if (field === "amount") row.getCell(index + 1).numFmt = r.currency === "USD" ? '+#,##0.00;-#,##0.00;0.00' : '+#,##0;-#,##0;0';
        if (field === "balance") row.getCell(index + 1).numFmt = r.currency === "USD" ? '#,##0.00;-#,##0.00;0.00' : '#,##0;-#,##0;0';
      });
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.detailFields.length } };
  }
  if (s.showDocuments) {
    const sheet = workbook.addWorksheet(l.documents);
    sheet.addRow([l.documentsScope]);
    sheet.addRow([l.id, l.type, l.date, l.reference, l.description, "IQD", "USD"]);
    documentCells(data, lang, options).forEach(cells => {
      const row = sheet.addRow(cells);
      row.getCell(6).numFmt = '#,##0;-#,##0;0'; row.getCell(7).numFmt = '#,##0.00;-#,##0.00;0.00';
    });
  }
  workbook.eachSheet(sheet => {
    const documents = sheet.name === l.documents;
    sheet.views = [{ rightToLeft: reportDirection(lang) === "rtl", state: "frozen", ySplit: documents ? 2 : 1 }];
    sheet.properties.defaultRowHeight = 25;
    sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sheet.columns.forEach((column, i) => { column.width = i === 2 || i === 4 ? 34 : 24; });
    sheet.eachRow((row, index) => {
      row.alignment = { vertical: "top", wrapText: true, readingOrder: lang === "en" ? "ltr" : "rtl" };
      row.font = { color: { argb: "FF000000" } };
      if (index === (documents ? 2 : 1)) {
        row.font = { bold: true, color: { argb: "FF000000" } };
        row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEF2F7" } };
      }
    });
  });
  return workbook;
}
export async function buildReportXlsx(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): Promise<Uint8Array> {
  const workbook = await buildReportWorkbook(data, lang, options);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
export function reportFilename(data: ReportData, extension: "csv" | "xlsx"): string {
  const title = data.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim().slice(0, 100) || "statement";
  return `${title}.${extension}`;
}
function downloadReportBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = filename; document.body.appendChild(link);
  try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
export function downloadReportCsv(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): void {
  downloadReportBlob(new Blob([buildReportCsv(data, lang, options)], { type: "text/csv;charset=utf-8" }), reportFilename(data, "csv"));
}
export async function downloadReportExcel(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): Promise<void> {
  const bytes = await buildReportXlsx(data, lang, options);
  downloadReportBlob(new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), reportFilename(data, "xlsx"));
}
/** Opens synchronously for popup policies. User chooses Save as PDF in the print dialog. */
export async function printReport(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): Promise<void> {
  const popup = window.open("", "_blank");
  if (!popup) throw new Error(reportLabels(lang).popupError);
  popup.opener = null;
  try {
    popup.document.open(); popup.document.write(buildReportHtml(data, lang, options)); popup.document.close();
    if (popup.document.fonts?.ready) await popup.document.fonts.ready;
    if (popup.closed) return;
    popup.focus(); popup.print();
  } catch (error) { if (!popup.closed) popup.close(); throw error; }
}
