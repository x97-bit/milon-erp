import { TRPCError } from '@trpc/server';
import { and, eq, asc } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { bankAccounts as accounts, bankOperations as operations, bankMovements as movements } from '../drizzle/v2bank';
import { cashMinor } from '../shared/cashMoney';
import { formatUnits, type Currency } from '../shared/operationMoney';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { bankSourceAmount, loadBankSourceProof } from './v2bankSource';
import { bankReversalSourceMatches } from './v4bankSourceEvidence';

const fail=(message:string,code:'CONFLICT'|'FORBIDDEN'|'BAD_REQUEST'|'NOT_FOUND'='CONFLICT'):never=>{throw new TRPCError({code,message});};
export const bankAccountCapacity=(currency:Currency)=>currency==='IQD'?999999999999n:99999999999999n;
/** Same day-end chronological policy as the existing internal bank ledger. */
export async function appendBankMovement(tx:any,a:any,operationId:string,amount:bigint,effectiveDate:string) {
 if(!isCanonicalBusinessDate(effectiveDate)||effectiveDate<a.openingDate)fail('الحركة تسبق افتتاح الحساب أو تاريخها غير صالح','BAD_REQUEST');
 const currency=a.currency as Currency;
 const rows=await tx.select().from(movements).where(and(eq(movements.storeId,a.storeId),eq(movements.accountId,a.id))).orderBy(asc(movements.effectiveDate),asc(movements.id));
 const days=new Map<string,bigint>();for(const r of rows)days.set(r.effectiveDate,(days.get(r.effectiveDate)??0n)+cashMinor(r.signedAmount,currency));
 days.set(effectiveDate,(days.get(effectiveDate)??0n)+amount);let projected=cashMinor(a.openingAmount,currency);
 for(const day of [...days.keys()].sort()){projected+=days.get(day)!;if(a.overdraftPolicy==='forbid'&&projected<0n)fail('الحركة تسبب رصيداً سالباً في تاريخ فعال');if(projected>bankAccountCapacity(currency)||projected< -bankAccountCapacity(currency))fail('الرصيد يتجاوز سعة الحساب');}
 await tx.insert(movements).values({id:randomUUID(),storeId:a.storeId,accountId:a.id,operationId,signedAmount:formatUnits(amount,currency),effectiveDate});
}
export type BankLinkInput={accountId:string;journalEntryId:string;reference:string;reason:string;confirmed:true;currency?:Currency};
type Dependencies={schema:any;requireV2:(storeId:string,capability:string)=>void;userHasPermission:(user:any,key:any)=>Promise<boolean>;assertAccountingPeriodOpen:(input:any)=>Promise<void>};
/**
 * Call only INSIDE the original source's transaction and withOperation callback,
 * after locking store finance first (before till/counter/business locks).
 * It adds account evidence only: no second source, journal or physical cash write.
 * Use the existing source reversal workflow, then link its reversal journal.
 */
export function createBankSourceLinker(deps:Dependencies){
 return async(tx:any,user:any,input:BankLinkInput)=>{
  deps.requireV2(user.storeId,'bank');
  if(input.confirmed!==true||!input.accountId?.trim()||input.accountId.length>64||!input.journalEntryId?.trim()||input.journalEntryId.length>64||!input.reference||input.reference.trim().length<3||input.reference.length>100||!input.reason||input.reason.trim().length<5||input.reason.length>500)fail('أكد الحساب واليومية والمرجع والسبب','BAD_REQUEST');
  if(!await deps.userHasPermission(user,'accountingManage'))fail('صلاحية الحسابات غير متاحة','FORBIDDEN');
  const S=deps.schema,storeId=user.storeId;
  const [a]=await tx.select().from(accounts).where(and(eq(accounts.storeId,storeId),eq(accounts.id,input.accountId))).limit(1).for('update');if(!a)fail('الحساب غير موجود في متجرك','NOT_FOUND');
  if(input.currency&&a.currency!==input.currency)fail('عملة الحساب لا تطابق عملة المستند','BAD_REQUEST');
  const [j]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,storeId),eq(S.journalEntries.id,input.journalEntryId))).limit(1);if(!j)fail('اليومية غير موجودة في متجرك','NOT_FOUND');
  if(!['IQD','USD'].includes(a.currency)||!isCanonicalBusinessDate(j.entryDate))fail('عملة الحساب أو تاريخ اليومية غير صالح');const currency=a.currency as Currency;
  let signed:bigint,reversalOf:string|undefined;
  if(j.referenceType==='financial_reversal'){
   const [r]=await tx.select().from(S.financialReversals).where(and(eq(S.financialReversals.storeId,storeId),eq(S.financialReversals.id,j.referenceId))).limit(1);
   if(!r||r.sourceCashTransactionId||r.reversalCashTransactionId||r.reversalJournalEntryId!==j.id||r.reversalDate!==j.entryDate)fail('دليل العكس غير النقدي غير مطابق');
   const [original]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.sourceType,'bank_source'),eq(operations.sourceId,r.sourceJournalEntryId))).limit(1);
   if(!original||original.reversalOf||original.currency!==currency)fail('يجب ربط الأصل الصحيح قبل العكس');
   const [m]=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,original.id),eq(movements.accountId,a.id))).limit(1);
   if(!m||j.entryDate<original.effectiveDate)fail('العكس يجب أن يعيد الحساب الأصلي بتاريخ لا يسبق الأصل');
   const [originalJournal]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,storeId),eq(S.journalEntries.id,original.journalEntryId))).limit(1);
   if(!originalJournal||!await bankReversalSourceMatches(tx,S,storeId,r,originalJournal))fail('هوية مستند العكس لا تطابق الأصل');
   const proof=await loadBankSourceProof(tx,S,storeId,originalJournal,currency);if(!await deps.userHasPermission(user,proof.permission))fail('صلاحية المستند المالي غير متاحة','FORBIDDEN');
   signed=bankSourceAmount(j,currency);if(proof.signed!==cashMinor(m.signedAmount,currency)||signed!==-proof.signed||j.entryType!==originalJournal.entryType+'_reversal'||cashMinor(currency==='IQD'?r.amountIQD:r.amountUSD,currency)!==(signed<0n?-signed:signed)||cashMinor(currency==='IQD'?r.amountUSD:r.amountIQD,currency==='IQD'?'USD':'IQD')!==0n)fail('مبلغ العكس لا يطابق الأصل');reversalOf=original.id;
  }else{
   const proof=await loadBankSourceProof(tx,S,storeId,j,currency);if(!await deps.userHasPermission(user,proof.permission))fail('صلاحية المستند المالي غير متاحة','FORBIDDEN');
   signed=proof.signed;
   if(proof.originalJournalEntryId){
    const [original]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.sourceType,'bank_source'),eq(operations.journalEntryId,proof.originalJournalEntryId))).limit(1).for('update');
    if(!original||original.reversalOf||original.currency!==currency||j.entryDate<original.effectiveDate)fail('يجب ربط دفعة الفني الأصلية أولاً');
    const legs=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,original.id)));
    if(legs.length!==1||legs[0].accountId!==a.id||cashMinor(legs[0].signedAmount,currency)!==-signed)fail('عكس الفني يجب أن يعيد الحساب الأصلي');reversalOf=original.id;
   }
  }
  const [prior]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.sourceType,'bank_source'),eq(operations.sourceId,j.id))).limit(1).for('update');
  if(prior){const ms=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,prior.id)));if((prior.reversalOf??null)!==(reversalOf??null)||ms.length!==1||ms[0].accountId!==a.id||cashMinor(ms[0].signedAmount,currency)!==signed||prior.currency!==currency||prior.effectiveDate!==j.entryDate||prior.journalEntryId!==j.id||prior.reference!==input.reference.trim())fail('اليومية مربوطة مسبقاً؛ لا يمكن نقلها أو إعادة إثباتها');return {id:prior.id,journalEntryId:j.id,accountId:a.id,cashTransactionId:null,linked:true as const};}
  await deps.assertAccountingPeriodOpen({storeId,effectiveDate:j.entryDate,executor:tx});
  if(reversalOf){const [undo]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.reversalOf,reversalOf))).limit(1).for('update');if(undo)fail('الحركة الأصلية معكوسة مسبقاً');}
  const [already]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.journalEntryId,j.id))).limit(1);if(already)fail('اليومية مؤثرة في دفتر الحسابات مسبقاً؛ يمنع احتسابها مرتين');
  const [ref]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.reference,input.reference.trim()))).limit(1);if(ref)fail('مرجع الحركة مسجل مسبقاً');
  const opId=createHash('sha256').update(JSON.stringify(['bank-source',storeId,j.id])).digest('hex');
  await tx.insert(operations).values({id:opId,storeId,kind:reversalOf?'source_reversal':'source_link',currency,amount:formatUnits(signed<0n?-signed:signed,currency),effectiveDate:j.entryDate,reference:input.reference.trim(),sourceType:'bank_source',sourceId:j.id,journalEntryId:j.id,reversalOf,reason:input.reason,actorId:user.userId});
  await appendBankMovement(tx,a,opId,signed,j.entryDate);
  return {id:opId,journalEntryId:j.id,accountId:a.id,cashTransactionId:null,linked:true as const};
 };
}
/** Lazy dependencies avoid pool/cache/provider initialization when importing the factory. */
export async function linkBankSourceInTransaction(tx:any,user:any,input:BankLinkInput){
 const [database,gate,permissions,period]=await Promise.all([import('./db'),import('./v2Gate'),import('./permissionMiddleware'),import('./accountingPeriodGuard')]);
 return createBankSourceLinker({...database,...gate,...permissions,...period})(tx,user,input);
}
