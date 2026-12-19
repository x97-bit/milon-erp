import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { build } from 'esbuild';
import mysql from 'mysql2/promise';
import { drizzle } from 'drizzle-orm/mysql2';
import { eq, desc, sql } from 'drizzle-orm';
import * as schema from '../drizzle/schema';
import { createSuperAdminAgentsRead } from '../server/superAdminAgentsRead';
const S=resolve(import.meta.dirname,'..'), R=resolve(S,'..'), E=resolve(R,'evidence/agents');
const socketPath=resolve(R,'mysql/m.sock'); assert(readFileSync(resolve(R,'mysql/READY'),'utf8').includes(socketPath));
const require=createRequire(resolve(S,'package.json'));
const {generateMySQLDrizzleJson:snapshot,generateMySQLMigration:generate}=require('drizzle-kit/api');
const connection=await mysql.createConnection({socketPath,user:'root',timezone:'Z'});
const [[identity]]:any=await connection.query('select @@socket socket,@@datadir datadir,@@skip_networking networking,version() version');
assert.equal(identity.socket,socketPath);assert.equal(realpathSync(identity.datadir),realpathSync(resolve(R,'mysql/data')));assert.equal(identity.networking,1);
await connection.query('CREATE DATABASE IF NOT EXISTS xm_agents_lab');await connection.changeUser({user:'root',database:'xm_agents_lab'});
const [existing]:any=await connection.query('show tables');
if(!existing.length){
 const selected={agents:schema.agents,agentCommissions:schema.agentCommissions,stores:schema.stores,subscriptions:schema.subscriptions,renewalRequests:schema.renewalRequests};
 for(const statement of await generate(await snapshot({}),await snapshot(selected))) {assert(/^(CREATE TABLE|ALTER TABLE|CREATE (UNIQUE )?INDEX)\s/i.test(statement.trim())); await connection.query(statement);}
}
const als=new AsyncLocalStorage<{queries:number,sql:any[]}>();
const logger={logQuery(query:string,params:unknown[]){const store=als.getStore();if(store){store.queries++;store.sql.push({query,params});}}};
const db=drizzle(connection,{schema,logger,mode:"default"});
const baseline=readFileSync(resolve(R,'../source/server/superAdminRouter.ts'),'utf8');
const list=baseline.slice(baseline.indexOf('  listAgents:'),baseline.indexOf('  agentStats:'));
const stats=baseline.slice(baseline.indexOf('  agentStats:'),baseline.indexOf('  createAgent:'));
const details=baseline.slice(baseline.indexOf('  agentDetails:'),baseline.indexOf('  settleCommission:'));
const contents=`import {z} from 'zod'; import {eq,desc,sql} from 'drizzle-orm'; import {agents,agentCommissions} from '${resolve(S,'drizzle/schema.ts')}';export function baselineReads(db){const superAdminProcedure={query:f=>f,input:()=>({query:f=>(agentId)=>f({input:{agentId}})})};return {${list}${stats}${details}}}`;
await build({stdin:{contents,resolveDir:S,loader:'ts'},bundle:true,packages:'external',format:'esm',platform:'node',outfile:resolve(E,'baseline-read.mjs')});
const before=(await import(resolve(E,'baseline-read.mjs'))).baselineReads(db);
const after=createSuperAdminAgentsRead(db,()=>true,()=>new Date('2026-12-09T20:00:00Z'));
const now=new Date('2026-12-01T00:00:00Z'); const id=(i:number)=>String(i).padStart(3,'0');
const [[seeded]]:any=await connection.query('select count(*) count from agents');
const records:any[]=[];
async function seed(from:number,to:number){
 for(let i=from;i<=to;i++){
  await db.insert(schema.agents).values({id:'agent-'+id(i),name:'وكيل مختبر '+id(i),username:'lab_agent_'+id(i),password:'synthetic-not-a-login',phone:'NOT-A-REAL-PHONE',isActive:true,totalEarnings:i===to?'0':'2000',pendingBalance:i===to?'0':'8000',createdAt:now,updatedAt:now});
  await db.insert(schema.stores).values({id:'store-'+id(i),name:'متجر مختبر '+id(i),slug:'lab-store-'+id(i),ownerOpenId:'synthetic-owner-'+id(i),createdAt:now});
  await db.insert(schema.subscriptions).values({id:'subscription-'+id(i),storeId:'store-'+id(i),plan:'basic',status:'expired',startDate:new Date('2025-01-01'),endDate:new Date('2026-01-01'),createdAt:now,updatedAt:now});
  if(i!==to) for(let j=0;j<3;j++) await db.insert(schema.agentCommissions).values({id:'commission-'+id(i)+'-'+j,agentId:'agent-'+id(i),storeId:'store-'+id(i),subscriptionId:'subscription-'+id(i),saleAmount:'10000',commissionAmount:'2000',ownerAmount:'8000',status:'pending',type:'renewal',createdAt:now});
 }
}
async function measure(name:string,fn:()=>Promise<any>){
 const store={queries:0,sql:[]};const start=performance.now();const result=await als.run(store,fn);const ms=performance.now()-start;
 return {name,ms,queries:store.queries,bytes:Buffer.byteLength(JSON.stringify(result)),result,sql:store.sql};
}
for(const size of [10,100]){
 if(Number(seeded.count)===0) await seed(size===10?1:11,size);
 else if(Number(seeded.count)!==100) throw Error('Unexpected existing lab fixture; do not alter it');
 if(Number(seeded.count)>0&&size===10)continue;
 for(const [version,reads] of [['before',before],['after',after]] as const){
  const samples:any[]=[];
  for(let sample=0;sample<21;sample++){
   const start=performance.now();const listResult=await measure('listAgents',()=>reads.listAgents());const firstUsefulReadMs=performance.now()-start;
   const statsResult=await measure('agentStats',()=>reads.agentStats());
   const detailResult=await measure('agentDetails',()=>reads.agentDetails('agent-001'));
   const searchStart=performance.now();const last=listResult.result.filter((row:any)=>row.username.includes('lab_agent_'+id(size)));const searchMs=performance.now()-searchStart;assert.equal(last.length,1);assert(!('password' in last[0]));
   samples.push({sample,firstUsefulReadMs,searchMs,reads:[listResult,statsResult,detailResult].map(({result,...item})=>item)});
   if(sample===0)writeFileSync(resolve(E,`fixture-${size}-${version}.json`),JSON.stringify({list:listResult.result,stats:statsResult.result,details:detailResult.result},null,2));
  }
  const p95=(numbers:number[])=>numbers.slice().sort((a,b)=>a-b)[Math.ceil(numbers.length*.95)-1];
  const record={version,size,samples,p95FirstUsefulReadMs:p95(samples.map(s=>s.firstUsefulReadMs)),p95LocalSearchMs:p95(samples.map(s=>s.searchMs))};records.push(record);console.log(JSON.stringify({version,size,queries:samples[0].reads.map((r:any)=>r.queries),p95FirstUsefulReadMs:record.p95FirstUsefulReadMs}));
 }
}
// Actual SQL validity checks: one current relation per store; frozen and ambiguous removed.
const [[requestCount]]:any=await connection.query('select count(*) count from renewal_requests');
if(!requestCount.count){
 for(let i=1;i<=25;i++){
  if(i>1) await db.insert(schema.agentCommissions).values({id:'assignment-'+id(i),agentId:'agent-001',storeId:'store-'+id(i),subscriptionId:'subscription-'+id(i),saleAmount:'10000',commissionAmount:'2000',ownerAmount:'8000',status:'pending',type:'renewal',createdAt:now});
  // Agent 001 would be ambiguous with original relation; first clear scenario by use an independent latest subscription.
  if(i>1){await db.insert(schema.subscriptions).values({id:'assigned-sub-'+id(i),storeId:'store-'+id(i),plan:'basic',status:'expired',startDate:new Date('2025-02-01'),endDate:new Date('2026-02-01'),createdAt:new Date('2026-12-02'),updatedAt:now});await db.insert(schema.agentCommissions).values({id:'trusted-assignment-'+id(i),agentId:'agent-001',storeId:'store-'+id(i),subscriptionId:'assigned-sub-'+id(i),saleAmount:'10000',commissionAmount:'2000',ownerAmount:'8000',status:'pending',type:'renewal',createdAt:now});}
  await db.insert(schema.renewalRequests).values({id:'request-'+id(i),reference:'LAB-REQ-'+id(i),storeId:'store-'+id(i),ownerActorId:'synthetic-owner-'+id(i),kind:'renewal',status:i===25?'needs_owner':'received',openSlot:1,assigneeAgentId:'agent-001',originSubscriptionId:i>1?'assigned-sub-'+id(i):'subscription-001',originFingerprint:'synthetic-fingerprint',lastAction:'received',createdAt:new Date(now.getTime()+i*1000),updatedAt:now});
 }
}
const first=await measure('assignedRequests-first',()=>after.assignedRequests({agentId:'agent-001',offset:0,limit:20}));
const last=await measure('assignedRequests-last',()=>after.assignedRequests({agentId:'agent-001',offset:20,limit:20}));assert.equal(first.result.total,25);assert.equal(last.result.items.length,5);assert.equal(last.result.nextOffset,null);
const foreign=await after.assignedRequests({agentId:'agent-099',offset:0,limit:20});assert.equal(foreign.total,0);
// A separate frozen synthetic store is seeded without changing any existing record.
const [[frozenSeed]]:any=await connection.query("select count(*) count from stores where id='store-frozen'");
if(!frozenSeed.count){
 await db.insert(schema.stores).values({id:'store-frozen',name:'Frozen synthetic',slug:'frozen-synthetic',ownerOpenId:'frozen-owner',isActive:false,createdAt:now});
 await db.insert(schema.subscriptions).values({id:'sub-frozen',storeId:'store-frozen',plan:'basic',status:'expired',startDate:new Date('2025-01-01'),endDate:new Date('2026-01-01'),createdAt:now,updatedAt:now});
 await db.insert(schema.agentCommissions).values({id:'comm-frozen',agentId:'agent-001',storeId:'store-frozen',subscriptionId:'sub-frozen',saleAmount:'10000',commissionAmount:'2000',ownerAmount:'8000',status:'pending',type:'renewal',createdAt:now});
 await db.insert(schema.renewalRequests).values({id:'request-frozen',reference:'LAB-REQ-FROZEN',storeId:'store-frozen',ownerActorId:'frozen-owner',kind:'renewal',status:'received',openSlot:1,assigneeAgentId:'agent-001',originSubscriptionId:'sub-frozen',originFingerprint:'synthetic-fingerprint',lastAction:'received',createdAt:now,updatedAt:now});
}
const frozen=await after.assignedRequests({agentId:'agent-001',offset:0,limit:50});assert.equal(frozen.total,25);assert(!frozen.items.some((item:any)=>item.id==='request-frozen'));
writeFileSync(resolve(E,'mysql-measurements.json'),JSON.stringify({identity,schema:'xm_agents_lab',scope:'Serial local Drizzle read functions on same MySQL socket/fixture; JSON response bytes not compressed HTTP wire; local substring search not server/network latency; first useful read = awaited list result not paint. 21 serial samples include first use.',records,assignment:{first,last,foreignTotal:foreign.total,frozenTotal:frozen.total}},null,2));
console.log('PASS real isolated MySQL: distinct store count, last agent, 25 assigned requests, last page, cross-agent and frozen scope');await connection.end();
