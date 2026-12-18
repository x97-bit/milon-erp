/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDailyMoneyReport,
  sourceKey,
  type DailyMoneyInput,
  type JournalRowInput,
  type TillRowInput,
} from "../shared/dailyMoney";

const state = vi.hoisted(() => ({
  query: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  lastInput: null as unknown,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    accounting: {
      reports: {
        dailyMoney: {
          useQuery: (input: unknown) => {
            state.lastInput = input;
            return state.query;
          },
        },
      },
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { DailyMoneyReportPanel, filterDailyMovements } from "@/components/reports/DailyMoneyReport";

const DAY = "2026-10-18";
let seq = 500;

function till(partial: Partial<TillRowInput> & Pick<TillRowInput, "id" | "transactionType" | "direction">): TillRowInput {
  return {
    sessionId: "s-today",
    userId: "owner-open-id",
    employeeId: null,
    amountIQD: 0,
    amountUSD: 0,
    currency: "IQD",
    referenceType: null,
    referenceId: null,
    description: null,
    notes: null,
    createdAt: "2026-10-18T07:00:00.000Z",
    ...partial,
  };
}

function je(partial: Partial<JournalRowInput> & Pick<JournalRowInput, "id" | "entryType">): JournalRowInput {
  seq += 1;
  return {
    userId: "owner-open-id",
    employeeId: null,
    sequenceNumber: seq,
    entryDate: DAY,
    description: partial.entryType,
    debitAmountIQD: 0,
    creditAmountIQD: 0,
    debitAmountUSD: 0,
    creditAmountUSD: 0,
    referenceType: null,
    referenceId: null,
    relatedParty: null,
    createdAt: "2026-10-18T07:00:00.000Z",
    ...partial,
  };
}

function sampleReport() {
  const input: DailyMoneyInput = {
    date: DAY,
    today: DAY,
    generatedAt: "2026-10-18T12:00:00.000Z",
    storeName: "متجر اختبار",
    tillDay: [
      till({ id: "ct-sale", transactionType: "sale", direction: "in", amountIQD: 300000, referenceType: "sale", referenceId: "sale-1", employeeId: "emp-1", createdAt: "2026-10-18T06:10:00.000Z" }),
      till({ id: "ct-exp", transactionType: "expense", direction: "out", amountIQD: 20000, referenceType: "expense", referenceId: "exp-1", createdAt: "2026-10-18T08:00:00.000Z" }),
      till({ id: "ct-wd", transactionType: "withdrawal", direction: "out", amountIQD: 100000, description: "سحب صاحب المتجر", createdAt: "2026-10-18T10:00:00.000Z" }),
    ],
    journalDay: [
      je({ id: "je-sale", entryType: "sale", debitAmountIQD: 300000, referenceType: "sale", referenceId: "sale-1" }),
      je({ id: "je-exp", entryType: "expense", creditAmountIQD: 20000, referenceType: "expense", referenceId: "exp-1" }),
      je({ id: "je-wd", entryType: "withdrawal", creditAmountIQD: 100000, referenceType: "cash_transaction", referenceId: "ct-wd" }),
      je({ id: "je-card", entryType: "sale", debitAmountIQD: 150000, referenceType: "sale", referenceId: "sale-2", createdAt: "2026-10-18T09:00:00.000Z" }),
      je({ id: "je-credit", entryType: "sale", debitAmountIQD: 400000, referenceType: "sale", referenceId: "sale-3" }),
    ],
    journalForTill: [],
    tillForJournal: [],
    sources: {
      [sourceKey("sale", "sale-1")]: { method: "cash", saleType: "cash", reference: "فاتورة 11", party: "حسين" },
      [sourceKey("sale", "sale-2")]: { method: "electronic", saleType: "cash", reference: "TRX-77", party: "زينب" },
      [sourceKey("sale", "sale-3")]: { method: "cash", saleType: "credit", reference: "فاتورة 13", party: "كرار" },
      [sourceKey("expense", "exp-1")]: { method: "cash", reference: "كهرباء" },
    },
    sessions: [
      { id: "s-today", sessionDate: DAY, status: "closed", openedBy: "صاحب المتجر", openedByUserId: "owner-open-id", openingBalanceIQD: 50000, openingBalanceUSD: 0, openedAt: "2026-10-18T05:00:00.000Z", closedAt: "2026-10-18T15:00:00.000Z", closedBy: "علي", closingBalanceIQD: 225000, closingBalanceUSD: 0, differenceIQD: -5000, differenceUSD: 0 },
    ],
    sessionTotals: [{ sessionId: "s-today", inIQD: 300000, outIQD: 120000, inUSD: 0, outUSD: 0, count: 3 }],
    names: { "u:owner-open-id": "صاحب المتجر", "e:emp-1": "علي" },
    deferred: [{ id: "debt:3", kind: "credit_sale", amountIQD: 400000, amountUSD: 0, party: "كرار", reference: "فاتورة 13" }],
    truncated: { till: false, journal: false },
  };
  return buildDailyMoneyReport(input);
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(width = 1280, date = DAY, onDateChange = vi.fn()) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(DailyMoneyReportPanel, { date, onDateChange })));
  return onDateChange;
}

function button(text: string) {
  const found = Array.from(container?.querySelectorAll("button") || []).find((el) => el.textContent?.trim().startsWith(text));
  if (!found) throw new Error(`button not found: ${text}`);
  return found as HTMLButtonElement;
}

function ledgerRows() {
  return Array.from(container?.querySelectorAll("[data-daily-money-ledger] tbody tr") || []);
}

async function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.query = { data: sampleReport(), isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.lastInput = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("comprehensive daily money report UI", () => {
  it("shows every movement once with in/out totals, withdrawals and the till reconciliation", async () => {
    await render();
    const text = container?.textContent || "";
    expect(text).toContain("التقرير اليومي الشامل لحركة الأموال");
    // cash sale 300,000 + card sale 150,000 in; expense 20,000 + withdrawal 100,000 out. Credit sale is not money.
    expect(text).toContain("450,000");
    expect(text).toContain("120,000");
    expect(ledgerRows()).toHaveLength(4);
    expect(container?.querySelector("[data-daily-money-deferred]")?.textContent).toContain("كرار");
    const recon = container?.querySelector("[data-daily-money-recon]")?.textContent || "";
    expect(recon).toContain("230,000"); // 50,000 + 300,000 − 120,000
    expect(recon).toContain("225,000");
    expect(recon).toContain("5,000");
    expect(container?.querySelector('[data-check-code="session_difference"]')).not.toBeNull();
  });

  it("filters the ledger by direction, channel and owner withdrawals, and searches by party or reference", async () => {
    await render();
    await act(async () => button("الخارج").click());
    expect(ledgerRows().every((row) => row.getAttribute("data-movement-direction") === "out")).toBe(true);
    expect(ledgerRows()).toHaveLength(2);

    await act(async () => button("غير نقدي").click());
    expect(ledgerRows()).toHaveLength(1);
    expect(ledgerRows()[0].getAttribute("data-movement-channel")).toBe("non_cash");

    await act(async () => button("السحب والإيداع").click());
    expect(ledgerRows()).toHaveLength(1);
    expect(ledgerRows()[0].textContent).toContain("100,000");

    await act(async () => button("كل الحركات").click());
    const search = container?.querySelector('input[aria-label="بحث في الحركات"]') as HTMLInputElement;
    await typeInto(search, "TRX-77");
    expect(ledgerRows()).toHaveLength(1);
    expect(ledgerRows()[0].textContent).toContain("زينب");
    await typeInto(search, "لا يوجد شيء كهذا");
    expect(container?.querySelector("[data-ledger-empty]")?.textContent).toContain("لا توجد حركات تطابق");
  });

  it("narrows the ledger to a category picked from the breakdown and clears it again", async () => {
    await render();
    const categoryButton = Array.from(container?.querySelectorAll("button[aria-pressed]") || []).find((el) => el.textContent?.includes("المصروفات")) as HTMLButtonElement;
    expect(categoryButton).toBeTruthy();
    await act(async () => categoryButton.click());
    expect(ledgerRows()).toHaveLength(1);
    const clear = container?.querySelector('button[aria-label^="إزالة تصفية"]') as HTMLButtonElement;
    await act(async () => clear.click());
    expect(ledgerRows()).toHaveLength(4);
  });

  it("never asks the server for a future date and steps one Baghdad day back", async () => {
    const onDateChange = await render(1280, "2999-01-01");
    expect((state.lastInput as { date: string }).date <= new Date(Date.now() + 86400000).toISOString().slice(0, 10)).toBe(true);
    const back = container?.querySelector('button[aria-label="اليوم السابق"]') as HTMLButtonElement;
    await act(async () => back.click());
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(onDateChange.mock.calls[0][0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((container?.querySelector('button[aria-label="اليوم التالي"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows honest loading and error states without stale numbers", async () => {
    state.query = { data: undefined, isLoading: true, isFetching: true, isError: false, refetch: vi.fn() };
    await render();
    expect(container?.textContent).toContain("جارٍ جمع كل حركات الأموال");
    expect(container?.querySelector("[data-daily-money-report]")).toBeNull();
    await act(async () => root?.unmount());
    container?.remove();

    const refetch = vi.fn();
    state.query = { data: sampleReport(), isLoading: false, isFetching: false, isError: true, refetch };
    await render();
    expect(container?.textContent).toContain("تعذر تحميل حركة الأموال");
    expect(container?.querySelector("[data-daily-money-report]")).toBeNull();
  });

  it("uses one card per movement on phones", async () => {
    await render(390);
    expect(container?.querySelectorAll("[data-daily-money-ledger-cards] li")).toHaveLength(4);
  });
});

describe("filterDailyMovements", () => {
  it("keeps cash and non-cash apart and matches journal numbers in search", () => {
    const report = sampleReport();
    expect(filterDailyMovements(report.movements, "cash", "", null).every((m) => m.channel === "cash")).toBe(true);
    expect(filterDailyMovements(report.movements, "in", "", null).reduce((sum, m) => sum + m.amountIQD, 0)).toBe(450000);
    const withJournal = report.movements.find((m) => m.journalNumber);
    expect(filterDailyMovements(report.movements, "all", `#${withJournal?.journalNumber}`, null)).toHaveLength(1);
  });
});
