// SEC-02 (Batch 8): the session revocation list must survive cache eviction and fail closed.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { SessionRevocationStore, SESSION_REVOCATION_PREFIX } from "./v4sessionRevocation";

const mock = vi.hoisted(() => ({ cache: null as any, revocations: null as any }));
// Keep the real revocation implementation: inject only the synthetic Redis transport.
vi.mock("./v4sessionRevocation", async (original) => ({
  ...await original<typeof import("./v4sessionRevocation")>(),
  sessionRevocations: {
    setDurable: (k: string, v: unknown, t: number) => mock.revocations.setDurable(k, v, t),
    getDurable: (k: string) => mock.revocations.getDurable(k),
  },
}));
vi.mock("./db", () => ({
  queryCache: {
    get: async (k: string) => mock.cache.get(k),
    set: async (k: string, v: unknown, t: number) => mock.cache.set(k, v, t),
    invalidate: async (k: string) => mock.cache.invalidate(k),
    setDurable: async (k: string, v: unknown, t: number) => mock.cache.setDurable(k, v, t),
    getDurable: async (k: string) => mock.cache.getDurable(k),
  },
  CACHE_TTL: { SUBSCRIPTION: 60000 },
  schema: {},
  db: {},
}));

const { revokeSession, revokePrincipalSessions, isSessionActive } = await import("./auth");

function makeCache(redis: any) {
  const source = readFileSync("server/db.ts", "utf8");
  const sf = ts.createSourceFile("db.ts", source, ts.ScriptTarget.Latest, true);
  const cls = sf.statements.find((n) => ts.isClassDeclaration(n) && n.name?.text === "HybridCache")!;
  const compiled = ts.transpileModule(cls.getText(sf), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const cache = new Function("getRedis", `${compiled}; return new HybridCache();`)(() => redis);
  // Query-cache eviction is still exercised against the unchanged real HybridCache.
  cache.sessionRevocations = new SessionRevocationStore(() => redis);
  return cache;
}
function useCache(cache: any): void {
  mock.cache = cache;
  mock.revocations = cache.sessionRevocations;
}
function fakeRedis(values: Map<string, string>, state: { online: boolean }) {
  const guard = () => { if (!state.online) throw new Error("synthetic outage"); };
  return {
    ping: async () => { guard(); return "PONG"; },
    get: async (k: string) => { guard(); return values.get(k) ?? null; },
    setex: async (k: string, _ttl: number, v: string) => { guard(); values.set(k, v); },
    // Offline model of the atomic monotonic write; never contacts a service.
    eval: async (_script: string, _count: number, k: string, v: string) => {
      guard();
      const previous = values.get(k);
      const incoming = JSON.parse(v);
      const data = previous && typeof incoming === "number" ? Math.max(JSON.parse(previous), incoming) : incoming;
      const result = JSON.stringify(data);
      values.set(k, result);
      return result;
    },
    keys: async () => [], del: async () => 0,
  };
}
const token = { userId: "synthetic-user", storeId: "store-a", role: "user", name: "synthetic", sessionId: "logged-out-session", sessionIssuedAt: 1 };

describe("SEC-02 revocation list", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "0"); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("a logged-out token stays revoked after 5000 unrelated cache entries are written (no FIFO loss)", async () => {
    const redis = { ping: vi.fn().mockRejectedValue(new Error("no redis here")) };
    useCache(makeCache(redis));
    await Promise.resolve(); await Promise.resolve();
    await revokeSession(token);
    await expect(isSessionActive(token)).resolves.toBe(false);
    for (let i = 0; i < 5200; i++) await mock.cache.set(`principal:synthetic-${i}`, { id: i }, 5000);
    await expect(isSessionActive(token)).resolves.toBe(false);
  });

  it("a principal-wide revocation also survives eviction", async () => {
    useCache(makeCache({ ping: vi.fn().mockRejectedValue(new Error("x")) }));
    await Promise.resolve(); await Promise.resolve();
    const at = await revokePrincipalSessions("synthetic-user");
    expect(at).toBeGreaterThan(0);
    for (let i = 0; i < 5200; i++) await mock.cache.set(`k:${i}`, i, 5000);
    await expect(isSessionActive({ ...token, sessionId: undefined, sessionIssuedAt: 1 } as any)).resolves.toBe(false);
  });

  it("another worker whose Redis is unreachable refuses the token instead of accepting it", async () => {
    const values = new Map<string, string>(); const state = { online: true };
    const redis = fakeRedis(values, state);
    const first = makeCache(redis), second = makeCache(redis);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    useCache(first); await revokeSession(token);
    state.online = false;
    useCache(second);
    await expect(isSessionActive(token)).resolves.toBe(false);
    // a token that was never revoked is also refused while the list cannot be read
    await expect(isSessionActive({ ...token, sessionId: "another" })).resolves.toBe(false);
  });

  it("when Redis answers, a revocation written by another worker is honoured, and unrevoked tokens pass", async () => {
    const values = new Map<string, string>(); const state = { online: true };
    const redis = fakeRedis(values, state);
    const first = makeCache(redis), second = makeCache(redis);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    useCache(first); await revokeSession(token);
    useCache(second);
    await expect(isSessionActive(token)).resolves.toBe(false);
    await expect(isSessionActive({ ...token, sessionId: "fresh-session" })).resolves.toBe(true);
  });

  it("a revocation written during an outage is pushed to Redis once it recovers", async () => {
    const values = new Map<string, string>(); const state = { online: true };
    const redis = fakeRedis(values, state);
    const first = makeCache(redis);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    state.online = false;
    useCache(first); await revokeSession(token);
    expect(values.size).toBe(0);
    state.online = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect([...values.keys()].some((k) => k.includes("session:revoked:user:logged-out-session"))).toBe(true);
    expect(values.get(`${SESSION_REVOCATION_PREFIX}session:revoked:user:logged-out-session`)).toBe("true");
    useCache(makeCache(redis));
    await expect(isSessionActive(token)).resolves.toBe(false);
    await expect(isSessionActive({ ...token, sessionId: "fresh-after-recovery" })).resolves.toBe(true);
  });

  it("SESSION_REVOCATION_FAIL_OPEN=1 is the documented rollback", async () => {
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    const values = new Map<string, string>(); const state = { online: true };
    const second = makeCache(fakeRedis(values, state));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    state.online = false; useCache(second);
    await expect(isSessionActive(token)).resolves.toBe(true);
  });
});

describe("SEC-02 source contract", () => {
  it("auth.ts reads and writes revocations through the durable store", () => {
    const src = readFileSync("server/auth.ts", "utf8");
    expect(src).toContain("setDurable");
    expect(src).toContain("getDurable");
    expect(src).not.toMatch(/queryCache\.(get|set)<?[^(]*\(\s*(sessionKey|revokedSessionKey)/);
    expect(src).toContain("sessionRevocations.getDurable");
    expect(src).toContain("sessionRevocations.setDurable");
  });
});
