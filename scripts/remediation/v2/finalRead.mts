import assert from 'node:assert/strict';
import {participants,projection,activeReason} from './finalParty.mts';
import {v2partyRouter} from '../../../server/v2partyRouter.ts';
export default async function run({rows,ctx,key,date}:any){
  const docs=await rows('SELECT id,party_id partyId,store_id sid,amount FROM xm_v2_party_settlements WHERE reason=? AND reversal_of IS NULL',[activeReason]);
  assert.equal(docs.length,1);const [{id,partyId,sid,amount}]=docs;assert.equal(Number(amount),10000);
  const legs=await rows('SELECT source_type kind,source_id sourceId,amount,payment_id paymentId FROM xm_v2_party_legs WHERE store_id=? AND settlement_id=?',[sid,id]);
  const first=await participants(rows,sid);assert.deepEqual(first.position,[30000,70000]);
  assert.equal(legs.length,2);for(const kind of ['supplier','installment'] as const){const leg=legs.find((r:any)=>r.kind===kind);assert.equal(leg.sourceId,first[kind]);assert.equal(Number(leg.amount),10000);assert.ok(leg.paymentId);}
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[sid]:['party','advances','preturn','freight']});
  const api=v2partyRouter.createCaller(ctx(sid));const position=async()=>{const {totals}=await api.statement({partyId,optedIn:true,role:'all',currency:'IQD'});return [totals[0].claimNet,totals[0].observedEconomicNet];};
  const before=await projection(rows,sid),totals=await position();
  const cancel={settlementId:id,requestId:key(),effectiveDate:date,reason:'عكس التسوية بعد الاستعادة المستقلة',partyId,optedIn:true,approved:true} as const;
  const action=await api.reverseAllocation(cancel);assert.deepEqual(await api.reverseAllocation(cancel),action);
  await assert.rejects(api.reverseAllocation({...cancel,requestId:key()}));
  const end=await participants(rows,sid);assert.deepEqual(end.position,[40000,80000]);assert.deepEqual(await projection(rows,sid),before);
  assert.deepEqual(await position(),totals);
  const inverse=await rows('SELECT id FROM xm_v2_party_settlements WHERE store_id=? AND reversal_of=?',[sid,id]);assert.equal(inverse.length,1);
  return {restored:first.position,reversed:end.position,legs:legs.length,reversalCount:inverse.length,cashJournalSalesUnchanged:true,financial:before,totals,replayMatched:true,newDuplicateRefused:true};
}
