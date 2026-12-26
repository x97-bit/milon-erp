/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  grants: new Set<string>(),
  manage: new Set<string>(), admin: false,
  calls: [] as Array<{ path: string; input: any; enabled: boolean }>,
  data: {} as Record<string, any>,
  clipboard: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  canView: (page: string) => state.grants.has(page), canManage: (page: string) => state.manage.has(page),
  permissions:{}, isAdmin: state.admin, isLoading: false, isError: false, refetch: vi.fn(),
}) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  text: (_ar: string, en: string) => en, isRtl: false, locale:"en",
}) }));
function node(path = ""): any {
  return new Proxy(() => undefined, { get(_target, property) {
    const key = String(property);
    if (key === "useQuery") return (input: unknown, options?: { enabled?: boolean }) => {
      const enabled = options?.enabled !== false;
      state.calls.push({ path, input, enabled });
      return { data: enabled ? state.data[path] : undefined, isLoading: false, isFetching: false,
        isSuccess: true, isError: false, error: null, refetch: vi.fn() };
    };
    if (key === "useMutation") return () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
    if (key === "useUtils") return () => node("utils");
    if (key === "invalidate") return vi.fn();
    return node(path ? `${path}.${key}` : key);
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/utils/excelWorkbook", () => ({
  sanitizeSpreadsheetText: (value: unknown) => String(value ?? ""),
  createExcelWorkbook: vi.fn(), addWorksheetFromRows: vi.fn(), downloadExcelWorkbook: vi.fn(),
}));
// Native select adapter exercises the real page handlers without Radix geometry.
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => createElement("select", { value,
    onChange: (event: any) => onValueChange(event.target.value) }, children),
  SelectTrigger: ({ children, ...props }: any) => createElement("optgroup", { label: props["aria-label"] }, children),
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, value }: any) => createElement("option", { value }, children),
  SelectValue: () => null,
}));
import Reports from "@/pages/Reports";
import Accounting, { ExpenseDialog } from "@/pages/Accounting";
import AccountStatements from "@/pages/AccountStatements";
import Journal from "@/pages/Journal";
import { FinancialAnalysis } from "@/components/reports/FinancialAnalysis";
import { clearWorkspaceLeaveGuards, confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
import { DailyMoneyReportPanel } from "@/components/reports/DailyMoneyReport";
import { buildDailyMoneyReport } from "@shared/dailyMoney";
import { resolveStatsRedirect } from "@/pages/StatsRedirect";
import { resolveReportRange } from "@/lib/reportsPeriod";
import { businessDate } from "@shared/businessDate";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const sales = { summary: { salesCount: 0, totalDinar: 0, totalUSD: 0, discountDinar: 0,
  itemsSold: 0, costDinar: 0, profitDinar: 0, marginPercent: 0, returnsCount: 0, refundDinar: 0,
  refundUSD: 0 }, bySeller: [], topItems: [], rows: [] };
const overview = { revenue: { total: 1000, phones: 1000, phonesUSD: 4, accessories: 0,
  externalMaintenance: 0 }, costs: { purchases: 100, accessories: 0, externalMaintenance: 0,
  expenses: 10 }, profit: { gross: 900, net: 890, margin: 89 }, counts: {}, returns: {} };
async function render(Component: React.ComponentType<any>, path: string, props = {}) {
  window.history.replaceState({}, "", path);
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Component, props)));
}
async function navigate(path: string) { await act(async () => window.history.pushState({}, "", path)); }
async function click(label: string) {
  const button = Array.from(container!.querySelectorAll("button")).find(el => el.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function change(selector: string, value: string) {
  const el = container!.querySelector(selector) as HTMLInputElement;
  expect(el).not.toBeNull();
  const prototype = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const query = (path: string) => state.calls.filter(call => call.path === path && call.enabled).at(-1)?.input;
const params = () => new URLSearchParams(window.location.search);
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.calls = []; state.grants = new Set(); state.manage = new Set(); state.admin = false; state.clipboard.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: state.clipboard } });
  state.data = { "reports.sales": sales, "reports.returns": { summary: {}, byMethod: {}, returns: [], exchanges: [] },
    "accounting.overview": overview, "accounting.expenses.summary": [],
    "accounting.statements.customers": [], "suppliers.list": [], "delivery.listCompanies": [],
    "hr.employees.list": [] };
});
afterEach(async () => {
  await act(async () => root?.unmount()); container?.remove();
  root = undefined; container = undefined;
  document.body.innerHTML = ""; clearWorkspaceLeaveGuards(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("finance navigation 20261210 — synthetic UI only", () => {
  it("FIN-02 keeps period, dates and stock filters through tab changes and remount", async () => {
    state.grants = new Set(["reports", "sales", "purchases", "inventory"]);
    await render(Reports, "/reports?tab=sales&period=month");
    await click("Today");
    expect(params().get("period")).toBe("today");
    expect(query("reports.sales")).toEqual({ startDate: businessDate(), endDate: businessDate() });
    await click("Custom");
    await change("#reports-start-date", "2026-11-01");
    await change("#reports-end-date", "2026-11-30");
    await click("Purchases");
    expect(params().get("from")).toBe("2026-11-01");
    expect(query("reports.purchases")).toEqual({ startDate: "2026-11-01", endDate: "2026-11-30" });
    await navigate("/reports?tab=stock&period=all&type=accessory&source=manual");
    expect(query("reports.stock")).toEqual({ productType: "accessory", source: "manual" });
    await click("Today");
    expect(query("reports.stock")).toMatchObject({ productType: "accessory", source: "manual", startDate: businessDate() });
    const saved = window.location.pathname + window.location.search;
    await act(async () => root!.unmount()); container!.remove();
    await render(Reports, saved);
    expect(container!.querySelector('.reports-hub-period[aria-pressed="true"]')?.textContent).toBe("Today");
    expect(query("reports.stock")).toMatchObject({ source: "manual", productType: "accessory" });
  });
  it.each([
    ["from=2026-11-01", "Complete both period dates"],
    ["from=2026-11-20&to=2026-11-01", "Start date is after end date"],
    ["from=bogus&to=2026-11-01", "Complete both period dates"],
  ])("FIN-02 blocks invalid URL ranges without silent replacement: %s", async (dates, error) => {
    state.grants = new Set(["reports", "sales"]);
    await render(Reports, `/reports?tab=sales&period=custom&${dates}`);
    expect(container!.textContent).toContain(error);
    expect(state.calls.some(call => call.enabled)).toBe(false);
  });
  it("FIN-02 responds to same-component URL history changes", async () => {
    state.grants = new Set(["reports", "sales"]);
    await render(Reports, "/reports?tab=sales&period=today");
    await navigate("/reports?tab=sales&period=custom&from=2026-10-01&to=2026-10-31");
    expect(query("reports.sales")).toEqual({ startDate: "2026-10-01", endDate: "2026-10-31" });
    await navigate("/reports?tab=sales&period=all");
    expect(query("reports.sales")).toEqual({});
    expect(container!.querySelector('.reports-hub-period[aria-pressed="true"]')?.textContent).toBe("All time");
  });
  it.each(["sales", "sellers", "turnover", "purchases", "returns", "inventory", "stock"])("FIN-03 preserves custom period for %s", tab => {
    const target = resolveStatsRedirect(`?tab=${tab}&period=custom&from=2026-11-01&to=2026-11-30&next=untrusted`);
    const next = new URLSearchParams(target.split("?")[1]);
    expect(next.get("from")).toBe("2026-11-01"); expect(next.get("to")).toBe("2026-11-30");
    expect(next.has("next")).toBe(false);
  });
  it.each(["from=2026-11-01", "from=2026-11-20&to=2026-11-01"])("FIN-03 leaves invalid legacy boundaries to the blocking validator: %s", dates => {
    const target = resolveStatsRedirect(`?tab=sales&period=custom&${dates}`);
    const next = new URLSearchParams(target.split("?")[1]);
    expect(resolveReportRange("custom", { startDate: next.get("from")!, endDate: next.get("to")! }).error).not.toBeNull();
  });
  it("FIN-03 explains a financial legacy period instead of silently applying another", async () => {
    state.grants = new Set(["accounting"]);
    const target = resolveStatsRedirect("?tab=expenses&period=custom&from=2026-11-01&to=2026-11-30");
    await render(Accounting, target);
    expect(container!.textContent).toContain("Its old period is not applied here");
    expect(container!.querySelector('[data-financial-analysis="expenses"]')).not.toBeNull();
  });
  it.each([false, true])("FIN-04 gates empty sales links on sales-add (granted=%s)", async granted => {
    state.grants = new Set(["reports", "sales", ...(granted ? ["newSale"] : [])]);
    await render(Reports, "/reports?tab=sales");
    expect(Boolean(container!.querySelector('a[href="/new-sale"]'))).toBe(granted);
    if (!granted) expect(container!.textContent).toContain("Choose a wider period above");
  });
  it("FIN-04 offers no blocked sales-registry CTA to returns-only readers", async () => {
    state.grants = new Set(["reports", "returns"]);
    await render(Reports, "/reports?tab=returns");
    expect(container!.querySelector('a[href="/sales"]')).toBeNull();
    expect(container!.textContent).toContain("Choose a wider period above");
  });
  it.each(["expenses", "daily", "maintenance"])("FIN-01 renders the intended analysis from an actual same-page card link: %s", async view => {
    state.grants = new Set(["accounting", "reports", "maintenance"]);
    await render(Accounting, "/accounting");
    const link = container!.querySelector<HTMLAnchorElement>(`a[href="/accounting?section=analysis&tab=${view}"]`)!;
    expect(link).not.toBeNull();
    await act(async () => link.click());
    expect(params().get("section")).toBe("analysis");
    expect(params().get("tab")).toBe(view);
    expect(container!.querySelector(`[data-financial-analysis="${view}"]`)).not.toBeNull();
  });
  it("FIN-01 updates actual accounting content after a same-page card link", async () => {
    state.grants = new Set(["accounting", "reports", "maintenance"]);
    await render(Accounting, "/accounting");
    const link = container!.querySelector<HTMLAnchorElement>('a[href="/accounting?section=analysis&tab=expenses"]');
    expect(link).not.toBeNull();
    await act(async () => link!.click());
    expect(params().get("section")).toBe("analysis");
    expect(container!.querySelector('[data-financial-analysis="expenses"]')).not.toBeNull();
    expect(Array.from(container!.querySelectorAll('[aria-pressed="true"]')).some(el => el.textContent === "Financial analysis")).toBe(true);
    await click("Expenses");
    expect(params().get("section")).toBe("expenses");
    expect(params().has("tab")).toBe(false);
    expect(container!.querySelector('[data-financial-analysis]')).toBeNull();
    const saved = window.location.pathname + window.location.search;
    await act(async () => root!.unmount()); container!.remove();
    await render(Accounting, saved);
    expect(params().get("section")).toBe("expenses");
    expect(state.calls.some(call => call.path === "accounting.expenses.list" && call.enabled)).toBe(true);
    await navigate("/accounting?section=analysis&tab=expenses");
    expect(container!.querySelector('[data-financial-analysis="expenses"]')).not.toBeNull();
    await navigate("/accounting?section=receivables");
    expect(container!.querySelector('[data-financial-analysis]')).toBeNull();
  });
  it("keeps exact overview dates across report and analysis links", async () => {
    state.grants = new Set(["accounting", "reports", "maintenance"]);
    state.data["accounting.overview"] = { ...overview, period: { type: "previousMonth", startDate: "2026-11-01", endDate: "2026-11-30" } };
    await render(Accounting, "/accounting?scope=previousMonth");
    expect(container!.querySelector('a[href="/reports?tab=sales&period=custom&from=2026-11-01&to=2026-11-30"]')).not.toBeNull();
    const link = container!.querySelector<HTMLAnchorElement>('a[href^="/accounting?section=analysis&tab=expenses&"]')!;
    await act(async () => link.click());
    expect(params().get("scope")).toBe("previousMonth");
    expect(params().get("from")).toBe("2026-11-01");
    expect(params().get("to")).toBe("2026-11-30");
  });
  it("FIN-12 changes export scope independently of the explicitly named overview selector", async () => {
    state.grants = new Set(["accounting"]);
    await render(Accounting, "/accounting");
    const exportSelect = container!.querySelector('optgroup[label="Consolidated accounting report period"]')!.parentElement!;
    exportSelect.id = "export-scope";
    await change("#export-scope", "today");
    expect(query("accounting.overview")).toEqual({ period: "month", asOf: businessDate() });
    await change("#export-scope", "custom");
    expect(query("accounting.overview")).toEqual({ period: "month", asOf: businessDate() });
    const overviewSelect = container!.querySelector('optgroup[label="Overview period"]')!.parentElement!;
    overviewSelect.id = "overview-scope";
    await change("#overview-scope", "week");
    expect(query("accounting.overview")).toEqual({ period: "week", asOf: businessDate() });
    expect(new URLSearchParams(window.location.search).get("scope")).toBe("week");
    expect(container!.textContent).toContain("Overview scope: Last 7 days");
  });
  it("FIN-05 queries no unavailable statement branches and restores the allowed URL tab", async () => {
    state.grants = new Set(["accounting"]);
    await render(AccountStatements, "/account-statements?tab=employees");
    expect(container!.querySelector('[data-filter="customer"]')?.textContent).toBe('Customers');
    for(const f of ['supplier','employee','delivery','direct','debt','maintenance','installment'])expect(container!.querySelector(`[data-filter="${f}"]`)).toBeNull();
    expect(state.calls.filter(c=>c.enabled&&c.path==='partyBrowse.list').at(-1)?.input).toMatchObject({filter:'all'});
    expect(state.calls.some(call => call.enabled && /^(hr|suppliers|delivery)\./.test(call.path))).toBe(false);
    state.grants = new Set(["accounting", "suppliers", "purchases", "sales", "hrEmployees", "hrPayroll", "hrAdvances", "hrRewards"]);
    await act(async () => root!.render(createElement(AccountStatements)));
    expect(container!.querySelector('[data-filter][aria-pressed="true"]')?.textContent).toBe("Employees");
    await navigate("/account-statements?tab=suppliers");
    expect(container!.querySelector('[data-filter][aria-pressed="true"]')?.textContent).toBe("Suppliers");
    expect(state.calls.filter(c=>c.enabled&&c.path==='partyBrowse.list').at(-1)?.input).toMatchObject({filter:'supplier'});
    expect(state.calls.some(c=>c.enabled&&c.path==='suppliers.list')).toBe(false);
  });
  it.each(["debts", "installments"] as const)("FIN-13 provides one semantic link with no nested button: %s", view => {
    // Covered by a real rendered component below; this protects allowed view contracts too.
    expect(resolveStatsRedirect(`?tab=${view}`)).toContain(`tab=${view}`);
  });
  it("FIN-13 renders both summary actions as anchors without nested interactive controls", async () => {
    state.data["debts.stats"] = { totalDebts: 1, totalIQD: 1000, paidIQD: 0, totalUSD: 0, remainingIQD: 1000 };
    state.data["installments.stats"] = { totalContracts: 1, totalCollected: 0, totalRemaining: 1000 };
    const props = { view: "debts", onViewChange: vi.fn(), canView: () => true, startDate: "2026-11-01", endDate: "2026-11-30" };
    await render(FinancialAnalysis, "/accounting", props);
    const debts = container!.querySelector<HTMLAnchorElement>('a[href="/debts"]')!;
    expect(debts).not.toBeNull(); expect(debts.querySelector("button")).toBeNull(); expect(debts.tabIndex).toBe(0);
    await act(async () => root!.render(createElement(FinancialAnalysis, { ...props, view: "installments" } as any)));
    const installments = container!.querySelector<HTMLAnchorElement>('a[href="/installments"]')!;
    expect(installments).not.toBeNull(); expect(installments.querySelector("button")).toBeNull(); expect(installments.tabIndex).toBe(0);
  });
  it.each(["sale", "debt_payment", "installment_payment", "cash_transaction", "deleted_source"])("FIN-06 exposes a copyable ID but no invented source route: %s", async referenceType => {
    state.data["cashRegister.journal"] = { entries: [{ id: "j1", sequenceNumber: 1, entryDate: "2026-11-01", entryType: "sale",
      description: "Synthetic journal", relatedParty: null, referenceType, referenceId: "synthetic-source-01",
      debitAmountIQD: 1000, creditAmountIQD: 0, debitAmountUSD: 4, creditAmountUSD: 0,
      createdAt: "2026-11-01T08:00:00Z" }], totals: { count: 1, debitIQD: 1000, creditIQD: 0, debitUSD: 4, creditUSD: 0 } };
    await render(Journal, "/journal");
    expect(container!.textContent).toContain("synthetic-source-01");
    const open = container!.querySelector<HTMLButtonElement>('button[aria-label="View entry 1 details"]')!;
    await act(async () => { open.focus(); open.click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("synthetic-source-01");
    expect(dialog.querySelector("a")).toBeNull();
    const copy = Array.from(dialog.querySelectorAll("button")).find(el => el.textContent === "Copy reference ID")!;
    await act(async () => copy.click());
    expect(state.clipboard).toHaveBeenCalledWith("synthetic-source-01");
    expect(dialog.textContent).toContain("1,000 IQD"); expect(dialog.textContent).toContain("$4.00");
  });
  it("FIN-06 explains missing journal reference IDs", async () => {
    state.data["cashRegister.journal"] = { entries: [{ id: "j1", sequenceNumber: 1, entryDate: "2026-11-01", entryType: "sale",
      description: "Synthetic missing source", referenceType: null, referenceId: null, createdAt: "2026-11-01" }], totals: { count: 1 } };
    await render(Journal, "/journal");
    await act(async () => container!.querySelector<HTMLButtonElement>('button[aria-label="View entry 1 details"]')!.click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Reference ID unavailable");
  });
  it("FIN-06 restores the semantic entry button after a pointer-opened row closes", async () => {
    state.data["cashRegister.journal"] = { entries: [{ id: "j1", sequenceNumber: 1, entryDate: "2026-11-01", entryType: "sale",
      description: "Synthetic pointer source", referenceType: null, referenceId: null, createdAt: "2026-11-01" }], totals: { count: 1 } };
    await render(Journal, "/journal");
    const opener = container!.querySelector<HTMLButtonElement>('button[aria-label="View entry 1 details"]')!;
    const row = container!.querySelector<HTMLTableRowElement>("tbody tr")!;
    await act(async () => row.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("FIN-01 aligns the analysis URL after a domain grant changes", async () => {
    state.grants = new Set(["accounting", "maintenance"]);
    await render(Accounting, "/accounting?section=analysis&tab=maintenance");
    expect(params().get("tab")).toBe("maintenance");
    state.grants = new Set(["accounting"]);
    await act(async () => root!.render(createElement(Accounting)));
    expect(params().get("tab")).toBe("pnl");
    expect(container!.querySelector('[data-financial-analysis="pnl"]')).not.toBeNull();
    state.grants.clear();
    await act(async () => root!.render(createElement(Accounting)));
    expect(params().get("section")).toBe("overview");
    expect(container!.querySelector('[data-financial-analysis]')).toBeNull();
  });
  it("FIN-04 also removes blocked next-step links from empty accounting overview", async () => {
    state.grants = new Set(["accounting"]);
    state.data["accounting.overview"] = {
      revenue: { total: 0, phonesUSD: 0 },
      costs: { purchases: 0, accessories: 0, externalMaintenance: 0, expenses: 0 },
      profit: { gross: 0, net: 0 }, counts: {}, returns: { count: 0 },
    };
    await render(Accounting, "/accounting");
    expect(container!.textContent).toContain("No financial activity for the selected period");
    expect(container!.querySelector('[data-accounting-report-failure]')).toBeNull();
    expect(container!.querySelector('a[href="/new-sale"]')).toBeNull();
    expect(container!.querySelector('a[href="/inventory"]')).toBeNull();
    state.grants = new Set(["accounting", "newSale", "inventory"]);
    await act(async () => root!.render(createElement(Accounting)));
    expect(container!.querySelector('a[href="/new-sale"]')).not.toBeNull();
    expect(container!.querySelector('a[href="/inventory"]')).not.toBeNull();
  });
  it("registers an expense leave guard only for changed drafts and keeps local cancellation prompt-free", async () => {
    const close = vi.fn();
    const props = { open: true, onClose: close, onSubmit: vi.fn(), isLoading: false };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(ExpenseDialog, "/accounting", props);
    expect(confirmWorkspaceLeave(window.location.href, "/reports")).toBe(true);
    const notes = document.querySelector<HTMLInputElement>("#expense-notes")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(notes, "Synthetic unsaved note");
      notes.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(confirmWorkspaceLeave(window.location.href, "/reports")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    const cancel = Array.from(document.querySelectorAll("button")).find(el => el.textContent === "Cancel")!;
    await act(async () => cancel.click());
    expect(close).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    await act(async () => root!.render(createElement(ExpenseDialog, { ...props, open: false })));
    expect(confirmWorkspaceLeave(window.location.href, "/reports")).toBe(false);
    await act(async () => root!.unmount()); root = undefined;
    expect(confirmWorkspaceLeave(window.location.href, "/reports")).toBe(true);
  });
  it.each([false, true])("FIN-09 daily section links focus their target and respect reduced motion=%s", async reduce => {
    const today = businessDate();
    state.data["accounting.reports.dailyMoney"] = buildDailyMoneyReport({ date: today, today,
      generatedAt: `${today}T08:00:00.000Z`, storeName: "Synthetic store", tillDay: [], journalDay: [],
      journalForTill: [], tillForJournal: [], sources: {}, sessions: [], sessionTotals: [], names: {},
      deferred: [], truncated: { till: false, journal: false } });
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: reduce })));
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await render(DailyMoneyReportPanel, "/accounting?section=analysis&tab=daily", { date: today, onDateChange: vi.fn() });
    expect(container!.querySelector<HTMLButtonElement>('button[aria-label="اليوم التالي"]')!.disabled).toBe(true);
    const link = container!.querySelector<HTMLAnchorElement>('a[href="#dm-sources"]')!;
    await act(async () => link.click());
    expect(document.activeElement?.id).toBe("dm-sources");
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: reduce ? "auto" : "smooth" }));
  });
  it.each([false, true])("FIN-09 uses the mobile body scroll owner with margin and reduced motion=%s", async reduce => {
    const today = businessDate();
    state.data["accounting.reports.dailyMoney"] = buildDailyMoneyReport({ date: today, today,
      generatedAt: `${today}T08:00:00.000Z`, storeName: "Synthetic store", tillDay: [], journalDay: [],
      journalForTill: [], tillForJournal: [], sources: {}, sessions: [], sessionTotals: [], names: {},
      deferred: [], truncated: { till: false, journal: false } });
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: reduce })));
    const windowScroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const bodyScroll = vi.fn();
    Object.defineProperty(document.body, "scrollTo", { configurable: true, value: bodyScroll });
    vi.spyOn(document.body, "scrollHeight", "get").mockReturnValue(1800);
    vi.spyOn(document.body, "clientHeight", "get").mockReturnValue(700);
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
    document.body.style.overflowY = "auto";
    document.body.scrollTop = 120;
    await render(DailyMoneyReportPanel, "/accounting?section=analysis&tab=daily", { date: today, onDateChange: vi.fn() });
    const target = document.getElementById("dm-sources")!;
    target.style.scrollMarginTop = "40px";
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 250 } as DOMRect);
    await act(async () => container!.querySelector<HTMLAnchorElement>('a[href="#dm-sources"]')!.click());
    expect(bodyScroll).toHaveBeenCalledWith({ top: 330, behavior: reduce ? "auto" : "smooth" });
    expect(windowScroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(target);
    document.body.style.overflowY = ""; document.body.scrollTop = 0;
    delete (document.body as any).scrollTo;
  });
  it.each([false, true])("FIN-10 retains admin-only period close while accounting managers can add expenses (admin=%s)", async admin => {
    state.grants = new Set(["accounting"]); state.manage = new Set(["accounting"]); state.admin = admin;
    state.data["accounting.periods.list"] = [];
    await render(Accounting, "/accounting?section=periods");
    expect(Boolean(container!.querySelector("#accounting-period-start"))).toBe(admin);
    await navigate("/accounting?section=expenses");
    expect(Array.from(container!.querySelectorAll("button")).some(el => el.textContent?.includes("Add expense") && !el.disabled)).toBe(true);
    expect(state.calls.some(call => call.path === "accounting.periods.close" && call.enabled)).toBe(false);
  });
});
