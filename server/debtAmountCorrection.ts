import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { schema } from "./db";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { businessDate } from "../shared/businessDate";
import { isCustomerPurchaseNote } from "../shared/customerPurchase";
import { isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import {
  decimalNumberToMinor,
  assertDebtAmountForCurrency,
  decimalStringToMinor,
  minorToDecimal,
  minorToNumber,
} from "./debtAccountLedger";

export type DebtAmountCorrectionInput = {
  totalAmount: number;
  expectedTotalAmount: number | string;
  expectedPaidAmount: number | string;
  reason: string;
  requestId: string;
};

/** Only these already-sanitized metadata fields participate in the update/hash. */
export type DebtCorrectionMetadata = Partial<Pick<
  typeof schema.debts.$inferInsert,
  "customerName" | "customerPhone" | "description" | "dueDate" | "notes"
>>;
const METADATA_FIELDS = ["customerName", "customerPhone", "description", "dueDate", "notes"] as const;
const NAMESPACE = "debt-manual-correction-v1";

/** Separate from manualDebtIncreaseTransactionId; fits varchar(64). */
export function manualDebtCorrectionTransactionId(storeId: string, debtId: string, requestId: string): string {
  return `dtx-correction-${createHash("sha256")
    .update(JSON.stringify([NAMESPACE, storeId, debtId, requestId.toLowerCase()]))
    .digest("hex").slice(0, 40)}`;
}

/** Human statement note: the stored audit JSON is never shown raw; only its reason and totals. */
export function manualCorrectionStatementNote(notes: string | null | undefined): string {
  try {
    const audit = JSON.parse(notes || "");
    if (audit?.kind === "manual_correction" && typeof audit.reason === "string") {
      if (audit.reliefAction === "cancel" || audit.reliefAction === "waive") {
        const action = audit.reliefAction === "cancel" ? "إلغاء دين يدوي" : "إعفاء من دين لنا";
        return `${action} (تخفيض دون دفعة نقدية) · السبب: ${audit.reason} · من ${audit.oldTotal} إلى ${audit.newTotal}`;
      }
      return `سبب التصحيح: ${audit.reason} · من ${audit.oldTotal} إلى ${audit.newTotal}`;
    }
  } catch { /* fall through */ }
  return "تصحيح إجمالي دين يدوي";
}

function conflict(message: string): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function sourceBacked(): never {
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: "هذا الدين مرتبط ببيع أو صيانة أو شراء من زبون؛ يجب تصحيح المبلغ من المستند المصدر وليس من دفتر الديون",
  });
}

type DebtPaymentRow = typeof schema.debtPayments.$inferSelect;
const PAYMENT_CORRECTION_NAMESPACE = "debt-payment-correction-v1";
const paymentProofDigest = (values: unknown[]) => createHash("sha256")
  .update(JSON.stringify(values)).digest("hex").slice(0, 40);
const paymentMethod = (row: DebtPaymentRow) => row.paymentMethod || "cash";
function paymentProofAudit(notes: string | null): any {
  try { return JSON.parse(notes || ""); } catch { conflict("دليل عكس دفعة الدين غير صالح"); }
}

/** Read-only proof of the exact append-only contract in debtPaymentCorrection.
 * Keep its IDs/hash field order in sync without importing the posting procedure
 * (and its router dependencies). Never infer a reversal from a negative net sum.
 * The caller already holds the same-store debt lock; these evidence reads must
 * not lock unindexed children or require the historical till/period to be open.
 */
async function assertDebtPaymentReversalProof(tx: any, storeId: string,
  debt: typeof schema.debts.$inferSelect, payments: DebtPaymentRow[]) {
  const byId = new Map(payments.map(row => [row.id, row]));
  const sources = new Set<string>(), requests = new Set<string>(), replacements = new Set<string>();
  const replacementSources = new Set<string>();
  const incoming = debt.direction === "receivable";
  const moneyType = incoming ? "debt_collection" : "debt_repayment";
  const postable = (amount: bigint) => {
    if (amount <= 0n || (debt.currency === "IQD" && (amount % 100n !== 0n || amount > 214748364700n))
      || (debt.currency === "USD" && amount > 999999999999n)) conflict("مبلغ دليل عكس الدفعة لا يطابق سعة أعمدة القاصة واليومية");
  };
  const receipt = async (row: DebtPaymentRow, amount: bigint, isIncoming: boolean,
    entryType: string, actor?: string) => {
    const journals = await tx.select().from(schema.journalEntries).where(and(
      eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "debt_payment"),
      eq(schema.journalEntries.referenceId, row.id),
    ));
    const cash = await tx.select().from(schema.cashRegisterTransactions).where(and(
      eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "debt_payment"),
      eq(schema.cashRegisterTransactions.referenceId, row.id),
    ));
    const iqd = debt.currency === "IQD" ? amount : 0n, usd = debt.currency === "USD" ? amount : 0n;
    const [journal] = journals;
    if (journals.length !== 1 || !journal.id || journal.storeId !== storeId
      || journal.referenceType !== "debt_payment" || journal.referenceId !== row.id
      || journal.entryType !== entryType || journal.entryDate !== row.paymentDate
      || (actor !== undefined && journal.userId !== actor)
      || decimalStringToMinor(journal.debitAmountIQD) !== (isIncoming ? iqd : 0n)
      || decimalStringToMinor(journal.creditAmountIQD) !== (isIncoming ? 0n : iqd)
      || decimalStringToMinor(journal.debitAmountUSD) !== (isIncoming ? usd : 0n)
      || decimalStringToMinor(journal.creditAmountUSD) !== (isIncoming ? 0n : usd)) conflict("دليل اليومية لعكس دفعة الدين مفقود أو غير مطابق");
    if (paymentMethod(row) !== "cash") {
      if (cash.length) conflict("دليل عكس دفعة غير نقدية يتضمن حركة قاصة");
      return { journalId: journal.id, cashId: null };
    }
    const [movement] = cash;
    if (cash.length !== 1 || !movement.id || movement.storeId !== storeId
      || movement.referenceType !== "debt_payment" || movement.referenceId !== row.id
      || movement.transactionType !== entryType || movement.direction !== (isIncoming ? "in" : "out")
      || movement.currency !== debt.currency || (actor !== undefined && movement.userId !== actor)
      || decimalStringToMinor(movement.amountIQD) !== iqd || decimalStringToMinor(movement.amountUSD) !== usd) conflict("دليل القاصة لعكس دفعة الدين مفقود أو غير مطابق");
    const sessions = await tx.select().from(schema.cashRegisterSessions).where(and(
      eq(schema.cashRegisterSessions.id, movement.sessionId), eq(schema.cashRegisterSessions.storeId, storeId),
    ));
    if (sessions.length !== 1 || !movement.sessionId || sessions[0].id !== movement.sessionId
      || sessions[0].storeId !== storeId) conflict("جلسة دليل عكس دفعة الدين غير موجودة في المتجر");
    return { journalId: journal.id, cashId: movement.id };
  };
  for (const row of payments) {
    const amount = decimalStringToMinor(row.amount);
    if (amount >= 0n) continue;
    const audit = paymentProofAudit(row.notes);
    if (!audit || audit.kind !== "debt_payment_reversal" || audit.version !== 1
      || typeof audit.originalPaymentId !== "string" || typeof audit.requestId !== "string"
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(audit.requestId)
      || typeof audit.requestHash !== "string" || !/^[a-f0-9]{64}$/.test(audit.requestHash)
      || typeof audit.actorUserId !== "string" || !audit.actorUserId.trim()
      || typeof audit.reason !== "string" || audit.reason.trim().length < 3 || audit.reason.length > 500
      || audit.currency !== debt.currency || audit.direction !== debt.direction) conflict("دليل عكس دفعة الدين ناقص أو غير متسق");
    const original = byId.get(audit.originalPaymentId);
    const reversalPaymentId = `dpay-reversal-${paymentProofDigest([PAYMENT_CORRECTION_NAMESPACE, storeId, debt.id, audit.originalPaymentId])}`;
    const reversalId = `drev-${paymentProofDigest([PAYMENT_CORRECTION_NAMESPACE, storeId, audit.requestId])}`;
    if (!original || original.debtId !== debt.id
      || !/^dpay-(?:[A-Za-z0-9_-]{10}|replacement-[a-f0-9]{40})$/.test(original.id)
      || !["cash", "transfer", "card"].includes(paymentMethod(original))
      || decimalStringToMinor(original.amount) !== -amount || paymentMethod(row) !== paymentMethod(original)
      || row.id !== reversalPaymentId || audit.reversalId !== reversalId
      || sources.has(original.id) || requests.has(reversalId)) conflict("دفعة العكس يتيمة أو مرتبطة بسند آخر أو مكرر");
    sources.add(original.id); requests.add(reversalId);
    if (original.id.startsWith("dpay-replacement-")) replacementSources.add(original.id);
    postable(-amount);
    const expectedTotal = decimalStringToMinor(audit.expectedTotalAmount);
    const expectedPaid = decimalStringToMinor(audit.expectedPaidAmount);
    const replacement = audit.replacementAmount === null ? 0n : decimalStringToMinor(audit.replacementAmount);
    const replacementId = replacement > 0n ? `dpay-replacement-${paymentProofDigest([PAYMENT_CORRECTION_NAMESPACE, reversalPaymentId])}` : null;
    const newPaid = expectedPaid + amount + replacement, newRemaining = expectedTotal - newPaid;
    if (expectedTotal <= 0n || expectedPaid < -amount || expectedPaid > expectedTotal || replacement < 0n
      || (replacement === 0n && audit.replacementAmount !== null)
      || audit.originalAmount !== minorToDecimal(-amount)
      || audit.expectedTotalAmount !== minorToDecimal(expectedTotal) || audit.expectedPaidAmount !== minorToDecimal(expectedPaid)
      || audit.replacementAmount !== (replacement > 0n ? minorToDecimal(replacement) : null)
      || audit.replacementPaymentId !== replacementId
      || audit.newPaidAmount !== minorToDecimal(newPaid) || audit.newRemainingAmount !== minorToDecimal(newRemaining)
      || newPaid < 0n || newRemaining < 0n || !["active", "overdue", "paid"].includes(audit.newStatus)
      || (audit.newStatus === "paid") !== (newRemaining === 0n)
      || (replacementId === null && (audit.replacementJournalEntryId !== null || audit.replacementCashTransactionId !== null))) conflict("مبالغ دليل عكس دفعة الدين غير متسقة");
    // Use the historical request expectations, not today's balance/actor: later
    // payments, amount edits and a different authorized actor are legitimate.
    const requestHash = createHash("sha256").update(JSON.stringify({ namespace: PAYMENT_CORRECTION_NAMESPACE,
      storeId, debtId: debt.id, paymentId: original.id, requestId: audit.requestId, actorUserId: audit.actorUserId,
      reason: audit.reason, expectedPaidAmount: minorToDecimal(expectedPaid), expectedTotalAmount: minorToDecimal(expectedTotal),
      customerProfileId: debt.customerProfileId || null, replacementAmount: replacement > 0n ? minorToDecimal(replacement) : null,
    })).digest("hex");
    if (audit.requestHash !== requestHash) conflict("بصمة طلب عكس دفعة الدين غير مطابقة");
    const byRequest = await tx.select().from(schema.financialReversals).where(and(
      eq(schema.financialReversals.id, reversalId), eq(schema.financialReversals.storeId, storeId),
    ));
    const bySource = await tx.select().from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, "debt_payment"),
      eq(schema.financialReversals.sourceId, original.id),
    ));
    const [saved] = byRequest;
    if (byRequest.length !== 1 || bySource.length !== 1 || bySource[0].id !== reversalId
      || saved.id !== reversalId || saved.storeId !== storeId || saved.sourceType !== "debt_payment" || saved.sourceId !== original.id
      || saved.reason !== audit.reason || saved.reversedBy !== audit.actorUserId || saved.reversalDate !== row.paymentDate
      || decimalStringToMinor(saved.amountIQD) !== (debt.currency === "IQD" ? -amount : 0n)
      || decimalStringToMinor(saved.amountUSD) !== (debt.currency === "USD" ? -amount : 0n)) conflict("سجل العكس المالي مفقود أو غير مطابق لسند الدين");
    const sourceReceipt = await receipt(original, -amount, incoming, moneyType);
    const reversingReceipt = await receipt(row, -amount, !incoming, `${moneyType}_reversal`, audit.actorUserId);
    if (saved.sourceJournalEntryId !== sourceReceipt.journalId || saved.sourceCashTransactionId !== sourceReceipt.cashId
      || saved.reversalJournalEntryId !== reversingReceipt.journalId || saved.reversalCashTransactionId !== reversingReceipt.cashId) conflict("روابط أدلة العكس المالي غير مطابقة");
    if (replacementId) {
      postable(replacement);
      const replaced = byId.get(replacementId);
      if (!replaced || replacements.has(replacementId) || decimalStringToMinor(replaced.amount) !== replacement
        || paymentMethod(replaced) !== paymentMethod(original) || replaced.paymentDate !== row.paymentDate) conflict("سند الدفعة البديلة مفقود أو غير مطابق");
      const replacementAudit = paymentProofAudit(replaced.notes);
      if (!replacementAudit || replacementAudit.kind !== "debt_payment_replacement" || replacementAudit.version !== 1
        || replacementAudit.reversalId !== reversalId || replacementAudit.originalPaymentId !== original.id
        || replacementAudit.requestId !== audit.requestId || replacementAudit.actorUserId !== audit.actorUserId
        || replacementAudit.reason !== audit.reason) conflict("دليل الدفعة البديلة غير مطابق لطلب العكس");
      const replacedReceipt = await receipt(replaced, replacement, incoming, moneyType, audit.actorUserId);
      if (audit.replacementJournalEntryId !== replacedReceipt.journalId
        || audit.replacementCashTransactionId !== replacedReceipt.cashId) conflict("روابط أدلة الدفعة البديلة غير مطابقة");
      replacements.add(replacementId);
    }
  }
  // A replacement may itself be reversed, but never without its parent proof.
  for (const source of replacementSources) {
    if (!replacements.has(source)) conflict("الدفعة البديلة المعكوسة لا تملك دليلاً أصلياً مكتملاً");
  }
}

/**
 * Caller MUST lock/read the full same-store debt with SELECT ... FOR UPDATE.
 * Every writer that changes a debt (payment, increase, maintenance/sale link,
 * correction) takes that same row lock, so the debt lock serialises them. The
 * movement/payment/source-link evidence reads below are deliberately NOT locking:
 * debt_payments and the three reverse-link columns have no index, so FOR UPDATE
 * would lock unrelated rows of other debts/stores and stall sales and payments.
 * The movement, primary audit and metadata/balance update share that transaction.
 */
export async function appendDebtAmountCorrection(tx: any, input: {
  storeId: string;
  userId: string;
  debt: typeof schema.debts.$inferSelect;
  correction: DebtAmountCorrectionInput;
  metadata: DebtCorrectionMetadata;
  relief?: { action: "cancel" | "waive"; amount: number; customerProfileId?: string | null };
}) {
  const { debt, correction, metadata, relief } = input;
  if (debt.storeId !== input.storeId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
  }
  // Only the NEW target is currency-checked; the expected (current) amounts may
  // legitimately carry legacy fractional IQD and are compared, never rounded.
  assertDebtAmountForCurrency(debt.currency, correction.totalAmount, "إجمالي الدين المصحح");
  const target = relief && correction.totalAmount === 0 ? 0n
    : decimalNumberToMinor(correction.totalAmount, "إجمالي الدين المصحح");
  const expectedTotal = typeof correction.expectedTotalAmount === "string"
    ? decimalStringToMinor(correction.expectedTotalAmount, "الإجمالي المتوقع")
    : decimalNumberToMinor(correction.expectedTotalAmount, "الإجمالي المتوقع");
  const expectedPaid = typeof correction.expectedPaidAmount === "string"
    ? decimalStringToMinor(correction.expectedPaidAmount, "المدفوع المتوقع")
    : correction.expectedPaidAmount === 0 ? 0n
    : decimalNumberToMinor(correction.expectedPaidAmount, "المدفوع المتوقع");
  const reliefAmount = relief ? decimalNumberToMinor(relief.amount, "مبلغ الإعفاء أو الإلغاء") : undefined;
  if (relief) {
    assertDebtAmountForCurrency(debt.currency, relief.amount, "مبلغ الإعفاء أو الإلغاء");
    if (!["cancel", "waive"].includes(relief.action) || Object.keys(metadata).length
      || expectedTotal <= 0n || expectedPaid < 0n || expectedPaid > expectedTotal
      || target < expectedPaid || target >= expectedTotal || expectedTotal - target !== reliefAmount
      || (relief.action === "cancel" && (expectedPaid !== 0n || target !== 0n))
      || (relief.action === "waive" && debt.direction !== "receivable")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الإلغاء يتطلب كامل دين يدوي غير مدفوع؛ الإعفاء يقتصر على الرصيد المتبقي لدين لنا" });
    }
  }
  const requestId = correction.requestId.toLowerCase();
  const id = manualDebtCorrectionTransactionId(input.storeId, debt.id, requestId);
  // Fixed field order and undefined omission make the hash independent of JSON
  // key order. Metadata values are fingerprinted, NEVER copied into the audit.
  const metadataEntries = METADATA_FIELDS.filter(key => metadata[key] !== undefined)
    .map(key => [key, metadata[key]]);
  const requestHash = createHash("sha256").update(JSON.stringify({
    namespace: NAMESPACE, storeId: input.storeId, debtId: debt.id, actorUserId: input.userId,
    requestId, totalAmount: minorToDecimal(target), expectedTotalAmount: minorToDecimal(expectedTotal),
    expectedPaidAmount: minorToDecimal(expectedPaid), reason: correction.reason, metadata: metadataEntries,
    ...(relief ? { reliefAction: relief.action, reliefAmount: minorToDecimal(reliefAmount!),
      customerProfileId: relief.customerProfileId || null } : {}),
  })).digest("hex");

  const [existing] = await tx.select().from(schema.debtTransactions)
    .where(eq(schema.debtTransactions.id, id)).limit(1).for("update");
  if (existing) {
    let audit: any;
    try { audit = JSON.parse(existing.notes || ""); } catch { conflict("سجل طلب تصحيح الدين غير صالح"); }
    if (!audit || audit.kind !== "manual_correction" || audit.version !== 1
      || !["paid", "active", "overdue"].includes(audit.newStatus)
      || (audit.newStatus === "paid") !== (target === expectedPaid)
      || audit.requestHash !== requestHash || audit.requestId !== requestId
      || audit.actorUserId !== input.userId || audit.reason !== correction.reason
      || audit.oldTotal !== minorToDecimal(expectedTotal) || audit.newTotal !== minorToDecimal(target)
      || audit.paid !== minorToDecimal(expectedPaid)
      || audit.currency !== debt.currency || audit.direction !== debt.direction
      || (relief ? audit.reliefAction !== relief.action || audit.reliefAmount !== minorToDecimal(reliefAmount!)
        || audit.storeId !== input.storeId || audit.customerProfileId !== (relief.customerProfileId || null)
        || audit.effectiveDate !== existing.transactionDate : audit.reliefAction !== undefined)
      || existing.debtId !== debt.id || existing.type !== "manual_correction"
      || existing.saleId || existing.externalMaintenanceId
      || !isCanonicalFinancialDate(existing.transactionDate)
      || decimalStringToMinor(existing.amount, "حركة التصحيح المحفوظة") !== target - expectedTotal) {
      conflict("معرّف طلب تصحيح الدين استُخدم بمحتوى مختلف أو بسجل غير صالح");
    }
    // Successful replay is a read-only acknowledgement, even after a payment,
    // increase, correction, metadata edit, or closure of the original period.
    return {
      correctionId: id, alreadyCorrected: true as const,
      newTotal: minorToNumber(target), newRemaining: minorToNumber(target - expectedPaid),
      newStatus: audit.newStatus as "paid" | "active" | "overdue",
    };
  }

  const total = decimalStringToMinor(debt.totalAmount, "إجمالي الدين المسجل");
  const paid = decimalStringToMinor(debt.paidAmount, "مدفوع الدين المسجل");
  const remaining = decimalStringToMinor(debt.remainingAmount, "متبقي الدين المسجل");
  if (total !== expectedTotal || paid !== expectedPaid) {
    conflict("تغيّر إجمالي الدين أو مدفوعه منذ فتح التعديل؛ حدّث البيانات وأعد المحاولة");
  }
  if (total <= 0n || paid < 0n || paid > total || remaining !== total - paid) {
    conflict("أرصدة الدين المسجلة غير متسقة؛ يلزم التحقق من السجل قبل تصحيح المبلغ");
  }
  if (relief && (remaining <= 0n || (relief.action === "cancel" && paid !== 0n))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إلغاء دين مدفوع أو إعفاء رصيد منتهٍ" });
  }
  if (!["IQD", "USD"].includes(debt.currency) || !["receivable", "payable"].includes(debt.direction)
    || !["active", "paid", "overdue"].includes(debt.status)
    || (debt.status === "paid") !== (remaining === 0n)) {
    conflict("حالة الدين أو عملته أو اتجاهه غير مدعوم أو غير متسق للتصحيح اليدوي");
  }
  if (target < paid) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن أن يقل إجمالي الدين المصحح عن المبلغ المدفوع؛ صحّح الدفعات بإجراء عكس موثق أولاً" });
  }

  const movements = await tx.select().from(schema.debtTransactions)
    .where(eq(schema.debtTransactions.debtId, debt.id)).for("update");
  if (isCustomerPurchaseNote(debt.notes)
    || movements.some((row: typeof schema.debtTransactions.$inferSelect) =>
      row.saleId != null || row.externalMaintenanceId != null || isCustomerPurchaseNote(row.notes))) {
    sourceBacked();
  }
  // Ownership was proven above. Inspect only source IDs, including a corrupt
  // foreign-store reverse link; never expose any source/customer information.
  for (const [table, linkedDebtId] of [
    [schema.sales, schema.sales.linkedDebtId],
    [schema.externalMaintenance, schema.externalMaintenance.linkedDebtId],
    [schema.customerPurchases, schema.customerPurchases.debtId],
  ] as const) {
    const [source] = await tx.select({ id: table.id }).from(table)
      .where(eq(linkedDebtId, debt.id)).limit(1);
    if (source) sourceBacked();
  }

  const openingRecorded = debt.legacyOpeningTotalAmount !== null && debt.legacyOpeningTotalAmount !== undefined;
  if (movements.length === 0 && !openingRecorded) {
    conflict("لا توجد حركات تثبت إجمالي هذا الدين القديم ولا رصيد افتتاحي موثق؛ لا يمكن اختراع دليل أو تعديل المبلغ بأمان");
  }
  let provenTotal = openingRecorded
    ? decimalStringToMinor(debt.legacyOpeningTotalAmount, "الرصيد الافتتاحي المسجل") : 0n;
  if (provenTotal < 0n) conflict("الرصيد الافتتاحي للدين غير صالح");
  const movementIds = new Set<string>();
  for (const row of movements as Array<typeof schema.debtTransactions.$inferSelect>) {
    const amount = decimalStringToMinor(row.amount, "مبلغ حركة الدين");
    if (row.debtId !== debt.id || !row.id || movementIds.has(row.id)
      || !["purchase", "addition", "adjustment", "manual_correction"].includes(row.type)
      || !isCanonicalFinancialDate(row.transactionDate)
      || (["purchase", "addition"].includes(row.type) && amount <= 0n)) {
      conflict("حركات الدين ناقصة أو يتيمة أو غير صالحة؛ يلزم تسوية الأدلة أولاً");
    }
    movementIds.add(row.id);
    if (row.type === "manual_correction") {
      let audit: any;
      try { audit = JSON.parse(row.notes || ""); } catch { conflict("دليل تصحيح سابق للدين غير صالح"); }
      if (!audit || audit.kind !== "manual_correction" || audit.version !== 1
        || typeof audit.requestId !== "string" || typeof audit.requestHash !== "string"
        || !/^[a-f0-9]{64}$/.test(audit.requestHash)
        || typeof audit.reason !== "string" || audit.reason.trim().length < 3
        || typeof audit.actorUserId !== "string" || !audit.actorUserId
        || audit.currency !== debt.currency || audit.direction !== debt.direction
        || !["paid", "active", "overdue"].includes(audit.newStatus)
        || row.id !== manualDebtCorrectionTransactionId(input.storeId, debt.id, audit.requestId)) {
        conflict("دليل تصحيح سابق للدين ناقص أو غير متسق");
      }
      const oldTotal = decimalStringToMinor(audit.oldTotal, "إجمالي ما قبل التصحيح السابق");
      const newTotal = decimalStringToMinor(audit.newTotal, "إجمالي التصحيح السابق");
      const correctionPaid = decimalStringToMinor(audit.paid, "مدفوع التصحيح السابق");
      const priorRelief = audit.reliefAction !== undefined;
      if (priorRelief && (!["cancel", "waive"].includes(audit.reliefAction)
        || audit.storeId !== input.storeId || audit.effectiveDate !== row.transactionDate
        || audit.customerProfileId !== (debt.customerProfileId || null)
        || oldTotal - newTotal !== decimalStringToMinor(audit.reliefAmount, "مبلغ الإعفاء السابق")
        || amount >= 0n || (audit.reliefAction === "cancel" && (newTotal !== 0n || correctionPaid !== 0n))
        || (audit.reliefAction === "waive" && debt.direction !== "receivable"))) {
        conflict("دليل إلغاء أو إعفاء سابق للدين غير متسق");
      }
      if (oldTotal <= 0n || (priorRelief ? newTotal < 0n : newTotal <= 0n) || correctionPaid < 0n
        || correctionPaid > oldTotal || correctionPaid > newTotal
        || (audit.newStatus === "paid") !== (newTotal === correctionPaid)
        || newTotal - oldTotal !== amount) {
        conflict("مبالغ دليل تصحيح سابق للدين لا تطابق حركته");
      }
    }
    provenTotal += amount;
  }
  if (provenTotal !== total) conflict("مجموع حركات الدين ورصيده الافتتاحي لا يطابق الإجمالي المسجل");

  const payments = await tx.select().from(schema.debtPayments)
    .where(eq(schema.debtPayments.debtId, debt.id));
  if (relief?.action === "cancel" && payments.length !== 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إلغاء دين له سندات دفع؛ لا يجوز حذف أو اختراع دفعات" });
  }
  let provenPaid = 0n;
  const paymentIds = new Set<string>();
  for (const row of payments as Array<typeof schema.debtPayments.$inferSelect>) {
    const amount = decimalStringToMinor(row.amount, "مبلغ دفعة الدين");
    if (row.debtId !== debt.id || !row.id || paymentIds.has(row.id) || amount === 0n
      || !isCanonicalFinancialDate(row.paymentDate)) {
      conflict("دفعات الدين ناقصة أو يتيمة أو غير صالحة؛ يلزم تسوية الأدلة أولاً");
    }
    paymentIds.add(row.id);
    provenPaid += amount;
  }
  await assertDebtPaymentReversalProof(tx, input.storeId, debt, payments);
  if (provenPaid !== paid) conflict("مجموع سندات دفعات الدين لا يطابق المدفوع المسجل");

  const transactionDate = businessDate();
  const dueDate = metadata.dueDate !== undefined ? metadata.dueDate : debt.dueDate;
  if (dueDate != null && !isCanonicalFinancialDate(dueDate)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ استحقاق الدين غير صالح للتصحيح" });
  }
  const newRemaining = target - paid;
  const newStatus = newRemaining === 0n ? "paid"
    : dueDate && dueDate < transactionDate ? "overdue" : "active";
  // Only today's adjustment is posted. Historical dates/rows remain untouched.
  await assertAccountingPeriodOpen({ storeId: input.storeId, effectiveDate: transactionDate, executor: tx });
  const audit = {
    kind: "manual_correction", version: 1, reason: correction.reason, actorUserId: input.userId,
    oldTotal: minorToDecimal(total), newTotal: minorToDecimal(target), paid: minorToDecimal(paid),
    currency: debt.currency, direction: debt.direction, requestId, requestHash,
    metadataFields: metadataEntries.map(([key]) => key), newStatus,
    ...(relief ? { reliefAction: relief.action, reliefAmount: minorToDecimal(reliefAmount!),
      storeId: input.storeId, customerProfileId: relief.customerProfileId || null,
      effectiveDate: transactionDate } : {}),
  };
  await tx.insert(schema.debtTransactions).values({
    id, debtId: debt.id, type: "manual_correction", amount: minorToDecimal(target - total),
    description: relief ? relief.action === "cancel" ? "إلغاء دين يدوي — دون دفعة نقدية"
      : "إعفاء من دين لنا — دون دفعة نقدية" : "تصحيح إجمالي دين يدوي", transactionDate,
    saleId: null, externalMaintenanceId: null, notes: JSON.stringify(audit),
  });
  await tx.update(schema.debts).set({
    ...Object.fromEntries(metadataEntries),
    totalAmount: minorToDecimal(target), remainingAmount: minorToDecimal(newRemaining),
    status: newStatus, updatedAt: new Date(),
  }).where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, input.storeId)));
  return {
    correctionId: id, alreadyCorrected: false as const,
    newTotal: minorToNumber(target), newRemaining: minorToNumber(newRemaining), newStatus,
  };
}
