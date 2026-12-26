import { merchandiseRows } from "@/lib/merchandiseRows";
import { financialRange, validFinancialDate, type FinancialPreset } from "@shared/financialRange";
import type { ConsolidatedAccountingExport } from "../../../server/accountingExport";
import { BUSINESS_TIME_ZONE, businessDate } from "../../../shared/businessDate";
import { addCanvasAsA4Pages, measurePageBreakpoints } from "@/utils/pdfA4Pages";

const TITLE_COLOR = "135B44";
const SECTION_COLOR = "CFE9E0";
const INPUT_COLOR = "0000FF";
const BLACK = "000000";
const WHITE = "FFFFFF";
const BORDER_COLOR = "B7B7B7";
const IQD_FORMAT = "#,##0;(#,##0);-";
const USD_FORMAT = "#,##0.00;(#,##0.00);-";

/** Marks a worksheet value as a USD amount so it is stored exactly and formatted with cents. */
class UsdAmount {
  constructor(readonly value: number) {}
}
const usd = (value: unknown) => new UsdAmount(Number(value || 0));

const EXPENSE_LABELS: Record<string, string> = {
  rent: "إيجار",
  electricity: "كهرباء",
  internet: "إنترنت",
  salaries: "رواتب",
  supplies: "مستلزمات",
  marketing: "تسويق",
  maintenance_shop: "صيانة المحل",
  transport: "نقل",
  taxes: "ضرائب",
  other: "أخرى",
};

const CASH_FLOW_LABELS: Record<string, string> = {
  sale: "مبيعات",
  sale_down_payment: "دفعة مقدمة لفاتورة جزئية",
  accessories_sale: "مبيعات إكسسوارات",
  maintenance: "صيانة خارجية",
  expense: "مصروفات",
  supplier_payment: "دفعات موردين",
  debt_collection: "تحصيل ديون",
  debt_repayment: "سداد ديون علينا",
  installment_collection: "تحصيل أقساط",
  delivery_settlement: "تسويات توصيل",
  return_refund: "مبالغ مرتجعات",
  deposit: "إيداع",
  withdrawal: "سحب",
  cash_register_open: "فتح قاصة",
  cash_register_close: "إغلاق قاصة",
};

const AGING_LABELS: Record<string, string> = {
  current: "ضمن الموعد",
  overdue_1_30: "متأخر 1–30 يوم",
  overdue_31_60: "متأخر 31–60 يوم",
  overdue_61_90: "متأخر 61–90 يوم",
  overdue_90_plus: "متأخر أكثر من 90 يوم",
  undated: "دون موعد استحقاق",
};

const RECONCILIATION_LABELS: Record<ConsolidatedAccountingExport["reconciliation"]["status"], string> = {
  closed: "الفترة مقفلة محاسبياً",
  partially_closed: "الفترة تتقاطع مع فترات مقفلة",
  open: "الفترة مفتوحة",
};

export type AccountingExportPeriod = FinancialPreset | "custom";

export function getAccountingExportDateRange(period: FinancialPreset, referenceDate = new Date()) {
  return financialRange(period, businessDate(referenceDate));
}

export function validateAccountingExportDateRange(startDate: string, endDate: string) {
  if (!validFinancialDate(startDate) || !validFinancialDate(endDate)) return "حدد تاريخ البداية والنهاية للتصدير";
  if (startDate > endDate) return "تاريخ النهاية يجب أن يساوي تاريخ البداية أو يأتي بعده";
  return null;
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const incompleteProfit = "غير معتمد — التكلفة ناقصة";
const profitAmount = (value: number | null) => value == null ? incompleteProfit : `${formatNumber(value)} IQD`;
function formatNumber(value: unknown) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function formatUsd(value: unknown) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatEnglishDate(value: string) {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function formatGeneratedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: BUSINESS_TIME_ZONE, timeZoneName: "short" }).format(date);
}

export function consolidatedAccountingFilename(data: ConsolidatedAccountingExport, extension: "pdf" | "xlsx") {
  return `Milon-Accounting-${data.period.startDate}-${data.period.endDate}.${extension}`;
}

// Additive cash-flow fields pass through the server assembler unchanged. Keep
// old exported payloads readable without changing the shared export contract.
type CashFlowWithUSD = Omit<ConsolidatedAccountingExport["cashFlow"], "inflows" | "outflows"> & {
  inflows: Array<{ type: string | null; total: number; count: number; totalUSD?: number }>;
  outflows: Array<{ type: string | null; total: number; count: number; totalUSD?: number }>;
  totalInUSD?: number;
  totalOutUSD?: number;
  netFlowUSD?: number;
};
const cashFlowWithUSD = (data: ConsolidatedAccountingExport) => data.cashFlow as CashFlowWithUSD;

export function hasConsolidatedAccountingActivity(data: ConsolidatedAccountingExport) {
  const cashFlow = cashFlowWithUSD(data);
  return [
    data.report.revenue.total,
    data.report.costs.total,
    data.report.profit.net,
    data.cashFlow.totalIn,
    data.cashFlow.totalOut,
    cashFlow.totalInUSD,
    cashFlow.totalOutUSD,
    data.receivables.grandTotal,
    data.receivables.grandTotalUSD,
  ].some((value) => Number(value || 0) !== 0);
}

function tableRows(rows: Array<[string, number | string, (number | string)?]>) {
  return rows.map(([label, amount, count]) => `<tr><td>${escapeHtml(label)}</td><td class="number">${typeof amount === "number" ? `${formatNumber(amount)} IQD` : escapeHtml(amount)}</td>${count === undefined ? "" : `<td class="number">${escapeHtml(count)}</td>`}</tr>`).join("");
}

export function buildConsolidatedAccountingPdfHtml(data: ConsolidatedAccountingExport, cairoFontBase64 = "") {
  // Preserve legacy aggregate cost API while rendering each category once.
  const report = data.report.itemBreakdown ? {
    ...data.report,
    costs: { ...data.report.costs, phonePurchase: data.report.itemBreakdown.categories.phones.netCost },
  } : data.report;
  const extras = merchandiseRows(report);
  const noActivity = !hasConsolidatedAccountingActivity(data);
  const cashFlow = cashFlowWithUSD(data);
  const flowRows = (items: CashFlowWithUSD["inflows"]) => items.map((item) => `<tr><td>${escapeHtml(CASH_FLOW_LABELS[item.type || ""] || item.type || "غير مصنف")}</td><td class="number">${formatNumber(item.total)} IQD</td><td class="number">${formatUsd(item.totalUSD)} USD</td><td class="number">${escapeHtml(item.count)}</td></tr>`).join("");
  const inflowRows = flowRows(cashFlow.inflows);
  const outflowRows = flowRows(cashFlow.outflows);
  const periodRows = data.reconciliation.periods.map((period) => `<tr><td class="ltr">${escapeHtml(formatEnglishDate(period.periodStart))}</td><td class="ltr">${escapeHtml(formatEnglishDate(period.periodEnd))}</td><td>${period.status === "closed" ? "مقفلة" : "مفتوحة"}</td><td>${escapeHtml(period.closingNotes || "—")}</td></tr>`).join("");
  const expensesRows = report.expensesByCategory.map((item) => [EXPENSE_LABELS[item.category] || item.category, Number(item.totalDinar || 0), Number(item.count || 0)] as [string, number, number]);

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/><style>
    ${cairoFontBase64 ? `@font-face{font-family:Cairo;src:url(data:font/truetype;base64,${cairoFontBase64}) format('truetype');font-weight:400 800;}` : ""}
    *{box-sizing:border-box} body{margin:0;background:#fff;color:#111827;font-family:Cairo,Arial,sans-serif;font-size:11px;line-height:1.55;direction:rtl}
    .page{width:794px;min-height:1123px;padding:54px 56px 48px;background:#fff}.page-break{page-break-before:always}
    .brand{display:flex;align-items:flex-start;justify-content:space-between;border-bottom:2px solid #111827;padding-bottom:16px;margin-bottom:20px}.brand-name{font-size:24px;font-weight:800;letter-spacing:.4px}.document-title{font-size:19px;font-weight:800;text-align:left}.meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 28px;margin-top:7px;color:#4b5563}.meta b{color:#111827}.ltr{direction:ltr;text-align:left}
    .notice{margin:14px 0;border:1px solid #d1d5db;background:#f9fafb;padding:10px 12px;border-radius:7px}.section{margin-top:18px;page-break-inside:avoid}.section h2{font-size:13px;margin:0 0 8px;padding:7px 9px;border-right:4px solid #135b44;background:#f3f4f6}.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin:16px 0}.metric{border:1px solid #d1d5db;padding:11px;border-radius:7px;background:#fff}.metric span{display:block;color:#6b7280;font-size:9px}.metric strong{display:block;margin-top:4px;font-size:15px;direction:ltr;text-align:right;color:#111827}
    table{width:100%;border-collapse:collapse;table-layout:fixed}th{background:#1f2937;color:#fff;font-weight:700;padding:7px;border:1px solid #374151}td{padding:7px;border-bottom:1px solid #d1d5db;vertical-align:top}tr:nth-child(even) td{background:#f9fafb}.number{direction:ltr;text-align:left;font-variant-numeric:tabular-nums}.total td{font-weight:800;border-top:2px solid #111827;border-bottom:3px double #111827;background:#fff!important}.footer{margin-top:24px;padding-top:10px;border-top:1px solid #d1d5db;color:#6b7280;font-size:9px;display:flex;justify-content:space-between}.muted{color:#6b7280}.pre{white-space:pre-line}
    @page{size:A4 portrait;margin:0}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.page{page-break-after:always}.page:last-child{page-break-after:auto}}
  </style></head><body>
  <section class="page">
    <header class="brand"><div><div class="brand-name">${escapeHtml(data.store.name)}</div><div class="muted" dir="ltr">Powered by X-Milon</div></div><div><div class="document-title">تقرير المحاسبة المجمّع</div><div class="meta"><span><b>من:</b> <span class="ltr">${escapeHtml(formatEnglishDate(data.period.startDate))}</span></span><span><b>إلى:</b> <span class="ltr">${escapeHtml(formatEnglishDate(data.period.endDate))}</span></span><span><b>تاريخ الإنشاء:</b> <span class="ltr">${escapeHtml(formatGeneratedAt(data.generatedAt))}</span></span><span><b>حالة الفترة:</b> ${escapeHtml(RECONCILIATION_LABELS[data.reconciliation.status])}</span></div></div></header>
    ${noActivity ? `<div class="notice"><b>فترة بلا حركة:</b> لا توجد مبيعات أو تكاليف أو تدفقات أو ذمم بقيم غير صفرية ضمن النطاق المحدد. تم إنشاء الملف لإثبات نتيجة الفترة كما أعادها الخادم.</div>` : ""}
    <div class="summary"><div class="metric"><span>إجمالي الإيرادات</span><strong>${formatNumber(report.revenue.total)} IQD</strong></div><div class="metric"><span>صافي الربح</span><strong>${profitAmount(report.profit.net)}</strong></div><div class="metric"><span>صافي التدفق النقدي</span><strong>${formatNumber(data.cashFlow.netFlow)} IQD</strong><strong>${formatUsd(cashFlow.netFlowUSD)} USD</strong></div><div class="metric"><span>إجمالي الذمم</span><strong>${formatNumber(data.receivables.grandTotal)} IQD</strong></div><div class="metric"><span>تكاليف ومصروفات</span><strong>${formatNumber(report.costs.total)} IQD</strong></div><div class="metric"><span>هامش الربح</span><strong>${report.profit.margin == null ? incompleteProfit : `${escapeHtml(report.profit.margin)}%`}</strong></div></div>
    <div class="section"><h2>الإيرادات والربحية</h2><table><thead><tr><th>البند</th><th>المبلغ</th><th>العدد</th></tr></thead><tbody>${tableRows([
      ["مبيعات الأجهزة", report.revenue.phoneSales, report.counts.phoneSales], ["مبيعات الإكسسوارات", report.revenue.accessories, report.counts.accessories], ...extras.map(row => [row.ar, row.revenue, row.count] as [string, number, number]), ["الصيانة الخارجية", report.revenue.externalMaintenance, report.counts.externalMaintenance], ["المرتجعات", -report.revenue.returns, report.counts.returns],
    ])}<tr class="total"><td>إجمالي الإيرادات</td><td class="number">${formatNumber(report.revenue.total)} IQD</td><td></td></tr><tr><td>الربح الإجمالي</td><td class="number">${profitAmount(report.profit.gross)}</td><td></td></tr><tr class="total"><td>صافي الربح</td><td class="number">${profitAmount(report.profit.net)}</td><td></td></tr></tbody></table><div class="notice">إجمالي الفواتير بالدولار: <b class="ltr">${formatUsd(report.revenue.phoneSalesUSD)} USD</b>. لا يجري تحويل الدولار إلى الدينار داخل هذا التقرير.</div></div>
    <div class="section"><h2>التكاليف والمصروفات</h2><table><thead><tr><th>البند</th><th>المبلغ</th></tr></thead><tbody>${tableRows([["كلفة الأجهزة المباعة", report.costs.phonePurchase], ["كلفة الإكسسوارات", report.costs.accessories], ...extras.map(row => [`كلفة ${row.ar}`, row.cost] as [string, number]), ["كلفة الصيانة الخارجية", report.costs.externalMaintenance], ["المصروفات التشغيلية", report.costs.expenses], ...(Number(report.costs.payroll || 0) > 0 ? [["الرواتب المصروفة", Number(report.costs.payroll || 0)] as [string, number]] : []), ...((Number(report.costs.warrantyRefunds || 0) + Number(report.costs.warrantyReplacements || 0)) > 0 ? [["تكاليف الضمان", Number(report.costs.warrantyRefunds || 0) + Number(report.costs.warrantyReplacements || 0)] as [string, number]] : [])])}<tr class="total"><td>الإجمالي</td><td class="number">${formatNumber(report.costs.total)} IQD</td></tr></tbody></table></div>
    <div class="footer"><span>مصدر الأرقام: accounting.reports.consolidated</span><span class="ltr">Milon ERP</span></div>
  </section>
  <section class="page page-break">
    <header class="brand"><div><div class="brand-name">${escapeHtml(data.store.name)}</div><div class="muted" dir="ltr">Powered by X-Milon</div></div><div class="document-title">التدفق النقدي والذمم</div></header>
    <div class="section"><h2>التدفقات الداخلة</h2><table><thead><tr><th>المصدر</th><th>المبلغ (IQD)</th><th>المبلغ (USD)</th><th>العدد</th></tr></thead><tbody>${inflowRows || `<tr><td colspan="4" class="muted">لا توجد تدفقات داخلة ضمن الفترة.</td></tr>`}<tr class="total"><td>إجمالي الداخل</td><td class="number">${formatNumber(data.cashFlow.totalIn)} IQD</td><td class="number">${formatUsd(cashFlow.totalInUSD)} USD</td><td></td></tr></tbody></table></div>
    <div class="section"><h2>التدفقات الخارجة</h2><table><thead><tr><th>المصدر</th><th>المبلغ (IQD)</th><th>المبلغ (USD)</th><th>العدد</th></tr></thead><tbody>${outflowRows || `<tr><td colspan="4" class="muted">لا توجد تدفقات خارجة ضمن الفترة.</td></tr>`}<tr class="total"><td>إجمالي الخارج</td><td class="number">${formatNumber(data.cashFlow.totalOut)} IQD</td><td class="number">${formatUsd(cashFlow.totalOutUSD)} USD</td><td></td></tr><tr class="total"><td>صافي التدفق</td><td class="number">${formatNumber(data.cashFlow.netFlow)} IQD</td><td class="number">${formatUsd(cashFlow.netFlowUSD)} USD</td><td></td></tr></tbody></table><p class="muted">أساس التدفق: ${data.cashFlow.source === "journal" ? "دفتر اليومية" : "حركات القاصة المسجلة"}. الدولار والدينار مستقلان، دون تحويل أو جمع بين العملتين.</p></div>
    <div class="section"><h2>الذمم والتحصيل</h2><table><thead><tr><th>البند</th><th>الرصيد</th></tr></thead><tbody>${tableRows([["ديون العملاء", data.receivables.debts.total], ["الأقساط المتبقية", data.receivables.installments.total], ["أرصدة شركات التوصيل", data.receivables.delivery.total]])}<tr class="total"><td>إجمالي الذمم</td><td class="number">${formatNumber(data.receivables.grandTotal)} IQD</td></tr>${Number(data.receivables.grandTotalUSD || 0) > 0 ? `<tr><td>ديون العملاء (USD)</td><td class="number">$${formatUsd(data.receivables.debts.totalUSD || 0)}</td></tr><tr><td>الأقساط المتبقية (USD)</td><td class="number">$${formatUsd(data.receivables.installments.totalUSD || 0)}</td></tr><tr class="total"><td>إجمالي الذمم (USD — لا تُجمع مع الدينار)</td><td class="number">$${formatUsd(data.receivables.grandTotalUSD || 0)}</td></tr>` : ""}</tbody></table></div>
    <div class="section"><h2>تقادم الذمم</h2><table><thead><tr><th>الفئة</th><th>الرصيد</th></tr></thead><tbody>${tableRows(Object.entries(data.receivables.aging).map(([key, value]) => [AGING_LABELS[key] || key, value]))}</tbody></table></div>
    <div class="footer"><span>الأرصدة تعرض الحالة وقت إنشاء التقرير، بينما التدفق مقيد بتاريخ الفترة.</span><span class="ltr">${escapeHtml(formatGeneratedAt(data.generatedAt))}</span></div>
  </section>
  <section class="page page-break">
    <header class="brand"><div><div class="brand-name">${escapeHtml(data.store.name)}</div><div class="muted" dir="ltr">Powered by X-Milon</div></div><div class="document-title">المصروفات والتسوية</div></header>
    <div class="section"><h2>المصروفات حسب الفئة</h2><table><thead><tr><th>الفئة</th><th>المبلغ</th><th>العدد</th></tr></thead><tbody>${expensesRows.length ? tableRows(expensesRows) : `<tr><td colspan="3" class="muted">لا توجد مصروفات ضمن الفترة.</td></tr>`}<tr class="total"><td>إجمالي المصروفات</td><td class="number">${formatNumber(report.costs.expenses)} IQD</td><td></td></tr></tbody></table></div>
    <div class="section"><h2>الفترات المحاسبية المتقاطعة</h2><div class="notice"><b>الحالة:</b> ${escapeHtml(RECONCILIATION_LABELS[data.reconciliation.status])}</div><table><thead><tr><th>من</th><th>إلى</th><th>الحالة</th><th>ملاحظات التسوية</th></tr></thead><tbody>${periodRows || `<tr><td colspan="4" class="muted">لا توجد فترة محاسبية مسجلة تتقاطع مع نطاق التقرير.</td></tr>`}</tbody></table></div>
    <div class="section"><h2>أساس التقرير</h2><div class="notice pre">الإيرادات والتكاليف والربح: نتيجة تقرير الفترة الخادمي.\nالتدفق النقدي: ${data.cashFlow.source === "journal" ? "دفتر اليومية" : "حركات القاصة المسجلة"}، IQD وUSD مستقلتان دون صرف ضمني.\nالذمم: الرصيد المفتوح وقت إنشاء التقرير.\nلا يعيد ملف التصدير حساب الإجماليات من جداول الواجهة.</div></div>
    <div class="footer"><span>تقرير مشاركة محاسبي صادر من Milon ERP</span><span class="ltr">Page 3 / 3</span></div>
  </section></body></html>`;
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

export async function downloadConsolidatedAccountingPdf(data: ConsolidatedAccountingExport, beforeSave?: () => void) {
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
    iframe.contentDocument?.write(buildConsolidatedAccountingPdfHtml(data, CAIRO_FONT_BASE64));
    iframe.contentDocument?.close();
    await new Promise<void>((resolve) => { iframe.onload = () => resolve(); setTimeout(resolve, 500); });
    await iframe.contentDocument?.fonts?.ready;
    const pages = Array.from(iframe.contentDocument?.querySelectorAll<HTMLElement>(".page") || []);
    if (!pages.length) throw new Error("ACCOUNTING_PDF_RENDER_EMPTY");
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let index = 0; index < pages.length; index += 1) {
      const canvas = await html2canvas(pages[index], { scale: 1.7, backgroundColor: "#ffffff", useCORS: true, logging: false });
      // UIX-07: a page that ran longer than A4 continues on further A4 pages at its natural scale.
      addCanvasAsA4Pages(pdf, canvas, { startOnNewPage: index > 0, breakpoints: measurePageBreakpoints(pages[index], canvas.height), topPadPx: 40 * 1.7, bottomPadPx: 40 * 1.7 });
    }
    beforeSave?.();
    pdf.save(consolidatedAccountingFilename(data, "pdf"));
  } finally {
    iframe.remove();
  }
}

type WorksheetRow = Array<string | number | UsdAmount>;

function sourceNote(data: ConsolidatedAccountingExport, section: string) {
  return `Source: Milon ERP accounting.reports.consolidated; period ${data.period.startDate} to ${data.period.endDate}; section ${section}; generated ${data.generatedAt}.`;
}

export async function buildConsolidatedAccountingWorkbook(data: ConsolidatedAccountingExport) {
  const { default: ExcelJS } = await import("exceljs");
  const cashFlow = cashFlowWithUSD(data);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Milon ERP";
  workbook.created = new Date(data.generatedAt);
  workbook.subject = "Consolidated accounting report";
  workbook.title = `Milon Accounting ${data.period.startDate} - ${data.period.endDate}`;

  const addSheet = (name: string, subtitle: string, headers: string[], rows: WorksheetRow[], sourceSection: string) => {
    const sheet = workbook.addWorksheet(name, { views: [{ rightToLeft: true, showGridLines: false }] });
    sheet.getColumn(1).width = 20;
    sheet.getColumn(2).width = 20;
    const lastColumn = 2 + Math.max(headers.length, 2);
    sheet.mergeCells(3, 3, 3, lastColumn);
    const titleCell = sheet.getCell(3, 3);
    titleCell.value = `Milon | ${name}`;
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_COLOR } };
    titleCell.font = { name: "Arial", size: 16, bold: true, color: { argb: WHITE } };
    titleCell.alignment = { horizontal: "right", vertical: "middle" };
    sheet.getRow(3).height = 27;
    sheet.getCell(5, 3).value = subtitle;
    sheet.getCell(5, 3).font = { name: "Arial", size: 11, bold: true, color: { argb: BLACK } };
    sheet.getCell(6, 3).value = `(IQD unless otherwise stated) | ${data.period.startDate} to ${data.period.endDate}`;
    sheet.getCell(6, 3).font = { name: "Arial", size: 10, italic: true, color: { argb: BLACK } };
    const headerRow = sheet.getRow(8);
    headers.forEach((header, index) => {
      const cell = headerRow.getCell(index + 3);
      cell.value = header;
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SECTION_COLOR } };
      cell.font = { name: "Arial", bold: true, color: { argb: BLACK } };
      cell.alignment = { horizontal: "right", vertical: "middle" };
      cell.border = { bottom: { style: "thin", color: { argb: BORDER_COLOR } } };
    });
    rows.forEach((values, rowIndex) => {
      const row = sheet.getRow(9 + rowIndex);
      values.forEach((value, columnIndex) => {
        const cell = row.getCell(columnIndex + 3);
        const isUsd = value instanceof UsdAmount;
        cell.value = isUsd ? value.value : value;
        cell.font = { name: "Arial", color: { argb: typeof value === "number" || isUsd ? INPUT_COLOR : BLACK } };
        cell.alignment = { horizontal: "right", vertical: "middle", wrapText: true };
        if (typeof value === "number" || isUsd) {
          cell.numFmt = isUsd ? USD_FORMAT : IQD_FORMAT;
          cell.note = sourceNote(data, sourceSection);
        }
      });
    });
    for (let columnIndex = 3; columnIndex <= lastColumn; columnIndex += 1) {
      const column = sheet.getColumn(columnIndex);
      const maxLength = Math.max(12, ...column.values.slice(3).map((value) => String(value ?? "").length + 2));
      column.width = Math.min(42, maxLength);
    }
    sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.35, right: 0.35, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    sheet.headerFooter.oddFooter = `&R${name} | Page &P of &N`;
    sheet.pageSetup.printArea = `B2:${sheet.getColumn(lastColumn).letter}${Math.max(9, 8 + rows.length)}`;
    return sheet;
  };

  addSheet("الملخص", `تقرير المحاسبة المجمّع — ${data.store.name}`, ["البند", "القيمة", "ملاحظة"], [
    ["إجمالي الإيرادات", data.report.revenue.total, "من تقرير الفترة الخادمي"],
    ["إجمالي التكاليف والمصروفات", data.report.costs.total, "من تقرير الفترة الخادمي"],
    ["الربح الإجمالي", data.report.profit.gross ?? incompleteProfit, "من تقرير الفترة الخادمي"],
    ["صافي الربح", data.report.profit.net ?? incompleteProfit, data.report.profit.margin == null ? incompleteProfit : `هامش ${data.report.profit.margin}%`],
    ["إجمالي التدفقات الداخلة", data.cashFlow.totalIn, `المصدر: ${data.cashFlow.source}`],
    ["إجمالي التدفقات الخارجة", data.cashFlow.totalOut, `المصدر: ${data.cashFlow.source}`],
    ["صافي التدفق النقدي", data.cashFlow.netFlow, "الداخل ناقص الخارج"],
    ...(cashFlow.totalInUSD !== undefined || cashFlow.totalOutUSD !== undefined ? [
      ["إجمالي التدفقات الداخلة (USD)", usd(cashFlow.totalInUSD), "بالدولار — لا يُجمع مع الدينار"],
      ["إجمالي التدفقات الخارجة (USD)", usd(cashFlow.totalOutUSD), "بالدولار — لا يُجمع مع الدينار"],
      ["صافي التدفق النقدي (USD)", usd(cashFlow.netFlowUSD), "الداخل ناقص الخارج بالدولار فقط"],
    ] : []),
    ["إجمالي الذمم", data.receivables.grandTotal, "الرصيد وقت إنشاء التقرير"],
    ...(Number(data.receivables.grandTotalUSD || 0) > 0 ? [["إجمالي الذمم (USD)", usd(data.receivables.grandTotalUSD), "بالدولار — لا يُجمع مع الدينار"]] : []),
    ["حالة الفترة", RECONCILIATION_LABELS[data.reconciliation.status], hasConsolidatedAccountingActivity(data) ? "توجد حركة" : "فترة بلا حركة"],
  ], "summary");

  addSheet("الإيرادات", `الإيرادات والربحية — ${data.store.name}`, ["البند", "المبلغ", "العدد"], [
    ["مبيعات الأجهزة", data.report.revenue.phoneSales, data.report.counts.phoneSales],
    ["إجمالي الفواتير (USD)", usd(data.report.revenue.phoneSalesUSD), data.report.itemBreakdown?.totals.invoiceCount ?? data.report.counts.phoneSales],
    ["مبيعات الإكسسوارات", data.report.revenue.accessories, data.report.counts.accessories],
    ...merchandiseRows(data.report).map(row => [row.ar, row.revenue, row.count]),
    ["الصيانة الخارجية", data.report.revenue.externalMaintenance, data.report.counts.externalMaintenance],
    ["المرتجعات", -data.report.revenue.returns, data.report.counts.returns],
    ["إجمالي الإيرادات", data.report.revenue.total, ""],
    ["الربح الإجمالي", data.report.profit.gross ?? incompleteProfit, ""],
    ["صافي الربح", data.report.profit.net ?? incompleteProfit, ""],
  ], "revenue and profit");

  addSheet("التكاليف", `التكاليف والمصروفات — ${data.store.name}`, ["البند", "المبلغ", "العدد"], [
    ["كلفة الأجهزة المباعة", data.report.itemBreakdown?.categories.phones.netCost ?? data.report.costs.phonePurchase, ""],
    ["كلفة الإكسسوارات", data.report.costs.accessories, ""],
    ...merchandiseRows(data.report).map(row => [`كلفة ${row.ar}`, row.cost, ""]),
    ["كلفة الصيانة الخارجية", data.report.costs.externalMaintenance, ""],
    ["المصروفات التشغيلية", data.report.costs.expenses, ""],
    ["الرواتب المصروفة (الموارد البشرية)", Number(data.report.costs.payroll || 0), ""],
    ["تكاليف الضمان (استرداد واستبدال)", Number(data.report.costs.warrantyRefunds || 0) + Number(data.report.costs.warrantyReplacements || 0), ""],
    ...data.report.expensesByCategory.map((item) => [`مصروف: ${EXPENSE_LABELS[item.category] || item.category}`, Number(item.totalDinar || 0), Number(item.count || 0)]),
    ["إجمالي التكاليف والمصروفات", data.report.costs.total, ""],
  ], "costs and expenses");

  addSheet("التدفق النقدي", `التدفق النقدي — ${data.store.name}`, ["الاتجاه", "المصدر", "المبلغ (IQD)", "المبلغ (USD)", "العدد"], [
    ...cashFlow.inflows.map((item) => ["داخل", CASH_FLOW_LABELS[item.type || ""] || item.type || "غير مصنف", item.total, usd(item.totalUSD), item.count]),
    ...cashFlow.outflows.map((item) => ["خارج", CASH_FLOW_LABELS[item.type || ""] || item.type || "غير مصنف", item.total, usd(item.totalUSD), item.count]),
    ["ملخص", "إجمالي الداخل", data.cashFlow.totalIn, usd(cashFlow.totalInUSD), ""],
    ["ملخص", "إجمالي الخارج", data.cashFlow.totalOut, usd(cashFlow.totalOutUSD), ""],
    ["ملخص", "صافي التدفق", data.cashFlow.netFlow, usd(cashFlow.netFlowUSD), ""],
  ], "cash flow");

  addSheet("الذمم", `الذمم والتحصيل — ${data.store.name}`, ["الفئة", "البند", "الرصيد", "ملاحظة"], [
    ["الذمم", "ديون العملاء", data.receivables.debts.total, "الرصيد المفتوح"],
    ["الذمم", "الأقساط المتبقية", data.receivables.installments.total, "الرصيد المفتوح"],
    ["الذمم", "شركات التوصيل", data.receivables.delivery.total, "الرصيد المعلّق"],
    ...Object.entries(data.receivables.aging).map(([key, value]) => ["تقادم", AGING_LABELS[key] || key, value, ""]),
    ["الذمم", "الإجمالي", data.receivables.grandTotal, "الرصيد وقت إنشاء التقرير"],
    ...(Number(data.receivables.grandTotalUSD || 0) > 0 ? [
      ["الذمم (USD)", "ديون العملاء", usd(data.receivables.debts.totalUSD), "بالدولار"],
      ["الذمم (USD)", "الأقساط المتبقية", usd(data.receivables.installments.totalUSD), "بالدولار"],
      ...Object.entries(data.receivables.agingUSD || {}).filter(([, value]) => Number(value) > 0).map(([key, value]) => ["تقادم (USD)", AGING_LABELS[key] || key, usd(value), "بالدولار"]),
      ["الذمم (USD)", "الإجمالي", usd(data.receivables.grandTotalUSD), "لا يُجمع مع الدينار"],
    ] : []),
  ], "receivables and aging");

  addSheet("التسوية", `الإقفال والتسوية — ${data.store.name}`, ["من", "إلى", "الحالة", "ملاحظات التسوية"], data.reconciliation.periods.length ? data.reconciliation.periods.map((period) => [period.periodStart, period.periodEnd, period.status === "closed" ? "مقفلة" : "مفتوحة", period.closingNotes || "—"]) : [[data.period.startDate, data.period.endDate, RECONCILIATION_LABELS[data.reconciliation.status], "لا توجد فترة محاسبية متقاطعة"]], "accounting periods and reconciliation");

  return workbook;
}

export async function downloadConsolidatedAccountingExcel(data: ConsolidatedAccountingExport, beforeSave?: () => void) {
  const workbook = await buildConsolidatedAccountingWorkbook(data);
  const buffer = await workbook.xlsx.writeBuffer();
  beforeSave?.();
  downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), consolidatedAccountingFilename(data, "xlsx"));
}
