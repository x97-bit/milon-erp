/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesRegisterSummary1218 } from "../shared/salesRegister1218";

const state = vi.hoisted(() => ({ input: null as any, queryOptions: null as any, singleOptions: null as any, response: null as any, fetching: false, error: false, locale: "en" as "ar" | "en" | "ckb", createPayload: null as any }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => false }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, isRtl: state.locale !== "en", text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ sales: { list: { invalidate: vi.fn() } }, inventory: { list: { invalidate: vi.fn() } } }),
  sales: {
    list: { useQuery: (input: unknown, options: unknown) => { state.input = input; state.queryOptions = options; return { data: state.response, isLoading: false, isFetching: state.fetching, isError: state.error, refetch: vi.fn() }; } },
    getById: { useQuery: (_id: string, options: unknown) => { state.singleOptions = options; return { data: null, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }; } },
    create: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: async (payload: unknown) => { state.createPayload = payload; return { id: "created", invoiceNumber: "SN-X" }; } }) },
    update: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }) },
    updateItem: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    delete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    deleteItem: { useMutation: () => ({ mutate: vi.fn() }) },
    bulkDelete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
  },
} }));
import { useSalesStore } from "@/hooks/useSalesStore";
import { initialSalesRegisterControls1218, salesRegisterControlsReducer1218, useSalesRegisterControls1218 } from "@/hooks/useSalesRegisterControls1218";
import { SalesRegisterSummary1218 as Summary } from "@/components/sales/SalesRegisterSummary1218";

const summary: SalesRegisterSummary1218 = { scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units", customerIdentityBasis: "linked_customer_profile_id", totalSales: 101, totalDinar: 505000, totalUSD: 20, uniqueCustomers: 8, guestInvoiceCount: 13, unlinkedInvoiceCount: 17, uniqueSellers: 3, totalDevicesSold: 202 };
let root: Root, host: HTMLDivElement;
let store: ReturnType<typeof useSalesStore>, controls: ReturnType<typeof useSalesRegisterControls1218>;
let options: Parameters<typeof useSalesStore>[0];
function Harness() { store = useSalesStore(options); return null; }
function ControlsHarness() {
  controls = useSalesRegisterControls1218();
  store = useSalesStore({ page: controls.salesPage, search: controls.searchQuery, saleType: controls.saleTypeFilter, sortBy: controls.sortBy, sortDirection: controls.sortDirection, dateFrom: controls.dateRange.from ?? undefined, dateTo: controls.dateRange.to ?? undefined });
  return null;
}
async function render(component: React.ReactElement = React.createElement(Harness)) { await act(async () => root.render(component)); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  options = undefined; state.input = null; state.locale = "en"; state.fetching = false; state.error = false; state.createPayload = null;
  state.response = { items: [], pagination: { page: 1, limit: 50, total: 101, totalPages: 3, hasNext: true, hasPrev: false }, summary };
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("sales register 1218 client contracts", () => {
  it("preserves exact default hook payload and page-local legacy revenue fields for other callers", async () => {
    state.response.items = [{ id: "s", customerName: "Customer", sellerName: "Seller", totalPriceDinar: 5000, totalPriceUSD: 4, saleDate: "2026-12-18", items: [] }];
    await render();
    expect(state.input).toEqual({ page: 1, limit: 50, status: "posted" });
    expect(store.entries).toHaveLength(1); expect(store.totalRevenueDinar).toBe(5000); expect(store.totalRevenueUSD).toBe(4);
    expect(store.summary).toBe(summary); expect(store.summary?.totalDinar).toBe(505000);
  });
  it("forwards full-register filters/order and metadata request without applying a second client filter", async () => {
    options = { page: 3, limit: 50, search: "أحمد", saleType: "partial", dateFrom: "2026-12-01", dateTo: "2026-12-18", sortBy: "totalPriceDinar", sortDirection: "asc", includeSummary: true };
    state.response.items = [{ id: "server-match", customerName: "Not the query", sellerName: "Seller", totalPriceDinar: 100, saleDate: "2026-12-18", items: [{ name: "Different first item" }, { name: "أحمد" }] }];
    await render();
    expect(state.input).toEqual({ ...options, status: "posted" });
    expect(store.entries.map(row => row.id)).toEqual(["server-match"]); expect(store.entries[0].items).toHaveLength(2);
    expect(store.pagination?.total).toBe(101);
  });
  it("does not fabricate global totals from the visible page or retain them on failure/refresh", async () => {
    state.response = { items: [], pagination: state.response.pagination }; await render(); expect(store.summary).toBeNull();
    state.response.summary = summary; state.fetching = true; await render(); expect(store.summary).toBeNull();
    state.fetching = false; state.error = true; await render(); expect(store.summary).toBeNull();
    state.error = false; await render(); expect(store.summary).toBe(summary);
  });
  it("keeps single-invoice detail independent of register filters and metadata", async () => {
    options = { targetId: "detail", search: "ignored", includeSummary: true }; await render();
    expect(state.queryOptions.enabled).toBe(false); expect(state.singleOptions.enabled).toBe(true);
    expect(store.pagination).toBeNull(); expect(store.summary).toBeNull();
  });
  it("allows disabling invalid-date queries while preserving default enabled behavior", async () => {
    options = { enabled: false, dateFrom: "2026-12-19", dateTo: "2026-12-18" }; await render(); expect(state.queryOptions.enabled).toBe(false);
    options = undefined; await render(); expect(state.queryOptions.enabled).toBe(true);
  });
  it("atomically resets page with every filter/order update rather than issuing a stale offset", async () => {
    await render(React.createElement(ControlsHarness));
    for (const update of [() => controls.setSearchQuery("needle"), () => controls.setSaleTypeFilter("credit"), () => controls.setDateRange(previous => ({ ...previous, from: "2026-12-01" })), () => controls.setDateRange(previous => ({ ...previous, to: "2026-12-18" })), () => controls.setSortBy("saleDate"), () => controls.setSortDirection("asc"), () => controls.resetSalesFilters()]) {
      await act(async () => controls.setSalesPage(3)); expect(state.input.page).toBe(3);
      await act(async () => update()); expect(state.input.page).toBe(1);
    }
    expect(controls.searchQuery).toBe(""); expect(controls.dateRange).toEqual({ from: null, to: null }); expect(controls.sortBy).toBe("createdAt");
  });
  it("keeps current filters when the authoritative server page is clamped", () => {
    const filtered = { ...initialSalesRegisterControls1218, page: 3, searchQuery: "needle" };
    expect(salesRegisterControlsReducer1218(filtered, { type: "page", value: 2 })).toEqual({ ...filtered, page: 2 });
  });
  it("does not change the existing create adapter or partial-sale write payload", async () => {
    await render();
    await store.addEntryAsync({ sellerName: "Seller", customerName: "Customer", item: "Cable", color: "", imei: "", priceDinar: 1000, priceUSD: 0, saleDate: "2026-12-18", saleType: "partial", paidNow: 400, existingDebtId: "debt-a", items: [{ inventoryId: "stock-a", name: "Cable", quantity: 2, priceDinar: 500, priceUSD: 0 }] });
    expect(state.createPayload).toMatchObject({ saleType: "partial", paidNow: 400, existingDebtId: "debt-a", items: [{ inventoryId: "stock-a", quantity: 2, priceDinar: 500 }] });
  });
  it.each(["ar", "en", "ckb"] as const)("renders matching metadata with preserved Torino tiles and explicit amount basis in %s", async locale => {
    state.locale = locale; await render(React.createElement(Summary, { summary }));
    expect(host.querySelector(".sales-summary")?.getAttribute("lang")).toBe(locale);
    expect(host.querySelector(".sales-summary")?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(Array.from(host.querySelectorAll(".sales-summary-number")).map(element => element.textContent)).toEqual(["101", "505,000", "8", "202"]);
    expect(host.querySelectorAll('.workspace-metric[data-metric-tone="navy"]')).toHaveLength(4);
    expect(host.querySelectorAll("button,a")).toHaveLength(0);
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("13");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("17");
    if (locale === "en") {
      expect(host.textContent).toContain("not cash collected"); expect(host.textContent).not.toContain("Page revenue");
      expect(host.textContent).toContain("Matching linked customers");
      expect(host.querySelector("[data-guest-invoice-count]")?.textContent).toBe("Confirmed guest invoices: 13");
      expect(host.querySelector("[data-unlinked-invoice-count]")?.textContent).toBe("Other unlinked invoices: 17");
    }
    if (locale === "ar") { expect(host.textContent).toContain("وليست التحصيل النقدي"); expect(host.textContent).toContain("فواتير ضيوف مؤكدة: 13"); expect(host.textContent).toContain("فواتير غير مرتبطة أخرى: 17"); }
    if (locale === "ckb") { expect(host.textContent).toContain("نە پارەی وەرگیراو"); expect(host.textContent).toContain("پسوڵەی میوانی پشتڕاستکراو: 13"); expect(host.textContent).toContain("پسوڵە نەبەستراوەکانی تر: 17"); }
  });
  it("does not render or crash when a summary is missing", async () => {
    await render(React.createElement(Summary, { summary: undefined }));
    expect(host.querySelector(".sales-summary")).toBeNull();
  });
  it("never relabels an old API name-based customer count as linked profiles", async () => {
    const { customerIdentityBasis: _basis, guestInvoiceCount: _guest, unlinkedInvoiceCount: _unlinked, ...legacy } = summary;
    await render(React.createElement(Summary, { summary: legacy as any }));
    expect(Array.from(host.querySelectorAll(".sales-summary-number"))[2].textContent).toBe("—");
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("—");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("—");
    expect(Array.from(host.querySelectorAll(".sales-summary-number"))[0].textContent).toBe("101");
  });
  it("handles partial identity metadata without inventing missing counts", async () => {
    await render(React.createElement(Summary, { summary: { ...summary, guestInvoiceCount: undefined, unlinkedInvoiceCount: undefined } as any }));
    expect(Array.from(host.querySelectorAll(".sales-summary-number"))[2].textContent).toBe("8");
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("—");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("—");
  });
  it("keeps zero identity metadata explicit instead of counting display names", async () => {
    await render(React.createElement(Summary, { summary: { ...summary, totalSales: 0, uniqueCustomers: 0, guestInvoiceCount: 0, unlinkedInvoiceCount: 0 } }));
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("0");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("0");
    expect(Array.from(host.querySelectorAll(".sales-summary-number"))[2].textContent).toBe("0");
  });
});
