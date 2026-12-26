// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const state = vi.hoisted(() => ({
  inventory: [] as any[], refreshing: false, readError: false,
  purchases: [] as any[], purchaseRefreshing: false,
  permissions: { inventoryManage: true, purchasesManage: true, suppliersManage: true, purchasesView: true },
  add: vi.fn(), update: vi.fn(), stock: vi.fn(), supplier: vi.fn(), maintenance: vi.fn(),
  success: vi.fn(), error: vi.fn(), download: vi.fn(), workbook: vi.fn(), print: vi.fn(),
  mutationOptions: {} as Record<string, any>, receiptInput: vi.fn(),
  mutationContext: {} as Record<string, any>,
  importRows: [] as any[],
  receipt: { data: undefined as any, isSuccess: true, isFetching: false, isPlaceholderData: false, isError: false, error: undefined as any },
  business: { settings: {} as any, isLoaded: true, isFetching: false, isError: false },
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions, isAdmin: false }) }));
vi.mock("@/hooks/useInventoryStore", () => ({ useInventoryStore: () => ({
  inventory: state.inventory, pagination: null, summary: { phones: 0, accessories: 8, spareParts: 0, totalItems: 1, totalCostDinar: 0, totalSaleValueDinar: 0 }, isLoading: false, isSummaryLoading: false,
  isRefreshing: state.refreshing, hasQueryError: state.readError, retryQueries: vi.fn(), isCreating: false, isUpdating: false,
  addItem: state.add, addItems: state.add, updateItem: state.update, updateItemWithSync: state.update, deleteItem: vi.fn(),
}) }));
vi.mock("@/hooks/useSuppliersStore", () => ({ useSuppliersStore: () => ({ suppliers: [{ id: "supplier-a", name: "مورد اختبار" }] }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => state.business }));
vi.mock("@/components/purchases/PurchaseDocumentOperations", () => ({ usePurchaseDocumentOperations: () => ({ actions: () => [], panel: null, supplierAction: () => null, advancesEnabled: false }) }));
vi.mock("@/components/statements/GlobalPartySelector", () => ({ GlobalPartySelector: () => null }));
vi.mock("@/components/purchases/CustomerPurchaseDialog", () => ({ CustomerPurchaseDialog: () => null, CustomerPurchaseVoidDialog: () => null, PurchaseSourceToggle: () => null }));
vi.mock("@/components/inventory/StockDialog", () => ({ StockDialog: ({ open, onClose, children }: any) => open ? createElement("div", { role: "dialog" }, children, createElement("button", { type: "button", "data-probe-close": true, onClick: onClose }, "probe close")) : null }));
vi.mock("@/components/inventory/InventoryRowActions", () => ({ InventoryRowActions: ({ item, onCount, onEdit }: any) => createElement("div", null,
  createElement("button", { type: "button", "data-count": item.id, onClick: onCount }, "count"),
  createElement("button", { type: "button", "data-edit": item.id, onClick: onEdit }, "edit")) }));
vi.mock("@/components/purchases/PurchaseRowActions", () => ({ PurchaseRowActions: ({ name, onMaintenance }: any) => createElement("button", { type: "button", "data-maintenance": name, onClick: onMaintenance }, "maintenance") }));
vi.mock("@/components/ImageUpload", () => ({ ImageUpload: () => null }));
vi.mock("@/components/SupplierCombobox", () => ({ SupplierCombobox: ({ onAddNew }: any) => onAddNew ? createElement("button", { type: "button", onClick: onAddNew }, "إضافة مورد") : null }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn(), playSuccessSound: vi.fn() }));
vi.mock("@/utils/excelWorkbook", () => ({ createExcelWorkbook: state.workbook, addWorksheetFromRows: vi.fn(), downloadExcelWorkbook: state.download, worksheetToObjectRows: () => state.importRows }));
vi.mock("@/utils/customerPurchaseReceipt", () => ({ generateCustomerPurchaseReceipt: (data: any) => data, printCustomerPurchaseReceipt: state.print }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("wouter", () => ({ useSearch: () => "", Link: ({ href, children }: any) => createElement("a", { href }, children) }));
vi.mock("framer-motion", () => ({ motion: { div: ({ children, initial, animate, exit, transition, ...props }: any) => createElement("div", props, children) }, AnimatePresence: ({ children }: any) => children }));
vi.mock("@/lib/trpc", () => {
  const mutation = (name: string, send: any) => ({ useMutation: (options: any) => { state.mutationOptions[name] = options; return { mutate: (input: any) => { state.mutationContext[name] = { submitted: input, context: options?.onMutate?.(input) }; send(input); }, isPending: false }; } });
  const query = (data: any) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  const invalidation = new Proxy(() => undefined, { get: () => invalidation });
  return { trpc: {
    useUtils: () => invalidation,
    v2Capabilities: { useQuery: () => query([]) },
    inventory: { stockCount: mutation("stock", state.stock) },
    existingStock: { manualFlags: { useQuery: () => query({}) } },
    lowStockAlerts: { count: { useQuery: () => query(0) }, list: { useQuery: () => query([]) } },
    supplierPurchases: { list: { useQuery: () => ({ ...query({ items: state.purchases }), isFetching: state.purchaseRefreshing }) },
      create: mutation("purchase", vi.fn()), update: mutation("correction", vi.fn()), delete: mutation("delete", vi.fn()), sendToMaintenance: mutation("maintenance", state.maintenance) },
    suppliers: { list: { useQuery: () => query([{ id: "supplier-a", name: "مورد اختبار", preferredCurrency: "USD", balanceUSD: 10 }]) }, create: mutation("supplier", state.supplier), update: mutation("supplierUpdate", state.supplier), delete: mutation("supplierDelete", vi.fn()) },
    supplierPayments: { list: { useQuery: () => query([]) }, create: mutation("payment", vi.fn()) },
    maintenance: { technicians: { useQuery: () => query([]) } },
    customerPurchases: { get: { useQuery: (input: any, options: any) => { state.receiptInput(input, options); return state.receipt; } } },
  } };
});

import Inventory from "@/pages/Inventory";
import SupplierPurchases from "@/pages/SupplierPurchases";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { useFrontPurchaseReceipt } from "@/hooks/useFrontPurchaseReceipt";
import { publishSessionChange } from "@/lib/sessionEvents";
let root: Root;
let host: HTMLDivElement;
let current: React.ReactElement;
const done = vi.fn();
function ReceiptProbe() { useFrontPurchaseReceipt({ purchaseId: "purchase-a", onDone: done }); return null; }
async function render(Page: React.ComponentType) { current = createElement(WorkspaceLocaleProvider, null, createElement(Page)); await act(async () => root.render(current)); }
async function rerender() { await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, current.props.children))); }
async function click(selector: string) { const node = document.querySelector<HTMLButtonElement>(selector); expect(node).toBeTruthy(); await act(async () => node!.click()); }
async function namedClick(label: string) { const node = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === label); expect(node).toBeTruthy(); await act(async () => node!.click()); }
function submitTwice(form: HTMLFormElement) { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }
async function type(id: string, value: string) { const node = document.getElementById(id) as HTMLInputElement; expect(node).toBeTruthy(); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function settled(name: string, error?: Error) { await act(async () => { if (error) state.mutationOptions[name].onError?.(error); else state.mutationOptions[name].onSuccess?.({ difference: 1, id: "supplier-b" }, state.mutationContext[name]?.submitted, state.mutationContext[name]?.context); state.mutationOptions[name].onSettled?.(); }); }
async function tick() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); }); }
beforeEach(() => {
  vi.clearAllMocks(); done.mockReset();
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.hasPointerCapture ??= () => false; Element.prototype.setPointerCapture ??= () => {}; Element.prototype.releasePointerCapture ??= () => {};
  state.inventory = [{ id: "item-a", name: "قطعة اختبار", productType: "accessory", supplierId: "supplier-a", quantity: 8, reservedQuantity: 0, minQuantity: 1, status: "in_stock" }];
  state.purchases = [{ id: "purchase-a", name: "شراء اختبار", supplierId: "supplier-a", quantity: 1, purchaseCurrency: "USD", priceOriginal: 10, productType: "phone", status: "pending_maintenance" }];
  state.refreshing = state.readError = state.purchaseRefreshing = false;
  state.add.mockReset().mockResolvedValue({}); state.update.mockReset().mockResolvedValue({});
  state.importRows = [];
  state.workbook.mockReset().mockResolvedValue({ xlsx: { load: vi.fn() }, worksheets: [{}] }); state.download.mockReset().mockResolvedValue(undefined);
  state.receipt = { data: { id: "receipt-a", purchaseId: "purchase-a", purchase: { id: "purchase-a", name: "هاتف", purchaseDate: "2026-12-24" }, sellerName: "بائع", currency: "IQD", amount: "1000", settlement: "cash" }, isSuccess: true, isFetching: false, isPlaceholderData: false, isError: false, error: undefined };
  state.business = { settings: {}, isLoaded: true, isFetching: false, isError: false };
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });

describe("XM-14-03 current reads and same-turn submission locks", () => {
  it("sends one count, blocks same-turn close, retains a rejected draft and permits an explicit retry", async () => {
    await render(Inventory); await click('[data-count="item-a"]'); await type("physical-stock-count", "7");
    const form = document.querySelector("form")!;
    await act(async () => { submitTwice(form); document.querySelector<HTMLButtonElement>("[data-probe-close]")!.click(); });
    expect(state.stock).toHaveBeenCalledTimes(1); expect(document.getElementById("physical-stock-count")).toBeTruthy();
    expect(state.stock).toHaveBeenCalledWith({ id: "item-a", physicalQuantity: 7, expectedQuantity: 8, operation: "count", countDate: expect.any(String), notes: undefined });
    await settled("stock", new Error("رفض الجرد")); expect((document.getElementById("physical-stock-count") as HTMLInputElement).value).toBe("7");
    await act(async () => submitTwice(form)); expect(state.stock).toHaveBeenCalledTimes(2);
    await settled("stock"); expect(document.getElementById("physical-stock-count")).toBeNull();
  });
  it.each(["quantity", "reservation", "missing", "refresh"])("rejects a %s-changed count snapshot without sending", async phase => {
    await render(Inventory); await click('[data-count="item-a"]');
    if (phase === "quantity") state.inventory = [{ ...state.inventory[0], quantity: 6 }];
    if (phase === "reservation") state.inventory = [{ ...state.inventory[0], reservedQuantity: 4 }];
    if (phase === "missing") state.inventory = [];
    if (phase === "refresh") state.refreshing = true;
    await rerender(); await act(async () => submitTwice(document.querySelector("form")!));
    expect(state.stock).not.toHaveBeenCalled(); expect(document.getElementById("physical-stock-count")).toBeTruthy();
  });
  it("never sends an open inventory edit during a failed or refreshing primary read", async () => {
    await render(Inventory); await click('[data-edit="item-a"]'); state.refreshing = true; await rerender();
    await act(async () => submitTwice(document.querySelector("form")!)); expect(state.update).not.toHaveBeenCalled();
    state.refreshing = false; state.readError = true; await rerender();
    await act(async () => submitTwice(document.querySelector("form")!)); expect(state.update).not.toHaveBeenCalled();
  });
  it("keeps an inventory edit open and disabled until its promise settles even before store pending updates", async () => {
    let resolve!: (value: unknown) => void; state.update.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await render(Inventory); await click('[data-edit="item-a"]');
    await act(async () => { submitTwice(document.querySelector("form")!); document.querySelector<HTMLButtonElement>('button[aria-label="إغلاق نموذج المخزون"]')!.click(); });
    expect(state.update).toHaveBeenCalledTimes(1); expect(document.querySelector("form")).toBeTruthy();
    expect(document.querySelector<HTMLButtonElement>('button[aria-label="إغلاق نموذج المخزون"]')!.disabled).toBe(true);
    await act(async () => resolve({})); expect(document.querySelector("form")).toBeNull();
  });
  it("catches template export rejection, unlocks for retry and never announces success on failure", async () => {
    state.download.mockRejectedValueOnce(new Error("رفض التنزيل")); await render(Inventory); await namedClick("قالب");
    expect(state.error).toHaveBeenCalledWith("رفض التنزيل"); expect(state.success).not.toHaveBeenCalled();
    await namedClick("قالب"); expect(state.download).toHaveBeenCalledTimes(2); expect(state.success).toHaveBeenCalledWith("تم تحميل القالب");
  });
  it("starts one template export for two same-turn clicks", async () => {
    let resolve!: () => void; state.download.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
    await render(Inventory); const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === "قالب")!;
    await act(async () => { button.click(); button.click(); }); expect(state.workbook).toHaveBeenCalledTimes(1); expect(button.disabled).toBe(true);
    await act(async () => resolve()); expect(button.disabled).toBe(false);
  });
  it("keeps an import preview through refresh, rejects duplicate confirms and same-turn close until confirmed", async () => {
    state.importRows = [{ Model: "هاتف اختبار", Color: "Blue", IMEI: "123456789012345", Supplier: "مورد اختبار" }];
    let resolve!: (value: unknown) => void; state.add.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await render(Inventory);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [{ arrayBuffer: async () => new ArrayBuffer(4) }], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(document.getElementById("stock-import-title")).toBeTruthy();
    state.refreshing = true; await rerender(); await namedClick("استيراد 1 عنصر"); expect(state.add).not.toHaveBeenCalled();
    state.refreshing = false; await rerender();
    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === "استيراد 1 عنصر")!;
    await act(async () => { confirm.click(); confirm.click(); document.querySelector<HTMLButtonElement>("[data-probe-close]")!.click(); });
    expect(state.add).toHaveBeenCalledTimes(1); expect(document.getElementById("stock-import-title")).toBeTruthy();
    await act(async () => resolve({})); expect(document.getElementById("stock-import-title")).toBeNull();
  });
  it("blocks duplicate inline supplier submits and same-turn close, retaining the draft after rejection", async () => {
    await render(SupplierPurchases); await namedClick("إضافة منتج"); await namedClick("إضافة مورد"); await type("v7-supplier-1", "مورد جديد");
    const form = document.getElementById("v7-supplier-1")!.closest("form")!;
    await act(async () => { submitTwice(form); document.querySelector<HTMLButtonElement>('button[aria-label="إغلاق نموذج المورد"]')!.click(); });
    expect(state.supplier).toHaveBeenCalledTimes(1); expect(document.getElementById("v7-supplier-1")).toBeTruthy();
    await settled("supplier", new Error("رفض المورد")); expect((document.getElementById("v7-supplier-1") as HTMLInputElement).value).toBe("مورد جديد");
    await act(async () => submitTwice(form)); expect(state.supplier).toHaveBeenCalledTimes(2);
    await settled("supplier"); expect(document.getElementById("v7-supplier-1")).toBeNull();
  });
  it("blocks duplicate maintenance sends, keeps pending draft and clears it on a new dialog", async () => {
    await render(SupplierPurchases); await click('[data-maintenance="شراء اختبار"]'); await type("pearl05-maintenance-description", "وصف المسودة");
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === "إرسال للصيانة")!;
    await act(async () => { button.click(); button.click(); document.querySelector<HTMLButtonElement>("[data-probe-close]")!.click(); });
    expect(state.maintenance).toHaveBeenCalledTimes(1); expect(document.getElementById("pearl05-maintenance-description")).toBeTruthy();
    await settled("maintenance"); await click('[data-maintenance="شراء اختبار"]'); expect((document.getElementById("pearl05-maintenance-description") as HTMLInputElement).value).toBe("");
  });
  it("does not send a purchase that left maintenance eligibility while its dialog was open", async () => {
    await render(SupplierPurchases); await click('[data-maintenance="شراء اختبار"]'); state.purchases = [{ ...state.purchases[0], status: "sold" }]; await rerender();
    await namedClick("إرسال للصيانة"); expect(state.maintenance).not.toHaveBeenCalled(); expect(state.error).toHaveBeenCalled();
  });
});

describe("XM-14-03 confirmed receipt reads and print recovery", () => {
  it("waits for receipt and settings refresh, then prints the confirmed record exactly once", async () => {
    state.receipt.isFetching = true; await render(ReceiptProbe); await tick(); expect(state.print).not.toHaveBeenCalled();
    state.receipt.isFetching = false; state.business.isFetching = true; await rerender(); await tick(); expect(state.print).not.toHaveBeenCalled();
    state.business.isFetching = false; state.receipt.data = { ...state.receipt.data, sellerName: "بائع مؤكد" }; await rerender(); await tick();
    expect(state.print).toHaveBeenCalledTimes(1); expect(state.print).toHaveBeenCalledWith(expect.objectContaining({ sellerName: "بائع مؤكد", receiptNumber: "receipt-a" })); expect(done).toHaveBeenCalledTimes(1);
    await rerender(); await tick(); expect(state.print).toHaveBeenCalledTimes(1);
    expect(state.receiptInput).toHaveBeenCalledWith({ purchaseId: "purchase-a" }, { retry: false, staleTime: 0, refetchOnMount: "always" });
  });
  it.each(["mismatch", "settings-error", "receipt-error"])("reports %s without printing cached data", async phase => {
    if (phase === "mismatch") state.receipt.data.purchase.id = "other";
    if (phase === "settings-error") state.business.isError = true;
    if (phase === "receipt-error") state.receipt.isError = true;
    await render(ReceiptProbe); await tick(); expect(state.print).not.toHaveBeenCalled(); expect(state.error).toHaveBeenCalledTimes(1); expect(done).toHaveBeenCalledTimes(1);
  });
  it("handles synchronous print failure and releases the receipt operation", async () => {
    state.print.mockImplementationOnce(() => { throw new Error("تعذر الطباعة"); }); await render(ReceiptProbe); await tick();
    expect(state.error).toHaveBeenCalledWith("تعذر الطباعة"); expect(done).toHaveBeenCalledTimes(1);
  });
  it("ignores a receipt completing after a session change", async () => {
    state.receipt.isFetching = true; await render(ReceiptProbe); await act(async () => publishSessionChange());
    state.receipt.isFetching = false; await rerender(); await tick(); expect(state.print).not.toHaveBeenCalled(); expect(done).toHaveBeenCalledTimes(1);
  });
});

it("preserves the protected API/query/mutation AST multisets of both owned pages against clean baseline 6fb9945", () => {
  const printer = ts.createPrinter({ removeComments: true });
  function calls(source: string) {
    const file = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const result: string[] = [];
    const print = (node: ts.Node) => printer.printNode(ts.EmitHint.Unspecified, node, file);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const expression = print(node.expression);
        const method = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
        if ((expression.startsWith("trpc.") && ["useQuery", "useMutation", "useInfiniteQuery", "useSuspenseQuery"].includes(method)) || ["mutate", "mutateAsync"].includes(method) || /(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)$/.test(expression) || /^(?:canView|canEdit|canDelete|canCreate|hasPermission|hasAccess|isGranted)$/.test(expression)) {
          result.push(JSON.stringify([expression, method === "useMutation" ? "" : node.arguments[0] ? print(node.arguments[0]) : ""]));
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file); return result.sort();
  }
  for (const file of ["client/src/pages/Inventory.tsx", "client/src/pages/SupplierPurchases.tsx"]) {
    const baseline = execFileSync("git", ["show", `6fb9945:${file}`], { encoding: "utf8", maxBuffer: 512 * 1024 });
    expect(calls(readFileSync(file, "utf8")), file).toEqual(calls(baseline));
  }
});
