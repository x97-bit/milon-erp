import { postStockWriterMovement } from "./v4stockWriter";
import { normalizeDebtCustomerName, normalizeDebtCustomerPhone } from "../shared/debtAccountIdentity";
import { assertCustomerProfileWritable, assertProfileSnapshotUnchanged } from "./customerSaleIdentity";
import { lockRepairIdentity } from "./maintenanceProfile";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import { createHash } from "node:crypto";
import {
  SIMPLE_MAINTENANCE_INT_MAX,
  createSimpleMaintenanceSnapshot,
  readSimpleMaintenanceSnapshot,
  type SimpleMaintenancePricing,
} from "../shared/simpleMaintenance";
import { businessDate } from "../shared/businessDate";
import { db, schema } from "./db";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { protectedProcedure, router } from "./trpc";
import { sanitizeInput } from "./schemas";
import { operationRequestId, withOperation } from "./operationReceipt";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertNoServiceDeposit, loadServicePaymentEvents, serviceDepositTotal } from "./maintenanceFinancialEvents";
import { assertPartDepositsSettled, assertRepairHasNoSettlement, returnedMaintenanceParts, restoreConfirmedMaintenanceParts } from "./maintenanceUnrepairedReturn";

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const [year, month, day] = value.split("-").map(Number);
    if (year < 1) return false;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return (
      candidate.getUTCFullYear() === year &&
      candidate.getUTCMonth() === month - 1 &&
      candidate.getUTCDate() === day
    );
  }, "تاريخ غير صالح");
const boundedInt = z.number().int().min(0).max(SIMPLE_MAINTENANCE_INT_MAX);
const optionalText = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .optional()
    .transform(value =>
      value?.trim() ? sanitizeInput(value.trim()) : undefined
    );
const nullableText = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .nullable()
    .optional()
    .transform(value =>
      value === null
        ? null
        : value?.trim()
          ? sanitizeInput(value.trim())
          : undefined
    );

const pricingInput = z
  .object({
    partDescription: optionalText(500),
    partSource: z.enum(["none", "manual", "inventory"]).default("none"),
    inventoryId: z.string().trim().min(1).max(64).optional(),
    quantity: z.number().int().min(1).max(1000).default(1),
    partCharge: boundedInt.default(0),
    laborCharge: boundedInt.default(0),
    actualPartCost: boundedInt.nullable().default(null),
    actualLaborCost: boundedInt.default(0),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.partCharge + value.laborCharge > SIMPLE_MAINTENANCE_INT_MAX)
      ctx.addIssue({ code: "custom", message: "إجمالي السعر كبير جداً" });
    if (value.partSource === "inventory" && !value.inventoryId)
      ctx.addIssue({
        code: "custom",
        path: ["inventoryId"],
        message: "قطعة المخزون مطلوبة",
      });
    if (value.partSource !== "inventory" && value.inventoryId)
      ctx.addIssue({
        code: "custom",
        path: ["inventoryId"],
        message: "لا يمكن ربط مخزون بهذا المصدر",
      });
    if (value.partSource !== "inventory" && value.quantity !== 1)
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: "كمية القطعة اليدوية أو عدم وجود قطعة يجب أن تكون واحدة",
      });
    if (
      value.partSource === "none" &&
      (value.partDescription ||
        value.actualPartCost !== null ||
        value.partCharge !== 0)
    )
      ctx.addIssue({
        code: "custom",
        message: "لا توجد بيانات قطعة عند اختيار بدون قطعة",
      });
  });

type PricingInput = z.infer<typeof pricingInput>;

function normalizePricing(value: PricingInput): SimpleMaintenancePricing {
  return {
    ...(value.partDescription
      ? { partDescription: value.partDescription }
      : {}),
    partSource: value.partSource,
    ...(value.inventoryId ? { inventoryId: value.inventoryId } : {}),
    quantity: value.quantity,
    partCharge: value.partCharge,
    laborCharge: value.laborCharge,
    actualPartCost: value.actualPartCost,
    actualLaborCost: value.actualLaborCost,
    chargeAmount: value.partCharge + value.laborCharge,
  };
}

function pricingNeedsPermission(pricing: SimpleMaintenancePricing): boolean {
  return (
    pricing.partCharge !== 0 ||
    pricing.laborCharge !== 0 ||
    pricing.actualPartCost !== null ||
    pricing.actualLaborCost !== 0
  );
}

function pricingScalarCosts(pricing: SimpleMaintenancePricing): {
  partsCost: number | null;
  laborCost: number;
  chargeAmount: number;
} {
  return {
    // actualPartCost is the total for this repair, never a unit amount. A null
    // value remains null in the scalar column so reports cannot invent profit.
    partsCost: pricing.actualPartCost,
    laborCost: pricing.actualLaborCost,
    chargeAmount: pricing.chargeAmount,
  };
}

function operationRecord(record: any, requestId?: string) {
  const result = canonical(record);
  return requestId ? JSON.parse(JSON.stringify(result)) : result;
}

function canonical(record: any) {
  const snapshot = readSimpleMaintenanceSnapshot(
    record.workflowTemplateSnapshot
  );
  if (!snapshot)
    throw new TRPCError({
      code: "CONFLICT",
      message: "هذا السجل ليس صيانة مبسطة",
    });
  return { ...record, simpleMaintenance: snapshot, pricing: snapshot.pricing };
}

function assertSimpleRecord(record: any) {
  if (!readSimpleMaintenanceSnapshot(record?.workflowTemplateSnapshot)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "هذه العملية مخصصة للصيانة المبسطة فقط",
    });
  }
}

async function requireConditionalPermission(
  ctx: any,
  permission: "maintenancePrice" | "maintenanceParts",
  condition: boolean
) {
  if (condition && !(await userHasPermission(ctx.user, permission))) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        permission === "maintenancePrice"
          ? "ليس لديك صلاحية: تسعير الصيانة"
          : "ليس لديك صلاحية: صرف واسترجاع قطع الصيانة",
    });
  }
}

function stableReceivePayload(
  input: any,
  pricing: SimpleMaintenancePricing
): string {
  return JSON.stringify({
    clientRequestId: input.clientRequestId,
    customerProfileId: input.customerProfileId || null,
    customerName: input.customerName,
    customerPhone: input.customerPhone || null,
    deviceModel: input.deviceModel,
    deviceColor: input.deviceColor || null,
    deviceImei: input.deviceImei || null,
    issueDescription: input.issueDescription,
    privacyAcknowledged: input.privacyAcknowledged,
    expectedCompletionDate: input.expectedCompletionDate || null,
    notes: input.notes || null,
    pricing,
  });
}

function stableExistingReceivePayload(
  record: any,
  pricing: SimpleMaintenancePricing,
  clientRequestId: string
): string {
  return JSON.stringify({
    clientRequestId,
    customerProfileId: record.customerProfileId || null,
    customerName: record.customerName,
    customerPhone: record.customerPhone || null,
    deviceModel: record.deviceModel,
    deviceColor: record.deviceColor || null,
    deviceImei: record.deviceImei || null,
    issueDescription: record.issueDescription,
    privacyAcknowledged: record.privacyAcknowledged === true,
    expectedCompletionDate: record.expectedCompletionDate || null,
    notes: record.notes || null,
    pricing,
  });
}

function tenantReceiveId(storeId: string, clientRequestId: string): string {
  // UUIDs are client idempotency keys, not global repair IDs. Keeping the
  // store in this digest makes one UUID retryable only in its tenant domain.
  return createHash("sha256")
    .update(`simple-receive:${storeId}\u0000${clientRequestId}`)
    .digest("hex");
}

async function lockReceiveId(tx: any, storeId: string, id: string) {
  // Reuse the server-owned lock table. The generated 64-character digest fits
  // its primary-key and customer-key columns and is never employee/timeclock
  // data. Locking it before the repair lookup serializes absent-row inserts.
  const customerKey = id;
  const now = new Date();
  await tx
    .insert(schema.maintenanceReceivableLocks)
    .values({
      id,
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
  const [row] = await tx
    .select()
    .from(schema.externalMaintenance)
    .where(
      and(
        eq(schema.externalMaintenance.id, id),
        eq(schema.externalMaintenance.storeId, storeId)
      )
    )
    .limit(1)
    .for("update");
  return row;
}

async function lockSimpleRecord(tx: any, storeId: string, id: string) {
  const [record] = await tx
    .select()
    .from(schema.externalMaintenance)
    .where(
      and(
        eq(schema.externalMaintenance.id, id),
        eq(schema.externalMaintenance.storeId, storeId)
      )
    )
    .limit(1)
    .for("update");
  if (!record)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "سجل الصيانة غير موجود",
    });
  assertSimpleRecord(record);
  assertCustomerProfileWritable(record);
  return record;
}

async function prepareInventoryPart(
  tx: any,
  input: { storeId: string; inventoryId: string; quantity: number }
) {
  const [item] = await tx
    .select()
    .from(schema.inventory)
    .where(
      and(
        eq(schema.inventory.id, input.inventoryId),
        eq(schema.inventory.storeId, input.storeId),
        eq(schema.inventory.status, "in_stock")
      )
    )
    .limit(1)
    .for("update");
  if (!item || item.productType !== "spare_part")
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يمكن استخدام قطع الغيار المتاحة في متجرك فقط للصيانة",
    });
  const quantity = Number(item.quantity);
  const reservedQuantity = Number(item.reservedQuantity || 0);
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 0 ||
    !Number.isSafeInteger(reservedQuantity) ||
    reservedQuantity < 0 ||
    quantity - reservedQuantity < input.quantity
  )
    throw new TRPCError({
      code: "CONFLICT",
      message: "كمية قطعة الغيار المتاحة غير كافية",
    });
  return item;
}

function inventoryUnitCostDinar(item: any): number {
  // Zero is a valid, known IQD cost. A null/missing value must not be silently
  // converted to zero because completion freezes this consumption cost.
  const rawCost =
    item.totalCostDinar !== null && item.totalCostDinar !== undefined
      ? item.totalCostDinar
      : item.purchasePriceDinar;
  if (rawCost === null || rawCost === undefined || rawCost === "")
    throw new TRPCError({
      code: "CONFLICT",
      message: "تكلفة قطعة المخزون غير معروفة",
    });
  const unitCost = Number(rawCost);
  if (
    !Number.isSafeInteger(unitCost) ||
    unitCost < 0 ||
    unitCost > SIMPLE_MAINTENANCE_INT_MAX
  )
    throw new TRPCError({
      code: "CONFLICT",
      message: "تكلفة قطعة المخزون لا يمكن حفظها بأمان",
    });
  return unitCost;
}

const receiveInput = z
  .object({
    clientRequestId: z.string().uuid(),
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    customerName: z.string().trim().min(1).max(255).transform(sanitizeInput),
    customerPhone: optionalText(50),
    deviceModel: z.string().trim().min(1).max(255).transform(sanitizeInput),
    deviceColor: optionalText(100),
    deviceImei: optionalText(50),
    issueDescription: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .transform(sanitizeInput),
    privacyAcknowledged: z.literal(true),
    expectedCompletionDate: dateOnly.optional(),
    notes: optionalText(1000),
    pricing: pricingInput,
  })
  .strict();

const updateInput = z
  .object({
    id: z.string().min(1).max(64),
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    customerName: z.string().trim().min(1).max(255).transform(sanitizeInput),
    customerPhone: optionalText(50),
    deviceModel: z.string().trim().min(1).max(255).transform(sanitizeInput),
    deviceColor: optionalText(100),
    deviceImei: optionalText(50),
    issueDescription: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .transform(sanitizeInput),
    expectedCompletionDate: nullableText(10).pipe(
      dateOnly.nullable().optional()
    ),
    notes: optionalText(1000),
    pricing: pricingInput.optional(),
  })
  .strict();

export const simpleMaintenanceProcedures = {
  simpleReceive: protectedProcedure
    .use(requirePermission("maintenanceReceive"))
    .input(receiveInput)
    .mutation(async ({ input, ctx }) => {
      const pricing = normalizePricing(input.pricing);
      await requireConditionalPermission(
        ctx,
        "maintenancePrice",
        pricingNeedsPermission(pricing)
      );
      await requireConditionalPermission(
        ctx,
        "maintenanceParts",
        pricing.partSource === "inventory"
      );

      const maintenanceId = tenantReceiveId(
        ctx.user.storeId,
        input.clientRequestId
      );
      return db.transaction(async tx => {
        const previous = await lockReceiveId(
          tx,
          ctx.user.storeId,
          maintenanceId
        );
        if (previous) {
          if (
            previous.receivedByUserId !== ctx.user.userId ||
            !readSimpleMaintenanceSnapshot(previous.workflowTemplateSnapshot)
          )
            throw new TRPCError({
              code: "CONFLICT",
              message: "معرّف طلب الاستلام مستخدم بالفعل",
            });
          const originalPricing = readSimpleMaintenanceSnapshot(
            previous.workflowTemplateSnapshot
          )?.pricing;
          // Never re-read a renamed profile on retry. Compare supplied identity
          // with this exact frozen intake, not with today's directory values.
          const sameProfile = input.customerProfileId && input.customerProfileId === previous.customerProfileId;
          const retry = sameProfile && normalizeDebtCustomerName(input.customerName) === normalizeDebtCustomerName(previous.customerName) &&
            (!input.customerPhone || normalizeDebtCustomerPhone(input.customerPhone) === normalizeDebtCustomerPhone(previous.customerPhone))
            ? { ...input, customerName: previous.customerName, customerPhone: previous.customerPhone }
            : input;
          const payload = stableReceivePayload(retry, pricing);
          if (
            !originalPricing ||
            stableExistingReceivePayload(
              previous,
              originalPricing,
              input.clientRequestId
            ) !== payload
          ) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "لا يطابق الطلب المعاد بيانات الاستلام الأصلية",
            });
          }
          return {
            alreadyReceived: true as const,
            record: canonical(previous),
          };
        }
        const identity = await lockRepairIdentity(tx, ctx.user.storeId, input);
        if (pricing.partSource === "inventory") {
          const inventory = await prepareInventoryPart(tx, {
            storeId: ctx.user.storeId,
            inventoryId: pricing.inventoryId!,
            quantity: pricing.quantity,
          });
          inventoryUnitCostDinar(inventory);
        }
        const actor = await resolveOperationalAttribution({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          executor: tx,
        });
        const snapshot = createSimpleMaintenanceSnapshot(pricing);
        const scalars = pricingScalarCosts(pricing);
        await tx.insert(schema.externalMaintenance).values({
          id: maintenanceId,
          storeId: ctx.user.storeId,
          ...identity,
          deviceModel: input.deviceModel,
          deviceColor: input.deviceColor || null,
          deviceImei: input.deviceImei || null,
          issueDescription: input.issueDescription,
          privacyAcknowledged: true,
          privacyAcknowledgedAt: new Date(),
          receivedDate: businessDate(),
          expectedCompletionDate: input.expectedCompletionDate || null,
          notes: input.notes || null,
          workflowTemplateSnapshot: JSON.stringify(snapshot),
          partsCost: scalars.partsCost,
          laborCost: scalars.laborCost,
          chargeAmount: scalars.chargeAmount,
          status: "received",
          receivedByUserId: actor.userId,
          receivedByEmployeeId: actor.employeeId,
        });
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId,
          maintenanceType: "external",
          maintenanceId,
          eventType: "simple_received",
          toStatus: "received",
          metadata: {
            customerProfileId: identity.customerProfileId,
            flow: snapshot.flow,
            seriesId: snapshot.seriesId,
            version: snapshot.version,
            pricing,
            costRecorded: snapshot.costRecorded,
          },
          performedByUserId: actor.userId,
          performedByEmployeeId: actor.employeeId,
        });
        const record = {
          id: maintenanceId,
          storeId: ctx.user.storeId,
          ...identity,
          deviceModel: input.deviceModel,
          deviceColor: input.deviceColor || null,
          deviceImei: input.deviceImei || null,
          issueDescription: input.issueDescription,
          privacyAcknowledged: true,
          expectedCompletionDate: input.expectedCompletionDate || null,
          notes: input.notes || null,
          workflowTemplateSnapshot: JSON.stringify(snapshot),
          partsCost: scalars.partsCost,
          laborCost: scalars.laborCost,
          chargeAmount: scalars.chargeAmount,
          status: "received",
        };
        return { alreadyReceived: false as const, record: canonical(record) };
      });
    }),

  simpleUpdate: protectedProcedure
    .use(requirePermission("maintenanceDiagnose"))
    .input(updateInput)
    .mutation(async ({ input, ctx }) => {
      const nextPricing = input.pricing
        ? normalizePricing(input.pricing)
        : null;
      // Supplying pricing is a pricing operation even when the caller tries to
      // set every amount to zero; otherwise a diagnose-only user could erase a
      // quoted amount without the maintenancePrice permission.
      await requireConditionalPermission(
        ctx,
        "maintenancePrice",
        Boolean(nextPricing)
      );
      return db.transaction(async tx => {
        await lockStoreFinance(ctx.user.storeId, tx);
        const record = await lockSimpleRecord(tx, ctx.user.storeId, input.id);
        if (!["received", "in_progress"].includes(record.status))
          throw new TRPCError({
            code: "CONFLICT",
            message: "لا يمكن تعديل الصيانة بعد الإكمال أو الإلغاء",
          });
        const serviceDeposits = serviceDepositTotal(await loadServicePaymentEvents(tx, ctx.user.storeId, input.id));
        if (nextPricing && nextPricing.chargeAmount < serviceDeposits) throw new TRPCError({ code: "CONFLICT", message: "السعر الجديد أقل من العربون؛ رد الفرق أولاً" });
        if (serviceDeposits > 0 && ((input.customerProfileId && input.customerProfileId !== record.customerProfileId) || input.customerName !== record.customerName || (input.customerPhone || null) !== (record.customerPhone || null))) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تغيير هوية عميل له عربون موثق" });
        const assigning = !record.customerProfileId && !!input.customerProfileId;
        if (assigning && (record.linkedDebtId || record.cashTransactionId || record.journalEntryId)) {
          throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تغيير هوية صيانة لها أثر مالي" });
        }
        if (assigning && !(await userHasPermission(ctx.user, "maintenanceReceive"))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "ربط الزبون يتطلب صلاحية استلام الصيانة" });
        }
        if (!assigning) assertProfileSnapshotUnchanged(record, input);
        const identity = record.customerProfileId
          ? { customerProfileId: record.customerProfileId, customerName: record.customerName, customerPhone: record.customerPhone }
          : await lockRepairIdentity(tx, ctx.user.storeId, input);
        const oldSnapshot = readSimpleMaintenanceSnapshot(
          record.workflowTemplateSnapshot
        )!;
        // Any pricing change to or from a frozen inventory link alters the
        // maintenance-parts scope, so diagnose-only users cannot unlink it.
        await requireConditionalPermission(
          ctx,
          "maintenanceParts",
          Boolean(nextPricing) &&
            (nextPricing!.partSource === "inventory" ||
              oldSnapshot.pricing.partSource === "inventory")
        );
        if (nextPricing?.partSource === "inventory") {
          const inventory = await prepareInventoryPart(tx, {
            storeId: ctx.user.storeId,
            inventoryId: nextPricing.inventoryId!,
            quantity: nextPricing.quantity,
          });
          inventoryUnitCostDinar(inventory);
        }
        const snapshot = nextPricing
          ? createSimpleMaintenanceSnapshot(nextPricing)
          : oldSnapshot;
        const scalars = pricingScalarCosts(snapshot.pricing);
        const actor = await resolveOperationalAttribution({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          executor: tx,
        });
        await tx
          .update(schema.externalMaintenance)
          .set({
            ...identity,
            deviceModel: input.deviceModel,
            deviceColor: input.deviceColor || null,
            deviceImei: input.deviceImei || null,
            issueDescription: input.issueDescription,
            expectedCompletionDate:
              input.expectedCompletionDate === undefined
                ? record.expectedCompletionDate
                : input.expectedCompletionDate,
            notes: input.notes || null,
            workflowTemplateSnapshot: JSON.stringify(snapshot),
            partsCost: scalars.partsCost,
            laborCost: scalars.laborCost,
            chargeAmount: scalars.chargeAmount,
          })
          .where(
            and(
              eq(schema.externalMaintenance.id, record.id),
              eq(schema.externalMaintenance.storeId, ctx.user.storeId)
            )
          );
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId,
          maintenanceType: "external",
          maintenanceId: record.id,
          eventType: "simple_updated",
          fromStatus: record.status,
          toStatus: record.status,
          metadata: {
            ...(assigning ? { customerProfileId: identity.customerProfileId } : {}),
            pricingUpdated: Boolean(nextPricing),
            pricing: snapshot.pricing,
          },
          performedByUserId: actor.userId,
          performedByEmployeeId: actor.employeeId,
        });
        return {
          record: canonical({
            ...record,
            ...identity,
            deviceModel: input.deviceModel,
            deviceColor: input.deviceColor || null,
            deviceImei: input.deviceImei || null,
            issueDescription: input.issueDescription,
            expectedCompletionDate:
              input.expectedCompletionDate === undefined
                ? record.expectedCompletionDate
                : input.expectedCompletionDate,
            notes: input.notes || null,
            workflowTemplateSnapshot: JSON.stringify(snapshot),
            ...scalars,
          }),
        };
      });
    }),

  simpleStart: protectedProcedure
    .use(requirePermission("maintenanceDiagnose"))
    .input(z.object({ id: z.string().min(1).max(64) }).strict())
    .mutation(async ({ input, ctx }) =>
      db.transaction(async tx => {
        const record = await lockSimpleRecord(tx, ctx.user.storeId, input.id);
        if (record.status === "in_progress")
          return { alreadyStarted: true as const, record: canonical(record) };
        if (record.status !== "received")
          throw new TRPCError({
            code: "CONFLICT",
            message: "يمكن بدء الصيانة من حالة الاستلام فقط",
          });
        const actor = await resolveOperationalAttribution({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          executor: tx,
        });
        const startedAt = new Date();
        await tx
          .update(schema.externalMaintenance)
          .set({
            status: "in_progress",
            startedAt,
            startedByUserId: actor.userId,
            startedByEmployeeId: actor.employeeId,
          })
          .where(
            and(
              eq(schema.externalMaintenance.id, record.id),
              eq(schema.externalMaintenance.storeId, ctx.user.storeId)
            )
          );
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId,
          maintenanceType: "external",
          maintenanceId: record.id,
          eventType: "simple_started",
          fromStatus: "received",
          toStatus: "in_progress",
          performedByUserId: actor.userId,
          performedByEmployeeId: actor.employeeId,
        });
        return {
          alreadyStarted: false as const,
          record: canonical({ ...record, status: "in_progress", startedAt }),
        };
      })
    ),

  simpleComplete: protectedProcedure
    .use(requirePermission("maintenanceComplete"))
    .input(z.object({ requestId: operationRequestId.optional(), id: z.string().min(1).max(64) }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async tx => withOperation(tx, ctx.user, "externalMaintenance.simpleComplete", input, async () => {
        await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
        const record = await lockSimpleRecord(tx, ctx.user.storeId, input.id);
        let snapshot = readSimpleMaintenanceSnapshot(
          record.workflowTemplateSnapshot
        )!;
        // Completing a repair posts the frozen financial fields, including a
        // deliberately zero-priced repair, so it always requires price access.
        await requireConditionalPermission(ctx, "maintenancePrice", true);
        await requireConditionalPermission(
          ctx,
          "maintenanceParts",
          snapshot.pricing.partSource === "inventory"
        );
        if (record.status === "completed")
          return { alreadyCompleted: true as const, record: operationRecord(record, input.requestId) };
        if (record.status !== "in_progress")
          throw new TRPCError({
            code: "CONFLICT",
            message: "يمكن إكمال الصيانة من حالة قيد العمل فقط",
          });
        const actor = await resolveOperationalAttribution({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          executor: tx,
        });
        let partsCost = pricingScalarCosts(snapshot.pricing).partsCost;
        if (snapshot.pricing.partSource === "inventory") {
          const inventory = await prepareInventoryPart(tx, {
            storeId: ctx.user.storeId,
            inventoryId: snapshot.pricing.inventoryId!,
            quantity: snapshot.pricing.quantity,
          });
          const unitCost = inventoryUnitCostDinar(inventory);
          const consumedCost = unitCost * snapshot.pricing.quantity;
          if (
            !Number.isSafeInteger(consumedCost) ||
            consumedCost > SIMPLE_MAINTENANCE_INT_MAX
          ) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "تكلفة قطعة المخزون لا يمكن حفظها بأمان",
            });
          }
          partsCost = consumedCost;
          // Inventory cost is authoritative only at locked consumption time. The
          // frozen snapshot stores this repair's consumed total and authoritative
          // part name, not a client-provided name or a unit cost.
          snapshot = createSimpleMaintenanceSnapshot({
            ...snapshot.pricing,
            partDescription: inventory.name,
            actualPartCost: consumedCost,
          });
          const existingParts = await tx
            .select()
            .from(schema.externalMaintenanceParts)
            .where(
              eq(
                schema.externalMaintenanceParts.externalMaintenanceId,
                record.id
              )
            )
            .for("update");
          if (existingParts.length > 0)
            throw new TRPCError({
              code: "CONFLICT",
              message: "تم استهلاك قطعة لهذه الصيانة مسبقاً",
            });
          const remaining =
            Number(inventory.quantity || 0) - snapshot.pricing.quantity;
          await tx
            .insert(schema.externalMaintenanceParts)
            .values({
              id: nanoid(),
              externalMaintenanceId: record.id,
              inventoryId: inventory.id,
              partName: inventory.name,
              quantity: snapshot.pricing.quantity,
              costDinar: unitCost,
            });
          await tx
            .update(schema.inventory)
            .set({
              quantity: remaining,
              status: remaining <= 0 ? "sold" : "in_stock",
            })
            .where(
              and(
                eq(schema.inventory.id, inventory.id),
                eq(schema.inventory.storeId, ctx.user.storeId)
              )
            );
          await postStockWriterMovement(tx, { actor: ctx.user, item: inventory, quantityBefore: Number(inventory.quantity), quantityAfter: remaining, movement: {
              id: nanoid(),
              storeId: ctx.user.storeId,
              inventoryItemId: inventory.id,
              movementType: "out",
              quantity: snapshot.pricing.quantity,
              productName: inventory.name,
              productType: inventory.productType,
              imei: inventory.imei || null,
              source: "inventory",
              destination: "external_maintenance",
              referenceType: "external_maintenance",
              referenceId: record.id,
              performedBy: ctx.user.name || ctx.user.userId,
              performedByUserId: actor.userId,
              performedByEmployeeId: actor.employeeId,
              notes: `قطعة مستخدمة في صيانة مبسطة: ${record.deviceModel}`,
              movementDate: businessDate(),
            } });
        }
        const completedAt = new Date();
        const laborMinutes = record.startedAt
          ? Math.max(
              0,
              Math.floor(
                (completedAt.getTime() - new Date(record.startedAt).getTime()) /
                  60_000
              )
            )
          : 0;
        await tx
          .update(schema.externalMaintenance)
          .set({
            status: "completed",
            completedDate: businessDate(),
            workflowTemplateSnapshot: JSON.stringify(snapshot),
            partsCost,
            laborCost: snapshot.pricing.actualLaborCost,
            chargeAmount: snapshot.pricing.chargeAmount,
            completedByUserId: actor.userId,
            completedByEmployeeId: actor.employeeId,
            laborMinutes,
          })
          .where(
            and(
              eq(schema.externalMaintenance.id, record.id),
              eq(schema.externalMaintenance.storeId, ctx.user.storeId)
            )
          );
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId,
          maintenanceType: "external",
          maintenanceId: record.id,
          eventType: "simple_completed",
          fromStatus: "in_progress",
          toStatus: "completed",
          metadata: {
            pricing: snapshot.pricing,
            partsCost,
            laborCost: snapshot.pricing.actualLaborCost,
            costRecorded: snapshot.costRecorded,
          },
          performedByUserId: actor.userId,
          performedByEmployeeId: actor.employeeId,
        });
        return {
          alreadyCompleted: false as const,
          record: operationRecord({
            ...record,
            status: "completed",
            completedDate: businessDate(),
            workflowTemplateSnapshot: JSON.stringify(snapshot),
            partsCost,
            laborCost: snapshot.pricing.actualLaborCost,
            chargeAmount: snapshot.pricing.chargeAmount,
            laborMinutes,
          }, input.requestId),
        };
      }));
    }),

  simpleCancel: protectedProcedure
    .use(requirePermission("maintenanceCancel"))
    .input(
      z
        .object({
          requestId: operationRequestId.optional(),
          id: z.string().min(1).max(64),
          reason: z.string().trim().min(3).max(500).transform(sanitizeInput),
          returnedParts: returnedMaintenanceParts,
        })
        .strict()
    )
    .mutation(async ({ input, ctx }) =>
      db.transaction(async tx => withOperation(tx, ctx.user, "externalMaintenance.simpleCancel", input, async () => {
        await lockStoreFinance(ctx.user.storeId, tx);
        const record = await lockSimpleRecord(tx, ctx.user.storeId, input.id);
        if (record.status === "cancelled")
          return { alreadyCancelled: true as const, record: operationRecord(record, input.requestId) };
        if (record.status === "delivered")
          throw new TRPCError({
            code: "CONFLICT",
            message: "لا يمكن إلغاء صيانة تم تسليمها",
          });
        await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
        if (record.completedDate) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: record.completedDate, executor: tx });
        await assertNoServiceDeposit(tx, ctx.user.storeId, input.id);
        await assertRepairHasNoSettlement(tx, ctx.user.storeId, record);
        const requests = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, record.id)));
        assertPartDepositsSettled(requests);
        const snapshot = readSimpleMaintenanceSnapshot(
          record.workflowTemplateSnapshot
        )!;
        const actor = await resolveOperationalAttribution({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          executor: tx,
        });
        const parts = await tx.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, record.id)).for("update");
        await requireConditionalPermission(ctx, "maintenanceParts", parts.length > 0);
        if (record.status === "completed" && snapshot.pricing.partSource === "inventory" &&
          (parts.length !== 1 || parts[0].inventoryId !== snapshot.pricing.inventoryId || parts[0].quantity !== snapshot.pricing.quantity)) {
          throw new TRPCError({ code: "CONFLICT", message: "تاريخ استهلاك القطعة لا يطابق الصيانة؛ لم يُلغَ الطلب" });
        }
        const returnedParts = await restoreConfirmedMaintenanceParts(tx, ctx, record, actor, parts, input.returnedParts);
        await tx
          .update(schema.externalMaintenance)
          .set({
            status: "cancelled",
            cancellationReason: input.reason,
            cancelledAt: new Date(),
            cancelledByUserId: actor.userId,
            cancelledByEmployeeId: actor.employeeId,
          })
          .where(
            and(
              eq(schema.externalMaintenance.id, record.id),
              eq(schema.externalMaintenance.storeId, ctx.user.storeId)
            )
          );
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId,
          maintenanceType: "external",
          maintenanceId: record.id,
          eventType: "simple_cancelled",
          fromStatus: record.status,
          toStatus: "cancelled",
          reason: input.reason,
          metadata: { returnedParts, repairRevenueIqd: 0, diagnosticFeeIqd: 0 },
          performedByUserId: actor.userId,
          performedByEmployeeId: actor.employeeId,
        });
        return {
          alreadyCancelled: false as const,
          record: operationRecord({
            ...record,
            status: "cancelled",
            cancellationReason: input.reason,
          }, input.requestId),
        };
      }))
    ),
};

export const simpleMaintenanceRouter = router(simpleMaintenanceProcedures);
