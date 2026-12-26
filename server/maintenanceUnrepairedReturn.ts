import { postStockWriterMovement } from "./v4stockWriter";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { businessDate } from "../shared/businessDate";
import { readSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

const intMax = 2_147_483_647;
export const returnedMaintenanceParts = z.array(z.object({
  partId: z.string().trim().min(1).max(64),
  quantity: z.number().int().min(1).max(100_000),
  confirmationReference: z.string().trim().min(3).max(255),
}).strict()).max(1000).optional();
type ReturnConfirmation = NonNullable<z.infer<typeof returnedMaintenanceParts>>;
function conflict(message: string): never { throw new TRPCError({ code: "CONFLICT", message }); };

/** Never erase or offset a recognized obligation while releasing physical custody. */
export async function assertRepairHasNoSettlement(tx: any, storeId: string, record: any) {
  if (record.linkedDebtId || record.cashTransactionId || record.journalEntryId || record.deliveredAt || record.paymentMethod) {
    conflict("للصيانة أثر تسليم أو التزام مرتبط؛ راجع تسويته من مساره الأصلي قبل الإلغاء أو رد العهدة");
  }
  const sources = await tx.select({ id: schema.debtTransactions.id }).from(schema.debtTransactions)
    .innerJoin(schema.debts, eq(schema.debtTransactions.debtId, schema.debts.id))
    .where(and(eq(schema.debts.storeId, storeId), eq(schema.debtTransactions.externalMaintenanceId, record.id))).limit(1);
  if (sources.length) conflict("للصيانة مصدر التزام عميل محفوظ؛ لا يجوز إلغاؤه أو تخمين تسويته عند رد الجهاز");
  const events = await tx.select().from(schema.maintenanceEvents).where(and(
    eq(schema.maintenanceEvents.storeId, storeId), eq(schema.maintenanceEvents.maintenanceType, "external"),
    eq(schema.maintenanceEvents.maintenanceId, record.id),
    inArray(schema.maintenanceEvents.eventType, ["delivered", "customer_account_receipt", "technician_obligation", "technician_payment", "technician_payment_reversal"]),
  )).limit(1);
  if (events.length) conflict("للصيانة تسوية أو مستحق موثق؛ يلزم مراجعة مالية مستقلة دون محو التاريخ");
}

export function assertPartDepositsSettled(requests: any[]) {
  for (const request of requests) {
    const deposit = request.depositAmount ?? 0, refund = request.depositRefundAmount ?? 0;
    if (![deposit, refund].every(value => Number.isSafeInteger(value) && value >= 0 && value <= intMax) || refund > deposit) {
      conflict("رصيد وديعة القطعة غير متصالح؛ لا يمكن تخمين التسوية");
    }
    if (deposit !== refund) conflict("يجب رد وديعة القطعة قبل إلغاء الصيانة أو رد الجهاز");
    if (deposit > 0 && (!request.depositJournalEntryId || !request.depositRefundJournalEntryId ||
      !request.depositPaymentMethod || request.depositPaymentMethod !== request.depositRefundPaymentMethod ||
      !["cash", "card", "electronic"].includes(request.depositPaymentMethod) ||
      (request.depositPaymentMethod === "cash" && (!request.depositCashTransactionId || !request.depositRefundCashTransactionId)))) {
      conflict("رد وديعة القطعة غير موثق بالقناة الأصلية وسنداته؛ يلزم مراجعة");
    }
  }
}

export function validateReturnedMaintenanceParts(parts: any[], confirmations: ReturnConfirmation = []) {
  if (new Set(parts.map(part => part.id)).size !== parts.length || new Set(confirmations.map(part => part.partId)).size !== confirmations.length ||
    parts.length !== confirmations.length) conflict("أكد استرجاع كل قطعة مستهلكة فعلياً بمرجع مستقل؛ لا تُعاد قطعة مفقودة أو باقية في الجهاز للمخزون");
  return parts.map(part => {
    const confirmation = confirmations.find(value => value.partId === part.id);
    if (!part.inventoryId || !Number.isSafeInteger(part.quantity) || part.quantity <= 0 || part.quantity > 100_000 ||
      !Number.isSafeInteger(part.costDinar) || part.costDinar < 0 || part.costDinar > intMax ||
      !confirmation || confirmation.quantity !== part.quantity || typeof confirmation.confirmationReference !== "string" ||
      confirmation.confirmationReference.trim().length < 3 || confirmation.confirmationReference.trim().length > 255) {
      conflict("بيانات القطعة المستهلكة أو إثبات استرجاعها غير متطابقة؛ لم يتغير المخزون");
    }
    return { ...part, confirmationReference: confirmation.confirmationReference.trim() };
  }).sort((a, b) => a.inventoryId.localeCompare(b.inventoryId) || a.id.localeCompare(b.id));
}

/** Caller holds finance -> repair locks. Preserve consumed rows and costs as history. */
export async function restoreConfirmedMaintenanceParts(tx: any, ctx: any, record: any, actor: any, parts: any[], confirmations?: ReturnConfirmation) {
  const confirmed = validateReturnedMaintenanceParts(parts, confirmations);
  const inventories = new Map<string, any>();
  for (const part of confirmed) {
    if (inventories.has(part.inventoryId)) continue;
    const [inventory] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!inventory) conflict("قطعة الاستعادة مفقودة من المتجر؛ لم يتغير الإلغاء");
    // New consumption remains spare-part only. A physically confirmed return
    // may restore an accessory consumed by the historical workflow, never a phone.
    if (!["spare_part", "accessory"].includes(inventory.productType) || !["in_stock", "sold"].includes(inventory.status) ||
      !Number.isSafeInteger(inventory.quantity) || inventory.quantity < 0 ||
      !Number.isSafeInteger(inventory.reservedQuantity ?? 0) || (inventory.reservedQuantity ?? 0) < 0 || (inventory.reservedQuantity ?? 0) > inventory.quantity) {
      conflict("مخزون القطعة الأصلي مفقود أو غير صالح للاسترجاع؛ لم تُنشأ قطعة بديلة");
    }
    const quantity = inventory.quantity + confirmed.filter(value => value.inventoryId === inventory.id).reduce((sum, value) => sum + value.quantity, 0);
    if (!Number.isSafeInteger(quantity) || quantity > intMax) conflict("الكمية بعد الاسترجاع تتجاوز حد المخزون");
    inventories.set(inventory.id, { ...inventory, returnedQuantity: quantity, ledgerQuantity: inventory.quantity });
  }
  for (const inventory of inventories.values()) {
    await tx.update(schema.inventory).set({ quantity: inventory.returnedQuantity, status: "in_stock" }).where(and(eq(schema.inventory.id, inventory.id), eq(schema.inventory.storeId, ctx.user.storeId)));
  }
  for (const part of confirmed) {
    const inventory = inventories.get(part.inventoryId);
    await postStockWriterMovement(tx, { actor: ctx.user, item: inventory, quantityBefore: inventory.ledgerQuantity, quantityAfter: inventory.ledgerQuantity + part.quantity, unitCostDinar: part.costDinar, movement: {
      id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: part.inventoryId,
      movementType: "in", quantity: part.quantity, productName: part.partName, productType: inventory.productType,
      imei: inventory.imei || null, source: "external_maintenance", destination: "inventory",
      referenceType: "maintenance_part_return", referenceId: record.id,
      performedBy: ctx.user.name || ctx.user.userId, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId,
      notes: `استرجاع فعلي للقطعة ${part.id} — ${part.confirmationReference}`, movementDate: businessDate(),
    } });
    inventory.ledgerQuantity += part.quantity;
  }
  return confirmed.map(part => ({ partId: part.id, inventoryId: part.inventoryId, quantity: part.quantity, unitCostIqd: part.costDinar, confirmationReference: part.confirmationReference }));
}

export async function assertConsumedPartsReturned(tx: any, storeId: string, id: string, record?: any) {
  const parts = await tx.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, id));
  if (!parts.length) {
    if (record?.completedDate && readSimpleMaintenanceSnapshot(record.workflowTemplateSnapshot)?.pricing.partSource === "inventory") {
      conflict("تاريخ استهلاك القطعة المكتملة مفقود؛ لا يمكن استنتاج استرجاعها من الإلغاء");
    }
    const issued = await tx.select({ id: schema.inventoryMovements.id }).from(schema.inventoryMovements).where(and(
      eq(schema.inventoryMovements.storeId, storeId), eq(schema.inventoryMovements.referenceId, id),
      eq(schema.inventoryMovements.movementType, "out"), eq(schema.inventoryMovements.destination, "external_maintenance"),
    )).limit(1);
    if (issued.length) conflict("حركة صرف سابقة بلا تاريخ قطعة قابل للمطابقة؛ لم تُرد العهدة");
    return;
  }
  const events = await tx.select().from(schema.maintenanceEvents).where(and(
    eq(schema.maintenanceEvents.storeId, storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), eq(schema.maintenanceEvents.maintenanceId, id),
    inArray(schema.maintenanceEvents.eventType, ["cancelled", "simple_cancelled"]),
  ));
  if (events.length !== 1) conflict("إثبات استرجاع القطع عند الإلغاء مفقود أو ملتبس؛ لم تُرد العهدة");
  let metadata: any;
  try { metadata = JSON.parse(events[0].metadata); } catch { conflict("إثبات استرجاع القطع غير صالح؛ لم تُرد العهدة"); }
  if (!Array.isArray(metadata?.returnedParts)) conflict("القطع المستهلكة تحتاج إثبات استرجاع فعلي؛ لا يُستنتج من حالة الإلغاء فقط");
  validateReturnedMaintenanceParts(parts, metadata.returnedParts);
  const movements = await tx.select().from(schema.inventoryMovements).where(and(
    eq(schema.inventoryMovements.storeId, storeId), eq(schema.inventoryMovements.referenceId, id),
    eq(schema.inventoryMovements.referenceType, "maintenance_part_return"), eq(schema.inventoryMovements.movementType, "in"),
  ));
  for (const part of metadata.returnedParts) {
    const original = parts.find((value: {id: string}) => value.id === part.partId);
    const proof = movements.filter((movement: any) => movement.inventoryItemId === original.inventoryId && movement.quantity === original.quantity &&
      movement.source === "external_maintenance" && movement.destination === "inventory" && movement.notes === `استرجاع فعلي للقطعة ${original.id} — ${part.confirmationReference}`);
    if (proof.length !== 1 || part.inventoryId !== original.inventoryId || part.unitCostIqd !== original.costDinar) conflict("حركة استرجاع القطعة لا تطابق تاريخ الاستهلاك؛ لم تُرد العهدة");
  }
}
