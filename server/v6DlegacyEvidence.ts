import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema } from './db';
import { rem24AccessoryReconciliations, rem24InventoryLedger } from '../drizzle/rem24inventory';
import { postInventoryLedger } from './rem24inventoryPosting';
import { stockEvents } from '../drizzle/v2stock';
import { ledgerStockEvent } from './rem24inventoryPostingV2';
import { sameStockEvent } from './v2stockReplay';

/** Append a reversal only when no subsequent source has changed the lot. No historical guesses. */
export async function reverseLegacyCount(tx: any, actor: any, input: {postingId: string; businessDate: string; reason: string}) {
  const [original] = await tx.select().from(rem24InventoryLedger).where(and(
    eq(rem24InventoryLedger.storeId, actor.storeId), eq(rem24InventoryLedger.postingId, input.postingId),
  )).limit(1).for('update');
  if (!original || original.eventType !== 'stock_count' || original.sourceType !== 'legacy_accessory' ||
      !original.inventoryIdentity.startsWith('legacy_accessory:') || original.currency !== 'IQD' || original.reversalOf) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'اختر جرداً موثقاً للسجل القديم؛ لا عكس لمصدر تاريخي مجهول'});
  }
  if (input.businessDate < original.businessDate) throw new TRPCError({code:'BAD_REQUEST',message:'تاريخ العكس يسبق الجرد'});
  const [approvedEvent] = await tx.select().from(stockEvents).where(and(
    eq(stockEvents.storeId, actor.storeId), eq(stockEvents.sourceKey, 'ledger:' + original.id),
  )).limit(1);
  if (!approvedEvent || !sameStockEvent(approvedEvent, ledgerStockEvent(original))) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'مصدر الجرد غير مربوط بافتتاح معتمد أو تغير دليله؛ لا تخمّن العكس'});
  }
  const postings = await tx.select().from(rem24InventoryLedger).where(and(
    eq(rem24InventoryLedger.storeId, actor.storeId), eq(rem24InventoryLedger.inventoryIdentity, original.inventoryIdentity),
  ));
  const evidence = JSON.parse(original.snapshot), sequence = evidence.stockSequence;
  if (!Number.isSafeInteger(sequence) || postings.some((p: any) => p.id !== original.id &&
      (p.reversalOf === input.postingId || !Number.isSafeInteger(JSON.parse(p.snapshot).stockSequence) || JSON.parse(p.snapshot).stockSequence >= sequence))) {
    throw new TRPCError({code:'CONFLICT',message:'توجد حركة لاحقة أو تسلسل غير موثق؛ لا تعكس الرصيد الحالي بالتخمين'});
  }
  const id = original.inventoryIdentity.slice(17);
  const [item] = await tx.select().from(schema.accessoriesInventory).where(and(
    eq(schema.accessoriesInventory.storeId, actor.storeId), eq(schema.accessoriesInventory.id, id),
  )).limit(1).for('update');
  if (!item || ['migrated','archived'].includes(item.status) || item.quantity !== original.quantityAfter ||
      item.purchasePriceDinar !== original.unitCostDinar || !evidence.after || item.status !== evidence.after.status ||
      original.signedDelta !== original.quantityAfter - original.quantityBefore || original.ownershipDelta !== original.signedDelta ||
      original.physicalDelta !== original.signedDelta || original.reservationDelta !== 0 ||
      BigInt(original.valuationDeltaDinar) !== BigInt(original.signedDelta) * BigInt(original.unitCostDinar)) {
    throw new TRPCError({code:'CONFLICT',message:'تغيرت هوية أو كلفة أو كمية الجرد؛ يلزم تصحيح مستقل'});
  }
  const status = evidence.status;
  if (!['active','out_of_stock'].includes(status)) throw new TRPCError({code:'PRECONDITION_FAILED',message:'حالة الافتتاح التاريخية غير قابلة للعكس الآمن'});
  const after = {...item, quantity: original.quantityBefore, status, productType:'accessory', totalCostDinar:item.purchasePriceDinar};
  await tx.update(schema.accessoriesInventory).set({quantity: after.quantity, status, updatedAt:new Date()}).where(and(
    eq(schema.accessoriesInventory.storeId, actor.storeId), eq(schema.accessoriesInventory.id, id),
  ));
  const postingId = randomUUID();
  await postInventoryLedger(tx, {actor, item:{...item,productType:'accessory',totalCostDinar:item.purchasePriceDinar}, after,
    identity: original.inventoryIdentity, postingId, eventType:'stock_count_reversal', sourceType:'legacy_accessory',
    sourceDocument:id, quantityBefore:original.quantityAfter, quantityAfter:original.quantityBefore,
    reversalOf:input.postingId, date:input.businessDate, notes:input.reason});
  return {postingId, reversalOf:input.postingId, identity:original.inventoryIdentity, newQuantity:after.quantity,
    financialTreatment:'stock_only_no_cash_or_gl_posting' as const};
}

/** Cross-identity proof, independent of a numerically matching single-identity ledger. */
export async function legacyRepresentation(tx: any, storeId: string, identity: string) {
  const legacy = identity.startsWith('legacy_accessory:'), id = identity.slice(legacy ? 17 : 10);
  const mappings = await tx.select().from(rem24AccessoryReconciliations).where(and(
    eq(rem24AccessoryReconciliations.storeId, storeId),
    eq(legacy ? rem24AccessoryReconciliations.legacyId : rem24AccessoryReconciliations.inventoryId, id),
  ));
  const gaps: any[] = [], counterparts: any[] = [];
  for (const mapping of mappings) {
    const [old] = await tx.select().from(schema.accessoriesInventory).where(and(
      eq(schema.accessoriesInventory.storeId, storeId), eq(schema.accessoriesInventory.id, mapping.legacyId),
    )).limit(1);
    const [target] = await tx.select().from(schema.inventory).where(and(
      eq(schema.inventory.storeId, storeId), eq(schema.inventory.id, mapping.inventoryId),
    )).limit(1);
    if (old && (old.status !== 'migrated' || old.quantity !== 0)) gaps.push({sourceKey:'legacy_link:'+mapping.id,reason:'legacy_units_represented_twice'});
    if (!target) gaps.push({sourceKey:'legacy_link:'+mapping.id,reason:'linked_target_missing_review_required'});
    else if (target.productType !== 'accessory' || target.imei) gaps.push({sourceKey:'legacy_link:'+mapping.id,reason:'linked_target_identity_changed'});
    const targetMappings = await tx.select().from(rem24AccessoryReconciliations).where(and(
      eq(rem24AccessoryReconciliations.storeId, storeId), eq(rem24AccessoryReconciliations.inventoryId, mapping.inventoryId),
    ));
    if (targetMappings.length !== 1) gaps.push({sourceKey:'legacy_link:'+mapping.id,reason:'multiple_legacy_lots_share_target'});
    counterparts.push({id:mapping.id,legacyIdentity:'legacy_accessory:'+mapping.legacyId,inventoryIdentity:'inventory:'+mapping.inventoryId,
      mode:mapping.mode,quantity:mapping.quantity,legacyState:old?'retained_history':'deleted_history_review_required'});
    if (!old) gaps.push({sourceKey:'legacy_link:'+mapping.id,reason:'linked_legacy_history_missing_review_required'});
  }
  return {counterparts,gaps};
}
