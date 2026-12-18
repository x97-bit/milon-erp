import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  select: vi.fn(), session: vi.fn(async () => true), cacheGet: vi.fn(), cacheSet: vi.fn(),
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: h.select, insert: () => { throw new Error("DB WRITE FORBIDDEN"); }, update: () => { throw new Error("DB WRITE FORBIDDEN"); } },
  queryCache: { get: h.cacheGet, set: h.cacheSet, invalidate: vi.fn() }, CACHE_TTL: {}, metricsCollector: {},
}));
vi.mock("./auth", () => ({
  isSessionActive: h.session, credentialVersion: () => "synthetic-version",
  credentialsMatch: (a: string, b: string) => a === b,
}));
import { router } from "./trpc";
import { backupMonitoringProcedures } from "./backupMonitoringRouter";
const testRouter = router(backupMonitoringProcedures);
function user(role = "admin", userId = "admin-a") { return { userId, role, storeId: "synthetic-expired-store", credentialVersion: "synthetic-version", name: "SYNTHETIC" }; }
function caller(principal: any = user()) { return testRouter.createCaller({ req: { headers: {} }, res: {}, user: principal } as any); }
beforeEach(() => {
  vi.clearAllMocks(); h.session.mockResolvedValue(true);
  h.cacheGet.mockImplementation(async (key: string) => key.startsWith("principal:") ? user("admin", key.slice(10)) : null);
  h.select.mockImplementation(() => {
    const c: any = {}; for (const method of ["from", "where", "orderBy", "limit"]) c[method] = () => c;
    c.then = (yes: any, no: any) => Promise.resolve([]).then(yes, no); return c;
  });
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NETWORK FORBIDDEN"); }));
});
afterEach(() => vi.unstubAllGlobals());
describe("B4 backup monitoring preserves real tRPC authorization", () => {
  it("authenticated platform admin reads without consulting expired store subscription", async () => {
    await expect(caller().backupMonitoring()).resolves.toMatchObject({ ok: false, lastAttempt: null });
    expect(h.select).toHaveBeenCalledTimes(4); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["user", "store_admin"])("%s is denied before monitoring reads", async role => {
    h.cacheGet.mockResolvedValue(user(role));
    await expect(caller(user(role)).backupMonitoring()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.select).not.toHaveBeenCalled();
  });
  it("unauthenticated visitor is denied before DB access", async () => {
    await expect(caller(null).backupMonitoring()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.select).not.toHaveBeenCalled();
  });
  it("revoked session fails on the next read with no backup rows", async () => {
    h.session.mockResolvedValue(false);
    await expect(caller().backupMonitoring()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(h.select).not.toHaveBeenCalled();
  });
  it("account change cannot reuse another cached principal", async () => {
    h.cacheGet.mockResolvedValue(user("store_admin", "switched-account"));
    await expect(caller().backupMonitoring()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(h.select).not.toHaveBeenCalled();
  });
});
