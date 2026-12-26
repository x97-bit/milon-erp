/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  item: {} as Record<string, any>, manage: true,
  update: vi.fn(), add: vi.fn(), count: vi.fn(), refetch: vi.fn(), success: vi.fn(), error: vi.fn(), fetch: vi.fn(),
  reconcile: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { accessoriesManage: state.manage, salesAdd: false }, isAdmin: false }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/accessories", vi.fn()] }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => h("main", null, children),
  CounterPageHeader: ({ title, actions }: any) => h("header", null, title, actions),
  CounterPanel: ({ title, children }: any) => h("section", null, title, children),
  CounterToolbar: ({ children }: any) => h("div", null, children),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? h("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children }: any) => h("div", null, children),
  DialogHeader: ({ children }: any) => h("div", null, children),
  DialogTitle: ({ children }: any) => h("h2", null, children),
  useDialogComposition: () => ({ justEndedComposing: () => false, setComposing: vi.fn(), markCompositionEnd: vi.fn() }),
}));
vi.mock("@/components/SearchableSelect", () => ({ SearchableSelect: ({ options, value, onValueChange }: any) => h("select", { value, onChange: (event: any) => onValueChange(event.target.value) }, options.map((option: any) => h("option", { key: option.value, value: option.value }, option.label))) }));
function mutation(write: any, options?: any) {
  return {
    isPending: false,
    mutate: (payload: any) => write(payload),
    mutateAsync: async (payload: any) => {
      try { const result = await write(payload); options?.onSuccess?.(result); return result; }
      catch (error) { options?.onError?.(error); throw error; }
    },
  };
}
vi.mock("@/lib/trpc", () => ({ trpc: {
  accessories: {
    categories: { list: { useQuery: () => ({ data: [{ id: "category-a", name: "Cases", nameAr: "أغلفة" }] }) } },
    inventory: {
      reconcile: { useMutation: (options: any) => mutation(state.reconcile, options) },
      list: { useQuery: () => ({ data: [state.item], isLoading: false, refetch: state.refetch }) },
      stats: { useQuery: () => ({ data: { totalItems: 1, totalValue: 500, lowStockCount: 0, outOfStockCount: 0 } }) },
      lowStock: { useQuery: () => ({ data: [] }) },
      create: { useMutation: (options: any) => mutation(vi.fn(), options) },
      update: { useMutation: (options: any) => mutation(state.update, options) },
      delete: { useMutation: (options: any) => mutation(vi.fn(), options) },
      addStock: { useMutation: (options: any) => mutation(state.add, options) },
      stockCount: { useMutation: (options: any) => mutation(state.count, options) },
    },
    sales: { create: { useMutation: (options: any) => mutation(vi.fn(), options) } },
  },
} }));
import Accessories from "@/pages/Accessories";
import { DisplayLocaleContext } from "@/lib/displayCopy";
let root: Root, container: HTMLDivElement;
async function render(locale: "ar" | "en" | "ckb" = "ar") { await act(async () => root.render(h(DisplayLocaleContext.Provider, { value: locale }, h(Accessories)))); }
const dialog = () => document.querySelector('[role="dialog"]')!;
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent?.trim() === text)!;
async function click(node: HTMLElement) { expect(node).toBeTruthy(); await act(async () => node.click()); }
async function openEdit() { await click(document.querySelector<HTMLButtonElement>('[aria-label="تعديل Synthetic case"]')!); }
async function type(node: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() { await act(async () => { dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }

beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", state.fetch);
  state.fetch.mockImplementation(() => { throw new Error("Network forbidden"); });
  state.item = { id: "item-a", name: "Synthetic case", categoryId: "category-a", quantity: 5, minQuantity: 1, purchasePriceDinar: 100, salePriceDinar: 200, status: "active" };
  state.manage = true; state.count.mockReset().mockResolvedValue({ success: true });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); expect(state.fetch).not.toHaveBeenCalled(); expect(state.reconcile).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("release1221 accessory stock UI contracts", () => {
  it("saves the name draft opened at 5 without sending quantity after the list becomes 7", async () => {
    await render(); await openEdit();
    const name = dialog().querySelector<HTMLInputElement>('input:not([type="number"])')!;
    await type(name, "Renamed case");
    state.item = { ...state.item, quantity: 7 }; await render();
    const stock = Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type="number"]')).find(node => node.readOnly)!;
    expect(stock).toBeTruthy(); expect(stock.value).toBe("5");
    expect(dialog().textContent).toContain("حفظ الوصف لا يغيّر الكمية");
    await submit();
    expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ id: "item-a", name: "Renamed case" }));
    expect(state.update.mock.calls[0][0]).not.toHaveProperty("quantity"); expect(state.count).not.toHaveBeenCalled(); expect(state.add).not.toHaveBeenCalled();
  });
  it("retains the existing explicit add-stock flow rather than routing an increase through metadata", async () => {
    await render(); await click(document.querySelector<HTMLButtonElement>('[aria-label="إضافة كمية إلى Synthetic case"]')!);
    const quantity = dialog().querySelector<HTMLInputElement>('input[type="number"]')!;
    await type(quantity, "2"); await submit();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenCalledWith({ id: "item-a", quantity: 2, purchasePriceDinar: 100 });
    expect(state.update).not.toHaveBeenCalled(); expect(state.count).not.toHaveBeenCalled();
  });
  it("opens a distinct physical count with the captured expected quantity, without saving metadata", async () => {
    await render(); await openEdit(); await click(button("جرد الكمية"));
    expect(dialog().textContent).toContain("الكمية المتوقعة عند فتح الجرد: 5");
    expect(dialog().textContent).toContain("ليس شراءً أو حركة مالية");
    await type(document.getElementById("accessory-physical-quantity") as HTMLInputElement, "3"); await submit();
    expect(state.count).toHaveBeenCalledTimes(1);
    expect(state.count).toHaveBeenCalledWith({ id: "item-a", expectedQuantity: 5, quantity: 3 });
    expect(state.update).not.toHaveBeenCalled(); expect(state.refetch).toHaveBeenCalledTimes(1); expect(state.success).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("blocks overlapping stock submissions and reports success only after resolution", async () => {
    let resolve!: (value: any) => void;
    state.count.mockImplementation(() => new Promise(accept => { resolve = accept; }));
    await render(); await openEdit(); await click(button("جرد الكمية"));
    await type(document.getElementById("accessory-physical-quantity") as HTMLInputElement, "6"); await submit(); await submit();
    expect(state.count).toHaveBeenCalledTimes(1); expect(state.success).not.toHaveBeenCalled(); expect(dialog()).toBeTruthy();
    await act(async () => resolve({ success: true })); expect(state.success).toHaveBeenCalledTimes(1);
  });
  it("keeps a conflicted draft, refreshes once and blocks retry with a stale expected quantity", async () => {
    state.count.mockRejectedValue({ data: { code: "CONFLICT" }, message: "synthetic conflict" });
    await render(); await openEdit(); await click(button("جرد الكمية"));
    await type(document.getElementById("accessory-physical-quantity") as HTMLInputElement, "2"); await submit(); await submit();
    expect(state.count).toHaveBeenCalledTimes(1); expect(state.refetch).toHaveBeenCalledTimes(1); expect(state.success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("أغلق الجرد");
    expect((document.getElementById("accessory-physical-quantity") as HTMLInputElement).value).toBe("2");
    expect(button("حفظ الجرد").disabled).toBe(true);
  });
  it("preserves input on a rejected stock write and never retries automatically", async () => {
    state.count.mockRejectedValue(new Error("Synthetic write rejected"));
    await render(); await openEdit(); await click(button("جرد الكمية"));
    await type(document.getElementById("accessory-physical-quantity") as HTMLInputElement, "4"); await submit();
    expect(state.count).toHaveBeenCalledTimes(1); expect(state.error).toHaveBeenCalledWith("Synthetic write rejected"); expect(state.success).not.toHaveBeenCalled();
    expect((document.getElementById("accessory-physical-quantity") as HTMLInputElement).value).toBe("4"); expect(state.refetch).not.toHaveBeenCalled();
  });
  it.each(["", "-1", "1.5", "2147483648"])("refuses invalid physical quantity %s before mutation", async value => {
    await render(); await openEdit(); await click(button("جرد الكمية"));
    await type(document.getElementById("accessory-physical-quantity") as HTMLInputElement, value); await submit();
    expect(state.count).not.toHaveBeenCalled(); expect(state.error).toHaveBeenCalled();
  });
  it.each([
    ["en", "Stock count", "Saving details does not change stock", "Physical quantity"],
    ["ckb", "ژماردنی کۆگا", "پاشەکەوتکردنی وردەکاری بڕ ناگۆڕێت", "بڕی ڕاستەقینە"],
  ] as const)("has scoped stock safety copy in %s", async (locale, title, note, label) => {
    await render(locale);
    await click(document.querySelector<HTMLButtonElement>('button:has(svg.lucide-pen)')!);
    expect(dialog().textContent).toContain(note); await click(button(title)); expect(dialog().textContent).toContain(label);
  });
  it("offers no stock or metadata controls to an accessories-view-only employee", async () => {
    state.manage = false; await render();
    expect(document.querySelector('[aria-label="تعديل Synthetic case"]')).toBeNull(); expect(document.querySelector('[aria-label="إضافة كمية إلى Synthetic case"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(state.update).not.toHaveBeenCalled(); expect(state.count).not.toHaveBeenCalled();
  });
});
