import { z } from "zod";
export type { SalesTillState } from "../shared/saleRules";
import { router, protectedProcedure } from "./trpc";
import { requireAnyPermission, requirePermission, userHasPermission } from "./permissionMiddleware";
import { db, schema } from "./db";
import { eq, and, asc, desc, inArray, sum, count, sql, gte, lte } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { businessDate, isCanonicalBusinessDate, isBusinessDateRangeOrdered } from "../shared/businessDate";

import { cashWriteAmount, cashMinor, cashNumber, assertCashCapacity, cashDifference, displayCashAmount } from "../shared/cashMoney";
import { operationRequestId, withOperation } from "./operationReceipt";
import { operationSettlementDates } from "./operationSettlement";
import { getActiveSession, calculateExpectedBalance, describeSalesTill, addJournalEntry, addCashTransaction } from "./financePostingService";
export { reserveJournalSequence, assertSalesTillOpen, getLiveTillBalance, addJournalEntry, addCashTransaction, requireCashTransaction, describeSalesTill, SALES_TILL_CLOSED_MESSAGE, salesTillStaleMessage, CASH_REGISTER_CLOSED_MESSAGE, cashTillStaleMessage } from "./financePostingService";

const moneyInput = (currency: "IQD" | "USD") => z.number().finite().nonnegative().refine(value => {
  try { cashWriteAmount(value, currency); return true; } catch { return false; }
}, { message: currency === "IQD" ? "الدينار يجب أن يكون عدداً صحيحاً ضمن سعة التخزين" : "الدولار يقبل منزلتين فقط ضمن سعة التخزين" });
const iqdInput = moneyInput("IQD"), usdInput = moneyInput("USD");

function formatIqd(value: number): string {
  return `${Math.abs(Math.round(value)).toLocaleString("en-US")} IQD`;
}

function formatUsd(value: number): string {
  return `${Math.abs(Math.round(value * 100) / 100).toLocaleString("en-US")} USD`;
}

/** Arabic one-line summary of a till difference, e.g. «عجز 5,000 IQD». */
export function describeCashDifference(differenceIQD: number, differenceUSD: number): string {
  differenceIQD = displayCashAmount(differenceIQD, "IQD");
  differenceUSD = displayCashAmount(differenceUSD, "USD");
  const parts: string[] = [];
  if (differenceIQD !== 0) parts.push(`${differenceIQD < 0 ? "عجز" : "فائض"} ${formatIqd(differenceIQD)}`);
  if (differenceUSD !== 0) parts.push(`${differenceUSD < 0 ? "عجز" : "فائض"} ${formatUsd(differenceUSD)}`);
  return parts.length ? parts.join(" و") : "متطابق";
}

/** Notify the store owner that a closed till did not match its records. */
async function notifyCashDifference(params: {
  storeId: string;
  closedByUserId: string;
  closedByName: string;
  sessionId: string;
  sessionDate: string;
  expectedIQD: number;
  actualIQD: number;
  differenceIQD: number;
  differenceUSD: number;
}) {
  const { createStoreNotification, isNotificationEnabled } = await import("./notificationRouter");
  if (!(await isNotificationEnabled(params.storeId, "cash_register_difference"))) return;
  const [store] = await db.select({ ownerOpenId: schema.stores.ownerOpenId }).from(schema.stores)
    .where(eq(schema.stores.id, params.storeId)).limit(1);
  const shortage = params.differenceIQD < 0 || params.differenceUSD < 0;
  await createStoreNotification({
    storeId: params.storeId,
    recipientId: store?.ownerOpenId || null,
    type: "cash_register_difference",
    category: "finance",
    title: `${shortage ? "عجز" : "فائض"} في قاصة ${params.sessionDate}`,
    message: `${describeCashDifference(params.differenceIQD, params.differenceUSD)} — المتوقع ${formatIqd(params.expectedIQD)}، المعدود ${formatIqd(params.actualIQD)}. أغلقها: ${params.closedByName}`,
    relatedEntityId: params.sessionId,
    relatedEntityType: "cash_session",
    actionUrl: "/cash-register",
    priority: shortage ? "high" : "normal",
  });
}

/**
 * Record a cash movement that MUST reach the till. Physical cash cannot be
 * received or paid out while no register session is open: the caller's
 * transaction is rejected instead of saving the business event without its
 * cash effect (which made the till and the cash-flow report wrong).
 */
export const cashRegisterRouter = router({
  // Till status for the sales screen: whether a sale can be recorded now.
  // Carries no balances, so sellers without accounting access can see it.
  salesGate: protectedProcedure.use(requirePermission("salesAdd")).query(async ({ ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    return describeSalesTill(session);
  }),

  // Get current active session
  activeSession: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    if (!session) return null;

    const balances = await calculateExpectedBalance(
      session.id,
      session.openingBalanceIQD,
      session.openingBalanceUSD || "0"
    );

    return { ...session, ...balances };
  }),

  // Till state for an operator who may open/close the till but has no
  // accounting access: session identity and the last closing COUNT (needed to
  // explain an opening gap). Never returns expected balances, movements or
  // totals, so the close stays blind for the operator.
  tillStatus: protectedProcedure.use(requireAnyPermission("accountingView", "cashRegisterOperate")).query(async ({ ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    const [lastClosed] = await db.select({
      sessionDate: schema.cashRegisterSessions.sessionDate,
      closingBalanceIQD: schema.cashRegisterSessions.closingBalanceIQD,
      closingBalanceUSD: schema.cashRegisterSessions.closingBalanceUSD,
      closedBy: schema.cashRegisterSessions.closedBy,
      closedAt: schema.cashRegisterSessions.closedAt,
    }).from(schema.cashRegisterSessions)
      .where(and(
        eq(schema.cashRegisterSessions.storeId, ctx.user.storeId),
        eq(schema.cashRegisterSessions.status, "closed"),
      ))
      .orderBy(desc(schema.cashRegisterSessions.closedAt))
      .limit(1);
    const today = businessDate();
    return {
      session: session ? {
        id: session.id as string,
        sessionDate: session.sessionDate as string,
        openedBy: session.openedBy as string,
        openedAt: session.openedAt as Date,
        isStale: session.sessionDate !== today,
      } : null,
      lastClose: lastClosed && lastClosed.closingBalanceIQD != null ? {
        sessionDate: lastClosed.sessionDate as string,
        iqd: Number(lastClosed.closingBalanceIQD) || 0,
        usd: Number(lastClosed.closingBalanceUSD) || 0,
        closedBy: lastClosed.closedBy ?? null,
        closedAt: lastClosed.closedAt ?? null,
      } : null,
      today,
    };
  }),

  // Open a new session
  openSession: protectedProcedure.use(requireAnyPermission("accountingManage", "cashRegisterOperate")).input(z.object({
    requestId: operationRequestId.optional(),
    openingBalanceIQD: iqdInput,
    openingBalanceUSD: usdInput.optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "cashRegister.openSession", input, async () => {
    // Serialize concurrent opens of the same store: the check below reads "no
    // till open" and the insert follows, so without this lock two requests can
    // both pass the check and leave two open tills (one store, two cash drawers).
    await lockStoreFinance(ctx.user.storeId, tx);
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
    // Plain read on purpose: the store lock above already serializes this. A
    // FOR UPDATE read of an empty result would take an index gap lock that
    // makes unrelated stores' inserts wait on each other (deadlocks).
    const existing = await getActiveSession(ctx.user.storeId, tx);
    if (existing) throw new TRPCError({ code: "CONFLICT", message: "يوجد قاصة مفتوحة بالفعل. أغلقها أولاً." });
    const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const id = nanoid();
    const today = businessDate();
    await tx.insert(schema.cashRegisterSessions).values({
      id, storeId: ctx.user.storeId, openedBy: ctx.user.name || ctx.user.userId, openedByUserId: attribution.userId, openedByEmployeeId: attribution.employeeId, sessionDate: today, status: "open",
      openingBalanceIQD: input.openingBalanceIQD, openingBalanceUSD: String(input.openingBalanceUSD || 0), notes: input.notes,
    });
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "cash_register_open",
      description: `فتح القاصة — رصيد افتتاحي: ${input.openingBalanceIQD.toLocaleString()} IQD`, debitAmountIQD: input.openingBalanceIQD,
      debitAmountUSD: input.openingBalanceUSD || 0, referenceType: "cash_session", referenceId: id, executor: tx,
    });
    return { id, journalEntryId: journalEntry.id };
  }))),

  // Close session
  closeSession: protectedProcedure.use(requireAnyPermission("accountingManage", "cashRegisterOperate")).input(z.object({
    requestId: operationRequestId.optional(),
    closingBalanceIQD: iqdInput,
    closingBalanceUSD: usdInput.optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const mayViewBalances = await userHasPermission(ctx.user, "accountingView");
    let differenceNotification: Parameters<typeof notifyCashDifference>[0] | undefined;
    const result = await db.transaction(async (tx) => withOperation(tx, ctx.user, "cashRegister.closeSession", input, async () => {
    // Locked: a sale still in flight finishes (with its cash movement) before
    // the expected balance is computed, and no sale lands after the close.
    await lockStoreFinance(ctx.user.storeId, tx); // lock order: store finance lock before the till row
    const session = await getActiveSession(ctx.user.storeId, tx, { lock: true });
    if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "لا توجد قاصة مفتوحة" });
    const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
    const balances = await calculateExpectedBalance(session.id, session.openingBalanceIQD, session.openingBalanceUSD || "0", tx);
    const diffIQD = cashDifference(input.closingBalanceIQD, balances.expectedIQD, "IQD");
    const diffUSD = cashDifference(input.closingBalanceUSD || 0, balances.expectedUSD, "USD");
    for (const [value, currency] of [[balances.expectedIQD, "IQD"], [balances.expectedUSD, "USD"], [diffIQD, "IQD"], [diffUSD, "USD"]] as const) {
      try { assertCashCapacity(cashMinor(value, currency), currency, true); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "الرصيد المتوقع أو الفرق يتجاوز سعة التخزين؛ يلزم تسوية موثقة" }); }
    }
    await tx.update(schema.cashRegisterSessions).set({
      status: "closed", closedBy: ctx.user.name || ctx.user.userId, closedByUserId: attribution.userId, closedByEmployeeId: attribution.employeeId, closingBalanceIQD: input.closingBalanceIQD,
      closingBalanceUSD: String(input.closingBalanceUSD || 0), expectedBalanceIQD: balances.expectedIQD,
      expectedBalanceUSD: String(balances.expectedUSD), differenceIQD: diffIQD, differenceUSD: String(diffUSD),
      // Keep the opening count/notes: the closing note is appended, never replaces it.
      notes: [session.notes, input.notes?.trim()].filter((part): part is string => Boolean(part && part.trim())).join("\n") || null,
      closedAt: new Date(),
    }).where(and(eq(schema.cashRegisterSessions.id, session.id), eq(schema.cashRegisterSessions.storeId, ctx.user.storeId), eq(schema.cashRegisterSessions.status, "open")));
    const status = describeCashDifference(diffIQD, diffUSD);
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "cash_register_close",
      description: `إغلاق القاصة — الفعلي: ${formatIqd(input.closingBalanceIQD)} و${formatUsd(input.closingBalanceUSD || 0)} | المتوقع: ${formatIqd(balances.expectedIQD)} و${formatUsd(balances.expectedUSD)} | ${status}`,
      creditAmountIQD: input.closingBalanceIQD, creditAmountUSD: input.closingBalanceUSD || 0,
      referenceType: "cash_session", referenceId: session.id, executor: tx,
    });
    const closed = { sessionId: session.id, sessionDate: session.sessionDate as string, expectedIQD: balances.expectedIQD, expectedUSD: balances.expectedUSD, actualIQD: input.closingBalanceIQD, actualUSD: input.closingBalanceUSD || 0, differenceIQD: diffIQD, differenceUSD: diffUSD, journalEntryId: journalEntry.id };
    if (diffIQD !== 0 || diffUSD !== 0) differenceNotification = { storeId: ctx.user.storeId, closedByUserId: ctx.user.userId, closedByName: ctx.user.name || ctx.user.userId, ...closed };
    // Persist the operator's blind DTO, not privileged balances in a receipt.
    return mayViewBalances ? { ...closed, balancesHidden: false as const } : {
      ...closed, expectedIQD: null, expectedUSD: null, differenceIQD: null, differenceUSD: null, balancesHidden: true as const,
    };
    }));
    // Owner alert on any shortage or surplus (non-critical: the close is
    // already committed, a notification failure must not undo it).
    if (differenceNotification) {
      try {
        await notifyCashDifference(differenceNotification);
      } catch (error) {
        console.warn("[CashRegister] difference notification failed", error);
      }
    }
    // A till operator without accounting access closes blind: they get their
    // own count back, never the expected balance or the difference (the owner
    // is notified of any difference above and reviews it).
    if (!mayViewBalances) {
      return {
        sessionId: result.sessionId,
        sessionDate: result.sessionDate,
        actualIQD: result.actualIQD,
        actualUSD: result.actualUSD,
        expectedIQD: null,
        expectedUSD: null,
        differenceIQD: null,
        differenceUSD: null,
        journalEntryId: result.journalEntryId,
        balancesHidden: true as const,
      };
    }
    return result;
  }),

  // Manual deposit
  deposit: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(),
    amountIQD: iqdInput.optional(),
    amountUSD: usdInput.optional(),
    description: z.string(),
    notes: z.string().optional(),
  }).refine((value) => (value.amountIQD || 0) > 0 || (value.amountUSD || 0) > 0, { message: "أدخل مبلغ إيداع أكبر من صفر" })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "cashRegister.deposit", input, async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
    const cashTransaction = await addCashTransaction({
      storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "deposit", direction: "in",
      amountIQD: input.amountIQD || 0, amountUSD: input.amountUSD || 0, referenceType: "manual", description: input.description, executor: tx,
    });
    const dates = await operationSettlementDates(tx, ctx.user.storeId, businessDate(), cashTransaction);
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "deposit", description: `إيداع في القاصة: ${input.description}`,
      debitAmountIQD: input.amountIQD || 0, debitAmountUSD: input.amountUSD || 0, referenceType: "cash_transaction", referenceId: cashTransaction.id, entryDate: dates.settlementDate!, executor: tx,
    });
    return { success: true, cashTransactionId: cashTransaction.id, journalEntryId: journalEntry.id, ...dates, effectiveDate: dates.settlementDate! };
  }))),

  // Manual withdrawal
  withdraw: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(),
    amountIQD: iqdInput.optional(),
    amountUSD: usdInput.optional(),
    description: z.string(),
    notes: z.string().optional(),
  }).refine((value) => (value.amountIQD || 0) > 0 || (value.amountUSD || 0) > 0, { message: "أدخل مبلغ سحب أكبر من صفر" })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "cashRegister.withdraw", input, async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
    const cashTransaction = await addCashTransaction({
      storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "withdrawal", direction: "out",
      amountIQD: input.amountIQD || 0, amountUSD: input.amountUSD || 0, referenceType: "manual", description: input.description, executor: tx,
    });
    const dates = await operationSettlementDates(tx, ctx.user.storeId, businessDate(), cashTransaction);
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "withdrawal", description: `سحب من القاصة: ${input.description}`,
      creditAmountIQD: input.amountIQD || 0, creditAmountUSD: input.amountUSD || 0, referenceType: "cash_transaction", referenceId: cashTransaction.id, entryDate: dates.settlementDate!, executor: tx,
    });
    return { success: true, cashTransactionId: cashTransaction.id, journalEntryId: journalEntry.id, ...dates, effectiveDate: dates.settlementDate! };
  }))),

  voidManualTransaction: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    reason: z.string().trim().min(3).max(500),
    reversalDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "cashRegister.voidManualTransaction", input, async () => {
    const reversalDate = parseCanonicalBusinessDate(input.reversalDate || businessDate());
    // The effective business date may legitimately be historical. Physical cash
    // settles in today's locked till (enforced centrally by addCashTransaction),
    // and the DTO states both dates instead of silently rewriting either one.
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: reversalDate, executor: tx });
    const [source] = await tx.select().from(schema.cashRegisterTransactions).where(and(
      eq(schema.cashRegisterTransactions.id, input.id),
      eq(schema.cashRegisterTransactions.storeId, ctx.user.storeId),
    )).limit(1);
    if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "حركة القاصة غير موجودة في متجرك" });
    if (source.referenceType !== "manual" || !["deposit", "withdrawal"].includes(source.transactionType)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يمكن عكس الإيداعات والسحوبات اليدوية فقط من هذا المسار" });
    }
    const [existingReversal] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, ctx.user.storeId),
      eq(schema.financialReversals.sourceType, "cash_transaction"),
      eq(schema.financialReversals.sourceId, source.id),
    )).limit(1);
    if (existingReversal) throw new TRPCError({ code: "CONFLICT", message: "تم عكس هذه الحركة مسبقاً" });

    const [sourceJournal] = await tx.select({ id: schema.journalEntries.id }).from(schema.journalEntries).where(and(
      eq(schema.journalEntries.storeId, ctx.user.storeId),
      eq(schema.journalEntries.referenceType, "cash_transaction"),
      eq(schema.journalEntries.referenceId, source.id),
    )).limit(1);
    const reversalId = nanoid();
    const reversalDirection = source.direction === "in" ? "out" : "in";
    const reversalTransaction = await addCashTransaction({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: `${source.transactionType}_reversal`,
      direction: reversalDirection,
      amountIQD: source.amountIQD || 0,
      amountUSD: Number(source.amountUSD || 0),
      currency: source.currency,
      referenceType: "financial_reversal",
      referenceId: reversalId,
      description: `عكس حركة القاصة اليدوية: ${input.reason}`,
      executor: tx,
    });

    const reversalJournal = await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: `${source.transactionType}_reversal`,
      description: `عكس حركة القاصة اليدوية: ${input.reason}`,
      debitAmountIQD: reversalDirection === "in" ? source.amountIQD || 0 : 0,
      creditAmountIQD: reversalDirection === "out" ? source.amountIQD || 0 : 0,
      debitAmountUSD: reversalDirection === "in" ? Number(source.amountUSD || 0) : 0,
      creditAmountUSD: reversalDirection === "out" ? Number(source.amountUSD || 0) : 0,
      referenceType: "financial_reversal",
      referenceId: reversalId,
      entryDate: reversalDate,
      executor: tx,
    });
    await tx.insert(schema.financialReversals).values({
      id: reversalId,
      storeId: ctx.user.storeId,
      sourceType: "cash_transaction",
      sourceId: source.id,
      reversalDate,
      reason: input.reason,
      amountIQD: source.amountIQD || 0,
      amountUSD: String(source.amountUSD || 0),
      sourceCashTransactionId: source.id,
      sourceJournalEntryId: sourceJournal?.id || null,
      reversalCashTransactionId: reversalTransaction.id,
      reversalJournalEntryId: reversalJournal.id,
      reversedBy: ctx.user.userId,
    });
    return { success: true, reversalId, reversalDate, settlementDate: businessDate(), reversalCashTransactionId: reversalTransaction.id, reversalJournalEntryId: reversalJournal.id };
  }))),

  // List transactions for current session
  transactions: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    sessionId: z.string().optional(),
    limit: z.number().default(50),
  }).optional()).query(async ({ input, ctx }) => {
    let sessionId = input?.sessionId;
      if (!sessionId) {
        const session = await getActiveSession(ctx.user.storeId);
        if (!session) return [];
        sessionId = session.id;
      }
      if (!sessionId) return [];

      return db.select().from(schema.cashRegisterTransactions)
      .where(and(
        eq(schema.cashRegisterTransactions.sessionId, sessionId),
        eq(schema.cashRegisterTransactions.storeId, ctx.user.storeId)
      ))
      .orderBy(desc(schema.cashRegisterTransactions.createdAt))
      .limit(input?.limit || 50);
  }),

  // Session history
  history: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    limit: z.number().default(30),
    offset: z.number().default(0),
  }).optional()).query(async ({ input, ctx }) => {
    return db.select().from(schema.cashRegisterSessions)
      .where(eq(schema.cashRegisterSessions.storeId, ctx.user.storeId))
      .orderBy(desc(schema.cashRegisterSessions.openedAt))
      .limit(input?.limit || 30)
      .offset(input?.offset || 0);
  }),

  // Daily summary
  dailySummary: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    date: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const date = input?.date || businessDate();

    // Every till session of the business day, oldest first. A store can close
    // and reopen the till several times a day, so the summary never picks one
    // arbitrary session: movements are totalled across all of them, `sessions`
    // lists each one with its own expected balances (the opening of a later
    // session is the carry-over of the earlier one, so balances are never
    // added together), and `session`/`balances` keep describing the latest one.
    const daySessions = await db.select().from(schema.cashRegisterSessions)
      .where(and(
        eq(schema.cashRegisterSessions.storeId, ctx.user.storeId),
        eq(schema.cashRegisterSessions.sessionDate, date)
      ))
      // Same-second ties: a closed session precedes the open one (only one
      // session can be open), then closing time, then id for a stable order.
      .orderBy(
        asc(schema.cashRegisterSessions.openedAt),
        sql`(${schema.cashRegisterSessions.status} = 'open')`,
        asc(schema.cashRegisterSessions.closedAt),
        asc(schema.cashRegisterSessions.id),
      );
    if (daySessions.length === 0) return null;
    const session = daySessions[daySessions.length - 1];
    const breakdown = await db.select({
      transactionType: schema.cashRegisterTransactions.transactionType,
      direction: schema.cashRegisterTransactions.direction,
      totalIQD: sum(schema.cashRegisterTransactions.amountIQD),
      totalUSD: sum(schema.cashRegisterTransactions.amountUSD),
      txnCount: count(),
    }).from(schema.cashRegisterTransactions)
      .where(and(
        eq(schema.cashRegisterTransactions.storeId, ctx.user.storeId),
        inArray(schema.cashRegisterTransactions.sessionId, daySessions.map((row) => row.id)),
      ))
      .groupBy(schema.cashRegisterTransactions.transactionType, schema.cashRegisterTransactions.direction);
    const sessions = await Promise.all(daySessions.map(async (row) => ({
      ...row,
      balances: await calculateExpectedBalance(row.id, row.openingBalanceIQD, row.openingBalanceUSD || "0"),
    })));
    const balances = sessions[sessions.length - 1].balances;
    return {
      session,
      sessions,
      balances,
      breakdown: breakdown.map(b => ({
        type: b.transactionType,
        direction: b.direction,
        totalIQD: cashNumber(cashMinor(b.totalIQD, "IQD"), "IQD"),
        totalUSD: cashNumber(cashMinor(b.totalUSD, "USD"), "USD"),
        count: Number(b.txnCount) || 0,
      })),
    };
  }),
  // General journal (دفتر اليومية). Gated by its own permission so a branch
  // manager can run cash/expenses without seeing the sequential ledger.
  // Filters run in SQL so search covers the whole period, not one page, and
  // period totals are aggregated per currency over every matching entry.
  journal: protectedProcedure.use(requirePermission("journalView")).input(z.object({
    search: z.string().trim().max(120).optional(),
    entryType: z.string().trim().max(60).optional(),
    dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    limit: z.number().int().min(1).max(500).default(100),
  }).refine(value => isBusinessDateRangeOrdered(value.dateFrom, value.dateTo), { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية", path: ["dateTo"] })).query(async ({ input, ctx }) => {
    const je = schema.journalEntries;
    const conditions = [eq(je.storeId, ctx.user.storeId)];
    if (input.entryType) conditions.push(eq(je.entryType, input.entryType));
    if (input.dateFrom) conditions.push(gte(je.entryDate, input.dateFrom));
    if (input.dateTo) conditions.push(lte(je.entryDate, input.dateTo));
    if (input.search) {
      const pattern = `%${input.search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const searchConditions = [
        sql`${je.description} LIKE ${pattern}`,
        sql`${je.relatedParty} LIKE ${pattern}`,
      ];
      const sequence = input.search.replace(/^#/, "");
      if (/^\d{1,9}$/.test(sequence)) searchConditions.push(eq(je.sequenceNumber, Number(sequence)));
      conditions.push(sql`(${sql.join(searchConditions, sql` OR `)})`);
    }
    const where = and(...conditions);

    const [rows, totalsRows, typeRows] = await Promise.all([
      db.select().from(je).where(where)
        .orderBy(desc(je.sequenceNumber))
        .limit(input.limit + 1),
      db.select({
        count: count(),
        debitIQD: sql<string>`COALESCE(SUM(${je.debitAmountIQD}), 0)`,
        creditIQD: sql<string>`COALESCE(SUM(${je.creditAmountIQD}), 0)`,
        debitUSD: sql<string>`COALESCE(SUM(${je.debitAmountUSD}), 0)`,
        creditUSD: sql<string>`COALESCE(SUM(${je.creditAmountUSD}), 0)`,
      }).from(je).where(where),
      db.selectDistinct({ entryType: je.entryType }).from(je)
        .where(eq(je.storeId, ctx.user.storeId)),
    ]);

    const totals = totalsRows[0];
    const exactTotal = (value: string | number | null | undefined, currency: "IQD" | "USD") => cashNumber(cashMinor(value, currency), currency);
    return {
      entries: rows.slice(0, input.limit),
      hasMore: rows.length > input.limit,
      totals: {
        count: Number(totals?.count) || 0,
        debitIQD: exactTotal(totals?.debitIQD, "IQD"),
        creditIQD: exactTotal(totals?.creditIQD, "IQD"),
        debitUSD: exactTotal(totals?.debitUSD, "USD"),
        creditUSD: exactTotal(totals?.creditUSD, "USD"),
      },
      entryTypes: typeRows.map((row) => row.entryType).filter(Boolean).sort(),
    };
  }),

});
