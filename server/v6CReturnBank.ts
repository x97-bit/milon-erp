import type { RefundAllocations } from '../shared/refundAllocation';
import { TRPCError } from '@trpc/server';
import { and, eq, inArray } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { returnPostings } from '../drizzle/rem24return';
import { cashMinor } from '../shared/cashMoney';
import { isBankPaymentMethod, type BankDocumentSelection } from '../shared/v4bankSelection';
import { v2Enabled } from './v2Gate';
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument } from './v5bankDocument';
import { loadV6CNetBankSource } from './v6CAccount';

type RefundInput = { storeId:string; userId:string; amountIQD:number; description:string; referenceType:'sale'|'debt_payment'|'installment_payment'; referenceId:string; relatedParty?:string; entryDate:string };
export type V6CBankRefundLink = { journalEntryId:string; referenceType:RefundInput['referenceType']; referenceId:string };
export type V6CReturnSelection = { refundAllocations?:RefundAllocations; bank?:BankDocumentSelection; requestId?:string; user:any; bankRefundJournalIds:string[]; bankRefundLinks?:V6CBankRefundLink[] };
const conflict=():never=>{throw new TRPCError({code:'CONFLICT',message:'الرد الإلكتروني يحتاج حساب القبض الأصلي ودليلاً متصالحاً؛ لا يجوز تخمين المدفوعات التاريخية'});};
const validId=(value:unknown):value is string=>typeof value==='string' && value.length>0 && value.length<=64 && value.trim()===value;

/** Net linked receipt capacity for this exact business account. Store finance
 * MUST be locked first by withV5BankOperation. Native reversals are read via
 * reversalOf for BOTH signs, rather than through their unrelated journal refs. */
export async function assertV6CRefundCapacity(tx:any,S:any,user:any,bank:BankDocumentSelection,type:string,ids:string[],amountIQD:number,excludeJournalId?:string,method?:string) {
  if(!bank || bank.currency!=='IQD' || !['sale','debt_payment','installment_payment'].includes(type) || !ids.length || ids.some(id=>!validId(id)) || !Number.isSafeInteger(amountIQD) || amountIQD<=0) conflict();
  let sale:any;
  if(type==='sale') {
    if(new Set(ids).size!==1) conflict();
    [sale]=await tx.select().from(S.sales).where(and(eq(S.sales.storeId,user.storeId),eq(S.sales.id,ids[0]))).limit(1).for('update');
    if(!sale || !['cash','partial'].includes(sale.saleType) || !isBankPaymentMethod(sale.paymentMethod) || method && method!==sale.paymentMethod) conflict();
  }
  const journals=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,user.storeId),eq(S.journalEntries.referenceType,type),inArray(S.journalEntries.referenceId,[...new Set(ids)]))).for('update');
  let available=0n,positive=false;
  const seen=new Set<string>(),receipts=new Set<string>();
  // Store lock serializes financial operations. Walk dependent proof rows in stable ID order.
  for(const j of [...journals].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)) {
    if(sale?.saleType==='partial' && j.entryType==='sale') continue; // revenue is NOT a bank receipt
    if(j.id===excludeJournalId) continue;
    if(!['sale','sale_down_payment','sale_refund','debt_collection','installment_collection'].includes(j.entryType)) continue;
    if(seen.has(j.id)) conflict();
    seen.add(j.id);
    const debit=cashMinor(j.debitAmountIQD,'IQD'),credit=cashMinor(j.creditAmountIQD,'IQD'),signed=debit-credit;
    if(signed===0n) continue;
    if(debit<0n || credit<0n || debit>0n && credit>0n || cashMinor(j.debitAmountUSD,'USD')!==0n || cashMinor(j.creditAmountUSD,'USD')!==0n || (j.entryType==='sale_refund'?signed>=0n:signed<=0n)) conflict();
    if(type!=='sale') {
      const table=type==='debt_payment'?S.debtPayments:S.installmentPayments;
      const [p]=await tx.select().from(table).where(eq(table.id,j.referenceId)).limit(1).for('update');
      if(!p) conflict();
      if(!isBankPaymentMethod(p.paymentMethod)) continue;
      if(cashMinor(p.amount,'IQD')!==signed || p.paymentDate!==j.entryDate || receipts.has(p.id)) conflict();
      receipts.add(p.id);
      if(method && p.paymentMethod!==method) continue;
    } else if(signed>0n) {
      if(receipts.has(sale.id) || j.entryDate!==sale.saleDate || j.entryType!==(sale.saleType==='cash'?'sale':'sale_down_payment')) conflict();
      if(sale.saleType==='cash' && cashMinor(sale.totalPriceDinar,'IQD')!==signed) conflict();
      receipts.add(sale.id);
    }
    const source=await loadV6CNetBankSource(tx,user,j.id,'IQD',signed);
    if(source.accountId===bank.accountId) {
      available+=source.netSigned;
      positive ||= source.netSigned>0n;
    }
  }
  if(!positive || available<BigInt(amountIQD)) conflict();
}

/** Inside the source receipt + transaction. Replay is owned by the enclosing
 * withV5BankOperation, not another nested receipt for each refund slice. */
export async function postV6CReturnRefund(tx:any,S:any,input:RefundInput,selection:V6CReturnSelection,method:string,originalIds:string[]) {
  const active=v2Enabled(input.storeId,'bank');
  if(input.storeId!==selection.user.storeId || input.userId!==selection.user.userId) conflict();
  if(active || selection.bank) {
    await prepareV5BankDocument(tx,selection.user,{paymentMethod:method,currency:'IQD',bank:selection.bank,requestId:selection.requestId});
    await assertV6CRefundCapacity(tx,S,selection.user,selection.bank!,input.referenceType,originalIds,input.amountIQD,undefined,method);
  }
  const {postNonCashRefund}=await import('./paidExcessRefund');
  const journal=await postNonCashRefund(tx,input);
  if(active && journal) {
    const bank={...selection.bank!,reference:selection.bank!.reference.slice(0,60)+':'+journal.id.slice(0,35)};
    await postV5BankDocument(tx,selection.user,{paymentMethod:method,currency:'IQD',bank,requestId:selection.requestId,journalEntryId:journal.id,reason:'رد دفع عميل إلى الحساب الأصلي'});
    selection.bankRefundJournalIds.push(journal.id);
    selection.bankRefundLinks?.push({journalEntryId:journal.id,referenceType:input.referenceType,referenceId:input.referenceId});
  }
  return journal;
}

/** Classify fresh recovery journals only. Fresh links are persisted in posting
 * effects. Historical postings use their journal/reference IDs and ordered,
 * immutable payment snapshot; human-readable notes are NEVER financial proof. */
export async function reverseV6CReturnBank(tx:any,S:any,user:any,input:any,reverseBusiness:(tx:any,user:any,input:any)=>Promise<any>) {
  if(!v2Enabled(user.storeId,'bank')) return reverseBusiness(tx,user,input);
  // Same order as reversePostedReturn: finance -> return -> posting evidence.
  const {lockStoreFinance}=await import('./storeFinanceLock');
  await lockStoreFinance(user.storeId,tx);
  const [record]=await tx.select({id:S.returns.id,saleId:S.returns.saleId}).from(S.returns).where(and(eq(S.returns.storeId,user.storeId),eq(S.returns.id,input.id))).limit(1).for('update');
  const [evidence]=await tx.select().from(returnPostings).where(and(eq(returnPostings.storeId,user.storeId),eq(returnPostings.returnId,input.id))).limit(1).for('update');
  let posting:any;
  try { posting=evidence?JSON.parse(evidence.postingJson):null; } catch { conflict(); }
  const ids=posting?.effects?.bankRefundJournalIds || [];
  if(!Array.isArray(ids) || ids.some(id=>!validId(id)) || new Set(ids).size!==ids.length) conflict();
  if(posting?.effects?.bankRefundLinks?.length && !ids.length) conflict();
  if(!ids.length || evidence?.reversalId) return reverseBusiness(tx,user,input);
  if(!['credit','installment','cash','partial'].includes(posting.saleType)) conflict();
  const installment=posting.saleType==='installment';
  let upfront=0n;
  if(['partial','cash'].includes(posting.saleType)) {
    if(!record || !validId(record.saleId) || !Array.isArray(posting.charges) || !Array.isArray(posting.effects.bankRefundLinks)) conflict();
    const cut=posting.charges.reduce((n:bigint,c:any)=>{
      const amount=cashMinor(c.amount,'IQD');
      if(amount>=0n || c.saleId!==record.saleId || posting.saleType!=='partial') conflict();
      return n-amount;
    },0n);
    upfront=cashMinor(posting.amount,'IQD')-cut;
    if(upfront<0n || posting.saleType==='cash' && posting.payments?.length) conflict();
    if(posting.paymentMethod==='cash') upfront=0n;
    else if(!isBankPaymentMethod(posting.paymentMethod)) conflict();
  }
  if(!Array.isArray(posting.payments) || posting.payments.some((p:any)=>!validId(p.id) || cashMinor(p.amount,'IQD')>=0n) || new Set(posting.payments.map((p:any)=>p.id)).size!==posting.payments.length) conflict();
  const links=posting.effects.bankRefundLinks;
  if(links!==undefined && (!Array.isArray(links) || links.length!==ids.length || new Set(links.map((l:any)=>l?.journalEntryId)).size!==ids.length || links.some((l:any)=>!l || !ids.includes(l.journalEntryId) || !validId(l.referenceId)))) conflict();
  const originals:any[]=[];
  for(const id of ids) {
    const [j]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,user.storeId),eq(S.journalEntries.id,id))).limit(1).for('update');
    const expectedType=installment?'installment_payment':'debt_payment';
    if(!j || j.entryType!=='sale_refund' || cashMinor(j.debitAmountIQD,'IQD')!==0n || cashMinor(j.creditAmountIQD,'IQD')<=0n || cashMinor(j.creditAmountUSD,'USD')!==0n || cashMinor(j.debitAmountUSD,'USD')!==0n) conflict();
    if(j.referenceType==='sale') {
      if(!upfront || j.referenceId!==record?.saleId || cashMinor(j.creditAmountIQD,'IQD')!==upfront) conflict();
    } else if(j.referenceType!==expectedType || !posting.payments.some((p:any)=>p.id===j.referenceId && (p.paymentMethod===undefined || isBankPaymentMethod(p.paymentMethod)) && cashMinor(p.amount,'IQD')===-cashMinor(j.creditAmountIQD,'IQD'))) conflict();
    if(links!==undefined && !links.some((l:any)=>l.journalEntryId===j.id && l.referenceType===j.referenceType && l.referenceId===j.referenceId)) conflict();
    originals.push(j);
  }
  if(new Set(originals.map(j=>JSON.stringify([j.referenceType,j.referenceId]))).size!==originals.length) conflict();
  if(Boolean(upfront)!==originals.some(j=>j.referenceType==='sale')) conflict();
  if(posting.payments.some((p:any)=>isBankPaymentMethod(p.paymentMethod) && !originals.some(j=>j.referenceType!=='sale' && j.referenceId===p.id))) conflict();
  const pending=[...originals],recoveries:any[]=[],restored=new Map<string,string>();
  let paymentIndex=0;
  const scoped=new Proxy(tx,{get(target,key,receiver){
    if(key!=='insert') { const value=Reflect.get(target,key,receiver); return typeof value==='function'?value.bind(target):value; }
    return (table:any)=> {
      const builder=target.insert(table);
      const paymentTable=installment?S.installmentPayments:S.debtPayments;
      if(table===paymentTable) return new Proxy(builder,{get(b,k,r){
        if(k!=='values') {const value=Reflect.get(b,k,r);return typeof value==='function'?value.bind(b):value;}
        return (row:any)=>{
          // reversePostedReturn emits one recovery for every snapshot payment in
          // that same order. Establish a typed ID link before the journal write.
          const source=posting.payments[paymentIndex++];
          if(!source || !validId(row.id) || restored.has(row.id) || posting.payments.some((p:any)=>p.id===row.id)) conflict();
          if(row.amount!==undefined && cashMinor(row.amount,'IQD')!==-cashMinor(source.amount,'IQD') || source.paymentMethod!==undefined && (row.paymentMethod||'cash')!==(source.paymentMethod||'cash') || row.paymentDate!==undefined && row.paymentDate!==input.reversalDate) conflict();
          const accountKey=installment?'installmentId':'debtId';
          if(source[accountKey]!==undefined && row[accountKey]!==source[accountKey] || posting.before?.account?.id && row[accountKey]!==posting.before.account.id) conflict();
          restored.set(row.id,source.id);
          return b.values(row);
        };
      }});
      if(table!==S.journalEntries) return builder;
      return new Proxy(builder,{get(b,k,r){
        if(k!=='values') {const value=Reflect.get(b,k,r);return typeof value==='function'?value.bind(b):value;}
        return (row:any)=>{
          if(row.storeId!==user.storeId || row.entryType!=='sale_refund' || cashMinor(row.debitAmountIQD,'IQD')<=0n || cashMinor(row.creditAmountIQD,'IQD')!==0n) return b.values(row);
          const index=pending.findIndex(j=>j.referenceType===row.referenceType && cashMinor(j.creditAmountIQD,'IQD')===cashMinor(row.debitAmountIQD,'IQD') && (j.referenceType==='sale'?row.referenceId:restored.get(row.referenceId))===j.referenceId);
          if(index<0) conflict();
          const original=pending.splice(index,1)[0],reversalId=nanoid();
          recoveries.push({original,reversalId,journalId:row.id});
          return b.values({...row,entryType:'sale_refund_reversal',referenceType:'financial_reversal',referenceId:reversalId});
        };
      }});
    };
  }});
  const result=await reverseBusiness(scoped,user,input);
  if(pending.length || paymentIndex!==posting.payments.length) conflict();
  for(const {original:j,reversalId,journalId} of recoveries) {
    await tx.insert(S.financialReversals).values({id:reversalId,storeId:user.storeId,sourceType:j.referenceType==='sale'?'sale_refund':j.referenceType,sourceId:j.referenceType==='sale'?j.id:j.referenceId,sourceJournalEntryId:j.id,reversalJournalEntryId:journalId,amountIQD:Number(j.creditAmountIQD),amountUSD:'0',reversalDate:input.reversalDate,reason:input.reason,reversedBy:user.userId});
    await reverseV5BankDocument(tx,user,{originalJournalEntryId:j.id,reversalJournalEntryId:journalId,reference:'reverse:'+journalId,reason:input.reason});
  }
  return result;
}
