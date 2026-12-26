import "./v4sessionTestAdapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  durableGet: vi.fn(), cacheGet: vi.fn(), cacheSet: vi.fn(), select: vi.fn(),
  reads: [] as string[],
  storeRead: vi.fn(), subscriptionRead: vi.fn(),
}));
vi.mock("drizzle-orm", async (original) => ({
  ...await original<typeof import("drizzle-orm")>(),
  eq: (column: unknown, value: unknown) => ({ column, value }),
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: mocks.select },
  queryCache: { getDurable: mocks.durableGet, get: mocks.cacheGet, set: mocks.cacheSet, invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 }, metricsCollector: {},
}));

const { isSessionActive, credentialVersion, generateToken, verifyToken } = await import("./auth");
const { usersRouter } = await import("./usersRouter");
const { router, protectedProcedure, superAdminProcedure } = await import("./trpc");
const body = vi.fn();
const guardRouter = router({
  read: protectedProcedure.query(() => { body(); return true; }),
  adminRead: superAdminProcedure.query(() => { body(); return true; }),
});
const password = "synthetic-current-password-hash";
function token(overrides: Record<string, unknown> = {}) {
  return { userId: "perf-user", storeId: "perf-store", role: "store_admin", name: "Synthetic owner",
    sessionId: "perf-session", sessionIssuedAt: 100, credentialVersion: credentialVersion(password), ...overrides };
}
function context(overrides: Record<string, unknown> = {}) {
  return { req: { headers: {}, socket: {} } as any, res: {} as any, user: token(overrides) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function selectChain() {
  let table: any;
  let condition: any;
  const execute = () => {
    const name = getTableName(table);
    mocks.reads.push(name);
    expect(condition.value).toBe("perf-store");
    if (name === "stores") return mocks.storeRead();
    if (name === "subscriptions") return mocks.subscriptionRead();
    throw new Error(`Unexpected database read: ${name}`);
  };
  const chain: any = { from: (value: any) => { table = value; return chain; },
    where: (value: any) => { condition = value; return chain; },
    limit: () => execute(), then: (yes: any, no: any) => Promise.resolve().then(execute).then(yes, no) };
  return chain;
}
const activeSubscription = () => ({ id: "subscription-a", storeId: "perf-store", plan: "trial", status: "active",
  startDate: new Date(Date.now() - 1000), endDate: new Date(Date.now() + 60_000),
  createdAt: new Date(Date.now() - 1000), updatedAt: new Date(Date.now() - 1000) });

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "server-performance-hermetic-test-secret");
  vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "0");
  vi.stubEnv("PLATFORM_ACCOUNT_GUARDS_ENABLED", "0");
  vi.clearAllMocks(); mocks.reads.length = 0;
  mocks.durableGet.mockResolvedValue(null);
  mocks.cacheGet.mockImplementation(async (key: string) => key.startsWith("principal:") ? token() : { status: "active" });
  mocks.cacheSet.mockResolvedValue(undefined);
  mocks.select.mockImplementation(selectChain);
  mocks.storeRead.mockResolvedValue([{ name: "Synthetic store" }]);
  mocks.subscriptionRead.mockImplementation(async () => [activeSubscription()]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("independent durable session reads", () => {
  it("starts both reads before either completes and waits for both before accepting", async () => {
    const principal = deferred<number | null>(), session = deferred<boolean | null>();
    mocks.durableGet.mockImplementation((key: string) => key.includes("not-before") ? principal.promise : session.promise);
    let settled = false;
    const result = isSessionActive(token()).then(value => { settled = true; return value; });
    expect(mocks.durableGet.mock.calls.map(call => call[0])).toEqual([
      "session:not-before:user:perf-user", "session:revoked:user:perf-session",
    ]);
    principal.resolve(null); await Promise.resolve(); await Promise.resolve();
    expect(settled).toBe(false);
    session.resolve(null); await expect(result).resolves.toBe(true);
  });

  it.each(["not-before", "revoked"])("fails closed if the %s Redis lookup errors", async failingKey => {
    mocks.durableGet.mockImplementation(async (key: string) => {
      if (key.includes(failingKey)) throw new Error("synthetic Redis outage");
      return null;
    });
    await expect(isSessionActive(token())).resolves.toBe(false);
    expect(mocks.durableGet).toHaveBeenCalledTimes(2);
  });

  it.each(["not-before", "revoked"])("never ignores a known revocation when %s fails during rollback", async failingKey => {
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    mocks.durableGet.mockImplementation(async (key: string) => {
      if (key.includes(failingKey)) throw new Error("synthetic Redis outage");
      return key.includes("not-before") ? 100 : true;
    });
    await expect(isSessionActive(token({ sessionIssuedAt: 99 }))).resolves.toBe(false);
  });
  it.each([99, 100, undefined, NaN, Infinity])("rejects a principal revoked at 100 with issuance %s", async sessionIssuedAt => {
    mocks.durableGet.mockImplementation(async (key: string) => key.includes("not-before") ? 100 : null);
    await expect(isSessionActive(token({ sessionIssuedAt }))).resolves.toBe(false);
  });
  it("accepts a post-revocation login but rejects a specifically revoked session", async () => {
    mocks.durableGet.mockImplementation(async (key: string) => key.includes("not-before") ? 100 : null);
    await expect(isSessionActive(token({ sessionIssuedAt: 101 }))).resolves.toBe(true);
    mocks.durableGet.mockImplementation(async (key: string) => key.includes("not-before") ? null : true);
    await expect(isSessionActive(token())).resolves.toBe(false);
  });
  it("performs only one read for legacy tokens and preserves principal-wide revocation", async () => {
    await expect(isSessionActive(token({ sessionId: undefined, sessionIssuedAt: undefined }))).resolves.toBe(true);
    expect(mocks.durableGet).toHaveBeenCalledTimes(1);
    mocks.durableGet.mockResolvedValue(100);
    await expect(isSessionActive(token({ sessionId: undefined, sessionIssuedAt: undefined }))).resolves.toBe(false);
  });
  it("keeps agent revocation keys isolated", async () => {
    await expect(isSessionActive(token(), "agent")).resolves.toBe(true);
    expect(mocks.durableGet.mock.calls.map(call => call[0])).toEqual([
      "session:not-before:agent:perf-user", "session:revoked:agent:perf-session",
    ]);
  });
  it("does not reuse acceptance in another call or share session identity", async () => {
    await expect(isSessionActive(token())).resolves.toBe(true);
    mocks.durableGet.mockImplementation(async (key: string) => key.endsWith(":perf-session") ? true : null);
    await expect(isSessionActive(token())).resolves.toBe(false);
    await expect(isSessionActive(token({ sessionId: "fresh-session" }))).resolves.toBe(true);
    expect(mocks.durableGet).toHaveBeenCalledTimes(6);
  });
  it("keeps JWT signature/expiry verification unchanged", () => {
    expect(verifyToken(generateToken(token()))).toMatchObject({ userId: "perf-user" });
    const expired = jwt.sign(token(), process.env.JWT_SECRET!, { algorithm: "HS256", expiresIn: -1,
      issuer: "milon-sales-tracker", audience: "milon-app" });
    expect(verifyToken(expired)).toBeNull();
    expect(verifyToken("invalid-token")).toBeNull();
  });
  it("takes one 40ms synthetic round trip rather than two serial 40ms reads", async () => {
    vi.useFakeTimers();
    mocks.durableGet.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(null), 40)));
    const baselineStart = Date.now();
    const baseline = (async () => { await mocks.durableGet("first"); await mocks.durableGet("second"); })();
    await vi.advanceTimersByTimeAsync(80); await baseline;
    const baselineMs = Date.now() - baselineStart;
    const start = Date.now(); const result = isSessionActive(token());
    await vi.advanceTimersByTimeAsync(40); await expect(result).resolves.toBe(true);
    expect(Date.now() - start).toBe(40); expect(baselineMs).toBe(80);
    console.info("revocation synthetic latency: serial=80ms parallel=40ms");
  });
});

describe("single-call subscription reads", () => {
  it("starts the authoritative subscription read while optional store metadata is pending", async () => {
    const store = deferred<any[]>(), subscriptions = deferred<any[]>();
    mocks.storeRead.mockReturnValue(store.promise); mocks.subscriptionRead.mockReturnValue(subscriptions.promise);
    const result = usersRouter.createCaller(context()).checkSubscription();
    await vi.waitFor(() => expect(mocks.subscriptionRead).toHaveBeenCalledTimes(1));
    expect(mocks.storeRead).toHaveBeenCalledTimes(1);
    subscriptions.resolve([activeSubscription()]); store.resolve([{ name: "Synthetic store" }]);
    await expect(result).resolves.toMatchObject({ status: "active", storeName: "Synthetic store", storeId: "perf-store", audience: "owner" });
    expect(mocks.cacheSet).not.toHaveBeenCalled();
  });
  it("still verifies subscription when optional metadata errors", async () => {
    mocks.storeRead.mockRejectedValue(new Error("synthetic store metadata failure"));
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active", storeName: null });
    expect(mocks.subscriptionRead).toHaveBeenCalledTimes(1);
  });
  it("does not fail open on authoritative subscription errors", async () => {
    mocks.subscriptionRead.mockRejectedValue(new Error("synthetic subscription outage"));
    await expect(usersRouter.createCaller(context()).checkSubscription()).rejects.toThrow("synthetic subscription outage");
  });
  it.each(["expired", "suspended", "cancelled"])("preserves authoritative %s status", async status => {
    mocks.subscriptionRead.mockResolvedValue([{ ...activeSubscription(), status }]);
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status });
  });
  it("does not share authoritative subscription results between calls", async () => {
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active" });
    mocks.subscriptionRead.mockResolvedValue([{ ...activeSubscription(), status: "suspended" }]);
    await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "suspended" });
    expect(mocks.subscriptionRead).toHaveBeenCalledTimes(2);
    expect(mocks.durableGet).toHaveBeenCalledTimes(4);
  });
  it("preserves role checks and blocks protected data when Redis is unavailable", async () => {
    mocks.cacheGet.mockResolvedValue(token({ role: "user" }));
    await expect(guardRouter.createCaller(context({ role: "user" })).adminRead()).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.cacheGet.mockResolvedValue(token());
    await expect(guardRouter.createCaller(context()).adminRead()).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.durableGet.mockRejectedValue(new Error("synthetic Redis outage"));
    await expect(guardRouter.createCaller(context()).read()).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
    expect(body).not.toHaveBeenCalled();
  });
  it("completes two 40ms query reads in 40ms after the principal guard", async () => {
    vi.useFakeTimers();
    mocks.storeRead.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([{ name: "Synthetic store" }]), 40)));
    mocks.subscriptionRead.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve([activeSubscription()]), 40)));
    const start = Date.now(); const result = usersRouter.createCaller(context()).checkSubscription();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.storeRead).toHaveBeenCalledTimes(1); expect(mocks.subscriptionRead).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(40);
    await expect(result).resolves.toMatchObject({ status: "active" });
    expect(Date.now() - start).toBe(40);
    console.info("checkSubscription synthetic independent-read latency: serial=80ms parallel=40ms");
  });
  it("reduces a complete HTTP-shaped single checkSubscription call from 200ms to 120ms at 40ms per I/O", async () => {
    vi.useFakeTimers();
    const delay = <T>(value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), 40));
    mocks.durableGet.mockImplementation(() => delay(null));
    mocks.cacheGet.mockImplementation(() => delay(token()));
    mocks.storeRead.mockImplementation(() => delay([{ name: "Synthetic store" }]));
    mocks.subscriptionRead.mockImplementation(() => delay([activeSubscription()]));
    const baselineStart = Date.now();
    const baseline = (async () => {
      await mocks.durableGet("session:not-before:user:perf-user");
      await mocks.durableGet("session:revoked:user:perf-session");
      await mocks.cacheGet("principal:perf-user");
      await mocks.storeRead();
      await mocks.subscriptionRead();
    })();
    await vi.advanceTimersByTimeAsync(200); await baseline;
    const baselineMs = Date.now() - baselineStart;
    const start = Date.now(); const result = usersRouter.createCaller(context()).checkSubscription();
    await vi.advanceTimersByTimeAsync(120);
    await expect(result).resolves.toMatchObject({ status: "active", storeName: "Synthetic store" });
    const improvedMs = Date.now() - start;
    expect(baselineMs).toBe(200); expect(improvedMs).toBe(120);
    console.info(`single-call synthetic latency: serial=${baselineMs}ms parallel=${improvedMs}ms improvement=${baselineMs - improvedMs}ms`);
  });
  it("reports wall-clock single-call latency with real 15ms delayed I/O", async () => {
    const delay = <T>(value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), 15));
    mocks.durableGet.mockImplementation(() => delay(null));
    mocks.cacheGet.mockImplementation(() => delay(token()));
    mocks.storeRead.mockImplementation(() => delay([{ name: "Synthetic store" }]));
    mocks.subscriptionRead.mockImplementation(() => delay([activeSubscription()]));
    const serial: number[] = [], parallel: number[] = [];
    for (let sample = 0; sample < 3; sample++) {
      const baselineStart = performance.now();
      await mocks.durableGet("session:not-before:user:perf-user");
      await mocks.durableGet("session:revoked:user:perf-session");
      await mocks.cacheGet("principal:perf-user");
      await mocks.storeRead(); await mocks.subscriptionRead();
      serial.push(performance.now() - baselineStart);
      const start = performance.now();
      await expect(usersRouter.createCaller(context()).checkSubscription()).resolves.toMatchObject({ status: "active" });
      parallel.push(performance.now() - start);
    }
    // Timing is diagnostic, not a flaky wall-clock threshold. The deferred and
    // fake-clock tests above enforce concurrency and the critical-path bound.
    const median = (values: number[]) => values.sort((a, b) => a - b)[1];
    const before = median(serial), after = median(parallel);
    console.info(`single-call wall-clock median (3 samples, synthetic 15ms I/O): serial=${before.toFixed(1)}ms parallel=${after.toFixed(1)}ms reduction=${((1 - after / before) * 100).toFixed(1)}%`);
  });
});
