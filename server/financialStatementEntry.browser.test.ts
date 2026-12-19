/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeDebts } from "../shared/debtDirection";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

const state = vi.hoisted(() => ({ canManage: false, mutate: vi.fn() }));
const debts = [
  { id: "ours", customerName: "زبون لنا", direction: "receivable", totalAmount: "15000", paidAmount: "5000", remainingAmount: "10000", currency: "IQD", status: "active", createdAt: new Date("2026-10-22T05:00:00Z") },
  { id: "owed", customerName: "دائن علينا", direction: "payable", totalAmount: "100.50", paidAmount: "20.25", remainingAmount: "80.25", currency: "USD", status: "active", createdAt: new Date("2026-10-22T06:00:00Z") },
];
const installment = { id: "contract-1", customerName: "زبون أقساط", itemDescription: "هاتف", currency: "IQD", status: "active", totalPrice: "600000", downPayment: "100000", paidAmount: "200000", remainingAmount: "400000", monthlyPayment: "100000", numberOfMonths: 5, paidMonths: 1, startDate: "2026-10-01", nextPaymentDate: "2026-11-01" };
function query(path: string, input?: unknown) {
  const summary = summarizeDebts(debts);
  const data = path === "debts.searchPage" ? debtSearchFixturePage1218(debts, input) : path === "debts.stats" ? { ...summary, allRecords: 2 } : path === "debts.getPayments" ? [] : path === "installments.list" ? { items: [installment], total: 1 } : path === "installments.getById" ? { installment, payments: [] } : path === "installments.stats" ? { totalContracts: 1, activeContracts: 1, completedContracts: 0, overdueContracts: 0, collectedByCurrency: { IQD: 200000, USD: 0 }, remainingByCurrency: { IQD: 400000, USD: 0 } } : undefined;
  return { data, isLoading: false, isFetching: false, error: null, refetch: vi.fn().mockResolvedValue({ data }) };
}
function node(path = ""): any { return new Proxy(() => undefined, { get(_, prop) {
  const key = String(prop);
  if (key === "useQuery") return (input: unknown) => query(path, input);
  if (key === "useMutation") return () => ({ mutate: state.mutate, isPending: false });
  if (key === "useUtils") return () => node("utils");
  if (key === "invalidate") return vi.fn();
  return node(path ? `${path}.${key}` : key);
} }); }
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: () => state.canManage, canView: () => true }) }));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: ({ kind, recordId, onOpenChange }: any) => createElement("div", { role: "dialog", "data-statement-kind": kind, "data-statement-id": recordId }, createElement("button", { onClick: () => onOpenChange(false) }, "إغلاق الكشف")) }));
import Debts from "@/pages/Debts";
import Installments from "@/pages/Installments";
let root: Root | undefined;
let container: HTMLDivElement;
async function render(Component: typeof Debts) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); await act(async () => root!.render(createElement(Component))); }
async function click(selector: string) { const element = document.querySelector<HTMLElement>(selector); expect(element).toBeTruthy(); await act(async () => element!.click()); }
beforeEach(() => { vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; state.canManage = false; state.mutate.mockReset(); });
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ""; root = undefined; vi.unstubAllGlobals(); });
describe("statement entry points do not require financial management", () => {
  it("opens the correct receivable and payable record for a view-only reader", async () => {
    await render(Debts);
    expect(document.querySelector('[data-testid="debt-statement-ours"]')?.textContent).toContain("كشف الدين");
    await click('[data-testid="debt-statement-owed"]');
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-kind")).toBe("debt");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-id")).toBe("owed");
    await click('[role="dialog"] button');
    await click('[data-testid="debt-statement-ours"]');
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-id")).toBe("ours");
    expect(state.mutate).not.toHaveBeenCalled();
  });
  it("opens the installment statement without registering any payment", async () => {
    await render(Installments);
    await click('[data-testid="installment-statement-contract-1"]');
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-kind")).toBe("installment");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-id")).toBe("contract-1");
    expect(state.mutate).not.toHaveBeenCalled();
  });
  it("can open the statement from details while closing the old dialog", async () => {
    await render(Installments);
    const details = Array.from(document.querySelectorAll("button")).find(button => button.textContent?.trim() === "التفاصيل");
    await act(async () => details!.click());
    const openStatement = Array.from(document.querySelectorAll("button")).find(button => button.textContent?.includes("سحب كشف حساب العقد"));
    expect(openStatement).toBeTruthy();
    await act(async () => openStatement!.click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"]')?.getAttribute("data-statement-id")).toBe("contract-1");
    expect(state.mutate).not.toHaveBeenCalled();
  });
});
