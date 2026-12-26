/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  income: { data: { revenue: { total: 98765 } } as unknown, isLoading: false, isFetching: false, isError: true, refetch: vi.fn() },
  cash: { data: { totalIn: 98765 } as unknown, isLoading: false, isFetching: false, isError: true, refetch: vi.fn() },
  dues: { data: { grandTotal: 98765 } as unknown, isLoading: false, isFetching: false, isError: true, refetch: vi.fn() },
}));
vi.mock("@/lib/trpc", () => ({ trpc: { accounting: {
  profitAndLoss: { useQuery: () => mocks.income },
  cashFlow: { useQuery: () => mocks.cash },
  receivables: { useQuery: () => mocks.dues },
} } }));
vi.mock("@/utils/reportExports", () => ({}));
import { ProfitAndLossSection, CashFlowSection, ReceivablesSection } from "@/components/reports/FinancialAnalysis";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const query of [mocks.income, mocks.cash, mocks.dues]) {
    query.isError = true; query.isLoading = false; query.isFetching = false;
    query.refetch = vi.fn();
  }
  mocks.income.data = { revenue: { total: 98765 } };
  mocks.cash.data = { totalIn: 98765 };
  mocks.dues.data = { grandTotal: 98765 };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  vi.unstubAllGlobals();
});
async function render(component: React.ReactElement) {
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(component));
}

describe("financial report section query states", () => {
  it.each([
    ["الأرباح والخسائر", ProfitAndLossSection, mocks.income],
    ["التدفق النقدي", CashFlowSection, mocks.cash],
    ["الذمم المدينة", ReceivablesSection, mocks.dues],
  ] as const)("does not present cached %s numbers as current after request failure", async (label, Section, query) => {
    await render(createElement(Section as React.ComponentType<{ dateFrom?: string; dateTo?: string }>, { dateFrom: "", dateTo: "" }));
    if (label === "الأرباح والخسائر") {
      expect(container?.querySelector('[data-accounting-report-failure="accounting.profitAndLoss"]')).not.toBeNull();
      expect(container?.textContent).toContain("تعذر تأكيد بيانات التقرير");
      expect(container?.textContent).toContain("البيانات غير متاحة، وليست صفراً");
    } else {
      expect(container?.textContent).toContain(`تعذر تحميل ${label}`);
    }
    expect(container?.textContent).not.toContain("98,765");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(query.refetch).toHaveBeenCalledTimes(1);
  });
  it.each(["loading", "fetching", "missing"] as const)("does not invent profit totals while %s", async state => {
    mocks.income.isError = false;
    mocks.income.isLoading = state === "loading";
    mocks.income.isFetching = state === "fetching";
    if (state === "missing") mocks.income.data = undefined;
    await render(createElement(ProfitAndLossSection, { dateFrom: "2026-11-01", dateTo: "2026-11-30" }));
    expect(container?.textContent).not.toContain("98,765");
    expect(container?.textContent).not.toContain("0 IQD");
    if (state === "missing") {
      expect(container?.querySelector('[data-accounting-report-failure="accounting.profitAndLoss"]')).not.toBeNull();
      const retry = Array.from(container!.querySelectorAll("button")).find(button => button.textContent?.includes("إعادة المحاولة"));
      expect(retry).toBeDefined();
      await act(async () => retry!.click());
      expect(mocks.income.refetch).toHaveBeenCalledTimes(1);
    } else {
      expect(container?.textContent).toContain("جارٍ التحقق من تقرير الأرباح والخسائر");
      expect(container?.querySelector('[data-accounting-report-failure]')).toBeNull();
    }
  });
  it("renders confirmed zero profit data as real zero rather than a missing-report error", async () => {
    mocks.income.isError = false;
    const category = { lineCount: 0, returnedQuantity: 0, revenue: 0, returns: 0, netCost: 0, netRevenue: 0, cost: 0, returnedCost: 0, quantity: 0 };
    mocks.income.data = {
      revenue: { total: 0, maintenance: 0 }, cost: { total: 0, maintenance: 0 }, grossProfit: 0, netProfit: 0, expenses: { total: 0, byCategory: [] },
      itemBreakdown: { categories: Object.fromEntries(["phones", "accessories", "spareParts", "other", "unknown", "invoiceAdjustments"].map(key => [key, { ...category }])), totals: { ...category, grossRevenue: 0, refunds: 0, invoiceRevenueUSD: 0, refundsUSD: 0, invoiceCount: 0, legacyCount: 0, returnsCount: 0 }, diagnostics: {} },
    };
    await render(createElement(ProfitAndLossSection, { dateFrom: "2026-11-01", dateTo: "2026-11-30" }));
    expect(container?.querySelector('[data-accounting-report-failure]')).toBeNull();
    expect(container?.textContent).toContain("صافي الربح");
    expect(container?.textContent).toContain("0 IQD");
  });
  it("hides previously fetched cash amounts during a pending background refetch", async () => {
    mocks.cash.isError = false; mocks.cash.isFetching = true;
    await render(createElement(CashFlowSection, { dateFrom: "", dateTo: "" }));
    expect(container?.textContent).toContain("جارٍ التحقق من التدفق النقدي");
    expect(container?.textContent).not.toContain("98,765");
  });
});
