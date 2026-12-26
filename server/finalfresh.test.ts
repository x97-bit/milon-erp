import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_ACTIVE_REFRESH_POLICY as activePolicy, installBusinessActiveFreshness, isBusinessActiveRead } from "../client/src/lib/businessActiveFreshness";
import { BUSINESS_SERVER_REFRESH_POLICY as serverPolicy, installBusinessServerFreshness, isBusinessFreshnessSnapshot, type BusinessServerFreshnessEnvironment } from "../client/src/lib/businessServerFreshness";
import { isBusinessQuery, isQueryAffectedByEffects } from "../client/src/lib/businessQueryFreshness";
import { READ_CONNECTION_LOST } from "../client/src/lib/storeAccessGate";
import type { BusinessFreshnessScope } from "../client/src/lib/businessEffectChannel";
import type { Rem24RefreshEnvironment } from "../client/src/lib/rem24RefreshFinancial";
import { businessMutationEffects, isBusinessMutationPath } from "../shared/businessFreshnessEffects";
import { createBusinessFreshnessHints } from "./businessFreshness";
import { createV6FBusinessFreshness } from "./v6FBusinessFreshnessTransport";

const clients: QueryClient[] = [], stops: (() => void)[] = [];
const key = (path: string, storeId = "shop-a", input: Record<string, unknown> = {}) => [path.split("."), { type: "query", input: { storeId, ...input } }];
const tick = (ms = serverPolicy.intervalMs) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => {
  stops.splice(0).reverse().forEach(stop => stop());
  clients.splice(0).forEach(client => client.clear());
  vi.clearAllTimers(); vi.restoreAllMocks(); vi.useRealTimers();
});
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  let scope: BusinessFreshnessScope | null = { user: "cashier-a", store: "shop-a", revision: "1" }, visible = true, online = true, ready = true;
  const window = new EventTarget(), document = new EventTarget(), sessionListeners = new Set<() => void>();
  const accessFailure = vi.fn();
  const env: BusinessServerFreshnessEnvironment & Rem24RefreshEnvironment = {
    window, document, scope: () => scope, visible: () => visible, online: () => online, ready: () => ready, now: Date.now,
    session: fn => { sessionListeners.add(fn); return () => { sessionListeners.delete(fn); }; }, accessFailure,
  };
  function read(path = "inventory.listAvailable", store = "shop-a", fn: () => Promise<unknown> = async () => ({ fresh: true }), enabled = true, age = 0) {
    const queryKey = key(path, store);
    client.setQueryData(queryKey, { retained: true }, { updatedAt: Date.now() - age });
    const fetch = vi.fn(fn), observer = new QueryObserver(client, { queryKey, queryFn: fetch, retry: false, staleTime: Infinity, enabled });
    stops.push(observer.subscribe(() => {}));
    return { queryKey, fetch, observer };
  }
  return { client, env, read, accessFailure,
    setScope: (value: BusinessFreshnessScope | null) => {
      scope = value; sessionListeners.forEach(fn => fn()); window.dispatchEvent(new Event("milon:session-change"));
    },
    setOnline: (value: boolean) => { online = value; window.dispatchEvent(new Event(value ? "online" : "offline")); },
    setVisible: (value: boolean) => { visible = value; document.dispatchEvent(new Event("visibilitychange")); },
    setReady: (value: boolean) => { ready = value; },
  };
}
function connect(s: ReturnType<typeof setup>, hints = createBusinessFreshnessHints()) {
  const request = vi.fn(async (cursor, _signal: AbortSignal) => hints.snapshot(s.env.scope()!.store, cursor));
  stops.push(installBusinessServerFreshness(s.client, request, s.env));
  return { hints, request };
}

const missedReads = [
  "accessories.inventory.list", "accessories.inventory.lowStock", "accessories.sales.list", "existingStock.list",
  "inventory.listReplacements", "inventoryMovements.ledger", "lowStockAlerts.list", "customerDirectory.detail",
  "partyBrowse.list", "partyDirectory.detail", "delivery.listShipments", "externalMaintenance.queueSummary",
  "externalMaintenance.financialHistory", "externalMaintenance.partInventoryOptions", "v2party.statement",
  "v2party.source", "v2party.document", "v2party.sellerDocument", "v2ledger.periodTrialBalance", "v2stock.writeOffDocument",
];
describe("finalfresh operational coverage and wire contracts", () => {
  it.each(missedReads)("recognizes mounted operational read %s and starts compact polling", async path => {
    expect(isBusinessActiveRead(key(path))).toBe(true);
    const s = setup(), own = s.read(path), { request } = connect(s);
    await tick(); expect(request).toHaveBeenCalledOnce(); expect(own.fetch).toHaveBeenCalledOnce();
  });
  it.each(["permissions.get", "partyVouchers.permissions", "v2party.capabilities", "warranties.coverageCapabilities", "customerDirectory.workflowAvailability", "inventory.export", "externalMaintenance.photoUrl"])("does not drive active polling for %s", path => {
    expect(isBusinessActiveRead(key(path))).toBe(false);
  });
  it("keeps access metadata outside business hint invalidation", () => {
    for (const path of ["partyVouchers.permissions", "v2party.capabilities", "warranties.coverageCapabilities", "customerDirectory.availability"]) {
      expect(isBusinessQuery(key(path))).toBe(false);
    }
    expect(isQueryAffectedByEffects(key("accessories.sales.list"), new Set(["sales"]))).toBe(true);
    expect(isQueryAffectedByEffects(key("accessories.sales.list"), new Set(["stock"]))).toBe(false);
    expect(isQueryAffectedByEffects(key("accessories.categories.list"), new Set(["stock"]))).toBe(false);
    expect(isQueryAffectedByEffects(key("accessories.categories.list"), new Set(["catalog"]))).toBe(true);
  });
  it("never starts exports or infinite queries through the active fallback", () => {
    expect(isBusinessActiveRead(key("v2party.statement", "shop-a", { fullExport: true }))).toBe(false);
    expect(isBusinessActiveRead(key("accounting.statements.customer", "shop-a", { exportAll: true }))).toBe(false);
    expect(isBusinessActiveRead([["inventory", "list"], { type: "infinite" }])).toBe(false);
  });
  it("rejects malformed wire paths equally for local and shared fallback without breaking legacy paths", async () => {
    const local = createBusinessFreshnessHints(), shared = createV6FBusinessFreshness(createBusinessFreshnessHints());
    const localCursor = local.snapshot("shop-a"), sharedCursor = await shared.read("shop-a");
    for (const path of ["sales.create:private", "sales..create", `sales.${"x".repeat(161)}`, "__proto__.create", "users.login", "existingStock.previewImport"]) {
      expect(isBusinessMutationPath(path)).toBe(false); local.committed("shop-a", path); shared.committed("shop-a", path);
    }
    expect(local.snapshot("shop-a", localCursor)).toMatchObject({ revision: 0, paths: [], reset: false });
    expect(await shared.read("shop-a", sharedCursor)).toMatchObject({ revision: 0, paths: [], reset: false });
    expect(businessMutationEffects([["sales", 42, "create"]])).toEqual([]);
    expect(isBusinessMutationPath("sales.legacyCreate")).toBe(true);
    local.committed("shop-a", "sales.legacyCreate");
    expect(local.snapshot("shop-a", localCursor).paths).toEqual(["sales.legacyCreate"]);
    expect(isBusinessFreshnessSnapshot({ ...local.snapshot("shop-a"), paths: ["users.login"] })).toBe(false);
  });
});

describe("finalfresh session and reconnect safety", () => {
  it("marks only current-store business cache stale offline and catches unchanged hints once on reconnect", async () => {
    const s = setup(), own = s.read(), foreign = s.read("inventory.listAvailable", "shop-b"), auth = s.read("permissions.get");
    const { request } = connect(s); await tick(); own.fetch.mockClear(); request.mockClear();
    s.setOnline(false);
    expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true);
    expect(s.client.getQueryState(foreign.queryKey)?.isInvalidated).toBe(false);
    expect(s.client.getQueryState(auth.queryKey)?.isInvalidated).toBe(false);
    await tick(10_000); expect(request).not.toHaveBeenCalled(); expect(own.fetch).not.toHaveBeenCalled();
    s.setOnline(true); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
    await tick(6_000); expect(own.fetch).toHaveBeenCalledOnce(); expect(foreign.fetch).not.toHaveBeenCalled(); expect(auth.fetch).not.toHaveBeenCalled();
  });
  it.each(["UNAUTHORIZED", "FORBIDDEN"])("passes direct %s hint denial to the existing boundary once and blocks unverified reads", async code => {
    const s = setup(), own = s.read(), { request } = connect(s); await tick(); own.fetch.mockClear();
    const denied = { data: { code }, message: "SESSION_CHANGED" }; request.mockRejectedValueOnce(denied);
    await tick(); expect(s.accessFailure).toHaveBeenCalledOnce(); expect(s.accessFailure).toHaveBeenCalledWith(denied);
    expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true); expect(own.fetch).not.toHaveBeenCalled();
    const count = request.mock.calls.length;
    await tick(30_000); s.env.window.dispatchEvent(new Event("focus")); await tick(0);
    expect(request).toHaveBeenCalledTimes(count);
    s.setScope({ user: "cashier-b", store: "shop-a", revision: "verified-2" }); await tick();
    expect(request.mock.calls.at(-1)![0]).toBeNull(); expect(own.fetch).toHaveBeenCalledOnce();
  });
  it("does not turn unmarked 404 or server/network errors into an authorization refusal", async () => {
    const s = setup(); s.read(); const { request } = connect(s); await tick();
    request.mockRejectedValueOnce({ data: { code: "NOT_FOUND" }, message: "Unknown route" }); await tick();
    expect(s.accessFailure).not.toHaveBeenCalled(); await tick(4_000); expect(request).toHaveBeenCalledTimes(3);
  });
  it("keeps a page-specific read permission refusal on its observer without resetting the entire session", async () => {
    const s = setup(); let denied = false;
    const own = s.read("inventory.listAvailable", "shop-a", async () => {
      if (denied) throw { data: { code: "FORBIDDEN" }, message: "inventoryView required" };
      return { fresh: true };
    });
    const { hints } = connect(s); await tick(); denied = true; hints.committed("shop-a", "sales.create"); await tick();
    expect(s.accessFailure).not.toHaveBeenCalled(); expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true);
    expect(s.client.getQueryState(own.queryKey)?.status).toBe("error");
  });
  it("gate closure marks rows unacknowledged and recovery requires no business mutation", async () => {
    const s = setup(), own = s.read(), { request } = connect(s); await tick(); own.fetch.mockClear(); request.mockClear();
    s.setReady(false); await tick(); expect(request).not.toHaveBeenCalled();
    expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true);
    s.setReady(true); await tick(); expect(own.fetch).toHaveBeenCalledOnce();
    expect(s.client.getMutationCache().getAll()).toHaveLength(0);
  });
  it("handles the existing read-connection-lost event without issuing a row read until recovery", async () => {
    const s = setup(), own = s.read(); connect(s); await tick(); own.fetch.mockClear();
    s.setReady(false); s.env.window.dispatchEvent(new Event(READ_CONNECTION_LOST));
    expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true); await tick(10_000); expect(own.fetch).not.toHaveBeenCalled();
    s.setReady(true); s.env.window.dispatchEvent(new Event("online")); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
  });
  it("never polls for only inactive, disabled, static or foreign-store reads", async () => {
    const s = setup(); s.client.setQueryData(key("inventory.listAvailable"), {});
    s.read("sales.list", "shop-a", async () => ({}), false); s.read("inventory.list", "shop-b");
    const queryKey = key("cashRegister.tillStatus"); s.client.setQueryData(queryKey, {});
    const observer = new QueryObserver(s.client, { queryKey, queryFn: async () => ({}), staleTime: "static" });
    stops.push(observer.subscribe(() => {}));
    const { request } = connect(s); await tick(10_000); expect(request).not.toHaveBeenCalled();
  });
});

describe("finalfresh bounded independent fallback", () => {
  it("recovers an offline current-store read immediately even with young retained data", async () => {
    const s = setup(), own = s.read(), foreign = s.read("inventory.listAvailable", "shop-b"), auth = s.read("permissions.get");
    stops.push(installBusinessActiveFreshness(s.client, s.env));
    s.setOnline(false); expect(s.client.getQueryState(own.queryKey)?.isInvalidated).toBe(true);
    await tick(30_000); expect(own.fetch).not.toHaveBeenCalled();
    s.setOnline(true); await tick(0); expect(own.fetch).toHaveBeenCalledOnce();
    expect(foreign.fetch).not.toHaveBeenCalled(); expect(auth.fetch).not.toHaveBeenCalled();
  });
  it("bounds failed-read retries and lets other old queries receive a turn", async () => {
    const s = setup(), failed = s.read("inventory.listAvailable", "shop-a", async () => { throw Error("unavailable"); }, true, 60_000);
    const other = s.read("sales.list", "shop-a", async () => ({}), true, 60_000);
    stops.push(installBusinessActiveFreshness(s.client, s.env));
    await tick(activePolicy.intervalMs); expect(failed.fetch).toHaveBeenCalledOnce(); expect(other.fetch).toHaveBeenCalledOnce();
    await tick(activePolicy.intervalMs); expect(failed.fetch).toHaveBeenCalledOnce();
    await tick(activePolicy.intervalMs); expect(failed.fetch).toHaveBeenCalledTimes(2);
    expect(s.client.getMutationCache().getAll()).toHaveLength(0);
  });
  it("limits each fallback batch to 12 reads, with no more than two in flight", async () => {
    const s = setup(); let running = 0, peak = 0;
    const fetches = Array.from({ length: 15 }, (_, page) => {
      const queryKey = key("inventory.list", "shop-a", { page }); s.client.setQueryData(queryKey, {}, { updatedAt: Date.now() - 60_000 });
      const fetch = vi.fn(async () => { running++; peak = Math.max(peak, running); await Promise.resolve(); running--; return {}; });
      const observer = new QueryObserver(s.client, { queryKey, queryFn: fetch, retry: false, staleTime: Infinity }); stops.push(observer.subscribe(() => {})); return fetch;
    });
    stops.push(installBusinessActiveFreshness(s.client, s.env)); await tick(activePolicy.intervalMs);
    expect(fetches.reduce((total, fetch) => total + fetch.mock.calls.length, 0)).toBe(activePolicy.maxQueries); expect(peak).toBeLessThanOrEqual(activePolicy.concurrency);
    await tick(activePolicy.intervalMs);
    expect(fetches.slice(12).every(fetch => fetch.mock.calls.length === 1)).toBe(true);
  });
  it("a hanging fallback read times out so later batches recover; its late result cannot overwrite a switched session", async () => {
    const s = setup(); let finish!: (value: unknown) => void;
    const own = s.read("inventory.listAvailable", "shop-a", () => new Promise(done => { finish = done; }), true, 60_000);
    const other = s.read("sales.list", "shop-a", async () => ({ fresh: true }), true, 60_000);
    stops.push(installBusinessActiveFreshness(s.client, s.env)); await tick(activePolicy.intervalMs);
    expect(own.fetch).toHaveBeenCalledOnce(); expect(other.fetch).toHaveBeenCalledOnce();
    await tick(activePolicy.requestTimeoutMs); expect(s.client.getQueryState(own.queryKey)?.fetchStatus).toBe("idle");
    s.setScope({ user: "cashier-b", store: "shop-a", revision: "2" });
    s.client.setQueryData(own.queryKey, { newSession: true }); finish({ oldSession: true }); await tick(0);
    expect(s.client.getQueryData(own.queryKey)).toEqual({ newSession: true });
    s.client.invalidateQueries({ queryKey: other.queryKey, exact: true, refetchType: "none" }); await tick(activePolicy.intervalMs);
    expect(other.fetch).toHaveBeenCalledTimes(2);
  });
  it("cancels only fallback-owned reads on handoff, preserving unrelated permissions and mutation identities", async () => {
    const s = setup(); let finish!: (value: unknown) => void, finishAuth!: (value: unknown) => void;
    const own = s.read("inventory.listAvailable", "shop-a", () => new Promise(done => { finish = done; }), true, 60_000);
    const auth = s.read("permissions.get", "shop-a", () => new Promise(done => { finishAuth = done; }));
    const authPending = s.client.refetchQueries({ queryKey: auth.queryKey, exact: true });
    const write = vi.fn(async () => ({ receipt: "original" }));
    const mutation = s.client.getMutationCache().build(s.client, { mutationKey: [["sales", "create"]], mutationFn: write }); await mutation.execute(undefined);
    stops.push(installBusinessActiveFreshness(s.client, s.env)); await tick(activePolicy.intervalMs);
    s.setScope(null); s.client.setQueryData(own.queryKey, { locked: true }); finish({ oldSession: true }); finishAuth({ authorized: true }); await authPending; await tick(0);
    expect(s.client.getQueryData(own.queryKey)).toEqual({ locked: true }); expect(s.client.getQueryData(auth.queryKey)).toEqual({ authorized: true });
    expect(write).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success");
  });
});
