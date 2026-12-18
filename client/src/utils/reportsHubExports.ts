/**
 * Reports hub exports (PDF + Excel) for the four /reports destinations.
 *
 * Every destination is first turned into one pure ReportDocument (title,
 * period, four summary metrics, tables). PDF and Excel both render that same
 * document, so the two files always show the same figures as the screen.
 * IQD and USD stay in separate columns; nothing is converted or recomputed.
 */
import { addCanvasAsA4Pages, measurePageBreakpoints } from "@/utils/pdfA4Pages";

export type ReportCell = string | number | null;
export type ReportColumn = { label: string; kind?: "text" | "iqd" | "usd" | "number" | "signed"; width?: number };
export type ReportTable = { title: string; columns: ReportColumn[]; rows: ReportCell[][]; note?: string };
export type ReportMetric = { label: string; value: string; helper?: string };
export type ReportDocument = {
  key: "sales" | "purchases" | "returns" | "stock";
  title: string;
  storeName: string;
  periodLabel: string;
  generatedAt: string;
  metrics: ReportMetric[];
  tables: ReportTable[];
  truncated?: boolean;
  salesExport1218?: { snapshot: string; rowCount: number };
};

function requireCompleteSales1218(doc: ReportDocument) {
  if (doc.key !== "sales") return;
  const proof = doc.salesExport1218;
  if (doc.truncated || !proof || !/^[a-f0-9]{64}$/.test(proof.snapshot) || !Number.isSafeInteger(proof.rowCount) || proof.rowCount < 0 || proof.rowCount > 10_000 || doc.tables[2]?.rows.length !== proof.rowCount) {
    throw new Error("SALES_EXPORT_INCOMPLETE");
  }
}

export function reportFilename(doc: Pick<ReportDocument, "key">, period: { startDate?: string | null; endDate?: string | null }, extension: "pdf" | "xlsx") {
  const span = period.startDate || period.endDate ? `${period.startDate || "start"}_${period.endDate || "today"}` : "all";
  return `Milon-Report-${doc.key}-${span}.${extension}`;
}

export function formatIQD(value: number) {
  return `${Math.round(value || 0).toLocaleString("en-US")} IQD`;
}
export function formatUSD(value: number) {
  return `$${(Math.round((value || 0) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
export function formatCount(value: number) {
  return Math.round(value || 0).toLocaleString("en-US");
}
export function formatSigned(value: number) {
  const rounded = Math.round(value || 0);
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("en-US")}`;
}
/** DD/MM/YYYY for a YYYY-MM-DD business date. */
export function formatDay(date: string | null | undefined) {
  if (!date) return "—";
  const [y, m, d] = date.split("-");
  return y && m && d ? `${d}/${m}/${y}` : date;
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cellText(value: ReportCell, kind: ReportColumn["kind"]) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    if (kind === "iqd" || kind === "number") return formatCount(value);
    if (kind === "usd") return (Math.round(value * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (kind === "signed") return formatSigned(value);
    return String(value);
  }
  return value;
}

function columnHeader(column: ReportColumn) {
  if (column.kind === "iqd") return `${column.label} (IQD)`;
  if (column.kind === "usd") return `${column.label} (USD)`;
  return column.label;
}

const ROWS_FIRST_PAGE = 20;
const ROWS_PER_PAGE = 30;

/** Splits every table across A4 pages; the first page also carries the metrics. */
export function paginateReport(doc: ReportDocument): Array<Array<{ table: ReportTable; rows: ReportCell[][]; continued: boolean }>> {
  const pages: Array<Array<{ table: ReportTable; rows: ReportCell[][]; continued: boolean }>> = [[]];
  let budget = ROWS_FIRST_PAGE;
  for (const table of doc.tables) {
    const rows = table.rows.length ? table.rows : [];
    let offset = 0;
    let continued = false;
    // Header + empty-state row need room too.
    if (budget < 4) { pages.push([]); budget = ROWS_PER_PAGE; }
    do {
      const take = Math.max(1, budget - 3);
      const slice = rows.slice(offset, offset + take);
      pages[pages.length - 1].push({ table, rows: slice, continued });
      offset += slice.length;
      budget -= slice.length + 3;
      continued = true;
      if (offset < rows.length) { pages.push([]); budget = ROWS_PER_PAGE; }
    } while (offset < rows.length);
  }
  return pages;
}

export function buildReportPdfHtml(doc: ReportDocument, cairoFontBase64 = "") {
  requireCompleteSales1218(doc);
  const header = `<header class="brand"><div><div class="brand-name">${escapeHtml(doc.storeName)}</div><div class="muted" dir="ltr">Powered by X-Milon</div></div><div><div class="document-title">${escapeHtml(doc.title)}</div><div class="meta"><span><b>الفترة:</b> <span class="ltr">${escapeHtml(doc.periodLabel)}</span></span></div></div></header>`;
  const metrics = `<div class="summary">${doc.metrics.slice(0, 4).map((metric) => `<div class="metric"><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong>${metric.helper ? `<em>${escapeHtml(metric.helper)}</em>` : ""}</div>`).join("")}</div>`;
  const pages = paginateReport(doc);
  const total = pages.length;
  const html = pages.map((blocks, index) => {
    const tables = blocks.map(({ table, rows, continued }) => {
      const head = table.columns.map((column) => `<th${column.width ? ` style="width:${column.width}%"` : ""}>${escapeHtml(columnHeader(column))}</th>`).join("");
      const body = rows.length
        ? rows.map((row) => `<tr>${table.columns.map((column, cellIndex) => {
          const numeric = column.kind && column.kind !== "text";
          return `<td class="${numeric ? "number" : ""}">${escapeHtml(cellText(row[cellIndex] ?? null, column.kind))}</td>`;
        }).join("")}</tr>`).join("")
        : `<tr><td colspan="${table.columns.length}" class="muted">لا توجد بيانات في هذه الفترة.</td></tr>`;
      return `<div class="section"><h2>${escapeHtml(table.title)}${continued ? " (تابع)" : ""}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${table.note && !continued ? `<p class="muted">${escapeHtml(table.note)}</p>` : ""}</div>`;
    }).join("");
    const truncated = doc.truncated && index === total - 1 ? `<div class="notice">عرض أحدث 1000 سطر في الجداول؛ الإجماليات في البطاقات تشمل الفترة كاملة.</div>` : "";
    return `<section class="page${index > 0 ? " page-break" : ""}">${header}${index === 0 ? metrics : ""}${tables}${truncated}<div class="footer"><span>تقرير صادر من Milon ERP — للقراءة فقط</span><span class="ltr">${escapeHtml(doc.generatedAt)} · ${index + 1}/${total}</span></div></section>`;
  }).join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/><style>
    ${cairoFontBase64 ? `@font-face{font-family:Cairo;src:url(data:font/truetype;base64,${cairoFontBase64}) format('truetype');font-weight:400 800;}` : ""}
    *{box-sizing:border-box} body{margin:0;background:#fff;color:#111827;font-family:Cairo,Arial,sans-serif;font-size:10.5px;line-height:1.5;direction:rtl}
    .page{width:794px;min-height:1123px;padding:46px 48px 56px;background:#fff;position:relative}
    .brand{display:flex;align-items:flex-start;justify-content:space-between;border-bottom:2px solid #111827;padding-bottom:12px;margin-bottom:16px}.brand-name{font-size:22px;font-weight:800;letter-spacing:.4px}.document-title{font-size:17px;font-weight:800;text-align:left}.meta{display:flex;flex-direction:column;gap:2px;margin-top:5px;color:#4b5563;text-align:left}.meta b{color:#111827}.ltr{direction:ltr;unicode-bidi:isolate}
    .notice{margin:12px 0;border:1px solid #d1d5db;background:#f9fafb;padding:9px 11px;border-radius:6px}
    .section{margin-top:14px}.section h2{font-size:12px;margin:0 0 7px;padding:6px 9px;border-right:4px solid #112b4f;background:#f3f4f6}
    .summary{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}.metric{border:1px solid #d1d5db;padding:10px;border-radius:6px}.metric span{display:block;color:#6b7280;font-size:9px}.metric strong{display:block;margin-top:3px;font-size:13px;direction:ltr;text-align:right;overflow-wrap:anywhere}.metric em{display:block;font-style:normal;color:#6b7280;font-size:9px;direction:ltr;text-align:right}
    table{width:100%;border-collapse:collapse;table-layout:fixed}th{background:#1f2937;color:#fff;font-weight:700;padding:6px;border:1px solid #374151;font-size:9.5px}td{padding:5px 6px;border-bottom:1px solid #d1d5db;vertical-align:top;overflow-wrap:anywhere;font-size:9.5px}tr:nth-child(even) td{background:#f9fafb}
    .number{direction:ltr;text-align:left;font-variant-numeric:tabular-nums}.muted{color:#6b7280;font-weight:400}
    .footer{position:absolute;bottom:22px;left:48px;right:48px;padding-top:8px;border-top:1px solid #d1d5db;color:#6b7280;font-size:8.5px;display:flex;justify-content:space-between;gap:16px}
    @page{size:A4 portrait;margin:0}
  </style></head><body>${html}</body></html>`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadReportPdf(doc: ReportDocument, filename: string, beforeDownload?: () => void | Promise<void>) {
  requireCompleteSales1218(doc);
  if (doc.key === "sales" && !beforeDownload) throw new Error("SALES_EXPORT_VERIFICATION_REQUIRED");
  const [{ default: html2canvas }, { default: jsPDF }, { CAIRO_FONT_BASE64 }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
    import("@/utils/cairoFont"),
  ]);
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;";
  document.body.appendChild(iframe);
  try {
    iframe.contentDocument?.open();
    iframe.contentDocument?.write(buildReportPdfHtml(doc, CAIRO_FONT_BASE64));
    iframe.contentDocument?.close();
    await new Promise<void>((resolve) => { iframe.onload = () => resolve(); setTimeout(resolve, 500); });
    await iframe.contentDocument?.fonts?.ready;
    const pages = Array.from(iframe.contentDocument?.querySelectorAll<HTMLElement>(".page") || []);
    if (!pages.length) throw new Error("REPORT_PDF_RENDER_EMPTY");
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let index = 0; index < pages.length; index += 1) {
      const canvas = await html2canvas(pages[index], { scale: 1.7, backgroundColor: "#ffffff", useCORS: true, logging: false });
      // UIX-07: a page that ran longer than A4 continues on further A4 pages at its natural scale.
      addCanvasAsA4Pages(pdf, canvas, { startOnNewPage: index > 0, breakpoints: measurePageBreakpoints(pages[index], canvas.height), topPadPx: 40 * 1.7, bottomPadPx: 40 * 1.7 });
    }
    await beforeDownload?.();
    downloadBlob(pdf.output("blob"), filename);
  } finally {
    iframe.remove();
  }
}

/** Spreadsheet rows per sheet (pure, unit-tested). Numbers stay numbers. */
export function buildReportSheets(doc: ReportDocument): Array<{ name: string; rows: ReportCell[][]; widths: number[]; numberFormats: Array<{ column: number; format: string }>; headerRows: number[] }> {
  requireCompleteSales1218(doc);
  const summaryRows: ReportCell[][] = [
    [doc.title],
    ["المتجر", doc.storeName || "—"],
    ["الفترة", doc.periodLabel],
    ["تاريخ الإصدار", doc.generatedAt],
    [],
    ["البند", "القيمة", "ملاحظة"],
    ...doc.metrics.map((metric) => [metric.label, metric.value, metric.helper || ""]),
  ];
  if (doc.truncated) summaryRows.push([], ["تنبيه", "الجداول تعرض أحدث 1000 سطر؛ الإجماليات تشمل الفترة كاملة."]);
  const usedNames = new Set<string>(["الملخص"]);
  const sheets = [{ name: "الملخص", rows: summaryRows, widths: [30, 28, 40], numberFormats: [] as Array<{ column: number; format: string }>, headerRows: [1, 6] }];
  for (const table of doc.tables) {
    let name = table.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || "جدول";
    let suffix = 2;
    while (usedNames.has(name)) name = `${name.slice(0, 28)} ${suffix++}`;
    usedNames.add(name);
    sheets.push({
      name,
      rows: [table.columns.map(columnHeader), ...table.rows.map((row) => table.columns.map((column, index) => row[index] ?? null))],
      widths: table.columns.map((column) => (column.kind && column.kind !== "text" ? 16 : column.width && column.width > 20 ? 34 : 22)),
      numberFormats: table.columns.flatMap((column, index) => (column.kind === "usd" ? [{ column: index + 1, format: "#,##0.00" }] : column.kind && column.kind !== "text" ? [{ column: index + 1, format: "#,##0" }] : [])),
      headerRows: [1],
    });
  }
  return sheets;
}

export async function downloadReportExcel(doc: ReportDocument, filename: string, beforeDownload?: () => void | Promise<void>) {
  requireCompleteSales1218(doc);
  if (doc.key === "sales" && !beforeDownload) throw new Error("SALES_EXPORT_VERIFICATION_REQUIRED");
  const { createExcelWorkbook, addWorksheetFromRows, downloadExcelWorkbook } = await import("@/utils/excelWorkbook");
  const workbook = await createExcelWorkbook();
  workbook.subject = doc.title;
  workbook.title = `Milon ${doc.title}`;
  for (const sheet of buildReportSheets(doc)) {
    const worksheet = addWorksheetFromRows(workbook, sheet.name, sheet.rows, sheet.widths);
    for (const { column, format } of sheet.numberFormats) worksheet.getColumn(column).numFmt = format;
    for (const row of sheet.headerRows) worksheet.getRow(row).font = { bold: true };
  }
  if (doc.key === "sales") {
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    await beforeDownload?.();
    downloadBlob(blob, filename);
    return;
  }
  await beforeDownload?.();
  await downloadExcelWorkbook(workbook, filename);
}
