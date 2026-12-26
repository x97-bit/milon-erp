import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { bankAccounts, bankOperations, bankMovements } from '../drizzle/v2bank';
import { journalEntries, cashRegisterTransactions } from '../drizzle/schema';
import { cashMinor, cashNumber } from '../shared/cashMoney';
import { formatUnits, type Currency } from '../shared/operationMoney';
import { requireV2 } from './v2Gate';
import { appendBankMovement } from './v2bankPosting';
import { addJournalEntry, getActiveSession, getLiveTillBalance, requireCashTransaction } from './financePostingService';
import { operationSettlementDates } from './operationSettlement';
import type { FreightPayment } from './v4freightSettlement';
const fail=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
/** The caller owns the finance lock, open period and operation receipt. Cash locks precede business reads. */
export async function lockFreightPaymentChannel(tx:any, actor:any, channel:string) {
  if(channel==='cash') await getActiveSession(actor.storeId,tx,{lock:true});
}
export async function postFreightPayment(tx:any, actor:any, id:string, args:{currency:Currency;units:bigint;partyId:string;partyName:string;channel:'cash'|'bank_transfer';accountId?:string;effectiveDate:string;reference:string;reason:string;original?:FreightPayment;originalSettlementId?:string}) {
  const reverse=Boolean(args.original),n=cashNumber(args.units,args.currency);
  let cash:any=null,bank:any=null,account:any=null;
  if(reverse) {
    const original=args.original!;
    if(original.currency!==args.currency||original.partyId!==args.partyId||original.channel!==args.channel||BigInt(original.amountUnits)!==args.units||!args.originalSettlementId)fail('عكس السداد يجب أن يطابق المصدر والطرف والقناة والمبلغ');
    const [j]=await tx.select().from(journalEntries).where(and(eq(journalEntries.storeId,actor.storeId),eq(journalEntries.id,original.journalId))).limit(1).for('update');
    if(!j||j.storeId!==actor.storeId||j.id!==original.journalId||j.referenceType!=='v4freight_settlement'||j.referenceId!==args.originalSettlementId||j.entryType!=='freight_payment'||cashMinor(args.currency==='IQD'?j.creditAmountIQD:j.creditAmountUSD,args.currency)!==args.units||cashMinor(args.currency==='IQD'?j.debitAmountIQD:j.debitAmountUSD,args.currency)!==0n||cashMinor(args.currency==='IQD'?j.creditAmountUSD:j.creditAmountIQD,args.currency==='IQD'?'USD':'IQD')!==0n)fail('دليل يومية السداد الأصلي غير متصالح');
    if(args.channel==='cash') {
      const [c]=await tx.select().from(cashRegisterTransactions).where(and(eq(cashRegisterTransactions.storeId,actor.storeId),eq(cashRegisterTransactions.id,original.cashId!))).limit(1).for('update');
      if(!c||c.storeId!==actor.storeId||c.id!==original.cashId||c.referenceType!=='v4freight_settlement'||c.referenceId!==args.originalSettlementId||c.direction!=='out'||c.currency!==args.currency||cashMinor(args.currency==='IQD'?c.amountIQD:c.amountUSD,args.currency)!==args.units||cashMinor(args.currency==='IQD'?c.amountUSD:c.amountIQD,args.currency==='IQD'?'USD':'IQD')!==0n)fail('دليل حركة القاصة الأصلية غير متصالح');
    }
  }
  if(args.channel==='bank_transfer') {
    requireV2(actor.storeId,'bank');
    [account]=await tx.select().from(bankAccounts).where(and(eq(bankAccounts.storeId,actor.storeId),eq(bankAccounts.id,args.accountId!))).limit(1).for('update');
    if(!account||account.storeId!==actor.storeId||account.id!==args.accountId||account.currency!==args.currency) fail('حساب السداد لا يطابق المتجر والعملة');
    const [duplicate]=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,actor.storeId),eq(bankOperations.reference,args.reference))).limit(1).for('update');
    if(duplicate) fail('مرجع البنك مستخدم؛ استرجع الطلب الأصلي');
    if(reverse) {
      const [original]=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,actor.storeId),eq(bankOperations.id,args.original!.bankOperationId!))).limit(1).for('update');
      const legs=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,actor.storeId),eq(bankMovements.operationId,args.original!.bankOperationId!))).for('update');
      const [reversed]=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,actor.storeId),eq(bankOperations.reversalOf,args.original!.bankOperationId!))).limit(1).for('update');
      if(!original||reversed||original.sourceType!=='bank_source'||original.sourceId!==args.original!.journalId||original.journalEntryId!==args.original!.journalId||original.currency!==args.currency||cashMinor(original.amount,args.currency)!==args.units||legs.length!==1||legs[0].accountId!==account.id||cashMinor(legs[0].signedAmount,args.currency)!==-args.units) fail('دليل سداد البنك الأصلي غير متصالح أو معكوس');
    }
  } else {
    if(!reverse) {
      const live=await getLiveTillBalance(actor.storeId,tx);
      if(!live||cashMinor(args.currency==='IQD'?live.expectedIQD:live.expectedUSD,args.currency)<args.units) fail('رصيد القاصة لا يغطي سداد تكلفة الوصول');
    }
    cash=await requireCashTransaction({storeId:actor.storeId,userId:actor.userId,transactionType:reverse?'freight_payment_reversal':'freight_payment',direction:reverse?'in':'out',amountIQD:args.currency==='IQD'?n:0,amountUSD:args.currency==='USD'?n:0,currency:args.currency,referenceType:'v4freight_settlement',referenceId:id,description:args.reason,executor:tx});
  }
  const journal=await addJournalEntry({storeId:actor.storeId,userId:actor.userId,entryType:reverse?'freight_payment_reversal':'freight_payment',description:`${args.reason} — ${args.partyName} (${args.partyId}); تسوية ذمة فقط دون مصروف جديد`,referenceType:'v4freight_settlement',referenceId:id,relatedParty:args.partyName,entryDate:args.effectiveDate,executor:tx,...(args.currency==='IQD'?{debitAmountIQD:reverse?n:0,creditAmountIQD:reverse?0:n}:{debitAmountUSD:reverse?n:0,creditAmountUSD:reverse?0:n})});
  if(account) {
    bank={operationId:id};
    await tx.insert(bankOperations).values({id,storeId:actor.storeId,kind:reverse?'freight_payment_reversal':'freight_payment',currency:args.currency,amount:formatUnits(args.units,args.currency),effectiveDate:args.effectiveDate,reference:args.reference,sourceType:'bank_source',sourceId:journal.id,journalEntryId:journal.id,reversalOf:args.original?.bankOperationId,reason:args.reason,actorId:actor.userId});
    await appendBankMovement(tx,account,id,args.units*(reverse?1n:-1n),args.effectiveDate);
  }
  const dates=await operationSettlementDates(tx,actor.storeId,args.effectiveDate,cash);
  return {cashId:cash?.id??null,bankOperationId:bank?.operationId??null,journalId:journal.id,settlementDate:dates.settlementDate,accountId:account?.id??null};
}
