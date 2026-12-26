import { postInventoryReservation, postInventoryCapitalization } from "./rem24inventoryPosting";
import { postStockWriterMovement, stockRepairTransfer } from "./v4stockWriter";
import { assertProfileSnapshotUnchanged, assertCustomerProfileWritable } from "./customerSaleIdentity";
import { lockRepairIdentity, resolveRepairProfileDebt, assertNewUnassignedRepairDebt } from "./maintenanceProfile";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { unlinkedLockIdentity } from "./unlinkedReceivableIdentity";
import { z } from "zod";
import { CUSTOMER_PURCHASE_SUPPLIER_ID } from "../shared/customerPurchase";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, ne, desc, sql, and, gte, lte, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { addCashTransaction, addJournalEntry, requireCashTransaction } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { calculateMaintenanceCostIQD, calculatePurchaseUnitCostIQD } from "./maintenanceCost";
import { internalMaintenanceDisplayCosts, internalMaintenanceCompletionCosts } from "./internalMaintenanceCompletionCost";
import { appendMaintenanceEvent, assertMaintenanceTransition } from "./maintenanceWorkflow";
import { createHash } from "node:crypto";
import { calculateTrackedLaborMinutes, MAINTENANCE_PRIORITIES } from "./maintenanceAssignment";
import { assignMaintenanceTechnician, pauseMaintenanceWork, resumeMaintenanceWork, setMaintenancePriority } from "./maintenanceQueue";
import { getPrivateMaintenancePhotoUrl, uploadPrivateMaintenancePhoto } from "./maintenancePhotoStorage";
import { assertApprovedEstimateMatchesCompletion, assertEstimateValidityDate, calculateMaintenanceEstimateTotals, MAINTENANCE_ESTIMATE_ITEM_TYPES } from "./maintenanceEstimate";
import { assertInventoryReservationAvailable, assertMaintenanceDeposit, assertPartRequestTransition, calculateNetMaintenanceDeposit, calculateRemainingMaintenanceCollection } from "./maintenancePartRequest";
import { assertQaOverrideAllowed, assertQaSeparation, calculateMaintenanceQaResult } from "./maintenanceQa";
import { buildExternalMaintenanceQueueSummary } from "./maintenanceQueueSummary";
import { businessDate } from "../shared/businessDate";
import { isMaintenanceCostUnrecorded, isSimpleMaintenanceRecord, readSimpleMaintenanceSnapshot, SIMPLE_MAINTENANCE_FLOW, SIMPLE_MAINTENANCE_SERIES_ID, SIMPLE_MAINTENANCE_VERSION } from "../shared/simpleMaintenance";
import { simpleMaintenanceProcedures } from "./simpleMaintenanceRouter";
import {
  appendDebtIncrease,
  createReceivableDebtAccountWithIncrease,
  decimalNumberToMinor,
  resolveReceivableDebtAccount,
} from "./debtAccountLedger";
import { normalizeDebtCustomerPhone } from "../shared/debtAccountIdentity";
import { maintenanceCustomerAccountRouter } from "./maintenanceCustomerAccountRouter";
import { operationRequestId, withOperation } from "./operationReceipt";
import { bankDocumentSelection, type BankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { assertV6COriginalAccount } from "./v6CAccount";
import { v2Enabled } from "./v2Gate";
import { isCanonicalBusinessDate } from "../shared/businessDate";
import { technicianProcedures, maintenanceServicePaymentProcedures, maintenancePaymentAllocations, maintenanceDeliveryPlan, persistedDeliveryResult, loadServicePaymentEvents, serviceDepositTotal, assertNoServiceDeposit, postMaintenancePayment, type MaintenancePaymentAllocation } from "./maintenanceFinancialEvents";
import { loadWarrantyRecord } from "./warrantyCoverage";
import { assertPartDepositsSettled, assertRepairHasNoSettlement, returnedMaintenanceParts, restoreConfirmedMaintenanceParts } from "./maintenanceUnrepairedReturn";

// ============ MAINTENANCE ROUTER ============
// Contains: internal maintenance + external maintenance

/** Largest value of a MySQL INT column; every dinar amount in these routers is stored as INT (MNT-10). */
const MAINTENANCE_INT_MAX = 2_147_483_647;
type ExternalMaintenancePaymentMethod = "cash" | "card" | "credit";

/** Customer and device identity of a repair; frozen once the repair is completed (MNT-04). */
const LEGACY_IDENTITY_FIELDS = new Set(["customerName", "customerPhone", "deviceModel", "deviceColor", "deviceImei", "issueDescription"]);
/** Central legacy-workflow mutation guard; read/history endpoints stay safe. */
function assertLegacyWorkflow(record: { workflowTemplateSnapshot?: string | null }) {
  if (isSimpleMaintenanceRecord(record)) {
    throw new TRPCError({ code: "CONFLICT", message: "الصيانة المبسطة لا تستخدم إجراءات التشخيص أو التسعير أو الجودة القديمة" });
  }
}

const deviceFunctionalChecksSchema = z.object({
  display: z.enum(["pass", "fail", "not_tested"]),
  touch: z.enum(["pass", "fail", "not_tested"]),
  cameras: z.enum(["pass", "fail", "not_tested"]),
  audio: z.enum(["pass", "fail", "not_tested"]),
  charging: z.enum(["pass", "fail", "not_tested"]),
  connectivity: z.enum(["pass", "fail", "not_tested"]),
  buttons: z.enum(["pass", "fail", "not_tested"]),
  biometrics: z.enum(["pass", "fail", "not_tested"]),
}).strict();

const qaCheckResultSchema = z.enum(["pass", "fail", "not_applicable"]);
const maintenanceQaChecklistSchema = z.object({
  repairedIssue: qaCheckResultSchema,
  powerAndBoot: qaCheckResultSchema,
  displayAndTouch: qaCheckResultSchema,
  chargingAndBattery: qaCheckResultSchema,
  audio: qaCheckResultSchema,
  cameras: qaCheckResultSchema,
  connectivity: qaCheckResultSchema,
  biometrics: qaCheckResultSchema,
  privacyAndCustomerData: qaCheckResultSchema,
}).strict();

/** A request holds stock aside while it is reserved, or while a received special order is linked to an inventory row (MNT-02). */
function requestHoldsReservation(request: { status?: string | null; inventoryId?: string | null }) {
  return Boolean(request.inventoryId) && (request.status === "reserved" || request.status === "received");
}
/** Releases one request's reservation under a stock-row lock; the quantity never drops below zero. */
async function releaseRequestReservation(tx: any, storeId: string, request: { id: string; externalMaintenanceId: string; inventoryId?: string | null; quantity?: number | null }, actor: {userId: string | null}) {
  const [inventory] = await tx.select().from(schema.inventory).where(and(
    eq(schema.inventory.id, request.inventoryId as string), eq(schema.inventory.storeId, storeId),
  )).limit(1).for("update");
  if (!inventory || !actor.userId) throw new TRPCError({code:"CONFLICT",message:"مصدر الحجز أو منفذه غير مثبت"});
  const quantity = Number(request.quantity);
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new TRPCError({ code: "CONFLICT", message: "كمية الحجز غير صالحة؛ راجع الطلب قبل تحريره" });
  const result = await tx.update(schema.inventory).set({ reservedQuantity: sql`${schema.inventory.reservedQuantity} - ${quantity}` }).where(and(
    eq(schema.inventory.id, request.inventoryId as string), eq(schema.inventory.storeId, storeId),
    gte(schema.inventory.reservedQuantity, quantity),
  ));
  if (Number((result as any)?.[0]?.affectedRows ?? (result as any)?.affectedRows ?? 0) !== 1) {
    throw new TRPCError({ code: "CONFLICT", message: "حجز القطعة غير متسق؛ لم يتم تحرير حجز صيانة أخرى" });
  }
  await postInventoryReservation(tx,{actor:{storeId,userId:actor.userId},item:inventory,postingId:nanoid(),sourceDocument:request.externalMaintenanceId,sourceEventKey:"reservation_release:"+request.id,date:businessDate(),reservedBefore:Number(inventory.reservedQuantity),reservedAfter:Number(inventory.reservedQuantity)-quantity});
}
export async function replaceEstimatePartRequests(tx: any, input: {
  storeId: string;
  maintenanceId: string;
  estimateId: string;
  actor: { userId: string | null; employeeId: string | null };
}) {
  const previousRequests = await tx.select().from(schema.maintenancePartRequests).where(and(
    eq(schema.maintenancePartRequests.storeId, input.storeId),
    eq(schema.maintenancePartRequests.externalMaintenanceId, input.maintenanceId),
    inArray(schema.maintenancePartRequests.status, ["requested", "reserved", "ordered", "received"]),
  ));
  if (previousRequests.some((request: any) => calculateNetMaintenanceDeposit(Number(request.depositAmount || 0), Number(request.depositRefundAmount || 0)) > 0)) {
    throw new TRPCError({ code: "CONFLICT", message: "يجب تسوية وديعة طلب القطعة السابق قبل اعتماد إصدار بديل" });
  }
  for (const request of previousRequests) {
    if (requestHoldsReservation(request)) await releaseRequestReservation(tx, input.storeId, request, input.actor);
    await tx.update(schema.maintenancePartRequests).set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(and(
      eq(schema.maintenancePartRequests.id, request.id), eq(schema.maintenancePartRequests.storeId, input.storeId),
    ));
  }

  const estimateItems = await tx.select().from(schema.maintenanceEstimateItems).where(and(
    eq(schema.maintenanceEstimateItems.storeId, input.storeId),
    eq(schema.maintenanceEstimateItems.estimateId, input.estimateId),
    eq(schema.maintenanceEstimateItems.itemType, "part"),
  ));
  let hasSpecialOrder = false;
  for (const item of estimateItems) {
    const requestId = `mpr-${nanoid(20)}`;
    if (!item.inventoryId) {
      hasSpecialOrder = true;
      await tx.insert(schema.maintenancePartRequests).values({
        id: requestId, storeId: input.storeId, externalMaintenanceId: input.maintenanceId,
        estimateId: input.estimateId, estimateItemId: item.id, requestType: "special_order", status: "requested",
        description: item.description, quantity: item.quantity, requestedByUserId: input.actor.userId,
        requestedByEmployeeId: input.actor.employeeId,
      });
      continue;
    }
    const [inventoryItem] = await tx.select().from(schema.inventory).where(and(
      eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, input.storeId),
    )).for("update");
    if (!inventoryItem || inventoryItem.productType !== "spare_part" || inventoryItem.status !== "in_stock" ||
        ["in_maintenance", "needs_maintenance"].includes(inventoryItem.itemStatus ?? "")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "قطعة العرض لم تعد متاحة في مخزون المتجر" });
    }
    assertInventoryReservationAvailable({ quantity: Number(inventoryItem.quantity || 0), reservedQuantity: Number(inventoryItem.reservedQuantity || 0), requestedQuantity: item.quantity });
    await tx.update(schema.inventory).set({
      reservedQuantity: sql`${schema.inventory.reservedQuantity} + ${item.quantity}`,
    }).where(and(eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, input.storeId)));
    await tx.insert(schema.maintenancePartRequests).values({
      id: requestId, storeId: input.storeId, externalMaintenanceId: input.maintenanceId,
      estimateId: input.estimateId, estimateItemId: item.id, inventoryId: item.inventoryId,
      requestType: "inventory", status: "reserved", description: item.description, quantity: item.quantity,
      requestedByUserId: input.actor.userId, requestedByEmployeeId: input.actor.employeeId,
    });
    if (!input.actor.userId) throw new TRPCError({code:"CONFLICT",message:"منفذ الحجز غير مثبت"});
    await postInventoryReservation(tx,{actor:{storeId:input.storeId,userId:input.actor.userId},item:inventoryItem,postingId:nanoid(),sourceDocument:input.maintenanceId,sourceEventKey:"reservation:"+requestId,date:businessDate(),reservedBefore:Number(inventoryItem.reservedQuantity ?? 0),reservedAfter:Number(inventoryItem.reservedQuantity ?? 0)+item.quantity});
  }
  return { requestCount: estimateItems.length, hasSpecialOrder };
}

async function releaseOpenMaintenancePartRequests(tx: any, input: { storeId: string; maintenanceId: string; actor: {userId:string | null} }) {
  const requests = await tx.select().from(schema.maintenancePartRequests).where(and(
    eq(schema.maintenancePartRequests.storeId, input.storeId),
    eq(schema.maintenancePartRequests.externalMaintenanceId, input.maintenanceId),
    inArray(schema.maintenancePartRequests.status, ["requested", "reserved", "ordered", "received", "issued"]),
  ));
  // MNT-03: an issued request may still carry a net deposit; cancelling would otherwise strand it, so every state is checked.
  if (requests.some((request: any) => calculateNetMaintenanceDeposit(Number(request.depositAmount || 0), Number(request.depositRefundAmount || 0)) > 0)) {
    throw new TRPCError({ code: "CONFLICT", message: "يجب رد أو تسوية وديعة القطعة قبل إلغاء الصيانة" });
  }
  assertPartDepositsSettled(requests);
  const openRequests = requests.filter((request: any) => request.status !== "issued");
  for (const request of [...openRequests].sort((a, b) => String(a.inventoryId || "").localeCompare(String(b.inventoryId || "")) || a.id.localeCompare(b.id))) {
    if (requestHoldsReservation(request)) await releaseRequestReservation(tx, input.storeId, request, input.actor);
    await tx.update(schema.maintenancePartRequests).set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() }).where(and(
      eq(schema.maintenancePartRequests.id, request.id), eq(schema.maintenancePartRequests.storeId, input.storeId),
    ));
  }
  return openRequests.length;
}

export function maintenanceReceivableCustomerKey(storeId: string, customerPhone: string | null | undefined, customerName: string): string {
  const normalizedPhone = normalizeDebtCustomerPhone(customerPhone);
  const normalizedIdentity = customerWorkflowEnabled()
    ? unlinkedLockIdentity(customerPhone, customerName)
    : normalizedPhone || customerName.trim().toLocaleLowerCase("ar-IQ");
  return createHash("sha256").update(`${storeId}:${normalizedIdentity}`).digest("hex");
}

async function acquireMaintenanceReceivableLock(tx: any, input: { storeId: string; customerPhone?: string | null; customerName: string }) {
  const customerKey = maintenanceReceivableCustomerKey(input.storeId, input.customerPhone, input.customerName);
  const now = new Date();
  await tx.insert(schema.maintenanceReceivableLocks).values({
    id: `mrl-${nanoid(20)}`, storeId: input.storeId, customerKey, createdAt: now, updatedAt: now,
  }).onDuplicateKeyUpdate({ set: { updatedAt: now } });
  await tx.select({ id: schema.maintenanceReceivableLocks.id }).from(schema.maintenanceReceivableLocks).where(and(
    eq(schema.maintenanceReceivableLocks.storeId, input.storeId),
    eq(schema.maintenanceReceivableLocks.customerKey, customerKey),
  )).for("update");
  return customerKey;
}

export async function addExternalMaintenanceReceivable(tx: any, input: {
  storeId: string;
  userId: string;
  record: any;
  amount: number;
  transactionDate: string;
  existingDebtId?: string | null;
}) {
  const profileId = input.record.customerProfileId || null;
  const source = { customerName: input.record.customerName, customerPhone: input.record.customerPhone || null };
  if (!profileId) await acquireMaintenanceReceivableLock(tx, { storeId: input.storeId, ...source });
  const amountMinor = decimalNumberToMinor(input.amount, "مبلغ الصيانة الآجل");
  const existingDebt = profileId
    ? await resolveRepairProfileDebt(tx, input.storeId, profileId, input.existingDebtId)
    : await resolveReceivableDebtAccount(tx, { storeId: input.storeId, existingDebtId: input.existingDebtId, source });
  const debtDescription = `صيانة خارجية - ${input.record.deviceModel} (${input.record.issueDescription || ""})`;
  const transactionDescription = `تسليم صيانة خارجية - ${input.record.deviceModel}`;
  if (existingDebt) {
    await appendDebtIncrease(tx, {
      storeId: input.storeId,
      debt: existingDebt,
      amountMinor,
      transactionDate: input.transactionDate,
      description: transactionDescription,
      notes: `صيانة رقم ${input.record.id}`,
      source: { externalMaintenanceId: input.record.id },
    });
    return existingDebt.id;
  } else {
    if (!profileId) await assertNewUnassignedRepairDebt(tx, input.storeId, source);
    const created = await createReceivableDebtAccountWithIncrease(tx, {
      ...(profileId ? { customerProfileId: profileId } : {}),
      storeId: input.storeId,
      userId: input.userId,
      customerName: input.record.customerName,
      customerPhone: input.record.customerPhone || null,
      description: debtDescription,
      notes: `تم إنشاؤه تلقائياً عند تسليم صيانة رقم ${input.record.id}`,
      amountMinor,
      transactionDate: input.transactionDate,
      transactionDescription,
      source: { externalMaintenanceId: input.record.id },
    });
    return created.debtId;
  }
}

/**
 * Settles one completed external repair inside the caller's database transaction.
 * The repair row is the source event. Debt, cash and journal rows are traceable
 * effects and are never used to recompute the repair's earned revenue.
 */
async function settleExternalMaintenanceDelivery(
  tx: any,
  record: any,
  paymentMethod: ExternalMaintenancePaymentMethod | undefined,
  ctx: any,
  existingDebtId?: string | null,
  allocations?: MaintenancePaymentAllocation[],
  bank?: BankDocumentSelection,
  operationId?: string,
) {
  assertCustomerProfileWritable(record);
  assertMaintenanceTransition("external", record.status, "delivered");
  // Simple repairs deliberately have no QA stage. This classifier reads only
  // their immutable workflow snapshot and never writes fake QA evidence.
  if (!isSimpleMaintenanceRecord(record) && !["passed", "overridden", "legacy_passed"].includes(record.qaStatus || "not_started")) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يمكن تسليم الجهاز قبل اجتياز فحص الجودة النهائي" });
  }
  const [{ deposits }] = await tx.select({ deposits: sql<number>`COALESCE(SUM(${schema.maintenancePartRequests.depositAmount} - ${schema.maintenancePartRequests.depositRefundAmount}), 0)` })
    .from(schema.maintenancePartRequests)
    .where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, record.id)));
  const depositApplied = Number(deposits || 0) + serviceDepositTotal(await loadServicePaymentEvents(tx, ctx.user.storeId, record.id));
  const amount = calculateRemainingMaintenanceCollection(Number(record.chargeAmount || 0), depositApplied);
  const deliveryDate = businessDate();
  const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
  await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: deliveryDate, executor: tx });
  const plan = maintenanceDeliveryPlan(Number(record.chargeAmount || 0), depositApplied, allocations, paymentMethod || "cash");
  const effectivePaymentMethod = allocations ? (plan.creditAmount > 0 ? "credit" : allocations.some(a => a.paymentMethod === "cash") ? "cash" : allocations[0]?.paymentMethod || paymentMethod || "cash") : paymentMethod || "cash";
  const electronic = plan.payments.find(p => p.paymentMethod === "card");
  if (bank && !electronic) throw new TRPCError({code:"BAD_REQUEST",message:"لا توجد دفعة إلكترونية لربط الحساب"});
  // Existing bank proof is a single source/journal. Mixed receipts with a till
  // or debt leg need independent payment evidence, not a fabricated source.
  if (v2Enabled(ctx.user.storeId,"bank") && electronic && (plan.payments.length !== 1 || plan.creditAmount > 0)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"التسليم الإلكتروني المختلط يحتاج دليل دفع مستقل؛ استخدم العربون الإلكتروني ثم التسليم النقدي أو الآجل"});
  if (electronic) await prepareV5BankDocument(tx,ctx.user,{paymentMethod:"card",currency:"IQD",bank,requestId:operationId});
  let linkedDebtId: string | null = null;

  if (plan.creditAmount > 0) {
    linkedDebtId = await addExternalMaintenanceReceivable(tx, {
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      record,
      amount: plan.creditAmount,
      transactionDate: deliveryDate,
      existingDebtId,
    });
  }

  const cashTransaction = !allocations && effectivePaymentMethod === "cash" && amount > 0
    ? await requireCashTransaction({
      closedMessage: "القاصة مغلقة: افتح جلسة القاصة لتحصيل مبلغ الصيانة نقداً، أو اختر طريقة دفع أخرى",
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "maintenance_collection",
      direction: "in",
      amountIQD: amount,
      referenceType: "external_maintenance",
      referenceId: record.id,
      description: `تحصيل صيانة خارجية #${record.id} — ${record.customerName}`,
      executor: tx,
    })
    : null;

  const journalEntry = !allocations && amount > 0
    ? await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "maintenance",
      entryDate: deliveryDate,
      description: `تسليم صيانة خارجية #${record.id} — ${record.customerName} — ${amount.toLocaleString()} IQD`,
      // A credit delivery is receivable, not cash flow. Keep a zero-value
      // trace entry instead of inflating the journal-backed cash-flow report.
      debitAmountIQD: effectivePaymentMethod === "credit" ? 0 : amount,
      referenceType: "external_maintenance",
      referenceId: record.id,
      relatedParty: record.customerName,
      executor: tx,
    })
    : null;

  const paymentEffects = [];
  if (allocations) for (const allocation of plan.payments) {
    paymentEffects.push({ ...allocation, ...await postMaintenancePayment(tx, ctx, { id: record.id, ...allocation, direction: "in", kind: "maintenance_collection", journalKind: "maintenance", effectiveDate: deliveryDate, party: record.customerName, referenceType: "external_maintenance" }) });
  }
  await tx.update(schema.externalMaintenance).set({
    status: "delivered",
    paymentMethod: effectivePaymentMethod,
    ...(record.customerProfileId ? { customerProfileId: record.customerProfileId } : {}),
    linkedDebtId,
    cashTransactionId: cashTransaction?.id || paymentEffects.find(p => p.cashTransactionId)?.cashTransactionId || null,
    journalEntryId: journalEntry?.id || paymentEffects[0]?.journalEntryId || null,
    deliveredAt: new Date(),
    deliveredBy: ctx.user.name || ctx.user.userId,
    deliveredByUserId: attribution.userId,
    deliveredByEmployeeId: attribution.employeeId,
  }).where(and(eq(schema.externalMaintenance.id, record.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
  await appendMaintenanceEvent(tx, {
    storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: record.id,
    eventType: "delivered", fromStatus: record.status, toStatus: "delivered",
    metadata: { customerProfileId: record.customerProfileId || null, paymentMethod: effectivePaymentMethod, amount: allocations ? plan.amountCollected : amount, ...(allocations ? { amountCollected: plan.amountCollected, creditAmount: plan.creditAmount, allocations: paymentEffects } : {}), originalChargeAmount: Number(record.chargeAmount || 0), depositApplied, linkedDebtId, cashTransactionId: cashTransaction?.id || paymentEffects.find(p => p.cashTransactionId)?.cashTransactionId || null, journalEntryId: journalEntry?.id || paymentEffects[0]?.journalEntryId || null },
    performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
  });

  const bankPosting = electronic ? await postV5BankDocument(tx,ctx.user,{paymentMethod:"card",currency:"IQD",bank,requestId:operationId,journalEntryId:journalEntry?.id || paymentEffects[0]?.journalEntryId,reason:"تحصيل تسليم صيانة موثق"}) : null;
  const [linkedClaim] = await tx.select({ id: schema.warrantyClaims.id, status: schema.warrantyClaims.status, resolvedDate: schema.warrantyClaims.resolvedDate }).from(schema.warrantyClaims).where(and(
    eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.maintenanceId, record.id), eq(schema.warrantyClaims.decision, "approved"),
  )).limit(1).for("update");
  if (linkedClaim && ["resolved", "in_progress"].includes(linkedClaim.status)) {
    // Custody delivery must not move an already recognised warranty cost to today.
    await tx.update(schema.warrantyClaims).set({ status: "closed", ...(linkedClaim.resolvedDate ? {} : { resolvedDate: deliveryDate }), updatedAt: new Date() }).where(and(eq(schema.warrantyClaims.id, linkedClaim.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId)));
  }

  return { ...(bankPosting != null ? { bankPosting } : {}), amountCollected: allocations ? plan.amountCollected : amount, depositApplied, ...(allocations ? { creditAmount: plan.creditAmount, allocations: paymentEffects } : {}), linkedDebtId, cashTransactionId: cashTransaction?.id || paymentEffects.find(p => p.cashTransactionId)?.cashTransactionId || null, journalEntryId: journalEntry?.id || paymentEffects[0]?.journalEntryId || null };
}

export const maintenanceListRouter = router({
  ...technicianProcedures("internal"),
  // OPTIMIZED: Batch loading instead of N+1 queries
  list: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const maintenanceRecords = await db.select().from(schema.maintenance)
      .where(eq(schema.maintenance.storeId, ctx.user.storeId))
      .orderBy(
        sql`CASE WHEN ${schema.maintenance.status} IN ('completed', 'cancelled') THEN 1 ELSE 0 END ASC`,
        sql`CASE ${schema.maintenance.priority} WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END DESC`,
        schema.maintenance.createdAt,
      );
    
    if (maintenanceRecords.length === 0) return [];
    
    // Batch load all related data in parallel
    const purchaseIds = maintenanceRecords.map(m => m.purchaseId).filter(Boolean) as string[];
    const maintenanceIds = maintenanceRecords.map(m => m.id);
    
    const [purchases, allParts, devices] = await Promise.all([
      purchaseIds.length > 0 
        ? db.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.storeId, ctx.user.storeId), inArray(schema.supplierPurchases.id, purchaseIds)))
        : Promise.resolve([]),
      db.select().from(schema.maintenanceParts).where(inArray(schema.maintenanceParts.maintenanceId, maintenanceIds)),
      purchaseIds.length ? db.select().from(schema.inventory).where(and(eq(schema.inventory.storeId, ctx.user.storeId), inArray(schema.inventory.purchaseId, purchaseIds))) : Promise.resolve([]),
    ]);
    
    // Build lookup maps for O(1) access
    const purchaseMap = new Map(purchases.map(p => [p.id, p]));
    const partsMap = new Map<string, typeof allParts>();
    for (const part of allParts) {
      const existing = partsMap.get(part.maintenanceId) || [];
      existing.push(part);
      partsMap.set(part.maintenanceId, existing);
    }
    
    // Assemble results without additional queries
    const enrichedRecords = maintenanceRecords.map((m) => {
      const purchase = purchaseMap.get(m.purchaseId || '');
      const parts = partsMap.get(m.id) || [];
      const partsCostTotal = parts.reduce((sum, p) => sum + (p.costDinar * p.quantity), 0);
      const purchaseCostDinar = purchase ? calculatePurchaseUnitCostIQD(purchase) : 0;
      const maintenanceCost = calculateMaintenanceCostIQD({ laborCostDinar: m.costDinar, partsCostDinar: partsCostTotal });
      return {
        ...m,
        model: purchase?.model || purchase?.name || '',
        color: purchase?.color || '',
        imei: purchase?.imei || '',
        storage: purchase?.storage || '',
        priceUSD: purchase?.priceUSD || '0',
        purchaseCurrency: purchase?.purchaseCurrency || "IQD",
        priceOriginal: purchase?.priceOriginal || "0",
        exchangeRateAtPurchase: purchase?.exchangeRateAtPurchase || "0",
        purchaseCostDinar,
        supplierId: purchase?.supplierId || '',
        parts,
        partsCostTotal,
        laborCostDinar: maintenanceCost.laborCostDinar,
        totalMaintenanceCostDinar: maintenanceCost.totalMaintenanceCostDinar,
        ...internalMaintenanceDisplayCosts(devices.find(device => device.id === m.inventoryId) || devices.find(device => device.purchaseId === m.purchaseId), m.status, purchaseCostDinar, maintenanceCost.totalMaintenanceCostDinar),
      };
    });
    
    return enrichedRecords;
  }),

  listByStatus: protectedProcedure.use(requirePermission("maintenanceView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.maintenance).where(and(eq(schema.maintenance.status, input), eq(schema.maintenance.storeId, ctx.user.storeId)));
  }),

  history: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(
      eq(schema.maintenance.id, input.id),
      eq(schema.maintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select().from(schema.maintenanceEvents).where(and(
      eq(schema.maintenanceEvents.storeId, ctx.user.storeId),
      eq(schema.maintenanceEvents.maintenanceType, "internal"),
      eq(schema.maintenanceEvents.maintenanceId, input.id),
    )).orderBy(desc(schema.maintenanceEvents.createdAt));
  }),

  technicians: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    return db.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name, jobTitle: schema.hrEmployees.jobTitle })
      .from(schema.hrEmployees).where(and(
        eq(schema.hrEmployees.storeId, ctx.user.storeId),
        eq(schema.hrEmployees.status, "active"),
        eq(schema.hrEmployees.isArchived, false),
      )).orderBy(schema.hrEmployees.name);
  }),

  assignTechnician: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(), technicianEmployeeId: z.string().min(1), reason: z.string().trim().min(3).max(500).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const technician = await assignMaintenanceTechnician(tx, { type: "internal", storeId: ctx.user.storeId, maintenanceId: input.id, technicianEmployeeId: input.technicianEmployeeId, reason: input.reason, actor });
    return { success: true, technician };
  })),

  setPriority: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(), priority: z.enum(MAINTENANCE_PRIORITIES), reason: z.string().trim().min(3).max(500).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await setMaintenancePriority(tx, { type: "internal", storeId: ctx.user.storeId, maintenanceId: input.id, priority: input.priority, reason: input.reason, actor });
    return { success: true };
  })),

  pauseWork: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({ id: z.string(), reason: z.string().trim().min(5).max(500) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await pauseMaintenanceWork(tx, { type: "internal", storeId: ctx.user.storeId, maintenanceId: input.id, reason: input.reason, actor });
    return { success: true };
  })),

  resumeWork: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({ id: z.string(), reason: z.string().trim().min(3).max(500).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const totalPausedMinutes = await resumeMaintenanceWork(tx, { type: "internal", storeId: ctx.user.storeId, maintenanceId: input.id, reason: input.reason, actor });
    return { success: true, totalPausedMinutes };
  })),

  update: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(),
    data: z.object({
      description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      costDinar: z.number().int().min(0).max(MAINTENANCE_INT_MAX).optional(),
      technicianName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      status: z.literal("in_progress").optional(),
    }).strict(),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => {
      if (input.data.costDinar !== undefined) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      const [record] = await tx.select().from(schema.maintenance).where(and(eq(schema.maintenance.id, input.id), eq(schema.maintenance.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      if (["completed", "cancelled"].includes(record.status) && (input.data.costDinar !== undefined || input.data.status !== undefined)) {
        throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل كلفة أو حالة دورة صيانة منتهية" });
      }
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      if (input.data.status) assertMaintenanceTransition("internal", record.status, input.data.status);
      const startedFields = input.data.status === "in_progress" && !record.startedAt ? { startedAt: new Date(), pausedAt: null } : {};
      await tx.update(schema.maintenance).set({ ...input.data, ...startedFields }).where(and(eq(schema.maintenance.id, input.id), eq(schema.maintenance.storeId, ctx.user.storeId)));
      await appendMaintenanceEvent(tx, {
        storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: input.id,
        eventType: input.data.status ? "status_changed" : "details_updated",
        fromStatus: record.status, toStatus: input.data.status || record.status,
        metadata: { changedFields: Object.keys(input.data) },
        performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
      });
      return { success: true };
    });
  }),

  // Add spare part to maintenance (consumes from inventory)
  addPart: protectedProcedure.use(requirePermission("maintenanceParts")).input(z.object({
    requestId: operationRequestId.optional(),
    maintenanceId: z.string(),
    inventoryId: z.string(), // spare_part inventory item
    quantity: z.number().int().min(1).max(100_000).default(1),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "maintenance.addPart", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [maintenanceRecord] = await tx.select().from(schema.maintenance).where(and(eq(schema.maintenance.id, input.maintenanceId), eq(schema.maintenance.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!maintenanceRecord || !["pending", "in_progress"].includes(maintenanceRecord.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "الصيانة غير موجودة أو منتهية ولا يمكن تعديل قطعها" });
      const sparePartQuery = tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.id, input.inventoryId),
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
      ));
      // The lock serializes concurrent consumption before availability is calculated.
      const lockedSparePartQuery = typeof (sparePartQuery as any).for === "function"
        ? (sparePartQuery as any).for("update")
        : sparePartQuery;
      const [sparePart] = await lockedSparePartQuery.limit(1);
      if (!sparePart) throw new TRPCError({ code: "NOT_FOUND", message: "قطعة الغيار غير موجودة في مخزون متجرك" });
      if (sparePart.productType !== "spare_part") throw new TRPCError({ code: "BAD_REQUEST", message: "يمكن استخدام قطع الغيار فقط في الصيانة" });
      if ((sparePart.quantity || 0) - (sparePart.reservedQuantity || 0) < input.quantity) throw new TRPCError({ code: "BAD_REQUEST", message: "الكمية المتاحة غير المحجوزة لا تكفي" });
      const partId = nanoid();
      const newQuantity = (sparePart.quantity || 0) - input.quantity;
      await tx.insert(schema.maintenanceParts).values({ id: partId, maintenanceId: input.maintenanceId, inventoryId: input.inventoryId, partName: sparePart.name, quantity: input.quantity, costDinar: sparePart.purchasePriceDinar || 0 });
      await tx.update(schema.inventory).set({ quantity: newQuantity }).where(and(eq(schema.inventory.id, input.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId)));
      await postStockWriterMovement(tx, { actor: ctx.user, item: sparePart, quantityBefore: Number(sparePart.quantity), quantityAfter: newQuantity, movement: { id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: sparePart.id, movementType: "out", quantity: input.quantity, productName: sparePart.name, productType: sparePart.productType, imei: sparePart.imei, source: "inventory", destination: "maintenance", referenceType: "maintenance", referenceId: input.maintenanceId, performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId, notes: `استخدام في صيانة رقم ${input.maintenanceId}`, movementDate: businessDate() } });
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: input.maintenanceId, eventType: "part_added", fromStatus: maintenanceRecord.status, toStatus: maintenanceRecord.status, metadata: { inventoryId: input.inventoryId, partName: sparePart.name, quantity: input.quantity, unitCostDinar: sparePart.purchasePriceDinar || 0 }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      return { id: partId, remainingQuantity: newQuantity };
    }));
  }),

  // Remove spare part from maintenance (restores inventory)
  removePart: protectedProcedure.use(requirePermission("maintenanceParts")).input(z.object({
    requestId: operationRequestId.optional(),
    partId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "maintenance.removePart", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [sourcePart] = await tx.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.id, input.partId)).limit(1);
      if (!sourcePart) throw new TRPCError({ code: "NOT_FOUND", message: "سجل القطعة غير موجود" });
      const [maintenanceRecord] = await tx.select().from(schema.maintenance).where(and(eq(schema.maintenance.id, sourcePart.maintenanceId), eq(schema.maintenance.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!maintenanceRecord || !["pending", "in_progress"].includes(maintenanceRecord.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل قطع صيانة منتهية أو من متجر آخر" });
      // Re-read after the cycle lock: another remove may already have committed.
      const [part] = await tx.select().from(schema.maintenanceParts).where(and(eq(schema.maintenanceParts.id, input.partId), eq(schema.maintenanceParts.maintenanceId, maintenanceRecord.id))).for("update").limit(1);
      if (!part) throw new TRPCError({ code: "CONFLICT", message: "أُعيدت هذه القطعة مسبقاً؛ لم تتكرر الكمية" });
      const [inventoryItem] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!inventoryItem) throw new TRPCError({ code: "NOT_FOUND", message: "قطعة المخزون المرتبطة غير موجودة في متجرك" });
      const newQuantity = (inventoryItem.quantity || 0) + part.quantity;
      await tx.update(schema.inventory).set({ quantity: newQuantity, status: "in_stock" }).where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId)));
      await tx.delete(schema.maintenanceParts).where(eq(schema.maintenanceParts.id, input.partId));
      await postStockWriterMovement(tx, { actor: ctx.user, item: inventoryItem, quantityBefore: Number(inventoryItem.quantity), quantityAfter: newQuantity, unitCostDinar: part.costDinar, movement: { id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: inventoryItem.id, movementType: "in", quantity: part.quantity, productName: inventoryItem.name, productType: inventoryItem.productType, imei: inventoryItem.imei, source: "maintenance", destination: "inventory", referenceType: "maintenance", referenceId: maintenanceRecord.id, performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId, notes: `استعادة من صيانة رقم ${maintenanceRecord.id}`, movementDate: businessDate() } });
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: maintenanceRecord.id, eventType: "part_removed", fromStatus: maintenanceRecord.status, toStatus: maintenanceRecord.status, metadata: { inventoryId: part.inventoryId, partName: part.partName, quantity: part.quantity }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      return { success: true, newQuantity };
    }));
  }),

  // Complete maintenance and move to inventory
  complete: protectedProcedure.use(requirePermission("maintenanceComplete")).input(z.object({
    requestId: operationRequestId.optional(),
    maintenanceId: z.string().min(1).max(64),
    laborCostDinar: z.number().int().min(0).max(2_147_483_647),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "maintenance.complete", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [maintenanceRecord] = await tx.select().from(schema.maintenance).where(and(
        eq(schema.maintenance.id, input.maintenanceId),
        eq(schema.maintenance.storeId, ctx.user.storeId),
      )).for("update");
      if (!maintenanceRecord) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      // Same-status edits are allowed by the generic helper, not by this one-time effect.
      if (maintenanceRecord.status === "completed") throw new TRPCError({ code: "CONFLICT", message: "تم إكمال هذه الصيانة مسبقاً؛ لم تُكرر حركة المخزون أو الكلفة" });
      assertMaintenanceTransition("internal", maintenanceRecord.status, "completed");
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      // Match sale locking: inventory before purchase, never the reverse.
      const linkedInventory = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.purchaseId, maintenanceRecord.purchaseId), eq(schema.inventory.storeId, ctx.user.storeId),
      )).for("update").limit(2);
      const [purchase] = await tx.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.id, maintenanceRecord.purchaseId), eq(schema.supplierPurchases.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "عملية شراء الجهاز غير موجودة في متجرك" });
      if (purchase.productType !== "phone" || purchase.quantity !== 1 || ["sold", "used"].includes(purchase.status)) {
        throw new TRPCError({ code: "CONFLICT", message: "مصدر الجهاز غير صالح للإرجاع من الصيانة الداخلية" });
      }
      const existingDevice = linkedInventory[0];
      if (linkedInventory.length > 1 || (maintenanceRecord.inventoryId && maintenanceRecord.inventoryId !== existingDevice?.id)) {
        throw new TRPCError({ code: "CONFLICT", message: "ربط الجهاز بالمخزون متعارض أو مفقود؛ لم يُنشأ جهاز بديل" });
      }
      if (existingDevice && (
        existingDevice.productType !== "phone" || existingDevice.quantity !== 1 ||
        !["in_stock", "in_maintenance"].includes(existingDevice.status) || (existingDevice.reservedQuantity ?? 0) !== 0 ||
        existingDevice.saleId || String(existingDevice.imei ?? "") !== String(purchase.imei ?? "")
      )) {
        throw new TRPCError({ code: "CONFLICT", message: "الجهاز المرتبط مباع أو محجوز أو غير مطابق؛ راجع سجله قبل الإكمال" });
      }
      const parts = await tx.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.maintenanceId)).for("update");
      const partsCostTotal = parts.reduce((sum, part) => sum + (part.costDinar * part.quantity), 0);
      const purchasePriceDinar = calculatePurchaseUnitCostIQD(purchase);
      const maintenanceCost = calculateMaintenanceCostIQD({ laborCostDinar: input.laborCostDinar, partsCostDinar: partsCostTotal });
      if (parts.some(part => !Number.isSafeInteger(part.quantity) || part.quantity < 1 || !Number.isSafeInteger(part.costDinar) || part.costDinar < 0) || !Number.isSafeInteger(partsCostTotal)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "مصدر كلفة قطع الصيانة غير صالح؛ لم يتغير المخزون" });
      }
      const inventoryId = existingDevice?.id ?? nanoid();
      if (purchase.imei) {
        const duplicateConditions = [eq(schema.inventory.imei, purchase.imei), eq(schema.inventory.storeId, ctx.user.storeId)];
        if (existingDevice) duplicateConditions.push(ne(schema.inventory.id, existingDevice.id));
        const duplicates = await tx.select({ id: schema.inventory.id }).from(schema.inventory).where(and(...duplicateConditions)).for("update").limit(1);
        if (duplicates.length > 0) throw new TRPCError({ code: "CONFLICT", message: "يوجد جهاز آخر بنفس IMEI في مخزون متجرك؛ راجع السجل قبل إكمال الصيانة" });
      }
      const costs = internalMaintenanceCompletionCosts(existingDevice ?? { totalCostDinar: purchasePriceDinar }, maintenanceCost);
      if (existingDevice) {
        // Keep quantity, purchase/FX, identity, images and sale prices of the same physical phone.
        await tx.update(schema.inventory).set({ ...costs, status: "in_stock", itemStatus: "ready", updatedAt: new Date() }).where(and(
          eq(schema.inventory.id, inventoryId), eq(schema.inventory.storeId, ctx.user.storeId),
        ));
      } else {
        await tx.insert(schema.inventory).values({ id: inventoryId, userId: ctx.user.userId, storeId: ctx.user.storeId, purchaseId: purchase.id, productType: "phone", name: purchase.name || purchase.model || "", model: purchase.model || purchase.name, color: purchase.color, imei: purchase.imei, storage: purchase.storage, quantity: 1, supplierId: purchase.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID ? null : purchase.supplierId, purchaseCurrency: purchase.purchaseCurrency, purchasePricePerUnit: purchase.priceOriginal, purchasePriceOriginal: purchase.priceOriginal, purchasePriceUSD: String(Number(purchase.priceUSD || 0)), purchasePriceDinar, exchangeRateAtPurchase: purchase.exchangeRateAtPurchase, ...costs, status: "in_stock", itemStatus: "ready", purchaseDate: purchase.purchaseDate });
      }
      const priorTransfers = existingDevice ? await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId, ctx.user.storeId), eq(schema.inventoryMovements.inventoryItemId, inventoryId), eq(schema.inventoryMovements.referenceId, input.maintenanceId))) : [];
      const hasOutboundTransfer = priorTransfers.some(m => m.movementType === "out" && m.source === "inventory" && m.destination === "maintenance");
      if (!existingDevice || hasOutboundTransfer) {
      await postStockWriterMovement(tx, { actor: ctx.user, item: existingDevice ?? {id:inventoryId,storeId:ctx.user.storeId,name:purchase.name || purchase.model || "",productType:"phone",quantity:1,status:"in_stock",imei:purchase.imei,purchaseId:purchase.id,purchasePriceDinar,totalCostDinar:purchasePriceDinar}, quantityBefore: 0, quantityAfter: 1, ...(existingDevice ? stockRepairTransfer(existingDevice) : {maintenanceDeltaDinar:0}), movement: { id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: inventoryId, movementType: "in", quantity: 1, productName: purchase.name || purchase.model || "", productType: "phone", imei: purchase.imei || null, source: "maintenance", destination: "inventory", referenceType: "maintenance", referenceId: input.maintenanceId, performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId, notes: "دخول من الصيانة", movementDate: businessDate() } });
      }

      const completedAt = new Date();
      const laborMinutes = calculateTrackedLaborMinutes({ startedAt: maintenanceRecord.startedAt, completedAt, pausedAt: maintenanceRecord.pausedAt, totalPausedMinutes: maintenanceRecord.totalPausedMinutes });
      await tx.update(schema.maintenance).set({ costDinar: maintenanceCost.laborCostDinar, status: "completed", activePurchaseId: null, inventoryId, completedAt, pausedAt: null, laborMinutes, completedByUserId: attribution.userId, completedByEmployeeId: attribution.employeeId }).where(and(eq(schema.maintenance.id, input.maintenanceId), eq(schema.maintenance.storeId, ctx.user.storeId)));
      await tx.update(schema.supplierPurchases).set({ status: "in_stock" }).where(and(eq(schema.supplierPurchases.id, purchase.id), eq(schema.supplierPurchases.storeId, ctx.user.storeId)));
      const stockCompletionEventId = nanoid();
      await appendMaintenanceEvent(tx, { id: stockCompletionEventId, storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: input.maintenanceId, eventType: "completed", fromStatus: maintenanceRecord.status, toStatus: "completed", metadata: { inventoryId, laborCostDinar: maintenanceCost.laborCostDinar, partsCostDinar: maintenanceCost.partsCostDinar, totalMaintenanceCostDinar: maintenanceCost.totalMaintenanceCostDinar, laborMinutes }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      await postInventoryCapitalization(tx,{actor:ctx.user,item:{...(existingDevice ?? {id:inventoryId,name:purchase.name || purchase.model || "",productType:"phone",quantity:1,imei:purchase.imei,purchaseId:purchase.id,purchasePriceDinar}),...costs,status:"in_stock"},postingId:nanoid(),sourceDocument:input.maintenanceId,sourceEventKey:"maintenance_cost:"+stockCompletionEventId,date:businessDate(completedAt),amountDinar:maintenanceCost.totalMaintenanceCostDinar});
      return { inventoryId };
    }));
  }),

  // MNT-05: the former returnToInventory endpoint overwrote saved valuations without a cycle lock or numeric bounds.
  // Valuation is written only by the locked internal completion service (internalMaintenanceCompletionCosts).
  delete: protectedProcedure.use(requirePermission("maintenanceCancel")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    reason: z.string().trim().min(5).max(500),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "maintenance.delete", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [maint] = await tx.select().from(schema.maintenance).where(and(eq(schema.maintenance.id, input.id), eq(schema.maintenance.storeId, ctx.user.storeId))).for("update").limit(1);
      if (!maint) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      if (maint.status === "cancelled") return { success: true, alreadyCancelled: true };
      assertMaintenanceTransition("internal", maint.status, "cancelled");
      const trashId = nanoid();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);

      const parts = await tx.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.id));
      // Validate every original stock link under lock before touching the archive.
      const restores = [];
      for (const part of [...parts].sort((a, b) => a.inventoryId.localeCompare(b.inventoryId))) {
        const [invItem] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId))).for("update").limit(1);
        if (!invItem || !Number.isSafeInteger(part.quantity) || part.quantity <= 0) {
          throw new TRPCError({ code: "CONFLICT", message: "تعذر مطابقة القطعة المستهلكة مع مخزون المتجر؛ لم تُلغَ الصيانة" });
        }
        restores.push({part, invItem});
      }
      await tx.insert(schema.trash).values({
        id: trashId,
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        itemType: "maintenance",
        originalId: input.id,
        itemData: JSON.stringify(maint),
        relatedData: JSON.stringify({ parts }),
        deletedAt: new Date(),
        deletedBy: ctx.user.userId,
        expiresAt,
      });

      for (const { part, invItem } of restores) {
          await tx.update(schema.inventory)
            .set({ quantity: sql`${schema.inventory.quantity} + ${part.quantity}`, status: "in_stock" })
            .where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId)));
          await postStockWriterMovement(tx, { actor: ctx.user, item: invItem, quantityBefore: Number(invItem.quantity), quantityAfter: Number(invItem.quantity) + part.quantity, unitCostDinar: part.costDinar, movement: {
            id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: invItem.id,
            movementType: "in", quantity: part.quantity, productName: invItem.name,
            productType: invItem.productType, imei: invItem.imei, source: "maintenance",
            destination: "inventory", referenceType: "maintenance_cancellation", referenceId: maint.id,
            performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
            performedByEmployeeId: attribution.employeeId, notes: `استعادة قطعة بعد حذف صيانة داخلية ${maint.id}`,
            movementDate: businessDate(),
          } });
      }
      await tx.delete(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.id));
      await tx.update(schema.inventoryMovements).set({ referenceType: "maintenance_archived" }).where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.referenceId, maint.id),
        eq(schema.inventoryMovements.referenceType, "maintenance"),
        sql`NOT EXISTS (SELECT 1 FROM xm_inventory_ledger AS posted WHERE posted.store_id = ${ctx.user.storeId} AND posted.posting_id = ${schema.inventoryMovements.id})`,
      ));
      await tx.update(schema.supplierPurchases)
        .set({ status: maint.inventoryId ? "in_stock" : "pending_maintenance" })
        .where(and(eq(schema.supplierPurchases.id, maint.purchaseId), eq(schema.supplierPurchases.storeId, ctx.user.storeId), ne(schema.supplierPurchases.status, "sold"), ne(schema.supplierPurchases.status, "used")));
      if (maint.inventoryId) {
        const [device] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, maint.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId))).for("update").limit(1);
        if (!device || device.status !== "in_maintenance" || device.quantity !== 1) throw new TRPCError({ code: "CONFLICT", message: "الجهاز المرتبط ليس في عهدة الصيانة" });
        const movements = await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId, ctx.user.storeId), eq(schema.inventoryMovements.inventoryItemId, device.id), eq(schema.inventoryMovements.referenceId, maint.id)));
        if (movements.some(m => m.movementType === "out" && m.source === "inventory" && m.destination === "maintenance")) {
          await postStockWriterMovement(tx, { actor: ctx.user, item: device, quantityBefore: 0, quantityAfter: 1, ...stockRepairTransfer(device), movement: { id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: device.id, movementType: "in", quantity: 1, productName: device.name, productType: "phone", imei: device.imei, source: "maintenance", destination: "inventory", referenceType: "maintenance_cancellation", referenceId: maint.id, performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId, notes: "عودة الجهاز بعد إلغاء الصيانة", movementDate: businessDate() } });
        }
        await tx.update(schema.inventory).set({ itemStatus: "ready", status: sql`CASE WHEN ${schema.inventory.status} = 'in_maintenance' THEN 'in_stock' ELSE ${schema.inventory.status} END` }).where(and(
          eq(schema.inventory.id, maint.inventoryId),
          eq(schema.inventory.storeId, ctx.user.storeId),
        ));
      }
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: maint.id, eventType: "cancelled", fromStatus: maint.status, toStatus: "cancelled", reason: input.reason, metadata: { restoredParts: parts.length }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      await tx.update(schema.maintenance).set({ status: "cancelled", activePurchaseId: null }).where(and(eq(schema.maintenance.id, input.id), eq(schema.maintenance.storeId, ctx.user.storeId)));
      return { success: true };
    }));
  }),
});

export const externalMaintenanceRouter = router({
  ...simpleMaintenanceProcedures,
  ...technicianProcedures("external"),
  ...maintenanceServicePaymentProcedures,
  customerAccounts: maintenanceCustomerAccountRouter,
  getById: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.object({ id: z.string().trim().min(1).max(64) }).strict())
    .query(async ({ input, ctx }) => {
      const [record] = await db.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      )).limit(1);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      return record;
    }),
  list: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    page: z.number().int().min(1).default(1).optional(),
    limit: z.number().int().min(1).max(200).default(50).optional(),
    search: z.string().optional(),
    status: z.string().optional(),
    workflow: z.enum(["legacy", "simple"]).optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const search = input?.search;
    const statusFilter = input?.status;
    const workflow = input?.workflow;

    const conditions: any[] = [eq(schema.externalMaintenance.storeId, storeId)];
    if (statusFilter && statusFilter !== "active") conditions.push(eq(schema.externalMaintenance.status, statusFilter));
    if (statusFilter === "active") conditions.push(sql`${schema.externalMaintenance.status} IN ('received', 'in_progress', 'waiting_for_parts', 'awaiting_approval', 'qa_pending', 'completed')`);
    if (workflow === "simple") {
      conditions.push(sql`CASE WHEN JSON_VALID(${schema.externalMaintenance.workflowTemplateSnapshot}) = 1 THEN JSON_UNQUOTE(JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.flow')) = ${SIMPLE_MAINTENANCE_FLOW} AND JSON_UNQUOTE(JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.seriesId')) = ${SIMPLE_MAINTENANCE_SERIES_ID} AND JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.version') = ${SIMPLE_MAINTENANCE_VERSION} ELSE FALSE END`);
    }
    if (workflow === "legacy") {
      conditions.push(sql`CASE WHEN JSON_VALID(${schema.externalMaintenance.workflowTemplateSnapshot}) = 1 THEN NOT (JSON_UNQUOTE(JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.flow')) = ${SIMPLE_MAINTENANCE_FLOW} AND JSON_UNQUOTE(JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.seriesId')) = ${SIMPLE_MAINTENANCE_SERIES_ID} AND JSON_EXTRACT(${schema.externalMaintenance.workflowTemplateSnapshot}, '$.version') = ${SIMPLE_MAINTENANCE_VERSION}) ELSE TRUE END`);
    }
    if (search) {
      const historicalMatch = sql`(${schema.externalMaintenance.customerName} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.deviceModel} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.customerPhone} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.deviceImei} LIKE ${`%${search}%`})`;
      // Discovery only: never rewrite the intake snapshot or infer a link from text.
      // Gate OFF must not reference the optional profile table/identity column.
      conditions.push(customerWorkflowEnabled()
        ? or(historicalMatch, sql`EXISTS (SELECT 1 FROM ${storeCustomers} WHERE ${storeCustomers.id} = ${schema.externalMaintenance.customerProfileId} AND ${storeCustomers.storeId} = ${storeId} AND ${storeCustomers.storeId} = ${schema.externalMaintenance.storeId} AND ${storeCustomers.name} LIKE ${`%${search}%`})`)
        : historicalMatch);
    }

    const whereClause = and(...conditions);

    const [items, [totalResult]] = await Promise.all([
      db.select().from(schema.externalMaintenance)
        .where(whereClause)
        .orderBy(
          sql`CASE WHEN ${schema.externalMaintenance.status} IN ('completed', 'delivered', 'cancelled') THEN 1 ELSE 0 END ASC`,
          sql`CASE ${schema.externalMaintenance.priority} WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END DESC`,
          schema.externalMaintenance.createdAt,
        )
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.externalMaintenance)
        .where(whereClause),
    ]);

    const estimateRows = items.length > 0
      ? await db.select({
          id: schema.maintenanceEstimates.id,
          externalMaintenanceId: schema.maintenanceEstimates.externalMaintenanceId,
          version: schema.maintenanceEstimates.version,
          status: schema.maintenanceEstimates.status,
          totalAmount: schema.maintenanceEstimates.totalAmount,
          validUntil: schema.maintenanceEstimates.validUntil,
        }).from(schema.maintenanceEstimates).where(and(
          eq(schema.maintenanceEstimates.storeId, storeId),
          inArray(schema.maintenanceEstimates.externalMaintenanceId, items.map((item) => item.id)),
        )).orderBy(desc(schema.maintenanceEstimates.version))
      : [];
    const currentEstimateByMaintenance = new Map<string, (typeof estimateRows)[number]>();
    for (const estimate of estimateRows) if (!currentEstimateByMaintenance.has(estimate.externalMaintenanceId)) currentEstimateByMaintenance.set(estimate.externalMaintenanceId, estimate);

    const total = Number(totalResult?.count || 0);
    return {
      items: items.map((item) => ({ ...item, currentEstimate: currentEstimateByMaintenance.get(item.id) || null })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  queueSummary: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const rows = await db.select({
      status: schema.externalMaintenance.status,
      count: sql<number>`COUNT(*)`,
    }).from(schema.externalMaintenance)
      .where(eq(schema.externalMaintenance.storeId, ctx.user.storeId))
      .groupBy(schema.externalMaintenance.status);
    return buildExternalMaintenanceQueueSummary(rows);
  }),

  history: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select().from(schema.maintenanceEvents).where(and(
      eq(schema.maintenanceEvents.storeId, ctx.user.storeId),
      eq(schema.maintenanceEvents.maintenanceType, "external"),
      eq(schema.maintenanceEvents.maintenanceId, input.id),
    )).orderBy(desc(schema.maintenanceEvents.createdAt));
  }),

  photos: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select({
      id: schema.externalMaintenancePhotos.id,
      category: schema.externalMaintenancePhotos.category,
      contentType: schema.externalMaintenancePhotos.contentType,
      sizeBytes: schema.externalMaintenancePhotos.sizeBytes,
      createdAt: schema.externalMaintenancePhotos.createdAt,
    }).from(schema.externalMaintenancePhotos).where(and(
      eq(schema.externalMaintenancePhotos.storeId, ctx.user.storeId),
      eq(schema.externalMaintenancePhotos.externalMaintenanceId, input.id),
    )).orderBy(desc(schema.externalMaintenancePhotos.createdAt));
  }),

  photoUrl: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ photoId: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [photo] = await db.select({ fileKey: schema.externalMaintenancePhotos.fileKey }).from(schema.externalMaintenancePhotos).where(and(
      eq(schema.externalMaintenancePhotos.id, input.photoId),
      eq(schema.externalMaintenancePhotos.storeId, ctx.user.storeId),
    )).limit(1);
    if (!photo) throw new TRPCError({ code: "NOT_FOUND", message: "صورة الصيانة غير موجودة" });
    return { url: await getPrivateMaintenancePhotoUrl(photo.fileKey) };
  }),

  diagnosisList: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select().from(schema.maintenanceDiagnoses).where(and(
      eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId),
      eq(schema.maintenanceDiagnoses.externalMaintenanceId, input.id),
    )).orderBy(desc(schema.maintenanceDiagnoses.version));
  }),

  recordDiagnosis: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(),
    symptomSummary: z.string().trim().min(3).max(2000),
    findings: z.string().trim().min(3).max(4000),
    rootCause: z.string().trim().max(2000).optional(),
    proposedWork: z.string().trim().min(3).max(4000),
    riskNotes: z.string().trim().max(2000).optional(),
    beforeChecks: deviceFunctionalChecksSchema,
    afterChecks: deviceFunctionalChecksSchema.optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      assertLegacyWorkflow(record);
    if (["completed", "delivered", "cancelled"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن إضافة تشخيص بعد إغلاق الصيانة" });
    const [{ maxVersion }] = await tx.select({ maxVersion: sql<number>`COALESCE(MAX(${schema.maintenanceDiagnoses.version}), 0)` }).from(schema.maintenanceDiagnoses).where(and(
      eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId),
      eq(schema.maintenanceDiagnoses.externalMaintenanceId, input.id),
    ));
    const version = Number(maxVersion || 0) + 1;
    const diagnosisId = `mdg-${nanoid(20)}`;
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const nextStatus = record.status === "received" ? "in_progress" : record.status;
    if (nextStatus !== record.status) assertMaintenanceTransition("external", record.status, nextStatus);
    await tx.insert(schema.maintenanceDiagnoses).values({
      id: diagnosisId, storeId: ctx.user.storeId, externalMaintenanceId: input.id, version,
      symptomSummary: sanitizeInput(input.symptomSummary), findings: sanitizeInput(input.findings),
      rootCause: input.rootCause ? sanitizeInput(input.rootCause) : null, proposedWork: sanitizeInput(input.proposedWork),
      riskNotes: input.riskNotes ? sanitizeInput(input.riskNotes) : null,
      beforeChecks: JSON.stringify(input.beforeChecks), afterChecks: input.afterChecks ? JSON.stringify(input.afterChecks) : null,
      diagnosedByUserId: actor.userId, diagnosedByEmployeeId: actor.employeeId,
    });
    if (nextStatus !== record.status) {
      await tx.update(schema.externalMaintenance).set({ status: nextStatus, startedAt: record.startedAt || new Date(), startedByUserId: record.startedByUserId || actor.userId, startedByEmployeeId: record.startedByEmployeeId || actor.employeeId }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    }
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "diagnosis_recorded", fromStatus: record.status, toStatus: nextStatus, metadata: { diagnosisId, version, hasAfterChecks: Boolean(input.afterChecks) }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { id: diagnosisId, version };
  })),

  estimateList: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const estimates = await db.select().from(schema.maintenanceEstimates).where(and(
      eq(schema.maintenanceEstimates.storeId, ctx.user.storeId),
      eq(schema.maintenanceEstimates.externalMaintenanceId, input.id),
    )).orderBy(desc(schema.maintenanceEstimates.version));
    if (estimates.length === 0) {
      const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
      return [];
    }
    const items = await db.select().from(schema.maintenanceEstimateItems).where(and(
      eq(schema.maintenanceEstimateItems.storeId, ctx.user.storeId),
      inArray(schema.maintenanceEstimateItems.estimateId, estimates.map((estimate) => estimate.id)),
    ));
    return estimates.map((estimate) => ({ ...estimate, items: items.filter((item) => item.estimateId === estimate.id) }));
  }),

  estimateInventoryOptions: protectedProcedure.use(requirePermission("maintenancePrice")).query(async ({ ctx }) => {
    return db.select({
      id: schema.inventory.id,
      name: schema.inventory.name,
      model: schema.inventory.model,
      productType: schema.inventory.productType,
      quantity: sql<number>`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity}`,
      salePriceDinar: schema.inventory.salePriceDinar,
    }).from(schema.inventory).where(and(
      eq(schema.inventory.storeId, ctx.user.storeId),
      eq(schema.inventory.status, "in_stock"),
      eq(schema.inventory.productType, "spare_part"),
      sql`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity} > 0`,
    )).orderBy(schema.inventory.name).limit(200);
  }),

  partInventoryOptions: protectedProcedure.use(requirePermission("maintenanceParts")).input(z.object({
    search: z.string().trim().max(100).optional().transform((value) => value || undefined),
    selectedId: z.string().trim().max(64).optional().transform((value) => value || undefined),
  }).strict().optional()).query(async ({ input, ctx }) => {
    const selection = {
      id: schema.inventory.id,
      name: schema.inventory.name,
      model: schema.inventory.model,
      productType: schema.inventory.productType,
      availableQuantity: sql<number>`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity}`,
    };
    const eligibleConditions = [
      eq(schema.inventory.storeId, ctx.user.storeId),
      eq(schema.inventory.status, "in_stock"),
      eq(schema.inventory.productType, "spare_part"),
      sql`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity} > 0`,
    ];
    const search = input?.search;
    const searchConditions = search
      ? [
          or(
            like(schema.inventory.name, `%${search}%`),
            like(schema.inventory.model, `%${search}%`)
          ),
        ]
      : [];
    const items = await db.select(selection).from(schema.inventory).where(and(
      ...eligibleConditions,
      ...searchConditions,
    )).orderBy(schema.inventory.name).limit(200);

    // Preserve a currently selected, still-eligible part outside a narrowed
    // result set without exposing a foreign, sold, cancelled, or exhausted row.
    if (!input?.selectedId || items.some((item) => item.id === input.selectedId)) return items;
    const [selected] = await db.select(selection).from(schema.inventory).where(and(
      ...eligibleConditions,
      eq(schema.inventory.id, input.selectedId),
    )).limit(1);
    return selected ? [...items, selected] : items;
  }),

  createEstimate: protectedProcedure.use(requirePermission("maintenancePrice")).input(z.object({
    id: z.string(), diagnosisId: z.string(), scopeSummary: z.string().trim().min(3).max(4000),
    items: z.array(z.object({ itemType: z.enum(MAINTENANCE_ESTIMATE_ITEM_TYPES), inventoryId: z.string().optional(), description: z.string().trim().min(1).max(500), quantity: z.number().int().min(1).max(1000), unitPrice: z.number().int().min(0).max(2_000_000_000) }).strict()).min(1).max(100),
    discountAmount: z.number().int().min(0).default(0), validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), expectedDurationDays: z.number().int().min(1).max(365),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    assertEstimateValidityDate(input.validUntil);
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      assertLegacyWorkflow(record);
    if (["completed", "delivered", "cancelled"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن إنشاء عرض سعر بعد إغلاق الصيانة" });
    const [diagnosis] = await tx.select({ id: schema.maintenanceDiagnoses.id }).from(schema.maintenanceDiagnoses).where(and(eq(schema.maintenanceDiagnoses.id, input.diagnosisId), eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId), eq(schema.maintenanceDiagnoses.externalMaintenanceId, input.id))).limit(1);
    if (!diagnosis) throw new TRPCError({ code: "BAD_REQUEST", message: "التشخيص لا يخص طلب الصيانة الحالي" });
    const inventoryIds = input.items.flatMap((item) => item.inventoryId ? [item.inventoryId] : []);
    if (inventoryIds.length > 0) {
      const validItems = await tx.select({ id: schema.inventory.id, productType: schema.inventory.productType, quantity: schema.inventory.quantity }).from(schema.inventory).where(and(eq(schema.inventory.storeId, ctx.user.storeId), inArray(schema.inventory.id, inventoryIds)));
      if (new Set(validItems.map((item) => item.id)).size !== new Set(inventoryIds).size) throw new TRPCError({ code: "BAD_REQUEST", message: "أحد أصناف العرض لا ينتمي إلى مخزون المتجر" });
      const requestedQuantity = new Map<string, number>();
      for (const item of input.items) if (item.inventoryId) requestedQuantity.set(item.inventoryId, (requestedQuantity.get(item.inventoryId) || 0) + item.quantity);
      for (const item of validItems) {
        if (item.productType !== "spare_part") throw new TRPCError({ code: "BAD_REQUEST", message: "يمكن ربط قطع الغيار فقط بعرض الصيانة" });
        if ((item.quantity || 0) < (requestedQuantity.get(item.id) || 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "كمية أحد أصناف عرض الصيانة غير متاحة حالياً" });
      }
    }
    const totals = calculateMaintenanceEstimateTotals(input.items, input.discountAmount);
    const [{ maxVersion }] = await tx.select({ maxVersion: sql<number>`COALESCE(MAX(${schema.maintenanceEstimates.version}), 0)` }).from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id)));
    const version = Number(maxVersion || 0) + 1;
    const estimateId = `mes-${nanoid(20)}`;
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await tx.update(schema.maintenanceEstimates).set({ status: "superseded" }).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id), inArray(schema.maintenanceEstimates.status, ["draft", "sent"])));
    if (record.status === "awaiting_approval") {
      assertMaintenanceTransition("external", record.status, "in_progress");
      await tx.update(schema.externalMaintenance).set({ status: "in_progress" }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    }
    await tx.insert(schema.maintenanceEstimates).values({ id: estimateId, storeId: ctx.user.storeId, externalMaintenanceId: input.id, diagnosisId: input.diagnosisId, version, status: "draft", scopeSummary: sanitizeInput(input.scopeSummary), partsTotal: totals.partsTotal, laborTotal: totals.laborTotal, otherTotal: totals.otherTotal, discountAmount: totals.discountAmount, totalAmount: totals.totalAmount, currency: "IQD", validUntil: input.validUntil, expectedDurationDays: input.expectedDurationDays, createdByUserId: actor.userId, createdByEmployeeId: actor.employeeId });
    await tx.insert(schema.maintenanceEstimateItems).values(totals.items.map((item) => ({ id: `mei-${nanoid(20)}`, storeId: ctx.user.storeId, estimateId, itemType: item.itemType, inventoryId: item.inventoryId || null, description: sanitizeInput(item.description), quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal })));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "estimate_created", metadata: { estimateId, version, totalAmount: totals.totalAmount, validUntil: input.validUntil, expectedDurationDays: input.expectedDurationDays }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { id: estimateId, version, totalAmount: totals.totalAmount };
  })),

  sendEstimate: protectedProcedure.use(requirePermission("maintenancePrice")).input(z.object({ id: z.string(), estimateId: z.string() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    const [estimate] = await tx.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.id, input.estimateId), eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id))).limit(1);
    if (!record || !estimate) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو عرض السعر غير موجود" });
      assertLegacyWorkflow(record);
    if (estimate.status !== "draft") throw new TRPCError({ code: "CONFLICT", message: "يمكن إرسال مسودة عرض السعر فقط" });
    assertEstimateValidityDate(estimate.validUntil);
    assertMaintenanceTransition("external", record.status, "awaiting_approval");
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await tx.update(schema.maintenanceEstimates).set({ status: "sent", sentAt: new Date() }).where(and(eq(schema.maintenanceEstimates.id, estimate.id), eq(schema.maintenanceEstimates.storeId, ctx.user.storeId)));
    await tx.update(schema.externalMaintenance).set({ status: "awaiting_approval" }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "estimate_sent", fromStatus: record.status, toStatus: "awaiting_approval", metadata: { estimateId: estimate.id, version: estimate.version, totalAmount: estimate.totalAmount }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { success: true };
  })),

  decideEstimate: protectedProcedure.use(requirePermission("maintenancePrice")).input(z.object({ id: z.string(), estimateId: z.string(), decision: z.enum(["approved", "rejected"]), customerName: z.string().trim().min(2).max(255), evidence: z.string().trim().min(5).max(2000), rejectionReason: z.string().trim().min(3).max(1000).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    if (input.decision === "rejected" && !input.rejectionReason) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب رفض عرض السعر مطلوب" });
    await lockStoreFinance(ctx.user.storeId, tx);
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
    const [estimate] = await tx.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.id, input.estimateId), eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id))).limit(1);
    if (!record || !estimate) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو عرض السعر غير موجود" });
      assertLegacyWorkflow(record);
    if (estimate.status !== "sent") throw new TRPCError({ code: "CONFLICT", message: "يمكن تسجيل القرار على عرض مرسل فقط" });
    if (input.decision === "approved") assertEstimateValidityDate(estimate.validUntil);
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    let partRequestResult = { requestCount: 0, hasSpecialOrder: false };
    if (input.decision === "approved") {
      const serviceDeposits = serviceDepositTotal(await loadServicePaymentEvents(tx, ctx.user.storeId, input.id));
      if (serviceDeposits > Number(estimate.totalAmount || 0)) throw new TRPCError({ code: "CONFLICT", message: "العرض الجديد أقل من عربون الخدمة؛ رد الفرق أولاً" });
      partRequestResult = await replaceEstimatePartRequests(tx, { storeId: ctx.user.storeId, maintenanceId: input.id, estimateId: estimate.id, actor });
      await tx.update(schema.maintenanceEstimates).set({ status: "superseded" }).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id), eq(schema.maintenanceEstimates.status, "approved"), ne(schema.maintenanceEstimates.id, estimate.id)));
    }
    const nextStatus = input.decision === "approved" ? (partRequestResult.hasSpecialOrder ? "waiting_for_parts" : "in_progress") : "received";
    assertMaintenanceTransition("external", record.status, nextStatus);
    await tx.update(schema.maintenanceEstimates).set({ status: input.decision, decidedAt: new Date(), decisionCustomerName: sanitizeInput(input.customerName), decisionEvidence: sanitizeInput(input.evidence), rejectionReason: input.rejectionReason ? sanitizeInput(input.rejectionReason) : null }).where(and(eq(schema.maintenanceEstimates.id, estimate.id), eq(schema.maintenanceEstimates.storeId, ctx.user.storeId)));
    await tx.update(schema.externalMaintenance).set({ status: nextStatus }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: input.decision === "approved" ? "estimate_approved" : "estimate_rejected", fromStatus: record.status, toStatus: nextStatus, reason: input.rejectionReason || input.evidence, metadata: { estimateId: estimate.id, version: estimate.version, totalAmount: estimate.totalAmount, customerName: input.customerName, partRequestCount: partRequestResult.requestCount, waitingForSpecialOrder: partRequestResult.hasSpecialOrder }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { success: true, status: input.decision };
  })),

  partRequestList: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    const requests = await db.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenancePartRequests.createdAt));
    const supplierIds = Array.from(new Set(requests.flatMap((request) => request.supplierId ? [request.supplierId] : [])));
    const inventoryIds = Array.from(new Set(requests.flatMap((request) => request.inventoryId ? [request.inventoryId] : [])));
    const supplierRows = supplierIds.length ? await db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).where(and(eq(schema.suppliers.storeId, ctx.user.storeId), inArray(schema.suppliers.id, supplierIds))) : [];
    const inventoryRows = inventoryIds.length ? await db.select({ id: schema.inventory.id, name: schema.inventory.name }).from(schema.inventory).where(and(eq(schema.inventory.storeId, ctx.user.storeId), inArray(schema.inventory.id, inventoryIds))) : [];
    const suppliersById = new Map(supplierRows.map((supplier) => [supplier.id, supplier.name]));
    const inventoryById = new Map(inventoryRows.map((item) => [item.id, item.name]));
    return requests.map((request) => ({ ...request, supplierName: request.supplierId ? suppliersById.get(request.supplierId) || null : null, inventoryName: request.inventoryId ? inventoryById.get(request.inventoryId) || null : null }));
  }),

  createSpecialPartRequest: protectedProcedure.use(requirePermission("maintenanceParts")).input(z.object({
    id: z.string(), description: z.string().trim().min(2).max(500), quantity: z.number().int().min(1).max(1000),
    supplierId: z.string().optional(), supplierReference: z.string().trim().max(120).optional(), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      assertLegacyWorkflow(record);
    if (!["in_progress", "waiting_for_parts"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "يمكن طلب قطعة خاصة أثناء العمل أو انتظار القطعة فقط" });
    if (input.supplierId) {
      const [supplier] = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(and(eq(schema.suppliers.id, input.supplierId), eq(schema.suppliers.storeId, ctx.user.storeId))).limit(1);
      if (!supplier) throw new TRPCError({ code: "BAD_REQUEST", message: "المورد لا ينتمي إلى متجرك" });
    }
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const requestId = `mpr-${nanoid(20)}`;
    const nextStatus = record.status === "in_progress" ? "waiting_for_parts" : record.status;
    if (nextStatus !== record.status) assertMaintenanceTransition("external", record.status, nextStatus);
    await tx.insert(schema.maintenancePartRequests).values({ id: requestId, storeId: ctx.user.storeId, externalMaintenanceId: input.id, requestType: "special_order", status: "requested", description: sanitizeInput(input.description), quantity: input.quantity, supplierId: input.supplierId || null, supplierReference: input.supplierReference ? sanitizeInput(input.supplierReference) : null, expectedDate: input.expectedDate || null, requestedByUserId: actor.userId, requestedByEmployeeId: actor.employeeId });
    if (nextStatus !== record.status) await tx.update(schema.externalMaintenance).set({ status: nextStatus }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "part_requested", fromStatus: record.status, toStatus: nextStatus, metadata: { requestId, quantity: input.quantity, supplierId: input.supplierId || null, expectedDate: input.expectedDate || null }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { id: requestId, status: "requested" as const };
  })),

  updatePartRequest: protectedProcedure.use(requirePermission("maintenanceParts")).input(z.object({
    id: z.string(), requestId: z.string(), status: z.enum(["ordered", "received", "cancelled"]), supplierId: z.string().optional(),
    supplierReference: z.string().trim().max(120).optional(), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), actualUnitCost: z.number().int().min(0).max(2_000_000_000).optional(), inventoryId: z.string().optional(), reason: z.string().trim().min(5).max(500).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).for("update");
    const [request] = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.id, input.requestId), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id))).for("update");
    if (!record || !request) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو القطعة غير موجود" });
      assertLegacyWorkflow(record);
    if (request.requestType !== "special_order") throw new TRPCError({ code: "CONFLICT", message: "طلب قطعة المخزون يُدار تلقائياً من العرض المعتمد" });
    if (input.status === "cancelled" && !input.reason) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب إلغاء طلب القطعة مطلوب" });
    if (input.status === "cancelled" && calculateNetMaintenanceDeposit(Number(request.depositAmount || 0), Number(request.depositRefundAmount || 0)) > 0) throw new TRPCError({ code: "CONFLICT", message: "يجب تسوية وديعة القطعة قبل إلغاء طلبها" });
    assertPartRequestTransition(request.status, input.status);
    if (input.supplierId) {
      const [supplier] = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(and(eq(schema.suppliers.id, input.supplierId), eq(schema.suppliers.storeId, ctx.user.storeId))).limit(1);
      if (!supplier) throw new TRPCError({ code: "BAD_REQUEST", message: "المورد لا ينتمي إلى متجرك" });
    }
    // MNT-02: a cancelled request gives back whatever it was holding (a received special order is linked to stock).
    if (input.status === "cancelled" && requestHoldsReservation(request)) await releaseRequestReservation(tx, ctx.user.storeId, request, ctx.user);
    let receivedInventory: any = null;
    if (input.status === "received") {
      if (!input.inventoryId) throw new TRPCError({ code: "BAD_REQUEST", message: "يجب ربط القطعة المستلمة بصنف مخزون" });
      [receivedInventory] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, input.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId))).for("update");
      if (!receivedInventory || receivedInventory.productType !== "spare_part" || receivedInventory.status !== "in_stock" ||
          ["in_maintenance", "needs_maintenance"].includes(receivedInventory.itemStatus ?? "")) throw new TRPCError({ code: "BAD_REQUEST", message: "يجب أن تكون القطعة المستلمة متاحة من قسم قطع الغيار فقط" });
      assertInventoryReservationAvailable({ quantity: Number(receivedInventory.quantity || 0), reservedQuantity: Number(receivedInventory.reservedQuantity || 0), requestedQuantity: request.quantity });
      await tx.update(schema.inventory).set({ reservedQuantity: sql`${schema.inventory.reservedQuantity} + ${request.quantity}` }).where(and(eq(schema.inventory.id, input.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId)));
      await postInventoryReservation(tx,{actor:ctx.user,item:receivedInventory,postingId:nanoid(),sourceDocument:input.id,sourceEventKey:"reservation:"+request.id,date:businessDate(),reservedBefore:Number(receivedInventory.reservedQuantity ?? 0),reservedAfter:Number(receivedInventory.reservedQuantity ?? 0)+request.quantity});
    }
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const now = new Date();
    await tx.update(schema.maintenancePartRequests).set({ status: input.status, supplierId: input.supplierId ?? request.supplierId, supplierReference: input.supplierReference ? sanitizeInput(input.supplierReference) : request.supplierReference, expectedDate: input.expectedDate ?? request.expectedDate, actualUnitCost: input.actualUnitCost ?? request.actualUnitCost, inventoryId: input.status === "received" ? input.inventoryId : request.inventoryId, orderedAt: input.status === "ordered" ? now : request.orderedAt, receivedAt: input.status === "received" ? now : request.receivedAt, cancelledAt: input.status === "cancelled" ? now : request.cancelledAt, updatedAt: now }).where(and(eq(schema.maintenancePartRequests.id, request.id), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId)));
    const remaining = await tx.select({ status: schema.maintenancePartRequests.status }).from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id), ne(schema.maintenancePartRequests.id, request.id), inArray(schema.maintenancePartRequests.status, ["requested", "ordered"])));
    const nextRepairStatus = record.status === "waiting_for_parts" && remaining.length === 0 && ["received", "cancelled"].includes(input.status) ? "in_progress" : record.status;
    if (nextRepairStatus !== record.status) {
      assertMaintenanceTransition("external", record.status, nextRepairStatus);
      await tx.update(schema.externalMaintenance).set({ status: nextRepairStatus }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    }
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: `part_${input.status}`, fromStatus: record.status, toStatus: nextRepairStatus, reason: input.reason || null, metadata: { requestId: request.id, supplierId: input.supplierId ?? request.supplierId, inventoryId: input.inventoryId || null, actualUnitCost: input.actualUnitCost || 0 }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    return { success: true, status: input.status, repairStatus: nextRepairStatus };
  })),

  recordPartDeposit: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({
    id: z.string(), requestId: z.string(), amount: z.number().int().min(1).max(2_000_000_000), paymentMethod: z.enum(["cash", "electronic"]), reference: z.string().trim().max(120).optional(),
    operationId: operationRequestId.optional(), bank: bankDocumentSelection.optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx,ctx.user,"externalMaintenance.recordPartDeposit",{...input,partRequestId:input.requestId,requestId:input.operationId},async () => {
    await lockStoreFinance(ctx.user.storeId, tx);
    await prepareV5BankDocument(tx,ctx.user,{...input,currency:"IQD",requestId:input.operationId});
    if (input.paymentMethod === "electronic" && (!input.reference || input.reference.length < 3)) throw new TRPCError({ code: "BAD_REQUEST", message: "الرقم المرجعي مطلوب للوديعة الإلكترونية" });
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
    const [request] = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.id, input.requestId), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id))).for("update");
    if (!record || !request) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو القطعة غير موجود" });
      assertLegacyWorkflow(record);
    if (["cancelled", "delivered"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يجوز قبض وديعة لخدمة ملغاة أو مسلمة" });
    if (request.requestType !== "special_order" || !["requested", "ordered", "received"].includes(request.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تسجيل وديعة لهذا الطلب" });
    const [approvedEstimate] = await tx.select({ totalAmount: schema.maintenanceEstimates.totalAmount }).from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id), eq(schema.maintenanceEstimates.status, "approved"))).orderBy(desc(schema.maintenanceEstimates.version)).limit(1).for("update");
    if (!approvedEstimate) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يجب اعتماد عرض سعر قبل تسجيل الوديعة" });
    const [{ deposits }] = await tx.select({ deposits: sql<number>`COALESCE(SUM(${schema.maintenancePartRequests.depositAmount} - ${schema.maintenancePartRequests.depositRefundAmount}), 0)` }).from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id)));
    assertMaintenanceDeposit({ currentRequestDeposit: Number(request.depositAmount || 0), repairDeposits: Number(deposits || 0) + serviceDepositTotal(await loadServicePaymentEvents(tx, ctx.user.storeId, input.id)), newDeposit: input.amount, approvedTotal: Number(approvedEstimate.totalAmount || 0) });
    const today = businessDate();
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: today, executor: tx });
    const cashTransaction = input.paymentMethod === "cash" ? await addCashTransaction({ storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "maintenance_part_deposit", direction: "in", amountIQD: input.amount, referenceType: "maintenance_part_request", referenceId: request.id, description: `وديعة قطعة صيانة #${input.id} — ${record.customerName}`, executor: tx }) : null;
    if (input.paymentMethod === "cash" && !cashTransaction) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "افتح جلسة القاصة قبل تسجيل وديعة نقدية" });
    const journalEntry = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "maintenance_part_deposit", entryDate: today, description: `وديعة قطعة صيانة #${input.id} — ${record.customerName} — ${input.amount.toLocaleString()} IQD`, debitAmountIQD: input.amount, referenceType: "maintenance_part_request", referenceId: request.id, relatedParty: record.customerName, executor: tx });
    await tx.update(schema.maintenancePartRequests).set({ depositAmount: input.amount, depositPaymentMethod: input.paymentMethod, depositReference: input.reference ? sanitizeInput(input.reference) : null, depositCashTransactionId: cashTransaction?.id || null, depositJournalEntryId: journalEntry.id, depositReceivedAt: new Date(), updatedAt: new Date() }).where(and(eq(schema.maintenancePartRequests.id, request.id), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId)));
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "part_deposit_received", metadata: { requestId: request.id, amount: input.amount, paymentMethod: input.paymentMethod, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,currency:"IQD",requestId:input.operationId,journalEntryId:journalEntry.id,reason:"قبض وديعة قطعة صيانة موثقة"});
    return { success: true, ...(bankPosting != null ? { bankPosting } : {}), cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id };
  }))),

  refundPartDeposit: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({
    id: z.string(), requestId: z.string(), paymentMethod: z.enum(["cash", "electronic"]), reference: z.string().trim().max(120).optional(),
    operationId: operationRequestId.optional(), bank: bankDocumentSelection.optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx,ctx.user,"externalMaintenance.refundPartDeposit",{...input,partRequestId:input.requestId,requestId:input.operationId},async () => {
    await lockStoreFinance(ctx.user.storeId, tx);
    await prepareV5BankDocument(tx,ctx.user,{...input,currency:"IQD",requestId:input.operationId});
    const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
    const [request] = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.id, input.requestId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId))).for("update");
    if (!record || !request) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو القطعة غير موجود" });
      assertLegacyWorkflow(record);
    // MNT-03: issued and returned requests may still hold a deposit; only delivery (which applies it to the charge) closes the refund.
    if (request.requestType !== "special_order" || !["requested", "ordered", "received", "issued", "returned", "cancelled"].includes(request.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن رد الوديعة في حالة طلب القطعة الحالية" });
    if (record.status === "delivered") throw new TRPCError({ code: "CONFLICT", message: "الوديعة طُبقت على فاتورة التسليم ولا يمكن ردها" });
    if (input.paymentMethod !== request.depositPaymentMethod) throw new TRPCError({ code: "CONFLICT", message: "رد وديعة القطعة يجب أن يحافظ على قناة القبض الأصلية" });
    const depositAmount = Number(request.depositAmount || 0);
    if (depositAmount <= 0) throw new TRPCError({ code: "CONFLICT", message: "لا توجد وديعة مسجلة لهذا الطلب" });
    if (Number(request.depositRefundAmount || 0) > 0) throw new TRPCError({ code: "CONFLICT", message: "تم رد وديعة هذا الطلب مسبقاً" });
    if (input.paymentMethod === "electronic" && (!input.reference || input.reference.length < 3)) throw new TRPCError({ code: "BAD_REQUEST", message: "مرجع الاسترداد الإلكتروني مطلوب" });
    if(input.bank) await assertV6COriginalAccount(tx,ctx.user,input.bank,request.depositJournalEntryId!,BigInt(depositAmount));
    const today = businessDate();
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: today, executor: tx });
    const cashTransaction = input.paymentMethod === "cash" ? await addCashTransaction({ storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "maintenance_part_deposit_refund", direction: "out", amountIQD: depositAmount, referenceType: "maintenance_part_request", referenceId: request.id, description: `رد وديعة قطعة صيانة #${input.id} — ${record.customerName}`, executor: tx }) : null;
    if (input.paymentMethod === "cash" && !cashTransaction) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "افتح جلسة القاصة قبل رد الوديعة نقداً" });
    const journalEntry = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "maintenance_part_deposit_refund", entryDate: today, description: `رد وديعة قطعة صيانة #${input.id} — ${record.customerName} — ${depositAmount.toLocaleString()} IQD`, creditAmountIQD: depositAmount, referenceType: "maintenance_part_request", referenceId: request.id, relatedParty: record.customerName, executor: tx });
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await tx.update(schema.maintenancePartRequests).set({ depositRefundAmount: depositAmount, depositRefundPaymentMethod: input.paymentMethod, depositRefundReference: input.reference ? sanitizeInput(input.reference) : null, depositRefundCashTransactionId: cashTransaction?.id || null, depositRefundJournalEntryId: journalEntry.id, depositRefundedAt: new Date(), depositRefundedByUserId: actor.userId, depositRefundedByEmployeeId: actor.employeeId, updatedAt: new Date() }).where(and(eq(schema.maintenancePartRequests.id, request.id), eq(schema.maintenancePartRequests.storeId, ctx.user.storeId)));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "part_deposit_refunded", metadata: { requestId: request.id, amount: depositAmount, paymentMethod: input.paymentMethod, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,currency:"IQD",requestId:input.operationId,journalEntryId:journalEntry.id,reason:"رد وديعة قطعة إلى حساب القبض الأصلي"});
    return { success: true, ...(bankPosting != null ? { bankPosting } : {}), amount: depositAmount, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id };
  }))),

  qaList: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select().from(schema.maintenanceQaInspections).where(and(eq(schema.maintenanceQaInspections.storeId, ctx.user.storeId), eq(schema.maintenanceQaInspections.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenanceQaInspections.createdAt));
  }),

  documentBundle: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ id: z.string() }).strict()).query(async ({ input, ctx }) => {
    const [record] = await db.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    const [diagnoses, estimates, usedParts, partRequests, qaInspections, claims] = await Promise.all([
      db.select().from(schema.maintenanceDiagnoses).where(and(eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId), eq(schema.maintenanceDiagnoses.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenanceDiagnoses.version)),
      db.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenanceEstimates.version)),
      db.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, input.id)),
      db.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenancePartRequests.createdAt)),
      db.select().from(schema.maintenanceQaInspections).where(and(eq(schema.maintenanceQaInspections.storeId, ctx.user.storeId), eq(schema.maintenanceQaInspections.externalMaintenanceId, input.id))).orderBy(desc(schema.maintenanceQaInspections.createdAt)),
      db.select().from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.maintenanceId, input.id))).limit(1),
    ]);
    const estimateIds = estimates.map((estimate) => estimate.id);
    const estimateItems = estimateIds.length > 0 ? await db.select().from(schema.maintenanceEstimateItems).where(and(
      eq(schema.maintenanceEstimateItems.storeId, ctx.user.storeId), inArray(schema.maintenanceEstimateItems.estimateId, estimateIds),
    )).orderBy(schema.maintenanceEstimateItems.createdAt) : [];
    const claim = claims[0] || null;
    const warranty = claim ? await loadWarrantyRecord(db, ctx.user.storeId, claim.warrantyId) : null;
    return { record, diagnoses, estimates: estimates.map((estimate) => ({ ...estimate, items: estimateItems.filter((item) => item.estimateId === estimate.id) })), usedParts, partRequests, qaInspections, claim, warranty };
  }),

  submitQa: protectedProcedure.use(requirePermission("maintenanceQa")).input(z.object({
    requestId: operationRequestId.optional(), id: z.string(), checklist: maintenanceQaChecklistSchema, notes: z.string().trim().max(2000).optional(), failureReason: z.string().trim().max(1000).optional(), overrideReason: z.string().trim().max(1000).optional() }).strict()).mutation(async ({ input, ctx }) => {
    const result = await db.transaction(async (tx) => withOperation(tx, ctx.user, "externalMaintenance.submitQa", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [record] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      if (record.completedDate) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: record.completedDate, executor: tx });
      assertLegacyWorkflow(record);
      if (record.status !== "qa_pending") throw new TRPCError({ code: "CONFLICT", message: "فحص QA متاح فقط بعد إنهاء عمل الفني" });
      const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      assertQaSeparation({ assignedTechnicianEmployeeId: record.assignedTechnicianEmployeeId, inspectorEmployeeId: actor.employeeId, actorRole: ctx.user.role, overrideReason: input.overrideReason });
      const checklistResult = calculateMaintenanceQaResult(input.checklist);
      if (checklistResult === "failed" && !input.failureReason) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب فشل QA مطلوب" });
      assertQaOverrideAllowed({ result: checklistResult, actorRole: ctx.user.role, overrideReason: input.overrideReason });
      const separationWasOverridden = !actor.employeeId || Boolean(record.assignedTechnicianEmployeeId && record.assignedTechnicianEmployeeId === actor.employeeId);
      const effectiveResult = input.overrideReason && (checklistResult === "failed" || separationWasOverridden) ? "overridden" : checklistResult;
      const nextStatus = effectiveResult === "failed" ? "in_progress" : "completed";
      assertMaintenanceTransition("external", record.status, nextStatus);
      const [claim] = effectiveResult !== "failed" ? await tx.select().from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.maintenanceId, input.id), eq(schema.warrantyClaims.decision, "approved"))).limit(1).for("update") : [];
      // Rework must not rewrite a warranty cost recognised in a closed period.
      if (claim?.resolvedDate) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: claim.resolvedDate, executor: tx });
      const inspectionId = `mqa-${nanoid(20)}`;
      await tx.insert(schema.maintenanceQaInspections).values({ id: inspectionId, storeId: ctx.user.storeId, externalMaintenanceId: input.id, result: effectiveResult, checklist: JSON.stringify(input.checklist), notes: input.notes ? sanitizeInput(input.notes) : null, failureReason: input.failureReason ? sanitizeInput(input.failureReason) : null, inspectedByUserId: actor.userId, inspectedByEmployeeId: actor.employeeId, overrideReason: input.overrideReason ? sanitizeInput(input.overrideReason) : null, overriddenByUserId: effectiveResult === "overridden" ? actor.userId : null });
      await tx.update(schema.externalMaintenance).set({ status: nextStatus, qaStatus: effectiveResult, qaInspectionId: inspectionId, qaPassedAt: effectiveResult === "failed" ? null : new Date(), qaPassedByUserId: effectiveResult === "failed" ? null : actor.userId, qaPassedByEmployeeId: effectiveResult === "failed" ? null : actor.employeeId }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
      if (claim) {
        await tx.update(schema.warrantyClaims).set({ status: "resolved", resolution: "repaired", resolvedDate: record.completedDate || businessDate(), costDinar: Number(record.partsCost || 0) + Number(record.laborCost || 0), updatedAt: new Date() }).where(and(eq(schema.warrantyClaims.id, claim.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId)));
        await tx.update(schema.warranties).set({ status: "claimed", updatedAt: new Date() }).where(and(eq(schema.warranties.id, claim.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId)));
      }
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: effectiveResult === "failed" ? "qa_failed" : effectiveResult === "overridden" ? "qa_overridden" : "qa_passed", fromStatus: record.status, toStatus: nextStatus, reason: input.failureReason || input.overrideReason || null, metadata: { inspectionId, checklistResult, effectiveResult }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
      return { status: nextStatus, qaStatus: effectiveResult, record: { deviceModel: record.deviceModel, customerName: record.customerName } };
    }));
    if (result.status === "completed") {
      try {
        const { createStoreNotification } = await import("./notificationRouter");
        await createStoreNotification({ storeId: ctx.user.storeId, type: "maintenance_ready", category: "maintenance", title: `صيانة جاهزة: ${result.record.deviceModel}`, message: `اجتاز جهاز ${result.record.customerName} فحص الجودة وأصبح جاهزاً للتسليم`, relatedEntityId: input.id, relatedEntityType: "external_maintenance", actionUrl: "/maintenance", priority: "normal" });
      } catch (error) {
        console.error("[Maintenance] Failed to create QA readiness notification:", error);
      }
    }
    return { success: true, status: result.status, qaStatus: result.qaStatus };
  }),

  uploadIntakePhoto: protectedProcedure.use(requirePermission("maintenanceReceive")).input(z.object({
    id: z.string(),
    contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    base64: z.string().min(16).max(4_300_000),
  }).strict()).mutation(async ({ input, ctx }) => {
    const [record] = await db.select({ id: schema.externalMaintenance.id, status: schema.externalMaintenance.status }).from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, input.id),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
    )).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    if (["delivered", "cancelled"].includes(record.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن إضافة صورة استلام بعد إغلاق الطلب" });
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId });
    const uploaded = await uploadPrivateMaintenancePhoto({ storeId: ctx.user.storeId, maintenanceId: input.id, contentType: input.contentType, base64: input.base64 });
    const photoId = `mph-${nanoid(20)}`;
    await db.transaction(async (tx) => {
      await tx.insert(schema.externalMaintenancePhotos).values({ id: photoId, storeId: ctx.user.storeId, externalMaintenanceId: input.id, category: "intake", fileKey: uploaded.fileKey, contentType: input.contentType, sizeBytes: uploaded.sizeBytes, createdByUserId: actor.userId, createdByEmployeeId: actor.employeeId });
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "intake_photo_added", metadata: { photoId, sizeBytes: uploaded.sizeBytes, contentType: input.contentType }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    });
    return { id: photoId };
  }),

  assignTechnician: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(), technicianEmployeeId: z.string().min(1), reason: z.string().trim().min(3).max(500).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const technician = await assignMaintenanceTechnician(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: input.id, technicianEmployeeId: input.technicianEmployeeId, reason: input.reason, actor });
    return { success: true, technician };
  })),

  setPriority: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(), priority: z.enum(MAINTENANCE_PRIORITIES), reason: z.string().trim().min(3).max(500).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await setMaintenancePriority(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: input.id, priority: input.priority, reason: input.reason, actor });
    return { success: true };
  })),

  pauseWork: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({ id: z.string(), reason: z.string().trim().min(5).max(500) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await pauseMaintenanceWork(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: input.id, reason: input.reason, actor });
    return { success: true };
  })),

  resumeWork: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({ id: z.string(), reason: z.string().trim().min(3).max(500).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const totalPausedMinutes = await resumeMaintenanceWork(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: input.id, reason: input.reason, actor });
    return { success: true, totalPausedMinutes };
  })),

  // Search previous customers by name prefix for autocomplete
  searchCustomers: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    query: z.string().min(1).max(100),
  })).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const searchTerm = `${input.query}%`;

    // Search across multiple customer sources in parallel for speed
    const [maintenanceCustomers, salesCustomers, debtCustomers, installmentCustomers] = await Promise.all([
      // External maintenance customers
      db.selectDistinct({
        name: schema.externalMaintenance.customerName,
        phone: schema.externalMaintenance.customerPhone,
      }).from(schema.externalMaintenance)
        .where(and(
          eq(schema.externalMaintenance.storeId, storeId),
          like(schema.externalMaintenance.customerName, searchTerm)
        ))
        .limit(10),
      // Sales customers
      db.selectDistinct({
        name: sql<string>`${schema.sales.customerName}`,
        phone: schema.sales.customerPhone,
      }).from(schema.sales)
        .where(and(
          eq(schema.sales.storeId, storeId),
          sql`${schema.sales.customerName} LIKE ${searchTerm}`
        ))
        .limit(10),
      // Debt customers
      db.selectDistinct({
        name: schema.debts.customerName,
        phone: schema.debts.customerPhone,
      }).from(schema.debts)
        .where(and(
          eq(schema.debts.storeId, storeId),
          eq(schema.debts.direction, "receivable"),
          like(schema.debts.customerName, searchTerm)
        ))
        .limit(10),
      // Installment customers
      db.selectDistinct({
        name: schema.installments.customerName,
        phone: schema.installments.customerPhone,
      }).from(schema.installments)
        .where(and(
          eq(schema.installments.storeId, storeId),
          like(schema.installments.customerName, searchTerm)
        ))
        .limit(10),
    ]);

    // Merge and deduplicate by name (case-insensitive)
    const seen = new Map<string, { name: string; phone: string | null }>();
    const allCustomers = [...maintenanceCustomers, ...salesCustomers, ...debtCustomers, ...installmentCustomers];
    for (const c of allCustomers) {
      if (!c.name) continue;
      const key = c.name.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, { name: c.name.trim(), phone: c.phone || null });
      } else if (c.phone && !seen.get(key)!.phone) {
        // Prefer entries with phone numbers
        seen.set(key, { name: c.name.trim(), phone: c.phone });
      }
    }

    return Array.from(seen.values()).slice(0, 15);
  }),

  create: protectedProcedure.use(requirePermission("maintenanceReceive")).input(z.object({
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    customerName: z.string().transform(sanitizeInput),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    deviceModel: z.string().transform(sanitizeInput),
    deviceColor: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    deviceImei: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    issueDescription: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    intakeScreenCondition: z.enum(["good", "scratched", "cracked", "unknown"]),
    intakeBodyCondition: z.enum(["good", "scratched", "dented", "damaged", "unknown"]),
    intakePowersOn: z.boolean(),
    intakeLiquidDamage: z.boolean().default(false),
    intakeAccessories: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    intakeNotes: z.string().trim().max(1000).optional().transform(v => v ? sanitizeInput(v) : v),
    privacyAcknowledged: z.literal(true),
    backupConfirmed: z.boolean().default(false),
    simRemovedConfirmed: z.boolean().default(false),
    repairModeConfirmed: z.boolean().default(false),
    deviceLockRemovedConfirmed: z.boolean().default(false),
    receivedDate: z.string(),
    expectedCompletionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    technicianEmployeeId: z.string().min(1).optional(),
    priority: z.enum(MAINTENANCE_PRIORITIES).default("normal"),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => {
      const id = nanoid();
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const identity = await lockRepairIdentity(tx, ctx.user.storeId, input);
      await tx.insert(schema.externalMaintenance).values({
        id,
        storeId: ctx.user.storeId,
        ...identity,
        deviceModel: input.deviceModel,
        deviceColor: input.deviceColor,
        deviceImei: input.deviceImei,
        issueDescription: input.issueDescription,
        intakeScreenCondition: input.intakeScreenCondition,
        intakeBodyCondition: input.intakeBodyCondition,
        intakePowersOn: input.intakePowersOn,
        intakeLiquidDamage: input.intakeLiquidDamage,
        intakeAccessories: JSON.stringify(input.intakeAccessories),
        intakeNotes: input.intakeNotes,
        privacyAcknowledged: input.privacyAcknowledged,
        privacyAcknowledgedAt: new Date(),
        backupConfirmed: input.backupConfirmed,
        simRemovedConfirmed: input.simRemovedConfirmed,
        repairModeConfirmed: input.repairModeConfirmed,
        deviceLockRemovedConfirmed: input.deviceLockRemovedConfirmed,
        receivedDate: input.receivedDate,
        expectedCompletionDate: input.expectedCompletionDate || null,
        priority: input.priority,
        receivedByUserId: attribution.userId,
        receivedByEmployeeId: attribution.employeeId,
        notes: input.notes,
        status: "received",
      });
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: id, eventType: "received", toStatus: "received", metadata: { customerProfileId: identity.customerProfileId, receivedDate: input.receivedDate, expectedCompletionDate: input.expectedCompletionDate || null, priority: input.priority, intake: { screen: input.intakeScreenCondition, body: input.intakeBodyCondition, powersOn: input.intakePowersOn, liquidDamage: input.intakeLiquidDamage, accessoryCount: input.intakeAccessories.length, privacyAcknowledged: true, backupConfirmed: input.backupConfirmed, simRemovedConfirmed: input.simRemovedConfirmed, repairModeConfirmed: input.repairModeConfirmed, deviceLockRemovedConfirmed: input.deviceLockRemovedConfirmed } }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      if (input.technicianEmployeeId) {
        await assignMaintenanceTechnician(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: id, technicianEmployeeId: input.technicianEmployeeId, reason: "تكليف عند استلام الجهاز", actor: attribution });
      }
      return { id };
    });
  }),

  update: protectedProcedure.use(requirePermission("maintenanceDiagnose")).input(z.object({
    id: z.string(),
    data: z.object({
      customerName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceModel: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceColor: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceImei: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      issueDescription: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      expectedCompletionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      technicianName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      status: z.enum(["in_progress", "waiting_for_parts", "awaiting_approval"]).optional(),
    }).strict(),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => {
      const [record] = await tx.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      // MNT-04: the generic edit belongs to the legacy workflow only, and a closed repair keeps its customer and device identity.
      assertLegacyWorkflow(record);
      assertProfileSnapshotUnchanged(record, input.data);
      if (record.status === "delivered" || record.status === "cancelled") {
        throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل صيانة مسلّمة أو ملغاة" });
      }
      if (record.status === "completed" && Object.keys(input.data).some((key) => LEGACY_IDENTITY_FIELDS.has(key))) {
        throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل بيانات العميل أو الجهاز بعد إكمال الصيانة" });
      }
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      if (input.data.status) assertMaintenanceTransition("external", record.status, input.data.status);
      const startedFields = input.data.status === "in_progress" && !record.startedAt
        ? { startedByUserId: attribution.userId, startedByEmployeeId: attribution.employeeId, startedAt: new Date() }
        : {};
      await tx.update(schema.externalMaintenance).set({ ...input.data, ...startedFields }).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      ));
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: input.data.status ? "status_changed" : "details_updated", fromStatus: record.status, toStatus: input.data.status || record.status, metadata: { changedFields: Object.keys(input.data) }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      return { success: true };
    });
  }),

  // Complete with parts from inventory. The repair, consumed stock and movement log
  // succeed or fail as one source event; notifications remain non-critical afterwards.
  complete: protectedProcedure.use(requirePermission("maintenancePrice", "maintenanceParts", "maintenanceComplete")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    laborCost: z.number().int().min(0).max(MAINTENANCE_INT_MAX).default(0),
    chargeAmount: z.number().int().min(0).max(MAINTENANCE_INT_MAX).default(0),
    completedDate: z.string().refine(isCanonicalBusinessDate, "تاريخ إكمال غير صالح"),
    parts: z.array(z.object({
      inventoryId: z.string(),
      quantity: z.number().int().min(1).max(100_000).default(1),
    })).optional(),
  }).strict()).mutation(async ({ input, ctx }) => {
    const completed = await db.transaction(async (tx) => withOperation(tx, ctx.user, "externalMaintenance.complete", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [record] = await tx.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      )).for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.completedDate, executor: tx });
      if (record.completedDate && record.completedDate !== input.completedDate) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: record.completedDate, executor: tx });
      assertLegacyWorkflow(record);
      if (record.status !== "in_progress") throw new TRPCError({ code: "CONFLICT", message: "يمكن إنهاء عمل الفني من حالة قيد العمل فقط" });
      assertMaintenanceTransition("external", record.status, "qa_pending");

      const partRequests = await tx.select().from(schema.maintenancePartRequests).where(and(
        eq(schema.maintenancePartRequests.storeId, ctx.user.storeId),
        eq(schema.maintenancePartRequests.externalMaintenanceId, input.id),
        inArray(schema.maintenancePartRequests.status, ["requested", "reserved", "ordered", "received", "issued"]),
      ));
      if (partRequests.some((request) => request.status === "requested" || request.status === "ordered")) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يمكن إنهاء عمل الفني قبل استلام جميع القطع المطلوبة" });
      }

      const [warrantyClaim] = await tx.select({ id: schema.warrantyClaims.id }).from(schema.warrantyClaims).where(and(
        eq(schema.warrantyClaims.storeId, ctx.user.storeId),
        eq(schema.warrantyClaims.maintenanceId, input.id),
        eq(schema.warrantyClaims.decision, "approved"),
      )).limit(1);
      if (warrantyClaim) {
        if (input.chargeAmount !== 0) throw new TRPCError({ code: "CONFLICT", message: "صيانة الضمان المعتمدة لا تُحصّل من الزبون" });
      } else {
        const [approvedEstimate] = await tx.select().from(schema.maintenanceEstimates).where(and(
          eq(schema.maintenanceEstimates.storeId, ctx.user.storeId),
          eq(schema.maintenanceEstimates.externalMaintenanceId, input.id),
          eq(schema.maintenanceEstimates.status, "approved"),
        )).orderBy(desc(schema.maintenanceEstimates.version)).limit(1);
        const estimateItems = approvedEstimate
          ? await tx.select({ itemType: schema.maintenanceEstimateItems.itemType, inventoryId: schema.maintenanceEstimateItems.inventoryId, quantity: schema.maintenanceEstimateItems.quantity }).from(schema.maintenanceEstimateItems).where(and(eq(schema.maintenanceEstimateItems.storeId, ctx.user.storeId), eq(schema.maintenanceEstimateItems.estimateId, approvedEstimate.id)))
          : [];
        const requestedPartScope = partRequests.filter((request) => request.estimateId === approvedEstimate?.id && request.inventoryId && request.status !== "cancelled").map((request) => ({ itemType: "part", inventoryId: request.inventoryId, quantity: request.quantity }));
        const scopeItems = requestedPartScope.length > 0 ? [...estimateItems.filter((item) => item.itemType !== "part"), ...requestedPartScope] : estimateItems;
        assertApprovedEstimateMatchesCompletion({ estimate: approvedEstimate, estimateItems: scopeItems, completionParts: input.parts || [], chargeAmount: input.chargeAmount, completedDate: input.completedDate });
      }

      const existingParts = await tx.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, input.id));
      let inventoryPartsCost = existingParts.reduce((total, part) => total + Number(part.costDinar || 0) * Number(part.quantity || 0), 0);
      const completionPartTotals = new Map<string, number>();
      for (const part of input.parts || []) completionPartTotals.set(part.inventoryId, (completionPartTotals.get(part.inventoryId) || 0) + part.quantity);
      for (const [inventoryId, quantity] of Array.from(completionPartTotals.entries())) {
        const alreadyConsumed = existingParts.filter((part) => part.inventoryId === inventoryId).reduce((total, part) => total + Number(part.quantity || 0), 0);
        if (alreadyConsumed === quantity) continue;
        if (alreadyConsumed > 0) throw new TRPCError({ code: "CONFLICT", message: "نطاق القطع المستهلك سابقاً لا يطابق محاولة الإكمال الحالية" });
        const [invItem] = await tx.select().from(schema.inventory).where(and(
          eq(schema.inventory.id, inventoryId),
          eq(schema.inventory.storeId, ctx.user.storeId),
        )).for("update");
        if (!invItem) throw new TRPCError({ code: "BAD_REQUEST", message: "قطعة الغيار غير موجودة في مخزون المتجر" });
        if (invItem.productType !== "spare_part") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن استخدام هذا الصنف كقطعة صيانة" });
        }
        if (invItem.status !== "in_stock") {
          throw new TRPCError({ code: "BAD_REQUEST", message: `قطعة ${invItem.name} غير متاحة في المخزون` });
        }
        if ((invItem.quantity || 0) < quantity) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `كمية قطعة ${invItem.name} غير كافية في المخزون` });
        }

        const matchingRequests = partRequests.filter((request) => request.inventoryId === inventoryId && ["reserved", "received"].includes(request.status));
        const reservedForRepair = matchingRequests.reduce((total, request) => total + Number(request.quantity || 0), 0);
        const totalReserved = Number(invItem.reservedQuantity || 0);
        if (!Number.isSafeInteger(totalReserved) || totalReserved < 0 || totalReserved > Number(invItem.quantity) ||
            !Number.isSafeInteger(reservedForRepair) || reservedForRepair < 0 || reservedForRepair > totalReserved ||
            matchingRequests.some(request => !Number.isSafeInteger(request.quantity) || request.quantity < 1)) {
          throw new TRPCError({ code: "CONFLICT", message: "حجز قطعة الصيانة غير متسق مع رصيد المخزون؛ راجع الطلبات قبل الصرف" });
        }
        // MNT-07: stock reserved for other repairs is not available here; only this repair's own reservation may be consumed.
        assertInventoryReservationAvailable({
          quantity: Number(invItem.quantity || 0),
          reservedQuantity: totalReserved - reservedForRepair,
          requestedQuantity: quantity,
        });
        if (matchingRequests.length > 0 && reservedForRepair !== quantity) throw new TRPCError({ code: "CONFLICT", message: "كمية القطعة لا تطابق الحجز المعتمد للصيانة" });

        const costDinar = invItem.totalCostDinar || invItem.purchasePriceDinar || 0;
        const newQuantity = (invItem.quantity || 0) - quantity;
        const nextPartsCost = inventoryPartsCost + costDinar * quantity;
        if (!Number.isSafeInteger(nextPartsCost) || nextPartsCost > MAINTENANCE_INT_MAX) throw new TRPCError({ code: "BAD_REQUEST", message: "إجمالي كلفة القطع يتجاوز الحد المسموح" });
        inventoryPartsCost = nextPartsCost;
        await tx.insert(schema.externalMaintenanceParts).values({
          id: nanoid(),
          externalMaintenanceId: input.id,
          inventoryId,
          partName: invItem.name,
          quantity,
          costDinar,
        });
        await tx.update(schema.inventory).set({
          quantity: newQuantity,
          ...(matchingRequests.length > 0 ? { reservedQuantity: totalReserved - reservedForRepair } : {}),
          status: newQuantity <= 0 ? "sold" : "in_stock",
        }).where(and(eq(schema.inventory.id, inventoryId), eq(schema.inventory.storeId, ctx.user.storeId)));
        if (matchingRequests.length > 0) {
          let reservedBefore = totalReserved;
          for (const request of matchingRequests) {
            await postInventoryReservation(tx,{actor:ctx.user,item:invItem,postingId:nanoid(),sourceDocument:input.id,sourceEventKey:"reservation_release:"+request.id,date:businessDate(),reservedBefore,reservedAfter:reservedBefore-request.quantity});
            reservedBefore -= request.quantity;
          }
          await tx.update(schema.maintenancePartRequests).set({ status: "issued", issuedAt: new Date(), updatedAt: new Date() }).where(and(
            eq(schema.maintenancePartRequests.storeId, ctx.user.storeId),
            eq(schema.maintenancePartRequests.externalMaintenanceId, input.id),
            eq(schema.maintenancePartRequests.inventoryId, inventoryId),
            inArray(schema.maintenancePartRequests.status, ["reserved", "received"]),
          ));
        }
        await postStockWriterMovement(tx, { actor: ctx.user, item: invItem, quantityBefore: Number(invItem.quantity), quantityAfter: newQuantity, movement: {
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: inventoryId,
          movementType: "out",
          quantity,
          productName: invItem.name,
          productType: invItem.productType,
          imei: invItem.imei || null,
          source: "inventory",
          destination: "external_maintenance",
          referenceType: "external_maintenance",
          referenceId: input.id,
          performedBy: ctx.user.name || ctx.user.userId,
          performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId,
          notes: `قطعة مستخدمة في صيانة خارجية: ${record.deviceModel}`,
          movementDate: input.completedDate,
        } });
      }

      const partsCost = inventoryPartsCost;
      const completedAt = new Date();
      const laborMinutes = calculateTrackedLaborMinutes({ startedAt: record.startedAt, completedAt, pausedAt: record.pausedAt, totalPausedMinutes: record.totalPausedMinutes });
      await tx.update(schema.externalMaintenance).set({
        partsCost,
        laborCost: input.laborCost,
        chargeAmount: input.chargeAmount,
        completedDate: input.completedDate,
        status: "qa_pending",
        qaStatus: "pending",
        qaInspectionId: null,
        qaPassedAt: null,
        qaPassedByUserId: null,
        qaPassedByEmployeeId: null,
        pausedAt: null,
        laborMinutes,
        completedByUserId: attribution.userId,
        completedByEmployeeId: attribution.employeeId,
      }).where(and(eq(schema.externalMaintenance.id, input.id), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "submitted_for_qa", fromStatus: record.status, toStatus: "qa_pending", metadata: { partsCost, laborCost: input.laborCost, chargeAmount: input.chargeAmount, completedDate: input.completedDate, partCount: completionPartTotals.size, laborMinutes }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      return { partsCost };
    }));

    return { success: true, status: "qa_pending" as const, partsCost: completed.partsCost };
  }),

  deliver: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    bank: bankDocumentSelection.optional(),
    allocations: maintenancePaymentAllocations.optional(),
    paymentMethod: z.enum(["cash", "card", "credit"]).optional(),
    existingDebtId: z.string().min(1).optional(),
    customerProfileId: z.string().trim().min(1).max(64).optional(),
  }).strict().superRefine((value, issue) => {
    if (value.customerProfileId && (value.paymentMethod !== "credit" || value.existingDebtId)) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["customerProfileId"], message: "اختر ملف الزبون أو حساباً قديماً، وليس الاثنين" });
    }
    if (value.existingDebtId && value.paymentMethod !== "credit") {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["existingDebtId"], message: "اختيار حساب دين موجود متاح للتسليم الآجل فقط" });
    }
  })).mutation(async ({ input, ctx }) => {
    const effects = await db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "externalMaintenance.deliver", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [record] = await tx.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      )).for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود" });
      if (input.customerProfileId && record.customerProfileId !== input.customerProfileId) {
        if (record.customerProfileId || record.status !== "completed" || !isSimpleMaintenanceRecord(record) ||
            record.linkedDebtId || record.cashTransactionId || record.journalEntryId) {
          throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تغيير هوية الصيانة المسجلة" });
        }
        if (!(await userHasPermission(ctx.user, "maintenanceReceive"))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "ربط الزبون يتطلب صلاحية استلام الصيانة" });
        }
        // The old intake remains a frozen snapshot, including an absent phone.
        await lockRepairIdentity(tx, ctx.user.storeId, { customerProfileId: input.customerProfileId,
          customerName: record.customerName, customerPhone: record.customerPhone });
        record.customerProfileId = input.customerProfileId;
      }
      if (record.status === "delivered") {
        if (input.existingDebtId && input.existingDebtId !== record.linkedDebtId) throw new TRPCError({ code: "CONFLICT", message: "الحساب لا يطابق التسليم المسجل" });
        const persistedMethod = record.paymentMethod || "cash";
        const requestedMethod = input.paymentMethod || "cash";
        if (!input.allocations && persistedMethod !== requestedMethod) throw new TRPCError({ code: "CONFLICT", message: "طريقة الدفع لا تطابق التسليم المسجل" });
        const [event] = await tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, ctx.user.storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, record.id), eq(schema.maintenanceEvents.eventType, "delivered"))).orderBy(desc(schema.maintenanceEvents.createdAt)).limit(1);
        const result = persistedDeliveryResult(record, event);
        if (input.allocations && JSON.stringify(input.allocations) !== JSON.stringify((result as any).allocations?.map(({ paymentMethod, amountIqd, paymentReference }: any) => ({ paymentMethod, amountIqd, ...(paymentReference ? { paymentReference } : {}) })))) throw new TRPCError({ code: "CONFLICT", message: "توزيع الدفع لا يطابق الإيصال السابق" });
        if(v2Enabled(ctx.user.storeId,"bank") && persistedMethod === "card" && result.amountCollected > 0) {
          await prepareV5BankDocument(tx,ctx.user,{paymentMethod:"card",currency:"IQD",bank:input.bank,requestId:input.requestId});
          await assertV6COriginalAccount(tx,ctx.user,input.bank!,result.journalEntryId,BigInt(result.amountCollected));
        } else if(input.bank) throw new TRPCError({code:"CONFLICT",message:"التسليم السابق لا يملك إيصال حساب إلكتروني مطابق"});
        return result;
      }
      if (record.status !== "completed") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تسليم الصيانة إلا بعد إكمالها" });
      }
      return settleExternalMaintenanceDelivery(tx, record, input.paymentMethod, ctx, input.existingDebtId, input.allocations, input.bank, input.requestId);
    }));

    return { success: true, ...effects };
  }),

  deliverAll: protectedProcedure.use(requirePermission("maintenanceFinancialDelivery")).input(z.object({
    requestId: operationRequestId.optional(),
    ids: z.array(z.string()).min(1),
    paymentMethod: z.enum(["cash", "card", "credit"]).optional(),
    bank: bankDocumentSelection.optional(),
  })).mutation(async ({ input, ctx }) => {
    const ids = Array.from(new Set(input.ids));
    const results = await db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "externalMaintenance.deliverAll", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const records = await tx.select().from(schema.externalMaintenance).where(and(
        inArray(schema.externalMaintenance.id, ids),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
        eq(schema.externalMaintenance.status, "completed"),
      )).orderBy(schema.externalMaintenance.id).for("update");
      if (records.length !== ids.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تحتوي القائمة على صيانة غير مكتملة أو لا تخص متجرك" });
      }
      const effects = [];
      for (const record of records) {
        const bank = input.bank ? {...input.bank,reference:input.bank.reference.slice(0,60)+":"+record.id.slice(0,35)} : undefined;
        effects.push(await settleExternalMaintenanceDelivery(tx, record, input.paymentMethod, ctx, undefined, undefined, bank, input.requestId));
      }
      return effects;
    }));

    return { success: true, count: results.length, results };
  }),

  delete: protectedProcedure.use(requirePermission("maintenanceCancel")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    reason: z.string().trim().min(5).max(500),
    returnedParts: returnedMaintenanceParts,
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "externalMaintenance.delete", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      // MNT-01: the repair row is locked first, so two concurrent cancels serialize and the second one sees "cancelled".
      const [record] = await tx.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير موجود" });
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      if (record.completedDate) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: record.completedDate, executor: tx });
      await assertNoServiceDeposit(tx, ctx.user.storeId, input.id);
      assertLegacyWorkflow(record);
      if (record.status === "cancelled") return { success: true, status: "cancelled" as const, alreadyCancelled: true as const };
      assertMaintenanceTransition("external", record.status, "cancelled");
      await assertRepairHasNoSettlement(tx, ctx.user.storeId, record);
      const requests = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, record.id)));
      assertPartDepositsSettled(requests);

      const releasedReservations = await releaseOpenMaintenancePartRequests(tx, { storeId: ctx.user.storeId, maintenanceId: input.id, actor: ctx.user });

      const parts = await tx.select().from(schema.externalMaintenanceParts)
        .where(eq(schema.externalMaintenanceParts.externalMaintenanceId, input.id)).for("update");
      if (parts.length && !(await userHasPermission(ctx.user, "maintenanceParts"))) throw new TRPCError({ code: "FORBIDDEN", message: "استرجاع القطع يحتاج صلاحية قطع الصيانة" });
      const returnedParts = await restoreConfirmedMaintenanceParts(tx, ctx, record, attribution, parts, input.returnedParts);
      await tx.update(schema.maintenancePartRequests).set({ status: "returned", updatedAt: new Date() }).where(and(
        eq(schema.maintenancePartRequests.storeId, ctx.user.storeId),
        eq(schema.maintenancePartRequests.externalMaintenanceId, input.id),
        eq(schema.maintenancePartRequests.status, "issued"),
      ));
      await tx.update(schema.externalMaintenance).set({
        status: "cancelled",
        cancellationReason: input.reason,
        cancelledAt: new Date(),
        cancelledByUserId: attribution.userId,
        cancelledByEmployeeId: attribution.employeeId,
      }).where(and(
        eq(schema.externalMaintenance.id, input.id),
        eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      ));
      await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: input.id, eventType: "cancelled", fromStatus: record.status, toStatus: "cancelled", reason: input.reason, metadata: { restoredParts: parts.length, returnedParts, releasedReservations, repairRevenueIqd: 0, diagnosticFeeIqd: 0 }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId });
      return { success: true, status: "cancelled" as const };
    }));
  }),

  profitStats: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ month: z.string().optional() }).optional()).query(async ({ ctx, input }) => {
    let conditions: any[] = [sql`${schema.externalMaintenance.status} IN ('completed', 'delivered')`, eq(schema.externalMaintenance.storeId, ctx.user.storeId)];
    if (input?.month) {
      // month format: YYYY-MM
      const startDate = `${input.month}-01`;
      const [y, m] = input.month.split('-').map(Number);
      const endDate = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      // Use completedDate for consistency with accountingRouter
      conditions.push(sql`COALESCE(${schema.externalMaintenance.completedDate}, ${schema.externalMaintenance.receivedDate}) >= ${startDate}`);
      conditions.push(sql`COALESCE(${schema.externalMaintenance.completedDate}, ${schema.externalMaintenance.receivedDate}) < ${endDate}`);
    }
    const items = await db.select().from(schema.externalMaintenance).where(and(...conditions));
    const completedItems = items.filter(i => i.status === 'completed');
    const deliveredItems = items.filter(i => i.status === 'delivered');
    // Completed (pending collection)
    const completedRevenue = completedItems.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const completedPartsCost = completedItems.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const completedLaborCost = completedItems.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const completedProfit = completedRevenue - completedPartsCost - completedLaborCost;
    // Delivered (collected)
    const deliveredRevenue = deliveredItems.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const deliveredPartsCost = deliveredItems.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const deliveredLaborCost = deliveredItems.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const deliveredProfit = deliveredRevenue - deliveredPartsCost - deliveredLaborCost;
    // Totals
    const totalRevenue = completedRevenue + deliveredRevenue;
    const totalPartsCost = completedPartsCost + deliveredPartsCost;
    const totalLaborCost = completedLaborCost + deliveredLaborCost;
    const totalProfit = completedProfit + deliveredProfit;
    const missingCostCount = items.filter((item) => {
      const snapshot = readSimpleMaintenanceSnapshot(item.workflowTemplateSnapshot);
      return snapshot?.costRecorded === false;
    }).length;
    const completedMissingCostCount = completedItems.filter((item) => readSimpleMaintenanceSnapshot(item.workflowTemplateSnapshot)?.costRecorded === false).length;
    const deliveredMissingCostCount = deliveredItems.filter((item) => readSimpleMaintenanceSnapshot(item.workflowTemplateSnapshot)?.costRecorded === false).length;
    return {
      totalRevenue,
      totalPartsCost,
      totalLaborCost,
      // A null marker prevents a null manual actual cost from being reported
      // as zero expense and therefore fabricated profit. Known totals remain
      // available above for audit/reconciliation while pricing is completed.
      totalProfit: missingCostCount ? null : totalProfit,
      missingCostCount,
      completedCount: items.length,
      completed: { revenue: completedRevenue, partsCost: completedPartsCost, laborCost: completedLaborCost, profit: completedMissingCostCount ? null : completedProfit, missingCostCount: completedMissingCostCount, count: completedItems.length },
      delivered: { revenue: deliveredRevenue, partsCost: deliveredPartsCost, laborCost: deliveredLaborCost, profit: deliveredMissingCostCount ? null : deliveredProfit, missingCostCount: deliveredMissingCostCount, count: deliveredItems.length },
    };
  }),

  monthlyProfitReport: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    month: z.string().optional(), // format: YYYY-MM
  })).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    // Get all completed/delivered maintenance items for the store
    const allItems = await db.select().from(schema.externalMaintenance).where(
      and(
        eq(schema.externalMaintenance.storeId, storeId),
        sql`${schema.externalMaintenance.status} IN ('completed', 'delivered')`
      )
    );

    // Filter by month if provided
    const items = input.month
      ? allItems.filter(i => (i.completedDate || i.receivedDate || '').startsWith(input.month!))
      : allItems;

    // Overall totals
    const totalRevenue = items.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const totalPartsCost = items.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const totalLaborCost = items.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const totalCost = totalPartsCost + totalLaborCost;
    // An unrecorded manual part cost is unknown, not zero: profit that includes it is null.
    const missingCostCount = items.filter((i) => isMaintenanceCostUnrecorded(i.workflowTemplateSnapshot)).length;
    const totalProfit = missingCostCount > 0 ? null : totalRevenue - totalCost;

    // Group by technician
    const techMap: Record<string, { count: number; revenue: number; partsCost: number; laborCost: number; profit: number; missingCostCount: number }> = {};
    for (const item of items) {
      const tech = item.technicianName || 'غير محدد';
      if (!techMap[tech]) {
        techMap[tech] = { count: 0, revenue: 0, partsCost: 0, laborCost: 0, profit: 0, missingCostCount: 0 };
      }
      techMap[tech].count++;
      techMap[tech].revenue += (item.chargeAmount || 0);
      techMap[tech].partsCost += (item.partsCost || 0);
      techMap[tech].laborCost += (item.laborCost || 0);
      techMap[tech].profit += (item.chargeAmount || 0) - (item.partsCost || 0) - (item.laborCost || 0);
      if (isMaintenanceCostUnrecorded(item.workflowTemplateSnapshot)) techMap[tech].missingCostCount++;
    }

    const byTechnician = Object.entries(techMap)
      .map(([name, data]) => ({ name, ...data, profit: data.missingCostCount > 0 ? null : data.profit }))
      // Technicians whose profit is unknown sort last; they are never ranked as zero.
      .sort((a, b) => (a.profit === null ? 1 : 0) - (b.profit === null ? 1 : 0) || (b.profit ?? 0) - (a.profit ?? 0));

    // Get available months from all data
    const monthsSet = new Set<string>();
    allItems.forEach(i => {
      const date = i.completedDate || i.receivedDate || '';
      if (date.length >= 7) monthsSet.add(date.substring(0, 7));
    });
    const availableMonths = Array.from(monthsSet).sort().reverse();

    return {
      month: input.month || 'all',
      totalRevenue,
      totalPartsCost,
      totalLaborCost,
      totalCost,
      totalProfit,
      missingCostCount,
      totalDevices: items.length,
      profitMargin: totalProfit !== null && totalRevenue > 0 ? Math.round((totalProfit / totalRevenue) * 100) : totalProfit === null ? null : 0,
      byTechnician,
      availableMonths,
    };
  }),
});
