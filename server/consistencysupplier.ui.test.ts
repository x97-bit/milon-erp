/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  suppliers: [] as any[],
  createOptions: {} as any,
  requests: [] as { variables: any; options: any; context: any; resolve?: (result: any) => void }[],
  realMutation: false,
  realQuery: false,
  supplierQuery: { isFetching: false, isLoading: false },
  supplierPending: false,
  purchasePending: false,
  purchaseError: false,
  supplierError: false,
  unifiedEnabled: false,
  permissions: { purchasesView: true, purchasesManage: true, suppliersView: true, suppliersManage: true },
  refetch: vi.fn(),
  write: vi.fn(),
  manual: undefined as undefined | ((id: string) => void),
  unified: undefined as undefined | ((id: string) => Promise<void>),
}));
function query(data: any, refetch = vi.fn(), isError = false) { return { data, refetch, isLoading: false, isFetching: false, isError }; }
function mutation() { return { mutate: state.write, mutateAsync: state.write, isPending: false }; }
function useSupplierDirectory() {
  if (!state.realQuery) return query(state.suppliers, state.refetch, state.supplierError);
  const result = useQuery({
    queryKey: ["supplier-selection-directory"],
    queryFn: () => state.refetch() as Promise<any[]>,
    initialData: state.suppliers,
    staleTime: Infinity,
  });
  state.supplierQuery = { isFetching: result.isFetching, isLoading: result.isLoading };
  return result;
}
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ inventory: { invalidate: vi.fn() }, trash: { invalidate: vi.fn() } }),
  supplierPurchases: {
    list: { useQuery: () => query({ items: [], pagination: { page: 1, limit: 50, totalPages: 1, total: 0 } }, vi.fn(), state.purchaseError) },
    create: { useMutation: () => ({ ...mutation(), isPending: state.purchasePending }) },
    update: { useMutation: mutation }, delete: { useMutation: mutation }, sendToMaintenance: { useMutation: mutation },
  },
  suppliers: {
    list: { useQuery: useSupplierDirectory },
    create: { useMutation: (options: any) => {
      state.createOptions = options;
      if (state.realMutation) return useMutation({ ...options, mutationFn: (variables: any) => new Promise(resolve => {
        state.requests.push({ variables: { ...variables }, options, context: undefined, resolve });
      }) });
      return { isPending: state.supplierPending, mutate: (variables: any) => {
        state.requests.push({ variables: { ...variables }, options, context: options.onMutate(variables) });
      } };
    } },
    update: { useMutation: mutation }, delete: { useMutation: mutation },
  },
  supplierPayments: { list: { useQuery: () => query([]) }, create: { useMutation: mutation } },
  maintenance: { technicians: { useQuery: () => query([]) } },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, language: "en", isRtl: false }) }));
vi.mock("wouter", () => ({ useSearch: () => "", Link: ({ children, href }: any) => createElement("a", { href }, children) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Only boundary widgets are substituted: all page hooks, live handlers and form state run in React.
vi.mock("@/components/ui/dialog", () => {
  const Context = React.createContext(false);
  return {
    useDialogComposition: () => ({ justEndedComposing: () => false, setComposing: vi.fn(), markCompositionEnd: vi.fn() }),
    Dialog: ({ open, children }: any) => createElement(Context.Provider, { value: open }, children),
    DialogContent: ({ children, dir, "aria-labelledby": labelledby }: any) => React.useContext(Context)
      ? createElement("div", { role: "dialog", dir, "aria-labelledby": labelledby }, children) : null,
    DialogTitle: ({ children, id }: any) => createElement("h2", { id }, children),
    DialogDescription: ({ children, id }: any) => createElement("p", { id }, children),
  };
});
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<any>({});
  return {
    Select: ({ value, onValueChange, children }: any) => createElement(Context.Provider, { value: { value, onValueChange } }, createElement("div", { "data-select-value": value }, children)),
    SelectTrigger: ({ id, children }: any) => createElement("span", { id }, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(Context);
      return createElement("button", { type: "button", "data-option": value, onClick: () => context.onValueChange(value) }, children);
    },
  };
});
vi.mock("@/components/SupplierCombobox", () => ({ SupplierCombobox: ({ suppliers, value, onValueChange, onAddNew }: any) => {
  state.manual = onValueChange;
  return createElement("div", { "data-supplier-value": value },
    ...suppliers.map((supplier: any) => createElement("button", { key: supplier.id, type: "button", "data-supplier": supplier.id, onClick: () => onValueChange(supplier.id) }, supplier.name)),
    onAddNew ? createElement("button", { type: "button", "data-inline-add": true, onClick: onAddNew }, "Inline add") : null);
} }));
vi.mock("@/components/statements/GlobalPartySelector", () => ({ GlobalPartySelector: ({ onSelect }: any) => {
  state.unified = onSelect;
  return state.unifiedEnabled ? createElement("span", { "data-unified": true }, "Unified selector") : null;
} }));
vi.mock("@/components/ModelCombobox", () => ({ ModelCombobox: () => null }));
vi.mock("@/components/ColorCombobox", () => ({ ColorCombobox: () => null }));
vi.mock("@/components/ImageUpload", () => ({ ImageUpload: () => null }));
vi.mock("@/components/UnsavedChangesDialog", () => ({ UnsavedChangesDialog: ({ open, onConfirm, onCancel }: any) => open
  ? createElement("div", null, createElement("button", { type: "button", onClick: onConfirm }, "Confirm discard"), createElement("button", { type: "button", onClick: onCancel }, "Keep draft")) : null }));

import SupplierPurchases from "@/pages/SupplierPurchases";
let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient;
const supplier = (id: string, preferredCurrency: "USD" | "IQD") => ({ id, name: `Synthetic ${id}`, preferredCurrency });
const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent?.trim() === name)!;
const purchaseDialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="pearl05-add-purchase-title"]')!;
const supplierDialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="pearl05-inline-supplier-title"]')!;
const currency = () => document.getElementById("milon-v8-purchase-currency")!.parentElement!.dataset.selectValue;
const selection = () => document.querySelector<HTMLElement>("[data-supplier-value]")!.dataset.supplierValue;
async function render() { await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(SupplierPurchases)))); }
async function click(node: HTMLElement) { expect(node).toBeTruthy(); await act(async () => node.click()); }
async function input(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement;
  expect(node).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function setCurrency(value: "USD" | "IQD") {
  await click(document.getElementById("milon-v8-purchase-currency")!.parentElement!.querySelector<HTMLElement>(`[data-option="${value}"]`)!);
}
async function openPurchase() { await click(button("Add product")); }
async function closePurchase() {
  await click(purchaseDialog().querySelector<HTMLElement>('button[aria-label="Close purchase form"]')!);
  const confirm = button("Confirm discard");
  if (confirm) await click(confirm);
}
async function submitInline(preferredCurrency: "USD" | "IQD") {
  await click(document.querySelector<HTMLElement>("[data-inline-add]")!);
  await input("v7-supplier-1", "Synthetic inline supplier");
  await click(supplierDialog().querySelector<HTMLElement>(`input[name="preferredCurrency"][value="${preferredCurrency}"]`)!);
  await act(async () => supplierDialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(state.requests.length).toBeGreaterThan(0);
  return state.requests.at(-1)!;
}
async function succeed(request: typeof state.requests[number], id = "created") {
  await act(async () => {
    if (request.resolve) { request.resolve({ id }); await new Promise(done => setTimeout(done, 0)); }
    else request.options.onSuccess({ id }, request.variables, request.context);
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  state.suppliers = [supplier("iqd", "IQD"), supplier("usd", "USD")];
  state.requests = []; state.supplierPending = state.purchasePending = state.purchaseError = state.supplierError = state.unifiedEnabled = false;
  state.realMutation = state.realQuery = false;
  state.supplierQuery = { isFetching: false, isLoading: false };
  state.permissions = { purchasesView: true, purchasesManage: true, suppliersView: true, suppliersManage: true };
  state.refetch.mockReset(); state.refetch.mockResolvedValue({ data: state.suppliers, isError: false, isSuccess: true }); state.write.mockReset();
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); queryClient.clear(); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("B2 supplier selection in the real purchase page", () => {
  it.each(["IQD", "USD"] as const)("carries %s preference through the actual React Query mutation lifecycle", async preferred => {
    state.realMutation = true; await render(); await openPurchase();
    if (preferred === "USD") await click(document.querySelector<HTMLElement>('[data-supplier="iqd"]')!);
    const request = await submitInline(preferred);
    expect(request.resolve).toBeTypeOf("function");
    await succeed(request); expect(selection()).toBe("created"); expect(currency()).toBe(preferred); expect(supplierDialog()).toBeNull();
  });
  it.each(["IQD", "USD"] as const)("uses submitted %s preference immediately and matches manual selection while the directory is stale", async preferred => {
    await render(); await openPurchase();
    if (preferred === "USD") await click(document.querySelector<HTMLElement>('[data-supplier="iqd"]')!);
    const request = await submitInline(preferred);
    expect(request.variables.preferredCurrency).toBe(preferred);
    await succeed(request);
    expect(selection()).toBe("created"); expect(currency()).toBe(preferred);
    expect(supplierDialog()).toBeNull(); expect(state.refetch).toHaveBeenCalledTimes(1);
    state.suppliers = [...state.suppliers, supplier("created", preferred)]; await render();
    await click(document.querySelector<HTMLElement>('[data-supplier="created"]')!);
    expect(selection()).toBe("created"); expect(currency()).toBe(preferred);
  });
  it.each(["IQD", "USD"] as const)("retains explicit %s both before and after automatic selection, including an explicit same-value choice", async explicit => {
    await render(); await openPurchase(); await setCurrency(explicit);
    const request = await submitInline(explicit === "USD" ? "IQD" : "USD");
    await succeed(request); expect(currency()).toBe(explicit); expect(selection()).toBe("created");
    await setCurrency(explicit === "USD" ? "IQD" : "USD");
    await click(document.querySelector<HTMLElement>(`[data-supplier="${explicit === "USD" ? "usd" : "iqd"}"]`)!);
    expect(currency()).toBe(explicit === "USD" ? "IQD" : "USD");
  });
  it("never reinterprets an entered price on inline, legacy or unified supplier selection", async () => {
    await render(); await openPurchase(); await input("v7-purchase-2", "12.5");
    await input("v7-purchase-3", "40000");
    const request = await submitInline("IQD"); await succeed(request);
    expect(currency()).toBe("USD");
    await click(document.querySelector<HTMLElement>('[data-supplier="iqd"]')!);
    await act(async () => state.unified!("iqd"));
    expect(selection()).toBe("iqd"); expect(currency()).toBe("USD");
    expect((document.getElementById("v7-purchase-2") as HTMLInputElement).value).toBe("12.5");
    expect((document.getElementById("v7-purchase-3") as HTMLInputElement).value).toBe("40000");
    expect(state.write).not.toHaveBeenCalled();
  });
  it("ignores an inline creation response after closing and reopening the purchase draft", async () => {
    await render(); await openPurchase(); const request = await submitInline("IQD");
    await closePurchase(); await openPurchase();
    await succeed(request); expect(selection()).toBe(""); expect(currency()).toBe("USD");
    expect(supplierDialog()).not.toBeNull();
  });
  it("ignores an old creation result after a newer supplier choice", async () => {
    await render(); await openPurchase(); const request = await submitInline("IQD");
    await closePurchase(); await openPurchase();
    await click(supplierDialog().querySelector<HTMLElement>('button[aria-label="Close supplier form"]')!);
    await click(document.querySelector<HTMLElement>('[data-supplier="usd"]')!);
    await succeed(request); expect(selection()).toBe("usd"); expect(currency()).toBe("USD");
  });
  it("never reopens or changes a closed purchase on an inline response", async () => {
    await render(); await openPurchase(); const request = await submitInline("IQD");
    await closePurchase(); await succeed(request);
    expect(purchaseDialog()).toBeNull();
    await openPurchase(); expect(selection()).toBe(""); expect(currency()).toBe("USD");
  });
  it("allows normal supplier selection with the unified widget disabled and issues no lookup", async () => {
    await render(); await openPurchase();
    expect(document.querySelector("[data-unified]")).toBeNull();
    await click(document.querySelector<HTMLElement>('[data-supplier="iqd"]')!);
    expect(selection()).toBe("iqd"); expect(currency()).toBe("IQD"); expect(state.refetch).not.toHaveBeenCalled();
  });
  it.each(["manual", "newer unified", "close", "permission", "busy"])("discards delayed unified verification after %s", async cause => {
    state.unifiedEnabled = true; await render(); await openPurchase();
    const pending = deferred<any>(); state.refetch.mockReturnValueOnce(pending.promise);
    let first!: Promise<void>;
    await act(async () => { first = state.unified!("iqd"); });
    if (cause === "manual") await click(document.querySelector<HTMLElement>('[data-supplier="usd"]')!);
    if (cause === "newer unified") await act(async () => state.unified!("usd"));
    if (cause === "close") { await closePurchase(); await openPurchase(); }
    if (cause === "permission") { state.permissions.purchasesManage = false; await render(); state.permissions.purchasesManage = true; await render(); }
    if (cause === "busy") { state.purchasePending = true; await render(); state.purchasePending = false; await render(); }
    await act(async () => { pending.resolve({ data: state.suppliers, isError: false, isSuccess: true }); await first; });
    expect(selection()).toBe(cause === "manual" || cause === "newer unified" ? "usd" : ""); expect(currency()).toBe("USD");
  });
  it("preserves a currency edit made while unified verification is outstanding", async () => {
    await render(); await openPurchase(); const pending = deferred<any>(); state.refetch.mockReturnValueOnce(pending.promise);
    let lookup!: Promise<void>; await act(async () => { lookup = state.unified!("iqd"); });
    await setCurrency("USD");
    await act(async () => { pending.resolve({ data: state.suppliers, isError: false, isSuccess: true }); await lookup; });
    expect(selection()).toBe("iqd"); expect(currency()).toBe("USD");
  });
  it.each(["missing", "error"])("keeps the current supplier when unified verification returns %s", async failure => {
    await render(); await openPurchase(); await click(document.querySelector<HTMLElement>('[data-supplier="usd"]')!);
    state.refetch.mockResolvedValueOnce({ data: [], isError: failure === "error", isSuccess: failure !== "error" });
    await act(async () => state.unified!("iqd")); expect(selection()).toBe("usd"); expect(currency()).toBe("USD");
  });
  it.each(["purchasesManage", "suppliersManage"] as const)("does not apply an inline result after %s is revoked and restored", async grant => {
    await render(); await openPurchase(); const request = await submitInline("IQD");
    state.permissions[grant] = false; await render(); state.permissions[grant] = true; await render();
    await succeed(request); expect(selection()).toBe(""); expect(currency()).toBe("USD");
  });
  it("blocks saved callbacks when purchase data is unavailable and never accepts unknown supplier IDs", async () => {
    await render(); await openPurchase(); const manual = state.manual!;
    await act(async () => manual("not-in-current-store")); expect(selection()).toBe("");
    state.purchaseError = true; await render();
    await act(async () => manual("iqd"));
    state.purchaseError = false; await render(); expect(selection()).toBe(""); expect(currency()).toBe("USD");
  });
});

describe("unified selection with actual React Query notifications", () => {
  async function startLookup(beforeLookup?: () => Promise<void>) {
    state.realQuery = state.unifiedEnabled = true;
    const pending = deferred<any[]>();
    state.refetch.mockReturnValue(pending.promise);
    await render(); await openPurchase();
    await click(document.querySelector<HTMLElement>('[data-supplier="usd"]')!);
    if (beforeLookup) await beforeLookup();
    let lookup!: Promise<void>;
    await act(async () => {
      lookup = state.unified!("iqd");
      await new Promise(done => setTimeout(done, 0));
    });
    // The page has rendered fetching=true, not just a mocked refetch promise.
    expect(state.supplierQuery).toEqual({ isFetching: true, isLoading: false });
    expect(state.refetch).toHaveBeenCalledTimes(1);
    return { pending, lookup };
  }
  it.each(["default", "explicit", "entered price", "price during fetch", "edit during fetch"])("commits verified selection with %s while its own fetching render is stale", async mode => {
    const { pending, lookup } = await startLookup(async () => {
      if (mode === "explicit") await setCurrency("USD");
      if (mode === "entered price") {
        await input("v7-purchase-2", "12.5"); await input("v7-purchase-3", "40000");
      }
    });
    if (mode === "edit during fetch") await setCurrency("USD");
    if (mode === "price during fetch") {
      await input("v7-purchase-2", "12.5"); await input("v7-purchase-3", "40000");
    }
    await act(async () => {
      pending.resolve(state.suppliers);
      await lookup;
      // Promise completion precedes the observer's scheduled idle notification.
      expect(state.supplierQuery.isFetching).toBe(true);
    });
    expect(selection()).toBe("iqd");
    expect(currency()).toBe(mode === "default" ? "IQD" : "USD");
    if (mode === "entered price" || mode === "price during fetch") {
      expect((document.getElementById("v7-purchase-2") as HTMLInputElement).value).toBe("12.5");
      expect((document.getElementById("v7-purchase-3") as HTMLInputElement).value).toBe("40000");
    }
    expect(state.write).not.toHaveBeenCalled();
  });
  it.each(["closed", "permission", "saving", "purchase error"])("does not overwrite a %s draft after a real query completes", async cause => {
    const { pending, lookup } = await startLookup();
    if (cause === "closed") { await closePurchase(); expect(purchaseDialog()).toBeNull(); }
    if (cause === "permission") { state.permissions.purchasesManage = false; await render(); state.permissions.purchasesManage = true; await render(); }
    if (cause === "saving") { state.purchasePending = true; await render(); state.purchasePending = false; await render(); }
    if (cause === "purchase error") { state.purchaseError = true; await render(); }
    await act(async () => { pending.resolve(state.suppliers); await lookup; await new Promise(done => setTimeout(done, 0)); });
    if (cause === "purchase error") { state.purchaseError = false; await render(); }
    if (cause === "closed") { expect(purchaseDialog()).toBeNull(); await openPurchase(); }
    expect(selection()).toBe("usd");
    expect(currency()).toBe("USD"); expect(state.write).not.toHaveBeenCalled();
  });
  it("rejects a missing supplier in the successful query result", async () => {
    const { pending, lookup } = await startLookup();
    await act(async () => { pending.resolve([supplier("usd", "USD")]); await lookup; });
    expect(selection()).toBe("usd"); expect(currency()).toBe("USD");
  });
  it("does not start another selection while the directory refresh is untrusted", async () => {
    const { pending, lookup } = await startLookup();
    await act(async () => { state.manual!("iqd"); await state.unified!("usd"); });
    expect(selection()).toBe("usd"); expect(state.refetch).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(state.suppliers); await lookup; });
    expect(selection()).toBe("iqd");
  });
});
