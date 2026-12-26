import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'node:crypto';
import { stockOpenings, stockEvents } from '../drizzle/v2stock';
import { v2Enabled } from './v2Gate';
import { stockHash, assertStockEvent, sameStockEvent } from './v2stockReplay';

/** Shared conversion: durable posting and independent reconstruction must use identical evidence. */
export function ledgerStockEvent(ledger: any, movement?: any) {
  let snapshot: any;
  try { snapshot = JSON.parse(ledger.snapshot); }
  catch { throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة دفتر المخزون غير قابلة للقراءة'}); }
  if (ledger.currency !== 'IQD') throw new TRPCError({code:'PRECONDITION_FAILED',message:'عملة تقييم المخزون غير مدعومة؛ لا تخلط العملات'});
  if (movement && (movement.id !== ledger.postingId || movement.storeId !== ledger.storeId ||
      ledger.inventoryIdentity !== 'inventory:'+movement.inventoryItemId || movement.referenceId !== ledger.sourceDocument ||
      movement.referenceType !== ledger.sourceType || movement.movementDate !== ledger.businessDate ||
      !['in','out','stock_count','adjustment'].includes(movement.movementType) ||
      movement.quantity !== (movement.movementType === 'out' ? Math.abs(ledger.signedDelta) : ledger.signedDelta) ||
      (movement.movementType === 'out' && ledger.signedDelta > 0) || (movement.movementType === 'in' && ledger.signedDelta < 0))) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'الحركة المرافقة لا تطابق مصدر وهوية وأثر دفتر المخزون'});
  }
  const maintenanceUnit = Number(snapshot.maintenanceCostDinar ?? 0);
  if (!Number.isSafeInteger(maintenanceUnit) || maintenanceUnit < 0) throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة رسملة الصيانة غير صالحة'});
  const event = {
    identity:ledger.inventoryIdentity, sourceKey:'ledger:'+ledger.id, sourceType:ledger.sourceType,
    sourceDocument:ledger.sourceDocument, businessDate:ledger.businessDate,
    ownedDelta:ledger.ownershipDelta, physicalDelta:ledger.physicalDelta, reservedDelta:ledger.reservationDelta,
    valueDelta:String(ledger.valuationDeltaDinar),
    maintenanceDelta:String(snapshot.maintenanceDeltaDinar ?? BigInt(ledger.ownershipDelta)*BigInt(maintenanceUnit)), reversalOf:ledger.reversalOf ?? null,
    evidence:JSON.stringify({hash:stockHash(ledger),source:ledger,...(movement?{movementHash:stockHash(movement)}:{})}),
  };
  assertStockEvent(event);
  return event;
}

/** Caller retains transaction ownership, store-first lock, period guard and operation receipt. */
export async function mirrorApprovedStockPosting(tx: any, actor: {storeId:string;userId:string}, ledger: any, movement?: any): Promise<void> {
  if (!v2Enabled(actor.storeId,'stock')) return; // No V2 table reads while OFF, including historical stores.
  if (ledger.storeId !== actor.storeId) throw new TRPCError({code:'FORBIDDEN',message:'مصدر المخزون خارج نطاق المتجر'});
  const [opening] = await tx.select().from(stockOpenings).where(and(eq(stockOpenings.storeId,actor.storeId),eq(stockOpenings.identity,ledger.inventoryIdentity))).limit(1);
  if (!opening) return; // Explicit opening approval is never inferred from the current inventory row.
  const baseline = JSON.parse(opening.baseline);
  if (baseline['ledger:'+ledger.id]) return;
  if (ledger.businessDate < opening.businessDate) throw new TRPCError({code:'PRECONDITION_FAILED',message:'الحركة تسبق الافتتاح المعتمد؛ راجع القطع التاريخي'});
  const semanticKey = JSON.parse(ledger.snapshot).sourceEventKey;
  if (semanticKey) {
    const [imported] = await tx.select().from(stockEvents).where(and(eq(stockEvents.storeId,actor.storeId),eq(stockEvents.sourceKey,semanticKey))).limit(1);
    if (imported) throw new TRPCError({code:'PRECONDITION_FAILED',message:'المستند معترف به في الدفتر السابق؛ يلزم انتقال أو عكس معتمد لا اعتراف ثان'});
  }
  const event = ledgerStockEvent(ledger,movement);
  const [prior] = await tx.select().from(stockEvents).where(and(eq(stockEvents.storeId,actor.storeId),eq(stockEvents.sourceKey,event.sourceKey))).limit(1);
  if (prior) {
    if (!sameStockEvent(prior,event)) throw new TRPCError({code:'CONFLICT',message:'تغير مصدر مخزون مرحل؛ يلزم عكس مستقل'});
    return;
  }
  await tx.insert(stockEvents).values({...event,id:randomUUID(),storeId:actor.storeId});
}
