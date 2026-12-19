import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { desc } from "drizzle-orm";
import superjson from "superjson";
import { subscriptionPlans, subscriptionPlanRevisions } from "../drizzle/schema";
import { readSubscriptionPlanCatalog, readSubscriptionPlanRevisions } from "../server/subscriptionPlanReads";
const ROOT = "/home/ubuntu/xm-renewal-lab-20261209/continuation";
const SOCKET = `${ROOT}/mysql/m.sock`;
const DATABASE = "xm_plans_lab";
const ready = await fs.readFile(`${ROOT}/mysql/READY`, "utf8");
if (!ready.includes(SOCKET) || !ready.includes("skip_networking=1")) throw new Error("private lab socket not approved");
const config = { socketPath: SOCKET, user: "root", connectionLimit: 3 };
const bootstrap = await mysql.createConnection(config);
const [settings]: any = await bootstrap.query("SELECT @@skip_networking AS network_off, @@log_bin AS binlog");
if (!settings[0].network_off || settings[0].binlog) throw new Error("unsafe lab instance");
await bootstrap.query(`CREATE DATABASE IF NOT EXISTS ${DATABASE}`); await bootstrap.end();
const pool = mysql.createPool({ ...config, database: DATABASE });
await pool.query(`CREATE TABLE IF NOT EXISTS subscription_plans (
 id varchar(64) PRIMARY KEY, plan_key varchar(50) NOT NULL UNIQUE, name varchar(100) NOT NULL, status varchar(20) NOT NULL,
 annual_amount_iqd int NOT NULL, max_users int NOT NULL, max_products int NOT NULL, max_monthly_sales int NOT NULL, storage_quota_mb int NOT NULL,
 effective_from timestamp NOT NULL, effective_until timestamp NULL, approved_by varchar(64) NULL, approved_at timestamp NULL,
 created_by varchar(64) NOT NULL, created_at timestamp NOT NULL, updated_at timestamp NOT NULL,
 INDEX subscription_plans_status_window_idx(status,effective_from,effective_until))`);
await pool.query(`CREATE TABLE IF NOT EXISTS subscription_plan_revisions (
 id varchar(64) PRIMARY KEY, plan_id varchar(64) NOT NULL, action varchar(20) NOT NULL, snapshot text NOT NULL, reason text NULL,
 changed_by varchar(64) NOT NULL, processed_by varchar(64) NULL, processed_at timestamp NULL, created_at timestamp NOT NULL,
 INDEX subscription_plan_revisions_plan_idx(plan_id,created_at))`);
let queryCount = 0; const queries: string[] = [];
const db = drizzle(pool, { logger: { logQuery(query) { queryCount++; if (!queries.includes(query)) queries.push(query); } } });
const baselineSource = await fs.readFile(`${ROOT}/../source/server/superAdminRouter.ts`, "utf8");
const baselineSnippet = baselineSource.slice(baselineSource.indexOf("  listSubscriptionPlans:"), baselineSource.indexOf("  proposeSubscriptionPlanUpdate:"));
if (!baselineSnippet.includes("const revisions = await db.select().from(subscriptionPlanRevisions).orderBy(desc(subscriptionPlanRevisions.createdAt))")) throw new Error("baseline mismatch");
async function before() { // Exact two sequential baseline reads, preserved sibling source.
 const plans = await db.select().from(subscriptionPlans).orderBy(desc(subscriptionPlans.updatedAt));
 const revisions = await db.select().from(subscriptionPlanRevisions).orderBy(desc(subscriptionPlanRevisions.createdAt));
 return { plans, revisions };
}
async function after() {
 let firstUsefulMs = 0; const start = performance.now();
 const catalog = readSubscriptionPlanCatalog(db); const awaiting = readSubscriptionPlanRevisions(db, { page: 1, pageSize: 20 }, true);
 const history = readSubscriptionPlanRevisions(db, { page: 1, pageSize: 20 }, false);
 await Promise.race([catalog, awaiting]); firstUsefulMs = performance.now() - start;
 return { payload: { catalog: await catalog, awaiting: await awaiting, history: await history }, firstUsefulMs };
}
const summaries: any[] = []; const raw: any[] = [];
try {
 for (const size of [10,100]) {
  // This schema is owned only by this reproducible synthetic harness; originals are untouched.
  await pool.query("DELETE FROM subscription_plan_revisions"); await pool.query("DELETE FROM subscription_plans");
  const date = "2026-01-01 00:00:00";
  for (let i=0;i<size;i++) await pool.execute("INSERT INTO subscription_plans VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [`plan-${i}`,`synthetic-${i}`,`خطة تركيبية ${i}`,i===1?"retired":"approved",100000,3,400,900,1024,date,null,"synthetic-admin",date,"synthetic-seed",date,date]);
  const rows = [];
  for(let i=0;i<size*25;i++) rows.push([`revision-${String(i).padStart(6,"0")}`,`plan-${i%size}`,i%5===0?"proposed":i%5===1?"proposed":"approved",JSON.stringify({ name:`اقتراح تركيبي ${i}`,annualAmountIQD:150000,maxUsers:7,maxProducts:700,maxMonthlySales:1900,storageQuotaMB:4096 }),`سبب تركيبي ${i}`,"synthetic-proposer",i%5===1?"synthetic-decider":null,i%5===1?date:null,date]);
  await pool.query("INSERT INTO subscription_plan_revisions VALUES ?",[rows]);
  for(let warm=0;warm<3;warm++){await before();await after();}
  for(let sample=0;sample<40;sample++) {
   queryCount=0; let start=performance.now(); const b=await before(); const beforeMs=performance.now()-start;
   const bSample={ size, sample, mode:"before", latencyMs:beforeMs, firstUsefulMs:beforeMs, queryCount, superjsonBytes:Buffer.byteLength(JSON.stringify(superjson.serialize(b))) };raw.push(bSample);
   queryCount=0; start=performance.now(); const a=await after(); raw.push({ size, sample, mode:"after", latencyMs:performance.now()-start, firstUsefulMs:a.firstUsefulMs, queryCount, superjsonBytes:Buffer.byteLength(JSON.stringify(superjson.serialize(a.payload))) });
  }
  // Read every page through actual DB functions; awaiting excludes processed proposals.
  for(const awaiting of [true,false]) {
   const ids: string[]=[]; let page=1; let result;
   do { result=await readSubscriptionPlanRevisions(db,{page:page++,pageSize:20},awaiting);ids.push(...result.items.map(i=>i.id));if(page>1000)throw new Error("page overflow"); } while(result.hasMore);
   const expected=rows.filter(r=>awaiting ? r[2]==="proposed"&&r[7]===null : !(r[2]==="proposed"&&r[7]===null)).map(r=>r[0] as string).sort().reverse();
   if(JSON.stringify(ids)!==JSON.stringify(expected))throw new Error("last-row/separation mismatch");
   summaries.push({ size, acceptance:awaiting?"awaiting":"history", count:ids.length, pages:page-1, lastId:ids.at(-1), noDuplicates:new Set(ids).size===ids.length });
  }
  for(const mode of ["before","after"]) {
   const samples=raw.filter(x=>x.size===size&&x.mode===mode);
   const p95=(key:string)=>samples.map(x=>x[key]).sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
   summaries.push({ size, mode, serialSamples:samples.length, p95LatencyMs:p95("latencyMs"), p95FirstUsefulReadMs:p95("firstUsefulMs"), queryCounts:[...new Set(samples.map(x=>x.queryCount))], superjsonBytes:samples[0].superjsonBytes });
  }
 }
 await fs.writeFile(`${ROOT}/evidence/plans/db-measurements.json`,JSON.stringify({ scope:"Node/drizzle reads over private MySQL socket; same fixture per before/after pair; 3 warmups + 40 serial pairs. No HTTP, browser, network transit or render timing. No search UI. Size means plans, not stores. Store/subscription/ticket fixtures belong to other sections.", schema:DATABASE,socket:SOCKET,baselineSha256:createHash("sha256").update(baselineSnippet).digest("hex"),baselineSnippet,queries,summaries,raw },null,2)+"\n");
 console.log(JSON.stringify(summaries,null,2));
} finally { await pool.end(); }
