/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installBusinessQueryFreshness,
  isBusinessQuery,
  isSaleAffectedQuery,
} from "../client/src/lib/businessQueryFreshness";
import type { SalesFormData } from "../client/src/types/sales";

const state = vi.hoisted(() => ({
  queryClient: null as any,
  options: {} as Record<string, any>,
  result: { id: "sale-a", invoiceNumber: "SNTEST", spinEligible: false, loyaltyPointsEarned: 0 },
  writeError: null as Error | null,
  invalidate: vi.fn(),
  writes: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/trpc", () => {
  const mutation = (name: string) => ({
    useMutation: (options: any) => {
      state.options[name] = options;
      const execute = (input: unknown) => state.queryClient.getMutationCache().build(state.queryClient, {
        ...options,
        mutationKey: [["sales", name]],
        mutationFn: async () => {
          state.writes(name, input);
          if (state.writeError) throw state.writeError;
          return state.result;
        },
      }).execute(input);
      return { mutateAsync: execute, mutate: execute };
    },
  });
  return { trpc: {
    useUtils: () => ({ invalidate: state.invalidate }),
    sales: {
      list: { useQuery: () => ({ data: undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
      create: mutation("create"), update: mutation("update"), updateItem: mutation("updateItem"),
      delete: mutation("delete"), deleteItem: mutation("deleteItem"), bulkDelete: mutation("bulkDelete"),
    },
  } };
});
import { useSalesStore } from "../client/src/hooks/useSalesStore";

const key = (path: string, input?: unknown): QueryKey => [path.split("."), { type: "query", ...(input === undefined ? {} : { input }) }];
const dependentPaths = [
  "sales.list", "sales.getById", "sales.paymentSummary", "sales.voidArchive",
  "inventory.list", "inventory.summary", "inventoryMovements.list", "lowStockAlerts.count",
  "accessories.list", "existingStock.manualFlags",
  "debts.searchPage", "debts.stats", "cashRegister.tillStatus", "cashRegister.transactions",
  "accounting.overview", "accounting.reports.period", "accounting.statements.customers",
  "reports.sales", "reports.stock", "reports.returns",
  "installments.list", "warranties.list", "delivery.stats", "delivery.listTransactions",
  "customerDirectory.list", "customerView.overview", "statementDirectory.list",
  "partyDirectory.list", "partyBrowse.list", "directStatements.list", "statementActivity.list",
  "loyalty.getCustomerByPhone", "returns.list", "exchanges.listBySale", "trash.list", "trash.stats",
  "hr.employees.performance",
];
const unrelatedPaths = [
  "hr.employees.list", "hr.employees.stats", "hr.payroll.list", "hr.payroll.attendanceReport",
  "attendance.admin.overview", "attendance.employee.me", "attendance.employee.myMonth",
  "attendance.admin.punchImages", "auth.me", "permissions.get",
];
let queryClient: QueryClient;
let uninstall: (() => void) | undefined;
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let store: ReturnType<typeof useSalesStore>;
let stops: (() => void)[];
function Harness() { store = useSalesStore(); return null; }
async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(React.createElement(Harness)));
}
function seed(path: string, input?: unknown) {
  queryClient.setQueryData(key(path, input), { value: "before" });
}
function observe(path: string, input?: unknown) {
  seed(path, input);
  const read = vi.fn(async () => ({ value: "after", input }));
  const observer = new QueryObserver(queryClient, { queryKey: key(path, input), queryFn: read, staleTime: 300_000 });
  stops.push(observer.subscribe(() => {}));
  return read;
}
function cached(path: string, input?: unknown) {
  return queryClient.getQueryCache().find({ queryKey: key(path, input), exact: true })!;
}
async function write(path: string, fn: () => Promise<unknown> = async () => ({ success: true })) {
  return queryClient.getMutationCache().build(queryClient, { mutationKey: [path.split(".")], mutationFn: fn }).execute(undefined);
}
const sale: SalesFormData = {
  sellerName: "Cashier", customerName: "Synthetic Customer", item: "Stock", color: "", imei: "",
  saleDate: "2026-12-21", priceDinar: 25000, priceUSD: 0, saleType: "partial", paidNow: 10000,
  items: [{ inventoryId: "stock-a", name: "Stock", priceDinar: 25000, priceUSD: 0 }],
};
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // The active browser implementation fails closed without a session scope.
  // A synthetic authenticated scope is a fixture, not an authorization bypass.
  sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authOpenId", "cashier-a");
  sessionStorage.setItem("currentStoreId", "store-a");
  vi.stubGlobal("BroadcastChannel", undefined);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000, gcTime: Infinity }, mutations: { retry: 0, gcTime: Infinity } } });
  state.queryClient = queryClient;
  state.options = {};
  state.writeError = null;
  state.writes.mockReset();
  state.invalidate.mockReset();
  state.invalidate.mockImplementation((_input: unknown, filters: any) => queryClient.invalidateQueries(filters));
  stops = [];
  uninstall = installBusinessQueryFreshness(queryClient);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  stops.forEach(stop => stop());
  uninstall?.();
  uninstall = undefined;
  queryClient.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear(); localStorage.clear();
});

describe("release 1221 sale cache scope and request count", () => {
  it("compares redundant old refetches with one coalesced sale read and no HR/attendance calls", async () => {
    const salesRead = observe("sales.list");
    const stockRead = observe("inventory.list");
    const debtRead = observe("debts.stats");
    const hrRead = observe("hr.payroll.list");
    const attendanceRead = observe("attendance.admin.overview");
    // The previous settled/debt callbacks refetched these before the broad pass.
    await queryClient.invalidateQueries({ predicate: q => ["sales", "inventory", "debts"].includes((q.queryKey[0] as string[])[0]) });
    await queryClient.invalidateQueries({ predicate: q => isBusinessQuery(q.queryKey) });
    expect([salesRead.mock.calls.length, stockRead.mock.calls.length, debtRead.mock.calls.length, hrRead.mock.calls.length, attendanceRead.mock.calls.length]).toEqual([2, 2, 2, 1, 1]);
    [salesRead, stockRead, debtRead, hrRead, attendanceRead].forEach(read => read.mockClear());
    await mount();
    const result = await store.addEntryAsync(sale);
    expect(result).toEqual(state.result);
    expect(state.writes).toHaveBeenCalledTimes(1);
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    expect([salesRead, stockRead, debtRead, hrRead, attendanceRead].map(read => read.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
    await vi.advanceTimersByTimeAsync(60);
    expect([salesRead, stockRead, debtRead, hrRead, attendanceRead].map(read => read.mock.calls.length)).toEqual([1, 1, 1, 0, 0]);
    expect(queryClient.getQueryData(key("debts.stats"))).toEqual({ value: "after", input: undefined });
  });

  it("immediately stales every affected cached page/filter and reads active dependencies once", async () => {
    const reads = dependentPaths.map(path => observe(path));
    unrelatedPaths.forEach(path => seed(path));
    seed("sales.list", { page: 2, storeId: "store-a", search: "filtered" });
    seed("sales.list", { page: 1, storeId: "store-b" });
    await mount();
    await store.addEntryAsync(sale);
    for (const path of dependentPaths) {
      expect(isSaleAffectedQuery(key(path)), path).toBe(true);
      expect(cached(path).state.isInvalidated, path).toBe(true);
    }
    for (const path of unrelatedPaths) expect(cached(path).state.isInvalidated, path).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    reads.forEach((read, i) => expect(read, dependentPaths[i]).toHaveBeenCalledTimes(1));
    // All retained pages in this store are stale; another store is not a dependency.
    expect(cached("sales.list", { page: 1, storeId: "store-b" }).state.isInvalidated).toBe(false);
    for (const input of [{ page: 2, storeId: "store-a", search: "filtered" }]) {
      expect(cached("sales.list", input).state.isInvalidated).toBe(true);
      const reopened = new QueryObserver(queryClient, { queryKey: key("sales.list", input), queryFn: async () => ({ value: "fresh", input }), staleTime: 300_000 });
      stops.push(reopened.subscribe(() => {}));
      await vi.advanceTimersByTimeAsync(0);
      expect(queryClient.getQueryData(key("sales.list", input))).toEqual({ value: "fresh", input });
    }
  });

  it("coalesces several successful sales into one active read per dependent query", async () => {
    const stockRead = observe("inventory.summary"); const debtRead = observe("debts.stats");
    const hrRead = observe("hr.payroll.list");
    await mount();
    await Promise.all([store.addEntryAsync(sale), store.addEntryAsync(sale), store.addEntryAsync(sale)]);
    expect(state.writes).toHaveBeenCalledTimes(3);
    expect(state.invalidate).toHaveBeenCalledTimes(3);
    expect(stockRead).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(stockRead).toHaveBeenCalledTimes(1); expect(debtRead).toHaveBeenCalledTimes(1);
    expect(hrRead).not.toHaveBeenCalled();
  });

  it("does not let an older in-flight read overwrite data refreshed after a newer sale", async () => {
    seed("inventory.summary");
    const completions: ((data: { value: string }) => void)[] = [];
    const read = vi.fn(() => new Promise<{ value: string }>(resolve => completions.push(resolve)));
    const observer = new QueryObserver(queryClient, { queryKey: key("inventory.summary"), queryFn: read, staleTime: 300_000 });
    stops.push(observer.subscribe(() => {}));
    await mount();
    await store.addEntryAsync(sale); await vi.advanceTimersByTimeAsync(60);
    expect(read).toHaveBeenCalledTimes(1);
    await store.addEntryAsync(sale); await vi.advanceTimersByTimeAsync(60);
    expect(read).toHaveBeenCalledTimes(2);
    completions[1]({ value: "newer stock" }); await vi.advanceTimersByTimeAsync(0);
    completions[0]({ value: "older stock" }); await vi.advanceTimersByTimeAsync(0);
    expect(queryClient.getQueryData(key("inventory.summary"))).toEqual({ value: "newer stock" });
    expect(cached("inventory.summary").state.isInvalidated).toBe(false);
  });

  it.each(["cash", "credit", "partial", "installment", "delivery"] as const)("keeps the complete finance and stock scope after %s create", async saleType => {
    dependentPaths.forEach(path => seed(path));
    await mount();
    expect(await store.addEntryAsync({ ...sale, saleType })).toEqual(state.result);
    await vi.advanceTimersByTimeAsync(60);
    dependentPaths.forEach(path => expect(cached(path).state.isInvalidated, path).toBe(true));
    expect(state.writes).toHaveBeenCalledTimes(1);
  });

  it.each(["update", "updateItem", "delete", "deleteItem", "bulkDelete"])("keeps one active read after %s without losing stock or finance", async name => {
    const salesRead = observe("sales.list");
    const summaryRead = observe("inventory.summary");
    const tillRead = observe("cashRegister.tillStatus");
    await mount();
    const options = state.options[name];
    await queryClient.getMutationCache().build(queryClient, { ...options, mutationKey: [["sales", name]], mutationFn: async () => ({ success: true }) }).execute(undefined);
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60);
    [salesRead, summaryRead, tillRead].forEach(read => expect(read).toHaveBeenCalledTimes(1));
  });

  it("unions a coalesced sale and attendance correction, regardless of completion order", async () => {
    for (const paths of [["sales.create", "attendance.admin.correctMissingCheckout"], ["attendance.admin.correctMissingCheckout", "sales.create"]]) {
      seed("hr.payroll.list"); seed("attendance.admin.overview"); seed("reports.sales");
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      await Promise.all(paths.map(path => write(path)));
      await vi.advanceTimersByTimeAsync(60);
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(cached("hr.payroll.list").state.isInvalidated).toBe(true);
      expect(cached("attendance.admin.overview").state.isInvalidated).toBe(true);
      expect(cached("reports.sales").state.isInvalidated).toBe(true);
      invalidate.mockRestore();
    }
  });

  it("retains broad refresh for non-sale business writes and ignores failures/notification receipts", async () => {
    seed("hr.payroll.list"); seed("accounting.overview"); seed("inventory.list");
    seed("maintenance.list"); seed("trash.list"); seed("auth.me"); seed("permissions.get");
    await write("debts.recordPayment", async () => { throw new Error("rejected"); }).catch(() => {});
    await write("hr.notifications.markRead");
    await vi.advanceTimersByTimeAsync(60);
    expect(cached("accounting.overview").state.isInvalidated).toBe(false);
    await write("inventory.stockCount");
    await vi.advanceTimersByTimeAsync(60);
    // Historical identifier retained for evidence. V3 replaced a global pass
    // with stock/ledger/maintenance contracts; payroll is not changed by a count.
    expect(cached("hr.payroll.list").state.isInvalidated).toBe(false);
    expect(cached("accounting.overview").state.isInvalidated).toBe(true);
    for (const path of ["inventory.list", "maintenance.list", "trash.list"]) expect(cached(path).state.isInvalidated, path).toBe(true);
    for (const path of ["auth.me", "permissions.get"]) expect(cached(path).state.isInvalidated, path).toBe(false);
    await write("hr.payroll.confirm"); await vi.advanceTimersByTimeAsync(60);
    expect(cached("hr.payroll.list").state.isInvalidated).toBe(true);
  });

  it.each(["create", "delete", "bulkDelete"])("reconciles uncertain %s failure once without reissuing the write or invoking HR", async name => {
    const salesRead = observe("sales.list"); const stockRead = observe("inventory.summary"); const hrRead = observe("hr.payroll.list");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount();
    state.writeError = new Error("connection lost after sending");
    if (name === "create") expect(await store.addEntryAsync(sale)).toBeNull();
    else if (name === "delete") await expect(store.deleteEntry("sale-a", "synthetic reason")).rejects.toThrow("connection lost");
    else await expect(store.bulkDelete(["sale-a"], "synthetic reason")).rejects.toThrow("connection lost");
    await vi.advanceTimersByTimeAsync(60);
    expect(state.writes).toHaveBeenCalledTimes(1);
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    expect(salesRead).toHaveBeenCalledTimes(1); expect(stockRead).toHaveBeenCalledTimes(1); expect(hrRead).not.toHaveBeenCalled();
  });

  it("does not wait for refresh or report a committed sale as failed when refresh rejects", async () => {
    await mount();
    state.invalidate.mockImplementationOnce(() => new Promise(() => {}));
    expect(await store.addEntryAsync(sale)).toEqual(state.result);
    state.invalidate.mockRejectedValueOnce(new Error("refresh failed"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await store.addEntryAsync(sale)).toEqual(state.result);
    expect(warning).toHaveBeenCalledWith("[Sales Refresh] sale views could not be refreshed");
    expect(state.writes).toHaveBeenCalledTimes(2);
  });

  it("keeps failed active reads stale for retry instead of substituting zero", async () => {
    seed("accounting.overview");
    const observer = new QueryObserver(queryClient, { queryKey: key("accounting.overview"), queryFn: async () => { throw new Error("read unavailable"); }, staleTime: 300_000 });
    stops.push(observer.subscribe(() => {}));
    await mount(); await store.addEntryAsync(sale); await vi.advanceTimersByTimeAsync(60);
    expect(cached("accounting.overview").state.isInvalidated).toBe(true);
    expect(cached("accounting.overview").state.status).toBe("error");
    expect(queryClient.getQueryData(key("accounting.overview"))).toEqual({ value: "before" });
  });

  it("cleans pending timers on unsubscribe and permits fresh data after a store cache handoff", async () => {
    seed("sales.list", { storeId: "store-a" });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await write("sales.create");
    uninstall!(); uninstall = undefined;
    queryClient.clear();
    seed("sales.list", { storeId: "store-b" });
    await vi.advanceTimersByTimeAsync(60);
    expect(invalidate).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(key("sales.list", { storeId: "store-a" }))).toBeUndefined();
    expect(cached("sales.list", { storeId: "store-b" }).state.isInvalidated).toBe(false);
    sessionStorage.setItem("currentStoreId", "store-b");
    uninstall = installBusinessQueryFreshness(queryClient);
    await write("sales.create"); await vi.advanceTimersByTimeAsync(60);
    expect(cached("sales.list", { storeId: "store-b" }).state.isInvalidated).toBe(true);
  });

  it.each(["returns.create", "returns.reverse", "sales.delete", "sales.bulkDelete"])("%s refreshes trash, finance and stock once without payroll or cross-store reads", async path => {
    const reads = ["trash.list", "trash.stats", "sales.voidArchive", "inventory.summary", "accounting.overview", "debts.stats"].map(p => observe(p));
    const foreign = observe("trash.list", { storeId: "store-b" });
    const payroll = observe("hr.payroll.list");
    const mutation = vi.fn(async () => ({ committed: true }));
    expect(await write(path, mutation)).toEqual({ committed: true });
    await vi.advanceTimersByTimeAsync(60);
    reads.forEach(read => expect(read).toHaveBeenCalledOnce());
    expect(foreign).not.toHaveBeenCalled(); expect(payroll).not.toHaveBeenCalled(); expect(mutation).toHaveBeenCalledOnce();
  });

  it("ignores a late old-user sales callback and keeps the new user's balances and draft intact", async () => {
    seed("sales.list"); seed("accounting.overview"); await mount();
    const oldOptions = state.options.create;
    sessionStorage.setItem("authOpenId", "cashier-b");
    queryClient.setQueryData(key("accounting.overview"), { balance: "new-user" });
    localStorage.setItem("draft:cashier-b:store-a", "original-operation-and-lines");
    await oldOptions.onSettled(state.result, null);
    await oldOptions.onSettled(undefined, new Error("late old-session timeout"));
    await vi.advanceTimersByTimeAsync(60);
    expect(state.invalidate).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(key("accounting.overview"))).toEqual({ balance: "new-user" });
    expect(localStorage.getItem("draft:cashier-b:store-a")).toBe("original-operation-and-lines");
    expect(state.writes).not.toHaveBeenCalled();
  });
});
