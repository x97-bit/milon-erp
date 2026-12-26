/* @vitest-environment jsdom */
/**
 * RC2 finance lab: executable evidence for the 28-entry protected-call drift in
 * fixtures/rc2/calls.json, specifically Accounting (asOf and
 * navigation grants), Delivery (inactive/outgoing settlement), and Installments
 * (saved-profile workflow and replay-key payment). No AST freeze is duplicated.
 *
 * The pages, usePermissions and financial submit guards are REAL. Only UI
 * primitives, directory selection and the tRPC transport are synthetic. Every
 * mutation ends in an in-memory deferred promise; no API, DB or money is used.
 */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "@shared/businessDate";

const state = vi.hoisted(() => ({
  queries: {} as Record<string, any>,
  calls: [] as Array<{ path: string; input: any; options: any }>,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  work: {} as Record<string, { promise: Promise<any>; resolve: (value: any) => void; reject: (error: Error) => void }>,
  invalidations: vi.fn().mockResolvedValue(undefined),
  success: vi.fn(), error: vi.fn(), info: vi.fn(),
  picker: null as any,
}));

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function trpcNode(path = ""): any {
  return new Proxy(() => undefined, { get(_target, property) {
    const key = String(property);
    if (key === "useQuery") return (input: any, options?: any) => {
      state.calls.push({ path, input, options });
      // Like a query cache, retained data may still be present while disabled,
      // loading, fetching or in error. Real page guards must decide eligibility.
      return { isLoading: false, isFetching: false, isError: false, error: null,
        refetch: state.invalidations, ...state.queries[path] };
    };
    if (key === "useMutation") return (options: any = {}) => {
      const [isPending, setPending] = React.useState(false);
      const [error, setError] = React.useState<Error | null>(null);
      state.mutations[path] ||= vi.fn();
      const mutateAsync = async (input: any) => {
        state.mutations[path](input);
        setPending(true); setError(null);
        try {
          if (!state.work[path]) throw new Error(`Unexpected synthetic mutation: ${path}`);
          const result = await state.work[path].promise;
          await options.onSuccess?.(result, input);
          return result;
        } catch (failure) {
          setError(failure as Error); options.onError?.(failure); throw failure;
        } finally { setPending(false); }
      };
      return { isPending, isError: !!error, error, reset: () => setError(null),
        mutateAsync, mutate: (input: any) => { void mutateAsync(input).catch(() => {}); } };
    };
    if (key === "useUtils") return () => trpcNode("utils");
    if (key === "invalidate") return state.invalidations;
    return trpcNode(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: trpcNode() }));
// Deliberately do NOT mock usePermissions: revocation and scope use the actual hook.
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: "en", locale: "en", isRtl: false, text: (_ar: string, en: string) => en,
}) }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error, info: state.info } }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => createElement("select", { value,
    onChange: (event: any) => onValueChange(event.target.value) }, children),
  SelectTrigger: ({ children, ...props }: any) => createElement("optgroup", { ...props, label: "Current selection" }, children),
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, value }: any) => createElement("option", { value }, children),
  SelectValue: () => null,
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, showCloseButton: _close, onEscapeKeyDown: _escape,
    onPointerDownOutside: _outside, onCloseAutoFocus: _focus, ...props }: any) => createElement("section", props, children),
  DialogHeader: ({ children, ...props }: any) => createElement("header", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("footer", props, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => createElement("div", null, children),
  CounterPageHeader: ({ title, actions }: any) => createElement("header", null, title, actions),
  CounterPanel: ({ title, actions, children }: any) => createElement("section", null, title, actions, children),
  CounterToolbar: ({ children }: any) => createElement("div", null, children),
}));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ PosCustomerPicker: (props: any) => {
  state.picker = props;
  return createElement("button", { type: "button", disabled: props.disabled,
    onClick: () => props.onSelect({ id: "finance-profile-A", name: "Profile customer", phone: "07000000001" }) }, "Choose synthetic profile");
} }));

import Accounting from "@/pages/Accounting";
import Delivery from "@/pages/Delivery";
import Installments from "@/pages/Installments";
import { clearWorkspaceLeaveGuards } from "@/lib/navigationLeaveGuard";

const contract = {
  id: "finance-contract-A", customerName: "Synthetic customer A", customerPhone: "07000000000",
  itemDescription: "Synthetic phone", currency: "IQD", status: "active", totalPrice: "120000",
  paidAmount: "20000", remainingAmount: "100000", monthlyPayment: "10000", downPayment: "20000",
  paidMonths: 2, numberOfMonths: 10, startDate: "2026-12-01", nextPaymentDate: "2027-01-01",
};
let root: Root;
let container: HTMLDivElement;
async function render(Component: React.ComponentType<any>, props: any = {}) {
  await act(async () => root.render(createElement(Component, props)));
}
function findButton(label: string, scope: ParentNode = container) {
  return [...scope.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label);
}
function button(label: string, scope: ParentNode = container) {
  const found = findButton(label, scope); expect(found, `Button: ${label}`).toBeTruthy(); return found!;
}
const dialog = () => { const found = container.querySelector('[role="dialog"]'); expect(found).not.toBeNull(); return found!; };
async function click(node: HTMLButtonElement) { await act(async () => node.click()); }
async function input(id: string, value: string) {
  const node = container.querySelector<HTMLInputElement>(`#${id}`)!;
  expect(node, id).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function select(id: string, value: string) {
  const node = container.querySelector(`#${id}`)?.closest("select")!;
  expect(node, id).not.toBeNull();
  await act(async () => { node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); });
}
function grants(data: Record<string, boolean>, flags = {}) {
  state.queries["permissions.get"] = { data, ...flags };
}
const query = (path: string) => state.calls.filter(call => call.path === path).at(-1)!;
const mutation = (path: string) => state.mutations[path];
const noWrites = () => expect(Object.values(state.mutations).flatMap(spy => spy.mock.calls)).toEqual([]);
async function reject(path: string, message = "Synthetic rejection") {
  await act(async () => { state.work[path].reject(new Error(message)); });
}
async function accept(path: string, response: any = {}) {
  await act(async () => { state.work[path].resolve(response); });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  for (const record of [state.queries, state.mutations, state.work]) Object.keys(record).forEach(key => delete record[key]);
  state.calls = []; state.picker = null;
  sessionStorage.clear(); sessionStorage.setItem("authOpenId", "finance-employee"); sessionStorage.setItem("authRole", "user");
  window.history.replaceState({}, "", "/accounting?section=expenses");
  grants({ accountingView: true, accountingManage: true, installmentsView: true, installmentsManage: true, salesView: true });
  state.queries["accounting.expenses.list"] = { data: [] };
  state.queries["accounting.periods.list"] = { data: [] };
  state.queries["delivery.listCompanies"] = { data: [
    { id: "finance-receivable", name: "Inactive receivable", isActive: false, pendingBalanceDinar: 5000 },
    { id: "finance-payable", name: "Inactive payable", isActive: false, pendingBalanceDinar: -3000 },
  ] };
  state.queries["delivery.stats"] = { data: { totalPending: 5000, totalPayable: 3000, companiesCount: 2 } };
  state.queries["customerDirectory.workflowAvailability"] = { data: { enabled: false, required: false } };
  state.queries["installments.list"] = { data: { items: [contract] } };
  state.queries["installments.getById"] = { data: { installment: { ...contract }, payments: [], customerProfileId: "finance-profile-A" } };
  for (const path of ["accounting.expenses.create", "accounting.expenses.update", "delivery.recordSettlement", "installments.create", "installments.addPayment"]) state.work[path] = deferred();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  clearWorkspaceLeaveGuards(); sessionStorage.clear(); vi.unstubAllGlobals();
});

describe("RC2 financial submission — real page handlers, synthetic transport only", () => {
  describe("Accounting delta: explicit report date and expense authorization", () => {
    it("sends an explicit business-date asOf without borrowing the expense section range", async () => {
      window.history.replaceState({}, "", "/accounting?section=expenses&scope=previousMonth&from=2026-09-01&to=2026-09-30");
      await render(Accounting);
      expect(query("accounting.overview").input).toEqual({ period: "previousMonth", asOf: businessDate() });
      expect(query("accounting.overview").options.enabled).toBe(false);
      expect(query("accounting.expenses.list").input).toEqual({ startDate: "2026-09-01", endDate: "2026-09-30", limit: 100 });
      expect(query("accounting.expenses.list").options.enabled).toBe(true);
      noWrites();
    });

    it.each([
      ["missing view", { accountingManage: true }, {}],
      ["missing manage", { accountingView: true }, {}],
      ["pending verification", { accountingView: true, accountingManage: true }, { isLoading: true }],
      ["failed verification with cached grants", { accountingView: true, accountingManage: true }, { isError: true }],
      ["unrelated sales grants", { salesView: true, salesAdd: true }, {}],
    ])("refuses expense creation for %s", async (_name, permissions, flags) => {
      grants(permissions, flags); await render(Accounting);
      expect(findButton("Add expense")).toBeUndefined();
      expect(container.querySelector('[role="dialog"]')).toBeNull(); noWrites();
    });

    it("removes an open expense submit after revocation and preserves its draft without posting", async () => {
      await render(Accounting); await click(button("Add expense"));
      await input("expense-amount", "1750"); await input("expense-description", "Revoked synthetic draft");
      grants({ accountingView: true, accountingManage: false }); await render(Accounting);
      expect(container.querySelector('[role="dialog"]')).toBeNull(); noWrites();
      grants({ accountingView: true, accountingManage: true }); await render(Accounting);
      expect((container.querySelector("#expense-amount") as HTMLInputElement).value).toBe("1750");
      expect((container.querySelector("#expense-description") as HTMLInputElement).value).toBe("Revoked synthetic draft");
      noWrites();
    });

    it.each(["", "0", "-1"])("blocks invalid positive-amount submit %j at the handler, not just HTML validation", async value => {
      await render(Accounting); await click(button("Add expense")); await input("expense-amount", value);
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(container.querySelector("#expense-amount")?.getAttribute("aria-invalid")).toBe("true"); noWrites();
    });

    it("posts the exact IQD expense once, retains rejected terms, and clears only after confirmation", async () => {
      await render(Accounting); await click(button("Add expense"));
      await input("expense-amount", "1750"); await input("expense-description", "Synthetic rent");
      await input("expense-date", "2026-12-17"); await input("expense-notes", "No real posting");
      await select("expense-category", "rent"); await select("expense-payment-method", "transfer");
      const submit = () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await act(async () => { submit(); submit(); });
      const expected = { category: "rent", description: "Synthetic rent", amountDinar: 1750,
        expenseDate: "2026-12-17", paymentMethod: "transfer", notes: "No real posting" };
      expect(mutation("accounting.expenses.create").mock.calls).toEqual([[expected]]);
      expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
      expect(state.success).not.toHaveBeenCalled(); expect(state.invalidations).not.toHaveBeenCalled();
      await reject("accounting.expenses.create");
      expect(dialog().textContent).toContain("Synthetic rejection");
      expect((container.querySelector("#expense-amount") as HTMLInputElement).value).toBe("1750");
      state.work["accounting.expenses.create"] = deferred();
      await act(async () => { submit(); });
      expect(mutation("accounting.expenses.create").mock.calls).toEqual([[expected], [expected]]);
      await accept("accounting.expenses.create");
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(state.success).toHaveBeenCalledWith("Expense added successfully");
      expect(state.invalidations).toHaveBeenCalledTimes(2);
      await click(button("Add expense"));
      expect((container.querySelector("#expense-amount") as HTMLInputElement).value).toBe("");
    });
  });

  describe("Delivery delta: inactive company scope and explicit outgoing settlement", () => {
    it.each([["Pay company", "Record company payout", "finance-payable", "out"],
      ["Collect from company", "Record collection", "finance-receivable", undefined]] as const)(
      "keeps %s on its captured inactive company with the exact historical financial fields", async (open, confirm, companyId, direction) => {
        await render(Delivery); expect(query("delivery.listCompanies").input).toEqual({ includeInactive: true });
        await click(button(open)); await input("delivery-settlement-amount", "1000");
        await input("delivery-settlement-date", "2026-12-17"); await input("delivery-settlement-reference", "synthetic-ref");
        await input("delivery-settlement-notes", "synthetic-note");
        // A list refresh/reordering must not retarget the already selected ID.
        state.queries["delivery.listCompanies"].data = [...state.queries["delivery.listCompanies"].data].reverse();
        await render(Delivery); await click(button(confirm, dialog()));
        expect(mutation("delivery.recordSettlement").mock.calls).toEqual([[{ companyId, amountDinar: 1000,
          feeDinar: 0, feeReason: "",
          settlementDate: "2026-12-17", reference: "synthetic-ref", notes: "synthetic-note", ...(direction ? { direction } : {}) }]]);
        expect(state.success).not.toHaveBeenCalled();
        await reject("delivery.recordSettlement");
        expect(dialog().textContent).toContain("Synthetic rejection");
        expect((container.querySelector("#delivery-settlement-amount") as HTMLInputElement).value).toBe("1000");
        expect(state.invalidations).not.toHaveBeenCalled();
      });

    it.each(["revoked", "loading"] as const)("removes an open payout when the manage grant is %s, without a money call", async boundary => {
      await render(Delivery); await click(button("Pay company"));
      grants({ accountingView: true, accountingManage: boundary !== "revoked" }, { isLoading: boundary === "loading" });
      await render(Delivery);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(findButton("Pay company")).toBeUndefined(); noWrites();
    });

    it.each(["fetching", "failed", "removed", "signChanged", "balanceReduced"] as const)(
      "blocks an opened payout after selected-company evidence becomes %s", async boundary => {
        await render(Delivery); await click(button("Pay company"));
        const result = state.queries["delivery.listCompanies"];
        if (boundary === "fetching") result.isFetching = true;
        if (boundary === "failed") result.isError = true;
        if (boundary === "removed") result.data = result.data.filter((row: any) => row.id !== "finance-payable");
        if (boundary === "signChanged") result.data[1].pendingBalanceDinar = 4000;
        if (boundary === "balanceReduced") result.data[1].pendingBalanceDinar = -2000;
        await render(Delivery);
        expect(button("Record company payout", dialog()).disabled).toBe(true);
        await click(button("Record company payout", dialog())); noWrites();
      });

    it.each(["0", "-1", "0.5", "3001"])("rejects outgoing amount %s without truncating or exceeding the company credit", async value => {
      await render(Delivery); await click(button("Pay company")); await input("delivery-settlement-amount", value);
      expect(container.querySelector("#delivery-settlement-amount")?.getAttribute("aria-invalid")).toBe("true");
      await click(button("Record company payout", dialog())); noWrites();
    });
  });

  describe("Installments delta: profile/payment scope and retry keys", () => {
    it.each(["missing", "mismatched", "loading", "fetching", "failed"] as const)(
      "refuses payment with %s contract evidence even when the confirm button can be activated", async boundary => {
        await render(Installments); await click(button("Record payment"));
        const result = state.queries["installments.getById"];
        if (boundary === "missing") result.data = undefined;
        if (boundary === "mismatched") result.data = { installment: { ...contract, id: "other-contract" }, customerProfileId: "other-profile" };
        if (boundary === "loading") result.isLoading = true;
        if (boundary === "fetching") result.isFetching = true;
        if (boundary === "failed") result.isError = true;
        await render(Installments); await click(button("Record payment", dialog()));
        expect(query("installments.getById").input).toEqual({ id: contract.id });
        noWrites(); expect(state.success).not.toHaveBeenCalled();
      });

    it("revokes an in-progress payment dialog using the real hook and does not inherit unrelated accounting grants", async () => {
      await render(Installments); await click(button("Record payment")); await input("installment-payment-amount", "15000");
      grants({ installmentsView: true, accountingManage: true }); await render(Installments);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(findButton("Record payment")).toBeUndefined();
      expect(container.querySelector('[data-testid="installments-read-only"]')).not.toBeNull();
      expect(query("installments.list").options.enabled).toBe(true); noWrites();
    });

    it("disables contract reads when view scope is removed and never derives installment manage from sales grants", async () => {
      grants({ salesView: true, salesAdd: true, accountingManage: true }); await render(Installments);
      expect(query("installments.list").options.enabled).toBe(false);
      expect(query("installments.stats").options.enabled).toBe(false);
      expect(query("installments.getById").options.enabled).toBe(false);
      expect(findButton("Record payment")).toBeUndefined(); noWrites();
    });

    it("binds a profile to the exact contract, retries unchanged terms with one key, and separates changed terms and confirmed payments", async () => {
      await render(Installments); await click(button("Record payment"));
      await input("installment-payment-amount", "15000"); await input("installment-payment-date", "2026-12-17");
      await input("installment-payment-notes", "Profile-bound synthetic receipt"); await select("installment-payment-method", "transfer");
      await click(button("Record payment", dialog()));
      const first = mutation("installments.addPayment").mock.calls[0][0];
      expect(first).toEqual({ installmentId: contract.id, customerProfileId: "finance-profile-A", amount: 15000,
        paymentDate: "2026-12-17", paymentMethod: "transfer", notes: "Profile-bound synthetic receipt", requestId: expect.any(String) });
      expect(first.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      expect(state.success).not.toHaveBeenCalled();
      await reject("installments.addPayment");
      state.work["installments.addPayment"] = deferred(); await click(button("Record payment", dialog()));
      expect(mutation("installments.addPayment").mock.calls[1][0]).toEqual(first);
      await reject("installments.addPayment");
      await input("installment-payment-amount", "16000"); state.work["installments.addPayment"] = deferred();
      await click(button("Record payment", dialog()));
      const changed = mutation("installments.addPayment").mock.calls[2][0];
      expect(changed).toEqual({ ...first, amount: 16000, requestId: expect.any(String) });
      expect(changed.requestId).not.toBe(first.requestId);
      await reject("installments.addPayment");
      await input("installment-payment-amount", "15000"); state.work["installments.addPayment"] = deferred();
      await click(button("Record payment", dialog())); expect(mutation("installments.addPayment").mock.calls[3][0]).toEqual(first);
      await accept("installments.addPayment", { newStatus: "active" });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await click(button("Record payment"));
      await input("installment-payment-amount", "15000"); await input("installment-payment-date", "2026-12-17");
      await input("installment-payment-notes", "Profile-bound synthetic receipt"); await select("installment-payment-method", "transfer");
      state.work["installments.addPayment"] = deferred(); await click(button("Record payment", dialog()));
      expect(mutation("installments.addPayment").mock.calls[4][0].requestId).not.toBe(first.requestId);
      await reject("installments.addPayment");
    });

    it("does not attach a stale profile to legacy contract payments", async () => {
      state.queries["installments.getById"].data = { installment: contract, payments: [] };
      await render(Installments); await click(button("Record payment")); await click(button("Record payment", dialog()));
      const payload = mutation("installments.addPayment").mock.calls[0][0];
      expect(payload).toEqual({ installmentId: contract.id, amount: 10000, paymentDate: businessDate(),
        paymentMethod: "cash", notes: undefined, requestId: expect.any(String) });
      expect(Object.hasOwn(payload, "customerProfileId")).toBe(false);
      await reject("installments.addPayment");
    });

    it.each(["loading", "failed", "unavailable", "unselected"] as const)("does not create a contract when saved-profile workflow is %s", async boundary => {
      state.queries["customerDirectory.workflowAvailability"] = {
        data: { required: true, enabled: boundary !== "unavailable" },
        isLoading: boundary === "loading", isError: boundary === "failed",
      };
      await render(Installments); await click(button("New contract"));
      await input("installment-description", "Synthetic phone"); await input("installment-total", "120000");
      await input("installment-months", "10"); await click(button("Create contract", dialog()));
      expect(query("customerDirectory.workflowAvailability").input).toEqual({ scope: "installment" });
      expect(container.querySelector("#installment-create-error")?.textContent).toContain("Select a saved customer");
      noWrites();
    });

    it("creates only the selected saved-profile identity while preserving all original contract money and terms", async () => {
      state.queries["customerDirectory.workflowAvailability"] = { data: { required: true, enabled: true } };
      await render(Installments); await click(button("New contract"));
      expect(state.picker.scope).toBe("installment"); expect(state.picker.required).toBe(true);
      await click(button("Choose synthetic profile"));
      await input("installment-description", "Synthetic phone"); await input("installment-total", "120000");
      await input("installment-down", "20000"); await input("installment-months", "10");
      await input("installment-start", "2026-12-17"); await input("installment-create-notes", "Synthetic terms");
      await click(button("Create contract", dialog()));
      expect(mutation("installments.create").mock.calls).toEqual([[{ customerProfileId: "finance-profile-A",
        customerName: "Profile customer", customerPhone: "07000000001", itemDescription: "Synthetic phone", currency: "IQD",
        totalPrice: 120000, downPayment: 20000, numberOfMonths: 10, startDate: "2026-12-17", notes: "Synthetic terms" }]]);
      await reject("installments.create"); expect(container.querySelector("#installment-create-error")?.textContent).toBe("Synthetic rejection");
      expect((container.querySelector("#installment-total") as HTMLInputElement).value).toBe("120000");
      expect(state.success).not.toHaveBeenCalled();
    });
  });
});
