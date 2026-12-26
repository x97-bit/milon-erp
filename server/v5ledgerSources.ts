import { and, eq, gte, lte, lt } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema as s } from './db';
import { v2PartyAdvances, v2PartySettlements, v2PartyLegs } from '../drizzle/v2party';
import { advancesAllocations, advancesEvents } from '../drizzle/v2advances';
import { bankOperations } from '../drizzle/v2bank';
import { ledgerEntries, ledgerLines } from '../drizzle/v2ledger';
import { sourceUnits } from './v4ledgerSources';
import { isCanonicalBusinessDate, businessDate, businessDayStartUtc, businessDayEndUtcExclusive } from '../shared/businessDate';
import { returnPostings } from '../drizzle/rem24return';
import { operationFingerprint } from './operationReceipt';
import { ledgerPolicyHold } from './v5ledgerPolicy';
import { loadSaleEvidence, SALE_VOID_ACTION, assertExactSaleCancellation } from './v6ESaleEvidence';
import { reconcileLedgerSavedSource as reconcileSavedSource, verifySavedLedgerOriginal } from './v2ledgerReconciliation';
export { ledgerPolicyHold, isLedgerPolicyHold } from './v5ledgerPolicy';

export const v5SourceTypes=['party_settlement','operational_reversal','sale_cancellation','return_reversal','inventory_capitalization','bank_operation'] as const;
export type V5SourceType=typeof v5SourceTypes[number];
/** Orphan allocation children stay visible for review, rather than silently disappearing. */
export async function canonicalPartyAlias(tx:any,storeId:string,paymentId:string,date:string,sourceType:string){
 const evidence=await tx.select({leg:v2PartyLegs,event:v2PartySettlements}).from(v2PartyLegs).innerJoin(v2PartySettlements,and(eq(v2PartyLegs.settlementId,v2PartySettlements.id),eq(v2PartyLegs.storeId,v2PartySettlements.storeId))).where(and(eq(v2PartyLegs.storeId,storeId),eq(v2PartyLegs.paymentId,paymentId),eq(v2PartyLegs.sourceType,sourceType))).limit(2);
 if(!evidence.length&&sourceType==='supplier'){
  const supplier=await tx.select({leg:advancesAllocations,event:advancesEvents}).from(advancesAllocations).innerJoin(advancesEvents,and(eq(advancesAllocations.eventId,advancesEvents.id),eq(advancesAllocations.storeId,advancesEvents.storeId))).where(and(eq(advancesAllocations.storeId,storeId),eq(advancesAllocations.paymentId,paymentId))).limit(2);
  return supplier.length===1&&supplier[0].event.effectiveDate===date&&supplier[0].event.kind==='allocation'&&!supplier[0].event.reversalOf;
 }
 return evidence.length===1&&evidence[0].event.effectiveDate===date&&['advance_allocation','setoff','allocation_reversal'].includes(evidence[0].event.kind);
}
const deny=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
const currency=(value:any):'IQD'|'USD'=>{if(value!=='IQD'&&value!=='USD')deny('عملة المصدر غير مدعومة');return value;};
const dated=(value:string)=>{if(!isCanonicalBusinessDate(value))deny('تاريخ المصدر غير موثق');return value;};
const metadata=(text:any)=>{try{const value=JSON.parse(text??'{}');if(!value||typeof value!=='object'||Array.isArray(value))deny('بيان المصدر غير صالح');return value;}catch{deny('بيان المصدر غير صالح');}};
export type PartyProof={leg:any;payment:any;parent:any};
/** Restored receipts belong to the dated return reversal, not a second collection. */
export async function canonicalReturnReceipt(tx:any,storeId:string,payment:any,type:'debt_payment'|'installment_payment'){
 const candidates=await tx.select().from(returnPostings).where(and(eq(returnPostings.storeId,storeId),eq(returnPostings.reversalDate,payment.date??payment.paymentDate))).limit(501);
 if(candidates.length>500)deny('ضيّق نطاق عكس المرتجعات؛ لا اقتطاع للمصالحة');
 let matches=0;
 for(const row of candidates){
  if(!row.reversalId)continue;const p=metadata(row.postingJson),r=metadata(row.resultJson);
  if(!Array.isArray(r.restoredPaymentIds)||!r.restoredPaymentIds.includes(payment.id))continue;
  const index=r.restoredPaymentIds.indexOf(payment.id),old=p.payments?.[index],parentKey=type==='debt_payment'?'debtId':'installmentId';
  if(r.id!==row.reversalId||r.returnId!==row.returnId||r.status!=='reversed'||p.version!==1||(type==='installment_payment')!==(p.saleType==='installment')||new Set(r.restoredPaymentIds).size!==r.restoredPaymentIds.length||r.restoredPaymentIds.length!==p.payments?.length||!old||!String(old.amount).startsWith('-')||p.before?.account?.currency!=='IQD'||payment[parentKey]!==p.before.account.id||payment.paymentMethod!==(old.paymentMethod??'cash')||sourceUnits(payment.amount,'IQD')!==sourceUnits(String(old.amount).slice(1),'IQD'))deny('إيصال عكس المرتجع لا يطابق أصله');
  matches++;
 }
 if(matches>1)deny('إيصال عكس مرتجع مكرر');return matches===1;
}
/** Original immutable children prove an allocation; current remaining balances are deliberately unused. */
export function partySettlementDocument(event:any,proofs:PartyProof[],advance?:any){
 const c=currency(event.currency),amount=sourceUnits(event.amount,c),date=dated(event.effectiveDate);
 if(!event.id||!event.partyId||!event.reason?.trim()||event.reversalOf||!['advance_allocation','setoff'].includes(event.kind)||amount===0n||!proofs.length||proofs.length>50||event.voucherId)deny('التسوية تحتاج مستنداً أصلياً معتمداً بلا نقد جديد');
 const controls=new Map<string,string>();const seen=new Set<string>();let receivable=0n,payable=0n;
 const legIds=new Set<string>(),paymentIds=new Set<string>();
 for(const {leg:l,payment:p,parent} of proofs){
  const key=JSON.stringify([l.sourceType,l.sourceId,l.currency]);
  if(!l.id||!l.paymentId||seen.has(key)||l.settlementId!==event.id||l.currency!==c||!['receivable','payable'].includes(l.side)||!p||p.id!==l.paymentId||!parent||p.cashTransactionId||p.journalEntryId)deny('تفاصيل التسوية مكررة أو خارج هوية الأصل');seen.add(key);
  if(legIds.has(l.id)||paymentIds.has(l.paymentId)||parent.id!==l.sourceId)deny('هوية تفصيل أو إيصال التسوية مكررة أو غير مطابقة');legIds.add(l.id);paymentIds.add(l.paymentId);
  if(event.storeId&&(l.storeId!==event.storeId||parent.storeId!==event.storeId))deny('تفاصيل التسوية خارج المتجر');
  const n=sourceUnits(l.amount,c);if(n===0n)deny('مبلغ تفصيل التسوية غير موجب');
  let control:string;
  if(l.sourceType==='technician_internal'||l.sourceType==='technician_external'){
   const m=metadata(p.metadata),type=l.sourceType==='technician_internal'?'internal':'external';
   if(c!=='IQD'||l.side!=='payable'||p.maintenanceId!==l.sourceId||p.maintenanceType!==type||p.eventType!=='technician_payment'||m.settlementId!==event.id||m.effectiveDate!==date||m.paymentMethod!=='party_allocation'||m.cashEffect!=='0'||m.cashTransactionId||m.journalEntryId||m.sourceCostRecognized!==true||sourceUnits(m.amountIqd,c)!==n)deny('دليل تسوية الفني لا يطابق المصدر');control='technician_payable';
  }else{
   const m=metadata(p.notes);
   if(m.version!==2||m.kind!=='party_allocation'||m.settlementId!==event.id||m.cashEffect!=='0')deny('دليل التسوية النقدي الصفر غير متطابق');
   if(l.sourceType==='debt'||l.sourceType==='installment'){
    if(parent.id!==l.sourceId||parent.currency!==c||p[l.sourceType==='debt'?'debtId':'installmentId']!==parent.id||p.paymentDate!==date||p.paymentMethod!=='party_allocation'||sourceUnits(p.amount,c)!==n||l.side!==(l.sourceType==='debt'?parent.direction:'receivable'))deny('دفعة الذمة لا تطابق تفاصيل التسوية');control=l.side==='receivable'?'receivable':'party_payable';
   }else if(l.sourceType==='supplier'){
    if(l.side!=='payable'||parent.id!==l.sourceId||p.supplierId!==parent.id||p.paymentCurrency!==c||p.paymentMethod!=='party_allocation'||p.paymentDate!==date||p.reference!==event.id||sourceUnits(p.amountOriginal,c)!==n)deny('دفعة المورد لا تطابق تفاصيل التسوية');control='payable';
   }else if(l.sourceType==='delivery'){
    const signedText=String(c==='IQD'?p.amountDinar:p.amountUSD),negative=signedText.startsWith('-'),signed=(negative?-1n:1n)*sourceUnits(negative?signedText.slice(1):signedText,c);
    if(parent.id!==l.sourceId||p.deliveryCompanyId!==parent.id||p.transactionType!=='settlement'||p.transactionDate!==date||p.reference!==event.id||signed!==(l.side==='receivable'?n:-n))deny('حركة الناقل لا تطابق تفاصيل التسوية');control='delivery';
   }else ledgerPolicyHold('party_source','نوع مطالبة الطرف يحتاج عقداً محاسبياً مستقلاً');
  }
  controls.set(l.id,control!);if(l.side==='receivable')receivable+=n;else payable+=n;
 }
 const legs:any[]=[];
 if(event.kind==='advance_allocation'){
  if(!advance||event.advanceId!==advance.id||advance.partyId!==event.partyId||advance.currency!==c||advance.effectiveDate>date||!['in','out'].includes(advance.direction)||amount>sourceUnits(advance.amount,c)||receivable+payable!==amount||proofs.some(({leg:l})=>l.sourceType==='supplier'||l.side!==(advance.direction==='in'?'receivable':'payable')))deny('توزيع المقدم لا يطابق أصل الطرف والعملة والاتجاه');
  if(!isCanonicalBusinessDate(advance.effectiveDate)||event.storeId&&advance.storeId!==event.storeId)deny('أصل المقدم خارج المتجر أو تاريخه غير صالح');
  for(const {leg:l} of proofs)legs.push({eventKey:'party_allocation.'+(advance.direction==='in'?'customer_':'provider_')+controls.get(l.id),currency:c,amountMinor:String(sourceUnits(l.amount,c)),sourceRowRef:l.paymentId});
 }else{
  if(event.advanceId||proofs.length!==2||receivable!==amount||payable!==amount)deny('المقاصة تحتاج مطالبتين مستقلتين متقابلتين بالمبلغ نفسه');
  const r=proofs.find(({leg:l})=>l.side==='receivable')!,p=proofs.find(({leg:l})=>l.side==='payable')!;
  const debit=controls.get(p.leg.id)!,credit=controls.get(r.leg.id)!;
  if(debit===credit)ledgerPolicyHold('same_control_offset','المقاصة داخل حساب تحكم واحد تحتاج حسابي أستاذ مستقلين');
  legs.push({eventKey:'party_offset.'+debit+'_'+credit,currency:c,amountMinor:String(amount),sourceRowRef:event.id});
 }
 return {date,kind:'settlement' as const,legs,evidence:{id:event.id,partyId:event.partyId,kind:event.kind,currency:c,amount:String(event.amount),effectiveDate:date,reason:event.reason,advanceId:event.advanceId??null,advance:advance?{id:advance.id,partyId:advance.partyId,direction:advance.direction,currency:advance.currency,amount:String(advance.amount),effectiveDate:advance.effectiveDate}:null,details:proofs.map(({leg:l,payment:p})=>({id:l.id,sourceType:l.sourceType,sourceId:l.sourceId,side:l.side,amount:String(l.amount),paymentId:p.id,control:controls.get(l.id)})).sort((a,b)=>a.id.localeCompare(b.id))}};
}
/** Reverse saved exact lines, not today's mappings. Independent checks run before persistence. */
export function exactReversal(event:any,original:any,lines:any[],amounts?:Record<string,string>){
 if(!original||original.kind==='reversal'||original.reversalOf||!original.id||!original.storeId||!event?.id||event.id===original.id||!lines.length||lines.length>200||!isCanonicalBusinessDate(original.effectiveDate)||lines.some(l=>!l||l.storeId!==original.storeId||l.reversesLineId))deny('العكس يحتاج قيد ظل أصلياً كاملاً');
 const date=dated(event.effectiveDate??event.reversalDate);if(date<original.effectiveDate||!event.reason?.trim())deny('العكس لا يسبق الأصل ويحتاج سبب اعتماد');
 if(event.storeId&&(original.storeId!==event.storeId||lines.some(l=>l.storeId!==event.storeId)))deny('العكس خارج نطاق المتجر');
 const ids=new Set<string>();const totals=new Map<string,{debit:bigint;credit:bigint}>();
 for(const l of lines){currency(l.currency);if(!l.id||ids.has(l.id)||l.entryId!==original.id||!l.accountId||!l.sourceRowRef||!/^\d{1,30}$/.test(String(l.debitMinor))||!/^\d{1,30}$/.test(String(l.creditMinor)))deny('سطور أصل العكس غير صالحة');ids.add(l.id);const d=BigInt(l.debitMinor),c=BigInt(l.creditMinor);if((d>0n)===(c>0n))deny('سطر العكس يحتاج اتجاهاً واحداً موجباً');const t=totals.get(l.currency)??{debit:0n,credit:0n};t.debit+=d;t.credit+=c;totals.set(l.currency,t);}
 if([...totals.values()].some(t=>t.debit!==t.credit))deny('أصل العكس غير متوازن لكل عملة');
 if(amounts){for(const c of ['IQD','USD'])if((totals.get(c)?.debit??0n)!==BigInt(amounts[c]??'0'))ledgerPolicyHold('partial_reversal','مبلغ العكس التشغيلي لا يثبت عكس جميع سطور الأصل');}
 const snapshot=metadata(original.sourceSnapshot);
 return {date,kind:'settlement' as const,legs:[],evidence:{id:event.id,originalEntryId:original.id,originalSourceType:original.sourceType,originalSourceId:original.sourceId,reason:event.reason,originalSnapshot:snapshot},reversal:{entryId:original.id,lines:lines.map(l=>({...l,debitMinor:l.creditMinor,creditMinor:l.debitMinor,reversesLineId:l.id}))}};
}
export async function v5FinancialSource(tx:any,storeId:string,type:V5SourceType,id:string){
 const rows=(table:any,extra?:any)=>tx.select().from(table).where(and(eq(table.storeId,storeId),extra));
 const one=async(table:any,key=id)=>{if(typeof key!=='string'||!key.trim())deny('مرجع المصدر الأصلي مفقود');const found=await rows(table,eq(table.id,key)).limit(2);if(!found.length)throw new TRPCError({code:'NOT_FOUND',message:'المصدر غير موجود في المتجر'});if(found.length!==1)deny('المصدر الأصلي مكرر');return found[0];};
 const reverse=async(event:any,sourceType:string,sourceId:string,amounts?:Record<string,string>)=>{if(!sourceType||!sourceId)deny('مرجع أصل العكس مفقود');const originals=await rows(ledgerEntries,and(eq(ledgerEntries.sourceType,sourceType),eq(ledgerEntries.sourceId,sourceId)));if(originals.length!==1)deny('العكس يحتاج ترحيلاً أصلياً واحداً قبل إسقاطه');const original=originals[0],lines=await rows(ledgerLines,eq(ledgerLines.entryId,original.id));if(verifySavedLedgerOriginal(original,lines)!=='MATCH')deny('أصل العكس لا يطابق مصدره وبصمته وسطوره المحفوظة');return exactReversal(event,original,lines,amounts);};
 if(type==='return_reversal'){
  const posting=await one(returnPostings),record=await one(s.returns,posting.returnId),p=metadata(posting.postingJson),r=metadata(posting.resultJson);
  if(record.status!=='reversed'||!posting.reversalId||r.id!==posting.reversalId||r.returnId!==record.id||r.status!=='reversed'||p.version!==1||p.quantity!==record.quantity||sourceUnits(p.amount,'IQD')!==sourceUnits(record.refundAmountDinar,'IQD')||dated(posting.reversalDate)<record.returnDate||!posting.reversalReason?.trim())deny('عكس المرتجع يحتاج مستند أصل ونتيجة مؤرخة متطابقين');
  const originals=await rows(ledgerEntries,and(eq(ledgerEntries.sourceType,'return'),eq(ledgerEntries.sourceId,record.id)));
  if(originals.length!==1)deny('عكس المرتجع يحتاج قيد ظل أصلياً واحداً');const original=originals[0],lines=await rows(ledgerLines,eq(ledgerLines.entryId,original.id)),saved=metadata(original.sourceSnapshot);
  if(saved.date!==record.returnDate||saved.evidence?.saleId!==record.saleId||saved.evidence?.saleItemId!==record.saleItemId||saved.evidence?.quantity!==record.quantity||sourceUnits(saved.evidence?.refundAmountDinar,'IQD')!==sourceUnits(p.amount,'IQD')||reconcileSavedSource(saved,original,lines).status!=='MATCH')deny('سطور المرتجع الأصلي لا تطابق المصدر المحفوظ');
  if(saved.legs.some((l:any)=>l.eventKey==='return.noncash'))ledgerPolicyHold('return_reversal_account_refund','رد المرتجع الإلكتروني يحتاج حركة استرداد مثبتة للحساب الأصلي؛ لا تكفي يوميته');
  if(!Array.isArray(p.payments)||!Array.isArray(r.restoredPaymentIds)||p.payments.length!==r.restoredPaymentIds.length||new Set(r.restoredPaymentIds).size!==r.restoredPaymentIds.length)deny('إيصالات عكس المرتجع غير مكتملة');
  if(p.before?.account){
   const before=sourceUnits(p.before.account.paidAmount,'IQD'),after=sourceUnits(p.after?.account?.paidAmount,'IQD'),released=p.payments.reduce((n:bigint,payment:any)=>{if(!String(payment.amount).startsWith('-'))deny('دفعة رد المرتجع غير موثقة');return n+sourceUnits(String(payment.amount).slice(1),'IQD');},0n);
   if(before<after||before-after!==released||p.before.account.id!==p.after?.account?.id)deny('إيصالات عكس المرتجع لا تثبت رد القبض الأصلي');
  }else if(p.payments.length)deny('دفعات المرتجع بلا ذمة أصلية');
  if(p.payments.length){const installment=p.saleType==='installment',parent=await one(installment?s.installments:s.debts,p.before?.account?.id);if(parent.currency!=='IQD'||p.before.account.currency!=='IQD')deny('عملة أصل المرتجع غير مطابقة');for(const paymentId of r.restoredPaymentIds){const child=installment?s.installmentPayments:s.debtPayments;const [payment]=await tx.select().from(child).where(and(eq(child.id,paymentId),eq(installment?s.installmentPayments.installmentId:s.debtPayments.debtId,parent.id))).limit(1);if(!payment||!await canonicalReturnReceipt(tx,storeId,payment,installment?'installment_payment':'debt_payment'))deny('إيصال عكس المرتجع المستعاد غير مثبت');}}
  if(!r.journalEntryId)deny('عكس المرتجع بلا يومية أصلية');const journal=await one(s.journalEntries,r.journalEntryId);
  if(journal.entryType!=='sale_return'||journal.referenceType!=='return_reversal'||journal.referenceId!==r.id||journal.entryDate!==posting.reversalDate||sourceUnits(journal.debitAmountIQD,'IQD')!==sourceUnits(p.amount,'IQD')||sourceUnits(journal.creditAmountIQD,'IQD')!==0n||sourceUnits(journal.debitAmountUSD,'USD')!==0n||sourceUnits(journal.creditAmountUSD,'USD')!==0n)deny('يومية عكس المرتجع لا تطابق الأصل');
  const cash=saved.legs.filter((l:any)=>l.eventKey==='return.cash').reduce((n:bigint,l:any)=>n+BigInt(l.amountMinor),0n);
  if(cash!==sourceUnits(p.effects?.cashRefund,'IQD'))deny('رد قاصة المرتجع لا يطابق الأصل');
  if(cash>0n){if(!r.cashTransactionId)deny('عكس المرتجع النقدي بلا إيصال');const receipt=await one(s.cashRegisterTransactions,r.cashTransactionId);if(receipt.transactionType!=='return_reversal'||receipt.referenceType!=='sale'||receipt.referenceId!==record.saleId||receipt.direction!=='in'||sourceUnits(receipt.amountIQD,'IQD')!==cash||sourceUnits(receipt.amountUSD,'USD')!==0n)deny('إيصال عكس المرتجع لا يطابق قناة ومبلغ الأصل');}
  const result=exactReversal({id:r.id,storeId,effectiveDate:posting.reversalDate,reason:posting.reversalReason},original,lines);
  return {...result,evidence:{...result.evidence,returnId:record.id,postingId:posting.id,posting:p,result:r}};
 }
 if(type==='sale_cancellation'){
  const sale=await one(s.sales);if(sale.status!=='voided')ledgerPolicyHold('sale_cancellation','الإلغاء يحتاج فاتورة ملغاة ودليل أصل غير قابل للتغيير');
  const basis=await loadSaleEvidence(tx,storeId,id),event=await loadSaleEvidence(tx,storeId,id,SALE_VOID_ACTION);
  if(!basis||!event)ledgerPolicyHold('sale_cancellation_basis','الإلغاء التاريخي بلا دليل توزيع وتكلفة أصل؛ لا تخمين');
  const originals=await rows(ledgerEntries,and(eq(ledgerEntries.sourceType,'sale'),eq(ledgerEntries.sourceId,id)));
  if(originals.length!==1)deny('العكس يحتاج ترحيلاً أصلياً واحداً قبل إسقاطه');
  const original=originals[0],proof=assertExactSaleCancellation(sale,basis,event,original),lines=await rows(ledgerLines,eq(ledgerLines.entryId,original.id));
  const saved=metadata(original.sourceSnapshot);if(reconcileSavedSource(saved,original,lines).status!=='MATCH')deny('سطور أصل البيع لا تطابق المصدر وبصمته وربطه المحفوظ');
  if(!event.journalEntryId)deny('الإلغاء يحتاج يوميته التشغيلية الأصلية');
  const journal=await one(s.journalEntries,event.journalEntryId);
  if(journal.entryType!=='sale_void'||journal.referenceType!=='sale_void'||journal.referenceId!==event.voidId||journal.entryDate!==event.date||sourceUnits(journal.creditAmountIQD,'IQD')!==sourceUnits(event.reversedDinar,'IQD')||sourceUnits(journal.debitAmountIQD,'IQD')!==0n||sourceUnits(journal.debitAmountUSD,'USD')!==0n||sourceUnits(journal.creditAmountUSD,'USD')!==0n)deny('يومية الإلغاء لا تطابق تاريخه ومبلغه الأصلي');
  if(sourceUnits(event.cashRefund,'IQD')>0n){if(!event.cashTransactionId)deny('الإلغاء النقدي بلا إيصال قاصة');const receipt=await one(s.cashRegisterTransactions,event.cashTransactionId);if(receipt.referenceType!=='sale_void'||receipt.referenceId!==event.voidId||receipt.direction!=='out'||sourceUnits(receipt.amountIQD,'IQD')!==sourceUnits(event.cashRefund,'IQD')||sourceUnits(receipt.amountUSD,'USD')!==0n)deny('رد القاصة لا يطابق دليل الإلغاء');}
  const result=exactReversal(proof,original,lines);
  return {...result,evidence:{...result.evidence,cancellation:event,basisFingerprint:operationFingerprint(basis)}};
 }
 if(type==='inventory_capitalization'){await one(s.maintenanceEvents);ledgerPolicyHold('inventory_capitalization','زيادة تكلفة الصيانة موثقة للمخزون لكن الحساب المقابل وتجنب تكرار الأجر والقطع يحتاجان سياسة معتمدة');}
 if(type==='bank_operation'){
  const op=await one(bankOperations);
  if(op.sourceType!=='v2_bank'||op.sourceId!==op.id||!['deposit','withdrawal','refund'].includes(op.kind)||op.reversalOf)deny('حركة الحساب دليل للمستند الأصلي وليست مصدراً مالياً ثانياً');
  ledgerPolicyHold('standalone_bank_counterpart','الإيداع أو السحب المستقل لا يحدد ملكية الحساب المقابل؛ لا يفترض إيراداً أو مصروفاً أو نقداً');
 }
 if(type==='operational_reversal'){
  const event=await one(s.financialReversals);let sourceType=event.sourceType,sourceId=event.sourceId;
  if(sourceType==='v2_bank'){const op=await one(bankOperations,sourceId);if(op.kind!=='transfer')ledgerPolicyHold('bank_reversal','العكس يحتاج مستند الحساب الأصلي');sourceType='bank_transfer';}
  if(!['supplier_payment','expense','debt_payment','installment_payment','bank_transfer','customer_advance','supplier_advance'].includes(sourceType))ledgerPolicyHold('operational_reversal_basis','لا يثبت الحدث عكس جميع سطور مستنده؛ اعتمد عكس الظل الصريح');
  return reverse(event,sourceType,sourceId,{IQD:String(sourceUnits(event.amountIQD,'IQD')),USD:String(sourceUnits(event.amountUSD,'USD'))});
 }
 const event=await one(v2PartySettlements);
 if(event.kind==='allocation_reversal'){
  const original=await one(v2PartySettlements,event.reversalOf);if(original.partyId!==event.partyId||original.currency!==event.currency||sourceUnits(original.amount,currency(event.currency))!==sourceUnits(event.amount,currency(event.currency))||(original.advanceId??null)!==(event.advanceId??null)||!['advance_allocation','setoff'].includes(original.kind)||event.effectiveDate<original.effectiveDate)deny('عكس التسوية لا يطابق أصله');
  const before=await rows(v2PartyLegs,eq(v2PartyLegs.settlementId,original.id)),after=await rows(v2PartyLegs,eq(v2PartyLegs.settlementId,event.id));
  const c=currency(event.currency);if(!before.length||after.length!==before.length||new Set(after.map((a:any)=>a.paymentId)).size!==after.length||before.some((b:any)=>after.filter((a:any)=>a.sourceType===b.sourceType&&a.sourceId===b.sourceId&&a.side===b.side&&a.currency===b.currency&&String(a.amount).startsWith('-')&&sourceUnits(String(a.amount).slice(1),c)===sourceUnits(b.amount,c)).length!==1))deny('تفاصيل عكس التسوية لا تطابق الأصل');
  for(const b of before){
   const a=after.find((a:any)=>a.sourceType===b.sourceType&&a.sourceId===b.sourceId&&a.side===b.side&&a.currency===b.currency)!;if(!a.paymentId||a.paymentId===b.paymentId)deny('عكس التسوية بلا إيصال مستقل');let p:any,m:any;
   if(a.sourceType==='debt'||a.sourceType==='installment'){
    const debt=a.sourceType==='debt',table=debt?s.debtPayments:s.installmentPayments;const [payment]=await tx.select().from(table).where(and(eq(table.id,a.paymentId),eq(debt?s.debtPayments.debtId:s.installmentPayments.installmentId,a.sourceId))).limit(1);p=payment;m=metadata(p?.notes);
    if(!p||p.paymentDate!==event.effectiveDate||p.paymentMethod!=='party_allocation'||!String(p.amount).startsWith('-')||sourceUnits(String(p.amount).slice(1),c)!==sourceUnits(b.amount,c)||m.kind!=='party_allocation_reversal'||m.originalPaymentId!==b.paymentId)deny('إيصال عكس الذمة لا يطابق تخصيصه الأصلي');
   }else if(a.sourceType==='supplier'){
    p=await one(s.financialReversals,a.paymentId);m=metadata(p.reason);
    if(p.sourceType!=='supplier_payment'||p.sourceId!==b.paymentId||p.reversalDate!==event.effectiveDate||p.sourceCashTransactionId||p.sourceJournalEntryId||p.reversalCashTransactionId||p.reversalJournalEntryId||sourceUnits(c==='IQD'?p.amountIQD:p.amountUSD,c)!==sourceUnits(b.amount,c)||m.kind!=='party_allocation_reversal'||m.originalPaymentId!==b.paymentId)deny('عكس تسوية المورد لا يطابق دفعتها الأصلية');
   }else if(a.sourceType==='delivery'){
    p=await one(s.deliveryTransactions,a.paymentId);m=metadata(p.notes);const text=String(c==='IQD'?p.amountDinar:p.amountUSD),negative=text.startsWith('-'),n=sourceUnits(negative?text.slice(1):text,c);
    if(p.deliveryCompanyId!==a.sourceId||p.transactionType!=='settlement'||p.transactionDate!==event.effectiveDate||p.reference!==event.id||negative!==(a.side==='receivable')||n!==sourceUnits(b.amount,c)||m.kind!=='party_allocation_reversal'||m.originalPaymentId!==b.paymentId)deny('حركة عكس الناقل لا تطابق تفاصيل الأصل');
   }else if(['technician_internal','technician_external'].includes(a.sourceType)){
    p=await one(s.maintenanceEvents,a.paymentId);m=metadata(p.metadata);
    if(c!=='IQD'||p.maintenanceId!==a.sourceId||p.maintenanceType!==(a.sourceType==='technician_internal'?'internal':'external')||p.eventType!=='technician_payment_reversal'||m.paymentEventId!==b.paymentId||m.effectiveDate!==event.effectiveDate||m.paymentMethod!=='party_allocation'||m.sourceCostRecognized!==true||sourceUnits(m.amountIqd,c)!==sourceUnits(b.amount,c))deny('إيصال عكس الفني لا يطابق أصل أجره');
   }else ledgerPolicyHold('party_reversal_source','نوع عكس مطالبة الطرف يحتاج دليلاً مستقلاً');
   if(m.version!==2||m.settlementId!==event.id||m.cashEffect!=='0'||p.cashTransactionId||p.journalEntryId||m.cashTransactionId||m.journalEntryId)deny('عكس تخصيص الطرف لا ينشئ نقداً أو يومية ثانية');
  }
  return reverse(event,'party_settlement',original.id);
 }
 const ls=await rows(v2PartyLegs,eq(v2PartyLegs.settlementId,id)),proofs:PartyProof[]=[];
 for(const leg of ls){let parent:any,payment:any;
  if(leg.sourceType==='debt'||leg.sourceType==='installment'){
   const debt=leg.sourceType==='debt',pt=debt?s.debts:s.installments,ct=debt?s.debtPayments:s.installmentPayments;parent=await one(pt,leg.sourceId);
   const [p]=await tx.select().from(ct).where(and(eq(ct.id,leg.paymentId),eq(debt?s.debtPayments.debtId:s.installmentPayments.installmentId,parent.id))).limit(1);payment=p;
  }else if(leg.sourceType==='supplier'){parent=await one(s.suppliers,leg.sourceId);payment=await one(s.supplierPayments,leg.paymentId);
  }else if(leg.sourceType==='delivery'){parent=await one(s.deliveryCompanies,leg.sourceId);payment=await one(s.deliveryTransactions,leg.paymentId);
  }else if(leg.sourceType==='technician_internal'||leg.sourceType==='technician_external'){parent=await one(leg.sourceType==='technician_internal'?s.maintenance:s.externalMaintenance,leg.sourceId);payment=await one(s.maintenanceEvents,leg.paymentId);
  }else ledgerPolicyHold('party_source','نوع مطالبة الطرف غير موثق محاسبياً');
  proofs.push({leg,payment,parent});
 }
 return partySettlementDocument(event,proofs,event.advanceId?await one(v2PartyAdvances,event.advanceId):undefined);
}
export async function v5SourceList(tx:any,storeId:string,from:string,through:string,type:V5SourceType){
 if(type==='return_reversal'){
  const all=await tx.select().from(returnPostings).where(and(eq(returnPostings.storeId,storeId),gte(returnPostings.reversalDate,from),lte(returnPostings.reversalDate,through))).orderBy(returnPostings.reversalDate,returnPostings.id).limit(501);
  if(all.length>500)deny('ضيّق نطاق عكس المرتجعات؛ لا اقتطاع للمصالحة');return all.filter((r:any)=>r.reversalId).map((r:any)=>({id:r.id,date:r.reversalDate}));
 }
 if(type==='sale_cancellation'){
  // The application persists voided, not cancelled. Business reversal dates
  // come from the append-only event; legacy voidedAt is review-only evidence.
  const rows=await tx.select().from(s.sales).where(and(eq(s.sales.storeId,storeId),eq(s.sales.status,'voided'))).orderBy(s.sales.id).limit(501);
  if(rows.length>500)deny('ضيّق نطاق مصادر الإلغاء؛ لا اقتطاع للمصالحة');
  const result=[];for(const r of rows){const event=await loadSaleEvidence(tx,storeId,r.id,SALE_VOID_ACTION),date=event?.date??(r.voidedAt?businessDate(new Date(r.voidedAt)):r.saleDate);if(date>=from&&date<=through)result.push({id:r.id,date});}return result;
 }
 const table=type==='party_settlement'?v2PartySettlements:type==='operational_reversal'?s.financialReversals:type==='inventory_capitalization'?s.maintenanceEvents:bankOperations;
 const col=type==='operational_reversal'?s.financialReversals.reversalDate:type==='inventory_capitalization'?s.maintenanceEvents.createdAt:(table as any).effectiveDate;
 const extra=type==='inventory_capitalization'?and(eq(s.maintenanceEvents.maintenanceType,'internal'),eq(s.maintenanceEvents.eventType,'completed')):undefined;
 const dateWindow=type==='inventory_capitalization'?and(gte(col,businessDayStartUtc(from)),lt(col,businessDayEndUtcExclusive(through))):and(gte(col,from),lte(col,through));
 const all=await tx.select().from(table).where(and(eq(table.storeId,storeId),extra,dateWindow)).orderBy(col,table.id).limit(501);
 if(all.length>500)deny('ضيّق نطاق المصادر؛ لا اقتطاع للمصالحة');
 return all.filter((r:any)=>type!=='bank_operation'||r.sourceType==='v2_bank'&&['deposit','withdrawal','refund'].includes(r.kind)&&!r.reversalOf).map((r:any)=>({id:r.id,date:type==='operational_reversal'?r.reversalDate:type==='inventory_capitalization'?businessDate(new Date(r.createdAt)):r.effectiveDate})).filter((r:any)=>r.date>=from&&r.date<=through);
}
