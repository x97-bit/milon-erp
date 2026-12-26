import { sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { UnifiedScope } from '../shared/unified';
import { partyStatementSQL, type PartyStatementRole } from './v4partyStatement';

type Currency = 'IQD'|'USD';
export type PartyPositionTotal = {
  currency:string;receivable:string;payable:string;unallocatedIn?:string;unallocatedOut?:string;
  incomplete?:number|string;count?:number|string;
};
/** Aggregate amounts may exceed a single voucher limit. Never round them through Number. */
function minor(value:string|undefined,currency:Currency):bigint {
  const text=value??'0';
  if(!/^\d+(\.\d{1,2})?$/.test(text)||text.length>40)throw new TRPCError({code:'CONFLICT',message:'إجمالي كشف الطرف غير صالح'});
  const [whole,fraction='']=text.split('.');
  if(currency==='IQD'&&BigInt(fraction||'0')!==0n)throw new TRPCError({code:'CONFLICT',message:'إجمالي الدينار يحتوي كسوراً'});
  return BigInt(whole)*(currency==='USD'?100n:1n)+(currency==='USD'?BigInt(fraction.padEnd(2,'0')):0n);
}
const formatted=(value:bigint,currency:Currency)=>{
  const abs=value<0n?-value:value;
  return `${value<0n?'-':''}${currency==='IQD'?abs.toString():`${abs/100n}.${(abs%100n).toString().padStart(2,'0')}`}`;
};
/** Positive = owed to the store. Advances are refundable assets/liabilities,
 * not a second claim. Allocation lowers a claim AND its advance equally.
 * A filtered/restricted statement never masquerades as the whole economic position.
 * Supplier funds must come from the checked, same-transaction exposure, not the payment history. */
export function partyEconomicPosition(rows:PartyPositionTotal[],context:{role:PartyStatementRole;restricted:boolean;supplierLinked:boolean;supplierFunds?:Record<Currency,string>;supplierReturnCredits?:Record<Currency,string>;requireSupplierReturnCredits?:boolean;incomplete:boolean;currency?:Currency}){
  const missingSources:string[]=[];
  if(context.role!=='all')missingSources.push('role_filter');
  if(context.restricted)missingSources.push('permissions');
  const supplied=context.supplierLinked && !!context.supplierFunds && ['IQD','USD'].every(k=>typeof context.supplierFunds?.[k as Currency]==='string');
  const creditsSupplied=context.supplierLinked&&!!context.supplierReturnCredits&&['IQD','USD'].every(k=>typeof context.supplierReturnCredits?.[k as Currency]==='string');
  if(context.supplierLinked&&!supplied)missingSources.push('supplier_advances');
  if(context.supplierLinked&&context.requireSupplierReturnCredits&&!creditsSupplied)missingSources.push('supplier_return_credits');
  if(context.incomplete||rows.some(r=>Number(r.incomplete)!==0&&r.incomplete!==undefined||!['IQD','USD'].includes(r.currency)))missingSources.push('source_evidence');
  const seen=new Set<string>();
  for(const r of rows){if(seen.has(r.currency))throw new TRPCError({code:'CONFLICT',message:'تكرر إجمالي عملة كشف الطرف'});seen.add(r.currency);}
  const positionComplete=missingSources.length===0;
  const currencies:Currency[]=context.currency?[context.currency]:['IQD','USD'];
  const totals=currencies.map(currency=>{
    const r=rows.find(r=>r.currency===currency)??{currency,receivable:'0',payable:'0',unallocatedIn:'0',unallocatedOut:'0',incomplete:0,count:0};
    const receivable=minor(r.receivable,currency),payable=minor(r.payable,currency),received=minor(r.unallocatedIn,currency),supplierPaid=supplied?minor(context.supplierFunds![currency],currency):0n,supplierReturnCredit=creditsSupplied?minor(context.supplierReturnCredits![currency],currency):0n,paid=minor(r.unallocatedOut,currency)+supplierPaid+supplierReturnCredit;
    const claimNet=receivable-payable,observedEconomicNet=claimNet+paid-received;
    return {...r,currency,supplierPaid:supplied?formatted(supplierPaid,currency):null,supplierReturnCredit:creditsSupplied?formatted(supplierReturnCredit,currency):null,unallocatedIn:formatted(received,currency),unallocatedOut:formatted(paid,currency),
      claimNet:formatted(claimNet,currency),observedEconomicNet:formatted(observedEconomicNet,currency),
      economicNet:positionComplete?formatted(observedEconomicNet,currency):null,
      economicReceivable:formatted(receivable+paid,currency),economicPayable:formatted(payable+received,currency),positionComplete};
  });
  return {totals,positionComplete,missingSources,supplierAdvancesAvailable:context.supplierLinked?supplied:null,supplierReturnCreditsAvailable:context.supplierLinked?creditsSupplied:null};
}

/** Resolve a child movement to its exact native parent, not its payment ID or
 * invoice ref. Native balances remain counted once by the existing totals SQL. */
export function v6APartyStatementSQL(scope:UnifiedScope,input:{role:PartyStatementRole;currency?:Currency;offset:number;fullExport?:boolean},technicians:Parameters<typeof partyStatementSQL>[2]=[],purchasesView=false){
  const q=partyStatementSQL(scope,input,technicians);
  const allocationType=sql`SUBSTRING_INDEX(SUBSTRING_INDEX(e.label,':',2),':',-1)`;
  const sourceType=sql`CASE
    WHEN e.section IN ('debt','installment') THEN e.section
    WHEN e.section='supplier' OR e.section='purchase' THEN ${scope.can.supplier&&scope.supplier?'supplier':null}
    WHEN e.section='delivery' THEN ${scope.can.delivery&&scope.delivery?'delivery':null}
    WHEN e.section='document' AND e.eventKey LIKE 'party-document:%' THEN 'debt'
    WHEN e.section='technician' AND e.label IN ('technician_internal','technician_external') THEN e.label
    WHEN e.section='allocation' AND ${allocationType} IN ('debt','supplier','installment','delivery','technician_internal','technician_external') THEN ${allocationType}
    ELSE NULL END`;
  const sourceId=sql`CASE
    WHEN e.section='debt' AND e.eventKey LIKE 'debt-transaction:%' THEN (SELECT t.debt_id FROM debt_transactions t INNER JOIN debts d ON BINARY d.id=BINARY t.debt_id AND d.store_id=${scope.storeId} WHERE BINARY t.id=BINARY e.sourceId)
    WHEN e.section='debt' AND e.eventKey LIKE 'debt-payment:%' THEN e.ref
    WHEN e.section='installment' AND e.eventKey LIKE 'installment-transaction:%' THEN (SELECT t.installment_id FROM installment_transactions t INNER JOIN installments i ON BINARY i.id=BINARY t.installment_id AND i.store_id=${scope.storeId} WHERE BINARY t.id=BINARY e.sourceId)
    WHEN e.section='installment' AND e.eventKey LIKE 'installment-payment:%' THEN e.ref
    WHEN e.section IN ('supplier','purchase') THEN ${scope.can.supplier?scope.supplier??null:null}
    WHEN e.section='delivery' THEN ${scope.can.delivery?scope.delivery??null:null}
    WHEN e.section IN ('debt','installment','technician','allocation','document') THEN e.sourceId
    ELSE NULL END`;
  const fields=['eventKey','section','sourceId','ref','eventDate','label','currency','amount','remaining','side','paid','method','incomplete','copies'];
  const voucherReversal=sql`CASE WHEN e.section='voucher' THEN (SELECT IF(v.reversal_of IS NULL,NULL,CONCAT('v2-voucher:',v.reversal_of)) FROM xm_v2_party_vouchers v WHERE v.store_id=${scope.storeId} AND BINARY v.id=BINARY e.sourceId AND BINARY v.party_key=BINARY ${`party:${scope.partyId}`}) ELSE e.reversalOf END`;
  const financial=sql`SELECT ${sql.join(fields.map(k=>sql`e.${sql.identifier(k)}`),sql`, `)},${voucherReversal} reversalOf,${sourceType} financialSourceType,${sourceId} financialSourceId FROM (${q.lines}) e`;
  // No name/phone/amount matching. A receipt is reachable only through its exact
  // same-store payable and the immutable original debt movement recorded on it.
  const seller=purchasesView?sql`(SELECT cp.id FROM customer_purchases cp
    INNER JOIN supplier_purchases p ON p.store_id=cp.store_id AND BINARY p.id=BINARY cp.purchase_id
    INNER JOIN debts d ON d.store_id=cp.store_id AND BINARY d.id=BINARY cp.debt_id
    INNER JOIN debt_transactions t ON BINARY t.id=BINARY cp.debt_transaction_id AND BINARY t.debt_id=BINARY d.id
    WHERE cp.store_id=${scope.storeId} AND e.financialSourceType='debt' AND BINARY cp.debt_id=BINARY e.financialSourceId
      AND cp.id LIKE 'cpur-%' AND d.direction='payable' AND cp.currency=d.currency AND cp.currency=e.currency
      AND BINARY d.notes=BINARY CONCAT('شراء من زبون ',cp.id) AND BINARY t.notes=BINARY CONCAT('شراء من زبون ',cp.id)
      AND t.type='purchase' AND t.amount>0 AND t.sale_id IS NULL AND t.external_maintenance_id IS NULL
      AND ((cp.settlement='payable' AND t.amount=cp.amount) OR (cp.settlement='partial' AND t.amount<cp.amount)))` : sql`NULL`;
  return {...q,lines:sql`SELECT e.*,${seller} sellerDocumentId FROM (${financial}) e ORDER BY e.eventDate DESC,e.eventKey DESC`};
}
