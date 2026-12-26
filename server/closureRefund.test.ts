import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as S from '../drizzle/schema';
import { bankAccounts, bankMovements, bankOperations } from '../drizzle/v2bank';
import { operationReceipts } from '../drizzle/operationReceipts';
import { returnPostings } from '../drizzle/rem24return';
import { createBankDocumentPoster } from './v4bankDocument';
import { withV5BankOperation } from './v5bankDocument';
import { assertV6CRefundCapacity, postV6CReturnRefund, reverseV6CReturnBank } from './v6CReturnBank';

vi.mock('./db', async () => ({schema:await import('../drizzle/schema'),db:{}}));
vi.mock('./permissionMiddleware', () => ({userHasPermission:async()=>true}));
vi.mock('./accountingPeriodGuard', () => ({assertAccountingPeriodOpen:async()=>{}}));
import { decreaseReturnPartialCharge, validateReturnSettlement } from './returnFinancialState';
import { refundAllocations, type RefundAllocations } from '../shared/refundAllocation';
import { bankStatementSourceValid } from './v4bankStatementEvidence';
vi.mock('./financePostingService',()=>({addJournalEntry:async(p:any)=>{
  const id=p.executor.nextId();await p.executor.insert(S.journalEntries).values(journal(id,p.referenceType,p.referenceId,-p.creditAmountIQD,p.entryType));return {id};
}}));
const day='2026-12-24',user={storeId:'final-bank-store',userId:'owner'},bank={accountId:'bank',currency:'IQD' as const,reference:'original-wire',confirmed:true as const};
const deps={schema:S,requireV2:()=>{},userHasPermission:async()=>true,assertAccountingPeriodOpen:async()=>{}};
const journal=(id:string,type='sale',ref='sale',amount=100000,entryType=type)=>({id,storeId:user.storeId,referenceType:type,referenceId:ref,entryType,entryDate:day,debitAmountIQD:Math.max(0,amount),creditAmountIQD:Math.max(0,-amount),debitAmountUSD:'0',creditAmountUSD:'0'});

/** In-memory transaction laboratory, not a SQL/concurrency integration claim.
 * The store mutex is acquired by the actual operation wrapper. Losing requests
 * read the newly committed state, and failures discard every draft write. */
function lab() {
  let state=new Map<any,any[]>(),tail=Promise.resolve(),sequence=0;
  const trace:string[]=[];
  const rows=(table:any)=>state.get(table)??[];
  const add=(table:any,row:any)=>state.set(table,[...rows(table),row]);
  function matches(table:any,predicate:any,row:any) {
    if(!predicate)return true;
    const query=new MySqlDialect().sqlToQuery(predicate),columns=getTableColumns(table);let i=0;
    const checks=[...query.sql.matchAll(/`([^`]+)`\.`([^`]+)` (= \?|in \(([^)]+)\)|is null)/g)].map(m=>{
      const key=Object.entries(columns).find(([,c]:any)=>c.name===m[2])?.[0];
      if(m[3]==='is null')return {key,values:[null]};
      const count=m[3].startsWith('in')?(m[4].match(/\?/g)||[]).length:1;
      const values=query.params.slice(i,i+count);i+=count;return {key,values};
    });
    return checks.every(c=>c.values.includes(row[c.key!]));
  }
  function executor(transactional=false) {
    let draft=state,release:(()=>void)|undefined;
    const tx:any={
      nextId:()=>`journal-${++sequence}`,
      acquireFinance:async()=>{
        trace.push('finance');
        if(!transactional || release)return;
        const previous=tail;tail=new Promise<void>(resolve=>{release=resolve;});await previous;
        draft=new Map([...state].map(([t,rs])=>[t,rs.map(r=>({...r}))]));
      },
      select:(fields:any)=>{let table:any,predicate:any,count=Infinity,locked=false;const q:any={
        from:(t:any)=>{table=t;return q;},where:(p:any)=>{predicate=p;return q;},limit:(n:number)=>{count=n;return q;},for:()=>{locked=true;return q;},orderBy:()=>q,
        then:(ok:any,bad:any)=>Promise.resolve().then(async()=>{if(table===S.stores && locked)await tx.acquireFinance();trace.push(`${table===S.stores?'store':table===operationReceipts?'receipt-read':'read'}:${locked?'update':'snapshot'}`);return (draft.get(table)??[]).filter(r=>matches(table,predicate,r)).slice(0,count).map((r:any)=>fields?.method?{...r,method:r.paymentMethod}:r);}).then(ok,bad)
      };return q;},
      insert:(table:any)=>({values:(row:any)=>{
        const write=()=>{trace.push(table===operationReceipts?'receipt-write':'write');
          if(table===operationReceipts && (draft.get(table)??[]).some(r=>r.storeId===row.storeId && r.kind===row.kind && r.requestId===row.requestId))return;
          draft.set(table,[...(draft.get(table)??[]),{...(table===operationReceipts?{result:null}:{}),...row}]);};
        return {onDuplicateKeyUpdate:async()=>write(),then:(ok:any,bad:any)=>{try{write();return Promise.resolve().then(ok,bad);}catch(e){return Promise.reject(e).then(ok,bad);}}};
      }}),
      update:(table:any)=>({set:(patch:any)=>({where:async(predicate:any)=>{let affectedRows=0;draft.set(table,(draft.get(table)??[]).map(row=>{if(!matches(table,predicate,row))return row;affectedRows++;return {...row,...patch};}));return [{affectedRows}];}})}),
      commit:()=>{state=draft;},release:()=>release?.(),
    };
    return tx;
  }
  const transaction=async<T>(run:(tx:any)=>Promise<T>)=>{const tx=executor(true);try{const result=await run(tx);tx.commit();return result;}finally{tx.release();}};
  add(S.stores,{id:user.storeId});
  return {add,rows,trace,tx:()=>executor(),transaction};
}
async function original(l:ReturnType<typeof lab>,amount=100000,type='sale',accountId='bank') {
  l.add(bankAccounts,{id:accountId,storeId:user.storeId,currency:'IQD',openingAmount:'1000000',openingDate:day,overdraftPolicy:'forbid'});
  if(type==='sale')l.add(S.sales,{id:'sale',storeId:user.storeId,paymentMethod:'electronic',saleType:'cash',totalPriceDinar:amount,saleDate:day});
  else {l.add(S.debts,{id:'debt',storeId:user.storeId,currency:'IQD',direction:'receivable'});l.add(S.debtPayments,{id:'paid',debtId:'debt',amount:String(amount),paymentMethod:'transfer',paymentDate:day});}
  l.add(S.journalEntries,journal('original-j',type,type==='sale'?'sale':'paid',amount,type==='sale'?'sale':'debt_collection'));
  await createBankDocumentPoster(deps)(l.tx(),user,{bank:{...bank,accountId},paymentMethod:'electronic',currency:'IQD',journalEntryId:'original-j',reason:'documented original receipt'});
}
const capacity=(l:ReturnType<typeof lab>,amount:number,selected=bank)=>assertV6CRefundCapacity(l.tx(),S,user,selected,'sale',['sale'],amount);
async function refund(l:ReturnType<typeof lab>,amount:number,requestId=`refund-request-${amount}`) {
  const input={requestId,amount,bank};
  return l.transaction(tx=>withV5BankOperation(tx,user,'returns.create',input,async()=>{
    const selection={user,bank,requestId,bankRefundJournalIds:[] as string[],bankRefundLinks:[] as any[]};
    const j=await postV6CReturnRefund(tx,S,{storeId:user.storeId,userId:user.userId,amountIQD:amount,description:'documented return',referenceType:'sale',referenceId:'sale',entryDate:day},selection,'electronic',['sale']);
    return {id:j!.id,links:selection.bankRefundLinks};
  }));
}
beforeEach(()=>vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({[user.storeId]:['bank']})));
afterEach(()=>vi.unstubAllEnvs());
const wallet={...bank,accountId:'wallet',reference:'wallet-payment'};
const allocation: RefundAllocations=[{method:'cash',amountIQD:10000},{method:'transfer',amountIQD:25000,bank},{method:'zain_cash',amountIQD:15000,bank:wallet}];
async function funded(same=false){
  const l=lab();await original(l,50000,'debt_payment');
  l.add(bankAccounts,{id:'wallet',storeId:user.storeId,currency:'IQD',openingAmount:'2000000',openingDate:day,overdraftPolicy:'forbid'});
  l.add(S.debtPayments,{id:'cash',debtId:'debt',paymentMethod:'cash',paymentDate:day,amount:'30000'});
  l.add(S.debtPayments,{id:'wallet-paid',debtId:'debt',paymentMethod:same?'transfer':'zain_cash',paymentDate:day,amount:'20000'});
  l.add(S.journalEntries,journal('wallet-j','debt_payment','wallet-paid',20000,'debt_collection'));
  await createBankDocumentPoster(deps)(l.tx(),user,{bank:wallet,paymentMethod:same?'transfer':'zain_cash',currency:'IQD',journalEntryId:'wallet-j',reason:'documented original receipt'});
  return l;
}
async function partial(l:ReturnType<typeof lab>,allocations?:RefundAllocations,amount=50000,paid=100000){
  const requestId='partial-return-0001';
  return l.transaction(tx=>withV5BankOperation(tx,user,'returns.create',{requestId,allocations,amount} as any,async()=>{
    const evidence={user,requestId,bankRefundJournalIds:[] as string[],bankRefundLinks:[] as any[]};
    const result=await decreaseReturnPartialCharge(tx,{...user,sale:{id:'sale',paymentMethod:'cash'},amount,strictFunding:true,allocations,
      state:{debt:{id:'debt',totalAmount:'100000',paidAmount:String(paid)},owed:100000,invoiceValue:120000} as any,
      event:{eventId:'return',eventDate:day,description:'partial',notes:'test'},postRelease:async(_,id,released)=>{
        const rows=await tx.select().from(S.debtPayments);
        for(const part of released.nonCash)await postV6CReturnRefund(tx,S,{...user,entryDate:day,description:'partial',amountIQD:Number(part.minor/100n),referenceType:'debt_payment',referenceId:part.receiptId},{...evidence,bank:part.bank},part.method,rows.map((r:any)=>r.id));
      }});
    return {...result,...evidence};
  }));
}
async function undo(l:ReturnType<typeof lab>,posting:any,key='return'){
  l.add(S.returns,{id:key,storeId:user.storeId,saleId:'sale'});
  l.add(returnPostings,{storeId:user.storeId,returnId:key,postingJson:JSON.stringify(posting)});
  return l.transaction(tx=>reverseV6CReturnBank(tx,S,user,{id:key,reversalDate:day,reason:'recovered refund'},async scoped=>{
    for(const p of posting.payments){
      const id='recovery-'+p.id;
      await scoped.insert(S.debtPayments).values({...p,id,amount:String(-Number(p.amount))});
      if(p.paymentMethod!=='cash')await scoped.insert(S.journalEntries).values(journal('r-'+p.id,'debt_payment',id,-Number(p.amount),'sale_refund'));
    }
    if(posting.saleType==='cash')await scoped.insert(S.journalEntries).values(journal('recover-'+key,'sale','sale',posting.amount,'sale_refund'));
    return {id:key};
  }));
}
describe('closure: linked bank returns (transaction adapter; no SQL claims)',()=>{
  it('recovers two different sale refunds using unique journal IDs, restores quote and statement, rejects second recovery',async()=>{
    const l=lab();await original(l);
    for(const key of ['return-first','return-second']){
      const j=await refund(l,20000,key);
      const posting={saleType:'cash',paymentMethod:'electronic',payments:[],charges:[],amount:20000,effects:{bankRefundJournalIds:[j.id],bankRefundLinks:j.links}};
      await expect(capacity(l,80001)).rejects.toThrow();await undo(l,posting,key);await capacity(l,100000);
      await expect(undo(l,posting,key+'-duplicate')).rejects.toThrow();
      await validateReturnSettlement(l.tx(),l.rows(S.sales)[0],user.storeId,100000,{} as any);
    }
    expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['100000','-20000','20000','-20000','20000']);
    expect(new Set(l.rows(S.financialReversals).map(r=>r.sourceId)).size).toBe(2);
    for(const m of l.rows(bankMovements)){const op=l.rows(bankOperations).find(o=>o.id===m.operationId);expect(await bankStatementSourceValid(l.tx(),S,user.storeId,l.rows(bankAccounts)[0],op,m)).toBe(true);}
  });
  it('limits partial-sale upfront funding to the down payment, not invoice revenue',async()=>{
    const l=lab();await original(l,20000);Object.assign(l.rows(S.sales)[0],{saleType:'partial',totalPriceDinar:120000,linkedDebtId:'debt'});
    l.rows(S.journalEntries)[0].entryType='sale_down_payment';l.add(S.journalEntries,journal('revenue','sale','sale',120000));
    l.add(S.debts,{id:'debt',storeId:user.storeId,currency:'IQD',direction:'receivable'});
    l.add(S.debtTransactions,{id:'charge',debtId:'debt',amount:'100000',saleId:'sale',type:'purchase',transactionDate:day});
    await capacity(l,20000);await expect(capacity(l,20001)).rejects.toThrow();
  });
  it('does not refund unpaid debt and rejects unused allocations',async()=>{
    const l=lab();l.add(S.debts,{id:'debt',storeId:user.storeId,currency:'IQD',direction:'receivable'});
    await expect(partial(l,allocation,10000,0)).rejects.toThrow();
    expect(await partial(l,undefined,10000,0)).toMatchObject({cashOut:0,nonCashRefund:0,bankRefundJournalIds:[]});
    expect(l.rows(S.debtPayments)).toHaveLength(0);expect(l.rows(S.debts)[0].remainingAmount).toBe('90000');
  });
  it.each([false,true])('splits 30/50/20 funding explicitly; returns exactly once, reverses only electronic slices (shared channel: %s)',async same=>{
    const l=await funded(same);const parts=structuredClone(allocation);if(same)parts[2].method='transfer';
    const effects=await partial(l,parts);expect(await partial(l,parts)).toEqual(effects);
    expect(effects.cashOut).toBe(10000);expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['50000','20000','-25000','-15000']);
    await expect(partial(l,[parts[0],{...parts[1],amountIQD:24000},{...parts[2],amountIQD:16000}])).rejects.toThrow();
    const payments=l.rows(S.debtPayments).slice(3);expect(payments.map(p=>Number(p.amount))).toEqual([-10000,-25000,-15000]);
    await undo(l,{saleType:'partial',paymentMethod:'cash',amount:50000,charges:l.rows(S.debtTransactions),payments,effects,before:{account:{id:'debt'}}});
    expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['50000','20000','-25000','-15000','25000','15000']);
    expect(l.rows(S.debtPayments).reduce((n,p)=>n+Number(p.amount),0)).toBe(100000);
  });
  it('fails at last account for 20001 despite shared method balance; no prior draft writes escape',async()=>{
    const l=await funded(true);const parts=structuredClone(allocation);parts[2].method='transfer';parts[2].amountIQD=20001;parts[1].amountIQD=19999;
    const tables=[S.debtPayments,S.debts,S.debtTransactions,bankOperations,bankMovements,S.journalEntries,operationReceipts];
    const before=structuredClone(tables.map(l.rows));l.trace.length=0;
    await expect(partial(l,parts)).rejects.toMatchObject({code:'CONFLICT'});expect(l.trace.filter(x=>x==='write').length).toBeGreaterThan(4);expect(tables.map(l.rows)).toEqual(before);
  });
  it('rejects ambiguous priority, underallocation, cash excess, and unproved wallet',async()=>{
    for(const parts of [undefined,allocation.slice(1),[{method:'cash' as const,amountIQD:50000}],allocation]){
      const l=await funded();if(parts===allocation)l.rows(bankOperations).pop();await expect(partial(l,parts)).rejects.toThrow();expect(l.rows(S.debtPayments)).toHaveLength(3);
    }
  });
  it('rejects duplicate account, currency mismatch, fractional IQD, cash misattribution, unconfirmed selection',()=>{
    for(const rows of [[...allocation,allocation[1]],[{...allocation[1],bank:{...bank,currency:'USD'}}],[{method:'cash',amountIQD:0.5}],[{...allocation[0],bank}],[{...allocation[2],bank:{...wallet,confirmed:false}}]])expect(refundAllocations.safeParse(rows).success).toBe(false);
  });
});
