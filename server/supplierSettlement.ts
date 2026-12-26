import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { schema } from './db';
import { ledgerMinor } from './partyVouchers';
import { loadPurchaseCorrections, correctedPurchase } from './purchaseCorrection';
import { supplierOpening } from './supplierOpening';
import { advancesAllocations, advancesEvents } from '../drizzle/v2advances';
import { preturnDocuments, preturnCredits, preturnAllocations } from '../drizzle/v2preturn';
import { freightDocuments, freightLiabilities } from '../drizzle/v2freight';
import { v2Enabled } from './v2Gate';
import { advanceCommercialAdjustments } from './v2advancesCommercial';
import { decodePreturnPaymentLinks, PRETURN_PAYMENT_LINK } from './v2preturnEvidence';
import { historicalReviewAttributions } from './v4advancesHistorical';
import { validatePreturnAdvanceEvidence } from './v4preturnEligibility';
import { businessDate, isCanonicalBusinessDate } from '../shared/businessDate';

type Currency = 'IQD'|'USD';
const fail = (message = 'أدلة فواتير المورد غير متصالحة؛ لا تخصيص أو عكس قبل المراجعة'): never => {
  throw new TRPCError({ code: 'CONFLICT', message });
};
const money = (value: any, currency: Currency): bigint => {
  if (value === null || value === undefined) return fail('مبلغ مصدر المورد غير متاح');
  try { return ledgerMinor(value, currency); } catch { return fail(); }
};
export type SupplierSettlementHistory = {
  purchases:any[]; payments:any[]; reversals:any[]; terms:any[]; corrections:any[];
  links:any[]; advanceLinks:any[]; advanceEvents:any[]; commercial:any[];
  opening?:{IQD:number;USD:number;proofId:string};
};
export type SupplierInvoiceSettlement = { purchaseId:string;currency:Currency;total:bigint;paid:bigint;remaining:bigint;boundary:string };

/** Every paid unit has one persisted attribution, never FIFO/name/date matching.
 * A general historical payment remains ambiguous even when aggregate debt reconciles.
 * Refund/future return credit are not invoice reductions until explicitly allocated. */
export function supplierSettlementState(storeId:string,supplierId:string,currency:Currency,h:SupplierSettlementHistory) {
  const invoices:SupplierInvoiceSettlement[]=[];
  const principal=new Map<string,bigint>();
  const now=businessDate();
  const date=(d:any)=>{if(!isCanonicalBusinessDate(d)||d>now)return fail('تاريخ مصدر المورد غير صالح أو مستقبلي');return d as string;};
  const unique=(rows:any[])=>{if(new Set(rows.map(r=>r.id)).size!==rows.length)return fail();};
  unique(h.purchases);unique(h.payments);unique(h.reversals);unique(h.terms);
  for(const p of h.purchases) {
    const c=p.purchaseCurrency??'IQD';
    if(p.storeId!==storeId||p.supplierId!==supplierId||!['IQD','USD'].includes(c)||!['in_stock','sold','used','in_maintenance','pending_maintenance','voided'].includes(p.status))return fail();
    date(p.purchaseDate);
    const unit=money(p.priceOriginal,c as Currency)||money(c==='USD'?p.priceUSD:p.priceIQD,c as Currency);
    const quantity=p.quantity||1;
    if(unit<0n||!Number.isSafeInteger(quantity)||quantity<=0)return fail();
    correctedPurchase(p,h.corrections);
    let total=p.status==='voided'?0n:unit*BigInt(quantity);
    let boundary=p.purchaseDate;
    for(const a of [...h.corrections.map(c=>({...c,deltaUnits:money(c.delta,c.currency)})),...h.commercial].filter(a=>a.purchaseId===p.id)) {
      if(a.currency!==c)return fail();
      const d=date(a.effectiveDate);boundary=boundary>d?boundary:d;
      total+=a.deltaUnits;
    }
    if(total<0n)return fail();
    principal.set(p.id,total);
    if(c===currency)invoices.push({purchaseId:p.id,currency,total,paid:0n,remaining:total,boundary});
  }
  for(const a of [...h.corrections,...h.commercial])if(!principal.has(a.purchaseId))return fail();
  validatePreturnAdvanceEvidence(storeId,supplierId,h.advanceLinks,h.advanceEvents,h.payments);
  const reviewed=historicalReviewAttributions({events:h.advanceEvents,payments:h.payments},now);
  let balance=money(h.opening?.[currency]??0,currency)+invoices.reduce((n,i)=>n+i.total,0n);
  const ambiguous:string[]=[];
  for(const payment of h.payments) {
    if(payment.storeId!==storeId||payment.supplierId!==supplierId||!['IQD','USD'].includes(payment.paymentCurrency))return fail();
    const c=payment.paymentCurrency as Currency,units=money(payment.amountOriginal,c),paymentDate=date(payment.paymentDate);
    if(units<0n)return fail();
    const reversals=h.reversals.filter(r=>r.sourceId===payment.id);
    if(reversals.length>1)return fail('دفعة المورد لها أكثر من عكس');
    for(const r of reversals)if(r.storeId!==storeId||r.sourceType!=='supplier_payment'||date(r.reversalDate)<paymentDate||money(r.amountIQD,'IQD')!==(c==='IQD'?units:0n)||money(r.amountUSD,'USD')!==(c==='USD'?units:0n))return fail();
    const terms=h.terms.filter(t=>t.supplierPaymentId===payment.id);
    const advances=h.advanceLinks.filter(l=>l.paymentId===payment.id);
    const links=h.links.filter(l=>l.paymentId===payment.id);
    const review=reviewed.get(payment.id);
    const families=[terms.length>0,advances.length>0,links.length>0,!!review].filter(Boolean).length;
    if(families>1||terms.length>1||advances.length>1)return fail('تكررت نسبة دفعة المورد بين المصادر');
    const attributed:{purchaseId:string;currency:string;units:bigint;effectiveDate:string}[]=[];
    for(const t of terms) {
      if(t.storeId!==storeId||t.sourceType!=='supplier'||t.currency!==c||money(t.paidNow,c)!==units)return fail();
      attributed.push({purchaseId:t.purchaseId,currency:t.currency,units,effectiveDate:paymentDate});
    }
    for(const l of advances)attributed.push({purchaseId:l.purchaseId,currency:l.currency,units:money(l.amount,c),effectiveDate:paymentDate});
    for(const l of links) {
      if(l.storeId!==storeId||l.supplierId!==supplierId||l.currency!==c)return fail();
      attributed.push({...l,units:BigInt(l.units),effectiveDate:date(l.effectiveDate)});
    }
    if(review)for(const t of review.review.targets)attributed.push({purchaseId:t.purchaseId,currency:c,units:money(t.amount,c),effectiveDate:date(review.event.effectiveDate)});
    const sum=attributed.reduce((n,a)=>n+a.units,0n);
    if(sum>units||new Set(attributed.map(a=>a.purchaseId)).size!==attributed.length)return fail();
    for(const a of attributed) {
      const purchase=h.purchases.find(p=>p.id===a.purchaseId);
      if(!purchase||(purchase.purchaseCurrency??'IQD')!==c||a.currency!==c||a.units<=0n||a.effectiveDate<paymentDate||a.effectiveDate<purchase.purchaseDate)return fail();
    }
    if(reversals.length){
      for(const a of attributed) {
        const invoice=invoices.find(i=>i.purchaseId===a.purchaseId);
        if(invoice)invoice.boundary=invoice.boundary>reversals[0].reversalDate?invoice.boundary:reversals[0].reversalDate;
      }
      continue;
    }
    if(c===currency) {
      balance-=units;
      if(sum!==units&&units>0n)ambiguous.push(payment.id);
      for(const a of attributed) {
        const invoice=invoices.find(i=>i.purchaseId===a.purchaseId)!;
        invoice.paid+=a.units;invoice.remaining-=a.units;
        invoice.boundary=invoice.boundary>a.effectiveDate?invoice.boundary:a.effectiveDate;
        if(invoice.remaining<0n)return fail('دفعة الفاتورة تتجاوز صافي أصلها');
      }
    }
  }
  for(const r of h.reversals)if(!h.payments.some(p=>p.id===r.sourceId))return fail();
  for(const t of h.terms) {
    const p=h.purchases.find(p=>p.id===t.purchaseId);
    if(!p||t.storeId!==storeId||t.sourceType!=='supplier'||t.currency!==(p.purchaseCurrency??'IQD')||money(t.paidNow,t.currency)<0n||money(t.paidNow,t.currency)>0n&&!t.supplierPaymentId||t.supplierPaymentId&&!h.payments.some(p=>p.id===t.supplierPaymentId))return fail();
  }
  for(const link of h.links)if(!h.payments.some(p=>p.id===link.paymentId))return fail();
  return {invoices,balance,ambiguous};
}

export function selectSupplierInvoice(state:ReturnType<typeof supplierSettlementState>,amount:bigint,purchaseId?:string) {
  if(state.ambiguous.length)return fail('توجد دفعات عامة غير منسوبة؛ راجع أصل الفواتير قبل التسوية');
  if(amount<=0n)return fail();
  const candidates=state.invoices.filter(i=>purchaseId?i.purchaseId===purchaseId:i.remaining>0n);
  if(candidates.length!==1)return fail('حدد فاتورة المورد الأصلية؛ المتبقي لا يثبت نسبة تسوية إجمالية');
  const invoice=candidates[0];
  if(amount>invoice.remaining)return fail('التسوية تتجاوز صافي متبقي الفاتورة الأصلية');
  return invoice;
}

/** Reads use the caller's transaction; optional modules are never queried while OFF. */
export async function loadSupplierSettlementHistory(tx:any,storeId:string,supplierId:string,write=true):Promise<SupplierSettlementHistory> {
  const read=async(table:any,where:any)=>{const q=tx.select().from(table).where(where);return write?await q.for('update'):await q;};
  const own=(t:any)=>and(eq(t.storeId,storeId),eq(t.supplierId,supplierId));
  const purchases=await read(schema.supplierPurchases,own(schema.supplierPurchases));
  const payments=await read(schema.supplierPayments,own(schema.supplierPayments));
  const paymentIds=new Set(payments.map((p:any)=>p.id));
  const reversals=(await read(schema.financialReversals,and(eq(schema.financialReversals.storeId,storeId),eq(schema.financialReversals.sourceType,'supplier_payment')))).filter((r:any)=>paymentIds.has(r.sourceId));
  const purchaseIds=new Set(purchases.map((p:any)=>p.id));
  const terms=(await read(schema.purchasePaymentTerms,and(eq(schema.purchasePaymentTerms.storeId,storeId),eq(schema.purchasePaymentTerms.sourceType,'supplier')))).filter((t:any)=>purchaseIds.has(t.purchaseId)||paymentIds.has(t.supplierPaymentId));
  const corrections=await loadPurchaseCorrections(tx,storeId,purchases.map((p:any)=>p.id));
  const opening=await supplierOpening(tx,storeId,supplierId);
  const audit=await read(schema.auditLog,and(eq(schema.auditLog.storeId,storeId),eq(schema.auditLog.action,PRETURN_PAYMENT_LINK)));
  const links=decodePreturnPaymentLinks(audit,storeId).filter((l:any)=>l.supplierId===supplierId||paymentIds.has(l.paymentId));
  const advanceLinks=v2Enabled(storeId,'advances')?await read(advancesAllocations,own(advancesAllocations)):[];
  const advanceEvents=v2Enabled(storeId,'advances')?await read(advancesEvents,own(advancesEvents)):[];
  const freight=v2Enabled(storeId,'freight')?await read(freightDocuments,own(freightDocuments)):[];
  const freightIds=new Set(freight.map((d:any)=>d.id));
  const freightLegs=v2Enabled(storeId,'freight')?(await read(freightLiabilities,eq(freightLiabilities.storeId,storeId))).filter((l:any)=>freightIds.has(l.documentId)):[];
  const returns=v2Enabled(storeId,'preturn')?await read(preturnDocuments,own(preturnDocuments)):[];
  const credits=v2Enabled(storeId,'preturn')?await read(preturnCredits,own(preturnCredits)):[];
  const allocations=v2Enabled(storeId,'preturn')?(await read(preturnAllocations,eq(preturnAllocations.storeId,storeId))).filter((l:any)=>credits.some((c:any)=>c.id===l.creditId)):[];
  if(freight.some((d:any)=>!['IQD','USD'].includes(d.currency)))return fail();
  for(const credit of credits) {
    const doc=returns.find((d:any)=>d.id===credit.documentId);
    const own=allocations.filter((l:any)=>l.creditId===credit.id);
    if(!doc||credit.currency!==doc.currency||!['active','reversed'].includes(credit.status)||credit.status!==(doc.status==='posted'?'active':'reversed')||BigInt(credit.totalUnits)!==BigInt(doc.futureUnits)||BigInt(credit.allocatedUnits)<0n||BigInt(credit.allocatedUnits)>BigInt(credit.totalUnits)||own.filter((l:any)=>!l.reversalId).reduce((n:bigint,l:any)=>n+BigInt(l.units),0n)!==BigInt(credit.allocatedUnits))return fail('ائتمان مرتجع المورد لا يطابق أصله وتخصيصاته');
  }
  if(returns.some((d:any)=>BigInt(d.futureUnits)>0n&&!credits.some((c:any)=>c.documentId===d.id)))return fail('أصل ائتمان المرتجع مفقود');
  const commercial=advanceCommercialAdjustments(storeId,supplierId,purchases,freight,freightLegs,returns,allocations.map((l:any)=>({...l,currency:credits.find((c:any)=>c.id===l.creditId)!.currency,creditDocumentId:credits.find((c:any)=>c.id===l.creditId)!.documentId})));
  return {purchases,payments,reversals,terms,corrections,links,advanceLinks,advanceEvents,commercial,opening};
}
