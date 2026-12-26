import "./v4sessionTestAdapter";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";

/**
 * TRIAL-X: what really happens to a store when its free trial ends.
 * Real routers + real middleware (hasActiveSubscription, permissions, login) on an
 * allowlisted loopback *_test MySQL database with synthetic rows only. The cache is a
 * real in-memory TTL map with the production key/semantics (miss === null).
 * Characterisation: assertions describe CURRENT behaviour, including the defects found.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any, cache: new Map<string, { v: unknown; exp: number }>() }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_t, key) => holder.db[key] }),
  schema: await import("../drizzle/schema"),
  pool: null,
  CACHE_TTL: { SUBSCRIPTION: 60_000, STATS: 30_000, LIST: 10_000 },
  metricsCollector: { recordRequest() {}, recordError() {} },
  queryCache: {
    async get(key: string) { const e = holder.cache.get(key); if (!e || Date.now() > e.exp) { holder.cache.delete(key); return null; } return e.v; },
    async set(key: string, v: unknown, ttl: number) { holder.cache.set(key, { v, exp: Date.now() + ttl }); },
    async invalidate(prefix: string) { for (const k of [...holder.cache.keys()]) if (k.startsWith(prefix)) holder.cache.delete(k); },
    async invalidateAll() { holder.cache.clear(); },
    async setDurable(key: string, v: unknown, ttl: number) { holder.cache.set(key, { v, exp: Date.now() + ttl }); },
    async getDurable(key: string) { const e = holder.cache.get(key); return e && Date.now() <= e.exp ? e.v : null; },
  },
}));

const S = "trx-store-a";
const OWNER = "trx-owner", EMP = "trx-employee", PASS = "Synthetic#Pass1";
const SUB = "trx-sub-trial", TRIAL = "trx-trial-reg";
const DAY = 86_400_000;
const ctxOf = (userId: string, role: string, storeId = S) => ({ req: {} as any, res: { cookie: vi.fn(), clearCookie: vi.fn() } as any, user: { userId, storeId, role, name: userId } });
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function code(p: Promise<unknown>): Promise<string> { try { await p; return "OK"; } catch (e: any) { return `${e.code}:${e.message}`; } }
const setEnd = (ms: number, status = "active") => q("UPDATE subscriptions SET end_date=?, status=? WHERE id=?", [new Date(ms), status, SUB]);

describe.skipIf(!target)("TRIAL-X trial expiry access on allowlisted local MySQL", () => {
  let users: any, perms: any, inv: any, backup: any, superAdmin: any, trial: any, empPerms: any, empInv: any, empUsers: any;
  let subscriptionCheckHandler: any;
  const cleanup = async () => {
    for (const t of ["inventory", "subscriptions", "user_permissions"]) await q(`DELETE FROM ${t} WHERE ${t === "user_permissions" ? "user_id IN (?,?)" : "store_id=?"}`, t === "user_permissions" ? [OWNER, EMP] : [S]);
    await q("DELETE FROM users WHERE openId IN (?,?)", [OWNER, EMP]);
    await q("DELETE FROM trial_registrations WHERE id=?", [TRIAL]);
    await q("DELETE FROM audit_log WHERE store_id=? OR user_id IN (?,?,?)", [S, OWNER, EMP, "trx-super"]);
    await q("DELETE FROM stores WHERE id=?", [S]);
  };
  beforeAll(async () => {
    process.env.JWT_SECRET ||= "synthetic-test-only-jwt-secret-for-trial-expiry-0123456789";
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schemaMod = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 3 }); holder.db = drizzle(holder.pool, { schema: schemaMod, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    await cleanup();
    const bcrypt = (await import("bcryptjs")).default; const hash = await bcrypt.hash(PASS, 4);
    const now = Date.now();
    await q("INSERT INTO stores (id,name,slug,owner_open_id,is_active) VALUES (?,?,?,?,1)", [S, "Synthetic trial store", S, OWNER]);
    await q("INSERT INTO users (openId,username,password,role,store_id,is_active,loginMethod) VALUES (?,?,?,?,?,1,'password'),(?,?,?,?,?,1,'password')",
      [OWNER, OWNER, hash, "store_admin", S, EMP, EMP, hash, "user", S]);
    await q("INSERT INTO subscriptions (id,store_id,plan,status,start_date,end_date) VALUES (?,?,?,?,?,?)", [SUB, S, "trial", "active", new Date(now - 6 * DAY), new Date(now + DAY)]);
    await q("INSERT INTO trial_registrations (id,full_name,phone,store_name,status,trial_end_date,converted_store_id) VALUES (?,?,?,?,?,?,?)", [TRIAL, "Synthetic", "0700000000", "Synthetic trial store", "active", new Date(now + DAY), S]);
    for (let i = 0; i < 3; i++) await q("INSERT INTO inventory (id,store_id,product_type,name,quantity,status) VALUES (?,?,?,?,?,?)", [`trx-inv-${i}`, S, "accessory", `Synthetic item ${i}`, 2, "in_stock"]);
    const ur = await import("./usersRouter");
    users = ur.usersRouter.createCaller(ctxOf(OWNER, "store_admin") as any);
    perms = ur.permissionsRouter.createCaller(ctxOf(OWNER, "store_admin") as any);
    empUsers = ur.usersRouter.createCaller(ctxOf(EMP, "user") as any);
    empPerms = ur.permissionsRouter.createCaller(ctxOf(EMP, "user") as any);
    const ir = (await import("./inventoryRouter")).inventoryRouter;
    inv = ir.createCaller(ctxOf(OWNER, "store_admin") as any); empInv = ir.createCaller(ctxOf(EMP, "user") as any);
    backup = (await import("./backupRouter")).backupDataRouter.createCaller(ctxOf(OWNER, "store_admin") as any);
    superAdmin = (await import("./superAdminRouter")).superAdminRouter.createCaller(ctxOf("trx-super", "admin", "default") as any);
    trial = (await import("./trialRouter")).trialRouter.createCaller(ctxOf("trx-super", "admin", "default") as any);
    subscriptionCheckHandler = (await import("./scheduledSubscriptionCheck")).subscriptionCheckHandler;
  }, 60_000);
  afterAll(async () => { await cleanup().catch(() => undefined); await holder.pool?.end(); });

  const login = (username: string) => users.login({ username, password: PASS });

  it("1. during the trial: login, data and status all work", async () => {
    expect((await login(OWNER)).success).toBe(true);
    expect((await users.checkSubscription()).status).toBe("active");
    expect((await inv.listAvailable()).length).toBe(3);
    expect(await code(empPerms.get())).toBe("OK");
  });

  it("2. trial ends by time: expiry is immediate even with a warm 60s cache", async () => {
    await inv.listAvailable(); // warm sub:<store> cache with the live row
    await setEnd(Date.now() + 1000); holder.cache.clear(); await inv.listAvailable(); // cached row ends in ~1s (MySQL rounds to whole seconds)
    await new Promise((r) => setTimeout(r, 2600));
    expect(holder.cache.has(`sub:${S}`)).toBe(true); // still cached
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
  });

  it("3. after expiry: owner AND employee can still log in (session cookie issued)", async () => {
    const cookieSpy = vi.fn();
    const ur = await import("./usersRouter");
    const fresh = ur.usersRouter.createCaller({ req: {} as any, res: { cookie: cookieSpy } as any, user: null } as any);
    const owner = await fresh.login({ username: OWNER, password: PASS });
    expect(owner.success).toBe(true); expect(owner.user.role).toBe("store_admin");
    const emp = await fresh.login({ username: EMP, password: PASS });
    expect(emp.success).toBe(true); expect(emp.user.role).toBe("user");
    expect(cookieSpy).toHaveBeenCalledTimes(2);
  });

  it("4. after expiry: session endpoints answer, every data endpoint is closed", async () => {
    expect((await users.checkSubscription()).status).toBe("expired");
    expect((await users.me()).openId).toBe(OWNER);
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
    expect(await code(empInv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
    expect(await code(backup.export())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED"); // owner cannot export own data
    expect(await code(perms.get())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
    expect(await code(empPerms.get())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED"); // employee screen depends on this (see UI test)
  });

  it("5. D2 fixed: owner and employee can still sign out of an expired store (session revoked, cookie cleared)", async () => {
    const ur = await import("./usersRouter");
    for (const [id, role] of [[OWNER, "store_admin"], [EMP, "user"]] as const) {
      const c = ctxOf(id, role);
      expect(await code(ur.usersRouter.createCaller(c as any).logout())).toBe("OK");
      expect(c.res.clearCookie).toHaveBeenCalledTimes(1);
      expect(holder.cache.has(`session:not-before:user:${id}`)).toBe(true); // all sessions of this user revoked
    }
    // the gate still closes data: signing out is the only thing that opened
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
  });

  it("6. super admin and root are never blocked", async () => {
    const ir = (await import("./inventoryRouter")).inventoryRouter;
    expect(await code(ir.createCaller(ctxOf("trx-root", "root") as any).listAvailable())).toBe("OK");
    expect(await code(ir.createCaller(ctxOf("trx-admin", "admin") as any).listAvailable())).toBe("OK");
  });

  it("7. scheduled check marks the row expired and deletes nothing", async () => {
    const before = (await q("SELECT COUNT(*) n FROM inventory WHERE store_id=?", [S]))[0].n;
    const out: any = {}; const res = { json: (b: unknown) => { out.body = b; }, status: () => res } as any;
    await subscriptionCheckHandler({ headers: {} } as any, res);
    expect((await q("SELECT status FROM subscriptions WHERE id=?", [SUB]))[0].status).toBe("expired");
    expect((await q("SELECT COUNT(*) n FROM inventory WHERE store_id=?", [S]))[0].n).toBe(before);
    expect((await q("SELECT is_active FROM stores WHERE id=?", [S]))[0].is_active).toBe(1);
    expect((await q("SELECT COUNT(*) n FROM users WHERE store_id=? AND is_active=1", [S]))[0].n).toBe(2);
  });

  it("8. trial page status does not drive access: 'active' or 'converted' does not reopen", async () => {
    await trial.updateStatus({ id: TRIAL, status: "converted" });
    holder.cache.clear();
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
  });

  it("9. status dropdown 'active' alone does not reopen an ended period", async () => {
    await superAdmin.updateSubscription({ id: SUB, status: "active" });
    holder.cache.clear();
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_EXPIRED");
  });

  it("10. renewal by days restores access immediately with all data intact", async () => {
    await q("UPDATE subscriptions SET status='expired' WHERE id=?", [SUB]);
    await inv.listAvailable().catch(() => undefined); // warm cache with the expired row
    const r = await superAdmin.adjustSubscriptionDuration({ id: SUB, days: 30 });
    expect(new Date(r.newEndDate).getTime()).toBeGreaterThan(Date.now());
    expect((await q("SELECT status FROM subscriptions WHERE id=?", [SUB]))[0].status).toBe("active");
    expect((await inv.listAvailable()).length).toBe(3);
    expect((await users.checkSubscription()).status).toBe("active");
    expect(await code(empPerms.get())).toBe("OK");
    expect(await code(users.logout())).toBe("OK");
  });

  it("11. D3 fixed: freeze / cancel / reactivate via the status dropdown apply immediately (warm cache)", async () => {
    await inv.listAvailable(); // warm cache: live row
    expect(holder.cache.has(`sub:${S}`)).toBe(true);
    await superAdmin.updateSubscription({ id: SUB, status: "suspended" });
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_SUSPENDED");
    expect((await users.checkSubscription()).status).toBe("suspended");
    await superAdmin.updateSubscription({ id: SUB, status: "cancelled" });
    expect(await code(inv.listAvailable())).toBe("FORBIDDEN:SUBSCRIPTION_CANCELLED");
    await superAdmin.updateSubscription({ id: SUB, status: "active" }); // end date is still in the future
    expect((await inv.listAvailable()).length).toBe(3);
  });

  it("11b. D3: notes-only edits keep working and an unknown id changes nothing", async () => {
    await superAdmin.updateSubscription({ id: SUB, notes: "synthetic note" });
    expect((await q("SELECT notes, status FROM subscriptions WHERE id=?", [SUB]))[0]).toEqual({ notes: "synthetic note", status: "active" });
    expect(await code(superAdmin.updateSubscription({ id: "trx-missing", status: "suspended" }))).toBe("OK");
    expect((await inv.listAvailable()).length).toBe(3);
  });

  it("12. a store with no subscription row has full access (by design)", async () => {
    await q("DELETE FROM subscriptions WHERE id=?", [SUB]); holder.cache.clear();
    expect((await users.checkSubscription()).status).toBe("active");
    expect((await inv.listAvailable()).length).toBe(3);
  });
});
