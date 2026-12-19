/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type InventoryQuery = {
  page?: number;
  limit?: number;
  search?: string;
  productType?: string;
  status?: string;
};

const resolvedInventory = [
  {
    id: "resolved-1",
    name: "نتيجة مؤكدة",
    productType: "accessory",
    status: "in_stock",
    quantity: 4,
    supplierId: "supplier-1",
  },
];
const staleInventory = [
  {
    id: "stale-1",
    name: "صف قديم لا يجوز عرضه",
    productType: "accessory",
    status: "in_stock",
    quantity: 17,
    supplierId: "supplier-1",
  },
];
const resolvedSummary = {
  phones: 6,
  accessories: 11,
  spareParts: 0,
  totalItems: 17,
  totalCostDinar: 4100000,
  totalSaleValueDinar: 7100000,
};
const emptySummary = {
  phones: 0,
  accessories: 0,
  spareParts: 0,
  totalItems: 0,
  totalCostDinar: 0,
  totalSaleValueDinar: 0,
};

const mockState = vi.hoisted(() => ({
  inventory: [] as any[],
  summary: {} as any,
  pagination: null as any,
  isLoading: false,
  isSummaryLoading: false,
  isRefreshing: false,
  hasQueryError: false,
  retryQueries: vi.fn(),
  querySnapshots: [] as InventoryQuery[],
  addItem: vi.fn(),
  addItems: vi.fn(),
  updateItem: vi.fn(),
  updateItemWithSync: vi.fn(),
  deleteItem: vi.fn(),
}));

vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: (options?: InventoryQuery) => {
    mockState.querySnapshots.push({ ...options });
    return {
      inventory: mockState.inventory,
      summary: mockState.summary,
      pagination: mockState.pagination,
      isLoading: mockState.isLoading,
      isSummaryLoading: mockState.isSummaryLoading,
      isRefreshing: mockState.isRefreshing,
      hasQueryError: mockState.hasQueryError,
      retryQueries: mockState.retryQueries,
      addItem: mockState.addItem,
      addItems: mockState.addItems,
      isCreating: false,
      isUpdating: false,
      updateItem: mockState.updateItem,
      updateItemWithSync: mockState.updateItemWithSync,
      deleteItem: mockState.deleteItem,
    };
  },
}));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({ suppliers: [] }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    existingStock: { manualFlags: { useQuery: () => ({ data: {}, isFetching: false, isError: false }) } },
    useUtils: () => ({
      inventory: { list: { invalidate: vi.fn() }, summary: { invalidate: vi.fn() } },
      inventoryMovements: { invalidate: vi.fn() },
      lowStockAlerts: { invalidate: vi.fn() },
    }),
    permissions: {
      get: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }) },
    },
    inventory: {
      stockCount: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
    lowStockAlerts: {
      count: { useQuery: () => ({ data: 0, isFetching: false, isError: false, refetch: vi.fn() }) },
      list: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    },
  },
}));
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

async function rerender() {
  await act(async () => root?.render(createElement(Inventory)));
}

function searchInput() {
  const input = container?.querySelector<HTMLInputElement>(
    'input[aria-label="بحث في المخزون بالاسم أو الموديل أو IMEI"]',
  );
  expect(input).not.toBeNull();
  return input!;
}

function listPanel() {
  const panel = Array.from(container?.querySelectorAll("section") || []).find(
    (section) => section.querySelector("h2")?.textContent === "سجل عناصر المخزون",
  );
  expect(panel).toBeDefined();
  return panel!;
}

function buttonWithText(text: string) {
  const button = Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || []).find(
    (entry) => entry.textContent?.includes(text),
  );
  expect(button).toBeDefined();
  return button!;
}

function lastQuery() {
  const query = mockState.querySnapshots.at(-1);
  expect(query).toBeDefined();
  return query!;
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!valueSetter) throw new Error("HTMLInputElement.value setter is unavailable");
  valueSetter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function changeSearch(value: string) {
  await act(async () => {
    setNativeInputValue(searchInput(), value);
  });
}

async function advanceDebounce(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

function expectNoMutationCalls() {
  expect(mockState.addItem).not.toHaveBeenCalled();
  expect(mockState.addItems).not.toHaveBeenCalled();
  expect(mockState.updateItem).not.toHaveBeenCalled();
  expect(mockState.updateItemWithSync).not.toHaveBeenCalled();
  expect(mockState.deleteItem).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;

  mockState.inventory = [...resolvedInventory];
  mockState.summary = { ...resolvedSummary };
  mockState.pagination = { total: 17, totalPages: 1 };
  mockState.isLoading = false;
  mockState.isSummaryLoading = false;
  mockState.isRefreshing = false;
  mockState.hasQueryError = false;
  mockState.retryQueries = vi.fn();
  mockState.querySnapshots = [];
  mockState.addItem = vi.fn();
  mockState.addItems = vi.fn();
  mockState.updateItem = vi.fn();
  mockState.updateItemWithSync = vi.fn();
  mockState.deleteItem = vi.fn();

  // Admin exposes the real import/create controls without needing a permission query response.
  sessionStorage.setItem("authOpenId", "inventory-search-regression");
  sessionStorage.setItem("authRole", "admin");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("inventory search focus and query-state regressions", () => {
  it("keeps one focused controlled search node through rapid text, loading, summary loading, refetch, error, and recovery", async () => {
    await render();
    const originalInput = searchInput();
    originalInput.focus();

    for (const value of ["آ", "آي", "آيفون"]) {
      await changeSearch(value);
      expect(searchInput()).toBe(originalInput);
      expect(searchInput().value).toBe(value);
      expect(document.activeElement).toBe(originalInput);
    }

    await advanceDebounce(200);
    expect(lastQuery()).toMatchObject({ page: 1, search: "آيفون" });

    mockState.isLoading = true;
    await rerender();
    expect(searchInput()).toBe(originalInput);
    expect(document.activeElement).toBe(originalInput);

    mockState.isLoading = false;
    mockState.isSummaryLoading = true;
    await rerender();
    expect(searchInput()).toBe(originalInput);
    expect(document.activeElement).toBe(originalInput);

    mockState.isSummaryLoading = false;
    mockState.isRefreshing = true;
    await rerender();
    expect(searchInput()).toBe(originalInput);
    expect(document.activeElement).toBe(originalInput);

    mockState.isRefreshing = false;
    mockState.hasQueryError = true;
    await rerender();
    expect(searchInput()).toBe(originalInput);
    expect(document.activeElement).toBe(originalInput);

    mockState.hasQueryError = false;
    mockState.inventory = [...resolvedInventory];
    await rerender();
    expect(searchInput()).toBe(originalInput);
    expect(searchInput().value).toBe("آيفون");
    expect(document.activeElement).toBe(originalInput);
    expect(container?.textContent).toContain("نتيجة مؤكدة");
    expectNoMutationCalls();
  });

  it("cancels stale bursts through 199ms and sends only the latest draft at 200ms", async () => {
    await render();
    mockState.querySnapshots = [];

    await changeSearch("ا");
    await advanceDebounce(199);
    expect(mockState.querySnapshots.some((query) => query.search === "ا")).toBe(false);

    await changeSearch("ابل");
    await advanceDebounce(199);
    expect(mockState.querySnapshots.some((query) => query.search === "ا")).toBe(false);
    expect(mockState.querySnapshots.some((query) => query.search === "ابل")).toBe(false);

    await advanceDebounce(1);
    expect(mockState.querySnapshots.filter((query) => query.search).map((query) => query.search)).toEqual(["ابل"]);
    expect(lastQuery()).toMatchObject({ page: 1, search: "ابل" });
    expectNoMutationCalls();
  });

  it("keeps the resolved search until the clear debounce completes, then queries undefined", async () => {
    await render();
    await changeSearch("جراب");
    await advanceDebounce(200);
    expect(lastQuery()).toMatchObject({ search: "جراب" });

    await changeSearch("");
    expect(searchInput().value).toBe("");
    await advanceDebounce(199);
    expect(lastQuery()).toMatchObject({ search: "جراب" });

    await advanceDebounce(1);
    expect(lastQuery()).toMatchObject({ page: 1, search: undefined });
    expectNoMutationCalls();
  });

  it("resets the page on filters and draft search while keeping the debounced request values coherent", async () => {
    mockState.pagination = { total: 150, totalPages: 3 };
    await render();

    await act(async () => buttonWithText("التالي").click());
    expect(lastQuery()).toMatchObject({ page: 2, productType: undefined, search: undefined });

    await act(async () => buttonWithText("هواتف").click());
    expect(lastQuery()).toMatchObject({ page: 1, productType: "phone", search: undefined });

    await act(async () => buttonWithText("التالي").click());
    expect(lastQuery()).toMatchObject({ page: 2, productType: "phone", search: undefined });

    await changeSearch("iphone");
    expect(lastQuery()).toMatchObject({ page: 1, productType: "phone", search: undefined });
    await advanceDebounce(200);
    expect(lastQuery()).toMatchObject({ page: 1, productType: "phone", search: "iphone" });
    expectNoMutationCalls();
  });

  it("hides stale rows and list counts without claiming an empty result during list loading", async () => {
    mockState.inventory = [...staleInventory];
    mockState.pagination = { total: 17, totalPages: 3 };
    mockState.isLoading = true;
    await render();

    const panel = listPanel();
    expect(panel.textContent).not.toContain("صف قديم لا يجوز عرضه");
    expect(panel.textContent).not.toContain("17 عنصر");
    expect(panel.textContent).not.toContain("لا توجد عناصر");
    expect(container?.textContent).not.toContain("عرض 1 - 17 من 17 عنصر");
    expect(container?.querySelector('[data-operational-query-state="loading"]')?.textContent).toMatch(/جار.*تحديث/);
    expect(container?.querySelector("details")?.textContent).not.toContain("4,100,000 IQD");
    expectNoMutationCalls();
  });

  it("hides stale rows, counts, empty state, and pagination during summary loading", async () => {
    mockState.inventory = [...staleInventory];
    mockState.pagination = { total: 17, totalPages: 3 };
    mockState.isSummaryLoading = true;
    await render();

    const panel = listPanel();
    expect(panel.textContent).not.toContain("صف قديم لا يجوز عرضه");
    expect(panel.textContent).not.toContain("17 عنصر");
    expect(panel.textContent).not.toContain("لا توجد عناصر");
    expect(container?.textContent).not.toContain("عرض 1 - 17 من 17 عنصر");
    expect(container?.querySelector('[data-operational-query-state="loading"]')?.textContent).toMatch(/جار.*تحديث/);
    expectNoMutationCalls();
  });

  it("hides stale rows, counts, empty state, and pagination during a refetch", async () => {
    mockState.inventory = [...staleInventory];
    mockState.pagination = { total: 17, totalPages: 3 };
    mockState.isRefreshing = true;
    await render();

    const panel = listPanel();
    expect(panel.textContent).not.toContain("صف قديم لا يجوز عرضه");
    expect(panel.textContent).not.toContain("17 عنصر");
    expect(panel.textContent).not.toContain("لا توجد عناصر");
    expect(container?.textContent).not.toContain("عرض 1 - 17 من 17 عنصر");
    expect(container?.querySelector('[data-operational-query-state="loading"]')?.textContent).toMatch(/جار.*تحديث/);
    expectNoMutationCalls();
  });

  it("shows a localized error in the stable page, hides stale data and recovers without losing the draft", async () => {
    mockState.inventory = [...staleInventory];
    mockState.pagination = { total: 17, totalPages: 3 };
    mockState.hasQueryError = true;
    await render();

    const stableInput = searchInput();
    stableInput.focus();
    await changeSearch("استعادة");
    expect(searchInput()).toBe(stableInput);
    expect(searchInput().value).toBe("استعادة");
    expect(document.activeElement).toBe(stableInput);

    const panel = listPanel();
    expect(panel.textContent).not.toContain("صف قديم لا يجوز عرضه");
    expect(panel.textContent).not.toContain("17 عنصر");
    expect(panel.textContent).not.toContain("لا توجد عناصر");
    expect(container?.textContent).not.toContain("عرض 1 - 17 من 17 عنصر");
    expect(container?.querySelector('[data-operational-query-state="error"]')?.textContent).toContain("تعذر");

    await act(async () => buttonWithText("إعادة المحاولة").click());
    expect(mockState.retryQueries).toHaveBeenCalledTimes(1);

    mockState.hasQueryError = false;
    mockState.inventory = [...resolvedInventory];
    mockState.pagination = { total: 1, totalPages: 1 };
    await rerender();
    await advanceDebounce(200);
    expect(searchInput()).toBe(stableInput);
    expect(searchInput().value).toBe("استعادة");
    expect(document.activeElement).toBe(stableInput);
    expect(container?.textContent).toContain("نتيجة مؤكدة");
    expect(container?.querySelector('[data-operational-query-state="error"]')).toBeNull();
    expectNoMutationCalls();
  });

  it("shows zero and the empty state only after a resolved authoritative empty result", async () => {
    mockState.inventory = [];
    mockState.summary = { ...emptySummary };
    mockState.pagination = { total: 0, totalPages: 0 };
    await render();

    const panel = listPanel();
    expect(panel.textContent).toContain("0 عنصر");
    expect(panel.textContent).toContain("لا توجد عناصر");
    expect(container?.querySelector('[data-operational-query-state]')).toBeNull();
    expect(container?.textContent).not.toContain("عرض 1 -");
    expectNoMutationCalls();
  });

  it("blocks import and create controls during pending and error states without calling mutations", async () => {
    mockState.isLoading = true;
    await render();

    expect(buttonWithText("إضافة عنصر").disabled).toBe(true);
    expect(container?.querySelector<HTMLInputElement>('input[aria-label="استيراد ملف المخزون"]')?.disabled).toBe(true);
    await act(async () => buttonWithText("إضافة عنصر").click());
    expect(container?.textContent).not.toContain("إضافة للمخزون");
    expectNoMutationCalls();

    mockState.isLoading = false;
    mockState.hasQueryError = true;
    await rerender();
    expect(buttonWithText("إضافة عنصر").disabled).toBe(true);
    expect(container?.querySelector<HTMLInputElement>('input[aria-label="استيراد ملف المخزون"]')?.disabled).toBe(true);
    expectNoMutationCalls();
  });
});
