import { sql, type SQL } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { UnifiedScope } from '../shared/unified';
import { claims } from './unifiedclaims';
import { partyDocuments } from './v5partyDocuments';
import { sup } from './unifiedsup';
import { courier } from './unifiedcourier';

export type PartyStatementRole = 'all'|'customer'|'supplier'|'delivery'|'technician'|'party';
export function partyStatementScope(storeId:string,partyId:string,links:{role:string;source_key:string}[],can:UnifiedScope['can']):UnifiedScope {
  const scope:UnifiedScope={storeId,partyId,can};
  for(const role of ['customer','supplier','delivery','employee'] as const){
    const owned=links.filter(l=>l.role===role);
    if(owned.length>1||owned.some(l=>!new RegExp(`^${role}:[A-Za-z0-9_-]{1,64}$`).test(l.source_key)))throw new TRPCError({code:'CONFLICT',message:'روابط هوية الطرف غير متصالحة'});
    if(owned.length)scope[role]=owned[0].source_key.slice(role.length+1);
  }
  return scope;
}
const normalize=(branch:SQL)=>sql`SELECT ${sql.join(['eventKey','section','sourceId','ref','eventDate','label','currency','side','due','method','reversalOf'].map(k=>sql`CONVERT(x.${sql.identifier(k)} USING utf8mb4) COLLATE utf8mb4_bin AS ${sql.identifier(k)}`),sql`, `)},CAST(x.amount AS DECIMAL(36,2)) amount,CAST(x.remaining AS DECIMAL(36,2)) remaining,CAST(x.paid AS DECIMAL(36,2)) paid,x.incomplete FROM (${branch}) x`;
/** Each native document/balance occurs once. Settlement legs are evidence, not a second obligation. */
export function partyStatementSQL(scope:UnifiedScope,input:{role:PartyStatementRole;currency?:'IQD'|'USD';offset:number;fullExport?:boolean},technicians:SQL[]=[]){
  const role=input.role,all=role==='all',customer=all||role==='customer',supplier=all||role==='supplier',delivery=all||role==='delivery';
  const branchScope={...scope,can:{...scope.can,debt:scope.can.debt&&(customer||role==='party'),installment:scope.can.installment&&customer,sale:scope.can.sale&&customer,maintenance:scope.can.maintenance&&customer,supplier:scope.can.supplier&&supplier,delivery:scope.can.delivery&&delivery}};
  const branches=[...partyDocuments(branchScope),...claims(branchScope,true),...sup(branchScope),...courier(branchScope)];
  if(role==='customer'){
    const scoped=branches.map(b=>sql`SELECT c.* FROM (${b}) c WHERE c.section<>'debt' OR EXISTS(SELECT 1 FROM debts d WHERE d.store_id=${scope.storeId} AND d.customer_profile_id=${scope.customer??''} AND (d.id=c.sourceId OR d.id=c.ref OR EXISTS(SELECT 1 FROM debt_transactions t WHERE t.debt_id=d.id AND t.id=c.sourceId)))`);
    branches.splice(0,branches.length,...scoped);
  }
  if(role==='party')branches.splice(0,branches.length,...claims({...branchScope,customer:undefined},true).map(b=>sql`SELECT c.* FROM (${b}) c WHERE EXISTS(SELECT 1 FROM debts d WHERE d.store_id=${scope.storeId} AND d.customer_profile_id IS NULL AND (d.id=c.sourceId OR d.id=c.ref OR EXISTS(SELECT 1 FROM debt_transactions t WHERE t.debt_id=d.id AND t.id=c.sourceId)))`));
  if(all||role==='technician')branches.push(...technicians);
  if(all||role==='party'){
    if(scope.can.debt)branches.push(sql`SELECT CONCAT('party-document:',o.id) eventKey,'document' section,d.id sourceId,o.source_reference ref,t.transaction_date eventDate,CONCAT(o.relationship,':',o.reason) label,d.currency currency,d.total_amount amount,NULL remaining,NULL side,NULL due,NULL paid,NULL method,NULL reversalOf,IF(t.id IS NULL,1,0) incomplete FROM xm_party_obligations o INNER JOIN debts d ON d.store_id=o.store_id AND BINARY d.id=BINARY o.debt_id LEFT JOIN debt_transactions t ON BINARY t.debt_id=BINARY d.id AND t.id=(SELECT MIN(first.id) FROM debt_transactions first WHERE BINARY first.debt_id=BINARY d.id) WHERE o.store_id=${scope.storeId} AND o.party_id=${scope.partyId}`);
    branches.push(sql`SELECT CONCAT('v2-advance:',a.id) eventKey,'advance' section,a.id sourceId,a.voucher_id ref,a.effective_date eventDate,CONCAT('advance:',a.direction) label,a.currency currency,a.amount amount,a.remaining remaining,IF(a.direction='in','payable','receivable') side,NULL due,NULL paid,'cash_advance' method,NULL reversalOf,IF(a.currency NOT IN ('IQD','USD') OR a.direction NOT IN ('in','out') OR a.remaining<0 OR a.remaining>a.amount OR v.id IS NULL OR v.party_key<>${`party:${scope.partyId}`} OR v.kind<>'advance' OR v.currency<>a.currency OR v.direction<>a.direction OR v.amount<>a.amount OR v.cash_transaction_id IS NULL OR v.journal_entry_id IS NULL,1,0) incomplete FROM xm_v2_party_advances a LEFT JOIN xm_v2_party_vouchers v ON v.store_id=a.store_id AND v.id=a.voucher_id WHERE a.store_id=${scope.storeId} AND a.party_id=${scope.partyId}`);
    branches.push(sql`SELECT CONCAT('v2-voucher:',v.id) eventKey,'voucher' section,v.id sourceId,v.id ref,v.effective_date eventDate,CONCAT(v.kind,':',v.direction) label,v.currency currency,v.amount amount,NULL remaining,NULL side,NULL due,NULL paid,'cash' method,NULL reversalOf,IF(v.cash_transaction_id IS NULL OR v.journal_entry_id IS NULL,1,0) incomplete FROM xm_v2_party_vouchers v WHERE v.store_id=${scope.storeId} AND BINARY v.party_key=BINARY ${`party:${scope.partyId}`}`);
  }
  // History remains visible after a role is detached, but the router checks every source permission.
  const sources=role==='customer'?['debt','installment']:role==='supplier'?['supplier']:role==='delivery'?['delivery']:role==='technician'?['technician_internal','technician_external']:null;
  const roleLeg=role==='customer'?sql`AND (l.source_type<>'debt' OR EXISTS(SELECT 1 FROM debts d WHERE d.store_id=${scope.storeId} AND d.id=l.source_id AND d.customer_profile_id=${scope.customer??''}))`:role==='party'?sql`AND l.source_type='debt' AND EXISTS(SELECT 1 FROM debts d WHERE d.store_id=${scope.storeId} AND d.id=l.source_id AND d.customer_profile_id IS NULL)`:sql``;
  branches.push(sql`SELECT CONCAT('v2-leg:',l.id) eventKey,'allocation' section,l.source_id sourceId,l.payment_id ref,s.effective_date eventDate,CONCAT(s.kind,':',l.source_type,':',l.side,':',s.reason) label,l.currency currency,l.amount amount,NULL remaining,NULL side,NULL due,l.amount paid,'party_allocation' method,IF(s.reversal_of IS NULL,NULL,CONCAT('v2-settlement:',s.reversal_of)) reversalOf,IF(l.currency<>s.currency OR l.side NOT IN ('receivable','payable') OR NULLIF(l.payment_id,'') IS NULL,1,0) incomplete FROM xm_v2_party_settlements s INNER JOIN xm_v2_party_legs l ON l.store_id=s.store_id AND l.settlement_id=s.id WHERE s.store_id=${scope.storeId} AND s.party_id=${scope.partyId} ${sources?sql`AND l.source_type IN (${sql.join(sources.map(s=>sql`${s}`),sql`, `)})`:sql``} ${roleLeg}`);
  // A reversal refers to a real row in this same statement, not a synthetic key.
  branches.push(sql`SELECT CONCAT('v2-settlement:',s.id) eventKey,'settlement' section,s.id sourceId,s.id ref,s.effective_date eventDate,s.kind label,s.currency currency,s.amount amount,NULL remaining,NULL side,NULL due,NULL paid,'party_allocation' method,IF(s.reversal_of IS NULL,NULL,CONCAT('v2-settlement:',s.reversal_of)) reversalOf,0 incomplete FROM xm_v2_party_settlements s WHERE s.store_id=${scope.storeId} AND s.party_id=${scope.partyId} ${sources||role==='party'?sql`AND EXISTS(SELECT 1 FROM xm_v2_party_legs l WHERE l.store_id=s.store_id AND l.settlement_id=s.id ${sources?sql`AND l.source_type IN (${sql.join(sources.map(s=>sql`${s}`),sql`, `)})`:sql``} ${roleLeg})`:sql``}`);
  const base=sql`WITH raw_events AS (${sql.join(branches.map(normalize),sql` UNION ALL `)}), events AS (SELECT raw_events.*,COUNT(*) OVER(PARTITION BY eventKey) copies FROM raw_events)`;
  const filter=input.currency?sql`currency=${input.currency}`:sql`1=1`;
  const valid=sql`copies=1 AND incomplete=0 AND side IN ('receivable','payable') AND remaining>=0 AND (currency='USD' OR (currency='IQD' AND remaining=FLOOR(remaining)))`;
  return {
    totals:sql`${base} SELECT currency,COUNT(*) count,MAX(IF(incomplete<>0 OR copies<>1 OR currency IS NULL OR currency NOT IN ('IQD','USD') OR (side IS NOT NULL AND NOT (${valid})),1,0)) incomplete,CAST(SUM(IF(${valid} AND section<>'advance' AND side='receivable',remaining,0)) AS CHAR) receivable,CAST(SUM(IF(${valid} AND section<>'advance' AND side='payable',remaining,0)) AS CHAR) payable,CAST(SUM(IF(${valid} AND section='advance' AND side='payable',remaining,0)) AS CHAR) unallocatedIn,CAST(SUM(IF(${valid} AND section='advance' AND side='receivable',remaining,0)) AS CHAR) unallocatedOut FROM events WHERE ${filter} GROUP BY currency`,
    lines:sql`${base} SELECT eventKey,section,sourceId,ref,eventDate,label,currency,CAST(amount AS CHAR) amount,CAST(remaining AS CHAR) remaining,side,CAST(paid AS CHAR) paid,method,reversalOf,incomplete,copies FROM events WHERE ${filter} ORDER BY eventDate DESC,eventKey DESC ${input.fullExport?sql`LIMIT 10001`:sql`LIMIT 51 OFFSET ${input.offset}`}`,
  };
}
