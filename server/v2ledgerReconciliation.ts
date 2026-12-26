import { operationFingerprint } from './operationReceipt';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { reconcileSavedSource } from './v6EReconcile';

export function compareLedgerSource(source:any,projected:any[],entry:any,posted:any[],reversed:boolean){
 const normalize=(ls:any[])=>ls.map(l=>JSON.stringify([l.accountId,l.currency,String(l.debitMinor),String(l.creditMinor),l.sourceRowRef])).sort();
 return !entry?'MISSING':reversed?'REVERSED_REVIEW':entry.sourceType!==source.type||entry.sourceId!==source.id||entry.effectiveDate!==source.date?'SOURCE_IDENTITY_OR_DATE_DIFFERENCE':entry.sourceFingerprint!==operationFingerprint(source)?'SOURCE_CHANGED':JSON.stringify(normalize(projected))===JSON.stringify(normalize(posted))?'MATCH':'DIFFERENCE';
}
/** Saved mapping bytes identify each event independently of today's projector.
 * Account totals alone cannot detect swapped compound-operation event labels. */
export function reconcileLedgerSavedSource(source:any,entry:any,posted:any[]){
 const result=reconcileSavedSource(source,entry,posted);
 if(result.status!=='MATCH')return result;
 const mappings=new Map<string,any>();
 const key=(eventKey:string,currency:string,row:string)=>JSON.stringify([eventKey,currency,row]);
 const tagged=(eventKey:string,l:any)=>JSON.stringify([eventKey,l.currency,l.sourceRowRef,l.accountId,String(l.debitMinor),String(l.creditMinor)]);
 const actual=posted.map(l=>{const m=JSON.parse(l.mappingSnapshot);mappings.set(key(m.eventKey,l.currency,l.sourceRowRef),m);return tagged(m.eventKey,l);}).sort();
 const expected:string[]=[];
 for(const leg of source.legs){
  const m=mappings.get(key(leg.eventKey,leg.currency,leg.sourceRowRef));
  expected.push(tagged(leg.eventKey,{...leg,accountId:m.debitAccountId,debitMinor:leg.amountMinor,creditMinor:'0'}),tagged(leg.eventKey,{...leg,accountId:m.creditAccountId,debitMinor:'0',creditMinor:leg.amountMinor}));
 }
 return JSON.stringify(expected.sort())===JSON.stringify(actual)?result:{...result,status:'SOURCE_EVENT_LINE_DIFFERENCE'};
}
/** A balanced but altered original is not sufficient authority for a reversal.
 * Opening/adjustment documents have explicit lines instead of projected legs. */
export function verifySavedLedgerOriginal(entry:any,lines:any[]):string{
 if(!entry?.id||!entry.storeId||entry.kind==='reversal'||entry.reversalOf||!entry.sourceType||!entry.sourceId||!isCanonicalBusinessDate(entry.effectiveDate))return 'ORIGINAL_IDENTITY_INVALID';
 let source:any;
 try{source=JSON.parse(entry.sourceSnapshot);if(!source||typeof source!=='object'||Array.isArray(source)||entry.sourceFingerprint!==operationFingerprint(source))return 'ORIGINAL_SNAPSHOT_INVALID';}catch{return 'ORIGINAL_SNAPSHOT_INVALID';}
 if(lines.some(l=>l?.reversesLineId))return 'ORIGINAL_LINE_INVALID';
 if(Array.isArray(source.legs))return entry.kind===source.kind?reconcileLedgerSavedSource(source,entry,lines).status:'ORIGINAL_IDENTITY_INVALID';
 if(!['opening','adjustment'].includes(entry.sourceType)||!source.basisRef||!Array.isArray(source.lines)||source.lines.length<2||source.lines.length>200||lines.length!==source.lines.length)return 'ORIGINAL_DOCUMENT_INVALID';
 if(source.lines.some((l:any)=>!l||typeof l!=='object'||!l.accountId||!l.sourceRowRef||!['IQD','USD'].includes(l.currency)||!/^\d{1,30}$/.test(String(l.debitMinor))||!/^\d{1,30}$/.test(String(l.creditMinor))))return 'ORIGINAL_DOCUMENT_INVALID';
 const normalize=(ls:any[])=>ls.map(l=>JSON.stringify([l.accountId,l.currency,String(l.debitMinor),String(l.creditMinor),l.sourceRowRef])).sort();
 const ids=new Set<string>();const totals=new Map<string,{debit:bigint;credit:bigint}>();
 for(const l of lines){
  if(!l?.id||ids.has(l.id)||l.entryId!==entry.id||l.storeId!==entry.storeId||!l.accountId||!l.sourceRowRef||!['IQD','USD'].includes(l.currency)||!/^\d{1,30}$/.test(String(l.debitMinor))||!/^\d{1,30}$/.test(String(l.creditMinor)))return 'ORIGINAL_LINE_INVALID';
  ids.add(l.id);const d=BigInt(l.debitMinor),c=BigInt(l.creditMinor);if((d>0n)===(c>0n))return 'ORIGINAL_LINE_INVALID';
  const t=totals.get(l.currency)??{debit:0n,credit:0n};t.debit+=d;t.credit+=c;totals.set(l.currency,t);
  let m:any;try{m=JSON.parse(l.mappingSnapshot);}catch{return 'ORIGINAL_MAPPING_INVALID';}
  if(!m||m.basisRef!==source.basisRef||m.approvalRef!==entry.approvalRef)return 'ORIGINAL_MAPPING_INVALID';
 }
 if([...totals.values()].some(t=>t.debit!==t.credit))return 'ORIGINAL_UNBALANCED';
 return JSON.stringify(normalize(source.lines))===JSON.stringify(normalize(lines))?'MATCH':'ORIGINAL_LINE_DIFFERENCE';
}
/** Exact inverse lines alone do not authenticate a persisted reversal document. */
export function verifySavedLedgerReversal(reversal:any,original:any):string{
 if(!reversal||reversal.kind!=='reversal'||!original||reversal.reversalOf!==original.id||reversal.storeId!==original.storeId)return 'REVERSAL_IDENTITY_INVALID';
 try{
  const source=JSON.parse(reversal.sourceSnapshot),basis=JSON.parse(original.sourceSnapshot);
  if(!source||typeof source!=='object'||Array.isArray(source)||reversal.sourceFingerprint!==operationFingerprint(source))return 'REVERSAL_SNAPSHOT_INVALID';
  if(reversal.sourceType==='reversal'){
   if(reversal.sourceId!==original.id||source.originalId!==original.id||!source.reason?.trim()||operationFingerprint(source.sourceSnapshot)!==operationFingerprint(basis))return 'REVERSAL_SOURCE_DIFFERENCE';
  }else{
   if(source.type!==reversal.sourceType||source.id!==reversal.sourceId||source.date!==reversal.effectiveDate||source.reversal?.entryId!==original.id||!Array.isArray(source.reversal.lines)||source.evidence?.originalEntryId!==original.id||source.evidence.originalSourceType!==original.sourceType||source.evidence.originalSourceId!==original.sourceId||!source.evidence.reason?.trim()||operationFingerprint(source.evidence.originalSnapshot)!==operationFingerprint(basis))return 'REVERSAL_SOURCE_DIFFERENCE';
  }
  return 'MATCH';
 }catch{return 'REVERSAL_SNAPSHOT_INVALID';}
}
/** Gross debit and credit differences must not disappear through netting. */
export function reconcileLedgerMovements(expected:any[],actual:any[]){
 const totals=new Map<string,{accountId:string;currency:string;sourceDebit:bigint;sourceCredit:bigint;ledgerDebit:bigint;ledgerCredit:bigint}>();
 const sum=(rows:any[],side:'source'|'ledger')=>{for(const l of rows){const key=JSON.stringify([l.accountId,l.currency]);const t=totals.get(key)??{accountId:l.accountId,currency:l.currency,sourceDebit:0n,sourceCredit:0n,ledgerDebit:0n,ledgerCredit:0n};t[side==='source'?'sourceDebit':'ledgerDebit']+=BigInt(l.debitMinor);t[side==='source'?'sourceCredit':'ledgerCredit']+=BigInt(l.creditMinor);totals.set(key,t);}};
 sum(expected,'source');sum(actual,'ledger');
 return [...totals.values()].sort((a,b)=>a.accountId.localeCompare(b.accountId)||a.currency.localeCompare(b.currency)).map(t=>({accountId:t.accountId,currency:t.currency,sourceDebitMinor:String(t.sourceDebit),sourceCreditMinor:String(t.sourceCredit),ledgerDebitMinor:String(t.ledgerDebit),ledgerCreditMinor:String(t.ledgerCredit),sourceMinor:String(t.sourceDebit-t.sourceCredit),ledgerMinor:String(t.ledgerDebit-t.ledgerCredit),differenceMinor:String(t.ledgerDebit-t.ledgerCredit-t.sourceDebit+t.sourceCredit),debitDifferenceMinor:String(t.ledgerDebit-t.sourceDebit),creditDifferenceMinor:String(t.ledgerCredit-t.sourceCredit)}));
}
