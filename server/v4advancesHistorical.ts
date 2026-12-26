import { TRPCError } from '@trpc/server';
import { parseUnits, formatUnits, limits, type Currency } from '../shared/operationMoney';

const fail=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
const units=(value:unknown,currency:Currency)=>{
  if(value===undefined||value===null)return fail('مبلغ دليل الدفعة التاريخية مفقود');
  try{return parseUnits(currency==='IQD'?String(value).replace(/\.0{1,2}$/,''):String(value),currency,currency==='IQD'?limits.int:limits.journalUSD);}
  catch{return fail('مبلغ دليل الدفعة التاريخية غير صالح');}
};
export const historicalReviewKind='payment_review';
export const historicalReviewReversalKind='payment_review_reversal';
export type HistoricalPaymentSource={paymentId:string;paymentDate:string;currency:Currency;amount:string;method:string;reference:string|null;cashTransactionId:string|null;journalEntryId:string|null};
export type HistoricalPaymentReview={version:1;reason:string;source:HistoricalPaymentSource;targets:{purchaseId:string;amount:string;documentReference:string}[]};
/** Snapshot contains real stored source identities; a paper reference is an explicit operator attestation, not fabricated financial proof. */
export function historicalPaymentSource(payment:any):HistoricalPaymentSource {
  if(!payment?.id||!['IQD','USD'].includes(payment.paymentCurrency))return fail('هوية أو عملة الدفعة التاريخية غير صالحة');
  const currency=payment.paymentCurrency as Currency,amount=units(payment.amountOriginal,currency);
  if(amount<=0n)return fail('الدفعة التاريخية غير موجبة');
  return {paymentId:payment.id,paymentDate:payment.paymentDate,currency,amount:formatUnits(amount,currency),method:payment.paymentMethod??'',reference:payment.reference??null,cashTransactionId:payment.cashTransactionId??null,journalEntryId:payment.journalEntryId??null};
}
/** Fail closed: only the original supplier-payment journal/cash can support a review. Nothing is posted here. */
export function verifyHistoricalPaymentEvidence(payment:any,storeId:string,supplierId:string,cash:any[],journals:any[]){
  if(payment.storeId!==storeId||payment.supplierId!==supplierId)return fail('ملكية الدفعة التاريخية لا تطابق المورد والمتجر');
  const source=historicalPaymentSource(payment),currency=source.currency,amount=units(source.amount,currency);
  if(!['cash','bank_transfer'].includes(source.method)||!source.journalEntryId)return fail('دليل الدفعة التاريخية ناقص؛ تبقى معلقة للمراجعة');
  const j=journals[0];
  if(journals.length!==1||!j||j.id!==source.journalEntryId||j.storeId!==storeId||j.referenceType!=='supplier_payment'||j.referenceId!==payment.id||j.entryType!=='supplier_payment'||j.entryDate!==source.paymentDate||units(currency==='IQD'?j.creditAmountIQD:j.creditAmountUSD,currency)!==amount||units(j.debitAmountIQD,'IQD')!==0n||units(j.debitAmountUSD,'USD')!==0n||units(currency==='IQD'?j.creditAmountUSD:j.creditAmountIQD,currency==='IQD'?'USD':'IQD')!==0n)return fail('قيد الدفعة التاريخية لا يطابق أصلها');
  if(source.method==='cash'){
    const c=cash[0];
    if(cash.length!==1||!c||!source.cashTransactionId||c.id!==source.cashTransactionId||c.storeId!==storeId||!c.sessionId||c.referenceType!=='supplier_payment'||c.referenceId!==payment.id||c.transactionType!=='supplier_payment'||c.direction!=='out'||c.currency!==currency||units(currency==='IQD'?c.amountIQD:c.amountUSD,currency)!==amount||units(currency==='IQD'?c.amountUSD:c.amountIQD,currency==='IQD'?'USD':'IQD')!==0n)return fail('حركة قاصة الدفعة التاريخية لا تطابق أصلها');
  }else if(source.cashTransactionId||cash.length)return fail('الدفعة البنكية تحمل نقداً غير مطابق');
  return source;
}
export function readHistoricalReview(event:any):HistoricalPaymentReview {
  let p:any;try{p=JSON.parse(event.reason);}catch{return fail('سجل مراجعة الدفعة التاريخية غير قابل للقراءة');}
  if(p?.version!==1||typeof p.reason!=='string'||p.reason.trim().length<3||!p.source||p.source.paymentId!==event.fundId||p.source.currency!==event.currency||!Array.isArray(p.targets)||!p.targets.length||p.targets.length>50)return fail('سجل مراجعة الدفعة التاريخية غير متطابق');
  const c=p.source.currency as Currency;
  if(!['IQD','USD'].includes(c)||units(p.source.amount,c)!==units(event.amount,c)||p.source.paymentDate>event.effectiveDate)return fail('مبلغ أو تاريخ مراجعة الدفعة التاريخية غير متطابق');
  const ids=new Set<string>();let total=0n;
  for(const t of p.targets){
    if(typeof t.purchaseId!=='string'||!t.purchaseId||ids.has(t.purchaseId)||typeof t.documentReference!=='string'||t.documentReference.trim().length<3)return fail('مرجع فاتورة المراجعة التاريخية مفقود أو مكرر');
    ids.add(t.purchaseId);const n=units(t.amount,c);if(n<=0n)return fail('تخصيص المراجعة التاريخية غير موجب');total+=n;
  }
  if(total!==units(p.source.amount,c))return fail('يلزم مراجعة كامل الدفعة التاريخية؛ لا تخمين للجزء غير المنسوب');
  return p;
}
/** Review attribution is dated independently from the original cash payment. Reversal never deletes its history. */
export function historicalReviewAttributions(history:{events:any[];payments:any[]},asOf:string){
  const reviews=history.events.filter(e=>e.kind===historicalReviewKind&&e.effectiveDate<=asOf),active=new Map<string,{event:any;review:HistoricalPaymentReview}>();
  for(const e of reviews){
    const review=readHistoricalReview(e),reversals=history.events.filter(r=>r.kind===historicalReviewReversalKind&&r.reversalOf===e.id&&r.effectiveDate<=asOf);
    if(reversals.length>1||reversals.some(r=>r.fundId!==e.fundId||r.currency!==e.currency||units(r.amount,e.currency)!==units(e.amount,e.currency)||r.effectiveDate<e.effectiveDate))return fail('عكس مراجعة الدفعة التاريخية غير مطابق');
    if(reversals.length)continue;
    const payment=history.payments.find(p=>p.id===review.source.paymentId);
    if(!payment||JSON.stringify(historicalPaymentSource(payment))!==JSON.stringify(review.source))return fail('تغير مصدر الدفعة التاريخية بعد المراجعة');
    if(active.has(payment.id))return fail('للدفعة التاريخية أكثر من مراجعة نشطة');
    active.set(payment.id,{event:e,review});
  }
  return active;
}
