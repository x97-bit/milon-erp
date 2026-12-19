import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq, is, sql } from "drizzle-orm";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import * as corrections from "../drizzle/attendanceCorrectionsSchema";
import * as fullDay from "../drizzle/attendanceFullDayApprovalsSchema";
import * as purchases from "../drizzle/customerPurchasesSchema";
import * as terms from "../drizzle/purchasePaymentTermsSchema";

const holder = vi.hoisted(() => ({ database: null as any, pool: null as any, cache: new Map<string, any>(), queries: [] as string[] }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get(_target, key) { const value = holder.database?.[key]; return typeof value === "function" ? value.bind(holder.database) : value; } }),
  get pool() { return holder.pool; }, schema: await import("../drizzle/schema"),
  queryCache: { get: async (k: string) => holder.cache.get(k) ?? null, set: async (k: string, v: any) => holder.cache.set(k, v),
    getDurable: async (k: string) => holder.cache.get(k) ?? null, setDurable: async (k: string, v: any) => holder.cache.set(k, v),
    invalidate: async (prefix: string) => { for (const k of holder.cache.keys()) if (k.startsWith(prefix)) holder.cache.delete(k); } },
  CACHE_TTL: { SUBSCRIPTION: 1000 }, metricsCollector: { recordQuery: () => {}, getMetrics: () => ({}) },
}));
import { hardDeleteStoreData, plannedTables } from "./storeHardDelete";
import { assertAgentDeletionRetention, assertUserDeletionRetention } from "./deletionRetention";
import { guardedPlatformAccountChange } from "./platformAccountGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { credentialVersion, generateToken, verifyToken } from "./auth";
import { superAdminRouter } from "./superAdminRouter";
import { usersRouter } from "./usersRouter";
import { createPlatformDelegationService } from "./platformDelegationService";
import { commitSettlement, previewSettlement, proposePlan, reviewPlan, approvePlan, changePlanLifecycle } from "./platformFinance";
import { createRenewalRequestsService } from "./renewalRequestsService";

const R = "/home/ubuntu/xm-renewal-lab-20261209/continuation";
const socketPath = `${R}/mysql/m.sock`;
const databaseName = `xm_retention_ar_${Date.now()}_${randomBytes(3).toString("hex")}`;
const enabled = process.env.RUN_RETENTION_SOCKET_TESTS === "1";
const suite = enabled ? describe : describe.skip;
const flags = ["MILON_RENEWAL_REQUESTS", "PLATFORM_DELEGATION_ENABLED", "XM_ATOMIC_SETTLEMENTS_V2", "XM_VERSIONED_PLAN_APPROVAL_V2", "PLATFORM_ACCOUNT_GUARDS_ENABLED"];
const optional = [schema.renewalRequests, schema.renewalRequestEvents, schema.platformDelegationGrants, schema.platformDelegationAudit, schema.platformSubscriptionProposals,
  schema.platformFinanceAgentState, schema.platformSettlements, schema.platformSettlementAllocations, schema.platformPlanVersions, schema.platformPlanProposals, schema.platformPlanDecisions];
const optionalNames = new Set(optional.map(t => getTableConfig(t).name));
let ddl: string[] = [], identity: any;
const scenarios: string[] = [];
const off = () => { for (const flag of flags) delete process.env[flag]; };
const token = (id: string, role = "user", storeId = "home") => verifyToken(generateToken({ userId: id, storeId, role, name: `Synthetic ${id}`, credentialVersion: credentialVersion("retention-synthetic-only"), sessionIssuedAt: Date.now() + 10 }))!;
const context = (id = "admin", role = "admin", storeId = "home") => ({ req: { headers: {} } as any, res: {} as any, user: token(id, role, storeId) });
const admin = () => superAdminRouter.createCaller(context());
const future = () => new Date(Date.now() + 3600000);
async function seedStore(id: string, active = true) {
  await holder.database.insert(schema.stores).values({ id, name: `Synthetic ${id}`, slug: id, ownerOpenId: `${id}-owner`, isActive: active });
  await holder.database.insert(schema.users).values({ openId: `${id}-owner`, storeId: id, role: "store_admin", username: `${id}-owner`, password: "retention-synthetic-only", isActive: true });
  await holder.database.insert(schema.subscriptions).values({ id: `${id}-sub`, storeId: id, plan: "basic", status: "expired", endDate: new Date(Date.now() - 86400000) });
}
async function seedUser(id: string, storeId = "home", role = "user") {
  await holder.database.insert(schema.users).values({ openId: id, storeId, role, username: id, password: "retention-synthetic-only", isActive: true });
}
async function seedRequest(storeId: string, status: "closed" | "received" | "activated" = "closed", actor = `${storeId}-owner`) {
  await holder.database.insert(schema.renewalRequests).values({ id: `${storeId}-request`, reference: `${storeId}-reference`, storeId, ownerActorId: actor,
    kind: "renewal", status, openSlot: status === "received" ? 1 : null, originSubscriptionId: `${storeId}-sub`, originFingerprint: "0".repeat(64), lastAction: status,
    subscriptionId: status === "activated" ? `${storeId}-sub` : null, endDate: status === "activated" ? future() : null, closedAt: status === "received" ? null : new Date() });
  await holder.database.insert(schema.renewalRequestEvents).values({ id: `${storeId}-event`, requestId: `${storeId}-request`, storeId, operation: "routing", actorRole: "owner", actorId: actor, action: status, toStatus: status, toVersion: 1 });
}
async function protectedSnapshot() {
  const result: Record<string, any> = {};
  for (const t of optional) {
    const name = getTableConfig(t).name;
    const [data] = await holder.pool.query(`SELECT * FROM \`${name}\``);
    result[name] = data;
  }
  const [commissions] = await holder.pool.query("SELECT * FROM agent_commissions ORDER BY id");
  const [balances] = await holder.pool.query("SELECT id, pending_balance, total_earnings FROM agents ORDER BY id");
  result.commissions = commissions; result.balances = balances;
  return JSON.stringify(result);
}
async function deleteData(id: string) { return holder.database.transaction(async (tx: any) => { await lockStoreFinance(id, tx); return hardDeleteStoreData(tx, id); }); }
async function deleteUser(id: string) { return guardedPlatformAccountChange(holder.database, { userId: "admin" }, id, { delete: true }, "Synthetic deletion test", (tx: any) => tx.delete(schema.users).where(eq(schema.users.openId, id))); }
async function installOptional() { for (const statement of ddl.filter(s => /^(CREATE TABLE|ALTER TABLE)/i.test(s) && [...optionalNames].some(name => s.includes(`\`${name}\``)))) await holder.pool.query(statement); }
async function held(work: (tx: any) => Promise<void>) {
  let ready!: () => void, release!: () => void;
  const locked = new Promise<void>(r => { ready = r; });
  const gate = new Promise<void>(r => { release = r; });
  const pending = holder.database.transaction(async (tx: any) => { await work(tx); ready(); await gate; });
  await locked;
  return { pending, release };
}
async function waiting(promise: Promise<any>) {
  let done = false; const safe = promise.then(value => ({ value }), error => ({ error })).finally(() => { done = true; });
  await new Promise(r => setTimeout(r, 80)); expect(done).toBe(false);
  return { safe };
}
async function heldWriter(run: (database: any) => Promise<any>) {
  let ready!: () => void, release!: () => void;
  const entered = new Promise<void>(r => { ready = r; }), gate = new Promise<void>(r => { release = r; });
  const database = new Proxy(holder.database, { get(target, key) {
    if (key === "transaction") return (body: any) => target.transaction(async (tx: any) => { const result = await body(tx); ready(); await gate; return result; });
    const value = target[key]; return typeof value === "function" ? value.bind(target) : value;
  } });
  const pending = run(database); await entered;
  return { pending, release };
}

suite("Retention: new uniquely named lab schema only, actual SQL and application paths", () => {
  beforeAll(async () => {
    if (process.env.DATABASE_URL || process.env.REDIS_URL) throw Error("Live connection environment forbidden");
    if (!readFileSync(`${R}/mysql/READY`, "utf8").includes(socketPath)) throw Error("Wrong socket");
    const root = await mysql.createConnection({ socketPath, user: "root" });
    const [[server]]: any = await root.query("SELECT @@socket socket, @@datadir datadir, @@skip_networking isolated, @@log_bin binlog");
    expect(server.socket).toBe(socketPath); expect(server.isolated).toBe(1); expect(server.binlog).toBe(0);
    expect(realpathSync(server.datadir)).toBe(realpathSync(`${R}/mysql/data`));
    // CREATE without IF NOT EXISTS: collision cannot reuse anyone else's lab schema.
    await root.query(`CREATE DATABASE \`${databaseName}\``); await root.end();
    holder.pool = mysql.createPool({ socketPath, user: "root", database: databaseName, connectionLimit: 4, timezone: "Z" });
    const [[dbIdentity]]: any = await holder.pool.query("SELECT DATABASE() name, @@socket socket, @@datadir datadir, @@skip_networking isolated");
    expect(dbIdentity.name).toBe(databaseName); identity = dbIdentity;
    const all: Record<string, any> = {};
    for (const module of [schema, corrections, fullDay, purchases, terms]) for (const [name, table] of Object.entries(module)) if (is(table, MySqlTable)) all[name] = table;
    const { generateMySQLDrizzleJson, generateMySQLMigration } = createRequire(import.meta.url)("drizzle-kit/api");
    ddl = await generateMySQLMigration(await generateMySQLDrizzleJson({}), await generateMySQLDrizzleJson(all));
    for (const statement of ddl) {
      if (!/^(CREATE TABLE|ALTER TABLE|CREATE (?:UNIQUE )?INDEX)\s/i.test(statement.trim())) throw Error("Unexpected fixture DDL");
      if (![...optionalNames].some(name => statement.includes(`\`${name}\``))) await holder.pool.query(statement);
    }
    holder.database = drizzle(holder.pool, { schema, mode: "default", logger: { logQuery(q: string) { holder.queries.push(q); } } });
    process.env.JWT_SECRET = "retention-synthetic-only-local-key-not-production";
    process.env.PLATFORM_OWNER_ACCESS_ENABLED = "1";
    process.env.PLATFORM_OWNER_OPEN_ID = "pinned-owner";
    process.env.PLATFORM_OWNER_OPEN_ID_SHA256 = createHash("sha256").update("pinned-owner").digest("hex");
    off(); await seedStore("home"); await seedUser("admin", "home", "admin"); await seedUser("pinned-owner"); await seedUser("delegate");
    await holder.database.insert(schema.subscriptionPlans).values({ id: "approved-plan", planKey: "basic", name: "Synthetic approved", status: "approved", annualAmountIQD: 100000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 100, createdBy: "admin", approvedBy: "admin", approvedAt: new Date(), effectiveFrom: new Date(Date.now() - 86400000) });
    console.log("RETENTION_ISOLATED_IDENTITY", JSON.stringify(identity));
  }, 90000);
  afterAll(async () => {
    writeFileSync(`${R}/evidence/retention-sql-results.json`, JSON.stringify({ at: new Date().toISOString(), identity, scenarios, queries: holder.queries.length, schemaPreserved: true }, null, 2) + "\n");
    off(); await holder.pool?.end();
  });
  it("OFF original schema leaves legacy deletion behavior intact; ON absent schema fails closed", async () => {
    await seedStore("legacy"); await seedUser("legacy-employee", "legacy");
    const trace = await deleteData("legacy"); expect(trace.map((t: any) => t.table)).toEqual(plannedTables());
    expect(await holder.database.select().from(schema.stores).where(eq(schema.stores.id, "legacy"))).toEqual([]);
    await seedUser("legacy-unreferenced"); await deleteUser("legacy-unreferenced");
    await seedStore("on-absent"); process.env.MILON_RENEWAL_REQUESTS = "1";
    await expect(deleteData("on-absent")).rejects.toThrow("RETENTION_SCHEMA_INCOMPLETE"); off();
    scenarios.push("OFF original store/user deletion; ON absent schema blocked");
  });
  it("partial groups and missing declared columns fail before deletion even OFF", async () => {
    await seedStore("partial");
    const grantDDL = ddl.find(s => s.startsWith("CREATE TABLE `platform_delegation_grants`"))!; await holder.pool.query(grantDDL);
    await expect(deleteData("partial")).rejects.toThrow("RETENTION_SCHEMA_INCOMPLETE"); await expect(deleteUser("delegate")).rejects.toThrow("RETENTION_SCHEMA_INCOMPLETE");
    await holder.pool.query("DROP TABLE platform_delegation_grants"); await installOptional();
    await holder.pool.query("ALTER TABLE platform_delegation_audit DROP COLUMN reason");
    await expect(deleteData("partial")).rejects.toThrow("RETENTION_SCHEMA_INCOMPLETE");
    await holder.pool.query("ALTER TABLE platform_delegation_audit ADD COLUMN reason text NOT NULL");
    scenarios.push("OFF partial tables and columns fail closed");
  });
  it("closed and activated B2 history protects store, owner and financial evidence after switch-off; single and bulk routers agree", async () => {
    for (const status of ["closed", "activated", "received"] as const) { await seedStore(`history-${status}`); await seedRequest(`history-${status}`, status); }
    const before = await protectedSnapshot();
    for (const status of ["closed", "activated", "received"]) await expect(admin().deleteStore({ storeId: `history-${status}`, hardDelete: true })).rejects.toThrow("RETAINED_REFERENCE");
    await expect(admin().deleteUser({ userId: "history-closed-owner", confirmDelete: true })).rejects.toThrow("RETAINED_REFERENCE");
    await seedStore("bulk-unreferenced"); const bulk = await admin().bulkDeleteStores({ storeIds: ["history-closed", "bulk-unreferenced"], hardDelete: true });
    expect(bulk).toMatchObject({ deletedCount: 1, failedStoreIds: ["history-closed"] }); expect(await protectedSnapshot()).toBe(before);
    scenarios.push("B2 all states, owner and single/bulk retained with byte-equivalent financial rows");
  });
  it("active, revoked and expired B5 grants and separate drafts/security scopes survive OFF teardown", async () => {
    for (const state of ["active", "revoked", "expired"]) {
      const id = `grant-${state}`; await seedStore(id);
      await holder.database.insert(schema.platformDelegationGrants).values({ id, storeId: id, delegateId: "delegate", template: "operations_monitor", grantedBy: "pinned-owner", reason: "Synthetic retained", expiresAt: state === "expired" ? new Date(Date.now() - 1000) : future(), revokedAt: state === "revoked" ? new Date() : null });
      await expect(deleteData(id)).rejects.toThrow("RETAINED_REFERENCE");
    }
    await seedStore("draft-only"); await holder.database.insert(schema.platformSubscriptionProposals).values({ id: "draft-only", grantId: "synthetic-historical-grant", storeId: "draft-only", subscriptionId: "draft-only-sub", proposedPlanId: "approved-plan", actorId: "delegate", reason: "Synthetic draft" });
    await expect(deleteData("draft-only")).rejects.toThrow("RETAINED_REFERENCE");
    await seedStore("audit-only"); await holder.database.insert(schema.platformDelegationAudit).values({ id: "audit-only", actorId: "admin", targetId: "synthetic-removed-target", grantId: null, action: "historical", reason: "Synthetic retained", scope: JSON.stringify({ storeId: "audit-only" }) });
    await expect(deleteData("audit-only")).rejects.toThrow("RETAINED_REFERENCE");
    await expect(deleteUser("delegate")).rejects.toThrow("RETAINED_REFERENCE");
    scenarios.push("B5 active/revoked/expired grants, independent drafts and scope receipts retained OFF");
  });
  it("frozen store/subscriptions are blocked while domain-independent plan history does not prohibit an unrelated store", async () => {
    await seedStore("frozen-store", false); await expect(deleteData("frozen-store")).rejects.toThrow("RETAINED_FROZEN_STORE");
    await seedStore("frozen-sub"); await holder.database.update(schema.subscriptions).set({ status: "suspended" }).where(eq(schema.subscriptions.id, "frozen-sub-sub"));
    await expect(deleteData("frozen-sub")).rejects.toThrow("RETAINED_REFERENCE");
    await holder.database.insert(schema.platformPlanVersions).values({ planId: "approved-plan", version: 0 });
    await seedStore("domain-independent"); await deleteData("domain-independent");
    expect(await holder.database.select().from(schema.platformPlanVersions)).toHaveLength(1);
    scenarios.push("Frozen states blocked; global plan versions retained without overblocking independent store");
  });
  it("real B6 settlement receipts/allocations and plan drafts/decisions fence store/user/agent deletion without financial change", async () => {
    await seedStore("financial"); await seedUser("settlement-actor"); await seedUser("plan-actor");
    await holder.database.insert(schema.agents).values({ id: "retained-agent", name: "Synthetic", phone: "", username: "retained-agent", password: "synthetic", pendingBalance: "100.00", totalEarnings: "25.00" });
    await holder.database.insert(schema.agentCommissions).values({ id: "retained-commission", agentId: "retained-agent", storeId: "financial", saleAmount: "125.00", commissionAmount: "25.00", ownerAmount: "100.00", currency: "IQD" });
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1";
    const r = await previewSettlement(holder.database, { agentId: "retained-agent", amount: "40.00" });
    await commitSettlement(holder.database, { agentId: "retained-agent", amount: "40.00", requestKey: "synthetic-retained-settlement", reviewToken: r.reviewToken }, "settlement-actor");
    process.env.XM_VERSIONED_PLAN_APPROVAL_V2 = "1";
    const plan = await reviewPlan(holder.database, "approved-plan");
    const proposal = await proposePlan(holder.database, { planId: "approved-plan", requestKey: "synthetic-retained-draft", baseVersion: plan.version, baseHash: plan.hash, reason: "Synthetic draft", name: "Synthetic revised", annualAmountIQD: 90000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 100 }, "plan-actor");
    await approvePlan(holder.database, { proposalId: proposal.proposalId, requestKey: "synthetic-retained-decision", baseVersion: plan.version, baseHash: plan.hash, reason: "Synthetic decision" }, "plan-actor");
    const current = await reviewPlan(holder.database, "approved-plan");
    await changePlanLifecycle(holder.database, { planId: "approved-plan", requestKey: "synthetic-retained-lifecycle", baseVersion: current.version, baseHash: current.hash, reason: "Synthetic suspension" }, "plan-actor", "suspend");
    off(); const before = await protectedSnapshot();
    await expect(deleteData("financial")).rejects.toThrow("RETAINED_REFERENCE");
    await expect(deleteUser("settlement-actor")).rejects.toThrow("RETAINED_REFERENCE"); await expect(deleteUser("plan-actor")).rejects.toThrow("RETAINED_REFERENCE");
    await expect(holder.database.transaction((tx: any) => assertAgentDeletionRetention(tx, "retained-agent"))).rejects.toThrow("RETAINED_REFERENCE");
    expect(await protectedSnapshot()).toBe(before);
    scenarios.push("Real B6 allocation/receipt/draft/decision fences with financial byte-equivalence");
  });
  it("store employee delete route cannot erase a security receipt actor; unreferenced employee can still be deleted", async () => {
    await holder.database.update(schema.subscriptions).set({ status: "active", endDate: future() }).where(eq(schema.subscriptions.id, "home-sub"));
    await seedUser("receipt-employee"); await seedUser("clean-employee");
    await holder.database.insert(schema.platformDelegationAudit).values({ id: "employee-security-receipt", actorId: "receipt-employee", targetId: "synthetic-target", action: "read", reason: "Synthetic receipt", scope: "\"domain-independent\"" });
    const employees = usersRouter.createCaller(context("home-owner", "store_admin", "home"));
    await expect(employees.delete("receipt-employee")).rejects.toThrow("RETAINED_REFERENCE"); expect(await employees.delete("clean-employee")).toMatchObject({ success: true });
    scenarios.push("Actual store employee route: protected receipt actor denied; independent account deleted");
  });
  it("existing pinned-owner account protection retains its denial contract alongside retention", async () => {
    process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED = "1";
    await expect(admin().deleteUser({ userId: "pinned-owner", confirmDelete: true })).rejects.toMatchObject({ code: "FORBIDDEN", message: "PINNED_PLATFORM_OWNER_PROTECTED" });
    expect(await holder.database.select().from(schema.users).where(eq(schema.users.openId, "pinned-owner"))).toHaveLength(1); off();
    scenarios.push("Pinned-owner deletion denial preserved with retention enabled");
  });
  it("concurrent store deletion wins before B5 grant creation; creator waits and then rejects missing store", async () => {
    await seedStore("race-store"); process.env.PLATFORM_DELEGATION_ENABLED = "1";
    const blocker = await held(async tx => { await lockStoreFinance("race-store", tx); await hardDeleteStoreData(tx, "race-store"); });
    const service = createPlatformDelegationService(holder.database);
    const { safe } = await waiting(service.grant(token("pinned-owner"), { storeId: "race-store", delegateId: "delegate", template: "operations_monitor", expiresAt: future(), reason: "Synthetic race" }));
    blocker.release(); await blocker.pending; expect((await safe).error).toBeDefined();
    expect(await holder.database.select().from(schema.platformDelegationGrants).where(eq(schema.platformDelegationGrants.storeId, "race-store"))).toEqual([]); off();
    scenarios.push("Concurrent B5 store deletion -> grant: real lock wait, no orphan");
  });
  it("concurrent user deletion wins before B5 grant creation; creator waits and then rejects missing delegate", async () => {
    await seedStore("race-scope"); await seedUser("race-delegate"); process.env.PLATFORM_DELEGATION_ENABLED = "1";
    const blocker = await held(async tx => { await assertUserDeletionRetention(tx, "race-delegate"); await tx.delete(schema.users).where(eq(schema.users.openId, "race-delegate")); });
    const { safe } = await waiting(createPlatformDelegationService(holder.database).grant(token("pinned-owner"), { storeId: "race-scope", delegateId: "race-delegate", template: "operations_monitor", expiresAt: future(), reason: "Synthetic race" }));
    blocker.release(); await blocker.pending; expect((await safe).error).toBeDefined();
    expect(await holder.database.select().from(schema.platformDelegationGrants).where(eq(schema.platformDelegationGrants.delegateId, "race-delegate"))).toEqual([]); off();
    scenarios.push("Concurrent B5 delegate deletion -> grant: real lock wait, no orphan");
  });
  it("concurrent B2 submit after store deletion waits and fails before creating request history", async () => {
    await seedStore("race-request"); process.env.MILON_RENEWAL_REQUESTS = "1";
    const blocker = await held(async tx => { await lockStoreFinance("race-request", tx); await hardDeleteStoreData(tx, "race-request"); });
    const service = createRenewalRequestsService({ db: holder.database, enabled: () => true, now: () => new Date(), effect: async () => { throw Error("No financial writes permitted"); }, invalidate: async () => {}, log: () => {} });
    const { safe } = await waiting(service.submit({ userId: "race-request-owner", storeId: "race-request", role: "store_admin" }, { key: "synthetic-race-request-key" }));
    blocker.release(); await blocker.pending; expect((await safe).error).toBeDefined();
    expect(await holder.database.select().from(schema.renewalRequests).where(eq(schema.renewalRequests.storeId, "race-request"))).toEqual([]); off();
    scenarios.push("Concurrent B2 store deletion -> submit: real parent lock wait, no orphan");
  });
  it("concurrent B6 plan draft after actor deletion waits then fails without inserting history", async () => {
    await seedUser("race-plan-actor"); process.env.XM_VERSIONED_PLAN_APPROVAL_V2 = "1";
    const review = await reviewPlan(holder.database, "approved-plan");
    const blocker = await held(async tx => { await assertUserDeletionRetention(tx, "race-plan-actor"); await tx.delete(schema.users).where(eq(schema.users.openId, "race-plan-actor")); });
    const { safe } = await waiting(proposePlan(holder.database, { planId: "approved-plan", requestKey: "synthetic-race-plan-key", baseVersion: review.version, baseHash: review.hash, reason: "Synthetic race", name: "Synthetic", annualAmountIQD: 90000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 100 }, "race-plan-actor"));
    blocker.release(); await blocker.pending; expect((await safe).error).toBeDefined();
    expect(await holder.database.select().from(schema.platformPlanProposals).where(eq(schema.platformPlanProposals.createdBy, "race-plan-actor"))).toEqual([]); off();
    scenarios.push("Concurrent B6 actor deletion -> draft: real identity lock wait, no orphan");
  });
  it("B5 grant writer commits first; waiting store and delegate deletion both preserve the grant", async () => {
    await seedStore("grant-wins"); await seedUser("grant-wins-delegate"); process.env.PLATFORM_DELEGATION_ENABLED = "1";
    const writer = await heldWriter(database => createPlatformDelegationService(database).grant(token("pinned-owner"), { storeId: "grant-wins", delegateId: "grant-wins-delegate", template: "operations_monitor", expiresAt: future(), reason: "Synthetic creator-first race" }));
    const storeDeletion = await waiting(deleteData("grant-wins"));
    writer.release(); await writer.pending; expect((await storeDeletion.safe).error).toBeDefined();
    await expect(deleteUser("grant-wins-delegate")).rejects.toThrow("RETAINED_REFERENCE");
    expect(await holder.database.select().from(schema.platformDelegationGrants).where(eq(schema.platformDelegationGrants.storeId, "grant-wins"))).toHaveLength(1); off();
    scenarios.push("B5 grant wins -> waiting store/delegate teardown blocked");
  });
  it("B6 settlement writer commits first; waiting store deletion preserves receipt/allocation/commission/balance", async () => {
    await seedStore("settlement-wins");
    await holder.database.insert(schema.agents).values({ id: "settlement-wins-agent", name: "Synthetic", phone: "", username: "settlement-wins-agent", password: "synthetic", pendingBalance: "100.00", totalEarnings: "25.00" });
    await holder.database.insert(schema.agentCommissions).values({ id: "settlement-wins-line", agentId: "settlement-wins-agent", storeId: "settlement-wins", saleAmount: "125.00", commissionAmount: "25.00", ownerAmount: "100.00", currency: "IQD" });
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1";
    const review = await previewSettlement(holder.database, { agentId: "settlement-wins-agent", amount: "40.00" });
    const writer = await heldWriter(database => commitSettlement(database, { agentId: "settlement-wins-agent", amount: "40.00", requestKey: "synthetic-settlement-wins-key", reviewToken: review.reviewToken }, "admin"));
    const deletion = await waiting(deleteData("settlement-wins")); writer.release(); await writer.pending;
    expect((await deletion.safe).error).toBeDefined();
    const snapshot = await protectedSnapshot(); await expect(deleteData("settlement-wins")).rejects.toThrow("RETAINED_REFERENCE"); expect(await protectedSnapshot()).toBe(snapshot); off();
    scenarios.push("B6 settlement wins -> waiting store deletion blocked, financial rows unchanged");
  });
  it("B6 actor deletion commits first; waiting settlement fails and retains the exact original balance/commission", async () => {
    await seedUser("settlement-race-actor");
    await holder.database.insert(schema.agents).values({ id: "actor-race-agent", name: "Synthetic", phone: "", username: "actor-race-agent", password: "synthetic", pendingBalance: "100.00", totalEarnings: "25.00" });
    await holder.database.insert(schema.agentCommissions).values({ id: "actor-race-line", agentId: "actor-race-agent", storeId: "financial", saleAmount: "125.00", commissionAmount: "25.00", ownerAmount: "100.00", currency: "IQD" });
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1";
    const review = await previewSettlement(holder.database, { agentId: "actor-race-agent", amount: "40.00" });
    const snapshot = await protectedSnapshot();
    const blocker = await held(async tx => { await assertUserDeletionRetention(tx, "settlement-race-actor"); await tx.delete(schema.users).where(eq(schema.users.openId, "settlement-race-actor")); });
    const settlement = await waiting(commitSettlement(holder.database, { agentId: "actor-race-agent", amount: "40.00", requestKey: "synthetic-actor-race-key", reviewToken: review.reviewToken }, "settlement-race-actor"));
    blocker.release(); await blocker.pending; expect((await settlement.safe).error).toBeDefined(); expect(await protectedSnapshot()).toBe(snapshot); off();
    scenarios.push("B6 actor deletion wins -> settlement no orphan/no financial writes");
  });
});
