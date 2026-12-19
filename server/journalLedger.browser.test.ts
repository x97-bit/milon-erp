/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employeePermissionPresets } from "../client/src/lib/employeePermissionsUi";
import { journalPeriodRange, journalEntryTypeLabel, isReversalEntry } from "../client/src/lib/journalPresentation";

const mockState = vi.hoisted(() => ({
  journal: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  inputs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => ({ data: { journalView: true }, isLoading: false, isError: false, refetch: vi.fn() }) } },
    cashRegister: {
      journal: {
        useQuery: (input: Record<string, unknown>) => {
          mockState.inputs.push(input);
          return mockState.journal;
        },
      },
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/utils/excelWorkbook", () => ({
  createExcelWorkbook: vi.fn(),
  addWorksheetFromRows: vi.fn(),
  downloadExcelWorkbook: vi.fn(),
}));

import Journal from "@/pages/Journal";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Journal)));
}

const ledger = {
  entries: [
    { id: "j2", sequenceNumber: 2, entryDate: "2026-10-04", entryType: "expense", description: "مصروف كهرباء", relatedParty: null, referenceType: "expense", debitAmountIQD: 0, creditAmountIQD: 85_000, debitAmountUSD: "0", creditAmountUSD: "0", createdAt: "2026-10-04T08:00:00Z" },
    { id: "j1", sequenceNumber: 1, entryDate: "2026-10-03", entryType: "sale", description: "بيع فاتورة SN0001", relatedParty: "زبون تجريبي", referenceType: "sale", debitAmountIQD: 1_255_000, creditAmountIQD: 0, debitAmountUSD: "400", creditAmountUSD: "0", createdAt: "2026-10-03T08:00:00Z" },
  ],
  hasMore: false,
  totals: { count: 2, debitIQD: 1_255_000, creditIQD: 85_000, debitUSD: 400, creditUSD: 0 },
  entryTypes: ["expense", "sale"],
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockState.inputs.length = 0;
  mockState.journal = { data: ledger, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("general journal page", () => {
  it("defaults to this month and shows debit/credit period totals separated by currency", async () => {
    await render();
    const first = mockState.inputs[0];
    expect(first.dateFrom).toMatch(/^\d{4}-\d{2}-01$/);
    expect(first.dateTo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const text = container?.textContent ?? "";
    expect(text).toContain("إجمالي النشاط المدين المسجل");
    expect(text).toContain("إجمالي النشاط الدائن المسجل");
    expect(text).toContain("1,255,000 IQD");
    expect(text).toContain("85,000 IQD");
    expect(text).toContain("$400.00");
    expect(text).toContain("1,170,000 IQD");
    expect(container?.querySelector("tfoot")?.textContent).toContain("إجمالي النشاط المسجل للفترة");
  });

  it("opens an entry in a dialog instead of navigating", async () => {
    await render();
    const open = container?.querySelector('button[aria-label="عرض تفاصيل القيد رقم 1"]') as HTMLButtonElement | null;
    expect(open).not.toBeNull();
    await act(async () => open?.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("بيع فاتورة SN0001");
    expect(dialog?.textContent).toContain("زبون تجريبي");
  });

  it("hides cached figures while refetching or failing and offers retry", async () => {
    mockState.journal = { data: ledger, isLoading: false, isFetching: true, isError: false, refetch: vi.fn() };
    await render();
    expect(container?.textContent).not.toContain("1,255,000 IQD");
    await act(async () => root?.unmount());
    container?.remove();

    const refetch = vi.fn();
    mockState.journal = { data: ledger, isLoading: false, isFetching: false, isError: true, refetch };
    await render();
    expect(container?.textContent).not.toContain("1,255,000 IQD");
    const retry = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(refetch).toHaveBeenCalled();
  });

  it("switches period presets through the server query instead of filtering one page", async () => {
    await render();
    const all = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.trim() === "كل الفترات");
    await act(async () => all?.click());
    const last = mockState.inputs[mockState.inputs.length - 1];
    expect(last.dateFrom).toBeUndefined();
    expect(last.dateTo).toBeUndefined();
  });
});

describe("journal presentation and branch-manager preset", () => {
  it("computes calendar period ranges deterministically", () => {
    const now = new Date(2026, 9, 4, 12);
    expect(journalPeriodRange("today", now)).toEqual({ from: "2026-10-04", to: "2026-10-04" });
    expect(journalPeriodRange("last7", now)).toEqual({ from: "2026-09-28", to: "2026-10-04" });
    expect(journalPeriodRange("thisMonth", now)).toEqual({ from: "2026-10-01", to: "2026-10-04" });
    expect(journalPeriodRange("lastMonth", now)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(journalPeriodRange("all", now)).toEqual({ from: "", to: "" });
  });

  it("labels server entry types in Arabic, including reversals", () => {
    expect(journalEntryTypeLabel("sale")).toBe("بيع");
    expect(isReversalEntry("supplier_payment_reversal")).toBe(true);
    expect(journalEntryTypeLabel("supplier_payment_reversal")).toContain("عكس");
  });

  it("never grants the branch manager journal, payroll, settings, trash or staff-account control", () => {
    const allowed = new Set<string>(employeePermissionPresets.branchManager);
    for (const forbidden of ["journalView", "hrPayrollView", "hrPayrollManage", "settingsView", "settingsManage", "trashView", "usersView", "usersManage", "hrEmployeesManage"]) {
      expect(allowed.has(forbidden)).toBe(false);
    }
    expect(allowed.has("salesAdd")).toBe(true);
    expect(allowed.has("accountingView")).toBe(true);
    expect(new Set<string>(employeePermissionPresets.accountant).has("journalView")).toBe(true);
    expect(new Set<string>(employeePermissionPresets.readOnly).has("journalView")).toBe(true);
  });
});
