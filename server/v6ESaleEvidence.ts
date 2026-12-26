import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema as s } from './db';
import { v2Enabled } from './v2Gate';
import { operationFingerprint } from './operationReceipt';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { ledgerPolicyHold } from './v5ledgerPolicy';

export const SALE_BASIS_ACTION='v6E.sale_basis';
export const SALE_VOID_ACTION='v6E.sale_void';
const deny=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
const units=(v:any):bigint=>{const text=String(v).replace(/\.0+$/,'');if(!/^\d{1,30}$/.test(text))deny('دليل البيع يحتاج مبلغاً صحيحاً غير سالب');return BigInt(text);};
export function saleBasisDocument(sale:any,items:any[],journals:any[]){
 if(!sale.id||!sale.storeId||!isCanonicalBusinessDate(sale.saleDate)||!['cash','credit','partial','installment','delivery'].includes(sale.saleType)||!items.length)deny('هوية أصل البيع غير موثقة');
 const total=units(sale.totalPriceDinar),discount=units(sale.discountAmount??0),subtotal=units(sale.subtotalDinar);
 if(subtotal-discount!==total)deny('خصم أصل البيع لا يطابق إجمالي البنود');
 const seen=new Set<string>();let gross=0n,cost=0n;
 const originalItems=items.map(i=>{
  if(!i.id||seen.has(i.id)||i.saleId!==sale.id||i.storeId!==sale.storeId||!Number.isSafeInteger(i.quantity)||i.quantity<=0||i.purchaseCostDinar==null)deny('تكلفة أو كمية أصل البيع غير موثقة');seen.add(i.id);
  const price=units(i.priceDinar),unitCost=units(i.purchaseCostDinar);gross+=price*BigInt(i.quantity);cost+=unitCost*BigInt(i.quantity);
  return {id:i.id,inventoryId:i.inventoryId,quantity:i.quantity,priceDinar:String(price),purchaseCostDinar:String(unitCost)};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 if(gross!==subtotal)deny('إجمالي أصل البيع لا يطابق البنود');
 const original=journals.filter(j=>j.entryType==='sale');
 if(original.length!==1||original[0].entryDate!==sale.saleDate||units(original[0].debitAmountIQD)!==total||units(original[0].creditAmountIQD)!==0n)deny('أصل البيع يحتاج يومية واحدة متطابقة');
 const journalIds=new Set<string>();for(const j of journals){if(!j.id||journalIds.has(j.id))deny('يومية أصل البيع مكررة أو بلا هوية');journalIds.add(j.id);}
 const upfront=journals.filter(j=>j.entryType==='sale_down_payment').map(j=>{
  if(sale.saleType!=='partial'||j.entryDate!==sale.saleDate||units(j.creditAmountIQD)!==0n)deny('دليل مقدم البيع غير متطابق');
  return {id:j.id,amountMinor:String(units(j.debitAmountIQD))};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 if(upfront.reduce((n,j)=>n+BigInt(j.amountMinor),0n)>total)deny('المقدم يتجاوز أصل البيع');
 if(journals.some(j=>j.storeId!==sale.storeId||j.referenceType!=='sale'||j.referenceId!==sale.id))deny('يومية أصل البيع خارج النطاق');
 return {version:1,storeId:sale.storeId,saleId:sale.id,date:sale.saleDate,saleType:sale.saleType,paymentMethod:sale.paymentMethod??'cash',totalMinor:String(total),subtotalMinor:String(subtotal),discountMinor:String(discount),costMinor:String(cost),journalId:original[0].id,upfront,items:originalItems,linkedDebtId:sale.linkedDebtId??null,linkedInstallmentId:sale.linkedInstallmentId??null,linkedDeliveryId:sale.linkedDeliveryId??null,deliveryCompanyId:sale.deliveryCompanyId??null};
}
export function projectSaleBasis(b:any){
 const legs:any[]=[];
 const add=(eventKey:string,amountMinor:string,sourceRowRef:string,journalRef?:string)=>{if(units(amountMinor)>0n)legs.push({eventKey,currency:'IQD',amountMinor,sourceRowRef,...(journalRef?{journalRef}:{})});};
 const destination=b.saleType==='cash'?(b.paymentMethod==='cash'?'cash':'noncash'):b.saleType==='delivery'?'delivery':'receivable';
 add('sale.'+destination,b.totalMinor,b.saleId,b.journalId);
 for(const p of b.upfront)add('sale.upfront.'+(b.paymentMethod==='cash'?'cash':'noncash'),p.amountMinor,p.id,p.id);
 add('sale.cogs',b.costMinor,b.saleId);
 return {date:b.date,kind:'recognition' as const,legs,evidence:{immutableSaleBasis:b}};
}
export async function loadSaleEvidence(tx:any,storeId:string,saleId:string,action=SALE_BASIS_ACTION){
 const rows=await tx.select().from(s.auditLog).where(and(eq(s.auditLog.storeId,storeId),eq(s.auditLog.resource,'sales'),eq(s.auditLog.resourceId,saleId),eq(s.auditLog.action,action))).limit(2);
 if(!rows.length)return null;if(rows.length!==1)deny('دليل البيع مكرر؛ يلزم مراجعة');
 let d:any;try{d=JSON.parse(rows[0].details);}catch{deny('دليل البيع المحفوظ غير صالح');}
 if(d?.version!==1||d.storeId!==storeId||d.saleId!==saleId||d.fingerprint!==operationFingerprint(d.payload))deny('بصمة دليل البيع غير متطابقة');
 return d.payload;
}
export async function captureSaleBasis(tx:any,user:any,saleId:string){
 if(!v2Enabled(user.storeId,'ledger'))return;
 const [sale]=await tx.select().from(s.sales).where(and(eq(s.sales.storeId,user.storeId),eq(s.sales.id,saleId))).limit(1);
 const items=await tx.select().from(s.saleItems).where(and(eq(s.saleItems.storeId,user.storeId),eq(s.saleItems.saleId,saleId)));
 const journals=await tx.select().from(s.journalEntries).where(and(eq(s.journalEntries.storeId,user.storeId),eq(s.journalEntries.referenceType,'sale'),eq(s.journalEntries.referenceId,saleId)));
 const payload=saleBasisDocument(sale,items,journals);
 await appendEvidence(tx,user,saleId,SALE_BASIS_ACTION,payload);
}
async function appendEvidence(tx:any,user:any,saleId:string,action:string,payload:any){
 // Deterministic primary key enforces append-once inside the business transaction.
 const id='v6E-'+operationFingerprint({storeId:user.storeId,saleId,action}).slice(0,48);
 await tx.insert(s.auditLog).values({id,storeId:user.storeId,userId:user.userId,action,resource:'sales',resourceId:saleId,details:JSON.stringify({version:1,storeId:user.storeId,saleId,payload,fingerprint:operationFingerprint(payload)})});
}
export async function captureSaleVoid(tx:any,user:any,sale:any,params:any){
 if(!v2Enabled(user.storeId,'ledger'))return;
 const basis=await loadSaleEvidence(tx,user.storeId,sale.id);
 // Absence is historical uncertainty, never a fabricated opening/cost snapshot.
 if(!basis)return;
 const receipts=sale.linkedDebtId?await tx.select().from(s.debtPayments).where(eq(s.debtPayments.debtId,sale.linkedDebtId)):sale.linkedInstallmentId?await tx.select().from(s.installmentPayments).where(eq(s.installmentPayments.installmentId,sale.linkedInstallmentId)):[];
 const collections=receipts.filter((p:any)=>!String(p.amount).startsWith('-')&&units(p.amount)>0n).map((p:any)=>({id:p.id,method:p.paymentMethod,amount:String(p.amount)})).sort((a:any,b:any)=>a.id.localeCompare(b.id));
 const payload={version:1,storeId:user.storeId,saleId:sale.id,basisFingerprint:operationFingerprint(basis),...params,collections};
 await appendEvidence(tx,user,sale.id,SALE_VOID_ACTION,payload);
}
/** Full reversal is possible only if the actual cancellation reverses precisely
 * the original immutable split and cost. Later collections/returns are held. */
export function assertExactSaleCancellation(sale:any,basis:any,event:any,original:any){
 if(sale.status!=='voided'||!basis||!event)ledgerPolicyHold('sale_cancellation_basis','الإلغاء التاريخي بلا دليل تكلفة وتوزيع غير قابل للتغيير؛ لا تخمين');
 if(basis.version!==1||basis.storeId!==sale.storeId||basis.saleId!==sale.id||!isCanonicalBusinessDate(basis.date)||!['cash','credit','partial','installment','delivery'].includes(basis.saleType)||!Array.isArray(basis.upfront)||!Array.isArray(event.returnIds)||!Array.isArray(event.exchangeIds)||!event.voidId)deny('دليل أصل أو إلغاء البيع غير مكتمل');
 if(event.storeId!==sale.storeId||event.saleId!==sale.id||event.basisFingerprint!==operationFingerprint(basis)||!isCanonicalBusinessDate(event.date)||event.date<basis.date||!event.reason?.trim())deny('هوية أو تاريخ دليل الإلغاء غير متطابق');
 if(event.returnIds.length||event.exchangeIds.length||event.remainingCostMinor!==basis.costMinor||units(event.reversedDinar)!==units(basis.totalMinor))ledgerPolicyHold('sale_cancellation_partial','الإلغاء بعد رد أو استبدال أو تعديل يحتاج عكساً جزئياً مستقلاً مثبتاً؛ لا تعكس الأصل كاملاً');
 if(!Array.isArray(event.collections)||event.collections.length)ledgerPolicyHold('sale_cancellation_collections','القبض أو التخصيص التابع لذمة مشتركة يحتاج توزيعاً مستقلاً؛ لا تعكسه ضمن أصل البيع');
 const upfront:bigint=basis.upfront.reduce((n:bigint,p:any)=>n+units(p.amountMinor),0n);
 const paid:bigint=basis.saleType==='cash'?units(basis.totalMinor):basis.saleType==='partial'?upfront:0n;
 const cash:bigint=basis.paymentMethod==='cash'?paid:0n,noncash:bigint=paid-cash;
 if(units(event.cashRefund)!==cash||units(event.noncashRefund)!==noncash)ledgerPolicyHold('sale_cancellation_payment_split','القبض أو تخصيصات لاحقة لا تطابق توزيع الأصل؛ لا تعكس تحصيلاً أو مصروفاً مرتين');
 if(noncash>0n)ledgerPolicyHold('sale_cancellation_account_refund','رد اليومية غير النقدي وحده لا يثبت حركة بنك أو محفظة؛ يلزم دليل استرداد الحساب الأصلي');
 let snapshot:any;try{snapshot=JSON.parse(original.sourceSnapshot);}catch{deny('لقطة قيد البيع الأصلي غير صالحة');}
 if(original.storeId!==sale.storeId||original.sourceType!=='sale'||original.sourceId!==sale.id||original.effectiveDate!==basis.date||operationFingerprint(snapshot?.evidence?.immutableSaleBasis)!==operationFingerprint(basis))ledgerPolicyHold('sale_cancellation_original_posting','الإلغاء يحتاج قيد ظل أصلياً مثبتاً من لقطة البيع نفسها');
 return {id:event.voidId,storeId:sale.storeId,effectiveDate:event.date,reason:event.reason};
}
