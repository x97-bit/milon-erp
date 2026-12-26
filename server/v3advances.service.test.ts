import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest';
import { getTableName,sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({state:{} as Record<string,any[]>,receipts:new Map<string,any>(),denyParty:false,failInsert:'',steps:[] as string[],cash:vi.fn(),journal:vi.fn(),till:vi.fn(),party:vi.fn(),period:vi.fn()}));
const dialect=new MySqlDialect();
function matching(table:any,condition:any,row:any){
  if(!condition)return true;
  const q=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`);
  const names=[...q.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m=>m[1]);
  const columns=Object.entries(table).filter(([,v]:any)=>v&&typeof v==='object'&&typeof v.name==='string');
  return names.every((name,i)=>{const property=columns.find(([,v]:any)=>v.name===name)?.[0];return property!==undefined&&row[property]===q.params[i];});
}
function transaction(){
  return {
    select:()=>({from:(table:any)=>{
      let condition:any,limit:number|undefined,joined=false;
      const q:any={where:(c:any)=>{condition=c;return q;},limit:(n:number)=>{limit=n;return q;},for:()=>q,orderBy:()=>q,innerJoin:()=>{joined=true;return q;},then:(ok:any,no:any)=>{
        let rows=(h.state[getTableName(table)]??[]).filter(r=>matching(table,condition,r));
        if(joined)rows=rows.map(reversal=>({reversal,payment:(h.state.supplier_payments??[]).find(p=>p.id===reversal.sourceId)})).filter(r=>r.payment?.storeId===r.reversal.storeId);
        return Promise.resolve(limit===undefined?rows:rows.slice(0,limit)).then(ok,no);
      }};return q;
    }}),
    insert:(table:any)=>({values:async(value:any)=>{const name=getTableName(table);h.steps.push(`insert:${name}`);if(h.failInsert===name)throw Error('injected insert failure');(h.state[name]??=[]).push({...value});return [{affectedRows:1}];}}),
    update:(table:any)=>({set:(value:any)=>({where:async(condition:any)=>{const name=getTableName(table);h.steps.push(`update:${name}`);let affectedRows=0;for(const row of h.state[name]??[])if(matching(table,condition,row)){Object.assign(row,value);affectedRows++;}return [{affectedRows}];}})}),
  };
}
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{const before=structuredClone(h.state),receipts=new Map(h.receipts);try{return await run(transaction());}catch(e){h.state=before;h.receipts=receipts;throw e;}}}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{h.steps.push('store-lock');}}));
vi.mock('./accountingPeriodGuard',()=>({assertAccountingPeriodOpen:(input:any)=>{h.steps.push('period');return h.period(input);}}));
vi.mock('./partyAccess',()=>({requireParty:async(...args:any[])=>{h.steps.push('party-permission');h.party(...args);if(h.denyParty)throw Object.assign(Error('party denied'),{code:'FORBIDDEN'});return {name:'party',storeId:'store-a'};}}));
vi.mock('./operationReceipt',async()=>{const {createHash}=await import('node:crypto');return {withOperation:async(_:any,user:any,kind:string,input:any,run:any)=>{
  const key=`${user.storeId}:${user.userId}:${kind}:${input.requestId}`,fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex'),saved=h.receipts.get(key);
  if(saved){if(saved.fingerprint!==fingerprint)throw Object.assign(Error('changed request'),{code:'CONFLICT'});return saved.result;}
  const result=await run();h.receipts.set(key,{fingerprint,result});return result;
}};});
vi.mock('./partyObligation',()=>({partyFinanceEnabled:()=>process.env.MILON_PARTY_FINANCE==='1',assertPartyFinanceEnabled:()=>{if(process.env.MILON_PARTY_FINANCE!=='1')throw Object.assign(Error('legacy off'),{code:'PRECONDITION_FAILED'});}}));
vi.mock('./partyVouchers',()=>({checkVoucherEvidence:(v:any,c:any[],j:any[])=>c.length===1&&j.length===1&&c[0].id===v.cashTransactionId&&j[0].id===v.journalEntryId&&c[0].direction==='out'?[]:['mismatch']}));
vi.mock('./financePostingService',()=>({requireCashTransaction:(input:any)=>h.cash(input),addJournalEntry:(input:any)=>h.journal(input),assertSalesTillOpen:(...args:any[])=>h.till(...args)}));
vi.mock('./purchaseCorrection',()=>({loadPurchaseCorrections:async()=>[]}));
vi.mock('./supplierOpening',()=>({supplierOpening:async()=>undefined}));
const {advancesCommand,advancesStatement,advancesPartySources,availableAdvance,invoiceSnapshots}=await import('./v2advancesService');
const user={storeId:'store-a',userId:'owner-a',role:'store_admin'},date='2026-12-24';
const base=(extra:any={})=>({supplierId:'supplier-a',requestId:'request-00000001',effectiveDate:date,reason:'verified document',approved:true,...extra});
function source(ledger='v2'){
 const prefix=ledger==='v2'?'xm_v2_party_':'xm_party_';
 h.state[prefix+'advances']=[{id:'advance-a',storeId:'store-a',partyId:'party-a',direction:'out',currency:'IQD',amount:'500.00',remaining:'300.00',voucherId:'voucher-a',effectiveDate:'2026-12-20'}];
 h.state[prefix+'settlements']=[{id:'used-a',storeId:'store-a',partyId:'party-a',kind:'advance_allocation',currency:'IQD',amount:'200.00',advanceId:'advance-a',effectiveDate:'2026-12-21'}];
 h.state[ledger==='v2'?'xm_v2_party_vouchers':'xm_party_vouchers']=[{id:'voucher-a',storeId:'store-a',partyKey:'party:party-a',kind:'advance',direction:'out',currency:'IQD',amount:'500',effectiveDate:'2026-12-20',sessionId:'session-a',cashTransactionId:'cash-a',journalEntryId:'journal-a'}];
 h.state.cash_register_transactions=[{id:'cash-a',storeId:'store-a',referenceId:'voucher-a',referenceType:'party_voucher',direction:'out'}];h.state.journal_entries=[{id:'journal-a',storeId:'store-a',referenceId:'voucher-a',referenceType:'party_voucher'}];
}
const adopt=(extra:any={})=>base({partyId:'party-a',partyAdvanceId:'advance-a',sourceLedger:'v2',expectedRemaining:'300',...extra});
afterEach(()=>{vi.useRealTimers();});
beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(date+'T10:00:00+03:00'));
 vi.clearAllMocks();h.receipts.clear();h.steps.length=0;h.denyParty=false;h.failInsert='';
 vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({'store-a':['advances','party']}));vi.stubEnv('MILON_PARTY_FINANCE','1');
 h.state={suppliers:[{id:'supplier-a',storeId:'store-a',name:'supplier',balanceIQD:0,balanceUSD:'0.00'}],xm_party_links:[{id:'link-a',storeId:'store-a',partyId:'party-a',sourceKey:'supplier:supplier-a',role:'supplier'}]};source();
 h.cash.mockResolvedValue({id:'new-cash'});h.journal.mockResolvedValue({id:'new-journal'});h.till.mockResolvedValue({sessionId:'session-a'});h.period.mockResolvedValue(undefined);
});
describe('actual supplier advance service with isolated in-memory executor',()=>{
 it('moves only reconciled residual and retains source receipt with no new cash/journal',async()=>{
  const input=adopt(),first=await advancesCommand(user,input,'adoptPartyAdvance');expect(first).toMatchObject({amount:'300',cashEffect:'0',sourceVoucherId:'voucher-a',sourceLedger:'v2'});
  expect(h.state.xm_v2_party_advances[0].remaining).toBe('0');expect(h.state.xm_v2_party_settlements.at(-1)).toMatchObject({kind:'supplier_transfer',amount:'300',advanceId:'advance-a',voucherId:'voucher-a'});
  expect(h.state.xm_v2_advances_funds[0]).toMatchObject({partyAdvanceId:'v2:advance-a',sourceReference:'v2:voucher-a',cashTransactionId:'cash-a',journalEntryId:'journal-a'});
  expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();expect(h.till).not.toHaveBeenCalled();expect(h.state.cash_register_transactions).toHaveLength(1);expect(h.state.journal_entries).toHaveLength(1);
  expect(await advancesCommand(user,input,'adoptPartyAdvance')).toEqual(first);expect(h.state.xm_v2_advances_funds).toHaveLength(1);expect(h.steps[0]).toBe('store-lock');
 });
 it('retains legacy default and separates equal source IDs across source ledgers',async()=>{
  source('legacy');const input=adopt();delete input.sourceLedger;await advancesCommand(user,input,'adoptPartyAdvance');
  expect(h.state.xm_party_advances[0].remaining).toBe('0');expect(h.state.xm_v2_party_advances[0].remaining).toBe('300.00');
  await advancesCommand(user,adopt({requestId:'request-00000002'}),'adoptPartyAdvance');expect(h.state.xm_v2_advances_funds.map(x=>x.partyAdvanceId)).toEqual(['advance-a','v2:advance-a']);
 });
 it('lists only proved original receipts and explicit partial-list flag',async()=>{const result=await advancesPartySources(user,{supplierId:'supplier-a',effectiveDate:date});expect(result.items).toEqual([expect.objectContaining({partyAdvanceId:'advance-a',sourceLedger:'v2',remaining:'300',cashTransactionId:'cash-a'})]);expect(result.hasMore).toBe(false);expect(h.cash).not.toHaveBeenCalled();});
 it('excludes corrupt source instead of presenting guessed residual',async()=>{h.state.xm_v2_party_advances[0].remaining='301';const result=await advancesPartySources(user,{supplierId:'supplier-a',effectiveDate:date});expect(result.items).toEqual([]);expect(result.ineligibleCount).toBe(1);});
 it('rejects stale preview without any source mutation',async()=>{const before=structuredClone(h.state);await expect(advancesCommand(user,adopt({expectedRemaining:'299'}),'adoptPartyAdvance')).rejects.toThrow('تغير');expect(h.state).toEqual(before);});
 it('rolls source consumption back when destination insert fails',async()=>{h.failInsert='xm_v2_advances_funds';const before=structuredClone(h.state);await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toThrow('injected');expect(h.state).toEqual(before);expect(h.receipts.size).toBe(0);});
 it('denies changed request, second transfer, wrong supplier, or cross-store source',async()=>{
  await advancesCommand(user,adopt(),'adoptPartyAdvance');await expect(advancesCommand(user,adopt({reason:'changed'}),'adoptPartyAdvance')).rejects.toThrow('changed');
  await expect(advancesCommand(user,adopt({requestId:'request-00000002'}),'adoptPartyAdvance')).rejects.toThrow();
  await expect(advancesCommand(user,adopt({supplierId:'other'}),'adoptPartyAdvance')).rejects.toThrow();
  await expect(advancesCommand({...user,storeId:'store-b'},adopt(),'adoptPartyAdvance')).rejects.toMatchObject({code:'FORBIDDEN'});
 });
 it('rejects source cash duplicates or missing journal before transfer',async()=>{h.state.cash_register_transactions.push({...h.state.cash_register_transactions[0],id:'duplicate'});await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toThrow('الدليل');expect(h.state.xm_v2_party_advances[0].remaining).toBe('300.00');});
 it('enforces source opt-in and current party permissions before receipt replay',async()=>{
  await advancesCommand(user,adopt(),'adoptPartyAdvance');h.denyParty=true;await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toMatchObject({code:'FORBIDDEN'});
  h.denyParty=false;vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({'store-a':['advances']}));await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toMatchObject({code:'FORBIDDEN'});
 });
 it('OFF by default denies read and write before opening a transaction',async()=>{vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect(advancesPartySources(user,{supplierId:'supplier-a',effectiveDate:date})).rejects.toMatchObject({code:'FORBIDDEN'});await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.steps).toEqual([]);});
 it('denies closed period atomically',async()=>{h.period.mockRejectedValueOnce(Error('closed period'));const before=structuredClone(h.state);await expect(advancesCommand(user,adopt(),'adoptPartyAdvance')).rejects.toThrow('closed period');expect(h.state).toEqual(before);});
 it('allocates to two actual invoices and reverses without any cash; historical paidNow unchanged',async()=>{
  const fund=await advancesCommand(user,adopt(),'adoptPartyAdvance');
  h.state.supplier_purchases=[{id:'p1',storeId:'store-a',supplierId:'supplier-a',name:'p1',purchaseDate:'2026-12-20',purchaseCurrency:'IQD',priceOriginal:'200.00',quantity:1},{id:'p2',storeId:'store-a',supplierId:'supplier-a',name:'p2',purchaseDate:'2026-12-20',purchaseCurrency:'IQD',priceOriginal:'100.00',quantity:1}];
  h.state.supplier_payments=[{id:'initial',storeId:'store-a',supplierId:'supplier-a',paymentDate:'2026-12-20',paymentCurrency:'IQD',amountOriginal:'20',amountUSD:'0.00'}];h.state.purchase_payment_terms=[{id:'term',storeId:'store-a',sourceType:'supplier',purchaseId:'p1',supplierPaymentId:'initial',paidNow:'20.00'}];h.state.suppliers[0].balanceIQD=280;
  const originalPurchases=structuredClone(h.state.supplier_purchases),terms=structuredClone(h.state.purchase_payment_terms);
  const allocation=await advancesCommand(user,base({requestId:'request-allocation',fundId:fund.id,targets:[{purchaseId:'p1',amount:'80',expectedRemaining:'180'},{purchaseId:'p2',amount:'100',expectedRemaining:'100'}]}),'allocate');
  expect(allocation).toMatchObject({remaining:'120',cashEffect:'0'});expect(h.state.suppliers[0].balanceIQD).toBe(100);expect(h.state.supplier_payments.slice(1)).toHaveLength(2);expect(h.state.supplier_payments.slice(1).every(p=>p.paymentMethod==='party_allocation'&&!p.cashTransactionId&&!p.journalEntryId)).toBe(true);
  expect(h.state.supplier_purchases).toEqual(originalPurchases);expect(h.state.purchase_payment_terms).toEqual(terms);expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
  const reversal=await advancesCommand(user,base({requestId:'request-reversal',fundId:fund.id,eventId:allocation.id}),'reverseAllocation');expect(reversal).toMatchObject({remaining:'300',cashEffect:'0'});expect(h.state.financial_reversals).toHaveLength(2);expect(h.state.suppliers[0].balanceIQD).toBe(280);expect(h.state.xm_v2_advances_events).toHaveLength(2);expect(h.state.xm_v2_party_advances[0].remaining).toBe('0');expect(h.cash).not.toHaveBeenCalled();
 });
 it('refund and refund reversal post only their own cash once; source voucher never reversed',async()=>{
  h.state.cash_register_sessions=[{id:'session-a',storeId:'store-a',openingBalanceIQD:1000,openingBalanceUSD:'0.00'}];
  const fund=await advancesCommand(user,adopt(),'adoptPartyAdvance'),input=base({requestId:'request-refund',fundId:fund.id,amount:'100'});
  const refund=await advancesCommand(user,input,'refund');expect(refund).toMatchObject({remaining:'200',cashEffect:'100'});expect(h.cash).toHaveBeenCalledTimes(1);expect(h.cash.mock.calls[0][0]).toMatchObject({direction:'in',amountIQD:100,referenceId:refund.id});expect(h.journal).toHaveBeenCalledTimes(1);
  expect(await advancesCommand(user,input,'refund')).toEqual(refund);expect(h.cash).toHaveBeenCalledTimes(1);
  const reversed=await advancesCommand(user,base({requestId:'request-refund-reverse',fundId:fund.id,eventId:refund.id}),'reverseRefund');expect(reversed).toMatchObject({remaining:'300',cashEffect:'-100'});expect(h.cash).toHaveBeenCalledTimes(2);expect(h.cash.mock.calls[1][0]).toMatchObject({direction:'out',amountIQD:100,referenceId:reversed.id});expect(h.state.xm_v2_party_vouchers).toHaveLength(1);expect(h.state.xm_v2_party_advances[0].remaining).toBe('0');
  await expect(advancesCommand(user,base({requestId:'request-source-reverse',fundId:fund.id}),'reverseFund')).rejects.toThrow('لا تعكس');expect(h.cash).toHaveBeenCalledTimes(2);
 });
 it('currency/history guards fail closed rather than erasing events',()=>{
  const fund={id:'f',currency:'IQD',amount:'100',effectiveDate:'2026-12-20'};
  expect(()=>availableAdvance(fund,[{fundId:'f',currency:'USD',kind:'allocation',amount:'10',effectiveDate:date}])).toThrow();
  expect(()=>availableAdvance(fund,[{fundId:'f',currency:'IQD',kind:'allocation',amount:'10',effectiveDate:'2026-12-19'}])).toThrow();
 });
});
