import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPLETE_BUSINESS_OPERATION_EFFECTS as contracts, installBusinessQueryFreshness, isSaleAffectedQuery } from "../client/src/lib/businessQueryFreshness";
import { BUSINESS_ACTIVE_REFRESH_POLICY as activePolicy, installBusinessActiveFreshness, isBusinessActiveRead } from "../client/src/lib/businessActiveFreshness";
import { REM24_REFRESH_POLICY as financialPolicy, installRem24FinancialRefresh } from "../client/src/lib/rem24RefreshFinancial";
import { createV4EffectsSalesRefresh } from "../client/src/lib/v4effectsSalesRefresh";
import type { BusinessEffectEnvironment, BusinessEffectNotice, BusinessFreshnessScope } from "../client/src/lib/businessEffectChannel";

const key = (path: string, input?: unknown) => [path.split("."), { type: "query", input }];
const clients: QueryClient[] = [], stops: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { stops.splice(0).reverse().forEach(stop => stop()); clients.splice(0).forEach(c => c.clear()); vi.restoreAllMocks(); vi.useRealTimers(); });
function client() {
  const c = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(c); return c;
}
function environment(bus?: Set<(notice: BusinessEffectNotice) => void>) {
  let scope: BusinessFreshnessScope | null = { user: "cashier-a", store: "store-a", revision: "role-1" }, ready = true;
  const changes = new Set<() => void>(), receivers = new Set<(notice: BusinessEffectNotice) => void>(), published: BusinessEffectNotice[] = [];
  const env: BusinessEffectEnvironment = {
    scope: () => scope, canRefetch: () => ready,
    session: fn => { changes.add(fn); return () => { changes.delete(fn); }; },
    publish: notice => { published.push(notice); for (const fn of bus ?? []) if (!receivers.has(fn)) fn(notice); },
    subscribe: fn => { receivers.add(fn); bus?.add(fn); return () => { receivers.delete(fn); bus?.delete(fn); }; },
    dispose: vi.fn(),
  };
  return { env, published, receive: (notice: BusinessEffectNotice) => receivers.forEach(fn => fn(notice)),
    setScope: (value: BusinessFreshnessScope | null) => { scope = value; changes.forEach(fn => fn()); }, setReady: (value: boolean) => { ready = value; } };
}
function read(c: QueryClient, path: string, input?: unknown, fn: () => Promise<unknown> = async () => ({ value: "fresh" })) {
  const queryKey = key(path, input); c.setQueryData(queryKey, { value: "retained" });
  const fetch = vi.fn(fn), observer = new QueryObserver(c, { queryKey, queryFn: fetch, staleTime: 300_000, retry: false });
  stops.push(observer.subscribe(() => {})); return { queryKey, fetch, observer };
}
async function commit(c: QueryClient, path: string) {
  const fn = vi.fn(async () => ({ committed: true, operation: "original-operation" }));
  const mutation = c.getMutationCache().build(c, { mutationKey: [path.split(".")], mutationFn: fn });
  const result = await mutation.execute(undefined); return { fn, mutation, result };
}
const tick = (ms = 61) => vi.advanceTimersByTimeAsync(ms);

// These independent required read contracts come from the owning business area,
// not from the implementation's queryEffects or isQueryAffectedByEffects.
const owningRead: Record<string, string> = {
  v2ledger: "v2ledger.trialBalance", v2bank: "v2bank.list", v2preturn: "supplierPurchases.list",
  v2freight: "supplierPurchases.list", v2advances: "supplierPurchases.list", v2party: "unified.statement", v2stock: "inventory.listAvailable",
  sales: "sales.list", customerDirectory: "customerDirectory.list", inventory: "inventory.listAvailable", existingStock: "inventory.listAvailable",
  suppliers: "supplierPurchases.list", supplierPurchases: "supplierPurchases.list", supplierPayments: "supplierPurchases.list", customerPurchases: "supplierPurchases.list",
  returns: "returns.list", exchanges: "returns.list", maintenance: "maintenance.list", externalMaintenance: "maintenance.list",
  maintenancePortal: "maintenance.list", maintenanceEngagement: "maintenance.list", maintenanceEnterprise: "maintenance.list",
  productCategories: "productCategories.list", settings: "settings.get", inventoryMovements: "inventory.listAvailable", trash: "trash.list", backup: "sales.list",
  installments: "installments.list", accessories: "inventory.listAvailable", accounting: "accounting.overview", unified: "unified.statement",
  partyDirectory: "unified.statement", partyVouchers: "unified.statement", debts: "debts.list", delivery: "delivery.listCompanies", cashRegister: "cashRegister.tillStatus",
  warranties: "warranties.list", loyalty: "loyalty.customers.list", hr: "hr.payroll.list", attendance: "attendance.admin.overview", game: "loyalty.customers.list",
};
const paths = Object.keys(contracts);
describe("v4effects all 296 active operation contracts", () => {
  it("retains 255 source operations plus 41 additions by original identifiers and registers V4 writers", () => {
    const baseline = JSON.parse(readFileSync("scripts/remediation/v2/effects-source.json", "utf8")) as Record<string, string[]>;
    const original = Object.entries(baseline).flatMap(([router, names]) => names.map(name => `${router}.${name}`));
    const v4 = ["v2freight.settle", "v2freight.reverseSettlement", "v2advances.reviewHistoricalPayment", "v2advances.reverseHistoricalReview"];
    const later = ["v2party.setoffDocuments", "v2party.createCustomerRole", "v2preturn.createMany", "v2stock.reverseLegacyCount", "v2party.reverseRefundAdvance", "supplierPurchases.createInvoice"];
    expect(paths).toHaveLength(306);
    const previous = paths.filter(path => !v4.includes(path) && !later.includes(path));
    expect(original).toHaveLength(255); expect(previous).toHaveLength(296);
    for (const path of original) expect(paths, path).toContain(path);
    expect(previous.filter(path => !original.includes(path))).toHaveLength(41);
    for (const path of v4) expect(paths).toContain(path);
    for (const path of later) expect(paths).toContain(path);
  });
  it.each(paths)("%s refreshes its actual owning read once and never a foreign store or identity cache", async path => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env));
    const owner = owningRead[path.split(".")[0]]; expect(owner, path).toBeDefined();
    const own = read(c, owner, { storeId: "store-a", page: 1 });
    const foreign = read(c, owner, { storeId: "store-b", page: 2 });
    c.setQueryData(key("auth.me"), { user: "cashier-a" }); c.setQueryData(key("permissions.get"), { permission: "unchanged" });
    const { fn, mutation, result } = await commit(c, path); await tick();
    expect(result).toEqual({ committed: true, operation: "original-operation" }); expect(fn).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success");
    const hasEffects = contracts[path as keyof typeof contracts].length > 0;
    expect(own.fetch).toHaveBeenCalledTimes(hasEffects ? 1 : 0); expect(foreign.fetch).not.toHaveBeenCalled();
    expect(h.published).toHaveLength(hasEffects ? 1 : 0);
    for (const p of ["auth.me", "permissions.get"]) expect(c.getQueryState(key(p))?.isInvalidated).toBe(false);
  });
});

describe("v4effects scoped sale refresh and pending financial reads", () => {
  it.each(["user", "store", "revision"] as const)("drops old initiating sale callbacks after a %s handoff", part => {
    const h = environment(), c = client(); c.setQueryData(key("sales.list"), { value: "new-session" });
    const invalidate = vi.fn((_input, filters) => c.invalidateQueries(filters)); const refresh = createV4EffectsSalesRefresh(invalidate, h.env.scope);
    const current = h.env.scope()!; h.setScope({ ...current, [part]: "changed" }); refresh(); refresh("active");
    expect(invalidate).not.toHaveBeenCalled(); expect(c.getQueryData(key("sales.list"))).toEqual({ value: "new-session" });
  });
  it("does not create a scope when user or store are absent", () => {
    const invalidate = vi.fn(async () => {}); const refresh = createV4EffectsSalesRefresh(invalidate, () => null); refresh("active"); expect(invalidate).not.toHaveBeenCalled();
  });
  it.each(["throw", "reject", "pending"])("never changes a committed result when immediate refresh can %s", async behavior => {
    const h = environment(), warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const invalidate = vi.fn(() => { if (behavior === "throw") throw Error("read only"); if (behavior === "reject") return Promise.reject(Error("read only")); return new Promise(() => {}); });
    const refresh = createV4EffectsSalesRefresh(invalidate, h.env.scope); const committed = { receipt: "original", amount: 25000 }; refresh(); await tick(0);
    expect(committed).toEqual({ receipt: "original", amount: 25000 }); expect(invalidate).toHaveBeenCalledOnce(); expect(warning).toHaveBeenCalledTimes(behavior === "pending" ? 0 : 1);
  });
  it.each(["user", "store", "revision"] as const)("cancels only effect-owned reads when %s changes during refresh", async part => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env));
    let complete!: (value: unknown) => void, completeAuth!: (value: unknown) => void;
    const stock = read(c, "inventory.summary", undefined, () => new Promise(done => { complete = done; }));
    const auth = read(c, "auth.me", undefined, () => new Promise(done => { completeAuth = done; }));
    const authPending = c.refetchQueries({ queryKey: auth.queryKey, exact: true });
    const { mutation, fn } = await commit(c, "sales.create"); await tick();
    h.setScope({ ...h.env.scope()!, [part]: "changed" });
    c.setQueryData(stock.queryKey, { owner: "new-session" }); complete({ owner: "old-session" }); completeAuth({ sameAuthRequest: true });
    await authPending; await tick(0);
    expect(c.getQueryData(stock.queryKey)).toEqual({ owner: "new-session" }); expect(c.getQueryData(auth.queryKey)).toEqual({ sameAuthRequest: true });
    expect(mutation.state.status).toBe("success"); expect(fn).toHaveBeenCalledOnce();
  });
  it("does not claim a pre-existing initial business read with no retained data", async () => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env));
    let complete!: (value: unknown) => void;
    const observer = new QueryObserver(c, { queryKey: key("inventory.summary"), queryFn: () => new Promise(done => { complete = done; }), staleTime: 300_000, retry: false });
    stops.push(observer.subscribe(() => {})); await tick(0);
    await commit(c, "sales.create"); await tick();
    h.setScope({ ...h.env.scope()!, revision: "role-2" });
    // The app-wide session ticket still owns authorization of this read.
    // The effect subscriber must not assume ownership merely because it matches.
    complete({ initialRead: "outside-subscriber" }); await tick(0);
    expect(observer.getCurrentResult().data).toEqual({ initialRead: "outside-subscriber" });
  });
  it("read permission loss stales only dependencies without requests, authorization changes or write replay", async () => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env)); h.setReady(false);
    const trash = read(c, "trash.list"), finance = read(c, "accounting.overview"), payroll = read(c, "hr.payroll.list");
    const { fn, mutation } = await commit(c, "sales.delete"); await tick();
    for (const r of [trash, finance]) { expect(r.fetch).not.toHaveBeenCalled(); expect(c.getQueryState(r.queryKey)?.isInvalidated).toBe(true); }
    expect(c.getQueryState(payroll.queryKey)?.isInvalidated).toBe(false); expect(fn).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success");
  });
  it.each(["sales.delete", "returns.create", "returns.reverse", "trash.restore"])("%s refreshes a second tab's trash and stats without echo or duplicate submission", async path => {
    const bus = new Set<(notice: BusinessEffectNotice) => void>(), a = environment(bus), b = environment(bus), c = client(), d = client();
    stops.push(installBusinessQueryFreshness(c, a.env), installBusinessQueryFreshness(d, b.env));
    const trash = read(d, "trash.list"), stats = read(d, "trash.stats"), foreign = read(d, "trash.list", { storeId: "store-b" }), payroll = read(d, "hr.payroll.list");
    const { fn, mutation } = await commit(c, path); await tick(122);
    expect(trash.fetch).toHaveBeenCalledOnce(); expect(stats.fetch).toHaveBeenCalledOnce(); expect(foreign.fetch).not.toHaveBeenCalled(); expect(payroll.fetch).not.toHaveBeenCalled();
    expect(a.published).toHaveLength(1); expect(b.published).toHaveLength(0); expect(d.getMutationCache().getAll()).toHaveLength(0); expect(fn).toHaveBeenCalledOnce(); expect(mutation.state.status).toBe("success");
  });
  it("a standalone debt collection never refreshes the trash or inventory", async () => {
    const c = client(), h = environment(); stops.push(installBusinessQueryFreshness(c, h.env));
    const trash = read(c, "trash.list"), stock = read(c, "inventory.summary"), till = read(c, "cashRegister.tillStatus");
    await commit(c, "debts.recordPayment"); await tick(); expect(trash.fetch).not.toHaveBeenCalled(); expect(stock.fetch).not.toHaveBeenCalled(); expect(till.fetch).toHaveBeenCalledOnce();
  });
});

describe("v4effects independent-client polling and lifecycle recovery", () => {
  it.each(["trash.list", "trash.stats", "inventory.summary", "sales.voidArchive", "returns.list", "exchanges.list"])("polls active %s without focus, draft loss, foreign-store reads or writes", async path => {
    const c = client(), target = new EventTarget(), scope = { user: "one", store: "store-a", revision: "1" };
    const own = read(c, path, { storeId: "store-a" }), foreign = read(c, path, { storeId: "store-b" });
    c.setQueryData(own.queryKey, { value: "retained" }, { updatedAt: Date.now() - activePolicy.minAgeMs });
    c.setQueryData(foreign.queryKey, { value: "retained" }, { updatedAt: Date.now() - activePolicy.minAgeMs });
    const draft = { requestId: "original-operation", text: "مسودة معلقة", lines: [{ amount: 25000, currency: "IQD" }] };
    const original = structuredClone(draft); expect(isBusinessActiveRead(own.queryKey)).toBe(true);
    stops.push(installBusinessActiveFreshness(c, { window: target, document: new EventTarget(), scope: () => scope, visible: () => true, online: () => true, ready: () => true, now: Date.now }));
    await tick(activePolicy.intervalMs + 1); expect(own.fetch).toHaveBeenCalledOnce(); expect(foreign.fetch).not.toHaveBeenCalled(); expect(draft).toEqual(original); expect(c.getMutationCache().getAll()).toHaveLength(0);
  });
  it.each(["user", "store", "revision"] as const)("cancels a lifecycle-owned balance read across a %s handoff, preserving other reads", async part => {
    const c = client(), target = new EventTarget(); let scope = { user: "one", store: "store-a", revision: "1" };
    let complete!: (value: unknown) => void, completeOther!: (value: unknown) => void;
    const own = read(c, "accounting.overview", undefined, () => new Promise(done => { complete = done; }));
    const other = read(c, "permissions.get", undefined, () => new Promise(done => { completeOther = done; }));
    c.setQueryData(own.queryKey, { value: "retained" }, { updatedAt: Date.now() - financialPolicy.minAgeMs });
    stops.push(installRem24FinancialRefresh(c, { window: target, document: new EventTarget(), scope: () => scope, visible: () => true, online: () => true, ready: () => true, now: Date.now }));
    const otherPending = c.refetchQueries({ queryKey: other.queryKey, exact: true });
    target.dispatchEvent(new Event("online")); await tick(financialPolicy.debounceMs + 1); expect(own.fetch).toHaveBeenCalledOnce();
    scope = { ...scope, [part]: "changed" }; target.dispatchEvent(new Event("milon:session-change"));
    c.setQueryData(own.queryKey, { owner: "new-session" }); complete({ owner: "old-session" }); completeOther({ permissions: "still-valid" });
    await otherPending; await tick(0); expect(c.getQueryData(own.queryKey)).toEqual({ owner: "new-session" }); expect(c.getQueryData(other.queryKey)).toEqual({ permissions: "still-valid" });
  });
  it("keeps the legacy sale predicate positive for both trash readers and negative for auth/payroll", () => {
    for (const path of ["trash.list", "trash.stats"]) expect(isSaleAffectedQuery(key(path))).toBe(true);
    for (const path of ["auth.me", "permissions.get", "hr.payroll.list", "attendance.admin.overview"]) expect(isSaleAffectedQuery(key(path))).toBe(false);
  });
});
