import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq, sql } from "drizzle-orm";
import * as schema from "../drizzle/schema";

const holder = vi.hoisted(() => ({ database: null as any, pool: null as any, values: new Map<string, any>(), queries: [] as string[] }));
// Only infrastructure is isolated: all auth credential/session code, tRPC middleware,
// service logic and real SQL transactions below are actual application code.
vi.mock("./db", async () => ({
  db: new Proxy({}, { get(_target, key) { const value = holder.database?.[key]; return typeof value === "function" ? value.bind(holder.database) : value; } }),
  get pool() { return holder.pool; }, schema: await import("../drizzle/schema"),
  queryCache: { get: async (k: string) => holder.values.get(k) ?? null, set: async (k: string, v: any) => { holder.values.set(k, v); },
    getDurable: async (k: string) => holder.values.get(k) ?? null, setDurable: async (k: string, v: any) => { holder.values.set(k, v); },
    invalidate: async (prefix: string) => { for (const k of holder.values.keys()) if (k.startsWith(prefix)) holder.values.delete(k); } },
  CACHE_TTL: { SUBSCRIPTION: 1000 }, metricsCollector: { recordQuery: () => {}, getMetrics: () => ({}) },
}));
import { credentialVersion, generateToken, verifyToken, revokeSession } from "./auth";
import { platformDelegationRouter } from "./platformDelegationRouter";
import { router, superAdminProcedure } from "./trpc";
import { usersRouter } from "./usersRouter";
import { superAdminRouter } from "./superAdminRouter";
import { guardedPlatformAccountChange, assertPlatformStoreAccountDeletion } from "./platformAccountGuard";
import { isPinnedPlatformOwner } from "./platformIdentity";

const enabled = process.env.RUN_B5_SOCKET_TESTS === "1";
const suite = enabled ? describe : describe.skip;
const socketPath = "/home/ubuntu/xm-renewal-lab-20261209/continuation/mysql/m.sock";
const databaseName = "xm_b5_lab";
const ownerId = "b5-synthetic-pinned-owner";
const roleFor = (id: string) => id.startsWith("admin-") ? "admin" : "user";
const storeFor = (id: string) => id === ownerId ? "store-disabled" : id === "different-account" ? "store-b" : "store-a";
function token(id: string) {
  return verifyToken(generateToken({ userId: id, storeId: storeFor(id), role: roleFor(id), name: id, credentialVersion: credentialVersion("b5-synthetic-credential"), sessionIssuedAt: Date.now() + 10 }))!;
}
const caller = (id: string) => platformDelegationRouter.createCaller({ req: { headers: {} } as any, res: {} as any, user: token(id) });
const gate = router({ section: superAdminProcedure.query(({ ctx }) => ({ userId: ctx.user.userId })) });
const gateCaller = (id: string) => gate.createCaller({ req: { headers: {} } as any, res: {} as any, user: token(id) });
let support: string, operations: string, subscription: string;
const future = () => new Date(Date.now() + 3600000);
suite("B5 fresh scoped authorization on synthetic MySQL via explicit isolated socket", () => {
  beforeAll(async () => {
    if (process.env.DATABASE_URL || process.env.REDIS_URL) throw Error("No live DB/env permitted");
    const ready = readFileSync("../mysql/READY", "utf8");
    if (!ready.includes(socketPath) || !ready.includes("skip_networking=1")) throw Error("Socket not authorized");
    process.env.JWT_SECRET = "b5-synthetic-only-no-production-secret-2026";
    process.env.PLATFORM_OWNER_ACCESS_ENABLED = "1";
    process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED = "1";
    process.env.PLATFORM_DELEGATION_ENABLED = "1";
    process.env.PLATFORM_OWNER_OPEN_ID = ownerId;
    process.env.PLATFORM_OWNER_OPEN_ID_SHA256 = createHash("sha256").update(ownerId).digest("hex");
    delete process.env.MILON_RENEWAL_REQUESTS;
    holder.pool = mysql.createPool({ socketPath, user: "root", database: databaseName, connectionLimit: 4, timezone: "Z" });
    const [[identity]]: any = await holder.pool.query("SELECT @@socket socket, @@datadir datadir, @@skip_networking isolated, DATABASE() name");
    expect(identity.name).toBe(databaseName); expect(identity.socket).toBe(socketPath); expect(identity.isolated).toBe(1);
    expect(realpathSync(identity.datadir)).toBe(realpathSync("../mysql/data"));
    const chosen = { users: schema.users, stores: schema.stores, subscriptions: schema.subscriptions, subscriptionPlans: schema.subscriptionPlans,
      supportTickets: schema.supportTickets, supportReplies: schema.supportReplies, auditLog: schema.auditLog, backupRuns: schema.backupRuns,
      platformDelegationGrants: schema.platformDelegationGrants, platformDelegationAudit: schema.platformDelegationAudit, platformSubscriptionProposals: schema.platformSubscriptionProposals };
    const require = createRequire(import.meta.url);
    const { generateMySQLDrizzleJson, generateMySQLMigration } = require("drizzle-kit/api");
    const statements = await generateMySQLMigration(await generateMySQLDrizzleJson({}), await generateMySQLDrizzleJson(chosen));
    const [existing]: any = await holder.pool.query("SHOW TABLES");
    if (existing.length) {
      // A rerun may remove ONLY this suite's disposable schema fixtures, never another batch.
      const names = Object.values(chosen).map((t: any) => t[Symbol.for("drizzle:Name")]);
      for (const row of existing) if (!names.includes(Object.values(row)[0])) throw Error("Unexpected table in dedicated B5 lab");
      for (const name of names) await holder.pool.query(`DROP TABLE IF EXISTS \`${name}\``);
    }
    for (const statement of statements) {
      if (!/^(CREATE TABLE|ALTER TABLE|CREATE (?:UNIQUE )?INDEX)\s/i.test(statement.trim())) throw Error("Unexpected fixture DDL");
      await holder.pool.query(statement);
    }
    holder.database = drizzle(holder.pool, { schema, mode: "default", logger: { logQuery(q: string) { holder.queries.push(q); } } });
    await holder.database.insert(schema.stores).values(["store-a", "store-b", "store-disabled"].map(id => ({ id, name: `Synthetic ${id}`, slug: id, ownerOpenId: `${id}-owner`, isActive: id !== "store-disabled" })));
    await holder.database.insert(schema.users).values([ownerId, "delegate", "employee-admin-name", "different-account", "admin-one", "admin-two"].map(id => ({ openId: id, storeId: storeFor(id), role: roleFor(id), username: id === "employee-admin-name" ? "admin" : id,
      displayName: `Synthetic ${id}`, password: "b5-synthetic-credential", isActive: true })));
    await holder.database.insert(schema.subscriptions).values([{ id: "sub-a", storeId: "store-a", plan: "basic", status: "expired" }, { id: "sub-b", storeId: "store-b", plan: "basic", status: "active" }]);
    await holder.database.insert(schema.subscriptionPlans).values({ id: "plan-approved", planKey: "basic", name: "Synthetic approved", status: "approved", annualAmountIQD: 100000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 100, createdBy: ownerId, effectiveFrom: new Date(Date.now() - 86400000) });
    await holder.database.insert(schema.supportTickets).values(["ticket-a", "ticket-unassigned", "ticket-b"].map(id => ({ id, storeId: id === "ticket-b" ? "store-b" : "store-a", storeName: "Synthetic store", openedBy: "synthetic-owner", openedByName: "Synthetic owner", subject: `Synthetic ${id}`, category: "general" })));
    console.log("B5_ISOLATED_SQL_IDENTITY", JSON.stringify(identity), "fixture DDL statements", statements.length);
  }, 60000);
  afterAll(async () => { await holder.pool?.end(); });
  it("owner with user role reaches the real super-admin gate despite disabled store; legacy admin retains rights; employee named admin does not", async () => {
    expect(await gateCaller(ownerId).section()).toEqual({ userId: ownerId });
    expect(await gateCaller("admin-one").section()).toEqual({ userId: "admin-one" });
    await expect(gateCaller("employee-admin-name").section()).rejects.toMatchObject({ code: "FORBIDDEN" });
    const saved = process.env.PLATFORM_OWNER_OPEN_ID_SHA256; process.env.PLATFORM_OWNER_OPEN_ID_SHA256 = "0".repeat(64);
    expect(isPinnedPlatformOwner(ownerId)).toBe(false); process.env.PLATFORM_OWNER_OPEN_ID_SHA256 = saved;
  });
  it("actual users.me verifies non-admin owner without subscription; changed credential and revoked session fail immediately", async () => {
    const user = token(ownerId);
    const context = { req: { headers: {} } as any, res: {} as any, user };
    expect(await usersRouter.createCaller(context).me()).toMatchObject({ openId: ownerId, role: "user", platformOwner: true });
    expect((await usersRouter.createCaller(context).checkSubscription()).status).toBe("active");
    const [ownerSubs] = await holder.pool.query("SELECT COUNT(*) AS n FROM subscriptions WHERE store_id='store-disabled'");
    expect((ownerSubs as any)[0].n).toBe(0);
    await holder.database.update(schema.users).set({ password: "synthetic-changed-password" }).where(eq(schema.users.openId, ownerId));
    await expect(usersRouter.createCaller(context).me()).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
    await holder.database.update(schema.users).set({ password: "b5-synthetic-credential" }).where(eq(schema.users.openId, ownerId));
    await revokeSession(user);
    await expect(usersRouter.createCaller(context).me()).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
    expect(await caller(ownerId).access()).toMatchObject({ owner: true });
  });
  it("owner grants exact templates; employee and legacy admin cannot grant; validates foreign ticket and duration", async () => {
    await expect(caller("employee-admin-name").grant({ delegateId: "delegate", template: "platform_support", storeId: "store-a", ticketId: "ticket-a", reason: "synthetic", expiresAt: future() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("admin-one").whoHasAccess()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller(ownerId).grant({ delegateId: "delegate", template: "platform_support", storeId: "store-a", ticketId: "ticket-b", reason: "synthetic", expiresAt: future() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller(ownerId).grant({ delegateId: "delegate", template: "operations_monitor", storeId: "store-a", reason: "synthetic", expiresAt: new Date(Date.now() + 31 * 86400000) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const previewStart = holder.queries.length;
    const preview = await caller(ownerId).previewGrant({ delegateId: "delegate", template: "platform_support", storeId: "store-a", ticketId: "ticket-a", reason: "Synthetic preview", expiresAt: future() });
    expect(preview.person).toBe("Synthetic delegate"); expect(preview.storeName).toBe("Synthetic store-a");
    expect(holder.queries.slice(previewStart).every(q => q.startsWith("select"))).toBe(true);
    await expect(caller("delegate").previewGrant({ delegateId: "delegate", template: "platform_support", storeId: "store-a", ticketId: "ticket-a", reason: "Synthetic denied preview", expiresAt: future() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const template of ["platform_support", "operations_monitor", "subscriptions_officer"] as const) {
      const result = await caller(ownerId).grant({ delegateId: "delegate", template, storeId: "store-a", ...(template === "platform_support" ? { ticketId: "ticket-a" } : {}), reason: "Synthetic acceptance assignment", expiresAt: future() });
      if (template === "platform_support") support = result.id; else if (template === "operations_monitor") operations = result.id; else subscription = result.id;
    }
    const list = await caller(ownerId).whoHasAccess(); expect(list).toHaveLength(3); expect(list[0]).toHaveProperty("person");
  });
  it("support reads/replies only to its exact assigned ticket and store; switch uses a different fresh account", async () => {
    const input = { grantId: support, storeId: "store-a", ticketId: "ticket-a" };
    expect((await caller("delegate").ticket(input)).ticket.id).toBe("ticket-a");
    await expect(caller("delegate").ticket({ ...input, ticketId: "ticket-unassigned" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("delegate").reply({ ...input, ticketId: "ticket-b", storeId: "store-b", message: "never write", reason: "Synthetic denied" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("different-account").ticket(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("employee-admin-name").ticket(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const reply = await caller("delegate").reply({ ...input, message: "Synthetic scoped response", reason: "Synthetic assigned ticket follow-up" });
    expect((await caller("delegate").ticket(input)).replies[0].id).toBe(reply.id);
    await expect(gateCaller("delegate").section()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("operations is read-only, handles absent backup safely; subscription only reads own scope and writes a separate proposal", async () => {
    const start = holder.queries.length;
    const health = await caller("delegate").operations({ grantId: operations, storeId: "store-a" });
    expect(health.readOnly).toBe(true); expect(health.backup.status).toBe("not_configured");
    expect(holder.queries.slice(start).every(q => q.startsWith("select"))).toBe(true);
    await holder.pool.query("DROP TABLE backup_runs");
    expect((await caller("delegate").operations({ grantId: operations, storeId: "store-a" })).backup.status).toBe("unavailable");
    const input = { grantId: subscription, storeId: "store-a" };
    expect((await caller("delegate").subscription(input)).subscriptions.map((s: any) => s.id)).toEqual(["sub-a"]);
    await expect(caller("delegate").subscription({ ...input, storeId: "store-b" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("delegate").propose({ ...input, subscriptionId: "sub-b", proposedPlanId: "plan-approved", reason: "Synthetic" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const result = await caller("delegate").propose({ ...input, subscriptionId: "sub-a", proposedPlanId: "plan-approved", reason: "Synthetic proposed follow-up" });
    expect(result.status).toBe("proposed");
    const [sub] = await holder.database.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, "sub-a"));
    expect(sub.status).toBe("expired"); expect(sub.plan).toBe("basic");
    expect(holder.queries.some(q => q.includes("renewal_requests"))).toBe(false);
    expect((platformDelegationRouter as any)._def.procedures.approve).toBeUndefined();
    expect((platformDelegationRouter as any)._def.procedures.settle).toBeUndefined();
  });
  it("expiry and revocation deny the very next read and mutation; audit contains actor and reason", async () => {
    await holder.database.update(schema.platformDelegationGrants).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(schema.platformDelegationGrants.id, operations));
    await expect(caller("delegate").operations({ grantId: operations, storeId: "store-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await caller(ownerId).revoke({ grantId: support, reason: "Synthetic immediate revocation" });
    await expect(caller("delegate").ticket({ grantId: support, storeId: "store-a", ticketId: "ticket-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("delegate").reply({ grantId: support, storeId: "store-a", ticketId: "ticket-a", reason: "Synthetic denied next mutation", message: "never write" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const entries = await holder.database.select().from(schema.platformDelegationAudit);
    expect(entries.find((e: any) => e.action === "revoke")).toMatchObject({ actorId: ownerId, reason: "Synthetic immediate revocation" });
  });
  it("fresh account deactivation and actual session revocation block next request", async () => {
    const user = token("delegate"), context = { req: { headers: {} } as any, res: {} as any, user };
    await holder.database.update(schema.users).set({ isActive: false }).where(eq(schema.users.openId, "delegate"));
    await expect(platformDelegationRouter.createCaller(context).access()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await holder.database.update(schema.users).set({ isActive: true }).where(eq(schema.users.openId, "delegate"));
    await revokeSession(user);
    await expect(platformDelegationRouter.createCaller(context).access()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("protects pinned owner identity and last active admin, including competing demotions and hidden store deletion", async () => {
    const change = (id: string, patch: any) => guardedPlatformAccountChange(holder.database, { userId: "admin-one" }, id, patch, "Synthetic security change", async tx => tx.update(schema.users).set(patch).where(eq(schema.users.openId, id)));
    for (const patch of [{ role: "store_admin" }, { isActive: false }, { username: "taken-over" }, { storeId: "store-b" }, { password: "new-credential" }]) {
      await expect(change(ownerId, patch)).rejects.toMatchObject({ code: "FORBIDDEN", message: "PINNED_PLATFORM_OWNER_PROTECTED" });
    }
    await expect(holder.database.transaction((tx: any) => assertPlatformStoreAccountDeletion(tx, "store-disabled"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    const competing = await Promise.allSettled([change("admin-one", { role: "user" }), change("admin-two", { role: "user" })]);
    expect(competing.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(competing.filter(x => x.status === "rejected")).toHaveLength(1);
    const active = await holder.database.select().from(schema.users).where(eq(schema.users.role, "admin")); expect(active).toHaveLength(1);
    await expect(change(active[0].openId, { isActive: false })).rejects.toMatchObject({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
    await expect(holder.database.transaction((tx: any) => assertPlatformStoreAccountDeletion(tx, "store-a"))).rejects.toMatchObject({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
    const audit = await holder.database.select().from(schema.auditLog); expect(audit.some((e: any) => JSON.parse(e.details).reason === "Synthetic security change")).toBe(true);
  });
  it("actual super-admin role/update/status/password/delete paths protect the pinned owner and the last admin", async () => {
    const context = { req: { headers: {} } as any, res: {} as any, user: token(ownerId) };
    const admin = superAdminRouter.createCaller(context);
    const protectedOwner = { code: "FORBIDDEN", message: "PINNED_PLATFORM_OWNER_PROTECTED" };
    await expect(admin.updateUserRole({ userId: ownerId, role: "store_admin" })).rejects.toMatchObject(protectedOwner);
    await expect(admin.updateUser({ userId: ownerId, username: "synthetic-takeover" })).rejects.toMatchObject(protectedOwner);
    await expect(admin.deactivateUser({ userId: ownerId })).rejects.toMatchObject(protectedOwner);
    await expect(admin.toggleUserStatus({ userId: ownerId, isActive: false })).rejects.toMatchObject(protectedOwner);
    const [remaining] = await holder.database.select().from(schema.users).where(eq(schema.users.role, "admin"));
    const other = superAdminRouter.createCaller({ req: { headers: {} } as any, res: {} as any, user: token(remaining.openId) });
    await expect(other.resetPassword({ userId: ownerId, newPassword: "B5-Synthetic-Reset!42" })).rejects.toMatchObject(protectedOwner);
    await expect(admin.updateUserRole({ userId: remaining.openId, role: "user" })).rejects.toMatchObject({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
    await expect(admin.updateUser({ userId: remaining.openId, role: "user" })).rejects.toMatchObject({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
    await expect(other.deleteUser({ userId: ownerId, confirmDelete: true })).rejects.toMatchObject(protectedOwner);
  });
  it("default-OFF delegation does zero optional-table reads and every write fails closed", async () => {
    process.env.PLATFORM_DELEGATION_ENABLED = "0"; const start = holder.queries.length;
    expect(await caller(ownerId).access()).toMatchObject({ enabled: false, grants: [] });
    await expect(caller(ownerId).whoHasAccess()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller(ownerId).previewGrant({ delegateId: "delegate", template: "operations_monitor", storeId: "store-a", reason: "Synthetic OFF", expiresAt: future() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller("delegate").subscription({ grantId: subscription, storeId: "store-a" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(holder.queries).toHaveLength(start);
    delete process.env.PLATFORM_OWNER_ACCESS_ENABLED; expect(isPinnedPlatformOwner(ownerId)).toBe(false);
  });
});
