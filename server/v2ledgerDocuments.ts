import { and, eq, gte, lte, asc } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema as s } from './db';
import { rem24InventoryLedger } from '../drizzle/rem24inventory';
import { decodePurchaseCorrections, PURCHASE_CORRECTION_ACTION } from './purchaseCorrection';
import { ledgerMinorFromDecimal } from './rem24LedgerOff';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { preturnDocuments } from '../drizzle/v2preturn';

const conflict=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
export const documentTypes=['inventory_adjustment','purchase_correction','purchase_return'] as const;
export type DocumentType=typeof documentTypes[number];
const adjustmentEvents=new Set(['adjustment','stock_count','write_off']);
const isAdjustment=(r:any)=>adjustmentEvents.has(r.eventType)||r.eventType==='out'&&['serialized_write_off','v2_serialized_writeoff'].includes(r.sourceType);
/** Do not infer valuation from a mutable inventory row or an unvalued movement. */
export function inventoryDocument(r:any){
 if(r.currency!=='IQD'||!isAdjustment(r)||r.reversalOf)conflict('تسوية المخزون تحتاج حدث قيمة أصلياً موثقاً؛ اعكسه من قيد الظل');
 if(!isCanonicalBusinessDate(r.businessDate))conflict('تاريخ تسوية المخزون غير صالح');
 const delta=ledgerMinorFromDecimal(String(r.valuationDeltaDinar).replace(/\.0+$/,''),'IQD');
 if(delta===0n)conflict('الحركة بلا أثر مالي؛ لا تسجل الحجز أو النقل كمصروف');
 const unitCost=ledgerMinorFromDecimal(String(r.unitCostDinar),'IQD');
 if(unitCost<0n||!Number.isSafeInteger(r.ownershipDelta)||BigInt(r.ownershipDelta)*unitCost!==delta)conflict('قيمة تسوية المخزون لا تطابق التكلفة التاريخية والملكية');
 let snapshot:any;try{snapshot=JSON.parse(r.snapshot);}catch{conflict('لقطة تكلفة تسوية المخزون غير صالحة');}
 if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))conflict('لقطة تكلفة تسوية المخزون غير صالحة');
 return {date:r.businessDate,legs:[{eventKey:'inventory_adjustment.'+(delta>0n?'increase':'decrease'),currency:'IQD' as const,amountMinor:String(delta>0n?delta:-delta),sourceRowRef:r.id}],evidence:{id:r.id,postingId:r.postingId,inventoryIdentity:r.inventoryIdentity,eventType:r.eventType,sourceType:r.sourceType,sourceDocument:r.sourceDocument,ownershipDelta:r.ownershipDelta,unitCostDinar:r.unitCostDinar,valuationDeltaDinar:String(r.valuationDeltaDinar),snapshot}};
}
export function purchaseCorrectionDocument(r:any){
 if(r.action!==PURCHASE_CORRECTION_ACTION||r.resource!=='supplier_purchases')conflict('ليس مستند تصحيح شراء مالي');
 const [d]=decodePurchaseCorrections([r]);if(!d)conflict('التدقيق القديم لا يمثل تصحيحاً مؤرخاً');
 // Supplier correction changes the payable; remaining stock and sold cost differ.
 // Never silently capitalize the entire correction into mutable remaining stock.
 if(d.inventoryPolicy!=='remaining_stock_only'||d.historicalSaleCostRecalculated!==false)conflict('سياسة تكلفة التصحيح غير موثقة');
 const delta=ledgerMinorFromDecimal(String(d.delta),d.currency);if(delta===0n)conflict('التصحيح بلا أثر مالي');
 return {date:d.effectiveDate,legs:[{eventKey:'purchase_correction.'+(delta>0n?'increase':'decrease'),currency:d.currency,amountMinor:String(delta>0n?delta:-delta),sourceRowRef:r.id}],evidence:d};
}
export function purchaseReturnDocument(r:any){
 if(!['posted','reversed'].includes(r.status)||!['IQD','USD'].includes(r.currency)||!isCanonicalBusinessDate(r.effectiveDate)||!r.supplierReference||!r.journalId)conflict('مرتجع الشراء يحتاج مستنداً معتمداً وتسوية موثقة');
 const units=(v:any)=>{const text=String(v).replace(/\.0+$/,'');if(!/^\d{1,30}$/.test(text))conflict('وحدات مرتجع الشراء غير صالحة');return BigInt(text);};
 const total=units(r.supplierUnits),reduce=units(r.reduceUnits),refund=units(r.refundUnits),future=units(r.futureUnits),cost=units(r.inventoryCostIqd);
 let snapshot:any;try{snapshot=JSON.parse(r.snapshotJson);}catch{conflict('لقطة مرتجع الشراء غير صالحة');}
 if(!snapshot.refundSettlement)conflict('توزيع استرداد المرتجع غير موثق؛ لا تستنتج قناة النقد');
 const cash=units(snapshot.refundSettlement.cashUnits),bank=units(snapshot.refundSettlement.bankUnits);
 if(total===0n||reduce+refund+future!==total||cash+bank!==refund||cash>0n&&!r.cashId||bank>0n&&!snapshot.refundSettlement.bank)conflict('تسوية مرتجع الشراء لا تطابق المصدر');
 const legs:any[]=[];for(const [key,n] of [['payable',reduce],['cash',cash],['noncash',bank],['supplier_credit',future]] as const)if(n>0n)legs.push({eventKey:'purchase_return.'+key,currency:r.currency,amountMinor:String(n),sourceRowRef:r.id});
 // Explicit clearing keeps the original supplier currency separate from IQD cost.
 if(cost>0n)legs.push({eventKey:'purchase_return.inventory_cost',currency:'IQD',amountMinor:String(cost),sourceRowRef:r.id});
 return {date:r.effectiveDate,legs,evidence:{id:r.id,purchaseId:r.purchaseId,supplierId:r.supplierId,currency:r.currency,quantity:r.quantity,supplierUnits:String(total),inventoryCostIqd:String(cost),reduceUnits:String(reduce),refundUnits:String(refund),futureUnits:String(future),supplierReference:r.supplierReference,journalId:r.journalId,cashId:r.cashId,snapshot}};
}
export async function ledgerDocument(tx:any,storeId:string,type:DocumentType,id:string){
 const table=type==='inventory_adjustment'?rem24InventoryLedger:type==='purchase_return'?preturnDocuments:s.auditLog;
 const [r]=await tx.select().from(table).where(and(eq(table.storeId,storeId),eq(table.id,id))).limit(1);
 if(!r)throw new TRPCError({code:'NOT_FOUND',message:'المستند غير موجود في المتجر'});
 return type==='inventory_adjustment'?inventoryDocument(r):type==='purchase_return'?purchaseReturnDocument(r):purchaseCorrectionDocument(r);
}
export async function ledgerDocumentList(tx:any,storeId:string,from:string,through:string,type:DocumentType){
 if(type==='purchase_return'){const rows=await tx.select().from(preturnDocuments).where(and(eq(preturnDocuments.storeId,storeId),gte(preturnDocuments.effectiveDate,from),lte(preturnDocuments.effectiveDate,through))).orderBy(asc(preturnDocuments.effectiveDate),asc(preturnDocuments.id)).limit(501);if(rows.length>500)conflict('ضيّق نطاق مرتجعات الشراء؛ لا اقتطاع');return rows.map((r:any)=>({id:r.id,date:r.effectiveDate}));}
 const table=type==='inventory_adjustment'?rem24InventoryLedger:s.auditLog;
 const rows=await tx.select().from(table).where(and(eq(table.storeId,storeId),type==='inventory_adjustment'?and(gte(rem24InventoryLedger.businessDate,from),lte(rem24InventoryLedger.businessDate,through)):and(eq(s.auditLog.resource,'supplier_purchases'),eq(s.auditLog.action,PURCHASE_CORRECTION_ACTION)))).orderBy(asc(table.id)).limit(501);
 if(rows.length>500)conflict('المستندات تحتاج نطاقاً أصغر أو قارئاً مرقماً؛ لا اقتطاع للمصالحة');
 if(type==='purchase_correction')return decodePurchaseCorrections(rows).filter(r=>r.effectiveDate>=from&&r.effectiveDate<=through&&r.delta!==0).map(r=>({id:r.id,date:r.effectiveDate}));
 return rows.filter((r:any)=>isAdjustment(r)&&!r.reversalOf&&String(r.valuationDeltaDinar).replace(/\.0+$/,'')!=='0').map((r:any)=>({id:r.id,date:r.businessDate}));
}
