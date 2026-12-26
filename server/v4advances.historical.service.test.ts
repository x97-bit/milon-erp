import { beforeEach,describe,it,expect,vi } from 'vitest';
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
        let rows=(h.state[getTableName(table)]??[]).filter(r=>joined||matching(table,condition,r));
        if(joined){
          rows=rows.map(reversal=>({reversal,payment:(h.state.supplier_payments??[]).find(p=>p.id===reversal.sourceId)})).filter(r=>r.payment?.storeId===r.reversal.storeId);
          const query=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`);
          const predicates=[...query.sql.matchAll(/`([^`]+)`\.`([^`]+)` = \?/g)];
          rows=rows.filter(row=>predicates.every(([_,name,column],i)=>{
            const entity=name==='supplier_payments'?row.payment:row.reversal;
            const property=column.replace(/_([a-z])/g,(_:string,c:string)=>c.toUpperCase());
            return entity[property]===query.params[i];
          }));
        }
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
beforeEach(()=>{
 vi.clearAllMocks();h.receipts.clear();h.steps.length=0;h.denyParty=false;h.failInsert='';
 vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({'store-a':['advances','party']}));vi.stubEnv('MILON_PARTY_FINANCE','1');
 h.state={suppliers:[{id:'supplier-a',storeId:'store-a',name:'supplier',balanceIQD:0,balanceUSD:'0.00'}],xm_party_links:[{id:'link-a',storeId:'store-a',partyId:'party-a',sourceKey:'supplier:supplier-a',role:'supplier'}]};source();
 h.cash.mockResolvedValue({id:'new-cash'});h.journal.mockResolvedValue({id:'new-journal'});h.till.mockResolvedValue({sessionId:'session-a'});h.period.mockResolvedValue(undefined);
});

function historical(currency='IQD'){
 const prices=currency==='IQD'?['200','100']:['0.20','0.10'];
 h.state.supplier_purchases=prices.map((priceOriginal,i)=>({id:`p${i+1}`,storeId:'store-a',supplierId:'supplier-a',name:`invoice-${i+1}`,purchaseDate:'2026-12-20',purchaseCurrency:currency,priceOriginal,quantity:1}));
 const amount=currency==='IQD'?'100':'0.10';
 h.state.supplier_payments=[{id:'historical-a',storeId:'store-a',supplierId:'supplier-a',paymentDate:'2026-12-21',paymentCurrency:currency,amountOriginal:amount,amountUSD:currency==='USD'?amount:'0.00',paymentMethod:'cash',reference:null,cashTransactionId:'history-cash',journalEntryId:'history-journal',notes:'old unassigned payment'}];
 h.state.cash_register_transactions=[{id:'history-cash',storeId:'store-a',sessionId:'old-session',transactionType:'supplier_payment',referenceId:'historical-a',referenceType:'supplier_payment',direction:'out',currency,amountIQD:currency==='IQD'?100:0,amountUSD:currency==='USD'?'0.10':'0.00'}];
 h.state.journal_entries=[{id:'history-journal',storeId:'store-a',entryType:'supplier_payment',entryDate:'2026-12-21',referenceId:'historical-a',referenceType:'supplier_payment',debitAmountIQD:0,debitAmountUSD:'0.00',creditAmountIQD:currency==='IQD'?100:0,creditAmountUSD:currency==='USD'?'0.10':'0.00'}];
 h.state.suppliers[0].balanceIQD=currency==='IQD'?200:0;h.state.suppliers[0].balanceUSD=currency==='USD'?'0.20':'0.00';
}
async function reviewInput(extra:any={}){
 const statement=await advancesStatement(user,{supplierId:'supplier-a'});
 return base({paymentId:'historical-a',expectedSource:statement.unassignedPayments[0].source,targets:[{purchaseId:'p1',amount:'60',expectedRemaining:'200',documentReference:'paper-invoice-1'},{purchaseId:'p2',amount:'40',expectedRemaining:'100',documentReference:'paper-invoice-2'}],...extra});
}
describe('V4 source-safe historical supplier-payment review through actual service',()=>{
 it('reviews full original payment across two invoices with zero cash, journal, payable or source mutation',async()=>{
  historical();const before=structuredClone(h.state),input=await reviewInput();const result=await advancesCommand(user,input,'reviewHistoricalPayment');
  expect(result).toMatchObject({paymentId:'historical-a',amount:'100',cashEffect:'0',payableEffect:'0',sourceCashTransactionId:'history-cash',sourceJournalEntryId:'history-journal'});
  for(const table of ['supplier_payments','supplier_purchases','suppliers','cash_register_transactions','journal_entries'])expect(h.state[table]).toEqual(before[table]);
  expect(h.state.xm_v2_advances_funds).toBeUndefined();expect(h.state.xm_v2_advances_allocations).toBeUndefined();expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();expect(h.till).not.toHaveBeenCalled();
  const statement=await advancesStatement(user,{supplierId:'supplier-a'});
  expect(statement.unassignedPayments).toEqual([]);expect(statement.invoices.map(i=>[i.paidAtPurchase,i.historicalAllocated,i.remaining,i.evidenceComplete])).toEqual([['0','60','140',true],['0','40','60',true]]);expect(statement.reconciliation.IQD).toBe(0);expect(statement.assetByCurrency.IQD.current).toBe('0');expect(statement.historicalReviews[0].review.targets).toEqual(input.targets.map(({expectedRemaining,...t}:any)=>t));
  expect(await advancesCommand(user,input,'reviewHistoricalPayment')).toEqual(result);expect(h.state.xm_v2_advances_events).toHaveLength(1);
  await expect(advancesCommand(user,{...input,reason:'changed'},'reviewHistoricalPayment')).rejects.toThrow('changed');
  await expect(advancesCommand(user,{...input,requestId:'another-review'},'reviewHistoricalPayment')).rejects.toThrow('منسوبة');
 });
 it('allows partial advance allocation after historical review then reverses both independently',async()=>{
  historical();const review=await advancesCommand(user,await reviewInput(),'reviewHistoricalPayment');
  const f=await advancesCommand(user,base({requestId:'fund',kind:'credit',currency:'IQD',amount:'200',sourceReference:'credit-doc'}),'create');
  const a=await advancesCommand(user,base({requestId:'allocate',fundId:f.id,targets:[{purchaseId:'p1',amount:'100',expectedRemaining:'140'},{purchaseId:'p2',amount:'60',expectedRemaining:'60'}]}),'allocate');
  expect(a).toMatchObject({cashEffect:'0',remaining:'40'});expect(h.state.suppliers[0].balanceIQD).toBe(40);
  await advancesCommand(user,base({requestId:'reverse-allocation',fundId:f.id,eventId:a.id}),'reverseAllocation');
  const rInput=base({requestId:'reverse-review',paymentId:'historical-a',eventId:review.id});const r=await advancesCommand(user,rInput,'reverseHistoricalReview');expect(r).toMatchObject({cashEffect:'0',payableEffect:'0'});expect(await advancesCommand(user,rInput,'reverseHistoricalReview')).toEqual(r);
  expect(h.state.suppliers[0].balanceIQD).toBe(200);const statement=await advancesStatement(user,{supplierId:'supplier-a'});expect(statement.unassignedPayments).toHaveLength(1);expect(statement.historicalReviews[0].reversed).toBe(true);expect(statement.invoices.map(i=>i.remaining)).toEqual(['200','100']);expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
  await expect(advancesCommand(user,base({requestId:'allocate-again',fundId:f.id,targets:[{purchaseId:'p1',amount:'10',expectedRemaining:'200'}]}),'allocate')).rejects.toThrow('غير منسوبة');
  await expect(advancesCommand(user,{...rInput,requestId:'reverse-again'},'reverseHistoricalReview')).rejects.toThrow('سبق');
 });
 it('historical report keeps original payment and shows attribution only from review date',async()=>{
  historical();const reviewed=await advancesCommand(user,await reviewInput(),'reviewHistoricalPayment');
  const old=await advancesStatement(user,{supplierId:'supplier-a',dateTo:'2026-12-23'}),current=await advancesStatement(user,{supplierId:'supplier-a',dateFrom:date,dateTo:date});
  expect(old.invoices[0].historicalAllocated).toBe('0');expect(old.invoices[0].remaining).toBe('200');expect(old.unassignedPayments).toHaveLength(1);expect(old.payable.closingBalance).toBe(200);expect(current.invoices[0].historicalAllocated).toBe('60');expect(current.payable.openingBalance).toBe(200);expect(current.payable.closingBalance).toBe(200);
  await advancesCommand(user,base({requestId:'review-reversal',paymentId:'historical-a',eventId:reviewed.id}),'reverseHistoricalReview');
  expect((await advancesStatement(user,{supplierId:'supplier-a'})).invoices[0].historicalAllocated).toBe('0');expect(h.state.supplier_payments).toHaveLength(1);
 });
 it.each([
  ['missing cash',()=>{h.state.cash_register_transactions=[];}],
  ['duplicate cash',()=>{h.state.cash_register_transactions.push({...h.state.cash_register_transactions[0],id:'duplicate'});}],
  ['cash amount',()=>{h.state.cash_register_transactions[0].amountIQD=99;}],
  ['cross-currency cash',()=>{h.state.cash_register_transactions[0].amountUSD='0.01';}],
  ['wrong cash direction',()=>{h.state.cash_register_transactions[0].direction='in';}],
  ['missing journal',()=>{h.state.journal_entries=[];}],
  ['duplicate journal',()=>{h.state.journal_entries.push({...h.state.journal_entries[0],id:'duplicate'});}],
  ['journal amount',()=>{h.state.journal_entries[0].creditAmountIQD=101;}],
  ['journal date',()=>{h.state.journal_entries[0].entryDate='2026-12-22';}],
  ['foreign journal',()=>{h.state.journal_entries[0].storeId='store-b';}],
  ['reversed original',()=>{h.state.financial_reversals=[{id:'r',storeId:'store-a',sourceType:'supplier_payment',sourceId:'historical-a',reversalDate:date}];}],
 ])('rejects %s without any writes or receipt',async(_,mutate)=>{historical();const input=await reviewInput();mutate();const before=structuredClone(h.state);await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow();expect(h.state).toEqual(before);expect(h.receipts.size).toBe(0);expect(h.cash).not.toHaveBeenCalled();});
 it.each([
  ['partial unsupported source', {targets:[{purchaseId:'p1',amount:'99',expectedRemaining:'200',documentReference:'doc'}]}],
  ['duplicate invoice', {targets:[{purchaseId:'p1',amount:'50',expectedRemaining:'200',documentReference:'doc'},{purchaseId:'p1',amount:'50',expectedRemaining:'200',documentReference:'doc'}]}],
  ['missing paper review', {targets:[{purchaseId:'p1',amount:'100',expectedRemaining:'200',documentReference:''}]}],
  ['stale invoice', {targets:[{purchaseId:'p1',amount:'100',expectedRemaining:'199',documentReference:'doc'}]}],
  ['foreign invoice', {targets:[{purchaseId:'foreign',amount:'100',expectedRemaining:'200',documentReference:'doc'}]}],
  ['date before source', {effectiveDate:'2026-12-20'}],
 ])('rejects %s rather than guessing attribution',async(_,extra)=>{historical();const input=await reviewInput(extra),before=structuredClone(h.state);await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow();expect(h.state).toEqual(before);});
 it('rejects stale original source snapshot and unmatched stored payable',async()=>{historical();const input=await reviewInput();h.state.supplier_payments[0].notes='unrelated text';h.state.supplier_payments[0].reference='changed';const before=structuredClone(h.state);await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow('لقطة');expect(h.state).toEqual(before);h.state.suppliers[0].balanceIQD=201;await expect(advancesCommand(user,await reviewInput(),'reviewHistoricalPayment')).rejects.toThrow('رصيد');});
 it('rolls event and operation receipt back after injected insert failure',async()=>{historical();const input=await reviewInput(),before=structuredClone(h.state);h.failInsert='xm_v2_advances_events';await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow('injected');expect(h.state).toEqual(before);expect(h.receipts.size).toBe(0);});
 it('rejects closed period, foreign supplier and feature OFF before writes',async()=>{historical();const input=await reviewInput(),before=structuredClone(h.state);h.period.mockRejectedValueOnce(Error('closed'));await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow('closed');await expect(advancesCommand(user,{...input,supplierId:'foreign'},'reviewHistoricalPayment')).rejects.toThrow();vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.state).toEqual(before);});
 it('reviews exact USD cents independently, refusing IQD invoice and leaving IQD asset/payable unchanged',async()=>{historical('USD');h.state.supplier_purchases.push({id:'iqd',storeId:'store-a',supplierId:'supplier-a',name:'iqd',purchaseDate:'2026-12-20',purchaseCurrency:'IQD',priceOriginal:'50',quantity:1});h.state.suppliers[0].balanceIQD=50;
  const input=await reviewInput({targets:[{purchaseId:'p1',amount:'0.06',expectedRemaining:'0.20',documentReference:'usd-doc-1'},{purchaseId:'p2',amount:'0.04',expectedRemaining:'0.10',documentReference:'usd-doc-2'}]});
  await expect(advancesCommand(user,{...input,targets:[{purchaseId:'iqd',amount:'0.10',expectedRemaining:'50',documentReference:'wrong-currency'}]},'reviewHistoricalPayment')).rejects.toThrow('عملتها');
  await advancesCommand(user,input,'reviewHistoricalPayment');const statement=await advancesStatement(user,{supplierId:'supplier-a'});expect(statement.invoices.find(i=>i.purchaseId==='p1')?.remaining).toBe('0.14');expect(statement.invoices.find(i=>i.purchaseId==='p2')?.remaining).toBe('0.06');expect(statement.reconciliation).toEqual({IQD:0,USD:0});expect(h.state.suppliers[0].balanceIQD).toBe(50);expect(h.state.suppliers[0].balanceUSD).toBe('0.20');
 });
 it('bank review accepts original journal without physical cash and rejects unrelated cash',async()=>{historical();h.state.supplier_payments[0].paymentMethod='bank_transfer';h.state.supplier_payments[0].cashTransactionId=null;h.state.supplier_payments[0].reference='bank-doc';h.state.cash_register_transactions=[];await advancesCommand(user,await reviewInput(),'reviewHistoricalPayment');expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();});
 it('does not erase the original attribution when the supplier payment is later financially reversed',async()=>{historical();await advancesCommand(user,await reviewInput(),'reviewHistoricalPayment');h.state.financial_reversals=[{id:'financial-r',storeId:'store-a',sourceType:'supplier_payment',sourceId:'historical-a',reversalDate:date}];h.state.suppliers[0].balanceIQD=300;const statement=await advancesStatement(user,{supplierId:'supplier-a'});expect(statement.invoices.map(i=>i.remaining)).toEqual(['200','100']);expect(statement.historicalReviews[0].paymentReversed).toBe(true);expect(statement.reconciliation.IQD).toBe(0);});
 it('cannot backdate review ahead of a later allocation that exhausted an invoice',async()=>{historical();h.state.supplier_payments.push({id:'later',storeId:'store-a',supplierId:'supplier-a',paymentDate:date,paymentCurrency:'IQD',amountOriginal:'150',paymentMethod:'party_allocation',reference:'later-event'});h.state.xm_v2_advances_allocations=[{storeId:'store-a',supplierId:'supplier-a',paymentId:'later',purchaseId:'p1'}];h.state.suppliers[0].balanceIQD=50;const input=await reviewInput({effectiveDate:'2026-12-23'}),before=structuredClone(h.state);await expect(advancesCommand(user,input,'reviewHistoricalPayment')).rejects.toThrow('متبقي');expect(h.state).toEqual(before);});
 it('historical payment with missing original financial IDs stays visible and is not manually promoted to advance',async()=>{historical();h.state.supplier_payments[0].cashTransactionId=null;h.state.supplier_payments[0].journalEntryId=null;const statement=await advancesStatement(user,{supplierId:'supplier-a'});expect(statement.unassignedPayments[0].source).toMatchObject({cashTransactionId:null,journalEntryId:null});expect(statement.invoices.every(i=>!i.evidenceComplete)).toBe(true);const before=structuredClone(h.state);await expect(advancesCommand(user,await reviewInput(),'reviewHistoricalPayment')).rejects.toThrow('ناقص');expect(h.state).toEqual(before);expect(h.state.xm_v2_advances_funds).toBeUndefined();});
 it('review reversal preserves prior-day attribution and requires chronological re-review',async()=>{historical();const input=await reviewInput({effectiveDate:'2026-12-23'});const reviewed=await advancesCommand(user,input,'reviewHistoricalPayment');await advancesCommand(user,base({requestId:'today-reversal',paymentId:'historical-a',eventId:reviewed.id}),'reverseHistoricalReview');const prior=await advancesStatement(user,{supplierId:'supplier-a',dateTo:'2026-12-23'}),now=await advancesStatement(user,{supplierId:'supplier-a'});expect(prior.invoices[0].historicalAllocated).toBe('60');expect(prior.historicalReviews[0]).toMatchObject({reversed:false,currentReversed:true});expect(now.invoices[0].historicalAllocated).toBe('0');await expect(advancesCommand(user,{...input,requestId:'backdated-review'},'reviewHistoricalPayment')).rejects.toThrow('لاحقة');});

});
