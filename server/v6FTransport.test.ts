import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createBusinessFreshnessHints, notifyCommittedBusinessMutation } from "./businessFreshness";
import { createV6FBusinessFreshness, V6F_FRESHNESS_KEYS, V6F_FRESHNESS_LUA, V6F_FRESHNESS_POLICY as policy } from "./v6FBusinessFreshnessTransport";
import { readFileSync } from "node:fs";

/** Deterministic connector model, NOT a real Redis integration test. The real
 * script is passed/checked at every call; services are prohibited in this lane. */
export function connectorModel() {
  let generation: unknown, unavailable = false, stalled = false;
  const records = new Map<string, any>();
  const evalCommand = vi.fn(async (script: string, count: number, ...args: (string | number)[]) => {
    expect(script).toBe(V6F_FRESHNESS_LUA); expect(count).toBe(2);
    expect(args.slice(0, 2)).toEqual(V6F_FRESHNESS_KEYS);
    if (unavailable) throw Error("Transport unavailable");
    if (stalled) return new Promise(() => {});
    const [, , mode, store, epoch, candidate, encodedPaths, reset, gap] = args;
    if (!generation || gap === "1") generation = candidate;
    let record = records.get(String(store));
    if (!record || record.generation !== generation || reset === "1") {
      record = { epoch, revision: 0, changes: [], generation };
    }
    if (mode === "write") for (const path of JSON.parse(String(encodedPaths))) {
      record.changes.push({ revision: ++record.revision, path });
      if (record.changes.length > policy.maxChanges) record.changes.shift();
    }
    records.delete(String(store)); records.set(String(store), record);
    if (records.size > policy.maxStores) records.delete(records.keys().next().value!);
    return JSON.stringify(record);
  });
  return { eval: evalCommand, records, fail: (value: boolean) => { unavailable = value; }, stall: (value: boolean) => { stalled = value; } };
}
const worker = (model?: ReturnType<typeof connectorModel>) => createV6FBusinessFreshness(createBusinessFreshnessHints(), model ? () => model : undefined);
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("V6 F shared freshness transport (hermetic connector model)", () => {
  it("imports/constructs without connector IO and propagates committed effects across independent worker instances", async () => {
    const model = connectorModel(), first = worker(model), second = worker(model), foreign = worker(model);
    expect(model.eval).not.toHaveBeenCalled();
    const cursor = await second.read("shop-a"), foreignCursor = await foreign.read("shop-b");
    expect((await first.read("shop-a")).epoch).toBe(cursor.epoch);
    first.committed("shop-a", "sales.create"); await first.flush();
    expect(await second.read("shop-a", cursor)).toMatchObject({ epoch: cursor.epoch, revision: 1, reset: false, paths: ["sales.create"] });
    expect(await foreign.read("shop-b", foreignCursor)).toMatchObject({ revision: 0, reset: false, paths: [] });
    const wire = JSON.stringify(model.eval.mock.calls);
    expect(wire).not.toContain('"shop-a"'); expect(wire).not.toContain("customerName");
    expect(model.records.has(createHash("sha256").update("shop-a").digest("hex"))).toBe(true);
  });
  it("never delays, fails or replays a committed mutation when a connector never settles", async () => {
    vi.useFakeTimers(); const model = connectorModel(), hints = worker(model); model.stall(true);
    const financial = vi.fn(async () => ({ ok: true, receipt: "original", privateBalance: 100000 }));
    expect(await notifyCommittedBusinessMutation("shop-a", "sales.create", "mutation", financial, hints)).toEqual({ ok: true, receipt: "original", privateBalance: 100000 });
    expect(financial).toHaveBeenCalledOnce(); expect(hints.snapshot("shop-a").revision).toBe(1);
    const draining = hints.flush(); await vi.advanceTimersByTimeAsync(policy.commandTimeoutMs); await draining;
    expect(await hints.read("shop-a", hints.snapshot("shop-a"))).toMatchObject({ reset: true, paths: [] });
    expect(JSON.stringify(model.eval.mock.calls)).not.toContain("privateBalance");
    expect(financial).toHaveBeenCalledOnce(); vi.clearAllTimers();
  });
  it("keeps local single-worker fallback and validates hint-only store/path boundaries", async () => {
    const hints = worker(), cursor = await hints.read("shop-a");
    for (const store of ["", "default", "x".repeat(129)]) {
      hints.committed(store, "sales.create"); await expect(hints.read(store)).rejects.toThrow("Store access required");
    }
    for (const path of ["users.login", "hr.notifications.markRead", "existingStock.previewImport", "sales.create:private", "constructor", "__proto__.x"]) hints.committed("shop-a", path);
    expect(await hints.read("shop-a", cursor)).toMatchObject({ revision: 0, reset: false });
    hints.committed("shop-a", "inventory.update");
    expect(await hints.read("shop-a", cursor)).toMatchObject({ revision: 1, paths: ["inventory.update"] });
  });
  it("retries outage-only hints and forces cross-worker catch-up after recovery without financial writes", async () => {
    vi.useFakeTimers(); const model = connectorModel(), first = worker(model), second = worker(model);
    const cursor = await second.read("shop-a"); model.fail(true);
    first.committed("shop-a", "sales.create"); await first.flush();
    expect(await second.read("shop-a", cursor)).toMatchObject({ reset: true, paths: [] });
    const calls = model.eval.mock.calls.length;
    for (let i = 0; i < 5; i++) expect((await second.read("shop-a", cursor)).reset).toBe(true);
    expect(model.eval).toHaveBeenCalledTimes(calls);
    model.fail(false); await vi.advanceTimersByTimeAsync(policy.retryMs); await first.flush();
    const recovered = await second.read("shop-a", cursor);
    expect(recovered.reset).toBe(true); expect(recovered.epoch).not.toBe(cursor.epoch);
    expect(await second.read("shop-a", recovered)).toMatchObject({ reset: false, paths: [] });
    vi.clearAllTimers();
  });
  it("bounds rapid changes, deduplicates repeated paths and resets clients after shared eviction", async () => {
    const model = connectorModel(), first = worker(model), second = worker(model), cursor = await second.read("shop-a");
    for (let i = 0; i < 50; i++) first.committed("shop-a", "sales.create");
    await first.flush();
    expect(await second.read("shop-a", cursor)).toMatchObject({ revision: 1, paths: ["sales.create"] });
    const current = await second.read("shop-a", cursor);
    for (let i = 0; i < 70; i++) { first.committed("shop-a", i % 2 ? "sales.create" : "maintenance.update"); await first.flush(); }
    expect(await second.read("shop-a", current)).toMatchObject({ revision: 71, reset: true, paths: [] });
    for (let i = 0; i < policy.maxStores; i++) await first.read(`other-${i}`);
    expect(model.records.size).toBe(policy.maxStores);
    expect((await second.read("shop-a", current)).reset).toBe(true);
  });
  it("bounds an outage outbox and resets shared generation when queue eviction loses store hints", async () => {
    vi.useFakeTimers(); const model = connectorModel(), first = worker(model), second = worker(model), cursor = await second.read("shop-a");
    model.fail(true); first.committed("shop-a", "sales.create"); await first.flush();
    for (let i = 0; i < policy.maxStores; i++) first.committed(`other-${i}`, "sales.create");
    expect(model.eval.mock.calls.length).toBeLessThan(6);
    model.fail(false); await vi.advanceTimersByTimeAsync(policy.retryMs); await first.flush();
    // Completion continues in bounded microtask batches; no unbounded Promise.all.
    for (let i = 0; i < policy.maxStores / policy.batchSize + 2; i++) await first.flush();
    const recovered = await second.read("shop-a", cursor);
    expect(recovered.reset).toBe(true); expect(recovered.epoch).not.toBe(cursor.epoch);
    expect(model.records.size).toBeLessThanOrEqual(policy.maxStores); vi.clearAllTimers();
  });
  it("malformed or incomplete shared records fail to a reset rather than claim financial information unchanged", async () => {
    const model = connectorModel(), hints = worker(model), cursor = await hints.read("shop-a");
    model.eval.mockResolvedValueOnce(JSON.stringify({ epoch: cursor.epoch, revision: 8, changes: [] }));
    expect(await hints.read("shop-a", cursor)).toMatchObject({ reset: true, paths: [] });
  });
  it("isolates foreign pending writes from unchanged store reads", async () => {
    const model = connectorModel(), hints = worker(model), cursor = await hints.read("shop-a");
    const real = model.eval.getMockImplementation()!;
    let release!: () => void;
    model.eval.mockImplementation(async (...args) => {
      if (args[4] === "write") await new Promise<void>(done => { release = done; });
      return real(...args);
    });
    hints.committed("shop-b", "sales.create"); await Promise.resolve(); await Promise.resolve();
    expect(await hints.read("shop-a", cursor)).toMatchObject({ reset: false, paths: [] });
    release(); await hints.flush();
  });
  it("atomic script bounds/expiries and existing supported infrastructure remain explicit", () => {
    for (const marker of ["HSET", "ZCARD", "ZRANGE", "HDEL", "ZREM", "EXPIRE", "9007199254740991", "record.generation ~= generation"]) expect(V6F_FRESHNESS_LUA).toContain(marker);
    expect(readFileSync("server/businessFreshness.ts", "utf8")).toContain('await import("./infrastructure/redis")');
    expect(readFileSync("server/businessFreshnessRouter.ts", "utf8")).toContain("businessFreshnessHints.read(store, input.cursor)");
    expect(readFileSync("server/infrastructure/ecosystem.config.cjs", "utf8")).toContain('exec_mode: "cluster"');
  });
});
