import { TRPCError } from "@trpc/server";
import { eq, and, desc, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { businessDate } from "../shared/businessDate";
import { describeSalesTill as describeSharedSalesTill, type SalesTillState } from "../shared/saleRules";
import { cashWriteAmount, exactCashBalances, type CashCurrency } from "../shared/cashMoney";
import type * as defaultSchema from "../drizzle/schema";
import type { lockStoreFinance as defaultLock } from "./storeFinanceLock";
import type { resolveOperationalAttribution as defaultAttribution } from "./operationalAttribution";
import type { assertAccountingPeriodOpen as defaultPeriodGuard, parseCanonicalBusinessDate as defaultDateParser } from "./accountingPeriodGuard";
import type { DatabaseExecutor, ReadExecutor, TransactionExecutor } from "./financePostingExecutor";
export type { DatabaseExecutor, ReadExecutor, TransactionExecutor } from "./financePostingExecutor";
import { assertPostingTransaction, runPostingTransaction } from "./v6GFinanceOwnership";

export type FinancePostingDependencies = {
  db: DatabaseExecutor;
  schema: typeof defaultSchema;
  lockStoreFinance: typeof defaultLock;
  resolveOperationalAttribution: typeof defaultAttribution;
  assertAccountingPeriodOpen: typeof defaultPeriodGuard;
  parseCanonicalBusinessDate: typeof defaultDateParser;
};

/** A FOR UPDATE read must retain its lock on the caller's transaction. */
type ActiveSessionArguments =
  | [storeId: string, executor?: ReadExecutor, options?: { lock?: false }]
  | [storeId: string, executor: TransactionExecutor, options: { lock: boolean }];

function validateAmount(value: number | undefined, currency: CashCurrency): number {
  try { return cashWriteAmount(value, currency); }
  catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "مبلغ غير صالح" }); }
}

/** No transport or IO at import time. Tests inject an isolated transactional executor. */
export function createFinancePostingService(dependencies: FinancePostingDependencies) {
const { db, schema, lockStoreFinance, resolveOperationalAttribution, assertAccountingPeriodOpen, parseCanonicalBusinessDate } = dependencies;
function affectedRowCount(result: any): number {
  return Number((Array.isArray(result) ? result[0]?.affectedRows : result?.affectedRows) ?? 0);
}

function isMissingTableError(error: any): boolean {
  for (let e = error, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (e.errno === 1146 || e.code === "ER_NO_SUCH_TABLE") return true;
  }
  return false;
}

let missingCounterWarned = false;

/**
 * Reserve the next journal sequence number for a store. Must run inside the
 * posting transaction.
 *
 * One INSERT ... ON DUPLICATE KEY UPDATE creates the store's counter (seeded
 * from its highest existing number, so numbering continues) or increments it.
 * It locks only the counter row and keeps the lock until commit, so concurrent
 * postings queue on it; it takes no gap lock, so first postings of a new store
 * cannot deadlock each other on MySQL, and it behaves the same on TiDB.
 * Reading the row afterwards returns this transaction's own write.
 *
 * Self-correction: if entries were written without the counter (the previous
 * release during a deploy window, or a restore of older data), the reserved
 * number may already be used; the still-locked counter is then moved past the
 * highest existing number. The unique (store_id, sequence_number) index is the
 * final guard.
 */
async function reserveJournalSequence(storeId: string, executor: TransactionExecutor): Promise<number> {
  assertPostingTransaction(executor, db);
  const [top] = await executor.select({ seq: sql<number | null>`MAX(${schema.journalEntries.sequenceNumber})` })
    .from(schema.journalEntries)
    .where(eq(schema.journalEntries.storeId, storeId));
  const highestExisting = Number(top?.seq) || 0;
  if (!Number.isInteger(highestExisting) || highestExisting < 0 || highestExisting >= 2_147_483_647) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تجاوز تسلسل اليومية سعة التخزين" });
  }
  let affected: number;
  try {
    affected = affectedRowCount(await executor.execute(sql`INSERT INTO journal_sequences (store_id, last_sequence, updated_at) VALUES (${storeId}, ${highestExisting + 1}, NOW()) ON DUPLICATE KEY UPDATE last_sequence = last_sequence + 1, updated_at = NOW()`));
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
    // Migration 0061 not applied yet (deploy ordering): keep the previous
    // numbering so postings never stop; the counter takes over once it exists.
    if (!missingCounterWarned) {
      missingCounterWarned = true;
      console.warn("[Journal] journal_sequences table missing; apply migration 0061. Using legacy numbering.");
    }
    return highestExisting + 1;
  }
  const [row] = await executor.select({ lastSequence: schema.journalSequences.lastSequence })
    .from(schema.journalSequences)
    .where(eq(schema.journalSequences.storeId, storeId))
    .limit(1);
  let seq = Number(row?.lastSequence);
  if (affected < 1 || !Number.isInteger(seq) || seq < 1 || seq > 2_147_483_647) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر حجز رقم القيد اليومي" });
  }
  if (seq <= highestExisting) {
    seq = highestExisting + 1;
    await executor.update(schema.journalSequences)
      .set({ lastSequence: seq, updatedAt: new Date() })
      .where(eq(schema.journalSequences.storeId, storeId));
  }
  return seq;
}

// Helper: the store's open session (latest). With `lock`, the row is locked
// FOR UPDATE until the caller's transaction ends, so a sale and a close of
// the same session never interleave.
async function getActiveSession(...[storeId, executor = db, options = {}]: ActiveSessionArguments) {
  if (options.lock) assertPostingTransaction(executor, db);
  const query = executor.select().from(schema.cashRegisterSessions)
    .where(and(
      eq(schema.cashRegisterSessions.storeId, storeId),
      eq(schema.cashRegisterSessions.status, "open")
    ))
    .orderBy(desc(schema.cashRegisterSessions.openedAt));
  const [session] = await (options.lock ? query.for("update") : query).limit(1);
  return session || null;
}

/**
 * Every sale (cash, electronic, credit, instalment or delivery) needs today's
 * till open, so each business day's sales sit inside one counted session.
 * Must run inside the sale transaction: the session row stays locked until
 * the sale commits, so a concurrent close waits for the sale (and its cash
 * movement) instead of computing the expected balance without it.
 */
async function assertSalesTillOpen(storeId: string, executor: TransactionExecutor): Promise<{ sessionId: string }> {
  assertPostingTransaction(executor, db);
  await lockStoreFinance(storeId, executor);
  const session = await getActiveSession(storeId, executor, { lock: true });
  const till = describeSalesTill(session);
  if (till.state === "closed") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: SALES_TILL_CLOSED_MESSAGE });
  }
  if (till.state === "stale") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: salesTillStaleMessage(till.sessionDate) });
  }
  return { sessionId: session!.id };
}

// Helper: calculate expected balance from transactions
async function calculateExpectedBalance(sessionId: string, openingIQD: string | number, openingUSD: string | number, executor: ReadExecutor = db) {
  const txns = await executor.select({
    totalInIQD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_iqd ELSE 0 END), 0)`,
    totalOutIQD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_iqd ELSE 0 END), 0)`,
    totalInUSD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_usd ELSE 0 END), 0)`,
    totalOutUSD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_usd ELSE 0 END), 0)`,
  }).from(schema.cashRegisterTransactions)
    .where(eq(schema.cashRegisterTransactions.sessionId, sessionId));

  return exactCashBalances(openingIQD, openingUSD, txns[0]);
}

/**
 * Live till figure for screens that only need "is a till open and what should
 * it hold": the store's open session with its expected balances computed from
 * the till ledger (never the `expected_balance_*` columns, which are written
 * only when the till is closed and read as 0 while it is open).
 */
async function getLiveTillBalance(storeId: string, executor: ReadExecutor = db) {
  const session = await getActiveSession(storeId, executor);
  if (!session) return null;
  const balances = await calculateExpectedBalance(session.id, session.openingBalanceIQD, session.openingBalanceUSD || "0", executor);
  return { session, ...balances };
}
// Helper: add journal entry
async function addJournalEntry(params: {
  storeId: string;
  userId: string;
  entryType: string;
  description: string;
  debitAmountIQD?: number;
  creditAmountIQD?: number;
  debitAmountUSD?: number;
  creditAmountUSD?: number;
  referenceType?: string;
  referenceId?: string;
  relatedParty?: string;
  entryDate?: string;
  executor?: TransactionExecutor;
}): Promise<{ id: string; sequenceNumber: number }> {
  if (!params.executor || Object.is(params.executor, db)) {
    // Sequence reservation relies on the counter-row lock held until commit;
    // a pooled autocommit executor would run each statement separately.
    return db.transaction(async (tx) => {
      await lockStoreFinance(params.storeId, tx);
      return addJournalEntry({ ...params, executor: tx });
    });
  }
  assertPostingTransaction(params.executor, db);
  const executor = params.executor!;
  const debitAmountIQD = validateAmount(params.debitAmountIQD, "IQD");
  const creditAmountIQD = validateAmount(params.creditAmountIQD, "IQD");
  const debitAmountUSD = validateAmount(params.debitAmountUSD, "USD");
  const creditAmountUSD = validateAmount(params.creditAmountUSD, "USD");
  const entryDate = params.entryDate
    ? parseCanonicalBusinessDate(params.entryDate)
    : businessDate();
  // Explicit transaction consumers hold the store/till locks before this
  // counter reservation. Do not reacquire earlier locks after the till lock.
  const attribution = await resolveOperationalAttribution({ storeId: params.storeId, userId: params.userId, executor });
  const nextSeq = await reserveJournalSequence(params.storeId, executor);

  const entryId = nanoid();
  await executor.insert(schema.journalEntries).values({
    id: entryId,
    storeId: params.storeId,
    userId: params.userId,
    employeeId: attribution.employeeId,
    sequenceNumber: nextSeq,
    entryDate,
    entryType: params.entryType,
    description: params.description,
    debitAmountIQD,
    creditAmountIQD,
    debitAmountUSD: String(debitAmountUSD),
    creditAmountUSD: String(creditAmountUSD),
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    relatedParty: params.relatedParty,
  });
  return { id: entryId, sequenceNumber: nextSeq };
}

/**
 * Cash register movement (called from other routers too).
 *
 * The till session is read FOR UPDATE and the row stays locked until the
 * caller's transaction ends, so a movement can never be written into a till
 * that a concurrent close has already counted, and a close waits for every
 * movement still in flight. Without a caller transaction the movement runs in
 * its own short transaction so the lock still covers the insert.
 * Lock order: store finance row, till session, then journal counter (see
 * storeFinanceLock.ts). Closed or non-current tills reject the entire caller
 * transaction, never save the source event while silently skipping its cash.
 */
async function addCashTransaction(params: {
  storeId: string;
  userId: string;
  transactionType: string;
  direction: "in" | "out";
  amountIQD: number;
  amountUSD?: number;
  currency?: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  /** Optional guidance for a closed till; stale-day guidance is always central. */
  closedMessage?: string;
  executor?: TransactionExecutor;
}): Promise<{ id: string; sessionId: string }> {
  if (!params.executor || Object.is(params.executor, db)) {
    return db.transaction((tx) => addCashTransaction({ ...params, executor: tx }));
  }
  assertPostingTransaction(params.executor, db);
  const executor = params.executor!;
  const amountIQD = validateAmount(params.amountIQD, "IQD");
  const amountUSD = validateAmount(params.amountUSD, "USD");
  if (params.currency !== undefined && params.currency !== "IQD" && params.currency !== "USD") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "عملة القاصة يجب أن تكون IQD أو USD" });
  }
  await lockStoreFinance(params.storeId, executor);
  const session = await getActiveSession(params.storeId, executor, { lock: true });
  if (!session) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: params.closedMessage || CASH_REGISTER_CLOSED_MESSAGE });
  }
  const attribution = await resolveOperationalAttribution({ storeId: params.storeId, userId: params.userId, executor });
  // Check after all awaited reads: attribution may span Baghdad midnight too.
  const till = describeSalesTill(session);
  if (till.state !== "open") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: cashTillStaleMessage(till.sessionDate) });
  }
  // Validate the actual settlement day after awaited reads too. Do not rewrite
  // the caller's legitimate historic document/journal date.
  await assertAccountingPeriodOpen({ storeId: params.storeId, effectiveDate: till.today, executor });
  if (describeSalesTill(session).state !== "open") throw new TRPCError({ code: "PRECONDITION_FAILED", message: cashTillStaleMessage(till.sessionDate) });
  const transactionId = nanoid();
  await executor.insert(schema.cashRegisterTransactions).values({
    id: transactionId,
    storeId: params.storeId,
    sessionId: session.id,
    userId: params.userId,
    employeeId: attribution.employeeId,
    transactionType: params.transactionType,
    direction: params.direction,
    amountIQD,
    amountUSD: String(amountUSD),
    currency: params.currency || "IQD",
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    description: params.description,
  });
  return { id: transactionId, sessionId: session.id };
}

async function requireCashTransaction(
  params: Parameters<typeof addCashTransaction>[0] & { closedMessage?: string },
): Promise<{ id: string; sessionId: string }> {
  return addCashTransaction(params);
}

function writeInCallerTransaction<P extends { executor?: TransactionExecutor }, R>(run: (params: P) => Promise<R>) {
  return (params: P): Promise<R> => params.executor && !Object.is(params.executor, db)
    ? runPostingTransaction(params.executor, () => run(params))
    : run(params);
}

return {
  reserveJournalSequence: (storeId: string, executor: TransactionExecutor) => runPostingTransaction(executor, () => reserveJournalSequence(storeId, executor)),
  getActiveSession, describeSalesTill,
  assertSalesTillOpen: (storeId: string, executor: TransactionExecutor) => runPostingTransaction(executor, () => assertSalesTillOpen(storeId, executor)),
  calculateExpectedBalance, getLiveTillBalance,
  addJournalEntry: writeInCallerTransaction(addJournalEntry),
  addCashTransaction: writeInCallerTransaction(addCashTransaction),
  requireCashTransaction: writeInCallerTransaction(requireCashTransaction),
  salesTillStaleMessage, cashTillStaleMessage,
};
}

// Legacy no-executor callers still get one atomic transaction. Merely importing
// this module (or using the injected factory) never constructs pool/cache/Redis.
let defaultService: Promise<ReturnType<typeof createFinancePostingService>> | undefined;
function postingService() {
  return defaultService ??= Promise.all([
    import("./db"), import("./storeFinanceLock"), import("./operationalAttribution"), import("./accountingPeriodGuard"),
  ]).then(([database, lock, attribution, period]) => createFinancePostingService({ ...database, ...lock, ...attribution, ...period }))
    .catch((error) => { defaultService = undefined; throw error; });
}
export async function reserveJournalSequence(...args: Parameters<ReturnType<typeof createFinancePostingService>["reserveJournalSequence"]>) {
  return (await postingService()).reserveJournalSequence(...args);
}
export async function getActiveSession(...args: Parameters<ReturnType<typeof createFinancePostingService>["getActiveSession"]>) {
  return (await postingService()).getActiveSession(...args);
}
export async function assertSalesTillOpen(...args: Parameters<ReturnType<typeof createFinancePostingService>["assertSalesTillOpen"]>) {
  return (await postingService()).assertSalesTillOpen(...args);
}
export async function calculateExpectedBalance(...args: Parameters<ReturnType<typeof createFinancePostingService>["calculateExpectedBalance"]>) {
  return (await postingService()).calculateExpectedBalance(...args);
}
export async function getLiveTillBalance(...args: Parameters<ReturnType<typeof createFinancePostingService>["getLiveTillBalance"]>) {
  return (await postingService()).getLiveTillBalance(...args);
}
export async function addJournalEntry(...args: Parameters<ReturnType<typeof createFinancePostingService>["addJournalEntry"]>) {
  return (await postingService()).addJournalEntry(...args);
}
export async function addCashTransaction(...args: Parameters<ReturnType<typeof createFinancePostingService>["addCashTransaction"]>) {
  return (await postingService()).addCashTransaction(...args);
}
export async function requireCashTransaction(...args: Parameters<ReturnType<typeof createFinancePostingService>["requireCashTransaction"]>) {
  return (await postingService()).requireCashTransaction(...args);
}
export function describeSalesTill(session: Parameters<typeof describeSharedSalesTill>[0], today = businessDate()): SalesTillState {
  const till = describeSharedSalesTill(session, today);
  return session && till.sessionDate !== today ? { ...till, state: "stale" } : till;
}
export const SALES_TILL_CLOSED_MESSAGE = "القاصة مغلقة: لا يُسجَّل أي بيع قبل فتح قاصة اليوم. افتح القاصة (أو اطلب ذلك من المسؤول) ثم أعد المحاولة";
export function salesTillStaleMessage(sessionDate: string | null): string {
  return `قاصة يوم ${sessionDate || "سابق"} ما زالت مفتوحة: أغلقها بعد عدّ النقد ثم افتح قاصة اليوم قبل تسجيل أي بيع`;
}
export const CASH_REGISTER_CLOSED_MESSAGE = "القاصة مغلقة: افتح قاصة اليوم بعد عدّ النقد أولاً ثم أعد تنفيذ العملية النقدية، أو اختر طريقة دفع غير نقدية";
export function cashTillStaleMessage(sessionDate: string | null): string {
  return `القاصة المفتوحة بتاريخ ${sessionDate || "غير محدد"} ليست قاصة يوم بغداد الحالي (${businessDate()}): عُدّ النقد وأغلق هذه القاصة ثم افتح قاصة اليوم قبل أي قبض أو صرف نقدي جديد`;
}
