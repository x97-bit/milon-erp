import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db, schema } from "./db";
import { protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { sanitizeInput } from "./schemas";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { assertDebtProfileSelection } from "./customerSaleIdentity";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { businessDate } from "../shared/businessDate";
import { isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import { debtPaymentMoneyType } from "../shared/debtDirection";
import { assertDebtAmountForCurrency, decimalNumberToMinor, decimalStringToMinor, minorToDecimal, minorToNumber } from "./debtAccountLedger";

const namespace = "debt-payment-correction-v1";
const digest = (values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 40);
export const debtPaymentReversalId = (storeId: string, debtId: string, paymentId: string) =>
  `dpay-reversal-${digest([namespace, storeId, debtId, paymentId])}`;
export const debtPaymentCorrectionRequestId = (storeId: string, requestId: string) =>
  `drev-${digest([namespace, storeId, requestId.toLowerCase()])}`;
const replacementIdFor = (reversalId: string) => `dpay-replacement-${digest([namespace, reversalId])}`;
function conflict(message: string): never { throw new TRPCError({ code: "CONFLICT", message }); }
const methodOf = (payment: { paymentMethod?: string | null }) => payment.paymentMethod || "cash";

/** Syntactic candidate ONLY. Projections can hide refunds, invoice downpayments,
 * and already reversed receipts. Authorization, period, balance and original
 * cash/journal proof are ALWAYS checked by correctPayment, not by the UI. */
export function isStandaloneDebtPaymentCorrectionCandidate(
  payment: { id: string; amount: string | number; paymentMethod?: string | null },
  reversedPaymentIds: ReadonlySet<string> = new Set(),
): boolean {
  try {
    return /^dpay-(?:[A-Za-z0-9_-]{10}|replacement-[a-f0-9]{40})$/.test(payment.id)
      && decimalStringToMinor(payment.amount) > 0n
      && ["cash", "transfer", "card"].includes(methodOf(payment))
      && !reversedPaymentIds.has(payment.id);
  } catch { return false; }
}

const expectedMoney = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, "المبلغ المتوقع يجب أن يكون نصاً عشرياً دقيقاً");
export const debtPaymentCorrectionInput = z.object({
  debtId: z.string().trim().min(1).max(64),
  paymentId: z.string().trim().min(1).max(64),
  requestId: z.string().uuid().transform(value => value.toLowerCase()),
  reason: z.string().max(500).transform(sanitizeInput).pipe(z.string().min(3, "اكتب سبباً واضحاً لعكس الدفعة")),
  expectedPaidAmount: expectedMoney,
  expectedTotalAmount: expectedMoney,
  customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
  replacementAmount: z.number().finite().positive().max(Number("999999999999.99"))
    .refine(value => Number(value.toFixed(2)) === value, "يجب ألا يزيد المبلغ عن منزلتين عشريتين").optional(),
}).strict();

function auditOf(notes: string | null | undefined): any {
  try { return JSON.parse(notes || ""); } catch { conflict("سجل عكس الدفعة غير صالح"); }
}

/** Exact storage bounds: IQD finance columns are signed INT, USD decimal(12,2).
 * Debt DECIMAL(14,2) is wider; silently overflowing the finance evidence is forbidden. */
function assertPostable(currency: string, amount: bigint) {
  if (amount <= 0n || (currency === "IQD" && (amount % 100n !== 0n || amount > 214748364700n))
    || (currency === "USD" && amount > 999999999999n)) {
    conflict("مبلغ الدفعة لا يمكن تمثيله بدقة في أعمدة القاصة واليومية");
  }
}

async function receiptEvidence(tx: any, storeId: string, debt: any, payment: any, amount: bigint, incoming: boolean, entryType: string) {
  const journals = await tx.select().from(schema.journalEntries).where(and(
    eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "debt_payment"),
    eq(schema.journalEntries.referenceId, payment.id),
  ));
  const cash = await tx.select().from(schema.cashRegisterTransactions).where(and(
    eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "debt_payment"),
    eq(schema.cashRegisterTransactions.referenceId, payment.id),
  ));
  const iqd = debt.currency === "IQD" ? amount : 0n;
  const usd = debt.currency === "USD" ? amount : 0n;
  const [journal] = journals;
  if (journals.length !== 1 || !journal.id || journal.storeId !== storeId
    || journal.referenceType !== "debt_payment" || journal.referenceId !== payment.id
    || journal.entryType !== entryType || journal.entryDate !== payment.paymentDate
    || decimalStringToMinor(journal.debitAmountIQD) !== (incoming ? iqd : 0n)
    || decimalStringToMinor(journal.creditAmountIQD) !== (incoming ? 0n : iqd)
    || decimalStringToMinor(journal.debitAmountUSD) !== (incoming ? usd : 0n)
    || decimalStringToMinor(journal.creditAmountUSD) !== (incoming ? 0n : usd)) {
    conflict("دليل اليومية للدفعة مفقود أو غير مطابق للمبلغ والاتجاه");
  }
  if (methodOf(payment) !== "cash") {
    if (cash.length) conflict("الدفعة غير النقدية مرتبطة بحركة قاصة غير صحيحة");
    return { journal, cash: null };
  }
  const [movement] = cash;
  if (cash.length !== 1 || !movement.id || movement.storeId !== storeId
    || movement.referenceType !== "debt_payment" || movement.referenceId !== payment.id
    || movement.transactionType !== entryType || movement.direction !== (incoming ? "in" : "out")
    || movement.currency !== debt.currency || decimalStringToMinor(movement.amountIQD) !== iqd
    || decimalStringToMinor(movement.amountUSD) !== usd) {
    conflict("دليل القاصة للدفعة مفقود أو غير مطابق للمبلغ والاتجاه");
  }
  const [session] = await tx.select().from(schema.cashRegisterSessions).where(and(
    eq(schema.cashRegisterSessions.id, movement.sessionId), eq(schema.cashRegisterSessions.storeId, storeId),
  )).limit(1);
  if (!session || session.id !== movement.sessionId || session.storeId !== storeId) conflict("جلسة دليل القاصة غير موجودة في المتجر");
  return { journal, cash: movement };
}

export const correctPaymentProcedure = protectedProcedure
  // Store owners have these permissions by the application's role policy.
  // Platform admin/root and fully privileged employees are deliberately excluded.
  .use(async ({ ctx, next }) => {
    if (ctx.user.role !== "store_admin") throw new TRPCError({ code: "FORBIDDEN", message: "عكس دفعة الدين مخصص لمدير المتجر فقط" });
    return next({ ctx });
  })
  .use(requirePermission("debtsManage", "accountingManage"))
  .input(debtPaymentCorrectionInput)
  .mutation(async ({ ctx, input }) => db.transaction(async tx => {
    const storeId = ctx.user.storeId;
    await lockStoreFinance(storeId, tx);
    // No plain snapshot read precedes this current/locking debt read. The
    // finance lock serializes same-store period/till posting and the debt lock
    // serializes every balance writer. Child evidence is scoped after ownership.
    const [debt] = await tx.select().from(schema.debts).where(and(
      eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, storeId),
    )).limit(1).for("update");
    if (!debt || debt.storeId !== storeId) throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
    assertDebtProfileSelection(debt, input.customerProfileId);
    if (!["IQD", "USD"].includes(debt.currency) || !["receivable", "payable"].includes(debt.direction)) conflict("عملة الدين أو اتجاهه غير صالح للعكس");
    const expectedPaid = decimalStringToMinor(input.expectedPaidAmount);
    const expectedTotal = decimalStringToMinor(input.expectedTotalAmount);
    const replacement = input.replacementAmount === undefined ? 0n : decimalNumberToMinor(input.replacementAmount);
    if (replacement > 0n) {
      assertDebtAmountForCurrency(debt.currency, input.replacementAmount!, "الدفعة البديلة");
      assertPostable(debt.currency, replacement);
    }
    const reversalPaymentId = debtPaymentReversalId(storeId, debt.id, input.paymentId);
    const reversalId = debtPaymentCorrectionRequestId(storeId, input.requestId);
    const replacementPaymentId = replacement > 0n ? replacementIdFor(reversalPaymentId) : null;
    const requestHash = createHash("sha256").update(JSON.stringify({ namespace, storeId, debtId: debt.id,
      paymentId: input.paymentId, requestId: input.requestId, actorUserId: ctx.user.userId,
      reason: input.reason, expectedPaidAmount: minorToDecimal(expectedPaid), expectedTotalAmount: minorToDecimal(expectedTotal),
      customerProfileId: input.customerProfileId || null, replacementAmount: replacement > 0n ? minorToDecimal(replacement) : null,
    })).digest("hex");
    const payments = await tx.select().from(schema.debtPayments).where(eq(schema.debtPayments.debtId, debt.id));
    const original = payments.find((row: any) => row.id === input.paymentId);
    if (!original || original.debtId !== debt.id) throw new TRPCError({ code: "NOT_FOUND", message: "الدفعة غير موجودة في حساب الدين" });
    if (!isStandaloneDebtPaymentCorrectionCandidate(original) || !isCanonicalFinancialDate(original.paymentDate)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "يمكن عكس دفعة دين مستقلة موثقة فقط، وليس دفعة فاتورة أو رداً سابقاً" });
    }
    const originalAmount = decimalStringToMinor(original.amount);
    assertPostable(debt.currency, originalAmount);
    const incoming = debt.direction === "receivable";
    const moneyType = debtPaymentMoneyType(debt.direction === "payable" ? "payable" : "receivable");
    const originalEvidence = await receiptEvidence(tx, storeId, debt, original, originalAmount, incoming, moneyType);
    const [existingRequest] = await tx.select().from(schema.financialReversals).where(and(
      eq(schema.financialReversals.id, reversalId), eq(schema.financialReversals.storeId, storeId),
    )).limit(1);
    const [existingSource] = await tx.select().from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, "debt_payment"),
      eq(schema.financialReversals.sourceId, original.id),
    )).limit(1);
    const saved = payments.find((row: any) => row.id === reversalPaymentId);
    if (existingRequest || existingSource || saved) {
      if (!existingRequest || !existingSource || existingSource.id !== reversalId || !saved) conflict("تم عكس الدفعة سابقاً أو استُخدم معرّف الطلب لمحتوى آخر");
      const audit = auditOf(saved.notes);
      const newPaid = expectedPaid - originalAmount + replacement;
      const newRemaining = expectedTotal - newPaid;
      if (!audit || audit.kind !== "debt_payment_reversal" || audit.version !== 1 || audit.requestHash !== requestHash
        || audit.requestId !== input.requestId || audit.actorUserId !== ctx.user.userId || audit.reason !== input.reason
        || audit.originalPaymentId !== original.id || audit.reversalId !== reversalId
        || audit.currency !== debt.currency || audit.direction !== debt.direction
        || audit.replacementPaymentId !== replacementPaymentId || audit.originalAmount !== minorToDecimal(originalAmount)
        || audit.expectedPaidAmount !== minorToDecimal(expectedPaid) || audit.expectedTotalAmount !== minorToDecimal(expectedTotal)
        || audit.replacementAmount !== (replacement > 0n ? minorToDecimal(replacement) : null)
        || audit.newPaidAmount !== minorToDecimal(newPaid) || audit.newRemainingAmount !== minorToDecimal(newRemaining)
        || newPaid < 0n || newRemaining < 0n || !["active", "overdue", "paid"].includes(audit.newStatus)
        || (audit.newStatus === "paid") !== (newRemaining === 0n)
        || saved.debtId !== debt.id || decimalStringToMinor(saved.amount) !== -originalAmount
        || methodOf(saved) !== methodOf(original) || !isCanonicalFinancialDate(saved.paymentDate)
        || existingRequest.sourceType !== "debt_payment" || existingRequest.sourceId !== original.id
        || existingRequest.reason !== input.reason || existingRequest.reversedBy !== ctx.user.userId
        || existingRequest.reversalDate !== saved.paymentDate
        || decimalStringToMinor(existingRequest.amountIQD) !== (debt.currency === "IQD" ? originalAmount : 0n)
        || decimalStringToMinor(existingRequest.amountUSD) !== (debt.currency === "USD" ? originalAmount : 0n)
        || existingRequest.sourceJournalEntryId !== originalEvidence.journal.id
        || existingRequest.sourceCashTransactionId !== (originalEvidence.cash?.id || null)) conflict("دليل طلب عكس الدفعة غير مطابق أو تالف");
      const evidence = await receiptEvidence(tx, storeId, debt, saved, originalAmount, !incoming, `${moneyType}_reversal`);
      if (evidence.journal.id !== existingRequest.reversalJournalEntryId || (evidence.cash?.id || null) !== existingRequest.reversalCashTransactionId) conflict("دليل عكس الدفعة غير مكتمل");
      if (replacementPaymentId) {
        const receipt = payments.find((row: any) => row.id === replacementPaymentId);
        if (!receipt || receipt.debtId !== debt.id || decimalStringToMinor(receipt.amount) !== replacement
          || methodOf(receipt) !== methodOf(original) || receipt.paymentDate !== saved.paymentDate) conflict("دليل الدفعة البديلة غير مكتمل");
        const replacementEvidence = await receiptEvidence(tx, storeId, debt, receipt, replacement, incoming, moneyType);
        if (replacementEvidence.journal.id !== audit.replacementJournalEntryId || (replacementEvidence.cash?.id || null) !== audit.replacementCashTransactionId) conflict("دليل الدفعة البديلة غير مطابق");
      }
      // Read-only acknowledgement remains valid after later payments or closure.
      return { success: true, alreadyCorrected: true, reversalId, reversalPaymentId, replacementPaymentId,
        newPaidAmount: audit.newPaidAmount as string, newRemainingAmount: audit.newRemainingAmount as string,
        newStatus: audit.newStatus as "active" | "overdue" | "paid" };
    }
    // The maintenance account projection currently requires nonnegative
    // per-device receipt amounts. A generic negative debt receipt would make
    // its allocations inconsistent, even for a later standalone collection.
    // Check both authoritative link directions; an orphan/foreign reverse link
    // is also unsafe, but no maintenance/customer data is returned to callers.
    // Successful replay above adds nothing and remains a read-only acknowledgement.
    const movements = await tx.select().from(schema.debtTransactions)
      .where(eq(schema.debtTransactions.debtId, debt.id));
    const [maintenance] = await tx.select({ id: schema.externalMaintenance.id })
      .from(schema.externalMaintenance).where(eq(schema.externalMaintenance.linkedDebtId, debt.id)).limit(1);
    if (maintenance || movements.some((row: any) => row.externalMaintenanceId != null)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "هذا الدين مرتبط بصيانة؛ يجب تصحيح الدفعة من إجراء الصيانة الموثق للحفاظ على توزيع إيصالات الأجهزة" });
    }
    const total = decimalStringToMinor(debt.totalAmount), paid = decimalStringToMinor(debt.paidAmount);
    const remaining = decimalStringToMinor(debt.remainingAmount);
    if (total !== expectedTotal || paid !== expectedPaid) conflict("تغيّر رصيد الدين؛ حدّث البيانات وأعد المحاولة");
    if (total <= 0n || paid < 0n || paid > total || remaining !== total - paid
      || !["active", "overdue", "paid"].includes(debt.status) || (debt.status === "paid") !== (remaining === 0n)) conflict("أرصدة الدين أو حالته غير متسقة");
    let provenPaid = 0n, channelPaid = 0n;
    const seen = new Set<string>();
    for (const row of payments) {
      const amount = decimalStringToMinor(row.amount);
      if (row.debtId !== debt.id || !row.id || seen.has(row.id) || amount === 0n || !isCanonicalFinancialDate(row.paymentDate)) conflict("سجل دفعات الدين ناقص أو غير صالح");
      seen.add(row.id); provenPaid += amount;
      if (methodOf(row) === methodOf(original)) {
        channelPaid += amount;
        // paidExcessRefund's negative rows allocate by METHOD, not original
        // receipt. Even with enough channel balance we cannot prove this exact
        // receipt was not partially refunded. Fail closed, never refund twice.
        // A different deterministic reversal explicitly identifies its source.
        if (amount < 0n) {
          const audit = auditOf(row.notes);
          const source = payments.find((payment: any) => payment.id === audit?.originalPaymentId);
          if (!audit || audit.kind !== "debt_payment_reversal" || audit.version !== 1
            || audit.originalPaymentId === original.id || !source || source.debtId !== debt.id
            || row.id !== debtPaymentReversalId(storeId, debt.id, source.id)
            || decimalStringToMinor(source.amount) !== -amount || methodOf(source) !== methodOf(row)
            || audit.originalAmount !== minorToDecimal(-amount) || audit.currency !== debt.currency
            || audit.direction !== debt.direction) conflict("رد سابق غير منسوب بدقة إلى دفعة أخرى؛ لا يمكن إثبات أن الدفعة لم تُرد سابقاً");
        }
      }
    }
    if (provenPaid !== paid || channelPaid < originalAmount) conflict("سندات الدين لا تثبت الرصيد أو أن الدفعة سبق ردها");
    const newPaid = paid - originalAmount + replacement, newRemaining = total - newPaid;
    if (newPaid < 0n || newRemaining < 0n) throw new TRPCError({ code: "BAD_REQUEST", message: "الدفعة البديلة تتجاوز الرصيد المتاح بعد العكس" });
    const date = businessDate();
    if (debt.dueDate != null && !isCanonicalFinancialDate(debt.dueDate)) conflict("تاريخ استحقاق الدين غير صالح");
    const newStatus = newRemaining === 0n ? "paid" : debt.dueDate && debt.dueDate < date ? "overdue" : "active";
    // Today's compensating event only: no historical row/date is modified and a
    // closed original period need not be reopened to post a current reversal.
    await assertAccountingPeriodOpen({ storeId, effectiveDate: date, executor: tx });
    if (methodOf(original) === "cash") {
      const sessions = await tx.select().from(schema.cashRegisterSessions).where(and(
        eq(schema.cashRegisterSessions.storeId, storeId), eq(schema.cashRegisterSessions.status, "open"),
      )).for("update");
      if (sessions.length !== 1 || sessions[0].sessionDate !== date) conflict("افتح قاصة اليوم أولاً لتسجيل عكس الدفعة النقدية");
    }
    const post = async (id: string, amount: bigint, isIncoming: boolean, type: string, description: string) => {
      const amountIQD = debt.currency === "IQD" ? minorToNumber(amount) : 0;
      const amountUSD = debt.currency === "USD" ? minorToNumber(amount) : 0;
      const cash = methodOf(original) === "cash" ? await addCashTransaction({ storeId, userId: ctx.user.userId,
        transactionType: type, direction: isIncoming ? "in" : "out", amountIQD, amountUSD, currency: debt.currency,
        referenceType: "debt_payment", referenceId: id, description, executor: tx }) : null;
      if (methodOf(original) === "cash" && !cash) conflict("تعذر تسجيل الحركة في قاصة اليوم");
      const journal = await addJournalEntry({ storeId, userId: ctx.user.userId, entryType: type, description,
        ...(isIncoming ? { debitAmountIQD: amountIQD, debitAmountUSD: amountUSD } : { creditAmountIQD: amountIQD, creditAmountUSD: amountUSD }),
        referenceType: "debt_payment", referenceId: id, relatedParty: debt.customerName, entryDate: date, executor: tx });
      return { cash, journal };
    };
    const reversed = await post(reversalPaymentId, originalAmount, !incoming, `${moneyType}_reversal`, `عكس دفعة دين: ${input.reason}`);
    const replaced = replacementPaymentId ? await post(replacementPaymentId, replacement, incoming, moneyType, `دفعة بديلة بعد العكس: ${input.reason}`) : null;
    const audit = { kind: "debt_payment_reversal", version: 1, requestId: input.requestId, requestHash, reason: input.reason,
      actorUserId: ctx.user.userId, originalPaymentId: original.id, originalAmount: minorToDecimal(originalAmount), reversalId,
      currency: debt.currency, direction: debt.direction, expectedTotalAmount: minorToDecimal(expectedTotal), expectedPaidAmount: minorToDecimal(expectedPaid),
      replacementPaymentId, replacementAmount: replacement > 0n ? minorToDecimal(replacement) : null,
      replacementJournalEntryId: replaced?.journal.id || null, replacementCashTransactionId: replaced?.cash?.id || null,
      newPaidAmount: minorToDecimal(newPaid), newRemainingAmount: minorToDecimal(newRemaining), newStatus };
    await tx.insert(schema.debtPayments).values({ id: reversalPaymentId, debtId: debt.id, amount: minorToDecimal(-originalAmount),
      paymentDate: date, paymentMethod: methodOf(original), notes: JSON.stringify(audit) });
    if (replacementPaymentId) await tx.insert(schema.debtPayments).values({ id: replacementPaymentId, debtId: debt.id,
      amount: minorToDecimal(replacement), paymentDate: date, paymentMethod: methodOf(original),
      notes: JSON.stringify({ kind: "debt_payment_replacement", version: 1, reversalId, originalPaymentId: original.id,
        requestId: input.requestId, actorUserId: ctx.user.userId, reason: input.reason }) });
    await tx.insert(schema.financialReversals).values({ id: reversalId, storeId, sourceType: "debt_payment", sourceId: original.id,
      reversalDate: date, reason: input.reason, reversedBy: ctx.user.userId,
      amountIQD: debt.currency === "IQD" ? minorToNumber(originalAmount) : 0,
      amountUSD: debt.currency === "USD" ? minorToDecimal(originalAmount) : "0.00",
      sourceJournalEntryId: originalEvidence.journal.id, sourceCashTransactionId: originalEvidence.cash?.id || null,
      reversalJournalEntryId: reversed.journal.id, reversalCashTransactionId: reversed.cash?.id || null });
    await tx.update(schema.debts).set({ paidAmount: minorToDecimal(newPaid), remainingAmount: minorToDecimal(newRemaining),
      status: newStatus, updatedAt: new Date() }).where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
    return { success: true, alreadyCorrected: false, reversalId, reversalPaymentId, replacementPaymentId,
      newPaidAmount: minorToDecimal(newPaid), newRemainingAmount: minorToDecimal(newRemaining), newStatus };
  }));
