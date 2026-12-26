import { coverageForSources } from './v5ledgerCoverage';
import { isCanonicalBusinessDate } from '../shared/businessDate';
/** Checks persisted entries independently of the mapping projector that created them. */
export function auditShadowEntries(entries:any[],lines:any[]){
 const count=(values:string[])=>{const result=new Map<string,number>();for(const key of values)result.set(key,(result.get(key)??0)+1);return result;};
 const entryIds=count(entries.map(e=>e.id)),lineIds=count(lines.map(l=>l.id));
 const sourceKey=(e:any)=>JSON.stringify([e.storeId,e.sourceType,e.sourceId]),reversalKey=(e:any)=>JSON.stringify([e.storeId,e.reversalOf]);
 const sources=count(entries.filter(e=>e.sourceType&&e.sourceId).map(sourceKey)),reversals=count(entries.filter(e=>e.reversalOf).map(reversalKey));
 return entries.map(entry=>{
  const ls=lines.filter(l=>l.entryId===entry.id),seen=new Set<string>(),totals=new Map<string,{debit:bigint;credit:bigint}>();let valid=ls.length>=2;
  if(entryIds.get(entry.id)!==1||entry.sourceType&&entry.sourceId&&sources.get(sourceKey(entry))!==1||entry.reversalOf&&reversals.get(reversalKey(entry))!==1)valid=false;
  for(const l of ls){
   if(!l.id||seen.has(l.id)||l.storeId!==entry.storeId||!['IQD','USD'].includes(l.currency)||!l.accountId||!l.sourceRowRef||!/^\d{1,30}$/.test(String(l.debitMinor))||!/^\d{1,30}$/.test(String(l.creditMinor))){valid=false;continue;}seen.add(l.id);
   if(lineIds.get(l.id)!==1)valid=false;
   const debit=BigInt(l.debitMinor),credit=BigInt(l.creditMinor);if((debit>0n)===(credit>0n))valid=false;
   const t=totals.get(l.currency)??{debit:0n,credit:0n};t.debit+=debit;t.credit+=credit;totals.set(l.currency,t);
  }
  return {entryId:entry.id,status:valid&&[...totals.values()].every(t=>t.debit===t.credit)?'BALANCED':'INVALID_OR_UNBALANCED',totals:[...totals].map(([currency,t])=>({currency,debitMinor:String(t.debit),creditMinor:String(t.credit),differenceMinor:String(t.debit-t.credit)}))};
 });
}
export function compareShadowReversal(reversal:any,original:any,oldLines:any[],newLines:any[]){
 if(!original||original.kind==='reversal'||original.reversalOf||!original.id||!original.storeId||!reversal?.id||reversal.id===original.id||reversal.reversalOf!==original.id||reversal.storeId!==original.storeId||!isCanonicalBusinessDate(reversal.effectiveDate)||!isCanonicalBusinessDate(original.effectiveDate)||reversal.effectiveDate<original.effectiveDate)return 'REVERSAL_REFERENCE_OR_DATE_DIFFERENCE';
 if(oldLines.length<2||newLines.length!==oldLines.length)return 'REVERSAL_LINE_DIFFERENCE';
 if(auditShadowEntries([original],oldLines)[0].status!=='BALANCED'||oldLines.some(l=>l.entryId!==original.id)||new Set(newLines.map(l=>l.id)).size!==newLines.length)return 'REVERSAL_LINE_DIFFERENCE';
 if(auditShadowEntries([reversal],newLines)[0].status!=='BALANCED'||oldLines.some(l=>l.reversesLineId)||newLines.some(l=>oldLines.some(old=>old.id===l.id)))return 'REVERSAL_LINE_DIFFERENCE';
 const seen=new Set<string>();
 for(const old of oldLines){
  if(seen.has(old.id))return 'REVERSAL_LINE_DIFFERENCE';seen.add(old.id);
  const [line,...extra]=newLines.filter(l=>l.reversesLineId===old.id);
  if(!line||extra.length||line.id===old.id||line.entryId!==reversal.id||line.storeId!==old.storeId||line.accountId!==old.accountId||line.currency!==old.currency||String(line.debitMinor)!==String(old.creditMinor)||String(line.creditMinor)!==String(old.debitMinor)||line.sourceRowRef!==old.sourceRowRef||line.mappingSnapshot!==old.mappingSnapshot)return 'REVERSAL_LINE_DIFFERENCE';
 }
 return 'MATCH';
}
export function reconciliationCoverage(types:readonly string[],allTypes:readonly string[],checks:any[],balances:any[],entryChecks:any[]){
 const coverage=coverageForSources(types),coverageComplete=allTypes.every(t=>types.includes(t));
 const policyChecks=checks.filter(c=>c.status==='POLICY_HOLD'),ordinary=checks.filter(c=>c.status!=='POLICY_HOLD');
 const clean=ordinary.every(c=>c.status==='MATCH')&&balances.every(b=>b.differenceMinor==='0'&&b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')&&entryChecks.every(c=>c.status==='BALANCED');
 const independentlyClean=ordinary.every(c=>(c.verificationStatus??c.status)==='MATCH')&&balances.every(b=>b.differenceMinor==='0'&&b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')&&entryChecks.every(c=>c.status==='BALANCED');
 return {...coverage,coverageComplete,businessCoverageComplete:false,supportedPolicyStatus:independentlyClean?'MATCH':'REVIEW',overallCoverageStatus:coverageComplete?'COMPLETE_MATRIX':'INCOMPLETE',status:!clean?'REVIEW':policyChecks.length?'POLICY_HOLD':ordinary.length?'MATCH':'INCOMPLETE',policyHoldChecks:policyChecks,notCertification:true};
}
