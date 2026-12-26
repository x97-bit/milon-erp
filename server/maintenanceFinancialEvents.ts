import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation, assertV5MaintenanceRefundAccount } from "./v5bankDocument";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import { db, schema } from "./db";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { readSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import { protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { addJournalEntry, requireCashTransaction } from "./financePostingService";
import { operationRequestId, withOperation } from "./operationReceipt";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { assertConsumedPartsReturned, assertPartDepositsSettled, assertRepairHasNoSettlement } from "./maintenanceUnrepairedReturn";

const money = z.number().int().min(1).max(2_147_483_647);
const date = z.string().refine(isCanonicalBusinessDate, "تاريخ غير صالح");
const channel = z.enum(["cash", "card"]);
const text = z.string().trim().min(2).max(255);
import { maintenancePaymentAllocations, SERVICE_PAYMENT_EVENTS, eventMetadata, serviceDepositTotal, maintenanceDeliveryPlan, persistedDeliveryResult, technicianBalance, type MaintenancePaymentAllocation } from "./maintenanceFinancialRules";
export { maintenancePaymentAllocations, serviceDepositTotal, maintenanceDeliveryPlan, persistedDeliveryResult } from "./maintenanceFinancialRules";
export type { MaintenancePaymentAllocation } from "./maintenanceFinancialRules";
export async function loadServicePaymentEvents(tx: any, storeId: string, id: string) {
  return tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, id), inArray(schema.maintenanceEvents.eventType, [...SERVICE_PAYMENT_EVENTS])));
}
export async function assertNoServiceDeposit(tx: any, storeId: string, id: string) {
  if (serviceDepositTotal(await loadServicePaymentEvents(tx, storeId, id)) > 0) throw new TRPCError({ code: "CONFLICT", message: "يجب رد عربون الخدمة قبل الإلغاء أو رد الجهاز" });
}
export async function postMaintenancePayment(tx: any, ctx: any, input: { id: string; amountIqd: number; paymentMethod: "cash" | "card"; paymentReference?: string; direction: "in" | "out"; kind: string; journalKind?: string; effectiveDate: string; party?: string; referenceType?: string }) {
  if (input.paymentMethod === "card" && !input.paymentReference) throw new TRPCError({ code: "BAD_REQUEST", message: "مرجع الدفع الإلكتروني مطلوب" });
  if (input.paymentMethod === "cash" && input.effectiveDate !== businessDate()) throw new TRPCError({ code: "BAD_REQUEST", message: "الدفع النقدي يؤرخ بيوم القاصة الحالي بتوقيت بغداد؛ لا يجوز تأريخه بأثر رجعي" });
  const referenceType = input.referenceType || "maintenance_payment";
  const cash = input.paymentMethod === "cash" ? await requireCashTransaction({ storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: input.kind, direction: input.direction, amountIQD: input.amountIqd, referenceType, referenceId: input.id, description: input.kind, executor: tx }) : null;
  const journal = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: input.journalKind || input.kind, entryDate: input.effectiveDate, description: `${input.kind}${input.paymentReference ? ` — ${input.paymentReference}` : ""}`, ...(input.direction === "in" ? { debitAmountIQD: input.amountIqd } : { creditAmountIQD: input.amountIqd }), referenceType, referenceId: input.id, relatedParty: input.party, executor: tx });
  return { cashTransactionId: cash?.id || null, journalEntryId: journal.id };
}
async function lockedRepair(tx: any, storeId: string, id: string, type: "internal" | "external") {
  const table = type === "external" ? schema.externalMaintenance : schema.maintenance;
  const [record] = await tx.select().from(table).where(and(eq(table.id, id), eq(table.storeId, storeId))).limit(1).for("update");
  if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
  return record;
}
const technicianEvents = ["technician_obligation", "technician_payment", "technician_payment_reversal"];
async function loadTechnicianEvents(tx: any, storeId: string, id: string, type: string) {
  return tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, storeId), eq(schema.maintenanceEvents.maintenanceType, type), eq(schema.maintenanceEvents.maintenanceId, id), inArray(schema.maintenanceEvents.eventType, technicianEvents)));
}
export function technicianProcedures(type: "internal" | "external") {
  const path = type === "internal" ? "maintenance" : "externalMaintenance";
  return {
    technicianAccount: protectedProcedure.use(requirePermission("maintenancePrice")).input(z.object({ id: z.string().min(1) }).strict()).query(async ({ input, ctx }) => {
      const table = type === "internal" ? schema.maintenance : schema.externalMaintenance;
      const [record] = await db.select().from(table).where(and(eq(table.id, input.id), eq(table.storeId, ctx.user.storeId))).limit(1);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      const events = await loadTechnicianEvents(db, ctx.user.storeId, input.id, type);
      return { ...technicianBalance(events), events: events.map((e: any) => ({ id: e.id, eventType: e.eventType, ...eventMetadata(e) })) };
    }),
    recordTechnicianObligation: protectedProcedure.use(requirePermission("maintenancePrice", "accountingManage")).input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1), technicianKind: z.enum(["internal", "external"]), beneficiaryId: text, beneficiaryName: text, costTreatment: z.enum(["independent", "included_in_payroll"]), effectiveDate: date }).strict()).mutation(async ({ input, ctx }) => db.transaction(async tx => withOperation(tx, ctx.user, `${path}.recordTechnicianObligation`, input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const record = await lockedRepair(tx, ctx.user.storeId, input.id, type);
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.effectiveDate, executor: tx });
      if (!["completed", "delivered"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "ثبّت تكلفة دورة الصيانة أولاً" });
      const events = await loadTechnicianEvents(tx, ctx.user.storeId, input.id, type);
      if (events.some((e: any) => e.eventType === "technician_obligation")) throw new TRPCError({ code: "CONFLICT", message: "استحقاق الفني مثبت مسبقاً" });
      const amountIqd = type === "internal" ? record.costDinar : record.laborCost;
      money.parse(amountIqd);
      if (input.technicianKind === "internal") {
        const [employee] = await tx.select().from(schema.hrEmployees).where(and(eq(schema.hrEmployees.storeId, ctx.user.storeId), eq(schema.hrEmployees.id, input.beneficiaryId), eq(schema.hrEmployees.status, "active"), eq(schema.hrEmployees.isArchived, false))).limit(1);
        if (!employee || employee.name !== input.beneficiaryName) throw new TRPCError({ code: "CONFLICT", message: "الفني الداخلي لا يطابق موظفاً فعالاً في متجرك" });
      }
      const metadata = { version: 1, amountIqd, technicianKind: input.technicianKind, beneficiaryId: input.beneficiaryId, beneficiaryName: input.beneficiaryName, costTreatment: input.costTreatment, effectiveDate: input.effectiveDate, sourceCostRecognized: true };
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: type, maintenanceId: input.id, eventType: "technician_obligation", metadata, performedByUserId: ctx.user.userId });
      return { ...metadata, paidIqd: 0, outstandingIqd: amountIqd };
    }))),
    settleTechnician: protectedProcedure.use(requirePermission("maintenancePrice", "accountingManage")).input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1), amountIqd: money, paymentMethod: channel, bank: bankDocumentSelection.optional(), paymentReference: text.optional(), effectiveDate: date }).strict()).mutation(async ({ input, ctx }) => db.transaction(async tx => withV5BankOperation(tx, ctx.user, `${path}.settleTechnician`, input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      await lockedRepair(tx, ctx.user.storeId, input.id, type);
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.effectiveDate, executor: tx });
      const balance = technicianBalance(await loadTechnicianEvents(tx, ctx.user.storeId, input.id, type));
      if (!balance.obligation || balance.obligation.costTreatment !== "independent") throw new TRPCError({ code: "CONFLICT", message: "لا يوجد استحقاق مستقل؛ تسوية الأجر المشمول بالراتب من مسار الرواتب فقط" });
      if (input.amountIqd > balance.outstandingIqd) throw new TRPCError({ code: "BAD_REQUEST", message: "الدفع يتجاوز مستحق الفني" });
      await prepareV5BankDocument(tx,ctx.user,{...input,currency:"IQD"});
      const paymentEventId = nanoid();
      const effects = await postMaintenancePayment(tx, ctx, { ...input, id: paymentEventId, direction: "out", kind: "maintenance_technician_payment", party: balance.obligation.beneficiaryName });
      const metadata = { version: 1, paymentEventId, amountIqd: input.amountIqd, paymentMethod: input.paymentMethod, paymentReference: input.paymentReference || null, effectiveDate: input.effectiveDate, beneficiaryId: balance.obligation.beneficiaryId, ...effects, sourceCostRecognized: true };
      await tx.insert(schema.maintenanceEvents).values({ id: paymentEventId, storeId: ctx.user.storeId, maintenanceType: type, maintenanceId: input.id, eventType: "technician_payment", metadata: JSON.stringify(metadata), performedByUserId: ctx.user.userId });
      const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,currency:"IQD",journalEntryId:effects.journalEntryId,reason:"دفع مستحق الفني الموثق"});
      return { ...metadata, bankPosting, outstandingIqd: balance.outstandingIqd - input.amountIqd };
    }))),
    reverseTechnicianPayment: protectedProcedure.use(requirePermission("maintenancePrice", "accountingManage")).input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1), paymentEventId: z.string().min(1), reason: z.string().trim().min(5).max(500), effectiveDate: date, paymentReference: text.optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async tx => withV5BankOperation(tx, ctx.user, `${path}.reverseTechnicianPayment`, input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      await lockedRepair(tx, ctx.user.storeId, input.id, type);
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.effectiveDate, executor: tx });
      const events = await loadTechnicianEvents(tx, ctx.user.storeId, input.id, type);
      const payment = events.find((e: any) => e.eventType === "technician_payment" && e.id === input.paymentEventId);
      if (!payment || events.some((e: any) => e.eventType === "technician_payment_reversal" && eventMetadata(e).paymentEventId === input.paymentEventId)) throw new TRPCError({ code: "CONFLICT", message: "الدفعة مفقودة أو معكوسة مسبقاً" });
      const original = eventMetadata(payment);
      if (original.paymentMethod === "party_allocation") throw new TRPCError({ code: "CONFLICT", message: "اعكس تخصيص الطرف من عمليته الأصلية؛ لا تنشئ حركة نقدية أو يومية مستقلة" });
      const reversalId = nanoid();
      const effects = await postMaintenancePayment(tx, ctx, { id: reversalId, amountIqd: original.amountIqd, paymentMethod: original.paymentMethod, paymentReference: input.paymentReference, direction: "in", kind: "maintenance_technician_reversal", effectiveDate: input.effectiveDate });
      const metadata = { version: 1, paymentEventId: input.paymentEventId, amountIqd: original.amountIqd, paymentMethod: original.paymentMethod, effectiveDate: input.effectiveDate, ...effects };
      await tx.insert(schema.maintenanceEvents).values({ id: reversalId, storeId: ctx.user.storeId, maintenanceType: type, maintenanceId: input.id, eventType: "technician_payment_reversal", metadata: JSON.stringify(metadata), reason: input.reason, performedByUserId: ctx.user.userId });
      const bankPosting = original.paymentMethod === "card" ? await reverseV5BankDocument(tx,ctx.user,{originalJournalEntryId:original.journalEntryId,reversalJournalEntryId:effects.journalEntryId,reference:"reverse:"+effects.journalEntryId,reason:input.reason}) : null;
      return { reversalId, ...metadata, bankPosting };
    }))),
  };
}
export const maintenanceServicePaymentProcedures = {
  cancellationParts: protectedProcedure.use(requirePermission("maintenanceCancel")).input(z.object({ id: z.string().trim().min(1).max(64) }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    const parts = await db.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, record.id));
    return parts.map((part: any) => ({ partId: part.id, partName: part.partName, quantity: part.quantity }));
  }),
  customerPaymentHistory: protectedProcedure.use(requirePermission("maintenanceView", "maintenanceFinancialDelivery")).input(z.object({ id: z.string().min(1) }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    const events = await db.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, ctx.user.storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, input.id), inArray(schema.maintenanceEvents.eventType, ["service_deposit", "service_deposit_refund", "delivered", "custody_released"])));
    return { netServiceDepositIqd: serviceDepositTotal(events), custody: record.status === "delivered" || events.some((e: any) => e.eventType === "custody_released") ? "released" as const : "held" as const, events: events.map((e: any) => ({ id: e.id, eventType: e.eventType, ...eventMetadata(e) })) };
  }),
  financialHistory: protectedProcedure.use(requirePermission("maintenanceView", "maintenancePrice")).input(z.object({ id: z.string().min(1) }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    const events = await db.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, ctx.user.storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, input.id), inArray(schema.maintenanceEvents.eventType, ["service_deposit", "service_deposit_refund", "delivered", "custody_released", ...technicianEvents])));
    return { netServiceDepositIqd: serviceDepositTotal(events), technician: technicianBalance(events), custody: record.status === "delivered" || events.some((e: any) => e.eventType === "custody_released") ? "released" as const : "held" as const, events: events.map((e: any) => ({ id: e.id, eventType: e.eventType, ...eventMetadata(e) })) };
  }),
  servicePayment: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1), amountIqd: money, paymentMethod: channel, bank: bankDocumentSelection.optional(), paymentReference: text.optional(), effectiveDate: date, action: z.enum(["deposit", "refund"]), reason: z.string().trim().min(5).max(500).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async tx => withV5BankOperation(tx, ctx.user, "externalMaintenance.servicePayment", input, async () => {
    await lockStoreFinance(ctx.user.storeId, tx);
    const record = await lockedRepair(tx, ctx.user.storeId, input.id, "external");
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.effectiveDate, executor: tx });
    if (record.status === "delivered") throw new TRPCError({ code: "CONFLICT", message: "الوديعة مطبقة على التسليم؛ استعمل تسوية الدين أو المرتجع الموثق" });
    const events = await loadServicePaymentEvents(tx, ctx.user.storeId, input.id);
    const current = serviceDepositTotal(events);
    await prepareV5BankDocument(tx,ctx.user,{...input,currency:"IQD"});
    if(input.action === "refund" && input.bank) await assertV5MaintenanceRefundAccount(tx,ctx.user,input.bank,events,BigInt(input.amountIqd));
    if (input.action === "refund") {
      if (!input.reason || input.amountIqd > current) throw new TRPCError({ code: "BAD_REQUEST", message: "الرد يحتاج سبباً ومبلغاً لا يتجاوز عربون الخدمة" });
      // Keep each original payment channel: no conversion of electronic deposits to cash.
      const byChannel = events.reduce((sum: number, e: any) => { const m = eventMetadata(e); return sum + (m.paymentMethod === input.paymentMethod ? (e.eventType === "service_deposit" ? m.amountIqd : -m.amountIqd) : 0); }, 0);
      if (input.amountIqd > byChannel) throw new TRPCError({ code: "BAD_REQUEST", message: "الرد يتجاوز المقبوض بقناة الدفع المختارة" });
    } else {
      if (record.status === "cancelled") throw new TRPCError({ code: "CONFLICT", message: "لا يجوز قبض عربون لخدمة ملغاة" });
      const simple = readSimpleMaintenanceSnapshot(record.workflowTemplateSnapshot);
      let ceiling = simple?.pricing.chargeAmount;
      if (ceiling === undefined) {
        const [estimate] = await tx.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id), eq(schema.maintenanceEstimates.status, "approved"))).limit(1);
        ceiling = estimate?.totalAmount;
      }
      const requests = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id)));
      const deposits = requests.reduce((sum: number, r: any) => sum + Number(r.depositAmount || 0) - Number(r.depositRefundAmount || 0), 0);
      if (ceiling === undefined || current + Number(deposits) + input.amountIqd > ceiling) throw new TRPCError({ code: "BAD_REQUEST", message: "العربون يتجاوز سعر الخدمة المعتمد بعد الودائع السابقة" });
    }
    const eventId = nanoid();
    const effects = await postMaintenancePayment(tx, ctx, { ...input, id: eventId, direction: input.action === "deposit" ? "in" : "out", kind: input.action === "deposit" ? "maintenance_deposit" : "maintenance_deposit_refund", party: record.customerName });
    const metadata = { version: 1, amountIqd: input.amountIqd, paymentMethod: input.paymentMethod, paymentReference: input.paymentReference || null, effectiveDate: input.effectiveDate, ...effects };
    await tx.insert(schema.maintenanceEvents).values({ id: eventId, storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: input.action === "deposit" ? "service_deposit" : "service_deposit_refund", reason: input.reason || null, metadata: JSON.stringify(metadata), performedByUserId: ctx.user.userId });
    const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,currency:"IQD",journalEntryId:effects.journalEntryId,reason:input.reason || "قبض عربون خدمة موثق"});
    return { eventId, ...metadata, bankPosting, netDepositIqd: current + (input.action === "deposit" ? input.amountIqd : -input.amountIqd) };
  }))),
  returnUnrepairedDevice: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1), recipientName: text, confirmationReference: text, outcome: z.enum(["unrepairable", "declined", "cancelled"]), effectiveDate: date }).strict()).mutation(async ({ input, ctx }) => db.transaction(async tx => withOperation(tx, ctx.user, "externalMaintenance.returnUnrepairedDevice", input, async () => {
    await lockStoreFinance(ctx.user.storeId, tx);
    const record = await lockedRepair(tx, ctx.user.storeId, input.id, "external");
    if (record.status !== "cancelled") throw new TRPCError({ code: "CONFLICT", message: "ألغ الخدمة وسوّ الودائع أولاً دون إكمال صوري" });
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.effectiveDate, executor: tx });
    await assertNoServiceDeposit(tx, ctx.user.storeId, input.id);
    const requests = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id)));
    assertPartDepositsSettled(requests);
    const [prior] = await tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, ctx.user.storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, input.id), eq(schema.maintenanceEvents.eventType, "custody_released"))).limit(1);
    if (prior) throw new TRPCError({ code: "CONFLICT", message: "سُلّم الجهاز غير المصلح مسبقاً؛ راجع إثبات التسليم" });
    await assertRepairHasNoSettlement(tx, ctx.user.storeId, record);
    await assertConsumedPartsReturned(tx, ctx.user.storeId, input.id, record);
    // This is custody only: an optional diagnosis charge needs a separately approved business policy and posting workflow.
    const metadata = { version: 1, recipientName: input.recipientName, confirmationReference: input.confirmationReference, outcome: input.outcome, effectiveDate: input.effectiveDate, releasedAt: new Date().toISOString(), repairRevenueIqd: 0, diagnosticFeeIqd: 0 };
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "custody_released", fromStatus: "cancelled", toStatus: "cancelled", metadata, performedByUserId: ctx.user.userId });
    return metadata;
  }))),
};
