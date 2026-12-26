import { beforeEach, describe, it, expect, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({rows:{} as Record<string,any[]>,receipts:new Map<string,any>(),fault:'',docWrites:0,locks:0}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{
  const before=structuredClone(h.rows),receipts=new Map(h.receipts);try{return await run(executor());}catch(e){h.rows=before;h.receipts=receipts;throw e;}
}}}));
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,middleware:t.middleware,protectedProcedure:t.procedure};});
vi.mock('./permissionMiddleware',async()=>{const {middleware}=await import('./trpc');const {TRPCError}=await import('@trpc/server');return {requirePermission:()=>middleware(({ctx,next}:any)=>{if(ctx.user.role!=='store_admin')throw new TRPCError({code:'FORBIDDEN'});return next();})};});
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{h.locks++;}}));
vi.mock('./accountingPeriodGuard',async(original)=>({...await original<any>(),assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./v2freightGuard',()=>({assertNoActiveFreight:async()=>{if(h.fault==='freight')throw Error('Active freight refusal');}}));
vi.mock('./imeiGuard',()=>({assertImeisAvailable:async()=>{}}));
vi.mock('./operationSettlement',()=>({operationSettlementDates:async()=>({settlementDate:'2026-12-24'})}));
vi.mock('./operationReceipt',async(original)=>({...await original<any>(),withOperation:async(_tx:any,actor:any,kind:string,input:any,run:any)=>{
  const key=actor.storeId+':'+kind+':'+input.requestId,hash=JSON.stringify(input),saved=h.receipts.get(key);
  if(saved){if(saved.hash!==hash)throw Error('changed request');return saved.result;}
  const result=await run();h.receipts.set(key,{hash,result});return result;
}}));
vi.mock('./purchaseCorrection',async(original)=>({...await original<any>(),loadPurchaseCorrections:async()=>[]}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:async()=>null}));
vi.mock('./financePostingService',()=>({getActiveSession:async()=>({id:'session'}),getLiveTillBalance:async()=>({expectedIQD:1000000,expectedUSD:1000}),
  requireCashTransaction:async(args:any)=>{const row={id:'cash-'+h.rows.cash_register_transactions.length,...args};delete row.executor;await args.executor.insert({memoryTable:'cash_register_transactions'}).values(row);return row;},
  addJournalEntry:async(args:any)=>{const row={id:'journal-'+h.rows.journal_entries.length,debitAmountIQD:0,creditAmountIQD:0,debitAmountUSD:0,creditAmountUSD:0,...args};delete row.executor;await args.executor.insert({memoryTable:'journal_entries'}).values(row);return row;}
}));
const {v2preturnRouter}=await import('./v2preturnRouter');
const user={storeId:'a',userId:'owner',role:'store_admin'},ctx={user} as any,api=v2preturnRouter.createCaller(ctx);
const dialect=new MySqlDialect();
const name=(t:any)=>t.memoryTable||getTableName(t);
const camel=(f:string)=>f.replace(/_([a-z])/g,(_m,c)=>c.toUpperCase()).replace(/Iqd$/,'IQD').replace(/Usd$/,'USD');
function predicate(condition:any){
  if(!condition)return (_row:any)=>true;
  const {sql,params}=dialect.sqlToQuery(condition);let i=0;const tests:Array<(r:any)=>boolean>=[];
  for(const match of sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=\s*\?|IS NULL)/gi)){
    const field=camel(match[1]);if(match[2].toUpperCase()==='IS NULL')tests.push(r=>r[field]==null);else{const value=params[i++];tests.push(r=>r[field]===value);}
  }
  return (row:any)=>tests.every(test=>test(row));
}
function executor():any{return {
  select:()=>{let table='',condition:any;const q:any={from:(t:any)=>{table=name(t);return q;},where:(c:any)=>{condition=c;return q;}};for(const method of ['limit','for','orderBy'])q[method]=()=>q;q.then=(ok:any,no:any)=>Promise.resolve((h.rows[table]||[]).filter(predicate(condition)).map(r=>({...r}))).then(ok,no);return q;},
  insert:(t:any)=>({values:async(value:any)=>{const table=name(t);if(table==='xm_v2_preturn_documents')h.docWrites++;if(h.fault===table||(h.fault==='second-document'&&h.docWrites===2&&table==='xm_v2_preturn_documents'))throw Error('Injected failure '+table);(h.rows[table]??=[]).push({...value});return [{affectedRows:1}];}}),
  update:(t:any)=>({set:(values:any)=>({where:async(condition:any)=>{let affectedRows=0;for(const row of h.rows[name(t)]||[])if(predicate(condition)(row)){Object.assign(row,values);affectedRows++;}return [{affectedRows}];}})}),
};}
function seed(currency='IQD'){
  const purchase={storeId:'a',supplierId:'s',productType:'accessory',imei:null,purchaseCurrency:currency,quantity:10,status:'in_stock',purchaseDate:'2026-12-20',priceOriginal:currency==='IQD'?'100':'1.01',priceIQD:100};
  const stock={storeId:'a',supplierId:'s',productType:'accessory',imei:null,purchaseCurrency:currency,quantity:10,reservedQuantity:0,status:'in_stock',itemStatus:'ready',totalCostDinar:100,purchasePriceDinar:100};
  h.rows={supplier_purchases:[{...purchase,id:'p1',name:'First'},{...purchase,id:'p2',name:'Second'}],suppliers:[{id:'s',storeId:'a',name:'Supplier',balanceIQD:'2000',balanceUSD:currency==='USD'?'20.20':'0.00'}],inventory:[{...stock,id:'i1',purchaseId:'p1'},{...stock,id:'i2',purchaseId:'p2'}],maintenance:[],sale_items:[],supplier_payments:[],purchase_payment_terms:[],financial_reversals:[],audit_log:[],xm_v2_advances_allocations:[],xm_v2_advances_events:[],xm_v2_preturn_documents:[],xm_v2_preturn_lines:[],xm_v2_preturn_credits:[],xm_v2_preturn_allocations:[],xm_v2_preturn_entries:[],journal_entries:[],cash_register_transactions:[],xm_inventory_ledger:[],inventory_movements:[],expenses:[],xm_v2_bank_accounts:[],xm_v2_bank_operations:[],xm_v2_bank_movements:[]};
}
async function offer(extra:any={}){
  const items=[];for(const purchaseId of ['p1','p2']){const s=await api.source({optIn:true,purchaseId});items.push({purchaseId,inventoryId:s.inventoryId,expectedSnapshot:s.snapshot,quantity:2,mode:'partial' as const,reducePayable:s.currency==='IQD'?'200':'2.02',refund:'0',futureCredit:'0'});}
  return {optIn:true as const,policy:'original-cost-v1' as const,requestId:'batch-request-00001',effectiveDate:'2026-12-24',supplierReference:'supplier-credit-note',reason:'physical goods returned',items,...extra};
}
const undo=(id:string)=>api.reverse({optIn:true,requestId:'reverse-request-'+id,id,effectiveDate:'2026-12-24',reason:'physically received back',physicallyReceived:true});
beforeEach(()=>{h.fault='';h.docWrites=0;h.locks=0;h.receipts.clear();vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn","advances","bank"]}');seed();});
describe('V6B real multi-item router with synthetic executor (not SQL isolation proof)',()=>{
  it.each(['IQD','USD'])('posts and reverses two partial items in %s without new cash or invoice mutation',async currency=>{
    seed(currency);const original=structuredClone(h.rows.supplier_purchases),input=await offer(),posted=await api.createMany(input);
    expect(posted.documents).toHaveLength(2);expect(h.rows.inventory.map(r=>r.quantity)).toEqual([8,8]);expect(h.rows.supplier_purchases).toEqual(original);
    expect(h.rows.suppliers[0][currency==='IQD'?'balanceIQD':'balanceUSD']).toBe(currency==='IQD'?'1600':'16.16');expect(h.rows.cash_register_transactions).toEqual([]);
    expect(await api.createMany(input)).toEqual(posted);expect(h.rows.journal_entries).toHaveLength(2);expect(h.rows.xm_v2_preturn_documents.map(d=>JSON.parse(d.snapshotJson).batchRequestId)).toEqual([input.requestId,input.requestId]);
    await expect(api.createMany({...input,reason:'changed reason'})).rejects.toThrow('changed request');
    for(const d of posted.documents)await undo(d.id);
    expect(h.rows.inventory.map(r=>r.quantity)).toEqual([10,10]);expect(h.rows.suppliers[0][currency==='IQD'?'balanceIQD':'balanceUSD']).toBe(currency==='IQD'?'2000':'20.20');
    expect(h.rows.xm_v2_preturn_documents.map(d=>d.status)).toEqual(['reversed','reversed']);expect(h.rows.xm_v2_preturn_lines.every(l=>l.reversalMovementId)).toBe(true);
    for(const journal of h.rows.journal_entries)expect(h.rows.xm_v2_preturn_entries.filter(e=>e.postingId===journal.referenceId).reduce((n,e)=>n+BigInt(e.debitUnits)-BigInt(e.creditUnits),0n)).toBe(0n);
  });
  it('retains allocated supplier advance payment references; refunds cash/bank plus credit once and reverses independently',async()=>{
    h.rows.suppliers[0].balanceIQD='1600';
    for(const n of [1,2]){h.rows.supplier_payments.push({id:'advance-pay'+n,storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal:'200',paymentMethod:'party_allocation',reference:'event'+n,paymentDate:'2026-12-21'});h.rows.xm_v2_advances_allocations.push({id:'leg'+n,storeId:'a',supplierId:'s',fundId:'fund',eventId:'event'+n,purchaseId:'p'+n,paymentId:'advance-pay'+n,currency:'IQD',amount:'200'});h.rows.xm_v2_advances_events.push({id:'event'+n,storeId:'a',supplierId:'s',fundId:'fund',kind:'allocation',currency:'IQD',amount:'200',effectiveDate:'2026-12-21'});}
    const account={id:'bank',storeId:'a',currency:'IQD',openingAmount:'1000',openingDate:'2026-12-20',overdraftPolicy:'forbid'};h.rows.xm_v2_bank_accounts=[account];
    const payments=structuredClone(h.rows.supplier_payments),input=await offer();
    Object.assign(input.items[0],{reducePayable:'50',refund:'100',futureCredit:'50'});
    Object.assign(input.items[1],{reducePayable:'50',refund:'0',futureCredit:'50',bankRefund:'100',bankAccountId:'bank',bankReference:'refund-transfer-2'});
    const posted=await api.createMany(input);expect(h.rows.cash_register_transactions).toHaveLength(1);expect(h.rows.cash_register_transactions[0]).toMatchObject({direction:'in',amountIQD:100});expect(h.rows.xm_v2_bank_movements[0].signedAmount).toBe('100');expect(h.rows.xm_v2_preturn_credits.map(c=>c.totalUnits)).toEqual(['50','50']);
    expect(await api.createMany(input)).toEqual(posted);expect(h.rows.xm_v2_bank_movements).toHaveLength(1);
    for(const d of posted.documents)await undo(d.id);
    expect(h.rows.cash_register_transactions.map(c=>c.direction)).toEqual(['in','out']);expect(h.rows.xm_v2_bank_movements.map(m=>m.signedAmount)).toEqual(['100','-100']);expect(h.rows.supplier_payments).toEqual(payments);expect(h.rows.suppliers[0].balanceIQD).toBe('1600');
  });
  it.each(['second-document','xm_v2_preturn_lines','xm_inventory_ledger'])('rolls back every item and receipt after %s failure',async fault=>{const input=await offer(),before=structuredClone(h.rows);h.fault=fault;await expect(api.createMany(input)).rejects.toThrow('Injected');expect(h.rows).toEqual(before);expect(h.receipts.size).toBe(0);});
  it.each(['stale','reserved','other-supplier','other-currency','duplicate','aggregate-payable','ambiguous','freight'])('refuses %s with no financial or inventory changes',async kind=>{
    const input=await offer();
    if(kind==='stale')input.items[1].expectedSnapshot='b'.repeat(64);
    if(kind==='reserved')h.rows.inventory[1].reservedQuantity=10;
    if(kind==='other-supplier'){h.rows.supplier_purchases[1].supplierId='other';h.rows.inventory[1].supplierId='other';h.rows.suppliers.push({id:'other',storeId:'a',name:'Other',balanceIQD:'1000',balanceUSD:'0'});}
    if(kind==='other-currency'){h.rows.supplier_purchases[1].purchaseCurrency='USD';h.rows.inventory[1].purchaseCurrency='USD';h.rows.suppliers[0].balanceUSD='1000';}
    if(kind==='duplicate')input.items[1]={...input.items[0]};
    if(kind==='aggregate-payable'){h.rows.suppliers[0].balanceIQD='300';Object.assign(input,await offer());}
    if(kind==='ambiguous'){h.rows.supplier_payments.push({id:'unknown',storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal:'100',paymentMethod:'cash',paymentDate:'2026-12-21'});Object.assign(input,await offer());}
    if(kind==='freight')h.fault='freight';
    const before=structuredClone(h.rows);await expect(api.createMany(input)).rejects.toThrow();expect(h.rows).toEqual(before);expect(h.rows.journal_entries).toEqual([]);expect(h.receipts.size).toBe(0);
  });
  it('gates and validates multi-item permissions and caller opt-in before storage',async()=>{
    const input=await offer(),locks=h.locks;vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect(api.createMany(input)).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.locks).toBe(locks);
    await expect(api.createMany({...input,optIn:false} as any)).rejects.toMatchObject({code:'BAD_REQUEST'});
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn"]}');await expect(v2preturnRouter.createCaller({user:{...user,role:'user'}} as any).createMany(input)).rejects.toMatchObject({code:'FORBIDDEN'});
    await expect(api.createMany({...input,items:input.items.slice(0,1)})).rejects.toMatchObject({code:'BAD_REQUEST'});expect(h.rows.xm_v2_preturn_documents).toEqual([]);
  });
});
