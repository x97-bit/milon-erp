import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { SessionRevocationStore, SESSION_REVOCATION_PREFIX, SESSION_REVOCATION_WRITE } from "./v4sessionRevocation";

const holder = vi.hoisted(() => ({ store: null as any, rows: [] as any[], select: vi.fn() }));
vi.mock("./v4sessionRevocation", async original => ({
  ...await original<typeof import("./v4sessionRevocation")>(),
  sessionRevocations: {
    getDurable: (key: string) => holder.store.getDurable(key),
    setDurable: (key: string, value: unknown, ttl: number) => holder.store.setDurable(key, value, ttl),
  },
}));
vi.mock("./db", () => ({ db: { select: holder.select }, queryCache: {} }));
const { isSessionActive, revokeSession, revokePrincipalSessions, resolveLiveUserPrincipal, credentialVersion } = await import("./auth");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { resolve, reject, promise };
}
function transport() {
  const records = new Map<string, { value: string; expiresAt: number }>();
  const state = { online: true };
  const guard = () => { if (!state.online) throw new Error("synthetic outage"); };
  const get = vi.fn(async (key: string) => {
    guard();
    const item = records.get(key);
    if (!item || Date.now() >= item.expiresAt) { records.delete(key); return null; }
    return item.value;
  });
  // Deterministic model of the Lua comparison; script structure is checked separately below.
  const apply = (key: string, value: string, ttl: number) => {
    guard();
    const previous = records.get(key);
    let incoming = JSON.parse(value);
    let expiresAt = Date.now() + ttl;
    if (previous && previous.expiresAt > Date.now()) {
      const old = JSON.parse(previous.value);
      if (typeof old !== typeof incoming) throw new Error("INVALID_REVOCATION_RECORD");
      if (typeof incoming === "number") incoming = Math.max(old, incoming);
      expiresAt = Math.max(previous.expiresAt, expiresAt);
    }
    value = JSON.stringify(incoming);
    records.set(key, { value, expiresAt });
    return value;
  };
  const evalCommand = vi.fn(async (_script: string, count: number, key: string, value: string, ttl: number) => {
    expect(count).toBe(1);
    return apply(key, value, ttl);
  });
  const redis = { get, eval: evalCommand };
  return { records, state, redis, apply, make: () => new SessionRevocationStore(() => redis) };
}
const payload = { userId: "v4-synthetic-user", storeId: "v4-store-a", role: "user", name: "اختبار", sessionId: "v4-session", sessionIssuedAt: 10 };
const principalKey = "session:not-before:user:v4-synthetic-user";
const sessionKey = "session:revoked:user:v4-session";
let remote: ReturnType<typeof transport>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "0");
  vi.stubEnv("JWT_SECRET", "v4-offline-synthetic-credential-version-only");
  remote = transport(); holder.store = remote.make();
  holder.rows.length = 0; holder.select.mockReset();
  holder.select.mockImplementation(() => {
    const chain: any = {};
    for (const name of ["from", "leftJoin", "where"]) chain[name] = () => chain;
    chain.limit = async () => holder.rows.shift() ?? [];
    return chain;
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("V4 defensive session durability", () => {
  it("does no IO or timer work at construction and refuses a worker's first read during outage", async () => {
    expect(remote.redis.get).not.toHaveBeenCalled();
    expect(remote.redis.eval).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    remote.state.online = false;
    await expect(isSessionActive(payload)).resolves.toBe(false);
    expect(remote.redis.get.mock.calls.map(c => c[0])).toContain(SESSION_REVOCATION_PREFIX + sessionKey);
    const commands = remote.redis.get.mock.calls.length;
    await expect(isSessionActive({ ...payload, sessionId: "unrevoked" })).resolves.toBe(false);
    expect(remote.redis.get).toHaveBeenCalledTimes(commands);
  });

  it("recovers an outage-only principal barrier and logout across a fresh worker with remaining TTL", async () => {
    remote.state.online = false;
    const barrier = await revokePrincipalSessions(payload.userId);
    await revokeSession(payload);
    await expect(isSessionActive(payload)).resolves.toBe(false);
    expect(remote.records.size).toBe(0);
    remote.state.online = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(remote.records.get(SESSION_REVOCATION_PREFIX + sessionKey)?.value).toBe("true");
    expect(remote.records.get(SESSION_REVOCATION_PREFIX + principalKey)?.value).toBe(String(barrier));
    const retry = remote.redis.eval.mock.calls.filter(c => c[2].endsWith(sessionKey)).at(-1)!;
    expect(retry[4]).toBe(43_470_000);
    holder.store = remote.make();
    await expect(isSessionActive(payload)).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionId: "new-login", sessionIssuedAt: barrier + 1 })).resolves.toBe(true);
  });

  it("preserves pre-rollout legacy namespace revocations and takes the greater of both principal barriers", async () => {
    remote.records.set("cache:" + sessionKey, { value: "true", expiresAt: Date.now() + 60_000 });
    await expect(isSessionActive(payload)).resolves.toBe(false);
    remote.records.delete("cache:" + sessionKey);
    remote.records.set("cache:" + principalKey, { value: "30", expiresAt: Date.now() + 60_000 });
    remote.records.set(SESSION_REVOCATION_PREFIX + principalKey, { value: "20", expiresAt: Date.now() + 60_000 });
    await expect(isSessionActive({ ...payload, sessionIssuedAt: 25 })).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionIssuedAt: 31 })).resolves.toBe(true);
  });

  it("does not resurrect a new logout when every ordinary query-cache entry is invalidated", async () => {
    await revokeSession(payload);
    for (const key of remote.records.keys()) if (key.startsWith("cache:")) remote.records.delete(key);
    holder.store = remote.make();
    await expect(isSessionActive(payload)).resolves.toBe(false);
    expect(remote.records.get(SESSION_REVOCATION_PREFIX + sessionKey)?.value).toBe("true");
  });

  it("refreshes principal state across workers rather than reusing an older local barrier", async () => {
    const first = holder.store;
    await first.setDurable(principalKey, 20, 60_000);
    const second = remote.make();
    await second.setDurable(principalKey, 40, 60_000);
    holder.store = first;
    await expect(isSessionActive({ ...payload, sessionIssuedAt: 30 })).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionIssuedAt: 41 })).resolves.toBe(true);
    remote.state.online = false;
    await expect(isSessionActive({ ...payload, sessionIssuedAt: 41 })).resolves.toBe(false);
  });

  it("does not overwrite a newer shared barrier or shorten TTL when an older worker retries", async () => {
    const first = holder.store;
    remote.state.online = false;
    await first.setDurable(principalKey, 20, 60_000);
    remote.state.online = true;
    await remote.make().setDurable(principalKey, 40, 120_000);
    const expiry = remote.records.get(SESSION_REVOCATION_PREFIX + principalKey)!.expiresAt;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(remote.records.get(SESSION_REVOCATION_PREFIX + principalKey)).toEqual({ value: "40", expiresAt: expiry });
    await expect(first.getDurable(principalKey)).resolves.toBe(40);
  });

  it("does not remove a newer pending write when an older asynchronous write completes", async () => {
    const store = holder.store;
    const gate = deferred<string>();
    remote.redis.eval.mockImplementationOnce(() => gate.promise);
    const older = store.setDurable(principalKey, 20, 60_000);
    await Promise.resolve();
    remote.state.online = false;
    await store.setDurable(principalKey, 40, 60_000);
    gate.resolve("20"); await older;
    remote.state.online = true;
    await store.flushPending();
    expect(remote.records.get(SESSION_REVOCATION_PREFIX + principalKey)?.value).toBe("40");
  });

  it("serializes overlapping retries without duplicate commands and expires pending records at the boundary", async () => {
    const store = holder.store;
    remote.state.online = false;
    await store.setDurable(sessionKey, true, 10_000);
    const count = remote.redis.eval.mock.calls.length;
    remote.state.online = true;
    const gate = deferred<string>();
    remote.redis.eval.mockImplementationOnce(() => gate.promise);
    const first = store.flushPending(), second = store.flushPending();
    expect(remote.redis.eval).toHaveBeenCalledTimes(count + 1);
    gate.resolve("true"); await Promise.all([first, second]);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(store.getDurable(sessionKey)).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    remote.state.online = false;
    await store.setDurable(sessionKey, true, 1000);
    const writes = remote.redis.eval.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    remote.state.online = true;
    await store.flushPending();
    expect(remote.redis.eval).toHaveBeenCalledTimes(writes);
  });

  it.each(["null", "false", "0", '"true"', '{"revoked":true}', "not-json"])("rejects malformed session state %s even under availability rollback", async value => {
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    remote.records.set(SESSION_REVOCATION_PREFIX + sessionKey, { value, expiresAt: Date.now() + 60_000 });
    await expect(isSessionActive(payload)).resolves.toBe(false);
  });
  it.each(["null", "false", '"100"', "-1", "1e999", "not-json"])("rejects malformed principal barrier %s under rollback", async value => {
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    remote.records.set(SESSION_REVOCATION_PREFIX + principalKey, { value, expiresAt: Date.now() + 60_000 });
    await expect(isSessionActive(payload)).resolves.toBe(false);
  });

  it("keeps a known logout and known principal barrier authoritative during explicit rollback", async () => {
    await revokeSession(payload);
    await holder.store.setDurable(principalKey, 20, 60_000);
    remote.state.online = false;
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    await expect(isSessionActive(payload)).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionId: "other" })).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionId: "post-barrier", sessionIssuedAt: 21 })).resolves.toBe(true);
  });

  it("rejects a corrupt session sibling even if the principal lookup is unavailable under rollback", async () => {
    holder.store = {
      getDurable: async (key: string) => {
        if (key.includes("not-before")) throw Object.assign(new Error("synthetic outage"), { code: "REVOCATION_STORE_UNAVAILABLE" });
        throw Object.assign(new Error("synthetic corruption"), { code: "REVOCATION_RECORD_INVALID" });
      },
    };
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    await expect(isSessionActive(payload)).resolves.toBe(false);
  });

  it("honours a legacy known logout while the new namespace is unavailable under rollback", async () => {
    remote.redis.get.mockImplementation(async key => {
      if (key === "cache:" + sessionKey) return "true";
      throw new Error("synthetic outage");
    });
    vi.stubEnv("SESSION_REVOCATION_FAIL_OPEN", "1");
    await expect(isSessionActive(payload)).resolves.toBe(false);
  });

  it("retries again after a hung write or repeated outages without losing the local logout", async () => {
    remote.redis.eval.mockImplementationOnce(() => new Promise(() => {}));
    const write = revokeSession(payload);
    await vi.advanceTimersByTimeAsync(3500); await write;
    await expect(isSessionActive(payload)).resolves.toBe(false);
    remote.state.online = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(remote.records.size).toBe(0);
    remote.state.online = true;
    await vi.advanceTimersByTimeAsync(30_000);
    holder.store = remote.make();
    await expect(isSessionActive(payload)).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionId: "recovered-fresh" })).resolves.toBe(true);
  });

  it("isolates user and agent revocation keys and never caches acceptance", async () => {
    await expect(isSessionActive(payload)).resolves.toBe(true);
    await revokeSession(payload, "agent");
    await expect(isSessionActive(payload, "agent")).resolves.toBe(false);
    await expect(isSessionActive(payload)).resolves.toBe(true);
    await revokeSession(payload);
    await expect(isSessionActive(payload)).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionId: "distinct" })).resolves.toBe(true);
  });

  it("revokes a legacy token principal-wide and accepts only a later modern issuance", async () => {
    const legacy = { ...payload, sessionId: undefined, sessionIssuedAt: undefined };
    await revokeSession(legacy);
    await expect(isSessionActive(legacy)).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionIssuedAt: Date.now() })).resolves.toBe(false);
    await expect(isSessionActive({ ...payload, sessionIssuedAt: Date.now() + 1 })).resolves.toBe(true);
  });

  it("bounds hung commands and does not log synthetic session identity or error content", async () => {
    const log = vi.spyOn(console, "log"), warn = vi.spyOn(console, "warn"), error = vi.spyOn(console, "error");
    remote.redis.get.mockImplementation(() => new Promise(() => {}));
    const result = isSessionActive(payload);
    await vi.advanceTimersByTimeAsync(3500);
    await expect(result).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(log).not.toHaveBeenCalled(); expect(warn).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
    log.mockRestore(); warn.mockRestore(); error.mockRestore();
  });

  it("fails closed before querying a live principal during outage without relaxing current account or store checks", async () => {
    const binding = credentialVersion("synthetic-password-version");
    const token = { ...payload, credentialVersion: binding };
    const live = { userId: payload.userId, storeId: payload.storeId, role: payload.role, name: "اختبار", username: "synthetic", password: "synthetic-password-version", userActive: true, storeActive: true };
    remote.state.online = false;
    await expect(resolveLiveUserPrincipal(token)).resolves.toBeNull();
    expect(holder.select).not.toHaveBeenCalled();
    remote.state.online = true; await vi.advanceTimersByTimeAsync(5000);
    for (const change of [{ storeId: "v4-store-b" }, { userActive: false }, { storeActive: false }, { role: "admin" }, { password: "synthetic-new-version" }]) {
      holder.rows.push([{ ...live, ...change }]);
      await expect(resolveLiveUserPrincipal(token)).resolves.toBeNull();
    }
    holder.rows.push([live]);
    await expect(resolveLiveUserPrincipal({ ...token, credentialVersion: undefined })).resolves.toBeNull();
    holder.rows.push([live]);
    await expect(resolveLiveUserPrincipal(token)).resolves.toMatchObject({ userId: payload.userId, storeId: payload.storeId, role: payload.role });
    await revokeSession(payload);
    const queries = holder.select.mock.calls.length;
    await expect(resolveLiveUserPrincipal(token)).resolves.toBeNull();
    expect(holder.select).toHaveBeenCalledTimes(queries);
  });

  it("uses atomic non-shortening Lua and no cache invalidation, DB, secrets or filesystem persistence", () => {
    expect(SESSION_REVOCATION_WRITE).toContain("previous > incoming");
    expect(SESSION_REVOCATION_WRITE).toContain("redis.call('PTTL'");
    expect(SESSION_REVOCATION_WRITE).toContain("redis.call('PSETEX'");
    expect(SESSION_REVOCATION_WRITE).toContain("INVALID_REVOCATION_RECORD");
    const source = readFileSync("server/v4sessionRevocation.ts", "utf8");
    expect(source).not.toMatch(/queryCache|console\.|node:fs|\.\/db|JWT_SECRET/);
  });
});
