import * as React from "react";
import { act } from "react";
import { JSDOM } from "jsdom";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ entries: [] as any[], reduce: false, motionProps: null as any, archiveEnabled: false, voidMutation: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => { const text = (_ar: string, en: string) => en; return { useWorkspaceLanguage: () => ({ text, isRtl: false, language: "en" }) }; });
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: {} }) }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: () => ({ entries: state.entries, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(), deleteEntry: state.voidMutation, deleteItem: state.voidMutation, bulkDelete: state.voidMutation }) }));
vi.mock("@/lib/trpc", () => ({ trpc: { loyalty: { wheel: { spin: { useMutation: () => ({ mutateAsync: vi.fn() }) } } }, sales: { voidArchive: { useQuery: (_input: any, options: any) => { state.archiveEnabled = options.enabled; return { data: { items: [{ id: "voided", invoiceNumber: "VOID-1" }], facets: { reasons: [] }, pagination: { page: 1, totalPages: 1, total: 1 } }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }; } } } } }));
vi.mock("framer-motion", () => ({ useReducedMotion: () => state.reduce, motion: { div: ({ initial, animate, exit, transition, children, ...props }: any) => { state.motionProps = { initial, animate, exit, transition }; return React.createElement("div", props, children); } } }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: any) => React.createElement("a", { href, ...props }, children) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("@/components/ModalPortal", () => ({ ModalPortal: ({ children }: any) => children }));
vi.mock("@/components/SalesForm", () => ({ SalesForm: () => null }));
vi.mock("@/components/EditSalesForm", () => ({ EditSalesForm: () => null }));
vi.mock("@/components/ItemEditModal", () => ({ ItemEditModal: () => null }));
vi.mock("@/components/SpinWheelModal", () => ({ SpinWheelModal: () => null }));
vi.mock("@/components/PostSaleNotification", () => ({ PostSaleNotification: () => null }));
vi.mock("@/components/DateRangeFilter", () => ({ DateRangeFilter: () => React.createElement("input", { "aria-label": "Date from" }) }));
vi.mock("@/components/SaleVoidDialog", () => ({ SaleVoidDialog: ({ trigger }: any) => trigger }));
vi.mock("@/components/SalesTable", () => ({ SalesTable: ({ entries, onReturnExchange }: any) => React.createElement("div", { "data-testid": "active-table" }, entries.map((sale: any) => React.createElement("button", { key: sale.id, onClick: () => onReturnExchange(sale, 0, sale.items[0]) }, `Return ${sale.invoiceNumber}`))) }));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: ({ isOpen, entry, showReturnExchange, onReturnExchange }: any) => isOpen ? React.createElement("div", { role: "dialog", "aria-label": `Invoice ${entry.invoiceNumber}` }, showReturnExchange && entry.items.map((item: any, index: number) => React.createElement("button", { key: item.id, onClick: () => onReturnExchange(entry, index, item) }, `Choose ${item.name}`))) : null }));
vi.mock("@/components/ReturnExchangeModal", () => ({ ReturnExchangeModal: ({ isOpen, item, onBackToItems, onClose }: any) => isOpen ? React.createElement("div", { role: "dialog", "aria-label": `Return ${item.name}`, onKeyDown: (e: any) => { if (e.key === "Escape") (onBackToItems || onClose)(); } }, onBackToItems && React.createElement("button", { onClick: onBackToItems }, "Back to item selection"), React.createElement("button", { onClick: onClose }, "Synthetic success")) : null }));
vi.mock("@/components/VoidedSalesArchive", () => ({ VoidedSalesArchive: ({ items }: any) => React.createElement("div", { "data-testid": "void-archive" }, items.map((item: any) => React.createElement("span", { key: item.id }, item.invoiceNumber))) }));
let Home: any, root: any, host: HTMLDivElement;
beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://sale.invalid/sales" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Event", "MouseEvent", "KeyboardEvent", "sessionStorage", "localStorage"]) vi.stubGlobal(name, (dom.window as any)[name]);
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); Home = (await import("@/pages/Home")).default;
});
beforeEach(async () => {
  state.entries = [{ id: "sale", invoiceNumber: "FAKE-002", sellerName: "Synthetic", customerName: "Synthetic", item: "Cable", color: "", imei: "", saleDate: "2026-12-10", priceDinar: 3000, saleType: "cash", items: [{ id: "one", name: "Cable", priceDinar: 1000 }, { id: "two", name: "Cover", priceDinar: 2000 }] }];
  state.reduce = false; state.motionProps = null; state.voidMutation.mockReset(); host = document.createElement("div"); document.body.append(host); const { createRoot } = await import("react-dom/client"); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
async function render() { await act(async () => root.render(React.createElement(Home))); }
const button = (label: string) => { const b = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.trim() === label); expect(b, label).toBeDefined(); return b!; };
const click = async (b: HTMLElement) => act(async () => b.click());
describe("SALE-05,09 and archived register preservation", () => {
  it("multi-item Escape/back returns to same invoice and success closes without reopening", async () => {
    await render(); await click(button("Return FAKE-002")); await click(button("Choose Cover")); expect(host.querySelector('[aria-label="Return Cover"]')).toBeTruthy(); expect(host.querySelector('[aria-label="Invoice FAKE-002"]')).toBeNull();
    await act(async () => host.querySelector('[aria-label="Return Cover"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector('[aria-label="Invoice FAKE-002"]')).toBeTruthy(); await click(button("Choose Cable")); await click(button("Back to item selection")); expect(button("Choose Cover")).toBeTruthy();
    await click(button("Choose Cover")); await click(button("Synthetic success")); expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
  it("single-item returns close to register, with no item-selection back action", async () => { state.entries[0].items = state.entries[0].items.slice(0, 1); await render(); await click(button("Return FAKE-002")); expect(host.querySelector('[aria-label="Return Cable"]')).toBeTruthy(); expect(host.textContent).not.toContain("Back to item selection"); await click(button("Synthetic success")); expect(host.querySelector('[role="dialog"]')).toBeNull(); });
  it("reduced preference disables Framer entry/exit height transition, while normal preference preserves it", async () => {
    state.reduce = true; await render(); await click(button("Date filter")); expect(state.motionProps).toMatchObject({ initial: false, transition: { duration: 0 } }); expect(state.motionProps.exit).toBeUndefined();
    await click(button("Date filter")); state.reduce = false; await render(); await click(button("Date filter")); expect(state.motionProps.initial).toEqual({ opacity: 0, height: 0 }); expect(state.motionProps.transition).toBeUndefined();
  });
  it("archive remains an independent read-only surface and active register returns intact", async () => { await render(); expect(state.archiveEnabled).toBe(false); await click(button("Cancelled archive")); expect(state.archiveEnabled).toBe(true); expect(host.querySelector('[data-testid="active-table"]')).toBeNull(); expect(host.querySelector('[data-testid="void-archive"]')?.textContent).toBe("VOID-1"); expect(state.voidMutation).not.toHaveBeenCalled(); await click(button("Active")); expect(button("Return FAKE-002")).toBeTruthy(); expect(state.archiveEnabled).toBe(false); });
});
