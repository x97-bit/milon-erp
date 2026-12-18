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
    expect(container?.textContent).toContain(`تعذر تحميل ${label === "الأرباح والخسائر" ? "تقرير " : ""}${label}`);
    expect(container?.textContent).not.toContain("98,765");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    await act(async () => retry?.click());
    expect(query.refetch).toHaveBeenCalledTimes(1);
  });
  it("hides previously fetched cash amounts during a pending background refetch", async () => {
    mocks.cash.isError = false; mocks.cash.isFetching = true;
    await render(createElement(CashFlowSection, { dateFrom: "", dateTo: "" }));
    expect(container?.textContent).toContain("جارٍ التحقق من التدفق النقدي");
    expect(container?.textContent).not.toContain("98,765");
  });
});
