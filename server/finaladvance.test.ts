import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { supplierPayments } from '../drizzle/schema';
import { businessDate } from '../shared/businessDate';
const h=vi.hoisted(()=>({state:{} as Record<string,any[]>,reads:[] as string[],writes:[] as string[],failRead:'',receipts:new Map<string,any>(),cash:vi.fn(),journal:vi.fn()}));
const dialect=new MySqlDialect();
function matches(table:any,condition:any,row:any){
  if(!condition)return true;
  const query=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`);
  const names=[...query.sql.matchAll(/`([^`]+)`\.`([^`]+)` = \?/g)];
  return names.every((match,i)=>{if(match[1]!==getTableName(table))return true;const prop=Object.entries(table).find(([,v]:any)=>v?.name===match[2])?.[0];return prop!==undefined&&row[prop]===query.params[i];});
}
function transaction(){return {
  select:()=>({from:(table:any)=>{let condition:any,limit:number|undefined,joined=false;const name=getTableName(table);h.reads.push(name);
    const q:any={where:(c:any)=>{condition=c;return q;},limit:(n:number)=>{limit=n;return q;},for:()=>q,orderBy:()=>q,innerJoin:()=>{joined=true;return q;},then:(yes:any,no:any)=>{
      if(h.failRead===name)return Promise.reject(Error('source unavailable')).then(yes,no);
      let rows=(h.state[name]??[]).filter(r=>matches(table,condition,r));
      if(joined)rows=rows.map(reversal=>({reversal,payment:(h.state.supplier_payments??[]).find(p=>p.id===reversal.sourceId)})).filter(x=>x.payment?.storeId===x.reversal.storeId&&matches(supplierPayments,condition,x.payment));
      return Promise.resolve(limit===undefined?rows:rows.slice(0,limit)).then(yes,no);
    }};return q;}}),
  insert:(table:any)=>({values:async(v:any)=>{const name=getTableName(table);h.writes.push(name);(h.state[name]??=[]).push({...v});return [{affectedRows:1}];}}),
  update:(table:any)=>({set:(v:any)=>({where:async(c:any)=>{h.writes.push(getTableName(table));for(const row of h.state[getTableName(table)]??[])if(matches(table,c,row))Object.assign(row,v);return [{affectedRows:1}];}})}),
};}
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{const state=structuredClone(h.state),receipts=new Map(h.receipts);try{return await run(transaction());}catch(e){h.state=state;h.receipts=receipts;throw e;}}}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{}}));
vi.mock('./accountingPeriodGuard',()=>({assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./partyAccess',()=>({requireParty:async()=>({name:'party'})}));
vi.mock('./financePostingService',()=>({requireCashTransaction:(v:any)=>h.cash(v),addJournalEntry:(v:any)=>h.journal(v),assertSalesTillOpen:async()=>({sessionId:'session'})}));
vi.mock('./partyVouchers',()=>({checkVoucherEvidence:()=>[]}));
vi.mock('./purchaseCorrection',()=>({loadPurchaseCorrections:async()=>[]}));
vi.mock('./supplierOpening',()=>({supplierOpening:async()=>undefined}));
vi.mock('./operationReceipt',()=>({withOperation:async(_:any,user:any,kind:string,input:any,run:any)=>{const key=`${user.storeId}:${kind}:${input.requestId}`;if(h.receipts.has(key))return h.receipts.get(key);const result=await run();h.receipts.set(key,result);return result;}}));
const { availableReturnCredit, advanceAssetProjection, advancesExposure, advancesStatement, advancesCommand, partyTransferConsumption }=await import('./v2advancesService');
const { partyEconomicPosition }=await import('./v6ApartyStatement');
const user={storeId:'store-a',userId:'owner-a',role:'store_admin'};
const first='2026-12-20',used='2026-12-21',restored='2026-12-23';
const purchase=(currency='IQD',id='purchase')=>({id,storeId:'store-a',supplierId:'supplier-a',name:id,purchaseCurrency:currency,purchaseDate:first,priceOriginal:currency==='IQD'?'1000':'10.00',quantity:1,status:'in_stock'});
const document=(extra:any={})=>({id:'return',storeId:'store-a',supplierId:'supplier-a',purchaseId:'purchase',currency:'IQD',effectiveDate:first,status:'posted',supplierUnits:'400',reduceUnits:'0',refundUnits:'0',futureUnits:'400',...extra});
const credit=(extra:any={})=>({id:'credit',storeId:'store-a',supplierId:'supplier-a',documentId:'return',currency:'IQD',totalUnits:'400',allocatedUnits:'150',status:'active',...extra});
const leg=(extra:any={})=>({id:'allocation',storeId:'store-a',creditId:'credit',purchaseId:'purchase',units:'150',effectiveDate:used,journalId:'allocation-journal',...extra});
function assetHistory(extra:any={}){return {funds:[{id:'fund',storeId:'store-a',supplierId:'supplier-a',kind:'credit',currency:'IQD',amount:'100',effectiveDate:first,sourceReference:'independent-proof'}],events:[],returns:[document()],returnCredits:[credit()],returnAllocations:[leg()],purchases:[purchase()],...extra};}
function seed(extra:any={}){
 const history=assetHistory(extra);
 h.state={suppliers:[{id:'supplier-a',storeId:'store-a',name:'Supplier',balanceIQD:850,balanceUSD:'0.00'}],supplier_purchases:history.purchases,supplier_payments:[],financial_reversals:[],purchase_payment_terms:[],audit_log:[],xm_v2_advances_funds:history.funds,xm_v2_advances_events:history.events,xm_v2_advances_allocations:[],xm_v2_preturn_documents:history.returns,xm_v2_preturn_credits:history.returnCredits,xm_v2_preturn_allocations:history.returnAllocations};
}
beforeEach(()=>{h.reads=[];h.writes=[];h.failRead='';h.receipts.clear();vi.clearAllMocks();vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["advances","preturn"]}');seed();h.cash.mockResolvedValue({id:'cash'});h.journal.mockResolvedValue({id:'journal'});});
describe('XM-07-08 exact native return credit and period reconstruction',()=>{
 it('reconstructs pre-allocation historical balance instead of mutable current allocatedUnits',()=>{
  const d=[document()],l=[leg()],p=[purchase()],c=credit();
  expect(availableReturnCredit(c,d,l,p,'2026-12-19')).toBe(0n);
  expect(availableReturnCredit(c,d,l,p,first)).toBe(400n);
  expect(availableReturnCredit(c,d,l,p,used)).toBe(250n);
  expect(availableReturnCredit(c,d,l,p)).toBe(250n);
 });
 it('restores an allocation once and preserves its earlier consumed balance',()=>{
  const c=credit({allocatedUnits:'0'}),l=[leg({reversalId:'undo-allocation',reversalDate:restored})];
  expect(availableReturnCredit(c,[document()],l,[purchase()],used)).toBe(250n);
  expect(availableReturnCredit(c,[document()],l,[purchase()],restored)).toBe(400n);
 });
 it('return reversal zeros current credit, not the original historical source',()=>{
  const c=credit({allocatedUnits:'0',status:'reversed'}),d=[document({status:'reversed',reversalId:'undo-return',reversalDate:'2026-12-24'})],l=[leg({reversalId:'undo-allocation',reversalDate:restored})];
  expect(availableReturnCredit(c,d,l,[purchase()],used)).toBe(250n);
  expect(availableReturnCredit(c,d,l,[purchase()],restored)).toBe(400n);
  expect(availableReturnCredit(c,d,l,[purchase()],'2026-12-24')).toBe(0n);
 });
 it.each(['parent missing','supplier','currency','source total','allocated total','target currency','target store','duplicate','missing journal','missing reversal date','earlier reversal','return state','unknown currency','noncanonical units'])('fails closed on %s evidence',kind=>{
  const c=credit(),d=[document()],l=[leg()],p=[purchase()];
  if(kind==='parent missing')d.length=0;if(kind==='supplier')d[0].supplierId='other';if(kind==='currency')d[0].currency='USD';if(kind==='source total')d[0].futureUnits='401';if(kind==='allocated total')c.allocatedUnits='149';if(kind==='target currency')p[0].purchaseCurrency='USD';if(kind==='target store')p[0].storeId='other';if(kind==='duplicate')l.push({...l[0]});if(kind==='missing journal')l[0].journalId=null;if(kind==='missing reversal date')l[0].reversalId='reverse';if(kind==='earlier reversal'){l[0].reversalId='reverse';l[0].reversalDate='2026-12-19';}if(kind==='return state')d[0].status='reversed';if(kind==='unknown currency'){c.currency='EUR';d[0].currency='EUR';}if(kind==='noncanonical units')c.totalUnits='4e2';
  expect(()=>availableReturnCredit(c,d,l,p)).toThrow();
 });
 it('keeps USD native cents separate from IQD',()=>{
  const history=assetHistory({funds:[],returns:[document(),document({id:'return-usd',purchaseId:'usd',currency:'USD',supplierUnits:'1013',futureUnits:'1013'})],returnCredits:[credit(),credit({id:'credit-usd',documentId:'return-usd',currency:'USD',totalUnits:'1013',allocatedUnits:'13'})],returnAllocations:[leg(),leg({id:'leg-usd',creditId:'credit-usd',purchaseId:'usd',units:'13'})],purchases:[purchase(),purchase('USD','usd')]});
  const result=advanceAssetProjection(history);
  expect(result.returnCredits.IQD.current).toBe('250');expect(result.returnCredits.USD.current).toBe('10.00');
  expect(result.sources.find(s=>s.sourceId==='credit-usd')).toMatchObject({amount:'10.13',remaining:'10.00',ref:'return-usd'});
 });
 it('has exact opening/closing/current assets and stable source/reversal IDs',()=>{
  const history=assetHistory({returnCredits:[credit({allocatedUnits:'0'})],returnAllocations:[leg({reversalId:'undo-leg',reversalDate:restored})]});
  const result=advanceAssetProjection(history,{dateFrom:used,dateTo:used});
  expect(result.returnCredits.IQD).toEqual({opening:'400',closing:'250',current:'400'});
  expect(result.totalAssets.IQD).toEqual({opening:'500',closing:'350',current:'500'});
  expect(result.sources).toHaveLength(1);expect(result.sources[0].eventKey).toBe('supplier-return-credit-allocation:allocation');
  const all=advanceAssetProjection(history);expect(all.sources.find(s=>s.sourceId==='undo-leg')?.reversalOf).toBe('supplier-return-credit-allocation:allocation');
  expect(all.sources.find(s=>s.sourceId==='credit')).toMatchObject({remaining:'400',currentRemaining:'400'});
 });
 it('cannot silently present missing native credit or duplicate native source as zero',()=>{
  expect(()=>advanceAssetProjection(assetHistory({returnCredits:[]}))).toThrow();
  expect(()=>advanceAssetProjection(assetHistory({returnCredits:[credit(),credit({id:'duplicate'})]}))).toThrow();
 });
});
describe('XM-04-03 actual same-transaction exposure and statements',()=>{
 it('exposure retains legacy advance-only available and adds complete return-credit totals/sources without writes',async()=>{
  const result=await advancesExposure(user,{supplierIds:['supplier-a','supplier-a'],dateTo:first});
  expect(result.items).toHaveLength(1);expect(result.items[0].available).toEqual({IQD:'100',USD:'0.00'});
  expect(result.items[0].returnCredits.IQD).toEqual({opening:'0',closing:'400',current:'250'});
  expect(result.items[0].totalAssets.IQD).toEqual({opening:'0',closing:'500',current:'350'});
  expect(result.items[0].sources.find(s=>s.sourceId==='credit')).toMatchObject({ref:'return',remaining:'400',currentRemaining:'250'});
  expect(h.writes).toEqual([]);expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
 });
 it('disabled preturn does not touch optional tables and marks complete assets unavailable, never zero',async()=>{
  vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["advances"]}');
  const result=await advancesExposure(user,{supplierIds:['supplier-a']});
  expect(result.items[0]).toMatchObject({available:{IQD:'100',USD:'0.00'},complete:false,returnCreditsAvailable:false,missingSources:['supplier_return_credits']});
  expect(result.items[0].totalAssets.IQD.current).toBeNull();expect(h.reads.some(n=>n.startsWith('xm_v2_preturn'))).toBe(false);
 });
 it('unavailable financial source rejects rather than accepting an authoritative incomplete amount',async()=>{
  h.failRead='xm_v2_preturn_credits';await expect(advancesExposure(user,{supplierIds:['supplier-a']})).rejects.toThrow('source unavailable');expect(h.writes).toEqual([]);
 });
 it('rejects duplicate native return credit as a manually created fund without writing',async()=>{
  const before=structuredClone(h.state);await expect(advancesCommand(user,{supplierId:'supplier-a',requestId:'duplicate-credit',effectiveDate:businessDate(),reason:'original credit source',approved:true,currency:'IQD',amount:'400',kind:'credit',sourceReference:'return'},'create')).rejects.toThrow('أصل مستقل');expect(h.state).toEqual(before);expect(h.writes).toEqual([]);
 });
 it('refund and its reversal restore current credit exactly once, with no alteration to earlier period',async()=>{
  h.state.cash_register_sessions=[{id:'session',storeId:'store-a',openingBalanceIQD:1000,openingBalanceUSD:'0.00'}];
  const base={supplierId:'supplier-a',effectiveDate:businessDate(),reason:'approved original refund',approved:true,fundId:'fund'},input={...base,requestId:'refund-current-request',amount:'40'};
  const refund=await advancesCommand(user,input,'refund');expect(refund).toMatchObject({remaining:'60',cashEffect:'40'});expect(await advancesCommand(user,input,'refund')).toEqual(refund);expect(h.cash).toHaveBeenCalledTimes(1);
  const undo={...base,requestId:'undo-refund-current',eventId:refund.id};const reversed=await advancesCommand(user,undo,'reverseRefund');expect(reversed).toMatchObject({remaining:'100',cashEffect:'-40'});expect(await advancesCommand(user,undo,'reverseRefund')).toEqual(reversed);expect(h.cash).toHaveBeenCalledTimes(2);
  const exposure=await advancesExposure(user,{supplierIds:['supplier-a'],dateTo:first});expect(exposure.items[0].advances.IQD).toEqual({opening:'0',closing:'100',current:'100'});expect(h.state.xm_v2_advances_events).toHaveLength(2);
 });
 it('statement separates period invoices from current command previews; native credit allocation affects payable once',async()=>{
  const result=await advancesStatement(user,{supplierId:'supplier-a',dateTo:first});
  expect(result.invoices[0].remaining).toBe('1000');expect(result.currentInvoices[0].remaining).toBe('850');
  expect(result.payable.totalsByCurrency.IQD.closing).toBe(1000);expect(result.payable.totalsByCurrency.IQD.current).toBe(850);expect(result.reconciliation.IQD).toBe(0);
  expect(result.exposure.returnCredits.IQD).toEqual({opening:'0',closing:'400',current:'250'});expect(result.asOf).toBe(first);expect(h.writes).toEqual([]);
 });
 it('restored active allocation snapshot has identical statement before explicit noncash advance reversal',async()=>{
  seed({returns:[],returnCredits:[],returnAllocations:[],funds:[{id:'fund',storeId:'store-a',supplierId:'supplier-a',kind:'credit',currency:'IQD',amount:'100',effectiveDate:first,sourceReference:'approved-original-credit'}]});h.state.suppliers[0].balanceIQD=1000;
  const input={supplierId:'supplier-a',requestId:'allocation-request',effectiveDate:'2026-12-24',reason:'verified original invoice',approved:true,fundId:'fund',targets:[{purchaseId:'purchase',amount:'100',expectedRemaining:'1000'}]};
  const allocated=await advancesCommand(user,input,'allocate');expect(allocated).toMatchObject({remaining:'0',cashEffect:'0'});
  const snapshot=structuredClone(h.state),before=await advancesStatement(user,{supplierId:'supplier-a'});h.state=structuredClone(snapshot);
  expect(await advancesStatement(user,{supplierId:'supplier-a'})).toEqual(before);expect(await advancesCommand(user,input,'allocate')).toEqual(allocated);
  const reversed=await advancesCommand(user,{...input,requestId:'reverse-request',eventId:allocated.id},'reverseAllocation');
  expect(reversed).toMatchObject({remaining:'100',cashEffect:'0'});expect(h.state.financial_reversals).toHaveLength(1);expect(h.state.suppliers[0].balanceIQD).toBe(1000);
  expect((await advancesStatement(user,{supplierId:'supplier-a'})).reconciliation.IQD).toBe(0);expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
 });
 it.each([{dateFrom:'2026-12-22',dateTo:'2026-12-20'},{dateTo:'2026-02-30'}])('rejects invalid direct exposure range %j',async range=>{await expect(advancesExposure(user,{supplierIds:['supplier-a'],...range})).rejects.toMatchObject({code:'CONFLICT'});expect(h.reads).toEqual([]);});
});
describe('economic position independent assets and fail-closed native credit requirement',()=>{
 const context={role:'all' as const,restricted:false,incomplete:false,supplierLinked:true,supplierFunds:{IQD:'100',USD:'0.00'},requireSupplierReturnCredits:true};
 const totals=[{currency:'IQD',receivable:'0',payable:'850',unallocatedIn:'0',unallocatedOut:'0',incomplete:0}];
 it('missing return credits withholds final economic net even if advances were available',()=>{
  const result=partyEconomicPosition(totals,context);expect(result.positionComplete).toBe(false);expect(result.missingSources).toContain('supplier_return_credits');expect(result.totals[0].economicNet).toBeNull();
 });
 it('credit allocation lowers payable AND asset once so economic net is unchanged; reversal restores it',()=>{
  const before=partyEconomicPosition([{...totals[0],payable:'1000'}],{...context,supplierReturnCredits:{IQD:'400',USD:'10.13'}});
  const after=partyEconomicPosition(totals,{...context,supplierReturnCredits:{IQD:'250',USD:'10.13'}});
  expect(after.positionComplete).toBe(true);expect(after.totals[0]).toMatchObject({claimNet:'-850',supplierPaid:'100',supplierReturnCredit:'250',unallocatedOut:'350',economicNet:'-500'});
  expect(after.totals[0].economicNet).toBe(before.totals[0].economicNet);expect(after.totals[1].economicNet).toBe('10.13');
 });
 it('backward-compatible callers retain legacy supplierFunds behavior unless credit evidence is required',()=>{
  const result=partyEconomicPosition(totals,{...context,requireSupplierReturnCredits:false});expect(result.positionComplete).toBe(true);expect(result.totals[0].economicNet).toBe('-750');
 });
});
describe('party transfer consumption remains backward-compatible after refund reversal',()=>{
 const original={id:'refund',kind:'advance_refund',storeId:'store-a',partyId:'person',advanceId:'advance',voucherId:'refund-voucher',currency:'IQD',amount:'40',effectiveDate:first};
 const reverse={...original,id:'undo',kind:'refund_reversal',voucherId:'undo-voucher',reversalOf:'refund',effectiveDate:used};
 it('only cancels the exact paired refund and retains all other consumption',()=>{const allocation={...original,id:'allocation',kind:'advance_allocation'};expect(partyTransferConsumption([original,reverse,allocation],restored)).toEqual([allocation]);});
 it.each(['supplier','advance','currency','amount','later','duplicate'])('fails closed on %s reversal evidence',kind=>{const r={...reverse};const rows=[original,r];if(kind==='supplier')r.storeId='other';if(kind==='advance')r.advanceId='other';if(kind==='currency')r.currency='USD';if(kind==='amount')r.amount='39';if(kind==='later')r.effectiveDate='2026-12-24';if(kind==='duplicate')rows.push({...r});expect(()=>partyTransferConsumption(rows,restored)).toThrow();});
});
