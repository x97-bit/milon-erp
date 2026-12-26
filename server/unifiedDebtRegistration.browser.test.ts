/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  locale: "ar" as "ar" | "en" | "ckb", enabled: true, required: true, workflowError: false,
  view: true, manage: true, accounting: false, accountError: false, fetching: false,
  accounts: [] as any[], selected: null as any, picker: null as any, addition: null as any,
  queries: [] as any[], fetch: vi.fn(), mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
const profile = { id: "profile-real", name: "Authoritative renamed customer", phone: "07700000000", publicCode: "C-001" };
const account = { id: "account-real", customerProfileId: profile.id, customerName: "Historical account name", customerPhone: null, publicCode: profile.publicCode, direction: "receivable", currency: "USD", remainingAmount: "75.25", status: "paid" };
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, property) {
    const key = String(property);
    if (key === "useUtils") return () => node("utils");
    if (key === "fetch") return state.fetch;
    if (key === "invalidate") return vi.fn().mockResolvedValue(undefined);
    if (key === "useMutation") return () => {
      state.mutations[path] ||= vi.fn();
      return { mutate: state.mutations[path], mutateAsync: state.mutations[path], isPending: false };
    };
    if (key === "useQuery") return (input: any, options: any) => {
      state.queries.push({ path, input, options });
      const data = path === "customerDirectory.workflowAvailability" ? { enabled: state.enabled, required: state.required }
        : path === "debts.accountOptions" ? state.accounts
        : path === "debts.searchPage" ? { rows: [account], page: 1, pageCount: 1, totalCount: 1, summary: { count: 1, receivable: { iqd: 0, usd: 75.25 }, payable: { iqd: 0, usd: 0 } } }
        : path === "debts.stats" ? { allRecords: 1, netIQD: 0, netUSD: 75.25, receivable: { count: 1, active: 1, totalUSD: 75.25, remainingIQD: 0, remainingUSD: 75.25 }, payable: { count: 0, active: 0, totalUSD: 0, remainingIQD: 0, remainingUSD: 0 } } : [];
      return { data: options?.enabled === false ? undefined : data, isLoading: false,
        isFetching: path === "debts.accountOptions" && state.fetching,
        isError: path === "customerDirectory.workflowAvailability" ? state.workflowError : path === "debts.accountOptions" && state.accountError,
        refetch: vi.fn().mockResolvedValue({ data }) };
    };
    return node(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => state.view, canManage: (page: string) => page === "accounting" ? state.accounting : state.manage, permissions: { salesAdd: false } }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, isRtl: state.locale !== "en", text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ PosCustomerPicker: (props: any) => { state.picker = props; return createElement("div", { "data-testid": "single-profile-search" }, createElement("button", { type: "button", disabled: props.disabled, onClick: () => props.onSelect({ ...profile, name: "Untrusted result label" }) }, "choose-profile"), props.selected?.id); } }));
vi.mock("@/components/debts/ExistingDebtAccountPicker", () => ({ ExistingDebtAccountPicker: (props: any) => { state.selected = props; return createElement("button", { type: "button", onClick: () => { props.onValidityChange(true); props.onChange(state.accounts[0]?.id, state.accounts[0]); } }, "choose-secondary"); } }));
vi.mock("@/components/debts/DebtAccountAdditionDialog", () => ({ DebtAccountAdditionDialog: (props: any) => { state.addition = props; return createElement("div", { "data-testid": "addition-confirmation" }, "explicit-addition-confirmation"); } }));
vi.mock("@/components/debts/DebtBoard", () => ({ DebtGrid: () => null, DebtInspector: () => null, DebtViewSwitch: () => null, useDebtView: () => ({ grid: false }) }));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
vi.mock("@/components/debts/DebtPagedAgingReport", () => ({ DebtPagedAgingReport: () => null }));
import Debts from "@/pages/Debts";
let root: Root, container: HTMLDivElement;
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
async function render() { await act(async () => root.render(createElement(Debts))); }
async function click(el: Element | null | undefined) { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); }
const labelButton = (label: string) => [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function input(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement; expect(el).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function currency(value: "USD" | "IQD") {
  await click(document.getElementById("debt-currency"));
  await click([...document.querySelectorAll('[role="option"]')].find(el => el.getAttribute("data-state") !== "checked" && el.textContent?.includes(value)));
}
async function submit() { await act(async () => document.querySelector('form')?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }
async function open() { await click(document.querySelector('[data-testid="debt-register"]')); }
async function choose() { await click(labelButton("choose-profile")); }
const outcome = () => document.querySelector('[data-testid="debt-registration-outcome"]')?.textContent;
const noWrite = () => { for (const fn of Object.values(state.mutations)) expect(fn).not.toHaveBeenCalled(); };
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: vi.fn() });
  state.locale = "ar"; state.enabled = true; state.required = true; state.workflowError = false;
  state.view = true; state.manage = true; state.accounting = false; state.accountError = false; state.fetching = false;
  state.accounts = []; state.queries = []; state.mutations = {}; state.picker = null; state.selected = null; state.addition = null;
  state.fetch.mockReset().mockResolvedValue(profile);
  sessionStorage.clear(); sessionStorage.setItem("currentStoreId", "store-a"); sessionStorage.setItem("authOpenId", "user-a");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals();
  if (originalScrollIntoView) HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  else delete (HTMLElement.prototype as any).scrollIntoView;
});

describe("single saved-customer debt registration", () => {
  it.each([["ar", "تسجيل دين", "أول دين", "الرصيد السابق:"], ["en", "Register debt", "First debt", "Previous balance:"], ["ckb", "تۆمارکردنی قەرز", "یەکەم قەرز", "باڵانسی پێشوو:"]] as const)("shows one entry action and first-debt context in %s", async (locale, label, first, balance) => {
    state.locale = locale; await render();
    expect(document.querySelector('[data-testid="debt-register"]')?.textContent).toContain(label);
    expect(document.querySelector('[data-testid="debt-add-existing"]')).toBeNull();
    await open(); expect(document.querySelectorAll('[data-testid="single-profile-search"]')).toHaveLength(1);
    expect(state.picker.scope).toBe("debt"); expect(state.picker.required).toBe(true);
    await input("debt-total-amount", "25.50"); await choose();
    expect(state.fetch).toHaveBeenCalledTimes(1); expect(state.fetch).toHaveBeenCalledWith({ id: profile.id }, { staleTime: 0, gcTime: 0, retry: false });
    expect(outcome()).toContain(first); expect(outcome()).toContain(balance); expect(outcome()).toContain("0 IQD");
    expect(outcome()).toContain(profile.name); expect(outcome()).toContain(profile.publicCode);
    expect(outcome()).not.toContain("Untrusted result label"); noWrite();
    await submit(); expect(state.mutations["debts.create"]).toHaveBeenCalledTimes(1); expect(state.mutations["debts.create"]).toHaveBeenCalledWith(expect.objectContaining({ customerProfileId: profile.id, customerName: profile.name, currency: "IQD", totalAmount: 25.5 }));
  });
  it("opens the existing addition form explicitly with the same account, USD balance and complete draft; never creates a second debt", async () => {
    state.accounts = [account]; await render(); await open(); await currency("USD");
    await input("debt-total-amount", "30.25"); await input("debt-description", "new goods"); await input("debt-notes", "retained note"); await choose();
    expect(outcome()).toContain("زيادة على الحساب"); expect(outcome()).toContain("$75.25");
    expect(state.addition).toBeNull(); noWrite(); await submit(); noWrite();
    await click(document.querySelector('[data-testid="debt-continue-addition"]'));
    expect(state.addition.initialAccount).toEqual(account);
    expect(state.addition.initialMovement).toEqual({ amount: "30.25", description: "new goods", notes: "retained note" });
    expect(document.querySelector('[data-testid="addition-confirmation"]')).toBeTruthy(); noWrite();
  });
  it.each(["fetching", "error", "multiple"])("blocks both creation and addition when account verification is %s", async mode => {
    state.accounts = mode === "multiple" ? [{ ...account, currency: "IQD" }, { ...account, id: "second-account", currency: "IQD" }] : [];
    state.fetching = mode === "fetching"; state.accountError = mode === "error";
    await render(); await open(); await input("debt-total-amount", "25"); await choose(); await submit();
    expect(document.querySelector('form button[type="submit"]')?.hasAttribute("disabled")).toBe(true);
    expect(outcome()).toBeUndefined(); expect(state.addition).toBeNull(); noWrite();
  });
  it("rechecks the selected profile in the new currency without retyping the draft or carrying an old balance", async () => {
    state.accounts = [{ ...account, currency: "IQD" }]; await render(); await open(); await choose(); await input("debt-total-amount", "18");
    expect(outcome()).toContain("75.25 IQD"); state.accounts = []; await currency("USD");
    expect(outcome()).toContain("أول دين"); expect(outcome()).toContain("$0.00");
    expect((document.getElementById("debt-total-amount") as HTMLInputElement).value).toBe("18");
    expect(state.queries.filter(row => row.path === "debts.accountOptions" && row.options.enabled).at(-1).input).toMatchObject({ customerProfileId: profile.id, currency: "USD", scope: "manual-adjustment" }); noWrite();
  });
  it.each(["close", "store", "permission", "direction"])("ignores a late profile response after %s changes", async reason => {
    let resolve!: (value: any) => void; state.fetch.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await open(); await choose();
    if (reason === "close") await click(labelButton("إلغاء"));
    if (reason === "store") { sessionStorage.setItem("currentStoreId", "store-b"); await render(); }
    if (reason === "permission") { state.view = false; await render(); }
    if (reason === "direction") await click(document.querySelector('[data-direction="payable"]'));
    await act(async () => resolve(profile));
    expect(outcome()).toBeUndefined(); expect(state.picker?.selected).toBeFalsy(); await submit(); noWrite();
  });
  it.each([null, { ...profile, id: "party-or-namesake" }])("rejects unavailable or mismatched ID details without using the search label", async response => {
    state.fetch.mockResolvedValue(response); await render(); await open(); await input("debt-total-amount", "25"); await choose();
    expect(document.body.textContent).toContain("تعذر التحقق من ملف الزبون"); expect(outcome()).toBeUndefined(); noWrite();
    await submit(); expect(document.body.textContent).toContain("اختر ملف زبون محفوظاً"); noWrite();
  });
  it("does not read balances or require sales/accounting grants, but requires both debt grants for profile registration", async () => {
    state.view = false; await render(); await open(); expect(state.picker.disabled).toBe(true);
    expect(state.queries.filter(row => row.path === "debts.accountOptions" && row.options.enabled)).toHaveLength(0);
    await submit(); noWrite(); state.manage = false; await render(); expect(document.querySelector('[data-testid="debt-register"]')).toBeNull();
  });
});
describe("secondary and OFF paths", () => {
  it.each(["receivable", "payable"])("carries %s direction, USD and all fields to a legacy account without assigning a profile", async direction => {
    const legacy = { ...account, id: "legacy", direction, customerProfileId: null, publicCode: null };
    state.accounts = [legacy]; await render(); await open();
    if (direction === "payable") await click(document.querySelector('[data-direction="payable"]'));
    await currency("USD"); await input("debt-total-amount", "44.50"); await input("debt-description", "retained goods"); await input("debt-notes", "retained secondary note");
    await click(document.querySelector('[data-testid="debt-secondary-route"] button'));
    expect(state.selected.currency).toBe("USD"); expect(state.selected.direction).toBe(direction);
    await click(labelButton("choose-secondary")); await submit(); noWrite();
    await click(document.querySelector('[data-testid="debt-continue-addition"]'));
    expect(state.addition.initialAccount).toEqual(legacy);
    expect(state.addition.initialMovement).toEqual({ amount: "44.50", description: "retained goods", notes: "retained secondary note" }); noWrite();
  });
  it("secondary selection refuses a profiled receivable rather than bypassing the profile duplicate guard", async () => {
    state.accounts = [{ ...account, currency: "IQD" }]; await render(); await open(); await click(document.querySelector('[data-testid="debt-secondary-route"] button')); await click(labelButton("choose-secondary"));
    expect(document.body.textContent).toContain("لهذا الحساب ملف زبون"); expect((document.querySelector('[data-testid="debt-continue-addition"]') as HTMLButtonElement).disabled).toBe(true); noWrite();
  });
  it("keeps row-level addition without any customer-profile or accounting grant", async () => {
    await render(); await click(document.querySelector('[data-testid="debt-add-to-account-real"]'));
    expect(state.addition.initialAccount).toEqual(account); noWrite();
  });
  it("keeps the original OFF labels and explicit legacy name entry", async () => {
    state.enabled = false; state.required = false; await render();
    expect(document.querySelector('[data-testid="debt-add-existing"]')?.textContent).toContain("إضافة إلى حساب سابق");
    expect(document.querySelector('[data-testid="debt-register"]')?.textContent).toContain("إضافة دين جديد");
    await open(); expect(document.querySelector('[data-testid="single-profile-search"]')).toBeNull();
    await input("debt-party-name", "Legacy customer"); await input("debt-total-amount", "25"); await submit();
    expect(state.mutations["debts.create"]).toHaveBeenCalledTimes(1); expect(state.mutations["debts.create"]).toHaveBeenCalledWith(expect.objectContaining({ customerName: "Legacy customer", customerProfileId: undefined, totalAmount: 25 })); expect(state.fetch).not.toHaveBeenCalled();
  });
  it("never falls back to legacy creation when workflow availability fails or directory is denied", async () => {
    state.workflowError = true; await render(); expect((document.querySelector('[data-testid="debt-register"]') as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('[data-testid="debt-add-existing"]')).toBeNull(); state.workflowError = false; state.enabled = false; await render(); await open();
    expect(state.picker.disabled).toBe(true); await submit(); noWrite();
  });
});
