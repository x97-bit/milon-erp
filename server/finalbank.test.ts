import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import * as S from '../drizzle/schema';
import { bankAccounts, bankMovements, bankOperations } from '../drizzle/v2bank';
import { operationReceipts } from '../drizzle/operationReceipts';
import { returnPostings } from '../drizzle/rem24return';
import { createBankDocumentPoster } from './v4bankDocument';
import { assertV5BankSelection, assertV5MaintenanceRefundAccount, reverseV5BankDocument, withV5BankOperation } from './v5bankDocument';
import { assertV6COriginalAccount } from './v6CAccount';
import { assertV6CRefundCapacity, postV6CReturnRefund, reverseV6CReturnBank } from './v6CReturnBank';

vi.mock('./db', async () => ({schema:await import('../drizzle/schema'),db:{}}));
vi.mock('./permissionMiddleware', () => ({userHasPermission:async()=>true}));
vi.mock('./accountingPeriodGuard', () => ({assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./paidExcessRefund', () => ({postNonCashRefund:async(tx:any,input:any)=>{
  const id=tx.nextId();
  await tx.insert(S.journalEntries).values(journal(id,input.referenceType,input.referenceId,-input.amountIQD,'sale_refund'));
  return {id};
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
      select:()=>{let table:any,predicate:any,count=Infinity,locked=false;const q:any={
        from:(t:any)=>{table=t;return q;},where:(p:any)=>{predicate=p;return q;},limit:(n:number)=>{count=n;return q;},for:()=>{locked=true;return q;},orderBy:()=>q,
        then:(ok:any,bad:any)=>Promise.resolve().then(async()=>{if(table===S.stores && locked)await tx.acquireFinance();trace.push(`${table===S.stores?'store':table===operationReceipts?'receipt-read':'read'}:${locked?'update':'snapshot'}`);return (draft.get(table)??[]).filter(r=>matches(table,predicate,r)).slice(0,count);}).then(ok,bad)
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
async function reverse(l:ReturnType<typeof lab>,originalId:string,amount:number,id='reverse-j') {
  l.add(S.journalEntries,{...journal(id,'financial_reversal',id,amount,originalId==='original-j'?'sale_reversal':'sale_refund_reversal')});
  l.add(S.financialReversals,{id,storeId:user.storeId,sourceType:'sale',sourceId:'sale',sourceJournalEntryId:originalId,reversalJournalEntryId:id,amountIQD:Math.abs(amount),amountUSD:'0',reversalDate:day,sourceCashTransactionId:null,reversalCashTransactionId:null});
  return reverseV5BankDocument(l.tx(),user,{originalJournalEntryId:originalId,reversalJournalEntryId:id,reference:`reverse-${id}`,reason:'documented source reversal'});
}
beforeEach(()=>vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({[user.storeId]:['bank']})));
afterEach(()=>vi.unstubAllEnvs());
describe('XM-07-09 seven mandatory refund cases',()=>{
  it('1 accepts receipt 100000 / refund 100000 on the original account',async()=>{
    const l=lab();await original(l);const result=await refund(l,100000);
    expect(result.links).toEqual([{journalEntryId:result.id,referenceType:'sale',referenceId:'sale'}]);
    expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['100000','-100000']);expect(l.rows(S.cashRegisterTransactions)).toHaveLength(0);
  });
  it('2 rejects refund 100001 without a new journal, receipt or movement',async()=>{
    const l=lab();await original(l);await expect(refund(l,100001)).rejects.toMatchObject({code:'CONFLICT'});
    expect(l.rows(S.journalEntries)).toHaveLength(1);expect(l.rows(bankMovements)).toHaveLength(1);expect(l.rows(operationReceipts)).toHaveLength(0);
  });
  it('3 subtracts reversalOf of a positive receipt and rejects refund with no added effect',async()=>{
    const l=lab();await original(l);await reverse(l,'original-j',-100000);const before=l.rows(bankMovements).length;
    await expect(refund(l,100000)).rejects.toMatchObject({code:'CONFLICT'});expect(l.rows(bankMovements)).toHaveLength(before);expect(l.rows(S.journalEntries)).toHaveLength(2);
    await expect(assertV6COriginalAccount(l.tx(),user,bank,'original-j',100000n)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('4 subtracts refund 20000 before a second refund 100000',async()=>{
    const l=lab();await original(l);await refund(l,20000);await expect(refund(l,100000)).rejects.toMatchObject({code:'CONFLICT'});
    expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['100000','-20000']);await expect(capacity(l,80000)).resolves.toBeUndefined();
  });
  it('5 reversing the refund restores capacity once, not twice on retry',async()=>{
    const l=lab();await original(l);const prior=await refund(l,20000);await reverse(l,prior.id,20000);
    await reverseV5BankDocument(l.tx(),user,{originalJournalEntryId:prior.id,reversalJournalEntryId:'reverse-j',reference:'reverse-reverse-j',reason:'documented source reversal'});
    expect(l.rows(bankMovements)).toHaveLength(3);await expect(capacity(l,100000)).resolves.toBeUndefined();await expect(capacity(l,100001)).rejects.toMatchObject({code:'CONFLICT'});
    await refund(l,100000);await expect(capacity(l,1)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('6 serializes two concurrent requests for 70000 against 100000',async()=>{
    const l=lab();await original(l);l.trace.length=0;
    const results=await Promise.allSettled([refund(l,70000,'concurrent-refund-1'),refund(l,70000,'concurrent-refund-2')]);
    expect(results.filter(r=>r.status==='fulfilled'),JSON.stringify({results,trace:l.trace,movements:l.rows(bankMovements)})).toHaveLength(1);expect(results.filter(r=>r.status==='rejected')).toHaveLength(1);
    expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['100000','-70000']);expect(l.rows(operationReceipts)).toHaveLength(1);
    expect(l.trace.indexOf('store:update')).toBeLessThan(l.trace.indexOf('receipt-write'));
  });
  it('7 returns the committed receipt on resend after lost response, no duplicate posting',async()=>{
    const l=lab();await original(l);const a=await refund(l,70000,'lost-connection-request'),b=await refund(l,70000,'lost-connection-request');
    expect(b).toEqual(a);expect(l.rows(bankOperations)).toHaveLength(2);expect(l.rows(bankMovements)).toHaveLength(2);expect(l.rows(operationReceipts)).toHaveLength(1);
    await expect(refund(l,60000,'lost-connection-request')).rejects.toMatchObject({code:'CONFLICT'});
  });
});
describe('net funding evidence and backwards-compatible identifiers',()=>{
  it('validates reversal account, amount and currency before crediting capacity',async()=>{
    for(const patch of [{accountId:'wallet'},{signedAmount:'99999'}]) {
      const l=lab();await original(l);await reverse(l,'original-j',-100000);Object.assign(l.rows(bankMovements)[1],patch);
      await expect(capacity(l,1)).rejects.toMatchObject({code:'CONFLICT'});
    }
    const l=lab();await original(l);await reverse(l,'original-j',-100000);l.rows(bankOperations)[1].currency='USD';await expect(capacity(l,1)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('never pools accounts, cash or a different receipt channel',async()=>{
    const l=lab();await original(l);await expect(capacity(l,1,{...bank,accountId:'wallet'})).rejects.toMatchObject({code:'CONFLICT'});
    const d=lab();await original(d,100000,'debt_payment');await expect(assertV6CRefundCapacity(d.tx(),S,user,bank,'debt_payment',['paid'],1,undefined,'card')).rejects.toMatchObject({code:'CONFLICT'});
    d.rows(S.debtPayments)[0].paymentMethod='cash';await expect(assertV6CRefundCapacity(d.tx(),S,user,bank,'debt_payment',['paid'],1)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('uses current locking reads and deduplicates input IDs',async()=>{
    const l=lab();await original(l);l.trace.length=0;await assertV6CRefundCapacity(l.tx(),S,user,bank,'sale',['sale','sale'],100000);
    expect(l.trace.filter(t=>t.startsWith('read:'))).not.toContain('read:snapshot');
  });
  it('supports UUID and legacy receipt keys but rejects missing or malformed identity',()=>{
    for(const requestId of ['12345678-1234-4234-8234-123456789012','legacy:refund-123'])expect(()=>assertV5BankSelection({bank,paymentMethod:'electronic',currency:'IQD',requestId})).not.toThrow();
    for(const requestId of [undefined,'short','bad key-123'])expect(()=>assertV5BankSelection({bank,paymentMethod:'electronic',currency:'IQD',requestId})).toThrow();
  });
  it('service-deposit capacity also subtracts positive source reversals',async()=>{
    const l=lab();await original(l);await reverse(l,'original-j',-100000);
    const event={storeId:user.storeId,maintenanceType:'external',eventType:'service_deposit',metadata:JSON.stringify({journalEntryId:'original-j',paymentMethod:'electronic',amountIqd:100000})};
    await expect(assertV5MaintenanceRefundAccount(l.tx(),user,bank,[event],1n)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it.each([true,false])('recovery uses structured IDs, not editable notes (new links=%s)',async(fresh)=>{
    const l=lab();await original(l,100000,'debt_payment');
    const payment={id:'negative-receipt',debtId:'debt',amount:'-20000',paymentMethod:'transfer',paymentDate:day};l.add(S.debtPayments,payment);
    l.add(S.journalEntries,journal('refund-j','debt_payment',payment.id,-20000,'sale_refund'));
    await createBankDocumentPoster(deps)(l.tx(),user,{bank:{...bank,reference:'refund-wire'},paymentMethod:'transfer',currency:'IQD',journalEntryId:'refund-j',reason:'documented credit refund'});
    const posting={saleType:'credit',before:{account:{id:'debt'}},payments:[payment],effects:{bankRefundJournalIds:['refund-j'],...(fresh?{bankRefundLinks:[{journalEntryId:'refund-j',referenceType:'debt_payment',referenceId:payment.id}]}:{})}};
    l.add(S.returns,{id:'return',storeId:user.storeId});l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify(posting)});l.trace.length=0;
    const result=await l.transaction(tx=>reverseV6CReturnBank(tx,S,user,{id:'return',reversalDate:day,reason:'documented recovery'},async scoped=>{
      await scoped.insert(S.debtPayments).values({id:'recovered',debtId:'debt',amount:'20000',paymentMethod:'transfer',paymentDate:day,notes:'arbitrary editable text, no original receipt suffix'});
      await scoped.insert(S.journalEntries).values(journal('recovered-j','debt_payment','recovered',20000,'sale_refund'));return {id:'return-undo'};
    }));
    expect(result).toEqual({id:'return-undo'});expect(l.rows(bankMovements).map(m=>m.signedAmount)).toEqual(['100000','-20000','20000']);
    expect(l.rows(S.financialReversals)[0]).toMatchObject({sourceJournalEntryId:'refund-j',sourceId:payment.id,reversalJournalEntryId:'recovered-j'});
    await expect(assertV6CRefundCapacity(l.tx(),S,user,bank,'debt_payment',['paid',payment.id,'recovered'],100000,undefined,'transfer')).resolves.toBeUndefined();
    expect(l.trace[0]).toBe('finance');expect(l.trace[1]).toBe('store:update');
  });
  it('forged structured link fails before business callback',async()=>{
    const l=lab();l.add(S.journalEntries,journal('refund-j','debt_payment','negative',-20000,'sale_refund'));
    l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify({saleType:'credit',payments:[{id:'negative',amount:'-20000'}],effects:{bankRefundJournalIds:['refund-j'],bankRefundLinks:[{journalEntryId:'refund-j',referenceType:'debt_payment',referenceId:'forged'}]}})});
    const execute=vi.fn();await expect(reverseV6CReturnBank(l.tx(),S,user,{id:'return'},execute)).rejects.toMatchObject({code:'CONFLICT'});expect(execute).not.toHaveBeenCalled();
  });
  it('rejects wrong-account recovery despite notes that claim an original receipt',async()=>{
    const l=lab();l.add(S.journalEntries,journal('refund-j','debt_payment','negative',-20000,'sale_refund'));
    l.add(returnPostings,{returnId:'return',storeId:user.storeId,postingJson:JSON.stringify({saleType:'credit',payments:[{id:'negative',debtId:'debt',amount:'-20000',paymentMethod:'transfer'}],effects:{bankRefundJournalIds:['refund-j']}})});
    await expect(l.transaction(tx=>reverseV6CReturnBank(tx,S,user,{id:'return'},async scoped=>{await scoped.insert(S.debtPayments).values({id:'recovered',debtId:'foreign-debt',amount:'20000',paymentMethod:'transfer',notes:'إيصال الأصل negative'});}))).rejects.toMatchObject({code:'CONFLICT'});
    expect(l.rows(S.debtPayments)).toHaveLength(0);
  });
  it('gate OFF preserves supported legacy behavior without bank reads',async()=>{
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');const business=vi.fn(async()=>({legacy:true}));
    await expect(reverseV6CReturnBank({select:()=>{throw Error('bank query prohibited');}},S,user,{},business)).resolves.toEqual({legacy:true});expect(business).toHaveBeenCalledOnce();
  });
});
