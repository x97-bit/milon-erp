import { customerWorkflowEnabled } from "./customerWorkflow";
import { resolveUnlinkedReceivable, requireConsistentCreditRepairs, unlinkedLockIdentity } from "./unlinkedReceivableIdentity";
import { resolveRepairProfileDebt, assertNewUnassignedRepairDebt } from "./maintenanceProfile";
import { assertCustomerProfileWritable } from "./customerSaleIdentity";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT,
  maintenanceCustomerAccountDebtPaymentPreviewInputSchema,
  maintenanceCustomerAccountExecuteDebtPaymentInputSchema,
  maintenanceCustomerAccountExecuteSettlementInputSchema,
  maintenanceCustomerAccountGetInputSchema,
  maintenanceCustomerAccountInvoiceInputSchema,
  maintenanceCustomerAccountListInputSchema,
  maintenanceCustomerAccountSettlementPreviewInputSchema,
  maintenanceCustomerAccountReceiptMetadataSchema,
  maintenanceCustomerAccountReceiptStatusInputSchema,
  maintenanceCustomerAccountReceiptStatusOutputSchema,
  type MaintenanceCustomerAccountDebtPaymentPlan,
  type MaintenanceCustomerAccountDebtPaymentPreviewInput,
  type MaintenanceCustomerAccountKey,
  type MaintenanceCustomerAccountReceiptMetadata,
  type MaintenanceCustomerAccountReview,
  type MaintenanceCustomerAccountSettlementPlan,
  type MaintenanceCustomerAccountSettlementPreviewInput,
  type MaintenanceCustomerAccountTotals,
} from "../shared/maintenanceCustomerAccount";
import { businessDate } from "../shared/businessDate";
import { db, schema } from "./db";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { addJournalEntry, requireCashTransaction } from "./financePostingService";
import { resolveOperationalAttribution } from "./operationalAttribution";
import {
  appendMaintenanceEvent,
  assertMaintenanceTransition,
} from "./maintenanceWorkflow";
import {
  appendDebtIncrease,
  createReceivableDebtAccountWithIncrease,
  decimalNumberToMinor,
} from "./debtAccountLedger";
import { isSimpleMaintenanceRecord } from "../shared/simpleMaintenance";
import {
  assertReceiptMetadataFits,
  buildCustomerAccountProjection,
  buildCustomerAccountProjectionFromRows,
  decodeAccountCursor,
  encodeAccountCursor,
  findProjectionReceipt,
  keyForRepair,
  keyIdentity,
  loadStoreRepairRows,
  readWholeIqd,
  receiptFromMetadata,
  rowsForKey,
  sha256,
  sourceRepairForDebt,
  stableJson,
  type CustomerAccountProjection,
} from "./maintenanceCustomerAccountProjection";
import { normalizeDebtCustomerPhone } from "../shared/debtAccountIdentity";

const REQUEST_LOCK_PREFIX = "mca-request-";
const RECEIPT_PREFIX = "mca-receipt-";

function badRequest(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}
function conflict(message: string): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function forbidden(message: string): never {
  throw new TRPCError({ code: "FORBIDDEN", message });
}

function zeroReview(): MaintenanceCustomerAccountReview {
  return { required: false, reasons: [] };
}

function accountCapabilities(
  canViewLinkedDebt: boolean,
  canSettleReady: boolean,
  canCollectDeliveredCredit: boolean
) {
  return {
    canView: true,
    canViewLinkedDebt,
    canSettleReady,
    canCollectDeliveredCredit: canViewLinkedDebt && canCollectDeliveredCredit,
    canReadInvoice: true,
  };
}

function assertNoPhoneConfirmation(
  key: MaintenanceCustomerAccountKey,
  confirmed: boolean
) {
  if (key.kind === "repair" && !confirmed)
    badRequest("يتطلب الجهاز بلا هاتف تأكيد الاختيار الصريح");
}

function requestDigest(storeId: string, requestId: string): string {
  return sha256(`${storeId}\0${requestId}`);
}

function requestLockKey(storeId: string, requestId: string): string {
  return `${REQUEST_LOCK_PREFIX}${requestDigest(storeId, requestId).slice(0, 52)}`;
}

function receiptIdForRequest(storeId: string, requestId: string): string {
  return `${RECEIPT_PREFIX}${requestDigest(storeId, requestId).slice(0, 52)}`;
}

/** Matches the established receivable key after its Arabic/Persian-aware normalization update. */
function maintenanceReceivableCustomerKey(
  storeId: string,
  customerPhone: string | null | undefined,
  customerName: string
): string {
  const normalizedPhone = normalizeDebtCustomerPhone(customerPhone);
  const normalizedIdentity = customerWorkflowEnabled()
    ? unlinkedLockIdentity(customerPhone, customerName)
    : normalizedPhone || customerName.trim().toLocaleLowerCase("ar-IQ");
  return sha256(`${storeId}:${normalizedIdentity}`);
}

async function acquireRequestLock(tx: any, storeId: string, requestId: string) {
  const lockKey = requestLockKey(storeId, requestId);
  const now = new Date();
  await tx
    .insert(schema.maintenanceReceivableLocks)
    .values({
      id: lockKey,
      storeId,
      customerKey: lockKey,
      createdAt: now,
      updatedAt: now,
    })
    .onDuplicateKeyUpdate({ set: { updatedAt: now } });
  await tx
    .select({ id: schema.maintenanceReceivableLocks.id })
    .from(schema.maintenanceReceivableLocks)
    .where(
      and(
        eq(schema.maintenanceReceivableLocks.storeId, storeId),
        eq(schema.maintenanceReceivableLocks.customerKey, lockKey)
      )
    )
    .for("update");
}

async function acquirePhoneReceivableLock(
  tx: any,
  storeId: string,
  phone: string,
  customerName: string
) {
  const customerKey = maintenanceReceivableCustomerKey(
    storeId,
    phone,
    customerName
  );
  const now = new Date();
  await tx
    .insert(schema.maintenanceReceivableLocks)
    .values({
      id: `mrl-${nanoid(20)}`,
      storeId,
      customerKey,
      createdAt: now,
      updatedAt: now,
    })
    .onDuplicateKeyUpdate({ set: { updatedAt: now } });
  await tx
    .select({ id: schema.maintenanceReceivableLocks.id })
    .from(schema.maintenanceReceivableLocks)
    .where(
      and(
        eq(schema.maintenanceReceivableLocks.storeId, storeId),
        eq(schema.maintenanceReceivableLocks.customerKey, customerKey)
      )
    )
    .for("update");
}

function parseStoredReceipt(
  event: any
): MaintenanceCustomerAccountReceiptMetadata {
  try {
    return maintenanceCustomerAccountReceiptMetadataSchema.parse(
      JSON.parse(event.metadata || "")
    );
  } catch {
    conflict("بيانات إيصال حساب العميل المخزنة غير صالحة");
  }
}

function requestPayloadHash(
  requestId: string,
  requestPayload: unknown
): string {
  return sha256({ requestId, requestPayload });
}

async function findReceiptForRequest(
  tx: any,
  storeId: string,
  requestId: string
) {
  const receiptId = receiptIdForRequest(storeId, requestId);
  const [event] = await tx
    .select()
    .from(schema.maintenanceEvents)
    .where(eq(schema.maintenanceEvents.id, receiptId))
    .limit(1)
    .for("update");
  if (!event) return null;
  if (
    event.storeId !== storeId ||
    event.maintenanceType !== "external" ||
    event.eventType !== "customer_account_receipt"
  ) {
    conflict("تعارض في معرّف طلب الإيصال");
  }
  const metadata = parseStoredReceipt(event);
  // An exact retry proves the original financial rows, not just JSON/hash.
  // This internal proof is discarded; no additional debt projection is returned.
  const proof = await buildCustomerAccountProjection({
    executor: tx,
    storeId,
    customerKey: metadata.customerKey,
    canViewLinkedDebt: true,
    capabilities: accountCapabilities(true, true, true),
  });
  if (
    !proof.validReceipts.some(
      item =>
        item.event.id === receiptId && item.metadata.requestId === requestId
    )
  ) {
    conflict("أثر الإيصال غير متسق؛ يحتاج مراجعة ولا يمكن إرجاع دفع مؤكد");
  }
  return { event, metadata };
}

function ensureExactRetry(
  stored: MaintenanceCustomerAccountReceiptMetadata,
  requestId: string,
  requestPayload: unknown
) {
  const hash = requestPayloadHash(requestId, requestPayload);
  if (
    stored.requestId !== requestId ||
    stored.requestPayloadHash !== hash ||
    stableJson(stored.requestPayload) !== stableJson(requestPayload)
  ) {
    conflict("تم استخدام معرّف الطلب مع حمولة مختلفة");
  }
}

function assertEligibleReadyRepair(row: any) {
  if (row.status !== "completed")
    conflict("selection_contains_ineligible_repair");
  assertMaintenanceTransition("external", row.status, "delivered");
  // This deliberately matches settleExternalMaintenanceDelivery: simple
  // records skip QA only through their immutable simple-flow classifier; all
  // legacy records still require an accepted QA result.
  if (
    !isSimpleMaintenanceRecord(row) &&
    !["passed", "overridden", "legacy_passed"].includes(
      row.qaStatus || "not_started"
    )
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "لا يمكن تسليم الجهاز قبل اجتياز فحص الجودة النهائي",
    });
  }
}

function assertPlanLimit(values: unknown[]) {
  if (values.length > MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT)
    badRequest("too_many_receipt_allocations");
}

function uniqueStrings(values: string[], message: string): string[] {
  const unique = [...new Set(values)];
  if (unique.length !== values.length) badRequest(message);
  return unique;
}

function settlementPlan(
  projection: CustomerAccountProjection,
  input: MaintenanceCustomerAccountSettlementPreviewInput
): MaintenanceCustomerAccountSettlementPlan {
  assertNoPhoneConfirmation(
    input.customerKey,
    input.confirmSelectedRepairWithoutPhone
  );
  const ids =
    input.selectionMode === "selected"
      ? uniqueStrings(input.maintenanceIds, "لا يمكن تكرار جهاز في الإيصال")
      : projection.devices
          .filter(device => device.financialState === "ready_to_settle")
          .map(device => device.maintenanceId);
  assertPlanLimit(ids);
  if (!ids.length) conflict("لا توجد أجهزة جاهزة للتحصيل");
  const deviceById = new Map(
    projection.devices.map(device => [device.maintenanceId, device])
  );
  const allocations = ids.sort().map(maintenanceId => {
    const device = deviceById.get(maintenanceId);
    if (
      !device ||
      device.financialState !== "ready_to_settle" ||
      device.deliveryDueIqd === null ||
      device.deliveryDueIqd <= 0
    ) {
      conflict("selection_contains_ineligible_repair");
    }
    return {
      maintenanceId,
      amountIqd: device.deliveryDueIqd,
      // A new receivable has no durable ID before the execution transaction.
      // Existing selection is still displayed, but never trusted as a money source.
      debtId:
        input.paymentMethod === "credit" ? input.existingDebtId || null : null,
    };
  });
  if (input.paymentMethod === "credit") {
    const selected = new Set(ids);
    const rows = projection.rows.filter(row => selected.has(row.id));
    if (rows.length !== ids.length) conflict("selection_contains_ineligible_repair");
    if (input.customerKey.kind === "profile") {
      const profileId = input.customerKey.customerProfileId;
      if (rows.some(row => row.customerProfileId !== profileId))
        conflict("تغيرت هوية الحساب أثناء التنفيذ");
    } else if (customerWorkflowEnabled()) {
      requireConsistentCreditRepairs(rows);
    }
  }
  const totalIqd = allocations.reduce(
    (sum, allocation) => sum + allocation.amountIqd,
    0
  );
  if (!Number.isSafeInteger(totalIqd) || totalIqd <= 0)
    conflict("مبلغ تسليم الصيانة غير صالح");
  return {
    customerKey: input.customerKey,
    selectionMode: input.selectionMode,
    paymentMethod: input.paymentMethod,
    existingDebtId: input.existingDebtId || null,
    maintenanceIds: allocations.map(allocation => allocation.maintenanceId),
    allocations,
    totalIqd,
    review: zeroReview(),
  };
}

function debtPaymentPlan(
  projection: CustomerAccountProjection,
  input: MaintenanceCustomerAccountDebtPaymentPreviewInput
): MaintenanceCustomerAccountDebtPaymentPlan {
  assertNoPhoneConfirmation(
    input.customerKey,
    input.confirmSelectedRepairWithoutPhone
  );
  const exactDevices = projection.devices.filter(
    device =>
      device.financialState === "credit_collectible_exact" &&
      (device.confirmedRemainingIqd || 0) > 0
  );
  const aggregateAccounts = projection.debtAccounts.filter(
    account =>
      account.allocationState === "maintenance_group_aggregate_only" &&
      (account.confirmedMaintenanceGroupRemainingIqd || 0) > 0
  );
  const allocations =
    input.selectionMode === "all_remaining"
      ? [
          ...exactDevices.map(device => ({
            target: "repair" as const,
            maintenanceId: device.maintenanceId,
            debtId: device.linkedDebtId!,
            amountIqd: device.confirmedRemainingIqd!,
          })),
          ...aggregateAccounts.map(account => ({
            target: "debt_account" as const,
            debtId: account.debtId,
            amountIqd: account.confirmedMaintenanceGroupRemainingIqd!,
          })),
        ]
      : input.targets.map(target => {
          if (target.target === "repair") {
            const device = exactDevices.find(
              item => item.maintenanceId === target.maintenanceId
            );
            if (
              !device ||
              !device.linkedDebtId ||
              device.confirmedRemainingIqd === null
            )
              conflict("selection_contains_ineligible_repair");
            return {
              target: "repair" as const,
              maintenanceId: device.maintenanceId,
              debtId: device.linkedDebtId,
              amountIqd: device.confirmedRemainingIqd,
            };
          }
          const account = aggregateAccounts.find(
            item => item.debtId === target.debtId
          );
          if (
            !account ||
            account.confirmedMaintenanceGroupRemainingIqd === null
          )
            conflict("selection_contains_unrelated_debt_account");
          return {
            target: "debt_account" as const,
            debtId: account.debtId,
            amountIqd: account.confirmedMaintenanceGroupRemainingIqd,
          };
        });
  assertPlanLimit(allocations);
  if (!allocations.length) conflict("لا توجد أرصدة آجلة مؤكدة للتحصيل");
  const seen = new Set<string>();
  for (const allocation of allocations) {
    const identity =
      allocation.target === "repair"
        ? `repair:${allocation.maintenanceId}`
        : `debt:${allocation.debtId}`;
    if (seen.has(identity)) badRequest("لا يمكن تكرار هدف تحصيل في الإيصال");
    seen.add(identity);
  }
  const totalIqd = allocations.reduce(
    (sum, allocation) => sum + allocation.amountIqd,
    0
  );
  if (!Number.isSafeInteger(totalIqd) || totalIqd <= 0)
    conflict("مبلغ تحصيل الدين غير صالح");
  return {
    customerKey: input.customerKey,
    selectionMode: input.selectionMode,
    paymentMethod: input.paymentMethod,
    allocations,
    totalIqd,
    review: zeroReview(),
  };
}

function previewRevision(
  projection: CustomerAccountProjection,
  plan: unknown
): string {
  return sha256({ projectionRevision: projection.projectionRevision, plan });
}

async function permissionsForRead(ctx: any) {
  const canViewLinkedDebt = await userHasPermission(ctx.user, "debtsView");
  const canSettleReady = await userHasPermission(
    ctx.user,
    "maintenanceFinancialDelivery"
  );
  const canCollectDeliveredCredit =
    canSettleReady && (await userHasPermission(ctx.user, "debtsManage"));
  return { canViewLinkedDebt, canSettleReady, canCollectDeliveredCredit };
}

async function assertDebtDisclosureAndManagement(ctx: any) {
  if (!(await userHasPermission(ctx.user, "debtsView")))
    forbidden("لا تملك صلاحية عرض الدين المرتبط");
}

/** Lock only the current account rows, then debt accounts in deterministic order. */
async function lockedProjection(
  tx: any,
  ctx: any,
  key: MaintenanceCustomerAccountKey,
  canViewLinkedDebt: boolean,
  extraDebtId?: string | null
) {
  if (key.kind === "profile") {
    assertCustomerProfileWritable({ customerProfileId: key.customerProfileId });
    // The saved-profile row serializes discovery and creation across every
    // source. Snapshot names/phones may have changed and are not lock keys.
    const [profile] = await tx
      .select({ id: storeCustomers.id, storeId: storeCustomers.storeId })
      .from(storeCustomers)
      .where(and(eq(storeCustomers.storeId, ctx.user.storeId), eq(storeCustomers.id, key.customerProfileId)))
      .limit(1)
      .for("update");
    if (!profile || profile.id !== key.customerProfileId || profile.storeId !== ctx.user.storeId)
      conflict("ملف العميل غير موجود في هذا المتجر");
  }
  const storeRows = await loadStoreRepairRows(tx, ctx.user.storeId, false);
  const initialRows = rowsForKey(storeRows, key);
  const ids = initialRows.map(row => row.id).sort();
  const lockedRows: Array<typeof schema.externalMaintenance.$inferSelect> =
    await tx
      .select()
      .from(schema.externalMaintenance)
      .where(
        and(
          eq(schema.externalMaintenance.storeId, ctx.user.storeId),
          inArray(schema.externalMaintenance.id, ids)
        )
      )
      .orderBy(schema.externalMaintenance.id)
      .for("update");
  if (lockedRows.length !== ids.length)
    conflict("تغيرت أجهزة الحساب أثناء التنفيذ");
  const lockedById = new Map<
    string,
    typeof schema.externalMaintenance.$inferSelect
  >(lockedRows.map(row => [row.id, row]));
  // A writer may have waited behind an earlier receipt. Re-read membership
  // after the locks and reject newly added/removed group rows, never reuse the
  // pre-lock store snapshot as if it were the current customer account.
  const freshStoreRows = await loadStoreRepairRows(tx, ctx.user.storeId, false);
  const freshGroupIds = rowsForKey(freshStoreRows, key)
    .map(row => row.id)
    .sort();
  if (stableJson(freshGroupIds) !== stableJson(ids))
    conflict("تغيرت عضوية حساب الزبون؛ أعد المعاينة");
  const currentRows = freshStoreRows.map(row => lockedById.get(row.id) || row);
  const verifiedRows = rowsForKey(currentRows, key);
  if (
    verifiedRows.length !== ids.length ||
    verifiedRows.some(row => !lockedById.has(row.id))
  ) {
    conflict("تغيرت هوية الحساب أثناء التنفيذ");
  }
  if (key.kind === "phone")
    await acquirePhoneReceivableLock(
      tx,
      ctx.user.storeId,
      key.normalizedPhone,
      verifiedRows[0].customerName
    );
  const debtIds = [
    ...new Set([
      ...verifiedRows
        .map(row => row.linkedDebtId)
        .filter((id): id is string => Boolean(id)),
      ...(extraDebtId ? [extraDebtId] : []),
    ]),
  ].sort();
  if (debtIds.length) {
    await tx
      .select({ id: schema.debts.id })
      .from(schema.debts)
      .where(
        and(
          eq(schema.debts.storeId, ctx.user.storeId),
          inArray(schema.debts.id, debtIds)
        )
      )
      .orderBy(schema.debts.id)
      .for("update");
  }
  return buildCustomerAccountProjectionFromRows({
    executor: tx,
    storeId: ctx.user.storeId,
    customerKey: key,
    storeRows: currentRows,
    canViewLinkedDebt,
    capabilities: accountCapabilities(
      canViewLinkedDebt,
      true,
      canViewLinkedDebt
    ),
  });
}

/** Holds the active till row through commit before requireCashTransaction reuses it. */
async function lockCashSessionBeforeCollection(tx: any, storeId: string) {
  const sessions = await tx
    .select({ id: schema.cashRegisterSessions.id })
    .from(schema.cashRegisterSessions)
    .where(
      and(
        eq(schema.cashRegisterSessions.storeId, storeId),
        eq(schema.cashRegisterSessions.status, "open")
      )
    )
    .orderBy(desc(schema.cashRegisterSessions.openedAt))
    .limit(1)
    .for("update");
  if (sessions.length !== 1)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "القاصة مغلقة؛ لا يمكن تسجيل تحصيل نقدي",
    });
}

async function resolveCreditor(
  tx: any,
  ctx: any,
  projection: CustomerAccountProjection,
  plan: MaintenanceCustomerAccountSettlementPlan
) {
  const anchor = projection.rows.find(row => row.id === plan.maintenanceIds[0]);
  if (!anchor) conflict("selection_contains_ineligible_repair");
  if (plan.customerKey.kind === "profile") {
    const profileId = plan.customerKey.customerProfileId;
    if (anchor.storeId !== ctx.user.storeId || anchor.customerProfileId !== profileId)
      conflict("تغيرت هوية الحساب أثناء التنفيذ");
    const debt = await resolveRepairProfileDebt(tx, ctx.user.storeId, profileId, plan.existingDebtId);
    if (debt && (debt.storeId !== ctx.user.storeId || debt.customerProfileId !== profileId ||
      debt.direction !== "receivable" || debt.currency !== "IQD" ||
      !["active", "paid", "overdue"].includes(debt.status)))
      conflict("حساب الدين المختار غير صالح");
    if (!debt && plan.existingDebtId) conflict("حساب الدين المختار غير صالح");
    return debt;
  }
  if (plan.existingDebtId) {
    const [debt] = await tx
      .select()
      .from(schema.debts)
      .where(
        and(
          eq(schema.debts.id, plan.existingDebtId),
          eq(schema.debts.storeId, ctx.user.storeId)
        )
      )
      .limit(1)
      .for("update");
    if (
      !debt ||
      debt.customerProfileId || // repair identity is legacy phone-only, never adopt a profile
      debt.direction !== "receivable" ||
      debt.currency !== "IQD" ||
      !["active", "paid", "overdue"].includes(debt.status)
    ) {
      conflict("حساب الدين المختار غير صالح");
    }
    const sourcePhone = normalizeDebtCustomerPhone(anchor.customerPhone);
    if (
      !sourcePhone ||
      normalizeDebtCustomerPhone(debt.customerPhone) !== sourcePhone
    )
      conflict("حساب الدين المختار لا يطابق هاتف العميل");
    return debt;
  }
  // Automatic reuse is deliberately phone-only and only if exactly one same-store
  // receivable account matches after canonical phone normalization.
  const candidates = await tx
    .select()
    .from(schema.debts)
    .where(
      and(
        eq(schema.debts.storeId, ctx.user.storeId),
        eq(schema.debts.direction, "receivable"),
        eq(schema.debts.currency, "IQD")
      )
    )
    .orderBy(schema.debts.id)
    .for("update");
  if (customerWorkflowEnabled()) {
    return resolveUnlinkedReceivable(anchor, candidates.filter((debt: typeof schema.debts.$inferSelect) =>
      ["active", "paid", "overdue"].includes(debt.status)
    ) as (typeof schema.debts.$inferSelect)[]);
  }
  const phone = normalizeDebtCustomerPhone(anchor.customerPhone);
  const matches = phone
    ? candidates.filter(
        (debt: any) =>
          !debt.customerProfileId &&
          ["active", "paid", "overdue"].includes(debt.status) &&
          normalizeDebtCustomerPhone(debt.customerPhone) === phone
      )
    : [];
  return matches.length === 1 ? matches[0] : null;
}

async function writeReceiptEvent(
  tx: any,
  input: {
    storeId: string;
    receiptId: string;
    metadata: MaintenanceCustomerAccountReceiptMetadata;
    actor: { userId: string | null; employeeId: string | null };
  }
) {
  assertReceiptMetadataFits(input.metadata);
  await tx.insert(schema.maintenanceEvents).values({
    id: input.receiptId,
    storeId: input.storeId,
    maintenanceType: "external",
    maintenanceId: input.metadata.anchorMaintenanceId,
    eventType: "customer_account_receipt",
    metadata: JSON.stringify(input.metadata),
    performedByUserId: input.actor.userId,
    performedByEmployeeId: input.actor.employeeId,
  });
}

function invoiceLine(device: CustomerAccountProjection["devices"][number]) {
  if (device.financialState === "settled" && device.chargeAmountIqd !== null) {
    return {
      maintenanceId: device.maintenanceId,
      deviceModel: device.deviceModel,
      receivedDate: device.receivedDate,
      deliveredAt: device.deliveredAt,
      status: device.status,
      totalIqd: device.chargeAmountIqd,
      paidIqd: device.chargeAmountIqd,
      remainingIqd: 0,
      amountState: "exact" as const,
      review: device.review,
    };
  }
  if (
    device.financialState === "ready_to_settle" &&
    device.chargeAmountIqd !== null &&
    device.depositAppliedIqd !== null &&
    device.deliveryDueIqd !== null
  ) {
    return {
      maintenanceId: device.maintenanceId,
      deviceModel: device.deviceModel,
      receivedDate: device.receivedDate,
      deliveredAt: device.deliveredAt,
      status: device.status,
      totalIqd: device.chargeAmountIqd,
      paidIqd: device.depositAppliedIqd,
      remainingIqd: device.deliveryDueIqd,
      amountState: "exact" as const,
      review: device.review,
    };
  }
  if (
    device.financialState === "credit_collectible_exact" &&
    device.chargeAmountIqd !== null &&
    device.depositAppliedIqd !== null &&
    device.creditSourceAmountIqd !== null &&
    device.historicallyAllocatedPaidIqd !== null &&
    device.confirmedRemainingIqd !== null &&
    device.depositAppliedIqd + device.creditSourceAmountIqd ===
      device.chargeAmountIqd
  ) {
    return {
      maintenanceId: device.maintenanceId,
      deviceModel: device.deviceModel,
      receivedDate: device.receivedDate,
      deliveredAt: device.deliveredAt,
      status: device.status,
      totalIqd: device.chargeAmountIqd,
      paidIqd: device.depositAppliedIqd + device.historicallyAllocatedPaidIqd,
      remainingIqd: device.confirmedRemainingIqd,
      amountState: "exact" as const,
      review: device.review,
    };
  }
  if (device.financialState === "credit_account_aggregate_only") {
    return {
      maintenanceId: device.maintenanceId,
      deviceModel: device.deviceModel,
      receivedDate: device.receivedDate,
      deliveredAt: device.deliveredAt,
      status: device.status,
      totalIqd: device.chargeAmountIqd,
      paidIqd: null,
      remainingIqd: null,
      amountState: "group_aggregate_only" as const,
      review: device.review,
    };
  }
  if (device.financialState === "not_collectible") {
    return {
      maintenanceId: device.maintenanceId,
      deviceModel: device.deviceModel,
      receivedDate: device.receivedDate,
      deliveredAt: device.deliveredAt,
      status: device.status,
      totalIqd: null,
      paidIqd: null,
      remainingIqd: null,
      amountState: "not_applicable" as const,
      review: device.review,
    };
  }
  return {
    maintenanceId: device.maintenanceId,
    deviceModel: device.deviceModel,
    receivedDate: device.receivedDate,
    deliveredAt: device.deliveredAt,
    status: device.status,
    totalIqd: device.chargeAmountIqd,
    paidIqd: null,
    remainingIqd: null,
    amountState: "needs_review" as const,
    review: device.review,
  };
}

function sumConfirmed(values: Array<number | null>): number | null {
  if (values.some(value => value === null)) return null;
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

/**
 * A selected statement uses the complete, server-built group as evidence. In
 * particular, an account-level historical payment can be reported only when
 * the selected statement contains that account's complete maintenance source.
 */
function selectedInvoiceTotals(
  projection: CustomerAccountProjection,
  selectedIds: string[]
): MaintenanceCustomerAccountTotals {
  const selected = projection.devices.filter(device =>
    selectedIds.includes(device.maintenanceId)
  );
  const billed = selected.filter(
    device =>
      ["completed", "delivered"].includes(device.status) &&
      device.financialState !== "not_collectible"
  );
  const deliveredCredit = selected.filter(
    device => device.originalPaymentMethod === "credit" &&
      !(device.financialState === "settled" && device.chargeAmountIqd === 0)
  );
  const aggregateDebtIds = [
    ...new Set(
      selected
        .filter(
          device =>
            device.financialState === "credit_account_aggregate_only" &&
            device.linkedDebtId
        )
        .map(device => device.linkedDebtId!)
    ),
  ];
  const aggregateRemaining = aggregateDebtIds.length
    ? sumConfirmed(
        aggregateDebtIds.map(debtId => {
          const accountSource = projection.devices.filter(
            device =>
              device.linkedDebtId === debtId &&
              ["completed", "delivered"].includes(device.status)
          );
          const selectedSource = selected.filter(
            device =>
              device.linkedDebtId === debtId &&
              ["completed", "delivered"].includes(device.status)
          );
          if (accountSource.length !== selectedSource.length) return null;
          return (
            projection.debtAccounts.find(account => account.debtId === debtId)
              ?.confirmedMaintenanceGroupRemainingIqd ?? null
          );
        })
      )
    : 0;
  let statementPaidIqd: number | null = 0;
  let statementRemainingIqd: number | null = 0;
  for (const device of billed) {
    if (
      device.financialState === "settled" &&
      device.chargeAmountIqd !== null
    ) {
      statementPaidIqd += device.chargeAmountIqd;
    } else if (
      device.financialState === "ready_to_settle" &&
      device.depositAppliedIqd !== null &&
      device.deliveryDueIqd !== null
    ) {
      statementPaidIqd += device.depositAppliedIqd;
      statementRemainingIqd += device.deliveryDueIqd;
    } else if (
      device.financialState === "credit_collectible_exact" &&
      device.depositAppliedIqd !== null &&
      device.historicallyAllocatedPaidIqd !== null &&
      device.confirmedRemainingIqd !== null
    ) {
      statementPaidIqd +=
        device.depositAppliedIqd + device.historicallyAllocatedPaidIqd + (device.deliveryCollectedIqd || 0);
      statementRemainingIqd += device.confirmedRemainingIqd;
    } else if (device.financialState !== "credit_account_aggregate_only") {
      statementPaidIqd = null;
      statementRemainingIqd = null;
      break;
    }
  }
  if (statementPaidIqd !== null && statementRemainingIqd !== null) {
    for (const debtId of aggregateDebtIds) {
      const accountSource = projection.devices.filter(
        device =>
          device.linkedDebtId === debtId &&
          ["completed", "delivered"].includes(device.status)
      );
      const selectedSource = selected.filter(
        device =>
          device.linkedDebtId === debtId &&
          ["completed", "delivered"].includes(device.status)
      );
      const gross = sumConfirmed(
        accountSource.map(device => device.chargeAmountIqd)
      );
      const remaining =
        projection.debtAccounts.find(account => account.debtId === debtId)
          ?.confirmedMaintenanceGroupRemainingIqd ?? null;
      if (
        accountSource.length !== selectedSource.length ||
        gross === null ||
        remaining === null ||
        remaining > gross
      ) {
        statementPaidIqd = null;
        statementRemainingIqd = null;
        break;
      }
      statementPaidIqd += gross - remaining;
      statementRemainingIqd += remaining;
    }
  }
  const creditRemainingExactIqd = sumConfirmed(
    deliveredCredit.map(device =>
      device.financialState === "credit_collectible_exact"
        ? device.confirmedRemainingIqd
        : null
    )
  );
  const unsafeCredit = deliveredCredit.some(
    device =>
      !["credit_collectible_exact", "credit_account_aggregate_only"].includes(
        device.financialState
      )
  );
  return {
    currency: "IQD",
    deviceCount: selected.length,
    readyToSettleDeviceCount: selected.filter(
      device => device.financialState === "ready_to_settle"
    ).length,
    deliveredCreditDeviceCount: deliveredCredit.length,
    settledDeviceCount: selected.filter(
      device => device.financialState === "settled"
    ).length,
    reviewDeviceCount: selected.filter(device => device.review.required).length,
    serviceTotalIqd: sumConfirmed(billed.map(device => device.chargeAmountIqd)),
    statementPaidIqd,
    statementRemainingIqd,
    settledIqd: sumConfirmed(
      selected
        .filter(device => device.financialState === "settled")
        .map(device => device.chargeAmountIqd)
    ),
    readyToSettleIqd: sumConfirmed(
      selected
        .filter(device => device.financialState === "ready_to_settle")
        .map(device => device.deliveryDueIqd)
    ),
    creditChargedIqd: sumConfirmed(
      deliveredCredit.map(device => device.creditSourceAmountIqd)
    ),
    creditPaidAllocatedIqd: sumConfirmed(
      deliveredCredit.map(device =>
        device.financialState === "credit_collectible_exact"
          ? device.historicallyAllocatedPaidIqd
          : null
      )
    ),
    creditRemainingExactIqd,
    creditRemainingGroupAggregateIqd: aggregateRemaining,
    allRemainingCollectibleIqd:
      unsafeCredit ||
      creditRemainingExactIqd === null ||
      aggregateRemaining === null
        ? null
        : creditRemainingExactIqd + aggregateRemaining,
    unconfirmedIqd: sumConfirmed(
      billed
        .filter(device => device.financialState === "needs_review")
        .map(device => device.deliveryDueIqd ?? device.chargeAmountIqd)
    ),
  };
}

function invoiceSelection(
  projection: CustomerAccountProjection,
  maintenanceIds: string[] | undefined
): string[] {
  const allIds = projection.devices.map(device => device.maintenanceId).sort();
  if (!maintenanceIds) return allIds;
  const selectedIds = [...maintenanceIds].sort();
  if (new Set(selectedIds).size !== selectedIds.length)
    badRequest("لا يمكن تكرار جهاز في كشف الحساب");
  if (selectedIds.some(id => !allIds.includes(id)))
    badRequest("الجهاز المحدد لا ينتمي إلى حساب العميل في هذا المتجر");
  return selectedIds;
}

function snapshotIssuedAt(projection: CustomerAccountProjection): string {
  const dates = projection.rows.flatMap(row =>
    [row.createdAt, row.deliveredAt].filter(
      (value): value is Date =>
        value instanceof Date && Number.isFinite(value.getTime())
    )
  );
  return (
    dates.sort((a, b) => b.getTime() - a.getTime())[0] || new Date(0)
  ).toISOString();
}

// One bounded lookup per visible page. This is display evidence only; never use
// a displayed code in the financial key, receipt revision or debt resolver.
async function serviceProfileCodes(storeId: string, keys: MaintenanceCustomerAccountKey[]) {
  const ids = keys.flatMap(key => key.kind === "profile" ? [key.customerProfileId] : []);
  const codes = new Map<string, string>();
  if (!customerWorkflowEnabled() || !ids.length) return codes;
  const rows = await db.select({ id: storeCustomers.id, storeId: storeCustomers.storeId, code: storeCustomers.publicCode })
    .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), inArray(storeCustomers.id, ids))).limit(ids.length);
  for (const row of rows) if (row.storeId === storeId && ids.includes(row.id) && row.code) codes.set(row.id, row.code);
  return codes;
}

// One lookup bounded by the existing repair-source limit, before grouping/paging.
// Only explicit same-store repair links may contribute a current-name match.
async function serviceProfileNameMatches(storeId: string, rows: Array<{ storeId: string; customerProfileId?: string | null }>, search: string | undefined) {
  const matches = new Set<string>();
  if (!customerWorkflowEnabled() || !search) return matches;
  const ids = [...new Set(rows.flatMap(row => row.storeId === storeId && row.customerProfileId ? [row.customerProfileId] : []))];
  if (!ids.length) return matches;
  const profiles = await db.select({ id: storeCustomers.id, storeId: storeCustomers.storeId, name: storeCustomers.name })
    .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), inArray(storeCustomers.id, ids))).limit(ids.length);
  const linkedIds = new Set(ids);
  for (const profile of profiles) {
    if (profile.storeId === storeId && linkedIds.has(profile.id) && profile.name.toLocaleLowerCase("ar-IQ").includes(search)) matches.add(profile.id);
  }
  return matches;
}

export const maintenanceCustomerAccountRouter = router({
  receiptStatus: protectedProcedure
    .use(requirePermission("maintenanceFinancialDelivery"))
    .input(maintenanceCustomerAccountReceiptStatusInputSchema)
    .output(maintenanceCustomerAccountReceiptStatusOutputSchema)
    .query(async ({ input, ctx }) => {
      // Match the operation's execution authority before reading any receipt.
      // A UUID alone is not permission to disclose even an applied/not-applied bit.
      if (!ctx.user.storeId || ctx.user.storeId === "default")
        forbidden("لا يوجد متجر صالح لهذا الطلب");
      if (input.operation === "debt_payment") {
        if (!(await userHasPermission(ctx.user, "debtsManage")))
          forbidden("لا تملك صلاحية إدارة الديون");
        await assertDebtDisclosureAndManagement(ctx);
      }
      const unconfirmed = { status: "unconfirmed" as const };
      const receiptId = receiptIdForRequest(ctx.user.storeId, input.requestId);
      // Deliberately not findReceiptForRequest: execution's helper takes a row
      // lock. This path has no transaction, lock, write or execution fallback.
      const [event] = await db
        .select()
        .from(schema.maintenanceEvents)
        .where(
          and(
            eq(schema.maintenanceEvents.storeId, ctx.user.storeId),
            eq(schema.maintenanceEvents.id, receiptId),
            eq(schema.maintenanceEvents.maintenanceType, "external"),
            eq(schema.maintenanceEvents.eventType, "customer_account_receipt")
          )
        )
        .limit(1);
      if (
        !event ||
        event.id !== receiptId ||
        event.storeId !== ctx.user.storeId ||
        event.maintenanceType !== "external" ||
        event.eventType !== "customer_account_receipt"
      )
        return unconfirmed;
      let stored: MaintenanceCustomerAccountReceiptMetadata;
      try {
        stored = maintenanceCustomerAccountReceiptMetadataSchema.parse(
          JSON.parse(event.metadata || "")
        );
      } catch {
        return unconfirmed;
      }
      const payload = stored.requestPayload;
      const expectedKind =
        input.operation === "settlement"
          ? "ready_settlement"
          : "delivered_credit_collection";
      if (
        stored.receiptId !== receiptId ||
        stored.requestId !== input.requestId ||
        stored.kind !== expectedKind ||
        event.maintenanceId !== stored.anchorMaintenanceId ||
        payload.operation !== input.operation ||
        payload.previewRevision !== input.previewRevision ||
        stored.requestPayloadHash !==
          requestPayloadHash(input.requestId, payload) ||
        // Use the original pre-write revision, never the now-changed projection.
        // The plan includes customer identity, selected accounts and every amount.
        sha256({
          projectionRevision: stored.projectionRevisionAtWrite,
          plan: payload.plan,
        }) !== input.previewRevision ||
        stableJson(payload.plan.customerKey) !==
          stableJson(stored.customerKey) ||
        payload.plan.paymentMethod !== stored.paymentMethod ||
        payload.plan.totalIqd !== stored.totalIqd ||
        payload.plan.allocations.reduce(
          (sum, item) => sum + item.amountIqd, 0
        ) !== stored.totalIqd ||
        stored.allocations.reduce(
          (sum, item) => sum + item.amountIqd, 0
        ) !== stored.totalIqd ||
        (stored.customerKey.kind === "repair" &&
          !payload.confirmSelectedRepairWithoutPhone)
      )
        return unconfirmed;
      try {
        // Internal evidence only. Do not return its debt/customer/amount fields.
        const proof = await buildCustomerAccountProjection({
          executor: db,
          storeId: ctx.user.storeId,
          customerKey: stored.customerKey,
          canViewLinkedDebt: true,
          capabilities: accountCapabilities(true, true, true),
          lockRows: false,
        });
        const exactProof = proof.validReceipts.some(
          item =>
            item.event.id === receiptId &&
            item.event.storeId === ctx.user.storeId &&
            item.event.maintenanceType === "external" &&
            item.event.eventType === "customer_account_receipt" &&
            item.event.maintenanceId === stored.anchorMaintenanceId &&
            stableJson(item.metadata) === stableJson(stored)
        );
        return exactProof
          ? { status: "applied" as const, receiptId }
          : unconfirmed;
      } catch {
        // Missing/changed/unavailable source evidence cannot establish success.
        // Never recover by running execution or retrying a financial operation.
        return unconfirmed;
      }
    }),

  list: protectedProcedure
    .use(requirePermission("maintenanceView"))
    .input(maintenanceCustomerAccountListInputSchema)
    .query(async ({ input, ctx }) => {
      const permissions = await permissionsForRead(ctx);
      const rows = await loadStoreRepairRows(db, ctx.user.storeId);
      const search = input.search?.toLocaleLowerCase("ar-IQ");
      const matchingProfiles = await serviceProfileNameMatches(ctx.user.storeId, rows, search);
      const byKey = new Map<string, MaintenanceCustomerAccountKey>();
      for (const row of rows) {
        const key = keyForRepair(row);
        if (
          search &&
          !(key.kind === "profile" && matchingProfiles.has(key.customerProfileId)) &&
          ![
            row.customerName,
            row.customerPhone || "",
            row.deviceModel,
            row.deviceImei || "",
          ].some(value => value.toLocaleLowerCase("ar-IQ").includes(search))
        )
          continue;
        byKey.set(keyIdentity(key), key);
      }
      const keys = [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b));
      const cursor = decodeAccountCursor<{ after: string }>(input.cursor);
      const start = cursor
        ? keys.findIndex(([identity]) => identity === cursor.after) + 1
        : 0;
      if (cursor && start === 0) badRequest("مؤشر مجموعات العملاء غير صالح");
      const page = keys.slice(start, start + input.limit);
      const codes = await serviceProfileCodes(ctx.user.storeId, page.map(([, key]) => key));
      const items = [];
      for (const [, key] of page) {
        const projection = await buildCustomerAccountProjectionFromRows({
          executor: db,
          storeId: ctx.user.storeId,
          customerKey: key,
          storeRows: rows,
          canViewLinkedDebt: permissions.canViewLinkedDebt,
          capabilities: accountCapabilities(
            permissions.canViewLinkedDebt,
            permissions.canSettleReady,
            permissions.canCollectDeliveredCredit
          ),
        });
        items.push(key.kind === "profile" ? { ...projection.summary, profileCode: codes.get(key.customerProfileId) } : projection.summary);
      }
      const last = page.at(-1)?.[0];
      const nextCursor =
        start + page.length < keys.length && last
          ? encodeAccountCursor({ after: last })
          : null;
      return { items, nextCursor, complete: nextCursor === null };
    }),

  get: protectedProcedure
    .use(requirePermission("maintenanceView"))
    .input(maintenanceCustomerAccountGetInputSchema)
    .query(async ({ input, ctx }) => {
      const permissions = await permissionsForRead(ctx);
      const projection = await buildCustomerAccountProjection({
        storeId: ctx.user.storeId,
        customerKey: input.customerKey,
        canViewLinkedDebt: permissions.canViewLinkedDebt,
        capabilities: accountCapabilities(
          permissions.canViewLinkedDebt,
          permissions.canSettleReady,
          permissions.canCollectDeliveredCredit
        ),
      });
      const devices = [...projection.devices].sort((a, b) =>
        a.maintenanceId.localeCompare(b.maintenanceId)
      );
      const cursor = decodeAccountCursor<{ after: string }>(input.deviceCursor);
      const start = cursor
        ? devices.findIndex(device => device.maintenanceId === cursor.after) + 1
        : 0;
      if (cursor && start === 0) badRequest("مؤشر أجهزة العميل غير صالح");
      const page = devices.slice(start, start + input.deviceLimit);
      const nextDeviceCursor =
        start + page.length < devices.length && page.length
          ? encodeAccountCursor({ after: page.at(-1)!.maintenanceId })
          : null;
      const codes = await serviceProfileCodes(ctx.user.storeId, [input.customerKey]);
      return {
        account: {
          ...projection.summary,
          ...(input.customerKey.kind === "profile" ? { profileCode: codes.get(input.customerKey.customerProfileId) } : {}),
          customerNameVariants: projection.customerNameVariants,
          debtAccounts: projection.debtAccounts,
        },
        devices: page,
        nextDeviceCursor,
        devicesComplete: nextDeviceCursor === null,
      };
    }),

  previewSettlement: protectedProcedure
    .use(requirePermission("maintenanceFinancialDelivery"))
    .input(maintenanceCustomerAccountSettlementPreviewInputSchema)
    .mutation(async ({ input, ctx }) => {
      const permissions = await permissionsForRead(ctx);
      const projection = await buildCustomerAccountProjection({
        storeId: ctx.user.storeId,
        customerKey: input.customerKey,
        canViewLinkedDebt: permissions.canViewLinkedDebt,
        capabilities: accountCapabilities(
          permissions.canViewLinkedDebt,
          true,
          permissions.canCollectDeliveredCredit
        ),
      });
      const plan = settlementPlan(projection, input);
      return { plan, previewRevision: previewRevision(projection, plan) };
    }),

  executeSettlement: protectedProcedure
    .use(requirePermission("maintenanceFinancialDelivery"))
    .input(maintenanceCustomerAccountExecuteSettlementInputSchema)
    .mutation(async ({ input, ctx }) => {
      const requestPayload = {
        operation: "settlement" as const,
        previewRevision: input.previewRevision,
        plan: input.plan,
        confirmSelectedRepairWithoutPhone:
          input.confirmSelectedRepairWithoutPhone,
      };
      return db.transaction(
        async tx => {
          await lockStoreFinance(ctx.user.storeId, tx);
          await acquireRequestLock(tx, ctx.user.storeId, input.requestId);
          const existing = await findReceiptForRequest(
            tx,
            ctx.user.storeId,
            input.requestId
          );
          if (existing) {
            ensureExactRetry(
              existing.metadata,
              input.requestId,
              requestPayload
            );
            if (existing.metadata.kind !== "ready_settlement")
              conflict("معرّف الطلب مستخدم لنوع إيصال مختلف");
            return receiptFromMetadata(existing.metadata, true);
          }
          assertNoPhoneConfirmation(
            input.plan.customerKey,
            input.confirmSelectedRepairWithoutPhone
          );
          const canViewLinkedDebt = await userHasPermission(
            ctx.user,
            "debtsView"
          );
          const projection = await lockedProjection(
            tx,
            ctx,
            input.plan.customerKey,
            canViewLinkedDebt,
            input.plan.existingDebtId
          );
          const reconstructedInput: MaintenanceCustomerAccountSettlementPreviewInput =
            input.plan.selectionMode === "selected"
              ? {
                  customerKey: input.plan.customerKey,
                  selectionMode: "selected",
                  maintenanceIds: input.plan.maintenanceIds,
                  paymentMethod: input.plan.paymentMethod,
                  existingDebtId: input.plan.existingDebtId || undefined,
                  confirmSelectedRepairWithoutPhone:
                    input.confirmSelectedRepairWithoutPhone,
                }
              : {
                  customerKey: input.plan.customerKey,
                  selectionMode: "all_remaining",
                  maintenanceIds: [],
                  paymentMethod: input.plan.paymentMethod,
                  existingDebtId: input.plan.existingDebtId || undefined,
                  confirmSelectedRepairWithoutPhone:
                    input.confirmSelectedRepairWithoutPhone,
                };
          const plan = settlementPlan(projection, reconstructedInput);
          if (
            stableJson(plan) !== stableJson(input.plan) ||
            previewRevision(projection, plan) !== input.previewRevision
          )
            conflict("تغيرت بيانات الحساب؛ أعد معاينة التسوية");
          const selectedRows = plan.maintenanceIds
            .map(id => projection.rows.find(row => row.id === id))
            .filter(Boolean) as any[];
          for (const row of selectedRows) assertEligibleReadyRepair(row);
          const date = businessDate();
          await assertAccountingPeriodOpen({
            storeId: ctx.user.storeId,
            effectiveDate: date,
            executor: tx,
          });
          const actor = await resolveOperationalAttribution({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            executor: tx,
          });
          const receiptId = receiptIdForRequest(
            ctx.user.storeId,
            input.requestId
          );
          let cashTransactionId: string | null = null;
          let journalEntryId: string | null = null;
          const debtTransactionIds: string[] = [];
          const actualAllocations = plan.allocations.map(allocation => ({
            ...allocation,
          }));
          if (plan.paymentMethod === "cash") {
            await lockCashSessionBeforeCollection(tx, ctx.user.storeId);
            const cash = await requireCashTransaction({
              storeId: ctx.user.storeId,
              userId: ctx.user.userId,
              transactionType: "maintenance_collection",
              direction: "in",
              amountIQD: plan.totalIqd,
              referenceType: "maintenance_customer_receipt",
              referenceId: receiptId,
              description: `تحصيل صيانة مجمعة — ${projection.summary.displayName}`,
              executor: tx,
            });
            cashTransactionId = cash.id;
          }
          if (plan.paymentMethod === "cash" || plan.paymentMethod === "card") {
            const journal = await addJournalEntry({
              storeId: ctx.user.storeId,
              userId: ctx.user.userId,
              entryType: "maintenance",
              entryDate: date,
              description: `تسليم صيانة مجمعة — ${projection.summary.displayName} — ${plan.totalIqd.toLocaleString()} IQD`,
              debitAmountIQD: plan.totalIqd,
              referenceType: "maintenance_customer_receipt",
              referenceId: receiptId,
              relatedParty: projection.summary.displayName,
              executor: tx,
            });
            journalEntryId = journal.id;
          }
          if (plan.paymentMethod === "credit") {
            let debt = await resolveCreditor(tx, ctx, projection, plan);
            for (const allocation of actualAllocations) {
              const row = selectedRows.find(
                record => record.id === allocation.maintenanceId
              )!;
              const amountMinor = decimalNumberToMinor(
                allocation.amountIqd,
                "مبلغ الصيانة الآجل"
              );
              if (!debt) {
                if (plan.customerKey.kind !== "profile")
                  await assertNewUnassignedRepairDebt(tx, ctx.user.storeId, selectedRows[0]);
                const created = await createReceivableDebtAccountWithIncrease(
                  tx,
                  {
                    storeId: ctx.user.storeId,
                    userId: ctx.user.userId,
                    customerName: row.customerName,
                    customerPhone: row.customerPhone || null,
                    ...(plan.customerKey.kind === "profile"
                      ? { customerProfileId: plan.customerKey.customerProfileId }
                      : {}),
                    description: `صيانة خارجية - ${row.deviceModel} (${row.issueDescription || ""})`,
                    notes: `إيصال حساب عميل ${receiptId}`,
                    amountMinor,
                    transactionDate: date,
                    transactionDescription: `تسليم صيانة خارجية - ${row.deviceModel}`,
                    source: { externalMaintenanceId: row.id },
                  }
                );
                debtTransactionIds.push(created.id);
                const [createdDebt] = await tx
                  .select()
                  .from(schema.debts)
                  .where(
                    and(
                      eq(schema.debts.id, created.debtId),
                      eq(schema.debts.storeId, ctx.user.storeId)
                    )
                  )
                  .limit(1);
                if (!createdDebt)
                  throw new TRPCError({
                    code: "INTERNAL_SERVER_ERROR",
                    message: "تعذر إنشاء حساب الدين",
                  });
                debt = createdDebt;
                allocation.debtId = debt.id;
              } else {
                const increase = await appendDebtIncrease(tx, {
                  storeId: ctx.user.storeId,
                  debt,
                  amountMinor,
                  transactionDate: date,
                  description: `تسليم صيانة خارجية - ${row.deviceModel}`,
                  notes: `إيصال حساب عميل ${receiptId}`,
                  source: { externalMaintenanceId: row.id },
                });
                debtTransactionIds.push(increase.id);
                allocation.debtId = debt.id;
                debt = {
                  ...debt,
                  totalAmount: (
                    Number(debt.totalAmount) + allocation.amountIqd
                  ).toFixed(2),
                  remainingAmount: (
                    Number(debt.remainingAmount) + allocation.amountIqd
                  ).toFixed(2),
                  status: "active",
                };
              }
            }
          }
          for (const allocation of actualAllocations) {
            const row = selectedRows.find(
              record => record.id === allocation.maintenanceId
            )!;
            await tx
              .update(schema.externalMaintenance)
              .set({
                status: "delivered",
                paymentMethod: plan.paymentMethod,
                linkedDebtId:
                  plan.paymentMethod === "credit" ? allocation.debtId : null,
                cashTransactionId,
                journalEntryId,
                deliveredAt: new Date(),
                deliveredBy: ctx.user.name || ctx.user.userId,
                deliveredByUserId: actor.userId,
                deliveredByEmployeeId: actor.employeeId,
              })
              .where(
                and(
                  eq(schema.externalMaintenance.id, row.id),
                  eq(schema.externalMaintenance.storeId, ctx.user.storeId)
                )
              );
            await appendMaintenanceEvent(tx, {
              storeId: ctx.user.storeId,
              maintenanceType: "external",
              maintenanceId: row.id,
              eventType: "delivered",
              fromStatus: "completed",
              toStatus: "delivered",
              metadata: {
                paymentMethod: plan.paymentMethod,
                amount: allocation.amountIqd,
                originalChargeAmount: row.chargeAmount,
                depositApplied: row.chargeAmount - allocation.amountIqd,
                linkedDebtId:
                  plan.paymentMethod === "credit" ? allocation.debtId : null,
                cashTransactionId,
                journalEntryId,
              },
              performedByUserId: actor.userId,
              performedByEmployeeId: actor.employeeId,
            });
          }
          const metadata: MaintenanceCustomerAccountReceiptMetadata = {
            schema: "maintenance_customer_receipt",
            version: 1,
            receiptId,
            requestId: input.requestId,
            kind: "ready_settlement",
            customerKey: plan.customerKey,
            requestPayload,
            requestPayloadHash: requestPayloadHash(
              input.requestId,
              requestPayload
            ),
            projectionRevisionAtWrite: projection.projectionRevision,
            anchorMaintenanceId: actualAllocations
              .map(allocation => allocation.maintenanceId)
              .sort()[0],
            totalIqd: plan.totalIqd,
            paymentMethod: plan.paymentMethod,
            allocations: actualAllocations,
            cashTransactionId,
            journalEntryId,
            debtTransactionIds,
            debtPayments: [],
          };
          await writeReceiptEvent(tx, {
            storeId: ctx.user.storeId,
            receiptId,
            metadata,
            actor,
          });
          return receiptFromMetadata(metadata, false);
        },
        { isolationLevel: "read committed" }
      );
    }),

  previewDebtPayment: protectedProcedure
    .use(requirePermission("maintenanceFinancialDelivery", "debtsManage"))
    .input(maintenanceCustomerAccountDebtPaymentPreviewInputSchema)
    .mutation(async ({ input, ctx }) => {
      await assertDebtDisclosureAndManagement(ctx);
      const projection = await buildCustomerAccountProjection({
        storeId: ctx.user.storeId,
        customerKey: input.customerKey,
        canViewLinkedDebt: true,
        capabilities: accountCapabilities(true, true, true),
      });
      const plan = debtPaymentPlan(projection, input);
      return { plan, previewRevision: previewRevision(projection, plan) };
    }),

  executeDebtPayment: protectedProcedure
    .use(requirePermission("maintenanceFinancialDelivery", "debtsManage"))
    .input(maintenanceCustomerAccountExecuteDebtPaymentInputSchema)
    .mutation(async ({ input, ctx }) => {
      await assertDebtDisclosureAndManagement(ctx);
      const requestPayload = {
        operation: "debt_payment" as const,
        previewRevision: input.previewRevision,
        plan: input.plan,
        confirmSelectedRepairWithoutPhone:
          input.confirmSelectedRepairWithoutPhone,
      };
      return db.transaction(
        async tx => {
          await lockStoreFinance(ctx.user.storeId, tx);
          await acquireRequestLock(tx, ctx.user.storeId, input.requestId);
          const existing = await findReceiptForRequest(
            tx,
            ctx.user.storeId,
            input.requestId
          );
          if (existing) {
            ensureExactRetry(
              existing.metadata,
              input.requestId,
              requestPayload
            );
            if (existing.metadata.kind !== "delivered_credit_collection")
              conflict("معرّف الطلب مستخدم لنوع إيصال مختلف");
            return receiptFromMetadata(existing.metadata, true);
          }
          assertNoPhoneConfirmation(
            input.plan.customerKey,
            input.confirmSelectedRepairWithoutPhone
          );
          const extraDebtIds = [
            ...new Set(
              input.plan.allocations.map(allocation => allocation.debtId)
            ),
          ];
          if (extraDebtIds.length > 1) {
            // lockedProjection accepts one extra source; the entire group accounts are
            // already locked, and foreign/mixed IDs are rejected by plan recreation.
          }
          const projection = await lockedProjection(
            tx,
            ctx,
            input.plan.customerKey,
            true,
            extraDebtIds[0] || null
          );
          const targets =
            input.plan.selectionMode === "selected"
              ? input.plan.allocations.map(allocation =>
                  allocation.target === "repair"
                    ? {
                        target: "repair" as const,
                        maintenanceId: allocation.maintenanceId,
                      }
                    : {
                        target: "debt_account" as const,
                        debtId: allocation.debtId,
                      }
                )
              : [];
          const reconstructedInput: MaintenanceCustomerAccountDebtPaymentPreviewInput =
            {
              customerKey: input.plan.customerKey,
              selectionMode: input.plan.selectionMode,
              paymentMethod: input.plan.paymentMethod,
              confirmSelectedRepairWithoutPhone:
                input.confirmSelectedRepairWithoutPhone,
              targets,
            } as MaintenanceCustomerAccountDebtPaymentPreviewInput;
          const plan = debtPaymentPlan(projection, reconstructedInput);
          if (
            stableJson(plan) !== stableJson(input.plan) ||
            previewRevision(projection, plan) !== input.previewRevision
          )
            conflict("تغيرت بيانات الدين؛ أعد معاينة التحصيل");
          const date = businessDate();
          await assertAccountingPeriodOpen({
            storeId: ctx.user.storeId,
            effectiveDate: date,
            executor: tx,
          });
          const actor = await resolveOperationalAttribution({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            executor: tx,
          });
          const receiptId = receiptIdForRequest(
            ctx.user.storeId,
            input.requestId
          );
          let cashTransactionId: string | null = null;
          if (plan.paymentMethod === "cash") {
            await lockCashSessionBeforeCollection(tx, ctx.user.storeId);
            const cash = await requireCashTransaction({
              storeId: ctx.user.storeId,
              userId: ctx.user.userId,
              transactionType: "debt_collection",
              direction: "in",
              amountIQD: plan.totalIqd,
              referenceType: "maintenance_customer_receipt",
              referenceId: receiptId,
              description: `تحصيل دين صيانة مجمع — ${projection.summary.displayName}`,
              executor: tx,
            });
            cashTransactionId = cash.id;
          }
          const journal = await addJournalEntry({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            entryType: "debt_collection",
            entryDate: date,
            description: `تحصيل دين صيانة مجمع — ${projection.summary.displayName} — ${plan.totalIqd.toLocaleString()} IQD`,
            debitAmountIQD: plan.totalIqd,
            referenceType: "maintenance_customer_receipt",
            referenceId: receiptId,
            relatedParty: projection.summary.displayName,
            executor: tx,
          });
          const byDebt = new Map<string, number>();
          for (const allocation of plan.allocations)
            byDebt.set(
              allocation.debtId,
              (byDebt.get(allocation.debtId) || 0) + allocation.amountIqd
            );
          const debtPayments: Array<{
            debtId: string;
            debtPaymentId: string;
            amountIqd: number;
          }> = [];
          for (const [debtId, amountIqd] of [...byDebt.entries()].sort(
            ([a], [b]) => a.localeCompare(b)
          )) {
            const debt = projection.rawDebts.get(debtId);
            if (
              !debt ||
              debt.direction !== "receivable" ||
              debt.currency !== "IQD"
            )
              conflict("selection_contains_unrelated_debt_account");
            const total = readWholeIqd(debt.totalAmount);
            const paid = readWholeIqd(debt.paidAmount);
            const remaining = readWholeIqd(debt.remainingAmount);
            if (
              total === null ||
              paid === null ||
              remaining === null ||
              amountIqd <= 0 ||
              amountIqd > remaining
            )
              conflict("رصيد الدين تغير ولا يمكن تحصيله بأمان");
            const debtPaymentId = `dpay-${nanoid(10)}`;
            const nextPaid = paid + amountIqd;
            const nextRemaining = remaining - amountIqd;
            await tx
              .insert(schema.debtPayments)
              .values({
                id: debtPaymentId,
                debtId,
                amount: `${amountIqd}.00`,
                paymentDate: date,
                paymentMethod: plan.paymentMethod,
                notes: `إيصال حساب عميل ${receiptId}`,
              });
            // Compare the locked source amounts in the UPDATE itself as a final
            // fence against stale reads or a provider's different isolation mode.
            const changed = await tx
              .update(schema.debts)
              .set({
                paidAmount: `${nextPaid}.00`,
                remainingAmount: `${nextRemaining}.00`,
                status: nextRemaining === 0 ? "paid" : "active",
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(schema.debts.id, debtId),
                  eq(schema.debts.storeId, ctx.user.storeId),
                  eq(schema.debts.totalAmount, `${total}.00`),
                  eq(schema.debts.paidAmount, `${paid}.00`),
                  eq(schema.debts.remainingAmount, `${remaining}.00`)
                )
              );
            const resultHeader = (
              Array.isArray(changed) ? changed[0] : changed
            ) as { affectedRows?: number } | undefined;
            const affectedRows = Number(resultHeader?.affectedRows ?? 0);
            if (affectedRows !== 1)
              conflict("تغير رصيد الدين أثناء التحصيل؛ لم تُحفظ أي حركة جديدة");
            debtPayments.push({ debtId, debtPaymentId, amountIqd });
          }
          const anchors = plan.allocations
            .map(allocation =>
              allocation.target === "repair"
                ? allocation.maintenanceId
                : sourceRepairForDebt(projection, allocation.debtId)
            )
            .filter((value): value is string => Boolean(value))
            .sort();
          if (!anchors.length)
            conflict("لا يوجد مصدر صيانة موثق لإسناد الإيصال");
          const metadata: MaintenanceCustomerAccountReceiptMetadata = {
            schema: "maintenance_customer_receipt",
            version: 1,
            receiptId,
            requestId: input.requestId,
            kind: "delivered_credit_collection",
            customerKey: plan.customerKey,
            requestPayload,
            requestPayloadHash: requestPayloadHash(
              input.requestId,
              requestPayload
            ),
            projectionRevisionAtWrite: projection.projectionRevision,
            anchorMaintenanceId: anchors[0],
            totalIqd: plan.totalIqd,
            paymentMethod: plan.paymentMethod,
            allocations: plan.allocations,
            cashTransactionId,
            journalEntryId: journal.id,
            debtTransactionIds: [],
            debtPayments,
          };
          await writeReceiptEvent(tx, {
            storeId: ctx.user.storeId,
            receiptId,
            metadata,
            actor,
          });
          return receiptFromMetadata(metadata, false);
        },
        { isolationLevel: "read committed" }
      );
    }),

  invoice: protectedProcedure
    .use(requirePermission("maintenanceView"))
    .input(maintenanceCustomerAccountInvoiceInputSchema)
    .query(async ({ input, ctx }) => {
      const permissions = await permissionsForRead(ctx);
      const projection = await buildCustomerAccountProjection({
        storeId: ctx.user.storeId,
        customerKey: input.customerKey,
        canViewLinkedDebt: permissions.canViewLinkedDebt,
        capabilities: accountCapabilities(
          permissions.canViewLinkedDebt,
          permissions.canSettleReady,
          permissions.canCollectDeliveredCredit
        ),
      });
      const selectedIds = invoiceSelection(projection, input.maintenanceIds);
      const selectionHash = sha256(selectedIds);
      const snapshotRevision = sha256({
        projectionRevision: projection.projectionRevision,
        selectedIds,
      });
      if (input.lineCursor && !input.snapshotRevision)
        badRequest("يلزم إصدار اللقطة للصفحة التالية");
      if (input.snapshotRevision && input.snapshotRevision !== snapshotRevision)
        conflict("تغيرت بيانات الحساب أو اختيار الأجهزة؛ أعد بدء كشف الحساب");
      const lines = projection.devices
        .filter(device => selectedIds.includes(device.maintenanceId))
        .map(invoiceLine)
        .sort((a, b) => a.maintenanceId.localeCompare(b.maintenanceId));
      const cursor = decodeAccountCursor<{
        after: string;
        selectionHash: string;
      }>(input.lineCursor);
      if (cursor && cursor.selectionHash !== selectionHash)
        conflict("تغير اختيار أجهزة الكشف أثناء التصفح");
      const start = cursor
        ? lines.findIndex(line => line.maintenanceId === cursor.after) + 1
        : 0;
      if (cursor && start === 0) badRequest("مؤشر سطور الكشف غير صالح");
      const page = lines.slice(start, start + input.lineLimit);
      const nextLineCursor =
        start + page.length < lines.length && page.length
          ? encodeAccountCursor({
              after: page.at(-1)!.maintenanceId,
              selectionHash,
            })
          : null;
      const selectedReview =
        selectedIds.length === projection.devices.length
          ? projection.summary.review
          : {
              required: projection.devices
                .filter(device => selectedIds.includes(device.maintenanceId))
                .some(device => device.review.required),
              reasons: [
                ...new Set(
                  projection.devices
                    .filter(device =>
                      selectedIds.includes(device.maintenanceId)
                    )
                    .flatMap(device => device.review.reasons)
                ),
              ],
            };
      return {
        documentKind: "maintenance_customer_account_statement" as const,
        reference: `mca-${sha256(`${ctx.user.storeId}\0${keyIdentity(input.customerKey)}\0${selectionHash}`).slice(0, 48)}`,
        issuedAt: snapshotIssuedAt(projection),
        customerKey: input.customerKey,
        customerName: projection.summary.displayName,
        customerPhone: projection.summary.displayPhone,
        currency: "IQD" as const,
        lines: page,
        nextLineCursor,
        linesComplete: nextLineCursor === null,
        snapshotRevision,
        totals: selectedInvoiceTotals(projection, selectedIds),
        currentReceipt: findProjectionReceipt(projection, input.receiptId),
        review: selectedReview,
      };
    }),
});
