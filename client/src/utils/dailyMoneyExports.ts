import type { DailyMoneyMovement, DailyMoneyReport, MoneyTotals } from "@shared/dailyMoney";
import { MONEY_CHANNEL_LABELS } from "@shared/dailyMoney";
import { addCanvasAsA4Pages, measurePageBreakpoints } from "@/utils/pdfA4Pages";

/**
 * Exports for the comprehensive daily money report. Every figure comes from
 * the server report as-is; nothing is recalculated here except row grouping
 * for pages.
 */

export function dailyMoneyFilename(report: Pick<DailyMoneyReport, "date">, extension: "pdf" | "xlsx") {
  return `Milon-Daily-Money-${report.date}.${extension}`;
}

export function reportHasUSD(report: DailyMoneyReport) {
  const t = report.totals.all;
  return (
    t.inUSD !== 0 ||
    t.outUSD !== 0 ||
    report.cashReconciliation.openingUSD !== 0 ||
    report.deferred.some((row) => row.amountUSD !== 0) ||
    report.sessions.some((s) => s.openingUSD !== 0 || (s.countedUSD ?? 0) !== 0)
  );
}

export function formatIQDAmount(value: number) {
  return `${Math.round(value || 0).toLocaleString("en-US")} IQD`;
}

export function formatUSDAmount(value: number) {
  return `$${(Math.round((value || 0) * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** DD/MM/YYYY for a YYYY-MM-DD business date. */
export function formatBusinessDay(date: string) {
  const [y, m, d] = date.split("-");
  return y && m && d ? `${d}/${m}/${y}` : date;
}

/** Arabic weekday of a YYYY-MM-DD business date. */
export function businessWeekday(date: string) {
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat("ar", { weekday: "long", timeZone: "UTC" }).format(at);
}

export function formatBaghdadDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Baghdad" }).format(at);
}

export function formatBaghdadClock(value: string | null | undefined) {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Baghdad" }).format(at);
}

export function movementChannelLabel(m: Pick<DailyMoneyMovement, "channel" | "methodLabel">) {
  if (m.channel === "non_cash") return m.methodLabel;
  return MONEY_CHANNEL_LABELS[m.channel];
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function clip(value: string | null | undefined, max: number) {
  const text = (value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function n(value: number) {
  return Math.round(value || 0).toLocaleString("en-US");
}

function signed(value: number) {
  const rounded = Math.round(value || 0);
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("en-US")}`;
}

const LEDGER_ROWS_PER_PAGE = 22;

/** Official A4 report (bank-statement style), split into pages for jsPDF. */
export function buildDailyMoneyPdfHtml(report: DailyMoneyReport, cairoFontBase64 = "") {
  const hasUSD = reportHasUSD(report);
  const t = report.totals;
  const rec = report.cashReconciliation;
  const header = (title: string) => `<header class="brand"><div><div class="brand-name">${escapeHtml(report.storeName)}</div><div class="muted" dir="ltr">Powered by X-Milon</div></div><div><div class="document-title">${escapeHtml(title)}</div><div class="meta"><span><b>اليوم:</b> ${escapeHtml(businessWeekday(report.date))} <span class="ltr">${escapeHtml(formatBusinessDay(report.date))}</span></span><span><b>وقت الإنشاء:</b> <span class="ltr">${escapeHtml(formatBaghdadDateTime(report.generatedAt))}</span></span></div></div></header>`;
  const usdCells = (totals: MoneyTotals) => (hasUSD ? `<td class="number">${formatUSDAmount(totals.inUSD)}</td><td class="number">${formatUSDAmount(totals.outUSD)}</td>` : "");
  const channelRow = (label: string, totals: MoneyTotals, cls = "") => `<tr class="${cls}"><td>${escapeHtml(label)}</td><td class="number">${n(totals.inIQD)}</td><td class="number">${n(totals.outIQD)}</td><td class="number">${signed(totals.netIQD)}</td>${usdCells(totals)}<td class="number">${totals.count}</td></tr>`;
  const usdHead = hasUSD ? "<th>داخل USD</th><th>خارج USD</th>" : "";

  const warnings = report.checks.filter((c) => c.severity === "warning");
  const checksHtml = report.checks.length
    ? `<div class="section"><h2>التنبيهات والمطابقة</h2><table><thead><tr><th style="width:34%">التنبيه</th><th>التفصيل</th><th style="width:16%">المبلغ</th></tr></thead><tbody>${report.checks
        .map((c) => `<tr class="${c.severity === "warning" ? "warn" : ""}"><td><b>${escapeHtml(c.title)}</b>${c.count > 1 ? ` <span class="muted">(${c.count})</span>` : ""}</td><td>${escapeHtml(c.detail)}</td><td class="number">${c.amountIQD ? n(c.amountIQD) : "—"}</td></tr>`)
        .join("")}</tbody></table></div>`
    : `<div class="notice">لا توجد تنبيهات: كل حركة نقدية لها قيد، ولا يوجد فرق في عدّ القاصة.</div>`;

  const inCats = report.byCategory.filter((c) => c.direction === "in");
  const outCats = report.byCategory.filter((c) => c.direction === "out");
  const catRows = (rows: typeof inCats) => (rows.length ? rows.map((c) => `<tr><td>${escapeHtml(c.label)}</td><td class="number">${c.count}</td><td class="number">${n(c.amountIQD)}${c.amountUSD ? ` <span class="muted">+ ${formatUSDAmount(c.amountUSD)}</span>` : ""}</td></tr>`).join("") : `<tr><td colspan="3" class="muted">لا شيء</td></tr>`);

  const summaryPage = `<section class="page">
    ${header("التقرير اليومي الشامل للأموال")}
    <div class="summary">
      <div class="metric"><span>إجمالي الداخل</span><strong>${formatIQDAmount(t.all.inIQD)}</strong>${hasUSD ? `<em>${formatUSDAmount(t.all.inUSD)}</em>` : ""}</div>
      <div class="metric"><span>إجمالي الخارج</span><strong>${formatIQDAmount(t.all.outIQD)}</strong>${hasUSD ? `<em>${formatUSDAmount(t.all.outUSD)}</em>` : ""}</div>
      <div class="metric"><span>صافي اليوم</span><strong>${signed(t.all.netIQD)} IQD</strong>${hasUSD ? `<em>${formatUSDAmount(t.all.netUSD)}</em>` : ""}</div>
      <div class="metric"><span>المسحوب من القاصة</span><strong>${formatIQDAmount(t.withdrawals.IQD)}</strong><em>${t.withdrawals.count} سحب</em></div>
    </div>
    ${warnings.length ? `<div class="notice warn-box"><b>${warnings.length} تنبيه يحتاج مراجعة</b> — التفاصيل في قسم التنبيهات.</div>` : ""}
    <div class="section"><h2>الأموال حسب القناة</h2><table><thead><tr><th style="width:26%">القناة</th><th>داخل IQD</th><th>خارج IQD</th><th>الصافي IQD</th>${usdHead}<th style="width:9%">العدد</th></tr></thead><tbody>
      ${channelRow("القاصة (نقد فعلي)", t.cash)}
      ${channelRow("غير نقدي (بطاقة وتحويل)", t.nonCash)}
      ${t.outsideTill.count ? channelRow("نقد خارج القاصة", t.outsideTill) : ""}
      ${channelRow("الإجمالي", t.all, "total")}
    </tbody></table></div>
    <div class="section"><h2>مطابقة القاصة</h2><table><thead><tr><th style="width:46%">البند</th><th>IQD</th>${hasUSD ? "<th>USD</th>" : ""}</tr></thead><tbody>
      <tr><td>${rec.sessionsCount > 1 ? `افتتاح أول جلسة (${rec.sessionsCount} جلسات)` : "رصيد الافتتاح"}</td><td class="number">${n(rec.openingIQD)}</td>${hasUSD ? `<td class="number">${formatUSDAmount(rec.openingUSD)}</td>` : ""}</tr>
      <tr><td>+ نقد داخل</td><td class="number">${n(rec.inIQD)}</td>${hasUSD ? `<td class="number">${formatUSDAmount(rec.inUSD)}</td>` : ""}</tr>
      <tr><td>− نقد خارج (يشمل السحب)</td><td class="number">${n(rec.outIQD)}</td>${hasUSD ? `<td class="number">${formatUSDAmount(rec.outUSD)}</td>` : ""}</tr>
      ${rec.openingGapsIQD !== 0 || rec.openingGapsUSD !== 0 ? `<tr><td>± فرق إعادة الافتتاح بين الجلسات</td><td class="number">${signed(rec.openingGapsIQD)}</td>${hasUSD ? `<td class="number">${formatUSDAmount(rec.openingGapsUSD)}</td>` : ""}</tr>` : ""}
      <tr class="total"><td>= المتوقع في القاصة</td><td class="number">${n(rec.expectedIQD)}</td>${hasUSD ? `<td class="number">${formatUSDAmount(rec.expectedUSD)}</td>` : ""}</tr>
      <tr><td>المعدود عند الإغلاق</td><td class="number">${rec.countedIQD === null ? "لم تُغلق" : n(rec.countedIQD)}</td>${hasUSD ? `<td class="number">${rec.countedUSD === null ? "—" : formatUSDAmount(rec.countedUSD)}</td>` : ""}</tr>
      <tr class="total"><td>الفرق (عجز − / فائض +)</td><td class="number">${rec.differenceIQD === null ? "—" : signed(rec.differenceIQD)}</td>${hasUSD ? `<td class="number">${rec.differenceUSD === null ? "—" : formatUSDAmount(rec.differenceUSD)}</td>` : ""}</tr>
    </tbody></table></div>
    <div class="cols">
      <div class="section"><h2>الداخل حسب النوع</h2><table><thead><tr><th>النوع</th><th style="width:16%">العدد</th><th style="width:36%">IQD</th></tr></thead><tbody>${catRows(inCats)}</tbody></table></div>
      <div class="section"><h2>الخارج حسب النوع</h2><table><thead><tr><th>النوع</th><th style="width:16%">العدد</th><th style="width:36%">IQD</th></tr></thead><tbody>${catRows(outCats)}</tbody></table></div>
    </div>
    ${checksHtml}
    <div class="footer"><span>النقد = حركات القاصة في يوم بغداد. غير النقدي = قيود اليومية بطريقة غير نقدية. البيع بالدين والأقساط والتوصيل ليس مالاً حتى يُحصّل.</span><span class="ltr">Milon ERP</span></div>
  </section>`;

  const ledgerPages: string[] = [];
  const movements = report.movements;
  const pageCount = Math.max(1, Math.ceil(movements.length / LEDGER_ROWS_PER_PAGE));
  for (let page = 0; page < pageCount; page += 1) {
    const slice = movements.slice(page * LEDGER_ROWS_PER_PAGE, (page + 1) * LEDGER_ROWS_PER_PAGE);
    const rows = slice.length
      ? slice
          .map((m, index) => {
            const party = [m.party, m.reference].filter(Boolean).join(" · ");
            const usdIn = m.direction === "in" && m.amountUSD ? `<div class="muted">${formatUSDAmount(m.amountUSD)}</div>` : "";
            const usdOut = m.direction === "out" && m.amountUSD ? `<div class="muted">${formatUSDAmount(m.amountUSD)}</div>` : "";
            return `<tr><td class="number">${page * LEDGER_ROWS_PER_PAGE + index + 1}</td><td class="number">${escapeHtml(formatBaghdadClock(m.at))}</td><td><b>${escapeHtml(m.typeLabel)}</b><div class="muted">${escapeHtml(clip(m.description, 70))}</div></td><td>${escapeHtml(clip(party, 48)) || "—"}</td><td>${escapeHtml(movementChannelLabel(m))}</td><td>${escapeHtml(clip(m.actor, 22)) || "—"}</td><td class="number">${m.direction === "in" ? n(m.amountIQD) : ""}${usdIn}</td><td class="number">${m.direction === "out" ? n(m.amountIQD) : ""}${usdOut}</td></tr>`;
          })
          .join("")
      : `<tr><td colspan="8" class="muted">لا توجد حركة أموال في هذا اليوم.</td></tr>`;
    const last = page === pageCount - 1;
    ledgerPages.push(`<section class="page page-break">
      ${header(`سجل حركات الأموال${pageCount > 1 ? ` (${page + 1} / ${pageCount})` : ""}`)}
      <table class="ledger"><thead><tr><th style="width:5%">#</th><th style="width:8%">الوقت</th><th style="width:27%">الحركة</th><th style="width:18%">الطرف والمرجع</th><th style="width:11%">القناة</th><th style="width:11%">المنفذ</th><th style="width:10%">داخل</th><th style="width:10%">خارج</th></tr></thead><tbody>${rows}
      ${last ? `<tr class="total"><td colspan="6">الإجمالي (${movements.length} حركة)</td><td class="number">${n(t.all.inIQD)}</td><td class="number">${n(t.all.outIQD)}</td></tr>` : ""}
      </tbody></table>
      <div class="footer"><span>المبالغ بالدينار العراقي، والدولار يظهر تحت المبلغ ولا يُحوّل.</span><span class="ltr">${escapeHtml(report.date)}</span></div>
    </section>`);
  }

  const deferredRows = report.deferred.length
    ? report.deferred.map((d) => `<tr><td>${escapeHtml(d.kindLabel)}</td><td>${escapeHtml(clip([d.party, d.reference].filter(Boolean).join(" · "), 60)) || "—"}</td><td>${escapeHtml(clip(d.note || d.description, 60)) || "—"}</td><td class="number">${n(d.amountIQD)}${d.amountUSD ? `<div class="muted">${formatUSDAmount(d.amountUSD)}</div>` : ""}</td></tr>`).join("")
    : `<tr><td colspan="4" class="muted">لا توجد التزامات جديدة في هذا اليوم.</td></tr>`;
  const sessionRows = report.sessions.length
    ? report.sessions.map((s) => `<tr><td><span class="ltr">${escapeHtml(formatBusinessDay(s.sessionDate))}</span>${s.stale ? ' <b class="warn-text">(يوم سابق)</b>' : ""}</td><td>${s.status === "closed" ? "مغلقة" : "مفتوحة"}</td><td>${escapeHtml(s.openedBy)} <span class="ltr muted">${escapeHtml(formatBaghdadClock(s.openedAt))}</span></td><td>${s.closedBy ? `${escapeHtml(s.closedBy)} <span class="ltr muted">${escapeHtml(formatBaghdadClock(s.closedAt))}</span>` : "—"}</td><td class="number">${n(s.openingIQD)}</td><td class="number">${n(s.expectedIQD)}</td><td class="number">${s.countedIQD === null ? "—" : n(s.countedIQD)}</td><td class="number">${s.differenceIQD === null ? "—" : signed(s.differenceIQD)}</td></tr>`).join("")
    : `<tr><td colspan="8" class="muted">لم تُفتح القاصة في هذا اليوم.</td></tr>`;
  const adjustmentsHtml = report.adjustments.length
    ? `<div class="section"><h2>تسويات بلا حركة نقد</h2><table><thead><tr><th style="width:20%">النوع</th><th>الوصف</th><th style="width:12%">رقم القيد</th><th style="width:16%">IQD</th></tr></thead><tbody>${report.adjustments.map((a) => `<tr><td>${escapeHtml(a.typeLabel)}</td><td>${escapeHtml(clip(a.description, 80))}</td><td class="number">${a.journalNumber}</td><td class="number">${n(a.amountIQD)}</td></tr>`).join("")}</tbody></table><p class="muted">إلغاء أو مرتجع أو استبدال أثّر على المخزون أو الدين دون أن يخرج نقد.</p></div>`
    : "";

  const lastPage = `<section class="page page-break">
    ${header("جلسات القاصة والالتزامات")}
    <div class="section"><h2>جلسات القاصة</h2><table><thead><tr><th style="width:15%">الجلسة</th><th style="width:9%">الحالة</th><th style="width:17%">فتحها</th><th style="width:17%">أغلقها</th><th>الافتتاح</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th></tr></thead><tbody>${sessionRows}</tbody></table></div>
    <div class="section"><h2>التزامات اليوم — ليست أموالاً مستلمة</h2><table><thead><tr><th style="width:20%">النوع</th><th style="width:30%">الطرف والمرجع</th><th>ملاحظة</th><th style="width:16%">المبلغ IQD</th></tr></thead><tbody>${deferredRows}${report.deferred.length ? `<tr class="total"><td colspan="3">إجمالي الالتزامات (دون السلف)</td><td class="number">${n(report.deferredTotals.IQD)}</td></tr>` : ""}</tbody></table><p class="muted">البيع بالدين والأقساط والتوصيل والشراء على الحساب تُسجّل هنا ولا تدخل في الداخل أو الخارج؛ تظهر في السجل يوم تحصيلها أو دفعها.</p></div>
    ${adjustmentsHtml}
    <div class="footer"><span>تقرير صادر من Milon ERP — accounting.reports.dailyMoney</span><span class="ltr">${escapeHtml(formatBaghdadDateTime(report.generatedAt))}</span></div>
  </section>`;

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/><style>
    ${cairoFontBase64 ? `@font-face{font-family:Cairo;src:url(data:font/truetype;base64,${cairoFontBase64}) format('truetype');font-weight:400 800;}` : ""}
    *{box-sizing:border-box} body{margin:0;background:#fff;color:#111827;font-family:Cairo,Arial,sans-serif;font-size:10.5px;line-height:1.5;direction:rtl}
    .page{width:794px;min-height:1123px;padding:46px 48px 40px;background:#fff;position:relative}
    .brand{display:flex;align-items:flex-start;justify-content:space-between;border-bottom:2px solid #111827;padding-bottom:12px;margin-bottom:16px}.brand-name{font-size:22px;font-weight:800;letter-spacing:.4px}.document-title{font-size:17px;font-weight:800;text-align:left}.meta{display:flex;flex-direction:column;gap:2px;margin-top:5px;color:#4b5563;text-align:left}.meta b{color:#111827}.ltr{direction:ltr;unicode-bidi:isolate}
    .notice{margin:12px 0;border:1px solid #d1d5db;background:#f9fafb;padding:9px 11px;border-radius:6px}.warn-box{border-color:#d97706;background:#fffbeb}.warn-text{color:#92400e}
    .section{margin-top:14px;page-break-inside:avoid}.section h2{font-size:12px;margin:0 0 7px;padding:6px 9px;border-right:4px solid #112b4f;background:#f3f4f6}
    .summary{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}.metric{border:1px solid #d1d5db;padding:10px;border-radius:6px}.metric span{display:block;color:#6b7280;font-size:9px}.metric strong{display:block;margin-top:3px;font-size:14px;direction:ltr;text-align:right}.metric em{display:block;font-style:normal;color:#6b7280;font-size:9px;direction:ltr;text-align:right}
    .cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    table{width:100%;border-collapse:collapse;table-layout:fixed}th{background:#1f2937;color:#fff;font-weight:700;padding:6px;border:1px solid #374151;font-size:10px}td{padding:5px 6px;border-bottom:1px solid #d1d5db;vertical-align:top;overflow-wrap:anywhere}tr:nth-child(even) td{background:#f9fafb}tr.warn td{background:#fffbeb}
    .number{direction:ltr;text-align:left;font-variant-numeric:tabular-nums}.total td{font-weight:800;border-top:2px solid #111827;border-bottom:3px double #111827;background:#fff!important}
    .ledger td{font-size:9.5px}.muted{color:#6b7280;font-weight:400}
    .footer{position:absolute;bottom:22px;left:48px;right:48px;padding-top:8px;border-top:1px solid #d1d5db;color:#6b7280;font-size:8.5px;display:flex;justify-content:space-between;gap:16px}
    @page{size:A4 portrait;margin:0}
  </style></head><body>${summaryPage}${ledgerPages.join("")}${lastPage}</body></html>`;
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

export async function downloadDailyMoneyPdf(report: DailyMoneyReport) {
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
    iframe.contentDocument?.write(buildDailyMoneyPdfHtml(report, CAIRO_FONT_BASE64));
    iframe.contentDocument?.close();
    await new Promise<void>((resolve) => { iframe.onload = () => resolve(); setTimeout(resolve, 500); });
    await iframe.contentDocument?.fonts?.ready;
    const pages = Array.from(iframe.contentDocument?.querySelectorAll<HTMLElement>(".page") || []);
    if (!pages.length) throw new Error("DAILY_MONEY_PDF_RENDER_EMPTY");
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let index = 0; index < pages.length; index += 1) {
      const canvas = await html2canvas(pages[index], { scale: 1.7, backgroundColor: "#ffffff", useCORS: true, logging: false });
      // UIX-07: a page that ran longer than A4 continues on further A4 pages at its natural scale.
      addCanvasAsA4Pages(pdf, canvas, { startOnNewPage: index > 0, breakpoints: measurePageBreakpoints(pages[index], canvas.height), topPadPx: 40 * 1.7, bottomPadPx: 40 * 1.7 });
    }
    const blob = pdf.output("blob");
    downloadBlob(blob, dailyMoneyFilename(report, "pdf"));
  } finally {
    iframe.remove();
  }
}

type Row = Array<string | number | null>;

/** Spreadsheet rows per sheet (pure, unit-tested). */
export function buildDailyMoneySheets(report: DailyMoneyReport): Array<{ name: string; rows: Row[]; widths: number[]; amountColumns: number[] }> {
  const t = report.totals;
  const rec = report.cashReconciliation;
  const channel = (label: string, x: MoneyTotals): Row => [label, x.inIQD, x.outIQD, x.netIQD, x.inUSD, x.outUSD, x.netUSD, x.count];
  const summary: Row[] = [
    ["Milon — التقرير اليومي الشامل للأموال"],
    ["المتجر", report.storeName],
    ["اليوم", `${businessWeekday(report.date)} ${formatBusinessDay(report.date)}`],
    ["وقت الإنشاء (بغداد)", formatBaghdadDateTime(report.generatedAt)],
    [],
    ["القناة", "داخل IQD", "خارج IQD", "الصافي IQD", "داخل USD", "خارج USD", "الصافي USD", "العدد"],
    channel("القاصة (نقد فعلي)", t.cash),
    channel("غير نقدي (بطاقة وتحويل)", t.nonCash),
    channel("نقد خارج القاصة", t.outsideTill),
    channel("الإجمالي", t.all),
    [],
    ["المسحوب من القاصة", t.withdrawals.IQD, null, null, t.withdrawals.USD, null, null, t.withdrawals.count],
    ["الإيداع في القاصة", t.deposits.IQD, null, null, t.deposits.USD, null, null, t.deposits.count],
    [],
    ["مطابقة القاصة", "IQD", "USD"],
    [rec.sessionsCount > 1 ? "افتتاح أول جلسة" : "رصيد الافتتاح", rec.openingIQD, rec.openingUSD],
    ["+ نقد داخل", rec.inIQD, rec.inUSD],
    ["− نقد خارج", rec.outIQD, rec.outUSD],
    ...(rec.openingGapsIQD !== 0 || rec.openingGapsUSD !== 0 ? [["± فرق إعادة الافتتاح بين الجلسات", rec.openingGapsIQD, rec.openingGapsUSD]] : []),
    ["= المتوقع", rec.expectedIQD, rec.expectedUSD],
    ["المعدود عند الإغلاق", rec.countedIQD ?? "لم تُغلق", rec.countedUSD ?? "—"],
    ["الفرق", rec.differenceIQD ?? "—", rec.differenceUSD ?? "—"],
    [],
    ["النوع", "الاتجاه", "العدد", "IQD", "USD"],
    ...report.byCategory.map((c): Row => [c.label, c.direction === "in" ? "داخل" : "خارج", c.count, c.amountIQD, c.amountUSD]),
  ];
  const ledger: Row[] = [
    ["#", "الوقت", "النوع", "الفئة", "الاتجاه", "القناة", "داخل IQD", "خارج IQD", "داخل USD", "خارج USD", "الوصف", "الطرف", "المرجع", "المنفذ", "رقم القيد", "تاريخ القيد"],
    ...report.movements.map((m, index): Row => [
      index + 1,
      formatBaghdadClock(m.at),
      m.typeLabel,
      m.categoryLabel,
      m.direction === "in" ? "داخل" : "خارج",
      movementChannelLabel(m),
      m.direction === "in" ? m.amountIQD : null,
      m.direction === "out" ? m.amountIQD : null,
      m.direction === "in" && m.amountUSD ? m.amountUSD : null,
      m.direction === "out" && m.amountUSD ? m.amountUSD : null,
      m.description || "",
      m.party || "",
      m.reference || "",
      m.actor || "",
      m.journalNumber,
      m.journalDate || "",
    ]),
  ];
  const sessions: Row[] = [
    ["يوم الجلسة", "الحالة", "فتحها", "وقت الفتح", "أغلقها", "وقت الإغلاق", "الافتتاح IQD", "داخل IQD", "خارج IQD", "المتوقع IQD", "المعدود IQD", "الفرق IQD", "الافتتاح USD", "المتوقع USD", "المعدود USD", "الفرق USD", "يوم سابق"],
    ...report.sessions.map((s): Row => [s.sessionDate, s.status === "closed" ? "مغلقة" : "مفتوحة", s.openedBy, formatBaghdadDateTime(s.openedAt), s.closedBy || "", s.closedAt ? formatBaghdadDateTime(s.closedAt) : "", s.openingIQD, s.inIQD, s.outIQD, s.expectedIQD, s.countedIQD, s.differenceIQD, s.openingUSD, s.expectedUSD, s.countedUSD, s.differenceUSD, s.stale ? "نعم" : ""]),
  ];
  const deferred: Row[] = [
    ["النوع", "الطرف", "المرجع", "الوصف", "ملاحظة", "IQD", "USD", "الوقت"],
    ...report.deferred.map((d): Row => [d.kindLabel, d.party || "", d.reference || "", d.description || "", d.note || "", d.amountIQD, d.amountUSD, d.at ? formatBaghdadDateTime(d.at) : ""]),
  ];
  const adjustments: Row[] = [
    ["النوع", "الاتجاه", "IQD", "USD", "الوصف", "الطرف", "رقم القيد", "المنفذ"],
    ...report.adjustments.map((a): Row => [a.typeLabel, a.direction === "in" ? "مدين" : "دائن", a.amountIQD, a.amountUSD, a.description, a.party || "", a.journalNumber, a.actor || ""]),
  ];
  const checks: Row[] = [
    ["الدرجة", "التنبيه", "التفصيل", "العدد", "IQD", "USD"],
    ...report.checks.map((c): Row => [c.severity === "warning" ? "تحذير" : "معلومة", c.title, c.detail, c.count, c.amountIQD, c.amountUSD]),
  ];
  return [
    { name: "الملخص", rows: summary, widths: [30, 16, 16, 16, 14, 14, 14, 10], amountColumns: [2, 3, 4] },
    { name: "الحركات", rows: ledger, widths: [6, 8, 18, 22, 8, 14, 14, 14, 11, 11, 40, 22, 18, 18, 10, 12], amountColumns: [7, 8] },
    { name: "القاصة", rows: sessions, widths: [12, 9, 18, 17, 18, 17, 14, 14, 14, 14, 14, 12, 12, 12, 12, 12, 9], amountColumns: [7, 8, 9, 10, 11, 12] },
    { name: "الالتزامات", rows: deferred, widths: [22, 22, 18, 30, 30, 14, 12, 17], amountColumns: [6] },
    { name: "التسويات", rows: adjustments, widths: [16, 9, 14, 12, 44, 22, 10, 18], amountColumns: [3] },
    { name: "التنبيهات", rows: checks, widths: [10, 34, 70, 8, 14, 12], amountColumns: [5] },
  ];
}

export async function downloadDailyMoneyExcel(report: DailyMoneyReport) {
  const { createExcelWorkbook, addWorksheetFromRows, downloadExcelWorkbook } = await import("@/utils/excelWorkbook");
  const workbook = await createExcelWorkbook();
  workbook.subject = "Daily money report";
  workbook.title = `Milon Daily Money ${report.date}`;
  for (const sheet of buildDailyMoneySheets(report)) {
    const worksheet = addWorksheetFromRows(workbook, sheet.name, sheet.rows, sheet.widths);
    for (const column of sheet.amountColumns) worksheet.getColumn(column).numFmt = "#,##0";
    const headerRowNumber = sheet.name === "الملخص" ? 6 : 1;
    worksheet.getRow(headerRowNumber).font = { bold: true };
    if (sheet.name === "الملخص") worksheet.getRow(1).font = { bold: true, size: 14 };
  }
  await downloadExcelWorkbook(workbook, dailyMoneyFilename(report, "xlsx"));
}
