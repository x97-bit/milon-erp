/* @vitest-environment jsdom */
// Synthetic React DOM only: no browser, network, server caller, or database.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: { inventoryManage: true, purchasesManage: true } as Record<string, boolean>,
  // Deliberately models the real display hook: purchaseId is NOT projected.
  inventory: [] as any[],
  rawRows: [] as any[],
  queries: [] as any[],
  summary: { phones: 1, accessories: 0, spareParts: 0, totalItems: 1, totalCostDinar: 270000, purchaseValueDinar: 200000, totalSaleValueDinar: 320000 },
  getData: vi.fn(),
  send: vi.fn(),
  updateItem: vi.fn(),
  updateItemWithSync: vi.fn(),
  addItem: vi.fn(),
  addItems: vi.fn(),
  deleteItem: vi.fn(),
  invalidateMaintenance: vi.fn(),
  invalidateInventory: vi.fn(),
  invalidatePurchases: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions }) }));
vi.mock("@/hooks/useSuppliersStore", () => ({ useSuppliersStore: () => ({ suppliers: [] }) }));
vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: (options: unknown) => {
    state.queries.push(options);
    return {
      inventory: state.inventory, pagination: null,
      isLoading: false, isSummaryLoading: false, isRefreshing: false, hasQueryError: false,
      isCreating: false, isUpdating: false, retryQueries: vi.fn(),
      summary: state.summary,
      addItem: state.addItem, addItems: state.addItems, updateItem: state.updateItem,
      updateItemWithSync: state.updateItemWithSync, deleteItem: state.deleteItem,
    };
  },
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
    existingStock: { manualFlags: { useQuery: () => ({ data: {}, isFetching: false, isError: false }) } },
  useUtils: () => ({
    inventory: { invalidate: state.invalidateInventory, list: { getData: state.getData, invalidate: vi.fn() }, summary: { invalidate: vi.fn() } },
    supplierPurchases: { invalidate: state.invalidatePurchases },
    maintenance: { list: { invalidate: state.invalidateMaintenance } },
    inventoryMovements: { invalidate: vi.fn() }, lowStockAlerts: { invalidate: vi.fn() },
  }),
  supplierPurchases: { sendToMaintenance: { useMutation: () => ({ mutateAsync: state.send, isPending: false }) } },
  inventory: { stockCount: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
  lowStockAlerts: {
    count: { useQuery: () => ({ data: 0, isFetching: false, isError: false, refetch: vi.fn() }) },
    list: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
  },
} }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("wouter", () => ({ Link: ({ href, children }: any) => createElement("a", { href }, children) }));

import Inventory from "@/pages/Inventory";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Inventory)));
}
function menuButton() {
  return container!.querySelector<HTMLButtonElement>('button[aria-label="إجراءات هاتف اختبار"]')!;
}
async function openMenu() {
  await act(async () => menuButton().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
}
async function openSend() {
  await openMenu();
  const send = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((node) => node.textContent === "إرسال للصيانة");
  expect(send).toBeTruthy();
  await act(async () => send!.click());
}
function dialog() { return document.querySelector<HTMLElement>('[role="alertdialog"]'); }
function confirm() {
  const button = Array.from(dialog()!.querySelectorAll<HTMLButtonElement>("button")).find((node) => /إرسال للصيانة|جاري الإرسال/.test(node.textContent || ""));
  expect(button).toBeTruthy();
  return button!;
}
async function input(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement;
  expect(node).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function expectNoFallback() {
  for (const call of [state.updateItem, state.updateItemWithSync, state.addItem, state.addItems, state.deleteItem]) expect(call).not.toHaveBeenCalled();
}
function expectNoRefreshOrSuccess() {
  for (const call of [state.invalidateMaintenance, state.invalidateInventory, state.invalidatePurchases, state.success]) expect(call).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  state.permissions = { inventoryManage: true, purchasesManage: true };
  state.inventory = [{ id: "inventory-a", name: "هاتف اختبار", productType: "phone", status: "in_stock", imei: "same-imei", quantity: 1 }];
  state.rawRows = [{ ...state.inventory[0], storeId: "store-a", purchaseId: "purchase-real-a", itemStatus: "new" }];
  state.queries = [];
  state.getData.mockImplementation(() => ({ items: state.rawRows }));
  state.send.mockReset().mockResolvedValue({ maintenanceId: "maintenance-created-a" });
  for (const call of [state.invalidateMaintenance, state.invalidateInventory, state.invalidatePurchases]) call.mockReset().mockResolvedValue(undefined);
  // UTC previous day, but canonical Baghdad business day is November 16.
  vi.spyOn(Date, "now").mockReturnValue(new Date("2026-11-15T22:05:00Z").getTime());
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("inventory native maintenance send", () => {
  it("shows capitalized server valuation separately from original purchase and sale values", async () => {
    await render();
    const values = container!.querySelector(".inventory-focus-values")!;
    expect(values.textContent).toContain("قيمة المخزون الدفترية (تشمل الصيانة)");
    expect(values.textContent).toContain("270,000");
    expect(values.textContent).toContain("قيمة الشراء الأصلية بالدينار:");
    expect(values.textContent).toContain("200,000");
    expect(values.textContent).toContain("320,000");
    expect(state.send).not.toHaveBeenCalled();
  });

  it("uses the real cached row purchaseId, canonical Baghdad date, and trimmed safe notes; refreshes only after confirmed native success", async () => {
    const pending = deferred<{ maintenanceId: string }>();
    state.send.mockReturnValue(pending.promise);
    await render();
    await openSend();
    expect(state.getData).toHaveBeenCalledWith(state.queries.at(-1));
    await input("inventory-maintenance-description", "  فحص الشاشة  ");
    await input("inventory-maintenance-technician-note", "  فني اختبار  ");
    await act(async () => confirm().click());
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledWith({
      purchaseId: "purchase-real-a", maintenanceDate: "2026-11-16", description: "فحص الشاشة\nملاحظة الفني: فني اختبار",
    });
    expectNoRefreshOrSuccess();
    expectNoFallback();
    await act(async () => pending.resolve({ maintenanceId: "maintenance-created-a" }));
    expect(state.invalidateMaintenance).toHaveBeenCalledTimes(1);
    expect(state.invalidateInventory).toHaveBeenCalledTimes(1);
    expect(state.invalidatePurchases).toHaveBeenCalledTimes(1);
    expect(state.success).toHaveBeenCalledTimes(1);
    expect(state.success).toHaveBeenCalledWith("تم إرسال الجهاز للصيانة");
    expect(dialog()).toBeNull();
    expectNoFallback();
  });

  it("guards same-tick duplicate clicks, stays open, disables controls while pending, and omits empty description", async () => {
    const pending = deferred<{ maintenanceId: string }>();
    state.send.mockReturnValue(pending.promise);
    await render();
    await openSend();
    const button = confirm();
    await act(async () => { button.click(); button.click(); });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledWith({ purchaseId: "purchase-real-a", maintenanceDate: "2026-11-16", description: undefined });
    expect(dialog()).not.toBeNull();
    expect(confirm().disabled).toBe(true);
    expect(confirm().textContent).toContain("جاري الإرسال");
    expect(Array.from(dialog()!.querySelectorAll("input, button")).every((node) => (node as HTMLInputElement).disabled)).toBe(true);
    expectNoRefreshOrSuccess();
    await act(async () => pending.reject(new Error("تعذر الاتصال")));
    expect(confirm().disabled).toBe(false);
    expect(state.error).toHaveBeenCalledWith("تعذر الاتصال");
    expectNoFallback();
  });

  it.each([new Error("يوجد سجل صيانة نشط لهذا الجهاز بالفعل"), { unknown: "network" }])("never falls back or reports success on a rejected send (%j), and preserves input for correction", async (error) => {
    state.send.mockRejectedValue(error);
    await render();
    await openSend();
    await input("inventory-maintenance-description", "وصف محفوظ");
    await act(async () => confirm().click());
    expect(state.error).toHaveBeenCalledWith(error instanceof Error ? error.message : "تعذر إرسال الجهاز للصيانة");
    expect(dialog()).not.toBeNull();
    expect((document.getElementById("inventory-maintenance-description") as HTMLInputElement).value).toBe("وصف محفوظ");
    expectNoRefreshOrSuccess();
    expectNoFallback();
  });

  it("rejects an unlinked manual item with actionable purchase guidance and no send", async () => {
    state.rawRows[0].purchaseId = null;
    await render();
    await openSend();
    expect(state.error).toHaveBeenCalledWith(expect.stringMatching(/غير مرتبط بعملية شراء.*سجل المشتريات/));
    expect(dialog()).toBeNull();
    expect(state.send).not.toHaveBeenCalled();
    expectNoRefreshOrSuccess();
    expectNoFallback();
  });

  it("never links by IMEI or an unrelated cached purchase row", async () => {
    state.rawRows[0].id = "another-inventory-with-same-imei";
    await render();
    await openSend();
    expect(state.error).toHaveBeenCalledWith(expect.stringContaining("حدّث المخزون"));
    expect(dialog()).toBeNull();
    expect(state.send).not.toHaveBeenCalled();
    expectNoFallback();
  });

  it("hides the send door without purchasesManage while retaining inventory edit/delete controls", async () => {
    state.permissions.purchasesManage = false;
    await render();
    expect(container!.querySelector('button[aria-label="تعديل هاتف اختبار"]')).not.toBeNull();
    await openMenu();
    const menuText = document.querySelector('[role="menu"]')!.textContent;
    expect(menuText).not.toContain("إرسال للصيانة");
    expect(menuText).toContain("حذف هاتف اختبار");
    expect(state.getData).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
    expectNoFallback();
  });

  it("keeps inventoryView read-only even when purchasesManage is granted", async () => {
    state.permissions.inventoryManage = false;
    await render();
    expect(container!.querySelector("[data-inventory-actions]")).toBeNull();
    expect(state.send).not.toHaveBeenCalled();
    expectNoFallback();
  });

  it("removes confirmation when purchasesManage is revoked after opening", async () => {
    await render();
    await openSend();
    state.permissions.purchasesManage = false;
    await act(async () => root!.render(createElement(Inventory)));
    expect(dialog()).toBeNull();
    expect(state.send).not.toHaveBeenCalled();
    expectNoFallback();
  });

  it("rejects non-phones, sold rows, and active-maintenance rows before any API call", async () => {
    await render();
    for (const row of [
      { productType: "accessory", status: "in_stock", itemStatus: "new" },
      { productType: "phone", status: "sold", itemStatus: "new" },
      { productType: "phone", status: "in_stock", itemStatus: "in_maintenance" },
    ]) {
      Object.assign(state.rawRows[0], row);
      await openSend();
      expect(dialog()).toBeNull();
    }
    expect(state.error).toHaveBeenCalledTimes(3);
    expect(state.send).not.toHaveBeenCalled();
    expectNoFallback();
  });

  it("does not report false success or refresh when the response does not confirm maintenance creation", async () => {
    state.send.mockResolvedValue(undefined);
    await render();
    await openSend();
    await act(async () => confirm().click());
    expect(state.error).toHaveBeenCalledWith(expect.stringContaining("تعذر تأكيد إنشاء سجل الصيانة"));
    expect(dialog()).not.toBeNull();
    expectNoRefreshOrSuccess();
    expectNoFallback();
  });

  it("does not offer a retry as though creation failed when cache refresh rejects after native success", async () => {
    state.invalidateInventory.mockRejectedValue(new Error("refresh failed"));
    await render();
    await openSend();
    await act(async () => confirm().click());
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.success).toHaveBeenCalledWith("تم إرسال الجهاز للصيانة");
    expect(state.error).toHaveBeenCalledWith(expect.stringContaining("تم إنشاء سجل الصيانة، لكن تعذر تحديث"));
    expect(dialog()).toBeNull();
    expectNoFallback();
  });
});
