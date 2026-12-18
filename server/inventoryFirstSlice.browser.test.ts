/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const mockState = vi.hoisted(() => ({
  hasQueryError: false,
  isLoading: false,
  isRefreshing: false,
  retryQueries: vi.fn(),
}));
const inventoryData = [{ id: "synthetic-1", name: "جراب اختبار", productType: "accessory", status: "in_stock", quantity: 9, supplierId: "none" }];
const summaryData = { phones: 6, accessories: 1, spareParts: 0, totalItems: 7, totalCostDinar: 4100000, totalSaleValueDinar: 7100000 };
const fullPermissionSnapshot = Object.fromEntries(
  Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((key) => [key, true]),
) as Record<string, boolean>;

vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: () => ({
    inventory: inventoryData,
    pagination: null,
    isLoading: mockState.isLoading,
    isSummaryLoading: false,
    isRefreshing: mockState.isRefreshing,
    hasQueryError: mockState.hasQueryError,
    retryQueries: mockState.retryQueries,
    summary: summaryData,
    addItem: vi.fn(), addItems: vi.fn(), isCreating: false,
    updateItem: vi.fn(), updateItemWithSync: vi.fn(), deleteItem: vi.fn(),
  }),
}));
vi.mock("@/hooks/useSuppliersStore", () => ({ useSuppliersStore: () => ({ suppliers: [] }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
    existingStock: { manualFlags: { useQuery: () => ({ data: {}, isFetching: false, isError: false }) } },
  useUtils: () => ({ inventory: { list: { invalidate: vi.fn() }, summary: { invalidate: vi.fn() } }, inventoryMovements: { invalidate: vi.fn() }, lowStockAlerts: { invalidate: vi.fn() } }),
  permissions: {
    get: { useQuery: () => ({ data: { userId: "synthetic-inventory-manager", ...fullPermissionSnapshot }, isLoading: false, isError: false, refetch: vi.fn() }) },
  },
  inventory: { stockCount: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
  lowStockAlerts: {
    count: { useQuery: () => ({ data: 0, isFetching: false, isError: false, refetch: vi.fn() }) },
    list: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
  },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Inventory from "@/pages/Inventory";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Inventory)));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  mockState.hasQueryError = false;
  mockState.isLoading = false;
  mockState.isRefreshing = false;
  mockState.retryQueries = vi.fn();
  sessionStorage.setItem("authOpenId", "synthetic-inventory-manager");
  sessionStorage.setItem("authRole", "user");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("first inventory visual slice", () => {
  it("retries without showing cached units or financial values after a failed list/summary", async () => {
    mockState.hasQueryError = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل المخزون");
    expect(container?.textContent).not.toContain("7,100,000");
    expect(container?.textContent).not.toContain("جراب اختبار");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    await act(async () => retry?.click());
    expect(mockState.retryQueries).toHaveBeenCalledTimes(1);
  });

  it("shows the four main indicators, explicit cost/sale details and labeled actions after success", async () => {
    await render();
    expect(container?.querySelector('[aria-label="ملخص المخزون"]')?.children).toHaveLength(4);
    expect(container?.querySelector('details.inventory-focus-values')?.textContent).toContain("4,100,000 IQD");
    expect(container?.querySelector('details.inventory-focus-values')?.textContent).toContain("7,100,000 IQD");
    expect(container?.querySelector('button[aria-label="تعديل جراب اختبار"]')).not.toBeNull();
    expect(container?.querySelector('button[aria-label="إجراءات جراب اختبار"]')).not.toBeNull();
    expect(container?.querySelector('button[aria-pressed="true"]')?.textContent).toContain("الكل");
  });

  it("hides previously cached stock counts during a new server read", async () => {
    mockState.isRefreshing = true;
    await render();
    expect(container?.textContent).not.toContain("7,100,000");
    expect(container?.textContent).not.toContain("جراب اختبار");
  });
});
