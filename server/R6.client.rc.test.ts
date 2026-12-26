/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "en" as "en" | "ar" | "ckb", payment: undefined as any }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string) => value }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: () => ({ entries: [], totalRevenueDinar: 0, totalRevenueUSD: 0, summary: null }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: { userId: "dashboard-reader", salesView: true, reportsView: true }, isLoading: false, isError: false, refetch: vi.fn() }) } },
  reports: { sales: { useQuery: () => ({ data: undefined, isLoading: false, isError: false }) } },
  inventory: { listAvailable: { useQuery: () => ({ data: [] }) } },
  sales: { paymentSummary: { useQuery: () => ({ data: state.payment }) }, pendingBalances: { useQuery: () => ({ data: undefined }) } },
  accounting: { decisionToday: { useQuery: () => ({ data: undefined }) } },
} }));
vi.mock("@/components/StatsCard", () => ({ StatsCard: () => null }));
vi.mock("recharts", () => Object.fromEntries(["BarChart", "Bar", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "ResponsiveContainer", "PieChart", "Pie", "Cell", "LineChart", "Line", "AreaChart", "Area"].map(name => [name, () => null])));
import { dashboardRegressionFixture } from "@/pages/Dashboard";
if (!dashboardRegressionFixture) throw new Error("Expected test-only legacy projection");
const Dashboard = dashboardRegressionFixture;

let host: HTMLDivElement, root: Root;
const render = async () => { await act(async () => root.render(React.createElement(Dashboard))); };
const content = (selector: string) => host.querySelector(selector)?.textContent;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.locale = "en";
  state.payment = {
    cash: { count: 3, total: 150000 }, electronic: { count: 1, total: 50000 },
    credit: { count: 1, total: 200000 }, installment: { count: 3, total: 300000 },
    delivery: { count: 1, total: 80000 }, partial: { count: 1, total: 100000 },
    collections: { total: 200000 }, revenue: { total: 830000 }, receivables: { total: 570000, totalUSD: 12.55 },
  };
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("R6 dashboard keeps receipts, invoice value and account dues distinct", () => {
  it.each([
    ["en", "Total upfront receipts", "Invoice revenue before returns", "Current store account receivables", "Credit invoice value"],
    ["ar", "إجمالي التحصيل عند البيع", "إيراد الفواتير قبل المرتجعات", "ذمم حسابات المتجر الحالية", "قيمة فواتير الأجل"],
    ["ckb", "کۆی پارەی وەرگیراو لە کاتی فرۆشتن", "داهاتی پسوڵەکان پێش گەڕاندنەوە", "قەرزی ئێستای هەژمارەکانی دوکان", "بەهای پسوڵەکانی قەرز"],
  ] as const)("renders distinct localized amounts in %s without combining USD and IQD", async (locale, collection, revenue, due, credit) => {
    state.locale = locale; await render();
    expect(content("[data-payment-collections]")).toBe(`${collection}200,000 IQD`);
    expect(content("[data-payment-revenue]")).toBe(`${revenue}830,000 IQD`);
    expect(content("[data-payment-receivables]")).toBe(`${due}570,000 IQD+ $12.55`);
    expect(content("[data-payment-partial-value]")).toContain("100,000 IQD");
    expect(host.textContent).toContain(credit);
    for (const selector of ["[data-payment-collections]", "[data-payment-revenue]", "[data-payment-receivables]"]) {
      expect(host.querySelector(`${selector} bdi`)?.getAttribute("dir")).toBe("ltr");
    }
  });
  it("explains why invoice revenue cannot be added to collected money", async () => {
    await render();
    expect(content("[data-payment-summary-basis]")).toContain("Invoice values are not cash received");
    expect(content("[data-payment-summary-basis]")).toContain("excludes later payments and net refunds");
    expect(host.textContent).toContain("Cash received upfront");
    expect(host.textContent).toContain("Non-cash received upfront");
  });
  it("shows unavailable new metrics, never a fabricated zero, with an older API response", async () => {
    delete state.payment.collections; delete state.payment.revenue; delete state.payment.receivables;
    await render();
    for (const selector of ["[data-payment-collections]", "[data-payment-revenue]", "[data-payment-receivables]"]) {
      expect(content(selector)).toContain("— IQD"); expect(content(selector)).not.toContain("0 IQD");
    }
    expect(host.textContent).toContain("150,000 IQD");
  });
  it("shows unavailable instead of zero when the summary query has no data", async () => {
    state.payment = undefined; await render();
    expect(content("[data-payment-partial-value]")).toContain("— IQD");
    const card = host.querySelector("[data-payment-summary-basis]")?.parentElement;
    expect(card?.textContent).not.toContain("0 IQD");
  });
});
