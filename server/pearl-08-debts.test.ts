/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

// Synthetic records are isolated test fixtures, never product module data.
const state = vi.hoisted(() => ({
  view: true,
  manage: true,
  accounting: false,
  listError: false,
  detailsError: false,
  customerProfileId: undefined as string | undefined,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  mutationOptions: {} as Record<string, { onError?: (error: Error) => void }>,
  queryCalls: [] as Array<{ path: string; input: unknown; options: any }>,
}));
const debts = [
  { id: "test-iqd", customerName: "Fixture IQD", customerPhone: "07700000000", description: "Test only", direction: "receivable", currency: "IQD", totalAmount: "120000", paidAmount: "40000", remainingAmount: "80000", status: "active", createdAt: "2026-11-21T08:00:00Z" },
  { id: "test-usd", customerName: "Fixture USD", customerPhone: null, description: "Test only", direction: "payable", currency: "USD", totalAmount: "100.25", paidAmount: "25.25", remainingAmount: "75.00", status: "active", createdAt: "2026-11-21T08:00:00Z" },
];
const installment = { id: "test-contract", customerName: "Fixture contract", customerPhone: null, itemDescription: "Test only", currency: "USD", status: "active", totalPrice: "100.01", downPayment: "0", paidAmount: "25.00", remainingAmount: "75.01", monthlyPayment: "25.01", numberOfMonths: 4, paidMonths: 1, startDate: "2026-11-21", nextPaymentDate: "2026-12-21" };
function data(path: string, input?: unknown) {
  if (path === "debts.searchPage") return debtSearchFixturePage1218(debts, input);
  if (path === "debts.stats") return { allRecords: 2, netIQD: 80000, netUSD: -75, receivable: { remainingIQD: 80000, remainingUSD: 0, totalUSD: 0, count: 1, active: 1 }, payable: { remainingIQD: 0, remainingUSD: 75, totalUSD: 100.25, count: 1, active: 1 } };
  if (path === "installments.list") return { items: [installment] };
  if (path === "installments.stats") return { totalContracts: 1, activeContracts: 1, completedContracts: 0, overdueContracts: 0, collectedByCurrency: { IQD: 0, USD: 25 }, remainingByCurrency: { IQD: 0, USD: 75.01 } };
  if (path === "installments.getById") return state.detailsError ? undefined : { installment, payments: [], customerProfileId: state.customerProfileId };
  return [];
}
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, property) {
    const key = String(property);
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return vi.fn().mockResolvedValue(undefined);
    if (key === "useQuery") return (input: unknown, options: any) => {
      state.queryCalls.push({ path, input, options });
      return { data: options?.enabled === false ? undefined : data(path, input), isLoading: false, isFetching: false, isError: path === "debts.searchPage" || path.endsWith(".list") ? state.listError : path.endsWith(".getById") && state.detailsError, refetch: vi.fn() };
    };
    if (key === "useMutation") return (options: { onError?: (error: Error) => void }) => { state.mutationOptions[path] = options; state.mutations[path] ||= vi.fn(); return { mutate: state.mutations[path], mutateAsync: state.mutations[path], isPending: false }; };
    return node(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => state.view, canManage: (page: string) => page === "accounting" ? state.accounting : state.manage }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: ({ kind, recordId }: any) => createElement("div", { "data-testid": "test-statement" }, `${kind}:${recordId}`) }));

import Debts from "@/pages/Debts";
import Installments from "@/pages/Installments";
import { DebtAccountAdditionDialog } from "@/components/debts/DebtAccountAdditionDialog";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, SHARED_LOCALE_EVENT } from "@/contexts/WorkspaceLocale";
import { loadSorani } from "@/lib/sorani";
let root: Root;
let container: HTMLDivElement;
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
async function render(Page: typeof Debts) {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(Page))));
}
async function click(text: string) {
  const button = [...document.body.querySelectorAll("button")].find(el => el.textContent?.trim() === text);
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
}
function mutationsMade() { return Object.values(state.mutations).reduce((sum, fn) => sum + fn.mock.calls.length, 0); }
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: vi.fn() });
  state.view = true; state.manage = true; state.accounting = false; state.listError = false; state.detailsError = false;
  state.customerProfileId = undefined; state.mutations = {}; state.mutationOptions = {}; state.queryCalls = [];
  window.localStorage.clear(); window.localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    window.localStorage.clear();
    window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null }));
  });
  await act(async () => root.unmount()); container.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals();
  if (originalScrollIntoView) HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  else delete (HTMLElement.prototype as any).scrollIntoView;
});

describe("Pearl debt and installment presentation contracts", () => {
  it("uses complete English LTR debt presentation and keeps IQD/USD separate", async () => {
    await render(Debts);
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.documentElement.lang).toBe("en");
    expect(container.querySelector("h1")?.textContent).toBe("Debt ledger");
    expect(container.querySelector('[data-testid="debts-summary"]')?.textContent).toContain("80,000 IQD");
    expect(container.querySelector('[data-testid="debts-summary"]')?.textContent).toContain("$75.00");
    expect(container.textContent).toContain("Owed by us");
    expect(container.textContent).toContain("Movements");
    expect(/[\u0600-\u06ff]/.test(container.textContent || "")).toBe(false);
    expect(mutationsMade()).toBe(0);
    const pay = [...container.querySelectorAll("button")].find(el => el.textContent?.trim() === "Pay");
    expect(pay?.disabled).toBe(true);
    expect([...container.querySelectorAll("button")].find(el => el.textContent?.trim() === "Collect")?.disabled).toBe(false);
    const statement = container.querySelector<HTMLButtonElement>('[data-testid="debt-statement-test-iqd"]');
    expect(statement?.textContent).toContain("Debt statement");
    await act(async () => statement!.click());
    expect(document.querySelector('[data-testid="test-statement"]')?.textContent).toBe("debt:test-iqd");
    expect(mutationsMade()).toBe(0);
  });
  it("changes only the debt direction filter, never a balance or linked account", async () => {
    await render(Debts);
    await click("Owed by us (1)");
    expect(container.textContent).toContain("Fixture USD");
    expect(container.textContent).not.toContain("Fixture IQD");
    expect(mutationsMade()).toBe(0);
  });
  it.each([
    ["en", "Next", "Previous"], ["ar", "التالي", "السابق"], ["ckb", "دواتر", "پێشوو"],
  ])("pages the register and resets remote phone search in %s without page-sized totals", async (locale, next, previous) => {
    const originals = [...debts];
    debts.splice(0, debts.length, ...Array.from({ length: 121 }, (_, index) => ({
      ...originals[0], id: `synthetic-page-${String(index).padStart(3, "0")}`,
      customerName: `SYNTHETIC PAGED ${index}`, customerPhone: `077${String(index).padStart(8, "0")}`,
      remainingAmount: "10.25", paidAmount: "0.00", totalAmount: "10.25",
      createdAt: new Date(Date.UTC(2026, 11, 18, 8, 0, -index)).toISOString(),
    })));
    if (locale === "ckb") await loadSorani();
    window.localStorage.setItem(WORKSPACE_LOCALE_KEY, locale);
    try {
      await render(Debts);
      const pages = () => container.querySelector('[data-testid="debts-pagination"]')!;
      expect(pages().textContent).toContain("121");
      expect(container.querySelectorAll("article")).toHaveLength(50);
      expect(container.querySelector('[data-testid="debt-aging-report"] summary')?.textContent).toContain("(121)");
      const prev = [...pages().querySelectorAll("button")].find(button => button.textContent?.trim() === previous)!;
      expect(prev.disabled).toBe(true);
      await click(next);
      expect(container.querySelectorAll("article")).toHaveLength(50);
      expect(container.querySelector('[data-testid="debt-statement-synthetic-page-050"]')).toBeTruthy();
      expect(container.querySelector('[data-testid="debt-statement-synthetic-page-000"]')).toBeNull();
      expect(state.queryCalls.filter(call => call.path === "debts.searchPage").at(-1)?.input).toMatchObject({ page: 2, pageSize: 50 });
      expect(container.querySelector('[data-testid="debt-aging-report"] summary')?.textContent).toContain("(121)");
      const search = container.querySelector<HTMLInputElement>(".tp-debt-search input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "٠٧٧٠٠٠٠٠١٢٠");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(state.queryCalls.filter(call => call.path === "debts.searchPage").at(-1)?.input).toMatchObject({ page: 1, search: "٠٧٧٠٠٠٠٠١٢٠" });
      expect(container.querySelectorAll("article")).toHaveLength(1);
      expect(container.querySelector('[data-testid="debt-statement-synthetic-page-120"]')).toBeTruthy();
      expect(container.querySelector('[data-testid="debt-aging-report"] summary')?.textContent).toContain("(1)");
      expect([...pages().querySelectorAll("button")].every(button => button.disabled)).toBe(true);
      expect(mutationsMade()).toBe(0);
    } finally { debts.splice(0, debts.length, ...originals); }
  });
  it("opening new registration never records cash or collection and keeps its own confirmation", async () => {
    await render(Debts);
    await click("Register new debt");
    expect(document.body.textContent).toContain("Registering debt does not move the cash register");
    expect(document.body.textContent).toContain("Register debt owed to us");
    expect(mutationsMade()).toBe(0);
    expect(/[\u0600-\u06ff]/.test(document.body.textContent || "")).toBe(false);
  });
  it("uses English for the cumulative-account dialog while keeping its immutable currency and ID", async () => {
    await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(DebtAccountAdditionDialog, {
      open: true,
      onOpenChange: vi.fn(),
      initialAccount: { ...debts[1], status: "paid" },
    }))));
    expect(document.body.textContent).toContain("Add debt to an existing account");
    expect(document.body.textContent).toContain("75.00 USD");
    expect(document.body.textContent).toContain("test-usd");
    expect(document.body.textContent).toContain("not a cash payment");
    expect(document.body.textContent).toContain("reactivates this account");
    expect(/[\u0600-\u06ff]/.test(document.body.textContent || "")).toBe(false);
    expect(mutationsMade()).toBe(0);
  });
  it("shows read-only English installment entrypoints and the authoritative next date", async () => {
    state.manage = false;
    await render(Installments);
    expect(container.querySelector("h1")?.textContent).toBe("Installments");
    expect(container.textContent).toContain("View only");
    expect(container.textContent).toContain("2026-12-21");
    expect(container.textContent).not.toContain("Record payment");
    expect(/[\u0600-\u06ff]/.test(container.textContent || "")).toBe(false);
    await click("Details");
    expect(document.body.textContent).toContain("Payment history");
    await click("Open contract statement");
    expect(document.querySelector('[data-testid="test-statement"]')?.textContent).toBe("installment:test-contract");
    expect(mutationsMade()).toBe(0);
  });
  it("retains IQD ceiling rounding in the real contract form and does not collect upon opening", async () => {
    await render(Installments); await click("New contract");
    const set = (label: string, value: string) => {
      const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      expect(input).toBeTruthy();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => { set("Total amount", "100001"); set("Number of months", "3"); });
    expect(document.body.textContent).toContain("33,334 IQD");
    expect(document.body.textContent).toContain("later payments are separate actions");
    expect(mutationsMade()).toBe(0);
    expect(/[\u0600-\u06ff]/.test(document.body.textContent || "")).toBe(false);
  });
  it("does not translate an account-load error into an empty registry", async () => {
    state.listError = true;
    await render(Debts);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("The list could not load. The summary above is independent of search results.");
    expect(container.querySelector('[data-testid="debts-summary"]')?.textContent).toContain("80,000 IQD");
    expect(container.textContent).not.toContain("No debt accounts");
    expect(mutationsMade()).toBe(0);
  });
  it("provides recoverable contract-details errors without false totals", async () => {
    state.detailsError = true;
    await render(Installments); await click("Details");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Contract details could not load");
    expect(mutationsMade()).toBe(0);
  });
  it("keeps the existing installment rounding expression and financial payloads", () => {
    const source = readFileSync(path.resolve(process.cwd(), "client/src/pages/Installments.tsx"), "utf8");
    expect(source).toContain('const unit = formData.currency === "USD" ? 100 : 1;');
    expect(source).toContain("Math.ceil((Math.round(total * unit) - Math.round(down * unit)) / months) / unit");
    expect(source).toContain("installmentId: selectedInstallmentId");
    expect(source).toContain("downPayment,");
    expect(source).toContain('item.status === "active" || item.status === "overdue"');
    const sf = ts.createSourceFile("Installments.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const payloads: string[][] = [];
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && n.expression.getText(sf).endsWith(".mutate") && ts.isObjectLiteralExpression(n.arguments[0])) {
        payloads.push(n.arguments[0].properties.map(p => p.name?.getText(sf) || ""));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(sf.getFullText()).toContain("...(detailsData?.customerProfileId ? { customerProfileId: detailsData.customerProfileId } : {})");
    expect(payloads).toContainEqual(["customerProfileId", "customerName", "customerPhone", "itemDescription", "currency", "totalPrice", "downPayment", "numberOfMonths", "startDate", "notes"]);
    // Payment fields now reach mutate through a spread plus requestId; verify
    // the submitted values below instead of depending on that object layout.
  });
  it.each([undefined, "test-customer-profile"])("preserves the exact payment payload and replay key with customer profile %s", async (customerProfileId) => {
    state.customerProfileId = customerProfileId;
    await render(Installments);
    await click("Record payment");
    expect(mutationsMade()).toBe(0);
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    const set = (label: string, value: string) => {
      const input = dialog().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      expect(input).toBeTruthy();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = async () => {
      const button = [...dialog().querySelectorAll("button")].find(el => el.textContent?.trim() === "Record payment")!;
      expect(button).toBeTruthy();
      expect(button.disabled).toBe(false);
      await act(async () => button.click());
    };
    expect(dialog().querySelector<HTMLInputElement>('input[aria-label="Amount"]')?.value).toBe("25.01");
    await act(async () => { set("Payment date", "2026-12-18"); set("Notes", "Synthetic payment only"); });
    await submit();
    const mutation = state.mutations["installments.addPayment"];
    expect(mutation).toHaveBeenCalledTimes(1);
    const payment = mutation.mock.calls[0][0];
    expect(payment).toEqual({
      installmentId: "test-contract",
      ...(customerProfileId ? { customerProfileId } : {}),
      amount: 25.01,
      paymentDate: "2026-12-18",
      paymentMethod: "cash",
      notes: "Synthetic payment only",
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    });
    await act(async () => state.mutationOptions["installments.addPayment"].onError!(new Error("Synthetic ambiguous payment failure")));
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Synthetic ambiguous payment failure");
    await submit();
    expect(mutation).toHaveBeenCalledTimes(2);
    expect(mutation.mock.calls[1]).toEqual([payment]);
    await act(async () => set("Amount", "25.00"));
    await submit();
    expect(mutation).toHaveBeenCalledTimes(3);
    const changedPayment = mutation.mock.calls[2][0];
    expect(changedPayment).toEqual({ ...payment, amount: 25, requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i) });
    expect(changedPayment.requestId).not.toBe(payment.requestId);
    expect(mutationsMade()).toBe(3);
  });
});
