/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "ar", section: "overview", data: undefined as any, error: null as any, fetching: false, loading: false, retry: vi.fn(async () => ({})) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, text: (ar: string, en: string) => state.locale === "en" ? en : ar, isRtl: state.locale !== "en" }) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string) => value }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, canManage: () => false, isAdmin: false, isLoading: false, isError: false }) }));
vi.mock("@/hooks/useFinancialDay", () => ({ useFinancialDay: () => "2026-12-21" }));
vi.mock("@/lib/navigationLeaveGuard", () => ({ useWorkspaceLeaveGuard: () => undefined }));
vi.mock("@/utils/accountingReportExports", () => ({ validateAccountingExportDateRange: () => null, downloadConsolidatedAccountingExcel: vi.fn(), downloadConsolidatedAccountingPdf: vi.fn() }));
vi.mock("wouter", () => ({ useSearch: () => `section=${state.section}&from=2026-12-01&to=2026-12-21`, useLocation: () => ["/accounting", vi.fn()], Link: ({ children, href }: any) => createElement("a", { href }, children) }));
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, key) {
    if (key === "useQuery") return () => ({ data: path === "accounting.overview" || path === "accounting.reports.period" || path === "accounting.profitAndLoss" ? state.data : undefined, error: state.error, isError: !!state.error, isLoading: state.loading, isFetching: state.fetching, refetch: state.retry });
    if (key === "useMutation") return () => ({ mutate: vi.fn(), isPending: false });
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return vi.fn();
    return node(path ? `${path}.${String(key)}` : String(key));
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));

import Accounting from "@/pages/Accounting";
import { ProfitAndLossSection } from "@/components/reports/FinancialAnalysis";
import { AccountingReportDiagnostics, AccountingReportFailure } from "@/components/accounting/AccountingReportStatus";

let root: Root;
let container: HTMLDivElement;
const categories = Object.fromEntries(["phones", "accessories", "spareParts", "other", "unknown", "invoiceAdjustments"].map(key => [key, { revenue: 0, returns: 0, netRevenue: 0, cost: 0, returnedCost: 0, netCost: 0, quantity: 0, returnedQuantity: 0, lineCount: 0, invoiceCount: 0, legacyCount: 0 }]));
const evidence = { categories, totals: { invoiceCount: 0, legacyCount: 0, returnsCount: 0, grossRevenue: 0, refunds: 0, netRevenue: 0, cost: 0, returnedCost: 0, netCost: 0, invoiceRevenueUSD: 0, refundsUSD: 0 }, diagnostics: { invoicesWithoutItems: 0, missingReturnItems: 0, legacyMissingCosts: 0, excludedLegacyRows: 0 } };
function zeroReport() { return {
  period: { type: "month", startDate: "2026-12-01", endDate: "2026-12-21", from: "2026-12-01", to: "2026-12-21" },
  revenue: { total: 0, phones: 0, phonesUSD: 0, accessories: 0, externalMaintenance: 0, maintenance: 0 },
  costs: { total: 0, expenses: 0, purchases: 0, accessories: 0, externalMaintenance: 0 }, cost: { total: 0, maintenance: 0 },
  profit: { gross: 0, net: 0, margin: "0" }, grossProfit: 0, netProfit: 0,
  counts: { phoneSales: 0, accessories: 0, externalMaintenance: 0 }, returns: { count: 0 },
  expenses: { total: 0, byCategory: [] }, operatingCosts: { total: 0 },
  itemBreakdown: evidence, diagnostics: { maintenanceMissingCosts: 0 }, expensesByCategory: [], dailySales: [],
}; }
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.locale = "ar"; state.section = "overview"; state.data = undefined; state.error = null; state.fetching = false; state.loading = false; state.retry.mockClear();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function render(view: "overview" | "reports" | "pnl") {
  state.section = view;
  await act(async () => root.render(view === "pnl" ? createElement(ProfitAndLossSection, { dateFrom: "2026-12-01", dateTo: "2026-12-21" }) : createElement(Accounting)));
}
const pathFor = (view: string) => view === "pnl" ? "accounting.profitAndLoss" : view === "reports" ? "accounting.reports.period" : "accounting.overview";

describe("release 1221 report UI behavior, isolated React DOM", () => {
  it.each(["overview", "reports", "pnl"] as const)("%s hides stale zero figures on error, exposes safe diagnostic and retries on click", async view => {
    state.data = zeroReport();
    state.error = { message: "Failed query: select secret_customer from private_table", data: { code: "INTERNAL_SERVER_ERROR", sql: "private_table" } };
    await render(view);
    expect(container.querySelector("[data-accounting-report-failure]")?.getAttribute("data-accounting-report-failure")).toBe(pathFor(view));
    expect(container.textContent).toContain("INTERNAL_SERVER_ERROR");
    expect(container.textContent).toContain("البيانات غير متاحة، وليست صفراً");
    expect(container.textContent).not.toContain("private_table");
    expect(container.textContent).not.toContain("secret_customer");
    const retry = Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes("إعادة المحاولة"));
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it.each(["overview", "reports", "pnl"] as const)("%s treats a missing response as unavailable, not an empty business result", async view => {
    await render(view);
    expect(container.querySelector("[data-accounting-report-failure]")).not.toBeNull();
    expect(container.textContent).toContain("REPORT_UNAVAILABLE");
    expect(container.textContent).not.toContain("الفترة المختارة بلا حركة مالية");
  });

  it.each(["overview", "reports", "pnl"] as const)("%s accepts an authoritative successful zero report", async view => {
    state.data = zeroReport();
    await render(view);
    expect(container.querySelector("[data-accounting-report-failure]")).toBeNull();
    expect(container.textContent).toContain(view === "overview" ? "الفترة المختارة بلا حركة مالية" : "0 IQD");
  });

  it.each(["overview", "reports", "pnl"] as const)("%s does not display cached figures while a new read is pending", async view => {
    state.data = zeroReport(); state.fetching = true;
    await render(view);
    expect(container.textContent).not.toContain("0 IQD");
    expect(container.querySelector("[data-accounting-report-failure]")).toBeNull();
  });

  it("support diagnostics never render arbitrary text in date inputs", async () => {
    await act(async () => root.render(createElement(AccountingReportFailure, {
      path: "accounting.profitAndLoss", startDate: "select private_table", endDate: "2026-12-21",
    })));
    expect(container.textContent).not.toContain("private_table");
  });

  it("overview does not classify USD-only payroll as no financial activity", async () => {
    state.data = zeroReport(); state.data.costs.payrollUSD = 11;
    await render("overview");
    expect(container.textContent).not.toContain("الفترة المختارة بلا حركة مالية");
    expect(container.querySelector("[data-accounting-report-diagnostics]")).not.toBeNull();
  });

  it("P&L shows incomplete cost evidence above the profit figures", async () => {
    state.data = zeroReport(); state.data.diagnostics.maintenanceMissingCosts = 1;
    await render("pnl");
    expect(container.querySelector("[data-accounting-report-diagnostics]")?.textContent).toContain("التكلفة غير مكتملة");
  });

  it.each(["ar", "en", "ckb"])("provides localized failure and incomplete-cost diagnostics in %s", async locale => {
    state.locale = locale;
    await act(async () => root.render(createElement("div", {},
      createElement(AccountingReportFailure, { path: "accounting.reports.period", error: { data: { code: "select secret_table" } } }),
      createElement(AccountingReportDiagnostics, { report: { itemBreakdown: { ...evidence, diagnostics: { ...evidence.diagnostics, legacyMissingCosts: 1 } } } }),
    )));
    expect(container.textContent).toContain("REPORT_UNAVAILABLE");
    expect(container.textContent).not.toContain("secret_table");
    expect(container.textContent).toContain(locale === "en" ? "Costs are incomplete" : locale === "ckb" ? "تێچوو تەواو نییە" : "التكلفة غير مكتملة");
  });
});
