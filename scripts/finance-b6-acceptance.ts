import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { SQL, getTableName } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import * as finance from "../drizzle/platformFinanceSchema";
import { approvePlan, changePlanLifecycle, commitSettlement, exactMoney, guardLegacyPlan, guardLegacySettlement, moneyText, previewSettlement, proposePlan, reviewPlan } from "../server/platformFinance";

const R = "/home/ubuntu/xm-renewal-lab-20261209/continuation";
assert.match(readFileSync(`${R}/mysql/READY`, "utf8"), /xm_b6_lab/);
const pool = mysql.createPool({ socketPath: `${R}/mysql/m.sock`, user: "root", database: "xm_b6_lab", connectionLimit: 4 });
const db = drizzle(pool, { schema, mode: "default" });
const base = [schema.users, schema.agents, schema.agentCommissions, schema.agentNotifications, schema.subscriptionPlans, schema.subscriptionPlanRevisions];
const optional = [finance.platformFinanceAgentState, finance.platformSettlements, finance.platformSettlementAllocations, finance.platformPlanVersions, finance.platformPlanProposals, finance.platformPlanDecisions];
const dialect = new MySqlDialect();
const q = (s: string) => `\`${s}\``;
const ddl: string[] = [];
function createDDL(table: any) {
  const c = getTableConfig(table);
  const columns = c.columns.map(x => {
    let value = `${q(x.name)} ${x.getSQLType()}${x.notNull ? " NOT NULL" : ""}${x.primary ? " PRIMARY KEY" : ""}${x.isUnique ? " UNIQUE" : ""}`;
    if (x.default !== undefined) {
      const d = x.default instanceof SQL ? dialect.sqlToQuery(x.default).sql : typeof x.default === "string" ? `'${x.default.replaceAll("'", "''")}'` : typeof x.default === "boolean" ? Number(x.default) : x.default;
      value += ` DEFAULT ${d}`;
    }
    return value;
  });
  for (const idx of c.indexes) columns.push(`${idx.config.unique ? "UNIQUE " : ""}KEY ${q(idx.config.name)} (${idx.config.columns.map((x: any) => q(x.name)).join(",")})`);
  for (const fk of c.foreignKeys) {
    const r = fk.reference();
    assert.ok(fk.getName().length <= 64, `FK too long: ${fk.getName()}`);
    columns.push(`CONSTRAINT ${q(fk.getName())} FOREIGN KEY (${r.columns.map(x => q(x.name)).join(",")}) REFERENCES ${q(getTableName(r.foreignTable))} (${r.foreignColumns.map(x => q(x.name)).join(",")})`);
  }
  return `CREATE TABLE ${q(c.name)} (${columns.join(",\n")}) ENGINE=InnoDB`;
}
const results: any[] = [];
async function test(name: string, body: () => Promise<any>) { console.log(`RUN ${name}`); const evidence = await body(); results.push({ name, passed: true, evidence }); console.log(`PASS ${name}`); }
async function rejected(work: Promise<unknown>, pattern: RegExp) { await assert.rejects(work, e => pattern.test(String(e))); }
async function counts() {
  const out: Record<string, number> = {};
  for (const table of optional.concat([schema.agentNotifications, schema.subscriptionPlanRevisions])) {
    const [rows]: any = await pool.query(`SELECT COUNT(*) n FROM ${q(getTableName(table))}`); out[getTableName(table)] = rows[0].n;
  }
  return out;
}
async function seedAgent(id: string, amount = "100.00", active = true) {
  await db.insert(schema.agents).values({ id, name: `Synthetic ${id}`, username: id, password: "SYNTHETIC-NOT-A-CREDENTIAL", phone: "", pendingBalance: amount, totalEarnings: "25.00", isActive: active });
  await db.insert(schema.agentCommissions).values({ id: `${id}-line`, agentId: id, storeId: "synthetic-store", saleAmount: "125.00", commissionAmount: "25.00", ownerAmount: amount, currency: "IQD" });
}
async function balance(id: string) { const [r]: any = await pool.query("SELECT pending_balance balance, total_earnings earnings FROM agents WHERE id=?", [id]); return r[0]; }
async function seedPlan(id: string, status = "approved") {
  await db.insert(schema.subscriptionPlans).values({ id, planKey: id, name: `Synthetic ${id}`, status, annualAmountIQD: 75000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 200, approvedAt: new Date("2026-01-01T00:00:00Z"), approvedBy: "synthetic-admin", createdBy: "synthetic-admin" });
}
const draft = { name: "Synthetic revised", annualAmountIQD: 90000, maxUsers: 4, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 200 };
async function proposal(planId: string, key: string, annualAmountIQD = 90000) { const r = await reviewPlan(db, planId); return { p: await proposePlan(db, { ...draft, annualAmountIQD, planId, requestKey: key, baseVersion: r.version, baseHash: r.hash, reason: "Synthetic review" }, "synthetic-admin"), r }; }
const approval = (p: Awaited<ReturnType<typeof proposal>>, key: string) => ({ proposalId: p.p.proposalId, requestKey: key, baseVersion: p.r.version, baseHash: p.r.hash, reason: "Synthetic approval" });
try {
  const [identity]: any = await pool.query("SELECT DATABASE() db, VERSION() version, @@skip_networking private, @@log_bin binlog");
  assert.equal(identity[0].db, "xm_b6_lab"); assert.equal(identity[0].private, 1); assert.equal(identity[0].binlog, 0);
  // Reset only this harness's disposable synthetic tables. No migrations/config files.
  for (const table of optional.slice().reverse().concat(base.slice().reverse())) await pool.query(`DROP TABLE IF EXISTS ${q(getTableName(table))}`);
  for (const table of base) { const sql = createDDL(table); ddl.push(sql); await pool.query(sql); }
  // The selective synthetic DDL has no AUTO_INCREMENT; retention writers resolve openId.
  await db.insert(schema.users).values({ id: 600001, openId: "synthetic-admin", storeId: "default", role: "admin", username: "synthetic-admin", password: "SYNTHETIC-NOT-A-CREDENTIAL", isActive: true });
  const [fixtureActor]: any = await pool.query("SELECT id,openId FROM users WHERE openId=?", ["synthetic-admin"]);
  assert.deepEqual(fixtureActor, [{ id: 600001, openId: "synthetic-admin" }]);
  await seedAgent("original-off"); await seedPlan("original-off");
  delete process.env.XM_ATOMIC_SETTLEMENTS_V2; delete process.env.XM_VERSIONED_PLAN_APPROVAL_V2;
  await test("OFF original schema remains compatible; ON legacy fails closed", async () => {
    await db.transaction(tx => guardLegacySettlement(tx, "original-off")); await db.transaction(tx => guardLegacyPlan(tx, "original-off"));
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1"; process.env.XM_VERSIONED_PLAN_APPROVAL_V2 = "1";
    await rejected(db.transaction(tx => guardLegacySettlement(tx, "original-off")), /legacy endpoint is disabled/);
    await rejected(db.transaction(tx => guardLegacyPlan(tx, "original-off")), /legacy endpoint is disabled/);
    delete process.env.XM_ATOMIC_SETTLEMENTS_V2; delete process.env.XM_VERSIONED_PLAN_APPROVAL_V2;
    return identity[0];
  });
  for (const table of [optional[0], optional[3]]) { const sql = createDDL(table); ddl.push(sql); await pool.query(sql); }
  await test("OFF incomplete companion schema fails closed without changing state", async () => {
    await rejected(db.transaction(tx => guardLegacySettlement(tx, "original-off")), /Incomplete V2/);
    await rejected(db.transaction(tx => guardLegacyPlan(tx, "original-off")), /Incomplete V2/);
    assert.equal((await balance("original-off")).balance, "100.00");
  });
  for (const table of optional.filter((_, i) => i !== 0 && i !== 3)) { const sql = createDDL(table); ddl.push(sql); await pool.query(sql); }
  writeFileSync(`${R}/evidence/B6-synthetic-schema.sql`, `${ddl.join(";\n\n")};\n`);
  await test("OFF complete schema untracked legacy allowed; independent flags", async () => {
    await db.transaction(tx => guardLegacySettlement(tx, "original-off")); await db.transaction(tx => guardLegacyPlan(tx, "original-off"));
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1";
    await rejected(reviewPlan(db, "original-off"), /workflow is OFF/);
    await db.transaction(tx => guardLegacyPlan(tx, "original-off"));
    process.env.XM_VERSIONED_PLAN_APPROVAL_V2 = "1";
  });
  await test("reconstruct legacy partial-single-line bug on synthetic rows", async () => {
    await seedAgent("legacy-bug");
    await pool.query("UPDATE agents SET pending_balance=pending_balance-40 WHERE id='legacy-bug'");
    await pool.query("UPDATE agent_commissions SET status='settled' WHERE agent_id='legacy-bug' AND owner_amount<=40");
    const [lines]: any = await pool.query("SELECT status,owner_amount FROM agent_commissions WHERE agent_id='legacy-bug'");
    assert.equal((await balance("legacy-bug")).balance, "60.00"); assert.equal(lines[0].status, "pending");
    await rejected(previewSettlement(db, { agentId: "legacy-bug", amount: "10.00" }), /Historical balance/);
    return { before: "100.00", after: "60.00", pendingLine: lines[0], receiptCount: 0, reconciliation: "Manual approval required; no automatic correction" };
  });
  await test("partial single line exact .01 then full; receipt and allocation explain every drop", async () => {
    await seedAgent("partial", "100.01");
    const r = await previewSettlement(db, { agentId: "partial", amount: "40.01" });
    assert.equal(r.balanceAfter, "60.00"); assert.equal(r.allocations[0].remainingAfter, "60.00");
    const one = await commitSettlement(db, { agentId: "partial", amount: "40.01", requestKey: "partial-key-1", reviewToken: r.reviewToken }, "synthetic-admin");
    const [lines]: any = await pool.query("SELECT status FROM agent_commissions WHERE agent_id='partial'"); assert.equal(lines[0].status, "pending");
    const r2 = await previewSettlement(db, { agentId: "partial", amount: "60.00" });
    const two = await commitSettlement(db, { agentId: "partial", amount: "60.00", requestKey: "partial-key-2", reviewToken: r2.reviewToken }, "synthetic-admin");
    assert.deepEqual(await balance("partial"), { balance: "0.00", earnings: "25.00" });
    const [alloc]: any = await pool.query("SELECT CAST(SUM(a.amount) AS CHAR) explained,COUNT(*) allocations FROM platform_settlement_allocations a JOIN platform_settlements s ON s.id=a.settlement_id WHERE s.agent_id='partial'");
    assert.equal(alloc[0].explained, "100.01"); assert.equal(alloc[0].allocations, 2);
    return { one, two, allocationSum: alloc[0], final: await balance("partial") };
  });
  await test("two connections concurrent settlements: one commits, stale one preserves state", async () => {
    await seedAgent("concurrent"); const r = await previewSettlement(db, { agentId: "concurrent", amount: "60.00" });
    const out = await Promise.allSettled(["concurrent-key-1", "concurrent-key-2"].map(requestKey => commitSettlement(db, { agentId: "concurrent", amount: "60.00", requestKey, reviewToken: r.reviewToken }, "synthetic-admin")));
    assert.equal(out.filter(x => x.status === "fulfilled").length, 1); assert.equal(out.filter(x => x.status === "rejected").length, 1);
    assert.equal((await balance("concurrent")).balance, "40.00"); return { out: out.map(x => x.status === "fulfilled" ? x.value : String(x.reason)), balance: await balance("concurrent") };
  });
  await test("two concurrent identical request replays one receipt; changed payload conflicts", async () => {
    await seedAgent("replay"); const r = await previewSettlement(db, { agentId: "replay", amount: "20.00" });
    const i = { agentId: "replay", amount: "20.00", requestKey: "replay-key-1", reviewToken: r.reviewToken };
    const out = await Promise.all([commitSettlement(db, i, "synthetic-admin"), commitSettlement(db, i, "synthetic-admin")]);
    assert.equal(out[0].receiptId, out[1].receiptId); assert.equal(out.filter(x => x.replayed).length, 1);
    await rejected(commitSettlement(db, { ...i, amount: "21.00" }, "synthetic-admin"), /already used/);
    assert.equal((await balance("replay")).balance, "80.00"); return out;
  });
  await test("failure mid-save after receipt/allocation/balance/notification rolls back all rows", async () => {
    await seedAgent("fault"); const r = await previewSettlement(db, { agentId: "fault", amount: "30.00" }); const before = await counts();
    const i = { agentId: "fault", amount: "30.00", requestKey: "fault-key-1", reviewToken: r.reviewToken };
    for (const stage of ["after-receipt", "after-allocations", "after-balance", "after-notification"]) {
      await rejected(commitSettlement(db, i, "synthetic-admin", point => { if (point === stage) throw new Error(`Synthetic fault ${stage}`); }), /Synthetic fault/);
      assert.deepEqual(await counts(), before); assert.equal((await balance("fault")).balance, "100.00");
    }
    const saved = await commitSettlement(db, i, "synthetic-admin"); return { rollbackBalance: "100.00", saved, counts: await counts() };
  });
  await test("full multiple lines, suspended agent, excess precision and mixed currency", async () => {
    await seedAgent("suspended", "100.00", false);
    await pool.query("UPDATE agent_commissions SET owner_amount=60 WHERE agent_id='suspended'");
    await db.insert(schema.agentCommissions).values({ id: "suspended-line2", agentId: "suspended", storeId: "synthetic", saleAmount: "50.00", commissionAmount: "10.00", ownerAmount: "40.00" });
    const r = await previewSettlement(db, { agentId: "suspended", amount: "100.00" }); assert.equal(r.allocations.length, 2);
    const saved = await commitSettlement(db, { agentId: "suspended", amount: "100.00", requestKey: "suspended-key-1", reviewToken: r.reviewToken }, "synthetic-admin");
    assert.equal((await balance("suspended")).balance, "0.00");
    await rejected(previewSettlement(db, { agentId: "fault", amount: "1.001" }), /precision/);
    await seedAgent("currency"); await pool.query("UPDATE agent_commissions SET currency='USD' WHERE agent_id='currency'");
    await rejected(previewSettlement(db, { agentId: "currency", amount: "1.00" }), /Mixed-currency/);
    assert.equal(moneyText(exactMoney("9999999999.99")), "9999999999.99"); return { saved, agentReactivation: "none", final: await balance("suspended") };
  });
  await test("two concurrent plan proposals approve one price; stale draft remains", async () => {
    await seedPlan("plan-concurrent");
    const [p1, p2] = await Promise.all([proposal("plan-concurrent", "proposal-key-1", 90000), proposal("plan-concurrent", "proposal-key-2", 100000)]);
    const out = await Promise.allSettled([approvePlan(db, approval(p1, "approve-key-1"), "synthetic-admin"), approvePlan(db, approval(p2, "approve-key-2"), "synthetic-admin")]);
    assert.equal(out.filter(x => x.status === "fulfilled").length, 1); assert.equal(out.filter(x => x.status === "rejected").length, 1);
    const r = await reviewPlan(db, "plan-concurrent"); assert.equal(r.version, 1); assert.equal(r.proposals.filter(x => x.status === "pending").length, 1); assert.equal(r.proposals.filter(x => x.status === "approved").length, 1);
    return { beforePrice: 75000, afterPrice: r.snapshot.annualAmountIQD, status: r.snapshot.status, version: r.version, drafts: r.proposals.map(x => ({ id: x.id, status: x.status, draft: x.draft })) };
  });
  await test("concurrent same approval replay one effect; duplicate key conflict; failure after price rollback", async () => {
    await seedPlan("plan-replay"); const p = await proposal("plan-replay", "plan-replay-proposal"); const i = approval(p, "plan-replay-approve");
    const out = await Promise.all([approvePlan(db, i, "synthetic-admin"), approvePlan(db, i, "synthetic-admin")]);
    assert.equal(out[0].decisionId, out[1].decisionId); assert.equal(out.filter(x => x.replayed).length, 1);
    await rejected(approvePlan(db, { ...i, reason: "Different reason" }, "synthetic-admin"), /key conflict/);
    await rejected(approvePlan(db, { ...i, requestKey: "different-approval-key" }, "synthetic-admin"), /already approved/);
    await seedPlan("plan-fault"); const pf = await proposal("plan-fault", "plan-fault-proposal"); const before = await counts();
    for (const stage of ["after-price", "after-decision"]) {
      await rejected(approvePlan(db, approval(pf, "plan-fault-approve"), "synthetic-admin", p => { if (p === stage) throw new Error("Synthetic plan fault"); }), /Synthetic plan fault/);
      const r = await reviewPlan(db, "plan-fault"); assert.equal(r.snapshot.annualAmountIQD, 75000); assert.equal(r.proposals[0].status, "pending"); assert.equal(r.version, 0); assert.deepEqual(await counts(), before);
    }
    return { out, failurePricePreserved: 75000, pendingDraftPreserved: true };
  });
  await test("suspend after proposal conflicts; fresh retired approval never reactivates; explicit separate decision", async () => {
    await seedPlan("plan-suspended"); const old = await proposal("plan-suspended", "suspend-proposal-old");
    await changePlanLifecycle(db, { planId: "plan-suspended", requestKey: "suspend-decision-key", baseVersion: old.r.version, baseHash: old.r.hash, reason: "Synthetic suspension" }, "synthetic-admin", "suspend");
    await rejected(approvePlan(db, approval(old, "suspend-stale-approve"), "synthetic-admin"), /conflicts/);
    let r = await reviewPlan(db, "plan-suspended"); assert.equal(r.snapshot.annualAmountIQD, 75000); assert.equal(r.snapshot.status, "retired"); assert.equal(r.proposals[0].status, "pending");
    const fresh = await proposal("plan-suspended", "suspend-proposal-fresh", 95000); const approved = await approvePlan(db, approval(fresh, "suspend-fresh-approve"), "synthetic-admin"); assert.equal(approved.status, "retired");
    r = await reviewPlan(db, "plan-suspended"); const i = { planId: "plan-suspended", requestKey: "reactivate-decision-key", baseVersion: r.version, baseHash: r.hash, reason: "Explicit separate reactivation" };
    const active = await changePlanLifecycle(db, i, "synthetic-admin", "reactivate"); const replay = await changePlanLifecycle(db, i, "synthetic-admin", "reactivate"); assert.equal(active.decisionId, replay.decisionId); assert.equal(replay.replayed, true);
    r = await reviewPlan(db, "plan-suspended"); assert.equal(r.snapshot.status, "approved"); assert.equal(r.snapshot.annualAmountIQD, 95000); return { approved, reactivation: active, final: r.snapshot, version: r.version };
  });
  await test("stale proposal creation preserves price and does not write a draft", async () => {
    const r = await reviewPlan(db, "plan-replay"); const p = await proposal("plan-replay", "stale-proposal-first", 99000); await approvePlan(db, approval(p, "stale-approve-first"), "synthetic-admin"); const before = await counts();
    await rejected(proposePlan(db, { ...draft, planId: "plan-replay", requestKey: "stale-proposal-rejected", baseVersion: r.version, baseHash: r.hash, reason: "Synthetic stale review" }, "synthetic-admin"), /price or state changed/); assert.deepEqual(await counts(), before);
  });
  await test("legacy endpoints blocked ON and tracked after OFF; untracked survives OFF", async () => {
    await rejected(db.transaction(tx => guardLegacySettlement(tx, "partial")), /legacy endpoint is disabled/); await rejected(db.transaction(tx => guardLegacyPlan(tx, "plan-replay")), /legacy endpoint is disabled/);
    delete process.env.XM_ATOMIC_SETTLEMENTS_V2; delete process.env.XM_VERSIONED_PLAN_APPROVAL_V2;
    await rejected(db.transaction(tx => guardLegacySettlement(tx, "partial")), /V2 financial records/); await rejected(db.transaction(tx => guardLegacyPlan(tx, "plan-replay")), /V2 plan records/);
    await db.transaction(tx => guardLegacySettlement(tx, "original-off")); await db.transaction(tx => guardLegacyPlan(tx, "original-off"));
    await rejected(previewSettlement(db, { agentId: "partial", amount: "1.00" }), /workflow is OFF/);
  });
  const [receipts]: any = await pool.query("SELECT id,agent_id,amount,balance_before,balance_after,(SELECT CAST(SUM(amount) AS CHAR) FROM platform_settlement_allocations a WHERE a.settlement_id=s.id) allocated FROM platform_settlements s ORDER BY agent_id,id");
  for (const r of receipts) assert.equal(r.amount, r.allocated);
  const [balances]: any = await pool.query("SELECT id,pending_balance,total_earnings,is_active FROM agents ORDER BY id");
  const [plans]: any = await pool.query("SELECT id,status,annual_amount_iqd FROM subscription_plans ORDER BY id");
  const evidence = { database: identity[0], tests: results, rowCounts: await counts(), receipts, balances, plans, flagsFinal: "OFF", schemaGeneratedFrom: "drizzle/platformFinanceSchema.ts and existing Drizzle tables" };
  writeFileSync(`${R}/evidence/B6-mysql-results.json`, JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify({ passed: results.length, rowCounts: evidence.rowCounts, receipts, balances, plans }, null, 2));
} finally { await pool.end(); }
