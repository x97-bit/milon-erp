/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const emptyData: Record<string, unknown> = {
  "sales.list": { items: [] },
  "returns.list": [],
  "inventory.list": { items: [] },
  "supplierPurchases.list": { items: [] },
  "suppliers.list": [],
  "externalMaintenance.profitStats": { totalRevenue: 0, totalPartsCost: 0, totalLaborCost: 0, totalProfit: 0, completedCount: 0 },
  "sales.profitStats": { netProfitDinar: 0, profitMargin: 0 },
  "installments.stats": {},
  "accounting.reports.daily": undefined,
  "accounting.reports.dailyMoney": undefined,
  "accounting.reports.period": undefined,
  "accounting.expenses.summary": [],
  "accounting.expenses.list": [],
  "accounting.overview": undefined,
  "accounting.receivables": undefined,
  "accounting.periods.list": [],
  "debts.stats": {},
  "sales.productTurnover": [],
  "reports.sales": {
    range: { startDate: null, endDate: null },
    summary: { salesCount: 0, totalDinar: 0, totalUSD: 0, discountDinar: 0, itemsSold: 0, costDinar: 0, profitDinar: 0, marginPercent: 0, returnsCount: 0, refundDinar: 0, refundUSD: 0 },
    bySeller: [],
    topItems: [],
    rows: [],
    truncated: false,
  },
};

// The real hook is fail-closed: exercise these authorized next-actions with a
// complete synthetic response rather than relying on an absent auth session.
const fullPermissionSnapshot = Object.fromEntries(
  Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((key) => [key, true]),
) as Record<string, boolean>;

function queryResult(path: string) {
  return {
    data: path === "permissions.get"
      ? { userId: "synthetic-empty-pages-owner", ...fullPermissionSnapshot }
      : emptyData[path],
    error: null,
    isLoading: false,
    isFetching: false,
    isError: false,
    isSuccess: true,
    refetch: vi.fn().mockResolvedValue({ data: emptyData[path] }),
  };
}

function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return () => queryResult(path);
      if (key === "useMutation") return () => ({ mutate: vi.fn(), mutateAsync: vi.fn().mockResolvedValue({ success: true }), isPending: false });
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "invalidate" || key === "prefetch") return vi.fn().mockResolvedValue(undefined);
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import Accounting from "@/pages/Accounting";
import Reports from "@/pages/Reports";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderPage(component: React.ReactNode, width: number, path: string) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.history.replaceState({}, "", path);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(component));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-empty-pages-owner");
  sessionStorage.setItem("authRole", "user");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe.each([390, 1280])("actual empty pages at %ipx", (width) => {
  it("renders accounting and receivables guidance instead of a blank panel", async () => {
    await renderPage(createElement(Accounting), width, "/accounting");
    expect(container?.textContent).toContain("لا توجد بيانات محاسبية لهذه الفترة");
    expect(container?.querySelector('a[href="/new-sale"]')).not.toBeNull();

    const receivablesTab = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("الذمم والتحصيل"));
    expect(receivablesTab).toBeDefined();
    await act(async () => receivablesTab?.click());
    expect(container?.textContent).toContain("لا توجد بيانات ذمم مفتوحة");
    expect(container?.textContent).toContain("فترة التصدير لا تغيّر هذه الأرصدة");
    expect(container?.querySelector('a[href="/debts"]')).not.toBeNull();
    expect(container?.querySelector('a[href="/installments"]')).not.toBeNull();
  });

  it("renders the actual report page empty guidance and next actions", async () => {
    await renderPage(createElement(Reports), width, "/reports?tab=sales");
    expect(container?.textContent).toContain("لا توجد حركة في هذه الفترة");
    expect(container?.querySelector('a[href="/new-sale"]')).not.toBeNull();
  });
});
