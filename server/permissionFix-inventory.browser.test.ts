/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: {} as Record<string, boolean>,
  inventory: [{
    id: "inventory-synthetic-1", name: "جراب اختبار", model: "جراب اختبار", productType: "accessory",
    status: "in_stock", itemStatus: "new", quantity: 9, minQuantity: 2, supplierId: "supplier-1",
    color: "أسود", imageUrl: "https://example.test/case.png", salePriceDinar: 12_000,
  }],
  accessories: [{
    id: "accessory-synthetic-1", name: "شاحن اختبار", categoryId: "cat-1", quantity: 4,
    minQuantity: 1, purchasePriceDinar: 5_000, salePriceDinar: 8_000, status: "active",
  }],
  stockCount: vi.fn(),
  addItem: vi.fn(),
  addItems: vi.fn(),
  updateItem: vi.fn(),
  updateItemWithSync: vi.fn(),
  deleteInventoryItem: vi.fn(),
  createAccessory: vi.fn(),
  updateAccessory: vi.fn(),
  deleteAccessory: vi.fn(),
  addAccessoryStock: vi.fn(),
  createAccessorySale: vi.fn(),
  setLocation: vi.fn(),
  reconcileAccessory: vi.fn(),
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions: state.permissions, isAdmin: false }),
}));
vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: () => ({
    inventory: state.inventory,
    pagination: null,
    isLoading: false,
    isSummaryLoading: false,
    isRefreshing: false,
    hasQueryError: false,
    retryQueries: vi.fn(),
    summary: { phones: 0, accessories: 1, spareParts: 0, totalItems: 1, totalCostDinar: 5_000, totalSaleValueDinar: 12_000 },
    addItem: state.addItem,
    addItems: state.addItems,
    isCreating: false,
    isUpdating: false,
    updateItem: state.updateItem,
    updateItemWithSync: state.updateItemWithSync,
    deleteItem: state.deleteInventoryItem,
  }),
}));
vi.mock("@/hooks/useSuppliersStore", () => ({ useSuppliersStore: () => ({ suppliers: [] }) }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    existingStock: { manualFlags: { useQuery: () => ({ data: {}, isFetching: false, isError: false }) } },
    useUtils: () => ({
      inventory: { list: { invalidate: vi.fn() }, summary: { invalidate: vi.fn() } },
      inventoryMovements: { invalidate: vi.fn() },
      lowStockAlerts: { invalidate: vi.fn() },
    }),
    inventory: { stockCount: { useMutation: () => ({ mutate: state.stockCount, isPending: false }) } },
    lowStockAlerts: {
      count: { useQuery: () => ({ data: 0, isFetching: false, isError: false, refetch: vi.fn() }) },
      list: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    },
    accessories: {
      categories: { list: { useQuery: () => ({ data: [{ id: "cat-1", name: "Cases", nameAr: "أغلفة", icon: "package" }] }) } },
      inventory: {
        reconcile: { useMutation: () => ({ mutate: state.reconcileAccessory, isPending: false }) },
        list: { useQuery: () => ({ data: state.accessories, isLoading: false, refetch: vi.fn() }) },
        stats: { useQuery: () => ({ data: { totalItems: 1, totalValue: 5_000, lowStockCount: 0, outOfStockCount: 0 } }) },
        lowStock: { useQuery: () => ({ data: [] }) },
        create: { useMutation: () => ({ mutate: state.createAccessory, isPending: false }) },
        update: { useMutation: () => ({ mutate: state.updateAccessory, isPending: false }) },
        delete: { useMutation: () => ({ mutate: state.deleteAccessory, isPending: false }) },
        addStock: { useMutation: () => ({ mutate: state.addAccessoryStock, isPending: false }) },
      },
      sales: { create: { useMutation: () => ({ mutate: state.createAccessorySale, isPending: false }) } },
    },
  },
}));
vi.mock("wouter", () => ({
  useLocation: () => ["/accessories", state.setLocation],
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Inventory from "@/pages/Inventory";
import Accessories from "@/pages/Accessories";
import { ItemEditModal } from "@/components/ItemEditModal";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(node: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(node));
}

function setPermissions(permissions: Record<string, boolean>) {
  state.permissions = permissions;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Object.assign(state, {
    stockCount: vi.fn(), addItem: vi.fn(), addItems: vi.fn(), updateItem: vi.fn(), updateItemWithSync: vi.fn(),
    deleteInventoryItem: vi.fn(), createAccessory: vi.fn(), updateAccessory: vi.fn(), deleteAccessory: vi.fn(),
    addAccessoryStock: vi.fn(), createAccessorySale: vi.fn(), setLocation: vi.fn(),
    reconcileAccessory: vi.fn(),
  });
  setPermissions({});
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  expect(state.reconcileAccessory).not.toHaveBeenCalled();
  container?.remove();
  document.querySelectorAll("[data-radix-popper-content-wrapper]").forEach((node) => node.remove());
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("inventory permission controls", () => {
  it("keeps inventoryView read-only: inventory, images, search, and no mutation controls", async () => {
    setPermissions({ inventoryView: true, inventoryManage: false });
    await render(createElement(Inventory));

    expect(container?.textContent).toContain("جراب اختبار");
    expect(container?.querySelector('img[alt="جراب اختبار"]')).not.toBeNull();
    expect(container?.querySelector('input[aria-label="بحث في المخزون بالاسم أو الموديل أو IMEI"]')).not.toBeNull();
    expect(Array.from(container?.querySelectorAll("button") || []).some((button) => button.textContent?.includes("إضافة عنصر"))).toBe(false);
    expect(container?.querySelector('input[aria-label="استيراد ملف المخزون"]')).toBeNull();
    expect(container?.querySelector("[data-inventory-actions]")).toBeNull();
    expect(state.stockCount).not.toHaveBeenCalled();
  });

  it("shows every inventoryManage action door for an authorized inventory administrator", async () => {
    setPermissions({ inventoryView: true, inventoryManage: true });
    await render(createElement(Inventory));

    const add = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إضافة عنصر"));
    expect(add).toBeTruthy();
    expect(container?.querySelector('input[aria-label="استيراد ملف المخزون"]')).not.toBeNull();
    expect(container?.querySelectorAll('button[aria-label="تعديل جراب اختبار"]').length).toBeGreaterThan(0);
    expect(container?.querySelectorAll('button[aria-label="إجراءات جراب اختبار"]').length).toBeGreaterThan(0);

    await act(async () => add?.click());
    expect(document.body.textContent).toContain("إضافة للمخزون");
  });
});

describe("accessories permission controls", () => {
  it("keeps accessoriesView read-only and preserves searching and item cards", async () => {
    setPermissions({ accessoriesView: true, accessoriesManage: false, salesAdd: false });
    await render(createElement(Accessories));

    expect(container?.textContent).toContain("شاحن اختبار");
    expect(container?.querySelector('input[placeholder="بحث عن إكسسوار..."]')).not.toBeNull();
    expect(Array.from(container?.querySelectorAll("button") || []).some((button) => button.textContent?.includes("إضافة عنصر"))).toBe(false);
    expect(container?.querySelector('button[aria-label="إضافة كمية إلى شاحن اختبار"]')).toBeNull();
    expect(container?.querySelector('button[aria-label="تعديل شاحن اختبار"]')).toBeNull();
    expect(container?.querySelector('button[aria-label="حذف شاحن اختبار"]')).toBeNull();
    expect(container?.textContent).not.toContain("بيع موحّد");
  });

  it("exposes accessoriesManage mutations and salesAdd navigation only to their matching permission", async () => {
    setPermissions({ accessoriesView: true, accessoriesManage: false, salesAdd: true });
    await render(createElement(Accessories));

    expect(container?.textContent).toContain("بيع موحّد");
    expect(container?.querySelector('button[aria-label="إضافة كمية إلى شاحن اختبار"]')).toBeNull();
    expect(container?.querySelector('button[aria-label="تعديل شاحن اختبار"]')).toBeNull();
    expect(container?.querySelector('button[aria-label="حذف شاحن اختبار"]')).toBeNull();
  });

  it("shows all accessories management actions when accessoriesManage is granted", async () => {
    setPermissions({ accessoriesView: true, accessoriesManage: true, salesAdd: true });
    await render(createElement(Accessories));

    expect(Array.from(container?.querySelectorAll("button") || []).some((button) => button.textContent?.includes("إضافة عنصر"))).toBe(true);
    expect(container?.querySelector('button[aria-label="إضافة كمية إلى شاحن اختبار"]')).not.toBeNull();
    expect(container?.querySelector('button[aria-label="تعديل شاحن اختبار"]')).not.toBeNull();
    expect(container?.querySelector('button[aria-label="حذف شاحن اختبار"]')).not.toBeNull();
    expect(container?.textContent).toContain("بيع موحّد");
  });
});

describe("sale item edit guard", () => {
  const saleItem = { id: "sale-item-1", model: "iPhone", color: "أسود", imei: "123", priceDinar: 1_200_000 } as any;

  it("does not render ItemEditModal for a viewer without salesEdit", async () => {
    setPermissions({ salesView: true, salesEdit: false });
    const onSave = vi.fn();
    await render(createElement(ItemEditModal, { isOpen: true, item: saleItem, onClose: vi.fn(), onSave }));

    expect(container?.textContent).not.toContain("تعديل الجهاز");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("allows a salesEdit user to submit through the existing callback", async () => {
    setPermissions({ salesView: true, salesEdit: true });
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    await render(createElement(ItemEditModal, { isOpen: true, item: saleItem, onClose, onSave }));

    const form = document.body.querySelector("form");
    expect(form).toBeTruthy();
    await act(async () => form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ model: "iPhone", color: "أسود", imei: "123" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("server permission contract", () => {
  it("keeps the client guards aligned with existing requirePermission middleware", () => {
    const inventoryRouter = readFileSync(resolve(process.cwd(), "server/inventoryRouter.ts"), "utf8");
    for (const procedure of ["create", "createBulk", "update", "updateWithSync", "addStock", "stockCount", "delete"]) {
      expect(inventoryRouter).toMatch(new RegExp(`${procedure}: protectedProcedure\\.use\\(requirePermission\\("inventoryManage"`));
    }

    const accessoriesRouter = readFileSync(resolve(process.cwd(), "server/accessoriesRouter.ts"), "utf8");
    for (const procedure of ["create", "update", "delete", "addStock"]) {
      expect(accessoriesRouter).toMatch(new RegExp(`${procedure}: protectedProcedure\\.use\\(requirePermission\\("accessoriesManage"`));
    }

    const salesRouter = readFileSync(resolve(process.cwd(), "server/salesRouter.ts"), "utf8");
    expect(salesRouter).toMatch(/updateItem: protectedProcedure\.use\(requirePermission\("salesEdit"\)/);
  });
});
