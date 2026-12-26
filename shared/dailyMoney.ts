/**
 * Comprehensive daily money report: every amount that came in, went out or
 * was withdrawn on one Baghdad business day.
 *
 * Sources of truth (no new bookkeeping, nothing is recalculated from prices):
 * - Physical cash = cash-register transactions created inside the business day.
 *   This is exactly what the till expects at closing.
 * - Non-cash money (card, transfer, electronic, bank transfer) = journal
 *   entries dated that day that have NO matching till transaction, with the
 *   method read from the source record (sale, payment, payroll, expense ...).
 * - Credit, installment and delivery sales, credit repairs, manual debts and
 *   supplier purchases are obligations, not money: they are listed separately
 *   and never added to money totals.
 * - Void / return / exchange journal entries without a till transaction are
 *   accounting adjustments (stock or receivable), listed separately.
 *
 * This module is pure (no database access) so the classification is unit-tested.
 */

import { databaseTimestamp } from "./databaseTimestamp";

export type MoneyDirection = "in" | "out";
/** cash = recorded in the till; cash_outside_till = cash by method but no till record; non_cash = card/transfer/electronic. */
export type MoneyChannel = "cash" | "non_cash" | "cash_outside_till";
export type MoneyCategory =
  | "sales"
  | "collections"
  | "maintenance"
  | "expenses"
  | "suppliers"
  | "customerPurchases"
  | "debtRepayments"
  | "payroll"
  | "refunds"
  | "owner"
  | "reversals"
  | "other";

export type DeferredKind =
  | "credit_sale"
  | "partial_sale"
  | "installment_sale"
  | "delivery_sale"
  | "maintenance_credit"
  | "manual_debt"
  | "manual_payable"
  | "customer_purchase_payable"
  | "supplier_purchase"
  | "debt_correction"
  | "employee_advance";

export interface TillRowInput {
  id: string;
  sessionId: string;
  userId: string;
  employeeId?: string | null;
  transactionType: string;
  direction: string;
  amountIQD: number | null;
  amountUSD: number | string | null;
  currency?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  description?: string | null;
  notes?: string | null;
  createdAt: Date | string;
}

export interface JournalRowInput {
  id: string;
  userId: string;
  employeeId?: string | null;
  sequenceNumber: number;
  entryDate: string;
  entryType: string;
  description: string;
  debitAmountIQD: number | null;
  creditAmountIQD: number | null;
  debitAmountUSD: number | string | null;
  creditAmountUSD: number | string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  relatedParty?: string | null;
  createdAt: Date | string;
}

export interface SessionInput {
  id: string;
  sessionDate: string;
  status: string;
  openedBy: string;
  openedByUserId?: string | null;
  openedByEmployeeId?: string | null;
  closedBy?: string | null;
  closedByUserId?: string | null;
  closedByEmployeeId?: string | null;
  openingBalanceIQD: number | null;
  openingBalanceUSD: number | string | null;
  closingBalanceIQD?: number | null;
  closingBalanceUSD?: number | string | null;
  differenceIQD?: number | null;
  differenceUSD?: number | string | null;
  openedAt: Date | string;
  closedAt?: Date | string | null;
}

export interface SessionTotalsInput {
  sessionId: string;
  inIQD: number | string | null;
  outIQD: number | string | null;
  inUSD: number | string | null;
  outUSD: number | string | null;
  count: number | string | null;
}

/** Facts read from the record a journal entry or till transaction points to. */
export interface SourceInfo {
  /** Payment method stored on the source record (cash, card, transfer, electronic, bank_transfer ...). */
  method?: string | null;
  /** Human reference: invoice number, transfer reference, claim number. */
  reference?: string | null;
  party?: string | null;
  /** Sale type for sales (cash, credit, installment, delivery). */
  saleType?: string | null;
  /** For financial reversals: whether the reversal moved till cash. */
  reversalHasCash?: boolean | null;
}

export interface DeferredRowInput {
  id: string;
  kind: DeferredKind;
  amountIQD: number;
  amountUSD: number;
  party?: string | null;
  reference?: string | null;
  description?: string | null;
  note?: string | null;
  at?: Date | string | null;
}

export interface DailyMoneyInput {
  date: string;
  /** Today's Baghdad business date when the report is generated. */
  today: string;
  generatedAt: string;
  storeName: string;
  tillDay: TillRowInput[];
  journalDay: JournalRowInput[];
  /** Journal entries (any date) that may belong to the day's till rows. */
  journalForTill: JournalRowInput[];
  /** Till rows (any date) that may belong to the day's journal entries. */
  tillForJournal: TillRowInput[];
  /** Keyed by sourceKey(referenceType, referenceId). */
  sources: Record<string, SourceInfo>;
  sessions: SessionInput[];
  sessionTotals: SessionTotalsInput[];
  /** Keyed `u:<openId>` and `e:<employeeId>`. */
  names: Record<string, string>;
  deferred: DeferredRowInput[];
  truncated: { till: boolean; journal: boolean };
}

export interface DailyMoneyMovement {
  id: string;
  source: "till" | "journal";
  at: string | null;
  type: string;
  typeLabel: string;
  category: MoneyCategory;
  categoryLabel: string;
  direction: MoneyDirection;
  channel: MoneyChannel;
  method: string;
  methodLabel: string;
  amountIQD: number;
  amountUSD: number;
  description: string;
  party: string | null;
  reference: string | null;
  actor: string | null;
  sessionId: string | null;
  journalNumber: number | null;
  journalDate: string | null;
  /** Journal date and the day of the cash movement differ. */
  dateMismatch: boolean;
}

export interface DailyMoneyAdjustment {
  id: string;
  type: string;
  typeLabel: string;
  direction: MoneyDirection;
  amountIQD: number;
  amountUSD: number;
  description: string;
  party: string | null;
  journalNumber: number;
  at: string | null;
  actor: string | null;
}

export interface DailyMoneyDeferred {
  id: string;
  kind: DeferredKind;
  kindLabel: string;
  amountIQD: number;
  amountUSD: number;
  party: string | null;
  reference: string | null;
  description: string | null;
  note: string | null;
  at: string | null;
}

export interface DailyMoneySession {
  id: string;
  sessionDate: string;
  status: "open" | "closed";
  openedBy: string;
  closedBy: string | null;
  openedAt: string | null;
  closedAt: string | null;
  openingIQD: number;
  openingUSD: number;
  inIQD: number;
  outIQD: number;
  inUSD: number;
  outUSD: number;
  expectedIQD: number;
  expectedUSD: number;
  countedIQD: number | null;
  countedUSD: number | null;
  differenceIQD: number | null;
  differenceUSD: number | null;
  /** Session belongs to another business day (left open or carried over). */
  stale: boolean;
  transactionsCount: number;
  dayTransactionsCount: number;
}

export type DailyMoneyCheckCode =
  | "opening_gap"
  | "cash_outside_till"
  | "till_without_journal"
  | "date_mismatch"
  | "session_difference"
  | "stale_session"
  | "open_session"
  | "no_session"
  | "employee_advance"
  | "unknown_method"
  | "truncated";

export interface DailyMoneyCheck {
  code: DailyMoneyCheckCode;
  severity: "warning" | "info";
  title: string;
  detail: string;
  count: number;
  amountIQD: number;
  amountUSD: number;
}

export interface MoneyTotals {
  inIQD: number;
  outIQD: number;
  inUSD: number;
  outUSD: number;
  netIQD: number;
  netUSD: number;
  count: number;
}

export interface DailyMoneyCategoryRow {
  category: MoneyCategory;
  label: string;
  direction: MoneyDirection;
  amountIQD: number;
  amountUSD: number;
  count: number;
}

export interface DailyMoneyMethodRow {
  method: string;
  label: string;
  channel: MoneyChannel;
  direction: MoneyDirection;
  amountIQD: number;
  amountUSD: number;
  count: number;
}

export interface DailyMoneyReport {
  date: string;
  generatedAt: string;
  isToday: boolean;
  storeName: string;
  totals: {
    cash: MoneyTotals;
    nonCash: MoneyTotals;
    outsideTill: MoneyTotals;
    all: MoneyTotals;
    withdrawals: { IQD: number; USD: number; count: number };
    deposits: { IQD: number; USD: number; count: number };
  };
  byCategory: DailyMoneyCategoryRow[];
  byMethod: DailyMoneyMethodRow[];
  movements: DailyMoneyMovement[];
  adjustments: DailyMoneyAdjustment[];
  deferred: DailyMoneyDeferred[];
  deferredTotals: { IQD: number; USD: number; count: number };
  sessions: DailyMoneySession[];
  cashReconciliation: {
    openingIQD: number;
    openingUSD: number;
    inIQD: number;
    outIQD: number;
    inUSD: number;
    outUSD: number;
    expectedIQD: number;
    expectedUSD: number;
    countedIQD: number | null;
    countedUSD: number | null;
    differenceIQD: number | null;
    differenceUSD: number | null;
    /**
     * Only when the day has several sequential sessions (close, then reopen):
     * a later session opened with more (+) or less (−) than the previous one was
     * counted at close. expected = first opening + in − out + openingGaps, so
     * counted − expected equals the sum of every count difference of the day.
     */
    openingGapsIQD: number;
    openingGapsUSD: number;
    allClosed: boolean;
    sessionsCount: number;
  };
  checks: DailyMoneyCheck[];
  truncated: boolean;
}

export const MONEY_TYPE_LABELS: Record<string, string> = {
  sale: "بيع",
  sale_down_payment: "دفعة مقدمة لفاتورة جزئية",
  sale_void: "إلغاء فاتورة",
  sale_refund: "رد غير نقدي لعميل",
  sale_return: "استرداد مرتجع",
  exchange_adjustment: "فرق استبدال",
  expense: "مصروف",
  supplier_payment: "دفعة لمورد",
  supplier_payment_reversal: "عكس دفعة مورد",
  customer_purchase: "شراء جهاز من زبون",
  customer_purchase_reversal: "عكس شراء من زبون",
  debt_collection: "تحصيل دين",
  debt_collection_reversal: "عكس تحصيل دين",
  debt_repayment: "سداد دين علينا",
  debt_repayment_reversal: "عكس سداد دين علينا",
  installment_collection: "تحصيل قسط",
  advance_repayment: "سداد قسط سلفة موظف",
  advance_disbursement: "صرف سلفة موظف",
  advance_disbursement_reversal: "عكس صرف سلفة موظف",
  delivery_settlement: "تسوية شركة توصيل",
  delivery_settlement_reversal: "عكس تسوية توصيل",
  maintenance: "تحصيل صيانة",
  maintenance_part_deposit: "عربون قطعة صيانة",
  maintenance_part_deposit_refund: "رد عربون قطعة",
  payroll_payment: "صرف راتب",
  payroll_payment_reversal: "عكس صرف راتب",
  warranty_refund: "استرداد ضمان",
  deposit: "إيداع في القاصة",
  deposit_reversal: "عكس إيداع",
  withdrawal: "سحب من القاصة",
  withdrawal_reversal: "عكس سحب",
};

export const MONEY_CATEGORY_LABELS: Record<MoneyCategory, string> = {
  sales: "المبيعات",
  collections: "تحصيل الديون والأقساط والتوصيل",
  maintenance: "الصيانة",
  expenses: "المصروفات",
  suppliers: "دفعات الموردين",
  customerPurchases: "شراء أجهزة من زبائن",
  debtRepayments: "سداد ديون علينا",
  payroll: "الرواتب",
  refunds: "المرتجعات والاستردادات",
  owner: "الإيداع والسحب اليدوي",
  reversals: "العكوسات",
  other: "أخرى",
};

export const MONEY_METHOD_LABELS: Record<string, string> = {
  cash: "نقداً",
  card: "بطاقة",
  transfer: "تحويل",
  electronic: "دفع إلكتروني",
  zain_cash: "زين كاش",
  bank_transfer: "تحويل بنكي",
  non_cash: "غير نقدي",
  unknown: "غير محدد",
};

export const MONEY_CHANNEL_LABELS: Record<MoneyChannel, string> = {
  cash: "القاصة",
  non_cash: "غير نقدي",
  cash_outside_till: "نقد خارج القاصة",
};

export const DEFERRED_KIND_LABELS: Record<DeferredKind, string> = {
  credit_sale: "بيع بالدين",
  partial_sale: "متبقي بيع جزئي",
  installment_sale: "بيع بالأقساط",
  delivery_sale: "بيع عبر شركة توصيل",
  maintenance_credit: "صيانة بالآجل",
  manual_debt: "دين يدوي لنا",
  manual_payable: "دين علينا جديد",
  customer_purchase_payable: "شراء من زبون بالدين علينا",
  supplier_purchase: "شراء من مورد على الحساب",
  debt_correction: "تصحيح مبلغ دين (بالزيادة أو النقص)",
  employee_advance: "سلفة موظف معتمدة",
};

/** Till transaction types whose journal entry type has a different name. */
const TILL_TO_JOURNAL_TYPE: Record<string, string> = {
  maintenance_collection: "maintenance",
  return_refund: "sale_return",
};

/** Journal entries that record real money when no till row exists. */
const MONEY_JOURNAL_TYPES = new Set([
  "sale",
  "sale_down_payment",
  "sale_refund",
  "debt_collection",
  "debt_repayment",
  "installment_collection",
  "advance_repayment",
  "advance_disbursement",
  "delivery_settlement",
  "maintenance",
  "maintenance_part_deposit",
  "maintenance_part_deposit_refund",
  "warranty_refund",
  "expense",
  "supplier_payment",
  "customer_purchase",
  "payroll_payment",
  "deposit",
  "withdrawal",
]);

/** Accounting effects (stock/receivable) when not matched to till cash. */
const ADJUSTMENT_JOURNAL_TYPES = new Set(["sale_void", "sale_return", "exchange_adjustment"]);
/** Till count bookkeeping; the session section reports them. */
const SKIPPED_JOURNAL_TYPES = new Set(["cash_register_open", "cash_register_close"]);
/** Types that can only be paid in cash. */
const ALWAYS_CASH_TYPES = new Set(["deposit", "withdrawal", "delivery_settlement"]);

export function sourceKey(referenceType: string | null | undefined, referenceId: string | null | undefined) {
  return `${referenceType || ""}|${referenceId || ""}`;
}

/** Source facts for a movement: a type-specific entry wins (a part request has a deposit and a refund method). */
export function lookupSource(sources: Record<string, SourceInfo>, type: string, referenceType: string | null | undefined, referenceId: string | null | undefined): SourceInfo {
  const key = sourceKey(referenceType, referenceId);
  return sources[`${normalizeMoneyType(type)}@${key}`] || sources[key] || {};
}

export function normalizeMoneyType(type: string) {
  return TILL_TO_JOURNAL_TYPE[type] || type;
}

export function moneyCategoryFor(type: string): MoneyCategory {
  const t = normalizeMoneyType(type);
  if (t.endsWith("_reversal")) return "reversals";
  if (t === "sale" || t === "sale_down_payment") return "sales";
  if (t === "debt_collection" || t === "installment_collection" || t === "advance_repayment" || t === "delivery_settlement") return "collections";
  if (t === "maintenance" || t === "maintenance_part_deposit") return "maintenance";
  if (t === "expense") return "expenses";
  if (t === "supplier_payment") return "suppliers";
  if (t === "customer_purchase") return "customerPurchases";
  if (t === "debt_repayment") return "debtRepayments";
  if (t === "payroll_payment") return "payroll";
  if (t === "sale_void" || t === "sale_refund" || t === "sale_return" || t === "exchange_adjustment" || t === "warranty_refund" || t === "maintenance_part_deposit_refund") return "refunds";
  if (t === "deposit" || t === "withdrawal") return "owner";
  return "other";
}

export function moneyTypeLabel(type: string) {
  const t = normalizeMoneyType(type);
  return MONEY_TYPE_LABELS[t] || t;
}

export function moneyMethodLabel(method: string) {
  return MONEY_METHOD_LABELS[method] || method;
}

function num(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function usd(value: unknown) {
  return Math.round(num(value) * 100) / 100;
}

function iso(value: Date | string | null | undefined): string | null {
  return databaseTimestamp(value)?.toISOString() ?? null;
}

function emptyTotals(): MoneyTotals {
  return { inIQD: 0, outIQD: 0, inUSD: 0, outUSD: 0, netIQD: 0, netUSD: 0, count: 0 };
}

function addTo(totals: MoneyTotals, direction: MoneyDirection, iqd: number, usdAmount: number) {
  if (direction === "in") {
    totals.inIQD += iqd;
    totals.inUSD = usd(totals.inUSD + usdAmount);
  } else {
    totals.outIQD += iqd;
    totals.outUSD = usd(totals.outUSD + usdAmount);
  }
  totals.netIQD = totals.inIQD - totals.outIQD;
  totals.netUSD = usd(totals.inUSD - totals.outUSD);
  totals.count += 1;
}

function actorName(names: Record<string, string>, userId?: string | null, employeeId?: string | null) {
  if (employeeId && names[`e:${employeeId}`]) return names[`e:${employeeId}`];
  if (userId && names[`u:${userId}`]) return names[`u:${userId}`];
  return null;
}

/** Keys a till row can be matched by in the journal. */
function tillMatchKeys(row: TillRowInput) {
  const type = normalizeMoneyType(row.transactionType);
  return [
    `${type}|${sourceKey(row.referenceType, row.referenceId)}`,
    `${type}|${sourceKey("cash_transaction", row.id)}`,
  ];
}

function journalMatchKey(row: JournalRowInput) {
  return `${row.entryType}|${sourceKey(row.referenceType, row.referenceId)}`;
}

function journalDirection(row: JournalRowInput): { direction: MoneyDirection; iqd: number; usd: number } | null {
  const dIqd = num(row.debitAmountIQD);
  const cIqd = num(row.creditAmountIQD);
  const dUsd = usd(row.debitAmountUSD);
  const cUsd = usd(row.creditAmountUSD);
  if (dIqd > 0 || dUsd > 0) return { direction: "in", iqd: dIqd, usd: dUsd };
  if (cIqd > 0 || cUsd > 0) return { direction: "out", iqd: cIqd, usd: cUsd };
  return null;
}

export function buildDailyMoneyReport(input: DailyMoneyInput): DailyMoneyReport {
  const { date, names, sources } = input;
  const dayTillIds = new Set(input.tillDay.map((row) => row.id));

  // ---- Match till rows with their journal entries --------------------------
  const journalByKey = new Map<string, JournalRowInput[]>();
  const journalPool = new Map<string, JournalRowInput>();
  for (const row of [...input.journalForTill, ...input.journalDay]) journalPool.set(row.id, row);
  for (const row of journalPool.values()) {
    const key = journalMatchKey(row);
    const list = journalByKey.get(key) || [];
    list.push(row);
    journalByKey.set(key, list);
  }
  for (const list of journalByKey.values()) list.sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  const usedJournal = new Set<string>();
  const tillToJournal = new Map<string, JournalRowInput>();
  const tillPool = new Map<string, TillRowInput>();
  for (const row of [...input.tillForJournal, ...input.tillDay]) tillPool.set(row.id, row);
  const orderedTill = [...tillPool.values()].sort((a, b) => (iso(a.createdAt) || "").localeCompare(iso(b.createdAt) || "") || a.id.localeCompare(b.id));
  for (const till of orderedTill) {
    for (const key of tillMatchKeys(till)) {
      const candidate = (journalByKey.get(key) || []).find((row) => !usedJournal.has(row.id));
      if (candidate) {
        usedJournal.add(candidate.id);
        tillToJournal.set(till.id, candidate);
        break;
      }
    }
  }
  const journalToTill = new Map<string, TillRowInput>();
  for (const [tillId, journal] of tillToJournal) {
    const till = tillPool.get(tillId);
    if (till) journalToTill.set(journal.id, till);
  }

  const movements: DailyMoneyMovement[] = [];
  const adjustments: DailyMoneyAdjustment[] = [];
  const checks: DailyMoneyCheck[] = [];
  let tillWithoutJournal = { count: 0, iqd: 0, usd: 0 };
  let dateMismatch = 0;
  let unknownMethod = 0;

  // ---- Physical cash: every till row created inside the day ----------------
  for (const till of input.tillDay) {
    const journal = tillToJournal.get(till.id) || null;
    const type = normalizeMoneyType(till.transactionType);
    const direction: MoneyDirection = till.direction === "out" ? "out" : "in";
    const iqd = num(till.amountIQD);
    const usdAmount = usd(till.amountUSD);
    const source = lookupSource(sources, type, till.referenceType, till.referenceId);
    const mismatch = Boolean(journal && journal.entryDate !== date);
    if (mismatch) dateMismatch += 1;
    if (!journal) {
      tillWithoutJournal = { count: tillWithoutJournal.count + 1, iqd: tillWithoutJournal.iqd + iqd, usd: usd(tillWithoutJournal.usd + usdAmount) };
    }
    movements.push({
      id: till.id,
      source: "till",
      at: iso(till.createdAt),
      type,
      typeLabel: moneyTypeLabel(type),
      category: moneyCategoryFor(type),
      categoryLabel: MONEY_CATEGORY_LABELS[moneyCategoryFor(type)],
      direction,
      channel: "cash",
      method: "cash",
      methodLabel: MONEY_METHOD_LABELS.cash,
      amountIQD: iqd,
      amountUSD: usdAmount,
      description: (till.description || journal?.description || "").trim(),
      party: journal?.relatedParty || source.party || null,
      reference: source.reference || null,
      actor: actorName(names, till.userId, till.employeeId),
      sessionId: till.sessionId,
      journalNumber: journal?.sequenceNumber ?? null,
      journalDate: journal?.entryDate ?? null,
      dateMismatch: mismatch,
    });
  }

  // ---- Journal entries of the day without a till row -----------------------
  let outsideTill = { count: 0, iqd: 0, usd: 0 };
  for (const journal of input.journalDay) {
    if (SKIPPED_JOURNAL_TYPES.has(journal.entryType)) continue;
    const matchedTill = journalToTill.get(journal.id);
    if (matchedTill) {
      // Cash already counted on the day the till row was created.
      if (!dayTillIds.has(matchedTill.id)) dateMismatch += 1;
      continue;
    }
    const amounts = journalDirection(journal);
    if (!amounts) continue; // zero-value trace entries (credit repairs ...)
    const type = journal.entryType;
    const source = lookupSource(sources, type, journal.referenceType, journal.referenceId);
    const actor = actorName(names, journal.userId, journal.employeeId);

    if (ADJUSTMENT_JOURNAL_TYPES.has(type)) {
      adjustments.push({
        id: journal.id,
        type,
        typeLabel: moneyTypeLabel(type),
        direction: amounts.direction,
        amountIQD: amounts.iqd,
        amountUSD: amounts.usd,
        description: journal.description,
        party: journal.relatedParty || source.party || null,
        journalNumber: journal.sequenceNumber,
        at: iso(journal.createdAt),
        actor,
      });
      continue;
    }

    const isReversal = type.endsWith("_reversal");
    if (!MONEY_JOURNAL_TYPES.has(type) && !isReversal) continue;
    // Credit, installment and delivery sales are obligations; their money
    // arrives later as collections, down payments or settlements.
    if (type === "sale" && source.saleType && source.saleType !== "cash") continue;

    let method: string;
    if (journal.referenceType === "debt_payment" && (type === "debt_collection_reversal" || type === "debt_repayment_reversal")) {
      // Debt corrections point to a persisted receipt with its own method,
      // unlike financial_reversal records which only record whether cash moved.
      method = (source.method || "").trim() || "unknown";
    } else if (isReversal) {
      method = source.reversalHasCash ? "cash" : "non_cash";
    } else if (ALWAYS_CASH_TYPES.has(type)) {
      method = "cash";
    } else {
      method = (source.method || "").trim() || "unknown";
    }
    if (method === "unknown") unknownMethod += 1;
    const channel: MoneyChannel = method === "cash" ? "cash_outside_till" : "non_cash";
    if (channel === "cash_outside_till") {
      outsideTill = { count: outsideTill.count + 1, iqd: outsideTill.iqd + amounts.iqd, usd: usd(outsideTill.usd + amounts.usd) };
    }
    movements.push({
      id: `je:${journal.id}`,
      source: "journal",
      at: iso(journal.createdAt),
      type,
      typeLabel: moneyTypeLabel(type),
      category: moneyCategoryFor(type),
      categoryLabel: MONEY_CATEGORY_LABELS[moneyCategoryFor(type)],
      direction: amounts.direction,
      channel,
      method,
      methodLabel: moneyMethodLabel(method),
      amountIQD: amounts.iqd,
      amountUSD: amounts.usd,
      description: journal.description,
      party: journal.relatedParty || source.party || null,
      reference: source.reference || null,
      actor,
      sessionId: null,
      journalNumber: journal.sequenceNumber,
      journalDate: journal.entryDate,
      dateMismatch: false,
    });
  }

  movements.sort((a, b) => (a.at || "").localeCompare(b.at || "") || (a.journalNumber ?? 0) - (b.journalNumber ?? 0) || a.id.localeCompare(b.id));
  adjustments.sort((a, b) => a.journalNumber - b.journalNumber);

  // ---- Totals ---------------------------------------------------------------
  const cash = emptyTotals();
  const nonCash = emptyTotals();
  const outside = emptyTotals();
  const all = emptyTotals();
  const withdrawals = { IQD: 0, USD: 0, count: 0 };
  const deposits = { IQD: 0, USD: 0, count: 0 };
  const categoryMap = new Map<string, DailyMoneyCategoryRow>();
  const methodMap = new Map<string, DailyMoneyMethodRow>();
  for (const m of movements) {
    const bucket = m.channel === "cash" ? cash : m.channel === "non_cash" ? nonCash : outside;
    addTo(bucket, m.direction, m.amountIQD, m.amountUSD);
    addTo(all, m.direction, m.amountIQD, m.amountUSD);
    if (m.type === "withdrawal") {
      withdrawals.IQD += m.amountIQD;
      withdrawals.USD = usd(withdrawals.USD + m.amountUSD);
      withdrawals.count += 1;
    }
    if (m.type === "deposit") {
      deposits.IQD += m.amountIQD;
      deposits.USD = usd(deposits.USD + m.amountUSD);
      deposits.count += 1;
    }
    const cKey = `${m.category}|${m.direction}`;
    const cRow = categoryMap.get(cKey) || { category: m.category, label: m.categoryLabel, direction: m.direction, amountIQD: 0, amountUSD: 0, count: 0 };
    cRow.amountIQD += m.amountIQD;
    cRow.amountUSD = usd(cRow.amountUSD + m.amountUSD);
    cRow.count += 1;
    categoryMap.set(cKey, cRow);
    const mKey = `${m.channel}|${m.method}|${m.direction}`;
    const mRow = methodMap.get(mKey) || { method: m.method, label: m.channel === "cash" ? MONEY_CHANNEL_LABELS.cash : m.channel === "cash_outside_till" ? MONEY_CHANNEL_LABELS.cash_outside_till : m.methodLabel, channel: m.channel, direction: m.direction, amountIQD: 0, amountUSD: 0, count: 0 };
    mRow.amountIQD += m.amountIQD;
    mRow.amountUSD = usd(mRow.amountUSD + m.amountUSD);
    mRow.count += 1;
    methodMap.set(mKey, mRow);
  }
  const categoryOrder = Object.keys(MONEY_CATEGORY_LABELS);
  const byCategory = [...categoryMap.values()].sort((a, b) => (a.direction === b.direction ? 0 : a.direction === "in" ? -1 : 1) || categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category));
  const channelOrder: MoneyChannel[] = ["cash", "non_cash", "cash_outside_till"];
  const byMethod = [...methodMap.values()].sort((a, b) => (a.direction === b.direction ? 0 : a.direction === "in" ? -1 : 1) || channelOrder.indexOf(a.channel) - channelOrder.indexOf(b.channel) || a.label.localeCompare(b.label));

  // ---- Till sessions ------------------------------------------------------
  const totalsBySession = new Map(input.sessionTotals.map((row) => [row.sessionId, row]));
  const dayCountBySession = new Map<string, number>();
  for (const till of input.tillDay) dayCountBySession.set(till.sessionId, (dayCountBySession.get(till.sessionId) || 0) + 1);
  const relevantSessions = input.sessions.filter((s) => s.sessionDate === date || dayCountBySession.has(s.id) || (s.status === "open" && s.sessionDate < date && date <= input.today));
  const sessions: DailyMoneySession[] = relevantSessions.map((s): DailyMoneySession => {
    const t = totalsBySession.get(s.id);
    const openingIQD = num(s.openingBalanceIQD);
    const openingUSD = usd(s.openingBalanceUSD);
    const inIQD = num(t?.inIQD);
    const outIQD = num(t?.outIQD);
    const inUSD = usd(t?.inUSD);
    const outUSD = usd(t?.outUSD);
    const closed = s.status === "closed";
    return {
      id: s.id,
      sessionDate: s.sessionDate,
      status: closed ? "closed" : "open",
      openedBy: actorName(names, s.openedByUserId, s.openedByEmployeeId) || s.openedBy,
      closedBy: closed ? actorName(names, s.closedByUserId, s.closedByEmployeeId) || s.closedBy || null : null,
      openedAt: iso(s.openedAt),
      closedAt: iso(s.closedAt),
      openingIQD,
      openingUSD,
      inIQD,
      outIQD,
      inUSD,
      outUSD,
      expectedIQD: openingIQD + inIQD - outIQD,
      expectedUSD: usd(openingUSD + inUSD - outUSD),
      countedIQD: closed && s.closingBalanceIQD !== null && s.closingBalanceIQD !== undefined ? num(s.closingBalanceIQD) : null,
      countedUSD: closed && s.closingBalanceUSD !== null && s.closingBalanceUSD !== undefined ? usd(s.closingBalanceUSD) : null,
      differenceIQD: closed ? num(s.differenceIQD) : null,
      differenceUSD: closed ? usd(s.differenceUSD) : null,
      stale: s.sessionDate !== date,
      transactionsCount: num(t?.count),
      dayTransactionsCount: dayCountBySession.get(s.id) || 0,
    };
  }).sort((a, b) => (a.openedAt || "").localeCompare(b.openedAt || ""));

  const ownSessions = sessions.filter((s) => s.sessionDate === date);
  const allClosed = ownSessions.length > 0 && ownSessions.every((s) => s.status === "closed");
  const sumOwn = (pick: (s: DailyMoneySession) => number) => ownSessions.reduce((sum, s) => sum + pick(s), 0);
  // Sessions of one day run one after another (close, then reopen). Chain them:
  // the day starts with the first opening, every later opening continues from the
  // previous count, and the final expected figure is the last session's expected.
  // Summing openings would count the same cash once per session.
  const first = ownSessions[0];
  const last = ownSessions[ownSessions.length - 1];
  let openingGapsIQD = 0;
  let openingGapsUSD = 0;
  for (let i = 1; i < ownSessions.length; i += 1) {
    const prev = ownSessions[i - 1];
    openingGapsIQD += ownSessions[i].openingIQD - (prev.countedIQD ?? prev.expectedIQD);
    openingGapsUSD = usd(openingGapsUSD + ownSessions[i].openingUSD - (prev.countedUSD ?? prev.expectedUSD));
  }
  const ownMoves = first
    ? { inIQD: sumOwn((s) => s.inIQD), outIQD: sumOwn((s) => s.outIQD), inUSD: usd(sumOwn((s) => s.inUSD)), outUSD: usd(sumOwn((s) => s.outUSD)) }
    : { inIQD: cash.inIQD, outIQD: cash.outIQD, inUSD: cash.inUSD, outUSD: cash.outUSD };
  const openingIQD = first ? first.openingIQD : 0;
  const openingUSD = first ? first.openingUSD : 0;
  const lastClosed = Boolean(last && last.status === "closed");
  const cashReconciliation = {
    openingIQD,
    openingUSD,
    ...ownMoves,
    expectedIQD: openingIQD + ownMoves.inIQD - ownMoves.outIQD + openingGapsIQD,
    expectedUSD: usd(openingUSD + ownMoves.inUSD - ownMoves.outUSD + openingGapsUSD),
    countedIQD: lastClosed ? last!.countedIQD : null,
    countedUSD: lastClosed ? last!.countedUSD : null,
    // Sum of every count difference recorded at this day's closes.
    differenceIQD: allClosed ? sumOwn((s) => s.differenceIQD ?? 0) : null,
    differenceUSD: allClosed ? usd(sumOwn((s) => s.differenceUSD ?? 0)) : null,
    openingGapsIQD,
    openingGapsUSD,
    allClosed,
    sessionsCount: ownSessions.length,
  };
  // ---- Deferred (obligations, not money) ---------------------------------
  const deferred: DailyMoneyDeferred[] = input.deferred.map((row) => ({
    id: row.id,
    kind: row.kind,
    kindLabel: DEFERRED_KIND_LABELS[row.kind],
    amountIQD: num(row.amountIQD),
    amountUSD: usd(row.amountUSD),
    party: row.party || null,
    reference: row.reference || null,
    description: row.description || null,
    note: row.note || null,
    at: iso(row.at),
  }));
  const deferredTotals = deferred.filter((row) => row.kind !== "employee_advance").reduce((sum, row) => ({ IQD: sum.IQD + row.amountIQD, USD: usd(sum.USD + row.amountUSD), count: sum.count + 1 }), { IQD: 0, USD: 0, count: 0 });

  // ---- Checks -------------------------------------------------------------
  if (outsideTill.count > 0) {
    checks.push({ code: "cash_outside_till", severity: "warning", title: "نقد مسجل في الدفتر وليس في القاصة", detail: "حركات نقدية سُجّلت في دفتر اليومية دون حركة قاصة (غالباً قبل إلزام فتح القاصة). لا تدخل في رصيد القاصة المتوقع؛ راجعها مع النقد الفعلي.", count: outsideTill.count, amountIQD: outsideTill.iqd, amountUSD: outsideTill.usd });
  }
  if (tillWithoutJournal.count > 0) {
    checks.push({ code: "till_without_journal", severity: "warning", title: "حركات قاصة بلا قيد في دفتر اليومية", detail: "حركة نقدية موجودة في القاصة ولا يقابلها قيد يومية. محسوبة في القاصة، لكن الدفتر المحاسبي ناقص لها.", count: tillWithoutJournal.count, amountIQD: tillWithoutJournal.iqd, amountUSD: tillWithoutJournal.usd });
  }
  if (dateMismatch > 0) {
    checks.push({ code: "date_mismatch", severity: "info", title: "تاريخ القيد يختلف عن يوم استلام النقد", detail: "دفعة سُجّلت بتاريخ يوم آخر لكن النقد دخل أو خرج من القاصة في يوم مختلف. يحسب هذا التقرير النقد في يوم دخوله الفعلي للقاصة مرة واحدة فقط.", count: dateMismatch, amountIQD: 0, amountUSD: 0 });
  }
  if (cashReconciliation.openingGapsIQD !== 0 || cashReconciliation.openingGapsUSD !== 0) {
    const gap = cashReconciliation.openingGapsIQD;
    checks.push({ code: "opening_gap", severity: "warning", title: "أُعيد فتح القاصة بمبلغ يختلف عن آخر عدّ", detail: `في هذا اليوم ${cashReconciliation.sessionsCount} جلسات. إحداها افتُتحت بمبلغ ${gap < 0 ? "أقل" : "أكثر"} مما عُدّ عند إغلاق الجلسة التي قبلها، أي أن نقداً ${gap < 0 ? "خرج" : "دخل"} بين الجلستين دون تسجيل. راجع ملاحظة الافتتاح.`, count: 1, amountIQD: gap, amountUSD: cashReconciliation.openingGapsUSD });
  }
  for (const s of sessions) {
    if (s.status === "closed" && ((s.differenceIQD ?? 0) !== 0 || (s.differenceUSD ?? 0) !== 0)) {
      const iqd = s.differenceIQD ?? 0;
      checks.push({ code: "session_difference", severity: "warning", title: iqd < 0 || (iqd === 0 && (s.differenceUSD ?? 0) < 0) ? "عجز في عدّ القاصة عند الإغلاق" : "فائض في عدّ القاصة عند الإغلاق", detail: `جلسة ${s.sessionDate} أغلقها ${s.closedBy || "—"}: المعدود يختلف عن المتوقع.`, count: 1, amountIQD: iqd, amountUSD: s.differenceUSD ?? 0 });
    }
    if (s.status === "open" && s.sessionDate < date) {
      checks.push({ code: "stale_session", severity: "warning", title: "قاصة يوم سابق ما زالت مفتوحة", detail: `جلسة ${s.sessionDate} لم تُغلق. أغلقها بالعدّ ثم افتح قاصة اليوم حتى لا تختلط أموال الأيام.`, count: 1, amountIQD: s.expectedIQD, amountUSD: s.expectedUSD });
    }
  }
  if (date === input.today && sessions.some((s) => s.status === "open" && s.sessionDate === date)) {
    checks.push({ code: "open_session", severity: "info", title: "قاصة اليوم ما زالت مفتوحة", detail: "الأرقام غير نهائية حتى إغلاق القاصة بالعدّ.", count: 1, amountIQD: 0, amountUSD: 0 });
  }
  if (ownSessions.length === 0 && input.tillDay.length === 0) {
    checks.push({ code: "no_session", severity: "info", title: "لم تُفتح القاصة في هذا اليوم", detail: "لا توجد جلسة قاصة ولا حركة نقدية مسجلة لهذا اليوم.", count: 0, amountIQD: 0, amountUSD: 0 });
  }
  const advances = deferred.filter((row) => row.kind === "employee_advance");
  if (advances.length > 0) {
    checks.push({ code: "employee_advance", severity: "info", title: "سلف موظفين معتمدة اليوم", detail: "اعتماد السلفة لا يسجل خروج نقد من القاصة. استخدم صرف السلفة المرتبط لتوثيق التسليم؛ إن سبق تسليمها بسحب يدوي فلا تصرفها ثانية، بل وثّق رصيدها السابق مع مرجع السحب.", count: advances.length, amountIQD: advances.reduce((sum, row) => sum + row.amountIQD, 0), amountUSD: 0 });
  }
  if (unknownMethod > 0) {
    checks.push({ code: "unknown_method", severity: "info", title: "طريقة دفع غير معروفة", detail: "تعذر قراءة طريقة الدفع من السجل الأصلي لبعض القيود؛ عُرضت كغير نقدية.", count: unknownMethod, amountIQD: 0, amountUSD: 0 });
  }
  const truncated = input.truncated.till || input.truncated.journal;
  if (truncated) {
    checks.push({ code: "truncated", severity: "warning", title: "عدد الحركات أكبر من حد العرض", detail: "عُرضت أول 3000 حركة فقط من القاصة أو الدفتر؛ الإجماليات قد تكون ناقصة لهذا اليوم.", count: 0, amountIQD: 0, amountUSD: 0 });
  }

  return {
    date,
    generatedAt: input.generatedAt,
    isToday: date === input.today,
    storeName: input.storeName,
    totals: { cash, nonCash, outsideTill: outside, all, withdrawals, deposits },
    byCategory,
    byMethod,
    movements,
    adjustments,
    deferred,
    deferredTotals,
    sessions,
    cashReconciliation,
    checks,
    truncated,
  };
}
