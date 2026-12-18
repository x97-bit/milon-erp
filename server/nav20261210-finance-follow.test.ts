/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

const state = vi.hoisted(() => ({ props: null as any, mutate: vi.fn(), queries: [] as any[] }));
const debt = { id: "synthetic-debt-a", customerName: "Synthetic A", direction: "receivable", totalAmount: "100", remainingAmount: "100", paidAmount: "0", currency: "IQD", status: "active", createdAt: "2026-12-01" };
const contract = { id: "synthetic-contract-a", customerName: "Synthetic A", itemDescription: "Synthetic item", totalPrice: "100", downPayment: "0", remainingAmount: "100", paidAmount: "0", monthlyPayment: "10", numberOfMonths: 10, paidMonths: 0, currency: "IQD", status: "active", startDate: "2026-12-01" };
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, prop) {
    const key = String(prop);
    if (key === "useQuery") return (input: unknown, options: any) => {
      state.queries.push({ path, input, options });
      const data = path === "debts.searchPage" ? debtSearchFixturePage1218([debt, { ...debt, id: "synthetic-debt-b", customerName: "Synthetic B", createdAt: "2026-11-30" }], input)
        : path === "installments.list" ? { items: [contract, { ...contract, id: "synthetic-contract-b", customerName: "Synthetic B" }] }
        : path === "installments.getById" ? { installment: contract, payments: [] } : undefined;
      return { data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
    };
    if (key === "useMutation") return () => ({ mutate: state.mutate, isPending: false });
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return vi.fn();
    return node(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, canManage: () => false }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
// This adapter deliberately delays Radix's after-close callback. Actual native
// Escape/focus/handoff is exercised separately by the compiled Chromium runner.
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: (props: any) => {
  state.props = props;
  return createElement("div", { role: "dialog", "data-record": props.recordId, "data-open": String(props.open) });
} }));
import Debts from "@/pages/Debts";
import Installments from "@/pages/Installments";
let root: Root | undefined;
let container: HTMLDivElement;
let destination: HTMLButtonElement;
async function render(Component: React.ComponentType) {
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Component)));
  destination = document.createElement("button"); destination.textContent = "Destination focus"; document.body.appendChild(destination);
}
async function click(node: HTMLElement) { await act(async () => { node.focus(); node.click(); }); }
async function close() { const props = state.props; await act(async () => props.onOpenChange(false)); return props; }
beforeEach(() => { vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; state.props = null; state.queries = []; state.mutate.mockReset(); });
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; container?.remove(); destination?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

for (const [name, Component, prefix] of [["debt", Debts, "debt"], ["installment", Installments, "installment"]] as const) {
  describe(`FIN-07/08 ${name} statement delayed-close ownership`, () => {
    beforeEach(() => window.history.replaceState({}, "", `/${name === "debt" ? "debts" : "installments"}`));
    it("restores the exact opener only after its own close has completed", async () => {
      await render(Component);
      const opener = container.querySelector<HTMLButtonElement>(`[data-testid^="${prefix}-statement-"]`)!;
      await click(opener);
      const old = await close();
      expect(state.props.open).toBe(false);
      destination.focus();
      await act(async () => old.onAfterClose());
      expect(document.activeElement).toBe(opener);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(state.mutate).not.toHaveBeenCalled();
    });
    it("ignores an old after-close callback when another record now owns the statement", async () => {
      await render(Component);
      const openers = container.querySelectorAll<HTMLButtonElement>(`[data-testid^="${prefix}-statement-"]`);
      await click(openers[0]);
      const old = await close();
      await click(openers[1]);
      destination.focus();
      await act(async () => old.onAfterClose());
      expect(state.props.recordId).toContain("-b");
      expect(state.props.open).toBe(true);
      expect(container.querySelector('[role="dialog"]')?.getAttribute("data-record")).toContain("-b");
      expect(document.activeElement).toBe(destination);
      expect(state.mutate).not.toHaveBeenCalled();
    });
    it("does not focus the old page opener after native history has changed its URL", async () => {
      await render(Component);
      const opener = container.querySelector<HTMLButtonElement>(`[data-testid^="${prefix}-statement-"]`)!;
      await click(opener);
      const old = await close();
      window.history.replaceState({}, "", "/dashboard");
      destination.focus();
      const focus = vi.spyOn(opener, "focus");
      await act(async () => old.onAfterClose());
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(destination);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });
    it("does not attempt restoration to a disabled or hidden opener", async () => {
      await render(Component);
      const opener = container.querySelector<HTMLButtonElement>(`[data-testid^="${prefix}-statement-"]`)!;
      await click(opener);
      const old = await close();
      opener.disabled = true;
      destination.focus();
      const focus = vi.spyOn(opener, "focus");
      await act(async () => old.onAfterClose());
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(destination);
      opener.disabled = false;
      await click(opener);
      const second = await close();
      opener.closest("article")?.setAttribute("hidden", "");
      destination.focus(); focus.mockClear();
      await act(async () => second.onAfterClose());
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(destination);
      expect(state.mutate).not.toHaveBeenCalled();
    });
  });
}
