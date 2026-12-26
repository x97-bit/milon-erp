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
vi.mock('./v2freightGuard',()=>({assertNoActiveFreight:async()=>{if(h.rows.xm_v2_freight_documents?.length)throw Error('Active freight strict refusal');}}));
vi.mock('./imeiGuard',()=>({assertImeisAvailable:async()=>{}}));
vi.mock('./operationSettlement',()=>({operationSettlementDates:async()=>({settlementDate:'2026-12-24'})}));
// Receipt concurrency/replay and SQL isolation are owned by the central SQL suite, not this memory executor.
vi.mock('./operationReceipt',async(importOriginal)=>({...await importOriginal<any>(),withOperation:async(_tx:any,_actor:any,_kind:any,_input:any,run:any)=>run()}));
vi.mock('./purchaseCorrection',async(importOriginal)=>({...await importOriginal<any>(),loadPurchaseCorrections:async()=>[]}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:async()=>null}));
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
const {calculateFreight}=await import('./v2freightCost');
const {PROPORTIONAL_PRETURN_POLICY:policy}=await import('./v5preturnPolicy');
beforeEach(()=>{
  h.fault='';h.writes=[];h.locks=0;vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn","freight","advances"]}');vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES',JSON.stringify({a:policy}));
  const purchase={id:'p',storeId:'a',supplierId:'s',name:'Synthetic 10 units',productType:'accessory',imei:null,purchaseCurrency:'IQD',quantity:10,status:'in_stock',purchaseDate:'2026-12-20',priceOriginal:'200000',priceIQD:200000};
  const stock={id:'i',storeId:'a',supplierId:'s',purchaseId:'p',name:'Synthetic item',productType:'accessory',imei:null,purchaseCurrency:'IQD',quantity:10,reservedQuantity:0,status:'in_stock',itemStatus:'ready',totalCostDinar:200000,purchasePriceDinar:200000};
  const common={basis:'value' as const,evidenceRef:'synthetic-invoice',partyName:'Synthetic party',treatment:'capitalize' as const};
  const result=calculateFreight('s','a','IQD',[{purchaseId:'p',inventoryId:'i',quantity:10,productUnits:2000000n}],[{...common,id:'discount',kind:'supplier-discount',amount:'50000',payeeKind:'supplier',partyId:'s'},{...common,id:'shipping',kind:'shipping',amount:'100000',payeeKind:'third-party',partyId:'carrier'}],'freight-invoice');
  const snapshot={purchase,stock,receiptId:'receipt',quantity:10,beforeIQD:200000,afterIQD:205000};
  const freight={id:'freight',storeId:'a',supplierId:'s',sourceRef:'freight-invoice',effectiveDate:'2026-12-21',currency:'IQD',kind:'post',payload:JSON.stringify({...result,lines:result.lines.map(l=>({...l,inventoryDeltaIQD:'50000',snapshot}))})};
  const payment={id:'payment',storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal:'500000',paymentMethod:'cash',paymentDate:'2026-12-22'};
  h.rows={supplier_purchases:[purchase],suppliers:[{id:'s',storeId:'a',name:'Supplier',balanceIQD:'1150000',balanceUSD:'0.00'}],inventory:[{...stock,totalCostDinar:205000}],maintenance:[],sale_items:[],
    supplier_payments:[payment,{...payment,id:'advance',amountOriginal:'300000',paymentMethod:'party_allocation',reference:'advance-event'}],purchase_payment_terms:[],financial_reversals:[],
    audit_log:[{id:'payment-link',storeId:'a',action:'xm_preturn_payment_allocation',resource:'supplier_payments',resourceId:'payment',details:JSON.stringify({version:1,storeId:'a',supplierId:'s',purchaseId:'p',paymentId:'payment',currency:'IQD',units:'500000',effectiveDate:'2026-12-22',reference:'cash-payment-proof'})}],
    xm_v2_advances_allocations:[{id:'advance-leg',storeId:'a',supplierId:'s',fundId:'fund',eventId:'advance-event',purchaseId:'p',paymentId:'advance',currency:'IQD',amount:'300000'}],xm_v2_advances_events:[{id:'advance-event',storeId:'a',supplierId:'s',fundId:'fund',kind:'allocation',currency:'IQD',amount:'300000',effectiveDate:'2026-12-22'}],
    xm_v2_freight_documents:[freight],xm_v2_freight_allocations:[{id:'allocation',storeId:'a',documentId:'freight',purchaseId:'p',inventoryId:'i',capitalizedUnits:'50000',expenseUnits:'0',inventoryDeltaIQD:'50000',snapshot:JSON.stringify(snapshot)}],xm_v2_freight_liabilities:result.liabilities.map((l,i)=>({...l,id:'liability-'+i,storeId:'a',documentId:'freight',currency:'IQD',effectiveDate:'2026-12-21',evidenceRef:'proof'})),
    inventory_movements:[{id:'receipt',storeId:'a',inventoryItemId:'i',referenceType:'purchase',referenceId:'p',source:'purchase',destination:'inventory',movementType:'in',quantity:10,productType:'accessory',imei:null,movementDate:'2026-12-20'}],
    xm_v2_preturn_documents:[],xm_v2_preturn_lines:[],xm_v2_preturn_credits:[],xm_v2_preturn_allocations:[],xm_v2_preturn_entries:[],journal_entries:[],cash_register_transactions:[],xm_inventory_ledger:[],expenses:[]};
});
async function input(quantity=2,split:any={}){const s=await api.source({optIn:true,policy,purchaseId:'p'});return {optIn:true as const,policy,requestId:'synthetic-return-request',purchaseId:'p',inventoryId:s.inventoryId,expectedSnapshot:s.snapshot,quantity,mode:'partial' as const,effectiveDate:'2026-12-24',reducePayable:String(195000*quantity),refund:'0',futureCredit:'0',supplierReference:'synthetic-supplier-note',reason:'physical synthetic goods returned',...split};}
const reverse=(id:string)=>api.reverse({optIn:true,requestId:'synthetic-reverse-request',id,effectiveDate:'2026-12-24',reason:'physical synthetic goods received back',physicallyReceived:true});
describe('V5 actual return router; synthetic memory executor, not SQL concurrency proof',()=>{
  it('posts 390000 recoverable vs 410000 stock; recognizes 20000 expense and reverses exact original position',async()=>{
    const s=await api.source({optIn:true,policy,purchaseId:'p'});expect(s).toMatchObject({originalUnitCost:'195000',originalUnitCostIqd:205000,sourceOutstanding:'1150000',refundable:'800000',eligibleQuantity:10,minimumEffectiveDate:'2026-12-22'});
    const original=structuredClone([h.rows.supplier_purchases,h.rows.supplier_payments,h.rows.xm_v2_freight_documents,h.rows.xm_v2_freight_liabilities]);
    const posted=await api.create(await input());expect(posted).toMatchObject({supplierAmount:'390000',inventoryCostIqd:'410000',calculation:{nonRecoverableFreightIqd:'20000',remainingInventoryCostIqd:'1640000',recoverableThirdPartyFreightIqd:'0',freightObligationEffectIqd:'0'}});
    expect(h.rows.inventory[0]).toMatchObject({quantity:8,totalCostDinar:205000});expect(h.rows.suppliers[0].balanceIQD).toBe('760000');expect(h.rows.cash_register_transactions).toEqual([]);expect(h.rows.expenses[0]).toMatchObject({amountDinar:20000,paymentMethod:'accrual',category:'preturn_nonrecoverable_freight'});
    expect(h.rows.xm_v2_preturn_entries.find(e=>e.account==='inventory_original_cost').creditUnits).toBe('410000');expect(h.rows.xm_inventory_ledger[0].valuationDeltaDinar).toBe('-410000');
    const undone=await reverse(posted.id);expect(undone.status).toBe('reversed');expect(h.rows.inventory[0]).toMatchObject({quantity:10,totalCostDinar:205000});expect(h.rows.suppliers[0].balanceIQD).toBe('1150000');expect(h.rows.expenses.map(e=>e.amountDinar)).toEqual([20000,-20000]);expect(h.rows.xm_inventory_ledger.map(e=>e.valuationDeltaDinar)).toEqual(['-410000','410000']);
    for(const id of [posted.id,undone.id])expect(h.rows.xm_v2_preturn_entries.filter(e=>e.postingId===id).reduce((n,e)=>n+BigInt(e.debitUnits)-BigInt(e.creditUnits),0n)).toBe(0n);
    expect([h.rows.supplier_purchases,h.rows.supplier_payments,h.rows.xm_v2_freight_documents,h.rows.xm_v2_freight_liabilities]).toEqual(original);
  });
  it('supports supplier refund and future credit, never a carrier refund, and reverses both',async()=>{const p=await api.create(await input(2,{reducePayable:'90000',refund:'200000',futureCredit:'100000'}));expect(h.rows.cash_register_transactions[0]).toMatchObject({direction:'in',amountIQD:200000});expect(h.rows.xm_v2_preturn_credits[0].totalUnits).toBe('100000');await reverse(p.id);expect(h.rows.cash_register_transactions.map(e=>e.direction)).toEqual(['in','out']);expect(h.rows.xm_v2_preturn_credits[0].status).toBe('reversed');expect(h.rows.suppliers[0].balanceIQD).toBe('1150000');});
  it('preserves sold historical cost and permits only eligible partial stock',async()=>{h.rows.inventory[0].quantity=7;h.rows.sale_items=[{id:'sold',storeId:'a',inventoryId:'i',quantity:3,returnedQuantity:0,status:'sold',purchaseCostDinar:201000}];const original=structuredClone(h.rows.sale_items);const p=await api.create(await input());expect(p.calculation).toMatchObject({historicalSoldCostIqd:'603000',remainingInventoryCostIqd:'1025000'});await expect(api.create({...await input(5,{reducePayable:'0',futureCredit:'975000'}),mode:'full'})).rejects.toThrow('full_return_requires_all_remaining_stock');await reverse(p.id);expect(h.rows.inventory[0].quantity).toBe(7);expect(h.rows.sale_items).toEqual(original);});
  it.each(['absent-policy','original-policy','missing-liability','missing-receipt','reserved','stale'])('refuses %s before any financial effect',async(kind)=>{const offer=await input();if(kind==='absent-policy')vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES','{}');if(kind==='original-policy')(offer as any).policy='original-cost-v1';if(kind==='missing-liability')h.rows.xm_v2_freight_liabilities=[];if(kind==='missing-receipt')h.rows.inventory_movements=[];if(kind==='reserved')h.rows.inventory[0].reservedQuantity=10;if(kind==='stale')h.rows.suppliers[0].balanceIQD='1150001';const before=structuredClone(h.rows);await expect(api.create(offer)).rejects.toThrow();expect(h.rows).toEqual(before);expect(h.writes).toEqual([]);});
  it.each(['expenses','xm_v2_preturn_documents','xm_v2_preturn_lines','xm_inventory_ledger'])('rolls back all effects after injected %s failure',async(table)=>{const offer=await input(),before=structuredClone(h.rows);h.fault=table;await expect(api.create(offer)).rejects.toThrow('Injected');expect(h.rows).toEqual(before);expect(h.writes).toEqual([]);});
  it.each(['policy','cost','entries','movement','allocated-credit'])('refuses reversal after changed %s',async(kind)=>{const p=await api.create(await input(2,{reducePayable:'290000',futureCredit:'100000'}));if(kind==='policy')vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES','{}');if(kind==='cost')h.rows.inventory[0].totalCostDinar=205001;if(kind==='entries')h.rows.xm_v2_preturn_entries[0].debitUnits='1';if(kind==='movement')h.rows.inventory_movements=h.rows.inventory_movements.filter(m=>m.id==='receipt');if(kind==='allocated-credit')h.rows.xm_v2_preturn_credits[0].allocatedUnits='1';const before=structuredClone(h.rows),writes=[...h.writes];await expect(reverse(p.id)).rejects.toThrow();expect(h.rows).toEqual(before);expect(h.writes).toEqual(writes);});
});
