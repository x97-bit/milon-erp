/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDailyMoneyReport,
  sourceKey,
  type DailyMoneyInput,
  type DailyMoneyMovement,
  type JournalRowInput,
  type TillRowInput,
} from "../shared/dailyMoney";

const state = vi.hoisted(() => ({
  query: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
}));

vi.mock("@/lib/trpc", () => ({
  trpc: { accounting: { reports: { dailyMoney: { useQuery: () => state.query } } } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { DailyMoneyReportPanel } from "@/components/reports/DailyMoneyReport";
import { DailyProfitSummary, dailyProfitStatement, type DailyProfitData } from "@/components/reports/daily-money/DailyProfitSummary";
import { ledgerFilterCounts, nonCashMethodRows, sumMovements, tillStatus } from "@/components/reports/daily-money/selectors";

const DAY = "2026-10-18";
let seq = 900;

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

function sampleInput(overrides: Partial<DailyMoneyInput> = {}): DailyMoneyInput {
  return {
    date: DAY,
    today: DAY,
    generatedAt: "2026-10-18T12:00:00.000Z",
    storeName: "متجر اختبار",
    tillDay: [
      till({ id: "ct-sale", transactionType: "sale", direction: "in", amountIQD: 300000, referenceType: "sale", referenceId: "sale-1", createdAt: "2026-10-18T06:10:00.000Z" }),
      till({ id: "ct-exp", transactionType: "expense", direction: "out", amountIQD: 20000, referenceType: "expense", referenceId: "exp-1", createdAt: "2026-10-18T08:00:00.000Z" }),
      till({ id: "ct-wd", transactionType: "withdrawal", direction: "out", amountIQD: 100000, description: "سحب صاحب المتجر", createdAt: "2026-10-18T10:00:00.000Z" }),
    ],
    journalDay: [
      je({ id: "je-sale", entryType: "sale", debitAmountIQD: 300000, referenceType: "sale", referenceId: "sale-1" }),
      je({ id: "je-exp", entryType: "expense", creditAmountIQD: 20000, referenceType: "expense", referenceId: "exp-1" }),
      je({ id: "je-wd", entryType: "withdrawal", creditAmountIQD: 100000, referenceType: "cash_transaction", referenceId: "ct-wd" }),
      je({ id: "je-card", entryType: "sale", debitAmountIQD: 150000, referenceType: "sale", referenceId: "sale-2", createdAt: "2026-10-18T09:00:00.000Z" }),
      je({ id: "je-zain", entryType: "sale", debitAmountIQD: 50000, referenceType: "sale", referenceId: "sale-4", createdAt: "2026-10-18T09:30:00.000Z" }),
    ],
    journalForTill: [],
    tillForJournal: [],
    sources: {
      [sourceKey("sale", "sale-1")]: { method: "cash", saleType: "cash", reference: "فاتورة 11", party: "حسين" },
      [sourceKey("sale", "sale-2")]: { method: "electronic", saleType: "cash", reference: "TRX-77", party: "زينب" },
      [sourceKey("sale", "sale-4")]: { method: "electronic", saleType: "cash", reference: "TRX-78", party: "مريم" },
      [sourceKey("expense", "exp-1")]: { method: "cash", reference: "كهرباء" },
    },
    sessions: [
      { id: "s-today", sessionDate: DAY, status: "closed", openedBy: "صاحب المتجر", openedByUserId: "owner-open-id", openingBalanceIQD: 50000, openingBalanceUSD: 0, openedAt: "2026-10-18T05:00:00.000Z", closedAt: "2026-10-18T15:00:00.000Z", closedBy: "علي", closingBalanceIQD: 225000, closingBalanceUSD: 0, differenceIQD: -5000, differenceUSD: 0 },
    ],
    sessionTotals: [{ sessionId: "s-today", inIQD: 300000, outIQD: 120000, inUSD: 0, outUSD: 0, count: 3 }],
    names: { "u:owner-open-id": "صاحب المتجر" },
    deferred: [],
    truncated: { till: false, journal: false },
    ...overrides,
  };
}

const profitSample: DailyProfitData = {
  revenue: { phoneSales: 500000, accessories: 50000, externalMaintenance: 30000, returns: 40000, total: 540000 },
  costs: { phonePurchase: 300000, accessories: 20000, externalMaintenance: 10000, expenses: 20000, payroll: 15000, payrollUSD: 0, warrantyRefunds: 5000, warrantyReplacements: 0, total: 370000 },
  profit: { gross: 210000, net: 170000, margin: "31.5" },
  counts: { phoneSales: 3, accessories: 2, externalMaintenance: 1, returns: 1 },
};

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderPanel(withProfit = true) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const profit = createElement(DailyProfitSummary, { date: DAY, report: profitSample, isLoading: false, isError: false, onRetry: vi.fn() });
  await act(async () =>
    root?.render(
      createElement(
        DailyMoneyReportPanel,
        { date: DAY, onDateChange: vi.fn(), childrenNav: withProfit ? [{ id: "dm-profit", label: "الربح اليومي" }] : [] },
        withProfit ? profit : null,
      ),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.query = { data: buildDailyMoneyReport(sampleInput()), isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("daily money report layout", () => {
  it("renders the sections in accounting reading order", async () => {
    await renderPanel();
    const ids = ["dm-checks", "dm-till", "dm-sources", "dm-ledger", "dm-deferred", "dm-profit"];
    const nodes = ids.map((id) => container?.querySelector(`#${id}`));
    nodes.forEach((node, index) => expect(node, ids[index]).toBeTruthy());
    for (let i = 1; i < nodes.length; i += 1) {
      const relation = nodes[i - 1]!.compareDocumentPosition(nodes[i]!);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING, `${ids[i - 1]} before ${ids[i]}`).toBeTruthy();
    }
    // KPIs come right after the status bar and before the alerts.
    const kpis = container?.querySelector("[data-daily-money-kpis]");
    expect(kpis!.compareDocumentPosition(nodes[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lists only existing sections in the jump bar and scrolls without scrollIntoView", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    window.scrollTo = scrollTo as typeof window.scrollTo;
    await renderPanel();
    const links = Array.from(container?.querySelectorAll<HTMLAnchorElement>("[data-daily-money-nav] a") || []);
    expect(links.map((a) => a.textContent)).toEqual(["التنبيهات", "مطابقة القاصة", "مصادر الأموال", "سجل الحركات", "الآجل", "الربح اليومي"]);
    for (const link of links) {
      const id = link.getAttribute("href")!.slice(1);
      expect(container?.querySelector(`#${id}`), id).toBeTruthy();
    }
    const ledgerLink = links.find((a) => a.textContent === "سجل الحركات")!;
    await act(async () => ledgerLink.click());
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe("dm-ledger");
  });

  it("omits the profit link when no profit section is passed", async () => {
    await renderPanel(false);
    const labels = Array.from(container?.querySelectorAll("[data-daily-money-nav] a") || []).map((a) => a.textContent);
    expect(labels).not.toContain("الربح اليومي");
  });

  it("summarises the till state, warnings and exports in one status bar", async () => {
    await renderPanel();
    const bar = container?.querySelector("[data-daily-money-status]");
    expect(bar?.getAttribute("data-daily-money-status")).toBe("closed");
    expect(bar?.textContent).toContain("القاصة مغلقة بالعدّ");
    expect(bar?.textContent).toMatch(/تنبيه واحد يحتاج مراجعة|تنبيهان يحتاجان مراجعة|تنبيهات تحتاج مراجعة/);
    const exportGroup = bar?.querySelector('[role="group"][aria-label="تصدير التقرير"]');
    expect(exportGroup?.textContent).toContain("تصدير Excel");
    expect(exportGroup?.textContent).toContain("تصدير PDF");
  });

  it("puts the day's profit statement after the money report", async () => {
    await renderPanel();
    const statement = container?.querySelector("[data-daily-profit-statement]");
    expect(statement).toBeTruthy();
    const net = statement?.querySelector('[data-profit-line="net"]');
    expect(net?.textContent).toContain("170,000");
  });
});

describe("daily profit statement", () => {
  it("adds up exactly to the server's gross and net profit", () => {
    const lines = dailyProfitStatement(profitSample);
    const byKey = Object.fromEntries(lines.map((line) => [line.key, line]));
    expect(byKey["net-revenue"].amount).toBe(540000);
    const revenue = lines.filter((l) => l.kind === "add").reduce((sum, l) => sum + l.amount, 0) - byKey.returns.amount;
    expect(revenue).toBe(profitSample.revenue.total);
    const cogs = ["cogs-phones", "cogs-accessories", "cogs-maintenance"].reduce((sum, key) => sum + byKey[key].amount, 0);
    expect(revenue - cogs).toBe(byKey.gross.amount);
    const operating = ["expenses", "payroll", "warranty"].reduce((sum, key) => sum + byKey[key].amount, 0);
    expect(byKey.gross.amount - operating).toBe(byKey.net.amount);
    expect(byKey.other).toBeUndefined();
    expect(byKey["cogs-phones"].hint).toBe("بعد خصم تكلفة المرتجع");
  });

  it("shows any unexplained server operating cost as its own line", () => {
    const lines = dailyProfitStatement({ ...profitSample, profit: { ...profitSample.profit, net: 160000 } });
    const other = lines.find((line) => line.key === "other");
    expect(other?.amount).toBe(10000);
  });

  it("prints a negative deduction as an addition", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const report: DailyProfitData = {
      ...profitSample,
      revenue: { phoneSales: 0, accessories: 0, externalMaintenance: 0, returns: 40000, total: -40000 },
      costs: { ...profitSample.costs, phonePurchase: -25000, accessories: 0, externalMaintenance: 0, expenses: 0, payroll: 0, warrantyRefunds: 0 },
      profit: { gross: -15000, net: -15000, margin: "0" },
    };
    await act(async () => root?.render(createElement(DailyProfitSummary, { date: DAY, report, isLoading: false, isError: false, onRetry: vi.fn() })));
    const phones = container.querySelector('[data-profit-line="cogs-phones"] dd');
    expect(phones?.textContent?.startsWith("+")).toBe(true);
    const net = container.querySelector('[data-profit-line="net"] dd');
    expect(net?.textContent?.startsWith("−")).toBe(true);
  });

  it("has its own loading and error states with retry", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const onRetry = vi.fn();
    await act(async () => root?.render(createElement(DailyProfitSummary, { date: DAY, report: undefined, isLoading: true, isError: false, onRetry })));
    expect(container.textContent).toContain("جارٍ حساب ربح اليوم");
    await act(async () => root?.render(createElement(DailyProfitSummary, { date: DAY, report: undefined, isLoading: false, isError: true, onRetry })));
    expect(container.textContent).toContain("تعذر تحميل ربح اليوم");
    const retry = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("إعادة"));
    expect(retry).toBeTruthy();
    await act(async () => retry?.click());
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("daily money selectors", () => {
  it("derives the till state from the report day's own sessions", () => {
    const closed = buildDailyMoneyReport(sampleInput());
    expect(tillStatus(closed)).toMatchObject({ state: "closed", provisional: false });
    const open = buildDailyMoneyReport(sampleInput({ sessions: [{ ...sampleInput().sessions[0], status: "open", closedAt: null, closedBy: null, closingBalanceIQD: null, closingBalanceUSD: null, differenceIQD: null, differenceUSD: null }] }));
    expect(tillStatus(open)).toMatchObject({ state: "open", provisional: true });
    const none = buildDailyMoneyReport(sampleInput({ sessions: [], sessionTotals: [], tillDay: [] }));
    expect(tillStatus(none)).toMatchObject({ state: "none", provisional: true });
  });

  it("counts ledger filters and merges non-cash methods into one row each", () => {
    const report = buildDailyMoneyReport(sampleInput());
    const counts = ledgerFilterCounts(report.movements);
    expect(counts.all).toBe(report.movements.length);
    expect(counts.in + counts.out).toBe(counts.all);
    expect(counts.cash + counts.non_cash).toBe(counts.all);
    expect(counts.owner).toBe(1);
    const methods = nonCashMethodRows(report);
    expect(methods).toHaveLength(1);
    expect(methods[0]).toMatchObject({ method: "electronic", inIQD: 200000, outIQD: 0, count: 2 });
  });

  it("sums USD to the cent", () => {
    const base = buildDailyMoneyReport(sampleInput()).movements[0];
    const rows: DailyMoneyMovement[] = [0.1, 0.2].map((usd, i) => ({ ...base, id: `u${i}`, direction: "in", amountIQD: 0, amountUSD: usd }));
    expect(sumMovements(rows).inUSD).toBe(0.3);
  });
});

describe("financial analysis daily wiring (source contract)", () => {
  // The daily tab of the retired /stats page now lives in Accounting → «التحليل المالي» → daily.
  const source = readFileSync(resolve(__dirname, "../client/src/components/reports/FinancialAnalysis.tsx"), "utf8");
  const daily = source.slice(source.indexOf("function DailyAnalysis()"), source.indexOf("export function FinancialAnalysis("));
  it("shows the daily panel without the period filter, period KPIs or charts", () => {
    expect(daily.length).toBeGreaterThan(0);
    expect(daily).toContain("<DailyMoneyReportPanel date={date} onDateChange={setDate}");
    expect(daily).not.toMatch(/startDate|endDate|recharts|<Chart|ResponsiveContainer/);
    const switcher = source.slice(source.indexOf("export function FinancialAnalysis("));
    expect(switcher).toContain('{active.id === "daily" && <DailyAnalysis />}');
    // The period line is only shown for period-based analyses, never for daily.
    expect(switcher).toContain('active.id === "pnl" || active.id === "cashflow" || active.id === "expenses" ? (');
  });
  it("uses the new profit summary and loads its own query only while the daily view is mounted", () => {
    expect(source).not.toContain("DailyReportSection");
    expect(daily).toContain("<DailyProfitSummary");
    expect(daily).toContain("trpc.accounting.reports.daily.useQuery({ date })");
    expect(daily).toContain("isLoading={daily.isLoading || daily.isFetching}");
  });
});
