/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savePurchasesInOrder } from "@/lib/orderedPurchaseSave";

const fixtureSupplier = {
  id: "synthetic-supplier",
  name: "SYNTHETIC supplier",
  preferredCurrency: "IQD",
  balanceIQD: 9000,
  balanceUSD: 0,
};
const mock = vi.hoisted(() => {
  const query = (data: unknown) => ({
    data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(),
  });
  return {
    purchases: query({ items: [] as any[], pagination: { page: 1, limit: 50, totalPages: 1, total: 0 } }),
    suppliers: query([] as any[]),
    payments: query([]),
    technicians: query([]),
    write: vi.fn(),
    purchaseQuery: vi.fn(),
  };
});
function mutation() { return { mutate: mock.write, mutateAsync: mock.write, isPending: false }; }
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { purchasesManage: true, suppliersManage: true, purchasesView: true, debtsManage: true } }) }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    unified: {
      capabilities: { useQuery: () => ({ data: { enabled: false, write: false, visible: [] }, isError: false }) },
      search: { useQuery: (_input: unknown, options: { enabled: boolean }) => {
        if (options.enabled) throw new Error('Unexpected unified search with feature disabled');
        return { data: undefined, isFetching: false };
      } },
    },
    useUtils: () => ({ inventory: { invalidate: vi.fn() }, trash: { invalidate: vi.fn() } }),
  // SupplierPurchases now reads grants for its «عرض التقرير» link (no grants by default).
  permissions: { get: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: () => undefined }) } },
    supplierPurchases: {
      list: { useQuery: (input: unknown) => { mock.purchaseQuery(input); return mock.purchases; } },
      create: { useMutation: mutation },
      update: { useMutation: mutation },
      delete: { useMutation: mutation },
      sendToMaintenance: { useMutation: mutation },
    },
    suppliers: {
      list: { useQuery: () => mock.suppliers },
      create: { useMutation: mutation },
      update: { useMutation: mutation },
      delete: { useMutation: mutation },
    },
    supplierPayments: {
      list: { useQuery: () => mock.payments },
      create: { useMutation: mutation },
    },
    maintenance: { technicians: { useQuery: () => mock.technicians } },
  },
}));
vi.mock("@/lib/scanSounds", () => ({
  playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("framer-motion", () => ({
  motion: { div: ({ children, initial, animate, exit, transition, ...props }: any) => createElement("div", props, children) },
  AnimatePresence: ({ children }: any) => children,
}));
// Buttons intentionally do not dispatch form change: these represent callback-only UI controls.
vi.mock("@/components/SupplierCombobox", () => ({
  SupplierCombobox: ({ value, onValueChange }: any) => createElement("button", {
    type: "button", "data-fixture": "supplier", "data-value": value,
    onClick: () => onValueChange("synthetic-supplier"),
  }, "Choose fixture supplier"),
}));
vi.mock("@/components/ModelCombobox", () => ({
  ModelCombobox: ({ value, onValueChange }: any) => createElement("button", {
    type: "button", "data-fixture": "model", "data-value": value,
    onClick: () => onValueChange("SYNTHETIC model"),
  }, "Choose fixture model"),
}));
vi.mock("@/components/ColorCombobox", () => ({
  ColorCombobox: ({ value, onValueChange }: any) => createElement("button", {
    type: "button", "data-fixture": "color", "data-value": value,
    onClick: () => onValueChange("SYNTHETIC color"),
  }, "Choose fixture color"),
}));
vi.mock("@/components/ImageUpload", () => ({
  ImageUpload: ({ value, onChange }: any) => createElement("button", {
    type: "button", "data-fixture": "image", "data-value": value || "",
    onClick: () => onChange("https://synthetic.example.invalid/image.png"),
  }, "Choose fixture image"),
}));

import SupplierPurchases from "@/pages/SupplierPurchases";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root;
let container: HTMLDivElement;
const button = (label: string, parent: ParentNode = document) =>
  Array.from(parent.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.trim() === label)!;
const purchaseDialog = () => document.querySelector<HTMLElement>(".workspace-v7-purchase-dialog")!;
async function render(english = true) {
  localStorage.setItem("milon-workspace-locale", english ? "en" : "ar");
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(SupplierPurchases))));
}
async function click(element: HTMLElement) { await act(async () => element.click()); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  mock.purchases.data = { items: [], pagination: { page: 1, limit: 50, totalPages: 1, total: 0 } };
  mock.suppliers.data = [fixtureSupplier];
  for (const query of [mock.purchases, mock.suppliers, mock.payments, mock.technicians]) {
    query.isError = query.isFetching = query.isLoading = false;
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("SupplierPurchases v8 bounded UI", () => {
  it.each(["supplier", "model", "color", "image"])("keeps a callback-only %s draft when cancelling the discard confirmation, without writing", async control => {
    await render();
    await click(button("Add product"));
    const input = purchaseDialog().querySelector<HTMLElement>(`[data-fixture="${control}"]`)!;
    await click(input);
    const value = input.getAttribute("data-value");
    expect(value).toBeTruthy();
    await click(button("Cancel", purchaseDialog()));
    const discard = document.querySelector('[role="alertdialog"]')!;
    expect(discard).not.toBeNull();
    expect(purchaseDialog()).not.toBeNull();
    await click(button("متابعة التعديل", discard));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(purchaseDialog().querySelector(`[data-fixture="${control}"]`)?.getAttribute("data-value")).toBe(value);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("keeps the existing clean-cancel policy for a new untouched purchase", async () => {
    await render();
    await click(button("Add product"));
    await click(button("Cancel", purchaseDialog()));
    expect(purchaseDialog()).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(mock.write).not.toHaveBeenCalled();
  });

  it.each([true, false])("renders localized current-page scope and an accessible nine-column table (English=%s)", async english => {
    await render(english);
    expect(container.querySelector('[data-milon-page="SupplierPurchases"]')?.getAttribute("dir")).toBe(english ? "ltr" : "rtl");
    expect(container.querySelector("#milon-v8-purchase-filter-scope")?.textContent).toContain(english ? "current page" : "الصفحة الحالية");
    expect(container.textContent).toContain(english ? "visible records" : "سجلات ظاهرة");
    const table = container.querySelector(".pearl05-purchase-table")!;
    expect(table.querySelector("caption")?.textContent).toContain(english ? "current page" : "الصفحة الحالية");
    expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(9);
    expect(table.querySelector('th[aria-sort="descending"]')?.textContent).toContain(english ? "Date" : "التاريخ");
    expect(table.parentElement?.getAttribute("tabindex")).toBe("0");
    expect(table.parentElement?.getAttribute("aria-describedby")).toBe("milon-v8-purchase-scroll-note");
    expect(mock.purchaseQuery).toHaveBeenLastCalledWith({ page: 1, limit: 50, search: undefined });
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("preserves the v7 search node and suppresses stale money/actions during background refresh", async () => {
    await render();
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search purchases"]')!;
    search.focus();
    mock.purchases.isFetching = true;
    await render();
    expect(container.querySelector('input[aria-label="Search purchases"]')).toBe(search);
    expect(document.activeElement).toBe(search);
    expect(container.querySelector(".pearl05-page-summary")).toBeNull();
    expect(container.querySelector('[data-availability-state]')).toBeNull();
    expect(container.textContent).toContain("Verifying records");
    expect(button("Add product").disabled).toBe(true);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("preserves awaited ordered-save rejection semantics, immutable payloads and unconfirmed draft rows", async () => {
    const rows = Object.freeze([
      Object.freeze({ id: "first", imei: "000000000000001", priceOriginal: 1000, purchaseCurrency: "IQD" }),
      Object.freeze({ id: "uncertain", imei: "000000000000002", priceOriginal: 1000, purchaseCurrency: "IQD" }),
      Object.freeze({ id: "unsent", imei: "000000000000003", priceOriginal: 1000, purchaseCurrency: "IQD" }),
    ]);
    const before = JSON.stringify(rows);
    let resolveFirst!: (value: unknown) => void;
    const first = new Promise(resolve => { resolveFirst = resolve; });
    const error = new Error("Unconfirmed synthetic outcome");
    const save = vi.fn().mockImplementationOnce(() => first).mockRejectedValueOnce(error);
    const confirmed: string[] = [];
    const done = savePurchasesInOrder(rows, save, id => confirmed.push(id));
    const rejection = expect(done).rejects.toBe(error);
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(confirmed).toEqual([]);
    resolveFirst({ id: "saved" });
    await rejection;
    expect(save.mock.calls.map(([payload]) => payload)).toEqual([rows[0], rows[1]]);
    expect(confirmed).toEqual(["first"]);
    expect(rows.filter(row => !confirmed.includes(row.id)).map(row => row.id)).toEqual(["uncertain", "unsent"]);
    expect(JSON.stringify(rows)).toBe(before);
    expect(save).toHaveBeenCalledTimes(2);
  });
});
