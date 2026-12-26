import { and, eq, or, inArray } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { bankOperations, bankMovements, bankAccounts } from '../drizzle/v2bank';
import { sourceUnits } from './v4ledgerSources';
import type { FinancialSource } from './v2ledgerService';
const deny=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
/** A bank link is provenance for the existing source, never a second posting source. */
export async function bindLedgerBankIdentity(tx:any,storeId:string,source:FinancialSource):Promise<FinancialSource>{
 source={...source,legs:source.legs.map(l=>({...l}))};
 const noncash=source.legs.filter(l=>l.eventKey.endsWith('.noncash')||/^journal\.(advance_|maintenance_|payroll_payment)/.test(l.eventKey));if(!noncash.length)return source;
 const journalIds=[...new Set(noncash.map(l=>l.journalRef??source.evidence.journalEntryId??source.evidence.journalId??(source.type==='journal_event'?source.id:undefined)).filter((id):id is string=>!!id))];
 const operations=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,storeId),or(and(eq(bankOperations.sourceType,source.type),eq(bankOperations.sourceId,source.id)),journalIds.length?inArray(bankOperations.journalEntryId,journalIds):undefined)));
 if(!operations.length)return source; // Legacy explicit chart policy is retained, not an account-identity certification.
 const identities=[];
 for(const leg of noncash){
  const journalRef=leg.journalRef??source.evidence.journalEntryId??source.evidence.journalId??(source.type==='journal_event'?source.id:undefined);
  const candidates=operations.filter((o:any)=>!o.reversalOf&&o.currency===leg.currency&&(journalRef?o.journalEntryId===journalRef:o.sourceType===source.type&&o.sourceId===source.id));
  if(candidates.length!==1)deny('قناة المصدر غير النقدية تحتاج حركة حساب أصلية واحدة بلا تكرار');const op=candidates[0];
  const movements=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,storeId),eq(bankMovements.operationId,op.id)));
  if(movements.length!==1||op.effectiveDate!==source.date||movements[0].effectiveDate!==source.date||sourceUnits(op.amount,leg.currency)!==BigInt(leg.amountMinor))deny('حركة البنك لا تطابق مبلغ وتاريخ المصدر');
  const m=movements[0],outgoing=/^(supplier_payment|expense|return|payroll\.cost)\./.test(leg.eventKey)||leg.eventKey.startsWith('journal.')&&leg.eventKey.endsWith('.credit'),expected=(outgoing?'-':'')+leg.amountMinor;
  const signedText=String(m.signedAmount),negative=signedText.startsWith('-'),signed=(negative?-1n:1n)*sourceUnits(negative?signedText.slice(1):signedText,leg.currency);
  if(signed!==BigInt(expected))deny('اتجاه حركة الحساب لا يطابق قبض أو صرف المصدر');
  const [a]=await tx.select().from(bankAccounts).where(and(eq(bankAccounts.storeId,storeId),eq(bankAccounts.id,m.accountId))).limit(1);
  if(!a||a.currency!==leg.currency||!['bank','wallet'].includes(a.kind)||a.openingDate>source.date)deny('حساب المصدر المالي غير مطابق للمتجر والعملة والتاريخ');
  const code='financial_account:'+a.id;if(code.length>64)deny('هوية الحساب المالي تتجاوز سعة رمز الأستاذ؛ لا تستخدم حساباً مختصراً أو بصمة');
  if(outgoing)leg.creditCode=code;else leg.debitCode=code;
  identities.push({eventKey:leg.eventKey,sourceRowRef:leg.sourceRowRef,operationId:op.id,movementId:m.id,accountId:a.id,accountKind:a.kind,currency:leg.currency,amountMinor:leg.amountMinor});
 }
 return {...source,evidence:{...source.evidence,financialAccounts:identities}};
}
