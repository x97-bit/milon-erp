import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "@shared/businessDate";
import * as debtDirection from "@shared/debtDirection";
import * as debtPaymentPreview from "@shared/debtPaymentPreview";
import * as agingModel from "@/components/debts/DebtAgingModel";

const presentation = vi.hoisted(() => ({ locale: "en" }));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({ locale: presentation.locale, isRtl: presentation.locale !== "en" }),
}));
import * as agingLocale from "@/components/debts/DebtAgingReport";
import { DebtDueStatus, debtDueState } from "@/components/debts/DebtDueStatus";

const today = "2026-12-21";
const wrapper = ({ children }: any) => React.createElement("div", null, children);
const closedDialog = () => null;
const compiled = new Map<string, string>();

// Execute actual owned views with inert adapters, never importing tRPC/server/database.
function loadView(path: string, imports: Record<string, any>, mobile = false) {
  if (!compiled.has(path)) compiled.set(path, ts.transpileModule(readFileSync(resolve(process.cwd(), path), "utf8"), {
    fileName: path,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText);
  const module = { exports: {} as Record<string, React.ComponentType<any>> };
  runInNewContext(compiled.get(path)!, {
    module, exports: module.exports,
    sessionStorage: { getItem: () => null },
    window: { matchMedia: () => ({ matches: mobile }) },
    require: (name: string) => {
      if (name.endsWith(".css")) return {};
      if (name === "react") return React;
      if (name === "react/jsx-runtime") return jsxRuntime;
      if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
  });
  return module.exports;
}

function fixture(dueDate: unknown, status = "active", direction = "receivable") {
  return Object.freeze({
    id: `synthetic-${String(dueDate)}-${status}`, customerName: "Synthetic account", customerPhone: "",
    customerProfileId: null, description: "", currency: "IQD", direction,
    totalAmount: "100", paidAmount: "25", remainingAmount: "75", status, dueDate,
  });
}
const rows = Object.freeze([
  fixture(null), fixture(today), fixture("2026-12-20"), fixture("2026-12-22", "active", "payable"),
  fixture("2026-12-20", "paid"), fixture("2026-02-30"),
]);
const action = vi.fn();
const actions = {
  canEdit: false, canPayOut: false, canControl: false, canOpenCustomer: false,
  payment: action, statement: action, edit: action, add: action, manage: action, profile: action,
  format: (value: string | number, currency: string) => `${value} ${currency}`,
};
const expectedStates = ["no_due", "today", "overdue", "future", "paid", "no_due"];
const labels: Record<string, string[]> = {
  ar: ["بلا موعد استحقاق", "يستحق اليوم", "متأخر", "لم يستحق بعد", "مسدد"],
  en: ["No due date", "Due today", "Overdue", "Not yet due", "Settled"],
  ckb: ["بێ بەرواری شایستەبوون", "ئەمڕۆ شایستەیە", "دواخراو", "هێشتا شایستە نەبووە", "دراوەتەوە"],
};
function states(html: string) {
  return Array.from(html.matchAll(/data-debt-due="([^"]+)"/g), match => match[1]);
}
function board(mobile = false) {
  return loadView("client/src/components/debts/DebtBoard.tsx", {
    "@radix-ui/react-dialog": { Root: wrapper, Portal: wrapper, Overlay: wrapper, Content: wrapper, Title: wrapper },
    "@/contexts/WorkspaceLocale": { useWorkspaceLanguage: () => ({ isRtl: presentation.locale !== "en" }) },
    "@shared/debtDirection": debtDirection,
    "./DebtAgingReport": agingLocale,
    "./DebtDueStatus": { DebtDueStatus },
    "@/lib/trpc": { trpc: { debts: { statement: { useQuery: () => ({
      isLoading: false, isFetching: false, isError: true, refetch: action,
    }) } } } },
  }, mobile);
}

function renderPage(grid: boolean, displayDay = today) {
  const before = JSON.stringify(rows);
  const query = (data?: unknown) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: action });
  const mutation = () => ({ isPending: false, mutate: action });
  const controls = { Select: wrapper, SelectContent: closedDialog, SelectItem: wrapper, SelectTrigger: wrapper, SelectValue: closedDialog };
  const page = loadView("client/src/pages/Debts.tsx", {
    "@/hooks/useV5BankEnabled": { useV5BankEnabled: () => false },
    "@/components/v2/bankDocument": { BankDocumentControl: closedDialog },
    "@shared/v4bankSelection": { bankSelectionProblem: () => { throw Error('no payment expected'); } },
    "@/components/debts/DebtBoard": { ...board(), useDebtView: () => ({ grid, change: action }) },
    "@/components/debts/DebtAgingReport": agingLocale,
    "@/components/debts/DebtPagedAgingReport": { DebtPagedAgingReport: closedDialog },
    "@/components/debts/DebtDueStatus": { DebtDueStatus },
    "@/lib/debtPagedSearchState": { debtSearchPageForKey: () => 1 },
    "@/components/debts/DebtAgingModel": { ...agingModel, useDebtBusinessDay: () => displayDay },
    "@/components/statements/GlobalPartySelector": { GlobalPartySelector: closedDialog },
    "@/components/debts/unifiedDebtCustomer": { resolveUnifiedDebtCustomer: action },
    "@/components/sales/pos/PosCustomerPicker": { PosCustomerPicker: closedDialog },
    "@/lib/trpc": { trpc: {
      useUtils: () => ({}),
      customerDirectory: { workflowAvailability: { useQuery: () => query() } },
      debts: {
        accountOptions: { useQuery: () => query([]) }, list: { useQuery: () => query([]) },
        searchCreators: { useQuery: () => query([]) },
        searchPage: { useQuery: () => query({ rows, summary: { count: rows.length, receivable: { iqd: 75, usd: 0 }, payable: { iqd: 75, usd: 0 } }, page: 1, pageCount: 1, totalCount: rows.length, today: "2026-12-20" }) },
        stats: { useQuery: () => query() }, getById: { useQuery: () => query() },
        create: { useMutation: mutation }, update: { useMutation: mutation }, recordPayment: { useMutation: mutation },
      },
    } },
    "@/components/TableSkeleton": { TableSkeleton: closedDialog },
    "@/components/ui/button": { Button: wrapper }, "@/components/ui/input": { Input: closedDialog },
    "@/components/ui/select": controls,
    "@/components/ui/dialog": { Dialog: closedDialog, DialogContent: wrapper, DialogHeader: wrapper, DialogTitle: wrapper, DialogDescription: wrapper, DialogFooter: wrapper },
    sonner: { toast: {} },
    "@/hooks/usePermissions": { usePermissions: () => ({ canView: () => true, canManage: () => false, permissions: {} }) },
    "@/contexts/WorkspaceLocale": { useWorkspaceLanguage: () => ({
      locale: presentation.locale, isRtl: presentation.locale !== "en", text: (ar: string, en: string) => presentation.locale === "en" ? en : ar,
    }) },
    "@/components/counter/CounterPage": { CounterPage: wrapper, CounterPageHeader: closedDialog, CounterPanel: wrapper, CounterToolbar: wrapper },
    "@shared/businessDate": { businessDate: () => today }, "@shared/debtDirection": debtDirection,
    "@shared/debtPaymentPreview": debtPaymentPreview,
    "@/components/FinancialStatementDialog": { FinancialStatementDialog: closedDialog },
    "@/components/debts/DebtAccountAdditionDialog": { DebtAccountAdditionDialog: closedDialog },
    "@/components/debts/ExistingDebtAccountPicker": { ExistingDebtAccountPicker: closedDialog },
    "@/components/debts/DebtControls": { DebtControls: closedDialog },
    "@/lib/debtAccountForm": { parseDebtAccountAmount: () => null },
  });
  const html = renderToStaticMarkup(React.createElement(page.default));
  expect(JSON.stringify(rows)).toBe(before);
  expect(action).not.toHaveBeenCalled();
  return html;
}

beforeEach(() => { presentation.locale = "en"; action.mockClear(); });

describe("release 1221 debt due presentation", () => {
  it.each([undefined, null, "", "invalid", "2026-02-30", "2026-12-21T00:00:00Z", new Date("2026-12-21")])("does not call missing/invalid date %s on time", dueDate => {
    expect(debtDueState({ dueDate, status: "active" }, today)).toBe("no_due");
    const html = renderToStaticMarkup(React.createElement(DebtDueStatus, { row: { dueDate, status: "active" }, today }));
    expect(html).toContain("No due date");
    expect(html).not.toContain("Not yet due");
    expect(html).not.toContain("<time");
  });
  it("uses Baghdad day at midnight, not a timestamp's UTC calendar", () => {
    const row = fixture(today);
    expect(debtDueState(row, businessDate(new Date("2026-12-20T20:59:59Z")))).toBe("future");
    expect(debtDueState(row, businessDate(new Date("2026-12-20T21:00:00Z")))).toBe("today");
    expect(debtDueState(row, businessDate(new Date("2026-12-21T21:00:00Z")))).toBe("overdue");
  });
  it("preserves settlement and never infers payment from a zero or missing balance", () => {
    expect(debtDueState({ dueDate: "2026-12-20", status: "paid" }, today)).toBe("paid");
    expect(debtDueState({ dueDate: null, status: "paid" }, today)).toBe("paid");
    const zeroBalance = { ...fixture(today), remainingAmount: "0" };
    expect(debtDueState(zeroBalance, today)).toBe("today");
    expect(debtDueState({ dueDate: today }, today)).toBe("today");
  });
  it.each(["ar", "en", "ckb"])("renders all due labels in %s with exact calendar dates", locale => {
    presentation.locale = locale;
    const html = renderToStaticMarkup(React.createElement("div", null, rows.map(row => React.createElement(DebtDueStatus, { key: row.id, row, today }))));
    expect(states(html)).toEqual(expectedStates);
    for (const label of labels[locale]) expect(html).toContain(label);
    expect(html.match(/<time /g)).toHaveLength(3);
    expect(html).toContain('dateTime="2026-12-20" dir="ltr">2026-12-20');
    expect(html).not.toMatch(/hidden|sm:|md:/);
  });
  it.each([
    [false, "ar"], [true, "ar"], [false, "en"], [true, "en"], [false, "ckb"], [true, "ckb"],
  ] as const)("wires all states into actual debt page, card mode=%s locale=%s", (grid, locale) => {
    presentation.locale = locale;
    const html = renderPage(grid);
    expect(states(html)).toEqual(expectedStates);
    for (const label of labels[locale]) expect(html).toContain(label);
    expect(html).toContain("75 IQD");
    expect(html).toContain('data-account-direction="payable"');
  });
  it("updates list labels with current Baghdad day even when page snapshot is older", () => {
    expect(states(renderPage(false, "2026-12-22"))).toEqual(["no_due", "overdue", "overdue", "today", "paid", "no_due"]);
  });
  it.each([false, true])("shows due label in actual inspector, mobile=%s", mobile => {
    const { DebtInspector } = board(mobile);
    const html = renderToStaticMarkup(React.createElement(DebtInspector, {
      row: rows[2], rows, actions, today, close: action, opener: { current: null }, switchTo: action, busy: false,
    }));
    expect(states(html)).toEqual(["overdue"]);
    expect(html).toContain("Overdue");
    expect(html).toContain('dateTime="2026-12-20"');
    expect(html).toContain("75 IQD");
    expect(action).not.toHaveBeenCalled();
  });
});
