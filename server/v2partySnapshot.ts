import { partyAdvanceReference } from './v2advancesParty';
import { ledgerMinor } from './partyVouchers';
import type { Currency, Source } from './v2partyService';
type Row=Record<string,any>;
type Snapshot=Record<string,{rows:unknown[]}>;
const tables=['xm_v2_party_advances','xm_v2_party_settlements','xm_v2_party_legs','xm_v2_party_vouchers'] as const;
/** Pure additive validation hook for the central backup/restore owner. No DB,
 * rollout activation, mutation, inference by names, or currency conversion. */
export function validateV2PartySnapshot(data:Snapshot){
  const fail=(field:string):never=>{throw Error(`Restore reconciliation failed: v2party ${field}`);};
  if(!tables.some(name=>Object.hasOwn(data,name)))return {installed:false,advances:0,settlements:0,legs:0,vouchers:0};
  if(!tables.every(name=>Object.hasOwn(data,name)))fail('incomplete table group');
  const rows=(name:string)=>(data[name]?.rows??[]) as Row[];
  const maps=new Map<string,Map<string,Row>>();
  const index=(name:string)=>{let m=maps.get(name);if(m)return m;m=new Map();for(const row of rows(name)){if(typeof row.id!=='string'||m.has(row.id))fail(`${name}.duplicate identity`);m.set(row.id,row);}maps.set(name,m);return m;};
  const parent=(row:Row,id:string,table:string,optional=false):Row|undefined=>{if(optional&&id===null)return;const p=index(table).get(id);if(!p||p.storeId!==row.storeId)fail(`${table}.identity/store`);return p;};
  const amount=(row:Row,value:any)=>{if(!['IQD','USD'].includes(row.currency))fail('currency');return ledgerMinor(value,row.currency as Currency);};
  const unique=(name:string,key:(row:Row)=>string|null)=>{const seen=new Set<string>();for(const row of rows(name)){const k=key(row);if(k===null)continue;if(seen.has(k))fail(`${name}.duplicate link`);seen.add(k);}};
  tables.forEach(name=>index(name));
  unique('xm_v2_party_settlements',r=>r.voucherId==null?null:`${r.storeId}:${r.voucherId}`);
  unique('xm_v2_party_advances',r=>`${r.storeId}:${r.voucherId}`);
  unique('xm_v2_party_settlements',r=>r.reversalOf===null?null:`${r.storeId}:${r.reversalOf}`);
  unique('xm_v2_party_legs',r=>`${r.storeId}:${r.settlementId}:${r.sourceType}:${r.sourceId}:${r.currency}`);
  unique('xm_v2_party_legs',r=>`${r.storeId}:${r.sourceType}:${r.paymentId}`);
  for(const v of rows('xm_v2_party_vouchers')){
    if(amount(v,v.amount)<=0n||!['in','out'].includes(v.direction)||!['advance','advance_refund','reversal'].includes(v.kind)||!/^party:[A-Za-z0-9_-]{1,64}$/.test(v.partyKey))fail('voucher contract');
    parent(v,v.partyKey.slice(6),'xm_parties');
    const cash=parent(v,v.cashTransactionId,'cash_register_transactions')!,journal=parent(v,v.journalEntryId,'journal_entries')!;
    const ref=v.kind==='reversal'?'party_voucher_reversal':'party_voucher';
    if(v.kind==='reversal') {
      const source=parent(v,v.reversalOf,'xm_v2_party_vouchers')!;
      if(source.kind!=='advance_refund'||source.partyKey!==v.partyKey||source.currency!==v.currency||source.direction===v.direction||amount(source,source.amount)!==amount(v,v.amount)||v.effectiveDate<source.effectiveDate)fail('refund voucher reversal');
      if(rows('xm_v2_party_settlements').filter(s=>s.storeId===v.storeId && s.kind==='refund_reversal' && s.voucherId===v.id).length!==1)fail('unlinked refund reversal');
    } else if(v.reversalOf!=null)fail('unexpected reversal');
    if(cash.referenceId!==v.id||journal.referenceId!==v.id||cash.referenceType!==ref||journal.referenceType!==ref||cash.currency!==v.currency||cash.direction!==v.direction||cash.sessionId!==v.sessionId||journal.sequenceNumber!==v.journalSequence||journal.entryDate!==v.effectiveDate)fail('voucher cash/journal references');
    const iqd=v.currency==='IQD'?amount(v,v.amount):0n,usd=v.currency==='USD'?amount(v,v.amount):0n;
    if(ledgerMinor(cash.amountIQD,'IQD')!==iqd||ledgerMinor(cash.amountUSD,'USD')!==usd||ledgerMinor(journal.debitAmountIQD,'IQD')!==(v.direction==='in'?iqd:0n)||ledgerMinor(journal.creditAmountIQD,'IQD')!==(v.direction==='out'?iqd:0n)||ledgerMinor(journal.debitAmountUSD,'USD')!==(v.direction==='in'?usd:0n)||ledgerMinor(journal.creditAmountUSD,'USD')!==(v.direction==='out'?usd:0n))fail('voucher cash/journal amount');
  }
  for(const a of rows('xm_v2_party_advances')){
    parent(a,a.partyId,'xm_parties');const v=parent(a,a.voucherId,'xm_v2_party_vouchers')!;
    if(v.partyKey!==`party:${a.partyId}`||v.kind!=='advance'||v.currency!==a.currency||v.direction!==a.direction||amount(a,a.amount)!==amount(v,v.amount)||amount(a,a.amount)<=0n||amount(a,a.remaining)<0n||amount(a,a.remaining)>amount(a,a.amount))fail('advance voucher/balance');
  }
  for(const s of rows('xm_v2_party_settlements')){
    parent(s,s.partyId,'xm_parties');if(amount(s,s.amount)<=0n)fail('settlement amount');
    if(!['advance_allocation','setoff','allocation_reversal','advance_refund','refund_reversal','supplier_transfer'].includes(s.kind))fail('settlement kind');
    const a=parent(s,s.advanceId,'xm_v2_party_advances',true),v=parent(s,s.voucherId,'xm_v2_party_vouchers',true),original=parent(s,s.reversalOf,'xm_v2_party_settlements',true);
    if(a&&(a.partyId!==s.partyId||a.currency!==s.currency))fail('settlement advance scope');
    if(s.kind==='refund_reversal') {
      if(!original || original.kind!=='advance_refund' || original.reversalOf!=null || !a || !v || v.kind!=='reversal' || v.reversalOf!==original.voucherId ||
        v.partyKey!==`party:${s.partyId}` || v.currency!==s.currency || v.direction!==a.direction || v.effectiveDate!==s.effectiveDate || amount(v,v.amount)!==amount(s,s.amount) ||
        original.advanceId!==a.id || original.partyId!==s.partyId || original.currency!==s.currency || amount(original,original.amount)!==amount(s,s.amount) ||
        s.effectiveDate<original.effectiveDate || rows('xm_v2_party_legs').some(l=>l.settlementId===s.id))fail('refund reversal origin');
      continue;
    }
    if(original&&(s.kind!=='allocation_reversal'||!['advance_allocation','setoff'].includes(original.kind)||original.partyId!==s.partyId||original.currency!==s.currency||original.amount!==s.amount||original.advanceId!==s.advanceId||s.effectiveDate<original.effectiveDate))fail('reversal origin');
    if((s.kind==='allocation_reversal')!==!!original)fail('reversal required');
    if(s.kind==='supplier_transfer'){
      if(!a||!v||v.kind!=='advance'||a.voucherId!==v.id||a.direction!=='out'||amount(a,a.remaining)!==0n||rows('xm_v2_party_legs').some(l=>l.settlementId===s.id))return fail('transfer evidence');
      const fund=parent(s,s.id,'xm_v2_advances_funds')!;
      const ref=partyAdvanceReference('v2',a.id,v.id);
      if(fund.kind!=='party_transfer'||fund.cashTransactionId!==v.cashTransactionId||fund.journalEntryId!==v.journalEntryId||fund.partyAdvanceId!==ref.partyAdvanceId||fund.sourceReference!==ref.sourceReference||fund.currency!==s.currency||fund.partyId!==s.partyId||fund.effectiveDate!==s.effectiveDate||amount(s,fund.amount)!==amount(s,s.amount))fail('transfer source');
      parent(s,fund.supplierId,'suppliers');continue;
    }
    if(s.kind==='advance_allocation'&&!a||s.kind==='setoff'&&(a||v)||s.kind!=='advance_refund'&&v)fail('settlement links');
    const legs=rows('xm_v2_party_legs').filter(l=>l.settlementId===s.id);
    if(s.kind==='advance_refund'){
      if(!a||!v||legs.length||v.effectiveDate!==s.effectiveDate||s.effectiveDate<a.effectiveDate||v.kind!=='advance_refund'||v.partyKey!==`party:${s.partyId}`||v.currency!==s.currency||v.direction===(a.direction)||amount(v,v.amount)!==amount(s,s.amount))fail('refund evidence');continue;
    }
    if(!legs.length)fail('missing allocation legs');
    const sign=s.kind==='allocation_reversal'?-1n:1n,receivable=legs.filter(l=>l.side==='receivable').reduce((sum,l)=>sum+amount(l,l.amount),0n),payable=legs.filter(l=>l.side==='payable').reduce((sum,l)=>sum+amount(l,l.amount),0n);
    if((original?.kind??s.kind)==='setoff'?(receivable!==sign*amount(s,s.amount)||payable!==sign*amount(s,s.amount)):(receivable+payable!==sign*amount(s,s.amount)||legs.some(l=>l.side!==(a?.direction==='in'?'receivable':'payable'))))fail('allocation sums/direction');
    if(original){const originals=rows('xm_v2_party_legs').filter(l=>l.settlementId===original.id);if(originals.length!==legs.length||legs.some(l=>!originals.some(o=>o.sourceType===l.sourceType&&o.sourceId===l.sourceId&&o.currency===l.currency&&o.side===l.side&&amount(o,o.amount)===-amount(l,l.amount))))fail('reversal legs');}
  }
  const sourceTables:Record<Source,string>={debt:'debts',supplier:'suppliers',installment:'installments',delivery:'delivery_companies',technician_internal:'maintenance',technician_external:'external_maintenance'};
  const paymentTables:Record<Source,string>={debt:'debt_payments',supplier:'supplier_payments',installment:'installment_payments',delivery:'delivery_transactions',technician_internal:'maintenance_events',technician_external:'maintenance_events'};
  for(const l of rows('xm_v2_party_legs')){
    const s=parent(l,l.settlementId,'xm_v2_party_settlements')!;
    if(l.currency!==s.currency||!['receivable','payable'].includes(l.side)||amount(l,l.amount)===0n||!Object.hasOwn(sourceTables,l.sourceType))fail('leg contract');
    parent(l,l.sourceId,sourceTables[l.sourceType as Source]);
    const isSupplierReversal=l.sourceType==='supplier'&&amount(l,l.amount)<0n;
    const payment=index(isSupplierReversal?'financial_reversals':paymentTables[l.sourceType as Source]).get(l.paymentId);
    if(!payment)fail('source payment missing');
    if(['debt','installment'].includes(l.sourceType)){
      if(payment![l.sourceType==='debt'?'debtId':'installmentId']!==l.sourceId||payment!.paymentMethod!=='party_allocation'||amount(l,payment!.amount)!==amount(l,l.amount))fail('child payment identity/amount');
    }else if(payment!.storeId!==l.storeId)fail('source payment store');
  }
  for(const a of rows('xm_v2_party_advances')){
    const used=rows('xm_v2_party_settlements').filter(s=>s.advanceId===a.id).reduce((sum,s)=>sum+(['allocation_reversal','refund_reversal'].includes(s.kind)?-1n:1n)*amount(s,s.amount),0n);
    if(amount(a,a.amount)-used!==amount(a,a.remaining))fail('advance settlement reconciliation');
  }
  return {installed:true,advances:rows(tables[0]).length,settlements:rows(tables[1]).length,legs:rows(tables[2]).length,vouchers:rows(tables[3]).length};
}
