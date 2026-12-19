/* @vitest-environment jsdom */
// Synthetic DOM only. No browser, database, caller, or network.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  update: vi.fn(),
  add: vi.fn(),
  addMany: vi.fn(),
  remove: vi.fn(),
  sync: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  rows: [
    {
      id: "item-test",
      name: "منتج اختبار",
      productType: "accessory",
      status: "in_stock",
      supplierId: "supplier-a",
      quantity: 8,
      minQuantity: 2,
      color: "أزرق",
      salePriceDinar: 1000,
      purchaseDate: "2026-11-01",
    },
  ],
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: { inventoryManage: true, purchasesManage: true },
  }),
}));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: [
      { id: "supplier-a", name: "مورد أ" },
      { id: "supplier-b", name: "مورد ب" },
    ],
  }),
}));
vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: () => ({
    inventory: state.rows,
    pagination: null,
    isLoading: false,
    isSummaryLoading: false,
    isRefreshing: false,
    hasQueryError: false,
    isCreating: false,
    isUpdating: false,
    retryQueries: vi.fn(),
    summary: {
      phones: 0,
      accessories: 8,
      spareParts: 0,
      totalItems: 1,
      totalCostDinar: 0,
      totalSaleValueDinar: 1000,
    },
    updateItem: state.update,
    updateItemWithSync: state.sync,
    addItem: state.add,
    addItems: state.addMany,
    deleteItem: state.remove,
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    existingStock: { manualFlags: { useQuery: () => ({ data: {}, isFetching: false, isError: false }) } },
    useUtils: () => ({
      inventory: {
        list: { invalidate: vi.fn() },
        summary: { invalidate: vi.fn() },
      },
      inventoryMovements: { invalidate: vi.fn() },
      lowStockAlerts: { invalidate: vi.fn() },
    }),
    inventory: {
      stockCount: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
    },
    lowStockAlerts: {
      count: {
        useQuery: () => ({ data: 0, isFetching: false, isError: false }),
      },
      list: {
        useQuery: () => ({
          data: [],
          isLoading: false,
          isFetching: false,
          isError: false,
        }),
      },
    },
  },
}));
// Programmatic selection deliberately does not dispatch form onChange.
vi.mock("@/components/SupplierCombobox", () => ({
  SupplierCombobox: ({ value, onValueChange }: any) =>
    createElement(
      "div",
      { "data-test-supplier": value },
      createElement(
        "button",
        {
          type: "button",
          "data-test-select-b": true,
          onClick: () => onValueChange("supplier-b"),
        },
        "اختيار المورد ب"
      ),
      createElement(
        "button",
        {
          type: "button",
          "data-test-select-same": true,
          onClick: () => onValueChange(value),
        },
        "اختيار نفس المورد"
      )
    ),
}));
vi.mock("@/components/ImageUpload", () => ({ ImageUpload: () => null }));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));
vi.mock("wouter", () => ({
  Link: ({ href, children }: any) => createElement("a", { href }, children),
}));
vi.mock("framer-motion", () => {
  const element =
    (tag: string) =>
    ({ children, initial, animate, exit, transition, ...props }: any) =>
      createElement(tag, props, children);
  return {
    motion: { div: element("div"), form: element("form") },
    AnimatePresence: ({ children }: any) => children,
  };
});

import Inventory from "@/pages/Inventory";
import { InventoryRowActions } from "@/components/inventory/InventoryRowActions";
import { BarcodeScanInput } from "@/components/BarcodeScanInput";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(component = createElement(Inventory)) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement(WorkspaceLocaleProvider, null, component))
  );
}
async function click(selector: string) {
  const node = document.querySelector<HTMLButtonElement>(selector);
  expect(node).not.toBeNull();
  await act(async () => node!.click());
}
function form() {
  return document.querySelector<HTMLFormElement>("form");
}
async function edit() {
  await render();
  await click('button[aria-label="تعديل منتج اختبار"]');
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v8 Inventory bounded presentation and draft contracts", () => {
  it("marks a supplier-only selection dirty, keeps the draft when discard is rejected, and sends the unchanged edit contract", async () => {
    await edit();
    await click("[data-test-select-b]");
    await click('button[aria-label="إغلاق نموذج المخزون"]');
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("تجاهل التغييرات؟");
    const continueButton = Array.from(
      dialog!.querySelectorAll<HTMLButtonElement>("button")
    ).find(node => node.textContent === "متابعة التعديل")!;
    await act(async () => continueButton.click());
    expect(form()).not.toBeNull();
    expect(
      document
        .querySelector("[data-test-supplier]")
        ?.getAttribute("data-test-supplier")
    ).toBe("supplier-b");
    state.update.mockRejectedValueOnce(new Error("رفض الحفظ الاختباري"));
    await act(async () =>
      form()!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      )
    );
    expect(state.update).toHaveBeenCalledWith("item-test", {
      name: "منتج اختبار",
      productType: "accessory",
      supplierId: "supplier-b",
      color: "أزرق",
      minQuantity: 2,
      imageUrl: "",
      salePriceDinar: 1000,
    });
    expect(state.success).not.toHaveBeenCalled();
    expect(state.error).toHaveBeenCalledWith("رفض الحفظ الاختباري");
    expect(form()).not.toBeNull();
    expect(
      document
        .querySelector("[data-test-supplier]")
        ?.getAttribute("data-test-supplier")
    ).toBe("supplier-b");
    expect(
      (document.getElementById("inventory-item-quantity") as HTMLInputElement)
        .value
    ).toBe("8");
  });

  it("does not dirty initialization or selecting the same supplier, and keeps the unsent purchase date read-only", async () => {
    await edit();
    const date = document.getElementById(
      "inventory-purchase-date"
    ) as HTMLInputElement;
    expect(date.readOnly).toBe(true);
    expect(date.value).toBe("2026-11-01");
    expect(date.getAttribute("aria-describedby")).toBe(
      "inventory-purchase-date-hint"
    );
    expect(
      document.querySelector('label[for="inventory-product-name"]')
    ).not.toBeNull();
    await click("[data-test-select-same]");
    await click('button[aria-label="إغلاق نموذج المخزون"]');
    expect(form()).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(state.update).not.toHaveBeenCalled();
  });

  it("waits for confirmed edit success before clearing the supplier draft, without adding quantity or purchaseDate", async () => {
    let resolve!: (value: unknown) => void;
    state.update.mockReturnValueOnce(
      new Promise(yes => {
        resolve = yes;
      })
    );
    await edit();
    await click("[data-test-select-b]");
    await act(async () =>
      form()!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      )
    );
    expect(state.success).not.toHaveBeenCalled();
    expect(form()).not.toBeNull();
    expect(state.update.mock.calls[0][1]).not.toHaveProperty("quantity");
    expect(state.update.mock.calls[0][1]).not.toHaveProperty("purchaseDate");
    await act(async () => resolve({ success: true }));
    expect(state.success).toHaveBeenCalledWith("تم تحديث العنصر");
    expect(form()).toBeNull();
  });

  it("does not offer maintenance for non-phones, while retaining count/delete actions", async () => {
    await render(
      createElement(InventoryRowActions, {
        item: state.rows[0] as any,
        onCount: vi.fn(),
        onMaintenance: vi.fn(),
        onEdit: vi.fn(),
        onDelete: vi.fn(),
      })
    );
    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="إجراءات منتج اختبار"]'
    )!;
    await act(async () =>
      button.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 })
      )
    );
    const menu = document.querySelector('[role="menu"]');
    expect(menu?.textContent).not.toContain("إرسال للصيانة");
    expect(menu?.textContent).toContain("جرد فعلي");
    expect(menu?.textContent).toContain("حذف منتج اختبار");
  });

  it("uses English accessible scanner labels and preserves manual scan input", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    const scan = vi.fn();
    await render(createElement(BarcodeScanInput, { onScan: scan }));
    const input = document.querySelector<HTMLInputElement>(
      '[aria-label="Barcode or IMEI"]'
    )!;
    expect(input.placeholder).toBe("Scan a barcode or enter IMEI…");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, " 123456789012345 ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click('[aria-label="Search by barcode"]');
    expect(scan).toHaveBeenCalledWith("123456789012345");
    expect(input.value).toBe("");
  });

  it("retains the query-state truth guards and shared styling without changing the business hook", () => {
    const source = readFileSync("client/src/pages/Inventory.tsx", "utf8");
    expect(source).toContain('data-milon-page="Inventory"');
    expect(source).toContain(
      "const canShowInventory = !isResultsPending && !hasQueryError"
    );
    expect(source).toContain(
      'className="counter-status milon-v8-status--danger"'
    );
    expect(source).toContain('id="inventory-sort-scope"');
    expect(source).not.toContain("availableQuantity");
    const hook = readFileSync("client/src/hooks/useInventoryStore.ts", "utf8");
    expect(hook).toContain("await deleteMutation.mutateAsync({ id, expectedQuantity })");
    expect(hook).not.toContain("deleteMutation.mutate(id)");
  });
});
