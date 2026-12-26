import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { COMPLETE_BUSINESS_OPERATION_EFFECTS as BUSINESS_OPERATION_EFFECTS, businessMutationEffects, installBusinessQueryFreshness, isQueryAffectedByEffects } from "../client/src/lib/businessQueryFreshness";
import { BUSINESS_ACTIVE_REFRESH_POLICY as P, installBusinessActiveFreshness, isBusinessActiveRead } from "../client/src/lib/businessActiveFreshness";
import type { Rem24RefreshScope } from "../client/src/lib/rem24RefreshFinancial";
const key = (path: string, input?: unknown) => [path.split("."), { type: "query", input }];
const stops: (() => void)[] = [], clients: QueryClient[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { stops.splice(0).reverse().forEach(fn => fn()); clients.splice(0).forEach(c => c.clear()); vi.useRealTimers(); vi.restoreAllMocks(); });
function harness() {
  const c = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(c); let scope: Rem24RefreshScope | null = { user: "one", store: "A", revision: "1" }, visible = true, online = true, ready = true;
  const window = new EventTarget(), document = new EventTarget();
  const stop = installBusinessActiveFreshness(c, { window, document, now: Date.now, scope: () => scope, visible: () => visible, online: () => online, ready: () => ready }); stops.push(stop);
  const read = (path: string, input?: unknown, opts: any = {}) => {
    const queryKey = key(path, input); c.setQueryData(queryKey, { value: "old" }, { updatedAt: Date.now() - (opts.age ?? P.minAgeMs) });
    const fetch = vi.fn(opts.fn ?? (async () => ({ value: "new" })));
    const obs = new QueryObserver(c, { queryKey, queryFn: fetch, enabled: opts.enabled ?? true, staleTime: opts.static ? "static" : 300_000 });
    if (opts.active !== false) stops.push(obs.subscribe(() => {}));
    return { fetch, obs, queryKey };
  };
  return { c, read, stop, window, setScope: (s: Rem24RefreshScope | null) => { scope = s; }, setVisible: (v: boolean) => { visible = v; }, setOnline: (v: boolean) => { online = v; }, setReady: (v: boolean) => { ready = v; } };
}
const tick = () => vi.advanceTimersByTimeAsync(P.intervalMs + 1);
describe("XM-14-01 complete typed mutation contracts", () => {
  it("covers each current source operation, including financial imported procedures", () => {
    const manifest = JSON.parse(readFileSync("scripts/remediation/v2/effects-source.json", "utf8"));
    for (const [router, names] of Object.entries(manifest) as [string, string[]][]) for (const name of names.filter(n => !n.startsWith("employee."))) {
      expect(Object.hasOwn(BUSINESS_OPERATION_EFFECTS, `${router}.${name}`), `${router}.${name}`).toBe(true);
    }
    expect(Object.keys(BUSINESS_OPERATION_EFFECTS).length).toBeGreaterThan(240);
    for (const [path, effects] of Object.entries(BUSINESS_OPERATION_EFFECTS)) {
      expect(businessMutationEffects([path.split(".")]), path).toEqual(effects);
      expect(isQueryAffectedByEffects(key("auth.me"), new Set(effects)), path).toBe(false);
      expect(isQueryAffectedByEffects(key("permissions.get"), new Set(effects)), path).toBe(false);
      expect(isQueryAffectedByEffects(key("hr.payroll.list"), new Set(effects)), path).toBe(effects.includes("hr" as never));
    }
  });
  it.each([
    ["unified.allocateAdvance", "unified.financeBalances", "inventory.listAvailable"],
    ["partyDirectory.edit", "customerDirectory.search", "hr.payroll.list"],
    ["loyalty.wheel.spin", "inventory.listAvailable", "reports.sales"],
    ["externalMaintenance.simpleComplete", "reports.stock", "reports.sales"],
    ["inventory.updateWithSync", "sales.list", "hr.payroll.list"],
    ["partyVouchers.createAdvance", "reports.purchases", "reports.stock"],
    ["warranties.resolveClaim", "cashRegister.activeSession", "reports.sales"],
  ])("%s refreshes affected filters and not %s unrelated reads", async (path, yes, no) => {
    const { c } = harness(); stops.push(installBusinessQueryFreshness(c));
    for (const p of [yes, no]) for (const page of [0, 1]) c.setQueryData(key(p, { page }), {});
    const fn = vi.fn(async () => ({ committed: true })); const m = c.getMutationCache().build(c, { mutationKey: [path.split(".")], mutationFn: fn });
    await m.execute(undefined); await vi.advanceTimersByTimeAsync(61);
    for (const page of [0, 1]) { expect(c.getQueryState(key(yes, { page }))?.isInvalidated).toBe(true); expect(c.getQueryState(key(no, { page }))?.isInvalidated).toBe(false); }
    expect(fn).toHaveBeenCalledOnce(); expect(m.state.status).toBe("success");
  });
  it("previews and notification acknowledgements produce no effect", () => {
    for (const p of ["existingStock.previewImport", "maintenancePortal.verify", "attendance.faceChallenge", "hr.notifications.markRead"]) expect(businessMutationEffects([p.split(".")])).toEqual([]);
  });
});
describe("XM-16-07 active independent-client freshness", () => {
  it("refreshes a second independent client without focus, sharing cache, or any second write", async () => {
    const a = harness(), b = harness(); let value = 2;
    const readA = a.read("inventory.listAvailable", undefined, { fn: async () => ({ value }) });
    const readB = b.read("inventory.listAvailable", undefined, { fn: async () => ({ value }) });
    stops.push(installBusinessQueryFreshness(a.c)); const fn = vi.fn(async () => { value = 1; return { committed: true }; });
    const m = a.c.getMutationCache().build(a.c, { mutationKey: [["sales", "create"]], mutationFn: fn }); await m.execute(undefined);
    await vi.advanceTimersByTimeAsync(61); expect(readA.obs.getCurrentResult().data).toEqual({ value: 1 }); expect(readB.obs.getCurrentResult().data).toEqual({ value: "old" });
    await tick(); expect(readB.obs.getCurrentResult().data).toEqual({ value: 1 }); expect(fn).toHaveBeenCalledOnce();
    expect(b.c.getMutationCache().getAll()).toHaveLength(0);
  });
  it("refreshes active operational and financial reads only, preserving detached draft state", async () => {
    const h = harness(), draft = { name: "مسودة", lines: [{ quantity: 1, price: 25000 }] }, saved = JSON.stringify(draft);
    const stock = h.read("inventory.searchAvailable"), finance = h.read("customerView.balance", { id: "customer" });
    const excluded = [h.read("permissions.get"), h.read("settings.get"), h.read("accounting.export"), h.read("debts.list", {}, { active: false }), h.read("sales.list", {}, { enabled: false }), h.read("reports.stock", {}, { static: true }), h.read("inventory.listAvailable", { storeId: "B" }), h.read("sales.getById", { id: "new" }, { age: 0 })];
    await tick(); expect(stock.fetch).toHaveBeenCalledOnce(); expect(finance.fetch).toHaveBeenCalledOnce(); excluded.forEach(r => expect(r.fetch).not.toHaveBeenCalled()); expect(JSON.stringify(draft)).toBe(saved);
  });
  it("pauses hidden, offline, access-locked and unauthenticated clients", async () => {
    const h = harness(), r = h.read("inventory.listAvailable"); h.setVisible(false); await tick(); h.setVisible(true); h.setOnline(false); await tick(); h.setOnline(true); h.setReady(false); await tick(); h.setReady(true); h.setScope(null); await tick(); expect(r.fetch).not.toHaveBeenCalled();
    h.setScope({ user: "one", store: "A", revision: "1" }); await tick(); expect(r.fetch).toHaveBeenCalledOnce();
  });
  it("limits batches to twelve queries and two concurrent reads; stops queue at scope switch", async () => {
    const h = harness(); let active = 0, peak = 0; const resolves: (() => void)[] = [];
    const reads = Array.from({ length: 20 }, (_, page) => h.read("debts.list", { page }, { fn: async () => { active++; peak = Math.max(peak, active); await new Promise<void>(resolve => resolves.push(resolve)); active--; return { page }; } }));
    await tick(); expect(active).toBe(2);
    for (let i = 0; i < 12; i++) { resolves.splice(0).forEach(fn => fn()); await vi.advanceTimersByTimeAsync(0); }
    expect(peak).toBe(2); expect(reads.reduce((n, r) => n + r.fetch.mock.calls.length, 0)).toBe(12);
    h.stop(); expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels an owned in-flight read on session change and rejects its late result", async () => {
    const h = harness(); let resolve!: (v: unknown) => void; const r = h.read("inventory.listAvailable", {}, { fn: () => new Promise(done => { resolve = done; }) });
    await tick(); expect(r.fetch).toHaveBeenCalledOnce(); h.setScope({ user: "other", store: "B", revision: "2" }); h.window.dispatchEvent(new Event("milon:session-change")); resolve({ leaked: true }); await vi.advanceTimersByTimeAsync(0);
    expect(r.obs.getCurrentResult().data).toEqual({ value: "old" });
  });
  it("read failure does not turn a committed write into failure or replay it", async () => {
    const h = harness(), r = h.read("cashRegister.activeSession", {}, { fn: async () => { throw Error("read down"); } });
    const fn = vi.fn(async () => ({ committed: true })), m = h.c.getMutationCache().build(h.c, { mutationFn: fn }); await m.execute(undefined); await tick();
    expect(r.obs.getCurrentResult().isError).toBe(true); expect(m.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce();
  });
  it("does not starve other active pages behind twelve persistently failing reads", async () => {
    const h = harness();
    const reads = Array.from({ length: 20 }, (_, page) => h.read("debts.list", { page }, { fn: async () => { throw Error("read down"); } }));
    await tick(); expect(reads.filter(r => r.fetch.mock.calls.length).length).toBe(12);
    await tick(); expect(reads.every(r => r.fetch.mock.calls.length > 0)).toBe(true);
  });
  it("has an exact read contract, not auth/settings/export router polling", () => {
    for (const p of ["inventory.availableByIds", "customerView.balance", "reports.stock", "accounting.overview"]) expect(isBusinessActiveRead(key(p))).toBe(true);
    for (const p of ["auth.me", "users.me", "permissions.get", "settings.get", "sales.create", "inventory.futureRead"]) expect(isBusinessActiveRead(key(p))).toBe(false);
    expect(isBusinessActiveRead([["inventory", "listAvailable"], { type: "infinite" }])).toBe(false);
  });
});
