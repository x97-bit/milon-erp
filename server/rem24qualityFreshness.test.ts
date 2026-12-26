import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUSINESS_MUTATION_EFFECTS, BUSINESS_OPERATION_EFFECTS, businessMutationEffects,
  installBusinessQueryFreshness, isBusinessMutation, isBusinessQuery, isQueryAffectedByEffects,
} from "../client/src/lib/businessQueryFreshness";
import {
  CustomerPurchaseSubmission, customerPurchaseSubmissionTransition,
  isDefinitePurchaseRejection, refreshCommittedCustomerPurchase,
} from "../client/src/components/purchases/customerPurchaseSubmission";

const key = (path: string, page = 1) => [path.split("."), { input: { page }, type: "query" }];
const mutationKey = (path: string) => [path.split(".")];
const clients: QueryClient[] = [];
const stops: (() => void)[] = [];
const wait = () => new Promise(resolve => setTimeout(resolve, 90));
function client() {
  const result = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  clients.push(result); stops.push(installBusinessQueryFreshness(result)); return result;
}
async function write(c: QueryClient, path: string, fail = false) {
  const fn = vi.fn(async () => { if (fail) throw new Error("rejected"); return { committed: true }; });
  const mutation = c.getMutationCache().build(c, { mutationKey: mutationKey(path), mutationFn: fn });
  try { await mutation.execute(undefined); } catch { /* assert cache below */ }
  await wait(); return { fn, mutation };
}
const stale = (c: QueryClient, path: string, page = 1) => c.getQueryState(key(path, page))?.isInvalidated;
afterEach(() => { stops.splice(0).forEach(fn => fn()); clients.splice(0).forEach(c => c.clear()); vi.restoreAllMocks(); });

const cases = [
  { operation: "customerPurchases.create", yes: ["inventory.listAvailable", "cashRegister.currentSession", "accounting.overview", "reports.purchases", "reports.stock", "customerView.summary", "supplierPurchases.list", "unified.statement", "maintenance.list"], no: ["reports.sales", "delivery.list", "hr.payroll.list"] },
  { operation: "customerPurchases.void", yes: ["inventory.listAvailable", "cashRegister.currentSession", "accounting.overview", "reports.purchases"], no: ["reports.sales", "hr.payroll.list"] },
  { operation: "partyVouchers.create", yes: ["cashRegister.currentSession", "accounting.overview", "partyVouchers.history", "statementActivity.list", "unified.statement"], no: ["inventory.listAvailable", "reports.purchases", "reports.stock", "debts.list", "hr.payroll.list"] },
  { operation: "partyVouchers.reverse", yes: ["cashRegister.currentSession", "accounting.overview", "partyVouchers.history"], no: ["inventory.listAvailable", "debts.list", "reports.sales", "hr.payroll.list"] },
  { operation: "supplierPurchases.create", yes: ["reports.purchases", "inventory.listAvailable", "cashRegister.currentSession", "accounting.overview", "directStatements.supplier"], no: ["reports.sales", "hr.payroll.list"] },
  { operation: "debts.recordPayment", yes: ["debts.list", "cashRegister.currentSession", "accounting.overview", "customerView.summary", "statementDirectory.list"], no: ["inventory.listAvailable", "reports.purchases", "hr.payroll.list"] },
  { operation: "maintenance.update", yes: ["maintenance.list", "maintenanceAnalytics.overview", "inventory.listAvailable", "accounting.overview", "customerView.repairs"], no: ["reports.sales", "hr.payroll.list"] },
  { operation: "delivery.recordSettlement", yes: ["delivery.list", "cashRegister.currentSession", "accounting.overview", "customerView.summary"], no: ["inventory.listAvailable", "reports.purchases", "hr.payroll.list"] },
  { operation: "sales.create", yes: ["reports.sales", "reports.purchases", "inventory.listAvailable", "cashRegister.currentSession", "accounting.overview", "customerView.summary", "hr.employees.performance"], no: ["hr.payroll.list", "attendance.admin.overview"] },
];
describe("XM-14-01 effect contracts", () => {
  it.each(cases)("$operation invalidates only its dependency scope", async ({ operation, yes, no }) => {
    const c = client(); const excluded = [...no, "auth.me", "permissions.get", "users.list", "support.list"];
    for (const path of [...yes, ...excluded]) for (const page of [1, 2]) c.setQueryData(key(path, page), { old: true });
    expect(isBusinessMutation(mutationKey(operation))).toBe(true);
    await write(c, operation);
    for (const path of yes) for (const page of [1, 2]) expect(stale(c, path, page), path).toBe(true);
    for (const path of excluded) for (const page of [1, 2]) expect(stale(c, path, page), path).toBe(false);
  });
  it("all declared contracts have an affected read and exclude auth/payroll unless HR", () => {
    const reads = ["sales.list", "inventory.list", "supplierPurchases.list", "returns.list", "cashRegister.currentSession", "accounting.overview", "customerView.summary", "debts.list", "installments.list", "delivery.list", "maintenance.list", "warranties.list", "customerDirectory.list", "loyalty.stats.overview", "productCategories.list", "settings.get", "hr.payroll.list", "attendance.admin.overview", "hr.employees.performance"];
    for (const [router, effects] of Object.entries(BUSINESS_MUTATION_EFFECTS)) {
      const actual = businessMutationEffects(mutationKey(`${router}.change`));
      expect(actual).toEqual(effects);
      expect(reads.some(path => isQueryAffectedByEffects(key(path), new Set(actual))), router).toBe(true);
      expect(isQueryAffectedByEffects(key("auth.me"), new Set(actual))).toBe(false);
      expect(isQueryAffectedByEffects(key("hr.payroll.list"), new Set(actual))).toBe(effects.some(effect => effect === "hr"));
    }
    for (const operation of Object.keys(BUSINESS_OPERATION_EFFECTS)) expect(isBusinessMutation(mutationKey(operation)), operation).toBe(true);
    expect(isBusinessQuery(key("reports.purchases"))).toBe(true);
    for (const path of ["hr.notifications.markRead", "storeNotifications.markRead", "attendance.employee.faceChallenge", "toString.change", "unknown.save"]) expect(isBusinessMutation(mutationKey(path))).toBe(false);
  });
  it("returning to an inactive cached page inside five minutes fetches new data", async () => {
    const c = client(); c.setQueryData(key("reports.purchases"), { total: 1 });
    await write(c, "customerPurchases.create");
    const fetch = vi.fn(async () => ({ total: 2 }));
    const observer = new QueryObserver(c, { queryKey: key("reports.purchases"), queryFn: fetch, staleTime: 300_000, refetchOnMount: true });
    const stop = observer.subscribe(() => {}); stops.push(stop);
    await wait();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data).toEqual({ total: 2 });
  });
  it("failed writes and notification acknowledgements leave cache untouched", async () => {
    const c = client(); c.setQueryData(key("inventory.listAvailable"), []);
    await write(c, "customerPurchases.create", true);
    await write(c, "hr.notifications.markRead");
    expect(stale(c, "inventory.listAvailable")).toBe(false);
  });
  it("coalesces simultaneous operations into the union once", async () => {
    const c = client(); const invalidation = vi.spyOn(c, "invalidateQueries");
    c.setQueryData(key("inventory.listAvailable"), []); c.setQueryData(key("delivery.list"), []);
    await Promise.all([write(c, "customerPurchases.create"), write(c, "delivery.recordSettlement")]);
    expect(invalidation).toHaveBeenCalledTimes(1);
    expect(stale(c, "inventory.listAvailable")).toBe(true); expect(stale(c, "delivery.list")).toBe(true);
  });
  it("refetch rejection cannot reject or repeat a committed mutation", async () => {
    const c = client(); const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(c, "invalidateQueries").mockRejectedValue(new Error("read unavailable"));
    const { fn, mutation } = await write(c, "partyVouchers.create");
    expect(mutation.state.status).toBe("success"); expect(fn).toHaveBeenCalledTimes(1); expect(warning).toHaveBeenCalledOnce();
  });
  it("an actual active read failure leaves the read stale and the write successful", async () => {
    const c = client(); c.setQueryData(key("cashRegister.currentSession"), { balance: 1 });
    const observer = new QueryObserver(c, { queryKey: key("cashRegister.currentSession"), queryFn: async () => { throw new Error("offline read"); }, staleTime: 300_000, retry: false });
    const stop = observer.subscribe(() => {}); stops.push(stop);
    const { mutation, fn } = await write(c, "partyVouchers.reverse");
    expect(observer.getCurrentResult().isError).toBe(true); expect(stale(c, "cashRegister.currentSession")).toBe(true);
    expect(mutation.state.status).toBe("success"); expect(fn).toHaveBeenCalledTimes(1);
  });
  it("uninstall cancels a pending flush", async () => {
    const c = client(); c.setQueryData(key("reports.purchases"), []);
    const m = c.getMutationCache().build(c, { mutationKey: mutationKey("customerPurchases.create"), mutationFn: async () => true });
    await m.execute(undefined); stops.splice(0).forEach(fn => fn()); await wait();
    expect(stale(c, "reports.purchases")).toBe(false);
  });
});

describe("XM-14-03 customer purchase submission extraction", () => {
  it("locks synchronously before photo encoding and retains uncertain drafts", () => {
    const flow = new CustomerPurchaseSubmission();
    expect(flow.send({ type: "submit" })).toBe(true); expect(flow.send({ type: "submit" })).toBe(false);
    flow.send({ type: "unknown" }); expect(flow.state.phase).toBe("uncertain");
    expect(flow.send({ type: "submit" })).toBe(false); expect(flow.send({ type: "another" })).toBe(false);
  });
  it("allows correction only after definite rejection, never after a commit", async () => {
    const flow = new CustomerPurchaseSubmission(); flow.send({ type: "submit" }); flow.send({ type: "rejected" });
    expect(flow.send({ type: "submit" })).toBe(true); flow.send({ type: "committed" });
    const refresh = vi.fn(async () => { throw new Error("refresh only"); });
    flow.send({ type: "refresh", ok: await refreshCommittedCustomerPurchase(refresh) });
    expect(flow.state).toEqual({ phase: "committed", refresh: "failed" });
    expect(flow.send({ type: "submit" })).toBe(false); expect(refresh).toHaveBeenCalledOnce();
    expect(flow.send({ type: "another" })).toBe(true); expect(flow.state.phase).toBe("editing");
  });
  it("handles synchronous parent callback failure without changing commit status", async () => {
    expect(await refreshCommittedCustomerPurchase(() => { throw new Error("parent callback"); })).toBe(false);
    expect(await refreshCommittedCustomerPurchase(async () => {})).toBe(true);
    expect(customerPurchaseSubmissionTransition({ phase: "uncertain" }, { type: "rejected" })).toEqual({ phase: "uncertain" });
  });
  it.each(["BAD_REQUEST", "FORBIDDEN", "PRECONDITION_FAILED", "CONFLICT"])("recognizes definite %s only", code => {
    expect(isDefinitePurchaseRejection({ data: { code } })).toBe(true);
    expect(isDefinitePurchaseRejection({ data: { code: "INTERNAL_SERVER_ERROR" } })).toBe(false);
    expect(isDefinitePurchaseRejection(new Error("network"))).toBe(false);
  });
});
