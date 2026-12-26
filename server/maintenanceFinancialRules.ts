import { TRPCError } from "@trpc/server";
import { z } from "zod";

const money = z.number().int().min(1).max(2_147_483_647);
const channel = z.enum(["cash", "card"]);
export const maintenancePaymentAllocations = z.array(z.object({ paymentMethod: channel, amountIqd: money, paymentReference: z.string().trim().min(3).max(255).optional() }).strict()).max(2);
export type MaintenancePaymentAllocation = z.infer<typeof maintenancePaymentAllocations>[number];
export const SERVICE_PAYMENT_EVENTS = ["service_deposit", "service_deposit_refund"] as const;
export function eventMetadata(event: { metadata?: string | null }): any {
  try { return JSON.parse(event.metadata || "{}"); } catch { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "بيانات الأثر المالي غير صالحة؛ يلزم مراجعتها" }); }
}
export function serviceDepositTotal(events: Array<{ eventType: string; metadata?: string | null }>): number {
  let total = 0;
  const balances = { cash: 0, card: 0 };
  for (const event of events) {
    if (!(SERVICE_PAYMENT_EVENTS as readonly string[]).includes(event.eventType)) continue;
    const m = eventMetadata(event);
    if (m.version !== 1 || !money.safeParse(m.amountIqd).success || !channel.safeParse(m.paymentMethod).success || !m.journalEntryId || (m.paymentMethod === "cash" && !m.cashTransactionId)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "وديعة الخدمة غير موثقة بسند مالي" });
    total += event.eventType === "service_deposit" ? m.amountIqd : -m.amountIqd;
    balances[m.paymentMethod as "cash" | "card"] += event.eventType === "service_deposit" ? m.amountIqd : -m.amountIqd;
  }
  if (![total, balances.cash, balances.card].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "رصيد وديعة الخدمة غير متصالح بالقناة الأصلية" });
  return total;
}
export function maintenanceDeliveryPlan(charge: number, deposit: number, allocations?: MaintenancePaymentAllocation[], method = "cash") {
  if (![charge, deposit].every(v => Number.isSafeInteger(v) && v >= 0 && v <= 2_147_483_647) || deposit > charge) throw new TRPCError({ code: "CONFLICT", message: "الوديعة أكبر من سعر الخدمة أو المصدر غير صالح" });
  const due = charge - deposit;
  const payments = allocations ?? (method === "credit" || due === 0 ? [] : [{ paymentMethod: method as "cash" | "card", amountIqd: due }]);
  const seen = new Set<string>();
  for (const payment of payments) {
    if (!money.safeParse(payment.amountIqd).success || !channel.safeParse(payment.paymentMethod).success || seen.has(payment.paymentMethod)) throw new TRPCError({ code: "BAD_REQUEST", message: "توزيع الدفع غير صالح أو يكرر القناة" });
    seen.add(payment.paymentMethod);
  }
  const amountCollected = payments.reduce((sum, payment) => sum + payment.amountIqd, 0);
  if (amountCollected > due) throw new TRPCError({ code: "BAD_REQUEST", message: "القبض يتجاوز المتبقي بعد الوديعة" });
  return { payments, amountCollected, creditAmount: due - amountCollected, depositApplied: deposit, due };
}
export function persistedDeliveryResult(record: any, event: any) {
  if (!event) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "إيصال التسليم التاريخي مفقود؛ راجع السجل ولا تعاود القبض" });
  const m = eventMetadata(event);
  const amount = m.amountCollected ?? m.amount;
  if (![amount, m.depositApplied, m.originalChargeAmount].every(v => Number.isSafeInteger(v) && v >= 0) || m.originalChargeAmount !== Number(record.chargeAmount || 0) || amount + m.depositApplied > m.originalChargeAmount || (m.paymentMethod || "cash") !== (record.paymentMethod || "cash")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تفاصيل إيصال التسليم غير متصالحة؛ لا يمكن تخمين المقبوض" });
  if (m.allocations && (!Number.isSafeInteger(m.creditAmount) || m.creditAmount < 0 || amount + m.depositApplied + m.creditAmount !== m.originalChargeAmount || m.allocations.reduce((sum: number, a: any) => sum + a.amountIqd, 0) !== amount)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "توزيع إيصال التسليم غير متصالح" });
  return { amountCollected: amount, depositApplied: m.depositApplied, ...(m.creditAmount !== undefined ? { creditAmount: m.creditAmount } : {}), linkedDebtId: m.linkedDebtId || null, cashTransactionId: m.cashTransactionId || null, journalEntryId: m.journalEntryId || null, ...(m.allocations ? { allocations: m.allocations } : {}), alreadyDelivered: true as const };
}
export function technicianBalance(events: any[]) {
  const obligations = events.filter(e => e.eventType === "technician_obligation");
  if (obligations.length > 1) throw new TRPCError({ code: "CONFLICT", message: "استحقاق الفني مكرر؛ يلزم مراجعة" });
  const obligation = obligations[0] ? eventMetadata(obligations[0]) : null;
  if (obligation && (!money.safeParse(obligation.amountIqd).success || !obligation.beneficiaryId || !obligation.sourceCostRecognized)) throw new TRPCError({ code: "CONFLICT", message: "استحقاق الفني غير موثق" });
  let paidIqd = 0;
  const reversals = events.filter(e => e.eventType === "technician_payment_reversal").map(e => eventMetadata(e).paymentEventId);
  if (new Set(reversals).size !== reversals.length) throw new TRPCError({ code: "CONFLICT", message: "عكس دفعة الفني مكرر" });
  const reversed = new Set(reversals);
  for (const e of events.filter(e => e.eventType === "technician_payment")) {
    const m = eventMetadata(e);
    const allocation = m.paymentMethod === "party_allocation";
    const allocationEvidence = allocation && m.version === 2 && m.cashEffect === "0" && typeof m.settlementId === "string" && m.settlementId.length > 0 && !m.cashTransactionId && !m.journalEntryId;
    if (!money.safeParse(m.amountIqd).success || (allocation ? !allocationEvidence : !m.journalEntryId || (m.paymentMethod === "cash" && !m.cashTransactionId))) throw new TRPCError({ code: "CONFLICT", message: "دفعة الفني غير موثقة" });
    if (!reversed.has(e.id)) paidIqd += m.amountIqd;
  }
  if (!Number.isSafeInteger(paidIqd) || paidIqd < 0 || (obligation && paidIqd > obligation.amountIqd)) throw new TRPCError({ code: "CONFLICT", message: "رصيد الفني غير متصالح" });
  return { obligation, paidIqd, outstandingIqd: obligation ? obligation.amountIqd - paidIqd : 0 };
}
