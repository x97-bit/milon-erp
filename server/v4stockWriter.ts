import { TRPCError } from '@trpc/server';
import { postInventoryLedger, postStockMovementRow, stockUnitCost, type StockActor } from './rem24inventoryPosting';

/** The business writer owns authorization, locking and its transaction. Never starts or commits one here. */
export async function postStockWriterMovement(tx: any, args: {
  actor: StockActor; item: any; movement: any; quantityBefore: number; quantityAfter: number;
  ownershipDelta?: number; physicalDelta?: number; reservationDelta?: number;
  unitCostDinar?: number; valuationDeltaDinar?: number; maintenanceDeltaDinar?: number;
  reversalOf?: string; after?: any;
}): Promise<string> {
  const { actor, item, movement } = args;
  if (!item || item.historicalOnly || movement.storeId !== actor.storeId || (item.storeId !== undefined && item.storeId !== actor.storeId) ||
      movement.inventoryItemId !== item.id || !movement.id || !movement.referenceId || !movement.referenceType) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'مصدر حركة المخزون لا يطابق هوية المتجر والمستند' });
  }
  const delta = args.quantityAfter - args.quantityBefore;
  const expected = movement.movementType === 'out' ? Math.abs(delta) : delta;
  if (!['in','out','stock_count','adjustment'].includes(movement.movementType) || !Number.isSafeInteger(expected) || movement.quantity !== expected ||
      (movement.movementType === 'out' && delta > 0) || (movement.movementType === 'in' && delta < 0)) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'الحركة لا تطابق أثر الكاتب على الرصيد' });
  }
  // Keep attribution, notes, dates and legacy positive out convention byte-for-byte.
  const replay = await postStockMovementRow(tx, actor, movement);
  await postInventoryLedger(tx, {
    actor, item, postingId: movement.id, eventType: movement.movementType,
    quantityBefore: args.quantityBefore, quantityAfter: args.quantityAfter,
    sourceType: movement.referenceType, sourceDocument: movement.referenceId, date: movement.movementDate,
    ownershipDelta: args.ownershipDelta, physicalDelta: args.physicalDelta, reservationDelta: args.reservationDelta,
    unitCostDinar: args.unitCostDinar ?? stockUnitCost(item), valuationDeltaDinar: args.valuationDeltaDinar,
    maintenanceDeltaDinar: args.maintenanceDeltaDinar, reversalOf: args.reversalOf, notes: movement.notes,
    idempotent: replay, after: args.after,
  });
  return movement.id;
}

/** For serialized repairs, a transfer changes physical custody, never ownership or acquisition cost. */
export function stockRepairTransfer(item: any) {
  return item.productType === 'phone' || item.imei
    ? { ownershipDelta: 0, valuationDeltaDinar: 0, maintenanceDeltaDinar: 0 }
    : {};
}
