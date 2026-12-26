/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PosStockRow } from "@/components/sales/pos/posLogic";

const h = vi.hoisted(() => ({ page: [] as PosStockRow[], cart: [] as PosStockRow[], cartInputs: [] as string[][], receipt: vi.fn(), submit: vi.fn(), cartError: false }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: { salesAdd: true }, canView: () => true }) }));
const refetch = async () => ({});
const exact = vi.fn(async () => null);
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: { inventory: { findAvailableExact: { query: exact } }, sales: { receiptStatus: { query: h.receipt } } } }),
  inventory: {
    searchAvailable: { useQuery: () => ({ data: { rows: h.page, nextCursor: null }, isLoading: false, isFetching: false, isError: false, refetch }) },
    availableByIds: { useQuery: ({ ids }: { ids: string[] }) => { h.cartInputs.push([...ids]); return { data: h.cart, isError: h.cartError, isLoading: false, refetch }; } },
    listAvailable: { useQuery: () => { throw new Error("paged POS must not load full inventory"); } },
  },
  customerDirectory: { availability: { useQuery: () => ({ data: { enabled: false, workflow: true }, isLoading: false, isError: false, refetch }) } },
  delivery: { listCompanies: { useQuery: () => ({ data: [], refetch }) }, createCompany: { useMutation: () => ({ mutate: vi.fn() }) } },
} }));
vi.mock("@/components/sales/SalesTillBar", () => ({ useSalesTillGate: () => ({ canSell: true, refetch }), SalesTillBar: () => null }));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayLocale: () => "en", useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((all, part, i) => all + part + (values[i] ?? ""), "") }));
vi.mock("@/contexts/WorkspaceLocale", () => {
  const text = (_ar: string, en: string) => en;
  return { useWorkspaceLanguage: () => ({ text, locale: "en", language: "en", isRtl: false }) };
});
vi.mock("wouter", () => ({ useLocation: () => ["/new-sale", vi.fn()], Link: ({ href, children }: any) => React.createElement("a", { href }, children) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _a, onOpenAutoFocus: _b, onCloseAutoFocus: _c, ...props }: any) => React.createElement("div", { ...props, role: "dialog" }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children), DialogClose: ({ children, ...props }: any) => React.createElement("button", props, children),
}));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ PosCustomerPicker: () => null, PosCustomerProfileLabel: () => null }));
vi.mock("@/components/sales/pos/CustomerCard", () => ({ CustomerCard: () => null }));
import { SalesForm, posDraftKey, readPosDraft, writePosDraft, recoverablePosDrafts } from "@/components/SalesForm";

const stock = (id: string): PosStockRow => ({ id, name: `شاحن ${id}`, productType: "accessory", quantity: 5, reservedQuantity: 2, salePriceDinar: 1000, purchasePriceDinar: 800 });
const scope = JSON.stringify(["synthetic-store", "synthetic-user"]);
const key = posDraftKey(scope, "test-tab");
let root: Root, host: HTMLDivElement;
const lines = () => Array.from(host.querySelectorAll("[data-pos-line]"));
function snapshot(count = 200, pending = false): any {
  const selectedItems = Array.from({ length: count }, (_, i) => ({ inventoryId: `off-page-${249999 - i}`, name: `شاحن ${i}`, productType: "accessory", quantity: 3, priceDinar: 1000 }));
  return { version: 1, savedAt: Date.now(), fields: { selectedItems, sellerName: "Synthetic cashier", guestMode: true, saleType: "cash", paymentMethod: "cash" },
    attempt: pending ? { fingerprint: "saved-fingerprint", requestId: "same-pending-reference" } : null,
    pending: pending ? { data: { requestId: "same-pending-reference", items: selectedItems, sellerName: "Synthetic cashier", customerName: "", guest: true, saleType: "cash", paymentMethod: "cash", saleDate: "2026-12-24", priceDinar: count * 3000 }, inventoryIds: selectedItems.map(item => item.inventoryId) } : null };
}
async function render() { await act(async () => root.render(React.createElement(SalesForm, { isOpen: true, draftScope: scope, onSubmit: h.submit, onClose: vi.fn() }))); }
async function press(name: string, node: HTMLElement = document.body, options: KeyboardEventInit = {}) { await act(async () => node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }))); }
const button = (label: string) => Array.from(host.querySelectorAll("button")).find(node => node.textContent?.trim().startsWith(label))!;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear(); localStorage.clear(); sessionStorage.setItem("xm:pos-tab:v1", "test-tab"); sessionStorage.setItem("authDisplayName", "Synthetic cashier");
  h.page = Array.from({ length: 50 }, (_, i) => stock(`page-${i}`)); h.cart = []; h.cartInputs = []; h.cartError = false;
  h.receipt.mockReset().mockResolvedValue({ state: "unknown" }); h.submit.mockReset().mockResolvedValue(false);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("XM-15-01 V3 durable long basket (real SalesForm; mocked read adapters)", () => {
  it("restores all 200 off-page identities and prices, retains cart across F4/Escape, and safely reviews with F9", async () => {
    const saved = snapshot(); h.cart = saved.fields.selectedItems.map((item: any) => stock(item.inventoryId));
    expect(writePosDraft(key, saved)).toBe(true); await render();
    expect(lines()).toHaveLength(200); expect(lines().map(row => row.getAttribute("data-pos-line"))).toEqual(saved.fields.selectedItems.map((item: any) => item.inventoryId));
    expect(h.cartInputs.some(ids => ids.length === 200 && ids.at(-1) === "off-page-249800")).toBe(true);
    expect(readPosDraft(key)?.fields.selectedItems).toEqual(saved.fields.selectedItems); expect(h.submit).not.toHaveBeenCalled();
    await press("F4"); expect(host.querySelector("[data-testid=pos-product-picker]")).not.toBeNull();
    await act(async () => button("Close").click()); expect(lines()).toHaveLength(200);
    await press("F9"); expect(host.querySelector("[data-testid=pos-review-dialog]")).not.toBeNull(); expect(h.submit).not.toHaveBeenCalled();
    expect(readPosDraft(key)?.fields.selectedItems).toEqual(saved.fields.selectedItems);
  });
  it.each(["missing", "reserved", "read-error"])("preserves the long basket and blocks final review when fresh availability is %s", async reason => {
    const saved = snapshot(); h.cart = saved.fields.selectedItems.map((item: any) => stock(item.inventoryId));
    if (reason === "missing") h.cart.pop();
    if (reason === "reserved") h.cart[199] = { ...h.cart[199], reservedQuantity: 3 };
    if (reason === "read-error") h.cartError = true;
    writePosDraft(key, saved); await render(); await press("F9");
    expect(lines()).toHaveLength(200); expect(host.querySelector("[data-testid=pos-review-dialog]")).toBeNull(); expect(h.submit).not.toHaveBeenCalled();
    expect(readPosDraft(key)?.fields.selectedItems).toEqual(saved.fields.selectedItems);
  });
  it("restores pending identity without auto-submit, ignores F2/F4/F9, and checks a committed receipt without reposting", async () => {
    const saved = snapshot(200, true); h.cart = saved.fields.selectedItems.map((item: any) => stock(item.inventoryId)); writePosDraft(key, saved);
    await render(); expect(host.querySelector("[data-testid=pos-pending-recovery]")).not.toBeNull(); expect(h.submit).not.toHaveBeenCalled();
    for (const name of ["F2", "F4", "F9", "Escape"]) await press(name);
    expect(h.submit).not.toHaveBeenCalled(); expect(readPosDraft(key)?.pending).toEqual(saved.pending);
    h.receipt.mockResolvedValueOnce({ state: "committed", result: { id: "already-posted", invoiceNumber: "SN-SAVED" } });
    await act(async () => button("Check sale receipt").click()); expect(h.submit).not.toHaveBeenCalled();
    expect(h.receipt.mock.calls[0][0].requestId).toBe("same-pending-reference"); expect(host.querySelector("[data-testid=pos-pending-recovery]")).toBeNull();
  });
  it("discovers the 200-line closed-tab draft only in its own scope after lease expiry", () => {
    const saved = snapshot(); writePosDraft(key, saved);
    localStorage.setItem(`xm:pos-lease:${key}`, String(Date.now())); expect(recoverablePosDrafts(scope, "current-tab")).toEqual([]);
    localStorage.setItem(`xm:pos-lease:${key}`, "0"); expect(recoverablePosDrafts(scope, "current-tab")[0].draft.fields.selectedItems).toEqual(saved.fields.selectedItems);
    expect(recoverablePosDrafts(JSON.stringify(["another-store", "synthetic-user"]), "current-tab")).toEqual([]);
    expect(recoverablePosDrafts(JSON.stringify(["synthetic-store", "another-user"]), "current-tab")).toEqual([]);
    expect(h.submit).not.toHaveBeenCalled();
  });
});
