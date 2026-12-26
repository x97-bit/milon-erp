import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { parseUnits, limits, type Currency } from '../shared/operationMoney';
import { isCanonicalBusinessDate } from '../shared/businessDate';

const ref = z.string().trim().min(1).max(64);
export const freightSettlementInput = z.object({
  optIn: z.literal(true), documentId: ref, partyId: ref, amount: z.string().regex(/^\d+(?:\.\d{1,2})?$/).max(30),
  channel: z.enum(['cash', 'bank_transfer']), accountId: ref.optional(),
  effectiveDate: z.string().refine(isCanonicalBusinessDate, 'تاريخ غير صالح'),
  reference: z.string().trim().min(3).max(100), reason: z.string().trim().min(5).max(300),
}).strict();
export type FreightPayment = {
  version: 1; currency: Currency; originalId: string; partyId: string; partyName: string; partyKind: string;
  amountUnits: string; channel: 'cash'|'bank_transfer'; sourceRef: string; reference: string;
  accountId: string|null; cashId: string|null; bankOperationId: string|null; journalId: string;
  settlementDate: string|null; reversesSettlementId?: string;
};
export type PaymentDocument = {id:string;storeId:string;currency:string;kind:string;reversesId?:string|null;effectiveDate:string;sourceRef:string;payload:string};
function fail(message = 'أدلة سداد تكلفة الوصول غير متصالحة'): never {throw new TRPCError({code:'CONFLICT', message});}
export function paymentPayload(d: PaymentDocument): FreightPayment {
  let p: FreightPayment; try {p=JSON.parse(d.payload);} catch {return fail();}
  if (p.version!==1 || p.currency!==d.currency || !p.originalId || !p.partyId || !p.partyName || !['supplier','third-party'].includes(p.partyKind) || !/^\d{1,20}$/.test(p.amountUnits) || BigInt(p.amountUnits)<=0n || !['cash','bank_transfer'].includes(p.channel) || p.reference!==d.sourceRef || !p.sourceRef || !p.journalId || !isCanonicalBusinessDate(d.effectiveDate)) fail();
  if (p.channel==='cash' ? !p.cashId || p.bankOperationId!==null || p.accountId!==null || !p.settlementDate || !isCanonicalBusinessDate(p.settlementDate) : !p.bankOperationId || !p.accountId || p.cashId!==null || p.settlementDate!==null) fail();
  return p;
}
/** Validate all history before computing source-specific payment eligibility. No aggregate supplier balance shortcut. */
export function freightPayments(storeId:string, currency:Currency, documents:PaymentDocument[]) {
  if(new Set(documents.map(d=>d.id)).size!==documents.length || documents.some(d=>d.storeId!==storeId||d.currency!==currency)) fail();
  const ids=new Set<string>(); const records=documents.filter(d=>['settlement','settle-reverse'].includes(d.kind)).map(d=>{
    if(d.storeId!==storeId || d.currency!==currency || ids.has(d.id)) fail(); ids.add(d.id);
    return {document:d,payment:paymentPayload(d)};
  });
  for(const {document:d,payment:p} of records) {
    const original=documents.find(s=>s.id===p.originalId);
    if(!original || original.storeId!==storeId || original.currency!==currency || original.kind!=='post' || d.effectiveDate<original.effectiveDate) return fail();
    let source:any;try{source=JSON.parse(original.payload);}catch{return fail();}
    const party=source.liabilities?.find((s:any)=>s.partyId===p.partyId);
    if(source.sourceRef!==p.sourceRef || !party || party.partyName!==p.partyName || party.partyKind!==p.partyKind || !/^-?\d{1,20}$/.test(party.amountUnits) || BigInt(party.amountUnits)<=0n) fail();
    if(d.kind==='settlement') {if(d.reversesId || p.reversesSettlementId) fail();}
    else {
      const prior=records.find(s=>s.document.id===d.reversesId);
      if(!prior) return fail();
      if(prior.document.kind!=='settlement' || p.reversesSettlementId!==prior.document.id || p.originalId!==prior.payment.originalId || d.effectiveDate<prior.document.effectiveDate || records.filter(s=>s.document.kind==='settle-reverse'&&s.document.reversesId===prior.document.id).length!==1) return fail();
      for(const key of ['partyId','partyName','partyKind','amountUnits','channel','accountId','sourceRef'] as const) if(p[key]!==prior.payment[key]) fail();
    }
  }
  const running=new Map<string,bigint>();
  for(const {document:d,payment:p} of [...records].sort((a,b)=>a.document.effectiveDate.localeCompare(b.document.effectiveDate)||(a.document.kind==='settle-reverse'?1:0)-(b.document.kind==='settle-reverse'?1:0)||a.document.id.localeCompare(b.document.id))) {
    const key=JSON.stringify([p.originalId,p.partyId]),balance=(running.get(key)??0n)+BigInt(p.amountUnits)*(d.kind==='settlement' ? 1n:-1n);
    const source=JSON.parse(documents.find(s=>s.id===p.originalId)!.payload),liability=BigInt(source.liabilities.find((s:any)=>s.partyId===p.partyId).amountUnits);
    if(balance<0n||balance>liability) fail('السداد يتجاوز المطالبة المثبتة أو العكس يسبق السداد');
    if(documents.some(s=>s.kind==='reverse'&&s.reversesId===p.originalId&&s.effectiveDate<d.effectiveDate)&&balance!==0n) fail('مستند التكلفة معكوس وله سداد فعال');
    running.set(key,balance);
  }
  for(const original of documents.filter(d=>d.kind==='reverse')) for(const [key,balance] of running) if(JSON.parse(key)[0]===original.reversesId&&balance!==0n) fail('اعكس السداد قبل عكس تكلفة الوصول');
  return records;
}
export function freightPaymentEligibility(storeId:string, currency:Currency, documents:PaymentDocument[], documentId:string, partyId:string, effectiveDate:string, amount:string) {
  const records=freightPayments(storeId,currency,documents),d=documents.find(d=>d.id===documentId);
  if(!d||d.kind!=='post'||d.storeId!==storeId||d.currency!==currency) return fail('مستند تكلفة الوصول غير موجود في متجرك');
  if(!isCanonicalBusinessDate(effectiveDate)||effectiveDate<d.effectiveDate||documents.some(r=>r.kind==='reverse'&&r.reversesId===d.id)) fail('المستند معكوس أو تاريخ السداد يسبق الأصل');
  const source=JSON.parse(d.payload),party=source.liabilities?.find((p:any)=>p.partyId===partyId);
  if(!party||BigInt(party.amountUnits)<=0n) fail('لا توجد مطالبة موجبة لهذا الطرف؛ الخصم ليس دفعة');
  const own=records.filter(r=>r.payment.originalId===documentId&&r.payment.partyId===partyId);
  if(own.some(r=>r.document.effectiveDate>effectiveDate)) fail('السداد يسبق تسوية لاحقة مثبتة لهذا المصدر');
  const paid=own.reduce((s,r)=>s+BigInt(r.payment.amountUnits)*(r.document.kind==='settlement'?1n:-1n),0n);
  let units:bigint;try{units=parseUnits(amount,currency,currency==='IQD'?limits.int:limits.journalUSD);}catch{return fail('مبلغ السداد أو كسور العملة خارج السعة');}
  if(units<=0n||units>BigInt(party.amountUnits)-paid) fail('السداد يتجاوز المتبقي المثبت لهذا المستند والطرف');
  return {source,party,units,paidUnits:String(paid),outstandingUnits:String(BigInt(party.amountUnits)-paid)};
}
