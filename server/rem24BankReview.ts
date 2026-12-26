import { isCanonicalBusinessDate } from '../shared/businessDate';
import { parseUnits, type Currency } from '../shared/operationMoney';
import type { supplierPayments, financialReversals } from '../drizzle/schema';

type Transfer = Pick<typeof supplierPayments.$inferSelect, 'id'|'storeId'|'paymentDate'|'paymentMethod'|'reference'|'paymentCurrency'|'amountOriginal'|'cashTransactionId'|'journalEntryId'>;
type Undo = Pick<typeof financialReversals.$inferSelect, 'id'|'storeId'|'sourceId'|'sourceType'|'reversalDate'|'sourceCashTransactionId'|'reversalCashTransactionId'|'sourceJournalEntryId'|'reversalJournalEntryId'|'amountIQD'|'amountUSD'>;
type Account = {storeId:string; id:string; currency:Currency; approvedOpening:string; openingUnits:bigint; closingStatementUnits:bigint; from:string; to:string};
type BankLine = {statementLineId:string; storeId:string; accountId:string; source:'payment'|'reversal'; sourceId:string; currency:Currency; signedUnits:bigint; date:string};
// Read-only comparison of a documented supplier-transfer slice, not an authoritative
// bank balance. Associations come from reviewed source IDs, never text, names or amounts.
export function reconcileBankTransfers(account: Account, transfers: readonly Transfer[], reversals: readonly Undo[], lines: readonly BankLine[]) {
  const {storeId, currency, from, to}=account;
  const inside=(date:string)=>isCanonicalBusinessDate(date)&&date>=from&&date<=to;
  if(!account.id.trim()||!storeId.trim()||!account.approvedOpening.trim()||!inside(from)||!inside(to)||!['IQD','USD'].includes(currency))throw Error('BANK_CONFIGURATION');
  const units=(amount:string|number)=>parseUnits(currency==='IQD'?String(amount).replace(/\.0{1,2}$/,''):amount,currency);
  const sources=new Map<string,Transfer>(),undone=new Set<string>();
  const events=new Map<string,{date:string; signedUnits:bigint; journal:string}>();
  for(const row of transfers){
    if(!row.id||row.storeId!==storeId||row.paymentCurrency!==currency||row.paymentMethod!=='bank_transfer'||row.cashTransactionId||!row.journalEntryId||!row.reference?.trim()||sources.has(row.id)||!isCanonicalBusinessDate(row.paymentDate)||row.paymentDate>to)throw Error('BANK_PAYMENT_EVIDENCE');
    const amount=units(row.amountOriginal);if(amount<=0n)throw Error('BANK_AMOUNT');
    sources.set(row.id,row);
    if(inside(row.paymentDate)) events.set('payment:'+row.id,{date:row.paymentDate,signedUnits:-amount,journal:row.journalEntryId});
  }
  for(const r of reversals){
    const original=sources.get(r.sourceId);
    if(!original||!r.id||undone.has(r.sourceId)||events.has('reversal:'+r.id)||r.storeId!==storeId||r.sourceType!=='supplier_payment'||r.sourceCashTransactionId||r.reversalCashTransactionId||r.sourceJournalEntryId!==original.journalEntryId||!r.reversalJournalEntryId||r.reversalJournalEntryId===r.sourceJournalEntryId||!inside(r.reversalDate)||r.reversalDate<original.paymentDate)throw Error('BANK_REVERSAL_EVIDENCE');
    const amount=units(original.amountOriginal);
    if(r.amountIQD==null||r.amountUSD==null||parseUnits(r.amountIQD,'IQD')!==(currency==='IQD'?amount:0n)||parseUnits(r.amountUSD,'USD')!==(currency==='USD'?amount:0n))throw Error('BANK_REVERSAL_AMOUNT');
    undone.add(r.sourceId);events.set('reversal:'+r.id,{date:r.reversalDate,signedUnits:amount,journal:r.reversalJournalEntryId});
  }
  const ids=new Set<string>(),matched=new Set<string>(),exceptions:string[]=[];
  for(const line of lines){
    const key=line.source+':'+line.sourceId;
    if(!line.statementLineId.trim()||ids.has(line.statementLineId)||matched.has(key)||line.storeId!==storeId||line.accountId!==account.id||line.currency!==currency||!inside(line.date))throw Error('BANK_STATEMENT_SCOPE');
    ids.add(line.statementLineId);matched.add(key);
    const expected=events.get(key);
    if(!expected||expected.signedUnits!==line.signedUnits||expected.date!==line.date)exceptions.push(key);
  }
  const history=Array.from(events,([key,e])=>({key,...e})).sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key));
  for(const event of history)if(!matched.has(event.key))exceptions.push(event.key);
  const projected=history.reduce((total,e)=>total+e.signedUnits,account.openingUnits);
  const difference=account.closingStatementUnits-projected;
  return {history,projected,difference,exceptions,matched:exceptions.length===0&&difference===0n,scope:'supplier-transfers-only' as const};
}

export type FinancialAccountEvent = {id:string; storeId:string; accountId:string; currency:Currency; date:string; signedAmount:string; operationId:string; journalEntryId:string; provenanceValid:boolean; sourceType?:string;sourceId?:string;reference?:string;reversalOf?:string|null};
export type FinancialStatementLine = {lineId:string; movementId:string; date:string; signedAmount:string};
/** Independent documented statement rows must match exact persisted movement IDs. Zero difference alone is not proof. */
export function reconcileFinancialAccount(account:{id:string;storeId:string;currency:Currency;openingAmount:string;from:string;to:string}, events:readonly FinancialAccountEvent[], statement:{openingAmount:string;closingAmount:string;lines:readonly FinancialStatementLine[]}) {
  const {id,storeId,currency,from,to}=account;
  if(!id||!storeId||!['IQD','USD'].includes(currency)||!isCanonicalBusinessDate(from)||!isCanonicalBusinessDate(to)||from>to)throw Error('BANK_CONFIGURATION');
  const signed=(value:string)=>{const negative=value.startsWith('-');const raw=negative?value.slice(1):value;const amount=parseUnits(currency==='IQD'?raw.replace(/\.0{1,2}$/,''):raw,currency);return negative?-amount:amount};
  const exceptions:string[]=[];
  let opening=signed(account.openingAmount);const scoped=new Map<string,FinancialAccountEvent>(),seen=new Set<string>();
  for(const e of events){
    if(!e.id||seen.has(e.id)||e.storeId!==storeId||e.accountId!==id||e.currency!==currency||!isCanonicalBusinessDate(e.date)||!e.operationId||!e.journalEntryId)throw Error('BANK_EVENT_SCOPE');
    seen.add(e.id);signed(e.signedAmount);
    if(e.date<from){opening+=signed(e.signedAmount);if(!e.provenanceValid)exceptions.push('opening-provenance:'+e.id)}else if(e.date<=to)scoped.set(e.id,e);
  }
  const lineIds=new Set<string>(),matched=new Set<string>();
  for(const line of statement.lines){
    if(!line.lineId.trim()||lineIds.has(line.lineId)||matched.has(line.movementId)||!isCanonicalBusinessDate(line.date)||line.date<from||line.date>to)throw Error('BANK_STATEMENT_SCOPE');
    lineIds.add(line.lineId);matched.add(line.movementId);const event=scoped.get(line.movementId);
    if(!event||event.date!==line.date||signed(event.signedAmount)!==signed(line.signedAmount))exceptions.push('statement:'+line.lineId);
  }
  for(const e of scoped.values()){if(!matched.has(e.id))exceptions.push('missing:'+e.id);if(!e.provenanceValid)exceptions.push('provenance:'+e.id)}
  const projected=Array.from(scoped.values()).reduce((n,e)=>n+signed(e.signedAmount),opening);
  const openingDifference=signed(statement.openingAmount)-opening,difference=signed(statement.closingAmount)-projected;
  const display=(n:bigint)=>currency==='IQD'?String(n):`${n<0n?'-':''}${(n<0n?-n:n)/100n}.${String((n<0n?-n:n)%100n).padStart(2,'0')}`;
  return {opening:display(opening),projected:display(projected),openingDifference:display(openingDifference),difference:display(difference),exceptions,matched:!exceptions.length&&openingDifference===0n&&difference===0n,scope:'internal-financial-account' as const,movementCount:scoped.size};
}
