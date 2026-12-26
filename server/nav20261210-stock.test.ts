import * as React from "react";
import { act, createElement as h } from "react";
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Root } from "react-dom/client";

const state = vi.hoisted(() => {
  const query = (data: any) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  return {
    businessSettings: query({}),
    permissions: { purchasesView: true, suppliersView: true, purchasesManage: false, suppliersManage: false, inventoryManage: false, debtsManage: false } as Record<string, boolean>,
    suppliers: query([]), inventory: query({ items: [], pagination: null }), summary: query({}),
    purchases: query({ items: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1, hasNext: false, hasPrev: false } }),
    payments: query([]), technicians: query([]), imei: query({ taken: false }),
    write: vi.fn(), invalidate: vi.fn(), success: vi.fn(), error: vi.fn(), fetch: vi.fn(),
    purchaseQuery: vi.fn(), statementQuery: vi.fn(), capabilitiesQuery: vi.fn(),
    capabilities: query({ enabled: false, visible: [], roles: [] }),
  };
});
function mutation(options?: any) {
  const mutateAsync = async (payload: any) => { const result = await state.write(payload); await options?.onSuccess?.(result); return result; };
  return { mutateAsync, mutate: (payload: any) => { void mutateAsync(payload).catch(error => options?.onError?.(error)); }, isPending: false };
}
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions, isAdmin: false }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false, language: "en" }) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ suppliers: { list: { invalidate: state.invalidate } }, inventory: { list: { invalidate: state.invalidate }, summary: { invalidate: state.invalidate }, invalidate: state.invalidate }, existingStock: { invalidate: state.invalidate }, reports: { stock: { invalidate: state.invalidate } }, sales: { list: { invalidate: state.invalidate } } }),
  suppliers: { list: { useQuery: () => state.suppliers }, create: { useMutation: mutation }, update: { useMutation: mutation }, delete: { useMutation: mutation } },
  inventory: { list: { useQuery: () => state.inventory }, summary: { useQuery: () => state.summary }, create: { useMutation: mutation }, createBulk: { useMutation: mutation }, update: { useMutation: mutation }, updateWithSync: { useMutation: mutation }, delete: { useMutation: mutation } },
  supplierPurchases: { list: { useQuery: (input: any) => { state.purchaseQuery(input); return state.purchases; } }, create: { useMutation: mutation }, update: { useMutation: mutation }, delete: { useMutation: mutation }, sendToMaintenance: { useMutation: mutation } },
  supplierPayments: { list: { useQuery: () => state.payments }, create: { useMutation: mutation }, accountStatement: { useQuery: (input: any, options: any) => { state.statementQuery(input, options); return { data: undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }; } } },
  maintenance: { technicians: { useQuery: () => state.technicians } },
  existingStock: { create: { useMutation: mutation }, imeiCheck: { useQuery: () => state.imei } },
  unified: {
    capabilities: { useQuery: (input: any, options: any) => { state.capabilitiesQuery(input, options); return state.capabilities; } },
    search: { useQuery: () => ({ data: { items: [], more: false }, isLoading: false, isFetching: false, isError: false }) },
  },
} }));

let dom: JSDOM, root: Root, container: HTMLDivElement;
let createRoot: typeof import("react-dom/client").createRoot;
let Statement: typeof import("@/pages/SupplierAccountStatement").default;
let SelectUI: typeof import("@/components/ui/select");
let Suppliers: typeof import("@/pages/Suppliers").default;
let Purchases: typeof import("@/pages/SupplierPurchases").default;
let StockDialog: typeof import("@/components/inventory/StockDialog").StockDialog;
let StockDiscardDialog: typeof import("@/components/inventory/StockDiscardDialog").StockDiscardDialog;
let ExistingStockDialog: typeof import("@/components/inventory/ExistingStockDialog").ExistingStockDialog;
let PurchaseRowActions: typeof import("@/components/purchases/PurchaseRowActions").PurchaseRowActions;
let PurchasePagination: typeof import("@/components/purchases/PurchasePagination").PurchasePagination;
let useInventoryStore: typeof import("@/hooks/useInventoryStore").useInventoryStore;
let useSuppliersStore: typeof import("@/hooks/useSuppliersStore").useSuppliersStore;
let canOfferInventoryMaintenance: typeof import("@/lib/stockNavigation").canOfferInventoryMaintenance;
let useLocation: typeof import("wouter").useLocation;
const allQueries = () => [state.suppliers, state.inventory, state.summary, state.purchases, state.payments, state.technicians, state.imei];
const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.getAttribute("aria-label") === name || node.textContent?.trim() === name)!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
async function render(node: React.ReactNode) { await act(async () => root.render(node)); }
async function click(node: HTMLElement) { expect(node).toBeTruthy(); await act(async () => { node.focus(); node.click(); }); }
async function type(id: string, value: string) {
  await act(async () => {
    const node = input(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() { await act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }
async function key(key: string, shiftKey = false, target: EventTarget = document.activeElement!) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 40)); });
}

beforeAll(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: "https://synthetic.invalid/purchases", pretendToBeVisual: true });
  for (const key of ["window", "document", "navigator", "location", "history", "URL", "URLSearchParams", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "HTMLAnchorElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "sessionStorage", "localStorage", "HTMLSelectElement", "HTMLTextAreaElement", "DocumentFragment"])
    vi.stubGlobal(key, (dom.window as any)[key]);
  vi.stubGlobal("addEventListener", dom.window.addEventListener.bind(dom.window));
  vi.stubGlobal("removeEventListener", dom.window.removeEventListener.bind(dom.window));
  vi.stubGlobal("dispatchEvent", dom.window.dispatchEvent.bind(dom.window));
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  vi.stubGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", state.fetch);
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  HTMLElement.prototype.scrollIntoView = () => {};
  HTMLElement.prototype.getClientRects = function () { return [{ width: 10, height: 10 }] as any; };
  ({ createRoot } = await import("react-dom/client"));
  ({ default: Statement } = await import("@/pages/SupplierAccountStatement"));
  SelectUI = await import("@/components/ui/select");
  ({ default: Suppliers } = await import("@/pages/Suppliers"));
  ({ default: Purchases } = await import("@/pages/SupplierPurchases"));
  ({ StockDialog } = await import("@/components/inventory/StockDialog"));
  ({ StockDiscardDialog } = await import("@/components/inventory/StockDiscardDialog"));
  ({ ExistingStockDialog } = await import("@/components/inventory/ExistingStockDialog"));
  ({ PurchaseRowActions } = await import("@/components/purchases/PurchaseRowActions"));
  ({ PurchasePagination } = await import("@/components/purchases/PurchasePagination"));
  ({ useInventoryStore } = await import("@/hooks/useInventoryStore"));
  ({ useSuppliersStore } = await import("@/hooks/useSuppliersStore"));
  ({ canOfferInventoryMaintenance } = await import("@/lib/stockNavigation"));
  ({ useLocation } = await import("wouter"));
});
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/purchases");
  state.write.mockReset().mockResolvedValue({ id: "synthetic-new" });
  state.fetch.mockImplementation(() => { throw new Error("Network forbidden in stock regression"); });
  state.permissions = { purchasesView: true, suppliersView: true, purchasesManage: false, suppliersManage: false, inventoryManage: false, debtsManage: false };
  state.capabilities.data = { enabled: false, visible: [], roles: [] };
  state.capabilities.isError = false;
  for (const query of allQueries()) query.isError = query.isLoading = query.isFetching = false;
  state.suppliers.data = [{ id: "synthetic-supplier", name: "Synthetic supplier", phone: "000000000", preferredCurrency: "USD", balanceUSD: 100, createdAt: new Date("2026-01-01") }];
  state.purchases.data = { items: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1, hasNext: false, hasPrev: false } };
  state.payments.data = [];
  state.inventory.data = { items: [], pagination: null };
  vi.spyOn(window, "confirm").mockReturnValue(false);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => { root.unmount(); await new Promise(resolve => setTimeout(resolve, 10)); }); container.remove(); expect(state.fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); });
afterAll(() => { dom.window.close(); vi.unstubAllGlobals(); });

describe("STOCK-03/04/09 supplier grant, read and confirmed-write contracts", () => {
  it("retains supplier reads but exposes no create/edit/delete affordance to view-only employees", async () => {
    await render(h(Suppliers));
    expect(container.textContent).toContain("Synthetic supplier");
    expect(button("Add supplier")).toBeUndefined();
    expect(button("Edit supplier Synthetic supplier")).toBeUndefined();
    expect(button("Delete supplier Synthetic supplier")).toBeUndefined();
    expect(state.write).not.toHaveBeenCalled();
  });
  it("shows explicit read failure and retry instead of cached rows, zero count or an empty register", async () => {
    state.permissions.suppliersManage = true;
    state.suppliers.isError = true;
    await render(h(Suppliers));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Unable to load suppliers");
    expect(container.textContent).not.toContain("Synthetic supplier");
    expect(container.textContent).not.toContain("No suppliers registered");
    expect(button("Add supplier").disabled).toBe(true);
    await click(button("Retry")); expect(state.suppliers.refetch).toHaveBeenCalledTimes(1);
  });
  it("does not present stale suppliers/counts during a real refetch", async () => {
    state.suppliers.isFetching = true;
    await render(h(Suppliers));
    expect(container.textContent).toContain("Loading suppliers");
    expect(container.textContent).not.toContain("Synthetic supplier");
    expect(container.textContent).not.toContain("registered suppliers");
  });
  it("keeps input and dialog on save failure, then waits for confirmed success and blocks duplicate submit", async () => {
    state.permissions.suppliersManage = true;
    let reject!: (error: Error) => void;
    state.write.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    await render(h(Suppliers)); await click(button("Add supplier"));
    await type("pearl05-supplier-name", "Synthetic draft"); await type("pearl05-supplier-phone", "000000000");
    await submit(); await submit();
    expect(state.write).toHaveBeenCalledTimes(1);
    expect(dialog()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(dialog()).toBeTruthy(); expect(state.success).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Synthetic offline rejection")));
    expect(input("pearl05-supplier-name").value).toBe("Synthetic draft");
    expect(dialog()).toBeTruthy(); expect(state.error).toHaveBeenCalledWith("Synthetic offline rejection");
    let resolve!: (value: any) => void;
    state.write.mockImplementationOnce(() => new Promise(accept => { resolve = accept; }));
    await submit(); expect(state.success).not.toHaveBeenCalled(); expect(dialog()).toBeTruthy();
    await act(async () => resolve({ id: "synthetic-confirmed" }));
    expect(dialog()).toBeNull(); expect(state.success).toHaveBeenCalledTimes(1);
  });
  it("asks before local dirty cancel/Escape, retains the draft on rejection and restores its opener on confirmed discard", async () => {
    state.permissions.suppliersManage = true;
    await render(h(Suppliers)); const opener = button("Add supplier"); await click(opener);
    await type("pearl05-supplier-name", "Synthetic draft"); await key("Escape");
    expect(window.confirm).toHaveBeenCalledTimes(1); expect(dialog()).toBeTruthy();
    expect(input("pearl05-supplier-name").value).toBe("Synthetic draft");
    vi.mocked(window.confirm).mockReturnValue(true); await click(button("Cancel"));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(dialog()).toBeNull(); expect(document.activeElement).toBe(opener);
    expect(state.write).not.toHaveBeenCalled();
  });
  it("supplier hook exposes the actual failure/retry state and returns a rejecting mutation promise", async () => {
    let store: ReturnType<typeof useSuppliersStore>;
    function Probe() { store = useSuppliersStore(); return null; }
    state.suppliers.isError = true; await render(h(Probe));
    expect(store!.isError).toBe(true); expect(store!.refetch).toBe(state.suppliers.refetch);
    state.write.mockRejectedValueOnce(new Error("synthetic failed write"));
    await expect(store!.addSupplier({ name: "Synthetic", phone: "000000000" })).rejects.toThrow("synthetic failed write");
  });
  it("a captured supplier submit callback checks revoked grants even before stale UI disappears", async () => {
    state.permissions.suppliersManage = true;
    await render(h(Suppliers)); await click(button("Add supplier"));
    await type("pearl05-supplier-name", "Synthetic draft"); await type("pearl05-supplier-phone", "000000000");
    const form = dialog()!.querySelector("form")!;
    const key = Object.keys(form).find(key => key.startsWith("__reactProps$"))!;
    const handler = (form as any)[key].onSubmit;
    state.permissions.suppliersManage = false;
    await render(h(Suppliers)); await act(async () => handler({ preventDefault() {} }));
    expect(state.write).not.toHaveBeenCalled(); expect(state.success).not.toHaveBeenCalled();
  });
});

describe("STOCK-03/06 purchase affordances and independent existing grants", () => {
  it("view-only purchases keep statement and supplier payment history while hiding all writes", async () => {
    await render(h(Purchases));
    // SupplierAccountStatement now selects the return destination explicitly.
    // Keep the read affordance, but protect the actual native link and its context.
    const statement = document.querySelector<HTMLAnchorElement>('a[href="/purchases/account-statement?returnTo=purchases"]')!;
    expect(statement).toBeTruthy(); expect(statement.textContent).toContain("Account statement");
    expect(statement.querySelector("button")).toBeNull();
    for (const name of ["Add product", "Settle supplier", "Buy from customer", "Edit supplier Synthetic supplier"]) expect(button(name)).toBeUndefined();
    const opener = button("Payment history Synthetic supplier"); await click(opener);
    expect(dialog()?.getAttribute("aria-labelledby")).toBe("pearl05-history-title");
    expect(dialog()?.textContent).toContain("No payments recorded"); await key("Escape");
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    expect(state.write).not.toHaveBeenCalled();
  });
  it("purchase management without supplier management can buy/pay/edit but cannot manage a supplier", async () => {
    state.permissions.purchasesManage = true;
    await render(h(Purchases));
    expect(button("Add product")).toBeTruthy(); expect(button("Settle supplier")).toBeTruthy();
    expect(button("Edit supplier Synthetic supplier")).toBeUndefined();
    await click(button("Add product"));
    expect(dialog()).toBeTruthy(); expect(button("إضافة مورد جديد")).toBeUndefined();
    expect(state.capabilitiesQuery).toHaveBeenCalledWith(undefined, { retry: false, staleTime: 30000, refetchOnWindowFocus: true });
    expect(document.querySelector('[data-unified-selector="supplier"]')).toBeNull();
    expect(state.write).not.toHaveBeenCalled();
  });
  it("supplier management alone retains supplier edit but no purchase/payment action", async () => {
    state.permissions.suppliersManage = true;
    await render(h(Purchases));
    expect(button("Add product")).toBeUndefined(); expect(button("Settle supplier")).toBeUndefined();
    await click(button("Edit supplier Synthetic supplier"));
    expect(dialog()?.textContent).toContain("Edit supplier"); await type("v7-supplier-1", "Changed synthetic name");
    await key("Escape"); expect(window.confirm).toHaveBeenCalled(); expect(dialog()).toBeTruthy();
    expect(state.write).not.toHaveBeenCalled();
  });
  it("actual price popup scopes focus, then a captured submit still refuses revoked purchase grants", async () => {
    state.permissions.purchasesManage = true;
    state.purchases.data.items = [{ id: "synthetic-purchase", name: "Synthetic device", productType: "phone", status: "pending_maintenance", priceOriginal: 10, purchaseCurrency: "USD", purchaseDate: "2026-01-01" }];
    await render(h(Purchases)); const opener = button("Edit price for Synthetic device"); await click(opener);
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    const controls = Array.from(dialog()!.querySelectorAll<HTMLButtonElement>('button')).filter(node => !node.disabled);
    controls.at(-1)!.focus(); await key("Tab"); expect(dialog()!.contains(document.activeElement)).toBe(true);
    const form = dialog()!.querySelector("form")!;
    const prop = Object.keys(form).find(key => key.startsWith("__reactProps$"))!;
    const handler = (form as any)[prop].onSubmit;
    await key("Escape");
    // Radix defers close autofocus with setTimeout after the unmount flushed by act.
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    state.permissions.purchasesManage = false; await render(h(Purchases));
    await act(async () => handler({ preventDefault() {} }));
    expect(state.write).not.toHaveBeenCalled(); expect(state.success).not.toHaveBeenCalled();
  });
  it("row management defaults denied even with maintenance/delete callbacks, while a receipt stays readable", async () => {
    const edit = vi.fn(), remove = vi.fn(), maintenance = vi.fn(), receipt = vi.fn();
    await render(h(PurchaseRowActions, { name: "Synthetic device", canDelete: true, canSendToMaintenance: true, onEdit: edit, onDelete: remove, onMaintenance: maintenance, onPrintReceipt: receipt }));
    expect(button("Edit price for Synthetic device")).toBeUndefined();
    const menu = button("Actions for Synthetic device"); await key("ArrowDown", false, menu);
    expect(document.body.textContent).not.toContain("Send to maintenance");
    expect(document.body.textContent).not.toContain("Delete Synthetic device");
    expect(edit).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled(); expect(maintenance).not.toHaveBeenCalled();
    const receiptItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(node => node.textContent?.includes("Print purchase receipt"))!;
    expect(receiptItem).toBeTruthy(); await click(receiptItem);
    expect(receipt).toHaveBeenCalledTimes(1);
    expect(edit).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled(); expect(maintenance).not.toHaveBeenCalled();
    expect(state.write).not.toHaveBeenCalled();
  });
});

describe("STOCK-01/02 circular focus and popup stack", () => {
  it("wraps Tab and Shift+Tab, focuses inside on opening and restores the explicit opener after Escape", async () => {
    function Popup() { const [open, setOpen] = React.useState(false); return h(React.Fragment, null,
      h("button", { onClick: () => setOpen(true) }, "Synthetic opener"),
      h(StockDialog, { open, onClose: () => setOpen(false), titleId: "synthetic-title" },
        h("h2", { id: "synthetic-title" }, "Synthetic popup"), h("button", null, "First"), h("button", null, "Last"))); }
    await render(h(Popup)); const opener = button("Synthetic opener"); await click(opener);
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    button("Last").focus(); await key("Tab"); expect(document.activeElement).toBe(button("First"));
    await key("Tab", true); expect(document.activeElement).toBe(button("Last"));
    await key("Escape"); expect(dialog()).toBeNull(); expect(document.activeElement).toBe(opener);
  });
  it("Escape closes a nested Select first, then the stock popup, and ignores IME composition", async () => {
    function Popup() { const [open, setOpen] = React.useState(true); const { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } = SelectUI;
      return h(StockDialog, { open, onClose: () => setOpen(false), titleId: "select-title" },
        h("h2", { id: "select-title" }, "Select popup"),
        h(Select, { defaultValue: "USD" }, h(SelectTrigger, { "aria-label": "Synthetic currency" }, h(SelectValue)),
          h(SelectContent, null, h(SelectItem, { value: "USD" }, "USD"), h(SelectItem, { value: "IQD" }, "IQD")))); }
    await render(h(Popup)); const trigger = document.querySelector<HTMLElement>('[role="combobox"]')!;
    await key("ArrowDown", false, trigger); expect(document.querySelector('[role="listbox"]')).toBeTruthy();
    await key("Escape"); expect(document.querySelector('[role="listbox"]')).toBeNull(); expect(dialog()).toBeTruthy();
    await act(async () => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })); });
    expect(dialog()).toBeTruthy(); await key("Escape"); expect(dialog()).toBeNull();
  });
  it("busy stock popup ignores Escape rather than clearing a pending write", async () => {
    const close = vi.fn(); await render(h(StockDialog, { open: true, onClose: close, busy: true, titleId: "busy-title" }, h("h2", { id: "busy-title" }, "Busy"), h("button", null, "Inside")));
    await key("Escape"); expect(close).not.toHaveBeenCalled(); expect(dialog()).toBeTruthy();
  });
  it("isolates discard confirmation, starts on Keep editing and restores last field after top-layer Escape", async () => {
    function Draft() { const [confirm, setConfirm] = React.useState(false); return h(StockDialog, { open: true, onClose: () => setConfirm(true), titleId: "draft-title" },
      h("h2", { id: "draft-title" }, "Draft"), h("input", { id: "synthetic-field", defaultValue: "unsaved" }),
      h(StockDiscardDialog, { open: confirm, onKeep: () => setConfirm(false), onDiscard: vi.fn(), description: "Synthetic unsaved draft" })); }
    await render(h(Draft)); input("synthetic-field").focus(); await key("Escape");
    const alert = document.querySelector('[role="alertdialog"]')!;
    expect(alert).toBeTruthy(); expect(document.activeElement).toBe(button("Keep editing"));
    button("Discard").focus(); await key("Tab"); expect(document.activeElement).toBe(button("Keep editing"));
    await key("Tab", true); expect(document.activeElement).toBe(button("Discard"));
    await key("Escape"); expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(input("synthetic-field")); expect(input("synthetic-field").value).toBe("unsaved");
  });
  it("actual existing-stock draft uses the isolated confirmation and cancels without saving", async () => {
    const close = vi.fn(); await render(h(ExistingStockDialog, { open: true, onClose: close }));
    await type("exs-imei", "123"); await click(button("Close"));
    expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(document.activeElement).toBe(button("Keep editing")); await click(button("Keep editing"));
    expect(input("exs-imei").value).toBe("123"); expect(close).not.toHaveBeenCalled(); expect(state.write).not.toHaveBeenCalled();
  });
});

describe("STOCK-05/07 source-state projection and named purchase pagination", () => {
  it("passes reserved and in-maintenance source rows through the real inventory hook", async () => {
    state.inventory.data.items = [{ id: "synthetic-reserved", productType: "phone", name: "Reserved", status: "reserved", itemStatus: "in_maintenance", createdAt: new Date("2026-01-01") }];
    let store: ReturnType<typeof useInventoryStore>;
    function Probe() { store = useInventoryStore(); return null; }
    await render(h(Probe));
    expect(store!.inventory[0].status).toBe("reserved");
    expect(store!.inventory[0].itemStatus).toBe("in_maintenance");
    expect(canOfferInventoryMaintenance(store!.inventory[0])).toBe(false);
    expect(canOfferInventoryMaintenance({ productType: "phone", status: "in_stock" })).toBe(true);
  });
  it("labels both page controls and dispatches only available page changes", async () => {
    const change = vi.fn(); await render(h(PurchasePagination, { pagination: { page: 1, limit: 50, total: 80, totalPages: 2, hasNext: true, hasPrev: false }, onPageChange: change }));
    expect(document.querySelector('nav[aria-label="Purchase pages"]')).toBeTruthy();
    expect(button("Previous page").disabled).toBe(true); await click(button("Next page")); expect(change).toHaveBeenCalledWith(2);
    expect(button("Next page").querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});


describe("STOCK-08 statement return link", () => {
  it("renders exactly one native named anchor without a nested button", async () => {
    await render(h(Statement));
    const link = document.querySelector<HTMLAnchorElement>('a[href="/purchases"]')!;
    expect(link).toBeTruthy(); expect(link.getAttribute("aria-label")).toBe("Back to purchases");
    expect(link.querySelector("button")).toBeNull(); expect(link.parentElement?.tagName).not.toBe("BUTTON");
    expect(document.querySelectorAll('a[href="/purchases"]').length).toBe(1);
  });
  it("follows the active purchase/statement/return links with exact supplier and encoded directory search, without writes", async () => {
    const supplierId = "synthetic-supplier";
    const returnSearch = "مورد / A&B + 50% ?";
    const context = new URLSearchParams({ supplierId, returnSearch });
    expect(new URLSearchParams(context.toString()).get("returnSearch")).toBe(returnSearch);
    window.history.replaceState(null, "", `/purchases?${context}`);
    expect(new URLSearchParams(location.search).get("returnSearch")).toBe(returnSearch);
    function ActiveRoutes() {
      const [path] = useLocation();
      return path === "/purchases/account-statement" ? h(Statement) : h(Purchases);
    }
    await render(h(ActiveRoutes));
    const outward = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).find(link => link.textContent?.includes("Account statement"))!;
    expect(outward).toBeTruthy();
    const target = new URL(outward.href);
    expect(target.pathname).toBe("/purchases/account-statement");
    expect(Object.fromEntries(target.searchParams)).toEqual({ returnTo: "purchases", supplierId, returnSearch });
    expect(outward.querySelector("button")).toBeNull();
    await click(outward);
    expect(location.pathname).toBe("/purchases/account-statement");
    expect(state.statementQuery).toHaveBeenLastCalledWith({ supplierId, dateFrom: undefined, dateTo: undefined, page: 0 }, { enabled: true });
    const back = document.querySelector<HTMLAnchorElement>('a[aria-label="Back to purchases"]')!;
    expect(back).toBeTruthy(); expect(back.querySelector("button")).toBeNull();
    expect(back.parentElement?.tagName).not.toBe("BUTTON");
    expect(Object.fromEntries(new URL(back.href).searchParams)).toEqual({ supplierId, returnSearch });
    await click(back);
    expect(location.pathname).toBe("/purchases");
    expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({ supplierId, returnSearch });
    expect(state.purchaseQuery.mock.calls.at(-1)![0].supplierId).toBe(supplierId);
    expect(button("Add product")).toBeUndefined(); expect(button("Settle supplier")).toBeUndefined();
    expect(state.write).not.toHaveBeenCalled(); expect(state.success).not.toHaveBeenCalled();
  });
  it("returns a supplier-directory statement to the directory without treating returnTo as an arbitrary URL", async () => {
    const supplierId = "synthetic-supplier", returnSearch = "شركة & Partner";
    window.history.replaceState(null, "", `/purchases/account-statement?${new URLSearchParams({ supplierId, returnSearch, returnTo: "https://outside.invalid" })}`);
    await render(h(Statement));
    const back = document.querySelector<HTMLAnchorElement>('a[aria-label="Back to supplier directory"]')!;
    expect(back).toBeTruthy();
    const target = new URL(back.href);
    expect(target.origin).toBe(location.origin); expect(target.pathname).toBe("/suppliers");
    expect(Object.fromEntries(target.searchParams)).toEqual({ search: returnSearch });
    expect(state.statementQuery).toHaveBeenLastCalledWith({ supplierId, dateFrom: undefined, dateTo: undefined, page: 0 }, { enabled: true });
    expect(state.write).not.toHaveBeenCalled();
  });
  it("returns embedded statement review to its purchase draft callback instead of navigating away", async () => {
    const onBack = vi.fn();
    await render(h(Statement, { supplierId: "synthetic-supplier", onBack, readOnly: true }));
    const back = button("Return to purchase draft");
    expect(back).toBeTruthy(); expect(back.querySelector("a")).toBeNull();
    await click(back); expect(onBack).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe("/purchases"); expect(state.write).not.toHaveBeenCalled();
  });
});
