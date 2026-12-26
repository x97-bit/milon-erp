import { TRPCError } from '@trpc/server';
import { buildFreightStatement } from './v2freightStatement';
import { formatUnits, type Currency } from '../shared/operationMoney';

const fail = (): never => { throw new TRPCError({code:'CONFLICT',message:'أدلة تكلفة الوصول أو مرتجعات الفاتورة غير متصالحة؛ لا تخصيص سلفة قبل التصالح'}); };
const units = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^-?\d{1,20}$/.test(value)) return fail();
  return BigInt(value);
};
type Adjustment = {id:string;purchaseId:string;currency:Currency;effectiveDate:string;deltaUnits:bigint;reason:string;invoiceEffect:boolean;createdAt?:any};

/** Source-backed supplemental ledger adjustments only, never persisted corrections/payments/cash.
 * Returns reduce the invoice by payable reductions only: the original refund payments stay paid.
 * Third-party freight has no supplier payable effect. Future credit only affects a target when allocated. */
export function advanceCommercialAdjustments(storeId:string,supplierId:string,purchases:any[],freightDocuments:any[],freightLiabilities:any[],returns:any[],creditAllocations:any[]):Adjustment[] {
  const result:Adjustment[]=[];
  const add=(id:string,purchaseId:string,currency:Currency,date:string,delta:bigint,reason:string,invoiceEffect=true,createdAt?:any)=>{
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !purchases.some(p=>p.id===purchaseId&&p.storeId===storeId&&p.supplierId===supplierId&&p.purchaseCurrency===currency)) return fail();
    if(delta)result.push({id,purchaseId,currency,effectiveDate:date,deltaUnits:delta,reason,invoiceEffect,createdAt});
  };
  for(const currency of ['IQD','USD'] as const) {
    const docs=freightDocuments.filter(d=>d.currency===currency),legs=freightLiabilities.filter(l=>l.currency===currency);
    const statement=buildFreightStatement(storeId,currency,legs,docs);
    for(const entry of statement.entries.filter(e=>e.partyKind==='supplier'&&e.partyId===supplierId)) {
      const source=docs.find(d=>d.id===entry.sourceDocumentId);
      if(!source||source.supplierId!==supplierId)return fail();
      let payload:any;try{payload=JSON.parse(source.payload);}catch{return fail();}
      if(entry.documentKind==='post'||entry.documentKind==='reverse') {
        const sign=entry.documentKind==='post'?1n:-1n;
        for(const line of payload.lines) {
          const own=payload.components.filter((c:any)=>c.payeeKind==='supplier'&&c.partyId===supplierId).reduce((n:bigint,c:any)=>n+units(c.allocations.find((a:any)=>a.purchaseId===line.purchaseId)?.units),0n);
          add(`freight:${entry.documentId}:${line.purchaseId}`,line.purchaseId,currency,entry.effectiveDate,own*sign,'تكلفة وصول المورد / خصمه — بلا نقد',true,source.createdAt);
        }
      } else {
        // A supplier freight payment closes the separate landed-cost obligation, never product cash again.
        // Multi-source supplier settlement needs an explicit invoice allocation which this contract lacks.
        if(payload.lines?.length!==1)return fail();
        add(`freight-payment:${entry.documentId}`,payload.lines[0].purchaseId,currency,entry.effectiveDate,units(entry.amountUnits),'سداد تكلفة وصول المورد مرتبط بمصدره',true,docs.find(d=>d.id===entry.documentId)?.createdAt);
      }
    }
  }
  for(const doc of returns) {
    if(doc.storeId!==storeId||doc.supplierId!==supplierId||!['posted','reversed'].includes(doc.status)||!['IQD','USD'].includes(doc.currency)||units(doc.reduceUnits)<0n||units(doc.refundUnits)<0n||units(doc.futureUnits)<0n||units(doc.reduceUnits)+units(doc.refundUnits)+units(doc.futureUnits)!==units(doc.supplierUnits))return fail();
    const currency=doc.currency as Currency;
    add(`preturn:${doc.id}`,doc.purchaseId,currency,doc.effectiveDate,-units(doc.reduceUnits),'خفض ذمة مرتجع المورد — الاسترداد منفصل',true,doc.createdAt);
    if(doc.status==='reversed') {
      if(!doc.reversalId||!doc.reversalDate||doc.reversalDate<doc.effectiveDate)return fail();
      add(`preturn-reverse:${doc.reversalId}`,doc.purchaseId,currency,doc.reversalDate,units(doc.reduceUnits),'عكس خفض ذمة المرتجع');
    }
  }
  for(const allocation of creditAllocations) {
    const owner=returns.find(r=>r.id===allocation.creditDocumentId);
    if(!owner||owner.supplierId!==supplierId||allocation.storeId!==storeId||allocation.currency!==owner.currency||units(allocation.units)<=0n)return fail();
    add(`preturn-credit:${allocation.id}`,allocation.purchaseId,allocation.currency,allocation.effectiveDate,-units(allocation.units),'تخصيص رصيد مرتجع المورد — بلا نقد');
    if(allocation.reversalId) {
      if(!allocation.reversalDate||allocation.reversalDate<allocation.effectiveDate)return fail();
      add(`preturn-credit-reverse:${allocation.reversalId}`,allocation.purchaseId,allocation.currency,allocation.reversalDate,units(allocation.units),'عكس تخصيص رصيد المرتجع');
    }
  }
  return result;
}

/** The legacy pure statement understands correction-shaped dated deltas; these are memory-only views. */
export function advanceStatementCorrections(adjustments:Adjustment[]) {
  return adjustments.map(a=>({id:a.id,purchaseId:a.purchaseId,currency:a.currency,effectiveDate:a.effectiveDate,delta:Number(formatUnits(a.deltaUnits,a.currency)),reason:a.reason,createdAt:a.createdAt}));
}
