/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeDebts } from "../shared/debtDirection";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

const today = "2026-10-21";
const debtRows = [
  { id: "d-r1", customerName: "زبون لنا", customerPhone: "07700000001", description: "شاشة", direction: "receivable", currency: "IQD", totalAmount: "450000.00", paidAmount: "50000.00", remainingAmount: "400000.00", status: "active", createdAt: `${today}T08:00:00.000Z`, dueDate: null, notes: null },
  { id: "d-p1", customerName: "محل الأمين", customerPhone: null, description: "بضاعة بالدين", direction: "payable", currency: "IQD", totalAmount: "600000.00", paidAmount: "100000.00", remainingAmount: "500000.00", status: "active", createdAt: `${today}T09:00:00.000Z`, dueDate: null, notes: null },
];
const summary = summarizeDebts(debtRows);
const stats = {
  totalDebts: 1, activeDebts: 1, paidDebts: 0, overdueDebts: 0,
  totalIQD: summary.receivable.totalIQD, remainingIQD: summary.receivable.remainingIQD, paidIQD: summary.receivable.paidIQD,
  totalUSD: 0, remainingUSD: 0, paidUSD: 0,
  allRecords: 2, receivable: summary.receivable, payable: summary.payable, netIQD: summary.netIQD, netUSD: summary.netUSD,
};

const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
const permissionState = { canAccounting: true, canDebts: true };

const profile = { id: "p-exact", name: "Synthetic name", phone: "07700000000", publicCode: "TEST-ONLY-09" };
const existing = { ...debtRows[0], id: "older-than-list", customerName: profile.name, customerProfileId: profile.id, publicCode: profile.publicCode, remainingAmount: "0.00", status: "paid" };
let accountResult: { data?: typeof existing[]; isFetching?: boolean; isError?: boolean };
const lookup = vi.fn(), retry = vi.fn(), resolveProfile = vi.fn();
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({
  PosCustomerPicker: ({ onSelect }: any) => createElement("button", { type: "button", onClick: () => onSelect(profile) }, "Select test profile"),
}));
function queryResult(path: string, input: any, options: any) {
  if (path === "customerDirectory.workflowAvailability") return { data: { enabled: true, required: true } };
  if (path === "debts.accountOptions" && options?.enabled) { lookup(input); return { ...accountResult, refetch: retry }; }
  const data = path === "debts.searchPage" ? debtSearchFixturePage1218(debtRows, input) : path === "debts.stats" ? stats : path === "debts.getPayments" ? [] : undefined;
  return { data, error: null, isLoading: false, isFetching: false, refetch: vi.fn().mockResolvedValue({ data }) };
}
function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return (input: any, options: any) => queryResult(path, input, options);
      if (key === "useMutation") return () => {
        mutations[path] ||= vi.fn();
        return { mutate: mutations[path], mutateAsync: mutations[path], isPending: false };
      };
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "fetch" && path === "utils.customerDirectory.debtById") return resolveProfile;
      if (key === "invalidate" || key === "prefetch") return vi.fn().mockResolvedValue(undefined);
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canManage: (page: string) => (page === "accounting" ? permissionState.canAccounting : permissionState.canDebts),
    canView: () => true,
    isAdmin: false,
    permissions: {},
    isLoading: false,
  }),
}));

import Debts from "@/pages/Debts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderPage(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Debts)));
}
const buttons = () => Array.from(document.body.querySelectorAll("button"));
const byText = (text: string) => buttons().find((b) => b.textContent?.includes(text));
async function click(el: Element | undefined | null) {
  expect(el, "element to click").toBeTruthy();
  await act(async () => (el as HTMLElement).click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of Object.keys(mutations)) delete mutations[key];
  mutations["debts.create"] = vi.fn();
  mutations["debts.addTransaction"] = vi.fn().mockResolvedValue({ success: true });
  permissionState.canAccounting = true; permissionState.canDebts = true; lookup.mockClear(); retry.mockClear();
  resolveProfile.mockReset().mockResolvedValue(profile);
  window.history.replaceState({}, "", "/debts");
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-gate-user");
  sessionStorage.setItem("currentStoreId", "synthetic-gate-store");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

async function choose(width = 390) {
  await renderPage(width);
  const register = document.querySelector<HTMLButtonElement>('[data-testid="debt-register"]');
  expect(register?.textContent).toContain("تسجيل دين");
  expect(register?.disabled).toBe(false);
  await click(register);
  expect(lookup).not.toHaveBeenCalled();
  await click(byText("Select test profile"));
  expect(resolveProfile).toHaveBeenCalledWith({ id: profile.id }, { staleTime: 0, gcTime: 0, retry: false });
  expect(lookup).toHaveBeenCalledWith({ direction: "receivable", currency: "IQD", scope: "manual-adjustment", customerProfileId: profile.id });
}
const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
const registrationOutcome = () => document.querySelector('[data-testid="debt-registration-outcome"]');
const continuation = () => document.querySelector<HTMLButtonElement>('[data-testid="debt-continue-addition"]');
describe("saved-profile receivable form", () => {
  it.each([390, 1280])("opens the exact paid account on explicit action with the draft and no posting at %ipx", async width => {
    accountResult = { data: [existing] };
    await choose(width);
    expect(submit()).toBeNull(); // Existing profiles must continue to explicit addition, never create a second account.
    expect(continuation()?.disabled).toBe(false);
    expect(registrationOutcome()?.textContent).toContain(existing.id);
    const field = document.querySelector<HTMLInputElement>("#debt-total-amount")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "23000");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await click(continuation());
    expect(document.querySelector('[data-testid="debt-account-add-target"]')?.textContent).toContain(profile.publicCode);
    expect(document.querySelector<HTMLInputElement>("#account-add-amount")?.value).toBe("23000");
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
    expect(mutations["debts.addTransaction"]).not.toHaveBeenCalled();
  });
  it("posts an addition only after explicit confirmation with the exact saved account identity, date and unchanged currency", async () => {
    accountResult = { data: [existing] };
    await choose();
    await click(continuation());
    const setField = async (id: string, value: string) => {
      const field = document.querySelector<HTMLInputElement>(`#${id}`)!;
      expect(field).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await setField("account-add-amount", "0");
    await click(byText("إضافة إلى رصيد الحساب"));
    expect(document.querySelector("#debt-account-add-error")?.textContent).toContain("أكبر من صفر");
    expect(mutations["debts.addTransaction"]).not.toHaveBeenCalled();
    await setField("account-add-amount", "23000");
    await click(byText("إضافة إلى رصيد الحساب"));
    expect(document.querySelector("#debt-account-add-error")?.textContent).toContain("اكتب سبب الدين");
    expect(mutations["debts.addTransaction"]).not.toHaveBeenCalled();
    await setField("account-add-description", "Synthetic addition");
    const date = document.querySelector<HTMLInputElement>("#account-add-date")!.value;
    expect(document.querySelector('[data-testid="debt-account-add-target"]')?.textContent).toContain("IQD");
    await click(byText("إضافة إلى رصيد الحساب"));
    expect(mutations["debts.addTransaction"]).toHaveBeenCalledTimes(1);
    expect(mutations["debts.addTransaction"]).toHaveBeenCalledWith({
      debtId: existing.id, customerProfileId: profile.id, amount: 23000,
      description: "Synthetic addition", transactionDate: date, notes: undefined,
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i),
    });
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
    expect(mutations["debts.recordPayment"]).not.toHaveBeenCalled();
  });
  it("never offers registration to a read-only debt reader", async () => {
    permissionState.canDebts = false;
    accountResult = { data: [existing] };
    await renderPage(390);
    expect(document.querySelector('[data-testid="debt-register"]')).toBeNull();
    expect(document.querySelector('[data-testid="debt-continue-addition"]')).toBeNull();
    expect(resolveProfile).not.toHaveBeenCalled();
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
    expect(mutations["debts.addTransaction"]).not.toHaveBeenCalled();
  });
  it("fails closed when a selected profile cannot be revalidated instead of trusting the picker label", async () => {
    accountResult = { data: [existing] };
    resolveProfile.mockRejectedValue(new Error("Synthetic unavailable profile"));
    await renderPage(390);
    await click(document.querySelector('[data-testid="debt-register"]'));
    await click(byText("Select test profile"));
    expect(document.body.textContent).toContain("تعذر التحقق من ملف الزبون");
    expect(lookup).not.toHaveBeenCalled();
    expect(submit().disabled).toBe(true);
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
    expect(mutations["debts.addTransaction"]).not.toHaveBeenCalled();
  });
  it("does not offer conflicting accounts for automatic selection", async () => {
    accountResult = { data: [existing, { ...existing, id: "second" }] };
    await choose();
    expect(submit().disabled).toBe(true);
    expect(registrationOutcome()).toBeNull();
    expect(document.body.textContent).toContain("أكثر من حساب");
  });
  it("does not trust cached suggestions while loading", async () => {
    accountResult = { data: [existing], isFetching: true };
    await choose();
    expect(submit().disabled).toBe(true);
    expect(registrationOutcome()).toBeNull();
  });
  it("offers retry instead of treating a failed read as a new customer", async () => {
    accountResult = { isError: true };
    await choose();
    expect(submit().disabled).toBe(true);
    await click(byText("إعادة المحاولة"));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
  });
  it("does not suggest a namesake or a different currency", async () => {
    accountResult = { data: [{ ...existing, customerProfileId: "other" }, { ...existing, currency: "USD" }] };
    await choose();
    expect(registrationOutcome()?.textContent).toContain("أول دين");
    expect(registrationOutcome()?.textContent).not.toContain(existing.id);
    expect(continuation()).toBeNull();
    expect(submit().disabled).toBe(false);
  });
});

it("clears a saved identity before entering a payable and requires reselection on return", async () => {
  accountResult = { data: [existing] };
  await choose();
  const direction = (value: string) => document.querySelector(`[data-testid="debt-direction-choice"] [data-direction="${value}"]`);
  await click(direction("payable"));
  expect(document.querySelector<HTMLInputElement>("#debt-party-name")?.value).toBe("");
  expect(document.querySelector<HTMLInputElement>("#debt-party-phone")?.value).toBe("");
  expect(registrationOutcome()).toBeNull();
  await click(direction("receivable"));
  expect(registrationOutcome()).toBeNull();
  expect(mutations["debts.create"]).not.toHaveBeenCalled();
});
