import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { CAIRO_FONT_BASE64 } from "@/utils/cairoFont";
import { prepareFinancialStatementLogo } from "@/utils/financialStatementExports";
import { maintenanceCustomerReviewLabels } from "@/lib/maintenanceCustomerAccount";
import {
  maintenanceCustomerAccountInvoiceOutputSchema,
  type MaintenanceCustomerAccountInvoiceInput,
  type MaintenanceCustomerAccountInvoiceOutput,
  type MaintenanceCustomerAccountTotals,
} from "@shared/maintenanceCustomerAccount";

type MaintenanceCustomerInvoiceLine =
  MaintenanceCustomerAccountInvoiceOutput["lines"][number];

/** The statement endpoint caps its complete source projection at this many rows. */
export const MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES = 10_000;

export class MaintenanceCustomerInvoiceExportError extends Error {
  constructor(
    public readonly code:
      | "MAINTENANCE_CUSTOMER_INVOICE_INVALID"
      | "MAINTENANCE_CUSTOMER_INVOICE_INCOMPLETE"
      | "MAINTENANCE_CUSTOMER_INVOICE_SOURCE_CHANGED"
      | "MAINTENANCE_CUSTOMER_INVOICE_CURSOR_LOOP"
      | "MAINTENANCE_CUSTOMER_INVOICE_LINE_LIMIT"
      | "MAINTENANCE_CUSTOMER_INVOICE_UNAVAILABLE"
      | "MAINTENANCE_CUSTOMER_INVOICE_RENDER_EMPTY"
      | "MAINTENANCE_CUSTOMER_INVOICE_PRINT_UNAVAILABLE"
  ) {
    super(code);
    this.name = "MaintenanceCustomerInvoiceExportError";
  }
}

function fail(code: MaintenanceCustomerInvoiceExportError["code"]): never {
  throw new MaintenanceCustomerInvoiceExportError(code);
}

/** Escape all server-provided identity, device, reference, and review text. */
export function escapeMaintenanceCustomerInvoiceHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

function sameValue(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}

function sameInvoiceProjection(
  first: MaintenanceCustomerAccountInvoiceOutput,
  page: MaintenanceCustomerAccountInvoiceOutput
): boolean {
  return (
    first.documentKind === page.documentKind &&
    first.reference === page.reference &&
    first.currency === page.currency &&
    first.customerName === page.customerName &&
    first.customerPhone === page.customerPhone &&
    first.snapshotRevision === page.snapshotRevision &&
    sameValue(first.customerKey, page.customerKey) &&
    sameValue(first.totals, page.totals) &&
    sameValue(first.currentReceipt, page.currentReceipt) &&
    sameValue(first.review, page.review)
  );
}

function parseInvoiceOutput(
  value: unknown
): MaintenanceCustomerAccountInvoiceOutput {
  const parsed = maintenanceCustomerAccountInvoiceOutputSchema.safeParse(value);
  if (!parsed.success || parsed.data.currency !== "IQD")
    fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");
  return parsed.data;
}

function assertUniqueLines(
  lines: readonly MaintenanceCustomerInvoiceLine[]
): void {
  const ids = new Set<string>();
  for (const line of lines) {
    if (ids.has(line.maintenanceId))
      fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");
    ids.add(line.maintenanceId);
  }
}

/**
 * Reject partial or malformed data before rendering. A null amount stays explicitly
 * unconfirmed in the document; this function never converts it to zero.
 */
function assertCompleteInvoiceOutput(
  value: unknown
): asserts value is MaintenanceCustomerAccountInvoiceOutput {
  const data = parseInvoiceOutput(value);
  if (
    !data.linesComplete ||
    data.nextLineCursor !== null ||
    data.lines.length > MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES
  ) {
    fail("MAINTENANCE_CUSTOMER_INVOICE_INCOMPLETE");
  }
  assertUniqueLines(data.lines);
  if (data.lines.length !== data.totals.deviceCount)
    fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");
}

/**
 * Fetch every statement page within one snapshot. The collector never recalculates
 * any total from paginated lines: the first server totals remain authoritative.
 */
export async function collectMaintenanceCustomerInvoicePages(
  fetchPage: (
    input: MaintenanceCustomerAccountInvoiceInput
  ) => Promise<MaintenanceCustomerAccountInvoiceOutput>,
  input: MaintenanceCustomerAccountInvoiceInput
): Promise<MaintenanceCustomerAccountInvoiceOutput> {
  if (input.lineCursor || input.snapshotRevision)
    fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");

  const first = parseInvoiceOutput(await fetchPage({ ...input }));
  const lines: MaintenanceCustomerInvoiceLine[] = [...first.lines];
  const seenCursors = new Set<string>();
  const seenLines = new Set<string>();
  for (const line of lines) {
    if (seenLines.has(line.maintenanceId))
      fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");
    seenLines.add(line.maintenanceId);
  }
  if (lines.length > MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES)
    fail("MAINTENANCE_CUSTOMER_INVOICE_LINE_LIMIT");

  let page = first;
  while (!page.linesComplete) {
    const cursor = page.nextLineCursor;
    if (!cursor || seenCursors.has(cursor))
      fail("MAINTENANCE_CUSTOMER_INVOICE_CURSOR_LOOP");
    seenCursors.add(cursor);

    const next = parseInvoiceOutput(
      await fetchPage({
        ...input,
        lineCursor: cursor,
        snapshotRevision: first.snapshotRevision,
      })
    );
    if (!sameInvoiceProjection(first, next))
      fail("MAINTENANCE_CUSTOMER_INVOICE_SOURCE_CHANGED");
    if (
      !next.linesComplete &&
      next.nextLineCursor &&
      seenCursors.has(next.nextLineCursor)
    ) {
      fail("MAINTENANCE_CUSTOMER_INVOICE_CURSOR_LOOP");
    }
    for (const line of next.lines) {
      if (seenLines.has(line.maintenanceId))
        fail("MAINTENANCE_CUSTOMER_INVOICE_INVALID");
      seenLines.add(line.maintenanceId);
      lines.push(line);
      if (lines.length > MAINTENANCE_CUSTOMER_INVOICE_MAX_LINES)
        fail("MAINTENANCE_CUSTOMER_INVOICE_LINE_LIMIT");
    }
    page = next;
  }

  if (page.nextLineCursor !== null)
    fail("MAINTENANCE_CUSTOMER_INVOICE_INCOMPLETE");
  const output: MaintenanceCustomerAccountInvoiceOutput = {
    ...first,
    lines,
    linesComplete: true,
    nextLineCursor: null,
  };
  assertCompleteInvoiceOutput(output);
  return output;
}

function requireBrowser(): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    fail("MAINTENANCE_CUSTOMER_INVOICE_UNAVAILABLE");
  }
}

function formatBaghdadDate(value: string | null | undefined): string {
  if (!value) return "—";
  const businessDate = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (businessDate)
    return `${businessDate[3]}/${businessDate[2]}/${businessDate[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Baghdad",
  }).format(date);
}

function formatBaghdadDateTime(value: string): string {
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

function formatIqd(value: number): string {
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 0 })} IQD`;
}

function sourceAmount(
  value: number | null,
  unknown = "غير مؤكد — يحتاج مراجعة"
): string {
  return value === null ? unknown : formatIqd(value);
}

function reviewText(required: boolean, reasons: readonly string[]): string {
  if (!required) return "لا توجد ملاحظة مالية معلقة";
  return reasons.length
    ? `مراجعة مطلوبة: ${reasons.map(reason => maintenanceCustomerReviewLabels[reason as keyof typeof maintenanceCustomerReviewLabels] || "مبلغ يحتاج مراجعة").join("، ")}`
    : "مراجعة مطلوبة — مبالغ غير مؤكدة";
}

function lineAmountState(line: MaintenanceCustomerInvoiceLine): string {
  if (line.amountState === "exact") return "مؤكد من المصدر";
  if (line.amountState === "group_aggregate_only")
    return "متبقي الحساب على مستوى المجموعة فقط";
  if (line.amountState === "not_applicable") return "غير منطبق";
  return reviewText(line.review.required, line.review.reasons);
}

function statusLabel(value: string): string {
  const labels: Record<string, string> = {
    received: "مستلم",
    in_progress: "قيد الصيانة",
    waiting_for_parts: "بانتظار قطع",
    awaiting_approval: "بانتظار الموافقة",
    qa_pending: "بانتظار الفحص",
    completed: "مكتمل",
    delivered: "تم التسليم",
    cancelled: "ملغي",
  };
  return labels[value] ?? value;
}

function paymentMethodLabel(value: string): string {
  const labels: Record<string, string> = {
    cash: "نقداً",
    card: "بطاقة",
    transfer: "تحويل",
    credit: "آجل",
  };
  return labels[value] ?? value;
}

function safeLogoDataUri(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^data:image\/(?:png|jpeg|webp|gif|avif)(?:;[^,]*)?;base64,[a-z0-9+/=\s]+$/i.test(
    value
  )
    ? value
    : null;
}

function storeName(settings: BusinessSettings): string {
  const candidates = [
    settings.businessName,
    settings.storeNameArabic,
    settings.storeNameEnglish,
  ];
  return (
    candidates.map(candidate => candidate?.trim()).find(Boolean) || "المتجر"
  );
}

function lineTextFragments(value: string, limit = 68): string[] {
  const normalized = value.trim() || "—";
  const fragments: string[] = [];
  let remaining = normalized;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf(" ", limit);
    if (cut < Math.floor(limit * 0.55)) cut = limit;
    fragments.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  fragments.push(remaining || "—");
  return fragments;
}

type LineFragment = {
  line: MaintenanceCustomerInvoiceLine;
  text: string;
  continuation: boolean;
};

function invoiceLineFragments(
  lines: readonly MaintenanceCustomerInvoiceLine[]
): LineFragment[] {
  return lines.flatMap(line =>
    lineTextFragments(line.deviceModel).map((text, index) => ({
      line,
      text,
      continuation: index > 0,
    }))
  );
}

/**
 * The units intentionally reserve space for long device names. Amounts appear only
 * on the initial row, so continuations cannot claim a second total or payment.
 */
function invoicePages(
  lines: readonly MaintenanceCustomerInvoiceLine[]
): LineFragment[][] {
  const fragments = invoiceLineFragments(lines);
  if (!fragments.length) return [[]];
  const pages: LineFragment[][] = [];
  let page: LineFragment[] = [];
  let units = 0;
  for (const fragment of fragments) {
    const nextUnits = Math.max(1, Math.ceil(fragment.text.length / 34));
    if (page.length > 0 && units + nextUnits > 14) {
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

function amountCard(label: string, amount: number | null): string {
  return `<div class="amount-card"><span>${escapeMaintenanceCustomerInvoiceHtml(label)}</span><b class="amount">${escapeMaintenanceCustomerInvoiceHtml(sourceAmount(amount))}</b></div>`;
}

function receiptHtml(data: MaintenanceCustomerAccountInvoiceOutput): string {
  if (!data.currentReceipt) return "";
  const receipt = data.currentReceipt;
  return `<section class="receipt"><b>الدفعة الحالية المرتبطة بالمرجع</b><span>رقم الإيصال: <bdi class="ltr">${escapeMaintenanceCustomerInvoiceHtml(receipt.receiptId)}</bdi></span><span>الطريقة: ${escapeMaintenanceCustomerInvoiceHtml(paymentMethodLabel(receipt.paymentMethod))}</span><span class="amount">${escapeMaintenanceCustomerInvoiceHtml(formatIqd(receipt.totalIqd))}</span></section>`;
}

function rowHtml(fragment: LineFragment, rowIndex: number): string {
  if (fragment.continuation) {
    return `<tr class="continuation"><td class="num ltr">—</td><td><b>تكملة اسم الجهاز</b><div>${escapeMaintenanceCustomerInvoiceHtml(fragment.text)}</div></td><td class="date">—</td><td>—</td><td class="amount">—</td><td class="amount">—</td><td class="amount">—</td></tr>`;
  }
  const line = fragment.line;
  return `<tr>
    <td class="num ltr">${rowIndex}</td>
    <td><b>${escapeMaintenanceCustomerInvoiceHtml(fragment.text)}</b><small class="ltr">${escapeMaintenanceCustomerInvoiceHtml(line.maintenanceId)}</small></td>
    <td class="date ltr">${escapeMaintenanceCustomerInvoiceHtml(formatBaghdadDate(line.receivedDate))}</td>
    <td>${escapeMaintenanceCustomerInvoiceHtml(statusLabel(line.status))}<small>${escapeMaintenanceCustomerInvoiceHtml(lineAmountState(line))}</small></td>
    <td class="amount">${escapeMaintenanceCustomerInvoiceHtml(sourceAmount(line.totalIqd, "—"))}</td>
    <td class="amount">${escapeMaintenanceCustomerInvoiceHtml(sourceAmount(line.paidIqd, "—"))}</td>
    <td class="amount">${escapeMaintenanceCustomerInvoiceHtml(sourceAmount(line.remainingIqd, "—"))}</td>
  </tr>`;
}

function pageHeader(
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings,
  logo: string | null,
  page: number,
  count: number
): string {
  const identity = logo
    ? `<img class="brand-logo" src="${escapeMaintenanceCustomerInvoiceHtml(logo)}" alt="شعار المتجر" />`
    : `<div class="brand-logo-fallback">${escapeMaintenanceCustomerInvoiceHtml(storeName(settings))}</div>`;
  return `<header class="brand-header">
    <div class="brand-lockup">${identity}<div><div class="store-name">${escapeMaintenanceCustomerInvoiceHtml(storeName(settings))}</div><div class="muted">كشف صيانة مجمع للقراءة فقط</div></div></div>
    <div class="document-meta"><strong>فاتورة صيانة مجمعة</strong><span>المرجع: <bdi class="ltr">${escapeMaintenanceCustomerInvoiceHtml(data.reference)}</bdi></span><span>الصفحة: <bdi class="ltr">${page} / ${count}</bdi></span></div>
  </header>`;
}

function pageFooter(
  data: MaintenanceCustomerAccountInvoiceOutput,
  page: number,
  count: number
): string {
  return `<footer class="page-footer"><span>صدر في <bdi class="ltr">${escapeMaintenanceCustomerInvoiceHtml(formatBaghdadDateTime(data.issuedAt))}</bdi> بتوقيت بغداد</span><span>صفحة <bdi class="ltr">${page}</bdi> من <bdi class="ltr">${count}</bdi></span></footer>`;
}

function totalsHtml(totals: MaintenanceCustomerAccountTotals): string {
  return `<section class="totals" aria-label="إجماليات المصدر">
    ${amountCard("المبلغ الإجمالي", totals.serviceTotalIqd)}
    ${amountCard("المدفوع", totals.statementPaidIqd)}
    ${amountCard("المتبقي", totals.statementRemainingIqd)}
  </section>`;
}

function firstPageInfo(data: MaintenanceCustomerAccountInvoiceOutput): string {
  return `<section class="info-grid">
    <div><span>الزبون</span><b>${escapeMaintenanceCustomerInvoiceHtml(data.customerName)}</b>${data.customerPhone ? `<small class="ltr">${escapeMaintenanceCustomerInvoiceHtml(data.customerPhone)}</small>` : "<small>الهاتف غير متاح</small>"}</div>
    <div><span>المرجع القابل للتتبع</span><bdi class="ltr">${escapeMaintenanceCustomerInvoiceHtml(data.reference)}</bdi><small>العملة: IQD</small></div>
  </section>
  ${totalsHtml(data.totals)}
  ${receiptHtml(data)}
  <div class="source-note">هذا كشف موحد مبني على بيانات الخادم ولا ينشئ فاتورة ضريبية أو إيراداً أو ديناً أو حركة دفع جديدة.</div>
  ${data.review.required ? `<div class="review-note">${escapeMaintenanceCustomerInvoiceHtml(reviewText(data.review.required, data.review.reasons))}</div>` : ""}`;
}

/**
 * Build a self-contained, escaped A4 document. `logoDataUri` accepts only a prepared
 * raster data URI, so a raw external logo URL can never enter the financial iframe.
 */
export function buildMaintenanceCustomerInvoiceHtml(
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings,
  logoDataUri: string | null = null
): string {
  assertCompleteInvoiceOutput(data);
  const logo = safeLogoDataUri(logoDataUri);
  const pages = invoicePages(data.lines);
  const sections = pages
    .map((pageLines, index) => {
      const pageNumber = index + 1;
      const rows = pageLines.length
        ? pageLines
            .map((fragment, rowIndex) =>
              rowHtml(
                fragment,
                data.lines.findIndex(
                  line => line.maintenanceId === fragment.line.maintenanceId
                ) + 1
              )
            )
            .join("")
        : `<tr><td colspan="7" class="empty">لا توجد أجهزة ضمن كشف الخادم.</td></tr>`;
      return `<section class="page">
      ${pageHeader(data, settings, logo, pageNumber, pages.length)}
      ${pageNumber === 1 ? firstPageInfo(data) : ""}
      <div class="table-heading">الأجهزة ومبالغها المسندة من المصدر</div>
      <table><thead><tr><th>#</th><th>الجهاز</th><th>الاستلام</th><th>الحالة</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th></tr></thead><tbody>${rows}</tbody></table>
      ${pageFooter(data, pageNumber, pages.length)}
    </section>`;
    })
    .join("");

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'; base-uri 'none'; form-action 'none'"/><title>فاتورة صيانة مجمعة — ${escapeMaintenanceCustomerInvoiceHtml(data.reference)}</title><style>
    @font-face{font-family:Cairo;src:url(data:font/truetype;base64,${CAIRO_FONT_BASE64}) format('truetype');font-weight:400 800;font-style:normal;font-display:block}
    *{box-sizing:border-box}html,body{margin:0;background:#ece7df;color:#111;font-family:Cairo,Tahoma,Arial,sans-serif;direction:rtl}.page{width:794px;height:1123px;padding:32px 37px 59px;background:#fff;position:relative;overflow:hidden;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}.brand-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #112b4f;padding-bottom:10px}.brand-lockup{display:flex;align-items:center;gap:11px;min-width:0}.brand-logo{width:100px;height:46px;object-fit:contain;object-position:right center}.brand-logo-fallback{width:100px;min-height:40px;display:flex;align-items:center;font-size:15px;font-weight:800;overflow-wrap:anywhere}.store-name{font-size:20px;font-weight:800;line-height:1.25;overflow-wrap:anywhere}.muted{font-size:12px;color:#5d6875}.document-meta{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;color:#374151;font-size:12px}.document-meta strong{font-size:18px;color:#112b4f}.ltr,.amount,.num,.date{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}.info-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 8px}.info-grid>div{min-height:68px;padding:8px 10px;border:1px solid #d6dbe2;background:#fff}.info-grid span,.amount-card span{display:block;color:#55606d;font-size:12px}.info-grid b{display:block;font-size:15px;overflow-wrap:anywhere}.info-grid small{display:block;color:#55606d;font-size:12px}.totals{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:8px 0}.amount-card{border:1px solid #ccd3dc;background:#fff;padding:7px;min-height:61px}.amount-card b{display:block;margin-top:4px;font-size:14px}.receipt{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;border:1px solid #cbd5e1;background:#f8fafc;padding:8px 10px;font-size:13px}.receipt .amount{margin-inline-start:auto;font-size:15px;font-weight:800}.source-note,.review-note{margin-top:8px;padding:7px 9px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;line-height:1.55}.review-note{border-right:3px solid #6b7280;background:#fafafa}.table-heading{margin-top:10px;padding:7px 9px;background:#112b4f;color:#fff;font-size:14px;font-weight:800}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;line-height:1.42}th{background:#233f63;color:#fff;padding:6px 4px;border:1px solid #314865;text-align:right;font-size:11px}td{padding:6px 4px;border:1px solid #d7dce3;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}tbody tr:nth-child(even) td{background:#fafafa}th:nth-child(1){width:4%}th:nth-child(2){width:28%}th:nth-child(3){width:11%}th:nth-child(4){width:19%}th:nth-child(5),th:nth-child(6),th:nth-child(7){width:12.66%}.amount{white-space:nowrap;text-align:left;color:#111!important;font-weight:700}span.amount,b.amount{display:inline-block}td.amount{display:table-cell}.date,.num{white-space:nowrap;font-size:11px}td small{display:block;margin-top:3px;color:#596573;font-size:10px}.continuation td{background:#f5f6f8!important;color:#374151}.empty{text-align:center;padding:20px!important;color:#4b5563}.page-footer{position:absolute;left:37px;right:37px;bottom:17px;display:flex;justify-content:space-between;gap:10px;border-top:1px solid #d6dbe2;padding-top:6px;color:#596573;font-size:10px}.page-footer span{overflow-wrap:anywhere}@page{size:A4 portrait;margin:0}@media print{html,body{background:#fff}.page{margin:0;box-shadow:none}}
  </style></head><body>${sections}</body></html>`;
}

type NativePdf = import("jspdf").jsPDF;

const PDF_INK = [17, 17, 17] as const;
const PDF_NAVY = [17, 43, 79] as const;
const PDF_SLATE = [75, 85, 99] as const;
const PDF_BORDER = [203, 213, 225] as const;
const PDF_MARGIN = 14;
const PDF_FONT = "Cairo";
const PDF_FONT_FILE = "Cairo-Bold.ttf";

/**
 * Cairo's compact embedded subset omits a few isolated Arabic presentation forms.
 * This is the existing native-HR safeguard applied after jsPDF's single Arabic pass;
 * it does not reverse or otherwise reshape the logical source text.
 */
const CAIRO_MISSING_ARABIC_PRESENTATION_FORMS: Readonly<
  Record<string, string>
> = {
  "\uFE80": "\u0621",
  "\uFE81": "\u0622",
  "\uFE83": "\u0623",
  "\uFE85": "\u0624",
  "\uFE87": "\u0625",
  "\uFE89": "\u0626",
  "\uFE8D": "\u0627",
  "\uFE8F": "\u0628",
  "\uFE93": "\u0629",
  "\uFE95": "\u062A",
  "\uFE99": "\u062B",
  "\uFE9D": "\u062C",
  "\uFEA1": "\u062D",
  "\uFEA5": "\u062E",
  "\uFEA9": "\u062F",
  "\uFEAB": "\u0630",
  "\uFEAD": "\u0631",
  "\uFEAF": "\u0632",
  "\uFEB1": "\u0633",
  "\uFEB5": "\u0634",
  "\uFEB9": "\u0635",
  "\uFEBD": "\u0636",
  "\uFEC1": "\u0637",
  "\uFEC5": "\u0638",
  "\uFEC9": "\u0639",
  "\uFECD": "\u063A",
  "\uFED1": "\u0641",
  "\uFED5": "\u0642",
  "\uFED9": "\u0643",
  "\uFEDD": "\u0644",
  "\uFEE1": "\u0645",
  "\uFEE5": "\u0646",
  "\uFEE9": "\u0647",
  "\uFEED": "\u0648",
  "\uFEEF": "\u0649",
  "\uFEF1": "\u064A",
};

function repairCairoArabicPresentationForms(value: string): string {
  return value.replace(
    /[\uFE80\uFE81\uFE83\uFE85\uFE87\uFE89\uFE8D\uFE8F\uFE93\uFE95\uFE99\uFE9D\uFEA1\uFEA5\uFEA9\uFEAB\uFEAD\uFEAF\uFEB1\uFEB5\uFEB9\uFEBD\uFEC1\uFEC5\uFEC9\uFECD\uFED1\uFED5\uFED9\uFEDD\uFEE1\uFEE5\uFEE9\uFEED\uFEEF\uFEF1]/g,
    character => CAIRO_MISSING_ARABIC_PRESENTATION_FORMS[character] ?? character
  );
}

function repairArabicPayload(value: unknown): unknown {
  if (typeof value === "string")
    return repairCairoArabicPresentationForms(value);
  if (Array.isArray(value)) return value.map(repairArabicPayload);
  return value;
}

function installCairoArabicFallback(document: NativePdf): void {
  const events = (
    document.internal as unknown as {
      events?: {
        subscribe?: (
          topic: string,
          listener: (payload: { text?: unknown }) => void
        ) => string;
      };
    }
  ).events;
  events?.subscribe?.("preProcessText", payload => {
    payload.text = repairArabicPayload(payload.text);
  });
}

function installNativeCairo(document: NativePdf): void {
  document.addFileToVFS(PDF_FONT_FILE, CAIRO_FONT_BASE64);
  document.addFont(PDF_FONT_FILE, PDF_FONT, "bold", undefined, "Identity-H");
  document.setFont(PDF_FONT, "bold");
  document.setR2L(false);
  installCairoArabicFallback(document);
}

function setNativeFont(
  document: NativePdf,
  size: number,
  color: readonly number[] = PDF_INK
): void {
  document.setFont(PDF_FONT, "bold");
  document.setFontSize(size);
  document.setTextColor(color[0], color[1], color[2]);
  document.setR2L(false);
}

function nativeRtl(
  document: NativePdf,
  text: string,
  right: number,
  y: number,
  size = 10,
  color: readonly number[] = PDF_INK
): void {
  setNativeFont(document, size, color);
  const display = repairCairoArabicPresentationForms(
    document.processArabic(text)
  );
  const width =
    (document
      .getCharWidthsArray(display)
      .reduce((sum, unitWidth) => sum + unitWidth, 0) *
      document.getFontSize()) /
    document.internal.scaleFactor;
  document.text(text, right - width, y, {
    align: "left",
    baseline: "alphabetic",
  });
}

function nativeLtr(
  document: NativePdf,
  text: string,
  x: number,
  y: number,
  size = 9.5,
  color: readonly number[] = PDF_INK,
  align: "left" | "right" = "left"
): void {
  setNativeFont(document, size, color);
  document.text(text, x, y, { align, baseline: "alphabetic" });
}

function nativePageSize(document: NativePdf): {
  width: number;
  height: number;
} {
  return {
    width: document.internal.pageSize.getWidth(),
    height: document.internal.pageSize.getHeight(),
  };
}

function nativeLogo(document: NativePdf, logo: string | null): void {
  if (!logo) return;
  try {
    const properties = document.getImageProperties(logo);
    if (
      !Number.isFinite(properties.width) ||
      !Number.isFinite(properties.height) ||
      properties.width <= 0 ||
      properties.height <= 0
    )
      return;
    const scale = Math.min(22 / properties.width, 11 / properties.height);
    const width = properties.width * scale;
    const height = properties.height * scale;
    document.addImage(
      logo,
      PDF_MARGIN + (22 - width) / 2,
      11 + (11 - height) / 2,
      width,
      height,
      undefined,
      "FAST"
    );
  } catch {
    // A logo failure is non-financial and never prevents a complete source statement.
  }
}

function nativeHeader(
  document: NativePdf,
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings,
  logo: string | null,
  page: number
): number {
  const { width } = nativePageSize(document);
  nativeLogo(document, logo);
  nativeRtl(
    document,
    storeName(settings),
    width - PDF_MARGIN,
    17,
    12,
    PDF_NAVY
  );
  nativeRtl(
    document,
    "فاتورة صيانة مجمعة — كشف للقراءة فقط",
    width - PDF_MARGIN,
    23,
    9.5,
    PDF_SLATE
  );
  nativeRtl(
    document,
    `المرجع: ${data.reference} | الصفحة ${page}`,
    width - PDF_MARGIN,
    28.5,
    8.5,
    PDF_SLATE
  );
  document.setDrawColor(...PDF_NAVY);
  document.setLineWidth(0.65);
  document.line(PDF_MARGIN, 32, width - PDF_MARGIN, 32);
  return 40;
}

function nativeFooter(
  document: NativePdf,
  data: MaintenanceCustomerAccountInvoiceOutput,
  page: number,
  total: number
): void {
  const { width, height } = nativePageSize(document);
  document.setDrawColor(...PDF_BORDER);
  document.setLineWidth(0.25);
  document.line(PDF_MARGIN, height - 13, width - PDF_MARGIN, height - 13);
  nativeRtl(
    document,
    `صدر ${formatBaghdadDateTime(data.issuedAt)} بتوقيت بغداد`,
    width - PDF_MARGIN,
    height - 8,
    7.8,
    PDF_SLATE
  );
  nativeLtr(
    document,
    `${page} / ${total}`,
    PDF_MARGIN,
    height - 8,
    7.8,
    PDF_SLATE
  );
}

function nativeValue(value: number | null): string {
  return value === null ? "غير مؤكد" : formatIqd(value);
}

function nativePdfFilename(
  data: MaintenanceCustomerAccountInvoiceOutput
): string {
  const reference =
    data.reference.replaceAll(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) ||
    "statement";
  return `Maintenance-Customer-Statement-${reference}.pdf`;
}

/** Create a native, searchable A4 document without any canvas capture. */
async function buildNativeInvoicePdf(
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings,
  logo: string | null
): Promise<NativePdf> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const document = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  });
  installNativeCairo(document);
  document.setProperties({
    title: `Maintenance customer statement ${data.reference}`,
    subject: "Read-only maintenance customer statement",
    author: storeName(settings),
    keywords: "maintenance, customer, statement",
  });

  const start = (page: number): number => {
    const y = nativeHeader(document, data, settings, logo, page);
    const { width } = nativePageSize(document);
    if (page === 1) {
      nativeRtl(
        document,
        `الزبون: ${data.customerName}`,
        width - PDF_MARGIN,
        y,
        10.2
      );
      nativeRtl(
        document,
        `الهاتف: ${data.customerPhone || "غير متاح"}`,
        width - PDF_MARGIN,
        y + 5.5,
        9.2,
        PDF_SLATE
      );
      nativeRtl(
        document,
        `المبلغ الإجمالي: ${nativeValue(data.totals.serviceTotalIqd)}`,
        100,
        y,
        9,
        PDF_INK
      );
      nativeRtl(
        document,
        `المدفوع: ${nativeValue(data.totals.statementPaidIqd)}`,
        100,
        y + 5.5,
        9,
        PDF_INK
      );
      nativeRtl(
        document,
        `المتبقي: ${nativeValue(data.totals.statementRemainingIqd)}`,
        100,
        y + 11,
        9,
        PDF_INK
      );
      if (data.currentReceipt)
        nativeRtl(
          document,
          `الدفعة الحالية: ${formatIqd(data.currentReceipt.totalIqd)} | ${data.currentReceipt.receiptId}`,
          width - PDF_MARGIN,
          y + 19,
          8,
          PDF_INK
        );
      return y + (data.currentReceipt ? 27 : 20);
    }
    return y;
  };

  const rows = data.lines.map((line, index) => [
    nativeValue(line.remainingIqd),
    nativeValue(line.paidIqd),
    nativeValue(line.totalIqd),
    `${statusLabel(line.status)}${line.amountState === "group_aggregate_only" ? " — رصيد مجموعة" : line.amountState === "needs_review" ? " — يحتاج مراجعة" : ""}`,
    formatBaghdadDate(line.receivedDate),
    line.deviceModel,
    String(index + 1),
  ]);
  const initialY = start(1);
  (
    autoTable as unknown as (
      doc: NativePdf,
      options: Record<string, unknown>
    ) => void
  )(document, {
    startY: initialY,
    margin: { top: 40, right: PDF_MARGIN, bottom: 22, left: PDF_MARGIN },
    head: [
      ["المتبقي", "المدفوع", "الإجمالي", "الحالة", "الاستلام", "الجهاز", "#"],
    ],
    body: rows.length
      ? rows
      : [["", "لا توجد أجهزة ضمن كشف الخادم.", "", "", "", "", ""]],
    theme: "grid",
    showHead: "everyPage",
    pageBreak: "auto",
    rowPageBreak: "avoid",
    styles: {
      font: PDF_FONT,
      fontStyle: "bold",
      fontSize: 9.5,
      textColor: PDF_INK,
      lineColor: PDF_BORDER,
      lineWidth: 0.2,
      cellPadding: 1.5,
      valign: "middle",
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: PDF_NAVY,
      textColor: [255, 255, 255],
      font: PDF_FONT,
      fontStyle: "bold",
      halign: "right",
    },
    alternateRowStyles: { fillColor: [250, 250, 250] },
    columnStyles: {
      0: { cellWidth: 24, halign: "right" },
      1: { cellWidth: 24, halign: "right" },
      2: { cellWidth: 24, halign: "right" },
      3: { cellWidth: 31, halign: "right" },
      4: { cellWidth: 22, halign: "center" },
      5: { cellWidth: 45, halign: "right" },
      6: { cellWidth: 8, halign: "center" },
    },
    willDrawPage: (hook: { pageNumber: number }) => {
      if (hook.pageNumber > 1) start(hook.pageNumber);
    },
  });

  const pages = document.getNumberOfPages();
  if (!pages) fail("MAINTENANCE_CUSTOMER_INVOICE_RENDER_EMPTY");
  for (let page = 1; page <= pages; page += 1) {
    document.setPage(page);
    nativeFooter(document, data, page, pages);
  }
  return document;
}

/** Download a real native PDF; no external image URL or canvas is introduced. */
export async function exportMaintenanceCustomerInvoicePdf(
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings
): Promise<void> {
  requireBrowser();
  assertCompleteInvoiceOutput(data);
  const logo = await prepareFinancialStatementLogo(settings.logoUrl);
  const document = await buildNativeInvoicePdf(
    data,
    settings,
    safeLogoDataUri(logo)
  );
  await document.save(nativePdfFilename(data));
}

async function waitForPrintAssets(doc: Document): Promise<void> {
  const images = Array.from(doc.images);
  await Promise.all(
    images.map(async image => {
      try {
        if (!image.complete) {
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(
              () => reject(new Error("image timeout")),
              8_000
            );
            image.addEventListener(
              "load",
              () => {
                window.clearTimeout(timeout);
                resolve();
              },
              { once: true }
            );
            image.addEventListener(
              "error",
              () => {
                window.clearTimeout(timeout);
                reject(new Error("image failed"));
              },
              { once: true }
            );
          });
        }
        if (!image.naturalWidth) throw new Error("empty image");
        if (typeof image.decode === "function") await image.decode();
      } catch {
        const fallback = doc.createElement("div");
        fallback.className = "brand-logo-fallback";
        fallback.textContent = "الشعار غير متاح";
        image.replaceWith(fallback);
      }
    })
  );
  await doc.fonts?.ready;
}

/**
 * Print from a same-origin about:blank iframe. Assets are fully ready before printing
 * and the frame is removed after the browser completes (or after a bounded fallback).
 */
export async function printMaintenanceCustomerInvoice(
  data: MaintenanceCustomerAccountInvoiceOutput,
  settings: BusinessSettings
): Promise<void> {
  requireBrowser();
  assertCompleteInvoiceOutput(data);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText =
    "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;";
  document.body.appendChild(iframe);
  let cleanupTimer: number | undefined;
  const cleanup = () => {
    if (cleanupTimer !== undefined) window.clearTimeout(cleanupTimer);
    iframe.remove();
  };
  try {
    const [logo] = await Promise.all([
      prepareFinancialStatementLogo(settings.logoUrl),
    ]);
    const frameDocument = iframe.contentDocument;
    const frameWindow = iframe.contentWindow;
    if (!frameDocument || !frameWindow)
      fail("MAINTENANCE_CUSTOMER_INVOICE_PRINT_UNAVAILABLE");
    frameDocument.open();
    frameDocument.write(
      buildMaintenanceCustomerInvoiceHtml(data, settings, safeLogoDataUri(logo))
    );
    frameDocument.close();
    await waitForPrintAssets(frameDocument);
    frameWindow.addEventListener("afterprint", cleanup, { once: true });
    frameWindow.focus();
    frameWindow.print();
    cleanupTimer = window.setTimeout(cleanup, 60_000);
  } catch (error) {
    cleanup();
    throw error;
  }
}
