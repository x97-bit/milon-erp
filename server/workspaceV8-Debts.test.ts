/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

const state = vi.hoisted(() => ({
  requests: {} as Record<string, ReturnType<typeof vi.fn>>,
  success: vi.fn(),
  error: vi.fn(),
  invalidate: vi.fn(),
  statsError: false,
  statsFetching: false,
}));
const rows = [
  { id: "fixture-receivable", customerName: "Synthetic customer", customerPhone: "07700000000", description: "Synthetic goods", direction: "receivable", currency: "IQD", totalAmount: "120000", paidAmount: "40000", remainingAmount: "80000", status: "active", createdAt: "2026-11-21T08:00:00Z", notes: "Saved note" },
  { id: "fixture-payable", customerName: "Synthetic creditor", customerPhone: null, description: "Synthetic goods", direction: "payable", currency: "USD", totalAmount: "100.25", paidAmount: "25.25", remainingAmount: "75.00", status: "active", createdAt: "2026-11-21T08:00:00Z", notes: null },
];
const stats = {
  allRecords: 2, netIQD: 80000, netUSD: -75,
  receivable: { remainingIQD: 80000, remainingUSD: 0, totalUSD: 0, count: 1, active: 1 },
  payable: { remainingIQD: 0, remainingUSD: 75, totalUSD: 100.25, count: 1, active: 1 },
};
function useMockMutation(path: string, callbacks: any = {}) {
  const [isPending, setPending] = useState(false);
  const request = (payload: unknown) => {
    setPending(true);
    return state.requests[path](payload).then(
      (result: unknown) => { setPending(false); callbacks.onSuccess?.(result); return result; },
      (cause: Error) => { setPending(false); callbacks.onError?.(cause); throw cause; },
    );
  };
  return { isPending, mutate: (payload: unknown) => { void request(payload).catch(() => undefined); }, mutateAsync: request };
}
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, property) {
    const key = String(property);
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return state.invalidate;
    if (key === "useQuery") return (input: unknown) => ({
      data: path === "debts.searchPage" ? debtSearchFixturePage1218(rows, input) : path === "debts.stats" ? stats : path === "debts.getById" ? rows[0] : path === "customerDirectory.workflowAvailability" ? { enabled: false, required: false } : [],
      isLoading: false, isFetching: path === "debts.stats" && state.statsFetching,
      isError: path === "debts.stats" && state.statsError,
      refetch: vi.fn().mockResolvedValue(undefined),
    });
    if (key === "useMutation") return (callbacks: any) => useMockMutation(path, callbacks);
    return node(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, canManage: () => true }) }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error, warning: vi.fn() } }));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
import Debts from "@/pages/Debts";
import { DebtAccountAdditionDialog } from "@/components/debts/DebtAccountAdditionDialog";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";

let root: Root;
let container: HTMLDivElement;
async function render(props: any = {}) {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(Debts, props))));
}
function button(label: string, scope: ParentNode = document.body): HTMLButtonElement {
  const target = [...scope.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(target, label).toBeTruthy();
  return target!;
}
async function click(label: string, scope: ParentNode = document.body) {
  await act(async () => button(label, scope).click());
}
async function input(id: string, value: string) {
  const element = document.getElementById(id) as HTMLInputElement;
  expect(element, id).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
function deferred(path: string) {
  let resolve!: (value: unknown) => void;
  let reject!: (cause: Error) => void;
  state.requests[path].mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
  return { resolve: (value: unknown) => resolve(value), reject: (cause: Error) => reject(cause) };
}
function dialog() { return document.querySelector('[role="dialog"]')!; }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.statsError = false; state.statsFetching = false;
  state.invalidate.mockResolvedValue(undefined);
  state.requests = Object.fromEntries(["debts.create", "debts.update", "debts.recordPayment", "debts.addTransaction"].map(path => [path, vi.fn().mockResolvedValue({ direction: "receivable" })]));
  window.localStorage.clear(); window.localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); document.body.innerHTML = ""; window.localStorage.clear(); vi.unstubAllGlobals();
});

describe("Workspace v8 Debts scoped presentation and await contracts", () => {
  it("opens an exact debt's original payment action and signals only confirmed settlement", async () => {
    const onSettled = vi.fn();
    await render({ targetId: rows[0].id, startPayment: true, onSettled });
    expect(document.getElementById("debt-payment-amount")).not.toBeNull();
    await input("debt-payment-amount", "1000");
    const request = deferred("debts.recordPayment");
    await submit();
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => request.resolve({ direction: "receivable" }));
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("keeps the registration draft on rejection, prevents repeat submission, and closes only after success with the original payload", async () => {
    const pending = deferred("debts.create");
    await render(); await click("Register new debt");
    await input("debt-party-name", "Draft party"); await input("debt-total-amount", "25.50");
    await input("debt-description", "Draft goods"); await input("debt-notes", "Draft notes");
    await act(async () => {
      const form = document.querySelector("form")!;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(state.requests["debts.create"]).toHaveBeenCalledOnce();
    const payload = { direction: "receivable", customerName: "Draft party", customerPhone: undefined, description: "Draft goods", currency: "IQD", totalAmount: 25.5, notes: "Draft notes" };
    expect(state.requests["debts.create"].mock.calls[0][0]).toEqual(payload);
    expect(dialog()).toBeTruthy(); expect(state.success).not.toHaveBeenCalled();
    expect(button("Registering…").disabled).toBe(true);
    expect(button("Cancel", dialog()).disabled).toBe(true);
    expect(document.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    expect((document.getElementById("debt-party-name") as HTMLInputElement).matches(":disabled")).toBe(true);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()).toBeTruthy();
    await act(async () => pending.reject(Object.assign(new Error("Synthetic rejection"), { data: { code: "BAD_REQUEST" } })));
    expect(document.getElementById("debt-form-error")?.textContent).toBe("The request was rejected. Review the entered data and permissions before submitting a new request.");
    expect((document.getElementById("debt-party-name") as HTMLInputElement).value).toBe("Draft party");
    expect((document.getElementById("debt-total-amount") as HTMLInputElement).value).toBe("25.50");
    expect(state.success).not.toHaveBeenCalled();
    await submit();
    expect(state.requests["debts.create"].mock.calls[1][0]).toEqual(payload);
    expect(state.success).toHaveBeenCalledOnce(); expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("preserves selected debt and complete payment payload after rejection and awaits a confirmed result", async () => {
    const pending = deferred("debts.recordPayment");
    await render(); await click("Collect");
    await input("debt-payment-amount", "100.25"); await input("debt-payment-date", "2026-11-20"); await input("debt-payment-notes", "Payment draft");
    await submit(); await submit();
    expect(state.requests["debts.recordPayment"]).toHaveBeenCalledOnce();
    const requestId = state.requests["debts.recordPayment"].mock.calls[0][0].requestId;
    expect(requestId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);
    const payload = { requestId, debtId: "fixture-receivable", amount: 100.25, paymentDate: "2026-11-20", paymentMethod: "cash", notes: "Payment draft" };
    expect(state.requests["debts.recordPayment"].mock.calls[0][0]).toEqual(payload);
    expect(button("Recording collection…").disabled).toBe(true);
    expect(button("Cancel", dialog()).disabled).toBe(true); expect(state.success).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="debt-payment-context"]')?.textContent).toContain("Synthetic customer");
    await act(async () => pending.reject(Object.assign(new Error("Synthetic payment rejection"), { data: { code: "BAD_REQUEST" } })));
    expect(document.getElementById("debt-payment-error")?.textContent).toBe("The request was rejected. Review the entered data and permissions before submitting a new request.");
    expect((document.getElementById("debt-payment-notes") as HTMLInputElement).value).toBe("Payment draft");
    expect(state.success).not.toHaveBeenCalled();
    await submit(); expect(state.requests["debts.recordPayment"].mock.calls[1][0]).toEqual(payload);
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(state.success).toHaveBeenCalledOnce();
  });

  it("keeps direction and currency immutable in edit and sends metadata-only edits without an amount correction", async () => {
    state.requests["debts.update"].mockRejectedValueOnce(new Error("Synthetic edit rejection"));
    await render();
    const row = container.querySelector('article')!; await click("Edit", row);
    await input("debt-description", "Edited description"); await submit();
    expect(state.requests["debts.update"].mock.calls[0][0]).toEqual({ id: "fixture-receivable", customerName: "Synthetic customer", customerPhone: "07700000000", description: "Edited description", notes: "Saved note" });
    expect((document.getElementById("debt-total-amount") as HTMLInputElement).disabled).toBe(false);
    expect(document.querySelector('[data-testid="debt-amount-correction"]')).toBeNull();
    expect((document.getElementById("debt-currency") as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('[data-testid="debt-direction-choice"]')?.getAttribute("disabled")).not.toBeNull();
    expect((document.getElementById("debt-description") as HTMLInputElement).value).toBe("Edited description");
    expect(state.success).not.toHaveBeenCalled();
  });
  it("lets a saved debt total be corrected with a mandatory reason, exact expected balances and a stable retry key", async () => {
    state.requests["debts.update"].mockRejectedValueOnce(new Error("Synthetic correction rejection"));
    await render();
    const row = container.querySelector('article')!; await click("Edit", row);
    await input("debt-total-amount", "150000.5");
    expect(document.querySelector('[data-testid="debt-amount-correction"]')).toBeTruthy();
    await submit();
    expect(state.requests["debts.update"]).not.toHaveBeenCalled();
    expect(document.getElementById("debt-form-error")?.textContent).toContain("Enter the reason");
    await input("debt-amount-reason", "Entered by mistake");
    await submit();
    expect(state.requests["debts.update"]).toHaveBeenCalledOnce();
    const first = state.requests["debts.update"].mock.calls[0][0];
    expect(first).toEqual({
      id: "fixture-receivable", customerName: "Synthetic customer", customerPhone: "07700000000", description: "Synthetic goods", notes: "Saved note",
      amountCorrection: { totalAmount: 150000.5, expectedTotalAmount: 120000, expectedPaidAmount: 40000, reason: "Entered by mistake", requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) },
    });
    await act(async () => undefined);
    expect(document.getElementById("debt-form-error")?.textContent).toBe("Synthetic correction rejection");
    expect((document.getElementById("debt-total-amount") as HTMLInputElement).value).toBe("150000.5");
    await submit();
    expect(state.requests["debts.update"].mock.calls[1][0].amountCorrection.requestId).toBe(first.amountCorrection.requestId);
    await act(async () => undefined);
    expect(state.success).toHaveBeenCalledOnce();
  });
  it("uses a new correction key when the corrected payload changes and rejects totals below the settled amount or malformed values", async () => {
    state.requests["debts.update"].mockRejectedValueOnce(new Error("Synthetic correction rejection"));
    await render();
    const row = container.querySelector('article')!; await click("Edit", row);
    await input("debt-total-amount", "39999.99"); await input("debt-amount-reason", "Too low"); await submit();
    expect(state.requests["debts.update"]).not.toHaveBeenCalled();
    expect(document.getElementById("debt-form-error")?.textContent).toContain("lower than what has already been settled");
    for (const bad of ["1e6", "-5", "12.345", "1,000", "0", "abc"]) {
      await input("debt-total-amount", bad); await submit();
      expect(state.requests["debts.update"], bad).not.toHaveBeenCalled();
    }
    await input("debt-total-amount", "100000"); await submit();
    const first = state.requests["debts.update"].mock.calls[0][0].amountCorrection.requestId;
    await act(async () => undefined);
    await input("debt-total-amount", "100001"); await submit();
    expect(state.requests["debts.update"].mock.calls[1][0].amountCorrection).toMatchObject({ totalAmount: 100001, expectedTotalAmount: 120000, expectedPaidAmount: 40000 });
    expect(state.requests["debts.update"].mock.calls[1][0].amountCorrection.requestId).not.toBe(first);
  });
  it("supports arrow keys and one tab stop for direction while matching the creditor accessible name", async () => {
    await render(); await click("Register new debt");
    const first = document.querySelector<HTMLButtonElement>('[data-direction="receivable"]')!;
    const second = document.querySelector<HTMLButtonElement>('[data-direction="payable"]')!;
    await act(async () => { first.focus(); first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(second.getAttribute("aria-checked")).toBe("true"); expect(document.activeElement).toBe(second);
    expect(first.tabIndex).toBe(-1); expect(second.tabIndex).toBe(0);
    expect(document.getElementById("debt-party-name")?.getAttribute("aria-label")).toBe("Creditor name (who we owe)");
    expect(state.requests["debts.create"]).not.toHaveBeenCalled();
  });

  it("clears only search filters from visible results, preserving the independent direction filter", async () => {
    await render(); await click("Owed by us (1)");
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search the register"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "missing fixture");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("No accounts match your search");
    await click("Clear search filters");
    expect(search.value).toBe(""); expect(button("Owed by us (1)").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Synthetic creditor"); expect(container.textContent).not.toContain("Synthetic customer");
  });

  it("distinguishes a summary fetch error from confirmed balances and does not render cached figures as current", async () => {
    state.statsError = true; await render();
    expect(container.querySelector('[data-milon-page="Debts"]')).toBeTruthy();
    expect(container.textContent).toContain("All-account summary — unaffected by register filters");
    expect(container.textContent).toContain("The balance summary cannot be confirmed");
    expect(container.querySelector('[data-testid="debts-summary"]')).toBeNull();
    expect(container.querySelectorAll("article")).toHaveLength(2);
    expect(/[\u0600-\u06ff]/.test(container.textContent || "")).toBe(false);
  });

  it("retains the v7 existing-account request key, draft and awaited success after an addition rejection", async () => {
    const close = vi.fn();
    const pending = deferred("debts.addTransaction");
    await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(DebtAccountAdditionDialog, {
      open: true, onOpenChange: close, initialAccount: rows[0],
      initialMovement: { amount: "25.50", description: "Addition draft", notes: "Addition note" },
    }))));
    await submit(); await submit();
    expect(state.requests["debts.addTransaction"]).toHaveBeenCalledOnce();
    const payload = state.requests["debts.addTransaction"].mock.calls[0][0];
    expect(payload).toEqual({ debtId: "fixture-receivable", amount: 25.5, description: "Addition draft", transactionDate: expect.any(String), notes: "Addition note", requestId: expect.any(String) });
    expect(close).not.toHaveBeenCalled(); expect(state.success).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("Synthetic addition rejection")));
    expect(document.getElementById("debt-account-add-error")?.textContent).toBe("Synthetic addition rejection");
    expect(document.querySelector("form")?.getAttribute("aria-describedby")).toBe("debt-account-add-error");
    expect((document.getElementById("account-add-description") as HTMLInputElement).value).toBe("Addition draft");
    expect(close).not.toHaveBeenCalled();
    await submit(); expect(state.requests["debts.addTransaction"].mock.calls[1][0]).toEqual(payload);
    expect(close).toHaveBeenCalledWith(false); expect(state.success).toHaveBeenCalledOnce();
  });

  it("labels the summary as a last-known reading during refresh without removing filters or register", async () => {
    state.statsFetching = true; await render();
    expect(container.textContent).toContain("Updating summary — displayed figures are the last known reading.");
    expect(container.querySelector('[data-testid="debts-summary"]')?.textContent).toContain("80,000 IQD");
    expect(container.querySelector('input[aria-label="Search the register"]')).toBeTruthy();
    expect(container.querySelectorAll("article")).toHaveLength(2);
  });

  it("uses existing Arabic locale for the new scope and pending copy without a new language state", async () => {
    window.localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
    const pending = deferred("debts.create");
    await render();
    expect(container.querySelector('[data-milon-page="Debts"]')?.getAttribute("dir")).toBe("rtl");
    expect(container.textContent).toContain("ملخص جميع الحسابات — لا يتغير بفلاتر السجل");
    await click("إضافة دين جديد"); await input("debt-party-name", "زبون صناعي"); await input("debt-total-amount", "25");
    await submit(); expect(button("جارٍ التسجيل…").disabled).toBe(true);
    expect(document.body.textContent).toContain("جارٍ حفظ السجل؛ انتظر النتيجة قبل إغلاق النافذة.");
    await act(async () => pending.reject(Object.assign(new Error("رفض صناعي"), { data: { code: "BAD_REQUEST" } })));
    expect(document.getElementById("debt-form-error")?.textContent).toBe("رُفض الطلب. راجع البيانات والصلاحيات قبل إرسال طلب جديد.");
    expect(state.success).not.toHaveBeenCalled();
  });
});
