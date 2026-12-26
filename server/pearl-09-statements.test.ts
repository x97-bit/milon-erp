import { execFileSync } from "node:child_process";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { nodes, parse, ts } from "./fixtures/css/sourceBehavior";
/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const exportMocks = vi.hoisted(() => ({ pdf: vi.fn(), excel: vi.fn() }));
vi.mock("@/utils/accountingReportExports", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/utils/accountingReportExports")>(),
  downloadConsolidatedAccountingPdf: exportMocks.pdf,
  downloadConsolidatedAccountingExcel: exportMocks.excel,
}));
const state = vi.hoisted(() => ({
  language: "ar",
  queries: {} as Record<string, any>,
  inputs: [] as { path: string; input: unknown; options: unknown }[],
  mutations: [] as { path: string; input: unknown }[],
  manage: true,
  admin: true,
  permissionLoading: false,
  permissionError: false,
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    locale: state.language,
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
    setLanguage: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: () => true,
    canManage: () => state.manage,
    isAdmin: state.admin,
    isLoading: state.permissionLoading,
    isError: state.permissionError,
  }),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
function node(route = ""): any {
  return new Proxy(() => undefined, {
    get: (_target, prop) => {
      const key = String(prop);
      if (key === "useQuery")
        return (input: unknown, options: unknown) => {
          state.inputs.push({ path: route, input, options });
          return (
            state.queries[route] || {
              data: undefined,
              isLoading: false,
              isFetching: false,
              isError: false,
              isSuccess: false,
              error: null,
              refetch: vi.fn(),
            }
          );
        };
      if (key === "useMutation")
        return (options: any = {}) => {
          const [isPending, setPending] = React.useState(false);
          const mutateAsync = async (input: unknown) => {
            state.mutations.push({ path: route, input });
            setPending(true);
            const result = { success: true, reconciliation: "Synthetic reconciliation" };
            try {
              await Promise.resolve();
              await options.onSuccess?.(result, input);
              return result;
            } finally {
              await options.onSettled?.();
              setPending(false);
            }
          };
          return { mutate: (input: unknown) => { void mutateAsync(input).catch(() => {}); }, mutateAsync, isPending };
        };
      if (key === "useUtils") return () => node("utils");
      if (key === "invalidate") return vi.fn();
      return node(route ? `${route}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children, dir }: any) => createElement("div", { dir }, children),
  TabsList: ({ children }: any) =>
    createElement("div", { role: "tablist" }, children),
  TabsTrigger: ({ children }: any) =>
    createElement("button", { role: "tab" }, children),
  TabsContent: ({ children }: any) => createElement("div", null, children),
}));
import Accounting from "@/pages/Accounting";
import { ClassicStatements as AccountStatements, formatBalance } from "@/pages/AccountStatements";
import { ReceivablesTab } from "@/components/accounting/ReceivablesTab";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const query = (data: unknown, overrides: Record<string, unknown> = {}) => ({
  data,
  isSuccess: true,
  isLoading: false,
  isFetching: false,
  isError: false,
  error: null,
  refetch: vi.fn(),
  ...overrides,
});
async function render(component: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(component));
}
async function click(label: string) {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find(b => b.textContent?.trim() === label);
  expect(button, `button ${label}`).toBeDefined();
  await act(async () => button?.click());
}
async function selectAccount(label: string) {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
  ].find(b => b.textContent?.includes(label));
  expect(button, `account ${label}`).toBeDefined();
  await act(async () => button?.click());
}
async function changeDate(id: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`#${id}`);
  expect(input, id).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    input!.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const exportData = () => ({
  generatedAt: "2026-11-30T12:00:00Z",
  store: { id: "synthetic-financial", name: "Synthetic store" },
  period: { startDate: "2026-11-01", endDate: "2026-11-30" },
  report: { revenue: { total: 100_000, phoneSalesUSD: 25.5 }, costs: { total: 60_000 }, profit: { net: 40_000 } },
  cashFlow: { totalIn: 70_000, totalOut: 5_000, netFlow: 65_000 },
  receivables: { grandTotal: 30_000, grandTotalUSD: 12.5 },
  reconciliation: { status: "open", periods: [] },
});
async function prepareExport() {
  const data = exportData();
  const refetch = vi.fn().mockResolvedValue({ data, error: null });
  state.queries["accounting.reports.consolidated"] = query(undefined, { refetch });
  await render(createElement(Accounting, { initialExportPeriod: "custom" }));
  await changeDate("accounting-export-start-date", data.period.startDate);
  await changeDate("accounting-export-end-date", data.period.endDate);
  return { data, refetch };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in financial fixtures"); }));
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/accounting");
  exportMocks.pdf.mockReset().mockResolvedValue(undefined);
  exportMocks.excel.mockReset().mockResolvedValue(undefined);
  state.language = "ar";
  state.queries = {};
  state.inputs = [];
  state.mutations = [];
  state.manage = true;
  state.admin = true;
  state.permissionLoading = false;
  state.permissionError = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Pearl 09 financial presentation", () => {
  it("keeps IQD and USD separate in account balances", () => {
    expect(formatBalance({ IQD: 1200, USD: 10 })).toBe("1,200 IQD · $10.00");
  });
  it("hides stale supplier ledger and explains export readiness during refresh", async () => {
    state.queries["suppliers.list"] = query([
      { id: "supplier-test", name: "TEST-SUPPLIER" },
    ]);
    state.queries["accounting.statements.supplier"] = query(
      {
        entries: [
          {
            description: "STALE-SUPPLIER-ENTRY",
            type: "purchase",
            debit: 98765,
          },
        ],
        closingBalance: 98765,
      },
      { isFetching: true }
    );
    await render(createElement(AccountStatements));
    await selectAccount("TEST-SUPPLIER");
    expect(container?.textContent).not.toContain("STALE-SUPPLIER-ENTRY");
    expect(container?.textContent).not.toContain("98,765");
    expect(container?.textContent).toContain("التصدير متوقف");
  });
  it("never disguises failed delivery directory as an empty register", async () => {
    state.queries["delivery.listCompanies"] = query(
      [{ id: "old", name: "STALE-COMPANY" }],
      { isError: true }
    );
    await render(createElement(AccountStatements));
    expect(container?.textContent).not.toContain("STALE-COMPANY");
    expect(container?.textContent).not.toContain("لا توجد شركات توصيل");
    expect(
      container?.querySelector('[data-operational-query-state="error"]')
    ).not.toBeNull();
  });
  it("waits for all employee financial sources before showing salary totals", async () => {
    state.queries["hr.employees.list"] = query([
      { id: "employee-test", name: "TEST-EMPLOYEE" },
    ]);
    state.queries["hr.payroll.list"] = query([
      { employeeId: "employee-test", netSalary: 777000 },
    ]);
    state.queries["hr.advances.list"] = query([], { isFetching: true });
    state.queries["hr.rewardsPenalties.list"] = query([]);
    await render(createElement(AccountStatements));
    await selectAccount("TEST-EMPLOYEE");
    expect(container?.textContent).not.toContain("777,000");
    expect(container?.textContent).toContain("التصدير متوقف");
  });
  it("shows read-only expense reason and never exposes mutation controls without management grant", async () => {
    state.manage = false;
    state.queries["accounting.expenses.list"] = query({
      items: [
        {
          id: "expense-test",
          category: "other",
          expenseDate: "2026-11-21",
          amountDinar: 100,
        },
      ],
    });
    await render(createElement(Accounting));
    await click("المصروفات");
    expect(container?.textContent).toContain("عرض فقط");
    expect(
      [...document.querySelectorAll("button")].some(
        b => b.textContent?.trim() === "إضافة مصروف"
      )
    ).toBe(false);
    expect(state.mutations).toEqual([]);
  });
  it("blocks period-management presentation for non-admin even with expense management", async () => {
    state.admin = false;
    await render(createElement(Accounting));
    await click("إقفال الفترة");
    expect(container?.textContent).toContain("للمالك أو الإدارة فقط");
    expect(document.querySelector("#accounting-period-start")).toBeNull();
    expect(state.mutations).toEqual([]);
  });
  it("submits period close independently with the unchanged payload and no expense mutation", async () => {
    await render(createElement(Accounting));
    await click("إقفال الفترة");
    const periodStart = document.querySelector<HTMLInputElement>(
      "#accounting-period-start"
    )?.value;
    const periodEnd = document.querySelector<HTMLInputElement>(
      "#accounting-period-end"
    )?.value;
    expect(container?.textContent).toContain(
      "مستقل عن إغلاق القاصة اليومية وحفظ المصروف"
    );
    await click("تسوية وإقفال الفترة");
    expect(state.mutations).toEqual([
      {
        path: "accounting.periods.close",
        input: { periodStart, periodEnd, closingNotes: undefined },
      },
    ]);
  });
  it("renders English expense labels and permission reasons using the workspace language", async () => {
    state.language = "en";
    state.manage = false;
    state.queries["accounting.expenses.list"] = query({ items: [] });
    await render(createElement(Accounting));
    await click("Expenses");
    expect(container?.textContent).toContain("No expenses in this period");
    expect(container?.textContent).toContain(
      "accounting view and management grants"
    );
    expect(container?.textContent).not.toContain("إضافة مصروف");
  });
  it("keeps report date filters and retry available when no report response was received, without inventing zero totals", async () => {
    state.language = "en";
    const refetch = vi.fn();
    state.queries["accounting.reports.period"] = query(undefined, { refetch });
    await render(createElement(Accounting));
    await click("Period report");
    expect(
      document.querySelector('input[aria-label="Report start date"]')
    ).not.toBeNull();
    expect(
      document.querySelector('input[aria-label="Report end date"]')
    ).not.toBeNull();
    expect(container?.querySelector('[data-accounting-report-failure="accounting.reports.period"]')).not.toBeNull();
    expect(container?.textContent).toContain("Report data could not be confirmed");
    expect(container?.textContent).toContain("Data is unavailable, not zero");
    expect(container?.textContent).not.toContain("0 IQD");
    await click("Retry");
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(state.mutations).toEqual([]);
  });
  it("saves an IQD expense independently with unchanged fields and without period close", async () => {
    await render(createElement(Accounting));
    await click("المصروفات");
    await click("إضافة مصروف");
    const amount = document.querySelector<HTMLInputElement>("#expense-amount");
    expect(amount).not.toBeNull();
    const date =
      document.querySelector<HTMLInputElement>("#expense-date")?.value;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    await act(async () => {
      setter?.call(amount, "12000");
      amount?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = document.querySelector<HTMLFormElement>(
      'form[aria-describedby="expense-dialog-description"]'
    );
    expect(form).not.toBeNull();
    await act(async () =>
      form?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      )
    );
    expect(state.mutations).toEqual([
      {
        path: "accounting.expenses.create",
        input: {
          category: "other",
          description: undefined,
          amountDinar: 12000,
          expenseDate: date,
          paymentMethod: "cash",
          notes: undefined,
        },
      },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("renders receivables aging in English with separate currency lines", async () => {
    state.language = "en";
    await render(
      createElement(ReceivablesTab, {
        isLoading: false,
        report: {
          grandTotal: 5000,
          grandTotalUSD: 50,
          aging: { current: 5000 },
          agingUSD: { current: 50 },
          delivery: { total: 0 },
          collectionPriority: [],
        },
      })
    );
    expect(container?.textContent).toContain("Receivables aging");
    expect(container?.textContent).toContain("5,000 IQD");
    expect(container?.textContent).toContain("$50 USD");
    expect(container?.textContent).not.toContain("5,050");
  });
  it.each([ ["PDF مجمّع", "pdf", "excel"], ["Excel مجمّع", "excel", "pdf"] ] as const)("exports %s independently using the exact scoped server response and a live pre-save guard", async (label, format, other) => {
    const { data, refetch } = await prepareExport();
    const before = JSON.stringify(data);
    await click(label);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(state.inputs.filter(input => input.path === "accounting.reports.consolidated").at(-1)).toEqual({
      path: "accounting.reports.consolidated", input: data.period, options: { enabled: false, retry: false },
    });
    expect(exportMocks[format]).toHaveBeenCalledTimes(1);
    expect(exportMocks[format]).toHaveBeenCalledWith(data, expect.any(Function));
    expect(exportMocks[format].mock.calls[0][0]).toBe(data);
    const beforeSave = exportMocks[format].mock.calls[0][1];
    expect(beforeSave).not.toThrow();
    expect(exportMocks[other]).not.toHaveBeenCalled();
    expect(state.mutations).toEqual([]);
    expect(JSON.stringify(data)).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
    await changeDate("accounting-export-start-date", "2026-11-02");
    expect(beforeSave).toThrow("ACCOUNTING_EXPORT_SCOPE_CHANGED");
  });
  it("serializes export requests, disables both formats during download, then permits an independent retry", async () => {
    const { refetch } = await prepareExport();
    const pending = deferred<void>();
    exportMocks.pdf.mockReturnValueOnce(pending.promise);
    await click("PDF مجمّع");
    const controls = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .filter(button => ["PDF مجمّع", "Excel مجمّع"].includes(button.textContent!.trim()));
    expect(controls).toHaveLength(2);
    expect(controls.map(button => button.disabled)).toEqual([true, true]);
    await act(async () => controls.forEach(button => button.click()));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(exportMocks.pdf).toHaveBeenCalledTimes(1);
    expect(exportMocks.excel).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(controls.map(button => button.disabled)).toEqual([false, false]);
    await click("Excel مجمّع");
    expect(refetch).toHaveBeenCalledTimes(2);
    expect(exportMocks.excel).toHaveBeenCalledTimes(1);
    expect(state.mutations).toEqual([]);
  });
  it.each(["mismatched period", "query error", "empty response"])("refuses both exports for a %s without changing financial records", async (failure) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { data, refetch } = await prepareExport();
    refetch.mockResolvedValue(failure === "mismatched period"
      ? { data: { ...data, period: { ...data.period, endDate: "2026-11-29" } }, error: null }
      : failure === "query error" ? { data, error: new Error("Synthetic unavailable report") } : { data: undefined, error: null });
    await click("PDF مجمّع");
    await click("Excel مجمّع");
    expect(refetch).toHaveBeenCalledTimes(2);
    expect(exportMocks.pdf).not.toHaveBeenCalled();
    expect(exportMocks.excel).not.toHaveBeenCalled();
    expect(state.mutations).toEqual([]);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
  it("rejects an in-flight response after the selected date scope changes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { data, refetch } = await prepareExport();
    const pending = deferred<{ data: ReturnType<typeof exportData>; error: null }>();
    refetch.mockReturnValueOnce(pending.promise);
    await click("PDF مجمّع");
    await changeDate("accounting-export-start-date", "2026-11-02");
    await act(async () => pending.resolve({ data, error: null }));
    expect(exportMocks.pdf).not.toHaveBeenCalled();
    expect(exportMocks.excel).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("Consolidated accounting export failed", expect.objectContaining({ message: "ACCOUNTING_EXPORT_SCOPE_CHANGED" }));
    expect(state.mutations).toEqual([]);
  });
  it("invalidates the download guard when the accounting screen unmounts", async () => {
    await prepareExport();
    await click("PDF مجمّع");
    const beforeSave = exportMocks.pdf.mock.calls[0][1];
    expect(beforeSave).not.toThrow();
    await act(async () => root!.unmount());
    root = undefined;
    expect(beforeSave).toThrow("ACCOUNTING_EXPORT_SCOPE_CHANGED");
    expect(state.mutations).toEqual([]);
  });
  it("disables both export formats for reversed dates without querying or mutating", async () => {
    const { refetch } = await prepareExport();
    await changeDate("accounting-export-start-date", "2026-12-01");
    const controls = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .filter(button => ["PDF مجمّع", "Excel مجمّع"].includes(button.textContent!.trim()));
    expect(controls).toHaveLength(2);
    expect(controls.map(button => button.disabled)).toEqual([true, true]);
    await act(async () => controls.forEach(button => button.click()));
    expect(refetch).not.toHaveBeenCalled();
    expect(exportMocks.pdf).not.toHaveBeenCalled();
    expect(exportMocks.excel).not.toHaveBeenCalled();
    expect(state.mutations).toEqual([]);
  });
  it("preserves financial expressions, lock permissions, independent exports and local mobile CSS", () => {
    const project = path.resolve(__dirname, "..");
    const read = (file: string) =>
      readFileSync(path.join(project, file), "utf8");
    const page = read("client/src/pages/Accounting.tsx");
    const workflow = read("client/src/pages/v6GAccountingWorkflow.ts");
    const original = execFileSync("git", ["show", "559a5349efe9136f6c028d8be1feea69fe5b33b9:client/src/pages/Accounting.tsx"], { encoding: "utf8" });
    expect(original).toContain("const canManagePeriods = canManageExpenses && isAdmin;");
    expect(containsCode(page, 'import { useV6GAccountingWorkflow } from "./v6GAccountingWorkflow"')).toBe(true);
    const entries = nodes(parse(page), ts.isCallExpression).filter(node => node.expression.getText() === "useV6GAccountingWorkflow");
    expect(entries).toHaveLength(1);
    expect(entries[0].arguments.map(arg => arg.getText())).toEqual(["initialExportPeriod", "text"]);
    expect(containsCode(workflow, 'canView, canManageExpenses, canManagePeriods, managementReason')).toBe(true);
    expect(containsCode(page, 'canView, canManageExpenses, canManagePeriods, managementReason')).toBe(true);
    const accounting = [
      "client/src/pages/Accounting.tsx",
      "client/src/pages/v6GAccountingWorkflow.ts",
      "client/src/components/accounting/OverviewTab.tsx",
      "client/src/components/accounting/ReportsTab.tsx",
      "client/src/components/accounting/accountingOverviewModel.ts",
      "client/src/components/accounting/useAccountingActions.ts",
    ].map(read).join("\n");
    const journal = read("client/src/pages/Journal.tsx");
    const statement = read(
      "client/src/components/FinancialStatementDialog.tsx"
    );
    const css = read("client/src/styles/pearl-09-statements.css");
    expect(accounting).toContain(
      "const canManagePeriods = canManageExpenses && isAdmin;"
    );
    const compact = (source: string) => source.replace(/\s+/g, "");
    expect(compact(accounting)).toContain(
      compact("const operatingExpenses = (overview.costs.expenses || 0) + payrollCost + warrantyCost;")
    );
    expect(compact(accounting)).toContain('constnetProfit=overview.profit.net;');
    expect(compact(accounting)).not.toContain('grossProfit-operatingExpenses');
    expect(compact(accounting).match(/netProfit==null\?unavailableProfit:formatDinar\(netProfit\)/g)).toHaveLength(2);
    expect(compact(accounting)).toContain('overview.profit.margin==null?"—"');
    expect(accounting).toContain(
      "downloadConsolidatedAccountingPdf(result.data, checkRange)"
    );
    expect(accounting).toContain(
      "downloadConsolidatedAccountingExcel(result.data, checkRange)"
    );
    expect(journal).toContain("trpc.cashRegister.journal.useQuery(queryInput");
    expect(journal).toContain(
      "const netIQD = (totals?.debitIQD ?? 0) - (totals?.creditIQD ?? 0);"
    );
    expect(compact(statement)).toMatch(
      /constready=Boolean\(query\.data&&query\.data\.id===recordId&&!query\.isLoading&&!query\.isFetching&&!query\.isError,?\);/
    );
    expect(statement).toContain(
      "downloadFinancialStatementPdf(statement, options)"
    );
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("@media (max-width: 640px)");
    expect(css).toContain("prefers-reduced-motion");
  });
});
