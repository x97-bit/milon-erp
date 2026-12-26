import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema } from './db';
import { stockLinks } from '../drizzle/v2stock';
import { rem24AccessoryReconciliations } from '../drizzle/rem24inventory';
import { v2Enabled } from './v2Gate';
import { bookCost } from './v2stockReplay';
import { postInventoryMovement, postInventoryLedger } from './rem24inventoryPosting';

/** Both active entrypoints use the caller-owned store-first transaction and receipt. */
export async function linkLegacyStock(tx: any, actor: any, input: {
  legacyId: string; mode: 'move_to_unified' | 'already_in_unified'; targetInventoryId?: string;
  expectedQuantity: number; businessDate: string; reason: string;
}) {
  const enabled = v2Enabled(actor.storeId, 'stock');
  const [prior] = await tx.select().from(rem24AccessoryReconciliations).where(and(
    eq(rem24AccessoryReconciliations.storeId, actor.storeId), eq(rem24AccessoryReconciliations.legacyId, input.legacyId),
  )).limit(1);
  const links = enabled ? await tx.select().from(stockLinks).where(eq(stockLinks.storeId, actor.storeId)) : [];
  if (prior || links.some((l: any) => l.legacyId === input.legacyId)) {
    throw new TRPCError({code: 'CONFLICT', message: 'الهوية مسواة مسبقاً؛ لا تكرر الكمية'});
  }
  const [legacy] = await tx.select().from(schema.accessoriesInventory).where(and(
    eq(schema.accessoriesInventory.storeId, actor.storeId), eq(schema.accessoriesInventory.id, input.legacyId),
  )).limit(1).for('update');
  if (!legacy) throw new TRPCError({code: 'NOT_FOUND', message: 'السجل غير موجود في متجرك'});
  if (['migrated', 'archived'].includes(legacy.status)) throw new TRPCError({code: 'PRECONDITION_FAILED', message: 'السجل محفوظ للتاريخ؛ لا تنقله ثانية'});
  if (legacy.quantity !== input.expectedQuantity) throw new TRPCError({code: 'CONFLICT', message: 'تغير الرصيد؛ راجع الجرد أولاً'});
  const item = {...legacy, productType: 'accessory', totalCostDinar: legacy.purchasePriceDinar};
  const inventoryId = input.mode === 'move_to_unified' ? randomUUID() : input.targetInventoryId!;
  if (input.mode === 'already_in_unified') {
    const [target] = await tx.select().from(schema.inventory).where(and(
      eq(schema.inventory.storeId, actor.storeId), eq(schema.inventory.id, inventoryId),
    )).limit(1).for('update');
    // A legacy lot must not consume the same physical counterpart twice, including old-route links.
    const [occupied] = await tx.select().from(rem24AccessoryReconciliations).where(and(
      eq(rem24AccessoryReconciliations.storeId, actor.storeId), eq(rem24AccessoryReconciliations.inventoryId, inventoryId),
    )).limit(1);
    if (occupied || links.some((l: any) => l.inventoryId === inventoryId)) {
      throw new TRPCError({code: 'CONFLICT', message: 'الهوية الموحدة مرتبطة بلوت قديم آخر؛ لا تسقط وحداته ثانية'});
    }
    if (!target || target.productType !== 'accessory' || target.imei || target.saleId || target.purchaseId ||
        target.status !== 'in_stock' || ![null, undefined, 'ready', 'new'].includes(target.itemStatus) ||
        target.quantity !== legacy.quantity || Number(target.reservedQuantity || 0) !== 0 ||
        bookCost(target) !== bookCost(item) || Number(target.maintenanceCostDinar || 0) !== 0) {
      throw new TRPCError({code: 'PRECONDITION_FAILED', message: 'لا تتطابق هوية مستقلة والكمية والكلفة؛ لا تدمج بالاسم أو تسقط تاريخ شراء أو حجز'});
    }
  } else {
    const target = {id: inventoryId, storeId: actor.storeId, userId: actor.userId, productType: 'accessory',
      name: legacy.name, model: legacy.model, color: legacy.color, quantity: legacy.quantity,
      minQuantity: legacy.minQuantity, purchaseCurrency: 'IQD', purchasePricePerUnit: String(legacy.purchasePriceDinar),
      purchasePriceDinar: legacy.purchasePriceDinar, totalCostDinar: legacy.purchasePriceDinar,
      salePriceDinar: legacy.salePriceDinar, barcode: legacy.barcode, sku: legacy.sku,
      status: 'in_stock', itemStatus: 'ready', notes: `Legacy ${legacy.id}: ${input.reason}`};
    await tx.insert(schema.inventory).values(target);
    await postInventoryMovement(tx, {actor, item: target, after: target, movementType: 'in', quantityBefore: 0,
      quantityAfter: legacy.quantity, sourceType: 'legacy_reconciliation', sourceDocument: legacy.id,
      date: input.businessDate, notes: input.reason});
  }
  const id = randomUUID(), snapshot = JSON.stringify(legacy);
  if (Buffer.byteLength(snapshot) > 60000) throw new TRPCError({code: 'PRECONDITION_FAILED', message: 'لقطة التسوية أكبر من الحد الآمن'});
  if (enabled) await tx.insert(stockLinks).values({id, storeId: actor.storeId, legacyId: legacy.id, inventoryId,
    mode: input.mode, businessDate: input.businessDate, actorId: actor.userId, reason: input.reason, snapshot});
  await tx.insert(rem24AccessoryReconciliations).values({id, storeId: actor.storeId, legacyId: legacy.id, inventoryId,
    mode: input.mode, quantity: legacy.quantity, actorId: actor.userId, reason: input.reason, snapshot});
  await tx.update(schema.accessoriesInventory).set({quantity: 0, status: 'migrated'}).where(and(
    eq(schema.accessoriesInventory.storeId, actor.storeId), eq(schema.accessoriesInventory.id, legacy.id),
  ));
  await postInventoryLedger(tx, {actor, item, after: {...item, quantity: 0, status: 'migrated'},
    identity: 'legacy_accessory:' + legacy.id, postingId: id, eventType: 'legacy_reconciliation',
    quantityBefore: legacy.quantity, quantityAfter: 0, sourceType: 'legacy_reconciliation', sourceDocument: inventoryId,
    date: input.businessDate, notes: `${input.mode}: ${input.reason}`});
  return {id, inventoryId, mode: input.mode, quantity: legacy.quantity,
    createdQuantity: input.mode === 'move_to_unified' ? legacy.quantity : 0, financialTreatment: 'stock_only_no_cash_or_gl_posting' as const};
}
