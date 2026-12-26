import { afterEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { getTableColumns } from 'drizzle-orm';
import * as S from '../drizzle/schema';
import { bankAccounts, bankMovements, bankOperations } from '../drizzle/v2bank';
import { createBankDocumentPoster, createBankDocumentReversalPoster } from './v4bankDocument';
import { bankStatementSourceValid } from './v4bankStatementEvidence';
import { assertV5BankSelection, createV5BankPreparation, prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from './v5bankDocument';
const calls=vi.hoisted(()=>({lock:vi.fn(async()=>{}),receipt:vi.fn(async(_tx:any,_user:any,_kind:any,_input:any,execute:any)=>execute())}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:calls.lock}));
vi.mock('./operationReceipt',()=>({withOperation:calls.receipt}));
const day='2026-12-24',user={storeId:'store-a',userId:'owner',role:'store_admin'};
const requestId='12345678-1234-4234-8234-123456789012';
const deps={schema:S,requireV2:vi.fn(),userHasPermission:vi.fn(async()=>true),assertAccountingPeriodOpen:vi.fn(async()=>{})};
function laboratory() {
 let state=new Map<any,any[]>();let failMovement=false;
 const add=(table:any,row:any)=>state.set(table,[...(state.get(table)??[]),row]);
 const executor=(data:Map<any,any[]>)=>({
  select:()=>{let table:any,where:any;const q:any={from:(t:any)=>{table=t;return q;},where:(w:any)=>{where=w;return q;},limit:()=>q,for:()=>q,orderBy:()=>q,then:(ok:any,bad:any)=>{
   try {const sql=where?new MySqlDialect().sqlToQuery(where):{sql:'',params:[]};const columns=getTableColumns(table);const keys=Object.entries(columns).map(([key,c]:any)=>[c.name,key]);let i=0;
    const checks=[...sql.sql.matchAll(/`([^`]+)`\.`([^`]+)` = \?/g)].map(m=>({key:keys.find(([db])=>db===m[2])?.[1],value:sql.params[i++]}));
    return Promise.resolve((data.get(table)??[]).filter(row=>checks.every(c=>row[c.key!]===c.value))).then(ok,bad);
   }catch(e){return Promise.reject(e).then(ok,bad)}
  }};return q;},
  insert:(table:any)=>({values:async(row:any)=>{if(failMovement&&table===bankMovements)throw Error('synthetic movement fault');data.set(table,[...(data.get(table)??[]),row]);}}),
 });
 const transaction=async<T>(fn:(tx:any)=>Promise<T>)=>{const draft=new Map([...state].map(([t,rs])=>[t,rs.map(r=>({...r}))]));const value=await fn(executor(draft));state=draft;return value;};
 return {add,transaction,tx:()=>executor(state),rows:(table:any)=>state.get(table)??[],fault:()=>{failMovement=true;}};
}
const bank=(accountId:string,reference:string)=>({accountId,currency:'IQD' as const,reference,confirmed:true as const});
const sourceJournal=(id:string,type:string,sourceId:string,signed:number)=>({id,storeId:user.storeId,referenceType:type,referenceId:sourceId,entryType:type==='debt_payment'?'debt_collection':type,entryDate:day,debitAmountIQD:signed>0?signed:0,creditAmountIQD:signed<0?-signed:0,debitAmountUSD:'0',creditAmountUSD:'0'});
afterEach(()=>{delete process.env.XM_V2_DEVELOPMENT_GRANTS;vi.clearAllMocks();});
describe('XM-07-09 guarded atomic bank source integration',()=>{
 it('exact cash/bank/wallet acceptance sequence, immutable source references, duplicate prevention and same-account reversal',async()=>{
  const l=laboratory();for(const [id,kind,openingAmount] of [['bank','bank','1000000'],['wallet','wallet','300000']])l.add(bankAccounts,{id,kind,storeId:user.storeId,currency:'IQD',openingAmount,openingDate:day,overdraftPolicy:'forbid'});
  l.add(S.debts,{id:'debt',storeId:user.storeId,currency:'IQD',direction:'receivable'});
  const post=createBankDocumentPoster(deps),reverse=createBankDocumentReversalPoster(deps),prepare=createV5BankPreparation(deps);
  const cash=500000n;
  async function pay(id:string,type:string,signed:number,accountId:string) {
   return l.transaction(async tx=>{
    const selection=bank(accountId,'ref-'+id);await prepare(tx,user,{bank:selection,paymentMethod:'transfer',currency:'IQD',requestId});
    const source=type==='debt_payment'?{id,debtId:'debt',paymentDate:day,paymentMethod:'transfer',amount:String(signed)}:type==='supplier_payment'?{id,storeId:user.storeId,paymentDate:day,paymentMethod:'bank_transfer',paymentCurrency:'IQD',amountOriginal:String(-signed),journalEntryId:'journal-'+id,cashTransactionId:null}:{id,storeId:user.storeId,expenseDate:day,paymentMethod:'transfer',amountDinar:-signed,amountUSD:'0'};
    await tx.insert(type==='debt_payment'?S.debtPayments:type==='supplier_payment'?S.supplierPayments:S.expenses).values(source);
    await tx.insert(S.journalEntries).values(sourceJournal('journal-'+id,type,id,signed));
    return post(tx,user,{bank:selection,paymentMethod:'transfer',currency:'IQD',journalEntryId:'journal-'+id,reason:'synthetic source payment'});
   });
  }
  await pay('collection','debt_payment',250000,'bank');await pay('supplier','supplier_payment',-100000,'wallet');const expense=await pay('expense','expense',-50000,'bank');
  const balance=(id:string)=>BigInt(l.rows(bankAccounts).find(a=>a.id===id).openingAmount)+l.rows(bankMovements).filter(m=>m.accountId===id).reduce((n,m)=>n+BigInt(m.signedAmount),0n);
  expect(balance('bank')).toBe(1200000n);expect(balance('wallet')).toBe(200000n);expect(cash).toBe(500000n);
  const original=l.rows(bankOperations).find(o=>o.journalEntryId==='journal-expense');expect(original.sourceType).toBe('bank_source');expect(original.sourceId).toBe('journal-expense');
  const replay=await post(l.tx(),user,{bank:bank('bank','ref-expense'),paymentMethod:'transfer',currency:'IQD',journalEntryId:'journal-expense',reason:'synthetic source payment'});expect(replay?.id).toBe(expense?.id);expect(l.rows(bankMovements)).toHaveLength(3);
  await expect(post(l.tx(),user,{bank:bank('wallet','ref-expense'),paymentMethod:'transfer',currency:'IQD',journalEntryId:'journal-expense',reason:'synthetic source payment'})).rejects.toMatchObject({code:'CONFLICT'});
  l.add(S.journalEntries,{...sourceJournal('undo-j','financial_reversal','undo',50000),entryType:'expense_reversal'});
  l.add(S.financialReversals,{id:'undo',storeId:user.storeId,sourceType:'expense',sourceId:'expense',sourceJournalEntryId:'journal-expense',reversalJournalEntryId:'undo-j',reversalDate:day,amountIQD:50000,amountUSD:'0',sourceCashTransactionId:null,reversalCashTransactionId:null});
  await l.transaction(tx=>reverse(tx,user,{originalJournalEntryId:'journal-expense',reversalJournalEntryId:'undo-j',reference:'ref-undo',reason:'synthetic expense reversal',confirmed:true}));
  expect(balance('bank')).toBe(1250000n);expect(balance('wallet')).toBe(200000n);expect(cash).toBe(500000n);expect(l.rows(S.cashRegisterTransactions)).toHaveLength(0);
  for(const m of l.rows(bankMovements)){const a=l.rows(bankAccounts).find(a=>a.id===m.accountId),op=l.rows(bankOperations).find(o=>o.id===m.operationId);expect(await bankStatementSourceValid(l.tx(),S,user.storeId,a,op,m)).toBe(true);}
 });
 it('rolls back the original source, journal and account operation when bank movement fails',async()=>{
  const l=laboratory();l.add(bankAccounts,{id:'bank',storeId:user.storeId,currency:'IQD',openingAmount:'1000000',openingDate:day,overdraftPolicy:'forbid'});l.fault();
  await expect(l.transaction(async tx=>{await tx.insert(S.expenses).values({id:'e',storeId:user.storeId,paymentMethod:'transfer',expenseDate:day,amountDinar:50000,amountUSD:'0'});await tx.insert(S.journalEntries).values(sourceJournal('j','expense','e',-50000));return createBankDocumentPoster(deps)(tx,user,{bank:bank('bank','ref-e'),paymentMethod:'transfer',currency:'IQD',journalEntryId:'j',reason:'synthetic rollback expense'});})).rejects.toThrow('synthetic movement fault');
  for(const t of [S.expenses,S.journalEntries,bankOperations,bankMovements])expect(l.rows(t)).toHaveLength(0);
 });
 it('requires confirmed same-currency selection and stable identity only in active source validation',()=>{
  for(const patch of [{bank:undefined},{bank:{...bank('bank','reference'),confirmed:false}},{currency:'USD'},{requestId:undefined},{paymentMethod:'cash'}])expect(()=>assertV5BankSelection({bank:bank('bank','reference'),paymentMethod:'transfer',currency:'IQD',requestId,...patch} as any)).toThrow();
 });
 it('rejects wrong store, wrong currency and missing accounting permission before source writes',async()=>{
  const l=laboratory();l.add(bankAccounts,{id:'foreign',storeId:'store-b',currency:'IQD'});l.add(bankAccounts,{id:'usd',storeId:user.storeId,currency:'USD'});
  const prepare=createV5BankPreparation(deps);
  await expect(prepare(l.tx(),user,{bank:bank('foreign','reference'),paymentMethod:'transfer',currency:'IQD',requestId})).rejects.toMatchObject({code:'NOT_FOUND'});
  await expect(prepare(l.tx(),user,{bank:bank('usd','reference'),paymentMethod:'transfer',currency:'IQD',requestId})).rejects.toMatchObject({code:'BAD_REQUEST'});
  await expect(createV5BankPreparation({...deps,userHasPermission:async()=>false})(l.tx(),user,{bank:bank('usd','reference'),paymentMethod:'transfer',currency:'IQD',requestId})).rejects.toMatchObject({code:'FORBIDDEN'});
 });
 it('gate OFF preserves legitimate noncash sources: no bank queries, requirement, permission change or finance lock',async()=>{
  const tx={select:()=>{throw Error('bank query forbidden')}};
  const input={paymentMethod:'bank_transfer',currency:'IQD' as const};
  await expect(prepareV5BankDocument(tx,user,input)).resolves.toBeUndefined();
  await expect(postV5BankDocument(tx,user,{...input,journalEntryId:'j',reason:'legacy payment'})).resolves.toBeNull();
  await expect(reverseV5BankDocument(tx,user,{originalJournalEntryId:'j',reversalJournalEntryId:'u',reason:'legacy undo',reference:'undo'})).resolves.toBeNull();
  await expect(withV5BankOperation(tx,user,'legacy.pay',{},async()=>({ok:true}))).resolves.toEqual({ok:true});expect(calls.lock).not.toHaveBeenCalled();expect(calls.receipt).toHaveBeenCalledOnce();
  await expect(prepareV5BankDocument(tx,user,{...input,bank:bank('bank','reference'),requestId})).rejects.toMatchObject({code:'FORBIDDEN'});
  await expect(postV5BankDocument(tx,user,{...input,bank:bank('bank','reference'),requestId,journalEntryId:'j',reason:'explicit disabled bank'})).rejects.toMatchObject({code:'FORBIDDEN'});
 });
});
