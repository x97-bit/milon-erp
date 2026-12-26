import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import { hrAdvanceFunding, hrPayrollRecoveries } from "../drizzle/rem24hr";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { businessDate } from "../shared/businessDate";
import { assertAdvancePlan } from "./hrRecoveryLedger";

export async function fundAdvance(tx: any, actor: { storeId: string; userId: string }, input: { id: string; paymentMethod?: "cash" | "bank_transfer"; reference: string; effectiveDate?: string }, opening: boolean) {
  const [advance] = await tx.select().from(schema.hrAdvances).where(and(eq(schema.hrAdvances.id, input.id), eq(schema.hrAdvances.storeId, actor.storeId))).limit(1).for("update");
  if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "السلفة غير موجودة في متجرك" });
  if (advance.status !== "approved") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يجب اعتماد السلفة قبل توثيق صرفها" });
  const [existing] = await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId, actor.storeId), eq(hrAdvanceFunding.advanceId, advance.id))).limit(1).for("update");
  if (existing) throw new TRPCError({ code: "CONFLICT", message: "للسلفة دليل صرف سابق؛ لا يجوز صرفها مرتين" });
  const children = await tx.select().from(schema.hrAdvanceInstallments).where(eq(schema.hrAdvanceInstallments.advanceId, advance.id)).for("update");
  assertAdvancePlan(advance, children);
  if (!opening && (advance.totalPaid !== 0 || advance.remainingAmount !== advance.amount)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "السلفة تحمل استردادات قديمة؛ استخدم الرصيد الافتتاحي الموثق ولا تصرفها ثانية" });
  const day = opening ? input.effectiveDate! : businessDate();
  // Opening evidence documents a prior delivery, not a new historical cash event.
  if (opening && day > businessDate()) throw new TRPCError({ code: "BAD_REQUEST", message: "الرصيد السابق لا يمكن أن يكون بتاريخ مستقبلي" });
  await assertAccountingPeriodOpen({ storeId: actor.storeId, effectiveDate: businessDate(), executor: tx });
  const id = nanoid();
  const usd = advance.currency === "USD";
  const cash = !opening && input.paymentMethod === "cash" ? await addCashTransaction({ storeId: actor.storeId, userId: actor.userId, transactionType: "advance_disbursement", direction: "out", amountIQD: usd ? 0 : advance.amount, amountUSD: usd ? advance.amount : 0, currency: advance.currency, referenceType: "hr_advance", referenceId: advance.id, description: `صرف سلفة: ${input.reference}`, executor: tx }) : null;
  if (!opening && input.paymentMethod === "cash" && !cash) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "افتح قاصة اليوم قبل صرف السلفة النقدية" });
  const journal = !opening ? await addJournalEntry({ storeId: actor.storeId, userId: actor.userId, entryType: "advance_disbursement", description: `صرف سلفة — ${input.paymentMethod}: ${input.reference}`, creditAmountIQD: usd ? 0 : advance.amount, creditAmountUSD: usd ? advance.amount : 0, referenceType: "hr_advance", referenceId: advance.id, entryDate: day, executor: tx }) : null;
  await tx.insert(hrAdvanceFunding).values({ id, storeId: actor.storeId, advanceId: advance.id, kind: opening ? "opening" : input.paymentMethod!, amount: advance.amount, currency: advance.currency, effectiveDate: day, reference: input.reference, cashTransactionId: cash?.id ?? null, journalEntryId: journal?.id ?? null, actorId: actor.userId });
  // Immutable administrative evidence; does not invent cash or rewrite historical principal.
  await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: actor.storeId, userId: actor.userId, action: opening ? "hr_advance_opening_documented" : "hr_advance_disbursed", resource: "hr_advances", resourceId: advance.id, details: JSON.stringify({ fundingId: id, effectiveDate: day, reference: input.reference, amount: advance.amount, currency: advance.currency, totalPaid: advance.totalPaid, remainingAmount: advance.remainingAmount }) });
  return { success: true, fundingId: id, cashTransactionId: cash?.id ?? null, journalEntryId: journal?.id ?? null };
}

/** No deletion and no silent cancellation of payroll setoff or employee repayments.
 * A reversed loan cannot be disbursed again under the same source; create a new
 * approved request if a genuinely new delivery is required.
 */
export async function reverseAdvanceFunding(tx: any, actor: { storeId: string; userId: string }, input: { id: string; reason: string }) {
  const [advance] = await tx.select().from(schema.hrAdvances).where(and(eq(schema.hrAdvances.id, input.id), eq(schema.hrAdvances.storeId, actor.storeId))).limit(1).for("update");
  if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "السلفة غير موجودة في متجرك" });
  const [funding] = await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId, actor.storeId), eq(hrAdvanceFunding.advanceId, advance.id))).limit(1).for("update");
  if (!funding || funding.reversedAt) throw new TRPCError({ code: "CONFLICT", message: "السلفة غير مصروفة أو سبق عكس صرفها" });
  const allocations = await tx.select().from(hrPayrollRecoveries).where(and(eq(hrPayrollRecoveries.storeId, actor.storeId), eq(hrPayrollRecoveries.advanceId, advance.id))).for("update");
  const installments = await tx.select().from(schema.hrAdvanceInstallments).where(eq(schema.hrAdvanceInstallments.advanceId, advance.id)).for("update");
  assertAdvancePlan(advance, installments);
  if (advance.status !== "approved" || advance.totalPaid !== 0 || advance.remainingAmount !== advance.amount || allocations.some((r: any) => r.amount !== r.released) || installments.some((r: any) => r.isPaid || r.payrollId)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "للسلفة استردادات مرتبطة؛ يلزم تسويتها ومراجعتها قبل عكس الصرف" });
  }
  if (funding.amount !== advance.amount || funding.currency !== advance.currency) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل الصرف لا يطابق أصل السلفة" });
  const day = businessDate();
  await assertAccountingPeriodOpen({ storeId: actor.storeId, effectiveDate: day, executor: tx });
  const reversalId = nanoid(), usd = funding.currency === "USD";
  const cash = funding.cashTransactionId ? await addCashTransaction({ storeId: actor.storeId, userId: actor.userId, transactionType: "advance_disbursement_reversal", direction: "in", amountIQD: usd ? 0 : funding.amount, amountUSD: usd ? funding.amount : 0, currency: funding.currency, referenceType: "financial_reversal", referenceId: reversalId, description: `عكس صرف سلفة: ${input.reason}`, executor: tx }) : null;
  if (funding.cashTransactionId && !cash) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "افتح قاصة اليوم لتوثيق إعادة نقد السلفة" });
  const journal = funding.kind !== "opening" ? await addJournalEntry({ storeId: actor.storeId, userId: actor.userId, entryType: "advance_disbursement_reversal", description: `عكس صرف سلفة: ${input.reason}`, debitAmountIQD: usd ? 0 : funding.amount, debitAmountUSD: usd ? funding.amount : 0, referenceType: "financial_reversal", referenceId: reversalId, entryDate: day, executor: tx }) : null;
  if (funding.kind !== "opening") await tx.insert(schema.financialReversals).values({ id: reversalId, storeId: actor.storeId, sourceType: "hr_advance_disbursement", sourceId: funding.id, reversalDate: day, reason: input.reason, amountIQD: usd ? 0 : funding.amount, amountUSD: String(usd ? funding.amount : 0), sourceCashTransactionId: funding.cashTransactionId, sourceJournalEntryId: funding.journalEntryId, reversalCashTransactionId: cash?.id ?? null, reversalJournalEntryId: journal!.id, reversedBy: actor.userId });
  await tx.update(hrAdvanceFunding).set({ reversedAt: new Date(), reversalId }).where(and(eq(hrAdvanceFunding.id, funding.id), eq(hrAdvanceFunding.storeId, actor.storeId)));
  await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: actor.storeId, userId: actor.userId, action: "hr_advance_funding_reversed", resource: "hr_advances", resourceId: advance.id, details: JSON.stringify({ fundingId: funding.id, reversalId, reason: input.reason, date: day, kind: funding.kind }) });
  return { success: true, reversalId, cashTransactionId: cash?.id ?? null, journalEntryId: journal?.id ?? null };
}
