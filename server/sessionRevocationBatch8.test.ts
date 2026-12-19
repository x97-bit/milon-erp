// SEC-02 (Batch 8): the session revocation list must survive cache eviction and fail closed.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";

const mock = vi.hoisted(() => ({ cache: null as any }));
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
  return new Function("getRedis", `${compiled}; return new HybridCache();`)(() => redis);
}
function fakeRedis(values: Map<string, string>, state: { online: boolean }) {
  const guard = () => { if (!state.online) throw new Error("synthetic outage"); };
  return {
    ping: async () => { guard(); return "PONG"; },
    get: async (k: string) => { guard(); return values.get(k) ?? null; },
    setex: async (k: string, _ttl: number, v: string) => { guard(); values.set(k, v); },
    keys: async () => [], del: async () => 0,
  };
}
const token = { userId: "synthetic-user", storeId: "store-a", role: "user", name: "synthetic", sessionId: "logged-out-session", sessionIssuedAt: 1 };

describe("SEC-02 revocation list", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("a logged-out token stays revoked after 5000 unrelated cache entries are written (no FIFO loss)", async () => {
    const redis = { ping: vi.fn().mockRejectedValue(new Error("no redis here")) };
    mock.cache = makeCache(redis);
    await Promise.resolve(); await Promise.resolve();
    await revokeSession(token);
    await expect(isSessionActive(token)).resolves.toBe(false);
    for (let i = 0; i < 5200; i++) await mock.cache.set(`principal:synthetic-${i}`, { id: i }, 5000);
    await expect(isSessionActive(token)).resolves.toBe(false);
  });

  it("a principal-wide revocation also survives eviction", async () => {
    mock.cache = makeCache({ ping: vi.fn().mockRejectedValue(new Error("x")) });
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
    mock.cache = first; await revokeSession(token);
    state.online = false;
    mock.cache = second;
    await expect(isSessionActive(token)).resolves.toBe(false);
    // a token that was never revoked is also refused while the list cannot be read
    await expect(isSessionActive({ ...token, sessionId: "another" })).resolves.toBe(false);
  });

  it("when Redis answers, a revocation written by another worker is honoured, and unrevoked tokens pass", async () => {
    const values = new Map<string, string>(); const state = { online: true };
    const redis = fakeRedis(values, state);
    const first = makeCache(redis), second = makeCache(redis);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    mock.cache = first; await revokeSession(token);
    mock.cache = second;
    await expect(isSessionActive(token)).resolves.toBe(false);
    await expect(isSessionActive({ ...token, sessionId: "fresh-session" })).resolves.toBe(true);
  });

  it("a revocation written during an outage is pushed to Redis once it recovers", async () => {
    const values = new Map<string, string>(); const state = { online: true };
    const redis = fakeRedis(values, state);
    const first = makeCache(redis);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    state.online = false;
    mock.cache = first; await revokeSession(token);
    expect(values.size).toBe(0);
    state.online = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect([...values.keys()].some((k) => k.includes("session:revoked:user:logged-out-session"))).toBe(true);
  });

  it("SESSION_REVOCATION_FAIL_OPEN=1 is the documented rollback", async () => {
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    const values = new Map<string, string>(); const state = { online: true };
    const second = makeCache(fakeRedis(values, state));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    state.online = false; mock.cache = second;
    await expect(isSessionActive(token)).resolves.toBe(true);
  });
});

describe("SEC-02 source contract", () => {
  it("auth.ts reads and writes revocations through the durable store", () => {
    const src = readFileSync("server/auth.ts", "utf8");
    expect(src).toContain("setDurable");
    expect(src).toContain("getDurable");
    expect(src).not.toMatch(/queryCache\.(get|set)<?[^(]*\(\s*(sessionKey|revokedSessionKey)/);
  });
});
