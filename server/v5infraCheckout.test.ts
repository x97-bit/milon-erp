import { describe, expect, it, vi } from "vitest";
import { configureUtcConnectionCheckout, lazyInfrastructure } from "./dbInitialization";
import type { Pool } from "mysql2";

function fixture() {
  const events: string[] = [];
  let finish!: (error: Error | null) => void;
  const connection = {
    query: vi.fn((sql: string, callback: typeof finish) => { events.push(sql); finish = callback; }),
    destroy: vi.fn(() => { events.push("destroy"); }),
  };
  const acquire = vi.fn((callback: (error: Error | null, connection: unknown) => void) => { events.push("checkout"); callback(null, connection); });
  const core = { getConnection: acquire };
  configureUtcConnectionCheckout(core as unknown as Pick<Pool, "getConnection">);
  const checkout = (callback: ReturnType<typeof vi.fn>) => core.getConnection(callback);
  return { events, connection, acquire, checkout, finish: (error: Error | null = null) => finish(error) };
}

describe("XM-14-04 independently owned connection readiness", () => {
  it("preserves receiver and gates every reused checkout before the transaction callback", () => {
    const f = fixture(), first = vi.fn(), second = vi.fn();
    f.checkout(first);
    expect(first).not.toHaveBeenCalled();
    expect(f.events).toEqual(["checkout", "SET SESSION time_zone = '+00:00'"]);
    f.finish(); expect(first.mock.calls).toEqual([[null, f.connection]]);
    f.checkout(second); expect(second).not.toHaveBeenCalled();
    f.finish(); expect(second.mock.calls).toEqual([[null, f.connection]]);
    expect(f.acquire).toHaveBeenCalledTimes(2);
    expect(f.acquire.mock.contexts[0]).toBe(f.acquire.mock.contexts[1]);
    expect(f.connection.query.mock.contexts).toEqual([f.connection, f.connection]);
    expect(f.connection.destroy).not.toHaveBeenCalled();
  });
  it("disposes a failed connection before publication, retains the original error and ignores duplicate setup callbacks", () => {
    const f = fixture(), callback = vi.fn(), failure = new Error("synthetic timezone refusal");
    f.connection.destroy.mockImplementation(() => { f.events.push("destroy"); throw new Error("disposal refusal"); });
    f.checkout(callback); f.finish(failure); f.finish();
    expect(callback.mock.calls).toEqual([[failure, f.connection]]);
    expect(f.events.at(-1)).toBe("destroy"); expect(f.connection.destroy).toHaveBeenCalledOnce();
  });
  it.each([new Error("synchronous setup refusal"), "non-error refusal"])("normalizes synchronous setup failure without publishing readiness: %s", failure => {
    const f = fixture(), callback = vi.fn();
    f.connection.query.mockImplementationOnce(() => { throw failure; });
    f.checkout(callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(callback.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(callback.mock.calls[0][0].message).toBe(failure instanceof Error ? failure.message : failure);
    expect(f.connection.destroy).toHaveBeenCalledOnce();
  });
  it("does not convert a consumer's synchronous exception into a second checkout callback", () => {
    const f = fixture(), failure = new Error("consumer callback failed"), callback = vi.fn(() => { throw failure; });
    f.connection.query.mockImplementationOnce((_sql, ready) => ready(null));
    expect(() => f.checkout(callback)).toThrow(failure);
    expect(callback).toHaveBeenCalledOnce(); expect(f.connection.destroy).not.toHaveBeenCalled();
  });
  it("does not attempt timezone setup when acquisition fails", () => {
    const failure = new Error("synthetic acquisition refusal"), query = vi.fn(), callback = vi.fn();
    const core = { getConnection: (done: (error: Error, connection: unknown) => void) => done(failure, { query }) };
    configureUtcConnectionCheckout(core as unknown as Pick<Pool, "getConnection">);
    core.getConnection(callback);
    expect(callback.mock.calls).toEqual([[failure, { query }]]); expect(query).not.toHaveBeenCalled();
  });
  it("keeps adapter construction, imports, promises and unused shutdown free of resource initialization", async () => {
    const initialize = vi.fn(() => ({ end: vi.fn(), query: vi.fn() })), end = vi.fn();
    const pool = lazyInfrastructure(initialize, { end });
    await Promise.resolve(pool); await pool.end();
    const getConnection = vi.fn(); configureUtcConnectionCheckout({ getConnection } as unknown as Pick<Pool, "getConnection">);
    expect(initialize).not.toHaveBeenCalled(); expect(getConnection).not.toHaveBeenCalled(); expect(end).toHaveBeenCalledOnce();
  });
});
