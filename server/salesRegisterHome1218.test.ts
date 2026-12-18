/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ query: null as any, table: null as any, queries: [] as any[], fetching: false, loading: false, empty: false, error: false, clamp: null as number | null }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: "en", language: "en", isRtl: false, text: (_ar: string, en: string) => en }) }));
vi.mock("@/hooks/useMobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: {} }) }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: (input: any) => {
  state.query = input; state.queries.push(input);
  return {
    entries: state.empty ? [] : [{ id: "server-invoice", invoiceNumber: "SN-1", customerName: "Customer", sellerName: "Seller", item: "Not the query", color: "", imei: "", saleDate: "2026-12-18", priceDinar: 100, priceUSD: 0, items: [{ id: "first", name: "First line", priceDinar: 100 }, { id: "match", name: "hidden needle", priceDinar: 0 }] }],
    isLoading: state.loading, isFetching: state.fetching, isError: state.error, refetch: vi.fn(),
    pagination: { page: state.clamp ?? input.page, limit: 50, total: 101, totalPages: 3, hasNext: input.page < 3, hasPrev: input.page > 1 },
    summary: { scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units", customerIdentityBasis: "linked_customer_profile_id", totalSales: 101, totalDinar: 505000, totalUSD: 0, uniqueCustomers: 8, guestInvoiceCount: 13, unlinkedInvoiceCount: 17, uniqueSellers: 2, totalDevicesSold: 202 },
    deleteEntry: vi.fn(), deleteItem: vi.fn(), bulkDelete: vi.fn(),
  };
} }));
vi.mock("@/lib/trpc", () => ({ trpc: { loyalty: { wheel: { spin: { useMutation: () => ({ mutateAsync: vi.fn() }) } } }, sales: { voidArchive: { useQuery: () => ({ data: { items: [], facets: { reasons: [] } }, isFetching: false, isLoading: false, isError: false }) } } } }));
vi.mock("framer-motion", () => ({ useReducedMotion: () => true, motion: { div: ({ initial, animate, exit, transition, children, ...props }: any) => React.createElement("div", props, children) } }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: any) => React.createElement("a", { href, ...props }, children) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("@/components/ModalPortal", () => ({ ModalPortal: () => null }));
vi.mock("@/components/SalesForm", () => ({ SalesForm: () => null }));
vi.mock("@/components/EditSalesForm", () => ({ EditSalesForm: () => null }));
vi.mock("@/components/ItemEditModal", () => ({ ItemEditModal: () => null }));
vi.mock("@/components/SpinWheelModal", () => ({ SpinWheelModal: () => null }));
vi.mock("@/components/PostSaleNotification", () => ({ PostSaleNotification: () => null }));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => null }));
vi.mock("@/components/ReturnExchangeModal", () => ({ ReturnExchangeModal: () => null }));
vi.mock("@/components/VoidedSalesArchive", () => ({ VoidedSalesArchive: () => null }));
vi.mock("@/components/DateRangeFilter", () => ({ DateRangeFilter: ({ fromDate, toDate, onFromDateChange, onToDateChange, onClear }: any) => React.createElement("div", null,
  React.createElement("input", { "aria-label": "date-from", value: fromDate, onChange: (event: any) => onFromDateChange(event.target.value) }),
  React.createElement("input", { "aria-label": "date-to", value: toDate, onChange: (event: any) => onToDateChange(event.target.value) }), React.createElement("button", { onClick: onClear }, "Clear dates")) }));
vi.mock("@/components/SalesTable", () => ({ SalesTable: (props: any) => { state.table = props; return React.createElement("div", { "data-testid": "sales-table" }, props.entries.map((entry: any) => entry.id).join(","), React.createElement("button", { onClick: props.onResetFilters }, "Reset register filters")); } }));
import Home from "@/pages/Home";
let root: Root, host: HTMLDivElement;
const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(element => element.textContent?.trim() === label)!;
const click = async (label: string) => { expect(button(label), label).toBeTruthy(); await act(async () => button(label).click()); };
async function change(label: string, value: string) {
  const element = host.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!; expect(element, label).toBeTruthy();
  const prototype = element.tagName === "SELECT" ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
}
async function render() { await act(async () => root.render(React.createElement(Home))); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.queries = []; state.fetching = false; state.loading = false; state.empty = false; state.error = false; state.clamp = null;
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("sales register Home 1218 integration", () => {
  it("sends search/type/date/order to server, resets page atomically and never re-filters returned matches", async () => {
    await render(); expect(state.query).toMatchObject({ page: 1, limit: 50, includeSummary: true, sortBy: "createdAt", sortDirection: "desc" });
    await click("Next"); expect(state.query.page).toBe(2);
    await change("Search all active invoices", "hidden needle");
    expect(state.query).toMatchObject({ page: 1, search: "hidden needle" }); expect(state.table.entries.map((entry: any) => entry.id)).toEqual(["server-invoice"]);
    expect(state.queries.some(input => input.search === "hidden needle" && input.page !== 1)).toBe(false);
    await click("Next"); await change("Sale type across all active invoices", "partial"); expect(state.query).toMatchObject({ page: 1, saleType: "partial" });
    await click("Next"); await change("Sort all invoices", "totalPriceDinar"); expect(state.query).toMatchObject({ page: 1, sortBy: "totalPriceDinar" });
    await click("Next"); await change("Invoice sort direction", "asc"); expect(state.query).toMatchObject({ page: 1, sortDirection: "asc" });
    await click("Date filter"); await click("Next"); await change("date-from", "2026-12-01"); expect(state.query).toMatchObject({ page: 1, dateFrom: "2026-12-01" });
    await change("date-to", "2026-12-18"); expect(state.query.dateTo).toBe("2026-12-18");
    await click("Reset register filters"); expect(state.query).toMatchObject({ page: 1, search: "", saleType: "all", sortBy: "createdAt", sortDirection: "desc" }); expect(state.query.dateFrom).toBeUndefined();
  });
  it("uses matching metadata rather than visible-page arithmetic and hides stale metrics while refreshing or failed", async () => {
    await render(); expect(host.querySelector(".sales-summary")?.textContent).toContain("505,000"); expect(host.textContent).toContain("not cash collected");
    expect(host.textContent).toContain("101 matching invoices"); expect(host.textContent).not.toContain("page only");
    state.fetching = true; await render(); expect(host.querySelector(".sales-summary")).toBeNull(); expect(host.querySelector(".pearl-sales-pagination")).toBeNull();
    state.fetching = false; state.error = true; await render(); expect(host.querySelector(".sales-summary")).toBeNull(); expect(host.querySelector('[data-testid="sales-table"]')).toBeNull();
  });
  it("disables reversed-date reads and hides rows, review and totals instead of leaking previous data", async () => {
    await render(); await click("Date filter"); await change("date-from", "2026-12-19"); await change("date-to", "2026-12-18");
    expect(state.query.enabled).toBe(false); expect(host.querySelector('[role="alert"]')?.textContent).toContain("End date must not precede start date");
    expect(host.querySelector(".sales-summary")).toBeNull(); expect(host.querySelector('[data-testid="sales-table"]')).toBeNull(); expect(host.querySelector(".pearl-sales-review")).toBeNull();
    await click("Clear dates"); expect(state.query.enabled).toBe(true); expect(host.querySelector('[data-testid="sales-table"]')).toBeTruthy();
  });
  it("accepts server page clamping without losing search/filter state", async () => {
    await render(); await change("Search all active invoices", "needle"); await click("Next"); expect(state.query.page).toBe(2);
    state.clamp = 1; await render(); expect(state.query).toMatchObject({ page: 1, search: "needle" });
  });
  it("keeps the mounted search input and focus when a new server filter query is loading", async () => {
    await render();
    const input = host.querySelector<HTMLInputElement>('[aria-label="Search all active invoices"]')!;
    input.focus(); state.fetching = true; state.loading = true;
    await change("Search all active invoices", "needle");
    expect(host.querySelector('[aria-label="Search all active invoices"]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(host.querySelector(".sales-summary")).toBeNull();
  });
  it("describes empty searches as full-register results instead of old current-page filters", async () => {
    await render(); state.empty = true; await change("Search all active invoices", "missing");
    expect(host.textContent).toContain("No active invoices match across the full register");
    expect(host.textContent).not.toContain("current page search");
    await click("Clear filters"); expect(state.query).toMatchObject({ page: 1, search: "", saleType: "all" });
  });
});
