/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisplayLocaleContext } from "@/lib/displayCopy";
import { loadSorani, sorani } from "@/lib/sorani";

const state = vi.hoisted(() => ({
  companies: { data: [] as any[], isFetching: false, isError: false, refetch: vi.fn() },
  stats: { data: { totalPending: 5000, totalPayable: 3000, totalDeliveries: 4, companiesCount: 3 }, isFetching: false, isError: false, refetch: vi.fn() },
  grants: { data: { salesView: true, salesAdd: true, accountingView: true, accountingManage: true } as Record<string, boolean>, isLoading: false },
  query: vi.fn(), settle: vi.fn(), invalidate: vi.fn(), invalidations: [] as string[], success: vi.fn(), error: vi.fn(),
  language: "en" as "ar" | "en" | "ckb",
}));
vi.mock("@/lib/trpc", () => {
  const queryUtils = (path: string): any => new Proxy({}, { get: (_target, key: string) =>
    key === "invalidate" ? () => { state.invalidations.push(path); return state.invalidate(); } : queryUtils(`${path}.${key}`),
  });
  const useMutation = (operation: typeof state.settle, options: any) => {
    const [pending, setPending] = React.useState(false);
    return { isPending: pending, isError: false, error: null, reset: () => {}, mutateAsync: async (input: any) => {
      setPending(true);
      try { const result = await operation(input); await options.onSuccess?.(result, input); return result; }
      catch (error) { options.onError?.(error); throw error; }
      finally { setPending(false); }
    } };
  };
  return { trpc: {
    useUtils: () => ({ delivery: queryUtils("delivery"), cashRegister: queryUtils("cashRegister"), accounting: queryUtils("accounting") }),
    permissions: { get: { useQuery: () => state.grants } },
    unified: {
      capabilities: { useQuery: () => ({ data: { enabled: false, roles: [], visible: [] }, isError: false }) },
      search: { useQuery: (_input: unknown, options: any) => {
        expect(options.enabled).toBe(false);
        return { data: { items: [], more: false }, isError: false, isFetching: false };
      } },
    },
    delivery: {
      listCompanies: { useQuery: (input: any) => { state.query(input); return state.companies; } },
      stats: { useQuery: () => state.stats },
      statement: { useQuery: () => ({ data: undefined, isError: false, isFetching: false }) },
      listShipments: { useQuery: () => ({ data: { items: [], hasMore: false }, isError: false, isFetching: false }) },
      shipmentHistory: { useQuery: () => ({ data: [], isError: false, isFetching: false }) },
      registerShipment: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      transitionShipment: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      voidSettlement: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      createCompany: { useMutation: (options: any) => useMutation(vi.fn(), options) },
      recordSettlement: { useMutation: (options: any) => useMutation(state.settle, options) },
    },
  } };
});
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language === "en" ? "en" : "ar",
  isRtl: state.language !== "en",
  text: (ar: string, en: string) => state.language === "ckb" ? sorani(ar) : state.language === "ar" ? ar : en,
}) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _close, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => React.createElement("div", null, children),
  CounterPageHeader: ({ title, actions }: any) => React.createElement("header", null, title, actions),
  CounterPanel: ({ title, children }: any) => React.createElement("section", null, title, children),
  CounterToolbar: ({ children }: any) => React.createElement("div", null, children),
}));
import Delivery from "@/pages/Delivery";

let container: HTMLDivElement;
let root: Root;
function button(label: string) {
  const result = [...container.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
  expect(result).toBeTruthy();
  return result as HTMLButtonElement;
}
function amount() { return container.querySelector("#delivery-settlement-amount") as HTMLInputElement; }
async function typeAmount(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount(), value);
    amount().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function render() {
  await act(async () => root.render(React.createElement(DisplayLocaleContext.Provider, { value: state.language }, React.createElement(Delivery))));
}
beforeEach(async () => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.invalidations = [];
  await loadSorani();
  state.language = "en";
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "R7-synthetic-owner");
  sessionStorage.setItem("authRole", "store_admin");
  Object.assign(state.companies, { data: [
    { id: "positive", name: "Inactive receivable", isActive: false, pendingBalanceDinar: 5000, totalDeliveries: 1 },
    { id: "negative", name: "Inactive credit", isActive: false, pendingBalanceDinar: -3000, totalDeliveries: 2 },
    { id: "zero", name: "Historical company", isActive: false, pendingBalanceDinar: 0, totalDeliveries: 1 },
  ], isFetching: false, isError: false });
  Object.assign(state.grants, { data: { salesView: true, salesAdd: true, accountingView: true, accountingManage: true }, isLoading: false });
  state.settle.mockResolvedValue({ cashTransactionId: "synthetic-cash" });
  state.invalidate.mockResolvedValue(undefined);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe("R7 inactive company settlement UI", () => {
  it("requests historical companies and exposes inactive positive, negative and zero accounts without netting payable against pending", async () => {
    await render();
    expect(state.query).toHaveBeenLastCalledWith({ includeInactive: true });
    expect(container.textContent).toContain("Inactive receivable");
    expect(container.textContent).toContain("Inactive credit");
    expect(container.textContent).toContain("Historical company");
    expect(container.textContent).toContain("Payable to companies: 3,000 IQD");
    expect(container.textContent).toContain("5,000 IQD");
    expect(container.textContent).toContain("-3,000 IQD");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(button("Pay company").disabled).toBe(false);
    const zeroRow = [...container.querySelectorAll("tbody tr")].find(row => row.textContent?.includes("Historical company"))!;
    expect((zeroRow.querySelector("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("prefills a positive payout magnitude and sends explicit outgoing direction with unambiguous confirmation", async () => {
    await render();
    await act(async () => button("Pay company").click());
    expect(amount().value).toBe("3000");
    expect(amount().max).toBe("3000");
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Pay the selected delivery company");
    await typeAmount("1000");
    await act(async () => button("Record company payout").click());
    expect(state.settle).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledWith(expect.objectContaining({ companyId: "negative", amountDinar: 1000, direction: "out" }));
    expect(state.invalidate).toHaveBeenCalledTimes(18);
    expect([...state.invalidations].sort()).toEqual([
      "delivery.listCompanies", "delivery.stats", "delivery.listTransactions", "delivery.statement", "delivery.listShipments", "delivery.shipmentHistory",
      "cashRegister.activeSession", "cashRegister.transactions", "cashRegister.history", "cashRegister.dailySummary", "cashRegister.journal",
      "accounting.overview", "accounting.reports", "accounting.profitAndLoss", "accounting.cashFlow", "accounting.receivables", "accounting.statements", "accounting.decisionToday",
    ].sort());
    expect(container.textContent).toContain("Company payout recorded");
    expect(state.success).toHaveBeenCalledWith("Company payout recorded");
  });

  it("collects a partial positive receivable without converting it into a company payout", async () => {
    await render();
    await act(async () => button("Collect from company").click());
    expect(amount().value).toBe("5000");
    expect(amount().max).toBe("5000");
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Receive an amount from the selected delivery company");
    await typeAmount("2000");
    await act(async () => button("Record collection").click());
    expect(state.settle).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledWith(expect.objectContaining({ companyId: "positive", amountDinar: 2000 }));
    expect(state.settle.mock.calls[0][0].direction).not.toBe("out");
  });

  it.each(["5001", "0", "0.5", "2000.5"])("blocks invalid collection amount %s without mutation", async value => {
    await render();
    await act(async () => button("Collect from company").click());
    await typeAmount(value);
    expect(amount().getAttribute("aria-invalid")).toBe("true");
    expect(button("Record collection").disabled).toBe(true);
    await act(async () => button("Record collection").click());
    expect(state.settle).not.toHaveBeenCalled();
  });

  it.each(["isFetching", "isError"] as const)("pauses an open payout if the company balance read becomes %s", async field => {
    await render();
    await act(async () => button("Pay company").click());
    state.companies[field] = true;
    await render();
    expect(button("Record company payout").disabled).toBe(true);
    await act(async () => button("Record company payout").click());
    expect(state.settle).not.toHaveBeenCalled();
  });

  it.each(["3001", "0", "0.5", "1000.5"])("blocks invalid outgoing amount %s without silently truncating", async value => {
    await render();
    await act(async () => button("Pay company").click());
    await typeAmount(value);
    expect(amount().getAttribute("aria-invalid")).toBe("true");
    expect(button("Record company payout").disabled).toBe(true);
    await act(async () => button("Record company payout").click());
    expect(state.settle).not.toHaveBeenCalled();
  });

  it("does not silently reverse an approved payout into collection when a refresh changes the balance sign", async () => {
    await render();
    await act(async () => button("Pay company").click());
    state.companies.data[1].pendingBalanceDinar = 4000;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("balance direction changed");
    expect(button("Record company payout").disabled).toBe(true);
    await act(async () => button("Record company payout").click());
    expect(state.settle).not.toHaveBeenCalled();
  });

  it("never exposes payout or collection mutation controls to a read-only employee", async () => {
    sessionStorage.setItem("authRole", "user");
    state.grants.data.accountingManage = false;
    state.grants.data.salesAdd = false;
    await render();
    expect(container.textContent).toContain("Inactive credit");
    expect(container.textContent).not.toContain("Pay company");
    expect(container.textContent).not.toContain("Collect from company");
    expect(state.settle).not.toHaveBeenCalled();
  });

  it.each([
    ["ar", "سداد للشركة", "تسجيل سداد للشركة", "rtl"],
    ["ckb", "پارەدان بە کۆمپانیا", "تۆمارکردنی پارەدان بە کۆمپانیا", "rtl"],
    ["en", "Pay company", "Record company payout", "ltr"],
  ] as const)("retains %s locale and direction for payout controls and money isolation", async (locale, action, confirm, direction) => {
    state.language = locale;
    await render();
    expect(container.querySelector("main")?.getAttribute("dir")).toBe(direction);
    expect(container.querySelector("main")?.getAttribute("lang")).toBe(locale);
    await act(async () => button(action).click());
    expect(button(confirm).disabled).toBe(false);
    expect(amount().getAttribute("dir")).toBe("ltr");
    expect(container.querySelector('[role="dialog"]')?.getAttribute("lang")).toBe(locale);
    expect(container.querySelector('bdi[dir="ltr"]')?.textContent).toContain("IQD");
  });
});
