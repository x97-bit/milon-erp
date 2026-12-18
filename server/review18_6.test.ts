import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  buildConsolidatedAccountingPdfHtml,
  buildConsolidatedAccountingWorkbook,
  hasConsolidatedAccountingActivity,
} from "../client/src/utils/accountingReportExports";
import { assembleConsolidatedAccountingExport } from "./accountingExport";

const state = vi.hoisted(() => ({
  select: vi.fn(),
  rows: [] as any[],
  queries: [] as any[],
  queryResult: null as any,
}));
vi.mock("./db", async () => ({
  db: { select: state.select },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));
// Authentication dependencies are inert; real protectedProcedure and permission middleware stay in place.
vi.mock("./auth", () => ({
  isSessionActive: vi.fn(async () => true), credentialVersion: () => "synthetic",
  credentialsMatch: () => true,
}));
vi.mock("@/lib/trpc", () => ({ trpc: { accounting: { cashFlow: { useQuery: () => state.queryResult } } } }));
vi.mock("@/components/reports/DailyMoneyReport", () => ({ DailyMoneyReportPanel: () => null }));
vi.mock("@/components/reports/daily-money/DailyProfitSummary", () => ({ DailyProfitSummary: () => null }));

const { accountingRouter } = await import("./accountingRouter");
const { CashFlowSection } = await import("../client/src/components/reports/FinancialAnalysis");
const dialect = new MySqlDialect();
const context = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "store-a", role: "store_admin" as const, name: "اختبار" } };
const period = { dateFrom: "2026-12-17", dateTo: "2026-12-17" };

function row(direction: string, amountIQD: number, amountUSD: string, extra: Record<string, unknown> = {}) {
  return { storeId: "store-a", direction, transactionType: direction === "in" ? "deposit" : "withdrawal", amountIQD, amountUSD, createdAt: "2026-12-17T08:00:00.000Z", currency: "IQD", ...extra };
}

function syntheticSelect(fields: any) {
  const query: any = { fields };
  const chain: any = {
    from(table: any) { query.table = getTableName(table); return chain; },
    where(condition: any) { query.where = dialect.sqlToQuery(condition); return chain; },
    groupBy(column: any) { query.groupBy = column.name; return chain; },
    then(resolve: any, reject: any) {
      return Promise.resolve().then(() => {
        state.queries.push(query);
        expect(query.table).toBe("cash_register_transactions");
        const { sql, params } = query.where;
        const [storeId, direction, start, end] = params;
        const timestamp = (value: string) => new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`).getTime();
        // Apply the actual compiled query's currency eligibility, not a precomputed answer.
        const includesUSD = /amount_usd` > 0/.test(sql) && / OR /.test(sql);
        const groups = new Map<string, any>();
        for (const item of state.rows) {
          if (item.storeId !== storeId || item.direction !== direction || timestamp(item.createdAt) < timestamp(start) || timestamp(item.createdAt) >= timestamp(end)) continue;
          if (!(item.amountIQD > 0 || (includesUSD && Number(item.amountUSD) > 0))) continue;
          const aggregate = groups.get(item.transactionType) || { transactionType: item.transactionType, total: 0, totalUSD: 0, count: 0 };
          aggregate.total += item.amountIQD;
          aggregate.totalUSD += Number(item.amountUSD);
          aggregate.count += 1;
          groups.set(item.transactionType, aggregate);
        }
        return [...groups.values()].map((item) => ({ ...item, total: String(item.total), totalUSD: String(item.totalUSD), count: String(item.count) }));
      }).then(resolve, reject);
    },
  };
  return chain;
}

function exported(cashFlow: any) {
  return assembleConsolidatedAccountingExport({
    generatedAt: "2026-12-17T09:00:00Z", store: { id: "store-a", name: "اختبار" },
    startDate: period.dateFrom, endDate: period.dateTo,
    report: {
      revenue: { phoneSales: 0, phoneSalesUSD: 0, accessories: 0, externalMaintenance: 0, returns: 0, total: 0 },
      costs: { phonePurchase: 0, accessories: 0, externalMaintenance: 0, expenses: 0, total: 0 },
      profit: { gross: 0, net: 0, margin: "0" }, counts: { phoneSales: 0, accessories: 0, externalMaintenance: 0, returns: 0 },
      expensesByCategory: [], dailySales: [],
    },
    cashFlowReport: cashFlow,
    receivablesReport: { debts: { items: [], total: 0 }, installments: { items: [], total: 0 }, delivery: { items: [], total: 0 }, aging: {}, collectionPriority: [], grandTotal: 0 },
    accountingPeriods: [],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.rows = [];
  state.queries = [];
  state.select.mockImplementation(syntheticSelect);
  vi.stubGlobal("React", React);
});

describe("review18 #6 independent cash-flow IQD/USD", () => {
  it("includes deposits and withdrawals in either or both currencies, once, with tenant and Baghdad day bounds", async () => {
    state.rows = [
      row("in", 10_000, "0"), row("in", 0, "120.49", { currency: "USD" }), row("in", 2_000, "0.51"),
      row("out", 3_000, "0"), row("out", 0, "20.25", { currency: "USD" }), row("out", 500, "0.75"),
      row("in", 999_999, "999", { storeId: "store-b" }),
      row("in", 999_999, "999", { createdAt: "2026-12-16T20:59:59.999Z" }),
      row("in", 999_999, "999", { createdAt: "2026-12-17T21:00:00.000Z" }),
      row("in", 7, "0.10", { createdAt: "2026-12-16T21:00:00.000Z", transactionType: "sale" }),
      row("out", 0, "0"),
    ];
    const report = await accountingRouter.createCaller(context).cashFlow(period);
    expect(report).toMatchObject({ source: "direct", totalIn: 12_007, totalOut: 3_500, netFlow: 8_507, totalInUSD: 121.1, totalOutUSD: 21, netFlowUSD: 100.1 });
    expect(report.inflows.find(item => item.type === "deposit")).toEqual({ type: "deposit", total: 12_000, totalUSD: 121, count: 3 });
    expect(report.outflows).toEqual([{ type: "withdrawal", total: 3_500, totalUSD: 21, count: 3 }]);
    expect(state.queries).toHaveLength(2);
    for (const query of state.queries) {
      expect(query.where.sql).toMatch(/amount_iqd` > 0 OR .*amount_usd` > 0/);
      expect(query.where.params).toEqual(["store-a", expect.stringMatching(/^(in|out)$/), "2026-12-16 21:00:00.000", "2026-12-17 21:00:00.000"]);
      expect(dialect.sqlToQuery(query.fields.total).sql).toContain("amount_iqd");
      expect(dialect.sqlToQuery(query.fields.totalUSD).sql).toContain("amount_usd");
      expect(query.groupBy).toBe("transaction_type");
    }
  });

  it("retains fractional USD and negative net flow without manufacturing IQD, through real assembler, PDF and XLSX", async () => {
    state.rows = [row("in", 0, "0.10"), row("in", 0, "0.20"), row("out", 0, "120.49")];
    const report = await accountingRouter.createCaller(context).cashFlow(period);
    expect(report).toMatchObject({ totalIn: 0, totalOut: 0, netFlow: 0, totalInUSD: 0.3, totalOutUSD: 120.49, netFlowUSD: -120.19 });
    const data = exported(report);
    expect(data.cashFlow).toBe(report);
    expect(hasConsolidatedAccountingActivity(data)).toBe(true);
    const html = buildConsolidatedAccountingPdfHtml(data);
    expect(html).toContain("0.30 USD");
    expect(html).toContain("120.49 USD");
    expect(html).toContain("-120.19 USD");
    expect(html).not.toContain("<b>فترة بلا حركة:</b>");
    expect(html).toContain("المبلغ (IQD)");
    expect(html).toContain("المبلغ (USD)");
    const workbook = await buildConsolidatedAccountingWorkbook(data);
    const cashSheet = workbook.getWorksheet("التدفق النقدي")!;
    expect(cashSheet.getCell("E9").value).toBe(0);
    expect(cashSheet.getCell("F9").value).toBe(0.3);
    expect(cashSheet.getCell("F9").numFmt).toBe("#,##0.00;(#,##0.00);-");
    expect(cashSheet.getCell("E9").numFmt).toBe("#,##0;(#,##0);-");
    expect(cashSheet.getCell("G9").value).toBe(2);
    expect(cashSheet.getCell("F13").value).toBe(-120.19);
    const summary = workbook.getWorksheet("الملخص")!;
    const summaryUsd: any[] = [];
    summary.eachRow(r => { if (String(r.getCell(3).value).includes("التدفق") && String(r.getCell(3).value).includes("USD")) summaryUsd.push(r.getCell(4)); });
    expect(summaryUsd.map(c => c.value)).toEqual([0.3, 120.49, -120.19]);
    expect(summaryUsd.every(c => c.numFmt === "#,##0.00;(#,##0.00);-")).toBe(true);
    // Serialize the actual XLSX in memory, with no filesystem/download/DB access.
    expect((await workbook.xlsx.writeBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("renders separate USD values and counts in the actual cash-flow UI", async () => {
    state.rows = [row("in", 0, "120.49"), row("out", 2_000, "0.49")];
    const report = await accountingRouter.createCaller(context).cashFlow(period);
    state.queryResult = { data: report, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
    const html = renderToStaticMarkup(React.createElement(CashFlowSection, period));
    expect(html).toContain("120.49");
    expect(html).toContain("120.00");
    expect(html).toContain("0.49");
    expect(html).toContain("2,000");
    expect(html).toContain("USD");
    expect(html).toContain("IQD");
    expect(html).toContain("إيداع");
    expect(html).toContain("سحب");
  });

  it("preserves IQD-only and empty legacy export payloads", async () => {
    state.rows = [row("in", 5_000, "0"), row("out", 1_000, "0")];
    expect(await accountingRouter.createCaller(context).cashFlow(period)).toMatchObject({ totalIn: 5_000, totalOut: 1_000, netFlow: 4_000, totalInUSD: 0, totalOutUSD: 0, netFlowUSD: 0 });
    const legacy = exported({ inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" });
    expect(hasConsolidatedAccountingActivity(legacy)).toBe(false);
    expect(buildConsolidatedAccountingPdfHtml(legacy)).not.toMatch(/NaN|undefined/);
    expect((await buildConsolidatedAccountingWorkbook(legacy)).getWorksheet("التدفق النقدي")!.getCell("F9").value).toBe(0);
  });

  it("keeps authentication failures and query failures fail-closed", async () => {
    await expect(accountingRouter.createCaller({ ...context, user: null }).cashFlow(period)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.select).not.toHaveBeenCalled();
    state.select.mockImplementation(() => { throw new Error("synthetic read failure"); });
    await expect(accountingRouter.createCaller(context).cashFlow(period)).rejects.toThrow("synthetic read failure");
  });
});
