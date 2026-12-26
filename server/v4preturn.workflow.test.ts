import { beforeEach, describe, it, expect, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h = vi.hoisted(() => ({ rows:{} as Record<string,any[]>, fault:'', writes:[] as string[], locks:0 }));
vi.mock('./db', async () => ({ schema: await import('../drizzle/schema'), db: { transaction: async (run:any) => {
  const before=structuredClone(h.rows), beforeWrites=[...h.writes];
  try { return await run(executor()); } catch(error) {h.rows=before;h.writes=beforeWrites;throw error;}
} } }));
vi.mock('./trpc', async () => {const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,middleware:t.middleware,protectedProcedure:t.procedure};});
vi.mock('./permissionMiddleware',async()=>{const {middleware}=await import('./trpc');return {requirePermission:()=>middleware(({next}:any)=>next())};});
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{h.locks++;}}));
vi.mock('./accountingPeriodGuard',async(importOriginal)=>({...await importOriginal<any>(),assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./v2freightGuard',()=>({assertNoActiveFreight:async()=>{}}));
vi.mock('./imeiGuard',()=>({assertImeisAvailable:async()=>{}}));
vi.mock('./operationSettlement',()=>({operationSettlementDates:async()=>({settlementDate:'2026-12-24'})}));
// Receipt concurrency/replay and SQL isolation are owned by the central SQL suite, not this memory executor.
vi.mock('./operationReceipt',async(importOriginal)=>({...await importOriginal<any>(),withOperation:async(_tx:any,_actor:any,_kind:any,_input:any,run:any)=>run()}));
vi.mock('./purchaseCorrection',async(importOriginal)=>({...await importOriginal<any>(),loadPurchaseCorrections:async()=>[{id:'correction',purchaseId:'p',storeId:'a',supplierId:'s',sequence:1,effectiveDate:'2026-12-21',after:{priceOriginal:'12000',priceIQD:12000,priceUSD:'8',exchangeRateAtPurchase:1500}}]}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:async()=>({terms:{id:'terms',storeId:'a',purchaseId:'p',sourceType:'supplier',currency:'IQD',paidNow:'20000',supplierPaymentId:'now'}})}));
vi.mock('./financePostingService',()=>({getActiveSession:async()=>({id:'session'}),getLiveTillBalance:async()=>({expectedIQD:1000000,expectedUSD:1000}),
  requireCashTransaction:async(args:any)=>{const row={id:'cash-'+h.rows.cash_register_transactions.length,...args};delete row.executor;await args.executor.insert({memoryTable:'cash_register_transactions'}).values(row);return row;},
  addJournalEntry:async(args:any)=>{const row={id:'journal-'+h.rows.journal_entries.length,debitAmountIQD:0,creditAmountIQD:0,debitAmountUSD:0,creditAmountUSD:0,...args};delete row.executor;await args.executor.insert({memoryTable:'journal_entries'}).values(row);return row;}
}));
const { v2preturnRouter } = await import('./v2preturnRouter');
const api=v2preturnRouter.createCaller({user:{storeId:'a',userId:'owner',role:'store_admin'}} as any);
const dialect=new MySqlDialect();
function tableName(table:any):string{return table.memoryTable||getTableName(table);}
const camel=(field:string)=>field.replace(/_([a-z])/g,(_m,c)=>c.toUpperCase()).replace(/Iqd$/, 'IQD').replace(/Usd$/, 'USD');
function predicate(condition:any) {
  if(!condition)return (_row:any)=>true;
  const {sql,params}=dialect.sqlToQuery(condition);let i=0;const tests:Array<(r:any)=>boolean>=[];
  for(const match of sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=\s*\?|IS NULL)/gi)) {
    const field=camel(match[1]);if(match[2].toUpperCase()==='IS NULL')tests.push(r=>r[field]==null);else {const value=params[i++];tests.push(r=>r[field]===value);}
  }
  return (row:any)=>tests.every(test=>test(row));
}
function executor():any {
  return {
    select:()=>{let table='',condition:any;const q:any={from:(t:any)=>{table=tableName(t);return q;},where:(c:any)=>{condition=c;return q;}};
      for(const method of ['limit','for','orderBy'])q[method]=()=>q;
      q.then=(resolve:any,reject:any)=>Promise.resolve((h.rows[table]||[]).filter(predicate(condition)).map(r=>({...r}))).then(resolve,reject);return q;},
    insert:(t:any)=>({values:async(value:any)=>{const table=tableName(t);if(h.fault===table)throw Error('Injected write failure: '+table);if(!h.rows[table])h.rows[table]=[];h.rows[table].push({...value});h.writes.push(table);}}),
    update:(t:any)=>({set:(values:any)=>({where:async(condition:any)=>{let affectedRows=0;for(const row of h.rows[tableName(t)]||[])if(predicate(condition)(row)){Object.assign(row,values);affectedRows++;}return [{affectedRows}];}})}),
  };
}
const payment=(id:string,amount:string,extra:any={})=>({id,storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal:amount,paymentDate:'2026-12-20',...extra});
beforeEach(()=>{
  h.fault='';h.writes=[];h.locks=0;process.env.NODE_ENV='test';process.env.XM_V2_DEVELOPMENT_GRANTS='{"a":["preturn","bank","advances"]}';
  const link=(id:string,units:string)=>({id:'link-'+id,storeId:'a',action:'xm_preturn_payment_allocation',resource:'supplier_payments',resourceId:id,details:JSON.stringify({version:1,storeId:'a',supplierId:'s',purchaseId:'p',paymentId:id,currency:'IQD',units,effectiveDate:'2026-12-22',reference:'wire-'+id})});
  h.rows={
    supplier_purchases:[{id:'p',storeId:'a',supplierId:'s',name:'Original receipt',productType:'accessory',imei:null,purchaseCurrency:'IQD',quantity:10,status:'active',purchaseDate:'2026-12-18',priceOriginal:'10000',priceIQD:10000}],
    suppliers:[{id:'s',storeId:'a',name:'Supplier',balanceIQD:'55000',balanceUSD:'0.00'}],
    inventory:[{id:'i',storeId:'a',supplierId:'s',purchaseId:'p',name:'Original item',productType:'accessory',imei:null,purchaseCurrency:'IQD',quantity:8,reservedQuantity:0,status:'in_stock',itemStatus:'ready',totalCostDinar:12000,purchasePriceDinar:12000}],
    supplier_payments:[payment('now','20000'),payment('one','10000'),payment('two','15000'),payment('advance','10000',{paymentMethod:'party_allocation',reference:'event',paymentDate:'2026-12-22'})],
    purchase_payment_terms:[{id:'terms',storeId:'a',sourceType:'supplier',purchaseId:'p',supplierPaymentId:'now'}],
    audit_log:[link('one','10000'),link('two','15000')],financial_reversals:[],maintenance:[],
    xm_v2_advances_allocations:[{id:'advance-leg',storeId:'a',supplierId:'s',fundId:'fund',eventId:'event',purchaseId:'p',paymentId:'advance',currency:'IQD',amount:'10000'}],
    xm_v2_advances_events:[{id:'event',storeId:'a',supplierId:'s',fundId:'fund',kind:'allocation',currency:'IQD',amount:'10000',effectiveDate:'2026-12-22'}],
    xm_v2_preturn_documents:[{id:'prior',storeId:'a',supplierId:'s',purchaseId:'p',status:'posted',quantity:2,supplierUnits:'24000',inventoryCostIqd:'24000',reduceUnits:'10000',refundUnits:'10000',futureUnits:'4000',effectiveDate:'2026-12-23'}],
    xm_v2_preturn_lines:[],xm_v2_preturn_credits:[],xm_v2_preturn_entries:[],xm_v2_preturn_allocations:[],
    xm_v2_bank_accounts:[{id:'bank',storeId:'a',currency:'IQD',openingDate:'2026-12-18',openingAmount:'0',overdraftPolicy:'forbid'}],xm_v2_bank_operations:[],xm_v2_bank_movements:[],
    journal_entries:[],cash_register_transactions:[],inventory_movements:[],xm_inventory_ledger:[],
  };
});
async function offer() {const source=await api.source({optIn:true,purchaseId:'p'});return {optIn:true as const,policy:'original-cost-v1' as const,requestId:'request-create-1',purchaseId:'p',inventoryId:source.inventoryId,expectedSnapshot:source.snapshot,quantity:4,mode:'partial' as const,effectiveDate:'2026-12-24',reducePayable:'12000',refund:'16000',bankRefund:'12000',bankAccountId:'bank',bankReference:'refund-wire',futureCredit:'8000',supplierReference:'supplier-credit-note',reason:'original goods returned'};}
const reverse=(id:string)=>api.reverse({optIn:true,requestId:'request-reverse-1',id,effectiveDate:'2026-12-24',reason:'physical goods received back',physicallyReceived:true});
describe('V4 actual tRPC purchase return on a bounded memory transaction executor (not SQL evidence)',()=>{
  it('combines corrected cost, partial prior return, paid-now, two payments and advance with four settlements then exact reversal',async()=>{
    const beforePurchase=structuredClone(h.rows.supplier_purchases),beforePayments=structuredClone(h.rows.supplier_payments);
    const source=await api.source({optIn:true,purchaseId:'p'});expect(source).toMatchObject({eligibleQuantity:8,priorQuantity:2,correctionCount:1,originalUnitCost:'12000',originalReceiptUnitCost:'10000',sourceOutstanding:'55000',refundable:'45000',minimumEffectiveDate:'2026-12-23'});
    const posted=await api.create(await offer());expect(posted).toMatchObject({quantity:4,supplierAmount:'48000',inventoryCostIqd:'48000',reducePayable:'12000',refund:'16000',bankRefund:'12000',futureCredit:'8000'});
    expect(h.rows.inventory[0]).toMatchObject({quantity:4,status:'in_stock',totalCostDinar:12000});expect(h.rows.suppliers[0].balanceIQD).toBe('43000');
    expect(h.rows.inventory_movements).toHaveLength(1);expect(h.rows.xm_inventory_ledger[0]).toMatchObject({signedDelta:-4,valuationDeltaDinar:'-48000'});
    expect(h.rows.cash_register_transactions).toHaveLength(1);expect(h.rows.xm_v2_bank_movements[0].signedAmount).toBe('12000');
    expect(h.rows.xm_v2_preturn_credits[0]).toMatchObject({totalUnits:'8000',allocatedUnits:'0',status:'active'});
    const undone=await reverse(posted.id);expect(undone.status).toBe('reversed');expect(h.rows.inventory[0].quantity).toBe(8);expect(h.rows.suppliers[0].balanceIQD).toBe('55000');expect(h.rows.xm_v2_preturn_credits[0].status).toBe('reversed');
    expect(h.rows.inventory_movements).toHaveLength(2);expect(h.rows.xm_inventory_ledger.map(r=>r.signedDelta)).toEqual([-4,4]);expect(h.rows.xm_inventory_ledger.map(r=>r.valuationDeltaDinar)).toEqual(['-48000','48000']);
    expect(h.rows.cash_register_transactions.map(r=>r.direction)).toEqual(['in','out']);expect(h.rows.cash_register_transactions.map(r=>r.amountIQD)).toEqual([16000,16000]);expect(h.rows.xm_v2_bank_movements.map(r=>r.signedAmount)).toEqual(['12000','-12000']);
    for(const id of [posted.id,undone.id]){const entries=h.rows.xm_v2_preturn_entries.filter(r=>r.postingId===id);expect(entries.reduce((n,r)=>n+BigInt(r.debitUnits)-BigInt(r.creditUnits),0n)).toBe(0n);}
    expect(h.rows.supplier_purchases).toEqual(beforePurchase);expect(h.rows.supplier_payments).toEqual(beforePayments);expect(h.locks).toBeGreaterThanOrEqual(4);
  });
  it.each(['xm_v2_preturn_documents','xm_v2_preturn_lines','xm_inventory_ledger'])('rolls back stock cash bank ledger payable and credits after injected %s failure',async(table)=>{
    const input=await offer(),before=structuredClone(h.rows);h.fault=table;await expect(api.create(input)).rejects.toThrow('Injected write failure');expect(h.rows).toEqual(before);expect(h.writes).toEqual([]);h.fault='';await expect(api.create(input)).resolves.toMatchObject({status:'posted'});
  });
  it('missing original movement prevents reversal before any new cash bank or journal',async()=>{
    const posted=await api.create(await offer());h.rows.inventory_movements=[];const before=structuredClone(h.rows),writes=[...h.writes];await expect(reverse(posted.id)).rejects.toThrow('حركة المخزون');expect(h.rows).toEqual(before);expect(h.writes).toEqual(writes);
  });
});
