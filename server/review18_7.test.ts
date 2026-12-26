/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  purchase: { data: { items: [], pagination: { page: 1, limit: 50, totalPages: 1, total: 0, hasNext: false, hasPrev: false } }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  suppliers: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  payments: { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  grants: { data: {} as Record<string, boolean>, isLoading: false, isError: false, refetch: vi.fn() },
  mutate: vi.fn(), otherMutation: vi.fn(), error: vi.fn(), paymentOptions: {} as any,
}));
const otherMutation = () => ({ mutate: mocks.otherMutation, isPending: false });
function router(query: () => unknown) {
  return new Proxy({}, { get: (_target, key) => key === "list" ? { useQuery: query } : { useMutation: otherMutation } });
}
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({}),
  permissions: { get: { useQuery: () => mocks.grants } },
  supplierPurchases: router(() => mocks.purchase),
  suppliers: router(() => mocks.suppliers),
  supplierPayments: {
    list: { useQuery: () => mocks.payments },
    create: { useMutation: (options: any) => {
      mocks.paymentOptions = options;
      return { mutate: mocks.mutate, isPending: false };
    } },
  },
  maintenance: { technicians: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false }) } },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error } }));
// Replace only layout and the layout-dependent Select transport, not page business logic.
vi.mock("@/components/financial-forms/FinancialFormLayout", () => ({
  FinancialFormLayout: ({ header, children, summary, actions }: any) => createElement("div", null, header, children, summary, actions),
}));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<{ value?: string; onValueChange?: (value: string) => void }>({});
  return {
    Select: ({ value, onValueChange, children }: any) => createElement(Context.Provider, { value: { value, onValueChange } }, createElement("div", { "data-select-value": value }, children)),
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectTrigger: ({ children, ...props }: any) => createElement("button", { type: "button", id: props.id }, children),
    SelectValue: () => null,
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(Context);
      return createElement("button", { type: "button", role: "option", "data-value": value, "aria-selected": context.value === value, onClick: () => context.onValueChange?.(value) }, children);
    },
  };
});
import SupplierPurchases from "@/pages/SupplierPurchases";
let root: Root, host: HTMLDivElement;
const supplier = () => mocks.suppliers.data[0];
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const form = () => dialog().querySelector("form")!;
const amount = () => document.getElementById("supplier-payment-amount") as HTMLInputElement;
const submitButton = () => form().querySelector('button[type="submit"]') as HTMLButtonElement;
async function render() { await act(async () => root.render(createElement(SupplierPurchases))); }
async function open() {
  const button = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes("تسديد مورد"));
  expect(button).toBeTruthy();
  await act(async () => button!.click());
  expect(dialog()).toBeTruthy();
}
async function choose(id: string, value: string) {
  const group = document.getElementById(id)!.parentElement!;
  const option = group.querySelector(`button[role="option"][data-value="${value}"]`) as HTMLButtonElement;
  expect(option).toBeTruthy();
  await act(async () => option.click());
}
async function input(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}
async function selectSupplier() { await open(); await choose("supplier-payment-supplier", "synthetic-supplier"); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  HTMLElement.prototype.scrollIntoView ??= () => undefined;
  vi.clearAllMocks();
  sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-supplier-owner");
  sessionStorage.setItem("authRole", "store_admin");
  mocks.grants.data = { purchasesView: true, purchasesManage: true, suppliersView: true, suppliersManage: true };
  mocks.suppliers.data = [{ id: "synthetic-supplier", name: "مورد تجريبي", preferredCurrency: "USD", balanceUSD: "12.50", balanceIQD: 5000 }];
  for (const query of [mocks.purchase, mocks.suppliers, mocks.payments]) query.isLoading = query.isFetching = query.isError = false;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); document.body.innerHTML = ""; sessionStorage.clear(); localStorage.clear(); vi.unstubAllGlobals();
});

describe("review18 #7 supplier settlement currency", () => {
  it("shows both balances and sends chosen IQD even for a USD-preferred supplier without conversion or preference writes", async () => {
    await render(); await selectSupplier();
    expect(dialog().querySelector('[data-supplier-payment-balance="IQD"]')?.textContent).toContain("5,000 IQD");
    expect(dialog().querySelector('[data-supplier-payment-balance="USD"]')?.textContent).toContain("12.5 USD");
    await input("supplier-payment-amount", "12.5");
    await choose("supplier-payment-currency", "IQD");
    expect(amount().value).toBe(""); // Explicit reset, never convert a previous amount.
    expect(amount().step).toBe("1"); expect(amount().max).toBe("5000");
    expect(dialog().querySelector('label[for="supplier-payment-amount"]')?.textContent).toContain("IQD");
    await input("supplier-payment-amount", "4000"); expect(submitButton().disabled).toBe(false);
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i), supplierId: "synthetic-supplier", amountOriginal: 4000, paymentCurrency: "IQD", paymentDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), paymentMethod: "cash", reference: undefined, notes: "" });
    expect(supplier().preferredCurrency).toBe("USD"); expect(mocks.otherMutation).not.toHaveBeenCalled();
    await submit(); expect(mocks.mutate).toHaveBeenCalledOnce(); // Synchronous duplicate-submit guard.
  });

  it("sends chosen USD against its own balance for an IQD-preferred supplier and clears only confirmed success", async () => {
    supplier().preferredCurrency = "IQD";
    await render(); await selectSupplier(); expect(amount().step).toBe("1");
    await choose("supplier-payment-currency", "USD"); expect(amount().step).toBe("0.01"); expect(amount().max).toBe("12.5");
    await input("supplier-payment-amount", "12.5"); await submit();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ paymentCurrency: "USD", amountOriginal: 12.5 });
    expect(supplier().preferredCurrency).toBe("IQD"); expect(mocks.otherMutation).not.toHaveBeenCalled();
    await act(async () => mocks.paymentOptions.onSuccess({})); expect(document.getElementById("supplier-payment-amount")).toBeNull();
    expect(mocks.payments.refetch).toHaveBeenCalledOnce(); expect(mocks.suppliers.refetch).toHaveBeenCalledOnce();
  });

  it("enforces each currency's own balance and precision even when bypassing native form constraints", async () => {
    await render(); await selectSupplier();
    for (const value of ["13", "1.005", "0", "-1"]) {
      await input("supplier-payment-amount", value); expect(submitButton().disabled).toBe(true); await submit();
    }
    await choose("supplier-payment-currency", "IQD");
    for (const value of ["5001", "1.5"]) {
      await input("supplier-payment-amount", value); expect(submitButton().disabled).toBe(true); await submit();
    }
    expect(mocks.mutate).not.toHaveBeenCalled();
    supplier().balanceIQD = 0; await render(); await input("supplier-payment-amount", "1"); await submit();
    expect(submitButton().disabled).toBe(true); expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("retains transfer reference validation, current-query gates and permission checks", async () => {
    await render(); await selectSupplier(); await input("supplier-payment-amount", "1.15");
    await choose("supplier-payment-method", "bank_transfer"); await submit(); expect(mocks.mutate).not.toHaveBeenCalled();
    await input("supplier-payment-reference", "  REF-7  ");
    mocks.payments.isFetching = true; await render(); await submit(); expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.payments.isFetching = false; mocks.payments.isError = true; await render(); await submit(); expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.payments.isError = false; mocks.suppliers.isError = true; await render();
    expect(document.getElementById("supplier-payment-amount")).toBeNull(); expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.suppliers.isError = false; await render();
    sessionStorage.setItem("authRole", "user");
    mocks.grants.data = { ...mocks.grants.data, purchasesManage: false }; await render();
    expect(document.getElementById("supplier-payment-amount")).toBeNull(); expect(mocks.mutate).not.toHaveBeenCalled();
    mocks.grants.data = { ...mocks.grants.data, purchasesManage: true }; await render(); await submit();
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ paymentCurrency: "USD", amountOriginal: 1.15, paymentMethod: "bank_transfer", reference: "REF-7" });
  });

  it("keeps the operation key and exact draft after an unknown result, refresh, close and reopen without blindly resending", async () => {
    await render(); await selectSupplier(); await choose("supplier-payment-currency", "IQD");
    await input("supplier-payment-amount", "2000"); await input("supplier-payment-notes", "طلب محفوظ للمراجعة"); await submit();
    expect(mocks.paymentOptions.retry).toBe(false);
    await act(async () => mocks.paymentOptions.onError({ message: "Unknown transport outcome", data: { code: "INTERNAL_SERVER_ERROR" } }));
    const key = dialog().querySelector("[data-supplier-payment-operation-key]")?.textContent;
    expect(key).toMatch(/^[0-9a-f-]{36}$/); expect(amount().disabled).toBe(true); expect(submitButton().disabled).toBe(true);
    await submit(); expect(mocks.mutate).toHaveBeenCalledOnce();
    const refresh = Array.from(dialog().querySelectorAll("button")).find(button => button.textContent === "تحديث السجل والأرصدة")!;
    await act(async () => refresh.click()); expect(mocks.payments.refetch).toHaveBeenCalledOnce();
    const close = dialog().querySelector('button[aria-label="إغلاق نموذج الدفعة"]') as HTMLButtonElement;
    await act(async () => close.click()); await open();
    expect(dialog().querySelector("[data-supplier-payment-operation-key]")?.textContent).toBe(key);
    expect(amount().value).toBe("2000"); expect(dialog().textContent).toContain("IQD");
    expect((document.getElementById("supplier-payment-notes") as HTMLInputElement).value).toBe("طلب محفوظ للمراجعة");
    await submit(); expect(mocks.mutate).toHaveBeenCalledOnce();
  });

  it("allows correction after a definitive rejection without treating it as an unknown write", async () => {
    await render(); await selectSupplier(); await input("supplier-payment-amount", "2"); await submit();
    await act(async () => mocks.paymentOptions.onError({ message: "Rejected", data: { code: "BAD_REQUEST" } }));
    expect(dialog().querySelector("[data-supplier-payment-operation-key]")).toBeNull(); expect(amount().disabled).toBe(false);
    await input("supplier-payment-amount", "1"); await submit(); expect(mocks.mutate).toHaveBeenCalledTimes(2);
  });
});
