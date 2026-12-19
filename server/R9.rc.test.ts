/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suggestedInstallmentPayment } from "@shared/installmentPaymentSuggestion";

const contract = {
  id: "r9-synthetic-contract", customerName: "Synthetic customer", customerPhone: "",
  itemDescription: "Synthetic item", currency: "IQD", status: "active", totalPrice: "100000",
  downPayment: "0", paidAmount: "66668", remainingAmount: "33332", monthlyPayment: "33334",
  paidMonths: 2, numberOfMonths: 3, startDate: "2026-01-01", nextPaymentDate: "2026-03-01",
};
let current = { ...contract };
let manage = true;
let mutationError: string | undefined;
const payment = vi.fn();
function trpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return () => {
        const data = path === "installments.list" ? { items: [current] }
          : path === "installments.getById" ? { installment: current, payments: [] }
          : path === "customerDirectory.workflowAvailability" ? { enabled: false, required: false }
          : undefined;
        return { data, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() };
      };
      if (key === "useMutation") return (options: any) => ({ isPending: false, mutate: (payload: unknown) => {
        if (path === "installments.addPayment") {
          payment(payload);
          if (mutationError) options.onError?.(new Error(mutationError));
        }
      } });
      if (key === "useUtils") return () => trpcNode("utils");
      if (key === "invalidate") return vi.fn();
      return trpcNode(path ? `${path}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: trpcNode() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, canManage: () => manage }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, onCloseAutoFocus: _focus, ...props }: any) => createElement("section", props, children),
  DialogHeader: ({ children, ...props }: any) => createElement("header", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children }: any) => createElement("p", null, children),
  DialogFooter: ({ children, ...props }: any) => createElement("footer", props, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => createElement("div", null, children),
  SelectContent: ({ children }: any) => createElement("div", null, children),
  SelectItem: ({ children }: any) => createElement("div", null, children),
  SelectTrigger: ({ children }: any) => createElement("button", { type: "button" }, children),
  SelectValue: () => null,
}));
vi.mock("@/components/FinancialStatementDialog", () => ({ FinancialStatementDialog: () => null }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ PosCustomerPicker: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import Installments from "@/pages/Installments";

let root: Root | undefined;
let container: HTMLDivElement;
async function render(props: { targetId?: string; startPayment?: boolean } = {}) {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(Installments, props)));
}
function button(label: string, scope: ParentNode = container) {
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent === label);
  expect(found, `button: ${label}`).toBeTruthy();
  return found!;
}
async function click(node: HTMLButtonElement) { await act(async () => node.click()); }
function amountInput() {
  const node = container.querySelector<HTMLInputElement>("#installment-payment-amount");
  expect(node).not.toBeNull();
  return node!;
}
async function changeAmount(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amountInput(), value);
    amountInput().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function openPayment(entry: "list" | "target") {
  if (entry === "target") await render({ targetId: current.id, startPayment: true });
  else { await render(); await click(button("Record payment")); }
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  current = { ...contract };
  manage = true;
  mutationError = undefined;
  payment.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

describe("R9 currency-exact payment suggestions", () => {
  it.each([
    ["IQD", "33334.00", "33332.00", "33332"],
    ["IQD", "10000", "100000", "10000"],
    ["IQD", "1", "1", "1"],
    ["USD", "33.34", "33.32", "33.32"],
    ["USD", "10.00", "100.00", "10.00"],
    ["USD", "10.00", "0.01", "0.01"],
    ["USD", "0.29", "0.29", "0.29"],
    ["USD", "1234567.89", "1234567.88", "1234567.88"],
    ["USD", "999999999999.99", "999999999999.98", "999999999999.98"],
    ["USD", 33.34, 0.01, "0.01"],
    ["IQD", 10000, 9999, "9999"],
  ])("%s monthly %s / remaining %s => %s", (currency, monthlyPayment, remainingAmount, expected) => {
    expect(suggestedInstallmentPayment({ currency, monthlyPayment, remainingAmount })).toBe(expected);
  });
  it.each([
    ["IQD", "10000", "0"],
    ["USD", "10.00", "0.00"],
    ["USD", "0.00", "10.00"],
    ["USD", "10.00", "-1.00"],
    ["IQD", "10", "0.50"],
    ["USD", "10.001", "20.00"],
    ["USD", "10.00", "0.001"],
    ["USD", "10.00", undefined],
    ["IQD", null, "10000"],
    ["USD", "10.00", "malformed"],
    ["IQD", "10000", "33332 trailing junk"],
    ["USD", NaN, "10.00"],
    ["USD", Infinity, "10.00"],
    ["IQD", "9007199254740992", "9007199254740992"],
    ["EUR", "10.00", "20.00"],
  ])("leaves an invalid or settled %s amount blank (%s / %s)", (currency, monthlyPayment, remainingAmount) => {
    expect(suggestedInstallmentPayment({ currency, monthlyPayment, remainingAmount })).toBe("");
  });
});

describe("R9 real installment payment entry points", () => {
  for (const entry of ["list", "target"] as const) {
    it(`${entry}: suggests and submits only the final whole-IQD balance`, async () => {
      await openPayment(entry);
      expect(amountInput().value).toBe("33332");
      await click(button("Record payment", container.querySelector('[role="dialog"]')!));
      expect(payment).toHaveBeenCalledOnce();
      expect(payment).toHaveBeenCalledWith(expect.objectContaining({ installmentId: current.id, amount: 33332 }));
    });
    it(`${entry}: suggests and submits only the final USD cents`, async () => {
      current = { ...current, currency: "USD", totalPrice: "100.00", paidAmount: "66.68", monthlyPayment: "33.34", remainingAmount: "33.32" };
      await openPayment(entry);
      expect(Number(amountInput().value)).toBe(33.32);
      await click(button("Record payment", container.querySelector('[role="dialog"]')!));
      expect(payment).toHaveBeenCalledWith(expect.objectContaining({ installmentId: current.id, amount: 33.32 }));
    });
  }
  it("preserves an edited payment through refetch and server rejection", async () => {
    await openPayment("list");
    await changeAmount("10000");
    current = { ...current, remainingAmount: "30000" };
    await render();
    expect(amountInput().value).toBe("10000");
    mutationError = "Synthetic rejection";
    await click(button("Record payment", container.querySelector('[role="dialog"]')!));
    expect(amountInput().value).toBe("10000");
    expect(container.querySelector("#installment-payment-error")?.textContent).toBe("Synthetic rejection");
    expect(payment).toHaveBeenCalledWith(expect.objectContaining({ amount: 10000 }));
  });
  it("does not expose payment controls to a viewer", async () => {
    manage = false;
    await render({ targetId: current.id, startPayment: true });
    expect(container.querySelector("#installment-payment-amount")).toBeNull();
    expect(payment).not.toHaveBeenCalled();
  });
});
