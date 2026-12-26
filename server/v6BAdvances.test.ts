import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({rows:{} as Record<string,any[]>,locks:0,transactions:0,writes:0,partyDenied:false}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{h.transactions++;return run(executor());}}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{h.locks++;}}));
vi.mock('./partyAccess',()=>({requireParty:async()=>{if(h.partyDenied)throw Error('Party denied');}}));
vi.mock('./financePostingService',()=>({requireCashTransaction:vi.fn(),addJournalEntry:vi.fn(),assertSalesTillOpen:vi.fn()}));
const {advancesExposure,advancesExposureInTx,availableAdvance}=await import('./v2advancesService');
const user={storeId:'a',userId:'owner',role:'store_admin'},dialect=new MySqlDialect();
function matching(table:any,condition:any,row:any){
  if(!condition)return true;const q=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`),names=[...q.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m=>m[1]);
  const columns=Object.entries(table).filter(([,v]:any)=>v&&typeof v==='object'&&typeof v.name==='string');
  return names.every((name,i)=>{const property=columns.find(([,v]:any)=>v.name===name)?.[0];return property!==undefined&&row[property]===q.params[i];});
}
function executor():any{return {
  select:()=>({from:(table:any)=>{let condition:any,limit:number|undefined;const q:any={where:(c:any)=>{condition=c;return q;},limit:(n:number)=>{limit=n;return q;},orderBy:()=>q,for:()=>{h.locks++;return q;},then:(ok:any,no:any)=>{const rows=(h.rows[getTableName(table)]??[]).filter(r=>matching(table,condition,r));return Promise.resolve(limit===undefined?rows:rows.slice(0,limit)).then(ok,no);}};return q;}}),
  insert:()=>{h.writes++;throw Error('not read only');},update:()=>{h.writes++;throw Error('not read only');},
};}
const fund=(extra:any={})=>({id:'fund',storeId:'a',supplierId:'s',kind:'credit',currency:'IQD',amount:'500',effectiveDate:'2026-12-20',sourceReference:'advance-before-purchase',...extra});
const event=(kind:string,amount:string,extra:any={})=>({id:kind,storeId:'a',supplierId:'s',fundId:'fund',currency:'IQD',kind,amount,effectiveDate:'2026-12-21',...extra});
beforeEach(()=>{h.locks=0;h.transactions=0;h.writes=0;h.partyDenied=false;vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["advances","party"]}');h.rows={suppliers:[{id:'s',storeId:'a',name:'Supplier',balanceIQD:0,balanceUSD:'0'}],xm_v2_advances_funds:[fund(),fund({id:'usd',currency:'USD',amount:'1.01'})],xm_v2_advances_events:[],xm_party_links:[],xm_v2_party_advances:[],xm_v2_party_vouchers:[],xm_v2_party_settlements:[]};});
describe('V6B supplier advances authoritative read-only exposure',()=>{
  it('shows an advance before first purchase, currencies independent, without creating any payment',async()=>{
    const before=structuredClone(h.rows),result=await advancesExposure(user,{supplierIds:['s']});expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({complete:false,missingSources:['supplier_return_credits'],returnCreditsAvailable:false,advances:{IQD:{opening:'0',closing:'500',current:'500'},USD:{opening:'0.00',closing:'1.01',current:'1.01'}}});
    expect(result.items[0].sources).toHaveLength(2);
    expect({...result,items:result.items.map(({supplierId,available})=>({supplierId,available}))}).toEqual({items:[{supplierId:'s',available:{IQD:'500',USD:'1.01'}}],policy:'independent-asset; no automatic offset'});expect(h.rows).toEqual(before);expect(h.transactions).toBe(1);expect(h.locks).toBe(1);expect(h.writes).toBe(0);
  });
  it('InTx starts no transaction and takes no locks; equal to normal exposure with duplicate supplier IDs deduplicated',async()=>{
    const result=await advancesExposureInTx(executor(),user,{supplierIds:['s','s']});expect(h.transactions).toBe(0);expect(h.locks).toBe(0);expect(h.writes).toBe(0);expect(await advancesExposure(user,{supplierIds:['s']})).toEqual(result);
  });
  it('uses the allocation/refund authority after partial application across multiple purchases and reversals',async()=>{
    h.rows.xm_v2_advances_events=[event('allocation','200'),event('allocation','100',{id:'allocation2'}),event('refund','50')];
    expect((await advancesExposureInTx(executor(),user,{supplierIds:['s']})).items[0].available.IQD).toBe('150');expect(availableAdvance(h.rows.xm_v2_advances_funds[0],h.rows.xm_v2_advances_events)).toBe(150n);
    h.rows.xm_v2_advances_events.push(event('allocation_reversal','200',{reversalOf:'allocation'}),event('refund_reversal','50',{reversalOf:'refund'}));expect((await advancesExposureInTx(executor(),user,{supplierIds:['s']})).items[0].available.IQD).toBe('400');
  });
  it('shows fully allocated or reversed funds as zero, without removing history',async()=>{h.rows.xm_v2_advances_events=[event('allocation','500')];expect((await advancesExposureInTx(executor(),user,{supplierIds:['s']})).items[0].available.IQD).toBe('0');h.rows.xm_v2_advances_events=[event('fund_reversal','500')];expect((await advancesExposureInTx(executor(),user,{supplierIds:['s']})).items[0].available.IQD).toBe('0');expect(h.rows.xm_v2_advances_funds).toHaveLength(2);});
  it.each(['unknown-supplier','foreign-fund','invalid-currency','excess-allocation','orphan-event','disabled'])('fails closed on %s instead of publishing zero',async kind=>{
    let ids=['s'];if(kind==='unknown-supplier')ids=['other'];if(kind==='foreign-fund')h.rows.xm_v2_advances_funds[0].storeId='b';if(kind==='invalid-currency')h.rows.xm_v2_advances_funds[0].currency='EUR';if(kind==='excess-allocation')h.rows.xm_v2_advances_events=[event('allocation','501')];if(kind==='orphan-event')h.rows.xm_v2_advances_events=[event('refund','1',{fundId:'missing'})];if(kind==='disabled')vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');
    if(kind==='foreign-fund'){h.rows.xm_v2_advances_events=[event('refund','1')];}
    await expect(advancesExposureInTx(executor(),user,{supplierIds:ids})).rejects.toThrow();expect(h.writes).toBe(0);
  });
  it('validates bounded direct caller input, not just router validation',async()=>{for(const supplierIds of [[],Array(201).fill('s'),['supplier:bad']])await expect(advancesExposureInTx(executor(),user,{supplierIds})).rejects.toThrow();expect(h.locks).toBe(0);});
  function transferred(){
    h.rows.xm_v2_advances_funds=[fund({id:'transfer',kind:'party_transfer',partyId:'party',partyAdvanceId:'v2:source',sourceReference:'v2:voucher',cashTransactionId:'cash',journalEntryId:'journal',amount:'300'})];
    h.rows.xm_party_links=[{id:'link',storeId:'a',partyId:'party',sourceKey:'supplier:s',role:'supplier'}];
    h.rows.xm_v2_party_advances=[{id:'source',storeId:'a',partyId:'party',direction:'out',currency:'IQD',amount:'500',remaining:'0',voucherId:'voucher',effectiveDate:'2026-12-19'}];
    h.rows.xm_v2_party_vouchers=[{id:'voucher',storeId:'a',partyKey:'party:party',kind:'advance',direction:'out',currency:'IQD',amount:'500',effectiveDate:'2026-12-19',sessionId:'session',cashTransactionId:'cash',journalEntryId:'journal'}];
    h.rows.xm_v2_party_settlements=[{id:'used',storeId:'a',partyId:'party',advanceId:'source',voucherId:'voucher',kind:'advance_allocation',currency:'IQD',amount:'200',effectiveDate:'2026-12-19'},{id:'transfer',storeId:'a',partyId:'party',advanceId:'source',voucherId:'voucher',kind:'supplier_transfer',currency:'IQD',amount:'300',effectiveDate:'2026-12-20'}];
  }
  it('projects transferred supplier fund only, not additional v2 Party advances; no lock or duplicate cash',async()=>{transferred();h.rows.xm_v2_party_advances.push({id:'unrelated',storeId:'a',partyId:'party',direction:'out',currency:'IQD',amount:'900',remaining:'900',voucherId:'other'});expect((await advancesExposureInTx(executor(),user,{supplierIds:['s']})).items[0].available.IQD).toBe('300');expect(h.locks).toBe(0);expect(h.writes).toBe(0);});
  it.each(['remaining','transfer-leg','source-reference','cash','permission','reversed-voucher','consumption'])('rejects transferred Party overlap or changed %s',async kind=>{transferred();if(kind==='remaining')h.rows.xm_v2_party_advances[0].remaining='300';if(kind==='transfer-leg')h.rows.xm_v2_party_settlements[1].amount='299';if(kind==='source-reference')h.rows.xm_v2_advances_funds[0].partyAdvanceId='v2:other';if(kind==='cash')h.rows.xm_v2_party_vouchers[0].cashTransactionId='other';if(kind==='permission')h.partyDenied=true;if(kind==='reversed-voucher')h.rows.xm_v2_party_vouchers.push({id:'reverse',storeId:'a',reversalOf:'voucher'});if(kind==='consumption')h.rows.xm_v2_party_settlements[0].amount='201';await expect(advancesExposureInTx(executor(),user,{supplierIds:['s']})).rejects.toThrow();expect(h.writes).toBe(0);});
});
