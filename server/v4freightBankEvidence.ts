import {and,eq} from 'drizzle-orm';
import {freightDocuments,freightLiabilities} from '../drizzle/v2freight';
import {bankMovements,bankOperations} from '../drizzle/v2bank';
import {cashMinor} from '../shared/cashMoney';
import type {Currency} from '../shared/operationMoney';
import {buildFreightStatement} from './v2freightStatement';
import {paymentPayload} from './v4freightSettlement';

/** Additive source proof for the shared bank-statement owner. Does not write, settle or authorize. */
export async function freightBankStatementEvidence(tx:any,S:any,storeId:string,account:any,operation:any,movement:any):Promise<boolean> {
  try {
    if(account.storeId!==storeId||operation.storeId!==storeId||movement.storeId!==storeId||operation.sourceType!=='bank_source'||!['freight_payment','freight_payment_reversal'].includes(operation.kind)||operation.currency!==account.currency||movement.accountId!==account.id||movement.operationId!==operation.id||movement.effectiveDate!==operation.effectiveDate)return false;
    const currency=account.currency as Currency;
    const [document]=await tx.select().from(freightDocuments).where(and(eq(freightDocuments.storeId,storeId),eq(freightDocuments.id,operation.id))).limit(1);
    if(!document||!['settlement','settle-reverse'].includes(document.kind)||document.currency!==currency||document.effectiveDate!==operation.effectiveDate)return false;
    const proof=paymentPayload(document),reverse=document.kind==='settle-reverse',amount=BigInt(proof.amountUnits),signed=amount*(reverse?1n:-1n);
    if(proof.channel!=='bank_transfer'||proof.accountId!==account.id||proof.bankOperationId!==operation.id||proof.journalId!==operation.journalEntryId||operation.sourceId!==proof.journalId||operation.reference!==proof.reference||cashMinor(operation.amount,currency)!==amount||cashMinor(movement.signedAmount,currency)!==signed||operation.kind!==(reverse?'freight_payment_reversal':'freight_payment'))return false;
    const documents=await tx.select().from(freightDocuments).where(and(eq(freightDocuments.storeId,storeId),eq(freightDocuments.currency,currency)));
    const entries=await tx.select().from(freightLiabilities).where(and(eq(freightLiabilities.storeId,storeId),eq(freightLiabilities.currency,currency)));
    buildFreightStatement(storeId,currency,entries,documents);
    const [journal]=await tx.select().from(S.journalEntries).where(and(eq(S.journalEntries.storeId,storeId),eq(S.journalEntries.id,proof.journalId))).limit(1);
    if(!journal||journal.referenceType!=='v4freight_settlement'||journal.referenceId!==document.id||journal.entryDate!==document.effectiveDate||journal.entryType!==operation.kind)return false;
    const debit=cashMinor(currency==='IQD'?journal.debitAmountIQD:journal.debitAmountUSD,currency),credit=cashMinor(currency==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,currency);
    if(debit!==(reverse?amount:0n)||credit!==(reverse?0n:amount)||cashMinor(currency==='IQD'?journal.debitAmountUSD:journal.debitAmountIQD,currency==='IQD'?'USD':'IQD')!==0n||cashMinor(currency==='IQD'?journal.creditAmountUSD:journal.creditAmountIQD,currency==='IQD'?'USD':'IQD')!==0n)return false;
    const legs=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,storeId),eq(bankMovements.operationId,operation.id)));
    if(legs.length!==1||legs[0].id!==movement.id)return false;
    if(reverse){
      const original=documents.find((d:any)=>d.id===document.reversesId),originalProof=original?paymentPayload(original):null;
      const [originalOperation]=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,storeId),eq(bankOperations.id,originalProof?.bankOperationId??''))).limit(1);
      if(!originalProof||!originalOperation||operation.reversalOf!==originalOperation.id||originalProof.accountId!==account.id)return false;
    }else if(operation.reversalOf)return false;
    return true;
  }catch{return false;}
}
