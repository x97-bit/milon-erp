import { isCanonicalBusinessDate } from "@shared/businessDate";
import type { inferRouterOutputs } from "@trpc/server";
import type { deliveryRouter } from "../../../../server/deliveryRouter";
import { formatReportMoney, reportLabels, type Money, type ReportData } from "./reportModel";
import { words, type Lang } from "./words";

export type CarrierStatement = inferRouterOutputs<typeof deliveryRouter>["statement"];
export const CARRIER_STATEMENT_PAGE_SIZE = 200;
interface CarrierStatementInput {
  card: DeliveryStatementInput["card"];
  statement: CarrierStatement;
  lang: Lang;
  period: string;
  dateFrom?: string;
  dateTo?: string;
  multipleReads?: boolean;
}

/** These fields must remain stable between independently read pages. No snapshot
 * token exists on the endpoint, so matching totals are not a snapshot guarantee. */
export function carrierStatementSignature(value: CarrierStatement): string {
  return JSON.stringify([value.companyId, value.companyName, value.total, value.limit,
    value.complete, value.referenceFeePolicy,
    value.totals.slice().sort((a, b) => a.currency.localeCompare(b.currency))]);
}

export function validCarrierStatement(value: CarrierStatement, companyId: string, page: number,
  dateFrom?: string, dateTo?: string): boolean {
  if (!value || value.companyId !== companyId || typeof value.companyName !== "string" ||
    !value.companyName.trim() || value.page !== page || value.limit !== CARRIER_STATEMENT_PAGE_SIZE ||
    !Number.isSafeInteger(value.total) || value.total < 0 || typeof value.complete !== "boolean" ||
    value.referenceFeePolicy !== "legacy_reference_only" || !Array.isArray(value.items) || !Array.isArray(value.totals)) return false;
  const offset = (page - 1) * value.limit;
  if (offset > value.total || value.items.length !== Math.min(value.limit, value.total - offset) ||
    value.hasMore !== (offset + value.items.length < value.total)) return false;
  const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  const nullable = (n: unknown) => n === null || finite(n);
  if (value.totals.length !== 2 || new Set(value.totals.map(t => t.currency)).size !== 2 ||
    value.totals.some(t => !["IQD", "USD"].includes(t.currency) || !nullable(t.opening) ||
      !nullable(t.movement) || !nullable(t.closing) || !nullable(t.current) || !nullable(t.reconciliationDifference) ||
      !Number.isSafeInteger(t.total) || t.total < 0 || typeof t.complete !== "boolean" ||
      (t.complete && (!finite(t.opening) || !finite(t.movement) || !finite(t.closing) || !finite(t.current) || t.reconciliationDifference !== 0))) ||
    value.totals.reduce((n, t) => n + t.total, 0) !== value.total ||
    value.complete !== value.totals.every(t => t.complete)) return false;
  const seen = new Set<string>();
  return value.items.every((row, index) => {
    const previous = value.items[index - 1];
    const valid = typeof row.eventKey === "string" && row.eventKey.startsWith("delivery:") &&
      !row.eventKey.startsWith("delivery:fee:") && !row.eventKey.startsWith("delivery:balance:") &&
      row.eventKey.endsWith(`:${row.currency}`) && !seen.has(row.eventKey) &&
      typeof row.sourceId === "string" && !!row.sourceId && typeof row.reference === "string" &&
      typeof row.type === "string" && ["IQD", "USD"].includes(row.currency) &&
      (row.date === null || isCanonicalBusinessDate(row.date)) &&
      (!dateFrom || (row.date !== null && row.date >= dateFrom)) &&
      (!dateTo || (row.date !== null && row.date <= dateTo)) &&
      nullable(row.amount) && nullable(row.balance) && nullable(row.paid) &&
      typeof row.incomplete === "boolean" && (!value.complete || (!row.incomplete && row.amount !== null && row.date !== null && row.balance !== null)) &&
      (!previous || (previous.date ?? "") < (row.date ?? "") ||
        (previous.date === row.date && previous.eventKey < row.eventKey));
    seen.add(row.eventKey);
    return valid;
  });
}

export const DELIVERY_STATEMENT_LIMIT = 2000;
export interface DeliveryStatementTransaction {
  id: string;
  deliveryCompanyId: string;
  transactionType: string;
  transactionDate: string;
  amountDinar?: number | string | null;
  amountUSD?: number | string | null;
  deliveryFee?: number | string | null;
  reference?: string | null;
  saleId?: string | null;
  notes?: string | null;
}
interface DeliveryStatementInput {
  card: { id: string; name: string; code: string; iqd: number | null; usd: number | null };
  transactions: readonly DeliveryStatementTransaction[];
  lang: Lang;
  period: string;
  dateFrom?: string;
  dateTo?: string;
}
const kinds = ["sale", "return", "void", "adjustment", "settlement"] as const;
type Kind = typeof kinds[number];
function sourceAmount(value: number | string | null | undefined): number {
  // Missing/blank data is not a zero. Currency conversion is never performed.
  if (value == null || (typeof value === "string" && !/^-?\d+(?:\.\d+)?$/.test(value.trim()))) return NaN;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : NaN;
}

/** Read-only projection of deliveryTransactions, not an authoritative ledger reconciliation.
 * salesRouter/returnsRouter add signed sale/return/void/adjustment amounts;
 * deliveryRouter subtracts signed settlements. voidSettlement writes ONLY to
 * financialReversals, which listTransactions does not return. Never synthesize it.
 */
export function buildDeliveryStatement(input: DeliveryStatementInput): ReportData {
  return buildLegacyDeliveryStatement(input);
}

/** Endpoint amounts already carry the financial sign, including reversals and
 * approved fee adjustments. Never invert them again or add legacy fee fields. */
export function buildCarrierStatement(input: CarrierStatementInput): ReportData {
  const { card, statement: a, lang, period, multipleReads } = input;
  if (a.companyId !== card.id) throw new Error("Delivery statement identity mismatch");
  const t = words(lang), labels = reportLabels(lang);
  const money = (n: number | null, c: Money) => formatReportMoney(n, c, lang);
  const remaining = a.items.length < a.total;
  const data: ReportData = {
    title: t("كشف التوصيل", "Delivery statement", "کەشفی گەیاندن"),
    identity: [a.companyName, card.code, a.companyId].filter(Boolean).join(" · "), period,
    status: !a.complete || remaining ? "incomplete" : multipleReads ? "unchecked" : "matched",
    balanceScope: "period-and-current", rows: [], summary: [], warnings: [],
    notes: [
      t("المصدر: delivery.statement. الأرصدة ومجاميع الفترة مورّدة من المصدر لكل النتائج، وليست محسوبة من الصفوف المحمّلة أو رصيد الدليل القديم. الموجب لنا والسالب للشركة.", "Source: delivery.statement. Balances and period totals cover all results and are supplied by the source, not calculated from loaded rows or the old directory balance. Positive is owed to the store; negative to the company.", "سەرچاوە: delivery.statement. باڵانس و کۆی ماوە بۆ هەموو ئەنجامەکان لە سەرچاوەن، نە لە ڕیزە بارکراوەکان یان ڕێبەری کۆن. ئەرێنی بۆ فرۆشگا و نەرێنی بۆ کۆمپانیایە."),
      t("إشارات البيع والمرتجع والإلغاء والتعديل والتسوية وعكسها كما وردت. الاستقطاع المعتمد وعكسه داخل التعديلات مرة واحدة؛ لا يُعاد احتساب العكس من الفاتورة أو الرصيد.", "Sales, returns, voids, adjustments, settlements and reversals retain the supplied sign. Approved fee deductions and their reversals are already included once in adjustments; no reversal is inferred from an invoice or balance.", "نیشانەی فرۆشتن، گەڕاندنەوە، هەڵوەشاندنەوە، ڕێکخستن و یەکلاییکردنەوە وەک سەرچاوەن. کرێی پەسەندکراو و هەڵوەشاندنەوەکەی تەنیا جارێک لە ڕێکخستنەکانن؛ لە پسوڵە یان باڵانس دانانرێن."),
      t("أجرة deliveryFee التاريخية مرجعية فقط؛ هذا المصدر لا يورد تفاصيلها ولا يحوّلها إلى مصروف أو استقطاع. لا يُخمن مبلغ أو تخصيص لشحنة تاريخية.", "Historical deliveryFee is reference only; this source does not supply its details or turn it into an expense or deduction. No amount or historical shipment allocation is guessed.", "کرێی مێژوویی deliveryFee تەنیا سەرچاوەیە؛ ئەم سەرچاوەیە وردەکارییەکانی نادات و ناکاتە خەرجی یان لێبڕین. بڕ یان دابەشکردنی مێژوویی دانانرێت."),
      t("التصدير يشمل الصفوف المحمّلة فقط، بينما الملخص يشمل كامل الفترة. حمّل الصفحات الباقية لتصدير جميع الحركات. الصفحات قراءات مستقلة وليست لقطة واحدة؛ يتوقف العرض عند تغيّر المجاميع أو تكرار هوية حركة.", "Exports include loaded rows only; the summary covers the full period. Load remaining pages to export all movements. Pages are independent reads, not one snapshot; changed totals or duplicate event identities stop the report.", "هەناردە تەنیا ڕیزە بارکراوەکانە؛ پوختە بۆ هەموو ماوەکەیە. لاپەڕەکانی ماوە بار بکە بۆ هەناردەی هەموو جووڵەکان. لاپەڕەکان خوێندنەوەی سەربەخۆن، نە یەک وێنە؛ گۆڕانی کۆ یان ناسنامەی دووبارە ڕاپۆرت ڕادەگرێت."),
    ],
  };
  if (remaining) data.warnings.push(t(
    `حركات محمّلة: ${a.items.length}/${a.total}. الصفوف والتصدير غير مكتملين؛ المجاميع لكامل الفترة.`,
    `Loaded movements: ${a.items.length}/${a.total}. Rows and exports are incomplete; totals cover the full period.`,
    `جووڵە بارکراوەکان: ${a.items.length}/${a.total}. ڕیز و هەناردە ناتەواون؛ کۆ بۆ هەموو ماوەکەیە.`));
  if (!a.complete) data.warnings.push(t("أدلة الكشف غير مكتملة أو لا تطابق الرصيد الحالي. رصيد أول الفترة وإقفالها غير مؤكّدين؛ لا يُخترع مبلغ لتسوية الفرق.", "Statement evidence is incomplete or does not reconcile to the current balance. Opening and closing are unconfirmed; no balancing amount is invented.", "بەڵگەی کەشف ناتەواوە یان لەگەڵ باڵانسی ئێستا ناگونجێت. سەرەتا و کۆتایی پشتڕاست نەکراون؛ بڕی هاوسەنگکردن دانانرێت."));
  if (multipleReads) data.warnings.push(t("جُمعت الصفحات بقراءات مستقلة؛ لم تُثبت لقطة موحدة حتى مع ثبات المجاميع.", "Pages were combined from independent reads; a single snapshot is unverified even when totals match.", "لاپەڕەکان لە خوێندنەوەی سەربەخۆ کۆکراونەتەوە؛ یەک وێنە پشتڕاست نییە هەرچەندە کۆکان یەکسان بن."));
  for (const total of a.totals) {
    const c = total.currency as Money;
    for (const [label, n] of [
      [t("أول الفترة", "Opening", "سەرەتا"), total.complete ? total.opening : null],
      [t("صافي حركة الفترة", "Period movement", "جووڵەی ماوە"), total.movement],
      [labels.periodClosing, total.complete ? total.closing : null],
      [labels.currentBalance, total.current],
      [t("فرق المطابقة", "Reconciliation difference", "جیاوازی هاوتایی"), total.reconciliationDifference],
    ] as const) data.summary.push({ label: `${label} · ${c}`, value: money(n, c) });
  }
  const types: Record<string, string> = {
    sale: t("بيع توصيل", "Delivery sale", "فرۆشتنی گەیاندن"),
    return: t("مرتجع توصيل", "Delivery return", "گەڕاندنەوەی گەیاندن"),
    void: t("إلغاء بيع توصيل", "Delivery sale void", "هەڵوەشاندنەوەی فرۆشتنی گەیاندن"),
    adjustment: t("تعديل توصيل / أجرة معتمدة", "Delivery adjustment / approved fee", "ڕێکخستن / کرێی پەسەندکراو"),
    settlement: t("تسوية توصيل", "Delivery settlement", "یەکلاییکردنەوەی گەیاندن"),
    delivery_settlement_reversal: t("عكس تسوية توصيل", "Delivery settlement reversal", "هەڵوەشاندنەوەی یەکلاییکردنەوەی گەیاندن"),
  };
  for (const row of a.items) {
    if (row.incomplete || row.amount === null || row.date === null) {
      data.status = "incomplete";
      data.warnings.push(`${t("دليل حركة غير مكتمل؛ لم يُستبدل المجهول بصفر", "Incomplete event evidence; unknown is not replaced with zero", "بەڵگەی جووڵە ناتەواوە؛ نەزانراو بە سفر ناگۆڕدرێت")}: ${row.eventKey}`);
    }
    data.rows.push({ date: row.date ?? "", type: types[row.type] ?? row.type,
      description: [row.method, row.reversalOf ? `${t("عكس", "Reversal of", "هەڵوەشاندنەوەی")}: ${row.reversalOf}` : null].filter(Boolean).join(" · "),
      reference: [...new Set([row.reference, row.sourceId, row.eventKey].filter(Boolean))].join(" · "),
      currency: row.currency as Money, amount: row.amount ?? NaN,
      balance: a.totals.find(total => total.currency === row.currency)?.complete ? row.balance : null });
  }
  return data;
}

function buildLegacyDeliveryStatement(input: DeliveryStatementInput): ReportData {
  const { card, transactions, lang, period, dateFrom, dateTo } = input;
  if (transactions.some(row => row.deliveryCompanyId !== card.id)) throw new Error("Delivery statement identity mismatch");
  const t = words(lang), money = (value: number, currency: Money) => formatReportMoney(value, currency, lang);
  const labels: Record<Kind, string> = {
    sale: t("بيع توصيل", "Delivery sale", "فرۆشتنی گەیاندن"),
    return: t("مرتجع توصيل", "Delivery return", "گەڕاندنەوەی گەیاندن"),
    void: t("إلغاء بيع توصيل", "Delivery sale void", "هەڵوەشاندنەوەی فرۆشتنی گەیاندن"),
    adjustment: t("تعديل توصيل", "Delivery adjustment", "ڕێکخستنی گەیاندن"),
    settlement: t("تسوية توصيل", "Delivery settlement", "یەکلاییکردنەوەی گەیاندن"),
  };
  const data: ReportData = {
    title: t("كشف التوصيل", "Delivery statement", "کەشفی گەیاندن"),
    identity: [card.name, card.code].filter(Boolean).join(" · "), period,
    status: "incomplete", rows: [], summary: [],
    warnings: [t(
      "عكس التسويات محفوظ في مصدر مستقل لا تورّده قائمة الحركات. لا يمكن تأكيد اكتمال الفترة أو مطابقة الرصيد؛ لم يُخترع مبلغ عكس.",
      "Settlement reversals are stored separately and are not supplied by the transaction list. Period completeness and balance reconciliation cannot be confirmed; no reversal amount is invented.",
      "هەڵوەشاندنەوەی یەکلاییکردنەوە لە سەرچاوەی جیاوازە و لیستی جووڵەکان دابینی ناکات. تەواوی ماوە و هاوتایی باڵانس پشتڕاست ناکرێتەوە؛ بڕی هەڵوەشاندنەوە دانەنراوە.",
    )],
    notes: [
      t("المصدر: حركات شركة التوصيل المورّدة فقط. البيع والمرتجع والإلغاء والتعديل بإشارة المصدر؛ التسوية بعكس إشارة المصدر. لا يعاد عكس الفاتورة أو جمع مراجعها مرة ثانية.", "Source: supplied company transactions only. Sales, returns, voids and adjustments retain their source sign; settlements invert it. Invoices and their references are not reversed or counted again.", "سەرچاوە: تەنیا جووڵە دابینکراوەکانی کۆمپانیا. فرۆشتن، گەڕاندنەوە، هەڵوەشاندنەوە و ڕێکخستن نیشانەی سەرچاوە دەپارێزن؛ یەکلاییکردنەوە پێچەوانەیە. پسوڵە و سەرچاوەکان دووبارە حیساب ناکرێن."),
      t("صافي الحركات المتاحة ليس المتبقي أو رصيد إقفال الفترة. رصيد الدليل مورّد لكل الفترات من قراءة مستقلة؛ الموجب لنا والسالب للشركة، ولا يُضاف إلى مجموع الحركات.", "Net available movements is not the outstanding or period closing balance. The directory balance is an independently read all-time supplied value: positive is owed to the store, negative to the company; it is not added to movement totals.", "کۆی جووڵە بەردەستەکان باڵانسی ماوە یان کۆتایی ماوە نییە. باڵانسی ڕێبەر خوێندنەوەی سەربەخۆی هەموو ماوەکانە؛ ئەرێنی بۆ فرۆشگا و نەرێنی بۆ کۆمپانیایە و لەگەڵ جووڵەکان کۆ ناکرێتەوە."),
      t("أجرة التوصيل معلومات مرجعية فقط؛ لا تُضاف أو تُخصم من الرصيد بلا قرار معتمد حول مسؤوليتها.", "Delivery fees are reference information only; no fee is added to or deducted from the balance without an approved responsibility policy.", "کرێی گەیاندن تەنیا زانیاری سەرچاوەیە؛ بەبێ بڕیاری پەسەندکراوی بەرپرسیارێتی لە باڵانس زیاد یان کەم ناکرێت."),
    ],
  };
  if (transactions.length > DELIVERY_STATEMENT_LIMIT) data.warnings.push(t(
    "أحدث 2000 حركة حسب تاريخ الإدخال فقط، قبل ترشيح الفترة؛ قد تغيب حركات أو مصادر أقدم. ضيّق الفترة للمراجعة، لكن ذلك لا يسترجع السجلات المقتطعة.",
    "Only the latest 2,000 transactions by creation time, before period filtering; older movements or sources may be missing. A narrower period does not retrieve truncated records.",
    "تەنیا دوا ٢٠٠٠ جووڵە بە کاتی تۆمارکردن پێش پاڵاوتنی ماوە؛ جووڵە یان سەرچاوە کۆنەکان لەوانەیە نەبن. تەسککردنەوەی ماوە تۆماری بڕاوە ناگەڕێنێتەوە.",
  ));
  const totals = new Map<Money, Map<Kind, number>>();
  const seen = new Set<string>();
  const unknownNet = new Set<Money>();
  for (const row of transactions.slice(0, DELIVERY_STATEMENT_LIMIT).slice().reverse()) {
    if (seen.has(row.id)) {
      data.warnings.push(`${t("معرّف حركة مكرر؛ احتُسب أول ظهور فقط ويحتاج مراجعة المصدر", "Duplicate transaction ID; only the first occurrence is counted, source review required", "ناسنامەی جووڵە دووبارەیە؛ تەنیا یەکەم جار حیساب کراوە و سەرچاوە پێویستی بە پێداچوونەوەیە")}: ${row.id}`);
      continue;
    }
    seen.add(row.id);
    if (!isCanonicalBusinessDate(row.transactionDate)) {
      data.warnings.push(`${t("حركة بلا تاريخ صالح مستبعدة من صفوف الفترة ومجموعها", "Transaction without a valid date excluded from period rows and totals", "جووڵەی بێ بەرواری دروست لە ڕیز و کۆی ماوە لابراوە")}: ${row.id}`);
      continue;
    }
    if ((dateFrom && row.transactionDate < dateFrom) || (dateTo && row.transactionDate > dateTo)) continue;
    const knownKind = kinds.includes(row.transactionType as Kind);
    const kind = row.transactionType as Kind;
    if (!knownKind) data.warnings.push(`${t("نوع حركة غير مدعوم؛ أثره المالي غير متاح", "Unsupported transaction type; financial effect unavailable", "جۆری جووڵە پشتگیری ناکرێت؛ کاریگەری دارایی بەردەست نییە")}: ${row.id} · ${row.transactionType}`);
    if (knownKind && kind !== "settlement" && !row.saleId?.trim()) data.warnings.push(`${t("رابط فاتورة المصدر غير متاح؛ المبلغ من الحركة فقط ولم يُستنتج من فاتورة", "Source invoice link unavailable; amount is from the transaction only, not inferred from an invoice", "بەستەری پسوڵەی سەرچاوە بەردەست نییە؛ بڕ تەنیا لە جووڵەیە، نەک لە پسوڵە دانراوە")}: ${row.id}`);
    const amounts = { IQD: sourceAmount(row.amountDinar), USD: sourceAmount(row.amountUSD) };
    for (const currency of ["IQD", "USD"] as const) {
      const raw = amounts[currency];
      // Avoid a second empty currency row; keep one explicit zero when both are zero.
      if (raw === 0 && (currency === "USD" || amounts.USD !== 0) && knownKind) continue;
      if (!knownKind && raw === 0 && currency === "USD") continue;
      const effect = knownKind ? (kind === "settlement" ? -raw : raw) : NaN;
      if (!Number.isFinite(raw)) data.warnings.push(`${t("مبلغ غير متاح؛ لم يُستبدل بصفر", "Amount unavailable; not replaced with zero", "بڕ بەردەست نییە؛ بە سفر نەگۆڕدراوە")}: ${row.id} · ${currency}`);
      const byKind = totals.get(currency) ?? new Map<Kind, number>();
      if (knownKind) byKind.set(kind, (byKind.get(kind) ?? 0) + Math.round(effect * 100));
      else unknownNet.add(currency);
      totals.set(currency, byKind);
      let description = row.notes || "";
      if (row.deliveryFee != null && sourceAmount(row.deliveryFee) !== 0) description = [description, `${t("أجرة مرجعية فقط", "Reference fee only", "تەنیا کرێی سەرچاوە")}: ${money(sourceAmount(row.deliveryFee), "IQD")}`].filter(Boolean).join(" · ");
      data.rows.push({
        date: row.transactionDate,
        type: knownKind ? kind === "settlement" && raw !== 0 && Number.isFinite(raw)
          ? raw > 0 ? t("تحصيل من شركة التوصيل", "Collection from delivery company", "وەرگرتن لە کۆمپانیای گەیاندن") : t("سداد لشركة التوصيل", "Payment to delivery company", "پارەدان بۆ کۆمپانیای گەیاندن")
          : labels[kind] : `${t("نوع غير مدعوم", "Unsupported type", "جۆری پشتگیری نەکراو")}: ${row.transactionType}`,
        description, reference: [...new Set([row.reference, row.saleId, row.id].filter(Boolean))].join(" · "),
        amount: effect, balance: null, currency,
      });
    }
  }
  for (const currency of ["IQD", "USD"] as const) {
    const pending = currency === "IQD" ? card.iqd : card.usd;
    data.summary.push({ label: `${t("رصيد الدليل المورّد · كل الفترات", "Supplied directory balance · all time", "باڵانسی دابینکراوی ڕێبەر · هەموو ماوەکان")} · ${currency}`, value: money(pending ?? NaN, currency) });
    if (pending == null || !Number.isFinite(pending)) data.warnings.push(`${t("رصيد الدليل غير متاح", "Directory balance unavailable", "باڵانسی ڕێبەر بەردەست نییە")}: ${currency}`);
    const byKind = totals.get(currency);
    if (!byKind) continue;
    for (const kind of kinds) if (byKind.has(kind)) data.summary.push({ label: `${labels[kind]} · ${t("أثر الفترة المتاح", "available period effect", "کاریگەری بەردەستی ماوە")} · ${currency}`, value: money(byKind.get(kind)! / 100, currency) });
    data.summary.push({ label: `${t("صافي الحركات المتاحة · ليس رصيد إقفال", "Net available movements · not closing balance", "کۆی جووڵە بەردەستەکان · نە باڵانسی کۆتایی")} · ${currency}`, value: money(unknownNet.has(currency) ? NaN : [...byKind.values()].reduce((sum, amount) => sum + amount, 0) / 100, currency) });
  }
  data.rows.sort((a, b) => a.date.localeCompare(b.date));
  return data;
}
