import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, getTableColumns } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  createPool: vi.fn(), getRedis: vi.fn(), ping: vi.fn(), get: vi.fn(),
  setex: vi.fn(), keys: vi.fn(), del: vi.fn(),
}));
vi.mock("mysql2/promise", () => ({ default: { createPool: mocks.createPool } }));
vi.mock("./infrastructure/redis", () => ({ getRedis: mocks.getRedis }));

let events: string[];
let setupError: Error | undefined;
let connection: { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
let coreConnection: { query: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
let fakePool: { pool: { getConnection: ReturnType<typeof vi.fn> }; query: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn>; getConnection: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  events = [];
  setupError = undefined;
  connection = {
    query: vi.fn(async (query: string | { sql: string }) => { events.push(typeof query === "string" ? query : query.sql); return [{ affectedRows: 1 }, []]; }),
    release: vi.fn(() => { events.push("release"); }),
  };
  coreConnection = {
    query: vi.fn((query: string, callback: (error?: Error) => void) => { events.push(query); callback(setupError); }),
    destroy: vi.fn(() => { events.push("destroy"); }),
  };
  const core = { getConnection: vi.fn((callback: (error: Error | null, conn: typeof coreConnection) => void) => { events.push("checkout"); callback(null, coreConnection); }) };
  fakePool = {
    pool: core,
    getConnection: vi.fn(() => new Promise((resolve, reject) => core.getConnection((error) => error ? reject(error) : resolve(connection)))),
    query: vi.fn(async () => [{ affectedRows: 1 }, []]),
    execute: vi.fn(async () => [{ affectedRows: 1 }, []]),
    end: vi.fn(async () => undefined),
  };
  mocks.createPool.mockReturnValue(fakePool);
  mocks.getRedis.mockReturnValue({ ping: mocks.ping, get: mocks.get, setex: mocks.setex, keys: mocks.keys, del: mocks.del });
  mocks.ping.mockResolvedValue("PONG");
  mocks.get.mockResolvedValue(null);
  mocks.setex.mockResolvedValue("OK");
  mocks.keys.mockResolvedValue([]);
  mocks.del.mockResolvedValue(0);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("XM-14-04 lazy database/cache initialization", () => {
  it("imports server/db without a pool, Redis call or interval, even when awaited or shut down unused", async () => {
    const module = await import("./db");
    expect(await Promise.resolve(module.db)).toBe(module.db);
    expect(await Promise.resolve(module.pool)).toBe(module.pool);
    expect(await Promise.resolve(module.queryCache)).toBe(module.queryCache);
    await module.pool.end();
    module.metricsCollector.recordRequest();
    expect(module.metricsCollector.getStats().totalRequests).toBe(1);
    expect(module.queryCache.getStats()).toMatchObject({ localSize: 0, hits: 0, misses: 0, mode: "local-only" });
    module.queryCache.resetMetrics();
    expect(mocks.createPool).not.toHaveBeenCalled();
    expect(mocks.getRedis).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect("customerProfileId" in getTableColumns(module.schema.sales)).toBe(false);
    expect("customerProfileId" in getTableColumns(module.schema.debts)).toBe(false);
    expect(module.schema.sales.customerProfileId).toBeDefined();
  });

  it("starts one pool and one Drizzle instance, binds detached methods, and preserves public client identity", async () => {
    const { db, pool, schema } = await import("./db");
    const select = db.select;
    expect(db.select).toBe(select);
    expect(select().from(schema.stores).toSQL().sql).toContain("`stores`");
    expect(select().from(schema.sales).toSQL().sql).not.toContain("customer_profile_id");
    expect(select().from(schema.debts).toSQL().sql).not.toContain("customer_profile_id");
    expect(mocks.createPool).toHaveBeenCalledTimes(1);
    expect(mocks.createPool.mock.calls[0][0]).toMatchObject({ timezone: "Z", connectionLimit: 150, queueLimit: 500, maxIdle: 50, connectTimeout: 10000 });
    expect(db.$client).toBe(pool);
    const query = pool.query;
    await query("SELECT 1");
    expect(fakePool.query).toHaveBeenCalledWith("SELECT 1");
    expect(mocks.getRedis).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(Object.keys(db)).toContain("$client");
    expect("select" in db).toBe(true);
    await pool.end();
    expect(fakePool.end).toHaveBeenCalledTimes(1);
  });

  it("retries failed pool creation without poisoning the facade or initializing Redis", async () => {
    const failure = new Error("pool construction failed");
    mocks.createPool.mockImplementationOnce(() => { throw failure; });
    const { db, pool, schema } = await import("./db");
    expect(() => db.select()).toThrow(failure);
    expect(db.select().from(schema.stores).toSQL().sql).toContain("`stores`");
    expect(db.$client).toBe(pool);
    expect(mocks.createPool).toHaveBeenCalledTimes(2);
    expect(mocks.getRedis).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("awaits UTC checkout on every reuse and preserves real Drizzle transaction ownership/commit", async () => {
    const { db, pool } = await import("./db");
    const result = await db.transaction(async tx => {
      expect(tx).not.toBe(db);
      expect(tx.rollback).toBeTypeOf("function");
      await tx.execute(sql`SELECT 42`);
      return "committed";
    });
    expect(result).toBe("committed");
    expect(events).toEqual(["checkout", "SET SESSION time_zone = '+00:00'", "begin", "SELECT 42", "commit", "release"]);
    await pool.getConnection();
    expect(coreConnection.query).toHaveBeenCalledTimes(2);
    expect(mocks.createPool).toHaveBeenCalledTimes(1);
    expect(mocks.getRedis).not.toHaveBeenCalled();
  });

  it("rolls back on failure and never exposes a connection whose UTC setup failed", async () => {
    const { db } = await import("./db");
    const failure = new Error("posting failed");
    await expect(db.transaction(async () => { throw failure; })).rejects.toBe(failure);
    expect(events).toEqual(["checkout", "SET SESSION time_zone = '+00:00'", "begin", "rollback", "release"]);
    events.length = 0;
    setupError = new Error("timezone failed");
    const callback = vi.fn();
    await expect(db.transaction(callback)).rejects.toBe(setupError);
    expect(callback).not.toHaveBeenCalled();
    expect(coreConnection.destroy).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["checkout", "SET SESSION time_zone = '+00:00'", "destroy"]);
  });

  it("uses cache independently and shares pending Redis readiness for concurrent revocation reads", async () => {
    let resolvePing!: (value: string) => void;
    mocks.ping.mockImplementation(() => new Promise<string>(resolve => { resolvePing = resolve; }));
    const { queryCache } = await import("./db");
    const first = queryCache.getDurable("revoked:a");
    const second = queryCache.getDurable("revoked:b");
    expect(mocks.ping).toHaveBeenCalledTimes(1);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    resolvePing("PONG");
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(mocks.get.mock.calls).toEqual([["cache:revoked:a"], ["cache:revoked:b"]]);
    await queryCache.set("sub:tenant", { enabled: true }, 60000);
    expect(mocks.setex).toHaveBeenCalledWith("cache:sub:tenant", 60, JSON.stringify({ enabled: true }));
    expect(mocks.createPool).not.toHaveBeenCalled();
  });

  it("keeps failed durable writes pending and fails closed on a known Redis outage", async () => {
    const { queryCache } = await import("./db");
    mocks.setex.mockRejectedValueOnce(new Error("temporary outage"));
    await queryCache.setDurable("revoked:session", { revoked: true }, 60000);
    await expect(queryCache.getDurable("revoked:session")).resolves.toEqual({ revoked: true });
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocks.setex).toHaveBeenLastCalledWith("cache:revoked:session", 30, JSON.stringify({ revoked: true }));
    mocks.get.mockRejectedValueOnce(new Error("Redis outage"));
    await expect(queryCache.getDurable("revoked:remote")).rejects.toMatchObject({ code: "REVOCATION_STORE_UNAVAILABLE" });
    const count = mocks.get.mock.calls.length;
    await expect(queryCache.getDurable("revoked:another")).rejects.toMatchObject({ code: "REVOCATION_STORE_UNAVAILABLE" });
    expect(mocks.get).toHaveBeenCalledTimes(count);
    expect(mocks.createPool).not.toHaveBeenCalled();
  });

  it("retains local fallback/expiry and cache invalidation when Redis never becomes available", async () => {
    mocks.ping.mockRejectedValueOnce(new Error("no Redis"));
    const { queryCache } = await import("./db");
    await queryCache.set("sub:A", { active: true }, 1000);
    await expect(queryCache.get("sub:A")).resolves.toEqual({ active: true });
    await queryCache.setDurable("revoked:A", true, 1000);
    await expect(queryCache.getDurable("revoked:A")).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(1001);
    await expect(queryCache.get("sub:A")).resolves.toBeNull();
    await expect(queryCache.getDurable("revoked:A")).resolves.toBeNull();
    await queryCache.set("sub:A", 1, 1000);
    await queryCache.set("sub:B", 2, 1000);
    await queryCache.invalidate("sub:A");
    await expect(queryCache.get("sub:A")).resolves.toBeNull();
    await expect(queryCache.get("sub:B")).resolves.toBe(2);
    await queryCache.invalidateAll();
    await expect(queryCache.get("sub:B")).resolves.toBeNull();
    expect(mocks.setex).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.createPool).not.toHaveBeenCalled();
  });
});
