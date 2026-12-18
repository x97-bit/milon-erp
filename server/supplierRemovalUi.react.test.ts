/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  search: "",
  items: [] as any[],
  query: vi.fn(),
  delete: vi.fn(),
  otherWrite: vi.fn(),
  refetchPurchases: vi.fn(),
  refetchSuppliers: vi.fn(),
  inventoryInvalidate: vi.fn(),
  trashInvalidate: vi.fn(),
  deleteOptions: {} as any,
}));
function query(data: any, refetch = vi.fn()) { return { data, refetch, isLoading: false, isFetching: false, isError: false }; }
function mutation() { return { mutate: state.otherWrite, mutateAsync: state.otherWrite, isPending: false }; }
function router(data: () => any, refetch?: () => any) { return new Proxy({}, {
  get: (_target, key) => key === "list" ? { useQuery: () => query(data(), refetch) } : { useMutation: mutation },
}); }
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ supplierPurchases: { invalidate: vi.fn() }, inventoryMovements: { invalidate: vi.fn() }, supplierPayments: { accountStatement: { invalidate: vi.fn() } }, accounting: { invalidate: vi.fn() }, reports: { invalidate: vi.fn() }, inventory: { invalidate: state.inventoryInvalidate }, trash: { invalidate: state.trashInvalidate } }),
  supplierPurchases: {
    list: { useQuery: (input: unknown) => {
      state.query(input);
      return query({ items: state.items, pagination: { page: 1, limit: 50, total: 100, totalPages: 2, hasNext: true, hasPrev: false } }, state.refetchPurchases);
    } },
    delete: { useMutation: (options: any) => { state.deleteOptions = options; return { mutate: state.delete, isPending: false }; } },
    create: { useMutation: mutation }, update: { useMutation: mutation }, sendToMaintenance: { useMutation: mutation },
  },
  suppliers: router(() => [{ id: "supplier-a", name: "Synthetic supplier", preferredCurrency: "IQD" }], state.refetchSuppliers),
  supplierPayments: router(() => []),
  maintenance: { technicians: { useQuery: () => query([]) } },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { purchasesView: true, purchasesManage: true, suppliersView: true, suppliersManage: true } }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, language: "en", locale: "en", isRtl: false }) }));
vi.mock("wouter", () => ({
  useSearch: () => state.search,
  Link: ({ href, children, ...props }: any) => createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Exercise page-owned handlers directly; the shared menu has separate coverage.
vi.mock("@/components/purchases/PurchaseRowActions", () => ({ PurchaseRowActions: ({ name, canManage, canDelete, isCustomerPurchase, onDelete }: any) =>
  canManage && canDelete && !isCustomerPurchase ? createElement("button", { type: "button", onClick: onDelete, "aria-label": `Delete ${name}` }, "Open deletion") : null,
}));
import SupplierPurchases from "@/pages/SupplierPurchases";

let root: Root;
let container: HTMLDivElement;
const fixture = {
  id: "purchase-a", name: "Synthetic cable", model: "Cable", productType: "accessory", supplierId: "supplier-a",
  status: "in_stock", quantity: 2, priceOriginal: "5000.00", purchaseCurrency: "IQD", purchaseDate: "2026-12-01",
  inventoryAvailability: { state: "available", recordedQuantity: 2, availableQuantity: 2, linkedInventoryCount: 1 },
};
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (name: string, scope: ParentNode = document) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent?.trim() === name)!;
const search = () => container.querySelector<HTMLInputElement>('input[aria-label="Search purchases"]')!;
async function render() { await act(async () => root.render(createElement(SupplierPurchases))); }
async function input(node: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function openDeletion() { await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="Delete ${fixture.name}"]`)!.click()); }
async function reason(value = "Incorrect duplicate") { await input(document.getElementById("supplier-purchase-delete-reason") as HTMLInputElement, value); }

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  state.search = ""; state.items = [{ ...fixture }]; state.deleteOptions = {};
  for (const mock of [state.query, state.delete, state.otherWrite, state.refetchPurchases, state.refetchSuppliers, state.inventoryInvalidate, state.trashInvalidate]) mock.mockReset();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("supplier purchase removal navigation", () => {
  it("initializes the existing search from the decoded exact reference without opening deletion", async () => {
    const id = "purchase /?&+# العربية";
    state.search = `purchaseId=${encodeURIComponent(id)}`;
    state.items = [{ ...fixture, id }, { ...fixture, id: "other", name: "Other item" }];
    await render();
    expect(search().value).toBe(id);
    expect(state.query).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: id, purchaseId: id });
    expect(container.textContent).toContain(fixture.name);
    expect(container.textContent).not.toContain("Other item");
    expect(dialog()).toBeNull(); expect(state.delete).not.toHaveBeenCalled();
  });
  it("clears the reference and resets the current page without reapplying the URL filter", async () => {
    state.search = "purchaseId=purchase-a";
    await render();
    const next = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).filter(node => node.className.includes("h-8 w-8"))[1];
    await act(async () => next.click());
    expect(state.query).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    await input(search(), "");
    await render();
    expect(search().value).toBe("");
    expect(state.query).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: undefined });
    expect(dialog()).toBeNull(); expect(state.delete).not.toHaveBeenCalled();
  });
  it("keeps the existing clear-filters action usable for an unmatched purchase reference", async () => {
    state.search = "purchaseId=unmatched-id";
    await render();
    await act(async () => button("Clear filters", container).click());
    await render();
    expect(search().value).toBe("");
    expect(state.query).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: undefined });
    expect(container.textContent).toContain(fixture.name);
    expect(state.delete).not.toHaveBeenCalled();
  });
  it("accepts a manually typed exact ID and tracks navigation to another reference", async () => {
    await render();
    await input(search(), "purchase-a");
    expect(container.textContent).toContain(fixture.name);
    state.items = [{ ...fixture, id: "purchase-b", name: "New purchase" }];
    state.search = "purchaseId=purchase-b";
    await render();
    expect(search().value).toBe("purchase-b");
    expect(state.query).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: "purchase-b", purchaseId: "purchase-b" });
    expect(container.textContent).toContain("New purchase");
    expect(state.delete).not.toHaveBeenCalled();
  });
  it.each(["", "purchaseId=", "purchaseId=%20%20", "unrelated=foo", "purchaseId=%E0%A4%A"])("handles empty or malformed query %s without throwing or deleting", async value => {
    state.search = value;
    await render();
    expect(search().value).toBe(new URLSearchParams(value).get("purchaseId")?.trim() || "");
    expect(dialog()).toBeNull(); expect(state.delete).not.toHaveBeenCalled();
  });
});

describe("server-confirmed supplier purchase deletion", () => {
  it("requires a trimmed reason, keeps the dialog while pending, guards double tap, and keeps server rejection inline", async () => {
    await render(); await openDeletion();
    expect(dialog()?.textContent).toContain(fixture.name);
    expect(dialog()?.textContent).toContain("Entire quantity: 2");
    expect(dialog()?.textContent).toContain("10,000 IQD");
    expect(dialog()?.textContent).toContain("Reverse a payment only if it is actually wrong");
    expect(dialog()?.textContent).toContain("This dialog does not reverse payments");
    expect(button("Delete", dialog()!).disabled).toBe(true);
    await reason("  ab  ");
    expect(button("Delete", dialog()!).disabled).toBe(true);
    await reason("  Incorrect duplicate  ");
    const confirm = button("Delete", dialog()!);
    await act(async () => { confirm.click(); confirm.click(); });
    expect(state.delete).toHaveBeenCalledTimes(1);
    expect(state.delete).toHaveBeenCalledWith({ id: fixture.id, expectedQuantity: 2, expectedUnitPrice: "5000.00", expectedCurrency: "IQD", expectedSupplierId: "supplier-a", reason: "Incorrect duplicate" });
    expect(dialog()).not.toBeNull(); expect(button("Deleting…", dialog()!).disabled).toBe(true);
    expect(button("Cancel", dialog()!).disabled).toBe(true);
    expect(state.inventoryInvalidate).not.toHaveBeenCalled(); expect(state.trashInvalidate).not.toHaveBeenCalled();
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(dialog()).not.toBeNull();
    await act(async () => state.deleteOptions.onError(new Error("Purchase has a receipt; review the recorded payment")));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("review the recorded payment");
    expect(button("Cancel", dialog()!).disabled).toBe(false);
    expect(button("Delete", dialog()!).disabled).toBe(false);
    expect(state.otherWrite).not.toHaveBeenCalled();
    await act(async () => button("Cancel", dialog()!).click());
    expect(dialog()).toBeNull(); expect(state.delete).toHaveBeenCalledTimes(1);
  });
  it("retains the reviewed snapshot and reason after rejection and retries only on another explicit confirmation", async () => {
    await render(); await openDeletion(); await reason();
    await act(async () => button("Delete", dialog()!).click());
    await act(async () => state.deleteOptions.onError(new Error("Receipt blocks removal")));
    expect((document.getElementById("supplier-purchase-delete-reason") as HTMLInputElement).value).toBe("Incorrect duplicate");
    expect(state.delete).toHaveBeenCalledTimes(1);
    await act(async () => button("Delete", dialog()!).click());
    expect(state.delete).toHaveBeenCalledTimes(2);
    expect(state.delete.mock.calls[0][0]).toEqual(state.delete.mock.calls[1][0]);
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    await act(async () => state.deleteOptions.onSuccess());
    expect(dialog()).toBeNull(); expect(state.otherWrite).not.toHaveBeenCalled();
  });
  it("checks the upper reason boundary independently of the valid snapshot", async () => {
    await render(); await openDeletion(); await reason("x".repeat(301));
    expect(button("Delete", dialog()!).disabled).toBe(true);
    expect(state.delete).not.toHaveBeenCalled();
    await reason("x".repeat(300));
    expect(button("Delete", dialog()!).disabled).toBe(false);
  });
  it.each(["IQD", "USD"])("deletes only after explicit confirmation and invalidates inventory and trash on %s acceptance", async currency => {
    state.items = [{ ...fixture, purchaseCurrency: currency, priceOriginal: "12.50" }];
    await render(); await openDeletion(); await reason();
    expect(dialog()?.textContent).toContain(`25 ${currency}`);
    await act(async () => button("Delete", dialog()!).click());
    expect(dialog()).not.toBeNull();
    await act(async () => state.deleteOptions.onSuccess());
    expect(dialog()).toBeNull();
    expect(state.refetchPurchases).toHaveBeenCalledTimes(1); expect(state.refetchSuppliers).toHaveBeenCalledTimes(1);
    expect(state.inventoryInvalidate).toHaveBeenCalledTimes(1); expect(state.trashInvalidate).toHaveBeenCalledTimes(1);
    expect(state.otherWrite).not.toHaveBeenCalled();
  });
  it("sends the same object API for a legacy row and does not silently replace the reviewed price", async () => {
    state.items = [{ ...fixture, priceOriginal: undefined, priceUSD: "8.25", purchaseCurrency: undefined }];
    await render(); await openDeletion(); await reason();
    state.items = [{ ...fixture, priceOriginal: "99.00" }];
    await render();
    expect(dialog()?.textContent).toContain("16.5 USD");
    await act(async () => button("Delete", dialog()!).click());
    expect(state.delete).toHaveBeenCalledWith(expect.objectContaining({ expectedUnitPrice: "8.25", expectedCurrency: "USD" }));
  });
  it("keeps invalid snapshots and overlong reasons from reaching the server", async () => {
    state.items = [{ ...fixture, priceOriginal: "not-a-price" }];
    await render(); await openDeletion(); await reason("x".repeat(301));
    expect(button("Delete", dialog()!).disabled).toBe(true);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Unable to verify purchase details");
    expect(state.delete).not.toHaveBeenCalled();
    expect(button("Cancel", dialog()!).disabled).toBe(false);
  });
});
