/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stock: [] as unknown[],
  loading: false,
  refreshing: false,
  error: false,
  accounts: [] as unknown[],
  retry: vi.fn(() => Promise.resolve()),
  navigate: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ isAdmin: true, canView: () => true, permissions: { salesAdd: true, cashRegisterOperate: true }, isLoading: false }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: state.loading, isFetching: state.refreshing || state.loading, isError: state.error, error: { message: "Failed to fetch" }, refetch: state.retry }) } },
    cashRegister: { salesGate: { useQuery: () => ({ data: { state: "open", openedBy: "Synthetic operator", openedAt: "2026-11-21T08:00:00Z" }, isLoading: false, isError: false, refetch: () => Promise.resolve() }) } },
    debts: { accountOptions: { useQuery: () => ({ data: state.accounts, isLoading: false, isFetching: false, isError: false }) } },
    delivery: {
      listCompanies: { useQuery: () => ({ data: [], refetch: () => Promise.resolve() }) },
      createCompany: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
  },
}));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, className }: any) => React.createElement("a", { href, className }, children),
  useLocation: () => ["/new-sale", state.navigate],
}));
// A DOM unit harness, not browser/focus-trap acceptance; Radix is not under test.
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _close, onOpenAutoFocus: _open, onCloseAutoFocus: _restore, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogClose: ({ children, ...props }: any) => React.createElement("button", { type: "button", ...props }, children),
}));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => null }));

import { SalesForm, type SaleSubmitResult } from "@/components/SalesForm";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import type { SalesFormData } from "@/types/sales";

const ITEM = { id: "SYNTHETIC-CHARGER", name: "Synthetic charger", productType: "accessory", imei: null, color: null, storage: null, quantity: 5, reservedQuantity: 1, salePriceDinar: 25000, purchasePriceDinar: 15000, totalCostDinar: 18000, barcode: "SYNTHETIC-6900001", model: null };
const PHONE = { ...ITEM, id: "SYNTHETIC-PHONE", name: "Synthetic phone", productType: "phone", quantity: 1, reservedQuantity: 0, imei: "000000000000001", barcode: null };
const ACCOUNT = { id: "SYNTHETIC-DEBT", customerName: "Synthetic customer", customerPhone: "07000000000", currency: "IQD", direction: "receivable", remainingAmount: "15000", status: "active" };
let root: Root | undefined;
let container: HTMLDivElement | undefined;
let submit: (data: SalesFormData, ids: string[]) => SaleSubmitResult | Promise<SaleSubmitResult>;
let locale: "ar" | "en" = "en";
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const rows = () => Array.from(document.querySelectorAll("tr[data-pos-line]"));
const button = (label: string, scope: ParentNode = document) => {
  const found = Array.from(scope.querySelectorAll("button")).find(node => node.textContent?.trim().startsWith(label));
  expect(found, label).toBeTruthy();
  return found as HTMLButtonElement;
};
const click = async (node: HTMLElement) => { await act(async () => node.click()); };
const key = async (node: EventTarget, value: string) => {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true });
  await act(async () => { node.dispatchEvent(event); });
  return event;
};
const type = async (selector: string, value: string) => {
  const node = q<HTMLInputElement | HTMLSelectElement>(selector)!;
  expect(node, selector).toBeTruthy();
  const prototype = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
};
const rerender = async () => {
  await act(async () => root?.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(SalesForm, { onSubmit: submit, isOpen: true, onClose: () => state.navigate("/dashboard") }))));
};
const render = async (handler: typeof submit, language: typeof locale = "en") => {
  submit = handler;
  locale = language;
  localStorage.setItem(WORKSPACE_LOCALE_KEY, locale);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await rerender();
};
const add = async () => { await type("#pos-q", ITEM.barcode); await key(q("#pos-q")!, "Enter"); };
const review = async () => {
  await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
  expect(q("[data-testid=pos-review-dialog]")).toBeTruthy();
  return q("[data-testid=pos-review-dialog]")!;
};
const draft = () => ({
  rows: rows().map(row => ({ id: row.getAttribute("data-pos-line"), text: row.textContent })),
  name: q<HTMLInputElement>("#pos-cust")?.value,
  net: q("[data-testid=pos-net]")?.textContent,
});
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.stock = [ITEM, PHONE]; state.loading = false; state.refreshing = false; state.error = false; state.accounts = [];
  state.retry.mockClear(); state.navigate.mockClear();
  sessionStorage.setItem("authDisplayName", "Synthetic operator");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  sessionStorage.clear(); localStorage.clear();
});

describe("Workspace v8 NewSale — presentation and protected sale flow", () => {
  it("distinguishes loading, failure, empty inventory and no match; retry only reads stock and retains picker search", async () => {
    state.loading = true; state.stock = [];
    const handler = vi.fn(() => false);
    await render(handler); await key(document.body, "F4");
    const picker = q("[data-testid=pos-product-picker]")!;
    await type("#pos-pick-q", "Synthetic");
    expect(picker.textContent).toContain("Loading available stock");
    expect(button("Add to invoice", picker).disabled).toBe(true);
    await key(q("#pos-pick-q")!, "Enter"); expect(rows()).toHaveLength(0);
    state.loading = false; state.error = true; await rerender();
    expect(picker.textContent).toContain("Connection lost");
    expect(picker.textContent).not.toContain("No matching items");
    await click(button("Retry", picker)); expect(state.retry).toHaveBeenCalledTimes(1);
    expect(q<HTMLInputElement>("#pos-pick-q")?.value).toBe("Synthetic");
    expect(handler).not.toHaveBeenCalled();
    state.error = false; await rerender(); expect(picker.textContent).toContain("Available stock is empty");
    state.stock = [ITEM]; await rerender(); await type("#pos-pick-q", "No-such-synthetic-item");
    expect(picker.textContent).toContain("No items match the search or selected type");
    expect(button("Add to invoice", picker).disabled).toBe(true);
  });

  it("preserves the parent draft while radio arrows remain native and search arrows identify results", async () => {
    const handler = vi.fn(() => false);
    await render(handler); await add(); await type("#pos-cust", "Synthetic draft");
    const before = draft(); await key(document.body, "F4");
    const picker = q("[data-testid=pos-product-picker]")!;
    const search = q<HTMLInputElement>("#pos-pick-q")!;
    expect(search.getAttribute("aria-controls")).toBe(picker.querySelector("table")?.id);
    const original = search.getAttribute("aria-activedescendant");
    const radio = picker.querySelector<HTMLInputElement>('input[type="radio"][value="all"]')!;
    const radioArrow = await key(radio, "ArrowDown");
    expect(radioArrow.defaultPrevented).toBe(false);
    expect(search.getAttribute("aria-activedescendant")).toBe(original);
    const resultArrow = await key(search, "ArrowDown");
    expect(resultArrow.defaultPrevented).toBe(true);
    const active = document.getElementById(search.getAttribute("aria-activedescendant")!);
    expect(active?.getAttribute("data-picker-row")).toBe(PHONE.id);
    expect(active?.getAttribute("aria-selected")).toBe("true");
    await click(button("Close", picker)); expect(draft()).toEqual(before);
    expect(handler).not.toHaveBeenCalled();
  });

  it("blocks additions from last-known stock while refreshing without dropping the cart", async () => {
    await render(() => false); await add(); const before = draft();
    await key(document.body, "F4"); state.refreshing = true; await rerender();
    const picker = q("[data-testid=pos-product-picker]")!;
    expect(picker.textContent).toContain("last known reading");
    expect(button("Add to invoice", picker).disabled).toBe(true);
    await key(q("#pos-pick-q")!, "Enter"); expect(draft()).toEqual(before);
    state.refreshing = false; await rerender(); expect(button("Add to invoice", picker).disabled).toBe(false);
  });

  it.each(["en", "ar"] as const)("links local field errors and labels unit price/line total in %s without submitting invalid input", async language => {
    const handler = vi.fn(() => false);
    await render(handler, language); await add();
    expect(q("[data-testid=pos-screen]")?.getAttribute("data-milon-page")).toBe("NewSale");
    await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
    const customer = q<HTMLInputElement>("#pos-cust")!;
    expect(customer.getAttribute("aria-invalid")).toBe("true");
    expect(customer.getAttribute("aria-describedby")).toBe("pos-error-customer");
    expect(q("#pos-error-customer")?.textContent).toContain(language === "ar" ? "اسم الزبون" : "customer’s name");
    expect(document.activeElement).toBe(customer);
    expect(rows()[0].querySelector(".price")?.textContent).toContain(language === "ar" ? "سعر الوحدة" : "Unit price");
    expect(rows()[0].querySelector(".total")?.textContent).toContain(language === "ar" ? "مجموع السطر" : "Line total");
    expect(rows()[0].querySelector(".price bdi")?.getAttribute("dir")).toBe("ltr");
    // Checkout moved from the old sidebar to one in-flow dock. Protect its
    // accessible reason/context and singleton action rather than an obsolete class.
    const dock = q('[data-testid="pos-checkout-dock"]')!;
    const pay = q<HTMLButtonElement>('[data-testid="pos-pay"]')!;
    const reason = q("#pos-checkout-reason")!;
    expect(document.querySelectorAll('[data-testid="pos-pay"]')).toHaveLength(1);
    expect(reason.parentElement).toBe(dock); expect(pay.parentElement).toBe(dock);
    expect(pay.getAttribute("aria-describedby")).toBe("pos-checkout-context pos-checkout-reason");
    expect(dock.contains(q("#pos-checkout-context"))).toBe(true);
    expect(reason.textContent).toContain(language === "ar" ? "الرفض يحفظ السلة" : "Rejection keeps your cart");
    expect(pay.getAttribute("aria-keyshortcuts")).toBe("F9");
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    expect(handler).not.toHaveBeenCalled(); expect(rows()).toHaveLength(1);
    await type("#pos-cust", "Synthetic valid name");
    expect(customer.hasAttribute("aria-describedby")).toBe(false); expect(q("#pos-error-customer")).toBeNull();
  });

  it("reviews selected debt identity and selection-time balance, awaits rejection and preserves exact sale payload/draft", async () => {
    state.accounts = [ACCOUNT];
    let reject!: (error: Error) => void;
    const handler = vi.fn(() => new Promise<SaleSubmitResult>((_resolve, fail) => { reject = fail; }));
    await render(handler); await add(); await type("#pos-cust", ACCOUNT.customerName); await type("#pos-phone", ACCOUNT.customerPhone);
    await type("#pos-stype", "credit"); await type("#existing-debt-account-select", ACCOUNT.id);
    const before = draft(); const dialog = await review();
    expect(handler).not.toHaveBeenCalled();
    const summary = q("[data-testid=pos-review-debt-account]")!;
    expect(summary.textContent).toContain(ACCOUNT.customerName); expect(summary.textContent).toContain(ACCOUNT.customerPhone);
    expect(summary.textContent).toContain("Balance at selection:"); expect(summary.textContent).toContain("15,000 IQD");
    expect(summary.textContent).toContain(ACCOUNT.id);
    const confirm = button("Confirm and save sale", dialog); await click(confirm);
    expect(handler).toHaveBeenCalledTimes(1); expect(confirm.disabled).toBe(true);
    expect(q("[data-testid=pos-success-dialog]")).toBeNull(); expect(draft()).toEqual(before);
    await click(confirm); await key(document.body, "F9"); expect(handler).toHaveBeenCalledTimes(1);
    const [data, ids] = handler.mock.calls[0] as unknown as [SalesFormData, string[]];
    expect(ids).toEqual([ITEM.id]);
    expect(data).toMatchObject({ customerName: ACCOUNT.customerName, customerPhone: ACCOUNT.customerPhone, sellerName: "Synthetic operator", priceDinar: 25000, priceUSD: 0, saleType: "credit", paymentMethod: "cash", existingDebtId: ACCOUNT.id });
    expect(data.items?.[0]).toMatchObject({ inventoryId: ITEM.id, quantity: 1, priceDinar: 25000 });
    expect(data).not.toHaveProperty("existingDebtSummary"); expect(data).not.toHaveProperty("remainingAmount");
    await act(async () => reject(Object.assign(new Error("Synthetic rejected response"), { data: { code: "CONFLICT" } })));
    expect(draft()).toEqual(before); expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    expect(dialog.textContent).toContain("your cart is preserved");
    expect(q("[data-testid=pos-review-dialog]")).toBe(dialog); expect(q("[data-testid=pos-pending-recovery]")).toBeNull();
    await click(button("Return to edit", dialog)); await type("#pos-cust", "Different synthetic customer");
    expect(q<HTMLSelectElement>("#existing-debt-account-select")?.value).toBe("");
    await review(); expect(q("[data-testid=pos-review-debt-account]")?.textContent).not.toContain(ACCOUNT.id);
  });

  it("keeps the success dialog and cart reset behind confirmed server response", async () => {
    let resolve!: (result: SaleSubmitResult) => void;
    const handler = vi.fn(() => new Promise<SaleSubmitResult>(done => { resolve = done; }));
    await render(handler); await add(); await type("#pos-cust", "Synthetic customer");
    const dialog = await review(); await click(button("Confirm and save sale", dialog));
    expect(rows()).toHaveLength(1); expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    await act(async () => resolve({ id: "SYNTHETIC-SALE", invoiceNumber: "SYNTHETIC-42", totalPriceDinar: 24900 }));
    expect(rows()).toHaveLength(0); expect(q("[data-testid=pos-success-dialog]")?.textContent).toContain("SYNTHETIC-42");
    expect(q("[data-testid=pos-success-dialog]")?.textContent).toContain("24,900 IQD");
  });
});
