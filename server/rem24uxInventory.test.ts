/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => ({ supplier: [] as any[], model: [] as any[], color: [] as any[] }));
vi.mock("@/components/SupplierCombobox", async importOriginal => {
  const original = await importOriginal<typeof import("@/components/SupplierCombobox")>();
  return { SupplierCombobox: (props: any) => { capture.supplier.push(props); return createElement(original.SupplierCombobox, props); } };
});
vi.mock("@/components/ModelCombobox", async importOriginal => {
  const original = await importOriginal<typeof import("@/components/ModelCombobox")>();
  return { ModelCombobox: (props: any) => { capture.model.push(props); return createElement(original.ModelCombobox, props); } };
});
vi.mock("@/components/ColorCombobox", async importOriginal => {
  const original = await importOriginal<typeof import("@/components/ColorCombobox")>();
  return { ColorCombobox: (props: any) => { capture.color.push(props); return createElement(original.ColorCombobox, props); } };
});
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { inventoryView: true, inventoryManage: true, reportsView: false }, isAdmin: false }) }));
vi.mock("@/hooks/useInventoryStore", () => ({ useInventoryStore: () => ({
  inventory: [], summary: { phones: 0, accessories: 0, spareParts: 0, totalItems: 0, totalCostDinar: 0, totalSaleValueDinar: 0 },
  pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
  isLoading: false, isSummaryLoading: false, isRefreshing: false, hasQueryError: false, retryQueries: vi.fn(),
  addItem: vi.fn(), addItems: vi.fn(), isCreating: false, isUpdating: false, updateItem: vi.fn(), updateItemWithSync: vi.fn(), deleteItem: vi.fn(),
}) }));
vi.mock("@/hooks/useSuppliersStore", () => ({ useSuppliersStore: () => ({ suppliers: [{ id: "synthetic-supplier", name: "مورد اصطناعي", preferredCurrency: "IQD" }] }) }));
vi.mock("@/lib/navigationLeaveGuard", () => ({ useWorkspaceLeaveGuard: () => undefined }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, key) {
    if (key === "useQuery") return () => ({ data: path === "lowStockAlerts.count" ? 0 : path === "lowStockAlerts.list" ? [] : {}, isError: false, isLoading: false, isFetching: false, refetch: vi.fn() });
    if (key === "useMutation") return () => ({ mutate: vi.fn(), isPending: false });
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return vi.fn();
    return node(path ? `${path}.${String(key)}` : String(key));
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));

import Inventory from "@/pages/Inventory";
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  capture.supplier.length = capture.model.length = capture.color.length = 0;
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function openInventoryForms(count = 1) {
  await act(async () => root.render(createElement(React.Fragment, {}, ...Array.from({ length: count }, (_, key) => createElement(Inventory, { key })))));
  const add = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-inventory-add-item]"));
  expect(add).toHaveLength(count);
  for (const button of add) await act(async () => button.click());
}

describe("XM-11-04 Inventory caller contract only; shared trigger forwarding requires parent integration", () => {
  it("passes label, target and required semantics without changing callbacks or selected values", async () => {
    await openInventoryForms();
    for (const field of ["supplier", "model", "color"] as const) {
      const props = capture[field].at(-1); expect(props).toBeDefined();
      const label = document.getElementById(props["aria-labelledby"]);
      expect(label?.tagName).toBe("LABEL"); expect(label?.getAttribute("for")).toBe(props.id);
      expect(label?.textContent).toContain({ supplier: "المورد", model: "الموديل", color: "اللون" }[field]);
      expect(props.value).toBe(""); expect(typeof props.onValueChange).toBe("function");
      expect(props["aria-required"]).toBe(field === "color" ? undefined : true);
    }
    expect(capture.supplier.at(-1).suppliers[0].id).toBe("synthetic-supplier");
    expect(capture.model.at(-1).models.length).toBeGreaterThan(0);
    expect(capture.color.at(-1).colors.length).toBeGreaterThan(0);
  });
  it("creates distinct stable selector ids for concurrently mounted Inventory instances", async () => {
    await openInventoryForms(2);
    const fields = ["supplier", "model", "color"] as const;
    const all = fields.flatMap(field => [...new Set(capture[field].map(props => props.id))]);
    expect(all).toHaveLength(6); expect(new Set(all).size).toBe(6);
    for (const field of fields) {
      const unique = [...new Map(capture[field].map(props => [props.id, props])).values()];
      expect(unique).toHaveLength(2);
      for (const props of unique) expect(document.getElementById(props["aria-labelledby"])).not.toBeNull();
    }
  });
});
