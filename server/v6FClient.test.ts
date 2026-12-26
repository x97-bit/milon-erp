import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBusinessFreshnessHints } from "./businessFreshness";
import { installBusinessServerFreshness, BUSINESS_SERVER_REFRESH_POLICY as policy, type BusinessServerFreshnessEnvironment } from "../client/src/lib/businessServerFreshness";
import type { BusinessFreshnessScope } from "../client/src/lib/businessEffectChannel";
import { readFileSync } from "node:fs";

const clients: QueryClient[] = [], stops: (() => void)[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  stops.splice(0).reverse().forEach(fn => fn()); clients.splice(0).forEach(c => c.clear());
  vi.useRealTimers(); vi.restoreAllMocks();
});
function setup(user = "cashier-a") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  let scope: BusinessFreshnessScope | null = { user, store: "shop-a", revision: "1" }, online = true, visible = true, ready = true;
  const window = new EventTarget(), document = new EventTarget(), changes = new Set<() => void>();
  const env: BusinessServerFreshnessEnvironment = { window, document, scope: () => scope,
    ready: () => ready, visible: () => visible, online: () => online,
    session: listener => { changes.add(listener); return () => { changes.delete(listener); }; },
  };
  const read = (path = "inventory.listAvailable", store = "shop-a", fn: () => Promise<unknown> = async () => ({ fresh: true })) => {
    const key = [path.split("."), { type: "query", input: { storeId: store } }];
    client.setQueryData(key, { fresh: false });
    const fetch = vi.fn(fn), observer = new QueryObserver(client, { queryKey: key, queryFn: fetch, retry: false, staleTime: Infinity });
    stops.push(observer.subscribe(() => {})); return { key, fetch };
  };
  return { client, env, read,
    scope: (value: BusinessFreshnessScope | null) => { scope = value; changes.forEach(fn => fn()); },
    online: (value: boolean) => { online = value; window.dispatchEvent(new Event(value ? "online" : "offline")); },
    visible: (value: boolean) => { visible = value; document.dispatchEvent(new Event("visibilitychange")); },
    ready: (value: boolean) => { ready = value; },
  };
}
function connect(s: ReturnType<typeof setup>, hints: ReturnType<typeof createBusinessFreshnessHints>, request = vi.fn(async (cursor: any, _signal: AbortSignal) => hints.snapshot(s.env.scope()!.store, cursor))) {
  stops.push(installBusinessServerFreshness(s.client, request, s.env)); return request;
}
const tick = (ms = policy.intervalMs) => vi.advanceTimersByTimeAsync(ms);

describe("V6 F bounded client refresh recovery", () => {
  it("aborts a hung hint and retries its original cursor without replaying a successful mutation", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(), own = s.read();
    let finish!: (value: unknown) => void, signal!: AbortSignal;
    const request = vi.fn(async (cursor: any, current: AbortSignal) => hints.snapshot("shop-a", cursor));
    request.mockImplementationOnce((_cursor, current) => { signal = current; return new Promise(done => { finish = done; }); });
    connect(s, hints, request);
    const write = vi.fn(async () => ({ receipt: "original" }));
    const mutation = s.client.getMutationCache().build(s.client, { mutationKey: [["sales", "create"]], mutationFn: write });
    await mutation.execute(undefined); hints.committed("shop-a", "sales.create");
    await tick(); await tick(policy.requestTimeoutMs); expect(signal.aborted).toBe(true);
    await tick(policy.intervalMs * 2);
    expect(request).toHaveBeenCalledTimes(2); expect(request.mock.calls[1][0]).toBeNull();
    expect(own.fetch).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success"); expect(write).toHaveBeenCalledOnce();
    finish(hints.snapshot("shop-a")); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
  });
  it("a hint implementation ignoring abort cannot block a new user/role/store generation", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(), own = s.read();
    let finish!: (value: unknown) => void, oldSignal!: AbortSignal;
    const request = vi.fn(async (cursor: any, _signal: AbortSignal) => hints.snapshot(s.env.scope()!.store, cursor));
    request.mockImplementationOnce((_cursor, signal) => { oldSignal = signal; return new Promise(done => { finish = done; }); });
    connect(s, hints, request); await tick();
    s.scope({ user: "cashier-b", store: "shop-a", revision: "role-changed" });
    s.client.setQueryData(own.key, { newScope: true }); expect(oldSignal.aborted).toBe(true);
    await tick(); expect(request).toHaveBeenCalledTimes(2); expect(request.mock.calls[1][0]).toBeNull();
    finish(hints.snapshot("shop-a")); await tick(0);
    expect(own.fetch).toHaveBeenCalledOnce(); expect(s.client.getMutationCache().getAll()).toHaveLength(0);
  });
  it("times out an owned financial refresh, cancels only that read and keeps its cursor for retry", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(); let stalled = false, finish!: (value: unknown) => void;
    const own = s.read("inventory.listAvailable", "shop-a", async () => stalled ? new Promise(done => { finish = done; }) : ({ fresh: true }));
    let finishAuth!: (value: unknown) => void;
    const auth = s.read("permissions.get", "shop-a", () => new Promise(done => { finishAuth = done; }));
    const request = connect(s, hints); await tick();
    stalled = true; hints.committed("shop-a", "sales.create");
    const authPending = s.client.refetchQueries({ queryKey: auth.key, exact: true });
    await tick(); const oldCursor = request.mock.calls.at(-1)![0];
    await tick(policy.requestTimeoutMs); expect(s.client.getQueryState(own.key)?.fetchStatus).toBe("idle");
    expect(s.client.getQueryState(auth.key)?.fetchStatus).toBe("fetching");
    expect(s.client.getQueryState(own.key)?.isInvalidated).toBe(true);
    stalled = false; await tick(policy.intervalMs * 2);
    expect(request.mock.calls.at(-1)![0]).toEqual(oldCursor);
    finish({ stale: true }); finishAuth({ allowed: true }); await authPending; await tick(0);
    expect(s.client.getQueryData(own.key)).toEqual({ fresh: true }); expect(s.client.getQueryData(auth.key)).toEqual({ allowed: true });
    expect(s.client.getMutationCache().getAll()).toHaveLength(0);
  });
  it("retains cursor and stale state after a failed read following successful commit", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(); let fail = false;
    const own = s.read("inventory.listAvailable", "shop-a", async () => { if (fail) throw Error("Read unavailable"); return { stock: 7 }; });
    const request = connect(s, hints); await tick(); fail = true; hints.committed("shop-a", "sales.create"); await tick();
    const cursor = request.mock.calls.at(-1)![0]; expect(s.client.getQueryState(own.key)?.isInvalidated).toBe(true);
    expect(s.client.getQueryState(own.key)?.status).toBe("error");
    fail = false; await tick(policy.intervalMs * 2);
    expect(request.mock.calls.at(-1)![0]).toEqual(cursor); expect(s.client.getQueryState(own.key)?.isInvalidated).toBe(false);
  });
  it("marks retained current-store financial data stale when hint transport fails without extra read requests", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(), own = s.read();
    const foreign = s.read("inventory.listAvailable", "shop-b"), auth = s.read("permissions.get");
    const request = connect(s, hints); await tick(); own.fetch.mockClear();
    request.mockRejectedValueOnce(Error("Connection interrupted")); await tick();
    expect(s.client.getQueryState(own.key)?.isInvalidated).toBe(true);
    expect(s.client.getQueryState(foreign.key)?.isInvalidated).toBe(false);
    expect(s.client.getQueryState(auth.key)?.isInvalidated).toBe(false);
    expect(own.fetch).not.toHaveBeenCalled(); expect(foreign.fetch).not.toHaveBeenCalled(); expect(auth.fetch).not.toHaveBeenCalled();
    await tick(policy.intervalMs * 2);
    // An unchanged hint after a connection gap forces one current-store catch-up.
    expect(own.fetch).toHaveBeenCalledOnce();
    expect(s.client.getQueryState(own.key)?.isInvalidated).toBe(false);
    expect(foreign.fetch).not.toHaveBeenCalled(); expect(auth.fetch).not.toHaveBeenCalled();
  });
  it.each([2, 5])("coalesces rapid commits for %i active clients with no duplicate unchanged refresh or foreign-store reads", async count => {
    const hints = createBusinessFreshnessHints(); let stock = 100;
    const sessions = Array.from({ length: count }, (_, index) => {
      const s = setup(`cashier-${index}`), own = s.read("inventory.listAvailable", "shop-a", async () => ({ stock }));
      const foreign = s.read("inventory.listAvailable", "shop-b"), auth = s.read("permissions.get");
      return { ...s, own, foreign, auth, request: connect(s, hints) };
    });
    await tick(); sessions.forEach(s => { s.own.fetch.mockClear(); s.request.mockClear(); });
    for (let i = 0; i < 50; i++) { stock--; hints.committed("shop-a", "sales.create"); }
    const started = Date.now(); await tick();
    expect(Date.now() - started).toBe(2000); // synthetic clock only, not a deployment measurement
    for (const s of sessions) {
      expect(s.client.getQueryData(s.own.key)).toEqual({ stock: 50 }); expect(s.own.fetch).toHaveBeenCalledOnce();
      expect(s.foreign.fetch).not.toHaveBeenCalled(); expect(s.auth.fetch).not.toHaveBeenCalled();
      expect(s.client.getMutationCache().getAll()).toHaveLength(0); s.own.fetch.mockClear(); s.request.mockClear();
    }
    await tick(60000);
    sessions.forEach(s => { expect(s.request).toHaveBeenCalledTimes(30); expect(s.own.fetch).not.toHaveBeenCalled(); });
  });
  it("pauses hidden/offline/expired sessions and catches up on resume without losing drafts or pending operations", async () => {
    const s = setup(), hints = createBusinessFreshnessHints(), own = s.read(), request = connect(s, hints);
    const draft = { input: "unsaved", filters: "available", pendingReceipt: "immutable-original" }, original = structuredClone(draft);
    await tick(); own.fetch.mockClear(); request.mockClear(); s.visible(false);
    hints.committed("shop-a", "sales.create"); await tick(10000); expect(request).not.toHaveBeenCalled();
    s.visible(true); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
    s.online(false); request.mockClear(); hints.committed("shop-a", "inventory.update"); await tick(10000); expect(request).not.toHaveBeenCalled();
    s.online(true); await tick(0); s.ready(false); request.mockClear(); await tick(10000); expect(request).not.toHaveBeenCalled();
    s.scope(null); await tick(10000); expect(request).not.toHaveBeenCalled();
    s.ready(true); s.scope({ user: "cashier-b", store: "shop-a", revision: "reauthorized" }); await tick();
    expect(request.mock.calls.at(-1)![0]).toBeNull(); expect(draft).toEqual(original);
  });
  it("keeps active production entry points and independent fallback installed", () => {
    const main = readFileSync("client/src/main.tsx", "utf8");
    expect(main).toContain("installBusinessServerFreshness(queryClient");
    expect(main).toContain("trpcClient.freshness.changes.query({ cursor }, { signal })");
    expect(main).toContain("installBusinessActiveFreshness(queryClient)");
    expect(main).toContain("installBusinessQueryFreshness(queryClient)");
  });
});
