import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db, schema } from './db';
import { advancesFunds as funds, advancesEvents as events, advancesAllocations as allocations } from '../drizzle/v2advances';
import { partyAdvances, partySettlements } from '../drizzle/rem24party';
import { partyVouchers } from '../drizzle/partyVouchers';
import { xmPartyLinks } from '../drizzle/partyDirectory';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOpen } from './accountingPeriodGuard';
import { withOperation } from './operationReceipt';
import { requireCashTransaction, addJournalEntry, assertSalesTillOpen } from './financePostingService';
import { businessDate, isCanonicalBusinessDate } from '../shared/businessDate';
import { parseUnits, formatUnits, limits, type Currency } from '../shared/operationMoney';
import { buildSupplierStatement, purchasePrincipal } from './supplierStatement';
import { loadPurchaseCorrections } from './purchaseCorrection';
import { supplierOpening } from './supplierOpening';
import { reviewSupplierAdvanceAllocation } from './rem24SupplierReview';
import { requireV2, v2Enabled } from './v2Gate';
import { historicalReviewAttributions, historicalReviewKind, historicalReviewReversalKind, historicalPaymentSource, verifyHistoricalPaymentEvidence, readHistoricalReview, type HistoricalPaymentReview } from './v4advancesHistorical';
import { v2PartyAdvances, v2PartySettlements, v2PartyVouchers } from '../drizzle/v2party';
import { requireParty } from './partyAccess';
import { assertPartyFinanceEnabled, partyFinanceEnabled } from './partyObligation';
import { checkVoucherEvidence } from './partyVouchers';
import { partyAdvanceReference, reviewPartyAdvanceSource, type AdvanceSourceLedger } from './v2advancesParty';
import type { TRPCContext } from './trpc';
import { freightDocuments, freightLiabilities } from '../drizzle/v2freight';
import { preturnDocuments, preturnAllocations, preturnCredits } from '../drizzle/v2preturn';
import { advanceCommercialAdjustments, advanceStatementCorrections } from './v2advancesCommercial';
import { paymentLinks } from './v2preturnEvidence';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = {storeId:string;userId:string;role?:string|null};
const fail = (message:string):never => { throw new TRPCError({code:'CONFLICT',message}); };
export function advanceUnits(value:string|number|null,currency:Currency,positive=false):bigint {
  if(value==null) return fail('المبلغ أو الرصيد غير متاح؛ لا يمكن اعتماده صفراً');
  const canonical=currency==='IQD'?String(value).replace(/\.0{1,2}$/,''):value;
  try { const n=parseUnits(canonical,currency,currency==='IQD'?limits.int:limits.journalUSD); if(positive&&n<=0n) throw Error('يجب أن يكون المبلغ موجباً'); return n; }
  catch(e) { throw new TRPCError({code:'BAD_REQUEST',message:e instanceof Error?e.message:'مبلغ غير صالح'}); }
}
const signedUnits=(value:string|number,currency:Currency)=>String(value).startsWith('-')?-advanceUnits(String(value).slice(1),currency):advanceUnits(value,currency);
const sum=(values:bigint[])=>values.reduce((a,b)=>a+b,0n);
const previousDate=(date:string)=>{const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);};
const creditUnits=(value:unknown):bigint=>{
  if(typeof value!=='string'||!/^\d{1,20}$/.test(value))return fail('مبلغ ائتمان المرتجع غير مثبت بوحدات عملته');
  return BigInt(value);
};
/** Immutable return/consumption dates reconstruct the period; mutable allocatedUnits
 * is checked against ALL active legs, never used as a historical balance. */
export function availableReturnCredit(credit:any,documents:any[],legs:any[],purchases:any[],asOf=businessDate()):bigint {
  const doc=documents.find(d=>d.id===credit.documentId),currency=credit.currency;
  if(!doc||documents.filter(d=>d.id===credit.documentId).length!==1||doc.storeId!==credit.storeId||doc.supplierId!==credit.supplierId||doc.currency!==currency||!['IQD','USD'].includes(currency)||!['posted','reversed'].includes(doc.status)||!isCanonicalBusinessDate(doc.effectiveDate)||doc.effectiveDate>businessDate()||!['active','reversed'].includes(credit.status)||(doc.status==='reversed')!==(credit.status==='reversed'))return fail('مصدر ائتمان المرتجع أو هويته غير مكتمل');
  const total=creditUnits(credit.totalUnits);
  if(total<=0n||total!==creditUnits(doc.futureUnits)||creditUnits(doc.reduceUnits)+creditUnits(doc.refundUnits)+total!==creditUnits(doc.supplierUnits)||!purchases.some(p=>p.id===doc.purchaseId&&p.storeId===credit.storeId&&p.supplierId===credit.supplierId&&p.purchaseCurrency===currency))return fail('ائتمان المرتجع لا يطابق فاتورته وتسويته الأصلية');
  if(doc.status==='reversed'&&(!doc.reversalId||!isCanonicalBusinessDate(doc.reversalDate)||doc.reversalDate<doc.effectiveDate||doc.reversalDate>businessDate()))return fail('دليل عكس ائتمان المرتجع مفقود');
  if(doc.status==='posted'&&(doc.reversalId||doc.reversalDate))return fail('حالة المرتجع لا تطابق دليل العكس');
  const own=legs.filter(l=>l.creditId===credit.id);
  if(new Set(own.map(l=>l.id)).size!==own.length)return fail('تخصيص ائتمان المرتجع مكرر');
  for(const l of own){
    const target=purchases.find(p=>p.id===l.purchaseId);
    if(l.storeId!==credit.storeId||!target||target.storeId!==credit.storeId||target.supplierId!==credit.supplierId||target.purchaseCurrency!==currency||creditUnits(l.units)<=0n||!isCanonicalBusinessDate(l.effectiveDate)||l.effectiveDate<doc.effectiveDate||l.effectiveDate<target.purchaseDate||l.effectiveDate>businessDate()||!l.journalId||!!l.reversalId!==!!l.reversalDate||(l.reversalId&&(!isCanonicalBusinessDate(l.reversalDate)||l.reversalDate<l.effectiveDate||l.reversalDate>businessDate()))||(doc.status==='reversed'&&(!l.reversalId||l.reversalDate>doc.reversalDate)))return fail('دليل تخصيص ائتمان المرتجع أو عكسه غير مكتمل');
  }
  const active=sum(own.filter(l=>!l.reversalId).map(l=>creditUnits(l.units)));
  if(active!==creditUnits(credit.allocatedUnits)||active>total||(credit.status==='reversed'&&active!==0n))return fail('متبقي ائتمان المرتجع لا يطابق تخصيصاته');
  if(doc.effectiveDate>asOf)return 0n;
  const consumed=sum(own.filter(l=>l.effectiveDate<=asOf&&(!l.reversalDate||l.reversalDate>asOf)).map(l=>creditUnits(l.units)));
  if(consumed>total)return fail('تخصيص ائتمان المرتجع تجاوز أصله في الفترة');
  return doc.reversalDate&&doc.reversalDate<=asOf?0n:total-consumed;
}
export function availableAdvance(fund:any,history:any[],asOf?:string):bigint {
  const c=fund.currency as Currency;
  let available=!asOf||fund.effectiveDate<=asOf?advanceUnits(fund.amount,c):0n;
  for(const e of history.filter(e=>e.fundId===fund.id&&(!asOf||e.effectiveDate<=asOf))) {
    if((e.currency!==undefined&&e.currency!==c)||e.effectiveDate<fund.effectiveDate)return fail('عملة حركة السلفة أو تاريخها لا يطابق الأصل');
    const amount=advanceUnits(e.amount,c);
    if(['allocation','refund','fund_reversal'].includes(e.kind)) available-=amount;
    else if(['allocation_reversal','refund_reversal'].includes(e.kind)) available+=amount;
    else return fail('نوع حركة السلفة غير معروف');
  }
  if(available<0n||available>advanceUnits(fund.amount,c)) return fail('أصل السلفة لا يطابق حركاتها');
  return available;
}
const partyContext=(user:Actor)=>({user} as TRPCContext);
async function supplierParty(tx:Tx,user:Actor,partyId:string,supplierId:string,write:boolean,lock=true){
  await requireParty(tx,partyContext(user),`party:${partyId}`,write);
  const linkQuery=tx.select().from(xmPartyLinks).where(and(eq(xmPartyLinks.storeId,user.storeId),eq(xmPartyLinks.partyId,partyId),eq(xmPartyLinks.role,'supplier')));
  const ownerQuery=tx.select().from(xmPartyLinks).where(and(eq(xmPartyLinks.storeId,user.storeId),eq(xmPartyLinks.sourceKey,`supplier:${supplierId}`)));
  const links=lock?await linkQuery.for('update'):await linkQuery;
  const owners=lock?await ownerQuery.for('update'):await ownerQuery;
  if(links.length!==1||owners.length!==1||links[0].sourceKey!==`supplier:${supplierId}`||owners[0].partyId!==partyId)return fail('ملكية سلفة الطرف للمورد غير مثبتة حصراً');
}
function sourceTables(ledger:AdvanceSourceLedger,user:Actor){
  if(ledger==='v2'){requireV2(user.storeId,'party');return {advances:v2PartyAdvances,settlements:v2PartySettlements,vouchers:v2PartyVouchers};}
  assertPartyFinanceEnabled();return {advances:partyAdvances,settlements:partySettlements,vouchers:partyVouchers};
}
/** The legacy source reviewer predates refund reversals. Remove only an exactly
 * cancelled native refund pair AFTER checking all immutable ownership/date fields. */
export function partyTransferConsumption(rows:any[],asOf:string,owner?:{storeId:string;partyId:string;advanceId:string;currency:string}){
  if(owner&&rows.some(s=>s.storeId!==owner.storeId||s.partyId!==owner.partyId||s.advanceId!==owner.advanceId||s.currency!==owner.currency))return fail('ملكية استهلاك مقدم الطرف لا تطابق أصله');
  const cancelled=new Set<string>();
  for(const reverse of rows.filter(s=>s.kind==='refund_reversal')){
    const original=rows.find(s=>s.id===reverse.reversalOf),currency=reverse.currency as Currency;
    if(!original||original.kind!=='advance_refund'||original.reversalOf||!reverse.voucherId||!original.voucherId||!['IQD','USD'].includes(currency)||original.storeId!==reverse.storeId||original.partyId!==reverse.partyId||original.advanceId!==reverse.advanceId||original.currency!==currency||!isCanonicalBusinessDate(original.effectiveDate)||!isCanonicalBusinessDate(reverse.effectiveDate)||reverse.effectiveDate<original.effectiveDate||reverse.effectiveDate>asOf||advanceUnits(original.amount,currency,true)!==advanceUnits(reverse.amount,currency,true)||rows.filter(s=>s.reversalOf===original.id).length!==1||rows.filter(s=>s.id===original.id).length!==1||rows.filter(s=>s.id===reverse.id).length!==1)return fail('دليل عكس رد مقدم الطرف غير متطابق للنقل');
    cancelled.add(original.id);cancelled.add(reverse.id);
  }
  return rows.filter(s=>!cancelled.has(s.id));
}
async function partySource(tx:Tx,user:Actor,input:{partyId:string;partyAdvanceId:string;sourceLedger?:AdvanceSourceLedger;effectiveDate:string}){
  const ledger=input.sourceLedger??'legacy',t=sourceTables(ledger,user);
  const [a]=await tx.select().from(t.advances).where(and(eq(t.advances.storeId,user.storeId),eq(t.advances.id,input.partyAdvanceId),eq(t.advances.partyId,input.partyId))).limit(1).for('update');
  if(!a)return fail('سلفة الطرف غير موجودة في المصدر المحدد');
  const [v]=await tx.select().from(t.vouchers).where(and(eq(t.vouchers.storeId,user.storeId),eq(t.vouchers.id,a.voucherId))).limit(1).for('update');
  const reversed=await tx.select().from(t.vouchers).where(and(eq(t.vouchers.storeId,user.storeId),eq(t.vouchers.reversalOf,a.voucherId))).for('update');
  const settlements=await tx.select().from(t.settlements).where(and(eq(t.settlements.storeId,user.storeId),eq(t.settlements.advanceId,a.id))).for('update');
  const proof=reviewPartyAdvanceSource({storeId:user.storeId,partyId:input.partyId,effectiveDate:input.effectiveDate,advance:a,voucher:v,reversed:!!reversed.length,settlements:partyTransferConsumption(settlements,input.effectiveDate,{storeId:user.storeId,partyId:input.partyId,advanceId:a.id,currency:a.currency})});
  const sourceCash=await tx.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId,user.storeId),eq(schema.cashRegisterTransactions.referenceId,v.id),eq(schema.cashRegisterTransactions.referenceType,'party_voucher'))).for('update');
  const sourceJournal=await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId,user.storeId),eq(schema.journalEntries.referenceId,v.id),eq(schema.journalEntries.referenceType,'party_voucher'))).for('update');
  if(checkVoucherEvidence(v,sourceCash,sourceJournal).length)return fail('الدليل النقدي أو قيد سند الطرف لا يطابق الأصل');
  return {a,v,t,proof,ledger,reference:partyAdvanceReference(ledger,a.id,v.id)};
}
async function supplierRow(tx:Tx,user:Actor,supplierId:string,lock=true){
  const query=tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId,user.storeId),eq(schema.suppliers.id,supplierId))).limit(1);
  const [supplier]=lock?await query.for('update'):await query;
  if(!supplier||supplier.storeId!==user.storeId||supplier.id!==supplierId||supplierId.startsWith('__')) throw new TRPCError({code:'NOT_FOUND',message:'المورد غير موجود في متجرك'});
  return supplier;
}
async function loadHistory(tx:Tx,user:Actor,supplierId:string){
  const purchases=await tx.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.storeId,user.storeId),eq(schema.supplierPurchases.supplierId,supplierId)));
  const payments=await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId,user.storeId),eq(schema.supplierPayments.supplierId,supplierId)));
  const reversals=await tx.select({reversal:schema.financialReversals,payment:schema.supplierPayments}).from(schema.financialReversals).innerJoin(schema.supplierPayments,eq(schema.supplierPayments.id,schema.financialReversals.sourceId)).where(and(eq(schema.financialReversals.storeId,user.storeId),eq(schema.financialReversals.sourceType,'supplier_payment'),eq(schema.supplierPayments.storeId,user.storeId),eq(schema.supplierPayments.supplierId,supplierId)));
  const terms=await tx.select().from(schema.purchasePaymentTerms).where(and(eq(schema.purchasePaymentTerms.storeId,user.storeId),eq(schema.purchasePaymentTerms.sourceType,'supplier')));
  const fs=await tx.select().from(funds).where(and(eq(funds.storeId,user.storeId),eq(funds.supplierId,supplierId)));
  const es=await tx.select().from(events).where(and(eq(events.storeId,user.storeId),eq(events.supplierId,supplierId)));
  const legs=await tx.select().from(allocations).where(and(eq(allocations.storeId,user.storeId),eq(allocations.supplierId,supplierId)));
  const corrections=await loadPurchaseCorrections(tx,user.storeId,purchases.map(p=>p.id));
  const opening=await supplierOpening(tx,user.storeId,supplierId);
  const freightDocs=v2Enabled(user.storeId,'freight')?await tx.select().from(freightDocuments).where(and(eq(freightDocuments.storeId,user.storeId),eq(freightDocuments.supplierId,supplierId))).for('update'):[];
  const freightLegs=v2Enabled(user.storeId,'freight')?await tx.select().from(freightLiabilities).where(eq(freightLiabilities.storeId,user.storeId)).for('update'):[];
  const returns=v2Enabled(user.storeId,'preturn')?await tx.select().from(preturnDocuments).where(and(eq(preturnDocuments.storeId,user.storeId),eq(preturnDocuments.supplierId,supplierId))).for('update'):[];
  const credit=v2Enabled(user.storeId,'preturn')?await tx.select().from(preturnCredits).where(and(eq(preturnCredits.storeId,user.storeId),eq(preturnCredits.supplierId,supplierId))).for('update'):[];
  const creditLegs=v2Enabled(user.storeId,'preturn')?await tx.select().from(preturnAllocations).where(eq(preturnAllocations.storeId,user.storeId)).for('update'):[];
  const commercial=advanceCommercialAdjustments(user.storeId,supplierId,purchases,freightDocs,freightLegs.filter(l=>freightDocs.some(d=>d.id===l.documentId)),returns,creditLegs.filter(l=>credit.some(c=>c.id===l.creditId)).map(l=>({...l,currency:credit.find(c=>c.id===l.creditId)!.currency,creditDocumentId:credit.find(c=>c.id===l.creditId)!.documentId})));
  const preturnLinks=v2Enabled(user.storeId,'preturn')?(await paymentLinks(tx,user.storeId)).filter(l=>l.supplierId===supplierId):[];
  return {purchases,payments,reversals,terms,funds:fs,events:es,legs,corrections,opening,commercial,preturnLinks,returns,returnCredits:credit,returnAllocations:creditLegs.filter(l=>credit.some(c=>c.id===l.creditId))};
}
type History=Awaited<ReturnType<typeof loadHistory>>;
const commercialStatement=(h:History,range:{dateFrom?:string;dateTo?:string}={})=>buildSupplierStatement({...h,...range,corrections:[...h.corrections,...advanceStatementCorrections(h.commercial??[]) as any[]]});
export function invoiceSnapshots(h:History,asOf:string){
  const active=h.payments.filter(p=>p.paymentDate<=asOf&&!h.reversals.some(r=>r.payment.id===p.id&&r.reversal.reversalDate<=asOf));
  const reviewed=historicalReviewAttributions({events:h.events??[],payments:h.payments},asOf);
  const links=(h.preturnLinks??[]).filter(l=>l.effectiveDate<=asOf);
  for(const link of links){const payment=h.payments.find(p=>p.id===link.paymentId);if(!payment||payment.supplierId!==link.supplierId||payment.paymentCurrency!==link.currency||link.effectiveDate<payment.paymentDate||h.terms.some(t=>t.supplierPaymentId===payment.id)||h.legs.some(l=>l.paymentId===payment.id)||reviewed.has(payment.id)||links.filter(l=>l.paymentId===payment.id).reduce((n,l)=>n+BigInt(l.units),0n)>advanceUnits(payment.amountOriginal,link.currency))return fail('تخصيص الدفعة للمرتجع يتداخل مع دليل سابق');}
  const known=new Set([...h.terms.map(t=>t.supplierPaymentId).filter(Boolean),...h.legs.map(l=>l.paymentId),...reviewed.keys(),...links.filter(l=>links.filter(x=>x.paymentId===l.paymentId).reduce((n,x)=>n+BigInt(x.units),0n)===advanceUnits(h.payments.find(p=>p.id===l.paymentId)!.amountOriginal,l.currency)).map(l=>l.paymentId)]);
  const unassigned=active.filter(p=>!known.has(p.id));
  const invoices=h.purchases.filter(p=>p.purchaseDate<=asOf).map(p=>{
    const principal=purchasePrincipal(p),currency=principal.currency;
    const total=advanceUnits(principal.amount,currency)+sum(h.corrections.filter(c=>c.purchaseId===p.id&&c.effectiveDate<=asOf).map(c=>signedUnits(c.delta,currency)))+sum((h.commercial??[]).filter(c=>c.purchaseId===p.id&&c.currency===currency&&c.effectiveDate<=asOf&&c.invoiceEffect).map(c=>c.deltaUnits));
    if(total<0n)return fail('تصحيح الفاتورة يتجاوز أصلها؛ لا تخصيص قبل المراجعة');
    const linked=active.filter(pay=>h.terms.some(t=>t.purchaseId===p.id&&t.supplierPaymentId===pay.id)||h.legs.some(l=>l.purchaseId===p.id&&l.paymentId===pay.id));
    if(linked.some(pay=>pay.paymentCurrency!==currency)) return fail('عملة دفعة الفاتورة لا تطابق عملة أصلها');
    if(linked.some(pay=>h.terms.some(t=>t.purchaseId===p.id&&t.supplierPaymentId===pay.id)&&h.legs.some(l=>l.purchaseId===p.id&&l.paymentId===pay.id)))return fail('دفعة الفاتورة مكررة بين لقطة الشراء والتخصيص');
    const paid=sum(active.filter(pay=>h.terms.some(t=>t.purchaseId===p.id&&t.supplierPaymentId===pay.id)).map(pay=>advanceUnits(pay.amountOriginal,currency)));
    const applied=sum(active.filter(pay=>h.legs.some(l=>l.purchaseId===p.id&&l.paymentId===pay.id)).map(pay=>advanceUnits(pay.amountOriginal,currency)));
    const historical=sum(active.flatMap(pay=>{
      const review=reviewed.get(pay.id)?.review,target=review?.targets.find(t=>t.purchaseId===p.id);
      if(!target)return [];
      if(review!.source.currency!==currency||h.terms.some(t=>t.supplierPaymentId===pay.id)||h.legs.some(l=>l.paymentId===pay.id))return fail('مراجعة الدفعة التاريخية تتداخل مع تخصيص سابق أو عملة أخرى');
      return [advanceUnits(target.amount,currency)];
    }))+sum(links.filter(l=>l.purchaseId===p.id&&l.currency===currency&&active.some(pay=>pay.id===l.paymentId)).map(l=>BigInt(l.units)));
    const remaining=total-paid-applied-historical;
    if(remaining<0n) return fail('فاتورة مسددة بأكثر من أصلها؛ راجع التصحيحات والتخصيصات');
    return {purchaseId:p.id,name:p.name,purchaseDate:p.purchaseDate,currency,total,paid,applied,historical,remaining,dueDate:h.terms.find(t=>t.purchaseId===p.id)?.dueDate??null,status:remaining===0n?'settled':remaining===total?'unpaid':'partial'};
  });
  return {invoices,unassigned};
}
async function cash(tx:Tx,user:Actor,id:string,currency:Currency,amount:bigint,direction:'in'|'out',reason:string,effectiveDate:string){
  if(effectiveDate!==businessDate()) return fail('الصرف والرد النقدي يتطلبان تاريخ بغداد اليوم');
  const {sessionId}=await assertSalesTillOpen(user.storeId,tx);
  if(direction==='out'){
    const [session]=await tx.select().from(schema.cashRegisterSessions).where(and(eq(schema.cashRegisterSessions.storeId,user.storeId),eq(schema.cashRegisterSessions.id,sessionId))).limit(1).for('update');
    const movements=await tx.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId,user.storeId),eq(schema.cashRegisterTransactions.sessionId,sessionId))).for('update');
    const remaining=advanceUnits(currency==='IQD'?session.openingBalanceIQD:session.openingBalanceUSD,currency)+sum(movements.map(m=>(m.direction==='in'?1n:-1n)*advanceUnits(currency==='IQD'?m.amountIQD:m.amountUSD,currency)));
    if(remaining<amount) throw new TRPCError({code:'PRECONDITION_FAILED',message:'رصيد القاصة لا يكفي لصرف السلفة أو عكس الرد'});
  }
  const value=Number(formatUnits(amount,currency));
  const movement=await requireCashTransaction({storeId:user.storeId,userId:user.userId,transactionType:'supplier_advance',direction,amountIQD:currency==='IQD'?value:0,amountUSD:currency==='USD'?value:0,currency,referenceType:'supplier_advance',referenceId:id,description:reason,executor:tx});
  const journal=await addJournalEntry({storeId:user.storeId,userId:user.userId,entryType:'supplier_advance',description:reason,referenceType:'supplier_advance',referenceId:id,entryDate:effectiveDate,...(direction==='in'?{debitAmountIQD:currency==='IQD'?value:0,debitAmountUSD:currency==='USD'?value:0}:{creditAmountIQD:currency==='IQD'?value:0,creditAmountUSD:currency==='USD'?value:0}),executor:tx});
  return {cashTransactionId:movement.id,journalEntryId:journal.id};
}
export async function advancesCommand(user:Actor,input:any,kind:string){
  requireV2(user.storeId,'advances');
  return db.transaction(tx=>advancesCommandInTx(tx,user,input,kind));
}
/** Composite purchases supply their own transaction, not another pool checkout. */
export async function advancesCommandInTx(tx:Tx,user:Actor,input:any,kind:string){
    requireV2(user.storeId,'advances');
    await lockStoreFinance(user.storeId,tx);
    const supplier=await supplierRow(tx,user,input.supplierId);
    // Replays retain party/source permissions even when the original receipt is already committed.
    if(kind==='adoptPartyAdvance'){
      sourceTables(input.sourceLedger??'legacy',user);
      await supplierParty(tx,user,input.partyId,supplier.id,true);
    }else if(input.fundId){
      const [owned]=await tx.select().from(funds).where(and(eq(funds.storeId,user.storeId),eq(funds.supplierId,supplier.id),eq(funds.id,input.fundId))).limit(1);
      if(!owned)throw new TRPCError({code:'NOT_FOUND',message:'السلفة غير موجودة للمورد في متجرك'});
      if(owned.partyId)await supplierParty(tx,user,owned.partyId,supplier.id,true);
    }
    return withOperation(tx,user,`v2advances.${kind}`,input,async()=>{
      await assertAccountingPeriodOpen({storeId:user.storeId,effectiveDate:input.effectiveDate,executor:tx});
      requireV2(user.storeId,'advances');
      const h=await loadHistory(tx,user,supplier.id),id=randomUUID();
      if(kind==='create'){
        const currency=input.currency as Currency,amount=advanceUnits(input.amount,currency,true);
        const duplicate=h.funds.some(f=>f.kind===input.kind&&f.currency===currency&&f.sourceReference===input.sourceReference);
        if(duplicate) return fail('المستند المصدر مستخدم سابقاً؛ استرجع إيصال العملية الأصلية');
        if(input.kind==='credit'&&(h.returnCredits.some(c=>c.id===input.sourceReference)||h.returns.some(d=>d.id===input.sourceReference)))return fail('ائتمان المرتجع له أصل مستقل؛ لا تنشئ سلفة ثانية بالمصدر نفسه');
        const posting=input.kind==='cash_advance'?await cash(tx,user,id,currency,amount,'out',input.reason,input.effectiveDate):{};
        await tx.insert(funds).values({id,...user,supplierId:supplier.id,kind:input.kind,currency,amount:formatUnits(amount,currency),effectiveDate:input.effectiveDate,sourceReference:input.sourceReference,reason:input.reason,...posting});
        return {id,state:'committed',currency,amount:formatUnits(amount,currency),cashEffect:input.kind==='cash_advance'?`-${formatUnits(amount,currency)}`:'0',...posting};
      }
      if(kind==='adoptPartyAdvance'){
        const {a,v,t,proof,ledger,reference}=await partySource(tx,user,input),currency=proof.currency,amount=proof.units;
        if(h.funds.some(f=>f.partyAdvanceId===reference.partyAdvanceId)) return fail('سبق نقل هذه السلفة');
        if(input.expectedRemaining!==undefined&&advanceUnits(input.expectedRemaining,currency)!==amount)return fail('تغير متبقي سلفة الطرف؛ أعد المعاينة');
        await tx.update(t.advances).set({remaining:formatUnits(0n,currency)}).where(and(eq(t.advances.storeId,user.storeId),eq(t.advances.id,a.id)));
        await tx.insert(t.settlements).values({id,storeId:user.storeId,userId:user.userId,partyId:a.partyId,kind:'supplier_transfer',currency,amount:formatUnits(amount,currency),advanceId:a.id,voucherId:v.id,effectiveDate:input.effectiveDate,reason:input.reason});
        await tx.insert(funds).values({id,storeId:user.storeId,userId:user.userId,supplierId:supplier.id,kind:'party_transfer',...reference,partyId:a.partyId,currency,amount:formatUnits(amount,currency),effectiveDate:input.effectiveDate,reason:input.reason,cashTransactionId:v.cashTransactionId,journalEntryId:v.journalEntryId});
        return {id,state:'committed',currency,amount:formatUnits(amount,currency),cashEffect:'0',sourceLedger:ledger,partyAdvanceId:a.id,sourceVoucherId:v.id,sourceCashTransactionId:v.cashTransactionId,sourceJournalEntryId:v.journalEntryId};
      }
      if(kind==='reviewHistoricalPayment'||kind==='reverseHistoricalReview'){
        const payment=h.payments.find(p=>p.id===input.paymentId);
        if(!payment)throw new TRPCError({code:'NOT_FOUND',message:'الدفعة الأصلية غير موجودة للمورد في متجرك'});
        if(h.preturnLinks.some(l=>l.paymentId===payment.id))return fail('الدفعة مرتبطة بمصالحة مرتجع مثبتة؛ لا تُراجع أو تخصص ثانية');
        if(payment.paymentDate>input.effectiveDate||h.reversals.some(r=>r.payment.id===payment.id))return fail('الدفعة التاريخية معكوسة أو أحدث من تاريخ المراجعة');
        if(h.events.some(e=>e.fundId===payment.id&&[historicalReviewKind,historicalReviewReversalKind].includes(e.kind)&&e.effectiveDate>input.effectiveDate))return fail('تاريخ المراجعة يسبق حركة مراجعة لاحقة');
        const cashRows=await tx.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId,user.storeId),eq(schema.cashRegisterTransactions.referenceType,'supplier_payment'),eq(schema.cashRegisterTransactions.referenceId,payment.id))).for('update');
        const journalRows=await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId,user.storeId),eq(schema.journalEntries.referenceType,'supplier_payment'),eq(schema.journalEntries.referenceId,payment.id))).for('update');
        const source=verifyHistoricalPaymentEvidence(payment,user.storeId,supplier.id,cashRows,journalRows),currency=source.currency;
        const ledger=commercialStatement(h),balance=signedUnits((currency==='IQD'?supplier.balanceIQD:supplier.balanceUSD)??fail('رصيد المورد مفقود'),currency);
        if(signedUnits(ledger.totalsByCurrency[currency].current,currency)!==balance)return fail('رصيد المورد لا يطابق المستندات؛ لا مراجعة قبل المطابقة');
        const reviewed=historicalReviewAttributions(h,businessDate());
        if(kind==='reverseHistoricalReview'){
          const original=h.events.find(e=>e.id===input.eventId&&e.kind===historicalReviewKind&&e.fundId===payment.id);
          if(!original||reviewed.get(payment.id)?.event.id!==original.id)return fail('المراجعة غير موجودة أو سبق عكسها');
          readHistoricalReview(original);
          await tx.insert(events).values({id,storeId:user.storeId,userId:user.userId,supplierId:supplier.id,fundId:payment.id,kind:historicalReviewReversalKind,currency,amount:source.amount,effectiveDate:input.effectiveDate,reversalOf:original.id,reason:input.reason});
          return {id,state:'committed',reversalOf:original.id,paymentId:payment.id,currency,amount:source.amount,cashEffect:'0',payableEffect:'0'};
        }
        if(JSON.stringify(source)!==JSON.stringify(input.expectedSource))return fail('تغيرت لقطة الدفعة التاريخية؛ أعد المعاينة');
        const state=invoiceSnapshots(h,input.effectiveDate),current=invoiceSnapshots(h,businessDate());
        if(reviewed.has(payment.id)||!state.unassigned.some(p=>p.id===payment.id)||!current.unassigned.some(p=>p.id===payment.id))return fail('الدفعة منسوبة سابقاً؛ لا تخصيص مزدوج');
        if(!Array.isArray(input.targets)||!input.targets.length||input.targets.length>50||new Set(input.targets.map((t:any)=>t.purchaseId)).size!==input.targets.length)return fail('فواتير المراجعة مفقودة أو مكررة');
        const targets=input.targets.map((target:any)=>{
          const invoice=state.invoices.find(i=>i.purchaseId===target.purchaseId),live=current.invoices.find(i=>i.purchaseId===target.purchaseId);
          if(!invoice||!live||invoice.currency!==currency||live.currency!==currency)return fail('الفاتورة لا تخص المورد أو عملتها مختلفة');
          const amount=advanceUnits(target.amount,currency,true);
          if(advanceUnits(target.expectedRemaining,currency)!==invoice.remaining||amount>invoice.remaining||amount>live.remaining)return fail('تغير متبقي فاتورة المراجعة أو تجاوزته الدفعة');
          if(typeof target.documentReference!=='string'||target.documentReference.trim().length<3||target.documentReference.length>128)return fail('أدخل مرجع المستند الذي راجعته لكل فاتورة؛ لا استنتاج تلقائي');
          return {purchaseId:invoice.purchaseId,amount:formatUnits(amount,currency),documentReference:target.documentReference.trim()};
        });
        const review:HistoricalPaymentReview={version:1,reason:input.reason,source,targets};
        const event={id,storeId:user.storeId,userId:user.userId,supplierId:supplier.id,fundId:payment.id,kind:historicalReviewKind,currency,amount:source.amount,effectiveDate:input.effectiveDate,reason:JSON.stringify(review)};
        readHistoricalReview(event);
        await tx.insert(events).values(event);
        return {id,state:'committed',paymentId:payment.id,currency,amount:source.amount,cashEffect:'0',payableEffect:'0',sourceCashTransactionId:source.cashTransactionId,sourceJournalEntryId:source.journalEntryId};
      }
      const f=h.funds.find(f=>f.id===input.fundId);
      if(!f) throw new TRPCError({code:'NOT_FOUND',message:'السلفة غير موجودة للمورد في متجرك'});
      const currency=f.currency as Currency,available=availableAdvance(f,h.events);
      if(h.events.some(e=>e.fundId===f.id&&e.kind==='fund_reversal')) return fail('أصل السلفة معكوس؛ لا حركات جديدة عليه');
      if(input.effectiveDate<f.effectiveDate||h.events.some(e=>e.fundId===f.id&&e.effectiveDate>input.effectiveDate)) return fail('التاريخ يسبق أصل السلفة أو آخر حركة؛ لا ترحيل رجعي يفسد التخصيصات');
      if(kind==='allocate'){
        const state=invoiceSnapshots(h,input.effectiveDate);
        const current=invoiceSnapshots(h,businessDate());
        if(state.unassigned.some(p=>p.paymentCurrency===currency)||current.unassigned.some(p=>p.paymentCurrency===currency)) return fail('توجد مدفوعات عامة غير منسوبة لفواتير؛ لا يمكن إثبات المتبقي الحالي لهذه العملة');
        const ledger=commercialStatement(h),balance=advanceUnits((currency==='IQD'?supplier.balanceIQD:supplier.balanceUSD)??0,currency);
        if(signedUnits(ledger.totalsByCurrency[currency].current,currency)!==balance) return fail('رصيد المورد لا يطابق المستندات؛ راجع الافتتاحي');
        const requested=input.targets.map((t:any)=>{
          const invoice=state.invoices.find(i=>i.purchaseId===t.purchaseId);
          if(!invoice||invoice.currency!==currency) return fail('الفاتورة لا تخص المورد أو عملتها مختلفة');
          const live=current.invoices.find(i=>i.purchaseId===t.purchaseId);
          if(!live||advanceUnits(t.amount,currency,true)>live.remaining) return fail('التخصيص يتجاوز المتبقي الحالي بعد حركات لاحقة');
          if(advanceUnits(t.expectedRemaining,currency)!==invoice.remaining) return fail('تغير المتبقي الحالي للفاتورة؛ أعد المعاينة');
          return {purchaseId:invoice.purchaseId,units:advanceUnits(t.amount,currency,true)};
        });
        const snapshot=id,proof=(ref:string)=>({storeId:user.storeId,supplierId:supplier.id,snapshotVersion:snapshot,evidenceRef:ref});
        let plan;
        try { plan=reviewSupplierAdvanceAllocation({storeId:user.storeId,supplierId:supplier.id,expectedSnapshotVersion:snapshot},{currency,priorPayment:{paymentRef:f.id,purpose:'supplier-advance',currency,paidUnits:advanceUnits(f.amount,currency),previouslyAllocatedUnits:advanceUnits(f.amount,currency)-available,refundedUnits:0n,reversed:false,evidence:proof(f.id),consumptionEvidence:proof('events')},selectedEligibility:{treatment:'unallocated-supplier-advance',evidence:proof('approved-policy')},invoices:state.invoices.filter(i=>i.currency===currency).map(i=>({purchaseId:i.purchaseId,currency,obligationUnits:i.total,paidAtPurchaseUnits:i.paid,subsequentPaidUnits:i.applied+i.historical,supplierCreditUnits:0n,evidence:proof(i.purchaseId),priorPaymentsEvidence:proof('payments')})),allocations:requested}); }
        catch(e){return fail(e instanceof Error?e.message:'تخصيص غير صالح');}
        const amount=plan.allocatedUnits;
        if(amount<=0n||amount>balance) return fail('التخصيص يتجاوز الرصيد المثبت للمورد');
        await tx.insert(events).values({id,...user,supplierId:supplier.id,fundId:f.id,kind:'allocation',currency,amount:formatUnits(amount,currency),effectiveDate:input.effectiveDate,reason:input.reason});
        for(const target of requested){
          const paymentId=randomUUID();
          await tx.insert(schema.supplierPayments).values({id:paymentId,storeId:user.storeId,supplierId:supplier.id,paymentDate:input.effectiveDate,paymentCurrency:currency,amountOriginal:formatUnits(target.units,currency),amountUSD:currency==='USD'?formatUnits(target.units,currency):'0.00',paymentMethod:'party_allocation',reference:id,notes:JSON.stringify({kind:'v2_supplier_advance_allocation',fundId:f.id,eventId:id,purchaseId:target.purchaseId,cashEffect:'0'})});
          await tx.insert(allocations).values({id:randomUUID(),storeId:user.storeId,supplierId:supplier.id,fundId:f.id,eventId:id,purchaseId:target.purchaseId,paymentId,currency,amount:formatUnits(target.units,currency)});
        }
        await setBalance(tx,user,supplier,currency,balance-amount);
        return {id,state:'committed',currency,amount:formatUnits(amount,currency),remaining:formatUnits(available-amount,currency),cashEffect:'0'};
      }
      if(kind==='reverseAllocation'){
        const original=h.events.find(e=>e.id===input.eventId&&e.fundId===f.id&&e.kind==='allocation');
        if(!original||h.events.some(e=>e.reversalOf===original.id)) return fail('التخصيص غير موجود أو سبق عكسه');
        const legs=h.legs.filter(l=>l.eventId===original.id),amount=advanceUnits(original.amount,currency);
        if(!legs.length||legs.some(l=>l.currency!==currency||l.fundId!==f.id)||new Set(legs.map(l=>l.purchaseId)).size!==legs.length||sum(legs.map(l=>advanceUnits(l.amount,currency)))!==amount||available+amount>advanceUnits(f.amount,currency)) return fail('تفاصيل تخصيص السلفة غير متطابقة');
        const balance=advanceUnits((currency==='IQD'?supplier.balanceIQD:supplier.balanceUSD)??0,currency);
        const ledger=commercialStatement(h);
        if(signedUnits(ledger.totalsByCurrency[currency].current,currency)!==balance)return fail('رصيد المورد لا يطابق المستندات؛ لا عكس قبل المطابقة');
        for(const leg of legs){
          const p=h.payments.find(p=>p.id===leg.paymentId);
          if(!p||p.paymentMethod!=='party_allocation'||p.cashTransactionId||p.journalEntryId||p.reference!==original.id||p.paymentCurrency!==currency||advanceUnits(p.amountOriginal,currency)!==advanceUnits(leg.amount,currency)||h.reversals.some(r=>r.payment.id===p.id)) return fail('دفعة تخصيص مفقودة أو معكوسة؛ لا عكس تلقائي');
          await tx.insert(schema.financialReversals).values({id:randomUUID(),storeId:user.storeId,sourceType:'supplier_payment',sourceId:p.id,reversalDate:input.effectiveDate,reason:input.reason,amountIQD:currency==='IQD'?Number(leg.amount):0,amountUSD:currency==='USD'?leg.amount:'0.00',reversedBy:user.userId});
        }
        await setBalance(tx,user,supplier,currency,balance+amount);
        await tx.insert(events).values({id,...user,supplierId:supplier.id,fundId:f.id,kind:'allocation_reversal',currency,amount:original.amount,effectiveDate:input.effectiveDate,reversalOf:original.id,reason:input.reason});
        return {id,state:'committed',reversalOf:original.id,currency,remaining:formatUnits(available+amount,currency),cashEffect:'0'};
      }
      if(kind==='refund'||kind==='reverseFund'||kind==='reverseRefund'){
        let amount:bigint,eventKind:string,reversalOf:string|undefined,direction:'in'|'out'='in';
        if(kind==='reverseRefund'){
          const original=h.events.find(e=>e.id===input.eventId&&e.fundId===f.id&&e.kind==='refund');
          if(!original||h.events.some(e=>e.reversalOf===original.id)) return fail('الرد غير موجود أو سبق عكسه');
          amount=advanceUnits(original.amount,currency);eventKind='refund_reversal';reversalOf=original.id;direction='out';
          if(available+amount>advanceUnits(f.amount,currency)) return fail('عكس الرد يتجاوز أصل السلفة');
        }else{
          amount=kind==='refund'?advanceUnits(input.amount,currency,true):advanceUnits(f.amount,currency);
          eventKind=kind==='refund'?'refund':'fund_reversal';
          if(amount>available||h.events.some(e=>e.fundId===f.id&&e.kind==='fund_reversal')) return fail('المبلغ يتجاوز السلفة غير المخصصة؛ اعكس التخصيصات والرد أولاً');
          if(kind==='reverseFund'&&f.kind==='party_transfer') return fail('سلفة الطرف المنقولة ترد نقداً ولا تعكس سند الطرف تلقائياً');
        }
        const posting=eventKind==='fund_reversal'&&f.kind==='credit'?{}:await cash(tx,user,id,currency,amount,direction,input.reason,input.effectiveDate);
        await tx.insert(events).values({id,...user,supplierId:supplier.id,fundId:f.id,kind:eventKind,currency,amount:formatUnits(amount,currency),effectiveDate:input.effectiveDate,reason:input.reason,reversalOf,...posting});
        return {id,state:'committed',currency,amount:formatUnits(amount,currency),remaining:formatUnits(direction==='out'?available+amount:available-amount,currency),cashEffect:'cashTransactionId' in posting?`${direction==='out'?'-':''}${formatUnits(amount,currency)}`:'0',...posting};
      }
      return fail('عملية سلفة غير معروفة');
    });
}
/** Same fund/event authority as allocation and refund. No invoice is required, no
 * automatic netting, and no optional-table reads when the capability is OFF. */
export async function advancesExposure(user:Actor,input:{supplierIds:string[];dateFrom?:string;dateTo?:string}){
  requireV2(user.storeId,'advances');
  return db.transaction(async tx=>{
    await lockStoreFinance(user.storeId,tx);
    return advancesExposureInTx(tx,user,input);
  });
}
/** Caller owns its snapshot/transaction. Pure reads: no transaction, lock,
 * settlement or cash posting. Projects xm_v2_advances_funds ONLY, not remaining
 * Party advances. A transferred Party source must have zero remaining and an
 * exact persisted transfer leg, otherwise fail closed rather than double count. */
export async function advancesExposureInTx(tx:Tx,user:Actor,input:{supplierIds:string[];dateFrom?:string;dateTo?:string},loaded?:History){
  requireV2(user.storeId,'advances');
  if(!Array.isArray(input.supplierIds)||input.supplierIds.length<1||input.supplierIds.length>200||input.supplierIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(id)))return fail('مصادر الموردين غير صالحة');
  const now=businessDate();
  if([input.dateFrom,input.dateTo].some(d=>d!==undefined&&(!isCanonicalBusinessDate(d)||d>now))||input.dateFrom&&input.dateTo&&input.dateFrom>input.dateTo)return fail('فترة كشف السلف غير صالحة');
  const items=[];
  for(const supplierId of [...new Set(input.supplierIds)].sort()){
    const supplier=await supplierRow(tx,user,supplierId,false);
    const own=loaded?.funds??await tx.select().from(funds).where(and(eq(funds.storeId,user.storeId),eq(funds.supplierId,supplier.id)));
    const history=loaded?.events??await tx.select().from(events).where(and(eq(events.storeId,user.storeId),eq(events.supplierId,supplier.id)));
    if(new Set(own.map(f=>f.id)).size!==own.length||own.some(f=>f.storeId!==user.storeId||f.supplierId!==supplier.id||!['IQD','USD'].includes(f.currency)||!['cash_advance','credit','party_transfer'].includes(f.kind)||!isCanonicalBusinessDate(f.effectiveDate)||f.effectiveDate>businessDate()||(f.kind!=='party_transfer'&&(f.partyId||f.partyAdvanceId))))return fail('هوية أصل السلفة أو عملتها غير مثبتة');
    if(history.some(e=>e.storeId!==user.storeId||e.supplierId!==supplier.id||!isCanonicalBusinessDate(e.effectiveDate)||e.effectiveDate>businessDate()||(![historicalReviewKind,historicalReviewReversalKind].includes(e.kind)&&!own.some(f=>f.id===e.fundId))))return fail('حركة سلفة بلا أصل مثبت للمورد');
    if(new Set(history.map(e=>e.id)).size!==history.length)return fail('حركة سلفة مكررة');
    for(const e of history.filter(e=>['allocation_reversal','refund_reversal'].includes(e.kind))){
      const original=history.find(o=>o.id===e.reversalOf),kind=e.kind==='allocation_reversal'?'allocation':'refund';
      if(!e.reversalOf||!original||original.kind!==kind||original.fundId!==e.fundId||original.currency!==e.currency||original.effectiveDate>e.effectiveDate||advanceUnits(original.amount,e.currency as Currency)!==advanceUnits(e.amount,e.currency as Currency)||history.filter(x=>x.reversalOf===original.id).length!==1)return fail('عكس السلفة لا يطابق أصله أو مكرر');
    }
    for(const partyId of new Set(own.map(f=>f.partyId).filter((id):id is string=>!!id)))await supplierParty(tx,user,partyId,supplier.id,false,false);
    for(const f of own.filter(f=>f.kind==='party_transfer')){
      if(!f.partyId||!f.partyAdvanceId||!f.sourceReference)return fail('مرجع سلفة الطرف المنقولة مفقود');
      const ledger:AdvanceSourceLedger=f.partyAdvanceId.startsWith('v2:')||f.partyAdvanceId.startsWith('v2h:')?'v2':'legacy',t=sourceTables(ledger,user);
      const voucherId=ledger==='v2'?f.sourceReference.slice(3):f.sourceReference;
      const [a]=await tx.select().from(t.advances).where(and(eq(t.advances.storeId,user.storeId),eq(t.advances.partyId,f.partyId),eq(t.advances.voucherId,voucherId))).limit(1);
      const [v]=await tx.select().from(t.vouchers).where(and(eq(t.vouchers.storeId,user.storeId),eq(t.vouchers.id,voucherId))).limit(1);
      const legs=await tx.select().from(t.settlements).where(and(eq(t.settlements.storeId,user.storeId),eq(t.settlements.advanceId,a?.id??'missing')));
      const reversed=await tx.select().from(t.vouchers).where(and(eq(t.vouchers.storeId,user.storeId),eq(t.vouchers.reversalOf,voucherId)));
      const transfer=legs.filter(l=>l.kind==='supplier_transfer'&&l.id===f.id);
      if(!a||!v||partyAdvanceReference(ledger,a.id,v.id).partyAdvanceId!==f.partyAdvanceId||a.partyId!==f.partyId||a.direction!=='out'||a.currency!==f.currency||advanceUnits(a.remaining,f.currency as Currency)!==0n||v.partyKey!==`party:${f.partyId}`||v.kind!=='advance'||v.direction!=='out'||v.currency!==f.currency||v.reversalOf||reversed.length||v.cashTransactionId!==f.cashTransactionId||v.journalEntryId!==f.journalEntryId||transfer.length!==1||transfer[0].partyId!==f.partyId||transfer[0].voucherId!==v.id||transfer[0].currency!==f.currency||transfer[0].effectiveDate!==f.effectiveDate||transfer[0].reversalOf||advanceUnits(transfer[0].amount,f.currency as Currency)!==advanceUnits(f.amount,f.currency as Currency))return fail('سلفة المورد تتداخل مع أصل الطرف أو دليل النقل غير متطابق');
      // Reconstruct the source immediately before the transfer from its complete
      // immutable consumption history, not from a guessed zero remaining field.
      reviewPartyAdvanceSource({storeId:user.storeId,partyId:f.partyId,effectiveDate:f.effectiveDate,advance:{...a,remaining:f.amount},voucher:v,reversed:false,settlements:partyTransferConsumption(legs.filter(l=>l.id!==f.id),f.effectiveDate,{storeId:user.storeId,partyId:f.partyId,advanceId:a.id,currency:a.currency})});
    }
    const returnsAvailable=v2Enabled(user.storeId,'preturn');
    const documents=returnsAvailable?loaded?.returns??await tx.select().from(preturnDocuments).where(and(eq(preturnDocuments.storeId,user.storeId),eq(preturnDocuments.supplierId,supplier.id))):[];
    const credits=returnsAvailable?loaded?.returnCredits??await tx.select().from(preturnCredits).where(and(eq(preturnCredits.storeId,user.storeId),eq(preturnCredits.supplierId,supplier.id))):[];
    const creditLegs=returnsAvailable?loaded?.returnAllocations??await tx.select().from(preturnAllocations).where(eq(preturnAllocations.storeId,user.storeId)):[];
    const purchases=returnsAvailable?loaded?.purchases??await tx.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.storeId,user.storeId),eq(schema.supplierPurchases.supplierId,supplier.id))):[];
    const projection=advanceAssetProjection({funds:own,events:history,returns:documents,returnCredits:credits,returnAllocations:creditLegs.filter(l=>credits.some(c=>c.id===l.creditId)),purchases},input,returnsAvailable);
    items.push({supplierId:supplier.id,available:Object.fromEntries((['IQD','USD'] as const).map(c=>[c,projection.advances[c].current])) as Record<Currency,string>,...projection});
  }
  return {items,policy:'independent-asset; no automatic offset' as const};
}
type AssetHistory={funds:any[];events:any[];returns:any[];returnCredits:any[];returnAllocations:any[];purchases:any[]};
export type AdvanceAssetSource={eventKey:string;section:string;sourceId:string;ref:string;eventDate:string;label:string;currency:Currency;amount:string;remaining:string|null;currentRemaining:string|null;side:null;paid:null;method:string;reversalOf:string|null;incomplete:number;copies:number;financialSourceType:null;financialSourceId:null;sellerDocumentId:null};
/** Assets never enter supplier payable or native claim totals. Each source retains
 * its native ID, period remainder and current remainder, including dated reversals. */
export function advanceAssetProjection(h:AssetHistory,range:{dateFrom?:string;dateTo?:string}={},returnsAvailable=true){
  const now=businessDate(),asOf=range.dateTo??now,before=range.dateFrom?previousDate(range.dateFrom):undefined;
  if(new Set(h.returnCredits.map(c=>c.id)).size!==h.returnCredits.length||new Set(h.returnCredits.map(c=>c.documentId)).size!==h.returnCredits.length||h.returns.some(d=>creditUnits(d.futureUnits)>0n&&!h.returnCredits.some(c=>c.documentId===d.id)))return fail('أصل ائتمان المرتجع مفقود أو مكرر');
  if(h.funds.some(f=>f.kind==='credit'&&(h.returnCredits.some(c=>c.id===f.sourceReference)||h.returns.some(d=>d.id===f.sourceReference))))return fail('ائتمان المرتجع مكرر كأصل سلفة؛ لا تعتمد الصافي قبل مراجعة المصدر');
  for(const credit of h.returnCredits)availableReturnCredit(credit,h.returns,h.returnAllocations,h.purchases);
  const advances={} as Record<Currency,{opening:string;closing:string;current:string}>,returnCredits={} as typeof advances,totalAssets={} as Record<Currency,{opening:string|null;closing:string|null;current:string|null}>;
  for(const currency of ['IQD','USD'] as const){
    const funds=h.funds.filter(f=>f.currency===currency),credits=h.returnCredits.filter(c=>c.currency===currency);
    const fundAt=(date?:string)=>sum(funds.map(f=>availableAdvance(f,h.events,date))),creditAt=(date?:string)=>sum(credits.map(c=>availableReturnCredit(c,h.returns,h.returnAllocations,h.purchases,date)));
    const a={opening:before?fundAt(before):0n,closing:fundAt(asOf),current:fundAt(now)},c={opening:before?creditAt(before):0n,closing:creditAt(asOf),current:creditAt(now)};
    advances[currency]={opening:formatUnits(a.opening,currency),closing:formatUnits(a.closing,currency),current:formatUnits(a.current,currency)};
    returnCredits[currency]={opening:formatUnits(c.opening,currency),closing:formatUnits(c.closing,currency),current:formatUnits(c.current,currency)};
    totalAssets[currency]={opening:returnsAvailable?formatUnits(a.opening+c.opening,currency):null,closing:returnsAvailable?formatUnits(a.closing+c.closing,currency):null,current:returnsAvailable?formatUnits(a.current+c.current,currency):null};
  }
  const sources:AdvanceAssetSource[]=[];
  const add=(eventKey:string,section:string,sourceId:string,ref:string,eventDate:string,label:string,currency:Currency,amount:string,remaining:string|null=null,currentRemaining:string|null=null,reversalOf:string|null=null)=>sources.push({eventKey,section,sourceId,ref,eventDate,label,currency,amount,remaining,currentRemaining,side:null,paid:null,method:'independent_asset',reversalOf,incomplete:0,copies:1,financialSourceType:null,financialSourceId:null,sellerDocumentId:null});
  for(const f of h.funds){
    const currency=f.currency as Currency;
    add(`supplier-advance:${f.id}`,'supplier_advance',f.id,f.sourceReference,f.effectiveDate,f.kind,currency,f.amount,formatUnits(availableAdvance(f,h.events,asOf),currency),formatUnits(availableAdvance(f,h.events,now),currency));
    for(const e of h.events.filter(e=>e.fundId===f.id&&![historicalReviewKind,historicalReviewReversalKind].includes(e.kind)))add(`supplier-advance-event:${e.id}`,'supplier_advance_event',e.id,f.id,e.effectiveDate,e.kind,currency,e.amount,null,null,e.reversalOf?`supplier-advance-event:${e.reversalOf}`:null);
  }
  for(const c of h.returnCredits){
    const d=h.returns.find(d=>d.id===c.documentId)!,currency=c.currency as Currency;
    add(`supplier-return-credit:${c.id}`,'supplier_return_credit',c.id,d.id,d.effectiveDate,`ائتمان مرتجع — فاتورة ${d.purchaseId}`,currency,formatUnits(creditUnits(c.totalUnits),currency),formatUnits(availableReturnCredit(c,h.returns,h.returnAllocations,h.purchases,asOf),currency),formatUnits(availableReturnCredit(c,h.returns,h.returnAllocations,h.purchases,now),currency));
    if(d.reversalId)add(`supplier-return-credit-reversal:${d.reversalId}`,'supplier_return_credit_event',d.reversalId,c.id,d.reversalDate,'عكس أصل ائتمان المرتجع',currency,formatUnits(creditUnits(c.totalUnits),currency),null,null,`supplier-return-credit:${c.id}`);
    for(const l of h.returnAllocations.filter(l=>l.creditId===c.id)){
      add(`supplier-return-credit-allocation:${l.id}`,'supplier_return_credit_event',l.id,c.id,l.effectiveDate,`تخصيص إلى فاتورة ${l.purchaseId}`,currency,formatUnits(creditUnits(l.units),currency));
      if(l.reversalId)add(`supplier-return-credit-allocation-reversal:${l.reversalId}`,'supplier_return_credit_event',l.reversalId,c.id,l.reversalDate,'عكس تخصيص ائتمان المرتجع',currency,formatUnits(creditUnits(l.units),currency),null,null,`supplier-return-credit-allocation:${l.id}`);
    }
  }
  return {advances,returnCredits,totalAssets,returnCreditsAvailable:returnsAvailable,complete:returnsAvailable,missingSources:returnsAvailable?[]:['supplier_return_credits'],sources:sources.filter(s=>(!range.dateFrom||s.eventDate>=range.dateFrom)&&s.eventDate<=asOf).sort((a,b)=>b.eventDate.localeCompare(a.eventDate)||b.eventKey.localeCompare(a.eventKey)),asOf,currentAsOf:now};
}
async function setBalance(tx:Tx,user:Actor,supplier:any,currency:Currency,amount:bigint){
  advanceUnits(formatUnits(amount,currency),currency);
  await tx.update(schema.suppliers).set(currency==='IQD'?{balanceIQD:Number(amount),updatedAt:new Date()}:{balanceUSD:formatUnits(amount,currency),updatedAt:new Date()}).where(and(eq(schema.suppliers.storeId,user.storeId),eq(schema.suppliers.id,supplier.id)));
}
/** Read-only eligibility preview; no invented source IDs and no new cash or journal. */
export async function advancesPartySources(user:Actor,input:{supplierId:string;effectiveDate:string}){
  requireV2(user.storeId,'advances');
  return db.transaction(async tx=>{
    await lockStoreFinance(user.storeId,tx);
    const supplier=await supplierRow(tx,user,input.supplierId);
    const links=await tx.select().from(xmPartyLinks).where(and(eq(xmPartyLinks.storeId,user.storeId),eq(xmPartyLinks.sourceKey,`supplier:${supplier.id}`))).for('update');
    if(!links.length)return {items:[],hasMore:false,ineligibleCount:0};
    if(links.length!==1||links[0].role!=='supplier')return fail('رابط المورد بالطرف غير حصري');
    const partyId=links[0].partyId;await supplierParty(tx,user,partyId,supplier.id,false);
    const adopted=await tx.select().from(funds).where(and(eq(funds.storeId,user.storeId),eq(funds.supplierId,supplier.id)));
    const items:{sourceLedger:AdvanceSourceLedger;partyId:string;partyAdvanceId:string;voucherId:string;currency:Currency;amount:string;remaining:string;effectiveDate:string;cashTransactionId:string;journalEntryId:string}[]=[];
    let hasMore=false,ineligibleCount=0;
    const ledgers:AdvanceSourceLedger[]=[];
    if(partyFinanceEnabled())ledgers.push('legacy');
    if(v2Enabled(user.storeId,'party'))ledgers.push('v2');
    for(const sourceLedger of ledgers){
      const t=sourceTables(sourceLedger,user);
      const rows=await tx.select().from(t.advances).where(and(eq(t.advances.storeId,user.storeId),eq(t.advances.partyId,partyId),eq(t.advances.direction,'out'))).orderBy(t.advances.effectiveDate,t.advances.id).limit(201).for('update');
      hasMore=hasMore||rows.length>200;
      for(const a of rows.slice(0,200)){
        if(adopted.some(f=>f.partyAdvanceId===partyAdvanceReference(sourceLedger,a.id,a.voucherId).partyAdvanceId))continue;
        try{
          const {proof}=await partySource(tx,user,{partyId,partyAdvanceId:a.id,sourceLedger,effectiveDate:input.effectiveDate});
          items.push({sourceLedger,partyId,partyAdvanceId:a.id,voucherId:a.voucherId,currency:proof.currency,amount:proof.amount,remaining:proof.remaining,effectiveDate:a.effectiveDate,cashTransactionId:proof.cashTransactionId,journalEntryId:proof.journalEntryId});
        }catch(error){if(!(error instanceof TRPCError)||!['CONFLICT','BAD_REQUEST'].includes(error.code))throw error;ineligibleCount++;}
      }
    }
    return {items,hasMore,ineligibleCount};
  });
}
export async function advancesStatement(user:Actor,input:{supplierId:string;dateFrom?:string;dateTo?:string}){
  requireV2(user.storeId,'advances');
  return db.transaction(async tx=>{
    await lockStoreFinance(user.storeId,tx);
    const supplier=await supplierRow(tx,user,input.supplierId),h=await loadHistory(tx,user,supplier.id);
    for(const partyId of new Set(h.funds.map(f=>f.partyId).filter((id):id is string=>!!id)))await supplierParty(tx,user,partyId,supplier.id,false);
    const payable=commercialStatement(h,{dateFrom:input.dateFrom,dateTo:input.dateTo});
    const now=businessDate(),asOf=input.dateTo??now,state=invoiceSnapshots(h,asOf);
    const exposure=(await advancesExposureInTx(tx,user,{supplierIds:[supplier.id],dateFrom:input.dateFrom,dateTo:input.dateTo},h)).items[0];
    const currentState=invoiceSnapshots(h,now);
    const assetByCurrency=exposure.advances;
    const currentInvoices=currentState.invoices.map(i=>({...i,total:formatUnits(i.total,i.currency),paidAtPurchase:formatUnits(i.paid,i.currency),allocated:formatUnits(i.applied,i.currency),historicalAllocated:formatUnits(i.historical,i.currency),historical:undefined,remaining:formatUnits(i.remaining,i.currency),paid:undefined,applied:undefined,overdue:i.remaining>0n&&!!i.dueDate&&i.dueDate<now,evidenceComplete:!currentState.unassigned.some(p=>p.paymentCurrency===i.currency)}));
    const currentFunds=h.funds.map(f=>({...f,remaining:formatUnits(availableAdvance(f,h.events,now),f.currency as Currency)}));
    // Explicit current previews are for commands only. Existing period fields and
    // legacy remaining semantics stay compatible; their dates are now unambiguous.
    const result=statementResult();
    const periodAllocations=h.legs.filter(l=>h.events.some(e=>e.id===l.eventId&&e.effectiveDate<=asOf&&(!input.dateFrom||e.effectiveDate>=input.dateFrom)));
    return {...result,funds:result.funds.map(f=>({...f,periodRemaining:formatUnits(availableAdvance(f,h.events,asOf),f.currency as Currency),remainingAsOf:now,periodAsOf:asOf})),exposure,currentInvoices,currentFunds,currentEvents:h.events.filter(e=>![historicalReviewKind,historicalReviewReversalKind].includes(e.kind)),periodAllocations,asOf,currentAsOf:now};
    function statementResult(){
    return {supplier:{id:supplier.id,name:supplier.name},payable,assetByCurrency,storedPayable:{IQD:supplier.balanceIQD,USD:supplier.balanceUSD},reconciliation:{IQD:payable.totalsByCurrency.IQD.current-Number(supplier.balanceIQD),USD:Math.round((payable.totalsByCurrency.USD.current-Number(supplier.balanceUSD))*100)/100},invoices:state.invoices.map(i=>({...i,total:formatUnits(i.total,i.currency),paidAtPurchase:formatUnits(i.paid,i.currency),allocated:formatUnits(i.applied,i.currency),historicalAllocated:formatUnits(i.historical,i.currency),historical:undefined,remaining:formatUnits(i.remaining,i.currency),paid:undefined,applied:undefined,overdue:i.remaining>0n&&!!i.dueDate&&i.dueDate<asOf,evidenceComplete:!state.unassigned.some(p=>p.paymentCurrency===i.currency)})),unassignedPayments:state.unassigned.map(p=>({id:p.id,currency:p.paymentCurrency,amount:p.amountOriginal,paymentDate:p.paymentDate,source:historicalPaymentSource(p)})),historicalReviews:h.events.filter(e=>e.kind===historicalReviewKind&&e.effectiveDate<=asOf&&(!input.dateFrom||e.effectiveDate>=input.dateFrom)).map(e=>({...e,review:readHistoricalReview(e),reversed:h.events.some(r=>r.kind===historicalReviewReversalKind&&r.reversalOf===e.id&&r.effectiveDate<=asOf),currentReversed:h.events.some(r=>r.kind===historicalReviewReversalKind&&r.reversalOf===e.id),paymentReversed:h.reversals.some(r=>r.payment.id===e.fundId&&r.reversal.reversalDate<=asOf),currentPaymentReversed:h.reversals.some(r=>r.payment.id===e.fundId)})),funds:h.funds.map(f=>({...f,remaining:formatUnits(availableAdvance(f,h.events),f.currency as Currency)})),events:h.events.filter(e=>![historicalReviewKind,historicalReviewReversalKind].includes(e.kind)&&(!input.dateFrom||e.effectiveDate>=input.dateFrom)&&(!input.dateTo||e.effectiveDate<=input.dateTo)),allocations:h.legs,policy:'independent-asset; no automatic offset; paidNow remains historical'};
    }
  });
}
