/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Wallet } from "lucide-react";

/*
 * Design pass 4 — synthetic UI contracts (no real store data).
 * - WorkspaceMetric: the one quiet KPI tile; values are never truncated and
 *   LTR currency strings are bidi-isolated.
 * - Account statements customer directory: loading / error+retry / empty /
 *   filtered-empty are distinct and never shown as zero balances; IQD and USD
 *   appear separately.
 */
const query = (overrides: Record<string, unknown> = {}) => ({
  data: undefined as unknown,
  isLoading: false,
  isFetching: false,
  isSuccess: false,
  isError: false,
  refetch: vi.fn(),
  ...overrides,
});

const mocks = vi.hoisted(() => ({
  directory: undefined as any,
  ledger: undefined as any,
  permissions: { accountingView: true } as Record<string, boolean>,
  permissionsLoading: false, permissionsError: false, directoryReads: vi.fn(),
}));

vi.mock("@/lib/trpc", () => {
  const idle = () => ({ data: undefined, isLoading: false, isFetching: false, isSuccess: false, isError: false, refetch: () => undefined });
  return {
    trpc: {
      permissions: { get: { useQuery: () => ({ data: mocks.permissions, isLoading: mocks.permissionsLoading, isError: mocks.permissionsError, refetch: vi.fn() }) } },
      accounting: { statements: {
        customers: { useQuery: () => { mocks.directoryReads(); return mocks.directory; } },
        customer: { useQuery: () => mocks.ledger },
        supplier: { useQuery: idle },
      } },
      suppliers: { list: { useQuery: idle } },
      supplierPurchases: { listBySupplier: { useQuery: idle } },
      supplierPayments: { list: { useQuery: idle } },
      delivery: { listCompanies: { useQuery: idle }, listTransactions: { useQuery: idle } },
      hr: {
        employees: { list: { useQuery: idle } },
        payroll: { list: { useQuery: idle } },
        advances: { list: { useQuery: idle } },
        rewardsPenalties: { list: { useQuery: idle } },
      },
    },
  };
});

import { ClassicStatements as AccountStatements, formatBalance } from "@/pages/AccountStatements";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-statement-viewer");
  sessionStorage.setItem("authRole", "user");
  window.history.replaceState(null, "", "/account-statements");
  mocks.permissions = { accountingView: true };
  mocks.permissionsLoading = false; mocks.permissionsError = false; mocks.directoryReads.mockClear();
  mocks.directory = query();
  mocks.ledger = query();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

async function render(element: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(element));
}

const customer = (overrides: Record<string, unknown> = {}) => ({
  name: "زبون تجريبي",
  invoices: 2,
  units: 3,
  lastSaleDate: "2026-09-20",
  salesTotal: { IQD: 1_500_000, USD: 0 },
  openDebt: { IQD: 250_000, USD: 40 },
  openInstallments: { IQD: 0, USD: 0 },
  openRecords: 2,
  ...overrides,
});

describe("WorkspaceMetric", () => {
  it("renders label and value without truncation and isolates LTR currency values", async () => {
    await render(createElement(WorkspaceMetric, { icon: Wallet, label: "المتبقي", value: "1,250,000 IQD · $40.00", tone: "alert", valueDir: "ltr" }));
    const value = container!.querySelector("[data-metric-value]")!;
    expect(container!.textContent).toContain("المتبقي");
    expect(value.className).not.toContain("truncate");
    expect(value.querySelector('bdi[dir="ltr"]')?.textContent).toBe("1,250,000 IQD · $40.00");
    expect(container!.querySelector('[data-metric-tone="alert"]')).not.toBeNull();
  });
});

describe("formatBalance", () => {
  it("never adds IQD and USD together and uses Latin digits", () => {
    expect(formatBalance({ IQD: 250000, USD: 40 })).toBe("250,000 IQD · $40.00");
    expect(formatBalance({ IQD: 0, USD: 12.5 })).toBe("$12.50");
    expect(formatBalance({ IQD: 0, USD: 0 })).toBe("0 IQD");
    expect(formatBalance(undefined)).toBe("0 IQD");
  });
});

describe("Account statements customer directory", () => {
  it.each(["loading", "error", "denied"])("%s permission verification never reads or exposes even cached customer balances", async state => {
    mocks.directory = query({ isSuccess: true, data: [customer()] });
    mocks.permissionsLoading = state === "loading";
    mocks.permissionsError = state === "error";
    if (state === "denied") mocks.permissions = {};
    await render(createElement(AccountStatements));
    expect(mocks.directoryReads).not.toHaveBeenCalled();
    expect(container!.querySelector('[aria-label="قائمة العملاء"]')).toBeNull();
    expect(container!.textContent).not.toContain("250,000 IQD");
    expect(container!.textContent).not.toContain("$40.00");
  });

  it("shows a loading state instead of an empty or zero list while the directory loads", async () => {
    mocks.directory = query({ isLoading: true });
    await render(createElement(AccountStatements));
    expect(container!.querySelector('[data-operational-query-state="loading"]')).not.toBeNull();
    expect(container!.textContent).not.toContain("لا يوجد عملاء");
  });

  it("shows a retryable error rather than a silently incomplete list", async () => {
    const refetch = vi.fn();
    mocks.directory = query({ isError: true, refetch });
    await render(createElement(AccountStatements));
    const alert = container!.querySelector('[data-operational-query-state="error"]');
    expect(alert?.textContent).toContain("تعذر تحميل قائمة العملاء");
    const retry = Array.from(alert!.querySelectorAll("button")).find((button) => button.textContent?.includes("إعادة"));
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("distinguishes a store with no customers yet", async () => {
    mocks.directory = query({ isSuccess: true, data: [] });
    await render(createElement(AccountStatements));
    expect(container!.textContent).toContain("لا يوجد عملاء بعد");
  });

  it("lists customers with separate currency balances and keeps ledger exports disabled until the ledger is ready", async () => {
    mocks.directory = query({ isSuccess: true, data: [customer(), customer({ name: "زبون مسدد", openDebt: { IQD: 0, USD: 0 } })] });
    mocks.ledger = query({ isLoading: true, isFetching: true });
    await render(createElement(AccountStatements));
    expect(container!.querySelectorAll('[role="tab"]')).toHaveLength(1);
    const list = container!.querySelector('[aria-label="قائمة العملاء"]')!;
    expect(list.textContent).toContain("250,000 IQD · $40.00");
    expect(list.textContent).toContain("مسدد");

    const firstCustomer = list.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!;
    await act(async () => firstCustomer.click());
    expect(list.querySelector('button[aria-pressed="true"]')).not.toBeNull();
    const summary = container!.querySelector('[aria-label="ملخص حساب العميل"]')!;
    expect(summary.textContent).toContain("1,500,000 IQD");
    const pdf = Array.from(container!.querySelectorAll("button")).find((button) => button.textContent?.trim() === "طباعة / حفظ PDF");
    const csv = Array.from(container!.querySelectorAll("button")).find((button) => button.textContent?.trim() === "تصدير CSV (Excel)");
    expect(pdf).toBeDefined();
    expect(csv).toBeDefined();
    expect(pdf!.disabled).toBe(true);
    expect(csv!.disabled).toBe(true);
    expect(container!.textContent).toContain("جاري تحميل الحركات");
  });
});
