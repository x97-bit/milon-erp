import { and, eq } from 'drizzle-orm';
import { bankOperations, bankMovements } from '../drizzle/v2bank';
import { cashMinor } from '../shared/cashMoney';
import type { Currency } from '../shared/operationMoney';
import { bankSourceAmount, loadBankSourceProof } from './v2bankSource';
import { bankReversalSourceMatches } from './v4bankSourceEvidence';
/** Read-only statement evidence for original and source-native reversals. Fail closed on corruption. */
export async function bankStatementSourceValid(tx:any,S:any,storeId:string,a:any,op:any,m:any):Promise<boolean> {
 try {
  if(op.kind==='freight_payment'||op.kind==='freight_payment_reversal') {
   const { freightBankStatementEvidence } = await import('./v4freightBankEvidence');
   return await freightBankStatementEvidence(tx,S,storeId,a,op,m);
  }
  const currency=a.currency as Currency,signed=cashMinor(m.signedAmount,currency);
  const [j]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,storeId),eq(S.journalEntries.id,op.journalEntryId))).limit(1);
  const legs=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,storeId),eq(bankMovements.operationId,op.id)));
  if(!j||op.currency!==currency||op.sourceId!==j.id||op.effectiveDate!==j.entryDate||m.effectiveDate!==j.entryDate||m.accountId!==a.id||legs.length!==1||(signed<0n?-signed:signed)!==cashMinor(op.amount,currency))return false;
  if(!op.reversalOf){const proof=await loadBankSourceProof(tx,S,storeId,j,currency);return op.kind==='source_link'&&proof.signed===signed&&!proof.originalJournalEntryId;}
  const [original]=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,storeId),eq(bankOperations.id,op.reversalOf))).limit(1);
  const originalLegs=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,storeId),eq(bankMovements.operationId,op.reversalOf)));
  if(!original||original.reversalOf||original.sourceType!=='bank_source'||original.currency!==currency||j.entryDate<original.effectiveDate||originalLegs.length!==1||originalLegs[0].accountId!==a.id||cashMinor(originalLegs[0].signedAmount,currency)!==-signed||op.kind!=='source_reversal')return false;
  const [oj]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,storeId),eq(S.journalEntries.id,original.journalEntryId))).limit(1);
  const proof=await loadBankSourceProof(tx,S,storeId,oj,currency);
  if(proof.signed!==-signed)return false;
  if(j.referenceType!=='financial_reversal') {
   const reversed=await loadBankSourceProof(tx,S,storeId,j,currency);
   return reversed.originalJournalEntryId===oj.id&&reversed.signed===signed;
  }
  const [r]=await tx.select().from(S.financialReversals).where(and(eq(S.financialReversals.storeId,storeId),eq(S.financialReversals.id,j.referenceId))).limit(1);
  return !!r&&await bankReversalSourceMatches(tx,S,storeId,r,oj)&&r.sourceJournalEntryId===oj.id&&r.reversalJournalEntryId===j.id&&r.reversalDate===j.entryDate&&!r.sourceCashTransactionId&&!r.reversalCashTransactionId&&j.entryType===oj.entryType+'_reversal'&&bankSourceAmount(j,currency)===signed&&cashMinor(currency==='IQD'?r.amountIQD:r.amountUSD,currency)===(signed<0n?-signed:signed)&&cashMinor(currency==='IQD'?r.amountUSD:r.amountIQD,currency==='IQD'?'USD':'IQD')===0n;
 }catch{return false;}
}
