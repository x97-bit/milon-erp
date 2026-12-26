import { and, eq, gte, lte } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema as s } from './db';
import { v2PartyAdvances, v2PartyVouchers } from '../drizzle/v2party';
import { advancesFunds, advancesEvents, advancesAllocations } from '../drizzle/v2advances';
import { bankAccounts, bankOperations, bankMovements } from '../drizzle/v2bank';
import { ledgerMinorFromDecimal } from './rem24LedgerOff';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { ledgerPolicyHold } from './v5ledgerPolicy';

export const v4SourceTypes=['customer_advance','supplier_advance','supplier_advance_allocation','bank_transfer','exchange'] as const;
export type V4SourceType=typeof v4SourceTypes[number];
const deny=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
export function sourceUnits(value:any,currency:'IQD'|'USD'){
 const n=ledgerMinorFromDecimal(currency==='IQD'?String(value??0).replace(/\.0+$/,''):String(value??0),currency);
 if(n<0n||n>999999999999999999999999999999n)deny('مبلغ المصدر غير صالح');return n;
}
function denomination(r:any):'IQD'|'USD'{if(r.currency!=='IQD'&&r.currency!=='USD')deny('عملة المصدر غير مدعومة');return r.currency;}
function dated(date:string){if(!isCanonicalBusinessDate(date))deny('تاريخ المصدر غير موثق');return date;}
/** Verify the original posted payment, never a mutable remaining advance balance. */
export function advanceDocument(r:any,j:any,cash:any,kind:'customer'|'supplier',voucher?:any){
 const currency=denomination(r),amount=sourceUnits(r.amount,currency),incoming=kind==='customer';
 if(amount===0n||!r.cashTransactionId||!r.journalEntryId||!cash||!j||cash.id!==r.cashTransactionId||j.id!==r.journalEntryId||cash.direction!==(incoming?'in':'out')||j.entryDate!==r.effectiveDate)deny('المقدم يحتاج أصل قبض أو صرف نقدي موثق');
 if(sourceUnits(currency==='IQD'?cash.amountIQD:cash.amountUSD,currency)!==amount||sourceUnits(currency==='IQD'?(incoming?j.debitAmountIQD:j.creditAmountIQD):(incoming?j.debitAmountUSD:j.creditAmountUSD),currency)!==amount||sourceUnits(currency==='IQD'?(incoming?j.creditAmountIQD:j.debitAmountIQD):(incoming?j.creditAmountUSD:j.debitAmountUSD),currency)!==0n)deny('مبلغ المقدم لا يطابق اليومية والقاصة');
 const other=currency==='IQD'?'USD':'IQD';if(sourceUnits(other==='IQD'?cash.amountIQD:cash.amountUSD,other)!==0n||sourceUnits(other==='IQD'?j.debitAmountIQD:j.debitAmountUSD,other)!==0n||sourceUnits(other==='IQD'?j.creditAmountIQD:j.creditAmountUSD,other)!==0n)deny('مقدم مختلط العملات غير موثق');
 const sourceId=kind==='customer'?voucher?.id:r.id,reference=kind==='customer'?'party_voucher':'supplier_advance';
 if(cash.referenceType!==reference||cash.referenceId!==sourceId||j.referenceType!==reference||j.referenceId!==sourceId||kind==='customer'&&(voucher?.kind!=='advance'||voucher.direction!=='in'||voucher.currency!==currency||sourceUnits(voucher.amount,currency)!==amount||voucher.effectiveDate!==r.effectiveDate))deny('هوية مستند المقدم غير متطابقة');
 return {date:dated(r.effectiveDate),kind:incoming?'collection' as const:'payment' as const,legs:[{eventKey:kind+'_advance.cash',currency,amountMinor:String(amount),sourceRowRef:r.id}],evidence:{id:r.id,partyId:r.partyId??null,supplierId:r.supplierId??null,amount:String(r.amount),currency,effectiveDate:r.effectiveDate,voucherId:voucher?.id??null,cashTransactionId:cash.id,journalEntryId:j.id}};
}
export function transferDocument(op:any,movements:any[],accounts:any[],journal:any){
 const currency=denomination(op),n=sourceUnits(op.amount,currency);
 if(op.kind!=='transfer'||op.sourceType!=='v2_bank'||op.sourceId!==op.id||op.reversalOf||n===0n||movements.length!==2||!journal||journal.id!==op.journalEntryId||journal.entryDate!==op.effectiveDate||journal.referenceType!=='v2_bank'||journal.referenceId!==op.id)deny('التحويل يحتاج أصل داخلي وحركتين موثقتين؛ لا تكرر مستند الدفع');
 const signed=(m:any)=>ledgerMinorFromDecimal(currency==='IQD'?String(m.signedAmount).replace(/\.0+$/,''):String(m.signedAmount),currency);
 const debit=movements.find(m=>signed(m)===n),credit=movements.find(m=>signed(m)===-n);
 if(!debit||!credit||debit.accountId===credit.accountId||movements.some(m=>m.operationId!==op.id||m.effectiveDate!==op.effectiveDate)||sourceUnits(currency==='IQD'?journal.debitAmountIQD:journal.debitAmountUSD,currency)!==n||sourceUnits(currency==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,currency)!==n)deny('مبلغ التحويل واتجاهه لا يطابقان اليومية');
 const other=currency==='IQD'?'USD':'IQD';if(sourceUnits(other==='IQD'?journal.debitAmountIQD:journal.debitAmountUSD,other)!==0n||sourceUnits(other==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,other)!==0n)deny('تحويل بعملة ثانية غير موثق؛ لا تحويل عملات ضمني');
 for(const m of movements){const a=accounts.find(a=>a.id===m.accountId);if(!a||a.currency!==currency||!['bank','wallet'].includes(a.kind)||a.openingDate>op.effectiveDate)deny('حساب التحويل ليس بنكاً أو محفظة في العملة والتاريخ نفسيهما');}
 return {date:dated(op.effectiveDate),kind:'settlement' as const,legs:[{eventKey:'bank_transfer.internal',currency,amountMinor:String(n),sourceRowRef:op.id,debitCode:'financial_account:'+debit.accountId,creditCode:'financial_account:'+credit.accountId}],evidence:{id:op.id,currency,amount:String(op.amount),effectiveDate:op.effectiveDate,journalEntryId:journal.id,movements:movements.map(m=>({id:m.id,accountId:m.accountId,signedAmount:String(m.signedAmount)})).sort((a,b)=>a.id.localeCompare(b.id))}};
}
export function supplierAllocationDocument(event:any,fund:any,allocations:any[],payments:any[]){
 const currency=denomination(event),amount=sourceUnits(event.amount,currency);
 if(event.kind!=='allocation'||event.reversalOf||!fund||fund.id!==event.fundId||fund.supplierId!==event.supplierId||fund.currency!==currency||event.effectiveDate<fund.effectiveDate||event.cashTransactionId||event.journalEntryId||amount===0n||!allocations.length||new Set(allocations.map(a=>a.purchaseId)).size!==allocations.length)deny('التخصيص يحتاج أصل سلفة وتفاصيل بلا نقد جديد');
 let total=0n;const legs=allocations.map(a=>{const p=payments.find(p=>p.id===a.paymentId),n=sourceUnits(a.amount,currency);if(a.eventId!==event.id||a.fundId!==fund.id||a.supplierId!==fund.supplierId||a.currency!==currency||n===0n||!p||p.supplierId!==fund.supplierId||p.paymentCurrency!==currency||p.paymentDate!==event.effectiveDate||p.paymentMethod!=='party_allocation'||p.reference!==event.id||p.cashTransactionId||p.journalEntryId||sourceUnits(p.amountOriginal,currency)!==n)deny('هوية دفعة تخصيص المورد غير متطابقة');total+=n;return {eventKey:'supplier_advance.allocated',currency,amountMinor:String(n),sourceRowRef:p.id};});
 if(total!==amount||amount>sourceUnits(fund.amount,currency))deny('مجموع تخصيص المورد لا يطابق المصدر');
 return {date:dated(event.effectiveDate),kind:'settlement' as const,legs,evidence:{id:event.id,fundId:fund.id,supplierId:fund.supplierId,currency,amount:String(event.amount),effectiveDate:event.effectiveDate,allocations:allocations.map(a=>({id:a.id,purchaseId:a.purchaseId,paymentId:a.paymentId,amount:String(a.amount)})).sort((a,b)=>a.id.localeCompare(b.id))}};
}
export async function v4FinancialSource(tx:any,storeId:string,type:V4SourceType,id:string){
 const rows=(table:any,extra?:any)=>tx.select().from(table).where(and(eq(table.storeId,storeId),extra));
 const one=async(table:any,key=id)=>{const [r]=await rows(table,eq(table.id,key)).limit(1);if(!r)throw new TRPCError({code:'NOT_FOUND',message:'المصدر غير موجود في المتجر'});return r;};
 if(type==='customer_advance'){
  const a=await one(v2PartyAdvances);if(a.direction!=='in')deny('المقدم الخارج لا يمثل مقدم عميل');const v=await one(v2PartyVouchers,a.voucherId);
  return advanceDocument({...a,cashTransactionId:v.cashTransactionId,journalEntryId:v.journalEntryId},await one(s.journalEntries,v.journalEntryId),await one(s.cashRegisterTransactions,v.cashTransactionId),'customer',v);
 }
 if(type==='supplier_advance'){
  const r=await one(advancesFunds);if(r.kind!=='cash_advance'||r.partyAdvanceId)deny('نقل سلفة الطرف أو الرصيد الافتتاحي لا ينشئ صرفاً نقدياً ثانياً');
  return advanceDocument(r,await one(s.journalEntries,r.journalEntryId),await one(s.cashRegisterTransactions,r.cashTransactionId),'supplier');
 }
 if(type==='supplier_advance_allocation'){
  const e=await one(advancesEvents),f=await one(advancesFunds,e.fundId),a=await rows(advancesAllocations,eq(advancesAllocations.eventId,id));const p=[];for(const l of a)p.push(await one(s.supplierPayments,l.paymentId));return supplierAllocationDocument(e,f,a,p);
 }
 if(type==='bank_transfer'){
  const op=await one(bankOperations),ms=await rows(bankMovements,eq(bankMovements.operationId,id)),as=[];for(const m of ms)as.push(await one(bankAccounts,m.accountId));return transferDocument(op,ms,as,await one(s.journalEntries,op.journalEntryId));
 }
 const e=await one(s.exchanges),sale=await one(s.sales,e.saleId),original=await one(s.saleItems,e.originalItemId),replacement=await one(s.saleItems,e.newItemId);
 if(sale.saleType!=='cash'||sale.paymentMethod!=='cash')ledgerPolicyHold('financed_exchange','الاستبدال يحتاج بيعاً نقدياً موثقاً؛ قنوات تمويله الأخرى مستبعدة دون دليل توزيع');
 if(e.status!=='completed'||original.saleId!==sale.id||replacement.saleId!==sale.id||original.quantity!==1||replacement.quantity!==1||original.purchaseCostDinar==null||replacement.purchaseCostDinar==null||Number(e.priceDifferenceUSD??0)!==0)deny('الاستبدال يحتاج بيعاً نقدياً موثقاً؛ قنوات تمويله الأخرى مستبعدة دون دليل توزيع');
 const delta=ledgerMinorFromDecimal(String(e.priceDifferenceDinar),'IQD'),legs:any[]=[];
 if(delta!==0n){
  const js=await rows(s.journalEntries,and(eq(s.journalEntries.referenceType,'exchange'),eq(s.journalEntries.referenceId,e.id),eq(s.journalEntries.entryType,'exchange_adjustment')));
  const cs=await rows(s.cashRegisterTransactions,and(eq(s.cashRegisterTransactions.referenceType,'exchange'),eq(s.cashRegisterTransactions.referenceId,e.id)));
  const n=delta>0n?delta:-delta;if(js.length!==1||cs.length!==1||js[0].entryDate!==e.exchangeDate||cs[0].direction!==(delta>0n?'in':'out')||sourceUnits(cs[0].amountIQD,'IQD')!==n||sourceUnits(delta>0n?js[0].debitAmountIQD:js[0].creditAmountIQD,'IQD')!==n||sourceUnits(delta>0n?js[0].creditAmountIQD:js[0].debitAmountIQD,'IQD')!==0n)deny('فرق الاستبدال لا يطابق اليومية والقاصة الأصليتين');
 }
 if(delta!==0n)legs.push({eventKey:'exchange.'+(delta>0n?'cash_in':'cash_out'),currency:'IQD',amountMinor:String(delta>0n?delta:-delta),sourceRowRef:e.id});
 for(const [item,key] of [[original,'return.cogs'],[replacement,'sale.cogs']] as const){const n=sourceUnits(item.purchaseCostDinar,'IQD');if(n>0n)legs.push({eventKey:key,currency:'IQD',amountMinor:String(n),sourceRowRef:item.id});}
 return {date:dated(e.exchangeDate),kind:'recognition' as const,legs,evidence:{id:e.id,saleId:sale.id,originalItemId:original.id,newItemId:replacement.id,priceDifferenceDinar:String(e.priceDifferenceDinar),originalCost:String(original.purchaseCostDinar),replacementCost:String(replacement.purchaseCostDinar)}};
}
export async function v4SourceList(tx:any,storeId:string,from:string,through:string,type:V4SourceType){
 const table=type==='customer_advance'?v2PartyAdvances:type==='supplier_advance'?advancesFunds:type==='supplier_advance_allocation'?advancesEvents:type==='bank_transfer'?bankOperations:s.exchanges;
 const col=type==='exchange'?s.exchanges.exchangeDate:(table as any).effectiveDate;
 const rows=await tx.select().from(table).where(and(eq(table.storeId,storeId),gte(col,from),lte(col,through))).orderBy(col,table.id).limit(501);
 if(rows.length>500)deny('ضيّق نطاق المصادر؛ لا يجوز اقتطاع المقارنة');
 // Retain unsupported documents as review candidates instead of claiming complete coverage.
 return rows.filter((r:any)=>type!=='bank_transfer'||r.kind==='transfer').map((r:any)=>({id:r.id,date:type==='exchange'?r.exchangeDate:r.effectiveDate}));
}
