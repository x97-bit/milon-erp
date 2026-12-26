/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debtSearchFixturePage1218 } from "./debtPagedSearchFixture1218.testHelper";

type PermissionState = {
  installmentsView: boolean;
  installmentsManage: boolean;
  debtsView: boolean;
  debtsManage: boolean;
  accountingManage: boolean;
  isOwner: boolean;
};

const permissionState: PermissionState = {
  installmentsView: true,
  installmentsManage: false,
  debtsView: true,
  debtsManage: false,
  accountingManage: false,
  isOwner: false,
};
const permissionCalls = { view: [] as string[], manage: [] as string[] };
const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
const queryCalls: Record<string, Array<{ input: unknown; options: any }>> = {};

const installment = {
  id: "installment-1",
  customerName: "سارة",
  customerPhone: "07700000000",
  itemDescription: "هاتف",
  currency: "IQD",
  status: "active",
  totalPrice: "120000",
  paidAmount: "20000",
  remainingAmount: "100000",
  monthlyPayment: "10000",
  paidMonths: 2,
  numberOfMonths: 10,
};
const debt = {
  id: "debt-1",
  customerName: "متجر النور",
  customerPhone: "07700000001",
  description: "بضاعة",
  direction: "receivable",
  currency: "IQD",
  totalAmount: "120000",
  paidAmount: "20000",
  remainingAmount: "100000",
  status: "active",
  createdAt: "2026-10-23T08:00:00.000Z",
};
const debtStats = {
  totalDebts: 1, activeDebts: 1, paidDebts: 0, overdueDebts: 0,
  totalIQD: 120_000, remainingIQD: 100_000, paidIQD: 20_000,
  totalUSD: 0, remainingUSD: 0, paidUSD: 0, allRecords: 1,
  receivable: { totalIQD: 120_000, remainingIQD: 100_000, paidIQD: 20_000, totalUSD: 0, remainingUSD: 0, paidUSD: 0, count: 1, active: 1 },
  payable: { totalIQD: 0, remainingIQD: 0, paidIQD: 0, totalUSD: 0, remainingUSD: 0, paidUSD: 0, count: 0, active: 0 },
  netIQD: 100_000, netUSD: 0,
};

function queryData(path: string, input?: unknown) {
  // These permission cases exercise the confirmed legacy workflow, not an unread directory.
  if (path === "customerDirectory.workflowAvailability") return { enabled: false, required: false };
  if (path === "installments.list") return { items: [installment] };
  if (path === "installments.stats") {
    return {
      totalContracts: 1,
      activeContracts: 1,
      completedContracts: 0,
      overdueContracts: 0,
      collectedByCurrency: { IQD: 20_000, USD: 0 },
      remainingByCurrency: { IQD: 100_000, USD: 0 },
    };
  }
  if (path === "installments.getById") return {
    installment: { ...installment, downPayment: "0", startDate: "2026-10-23", nextPaymentDate: "2026-11-23" },
    payments: [],
  };
  if (path === "debts.searchPage") return debtSearchFixturePage1218([debt], input);
  if (path === "debts.stats") return debtStats;
  if (path === "debts.getPayments") return [];
  if (path === "debts.getById") return { ...debt, transactions: [] };
  return undefined;
}

function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") {
        return (input: unknown, options?: any) => {
          (queryCalls[path] ||= []).push({ input, options });
          const enabled = options?.enabled !== false;
          const data = enabled ? queryData(path, input) : undefined;
          return { data, isLoading: false, refetch: vi.fn().mockResolvedValue({ data }) };
        };
      }
      if (key === "useMutation") {
        return () => {
          mutations[path] ||= vi.fn();
          return { mutate: mutations[path], isPending: false };
        };
      }
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "invalidate") return vi.fn().mockResolvedValue(undefined);
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (page: string) => {
      permissionCalls.view.push(page);
      if (permissionState.isOwner) return page === "installments" || page === "debts";
      return page === "installments" ? permissionState.installmentsView : page === "debts" ? permissionState.debtsView : false;
    },
    canManage: (page: string) => {
      permissionCalls.manage.push(page);
      if (permissionState.isOwner) return page === "installments" || page === "debts" || page === "accounting";
      return page === "installments" ? permissionState.installmentsManage : page === "debts" ? permissionState.debtsManage : page === "accounting" ? permissionState.accountingManage : false;
    },
    isAdmin: permissionState.isOwner,
    permissions: permissionState,
    isLoading: false,
  }),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => React.createElement("button", props, children),
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => React.createElement("input", props),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, ...props }: any) => React.createElement("section", props, children),
  DialogHeader: ({ children }: any) => React.createElement("header", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children, ...props }: any) => React.createElement("p", props, children),
  DialogFooter: ({ children }: any) => React.createElement("footer", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => React.createElement("div", null, children),
  SelectContent: ({ children }: any) => React.createElement("div", null, children),
  SelectItem: ({ children }: any) => React.createElement("div", null, children),
  SelectTrigger: ({ children }: any) => React.createElement("button", { type: "button" }, children),
  SelectValue: () => null,
}));
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: any) => React.createElement("div", null, children),
  TabsList: ({ children }: any) => React.createElement("div", null, children),
  TabsTrigger: ({ children }: any) => React.createElement("button", { type: "button" }, children),
  TabsContent: ({ children }: any) => React.createElement("section", null, children),
}));
vi.mock("@/components/TableSkeleton", () => ({ TableSkeleton: () => null }));
vi.mock("@/components/WorkspaceMetric", () => ({ WorkspaceMetric: ({ label, value }: any) => React.createElement("div", null, label, value) }));
vi.mock("@/components/FinancialStatementDialog", () => ({
  FinancialStatementDialog: ({ kind, recordId }: any) => React.createElement("div", { "data-testid": "statement-dialog" }, `${kind}:${recordId}`),
}));
vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }: any) => React.createElement(React.Fragment, null, children),
  motion: { div: ({ children, ...props }: any) => React.createElement("div", props, children) },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import Installments from "@/pages/Installments";
import Debts from "@/pages/Debts";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let originalDocumentLang: string | null;
let originalDocumentDir: string | null;

async function renderPage() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(WorkspaceLocaleProvider, null, createElement(Installments))));
}

async function renderDebtsPage() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(WorkspaceLocaleProvider, null, createElement(Debts))));
}

const buttons = () => Array.from(document.body.querySelectorAll("button"));
const byText = (text: string) => buttons().find((button) => button.textContent?.includes(text));
async function click(element: Element | undefined | null) {
  expect(element, `button containing ${element?.textContent || "requested text"}`).toBeTruthy();
  await act(async () => (element as HTMLButtonElement).click());
}

beforeEach(() => {
  originalDocumentLang = document.documentElement.getAttribute("lang");
  originalDocumentDir = document.documentElement.getAttribute("dir");
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  permissionState.installmentsView = true;
  permissionState.installmentsManage = false;
  permissionState.debtsView = true;
  permissionState.debtsManage = false;
  permissionState.accountingManage = false;
  permissionState.isOwner = false;
  permissionCalls.view.length = 0;
  permissionCalls.manage.length = 0;
  Object.keys(mutations).forEach((key) => delete mutations[key]);
  Object.keys(queryCalls).forEach((key) => delete queryCalls[key]);
  window.localStorage.clear();
});

afterEach(async () => {
  try {
    await act(async () => root?.unmount());
    expect(document.documentElement.getAttribute("lang")).toBe(originalDocumentLang);
    expect(document.documentElement.getAttribute("dir")).toBe(originalDocumentDir);
  } finally {
    if (originalDocumentLang === null) document.documentElement.removeAttribute("lang");
    else document.documentElement.setAttribute("lang", originalDocumentLang);
    if (originalDocumentDir === null) document.documentElement.removeAttribute("dir");
    else document.documentElement.setAttribute("dir", originalDocumentDir);
    container?.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    root = undefined;
    container = undefined;
    vi.unstubAllGlobals();
  }
});

describe("installments permission UI", () => {
  it("keeps a viewer's list, details, statement, and payment history read-only without loading management actions", async () => {
    await renderPage();

    expect(queryCalls["installments.list"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(queryCalls["installments.stats"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(container?.querySelector('[data-testid="installments-read-only"]')?.textContent).toContain("عرض فقط");
    expect(byText("عقد جديد")).toBeUndefined();
    expect(byText("تسجيل دفعة")).toBeUndefined();
    expect(byText("تحديد كمتأخر")).toBeUndefined();

    await click(byText("التفاصيل"));
    expect(queryCalls["installments.getById"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(document.body.textContent).toContain("سجل الدفعات");

    await click(byText("سحب كشف حساب العقد"));
    expect(document.body.querySelector('[data-testid="statement-dialog"]')?.textContent).toBe("installment:installment-1");
    expect(mutations["installments.create"]).not.toHaveBeenCalled();
    expect(mutations["installments.addPayment"]).not.toHaveBeenCalled();
    expect(mutations["installments.updateStatus"]).not.toHaveBeenCalled();
  });

  it("uses the saved shared English workspace locale for the full page while retaining read-only permissions", async () => {
    window.localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
    await renderPage();

    expect(container?.querySelector('[data-testid="installments-read-only"]')?.textContent).toContain("View only");
    expect(container?.querySelector("h1")?.textContent).toBe("Installments");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(window.localStorage.getItem("milon-permission-language")).toBe("en");
    expect(queryCalls["installments.list"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(queryCalls["installments.stats"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(permissionCalls.view).toEqual(["installments"]);
    expect(permissionCalls.manage).toEqual(["installments"]);
    expect(byText("New contract")).toBeUndefined();
    expect(byText("Record payment")).toBeUndefined();
    expect(mutations["installments.create"]).not.toHaveBeenCalled();
    expect(mutations["installments.addPayment"]).not.toHaveBeenCalled();
    expect(mutations["installments.updateStatus"]).not.toHaveBeenCalled();
  });

  it("does not load installment queries or expose controls without installmentsView", async () => {
    permissionState.installmentsView = false;
    await renderPage();

    expect(queryCalls["installments.list"]?.at(-1)?.options).toMatchObject({ enabled: false });
    expect(queryCalls["installments.stats"]?.at(-1)?.options).toMatchObject({ enabled: false });
    expect(container?.querySelector('[data-testid="installments-read-only"]')).toBeNull();
    expect(byText("عقد جديد")).toBeUndefined();
  });

  it("uses only the exact installmentsView and installmentsManage checks for a permitted manager", async () => {
    permissionState.installmentsManage = true;
    await renderPage();

    expect(permissionCalls.view).toEqual(["installments"]);
    expect(permissionCalls.manage).toEqual(["installments"]);
    expect(byText("عقد جديد")).toBeTruthy();
    expect(byText("تسجيل دفعة")).toBeTruthy();

    await click(byText("التفاصيل"));
    await click(byText("تحديد كمتأخر"));
    expect(mutations["installments.updateStatus"]).toHaveBeenCalledWith({ id: "installment-1", status: "overdue" });
  });

  it("keeps store-owner controls and enabled reads without substituting a broader financial permission", async () => {
    permissionState.installmentsView = false;
    permissionState.installmentsManage = false;
    permissionState.isOwner = true;
    await renderPage();

    expect(queryCalls["installments.list"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(byText("عقد جديد")).toBeTruthy();
    expect(byText("تسجيل دفعة")).toBeTruthy();
    expect(permissionCalls.manage).toEqual(["installments"]);
  });
});

describe("debts permission UI", () => {
  it("keeps a viewer's debt list, history, details, statement, and PDF route available without management controls", async () => {
    await renderDebtsPage();

    expect(queryCalls["debts.searchPage"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(queryCalls["debts.stats"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(container?.querySelector('[data-testid="debts-read-only"]')?.textContent).toContain("عرض فقط");
    expect(byText("إضافة دين جديد")).toBeUndefined();
    expect(byText("تحصيل")).toBeUndefined();
    expect(byText("تعديل")).toBeUndefined();

    await click(document.body.querySelector('[aria-label="سجل حركات متجر النور"]'));
    expect(document.body.querySelector('[data-testid="statement-dialog"]')?.textContent).toBe("debt:debt-1");
    expect(queryCalls["debts.getPayments"]?.some(call => call.options?.enabled)).not.toBe(true);
    expect(queryCalls["debts.getById"]?.some(call => call.options?.enabled)).not.toBe(true);
    expect(byText("إضافة مبلغ")).toBeUndefined();

    await click(document.body.querySelector('[data-testid="debt-statement-debt-1"]'));
    expect(document.body.querySelector('[data-testid="statement-dialog"]')?.textContent).toBe("debt:debt-1");
    expect(mutations["debts.create"]).not.toHaveBeenCalled();
    expect(mutations["debts.recordPayment"]).not.toHaveBeenCalled();
    expect(mutations["debts.update"]).not.toHaveBeenCalled();
    expect(mutations["debts.addTransaction"]).toBeUndefined();
  });

  it("does not load debt queries or expose read-only affordances without debtsView", async () => {
    permissionState.debtsView = false;
    await renderDebtsPage();

    expect(queryCalls["debts.searchPage"]?.at(-1)?.options).toMatchObject({ enabled: false });
    expect(queryCalls["debts.stats"]?.at(-1)?.options).toMatchObject({ enabled: false });
    expect(container?.querySelector('[data-testid="debts-read-only"]')).toBeNull();
    expect(document.body.querySelector('[aria-label="سجل حركات متجر النور"]')).toBeNull();
  });

  it("uses debtsView, debtsManage, and accountingManage precisely, retaining accountingManage for a debt we owe", async () => {
    permissionState.debtsManage = true;
    await renderDebtsPage();

    expect(permissionCalls.view).toEqual(["debts"]);
    expect(permissionCalls.manage).toEqual(["debts", "accounting"]);
    expect(byText("إضافة دين جديد")).toBeTruthy();
    expect(byText("تحصيل")).toBeTruthy();

    await click(byText("إضافة دين جديد"));
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it("keeps store-owner debt controls and enabled reads without widening a non-owner's access", async () => {
    permissionState.debtsView = false;
    permissionState.debtsManage = false;
    permissionState.isOwner = true;
    await renderDebtsPage();

    expect(queryCalls["debts.searchPage"]?.at(-1)?.options).toMatchObject({ enabled: true });
    expect(byText("إضافة دين جديد")).toBeTruthy();
    expect(byText("تحصيل")).toBeTruthy();
    expect(permissionCalls.manage).toEqual(["debts", "accounting"]);
  });
});
