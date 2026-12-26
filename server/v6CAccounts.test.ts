import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { getTableColumns } from 'drizzle-orm';
import * as S from '../drizzle/schema';
import { bankAccounts, bankMovements, bankOperations } from '../drizzle/v2bank';
import { returnPostings } from '../drizzle/rem24return';
import { createBankDocumentPoster, createBankDocumentReversalPoster } from './v4bankDocument';
import { bankStatementSourceValid } from './v4bankStatementEvidence';
import { assertV6COriginalAccount } from './v6CAccount';
import { assertV5MaintenanceRefundAccount } from './v5bankDocument';
import { assertV6CRefundCapacity, postV6CReturnRefund, reverseV6CReturnBank } from './v6CReturnBank';
import { v6COperationMatrix } from './v6COperationMatrix';
const h=vi.hoisted(()=>({journal:vi.fn(),post:vi.fn(),reverse:vi.fn(),prepare:vi.fn()}));
vi.mock('./paidExcessRefund',()=>({postNonCashRefund:async(tx:any,p:any)=>{const id='refund-j';await tx.insert((await import('../drizzle/schema')).journalEntries).values({id,storeId:p.storeId,entryType:'sale_refund',referenceType:p.referenceType,referenceId:p.referenceId,entryDate:p.entryDate,debitAmountIQD:0,creditAmountIQD:p.amountIQD,debitAmountUSD:'0',creditAmountUSD:'0'});return {id};}}));
vi.mock('./v5bankDocument',async(importOriginal)=>{const original=await importOriginal<any>();return {...original,prepareV5BankDocument:h.prepare,postV5BankDocument:h.post,reverseV5BankDocument:h.reverse};});
const day='2026-12-24',user={storeId:'lane-c',userId:'owner'},requestId='12345678-1234-4234-8234-123456789012';
const bank={accountId:'bank',currency:'IQD' as const,reference:'wire-reference',confirmed:true as const};
const deps={schema:S,requireV2:()=>{},userHasPermission:async()=>true,assertAccountingPeriodOpen:async()=>{}};
function lab(){
 let state=new Map<any,any[]>();let fault=false;
 const add=(table:any,row:any)=>state.set(table,[...(state.get(table)??[]),row]);
 const make=(data:Map<any,any[]>)=>({
  rollback:()=>{},select:()=>{let table:any,predicate:any;const q:any={from:(t:any)=>{table=t;return q;},where:(p:any)=>{predicate=p;return q;},limit:()=>q,for:()=>q,orderBy:()=>q,then:(ok:any,bad:any)=>{
   try{const sql=predicate?new MySqlDialect().sqlToQuery(predicate):{sql:'',params:[]};const keys=Object.entries(getTableColumns(table)).map(([key,c]:any)=>[c.name,key]);let index=0;
    const checks=[...sql.sql.matchAll(/`([^`]+)`\.`([^`]+)` (= \?|in \(([^)]+)\))/g)].map(m=>{const key=keys.find(([name])=>name===m[2])?.[1];const count=m[3].startsWith('in')?(m[4].match(/\?/g)||[]).length:1;const values=sql.params.slice(index,index+count);index+=count;return {key,values};});
    return Promise.resolve((data.get(table)??[]).filter(row=>checks.every(c=>c.values.includes(row[c.key!])))).then(ok,bad);
   }catch(error){return Promise.reject(error).then(ok,bad);}
  }};return q;},
  insert:(table:any)=>({values:async(row:any)=>{if(fault && table===bankMovements)throw Error('movement fault');data.set(table,[...(data.get(table)??[]),row]);}}),
 });
 const tx=()=>make(state),rows=(table:any)=>state.get(table)??[];
 const transaction=async(fn:any)=>{const draft=new Map([...state].map(([t,rs])=>[t,rs.map(r=>({...r}))]));const value=await fn(make(draft));state=draft;return value;};
 return {add,tx,rows,transaction,fault:()=>{fault=true;}};
}
const journal=(id:string,referenceType:string,referenceId:string,signed:number,entryType:string)=>({id,storeId:user.storeId,referenceType,referenceId,entryType,entryDate:day,debitAmountIQD:signed>0?signed:0,creditAmountIQD:signed<0?-signed:0,debitAmountUSD:'0',creditAmountUSD:'0'});
function account(l:ReturnType<typeof lab>){l.add(bankAccounts,{id:'bank',storeId:user.storeId,currency:'IQD',openingAmount:'1000000',openingDate:day,overdraftPolicy:'forbid'});}
async function original(l:ReturnType<typeof lab>,type='sale',amount=50000){
 account(l);l.add(type==='sale'?S.sales:S.debtPayments,type==='sale'?{id:'sale',storeId:user.storeId,paymentMethod:'electronic',saleType:'cash',totalPriceDinar:amount,saleDate:day}:{id:'receipt',debtId:'debt',paymentMethod:'transfer',amount:String(amount),paymentDate:day});
 if(type!=='sale')l.add(S.debts,{id:'debt',storeId:user.storeId,currency:'IQD',direction:'receivable'});
 l.add(S.journalEntries,journal('original-j',type,type==='sale'?'sale':'receipt',amount,type==='sale'?'sale':'debt_collection'));
 await createBankDocumentPoster(deps)(l.tx(),user,{bank,paymentMethod:'electronic',currency:'IQD',journalEntryId:'original-j',reason:'original customer collection'});
}
beforeEach(()=>{vi.clearAllMocks();process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[user.storeId]:['bank']});h.prepare.mockResolvedValue(undefined);h.post.mockResolvedValue({id:'bank-refund'});h.reverse.mockResolvedValue({id:'bank-undo'});});
afterEach(()=>{delete process.env.XM_V2_DEVELOPMENT_GRANTS;});
describe('V6 C real source account proofs',()=>{
 it('posts part deposit and full original-account refund, preserves statement validity and till independence',async()=>{
  const l=lab();account(l);
  l.add(S.maintenancePartRequests,{id:'part',storeId:user.storeId,depositAmount:20000,depositPaymentMethod:'electronic',depositCashTransactionId:null,depositJournalEntryId:'deposit-j',depositRefundAmount:20000,depositRefundPaymentMethod:'electronic',depositRefundJournalEntryId:'part-refund-j',depositRefundCashTransactionId:null});
  l.add(S.journalEntries,journal('deposit-j','maintenance_part_request','part',20000,'maintenance_part_deposit'));
  l.add(S.journalEntries,journal('part-refund-j','maintenance_part_request','part',-20000,'maintenance_part_deposit_refund'));
  const post=createBankDocumentPoster(deps);
  await post(l.tx(),user,{bank,paymentMethod:'electronic',currency:'IQD',journalEntryId:'deposit-j',reason:'part deposit collection'});
  await assertV6COriginalAccount(l.tx(),user,bank,'deposit-j',20000n);
  await expect(assertV6COriginalAccount(l.tx(),user,{...bank,accountId:'wallet'},'deposit-j',20000n)).rejects.toMatchObject({code:'CONFLICT'});
  await post(l.tx(),user,{bank:{...bank,reference:'part-refund-reference'},paymentMethod:'electronic',currency:'IQD',journalEntryId:'part-refund-j',reason:'part deposit refund'});
  expect(l.rows(bankMovements).reduce((n,m)=>n+BigInt(m.signedAmount),0n)).toBe(0n);
  expect(l.rows(S.cashRegisterTransactions)).toEqual([]);
  for(const m of l.rows(bankMovements)){const op=l.rows(bankOperations).find(o=>o.id===m.operationId);expect(await bankStatementSourceValid(l.tx(),S,user.storeId,l.rows(bankAccounts)[0],op,m)).toBe(true);}
 });
 it('rejects missing, foreign currency and mismatched original amount',async()=>{
  const l=lab();await original(l);
  for(const [selection,id,value] of [[bank,'missing',50000n],[{...bank,currency:'USD'},'original-j',50000n],[bank,'original-j',49999n]] as any[])await expect(assertV6COriginalAccount(l.tx(),user,selection,id,value)).rejects.toMatchObject({code:'CONFLICT'});
 });
 it('refund capacity is account/channel-specific and subtracts earlier refunds',async()=>{
  const l=lab();await original(l,'debt_payment');
  await expect(assertV6CRefundCapacity(l.tx(),S,user,bank,'debt_payment',['receipt'],50000,undefined,'transfer')).resolves.toBeUndefined();
  await expect(assertV6CRefundCapacity(l.tx(),S,user,{...bank,accountId:'wallet'},'debt_payment',['receipt'],1)).rejects.toMatchObject({code:'CONFLICT'});
  await expect(assertV6CRefundCapacity(l.tx(),S,user,bank,'debt_payment',['receipt'],1,undefined,'card')).rejects.toMatchObject({code:'CONFLICT'});
  l.add(S.debtPayments,{id:'refund-receipt',debtId:'debt',paymentMethod:'transfer',amount:'-10000',paymentDate:day});l.add(S.journalEntries,journal('prior-refund','debt_payment','refund-receipt',-10000,'sale_refund'));
  await createBankDocumentPoster(deps)(l.tx(),user,{bank:{...bank,reference:'old-refund-reference'},paymentMethod:'transfer',currency:'IQD',journalEntryId:'prior-refund',reason:'prior customer refund'});
  await expect(assertV6CRefundCapacity(l.tx(),S,user,bank,'debt_payment',['receipt','refund-receipt'],40001)).rejects.toMatchObject({code:'CONFLICT'});
 });
 it('posts the selected account in the same source tx, captures immutable refund journal IDs and rolls all writes back on failure',async()=>{
  const l=lab();await original(l);const selection={user,bank,requestId,bankRefundJournalIds:[] as string[]};
  h.post.mockImplementation((tx:any,u:any,p:any)=>createBankDocumentPoster(deps)(tx,u,p));
  await l.transaction((tx:any)=>postV6CReturnRefund(tx,S,{storeId:user.storeId,userId:user.userId,amountIQD:10000,description:'return source',referenceType:'sale',referenceId:'sale',entryDate:day},selection,'electronic',['sale']));
  expect(selection.bankRefundJournalIds).toEqual(['refund-j']);expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['50000','-10000']);
  expect(h.prepare).toHaveBeenCalledWith(expect.anything(),user,expect.objectContaining({bank,requestId}));
  const failed=lab();await original(failed);failed.fault();
  await expect(failed.transaction((tx:any)=>postV6CReturnRefund(tx,S,{storeId:user.storeId,userId:user.userId,amountIQD:10000,description:'return source',referenceType:'sale',referenceId:'sale',entryDate:day},{user,bank,requestId,bankRefundJournalIds:[]},'electronic',['sale']))).rejects.toThrow('movement fault');
  expect(failed.rows(S.journalEntries)).toHaveLength(1);expect(failed.rows(bankMovements)).toHaveLength(1);expect(failed.rows(bankOperations)).toHaveLength(1);
 });
 it('reversal intercepts only the new recovery journal, adds one reversal proof and retains original history without duplicate money',async()=>{
  const l=lab();l.add(S.journalEntries,journal('refund-j','debt_payment','negative',-10000,'sale_refund'));l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify({saleType:'credit',payments:[{id:'negative',amount:'-10000'}],effects:{bankRefundJournalIds:['refund-j']}})});
  const reverse=vi.fn(async(tx:any)=>{await tx.insert(S.debtPayments).values({id:'recovered',notes:'عكس مرتجع return — إيصال الأصل negative'});await tx.insert(S.journalEntries).values(journal('recovery-j','debt_payment','recovered',10000,'sale_refund'));return {id:'business-undo'};});
  await expect(reverseV6CReturnBank(l.tx(),S,user,{id:'return',reason:'documented undo',reversalDate:day},reverse)).resolves.toEqual({id:'business-undo'});
  expect(l.rows(S.journalEntries)).toHaveLength(2);expect(l.rows(S.journalEntries)[0].entryType).toBe('sale_refund');expect(l.rows(S.journalEntries)[1]).toMatchObject({entryType:'sale_refund_reversal',referenceType:'financial_reversal'});
  expect(l.rows(S.financialReversals)).toHaveLength(1);expect(h.reverse).toHaveBeenCalledOnce();expect(h.reverse.mock.calls[0][2]).toMatchObject({originalJournalEntryId:'refund-j',reversalJournalEntryId:'recovery-j'});
 });
 it('actual credit refund reversal restores the original account, preserves append-only receipts and remains statement-valid',async()=>{
  const l=lab();await original(l,'debt_payment');
  l.add(S.debtPayments,{id:'negative',debtId:'debt',amount:'-10000',paymentMethod:'transfer',paymentDate:day});
  l.add(S.journalEntries,journal('refund-j','debt_payment','negative',-10000,'sale_refund'));
  await createBankDocumentPoster(deps)(l.tx(),user,{bank:{...bank,reference:'actual-refund-reference'},paymentMethod:'transfer',currency:'IQD',journalEntryId:'refund-j',reason:'documented credit refund'});
  l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify({saleType:'credit',payments:[{id:'negative',amount:'-10000'}],effects:{bankRefundJournalIds:['refund-j']}})});
  h.reverse.mockImplementation((tx:any,u:any,p:any)=>createBankDocumentReversalPoster(deps)(tx,u,{...p,confirmed:true}));
  await l.transaction((tx:any)=>reverseV6CReturnBank(tx,S,user,{id:'return',reason:'documented credit reversal',reversalDate:day},async scoped=>{
    await scoped.insert(S.debtPayments).values({id:'recovered',debtId:'debt',amount:'10000',paymentMethod:'transfer',paymentDate:day,notes:'عكس مرتجع return — إيصال الأصل negative'});
    await scoped.insert(S.journalEntries).values(journal('recovery-j','debt_payment','recovered',10000,'sale_refund'));
    return {id:'business-undo'};
  }));
  expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['50000','-10000','10000']);
  expect(l.rows(S.debtPayments).map(p=>p.amount)).toEqual(['50000','-10000','10000']);expect(l.rows(S.journalEntries)).toHaveLength(3);expect(l.rows(S.cashRegisterTransactions)).toEqual([]);
  for(const m of l.rows(bankMovements)){const op=l.rows(bankOperations).find(o=>o.id===m.operationId);expect(await bankStatementSourceValid(l.tx(),S,user.storeId,l.rows(bankAccounts)[0],op,m)).toBe(true);}
 });
 it('unmatched recovery fails atomically; disabled bank leaves legacy reversal unchanged',async()=>{
  const l=lab();l.add(S.journalEntries,journal('refund-j','debt_payment','negative',-10000,'sale_refund'));l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify({saleType:'credit',payments:[{id:'negative',amount:'-10000'}],effects:{bankRefundJournalIds:['refund-j']}})});
  await expect(l.transaction((tx:any)=>reverseV6CReturnBank(tx,S,user,{id:'return',reversalDate:day},async scoped=>{await scoped.insert(S.journalEntries).values(journal('wrong','sale','other',10000,'sale_refund'));return {};}))).rejects.toMatchObject({code:'CONFLICT'});expect(l.rows(S.journalEntries)).toHaveLength(1);
  delete process.env.XM_V2_DEVELOPMENT_GRANTS;const reverse=vi.fn(async()=>({legacy:true}));await expect(reverseV6CReturnBank({select:()=>{throw Error('disabled bank read')}},S,user,{},reverse)).resolves.toEqual({legacy:true});
 });
 it('service refund proof rejects forged movement amount and foreign event metadata',async()=>{
  const l=lab();l.add(bankOperations,{id:'op',storeId:user.storeId,sourceType:'bank_source',journalEntryId:'deposit',currency:'IQD'});l.add(bankMovements,{storeId:user.storeId,operationId:'op',accountId:'bank',signedAmount:'100'});
  const event={storeId:user.storeId,maintenanceType:'external',eventType:'service_deposit',metadata:JSON.stringify({paymentMethod:'card',amountIqd:200,journalEntryId:'deposit'})};
  await expect(assertV5MaintenanceRefundAccount(l.tx(),user,bank,[event],100n)).rejects.toMatchObject({code:'CONFLICT'});
  await expect(assertV5MaintenanceRefundAccount(l.tx(),user,bank,[{...event,storeId:'foreign'}],100n)).rejects.toMatchObject({code:'CONFLICT'});
 });
 it('matrix covers every mandated investigation without claiming SQL verification or out-of-scope completion',()=>{
  expect(new Set(v6COperationMatrix.map(r=>r.operation)).size).toBe(v6COperationMatrix.length);
  for(const operation of ['spare_part_deposit','spare_part_deposit_refund','delivery_company_settlement','delivery_company_reversal','customer_excess_refund_credit','legacy_service_deposit_refund','pos_open_register','employee_payment','supplier_refund'])expect(v6COperationMatrix.find(r=>r.operation===operation)).toBeDefined();
  expect(v6COperationMatrix.some(r=>r.status==='SOURCE_HOLD')).toBe(true);expect(v6COperationMatrix.filter(r=>r.status==='BOUND_SOURCE'||r.status==='CASH_ONLY').map(r=>r.operation)).toEqual(['pos_open_register','mixed_payment_sale','employee_payment','expense_reversal','supplier_refund','customer_advance_refund']);
  for(const r of v6COperationMatrix)expect([r.router,r.source,r.poster,r.ui].join(':')).not.toMatch(/outside lane|other lane owner|not changed/);
 });
});
