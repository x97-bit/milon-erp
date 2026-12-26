import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { bankMovements, bankOperations } from '../drizzle/v2bank';
import { cashMinor, type CashCurrency } from '../shared/cashMoney';
import type { BankDocumentSelection } from '../shared/v4bankSelection';

const conflict = (): never => { throw new TRPCError({code:'CONFLICT',message:'الأصل أو عكسه بلا حساب قبض متصالح؛ راجع التاريخ قبل الرد'}); };

/** The caller holds store finance BEFORE account/source locks. Locking reads are
 * intentional: a repeatable-read snapshot taken before a concurrent refund must
 * not hide its committed movement after waiting for the store lock. A native
 * reversal offsets either sign, exactly once; it never becomes fresh funding. */
export async function loadV6CNetBankSource(tx:any,user:any,journalEntryId:string,currency:CashCurrency,expectedSigned?:bigint) {
  const operations = await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,user.storeId),eq(bankOperations.sourceType,'bank_source'),eq(bankOperations.journalEntryId,journalEntryId))).limit(2).for('update');
  if(operations.length!==1) conflict();
  const op=operations[0];
  if(op.reversalOf || op.currency!==currency) conflict();
  const legs=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,user.storeId),eq(bankMovements.operationId,op.id))).for('update');
  if(legs.length!==1) conflict();
  const signed=cashMinor(legs[0].signedAmount,currency);
  if(signed===0n || expectedSigned!==undefined && signed!==expectedSigned) conflict();
  const reversals=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,user.storeId),eq(bankOperations.reversalOf,op.id))).limit(2).for('update');
  if(reversals.length>1) conflict();
  let netSigned=signed;
  if(reversals.length) {
    const undo=reversals[0];
    if(undo.id===op.id || undo.sourceType!=='bank_source' || undo.currency!==currency || undo.reversalOf!==op.id) conflict();
    const restored=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,user.storeId),eq(bankMovements.operationId,undo.id))).for('update');
    if(restored.length!==1 || restored[0].accountId!==legs[0].accountId || cashMinor(restored[0].signedAmount,currency)!==-signed) conflict();
    netSigned+=cashMinor(restored[0].signedAmount,currency);
  }
  return {accountId:legs[0].accountId as string,signed,netSigned,operationId:op.id as string};
}

/** No historical attribution is invented. The caller owns the finance/source locks. */
export async function assertV6COriginalAccount(tx:any,user:any,bank:BankDocumentSelection,journalEntryId:string,amount:bigint) {
  const source=await loadV6CNetBankSource(tx,user,journalEntryId,bank.currency,amount);
  if(amount<=0n || source.accountId!==bank.accountId || source.netSigned!==amount) throw new TRPCError({code:'CONFLICT',message:'الرد يجب أن يطابق مبلغ وحساب القبض الأصلي غير المعكوس'});
}
