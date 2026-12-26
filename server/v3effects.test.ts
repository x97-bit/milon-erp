import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { BUSINESS_MUTATION_EFFECTS, COMPLETE_BUSINESS_OPERATION_EFFECTS, businessMutationEffects, installBusinessQueryFreshness, isQueryAffectedByEffects, type BusinessEffect } from "../client/src/lib/businessQueryFreshness";
import { BUSINESS_ACTIVE_REFRESH_POLICY as P, installBusinessActiveFreshness } from "../client/src/lib/businessActiveFreshness";
import { REM24_REFRESH_POLICY, installRem24FinancialRefresh } from "../client/src/lib/rem24RefreshFinancial";
import { isBusinessEffectNotice, type BusinessEffectEnvironment, type BusinessEffectNotice, type BusinessFreshnessScope } from "../client/src/lib/businessEffectChannel";

const key = (path: string, input?: unknown) => [path.split("."), { type: "query", input }];
const mutationKey = (path: string) => [path.split(".")];
const stops: (() => void)[] = [], clients: QueryClient[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { stops.splice(0).reverse().forEach(fn => fn()); clients.splice(0).forEach(c => c.clear()); vi.useRealTimers(); vi.restoreAllMocks(); });
function client() {
  const c = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(c); return c;
}
const reads: Record<BusinessEffect, string> = {
  sales: "sales.list", stock: "inventory.listAvailable", purchases: "supplierPurchases.list", returns: "returns.list",
  cash: "cashRegister.activeSession", ledger: "accounting.overview", statements: "unified.statement", debts: "debts.list",
  installments: "installments.list", delivery: "delivery.listCompanies", maintenance: "maintenance.list", warranties: "warranties.list",
  customers: "customerDirectory.search", loyalty: "loyalty.customers.list", catalog: "productCategories.list", settings: "settings.get",
  hr: "hr.payroll.list", attendance: "attendance.admin.overview", salesPerformance: "hr.employees.performance", bank: "v2bank.list",
};
const v2 = JSON.parse(readFileSync("scripts/remediation/v2/effects-source.json", "utf8")) as Record<string, string[]>;
const baseline = Object.entries(v2).flatMap(([router, names]) => names.map(name => `${router}.${name}`));
const additions = Object.keys(COMPLETE_BUSINESS_OPERATION_EFFECTS).filter(path => !baseline.includes(path));

function mutationsInRouter(router: string): string[] {
  const source = ts.createSourceFile(`${router}Router.ts`, readFileSync(`server/${router}Router.ts`, "utf8"), ts.ScriptTarget.Latest, true);
  let result: string[] = [];
  const hasMutation = (node: ts.Node): boolean => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "mutation") return true;
    // Follow the builder expression, not handlers' internal business functions.
    if (ts.isCallExpression(node)) return hasMutation(node.expression);
    if (ts.isPropertyAccessExpression(node)) return hasMutation(node.expression);
    return false;
  };
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === `${router}Router` && node.initializer && ts.isCallExpression(node.initializer)) {
      const record = node.initializer.arguments[0];
      if (record && ts.isObjectLiteralExpression(record)) result = record.properties.filter(ts.isPropertyAssignment).filter(p => hasMutation(p.initializer)).map(p => `${router}.${p.name.getText(source).replace(/["']/g, "")}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source); return result;
}

describe("XM-14-01 source-complete effects and preserved committed state", () => {
  it("retains all 255 V2 source contracts, not merely a passing count", () => {
    expect(baseline).toHaveLength(255);
    expect(new Set(baseline).size).toBe(255);
    for (const path of baseline) expect(Object.hasOwn(COMPLETE_BUSINESS_OPERATION_EFFECTS, path), path).toBe(true);
  });
  it.each(["v2ledger", "v2bank", "v2preturn", "v2freight", "v2advances", "v2party", "v2stock"])("%s covers each currently exported mutation from the actual AST", router => {
    const actual = mutationsInRouter(router);
    expect(actual.length).toBeGreaterThan(0);
    const declared = Object.keys(COMPLETE_BUSINESS_OPERATION_EFFECTS).filter(path => path.startsWith(`${router}.`));
    expect(declared.sort()).toEqual(actual.sort());
  });
  it.each([...baseline, ...additions])("%s commits once and refreshes every dependent retained filter without losing its draft", async path => {
    const c = client(); stops.push(installBusinessQueryFreshness(c));
    const effects = businessMutationEffects(mutationKey(path));
    const draft = { title: "مسودة غير محفوظة", requestId: "stable-original-operation", rows: [{ quantity: 2, amount: "123.45", currency: "USD" }] };
    const original = JSON.stringify(draft);
    for (const p of [...Object.values(reads), "permissions.get", "users.me", "auth.me"]) for (const page of [1, 2]) c.setQueryData(key(p, { page }), { value: "old" });
    const mutationFn = vi.fn(async () => ({ state: "committed", receipt: "original-receipt" }));
    const mutation = c.getMutationCache().build(c, { mutationKey: mutationKey(path), mutationFn });
    const result = await mutation.execute(draft);
    await vi.advanceTimersByTimeAsync(61);
    expect(result).toEqual({ state: "committed", receipt: "original-receipt" });
    for (const p of Object.values(reads)) for (const page of [1, 2]) {
      expect(c.getQueryState(key(p, { page }))?.isInvalidated, `${path} -> ${p}/${page}`).toBe(isQueryAffectedByEffects(key(p), new Set(effects)));
    }
    for (const p of ["permissions.get", "users.me", "auth.me"]) expect(c.getQueryState(key(p, { page: 1 }))?.isInvalidated).toBe(false);
    expect(mutation.state.status).toBe("success"); expect(mutationFn).toHaveBeenCalledOnce(); expect(JSON.stringify(draft)).toBe(original);
  });
  it.each([...baseline, ...additions])("%s failed write never broadcasts or invalidates reads", async path => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env));
    c.setQueryData(key("inventory.listAvailable"), { value: 2 });
    const fn = vi.fn(async () => { throw Error("definite rejection"); });
    const m = c.getMutationCache().build(c, { mutationKey: mutationKey(path), mutationFn: fn });
    await expect(m.execute(undefined)).rejects.toThrow("definite rejection"); await vi.advanceTimersByTimeAsync(61);
    expect(c.getQueryState(key("inventory.listAvailable"))?.isInvalidated).toBe(false); expect(h.published).toHaveLength(0); expect(fn).toHaveBeenCalledOnce();
  });
  it.each(Object.entries(COMPLETE_BUSINESS_OPERATION_EFFECTS).filter(([, effects]) => effects.length).map(([path]) => path))("%s successful commit remains successful when the active dependent refresh fails", async path => {
    const c = client(); stops.push(installBusinessQueryFreshness(c));
    const effects = businessMutationEffects(mutationKey(path));
    const read = Object.values(reads).find(p => isQueryAffectedByEffects(key(p), new Set(effects)))!;
    expect(read).toBeDefined();
    const queryKey = key(read); c.setQueryData(queryKey, { previous: true });
    const fetch = vi.fn(async () => { throw Error("read unavailable after commit"); });
    const observer = new QueryObserver(c, { queryKey, queryFn: fetch, staleTime: 300_000, retry: false }); stops.push(observer.subscribe(() => {}));
    const fn = vi.fn(async () => ({ committed: true })); const m = c.getMutationCache().build(c, { mutationKey: mutationKey(path), mutationFn: fn });
    await m.execute(undefined); await vi.advanceTimersByTimeAsync(61);
    expect(observer.getCurrentResult().isError).toBe(true); expect(c.getQueryState(queryKey)?.isInvalidated).toBe(true);
    expect(m.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce();
  });
  it("maps V2 dependencies while keeping preview effects empty and bank postings independent of physical cash", () => {
    for (const router of ["v2ledger", "v2bank", "v2preturn", "v2freight", "v2advances", "v2party", "v2stock"]) expect(BUSINESS_MUTATION_EFFECTS[router as keyof typeof BUSINESS_MUTATION_EFFECTS].length).toBeGreaterThan(0);
    expect(businessMutationEffects(mutationKey("v2freight.preview"))).toEqual([]);
    expect(businessMutationEffects(mutationKey("hr.notifications.markRead"))).toEqual([]);
    expect(isQueryAffectedByEffects(key("cashRegister.activeSession"), new Set(businessMutationEffects(mutationKey("v2bank.post"))))).toBe(false);
    expect(isQueryAffectedByEffects(key("v2ledger.trialBalance"), new Set(businessMutationEffects(mutationKey("sales.create"))))).toBe(true);
    for (const p of ["v2preturn.list", "v2advances.statement", "v2freight.liabilities", "v2party.claims", "v2stock.reconcile"]) expect(isQueryAffectedByEffects(key(p), new Set(businessMutationEffects(mutationKey("supplierPurchases.create"))))).toBe(true);
  });
});

function environment(bus?: Set<(notice: BusinessEffectNotice) => void>) {
  let scope: BusinessFreshnessScope | null = { user: "user-a", store: "store-a", revision: "one" }, ready = true;
  const published: BusinessEffectNotice[] = [], changes = new Set<() => void>();
  const receive = new Set<(notice: BusinessEffectNotice) => void>();
  const env: BusinessEffectEnvironment = {
    scope: () => scope, canRefetch: () => ready,
    session: fn => { changes.add(fn); return () => { changes.delete(fn); }; },
    publish: notice => { published.push(notice); for (const fn of bus ?? []) if (!receive.has(fn)) fn(notice); },
    subscribe: fn => { receive.add(fn); bus?.add(fn); return () => { receive.delete(fn); bus?.delete(fn); }; },
    dispose: vi.fn(),
  };
  return { env, published, setScope: (s: BusinessFreshnessScope | null, emit = true) => { scope = s; if (emit) for (const fn of changes) fn(); }, setReady: (v: boolean) => { ready = v; }, receive: (notice: BusinessEffectNotice) => { for (const fn of receive) fn(notice); } };
}
function active(c: QueryClient, path: string, fn = async () => ({ value: "new" }), input?: unknown) {
  const queryKey = key(path, input); c.setQueryData(queryKey, { value: "old" }); const fetch = vi.fn(fn);
  const obs = new QueryObserver(c, { queryKey, queryFn: fetch, staleTime: 300_000, retry: false }); stops.push(obs.subscribe(() => {}));
  return { obs, fetch, queryKey };
}
async function commit(c: QueryClient, path = "sales.create") {
  const fn = vi.fn(async () => ({ committed: true })); const m = c.getMutationCache().build(c, { mutationKey: mutationKey(path), mutationFn: fn }); await m.execute(undefined); return { fn, m };
}

describe("XM-14-01 scoped cross-tab read hints", () => {
  it("refreshes two independent caches without focus, echo, second submission or changing unsaved state", async () => {
    const bus = new Set<(notice: BusinessEffectNotice) => void>(), a = environment(bus), b = environment(bus), c = client(), d = client();
    stops.push(installBusinessQueryFreshness(c, a.env), installBusinessQueryFreshness(d, b.env));
    const read = active(d, "inventory.listAvailable"), draft = { requestId: "stable", text: "غير محفوظ", currency: "IQD" }, before = JSON.stringify(draft);
    d.setQueryData(key("inventory.listAvailable", { storeId: "other-store" }), {});
    const { fn, m } = await commit(c); await vi.advanceTimersByTimeAsync(122);
    expect(read.obs.getCurrentResult().data).toEqual({ value: "new" }); expect(read.fetch).toHaveBeenCalledOnce();
    expect(a.published).toHaveLength(1); expect(b.published).toHaveLength(0); expect(d.getMutationCache().getAll()).toHaveLength(0);
    expect(d.getQueryState(key("inventory.listAvailable", { storeId: "other-store" }))?.isInvalidated).toBe(false);
    expect(JSON.stringify(draft)).toBe(before); expect(m.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce();
    expect(Object.keys(a.published[0]).sort()).toEqual(["nonce", "paths", "store", "version"]);
  });
  it("coalesces local commits into one union and deduplicates received hints", async () => {
    const h = environment(), c = client(); stops.push(installBusinessQueryFreshness(c, h.env)); const invalidate = vi.spyOn(c, "invalidateQueries");
    c.setQueryData(key("inventory.listAvailable"), {}); c.setQueryData(key("delivery.listCompanies"), {});
    await Promise.all([commit(c, "sales.create"), commit(c, "delivery.recordSettlement")]); await vi.advanceTimersByTimeAsync(61);
    expect(invalidate).toHaveBeenCalledOnce(); expect(h.published[0].paths.sort()).toEqual(["delivery.recordSettlement", "sales.create"]);
    const notice: BusinessEffectNotice = { version: 1, nonce: "distinct", store: "store-a", paths: ["sales.create"] };
    h.receive(notice); h.receive(notice); await vi.advanceTimersByTimeAsync(61); h.receive(notice); await vi.advanceTimersByTimeAsync(61);
    expect(invalidate).toHaveBeenCalledTimes(2); expect(h.published).toHaveLength(1);
  });
  it("rejects foreign-store, malformed, unknown and effect-free notices", async () => {
    const h = environment(), c = client(); stops.push(installBusinessQueryFreshness(c, h.env)); const r = active(c, "inventory.listAvailable");
    h.receive({ version: 1, nonce: "foreign", store: "other-store", paths: ["sales.create"] });
    for (const path of ["unknown.save", "toString.change", "v2freight.preview", "hr.notifications.markRead"]) h.receive({ version: 1, nonce: path, store: "store-a", paths: [path] });
    for (const bad of [null, [], {}, { version: 1, nonce: "x", store: "store-a", paths: ["sales.create", 42] }, { version: 1, nonce: "x", store: "store-a", paths: Array(65).fill("sales.create") }]) expect(isBusinessEffectNotice(bad)).toBe(false);
    await vi.advanceTimersByTimeAsync(61); expect(r.fetch).not.toHaveBeenCalled(); expect(h.published).toHaveLength(0);
  });
  it.each([true, false])("drops a queued prior-session effect whether the change event arrives or not (%s)", async emit => {
    const h = environment(), c = client(); stops.push(installBusinessQueryFreshness(c, h.env)); c.setQueryData(key("inventory.listAvailable"), {});
    await commit(c); h.setScope({ user: "new-user", store: "store-b", revision: "two" }, emit); await vi.advanceTimersByTimeAsync(61);
    expect(c.getQueryState(key("inventory.listAvailable"))?.isInvalidated).toBe(false); expect(h.published).toHaveLength(0);
  });
  it("does not apply a late old-user commit to a new store, and accepts a new-session mutation", async () => {
    const h = environment(), c = client(); stops.push(installBusinessQueryFreshness(c, h.env)); c.setQueryData(key("inventory.listAvailable"), {});
    let resolve!: (v: unknown) => void; const m = c.getMutationCache().build(c, { mutationKey: mutationKey("sales.create"), mutationFn: () => new Promise(done => { resolve = done; }) });
    const pending = m.execute(undefined); await vi.advanceTimersByTimeAsync(0); h.setScope({ user: "new-user", store: "store-b", revision: "two" }); resolve({ committed: true }); await pending; await vi.advanceTimersByTimeAsync(61);
    expect(c.getQueryState(key("inventory.listAvailable"))?.isInvalidated).toBe(false); expect(h.published).toHaveLength(0);
    await commit(c); await vi.advanceTimersByTimeAsync(61); expect(c.getQueryState(key("inventory.listAvailable"))?.isInvalidated).toBe(true); expect(h.published[0].store).toBe("store-b");
  });
  it("marks hidden/offline/locked reads stale without fetching; broadcasts a committed operation despite refresh failure", async () => {
    const h = environment(), c = client(); h.setReady(false); stops.push(installBusinessQueryFreshness(c, h.env)); const r = active(c, "inventory.listAvailable");
    await commit(c); await vi.advanceTimersByTimeAsync(61); expect(r.fetch).not.toHaveBeenCalled(); expect(c.getQueryState(r.queryKey)?.isInvalidated).toBe(true); expect(h.published).toHaveLength(1);
    h.setReady(true); vi.spyOn(c, "invalidateQueries").mockRejectedValue(Error("refresh down")); vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fn, m } = await commit(c); await vi.advanceTimersByTimeAsync(61); expect(m.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce(); expect(h.published).toHaveLength(2);
  });
  it("channel failure and disposal never reject a commit or replay a write", async () => {
    const h = environment(), c = client(); h.env.publish = () => { throw Error("channel blocked"); }; const stop = installBusinessQueryFreshness(c, h.env); stops.push(stop);
    const { fn, m } = await commit(c); await vi.advanceTimersByTimeAsync(61); expect(m.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce();
    await commit(c); stop(); await vi.advanceTimersByTimeAsync(61); expect(vi.getTimerCount()).toBe(0);
  });
});

describe("XM-16-07 bounded independent-client polling without browser focus", () => {
  it("keeps a pending lifecycle recovery when a business-effect storage event arrives", async () => {
    const c = client(), window = new EventTarget(), document = new EventTarget();
    const scope = { user: "user-a", store: "store-a", revision: "one" };
    stops.push(installRem24FinancialRefresh(c, { window, document, now: Date.now, scope: () => scope, visible: () => true, ready: () => true, online: () => true }));
    const r = active(c, "cashRegister.activeSession"); c.setQueryData(r.queryKey, { value: "old" }, { updatedAt: Date.now() - REM24_REFRESH_POLICY.minAgeMs });
    window.dispatchEvent(new Event("blur")); await vi.advanceTimersByTimeAsync(REM24_REFRESH_POLICY.inactivityMs);
    window.dispatchEvent(new Event("focus")); window.dispatchEvent(Object.assign(new Event("storage"), { key: "milon:business-effects:v3" }));
    await vi.advanceTimersByTimeAsync(REM24_REFRESH_POLICY.debounceMs + 1); expect(r.fetch).toHaveBeenCalledOnce();
  });
  function harness() {
    const c = client(), window = new EventTarget(), document = new EventTarget();
    let scope: BusinessFreshnessScope | null = { user: "user-a", store: "store-a", revision: "one" }, visible = true, ready = true, online = true;
    const stop = installBusinessActiveFreshness(c, { window, document, now: Date.now, scope: () => scope, visible: () => visible, ready: () => ready, online: () => online }); stops.push(stop);
    return { c, window, stop, setScope: (s: BusinessFreshnessScope | null) => { scope = s; }, setVisible: (v: boolean) => { visible = v; }, setReady: (v: boolean) => { ready = v; }, setOnline: (v: boolean) => { online = v; } };
  }
  it.each(["v2ledger.trialBalance", "v2bank.statement", "v2preturn.list", "v2freight.liabilities", "v2advances.statement", "v2party.claims", "v2stock.reconcile", "inventory.listAvailable", "cashRegister.activeSession"])("refreshes %s from a second independent client without any focus event or write", async path => {
    const a = harness(), b = harness(); let value = "old"; const r = active(b.c, path, async () => ({ value }));
    b.c.setQueryData(r.queryKey, { value }, { updatedAt: Date.now() - P.minAgeMs });
    const draft = { text: "مسودة", requestId: "unchanged" }, original = JSON.stringify(draft);
    const fn = vi.fn(async () => { value = "committed"; return { committed: true }; }); const m = a.c.getMutationCache().build(a.c, { mutationFn: fn }); await m.execute(undefined);
    await vi.advanceTimersByTimeAsync(P.intervalMs + 1); expect(r.obs.getCurrentResult().data).toEqual({ value: "committed" }); expect(fn).toHaveBeenCalledOnce(); expect(b.c.getMutationCache().getAll()).toHaveLength(0); expect(JSON.stringify(draft)).toBe(original);
  });
  it("an unrelated cross-tab storage notification must not cancel a financial read", async () => {
    const h = harness(); let resolve!: (v: { value: string }) => void; const r = active(h.c, "v2bank.statement", () => new Promise(done => { resolve = done; })); h.c.setQueryData(r.queryKey, { value: "old" }, { updatedAt: Date.now() - P.minAgeMs });
    await vi.advanceTimersByTimeAsync(P.intervalMs + 1); const event = Object.assign(new Event("storage"), { key: "milon:business-effects:v3" }); h.window.dispatchEvent(event); resolve({ value: "new" }); await vi.advanceTimersByTimeAsync(0);
    expect(r.obs.getCurrentResult().data).toEqual({ value: "new" });
  });
  it("cancels and rejects a late owned read when the session actually changes", async () => {
    const h = harness(); let resolve!: (v: { value: string }) => void; const r = active(h.c, "inventory.listAvailable", () => new Promise(done => { resolve = done; })); h.c.setQueryData(r.queryKey, { value: "old" }, { updatedAt: Date.now() - P.minAgeMs });
    await vi.advanceTimersByTimeAsync(P.intervalMs + 1); h.setScope({ user: "other", store: "store-b", revision: "two" }); h.window.dispatchEvent(new Event("milon:session-change")); resolve({ value: "leak" }); await vi.advanceTimersByTimeAsync(0);
    expect(r.obs.getCurrentResult().data).toEqual({ value: "old" });
  });
  it("never polls a foreign store or a hidden, offline, unverified or absent session", async () => {
    const h = harness(), other = active(h.c, "v2party.claims", undefined, { storeId: "store-b" }), own = active(h.c, "inventory.listAvailable");
    h.c.setQueryData(own.queryKey, { value: "old" }, { updatedAt: Date.now() - P.minAgeMs });
    h.setVisible(false); await vi.advanceTimersByTimeAsync(P.intervalMs); h.setVisible(true); h.setOnline(false); await vi.advanceTimersByTimeAsync(P.intervalMs); h.setOnline(true); h.setReady(false); await vi.advanceTimersByTimeAsync(P.intervalMs); h.setReady(true); h.setScope(null); await vi.advanceTimersByTimeAsync(P.intervalMs);
    expect(other.fetch).not.toHaveBeenCalled(); expect(own.fetch).not.toHaveBeenCalled(); h.setScope({ user: "user-a", store: "store-a", revision: "one" }); await vi.advanceTimersByTimeAsync(P.intervalMs); expect(own.fetch).toHaveBeenCalledOnce(); expect(other.fetch).not.toHaveBeenCalled();
  });
});
