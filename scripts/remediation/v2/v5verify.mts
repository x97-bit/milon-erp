import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {v2partyRouter} from '../../../server/v2partyRouter.ts';
import assert from 'node:assert/strict';
import {readLinks} from './v5party.mts';
import {v2stockRouter} from '../../../server/v2stockRouter.ts';
export default async function run(input:any){
  const party=JSON.parse(process.env.XM_V5_PARTY!);
  const origin=JSON.parse(process.env.XM_V5_STOCK!);
  assert.notEqual(origin.storeA,party.storeA);
  process.env.MILON_UNIFIED_PARTIES='1';
  const verified=await readLinks(input,party.storeA,party.result.refs);
  assert.deepEqual(verified,party.result.restored);
  const statement=await v2partyRouter.createCaller(input.ctx(party.storeA)).statement({partyId:party.result.refs.partyId,optedIn:true,role:'all',fullExport:true});
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[origin.storeA]:['stock']});
  const stock=v2stockRouter.createCaller(input.ctx(origin.storeA));
  for(const row of origin.result){
    const r=await stock.reconcile({identity:row.identity});
    assert.ok(r.verified);assert.equal(r.unposted,0);
    assert.deepEqual(JSON.parse(JSON.stringify(r.reconstructed)),row.reconstructed);
    assert.equal(r.events.length,row.events);
  }
  const list=await stock.list({limit:100});assert.equal(list.writeoffs.length,1);
  const doc=await stock.writeOffDocument({writeOffId:list.writeoffs[0].id});assert.equal(doc.status,'reversed');assert.equal(doc.expenseRecognized,false);
  const print=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./v5prints.py',import.meta.url))],{input:JSON.stringify({list,doc,statement}),env:{PATH:process.env.PATH!,HOME:process.env.HOME!,TMPDIR:'/dev/shm',LANG:'C.UTF-8'},timeout:45000}).toString());
  assert.equal(print.csvRows,verified.fullExportRows);
  const [ownership]=await input.rows(`SELECT COUNT(*) n, SUM(d.id IS NULL OR NOT(m.customer_profile_id <=> d.customer_profile_id)) invalid
    FROM external_maintenance m LEFT JOIN debts d ON d.id=m.linked_debt_id AND m.store_id=d.store_id WHERE m.linked_debt_id IS NOT NULL`);
  assert.ok(ownership.n>0);assert.equal(Number(ownership.invalid),0);
  return {verified,print,stock:origin.result.length,links:Number(ownership.n),orphans:Number(ownership.invalid)};
}
