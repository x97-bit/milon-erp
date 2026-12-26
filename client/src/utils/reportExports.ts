import { merchandiseRows } from "@/lib/merchandiseRows";
/**
 * Report Export Utilities
 * Professional Arabic PDF (HTML-based with Cairo font) and Excel exports
 * Supports: Comprehensive report + Individual per-tab reports
 */
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";
import { createExcelJsFacade } from "@/utils/excelWorkbook";

// ===== TYPES =====
export interface ExportData {
  storeName: string;
  periodStartDate: string;
  periodEndDate: string;
  salesCalc: {
    totalDinar: number;
    totalUSD: number;
    totalRefundsDinar: number;
    totalRefundsUSD: number;
    netDinar: number;
    netUSD: number;
    count: number;
    itemsCount: number;
    returnsCount: number;
    bySeller: Record<string, { dinar: number; usd: number; count: number }>;
  };
  purchasesCalc: {
    totalDinar: number;
    totalUSD: number;
    countDinar: number;
    countUSD: number;
    totalCount: number;
    bySupplier: Record<string, { dinar: number; usd: number; count: number }>;
  };
  inventoryCalc: {
    totalItems: number;
    totalQuantity: number;
    soldCount: number;
    inMaintenanceCount: number;
    stockValueDinar: number;
    stockValueUSD: number;
    byType: Record<string, number>;
  };
  maintenanceCalc: {
    totalRevenue: number;
    totalPartsCost: number;
    totalLaborCost: number;
    totalProfit: number;
    completedCount: number;
  };
  overallProfit: {
    netProfitDinar: number;
    salesProfitDinar: number;
    maintenanceProfit: number;
    profitMargin: number;
  };
  expensesChartData: Array<{ name: string; value: number; count: number }>;
  installmentStats: any;
  debtStats: any;
  turnoverData: any;
  dailyReport: any;
  dailyReportDate: string;
  productTypeLabels: Record<string, string>;
}

// ===== SHARED STYLES =====
const getPDFStyles = () => `
  @font-face { font-family: 'Cairo'; font-style: normal; font-weight: 400; src: url(data:font/truetype;base64,${CAIRO_FONT_BASE64}) format('truetype'); }
  @font-face { font-family: 'Cairo'; font-style: normal; font-weight: 600; src: url(data:font/truetype;base64,${CAIRO_FONT_BASE64}) format('truetype'); }
  @font-face { font-family: 'Cairo'; font-style: normal; font-weight: 700; src: url(data:font/truetype;base64,${CAIRO_FONT_BASE64}) format('truetype'); }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Cairo', Arial, sans-serif; background: #fff; color: #1f2937; font-size: 12px; line-height: 1.5; direction: rtl; padding: 16px; }
  .header { text-align: center; margin-bottom: 20px; padding-bottom: 12px; border-bottom: 3px solid #0071e3; }
  .header h1 { font-size: 20px; font-weight: 700; color: #0071e3; margin-bottom: 2px; }
  .header h2 { font-size: 14px; font-weight: 600; color: #374151; margin-bottom: 4px; }
  .header p { font-size: 11px; color: #6b7280; }
  .section { margin-bottom: 16px; page-break-inside: avoid; }
  .section-title { font-size: 14px; font-weight: 700; color: #1f2937; margin-bottom: 8px; padding: 5px 10px; background: #f0f9ff; border-right: 4px solid #0071e3; border-radius: 4px; }
  .section-title.green { border-right-color: #059669; background: #ecfdf5; }
  .section-title.red { border-right-color: #dc2626; background: #fef2f2; }
  .section-title.purple { border-right-color: #7c3aed; background: #f5f3ff; }
  .section-title.amber { border-right-color: #d97706; background: #fffbeb; }
  .section-title.sky { border-right-color: #0284c7; background: #f0f9ff; }
  .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
  .summary-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
  .summary-card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; text-align: center; }
  .summary-card .label { font-size: 10px; color: #6b7280; margin-bottom: 3px; }
  .summary-card .value { font-size: 14px; font-weight: 700; direction: ltr; display: inline-block; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 11px; }
  th { background: #0071e3; color: #fff; padding: 7px 10px; text-align: center; font-weight: 600; font-size: 11px; }
  th.green { background: #059669; }
  th.red { background: #dc2626; }
  th.purple { background: #7c3aed; }
  th.amber { background: #d97706; }
  th.sky { background: #0284c7; }
  td { padding: 6px 10px; border-bottom: 1px solid #e5e7eb; font-size: 11px; }
  tr:nth-child(even) { background: #f9fafb; }
  .profit-box { border: 2px solid; border-radius: 8px; padding: 12px; text-align: center; margin-bottom: 16px; }
  .profit-box .label { font-size: 12px; color: #4b5563; }
  .profit-box .value { font-size: 20px; font-weight: 700; direction: ltr; display: inline-block; }
  .progress-bar { height: 8px; background: #e5e7eb; border-radius: 4px; overflow: hidden; margin: 4px 0; }
  .progress-fill { height: 100%; border-radius: 4px; }
  .footer { text-align: center; font-size: 9px; color: #9ca3af; margin-top: 16px; padding-top: 10px; border-top: 1px solid #e5e7eb; }
  .page-break { page-break-before: always; }
  @media print { body { padding: 8px; } }
  @page { size: A4 landscape; margin: 10mm; }
`;

// ===== HTML HELPERS =====
const escapeHTML = (value: unknown) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const wrapHTML = (title: string, subtitle: string, storeName: string, period: string, body: string) => `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="UTF-8"><style>${getPDFStyles()}</style></head>
<body>
  <div class="header">
    ${storeName ? `<h1>${escapeHTML(storeName)}</h1>` : ''}
    <p dir="ltr">Powered by X-Milon</p>
    <h2>${escapeHTML(title)}</h2>
    <p>${escapeHTML(subtitle)}</p>
    <p>الفترة: ${escapeHTML(period)}</p>
    ${storeName ? `<p style="margin-top:3px;">المتجر: ${escapeHTML(storeName)}</p>` : ''}
  </div>
  ${body}
  <div class="footer">
    <p>تم إنشاء هذا التقرير تلقائياً بواسطة نظام ميلون لإدارة المبيعات | ${escapeHTML(new Date().toLocaleString('ar-IQ-u-nu-latn'))}</p>
  </div>
</body>
</html>`;

const printHTML = (html: string) => {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'absolute';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '297mm';
  iframe.style.height = '210mm';
  iframe.style.border = 'none';
  document.body.appendChild(iframe);
  iframe.contentDocument?.open();
  iframe.contentDocument?.write(html);
  iframe.contentDocument?.close();
  iframe.onload = () => {
    setTimeout(() => {
      iframe.contentWindow?.print();
      setTimeout(() => { document.body.removeChild(iframe); }, 1000);
    }, 500);
  };
};

// ===== SECTION BUILDERS =====
function buildFinancialSummarySection(d: ExportData): string {
  const profitColor = d.overallProfit.netProfitDinar >= 0 ? '#059669' : '#dc2626';
  return `
  <div class="profit-box" style="background:${profitColor}08; border-color:${profitColor};">
    <div class="label">صافي الربح الإجمالي</div>
    <div class="value" style="color:${profitColor};">${d.overallProfit.netProfitDinar.toLocaleString("en-US")} IQD</div>
    <div style="font-size:11px; color:#6b7280; margin-top:3px;">هامش الربح: ${d.overallProfit.profitMargin.toFixed(1)}%</div>
  </div>
  <div class="summary-grid">
    <div class="summary-card"><div class="label">إجمالي المبيعات (دينار)</div><div class="value" style="color:#2563eb;">${d.salesCalc.totalDinar.toLocaleString("en-US")} IQD</div></div>
    <div class="summary-card"><div class="label">إجمالي المبيعات (دولار)</div><div class="value" style="color:#059669;">$${d.salesCalc.totalUSD.toLocaleString("en-US")}</div></div>
    <div class="summary-card"><div class="label">عدد المبيعات</div><div class="value" style="color:#7c3aed;">${d.salesCalc.count} (${d.salesCalc.itemsCount} قطعة)</div></div>
    <div class="summary-card"><div class="label">أرباح الصيانة</div><div class="value" style="color:#ea580c;">${d.maintenanceCalc.totalProfit.toLocaleString("en-US")} IQD</div></div>
  </div>
  <div class="section">
    <div class="section-title">الملخص المالي</div>
    <table>
      <thead><tr><th style="text-align:right;">البند</th><th>المبلغ (دينار)</th><th>المبلغ (دولار)</th><th>العدد</th></tr></thead>
      <tbody>
        <tr><td style="text-align:right; font-weight:600;">مبيعات الهواتف والأجهزة</td><td style="text-align:center; direction:ltr; color:#2563eb;">${d.salesCalc.totalDinar.toLocaleString("en-US")} IQD</td><td style="text-align:center; direction:ltr; color:#059669;">$${d.salesCalc.totalUSD.toLocaleString("en-US")}</td><td style="text-align:center;">${d.salesCalc.count}</td></tr>
        <tr><td style="text-align:right; font-weight:600; color:#dc2626;">المرتجعات</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${d.salesCalc.totalRefundsDinar.toLocaleString("en-US")} IQD</td><td style="text-align:center; direction:ltr; color:#dc2626;">-$${d.salesCalc.totalRefundsUSD.toLocaleString("en-US")}</td><td style="text-align:center;">${d.salesCalc.returnsCount}</td></tr>
        <tr style="background:#ecfdf5;"><td style="text-align:right; font-weight:700;">صافي المبيعات</td><td style="text-align:center; direction:ltr; font-weight:700; color:#059669;">${d.salesCalc.netDinar.toLocaleString("en-US")} IQD</td><td style="text-align:center; direction:ltr; font-weight:700; color:#059669;">$${d.salesCalc.netUSD.toLocaleString("en-US")}</td><td style="text-align:center;">-</td></tr>
        <tr><td style="text-align:right; font-weight:600;">المشتريات (دينار)</td><td style="text-align:center; direction:ltr;">${d.purchasesCalc.totalDinar.toLocaleString("en-US")} IQD</td><td style="text-align:center;">-</td><td style="text-align:center;">${d.purchasesCalc.countDinar}</td></tr>
        <tr><td style="text-align:right; font-weight:600;">المشتريات (دولار)</td><td style="text-align:center;">-</td><td style="text-align:center; direction:ltr;">$${d.purchasesCalc.totalUSD.toLocaleString("en-US")}</td><td style="text-align:center;">${d.purchasesCalc.countUSD}</td></tr>
        <tr><td style="text-align:right; font-weight:600;">إيرادات الصيانة الخارجية</td><td style="text-align:center; direction:ltr;">${d.maintenanceCalc.totalRevenue.toLocaleString("en-US")} IQD</td><td style="text-align:center;">-</td><td style="text-align:center;">${d.maintenanceCalc.completedCount}</td></tr>
        <tr><td style="text-align:right; font-weight:600;">ربح الصيانة</td><td style="text-align:center; direction:ltr; color:#059669;">${d.maintenanceCalc.totalProfit.toLocaleString("en-US")} IQD</td><td style="text-align:center;">-</td><td style="text-align:center;">-</td></tr>
      </tbody>
    </table>
  </div>`;
}

function buildSellersSection(d: ExportData): string {
  const sellers = Object.entries(d.salesCalc.bySeller).sort((a, b) => b[1].dinar - a[1].dinar);
  if (sellers.length === 0) return '';
  const totalSales = sellers.reduce((sum, [, data]) => sum + data.count, 0);
  const rows = sellers.map(([name, data], i) => `
    <tr>
      <td style="text-align:center;">${i + 1}</td>
      <td style="text-align:right; font-weight:600;">${escapeHTML(name)}</td>
      <td style="text-align:center;">${data.count}</td>
      <td style="text-align:center;">${totalSales > 0 ? ((data.count / totalSales) * 100).toFixed(0) : 0}%</td>
      <td style="text-align:center; direction:ltr;">${data.dinar.toLocaleString("en-US")} IQD</td>
      <td style="text-align:center; direction:ltr;">$${data.usd.toLocaleString("en-US")}</td>
    </tr>`).join('');
  return `
  <div class="section">
    <div class="section-title green">أداء البائعين</div>
    <table>
      <thead><tr><th class="green">#</th><th class="green" style="text-align:right;">البائع</th><th class="green">عدد المبيعات</th><th class="green">النسبة</th><th class="green">المبلغ (دينار)</th><th class="green">المبلغ (دولار)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function buildSuppliersSection(d: ExportData): string {
  const suppliers = Object.entries(d.purchasesCalc.bySupplier).sort((a, b) => b[1].dinar - a[1].dinar);
  if (suppliers.length === 0) return '';
  const rows = suppliers.map(([name, data], i) => `
    <tr>
      <td style="text-align:center;">${i + 1}</td>
      <td style="text-align:right; font-weight:600;">${escapeHTML(name)}</td>
      <td style="text-align:center;">${data.count}</td>
      <td style="text-align:center; direction:ltr;">${data.dinar.toLocaleString("en-US")} IQD</td>
      <td style="text-align:center; direction:ltr;">$${data.usd.toLocaleString("en-US")}</td>
    </tr>`).join('');
  return `
  <div class="section">
    <div class="section-title purple">المشتريات حسب المورد</div>
    <table>
      <thead><tr><th class="purple">#</th><th class="purple" style="text-align:right;">المورد</th><th class="purple">عدد القطع</th><th class="purple">المبلغ (دينار)</th><th class="purple">المبلغ (دولار)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="text-align:center; font-size:10px; color:#6b7280; margin-top:4px;">${d.purchasesCalc.totalCount} عملية شراء | إجمالي: ${d.purchasesCalc.totalDinar.toLocaleString("en-US")} IQD + $${d.purchasesCalc.totalUSD.toLocaleString("en-US")}</p>
  </div>`;
}

function buildInventorySection(d: ExportData): string {
  const typeRows = Object.entries(d.inventoryCalc.byType).map(([type, count]) => `
    <tr>
      <td style="text-align:right; font-weight:600;">${escapeHTML(d.productTypeLabels[type] || type)}</td>
      <td style="text-align:center;">${count}</td>
    </tr>`).join('');
  return `
  <div class="section">
    <div class="section-title sky">ملخص المخزون</div>
    <div class="summary-grid">
      <div class="summary-card"><div class="label">قطع متوفرة</div><div class="value" style="color:#2563eb;">${d.inventoryCalc.totalQuantity}</div></div>
      <div class="summary-card"><div class="label">قطع مباعة</div><div class="value" style="color:#059669;">${d.inventoryCalc.soldCount}</div></div>
      <div class="summary-card"><div class="label">قيمة المخزون (دينار)</div><div class="value" style="color:#7c3aed;">${d.inventoryCalc.stockValueDinar.toLocaleString("en-US")}</div></div>
      <div class="summary-card"><div class="label">قيمة المخزون (دولار)</div><div class="value" style="color:#ea580c;">$${d.inventoryCalc.stockValueUSD.toLocaleString("en-US")}</div></div>
    </div>
    ${Object.keys(d.inventoryCalc.byType).length > 0 ? `
    <table>
      <thead><tr><th class="sky" style="text-align:right;">النوع</th><th class="sky">العدد</th></tr></thead>
      <tbody>${typeRows}</tbody>
    </table>` : ''}
  </div>`;
}

function buildMaintenanceSection(d: ExportData): string {
  return `
  <div class="section">
    <div class="section-title amber">ملخص الصيانة الخارجية</div>
    <table>
      <thead><tr><th class="amber" style="text-align:right;">البند</th><th class="amber">المبلغ (دينار)</th></tr></thead>
      <tbody>
        <tr><td style="text-align:right; font-weight:600;">إيرادات الصيانة</td><td style="text-align:center; direction:ltr; color:#2563eb;">+${d.maintenanceCalc.totalRevenue.toLocaleString("en-US")} IQD</td></tr>
        <tr><td style="text-align:right; font-weight:600;">تكلفة القطع</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${d.maintenanceCalc.totalPartsCost.toLocaleString("en-US")} IQD</td></tr>
        <tr><td style="text-align:right; font-weight:600;">تكلفة العمل</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${d.maintenanceCalc.totalLaborCost.toLocaleString("en-US")} IQD</td></tr>
        <tr style="background:#ecfdf5;"><td style="text-align:right; font-weight:700;">صافي ربح الصيانة</td><td style="text-align:center; direction:ltr; font-weight:700; color:#059669;">${d.maintenanceCalc.totalProfit.toLocaleString("en-US")} IQD</td></tr>
      </tbody>
    </table>
    <p style="text-align:center; font-size:10px; color:#6b7280; margin-top:4px;">${d.maintenanceCalc.completedCount} عملية صيانة مكتملة</p>
  </div>`;
}

function buildExpensesSection(d: ExportData): string {
  if (d.expensesChartData.length === 0) return '';
  const totalExpenses = d.expensesChartData.reduce((sum, e) => sum + e.value, 0);
  const rows = d.expensesChartData.map((e, i) => `
    <tr>
      <td style="text-align:center;">${i + 1}</td>
      <td style="text-align:right; font-weight:600;">${escapeHTML(e.name)}</td>
      <td style="text-align:center; direction:ltr;">${e.value.toLocaleString("en-US")} IQD</td>
      <td style="text-align:center;">${e.count}</td>
      <td style="text-align:center;">${totalExpenses > 0 ? ((e.value / totalExpenses) * 100).toFixed(1) : 0}%</td>
    </tr>`).join('');
  return `
  <div class="section">
    <div class="section-title red">المصاريف</div>
    <div class="summary-grid-3">
      <div class="summary-card"><div class="label">إجمالي المصاريف</div><div class="value" style="color:#dc2626;">${totalExpenses.toLocaleString("en-US")} IQD</div></div>
      <div class="summary-card"><div class="label">عدد العمليات</div><div class="value" style="color:#7c3aed;">${d.expensesChartData.reduce((s, e) => s + e.count, 0)}</div></div>
      <div class="summary-card"><div class="label">عدد الفئات</div><div class="value" style="color:#0284c7;">${d.expensesChartData.length}</div></div>
    </div>
    <table>
      <thead><tr><th class="red">#</th><th class="red" style="text-align:right;">الفئة</th><th class="red">المبلغ (دينار)</th><th class="red">العدد</th><th class="red">النسبة</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function buildInstallmentsSection(d: ExportData): string {
  if (!d.installmentStats) return '';
  const stats = d.installmentStats;
  const collectionRate = stats.totalCollected + stats.totalRemaining > 0
    ? (stats.totalCollected / (stats.totalCollected + stats.totalRemaining)) * 100 : 0;
  return `
  <div class="section">
    <div class="section-title sky">الأقساط</div>
    <div class="summary-grid">
      <div class="summary-card"><div class="label">إجمالي العقود</div><div class="value" style="color:#2563eb;">${stats.totalContracts}</div></div>
      <div class="summary-card"><div class="label">عقود نشطة</div><div class="value" style="color:#0284c7;">${stats.activeContracts}</div></div>
      <div class="summary-card"><div class="label">مكتملة</div><div class="value" style="color:#059669;">${stats.completedContracts}</div></div>
      <div class="summary-card"><div class="label">متأخرة</div><div class="value" style="color:#dc2626;">${stats.overdueContracts}</div></div>
    </div>
    <table>
      <thead><tr><th class="sky" style="text-align:right;">البند</th><th class="sky">المبلغ (دينار)</th></tr></thead>
      <tbody>
        <tr><td style="text-align:right; font-weight:600;">إجمالي المحصّل</td><td style="text-align:center; direction:ltr; color:#059669;">${stats.totalCollected.toLocaleString("en-US")} IQD</td></tr>
        <tr><td style="text-align:right; font-weight:600;">المتبقي</td><td style="text-align:center; direction:ltr; color:#d97706;">${stats.totalRemaining.toLocaleString("en-US")} IQD</td></tr>
        <tr style="background:#ecfdf5;"><td style="text-align:right; font-weight:700;">نسبة التحصيل</td><td style="text-align:center; font-weight:700; color:#059669;">${collectionRate.toFixed(1)}%</td></tr>
      </tbody>
    </table>
    <div class="progress-bar"><div class="progress-fill" style="width:${collectionRate}%; background:#059669;"></div></div>
  </div>`;
}

function buildDebtsSection(d: ExportData): string {
  if (!d.debtStats) return '';
  const stats = d.debtStats;
  const rateIQD = stats.totalIQD > 0 ? (stats.paidIQD / stats.totalIQD) * 100 : 0;
  const rateUSD = stats.totalUSD > 0 ? (stats.paidUSD / stats.totalUSD) * 100 : 0;
  return `
  <div class="section">
    <div class="section-title amber">دفتر الديون</div>
    <div class="summary-grid">
      <div class="summary-card"><div class="label">إجمالي السجلات</div><div class="value" style="color:#0284c7;">${stats.totalDebts}</div></div>
      <div class="summary-card"><div class="label">نشطة</div><div class="value" style="color:#2563eb;">${stats.activeDebts}</div></div>
      <div class="summary-card"><div class="label">متأخرة</div><div class="value" style="color:#d97706;">${stats.overdueDebts}</div></div>
      <div class="summary-card"><div class="label">مكتملة</div><div class="value" style="color:#059669;">${stats.paidDebts}</div></div>
    </div>
    <table>
      <thead><tr><th class="amber" style="text-align:right;">العملة</th><th class="amber">الإجمالي</th><th class="amber">المدفوع</th><th class="amber">المتبقي</th><th class="amber">نسبة التحصيل</th></tr></thead>
      <tbody>
        ${stats.totalIQD > 0 ? `<tr><td style="text-align:right; font-weight:600;">دينار عراقي</td><td style="text-align:center; direction:ltr;">${stats.totalIQD.toLocaleString("en-US")} IQD</td><td style="text-align:center; direction:ltr; color:#059669;">${stats.paidIQD.toLocaleString("en-US")} IQD</td><td style="text-align:center; direction:ltr; color:#dc2626;">${stats.remainingIQD.toLocaleString("en-US")} IQD</td><td style="text-align:center; font-weight:600;">${rateIQD.toFixed(1)}%</td></tr>` : ''}
        ${stats.totalUSD > 0 ? `<tr><td style="text-align:right; font-weight:600;">دولار أمريكي</td><td style="text-align:center; direction:ltr;">$${stats.totalUSD.toLocaleString("en-US")}</td><td style="text-align:center; direction:ltr; color:#059669;">$${stats.paidUSD.toLocaleString("en-US")}</td><td style="text-align:center; direction:ltr; color:#dc2626;">$${stats.remainingUSD.toLocaleString("en-US")}</td><td style="text-align:center; font-weight:600;">${rateUSD.toFixed(1)}%</td></tr>` : ''}
      </tbody>
    </table>
    ${stats.totalIQD > 0 ? `<div class="progress-bar"><div class="progress-fill" style="width:${rateIQD}%; background:#059669;"></div></div>` : ''}
  </div>`;
}

function buildTurnoverSection(d: ExportData): string {
  if (!d.turnoverData) return '';
  const topSellers = d.turnoverData.topSellers || [];
  const topProfit = d.turnoverData.topProfit || [];
  const stats = d.turnoverData.stats || {};

  let html = `
  <div class="section">
    <div class="section-title purple">حركة المنتجات</div>
    <div class="summary-grid">
      <div class="summary-card"><div class="label">أصناف مباعة</div><div class="value" style="color:#2563eb;">${Number(stats.uniqueProducts || 0)}</div></div>
      <div class="summary-card"><div class="label">وحدة مباعة</div><div class="value" style="color:#059669;">${Number(stats.totalUnitsSold || 0)}</div></div>
      <div class="summary-card"><div class="label">إجمالي الإيرادات</div><div class="value" style="color:#0284c7;">${Number(stats.totalRevenueDinar || 0).toLocaleString("en-US")} IQD</div></div>
      <div class="summary-card"><div class="label">إجمالي الأرباح</div><div class="value" style="color:#059669;">${Number(stats.totalProfitDinar || 0).toLocaleString("en-US")} IQD</div></div>
    </div>`;

  if (topSellers.length > 0) {
    const rows = topSellers.slice(0, 10).map((item: any, i: number) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td style="text-align:right; font-weight:600;">${escapeHTML(item.productName)}</td>
        <td style="text-align:center;">${escapeHTML(item.productType === 'phone' ? 'هاتف' : item.productType === 'accessory' ? 'إكسسوار' : item.productType === 'spare_part' ? 'قطعة غيار' : item.productType)}</td>
        <td style="text-align:center;">${Number(item.totalQuantitySold)}</td>
        <td style="text-align:center; direction:ltr;">${Number(item.totalRevenueDinar || 0).toLocaleString("en-US")} IQD</td>
      </tr>`).join('');
    html += `
    <p style="font-weight:600; margin-bottom:6px; font-size:12px;">أكثر الأصناف مبيعاً</p>
    <table>
      <thead><tr><th class="purple">#</th><th class="purple" style="text-align:right;">المنتج</th><th class="purple">النوع</th><th class="purple">الكمية</th><th class="purple">الإيرادات</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  if (topProfit.length > 0) {
    const rows = topProfit.slice(0, 10).map((item: any, i: number) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td style="text-align:right; font-weight:600;">${escapeHTML(item.productName)}</td>
        <td style="text-align:center; direction:ltr;">${Number(item.totalRevenueDinar || 0).toLocaleString("en-US")} IQD</td>
        <td style="text-align:center; direction:ltr; color:#dc2626;">${Number(item.totalCostDinar || 0).toLocaleString("en-US")} IQD</td>
        <td style="text-align:center; direction:ltr; color:#059669; font-weight:700;">${Number(item.totalProfitDinar || 0).toLocaleString("en-US")} IQD</td>
        <td style="text-align:center; font-weight:600;">${Number(item.profitMarginPercent || 0).toFixed(1)}%</td>
      </tr>`).join('');
    html += `
    <p style="font-weight:600; margin:12px 0 6px; font-size:12px;">أعلى المنتجات ربحاً</p>
    <table>
      <thead><tr><th class="purple">#</th><th class="purple" style="text-align:right;">المنتج</th><th class="purple">الإيرادات</th><th class="purple">التكلفة</th><th class="purple">الربح</th><th class="purple">هامش الربح</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  html += `</div>`;
  return html;
}

function buildDailyReportSection(d: ExportData): string {
  if (!d.dailyReport) return '';
  const r = d.dailyReport.itemBreakdown ? {
    ...d.dailyReport,
    costs: { ...d.dailyReport.costs, phonePurchase: d.dailyReport.itemBreakdown.categories.phones.netCost },
  } : d.dailyReport;
  const extras = merchandiseRows(r);
  return `
  <div class="section">
    <div class="section-title">التقرير اليومي - ${escapeHTML(d.dailyReportDate)}</div>
    <div class="summary-grid">
      <div class="summary-card"><div class="label">إيرادات الهواتف</div><div class="value" style="color:#2563eb;">${r.revenue.phoneSales.toLocaleString("en-US")} IQD</div><div style="font-size:9px; color:#6b7280;">${r.counts.phoneSales} عملية</div></div>
      <div class="summary-card"><div class="label">إيرادات الإكسسوارات</div><div class="value" style="color:#7c3aed;">${r.revenue.accessories.toLocaleString("en-US")} IQD</div><div style="font-size:9px; color:#6b7280;">${r.counts.accessories} عملية</div></div>
      ${extras.map(item => `<div class="summary-card"><div class="label">${item.ar}</div><div class="value">${item.revenue.toLocaleString("en-US")} IQD</div></div>`).join("")}
      <div class="summary-card"><div class="label">إيرادات الصيانة</div><div class="value" style="color:#ea580c;">${r.revenue.externalMaintenance.toLocaleString("en-US")} IQD</div><div style="font-size:9px; color:#6b7280;">${r.counts.externalMaintenance} عملية</div></div>
      <div class="summary-card"><div class="label">إجمالي الإيرادات</div><div class="value" style="color:#059669;">${r.revenue.total.toLocaleString("en-US")} IQD</div></div>
    </div>
    <table>
      <thead><tr><th style="text-align:right;">البند</th><th>المبلغ (دينار)</th></tr></thead>
      <tbody>
        <tr><td style="text-align:right; font-weight:600; color:#2563eb;">إجمالي الإيرادات</td><td style="text-align:center; direction:ltr; color:#2563eb;">+${r.revenue.total.toLocaleString("en-US")} IQD</td></tr>
        <tr><td style="text-align:right; font-weight:600; color:#dc2626;">تكلفة شراء الهواتف</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${r.costs.phonePurchase.toLocaleString("en-US")} IQD</td></tr>
        ${r.costs.accessories > 0 ? `<tr><td style="text-align:right; font-weight:600; color:#dc2626;">تكلفة الإكسسوارات</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${r.costs.accessories.toLocaleString("en-US")} IQD</td></tr>` : ''}
        ${extras.map(item => `<tr><td>${item.ar}</td><td dir="ltr">${(-item.cost).toLocaleString("en-US")} IQD</td></tr>`).join("")}
        ${r.costs.externalMaintenance > 0 ? `<tr><td style="text-align:right; font-weight:600; color:#dc2626;">تكلفة الصيانة</td><td style="text-align:center; direction:ltr; color:#dc2626;">-${r.costs.externalMaintenance.toLocaleString("en-US")} IQD</td></tr>` : ''}
        ${r.costs.expenses > 0 ? `<tr><td style="text-align:right; font-weight:600; color:#d97706;">المصاريف</td><td style="text-align:center; direction:ltr; color:#d97706;">-${r.costs.expenses.toLocaleString("en-US")} IQD</td></tr>` : ''}
        ${(r.costs.payroll || 0) > 0 ? `<tr><td style="text-align:right; font-weight:600; color:#d97706;">الرواتب المصروفة</td><td style="text-align:center; direction:ltr; color:#d97706;">-${(r.costs.payroll || 0).toLocaleString("en-US")} IQD</td></tr>` : ''}
        ${((r.costs.warrantyRefunds || 0) + (r.costs.warrantyReplacements || 0)) > 0 ? `<tr><td style="text-align:right; font-weight:600; color:#d97706;">تكاليف الضمان</td><td style="text-align:center; direction:ltr; color:#d97706;">-${((r.costs.warrantyRefunds || 0) + (r.costs.warrantyReplacements || 0)).toLocaleString("en-US")} IQD</td></tr>` : ''}
        <tr style="background:#ecfdf5;"><td style="text-align:right; font-weight:700;">إجمالي الربح</td><td style="text-align:center; direction:ltr; font-weight:700; color:#059669;">${r.profit.gross == null ? "غير معتمد — التكلفة ناقصة" : `${r.profit.gross.toLocaleString("en-US")} IQD`}</td></tr>
        <tr style="background:#ecfdf5;"><td style="text-align:right; font-weight:700;">صافي الربح</td><td style="text-align:center; direction:ltr; font-weight:700; color:${r.profit.net == null || r.profit.net >= 0 ? '#059669' : '#dc2626'};">${r.profit.net == null ? "غير معتمد — التكلفة ناقصة" : `${r.profit.net.toLocaleString("en-US")} IQD`}</td></tr>
        <tr><td style="text-align:right;">هامش الربح</td><td style="text-align:center; font-weight:600;">${r.profit.margin == null ? "غير معتمد" : `${r.profit.margin}%`}</td></tr>
      </tbody>
    </table>
  </div>`;
}

// ===== PDF EXPORT FUNCTIONS =====

/** Comprehensive PDF - All sections in one file */
export function exportComprehensivePDF(d: ExportData) {
  const body = [
    buildFinancialSummarySection(d),
    buildSellersSection(d),
    buildSuppliersSection(d),
    buildInventorySection(d),
    buildMaintenanceSection(d),
    buildExpensesSection(d),
    buildInstallmentsSection(d),
    buildDebtsSection(d),
    buildTurnoverSection(d),
  ].filter(Boolean).join('<div class="page-break"></div>');

  const html = wrapHTML(
    'التقرير المالي الشامل',
    'يشمل: المبيعات، المشتريات، المخزون، الصيانة، المصاريف، الأقساط، الديون، حركة المنتجات',
    d.storeName,
    `${d.periodStartDate} إلى ${d.periodEndDate}`,
    body
  );
  printHTML(html);
}

/** Individual PDF - Sales & Profit */
export function exportSalesPDF(d: ExportData) {
  const body = buildFinancialSummarySection(d);
  const html = wrapHTML('تقرير المبيعات والأرباح', 'ملخص المبيعات وصافي الأرباح', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Sellers */
export function exportSellersPDF(d: ExportData) {
  const body = buildSellersSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد بيانات بائعين</p>';
  const html = wrapHTML('تقرير أداء البائعين', 'مقارنة أداء البائعين حسب المبيعات', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Purchases */
export function exportPurchasesPDF(d: ExportData) {
  const body = buildSuppliersSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد بيانات مشتريات</p>';
  const html = wrapHTML('تقرير المشتريات', 'تفاصيل المشتريات حسب المورد', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Inventory */
export function exportInventoryPDF(d: ExportData) {
  const body = buildInventorySection(d);
  const html = wrapHTML('تقرير المخزون', 'ملخص المخزون والقطع المتوفرة', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Maintenance */
export function exportMaintenancePDF(d: ExportData) {
  const body = buildMaintenanceSection(d);
  const html = wrapHTML('تقرير الصيانة الخارجية', 'إيرادات وتكاليف وأرباح الصيانة', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Expenses */
export function exportExpensesPDF(d: ExportData) {
  const body = buildExpensesSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد مصاريف مسجلة</p>';
  const html = wrapHTML('تقرير المصاريف', 'تفاصيل المصاريف حسب الفئة', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Installments */
export function exportInstallmentsPDF(d: ExportData) {
  const body = buildInstallmentsSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد بيانات أقساط</p>';
  const html = wrapHTML('تقرير الأقساط', 'ملخص عقود الأقساط ونسب التحصيل', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Debts */
export function exportDebtsPDF(d: ExportData) {
  const body = buildDebtsSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد بيانات ديون</p>';
  const html = wrapHTML('تقرير دفتر الديون', 'ملخص الديون ونسب التحصيل', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Product Turnover */
export function exportTurnoverPDF(d: ExportData) {
  const body = buildTurnoverSection(d) || '<p style="text-align:center; color:#6b7280;">لا توجد بيانات حركة منتجات</p>';
  const html = wrapHTML('تقرير حركة المنتجات', 'أكثر الأصناف مبيعاً وأعلاها ربحاً', d.storeName, `${d.periodStartDate} إلى ${d.periodEndDate}`, body);
  printHTML(html);
}

/** Individual PDF - Daily Report */
export function exportDailyPDF(d: ExportData) {
  const body = buildDailyReportSection(d) || '<p style="text-align:center; color:#6b7280;">لا يوجد تقرير يومي</p>';
  const html = wrapHTML(`التقرير اليومي - ${d.dailyReportDate}`, 'إيرادات وتكاليف وأرباح اليوم', d.storeName, d.dailyReportDate, body);
  printHTML(html);
}

// ===== EXCEL EXPORT FUNCTIONS =====

/** Comprehensive Excel - All sheets */
export async function exportComprehensiveExcel(d: ExportData) {
  const XLSX = await createExcelJsFacade();
  const wb = XLSX.utils.book_new();

  // Sheet 1: Financial Summary
  const summaryData = [
    ["التقرير المالي الشامل - ميلون", "", "", ""],
    [`الفترة: ${d.periodStartDate} إلى ${d.periodEndDate}`, "", "", ""],
    ["", "", "", ""],
    ["البند", "المبلغ (دينار)", "المبلغ (دولار)", "العدد"],
    ["إجمالي المبيعات", d.salesCalc.totalDinar, d.salesCalc.totalUSD, d.salesCalc.count],
    ["المرتجعات", -d.salesCalc.totalRefundsDinar, -d.salesCalc.totalRefundsUSD, d.salesCalc.returnsCount],
    ["صافي المبيعات", d.salesCalc.netDinar, d.salesCalc.netUSD, ""],
    ["المشتريات (دينار)", d.purchasesCalc.totalDinar, "", d.purchasesCalc.countDinar],
    ["المشتريات (دولار)", "", d.purchasesCalc.totalUSD, d.purchasesCalc.countUSD],
    ["إيرادات الصيانة", d.maintenanceCalc.totalRevenue, "", d.maintenanceCalc.completedCount],
    ["تكلفة القطع (صيانة)", d.maintenanceCalc.totalPartsCost, "", ""],
    ["تكلفة العمل (صيانة)", d.maintenanceCalc.totalLaborCost, "", ""],
    ["ربح الصيانة", d.maintenanceCalc.totalProfit, "", ""],
    ["", "", "", ""],
    ["صافي الربح الكلي", d.overallProfit.netProfitDinar, "", ""],
    ["هامش الربح %", d.overallProfit.profitMargin.toFixed(1) + "%", "", ""],
  ];
  const ws1 = XLSX.utils.aoa_to_sheet(summaryData);
  ws1["!cols"] = [{ wch: 28 }, { wch: 20 }, { wch: 20 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws1, "الملخص المالي");

  // Sheet 2: Sellers
  if (Object.keys(d.salesCalc.bySeller).length > 0) {
    const totalSales = Object.values(d.salesCalc.bySeller).reduce((s, v) => s + v.count, 0);
    const sellerData = [
      ["أداء البائعين", "", "", "", ""],
      ["البائع", "عدد المبيعات", "النسبة %", "المبلغ (دينار)", "المبلغ (دولار)"],
      ...Object.entries(d.salesCalc.bySeller)
        .sort((a, b) => b[1].dinar - a[1].dinar)
        .map(([name, data]) => [name, data.count, totalSales > 0 ? ((data.count / totalSales) * 100).toFixed(1) + "%" : "0%", data.dinar, data.usd]),
    ];
    const ws2 = XLSX.utils.aoa_to_sheet(sellerData);
    ws2["!cols"] = [{ wch: 20 }, { wch: 15 }, { wch: 12 }, { wch: 18 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws2, "البائعين");
  }

  // Sheet 3: Suppliers
  if (Object.keys(d.purchasesCalc.bySupplier).length > 0) {
    const supplierData = [
      ["المشتريات حسب المورد", "", "", ""],
      ["المورد", "عدد القطع", "المبلغ (دينار)", "المبلغ (دولار)"],
      ...Object.entries(d.purchasesCalc.bySupplier)
        .sort((a, b) => b[1].dinar - a[1].dinar)
        .map(([name, data]) => [name, data.count, data.dinar, data.usd]),
    ];
    const ws3 = XLSX.utils.aoa_to_sheet(supplierData);
    ws3["!cols"] = [{ wch: 20 }, { wch: 15 }, { wch: 18 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws3, "الموردين");
  }

  // Sheet 4: Inventory
  const inventoryData = [
    ["ملخص المخزون", ""],
    ["البند", "القيمة"],
    ["إجمالي القطع المتوفرة", d.inventoryCalc.totalQuantity],
    ["قطع مباعة", d.inventoryCalc.soldCount],
    ["في الصيانة", d.inventoryCalc.inMaintenanceCount],
    ["قيمة المخزون (دينار)", d.inventoryCalc.stockValueDinar],
    ["قيمة المخزون (دولار)", d.inventoryCalc.stockValueUSD],
    ["", ""],
    ["حسب النوع", ""],
    ...Object.entries(d.inventoryCalc.byType).map(([type, count]) => [d.productTypeLabels[type] || type, count]),
  ];
  const ws4 = XLSX.utils.aoa_to_sheet(inventoryData);
  ws4["!cols"] = [{ wch: 25 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws4, "المخزون");

  // Sheet 5: Maintenance
  const maintenanceData = [
    ["ملخص الصيانة الخارجية", ""],
    ["البند", "المبلغ (دينار)"],
    ["إيرادات الصيانة", d.maintenanceCalc.totalRevenue],
    ["تكلفة القطع", d.maintenanceCalc.totalPartsCost],
    ["تكلفة العمل", d.maintenanceCalc.totalLaborCost],
    ["صافي ربح الصيانة", d.maintenanceCalc.totalProfit],
    ["عدد العمليات المكتملة", d.maintenanceCalc.completedCount],
  ];
  const ws5 = XLSX.utils.aoa_to_sheet(maintenanceData);
  ws5["!cols"] = [{ wch: 25 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws5, "الصيانة");

  // Sheet 6: Expenses
  if (d.expensesChartData.length > 0) {
    const totalExp = d.expensesChartData.reduce((s, e) => s + e.value, 0);
    const expData = [
      ["المصاريف", "", "", ""],
      ["الفئة", "المبلغ (دينار)", "العدد", "النسبة %"],
      ...d.expensesChartData.map(e => [e.name, e.value, e.count, totalExp > 0 ? ((e.value / totalExp) * 100).toFixed(1) + "%" : "0%"]),
      ["", "", "", ""],
      ["الإجمالي", totalExp, d.expensesChartData.reduce((s, e) => s + e.count, 0), "100%"],
    ];
    const ws6 = XLSX.utils.aoa_to_sheet(expData);
    ws6["!cols"] = [{ wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws6, "المصاريف");
  }

  // Sheet 7: Installments
  if (d.installmentStats) {
    const stats = d.installmentStats;
    const collRate = stats.totalCollected + stats.totalRemaining > 0
      ? ((stats.totalCollected / (stats.totalCollected + stats.totalRemaining)) * 100).toFixed(1) + "%" : "0%";
    const instData = [
      ["الأقساط", ""],
      ["البند", "القيمة"],
      ["إجمالي العقود", stats.totalContracts],
      ["عقود نشطة", stats.activeContracts],
      ["مكتملة", stats.completedContracts],
      ["متأخرة", stats.overdueContracts],
      ["المحصّل (دينار)", stats.totalCollected],
      ["المتبقي (دينار)", stats.totalRemaining],
      ["نسبة التحصيل", collRate],
    ];
    const ws7 = XLSX.utils.aoa_to_sheet(instData);
    ws7["!cols"] = [{ wch: 22 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws7, "الأقساط");
  }

  // Sheet 8: Debts
  if (d.debtStats) {
    const stats = d.debtStats;
    const debtData = [
      ["دفتر الديون", "", "", ""],
      ["البند", "دينار عراقي", "دولار أمريكي", ""],
      ["الإجمالي", stats.totalIQD, stats.totalUSD, ""],
      ["المدفوع", stats.paidIQD, stats.paidUSD, ""],
      ["المتبقي", stats.remainingIQD, stats.remainingUSD, ""],
      ["", "", "", ""],
      ["الإحصائيات", "القيمة", "", ""],
      ["إجمالي السجلات", stats.totalDebts, "", ""],
      ["نشطة", stats.activeDebts, "", ""],
      ["متأخرة", stats.overdueDebts, "", ""],
      ["مكتملة", stats.paidDebts, "", ""],
    ];
    const ws8 = XLSX.utils.aoa_to_sheet(debtData);
    ws8["!cols"] = [{ wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws8, "الديون");
  }

  // Sheet 9: Product Turnover
  if (d.turnoverData) {
    const topSellers = d.turnoverData.topSellers || [];
    const topProfit = d.turnoverData.topProfit || [];
    const turnData = [
      ["حركة المنتجات", "", "", "", ""],
      ["أكثر الأصناف مبيعاً", "", "", "", ""],
      ["المنتج", "النوع", "الكمية المباعة", "عدد المعاملات", "الإيرادات (دينار)"],
      ...topSellers.map((item: any) => [
        item.productName,
        item.productType === 'phone' ? 'هاتف' : item.productType === 'accessory' ? 'إكسسوار' : item.productType === 'spare_part' ? 'قطعة غيار' : item.productType,
        Number(item.totalQuantitySold),
        Number(item.totalTransactions),
        Number(item.totalRevenueDinar || 0),
      ]),
      ["", "", "", "", ""],
      ["أعلى المنتجات ربحاً", "", "", "", ""],
      ["المنتج", "الإيرادات", "التكلفة", "الربح", "هامش الربح %"],
      ...topProfit.map((item: any) => [
        item.productName,
        Number(item.totalRevenueDinar || 0),
        Number(item.totalCostDinar || 0),
        Number(item.totalProfitDinar || 0),
        Number(item.profitMarginPercent || 0).toFixed(1) + "%",
      ]),
    ];
    const ws9 = XLSX.utils.aoa_to_sheet(turnData);
    ws9["!cols"] = [{ wch: 22 }, { wch: 18 }, { wch: 15 }, { wch: 15 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws9, "حركة المنتجات");
  }

  await XLSX.writeFile(wb, `ميلون-تقرير-شامل-${d.periodStartDate}-${d.periodEndDate}.xlsx`);
}

/** Individual Excel - Sales only */
export async function exportSalesExcel(d: ExportData) {
  const XLSX = await createExcelJsFacade();
  const wb = XLSX.utils.book_new();
  const data = [
    ["تقرير المبيعات والأرباح", "", "", ""],
    [`الفترة: ${d.periodStartDate} إلى ${d.periodEndDate}`, "", "", ""],
    ["", "", "", ""],
    ["البند", "المبلغ (دينار)", "المبلغ (دولار)", "العدد"],
    ["إجمالي المبيعات", d.salesCalc.totalDinar, d.salesCalc.totalUSD, d.salesCalc.count],
    ["المرتجعات", -d.salesCalc.totalRefundsDinar, -d.salesCalc.totalRefundsUSD, d.salesCalc.returnsCount],
    ["صافي المبيعات", d.salesCalc.netDinar, d.salesCalc.netUSD, ""],
    ["", "", "", ""],
    ["صافي الربح", d.overallProfit.netProfitDinar, "", ""],
    ["هامش الربح", d.overallProfit.profitMargin.toFixed(1) + "%", "", ""],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws["!cols"] = [{ wch: 25 }, { wch: 18 }, { wch: 18 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, "المبيعات");
  await XLSX.writeFile(wb, `ميلون-المبيعات-${d.periodStartDate}-${d.periodEndDate}.xlsx`);
}

/** Individual Excel - Sellers only */
export async function exportSellersExcel(d: ExportData) {
  const XLSX = await createExcelJsFacade();
  const wb = XLSX.utils.book_new();
  const totalSales = Object.values(d.salesCalc.bySeller).reduce((s, v) => s + v.count, 0);
  const data = [
    ["تقرير أداء البائعين", "", "", "", ""],
    ["البائع", "عدد المبيعات", "النسبة %", "المبلغ (دينار)", "المبلغ (دولار)"],
    ...Object.entries(d.salesCalc.bySeller)
      .sort((a, b) => b[1].dinar - a[1].dinar)
      .map(([name, data]) => [name, data.count, totalSales > 0 ? ((data.count / totalSales) * 100).toFixed(1) + "%" : "0%", data.dinar, data.usd]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws["!cols"] = [{ wch: 20 }, { wch: 15 }, { wch: 12 }, { wch: 18 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws, "البائعين");
  await XLSX.writeFile(wb, `ميلون-البائعين-${d.periodStartDate}-${d.periodEndDate}.xlsx`);
}

/** Individual Excel - Expenses only */
export async function exportExpensesExcel(d: ExportData) {
  const XLSX = await createExcelJsFacade();
  const wb = XLSX.utils.book_new();
  const totalExp = d.expensesChartData.reduce((s, e) => s + e.value, 0);
  const data = [
    ["تقرير المصاريف", "", "", ""],
    ["الفئة", "المبلغ (دينار)", "العدد", "النسبة %"],
    ...d.expensesChartData.map(e => [e.name, e.value, e.count, totalExp > 0 ? ((e.value / totalExp) * 100).toFixed(1) + "%" : "0%"]),
    ["", "", "", ""],
    ["الإجمالي", totalExp, d.expensesChartData.reduce((s, e) => s + e.count, 0), ""],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws["!cols"] = [{ wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, "المصاريف");
  await XLSX.writeFile(wb, `ميلون-المصاريف-${d.periodStartDate}-${d.periodEndDate}.xlsx`);
}
