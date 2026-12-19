import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  storeId: "store-a",
  subscriptions: [] as any[],
  principalOverrides: {} as Record<string, unknown>,
  cache: new Map<string, unknown>(),
  reads: [] as Array<{ table: string; condition: any }>,
  writes: [] as Array<{ operation: string; table: string; values: any }>,
  failSubscriptions: false,
  failStoreName: false,
  sessionActive: true,
  invalidate: vi.fn(), select: vi.fn(), insert: vi.fn(), update: vi.fn(),
  quote: vi.fn(), isSessionActive: vi.fn(), protectedBody: vi.fn(),
}));

vi.mock("drizzle-orm", async (importOriginal) => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (column: any, value: any) => ({ column, value }),
}));
vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update },
  schema: await import("../drizzle/schema"),
  queryCache: {
    get: async (key: string) => mocks.cache.has(key) ? mocks.cache.get(key) : null,
    set: async (key: string, value: unknown) => { mocks.cache.set(key, value); },
    invalidate: mocks.invalidate,
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 }, metricsCollector: {},
}));
// No auth keys, database, Redis, tokens or external services. Keep actual tRPC
// and live-principal middleware; mock only credentials and revocation dependencies.
vi.mock("./auth", () => ({
  credentialVersion: (value: unknown) => `bound:${value}`,
  credentialsMatch: (a: unknown, b: unknown) => a === b,
  isSessionActive: mocks.isSessionActive,
  hashPassword: vi.fn(), verifyPassword: vi.fn(), generateToken: vi.fn(),
  setSessionCookie: vi.fn(), clearSessionCookie: vi.fn(), checkLoginRateLimit: vi.fn(),
  resetLoginRateLimit: vi.fn(), logAuditEvent: vi.fn(), getRealClientIp: vi.fn(),
  revokePrincipalSessions: vi.fn(), revokeSession: vi.fn(),
}));
vi.mock("./agentSubscriptionPlans", () => ({ quoteApprovedAgentSubscription: mocks.quote }));
vi.mock("./scheduledBackup", () => ({ assessRestoreDrillHealth: vi.fn() }));
vi.mock("./middleware/security", () => ({
  blockIP: vi.fn(), getBlockedIPs: vi.fn(), rescanRecordedRequest: vi.fn(), unblockIP: vi.fn(),
}));
vi.mock("./storeHardDelete", () => ({ hardDeleteStoreData: vi.fn() }));

const { usersRouter } = await import("./usersRouter");
const { superAdminRouter } = await import("./superAdminRouter");
const { router, protectedProcedure } = await import("./trpc");
const protectedRouter = router({ storeData: protectedProcedure.query(({ ctx }) => {
  mocks.protectedBody(); return ctx.user.storeId;
}) });

const NOW = new Date("2026-12-09T19:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const past = new Date(NOW.getTime() - DAY);
const future = new Date(NOW.getTime() + DAY);
function context(role = "store_admin", storeId = mocks.storeId) {
  return { req: { headers: {}, socket: {} } as any, res: {} as any,
    user: { userId: `${role}-a`, storeId, role, name: "Synthetic actor", credentialVersion: "bound:synthetic-hash" } };
}
function row(overrides: Record<string, unknown> = {}) {
  return { id: "sub-a", storeId: mocks.storeId, plan: "trial", status: "active",
    startDate: new Date(NOW.getTime() - 4 * DAY), endDate: past,
    createdAt: new Date(NOW.getTime() - 4 * DAY), updatedAt: new Date(NOW.getTime() - 4 * DAY),
    amount: "0", currency: "IQD", notes: "INTERNAL: synthetic customer/contact and staff-review note", ...overrides };
}
function selectChain(selection: any): any {
  let table: any;
  let condition: any;
  const execute = async () => {
    const name = getTableName(table);
    mocks.reads.push({ table: name, condition });
    if (name === "users") {
      const role = String(condition.value).replace(/-a$/, "");
      return [{ userId: condition.value, storeId: mocks.storeId, role, name: "Synthetic live name",
        username: "synthetic", userActive: true, storeActive: true, password: "synthetic-hash", ...mocks.principalOverrides }];
    }
    if (name === "stores") {
      if (mocks.failStoreName) throw new Error("synthetic name lookup unavailable");
      return [{ id: mocks.storeId, name: "Synthetic store", isActive: true }];
    }
    if (name === "subscriptions") {
      if (mocks.failSubscriptions) throw new Error("synthetic subscription read unavailable");
      const field = condition.column.name === "id" ? "id" : "storeId";
      const rows = mocks.subscriptions.filter(r => r[field] === condition.value);
      return selection?.storeId ? rows.map(r => ({ storeId: r.storeId })) : rows;
    }
    // Status verification must not consult a mutable plan catalog.
    throw new Error(`Unexpected synthetic read: ${name}`);
  };
  const chain: any = { from: (value: any) => { table = value; return chain; }, leftJoin: () => chain,
    where: (value: any) => { condition = value; return chain; }, orderBy: () => chain, limit: () => execute(),
    then: (resolve: any, reject: any) => execute().then(resolve, reject) };
  return chain;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); vi.clearAllMocks();
  mocks.subscriptions = []; mocks.principalOverrides = {}; mocks.storeId = "store-a";
  mocks.cache.clear(); mocks.reads.length = 0; mocks.writes.length = 0;
  mocks.failSubscriptions = false; mocks.failStoreName = false; mocks.sessionActive = true;
  mocks.isSessionActive.mockImplementation(async () => mocks.sessionActive);
  mocks.select.mockImplementation(selectChain);
  mocks.invalidate.mockImplementation(async (prefix: string) => {
    for (const key of mocks.cache.keys()) if (key.startsWith(prefix)) mocks.cache.delete(key);
  });
  mocks.insert.mockImplementation((table: any) => ({ values: async (values: any) => {
    const name = getTableName(table); mocks.writes.push({ operation: "insert", table: name, values });
    if (name === "subscriptions") mocks.subscriptions.push(values);
  } }));
  mocks.update.mockImplementation((table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
    const name = getTableName(table); mocks.writes.push({ operation: "update", table: name, values });
    if (name === "subscriptions") for (const r of mocks.subscriptions) if (r.id === condition.value) Object.assign(r, values);
  } }) }));
  mocks.quote.mockResolvedValue({ maxUsers: 5, maxProducts: 1000, maxMonthlySales: 5000, storageQuotaMB: 1024, amountIQD: 25_000 });
});
afterEach(() => { vi.useRealTimers(); });
async function verifyAndGate(status: string, message: string) {
  const ctx = context();
  const result = await usersRouter.createCaller(ctx).checkSubscription();
  expect(result).toMatchObject({ status, actorId: "store_admin-a", storeId: "store-a", audience: "owner", reason: null });
  await expect(protectedRouter.createCaller(ctx).storeData()).rejects.toMatchObject({ code: "FORBIDDEN", message });
  expect(mocks.protectedBody).not.toHaveBeenCalled(); expect(mocks.writes).toHaveLength(0);
  return result;
}

describe("Batch 1 server-confirmed subscription contract", () => {
  it.each([["store_admin", "owner"], ["user", "employee"]])("binds %s to live server identity and only its own store", async (role, audience) => {
    mocks.subscriptions = [row(), row({ id: "other", storeId: "store-b", endDate: future })];
    const result = await usersRouter.createCaller(context(role)).checkSubscription();
    expect(result).toEqual({ actorId: `${role}-a`, storeId: "store-a", audience, expiryOrigin: "trial",
      status: "expired", endDate: past, storeName: "Synthetic store", reason: null });
    expect(mocks.reads.filter(r => r.table === "subscriptions").every(r => r.condition.value === "store-a")).toBe(true);
    expect(JSON.stringify(result)).not.toContain("INTERNAL"); expect(mocks.writes).toHaveLength(0);
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });
  it("ignores unparsed client identity/scope/origin input", async () => {
    mocks.subscriptions = [row()];
    const result = await (usersRouter.createCaller(context()).checkSubscription as any)({ actorId: "victim", storeId: "store-b", audience: "platform", expiryOrigin: "paid" });
    expect(result).toMatchObject({ actorId: "store_admin-a", storeId: "store-a", audience: "owner", expiryOrigin: "trial" });
    expect(mocks.reads.filter(r => r.table === "subscriptions")).toHaveLength(1);
    expect(mocks.reads.find(r => r.table === "subscriptions")?.condition.value).toBe("store-a");
  });
  it.each(["suspended", "cancelled"])("keeps %s before an already-past end and never publishes notes", async status => {
    mocks.subscriptions = [row({ status })];
    await verifyAndGate(status, status === "suspended" ? "SUBSCRIPTION_SUSPENDED" : "SUBSCRIPTION_CANCELLED");
  });
  it.each([future, null, "not-a-date", past])("honors raw expired despite a legacy end date %s", async endDate => {
    mocks.subscriptions = [row({ status: "expired", endDate, plan: "legacy" })];
    const result = await verifyAndGate("expired", "SUBSCRIPTION_EXPIRED");
    expect(result.expiryOrigin).toBe("unknown"); expect(result.endDate).toEqual(endDate === "not-a-date" ? null : endDate);
  });
  it.each([{ endDate: "not-a-date" }, { endDate: "" }, { endDate: new Date("invalid") }, { endDate: 0 },
    { status: "legacy-unrecognized", endDate: future }, { status: null, endDate: null }])("fails closed without calling malformed evidence expired/active: %j", async overrides => {
    mocks.subscriptions = [row(overrides)];
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "SUBSCRIPTION_UNVERIFIABLE" });
    await expect(protectedRouter.createCaller(context()).storeData()).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "SUBSCRIPTION_UNVERIFIABLE" });
    expect(mocks.protectedBody).not.toHaveBeenCalled(); expect(mocks.writes).toHaveLength(0);
  });
  it.each([null, future])("preserves a valid active row with end %s", async endDate => {
    mocks.subscriptions = [row({ endDate })];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", endDate });
    await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a"); expect(mocks.writes).toHaveLength(0);
  });
  it("retains the 72h saved trial and strict past-date boundary, without rewriting dates", async () => {
    const startDate = new Date(NOW.getTime() - 72 * HOUR);
    mocks.subscriptions = [row({ startDate, endDate: NOW })];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", endDate: NOW, expiryOrigin: "trial" });
    await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a");
    mocks.protectedBody.mockClear(); vi.setSystemTime(new Date(NOW.getTime() + 1));
    await verifyAndGate("expired", "SUBSCRIPTION_EXPIRED");
    expect(mocks.subscriptions[0].endDate.getTime() - mocks.subscriptions[0].startDate.getTime()).toBe(72 * HOUR);
  });
  it("does not replace a legacy extended trial's saved period", async () => {
    mocks.subscriptions = [row({ startDate: new Date(NOW.getTime() - 3 * DAY), endDate: new Date(NOW.getTime() + 4 * DAY) })];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", expiryOrigin: "trial", endDate: new Date(NOW.getTime() + 4 * DAY) });
    expect(mocks.writes).toHaveLength(0);
  });
  it("preserves the no-subscription-row policy", async () => {
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toEqual({ actorId: "store_admin-a", storeId: "store-a", audience: "owner", expiryOrigin: "unknown", status: "active", reason: null, endDate: null, storeName: "Synthetic store" });
    await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a"); expect(mocks.writes).toHaveLength(0);
  });
  it.each(["admin", "root"])("preserves %s platform exemption and complete contract", async role => {
    mocks.subscriptions = [row({ status: "cancelled" })];
    await expect(usersRouter.createCaller(context(role)).checkSubscription()).resolves.toMatchObject({ actorId: `${role}-a`, storeId: "store-a", audience: "platform", expiryOrigin: "unknown", status: "active", reason: null, endDate: null, storeName: null });
    await expect(protectedRouter.createCaller(context(role)).storeData()).resolves.toBe("store-a");
    expect(mocks.reads.some(r => r.table === "subscriptions")).toBe(false); expect(mocks.writes).toHaveLength(0);
  });
  it("preserves default/unassigned store policy", async () => {
    for (const storeId of ["default", ""]) {
      mocks.storeId = storeId;
      mocks.cache.clear();
      await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", storeId, audience: "owner", expiryOrigin: "unknown" });
      await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe(storeId);
    }
    expect(mocks.reads.some(r => r.table === "subscriptions")).toBe(false);
  });
  it("uses the existing effective-row picker for renewed multi-row stores", async () => {
    const renewal = row({ id: "renewal", endDate: future, createdAt: NOW, updatedAt: NOW });
    mocks.subscriptions = [row({ status: "expired" }), renewal];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", endDate: future });
    await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a");
  });
  it("retains an administrative blocker newer than a live renewal", async () => {
    mocks.subscriptions = [row({ id: "renewal", endDate: future, createdAt: new Date(NOW.getTime() - HOUR) }), row({ status: "suspended", updatedAt: NOW })];
    await verifyAndGate("suspended", "SUBSCRIPTION_SUSPENDED");
  });
  it.each([{ amount: "25000", currency: "IQD" }, { amount: "0", currency: "USD", createdAt: "legacy-date" },
    { amount: "old-price", currency: null, notes: "repriced catalog after legitimate basic sale" }])("labels persisted basic paid without receipt/catalog/price dependencies: %j", async overrides => {
    mocks.subscriptions = [row({ plan: "basic", ...overrides })];
    const result = await verifyAndGate("expired", "SUBSCRIPTION_EXPIRED"); expect(result.expiryOrigin).toBe("paid");
    expect(mocks.reads.some(r => r.table === "subscription_plans")).toBe(false);
  });
  it.each(["free", "pro", "enterprise", "legacy", null])("leaves unverified legacy plan %s unknown regardless of duration/notes/amount", async plan => {
    mocks.subscriptions = [row({ plan, amount: "300000", notes: "paid approved trial 365 days" })];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "expired", expiryOrigin: "unknown", reason: null });
    expect(mocks.reads.some(r => r.table === "subscription_plans")).toBe(false); expect(mocks.writes).toHaveLength(0);
  });
  it("keeps a fresh read failure distinct from active/expired and mutates no cache", async () => {
    mocks.failSubscriptions = true; mocks.cache.set("sub:store-a", row({ endDate: future }));
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(mocks.invalidate).not.toHaveBeenCalled(); expect(mocks.writes).toHaveLength(0);
  });
  it("fails protected data closed on subscription database failure", async () => {
    mocks.failSubscriptions = true; const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { await expect(protectedRouter.createCaller(context()).storeData()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); }
    finally { log.mockRestore(); }
    expect(mocks.protectedBody).not.toHaveBeenCalled(); expect(mocks.writes).toHaveLength(0);
  });
  it("preserves the optional store-name lookup without publishing internal subscription notes", async () => {
    mocks.subscriptions = [row()]; mocks.failStoreName = true;
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "expired", storeName: null, reason: null });
  });
  it.each([{ userActive: false }, { role: "user" }, { storeId: "store-b" }])("requires a live unchanged principal before verification: %j", async overrides => {
    mocks.principalOverrides = overrides;
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.reads.some(r => r.table === "subscriptions")).toBe(false);
  });
  it("preserves the existing disabled-store identity gate rather than granting a new exception", async () => {
    mocks.principalOverrides = { storeActive: false };
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toMatchObject({ code: "FORBIDDEN", message: "STORE_DISABLED" });
    await expect(protectedRouter.createCaller(context()).storeData()).rejects.toMatchObject({ code: "FORBIDDEN", message: "STORE_DISABLED" });
    expect(mocks.reads.some(r => r.table === "subscriptions")).toBe(false);
    expect(mocks.protectedBody).not.toHaveBeenCalled();
  });
  it("keeps revoked or missing identity separate from subscription expiry", async () => {
    mocks.sessionActive = false;
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
    await expect(usersRouter.createCaller({ ...context(), user: null }).checkSubscription()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.reads.some(r => r.table === "subscriptions")).toBe(false);
  });
});

describe("Batch 1 renewal cache coherence via actual admin and user callers", () => {
  it("always reads fresh rows for verification instead of a stale entitlement cache, without changing that cache", async () => {
    mocks.cache.set("sub:store-a", row({ status: "expired" })); mocks.subscriptions = [row({ endDate: future })];
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active" });
    expect(mocks.reads.filter(r => r.table === "subscriptions")).toHaveLength(1);
    expect(mocks.cache.get("sub:store-a")).toMatchObject({ status: "expired" });
    expect(mocks.invalidate).not.toHaveBeenCalled(); expect(mocks.writes).toHaveLength(0);
  });
  it("actual admin duration renewal invalidates entitlement then same-session verification/work succeeds", async () => {
    mocks.subscriptions = [row({ status: "expired" })]; const owner = context();
    await expect(protectedRouter.createCaller(owner).storeData()).rejects.toMatchObject({ message: "SUBSCRIPTION_EXPIRED" });
    mocks.cache.set("sub:store-b", row({ storeId: "store-b" }));
    await expect(superAdminRouter.createCaller(context("admin")).adjustSubscriptionDuration({ id: "sub-a", days: 30 })).resolves.toMatchObject({ success: true });
    expect(mocks.invalidate).toHaveBeenCalledWith("sub:store-a"); expect(mocks.cache.has("sub:store-b")).toBe(true);
    await expect(usersRouter.createCaller(owner).checkSubscription()).resolves.toMatchObject({ status: "active" });
    await expect(protectedRouter.createCaller(owner).storeData()).resolves.toBe("store-a");
    expect(mocks.writes.every(w => ["subscriptions", "stores", "audit_log"].includes(w.table))).toBe(true);
    expect(mocks.writes.some(w => /payment|commission/.test(w.table))).toBe(false);
  });
  it("actual admin subscription creation drops only the target entitlement after existing writes", async () => {
    mocks.subscriptions = [row({ status: "expired" })]; mocks.cache.set("sub:store-a", row({ status: "expired" }));
    mocks.cache.set("sub:store-b", row({ storeId: "store-b" })); const owner = context();
    await expect(superAdminRouter.createCaller(context("admin")).createSubscription({ storeId: "store-a", plan: "basic", months: 1 })).resolves.toMatchObject({ success: true });
    expect(mocks.cache.has("sub:store-a")).toBe(false); expect(mocks.cache.has("sub:store-b")).toBe(true);
    expect(mocks.invalidate.mock.calls).toEqual([["sub:store-a"]]);
    await expect(usersRouter.createCaller(owner).checkSubscription()).resolves.toMatchObject({ status: "active", expiryOrigin: "paid" });
    await expect(protectedRouter.createCaller(owner).storeData()).resolves.toBe("store-a");
    expect(mocks.writes.map(w => w.table)).toEqual(["subscriptions", "audit_log"]);
  });
  it("actual admin direct end-date renewal invalidates before protected work resumes", async () => {
    mocks.subscriptions = [row({ status: "expired" })]; mocks.cache.set("sub:store-a", row({ status: "expired" }));
    await superAdminRouter.createCaller(context("admin")).setSubscriptionEndDate({ id: "sub-a", endDate: future.toISOString() });
    expect(mocks.invalidate).toHaveBeenCalledWith("sub:store-a");
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", endDate: future });
    await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a");
    expect(mocks.writes.some(w => /payment|commission/.test(w.table))).toBe(false);
  });
  it.each(["suspended", "cancelled", "active"])("actual admin dropdown %s remains immediately consistent", async status => {
    mocks.subscriptions = [row({ endDate: future })]; await protectedRouter.createCaller(context()).storeData();
    await superAdminRouter.createCaller(context("admin")).updateSubscription({ id: "sub-a", status: status as any });
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status });
    if (status === "active") await expect(protectedRouter.createCaller(context()).storeData()).resolves.toBe("store-a");
    else await expect(protectedRouter.createCaller(context()).storeData()).rejects.toMatchObject({ message: status === "suspended" ? "SUBSCRIPTION_SUSPENDED" : "SUBSCRIPTION_CANCELLED" });
    expect(mocks.writes.some(w => /payment|commission/.test(w.table))).toBe(false);
  });
});
