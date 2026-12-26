import { randomUUID } from 'node:crypto';
import { and, eq, sql, or } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema } from './db';
import { stockWriteOffs } from '../drizzle/v2stock';
import { rem24InventoryLedger } from '../drizzle/rem24inventory';
import { getStockItem } from './v2stockService';
import { postInventoryMovement, stockUnitCost, type StockActor } from './rem24inventoryPosting';
import { assertStockRowChanged } from './rem24inventorySafety';

export const WRITE_OFF_TREATMENT = 'stock_only_pending_accounting_review' as const;
/** One implementation for the legacy inventory and opt-in stock routes; caller owns its transaction. */
export async function writeOffStock(tx:any, actor:StockActor, input:{inventoryId:string;businessDate:string;reason:string;kind:'loss'|'permanent_damage'}) {
  const item=await getStockItem(tx,actor.storeId,'inventory:'+input.inventoryId);
  if (!(item.productType==='phone'||item.imei)||item.quantity!==1||item.status!=='in_stock'||Number(item.reservedQuantity??0)!==0||['needs_maintenance','in_maintenance'].includes(item.itemStatus)||item.saleId) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'الجهاز مباع أو محجوز أو قابل للإصلاح؛ لا يمكن شطبه'});
  }
  const [repair]=await tx.select({id:schema.maintenance.id}).from(schema.maintenance).where(and(eq(schema.maintenance.storeId,actor.storeId),sql`${schema.maintenance.status} NOT IN ('completed','cancelled')`,or(eq(schema.maintenance.inventoryId,item.id),...(item.purchaseId?[eq(schema.maintenance.purchaseId,item.purchaseId)]:[])))).limit(1).for('update');
  if(repair)throw new TRPCError({code:'PRECONDITION_FAILED',message:'أغلق الصيانة النشطة قبل الشطب النهائي'});
  const costDinar=stockUnitCost(item),id=randomUUID();
  const after={...item,status:'written_off',itemStatus:input.kind==='loss'?'lost':'permanently_damaged'};
  assertStockRowChanged(await tx.update(schema.inventory).set({status:after.status,itemStatus:after.itemStatus}).where(and(eq(schema.inventory.storeId,actor.storeId),eq(schema.inventory.id,item.id),eq(schema.inventory.status,'in_stock'),eq(schema.inventory.quantity,1),eq(schema.inventory.reservedQuantity,0))));
  const movementId=await postInventoryMovement(tx,{actor,item,after,movementType:'out',quantityBefore:1,quantityAfter:0,sourceType:'v2_serialized_writeoff',sourceDocument:id,date:input.businessDate,destination:'written_off',notes:input.reason+'; '+WRITE_OFF_TREATMENT});
  // Snapshot the policy and kind durably; no expense, journal, payable or cash writer is invoked.
  await tx.insert(stockWriteOffs).values({id,storeId:actor.storeId,inventoryId:item.id,businessDate:input.businessDate,actorId:actor.userId,reason:input.reason,movementId,snapshot:JSON.stringify({...item,writeOffKind:input.kind,financialTreatment:WRITE_OFF_TREATMENT})});
  return {id,inventoryId:item.id,movementId,costDinar,financialTreatment:WRITE_OFF_TREATMENT};
}

export function stockWriteOffDocument(row:any, storeId:string) {
  if (!row || row.storeId!==storeId) throw new TRPCError({code:'NOT_FOUND',message:'سند الشطب غير موجود في متجرك'});
  let item:any;
  try {item=JSON.parse(row.snapshot);} catch {throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة سند الشطب تالفة'});}
  if (item.id!==row.inventoryId||(item.storeId!==undefined&&item.storeId!==storeId)) throw new TRPCError({code:'PRECONDITION_FAILED',message:'هوية سند الشطب غير متسقة'});
  if(item.financialTreatment!==undefined&&item.financialTreatment!==WRITE_OFF_TREATMENT)throw new TRPCError({code:'PRECONDITION_FAILED',message:'سياسة سند الشطب غير مدعومة'});
  const costDinar=stockUnitCost(item),maintenanceDinar=Number(item.maintenanceCostDinar??0);
  if(!Number.isSafeInteger(maintenanceDinar)||maintenanceDinar<0||maintenanceDinar>costDinar)throw new TRPCError({code:'PRECONDITION_FAILED',message:'رسملة سند الشطب غير متسقة'});
  return {id:row.id,storeId,inventoryId:row.inventoryId,name:item.name,imei:item.imei??null,purchaseId:item.purchaseId??null,businessDate:row.businessDate,actorId:row.actorId,reason:row.reason,kind:item.writeOffKind??'historical_unspecified',quantityRemoved:1,currency:'IQD',costDinar,maintenanceDinar,valuationDeltaDinar:String(-costDinar),movementId:row.movementId,status:row.reversalId?'reversed':'written_off',reversalId:row.reversalId??null,reversalDate:row.reversalDate??null,reversalReason:row.reversalReason??null,financialTreatment:WRITE_OFF_TREATMENT,expenseRecognized:false};
}

/** A document alone is not proof that stock was removed; bind it to both durable posting sources. */
export async function verifiedStockWriteOffDocument(tx:any,row:any,storeId:string) {
  const document=stockWriteOffDocument(row,storeId);
  const [movement]=await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId,storeId),eq(schema.inventoryMovements.id,row.movementId))).limit(1);
  const [ledger]=await tx.select().from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId,storeId),eq(rem24InventoryLedger.postingId,row.movementId))).limit(1);
  if(!movement||!ledger||movement.inventoryItemId!==row.inventoryId||movement.referenceId!==row.id||movement.referenceType!=='v2_serialized_writeoff'||movement.movementType!=='out'||movement.quantity!==1||movement.movementDate!==row.businessDate||
      ledger.inventoryIdentity!=='inventory:'+row.inventoryId||ledger.sourceDocument!==row.id||ledger.sourceType!=='v2_serialized_writeoff'||ledger.businessDate!==row.businessDate||ledger.ownershipDelta!==-1||ledger.physicalDelta!==-1||ledger.reservationDelta!==0||ledger.unitCostDinar!==document.costDinar||ledger.currency!=='IQD'||String(ledger.valuationDeltaDinar)!==document.valuationDeltaDinar) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'سند الشطب لا يطابق حركة ودفتر المخزون؛ راجع الدليل قبل الطباعة أو العكس'});
  }
  let snapshot:any;
  try {snapshot=JSON.parse(ledger.snapshot);} catch {throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة حركة الشطب تالفة'});}
  if(snapshot.inventoryId!==row.inventoryId||(snapshot.imei??null)!==document.imei||(snapshot.purchaseId??null)!==document.purchaseId||Number(snapshot.maintenanceCostDinar??0)!==document.maintenanceDinar||snapshot.notes!==row.reason+'; '+WRITE_OFF_TREATMENT||movement.notes!==snapshot.notes) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'تغير دليل هوية أو رسملة أو سبب سند الشطب'});
  }
  return document;
}
