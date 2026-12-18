import { resolveStoreLogoUrl } from "@shared/brand";
import type { FinancialStatement, FinancialStatementRow, StatementCurrency } from "@shared/financialStatement";
import { prepareOriginCleanRasterLogo } from "@/utils/originCleanRasterLogo";

/** A bounded, user-visible error for browser-only statement exports. */
export class FinancialStatementExportError extends Error {
  constructor(
    public readonly code:
      | "FINANCIAL_STATEMENT_EXPORT_UNAVAILABLE"
      | "FINANCIAL_STATEMENT_LOGO_UNAVAILABLE"
      | "FINANCIAL_STATEMENT_RENDER_EMPTY"
      | "FINANCIAL_STATEMENT_PRINT_POPUP_BLOCKED"
      | "FINANCIAL_STATEMENT_PRINT_WINDOW_CLOSED",
  ) {
    super(code);
    this.name = "FinancialStatementExportError";
  }
}

export function financialStatementExportErrorMessage(error: unknown): string {
  const code = error instanceof FinancialStatementExportError ? error.code : "";
  switch (code) {
    case "FINANCIAL_STATEMENT_PRINT_POPUP_BLOCKED":
      return "تعذر فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.";
    case "FINANCIAL_STATEMENT_PRINT_WINDOW_CLOSED":
      return "أُغلقت نافذة الطباعة قبل تجهيز كشف الحساب.";
    case "FINANCIAL_STATEMENT_LOGO_UNAVAILABLE":
      return "تعذر تحميل شعار المتجر؛ لم يتم إنشاء المستند.";
    case "FINANCIAL_STATEMENT_RENDER_EMPTY":
      return "تعذر تجهيز صفحات كشف الحساب للتصدير.";
    default:
      return "تعذر إنشاء كشف الحساب. أعد المحاولة بعد التحقق من الاتصال.";
  }
}

/** Escape every dynamic value before it reaches the detached print/PDF document. */
export function escapeFinancialStatementHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function displayNumber(value: number, currency: StatementCurrency): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (currency === "USD") {
    return `$${safe.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${Math.round(safe).toLocaleString("en-US")} IQD`;
}

/** Ledger cells inherit the currency from the page header, so do not repeat it per cell. */
function displayLedgerNumber(value: number, currency: StatementCurrency): string {
  const safe = Number.isFinite(value) ? value : 0;
  return currency === "USD"
    ? safe.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : Math.round(safe).toLocaleString("en-US");
}

/** Amounts deliberately use Latin numerals/left-to-right direction in RTL documents. */
export function formatStatementCurrency(value: number, currency: StatementCurrency): string {
  return displayNumber(value, currency);
}

export function statementCurrencyLabel(currency: StatementCurrency): string {
  return currency === "USD" ? "دولار أمريكي (USD)" : "دينار عراقي (IQD)";
}

export function statementDirectionLabel(direction: FinancialStatement["direction"]): string {
  return direction === "payable" ? "علينا — مستحق علينا" : "لنا — مستحق لنا";
}

export function statementKindLabel(kind: FinancialStatement["kind"]): string {
  return kind === "installment" ? "كشف حساب الأقساط" : "كشف حساب الديون";
}

export function formatStatementDate(value: string | null | undefined): string {
  if (!value) return "—";
  const businessDay = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (businessDay) return `${businessDay[3]}/${businessDay[2]}/${businessDay[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Baghdad",
  }).format(date);
}

function formatIssuedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Baghdad",
  }).format(date);
}

export function formatStatementPaymentMethod(value: string | null | undefined): string {
  if (!value) return "—";
  const labels: Record<string, string> = {
    cash: "نقداً",
    card: "بطاقة",
    transfer: "تحويل",
    bank_transfer: "تحويل بنكي",
    cheque: "شيك",
  };
  return labels[value] || value;
}

export function formatStatementStatus(value: string | null | undefined): string {
  if (!value) return "—";
  const labels: Record<string, string> = {
    active: "نشط",
    paid: "مسدد",
    completed: "مكتمل",
    overdue: "متأخر",
    cancelled: "ملغي",
  };
  return labels[value] || value;
}

const LEDGER_UNITS_PER_PAGE = 12;
const LEDGER_CHARS_PER_FRAGMENT = 180;
const OVERVIEW_CHARS_PER_FRAGMENT = 320;
const OVERVIEW_UNITS_PER_PAGE = 12;

type LedgerFragment = {
  row: FinancialStatementRow;
  text: string;
  kind: "initial" | "description" | "details" | "note";
};

/**
 * Split on a word boundary where possible. It is deliberately independent from
 * the DOM so the exported document's pagination remains testable in Node.
 */
function textFragments(value: string, limit: number): string[] {
  const text = value.trim();
  if (!text) return [];
  const parts: string[] = [];
  let remaining = text;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf(" ", limit);
    if (cut < Math.floor(limit * 0.55)) cut = limit;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

/**
 * Break both descriptions and notes into real continuation rows rather than
 * letting a tall cell run through a footer. Accounting values occur on the
 * initial fragment only, so continuations cannot double-count an amount.
 */
function ledgerFragments(row: FinancialStatementRow): LedgerFragment[] {
  const descriptions = textFragments(row.description || "—", LEDGER_CHARS_PER_FRAGMENT);
  const details = textFragments([
    row.reference ? `المرجع: ${row.reference}` : "",
    row.paymentMethod ? `الطريقة: ${formatStatementPaymentMethod(row.paymentMethod)}` : "",
  ].filter(Boolean).join(" · "), LEDGER_CHARS_PER_FRAGMENT);
  const notes = textFragments(row.notes || "", LEDGER_CHARS_PER_FRAGMENT);
  return [
    { row, text: descriptions[0] || "—", kind: "initial" },
    ...descriptions.slice(1).map((text) => ({ row, text, kind: "description" as const })),
    ...details.map((text) => ({ row, text, kind: "details" as const })),
    ...notes.map((text) => ({ row, text, kind: "note" as const })),
  ];
}

function fragmentUnits(fragment: LedgerFragment): number {
  return Math.max(1, Math.ceil(fragment.text.length / 38));
}

function financialStatementLedgerPages(rows: FinancialStatementRow[]): LedgerFragment[][] {
  const fragments = rows.flatMap(ledgerFragments);
  if (!fragments.length) return [[]];
  const pages: LedgerFragment[][] = [];
  let page: LedgerFragment[] = [];
  let units = 0;
  for (const fragment of fragments) {
    const nextUnits = fragmentUnits(fragment);
    if (page.length > 0 && units + nextUnits > LEDGER_UNITS_PER_PAGE) {
      pages.push(page);
      page = [];
      units = 0;
    }
    page.push(fragment);
    units += nextUnits;
  }
  if (page.length) pages.push(page);
  return pages;
}

type OverviewAppendixEntry = {
  kind: "description" | "warning";
  text: string;
};

type OverviewContent = {
  firstDescription: string;
  hasDescriptionContinuation: boolean;
  appendixPages: OverviewAppendixEntry[][];
};

/** Keep potentially unbounded overview prose on dedicated, numbered pages. */
function financialStatementOverviewContent(statement: FinancialStatement): OverviewContent {
  const descriptions = textFragments(statement.description || "", OVERVIEW_CHARS_PER_FRAGMENT);
  const entries: OverviewAppendixEntry[] = [
    ...descriptions.slice(1).map((text) => ({ kind: "description" as const, text })),
    ...statement.warnings.flatMap((warning) => textFragments(warning || "", OVERVIEW_CHARS_PER_FRAGMENT)
      .map((text) => ({ kind: "warning" as const, text }))),
  ];
  const appendixPages: OverviewAppendixEntry[][] = [];
  let page: OverviewAppendixEntry[] = [];
  let units = 0;
  for (const entry of entries) {
    const nextUnits = Math.max(1, Math.ceil(entry.text.length / 80));
    if (page.length > 0 && units + nextUnits > OVERVIEW_UNITS_PER_PAGE) {
      appendixPages.push(page);
      page = [];
      units = 0;
    }
    page.push(entry);
    units += nextUnits;
  }
  if (page.length) appendixPages.push(page);
  return {
    firstDescription: descriptions[0] || "—",
    hasDescriptionContinuation: descriptions.length > 1,
    appendixPages,
  };
}

/** Exposed for page-count tests without requiring a browser canvas. */
export function financialStatementPdfPageCount(statement: FinancialStatement): number {
  return 1 + financialStatementOverviewContent(statement).appendixPages.length + financialStatementLedgerPages(statement.rows).length;
}

function amountCell(value: number, currency: StatementCurrency, blank = false, ledger = false): string {
  const formatted = ledger ? displayLedgerNumber(value, currency) : formatStatementCurrency(value, currency);
  return `<span class="amount">${blank ? "—" : escapeFinancialStatementHtml(formatted)}</span>`;
}

function periodHtml(period: FinancialStatement["period"]): string {
  const from = period.dateFrom ? `<span class="ltr">${escapeFinancialStatementHtml(formatStatementDate(period.dateFrom))}</span>` : "";
  const to = period.dateTo ? `<span class="ltr">${escapeFinancialStatementHtml(formatStatementDate(period.dateTo))}</span>` : "";
  if (from && to) return `من ${from} إلى ${to}`;
  if (from) return `من ${from}`;
  if (to) return `حتى ${to}`;
  return "كل الفترة";
}

function header(statement: FinancialStatement, page: number, totalPages: number, logoSrc: string | null): string {
  return `<header class="brand-header">
    <div class="brand-lockup">
      ${logoSrc ? `<img class="brand-logo" src="${escapeFinancialStatementHtml(logoSrc)}" alt="شعار المتجر" />` : `<div class="brand-logo-fallback"><small>الشعار غير متاح</small></div>`}
      <div><div class="store-name">${escapeFinancialStatementHtml(statement.storeName)}</div><div class="muted">كشف مالي رسمي · Powered by X-Milon</div></div>
    </div>
    <div class="document-meta">
      <div class="document-title">${escapeFinancialStatementHtml(statementKindLabel(statement.kind))}</div>
      <div><b>الفترة:</b> ${periodHtml(statement.period)}</div>
      <div><b>العملة:</b> ${escapeFinancialStatementHtml(statementCurrencyLabel(statement.currency))}</div>
      <div><b>الصفحة:</b> <span class="ltr">${page} / ${totalPages}</span></div>
    </div>
  </header>`;
}

function footer(statement: FinancialStatement, page: number, totalPages: number): string {
  return `<footer class="page-footer"><span>صادر في <span class="ltr">${escapeFinancialStatementHtml(formatIssuedAt(statement.issuedAt))}</span> · ${escapeFinancialStatementHtml(statementCurrencyLabel(statement.currency))}</span><span>صفحة <span class="ltr">${page}</span> من <span class="ltr">${totalPages}</span></span></footer>`;
}

function rowHtml(fragment: LedgerFragment, currency: StatementCurrency): string {
  const row = fragment.row;
  if (fragment.kind !== "initial") {
    const continuationLabel = fragment.kind === "description"
      ? "تكملة البيان"
      : fragment.kind === "details"
        ? "تفاصيل القيد"
        : "تكملة الملاحظات";
    return `<tr class="continuation-row">
      <td class="date ltr">—</td><td><b>${continuationLabel}</b><div class="note">${escapeFinancialStatementHtml(fragment.text)}</div></td>
      <td class="number">—</td><td class="number">—</td><td class="number">—</td>
    </tr>`;
  }
  return `<tr>
    <td class="date ltr">${escapeFinancialStatementHtml(formatStatementDate(row.date))}</td>
    <td><b>${escapeFinancialStatementHtml(fragment.text)}</b></td>
    <td class="number">${amountCell(row.increase, currency, row.increase === 0, true)}</td>
    <td class="number">${amountCell(row.decrease, currency, row.decrease === 0, true)}</td>
    <td class="number balance">${amountCell(row.balance, currency, false, true)}</td>
  </tr>`;
}

function ledgerPage(
  statement: FinancialStatement,
  fragments: LedgerFragment[],
  page: number,
  totalPages: number,
  logoSrc: string | null,
): string {
  const rows = fragments.length
    ? fragments.map((fragment) => rowHtml(fragment, statement.currency)).join("")
    : `<tr><td colspan="5" class="empty">لا توجد حركات ضمن الفترة المحددة.</td></tr>`;
  const currencyCode = statement.currency === "USD" ? "USD" : "IQD";
  return `<section class="page ledger-page">
    ${header(statement, page, totalPages, logoSrc)}
    <div class="section-heading"><span>سجل الحركات</span><span class="muted">المبالغ أدناه بعملة الصفحة (${currencyCode})</span></div>
    <div class="table-wrap"><table class="ledger"><thead><tr>
      <th>التاريخ</th><th>البيان والتفاصيل</th><th>زيادة<br/><small>${currencyCode}</small></th><th>تخفيض<br/><small>${currencyCode}</small></th><th>الرصيد الجاري<br/><small>${currencyCode}</small></th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    ${footer(statement, page, totalPages)}
  </section>`;
}

function scheduleHtml(statement: FinancialStatement): string {
  if (!statement.schedule) return "";
  const schedule = statement.schedule;
  return `<div class="schedule"><h3>خطة الأقساط</h3><div class="schedule-grid">
    <div><span>تاريخ البدء</span><b class="ltr">${escapeFinancialStatementHtml(formatStatementDate(schedule.startDate))}</b></div>
    <div><span>عدد الأشهر</span><b class="ltr">${escapeFinancialStatementHtml(String(schedule.numberOfMonths))}</b></div>
    <div><span>القسط الشهري</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(schedule.monthlyPayment, statement.currency))}</b></div>
    <div><span>الدفعة الأولى</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(schedule.downPayment, statement.currency))}</b></div>
    <div><span>موعد الدفعة القادمة</span><b class="ltr">${escapeFinancialStatementHtml(formatStatementDate(schedule.nextPaymentDate))}</b></div>
  </div></div>`;
}

/**
 * Builds a fully self-contained, escaped A4 document. This function is pure so
 * server-side tests can verify sensitive strings and pagination without DOM APIs.
 */
export function buildFinancialStatementHtml(statement: FinancialStatement, cairoFontBase64 = "", logoSrc: string | null = null): string {
  logoSrc = resolveStoreLogoUrl(logoSrc) || null;
  const ledgerPages = financialStatementLedgerPages(statement.rows);
  const overviewContent = financialStatementOverviewContent(statement);
  const totalPages = 1 + overviewContent.appendixPages.length + ledgerPages.length;
  const direction = statementDirectionLabel(statement.direction);
  const overviewNotice = overviewContent.appendixPages.length
    ? `<div class="notice">تُعرض التفاصيل النصية والتنبيهات في ملحق مستقل حفاظاً على وضوح صفحة الملخص.</div>`
    : `<div class="notice">لا توجد تنبيهات مسجلة في هذا الكشف.</div>`;
  const totalFormula = `<div class="formula"><span>رصيد أول الفترة</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.openingBalance, statement.currency))}</b><i>+</i><span>زيادات الفترة</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.periodIncreases, statement.currency))}</b><i>−</i><span>تخفيضات الفترة</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.periodDecreases, statement.currency))}</b><i>=</i><span>رصيد إقفال الفترة</span><b class="amount strong">${escapeFinancialStatementHtml(formatStatementCurrency(statement.closingBalance, statement.currency))}</b></div>`;
  const overview = `<section class="page overview-page">
    ${header(statement, 1, totalPages, logoSrc)}
    <div class="identity-grid">
      <div><span>الطرف</span><b>${escapeFinancialStatementHtml(statement.partyName)}</b>${statement.partyPhone ? `<small class="ltr">${escapeFinancialStatementHtml(statement.partyPhone)}</small>` : ""}</div>
      <div><span>الاتجاه</span><b class="direction">${escapeFinancialStatementHtml(direction)}</b></div>
      <div><span>الحالة</span><b>${escapeFinancialStatementHtml(formatStatementStatus(statement.status))}</b></div>
      <div><span>العملة</span><b>${escapeFinancialStatementHtml(statementCurrencyLabel(statement.currency))}</b></div>
    </div>
    <div class="description"><b>البيان:</b> ${escapeFinancialStatementHtml(overviewContent.firstDescription)}${overviewContent.hasDescriptionContinuation ? `<span class="continued"> (يتابع في الملحق)</span>` : ""}</div>
    <div class="section-heading"><span>ملخص الفترة</span><span class="muted">${periodHtml(statement.period)}</span></div>
    <div class="metrics">
      <div class="metric"><span>رصيد أول الفترة</span><strong class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.openingBalance, statement.currency))}</strong></div>
      <div class="metric increase"><span>زيادات الفترة</span><strong class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.periodIncreases, statement.currency))}</strong></div>
      <div class="metric decrease"><span>تخفيضات الفترة</span><strong class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.periodDecreases, statement.currency))}</strong></div>
      <div class="metric closing"><span>رصيد إقفال الفترة</span><strong class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.closingBalance, statement.currency))}</strong><small>خاص بالفترة المختارة</small></div>
    </div>
    ${totalFormula}
    <div class="current-balance"><div><span>الرصيد الحالي</span><p>يشمل الحركات بعد الفترة المختارة إن وُجدت، لذلك لا يساوي بالضرورة رصيد إقفال الفترة.</p></div><strong class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.currentBalance, statement.currency))}</strong></div>
    <div class="registered"><span>إجمالي المسجل</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.registeredTotal, statement.currency))}</b><span>إجمالي المسدد</span><b class="amount">${escapeFinancialStatementHtml(formatStatementCurrency(statement.registeredPaid, statement.currency))}</b></div>
    ${scheduleHtml(statement)}
    ${overviewNotice}
    ${footer(statement, 1, totalPages)}
  </section>`;
  const appendices = overviewContent.appendixPages.map((entries, index) => {
    const entriesHtml = entries.map((entry) => `<article class="appendix-entry ${entry.kind}">
      <h3>${entry.kind === "description" ? "تكملة البيان" : "تنبيه أو ملاحظة المصدر"}</h3>
      <p>${escapeFinancialStatementHtml(entry.text)}</p>
    </article>`).join("");
    const page = index + 2;
    return `<section class="page appendix-page">
      ${header(statement, page, totalPages, logoSrc)}
      <div class="section-heading"><span>ملحق البيان والتنبيهات</span><span class="muted">نص كامل للسجل</span></div>
      ${entriesHtml}
      ${footer(statement, page, totalPages)}
    </section>`;
  }).join("");
  const ledgers = ledgerPages.map((page, index) => {
    return ledgerPage(statement, page, index + 2 + overviewContent.appendixPages.length, totalPages, logoSrc);
  }).join("");

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeFinancialStatementHtml(statementKindLabel(statement.kind))}</title><style>
    ${cairoFontBase64 ? `@font-face{font-family:Cairo;src:url(data:font/truetype;base64,${cairoFontBase64}) format('truetype');font-weight:400 800;font-style:normal;font-display:block;}` : ""}
    *{box-sizing:border-box}html,body{margin:0;background:#e8e2d8;color:#10233f;font-family:Cairo,Tahoma,Arial,sans-serif;direction:rtl}body{font-size:16px;line-height:1.55}.page{width:794px;height:1123px;padding:34px 38px 62px;background:#fffdf8;position:relative;overflow:hidden;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}.brand-header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;border-bottom:2px solid #112b4f;padding-bottom:11px}.brand-lockup{display:flex;align-items:center;gap:11px;min-width:0}.brand-logo{display:block;width:116px;height:51px;object-fit:contain;object-position:right center}.store-name{font-size:20px;font-weight:800;line-height:1.25}.document-meta{text-align:left;color:#526275;font-size:13px;line-height:1.55}.document-title{font-size:19px;color:#112b4f;font-weight:800}.ltr,.amount,.number{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}.amount{display:inline-block;text-align:left;white-space:nowrap}.muted{color:#667085;font-weight:400}.identity-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:13px 0 9px}.identity-grid>div{min-height:72px;border:1px solid #d6d1c9;border-radius:5px;padding:8px;background:#fff}.identity-grid span,.metric span,.schedule span{display:block;color:#667085;font-size:13px}.identity-grid b{display:block;margin-top:2px;font-size:16px;overflow-wrap:anywhere}.identity-grid small{display:block;margin-top:2px;color:#526275;font-size:13px}.direction{color:#c95f20}.description{border:1px solid #e0d7ca;background:#fbf5ea;padding:9px 11px;overflow-wrap:anywhere;word-break:break-word}.continued{color:#7e4e23;font-size:13px}.section-heading{display:flex;justify-content:space-between;gap:12px;align-items:center;margin:13px 0 8px;padding:7px 10px;background:#112b4f;color:#fff;font-weight:800;font-size:16px}.section-heading .muted{color:#dde6ef;font-size:13px}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.metric{border:1px solid #d6d1c9;background:#fff;padding:8px;min-height:88px}.metric strong{display:block;margin-top:5px;font-size:16px;color:#10233f}.metric.increase{border-top:3px solid #2c7a62}.metric.decrease{border-top:3px solid #d36c2d}.metric.closing{border-top:3px solid #112b4f;background:#f5f1e9}.metric small{display:block;margin-top:2px;color:#667085;font-size:12px}.formula{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin:10px 0;padding:8px 10px;border:1px dashed #b9ac9a;background:#fffcf6;font-size:14px}.formula i{font-style:normal;color:#c95f20;font-size:18px;font-weight:800}.formula .strong{font-size:16px;color:#112b4f}.current-balance{display:flex;align-items:center;justify-content:space-between;gap:18px;border:2px solid #c95f20;background:#fff5ea;padding:10px 12px}.current-balance span{font-weight:800;font-size:16px;color:#10233f}.current-balance p{margin:2px 0 0;color:#6a5a4a;font-size:13px}.current-balance strong{font-size:20px;color:#b95117}.registered{display:flex;align-items:center;gap:7px 11px;flex-wrap:wrap;margin:10px 0;color:#526275;font-size:14px}.registered b{color:#10233f}.schedule{margin:11px 0;border:1px solid #d6d1c9}.schedule h3{margin:0;padding:6px 9px;background:#f1eadf;color:#112b4f;font-size:15px}.schedule-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:0}.schedule-grid>div{padding:6px 9px;border-top:1px solid #e6dfd5}.schedule-grid b{display:block;margin-top:2px;color:#10233f;font-size:15px}.notice{margin-top:10px;padding:8px 10px;border:1px solid #d6d1c9;background:#faf8f2;color:#526275;font-size:14px}.appendix-entry{margin:0 0 12px;border:1px solid #d6d1c9;background:#fff;padding:10px 12px;overflow-wrap:anywhere;word-break:break-word}.appendix-entry.warning{border-right:4px solid #d8894c;background:#fff6e8}.appendix-entry h3{margin:0 0 5px;color:#112b4f;font-size:16px}.appendix-entry p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}.table-wrap{width:100%;overflow:visible}.ledger{width:100%;border-collapse:collapse;table-layout:fixed;direction:rtl;font-size:16px;line-height:1.48}.ledger th{background:#112b4f;color:#fff;padding:7px 6px;border:1px solid #314865;font-size:14px;text-align:right}.ledger th small{font-size:12px;font-weight:400}.ledger td{padding:7px 6px;border:1px solid #ded7cc;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}.ledger tbody tr:nth-child(even) td{background:#fbf8f2}.ledger th:nth-child(1){width:14%}.ledger th:nth-child(2){width:44%}.ledger th:nth-child(3),.ledger th:nth-child(4),.ledger th:nth-child(5){width:14%}.ledger .number{text-align:left;font-size:14px}.ledger .date{font-size:14px;white-space:nowrap}.ledger .balance{font-weight:800;color:#112b4f}.entry-meta{display:flex;flex-wrap:wrap;gap:3px 10px;margin-top:5px;padding-top:4px;border-top:1px dotted #cfc4b4;color:#665e55;font-size:13px}.note{margin-top:3px;padding-top:3px;border-top:1px dotted #cfc4b4;color:#665e55;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}.continuation-row td{background:#fff5ea!important;color:#664a31}.empty{text-align:center;color:#667085;padding:20px!important}.page-footer{position:absolute;bottom:18px;left:38px;right:38px;border-top:1px solid #d6d1c9;padding-top:6px;color:#667085;font-size:12px;display:flex;justify-content:space-between;gap:12px}.page-footer span{overflow-wrap:anywhere}@page{size:A4 portrait;margin:0}@media print{html,body{background:#fff}.page{margin:0;box-shadow:none}}
    .amount{color:#111!important}.brand-logo-fallback{width:116px;min-height:51px;display:flex;flex-direction:column;justify-content:center;direction:ltr;color:#111}.brand-logo-fallback b{font-size:20px;letter-spacing:2px}.brand-logo-fallback small{direction:rtl;font-size:10px;color:#667085}
  </style></head><body>${overview}${appendices}${ledgers}</body></html>`;
}

export function financialStatementFilename(statement: Pick<FinancialStatement, "kind" | "id" | "period">): string {
  const range = [statement.period.dateFrom || "all", statement.period.dateTo || "all"].join("-to-");
  const id = statement.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "record";
  return `Milon-Statement-${statement.kind}-${id}-${range}.pdf`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function requireBrowser(): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new FinancialStatementExportError("FINANCIAL_STATEMENT_EXPORT_UNAVAILABLE");
  }
}

function dataUrlFromBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new FinancialStatementExportError("FINANCIAL_STATEMENT_LOGO_UNAVAILABLE"));
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new FinancialStatementExportError("FINANCIAL_STATEMENT_LOGO_UNAVAILABLE"));
    reader.readAsDataURL(blob);
  });
}

export type FinancialStatementExportOptions = { logoUrl?: string | null };

/** Branding is optional; failed images must never block the financial document. */
export async function prepareFinancialStatementLogo(source?: string | null): Promise<string | null> {
  requireBrowser();
  const resolved = resolveStoreLogoUrl(source);
  if (!resolved) return null;
  let url: URL;
  try { url = new URL(resolved, window.location.href); } catch { return null; }
  if (url.origin === window.location.origin || resolved.startsWith("data:")) {
    const prepared = await prepareOriginCleanRasterLogo(resolved);
    return prepared.kind === "image" ? prepared.dataUrl : null;
  }
  // Store logos already uploaded in Settings may be on a public HTTPS storage host.
  // Browser CORS approval is mandatory; never send a session, use a proxy, or use SVG.
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const controller = new AbortController();
  let timer: number | undefined;
  try {
    const work = (async (): Promise<string | null> => {
      const response = await fetch(url.toString(), { mode: "cors", credentials: "omit", redirect: "follow", referrerPolicy: "no-referrer", signal: controller.signal });
      if (!response.ok || response.type === "opaque" || response.type === "opaqueredirect") return null;
      const type = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
      if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) return null;
      const limit = 2 * 1024 * 1024;
      const length = response.headers.get("content-length");
      if (length !== null && (!Number.isSafeInteger(Number(length)) || Number(length) < 0 || Number(length) > limit)) return null;
      let blob: Blob;
      if (response.body) {
        const reader = response.body.getReader();
        const chunks: ArrayBuffer[] = [];
        let bytes = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > limit) { await reader.cancel(); return null; }
            chunks.push(new Uint8Array(value).buffer);
          }
        } finally { reader.releaseLock(); }
        blob = new Blob(chunks, { type });
      } else {
        const body = await response.blob();
        if (body.size > limit) return null;
        blob = new Blob([body], { type });
      }
      const encoded = await dataUrlFromBlob(blob);
      const prepared = await prepareOriginCleanRasterLogo(encoded);
      return prepared.kind === "image" ? prepared.dataUrl : null;
    })();
    return await Promise.race([work, new Promise<null>((resolve) => {
      timer = window.setTimeout(() => { controller.abort(); resolve(null); }, 8_000);
    })]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

async function waitForDocumentAssets(doc: Document): Promise<void> {
  const images = Array.from(doc.images);
  await Promise.all(images.map(async (image) => {
    let timer: number | undefined;
    try {
      if (!image.complete) {
        await new Promise<void>((resolve, reject) => {
          timer = window.setTimeout(() => reject(new Error("Logo load timed out")), 8_000);
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => reject(new Error("Logo load failed")), { once: true });
        });
      }
      if (!image.naturalWidth) throw new Error("Logo is empty");
      if (typeof image.decode === "function") {
        if (timer !== undefined) window.clearTimeout(timer);
        await Promise.race([image.decode(), new Promise<never>((_resolve, reject) => {
          timer = window.setTimeout(() => reject(new Error("Logo decode timed out")), 8_000);
        })]);
      }
    } catch {
      const fallback = doc.createElement("div");
      fallback.className = "brand-logo-fallback";
      fallback.innerHTML = "<small>الشعار غير متاح</small>";
      image.replaceWith(fallback);
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }));
  await doc.fonts?.ready;
}

async function statementDocumentHtml(statement: FinancialStatement, options: FinancialStatementExportOptions = {}): Promise<string> {
  const [{ CAIRO_FONT_BASE64 }, logoSrc] = await Promise.all([
    import("@/utils/cairoFont"),
    prepareFinancialStatementLogo(options.logoUrl),
  ]);
  return buildFinancialStatementHtml(statement, CAIRO_FONT_BASE64, logoSrc);
}

/** Generate and download a true PDF, using isolated, fully loaded A4 DOM pages. */
export async function downloadFinancialStatementPdf(statement: FinancialStatement, options: FinancialStatementExportOptions = {}): Promise<void> {
  requireBrowser();
  const [{ default: html2canvas }, { default: jsPDF }, html] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
    statementDocumentHtml(statement, options),
  ]);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  // Keep this paintable. Some browsers return a blank canvas for a hidden iframe.
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;";
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new FinancialStatementExportError("FINANCIAL_STATEMENT_RENDER_EMPTY");
    doc.open();
    doc.write(html);
    doc.close();
    await waitForDocumentAssets(doc);
    const pages = Array.from(doc.querySelectorAll<HTMLElement>(".page"));
    if (!pages.length) throw new FinancialStatementExportError("FINANCIAL_STATEMENT_RENDER_EMPTY");
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let index = 0; index < pages.length; index += 1) {
      const canvas = await html2canvas(pages[index], {
        scale: 1.65,
        backgroundColor: "#fffdf8",
        useCORS: true,
        logging: false,
      });
      if (index > 0) pdf.addPage("a4", "portrait");
      // Pages are designed at A4's CSS aspect ratio. If a browser nevertheless
      // reports a taller canvas, fit it without distorting or clipping its content.
      const canvasRatio = canvas.width / canvas.height;
      const a4Ratio = 210 / 297;
      const width = canvasRatio >= a4Ratio ? 210 : 297 * canvasRatio;
      const height = canvasRatio >= a4Ratio ? 210 / canvasRatio : 297;
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", (210 - width) / 2, (297 - height) / 2, width, height, undefined, "FAST");
    }
    downloadBlob(pdf.output("blob"), financialStatementFilename(statement));
  } finally {
    iframe.remove();
  }
}

/** Open a real print document synchronously so popup blockers can be reported precisely. */
export async function printFinancialStatement(statement: FinancialStatement, options: FinancialStatementExportOptions = {}): Promise<void> {
  requireBrowser();
  const printWindow = window.open("", "_blank", "popup,width=900,height=900");
  if (!printWindow) throw new FinancialStatementExportError("FINANCIAL_STATEMENT_PRINT_POPUP_BLOCKED");
  try {
    const html = await statementDocumentHtml(statement, options);
    if (printWindow.closed) throw new FinancialStatementExportError("FINANCIAL_STATEMENT_PRINT_WINDOW_CLOSED");
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    await waitForDocumentAssets(printWindow.document);
    if (printWindow.closed) throw new FinancialStatementExportError("FINANCIAL_STATEMENT_PRINT_WINDOW_CLOSED");
    printWindow.focus();
    printWindow.print();
  } catch (error) {
    if (!printWindow.closed) printWindow.close();
    throw error;
  }
}
