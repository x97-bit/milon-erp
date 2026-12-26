/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesRegisterSummary1218 } from "../shared/salesRegister1218";

const state = vi.hoisted(() => ({ input: null as any, summary: null as any, locale: "en" as "en" | "ar" | "ckb" }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string) => value }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: (input: any) => {
  state.input = input;
  return { entries: [
    { id: "a", customerName: "Shared", customerProfileId: "profile-a", sellerName: "Seller", item: "Cable", priceDinar: 100, priceUSD: 1, saleDate: "2026-12-18" },
    { id: "b", customerName: "Shared", customerProfileId: "profile-b", sellerName: "Seller", item: "Cable", priceDinar: 100, priceUSD: 1, saleDate: "2026-12-18" },
  ], totalRevenueDinar: 200, totalRevenueUSD: 2, summary: state.summary };
} }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: { reportsView: true, salesView: true }, isLoading: false, isError: false, refetch: vi.fn() }) } },
  reports: { sales: { useQuery: () => ({ data: undefined, isError: false, isLoading: false }) } },
  inventory: { listAvailable: { useQuery: () => ({ data: [] }) } },
  sales: { paymentSummary: { useQuery: () => ({ data: undefined }) }, pendingBalances: { useQuery: () => ({ data: undefined }) } },
  accounting: { decisionToday: { useQuery: () => ({ data: undefined }) } },
} }));
vi.mock("@/components/StatsCard", () => ({ StatsCard: ({ title, value }: any) => React.createElement("section", { "data-stat-title": title }, React.createElement("span", null, value)) }));
vi.mock("recharts", () => Object.fromEntries(["BarChart", "Bar", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "ResponsiveContainer", "PieChart", "Pie", "Cell", "LineChart", "Line", "AreaChart", "Area"].map(name => [name, () => null])));
import { dashboardRegressionFixture } from "@/pages/Dashboard";
if (!dashboardRegressionFixture) throw new Error("Expected test-only legacy projection");
const Dashboard = dashboardRegressionFixture;

const summary: SalesRegisterSummary1218 = { scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units", customerIdentityBasis: "linked_customer_profile_id", totalSales: 101, totalDinar: 505000, totalUSD: 20, uniqueCustomers: 8, guestInvoiceCount: 13, unlinkedInvoiceCount: 17, uniqueSellers: 3, totalDevicesSold: 202 };
let host: HTMLDivElement, root: Root;
async function render() { await act(async () => root.render(React.createElement(Dashboard))); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.input = null; state.summary = summary; state.locale = "en";
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("Dashboard customer identity metrics 1218", () => {
  it.each([
    ["en", "Linked customers · all active invoices", "Confirmed guest invoices: 13", "Other unlinked invoices: 17"],
    ["ar", "الزبائن المرتبطون · جميع الفواتير النشطة", "فواتير ضيوف مؤكدة: 13", "فواتير غير مرتبطة أخرى: 17"],
    ["ckb", "کڕیارە بەستراوەکان · هەموو پسوڵە چالاکەکان", "پسوڵەی میوانی پشتڕاستکراو: 13", "پسوڵە نەبەستراوەکانی تر: 17"],
  ] as const)("uses full active server scope rather than page names in %s", async (locale, title, guestLabel, unlinkedLabel) => {
    state.locale = locale; await render();
    // No added search/date/type filter: same existing posted/all-active scope.
    expect(state.input).toEqual({ includeSummary: true });
    expect(host.querySelector(`[data-stat-title="${title}"] span`)?.textContent).toBe("8");
    expect(host.querySelector("[data-guest-invoice-count]")?.textContent).toBe(guestLabel);
    expect(host.querySelector("[data-unlinked-invoice-count]")?.textContent).toBe(unlinkedLabel);
    // Unrelated page-local totals retain their previous values.
    expect(host.querySelector('[data-stat-title="إجمالي المبيعات"] span')?.textContent).toBe("2");
    expect(host.querySelector('[data-stat-title="الإيرادات (دينار)"] span')?.textContent).toBe("200 IQD");
  });
  it("shows unavailable rather than guessing customers from rows when metadata is missing", async () => {
    state.summary = null; await render();
    expect(host.querySelector('[data-stat-title="Linked customers · all active invoices"] span')?.textContent).toBe("—");
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("—");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("—");
  });
  it("rejects old name-count summaries and handles optional count fields safely", async () => {
    const { customerIdentityBasis: _basis, ...legacy } = summary;
    state.summary = legacy; await render();
    expect(host.querySelector('[data-stat-title="Linked customers · all active invoices"] span')?.textContent).toBe("—");
    state.summary = { ...summary, guestInvoiceCount: undefined, unlinkedInvoiceCount: undefined }; await render();
    expect(host.querySelector('[data-stat-title="Linked customers · all active invoices"] span')?.textContent).toBe("8");
    expect(host.querySelector("[data-guest-invoice-count] bdi")?.textContent).toBe("—");
    expect(host.querySelector("[data-unlinked-invoice-count] bdi")?.textContent).toBe("—");
  });
});
