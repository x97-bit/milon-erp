/* @vitest-environment jsdom */
// UIX-08: actual Inventory, shared Dialog and Radix focus/dismissal primitives.
// Only data hooks and the upload widget are synthetic; no DB, network or browser.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isCreating: false,
  isUpdating: false,
  manage: true,
  update: vi.fn(),
  add: vi.fn(),
  addMany: vi.fn(),
  sync: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
const item = {
  id: "synthetic-dialog-item",
  name: "Synthetic accessory",
  productType: "accessory",
  status: "in_stock",
  supplierId: "synthetic-supplier",
  quantity: 9,
  minQuantity: 2,
  salePriceDinar: 2000,
  color: "blue",
  purchaseDate: "2026-11-01",
};
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: {
      inventoryManage: state.manage,
      inventoryView: true,
      reportsView: true,
      purchasesManage: true,
    },
  }),
}));
vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: () => ({
    inventory: [item],
    pagination: null,
    isLoading: false,
    isSummaryLoading: false,
    isRefreshing: false,
    hasQueryError: false,
    retryQueries: vi.fn(),
    summary: {
      phones: 0,
      accessories: 1,
      spareParts: 0,
      totalItems: 1,
      totalCostDinar: 1000,
      totalSaleValueDinar: 2000,
    },
    addItem: state.add,
    addItems: state.addMany,
    updateItem: state.update,
    updateItemWithSync: state.sync,
    deleteItem: vi.fn(),
    isCreating: state.isCreating,
    isUpdating: state.isUpdating,
  }),
}));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: [{ id: "synthetic-supplier", name: "Synthetic supplier" }],
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      inventory: {
        list: { invalidate: vi.fn() },
        summary: { invalidate: vi.fn() },
      },
      inventoryMovements: { invalidate: vi.fn() },
      existingStock: { manualFlags: { invalidate: vi.fn() } },
      lowStockAlerts: { invalidate: vi.fn() },
    }),
    existingStock: {
      manualFlags: {
        useQuery: () => ({ data: {}, isLoading: false, isFetching: false, isError: false }),
      },
    },
    inventory: {
      stockCount: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
    },
    lowStockAlerts: {
      count: {
        useQuery: () => ({
          data: 0,
          isFetching: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
      list: {
        useQuery: () => ({
          data: [],
          isLoading: false,
          isFetching: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
    },
  },
}));
vi.mock("@/components/ImageUpload", () => ({ ImageUpload: () => null }));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));

import Inventory from "@/pages/Inventory";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
let root: Root;
let container: HTMLDivElement;

async function settle() {
  // Radix defers outside-pointer registration and unmount focus restoration.
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });
}
async function render() {
  await act(async () =>
    root.render(
      createElement(WorkspaceLocaleProvider, null, createElement(Inventory))
    )
  );
  await settle();
}
function dialog() {
  const node = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(
    node,
    "inventory form must be a real accessible modal dialog"
  ).not.toBeNull();
  return node!;
}
function byText(label: string, scope: ParentNode = document) {
  const node = Array.from(
    scope.querySelectorAll<HTMLButtonElement>("button")
  ).find(button => button.textContent?.trim() === label);
  expect(node, `button: ${label}`).not.toBeUndefined();
  return node!;
}
async function click(node: HTMLElement) {
  await act(async () => node.click());
  await settle();
}
async function open(mode: "edit" | "add" = "edit") {
  const opener =
    mode === "edit"
      ? container.querySelector<HTMLButtonElement>(
          'button[aria-label="تعديل Synthetic accessory"]'
        )!
      : byText("إضافة عنصر", container);
  expect(opener).not.toBeNull();
  // Native pointer/keyboard activation focuses its opener; .click() alone in jsdom does not.
  await act(async () => opener.focus());
  await click(opener);
  return opener;
}
async function escape(isComposing = false) {
  await act(async () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing,
      })
    )
  );
  await settle();
}
async function outside() {
  const overlay = document.querySelector<HTMLElement>(
    '[data-slot="dialog-overlay"]'
  );
  expect(overlay).not.toBeNull();
  await act(async () => {
    const event = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    overlay!.dispatchEvent(event);
    overlay!.dispatchEvent(
      new MouseEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        button: 0,
      })
    );
    overlay!.click();
  });
  await settle();
}
async function typeName(value: string) {
  const input = document.querySelector<HTMLInputElement>(
    "#inventory-product-name"
  )!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () =>
    dialog()
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
  await settle();
}

beforeEach(async () => {
  vi.clearAllMocks();
  state.isCreating = false;
  state.isUpdating = false;
  state.manage = true;
  state.update.mockReset();
  state.add.mockReset();
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  await settle();
  container.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("UIX-08 inventory add/edit dialog accessibility", () => {
  it.each(["edit", "add"] as const)(
    "%s: names and describes the modal, moves focus inside, isolates background, and restores opener on Escape",
    async mode => {
      const opener = await open(mode);
      const modal = dialog();
      expect(modal.getAttribute("aria-modal")).toBe("true");
      expect(modal.getAttribute("aria-labelledby")).toBeTruthy();
      expect(
        document.getElementById(modal.getAttribute("aria-labelledby")!)
          ?.textContent
      ).toBe(mode === "edit" ? "تعديل عنصر" : "إضافة للمخزون");
      expect(modal.getAttribute("aria-describedby")).toBeTruthy();
      expect(
        document.getElementById(modal.getAttribute("aria-describedby")!)
          ?.textContent
      ).toContain("أدخل بيانات عنصر المخزون");
      expect(modal.contains(document.activeElement)).toBe(true);
      expect(container.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(document.body.style.pointerEvents).toBe("none");
      await act(async () => opener.focus());
      expect(document.activeElement).not.toBe(opener);
      expect(modal.contains(document.activeElement)).toBe(true);
      await escape();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(container.closest('[aria-hidden="true"]')).toBeNull();
      expect(document.body.style.pointerEvents).toBe("");
    }
  );

  it("loops Tab and Shift+Tab at modal boundaries", async () => {
    await open();
    const modal = dialog();
    const first = modal.querySelector<HTMLButtonElement>(
      'button[aria-label="إغلاق نموذج المخزون"]'
    )!;
    const last = modal.querySelector<HTMLButtonElement>(
      'button[type="submit"]'
    )!;
    await act(async () => {
      last.focus();
      last.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(document.activeElement).toBe(first);
    await act(async () =>
      first.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    );
    expect(document.activeElement).toBe(last);
  });

  it.each(["outside", "close", "cancel"] as const)(
    "%s: closes a clean form without discard confirmation and restores the opener",
    async method => {
      const opener = await open();
      if (method === "outside") await outside();
      else if (method === "close")
        await click(
          dialog().querySelector<HTMLElement>(
            'button[aria-label="إغلاق نموذج المخزون"]'
          )!
        );
      else await click(byText("إلغاء", dialog()));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(state.update).not.toHaveBeenCalled();
    }
  );

  it("restores focus to search if the original opener disappeared", async () => {
    const opener = await open();
    opener.remove();
    await escape();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(
      container.querySelector("#pearl-inventory-search")
    );
  });

  it("uses localized English accessible title, description and direction", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    // Locale initializes on mount, matching the real workspace provider.
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    const opener = byText("Add item", container);
    await act(async () => opener.focus());
    await click(opener);
    const modal = dialog();
    expect(modal.dir).toBe("ltr");
    expect(
      document.getElementById(modal.getAttribute("aria-labelledby")!)
        ?.textContent
    ).toBe("Add to inventory");
    expect(
      document.getElementById(modal.getAttribute("aria-describedby")!)
        ?.textContent
    ).toContain("Enter the inventory item details");
  });

  it("does not dismiss during IME composition", async () => {
    await open();
    await escape(true);
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it.each(["escape", "outside", "close", "cancel"] as const)(
    "%s: dirty close uses existing discard confirmation; rejecting retains draft and confirming restores opener",
    async method => {
      const opener = await open();
      await typeName("Synthetic changed draft");
      const request = async () => {
        if (method === "escape") await escape();
        else if (method === "outside") await outside();
        else if (method === "close")
          await click(
            dialog().querySelector<HTMLElement>(
              'button[aria-label="إغلاق نموذج المخزون"]'
            )!
          );
        else await click(byText("إلغاء", dialog()));
      };
      await request();
      let confirmation = document.querySelector<HTMLElement>(
        '[role="alertdialog"]'
      )!;
      expect(confirmation).not.toBeNull();
      expect(confirmation.contains(document.activeElement)).toBe(true);
      await click(byText("متابعة التعديل", confirmation));
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(dialog().contains(document.activeElement)).toBe(true);
      expect(
        document.querySelector<HTMLInputElement>("#inventory-product-name")!
          .value
      ).toBe("Synthetic changed draft");
      expect(state.update).not.toHaveBeenCalled();
      await request();
      confirmation = document.querySelector<HTMLElement>(
        '[role="alertdialog"]'
      )!;
      await click(byText("تجاهل والإغلاق", confirmation));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.activeElement).toBe(opener);
    }
  );

  it.each(["create", "update"] as const)(
    "%s pending: blocks Escape, outside, close and Cancel until the hook reports settled",
    async pending => {
      const opener = await open();
      await typeName("Synthetic pending draft");
      state.isCreating = pending === "create";
      state.isUpdating = pending === "update";
      await render();
      const close = dialog().querySelector<HTMLButtonElement>(
        'button[aria-label="إغلاق نموذج المخزون"]'
      )!;
      const cancel = byText("إلغاء", dialog());
      expect(close.disabled).toBe(true);
      expect(cancel.disabled).toBe(true);
      expect(
        dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!
          .disabled
      ).toBe(true);
      await escape();
      await outside();
      await click(close);
      await click(cancel);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(dialog().contains(document.activeElement)).toBe(true);
      expect(
        document.querySelector<HTMLInputElement>("#inventory-product-name")!
          .value
      ).toBe("Synthetic pending draft");
      state.isCreating = false;
      state.isUpdating = false;
      await render();
      await escape();
      await click(
        byText(
          "تجاهل والإغلاق",
          document.querySelector('[role="alertdialog"]')!
        )
      );
      expect(document.activeElement).toBe(opener);
    }
  );

  it("preserves awaited edit payload, retains draft after rejection, and restores opener only after success", async () => {
    let reject!: (reason: Error) => void;
    let resolve!: (value: unknown) => void;
    state.update.mockReturnValueOnce(
      new Promise((_yes, no) => {
        reject = no;
      })
    );
    const opener = await open();
    await typeName("Synthetic changed draft");
    await submit();
    expect(state.update).toHaveBeenCalledWith(item.id, {
      name: "Synthetic changed draft",
      productType: "accessory",
      supplierId: item.supplierId,
      color: "blue",
      minQuantity: 2,
      imageUrl: "",
      salePriceDinar: 2000,
    });
    expect(dialog()).not.toBeNull();
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Synthetic save rejection")));
    expect(state.error).toHaveBeenCalledWith("Synthetic save rejection");
    expect(
      document.querySelector<HTMLInputElement>("#inventory-product-name")!.value
    ).toBe("Synthetic changed draft");
    state.update.mockReturnValueOnce(
      new Promise(yes => {
        resolve = yes;
      })
    );
    await submit();
    expect(dialog()).not.toBeNull();
    await act(async () => resolve({ success: true }));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(state.success).toHaveBeenCalledWith("تم تحديث العنصر");
  });

  it("does not expose add/edit dialog without manage permission", async () => {
    state.manage = false;
    await render();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(
      container.querySelector('button[aria-label="تعديل Synthetic accessory"]')
    ).toBeNull();
    expect(
      Array.from(container.querySelectorAll("button")).some(
        button => button.textContent?.trim() === "إضافة عنصر"
      )
    ).toBe(false);
  });

  it("statically wires the existing form and dirty hook to a controlled modal without rewriting data handlers", () => {
    const source = readFileSync("client/src/pages/Inventory.tsx", "utf8");
    const modal = source.slice(
      source.indexOf("{/* Add/Edit Form Modal */}"),
      source.indexOf("{/* Delete Confirmation */}")
    );
    expect(modal).toContain("<Dialog");
    expect(modal).toContain("open={canManageInventory && showForm}");
    expect(modal).toContain("<DialogPrimitive.Content");
    expect(modal).toContain("<DialogTitle");
    expect(modal).toContain("<DialogDescription");
    expect(modal).toContain("onSubmit={handleSubmit}");
    expect(modal).toContain("onChange={() => invFormUnsaved.markDirty()}");
    expect(source).toContain("invFormUnsaved.confirmClose(resetForm)");
    expect(modal).not.toContain("modal={false}");
    expect(modal).not.toContain("onClick={e => e.stopPropagation()}");
  });
});
