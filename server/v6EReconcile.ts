import { operationFingerprint } from './operationReceipt';
import { isCanonicalBusinessDate } from '../shared/businessDate';
/** Independent from today's projector/mappings: approved mapping snapshots
 * determine account identity, while source legs determine every gross amount. */
export function reconcileSavedSource(source:any,entry:any,posted:any[]){
 const result=(status:string,expected:any[]=[])=>({status,expected});
 if(!entry)return result('MISSING');
 if(!source||!Array.isArray(source.legs)||!Array.isArray(posted)||!source.type||!source.id||!isCanonicalBusinessDate(source.date))return result('SOURCE_DOCUMENT_INVALID');
 if(entry.storeId&&posted.some(l=>!l||l.storeId!==entry.storeId||l.entryId!==entry.id))return result('SOURCE_LINE_SCOPE_DIFFERENCE');
 try{if(entry.sourceFingerprint!==operationFingerprint(source))return result('SOURCE_CHANGED');}catch{return result('SOURCE_DOCUMENT_INVALID');}
 if(entry.sourceType!==source.type||entry.sourceId!==source.id||entry.effectiveDate!==source.date)return result('SOURCE_IDENTITY_OR_DATE_DIFFERENCE');
 if(source.reversal)return result('REVERSAL_REQUIRES_ORIGINAL_LINES');
 if(!source.legs.length||source.legs.length>100||posted.length>200)return result('SOURCE_LEG_INVALID');
 const mappings=new Map<string,any>(),ids=new Set<string>();
 for(const line of posted){
  if(!line||!line.id||ids.has(line.id)||!line.accountId||!line.sourceRowRef||!['IQD','USD'].includes(line.currency)||!/^\d{1,30}$/.test(String(line.debitMinor))||!/^\d{1,30}$/.test(String(line.creditMinor))||(BigInt(line.debitMinor)>0n)===(BigInt(line.creditMinor)>0n))return result('SOURCE_LINE_INVALID');
  ids.add(line.id);
  let m:any;try{m=JSON.parse(line.mappingSnapshot);}catch{return result('MAPPING_SNAPSHOT_INVALID');}
  if(!m||typeof m!=='object'||Array.isArray(m)||!m.eventKey||m.currency!==line.currency||!m.approvalRef||!m.debitAccountId||!m.creditAccountId||m.debitAccountId===m.creditAccountId)return result('MAPPING_SNAPSHOT_INVALID');
  const key=JSON.stringify([m.eventKey,m.currency,line.sourceRowRef]),old=mappings.get(key);
  if(old&&operationFingerprint(old)!==operationFingerprint(m))return result('MAPPING_SNAPSHOT_CONFLICT');mappings.set(key,m);
 }
 const expected:any[]=[];
 for(const leg of source.legs){
  if(!leg||!leg.eventKey||!leg.sourceRowRef||!['IQD','USD'].includes(leg.currency)||typeof leg.amountMinor!=='string'||!/^\d{1,30}$/.test(leg.amountMinor)||BigInt(leg.amountMinor)<=0n)return result('SOURCE_LEG_INVALID');
  const m=mappings.get(JSON.stringify([leg.eventKey,leg.currency,leg.sourceRowRef]));if(!m)return result('SOURCE_MAPPING_MISSING');
  if(leg.debitCode&&m.debitCode!==leg.debitCode||leg.creditCode&&m.creditCode!==leg.creditCode)return result('SOURCE_ACCOUNT_IDENTITY_DIFFERENCE');
  expected.push({accountId:m.debitAccountId,currency:leg.currency,debitMinor:leg.amountMinor,creditMinor:'0',sourceRowRef:leg.sourceRowRef},{accountId:m.creditAccountId,currency:leg.currency,debitMinor:'0',creditMinor:leg.amountMinor,sourceRowRef:leg.sourceRowRef});
 }
 const normalized=(ls:any[])=>ls.map(l=>JSON.stringify([l.accountId,l.currency,String(l.debitMinor),String(l.creditMinor),l.sourceRowRef])).sort();
 return result(JSON.stringify(normalized(expected))===JSON.stringify(normalized(posted))?'MATCH':'SOURCE_GROSS_LINE_DIFFERENCE',expected);
}
