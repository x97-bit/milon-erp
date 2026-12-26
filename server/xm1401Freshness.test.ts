import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBusinessFreshnessHints, notifyCommittedBusinessMutation, BUSINESS_SERVER_HINT_POLICY } from "./businessFreshness";
import { BUSINESS_SERVER_REFRESH_POLICY as policy, installBusinessServerFreshness, isBusinessFreshnessSnapshot,
  type BusinessServerFreshnessEnvironment } from "../client/src/lib/businessServerFreshness";
import type { BusinessFreshnessScope } from "../client/src/lib/businessEffectChannel";
import { installBusinessQueryFreshness } from "../client/src/lib/businessQueryFreshness";

const key = (path: string, storeId = "shop-a", page = 1) => [path.split("."), { type: "query", input: { storeId, page } }];
const stops: (() => void)[] = [], clients: QueryClient[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  stops.splice(0).reverse().forEach(fn => fn()); clients.splice(0).forEach(c => c.clear());
  vi.restoreAllMocks(); vi.useRealTimers();
});
const tick = (ms = policy.intervalMs) => vi.advanceTimersByTimeAsync(ms);
function client() {
  const c = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity, retry: false } } });
  clients.push(c); return c;
}
function environment(user = "cashier-a") {
  let scope: BusinessFreshnessScope | null = { user, store: "shop-a", revision: "1" }, visible = true, online = true, ready = true;
  const changes = new Set<() => void>(), window = new EventTarget(), document = new EventTarget();
  const env: BusinessServerFreshnessEnvironment = { window, document, scope: () => scope,
    visible: () => visible, online: () => online, ready: () => ready,
    session: fn => { changes.add(fn); return () => { changes.delete(fn); }; },
  };
  return { env, setScope: (value: BusinessFreshnessScope | null) => { scope = value; changes.forEach(fn => fn()); },
    visible: (value: boolean) => { visible = value; document.dispatchEvent(new Event("visibilitychange")); },
    online: (value: boolean) => { online = value; window.dispatchEvent(new Event(value ? "online" : "offline")); },
    ready: (value: boolean) => { ready = value; },
  };
}
function read(c: QueryClient, path = "inventory.listAvailable", storeId = "shop-a", fn: () => Promise<unknown> = async () => ({ fresh: true })) {
  const queryKey = key(path, storeId); c.setQueryData(queryKey, { fresh: false });
  const fetch = vi.fn(fn), observer = new QueryObserver(c, { queryKey, queryFn: fetch, retry: false, staleTime: Infinity });
  stops.push(observer.subscribe(() => {})); return { fetch, queryKey, observer };
}
function connect(c: QueryClient, e: ReturnType<typeof environment>, hints: ReturnType<typeof createBusinessFreshnessHints>) {
  const request = vi.fn(async (cursor) => hints.snapshot(e.env.scope()!.store, cursor));
  stops.push(installBusinessServerFreshness(c, request, e.env)); return request;
}

describe("XM-14-01 server path-only commit hints", () => {
  it("only publishes successful business mutations; notifications/previews/failed reads do not publish", async () => {
    const hints = createBusinessFreshnessHints(), first = hints.snapshot("shop-a");
    const cursor = { epoch: first.epoch, revision: first.revision };
    const response = { ok: true, data: { privateCustomer: "must-not-be-a-hint" } };
    expect(await notifyCommittedBusinessMutation("shop-a", "sales.create", "mutation", async () => response, hints)).toBe(response);
    for (const path of ["users.login", "hr.notifications.markRead", "existingStock.previewImport"]) {
      await notifyCommittedBusinessMutation("shop-a", path, "mutation", async () => response, hints);
    }
    await notifyCommittedBusinessMutation("shop-a", "sales.create", "query", async () => response, hints);
    await notifyCommittedBusinessMutation("shop-a", "sales.create", "mutation", async () => ({ ok: false }), hints);
    await expect(notifyCommittedBusinessMutation("shop-a", "sales.create", "mutation", async () => { throw Error("stock rejected"); }, hints)).rejects.toThrow("stock rejected");
    expect(hints.snapshot("shop-a", cursor)).toMatchObject({ revision: 1, reset: false, paths: ["sales.create"] });
    expect(JSON.stringify(hints.snapshot("shop-a", cursor))).not.toContain("privateCustomer");
    expect(hints.snapshot("shop-b").revision).toBe(0);
  });
  it("cannot turn a committed result into an error when notification fails", async () => {
    const hints = createBusinessFreshnessHints(); vi.spyOn(hints, "committed").mockImplementation(() => { throw Error("hints unavailable"); });
    const result = { ok: true, operation: "pending-original" };
    expect(await notifyCommittedBusinessMutation("shop-a", "sales.create", "mutation", async () => result, hints)).toBe(result);
  });
  it("bounds rapid change history and forces catch-up after history loss or epoch changes", () => {
    const hints = createBusinessFreshnessHints(), first = hints.snapshot("shop-a");
    for (let i = 0; i < 80; i++) hints.committed("shop-a", i % 2 ? "sales.create" : "maintenance.update");
    expect(hints.snapshot("shop-a", first)).toMatchObject({ reset: true, revision: 80, paths: [] });
    expect(hints.snapshot("shop-a", { epoch: first.epoch, revision: 79 }).paths).toEqual(["sales.create"]);
    const recent = hints.snapshot("shop-a", { epoch: first.epoch, revision: 16 });
    expect(recent.reset).toBe(false); expect(recent.paths).toHaveLength(2);
    const restarted = createBusinessFreshnessHints(); expect(restarted.snapshot("shop-a", first).reset).toBe(true);
    for (let i = 0; i < BUSINESS_SERVER_HINT_POLICY.maxStores; i++) hints.snapshot(`other-${i}`);
    expect(hints.snapshot("shop-a", recent).reset).toBe(true);
  });
  it("uses authenticated initialization, no caller-selected store and no client publishing route", () => {
    const router = readFileSync("server/businessFreshnessRouter.ts", "utf8"), init = readFileSync("server/trpc.ts", "utf8");
    expect(router).toContain("changes: protectedProcedure.input"); expect(router).toContain("const store = ctx.user.storeId");
    expect(router).toContain(".strict()"); expect(router).not.toContain(".mutation(");
    expect(init).toContain(".use(hasActiveSubscription).use(businessCommitHints)");
    const main = readFileSync("client/src/main.tsx", "utf8"); expect(main).toContain("trpcClient.freshness.changes.query({ cursor }, { signal })");
    expect(main).toContain('procedurePath === "freshness.changes"');
    expect(main).toContain("installBusinessActiveFreshness(queryClient)");
  });
});

describe("XM-14-01 independent active clients", () => {
  it.each([2, 5])("refreshes %i independent cashiers/tabs within 2 seconds in a synthetic healthy clock", async count => {
    const hints = createBusinessFreshnessHints(); let stock = 8;
    const sessions = Array.from({ length: count }, (_, index) => {
      const c = client(), e = environment(`cashier-${index}`), own = read(c, "inventory.listAvailable", "shop-a", async () => ({ stock }));
      const request = connect(c, e, hints); return { c, own, request };
    });
    await tick(); sessions.forEach(s => { s.own.fetch.mockClear(); s.request.mockClear(); });
    const start = Date.now(); stock--; hints.committed("shop-a", "sales.create");
    await tick();
    for (const s of sessions) {
      expect(s.c.getQueryData(s.own.queryKey)).toEqual({ stock: 7 }); expect(s.own.fetch).toHaveBeenCalledOnce();
      expect(s.request).toHaveBeenCalledOnce(); expect(s.c.getMutationCache().getAll()).toHaveLength(0);
    }
    expect(Date.now() - start).toBe(2_000);
    // Five-client cost: 150 compact requests/minute, zero row reads while unchanged.
    sessions.forEach(s => { s.own.fetch.mockClear(); s.request.mockClear(); });
    await tick(60_000);
    sessions.forEach(s => { expect(s.request).toHaveBeenCalledTimes(30); expect(s.own.fetch).not.toHaveBeenCalled(); });
    expect(Buffer.byteLength(JSON.stringify(hints.snapshot("shop-a", hints.snapshot("shop-a"))))).toBeLessThan(180);
  });
  it("invalidates retained filters/pages and critical business reads without foreign-store or permission changes", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints();
    const paths = ["inventory.listAvailable", "inventory.findAvailableExact", "cashRegister.tillStatus", "customerView.balance",
      "accounting.statements.supplier", "maintenance.list", "delivery.statement", "sales.list"];
    const own = paths.map(path => read(c, path)), foreign = read(c, "inventory.listAvailable", "shop-b"), auth = read(c, "permissions.get");
    const retained = key("inventory.listAvailable", "shop-a", 3); c.setQueryData(retained, { page: 3 });
    const ui = { draft: "unsaved", filters: { status: "available" }, scroll: 420, operationId: "original-pending" };
    const original = structuredClone(ui); connect(c, e, hints); await tick();
    own.forEach(r => r.fetch.mockClear()); hints.committed("shop-a", "sales.create"); await tick();
    own.forEach(r => expect(r.fetch).toHaveBeenCalledOnce()); expect(c.getQueryState(retained)?.isInvalidated).toBe(true);
    expect(foreign.fetch).not.toHaveBeenCalled(); expect(auth.fetch).not.toHaveBeenCalled(); expect(ui).toEqual(original);
  });
  it("coalesces 50 consecutive writes into one read per affected active query, with narrow debt effects", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(), stock = read(c), till = read(c, "cashRegister.tillStatus");
    connect(c, e, hints); await tick(); stock.fetch.mockClear(); till.fetch.mockClear();
    for (let i = 0; i < 50; i++) hints.committed("shop-a", "debts.recordPayment");
    await tick(); expect(till.fetch).toHaveBeenCalledOnce(); expect(stock.fetch).not.toHaveBeenCalled();
  });
  it("pauses while hidden/offline/locked and catches up immediately on network recovery", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(), own = read(c), request = connect(c, e, hints);
    await tick(); own.fetch.mockClear(); request.mockClear();
    e.online(false); hints.committed("shop-a", "inventory.update"); await tick(10_000); expect(request).not.toHaveBeenCalled();
    e.online(true); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
    e.visible(false); request.mockClear(); await tick(10_000); expect(request).not.toHaveBeenCalled();
    e.visible(true); await tick(0); e.ready(false); request.mockClear(); await tick(10_000); expect(request).not.toHaveBeenCalled();
  });
  it("retains the old cursor after failed subsequent reads and retries without write replay", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(); let fail = false;
    const own = read(c, "inventory.listAvailable", "shop-a", async () => { if (fail) throw Error("read failed"); return { fresh: true }; });
    const request = connect(c, e, hints); await tick(); fail = true; hints.committed("shop-a", "sales.create"); await tick();
    expect(c.getQueryData(own.queryKey)).toEqual({ fresh: true }); expect(c.getQueryState(own.queryKey)?.isInvalidated).toBe(true);
    const failedCursor = request.mock.calls.at(-1)![0]; fail = false; await tick(policy.intervalMs * 2);
    expect(request.mock.calls.at(-1)![0]).toEqual(failedCursor); expect(c.getQueryState(own.queryKey)?.isInvalidated).toBe(false);
    expect(c.getMutationCache().getAll()).toHaveLength(0);
  });
  it.each(["user", "store", "revision"] as const)("drops late hints after %s switching and initializes the new scope", async part => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(), own = read(c);
    let complete!: (value: unknown) => void, signal!: AbortSignal;
    const request = vi.fn((_cursor, currentSignal: AbortSignal) => { signal = currentSignal; return new Promise(done => { complete = done; }); });
    stops.push(installBusinessServerFreshness(c, request, e.env)); await tick();
    const oldStore = e.env.scope()!.store; e.setScope({ ...e.env.scope()!, [part]: "changed" });
    c.setQueryData(own.queryKey, { newScope: true }); expect(signal.aborted).toBe(true);
    complete(hints.snapshot(oldStore)); await tick(0); expect(own.fetch).not.toHaveBeenCalled();
    expect(c.getQueryData(own.queryKey)).toEqual({ newScope: true });
    await tick(); expect(request.mock.calls.at(-1)![0]).toBeNull();
  });
  it("cancels only freshness-owned reads on session termination and prevents a late cache overwrite", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(); let finish!: (value: unknown) => void, other!: (value: unknown) => void;
    const own = read(c, "inventory.listAvailable", "shop-a", () => new Promise(done => { finish = done; }));
    const auth = read(c, "permissions.get", "shop-a", () => new Promise(done => { other = done; }));
    const authPending = c.refetchQueries({ queryKey: auth.queryKey, exact: true }); connect(c, e, hints);
    await tick(); e.setScope(null); c.setQueryData(own.queryKey, { newSession: true });
    finish({ oldSession: true }); other({ permissions: true }); await authPending; await tick(0);
    expect(c.getQueryData(own.queryKey)).toEqual({ newSession: true }); expect(c.getQueryData(auth.queryKey)).toEqual({ permissions: true });
  });
  it("backs off failed/malformed/foreign responses and performs no polling without active operational observers", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints();
    const request = vi.fn(async () => hints.snapshot("shop-b")); stops.push(installBusinessServerFreshness(c, request, e.env));
    c.setQueryData(key("inventory.listAvailable"), { retained: true }); await tick(10_000); expect(request).not.toHaveBeenCalled();
    const own = read(c); await tick(); expect(request).toHaveBeenCalledOnce(); expect(own.fetch).not.toHaveBeenCalled();
    await tick(policy.intervalMs); expect(request).toHaveBeenCalledOnce(); await tick(policy.intervalMs); expect(request).toHaveBeenCalledTimes(2);
    for (const bad of [null, { ...hints.snapshot("shop-a"), revision: NaN }, { ...hints.snapshot("shop-a"), paths: ["private:payload"] },
      { ...hints.snapshot("shop-a"), secret: "not-allowed" }]) expect(isBusinessFreshnessSnapshot(bad)).toBe(false);
  });
  it("keeps repeated server and cross-tab invalidation hints safe without replaying a committed mutation", async () => {
    const c = client(), e = environment(), hints = createBusinessFreshnessHints(), own = read(c); connect(c, e, hints); await tick();
    // The server and existing cross-tab path both invalidate rather than append
    // data or replay a mutation; a repeated hint remains safe.
    stops.push(installBusinessQueryFreshness(c));
    const mutation = c.getMutationCache().build(c, { mutationKey: [["sales", "create"]], mutationFn: async () => ({ operation: "original" }) });
    await mutation.execute(undefined); hints.committed("shop-a", "sales.create"); await tick();
    expect(mutation.state.status).toBe("success"); expect(c.getMutationCache().getAll()).toHaveLength(1);
    expect(c.getQueryData(own.queryKey)).toEqual({ fresh: true });
  });
});
