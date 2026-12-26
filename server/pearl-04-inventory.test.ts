/* @vitest-environment jsdom */
// Frontend-only DOM and source-contract checks. All records are synthetic test fixtures.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const state = vi.hoisted(() => ({
  permissions: { inventoryManage: true, purchasesManage: false },
  rows: [] as any[],
  refreshing: false,
  error: false,
  stockCount: vi.fn(),
  writeOff: vi.fn(),
  add: vi.fn(),
  addMany: vi.fn(),
  update: vi.fn(),
  sync: vi.fn(),
  remove: vi.fn(),
  movements: {
    data: [] as any[],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  movementQueries: [] as any[],
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions: state.permissions, isAdmin: false }),
}));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: [{ id: "supplier-test", name: "مورد اختبار" }],
  }),
}));
vi.mock("@/hooks/useInventoryStore", () => ({
  useInventoryStore: () => ({
    inventory: state.rows,
    pagination: { total: state.rows.length, totalPages: 1 },
    isLoading: false,
    isSummaryLoading: false,
    isRefreshing: state.refreshing,
    hasQueryError: state.error,
    retryQueries: vi.fn(),
    isCreating: false,
    isUpdating: false,
    summary: {
      phones: 0,
      accessories: 1,
      spareParts: 0,
      totalItems: state.rows.length,
      totalCostDinar: 0,
      totalSaleValueDinar: 0,
    },
    addItem: state.add,
    addItems: state.addMany,
    updateItem: state.update,
    updateItemWithSync: state.sync,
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
      writeOff: { useMutation: () => ({ mutate: state.writeOff, isPending: false }) },
      stockCount: {
        useMutation: () => ({ mutate: state.stockCount, isPending: false }),
      },
    },
    inventoryMovements: {
      ledger: { useQuery: () => ({ data: undefined, isFetching: false, isError: false, refetch: vi.fn() }) },
      list: {
        useQuery: (query: unknown) => {
          state.movementQueries.push(query);
          return state.movements;
        },
      },
      stats: {
        useQuery: () => ({
          data: { weeklyIn: 4, weeklyOut: 3 },
          isLoading: false,
          isFetching: false,
          isError: false,
          refetch: vi.fn(),
        }),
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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("wouter", () => ({
  Link: ({ href, children }: any) => createElement("a", { href }, children),
}));

import Inventory from "@/pages/Inventory";
import InventoryMovements from "@/pages/InventoryMovements";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
function element(Page: React.ComponentType) {
  return createElement(WorkspaceLocaleProvider, null, createElement(Page));
}
async function render(Page: React.ComponentType = Inventory) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(element(Page)));
}
async function rerender(Page: React.ComponentType = Inventory) {
  await act(async () => root!.render(element(Page)));
}
async function click(selector: string) {
  const node = document.querySelector<HTMLButtonElement>(selector);
  expect(node).not.toBeNull();
  await act(async () => node!.click());
}
function detail() {
  return container!.querySelector<HTMLElement>("#pearl-inventory-detail")!;
}
function assertNoWrite() {
  for (const mutation of [
    state.stockCount,
    state.writeOff,
    state.add,
    state.addMany,
    state.update,
    state.sync,
    state.remove,
  ])
    expect(mutation).not.toHaveBeenCalled();
}
async function input(node: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  state.permissions = { inventoryManage: true, purchasesManage: false };
  state.rows = [
    {
      id: "zero-test",
      name: "قطعة صفر",
      productType: "spare_part",
      quantity: 0,
      reservedQuantity: 0,
      supplierId: "supplier-test",
      status: "in_stock",
      salePriceDinar: 0,
    },
    {
      id: "one-test",
      name: "قطعة واحدة",
      productType: "accessory",
      quantity: 1,
      reservedQuantity: 1,
      supplierId: "supplier-test",
      status: "in_stock",
      salePriceDinar: 1000,
    },
  ];
  state.refreshing = false;
  state.error = false;
  state.movements = {
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  };
  state.movementQueries = [];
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

describe("Pearl inventory registry and read-only context", () => {
  it.each([
    ["قطعة صفر", "0", "0"],
    ["قطعة واحدة", "1", "1"],
  ])(
    "shows registered and reserved quantities separately for %s without deriving stock",
    async (name, registered, reserved) => {
      await render();
      await click(`button[aria-label="تفاصيل ${name}"]`);
      expect(
        detail().querySelector("[data-pearl-registered-quantity]")?.textContent
      ).toBe(registered);
      expect(
        detail().querySelector("[data-pearl-reserved-quantity]")?.textContent
      ).toBe(reserved);
      expect(detail().textContent).toContain("متوفر");
      expect(detail().querySelector("input, select, textarea")).toBeNull();
      expect(detail().textContent).toContain("لا تعديل للكمية من التفاصيل");
      expect(document.activeElement).toBe(detail().querySelector("h2"));
      assertNoWrite();
    }
  );

  it("does not render stale detail fields during refresh, error, or when the selected ID leaves this exact page", async () => {
    await render();
    await click('button[aria-label="تفاصيل قطعة واحدة"]');
    state.refreshing = true;
    await rerender();
    expect(detail().querySelector("dl")).toBeNull();
    expect(detail().textContent).not.toContain("1,000");
    state.refreshing = false;
    state.error = true;
    await rerender();
    expect(detail().querySelector("dl")).toBeNull();
    expect(detail().textContent).toContain("غير متاحة");
    state.error = false;
    state.rows = [state.rows[0]];
    await rerender();
    expect(detail().textContent).toContain("غير ظاهر في الصفحة الحالية");
    expect(detail().querySelector("[data-inventory-actions]")).toBeNull();
    assertNoWrite();
  });

  it("keeps inventoryView detail read-only and returns focus to the same mounted search on close", async () => {
    state.permissions.inventoryManage = false;
    await render();
    const search = container!.querySelector<HTMLInputElement>(
      "#pearl-inventory-search"
    )!;
    await click('button[aria-label="تفاصيل قطعة صفر"]');
    expect(detail().querySelector("[data-inventory-actions]")).toBeNull();
    await click('button[aria-label="إغلاق تفاصيل العنصر"]');
    expect(container!.querySelector("#pearl-inventory-search")).toBe(search);
    expect(document.activeElement).toBe(search);
    assertNoWrite();
  });

  it("preserves zero in the existing readonly edit field and keeps the no-quantity-edit hint", async () => {
    await render();
    await click('button[aria-label="تعديل قطعة صفر"]');
    const quantity = document.getElementById(
      "inventory-item-quantity"
    ) as HTMLInputElement;
    expect(quantity.value).toBe("0");
    expect(quantity.readOnly).toBe(true);
    expect(quantity.getAttribute("aria-describedby")).toBe(
      "inventory-item-quantity-hint"
    );
    expect(
      document.getElementById("inventory-item-quantity-hint")?.textContent
    ).toContain("ليس من التعديل");
    assertNoWrite();
  });

  it("uses the shared English locale for the actual registry, details and permitted actions", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    await render();
    expect(document.documentElement.dir).toBe("ltr");
    expect(container!.querySelector("h1")?.textContent).toBe("Inventory");
    expect(
      container!.querySelector(
        '[aria-label="Search inventory by name, model or IMEI"]'
      )
    ).not.toBeNull();
    await click('button[aria-label="Details قطعة صفر"]');
    expect(detail().textContent).toContain("Registered quantity");
    expect(detail().textContent).toContain("Reserved for maintenance");
    expect(detail().textContent).toContain("Read only");
    expect(
      detail().querySelector('button[aria-label="Edit قطعة صفر"]')
    ).not.toBeNull();
    assertNoWrite();
  });
});

describe("Pearl movement registry", () => {
  it("keeps one focused search through request, error and recovery, without rendering cached records", async () => {
    state.movements.data = [
      {
        id: "movement-test",
        productName: "سجل مؤكّد",
        movementDate: "2026-11-21",
        movementType: "in",
        quantity: 1,
        notes: "ملاحظة طويلة ظاهرة",
      },
    ];
    await render(InventoryMovements);
    const search = container!.querySelector<HTMLInputElement>(
      "#pearl-movement-search"
    )!;
    search.focus();
    await input(search, "سجل");
    for (const phase of ["loading", "refresh", "error", "ready"]) {
      state.movements.isLoading = phase === "loading";
      state.movements.isFetching = phase === "refresh";
      state.movements.isError = phase === "error";
      await rerender(InventoryMovements);
      expect(container!.querySelector("#pearl-movement-search")).toBe(search);
      expect(search.value).toBe("سجل");
      expect(document.activeElement).toBe(search);
      if (phase !== "ready") {
        expect(container!.textContent).not.toContain("سجل مؤكّد");
        expect(container!.textContent).not.toContain("لا توجد حركات مسجلة");
      }
    }
    expect(container!.textContent).toContain("سجل مؤكّد");
    expect(container!.textContent).toContain("ملاحظة طويلة ظاهرة");
    expect(state.movementQueries.at(-1)).toEqual({
      limit: 100,
      movementType: undefined,
      dateFrom: undefined,
      dateTo: undefined,
    });
    assertNoWrite();
  });

  it("shows English filters and explicit loaded-query/weekly-indicator scope", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    await render(InventoryMovements);
    expect(container!.textContent).toContain("Inventory movement history");
    expect(container!.textContent).toContain(
      "Search covers loaded movements only; the query limit is 100 movements."
    );
    expect(container!.textContent).toContain("independent of these filters");
    expect(
      container!.querySelector('[aria-label="Movement type"]')
    ).not.toBeNull();
    assertNoWrite();
  });
});

it("uses only the owned Pearl stylesheet and does not introduce availability calculations or a detail input", () => {
  const source = readFileSync(
    resolve("client/src/pages/Inventory.tsx"),
    "utf8"
  );
  const css = readFileSync(
    resolve("client/src/styles/pearl-04-inventory.css"),
    "utf8"
  );
  expect(source).toContain('import "@/styles/pearl-04-inventory.css"');
  expect(source).not.toMatch(
    /availableQuantity|quantity\s*-\s*.*reservedQuantity/
  );
  expect(css).toContain("inset-inline-start");
  expect(css).toContain("safe-area-inset-bottom");
  expect(css).toContain("prefers-reduced-motion");
  expect(css).not.toMatch(/#b65422|#fffdfa|#6e675d/i);
});
