import { describe, expect, it } from "vitest";
import { assembleConsolidatedAccountingExport } from "./accountingExport";

type ExportInput = Parameters<typeof assembleConsolidatedAccountingExport>[0];
type Period = ExportInput["accountingPeriods"][number];

function period(start: string, end: string, status = "closed"): Period {
  return {
    id: `${start}/${end}/${status}`,
    status,
    periodStart: start,
    periodEnd: end,
    closingNotes: "إقفال محلي",
    closedAt: status === "closed" ? new Date("2026-12-18T00:00:00.000Z") : null,
    reopenedAt: status === "open" ? new Date("2026-12-18T01:00:00.000Z") : null,
  };
}

function input(startDate: string, endDate: string, accountingPeriods: Period[]): ExportInput {
  return {
    generatedAt: "2026-12-18T02:00:00.000Z",
    store: { id: "store-a", name: "متجر ميلون" },
    startDate,
    endDate,
    accountingPeriods,
    report: {
      revenue: { phoneSales: 500_000, phoneSalesUSD: 120, accessories: 0, externalMaintenance: 0, returns: 0, total: 500_000 },
      costs: { phonePurchase: 300_000, accessories: 0, externalMaintenance: 0, expenses: 0, total: 300_000 },
      profit: { gross: 200_000, net: 200_000, margin: "40.0" },
      counts: { phoneSales: 1, accessories: 0, externalMaintenance: 0, returns: 0 },
      expensesByCategory: [],
      dailySales: [],
    },
    cashFlowReport: { inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" },
    receivablesReport: {
      debts: { items: [], total: 30_000, totalUSD: 50 },
      installments: { items: [], total: 20_000, totalUSD: 25 },
      delivery: { items: [], total: 10_000 },
      aging: { current: 60_000 },
      agingUSD: { current: 75 },
      collectionPriority: [],
      grandTotal: 60_000,
      grandTotalUSD: 75,
    },
  };
}

type Case = {
  name: string;
  start: string;
  end: string;
  periods: Period[];
  expected: "closed" | "partially_closed" | "open";
};

const cases: Case[] = [
  {
    name: "adjacent inclusive periods jointly close the range",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-01", "2026-09-10"), period("2026-09-11", "2026-09-30")], expected: "closed",
  },
  {
    name: "unsorted overlapping, nested and duplicate periods form one union",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-20", "2026-09-30"), period("2026-09-01", "2026-09-15"), period("2026-09-04", "2026-09-08"), period("2026-09-01", "2026-09-15"), period("2026-09-12", "2026-09-22")], expected: "closed",
  },
  {
    name: "a shared endpoint is overlapping coverage",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-01", "2026-09-15"), period("2026-09-15", "2026-09-30")], expected: "closed",
  },
  {
    name: "adjacency crosses the end of a month",
    start: "2026-01-30", end: "2026-02-02",
    periods: [period("2026-01-30", "2026-01-31"), period("2026-02-01", "2026-02-02")], expected: "closed",
  },
  {
    name: "adjacency crosses the end of a year",
    start: "2026-12-30", end: "2027-01-02",
    periods: [period("2027-01-01", "2027-01-02"), period("2026-12-30", "2026-12-31")], expected: "closed",
  },
  {
    name: "non-leap February ends on day 28",
    start: "2026-02-27", end: "2026-03-02",
    periods: [period("2026-02-27", "2026-02-28"), period("2026-03-01", "2026-03-02")], expected: "closed",
  },
  {
    name: "leap day bridges February and March",
    start: "2028-02-28", end: "2028-03-01",
    periods: [period("2028-02-28", "2028-02-28"), period("2028-02-29", "2028-02-29"), period("2028-03-01", "2028-03-01")], expected: "closed",
  },
  {
    name: "one uncovered day must not merge even with an open period bridging it",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-01", "2026-09-10"), period("2026-09-11", "2026-09-11", "open"), period("2026-09-12", "2026-09-30")], expected: "partially_closed",
  },
  {
    name: "one-day gap at month end remains partial",
    start: "2026-01-30", end: "2026-02-02",
    periods: [period("2026-01-30", "2026-01-30"), period("2026-02-01", "2026-02-02")], expected: "partially_closed",
  },
  {
    name: "one-day gap at year end remains partial",
    start: "2026-12-30", end: "2027-01-02",
    periods: [period("2026-12-30", "2026-12-30"), period("2027-01-01", "2027-01-02")], expected: "partially_closed",
  },
  {
    name: "missing leap day is a real gap",
    start: "2028-02-28", end: "2028-03-01",
    periods: [period("2028-02-28", "2028-02-28"), period("2028-03-01", "2028-03-01")], expected: "partially_closed",
  },
  {
    name: "coverage is clipped to the requested range",
    start: "2026-09-10", end: "2026-09-20",
    periods: [period("2026-08-01", "2026-09-14"), period("2026-09-15", "2026-10-31")], expected: "closed",
  },
  {
    name: "a gap outside the requested range does not prevent full closure",
    start: "2026-09-10", end: "2026-09-20",
    periods: [period("2026-09-01", "2026-09-08"), period("2026-09-10", "2026-09-20"), period("2026-09-22", "2026-09-30")], expected: "closed",
  },
  {
    name: "uncovered first day remains partial",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-02", "2026-09-15"), period("2026-09-16", "2026-10-01")], expected: "partially_closed",
  },
  {
    name: "uncovered last day remains partial",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-08-01", "2026-09-15"), period("2026-09-16", "2026-09-29")], expected: "partially_closed",
  },
  {
    name: "a single containing closed period retains the existing status",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-08-01", "2026-10-01"), period("2026-09-01", "2026-09-30", "open")], expected: "closed",
  },
  {
    name: "a single-day range is closed at the inclusive endpoint",
    start: "2026-09-10", end: "2026-09-10",
    periods: [period("2026-09-01", "2026-09-10")], expected: "closed",
  },
  {
    name: "a partial single closed period retains the existing status",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-10", "2026-09-20")], expected: "partially_closed",
  },
  {
    name: "no accounting periods remains open",
    start: "2026-09-01", end: "2026-09-30", periods: [], expected: "open",
  },
  {
    name: "closed periods outside the range do not affect status",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-08-01", "2026-08-31"), period("2026-10-01", "2026-10-31")], expected: "open",
  },
  {
    name: "open and unknown statuses never supply closed coverage",
    start: "2026-09-01", end: "2026-09-30",
    periods: [period("2026-09-01", "2026-09-30", "open"), period("2026-09-01", "2026-09-30", "reopened")], expected: "open",
  },
];

describe("review18 #13: union of closed accounting periods", () => {
  it.each(cases)("$name", ({ start, end, periods, expected }) => {
    const source = input(start, end, periods);
    const before = structuredClone(source);
    expect(assembleConsolidatedAccountingExport(source).reconciliation.status).toBe(expected);
    expect(source).toEqual(before);
  });

  it("preserves period order, original bounds, metadata, translations and separate IQD/USD payloads", () => {
    const periods = [
      period("2026-09-16", "2026-10-01"),
      period("2026-08-01", "2026-09-15"),
      period("2026-09-01", "2026-09-30", "open"),
      period("2026-09-01", "2026-09-30", "reopened"),
      period("2026-10-02", "2026-10-31"),
    ];
    const source = input("2026-09-01", "2026-09-30", periods);
    const output = assembleConsolidatedAccountingExport(source);
    expect(output.reconciliation).toEqual({
      status: "closed",
      periods: periods.slice(0, 4).map((row) => ({
        ...row,
        status: row.status === "closed" ? "closed" : "open",
        closedAt: row.closedAt?.toISOString() || null,
        reopenedAt: row.reopenedAt?.toISOString() || null,
      })),
    });
    expect(output.store).toBe(source.store);
    expect(output.generatedAt).toBe(source.generatedAt);
    expect(output.period).toEqual({ startDate: source.startDate, endDate: source.endDate });
    expect(output.report).toBe(source.report);
    expect(output.cashFlow).toBe(source.cashFlowReport);
    expect(output.receivables).toBe(source.receivablesReport);
    expect(output.report.revenue.phoneSalesUSD).toBe(120);
    expect(output.receivables.grandTotal).toBe(60_000);
    expect(output.receivables.grandTotalUSD).toBe(75);
  });
});
