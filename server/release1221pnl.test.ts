import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { SQL } from "drizzle-orm";
import { buildAccountingItemBreakdown } from "./accountingItemCategories";

const state = vi.hoisted(() => ({
  queries: [] as Array<{ table: unknown; fields: any; condition: any }>,
  fail: false,
  empty: false,
  permissions: { reportsView: false, accountingView: false },
}));
// Real router, validation, item builder, operating-cost queries and permission
// middleware; replace authentication transport and database I/O only.
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { MySqlDialect } = await import("drizzle-orm/mysql-core");
  const { SQL } = await import("drizzle-orm");
  const dialect = new MySqlDialect();
  const select = (fields: any = {}) => {
    const query = { table: undefined as unknown, fields, condition: undefined as any };
    const chain: any = {};
    chain.from = (table: unknown) => { query.table = table; return chain; };
    chain.where = (condition: any) => { query.condition = condition; return chain; };
    for (const key of ["leftJoin", "innerJoin", "groupBy", "orderBy", "limit"]) chain[key] = () => chain;
    chain.then = (resolve: any, reject: any) => {
      state.queries.push(query);
      if (query.table === schema.userPermissions) return Promise.resolve([state.permissions]).then(resolve, reject);
      if (state.fail) return Promise.reject(new Error("Failed query: select private_customer from secret_table")).then(resolve, reject);
      let rows: any[] = [];
      if (!state.empty && "invoiceId" in fields) rows = [{ invoiceId: "sale", invoiceRevenue: 100, invoiceRevenueUSD: 5, itemId: "line", productType: "phone", priceDinar: 100, quantity: 1, purchaseCostDinar: 40 }];
      if (!state.empty && query.table === schema.externalMaintenance) {
        // Evaluate the actual emitted scalar cost expression on a nullable row.
        const costField = fields.totalCost ?? fields.total;
        const expression = dialect.sqlToQuery(costField).sql;
        const scalar = expression.replace(/^SUM\((.*)\)$/i, "$1")
          .replaceAll("`external_maintenance`.`parts_cost`", "null")
          .replaceAll("`external_maintenance`.`labor_cost`", "20");
        const coalesce = (value: number | null, fallback: number) => value ?? fallback;
        // SQL NULL + 20 remains NULL; after the fix each nullable component
        // is coalesced independently, yielding the documented cost of 20.
        const nullableCost = scalar.includes("null") && !scalar.includes("COALESCE") ? null
          : new Function("COALESCE", `return (${scalar});`)(coalesce);
        rows = [{ totalRevenue: 50, totalCost: nullableCost, total: "count" in fields ? 50 : nullableCost, count: 1, missingCosts: 1 }];
      }
      if (!state.empty && query.table === schema.expenses) rows = [{ category: "rent", total: 7, totalDinar: 7, count: 1 }];
      // Payroll now reads immutable paid/reversal events plus a read-only legacy
      // fallback, not just mutable hrPayroll rows. Keep the same known cost data.
      const payrollSource = query.table instanceof SQL && dialect.sqlToQuery(query.table).sql.includes(") payroll_costs");
      if (!state.empty && (query.table === schema.hrPayroll || payrollSource)) rows = [{ currency: "IQD", total: 3, count: 1 }, { currency: "USD", total: 11, count: 1 }];
      return Promise.resolve(rows).then(resolve, reject);
    };
    return chain;
  };
  return { schema, db: { select } };
});
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), getLiveTillBalance: vi.fn(), describeSalesTill: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./dailyMoneyReport", () => ({ loadDailyMoneyReport: vi.fn() }));
vi.mock("./customerStatement", () => ({ buildCustomerStatement: vi.fn() }));
vi.mock("./supplierStatement", () => ({ buildSupplierStatement: vi.fn() }));

const { accountingRouter } = await import("./accountingRouter");
const schema = await import("../drizzle/schema");
const dialect = new MySqlDialect();
const caller = (storeId = "store-a", role: "store_admin" | "user" = "store_admin") => accountingRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role, name: "Synthetic" } });
const calls = {
  pnl: (c: ReturnType<typeof caller>) => c.profitAndLoss({ dateFrom: "2026-12-01", dateTo: "2026-12-21" }),
  period: (c: ReturnType<typeof caller>) => c.reports.period({ startDate: "2026-12-01", endDate: "2026-12-21" }),
  overview: (c: ReturnType<typeof caller>) => c.overview({ period: "month" }),
};

beforeEach(() => { state.queries.length = 0; state.fail = false; state.empty = false; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-21T10:00:00Z")); });
afterEach(() => vi.useRealTimers());

describe("release 1221: separate P&L, period and overview callers (no database)", () => {
  it.each(Object.keys(calls) as Array<keyof typeof calls>)("%s preserves the known nullable maintenance cost and keeps USD payroll separate", async key => {
    const report: any = await calls[key](caller());
    expect(key === "pnl" ? report.knownNetProfit : report.profit.knownNet).toBe(80);
    expect(key === "pnl" ? report.netProfit : report.profit.net).toBeNull();
    expect(key === "pnl" ? report.grossProfit : report.profit.gross).toBeNull();
    expect(report.diagnostics.profitStatus).toBe("incomplete");
    if (key !== "pnl") expect(report.profit.margin).toBeNull();
    expect(key === "pnl" ? report.cost.maintenance : report.costs.externalMaintenance).toBe(20);
    expect(key === "pnl" ? report.operatingCosts.payrollUSD : report.costs.payrollUSD).toBe(11);
    expect(report.diagnostics.maintenanceMissingCosts).toBe(1);
    const maintenanceQueries = state.queries.filter(q => q.table === schema.externalMaintenance);
    expect(maintenanceQueries).toHaveLength(1);
  });

  it.each(Object.keys(calls) as Array<keyof typeof calls>)("%s returns an authoritative zero only after successful empty reads", async key => {
    state.empty = true;
    const report: any = await calls[key](caller());
    expect(report.revenue.total).toBe(0);
    expect(key === "pnl" ? report.netProfit : report.profit.net).toBe(0);
  });

  it.each(Object.keys(calls) as Array<keyof typeof calls>)("%s rejects failed reads instead of producing a zero report", async key => {
    state.fail = true;
    await expect(calls[key](caller())).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });

  it.each(["store-a", "store-b"])("all aggregate source reads retain authenticated tenant %s and report dates", async storeId => {
    for (const key of Object.keys(calls) as Array<keyof typeof calls>) {
      state.queries.length = 0;
      await calls[key](caller(storeId));
      for (const query of state.queries) {
        // A derived SQL source carries its own tenant/date predicates; ordinary
        // table reads must still have a WHERE condition.
        expect(query.condition !== undefined || query.table instanceof SQL).toBe(true);
        const generated = dialect.sqlToQuery(query.condition ?? query.table);
        expect(generated.params).toContain(storeId);
        expect(generated.sql).toContain("store_id");
      }
      const maintenance = state.queries.find(q => q.table === schema.externalMaintenance)!;
      expect(dialect.sqlToQuery(maintenance.condition).params).toEqual([storeId, "completed", "delivered", "2026-12-01", "2026-12-21"]);
      const payrollSources = state.queries.filter(q => q.table instanceof SQL);
      expect(payrollSources).toHaveLength(1);
      const payrollSql = dialect.sqlToQuery(payrollSources[0].table as SQL);
      expect(payrollSql.params.filter(value => value === storeId)).toHaveLength(2);
      expect(payrollSql.params).toContain("2026-12-01");
      expect(payrollSql.params).toContain("2026-12-21");
      expect(payrollSql.params).toContainEqual(new Date("2026-11-30T21:00:00.000Z"));
      expect(payrollSql.params).toContainEqual(new Date("2026-12-21T21:00:00.000Z"));
      expect(payrollSql.sql).toContain("`xm_hr_payroll_cost_events`.`effective_date`");
      expect(payrollSql.sql).toContain("`hr_payroll`.`paid_at`");
      expect(payrollSql.sql).toContain("UNION ALL");
      expect(payrollSql.sql).toContain("NOT EXISTS");
      expect(payrollSql.sql).toContain("`hr_payroll`.`advances_deducted`");
    }
  });

  it("rejects a future start-only P&L range after resolving the server end date, before I/O", async () => {
    await expect(caller().profitAndLoss({ dateFrom: "2027-01-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.queries).toHaveLength(0);
  });

  it("does not widen access to denied report/accounting permissions", async () => {
    for (const key of Object.keys(calls) as Array<keyof typeof calls>) {
      await expect(calls[key](caller("denied", "user"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(state.queries.every(q => q.table === schema.userPermissions)).toBe(true);
  });

  it("keeps missing legacy cost distinguishable from a documented zero cost", () => {
    const report = buildAccountingItemBreakdown([], [], [
      { id: "missing", totalPrice: 10, quantity: 1, purchasePriceDinar: null },
      { id: "zero", totalPrice: 10, quantity: 1, purchasePriceDinar: 0 },
    ]);
    expect(report.diagnostics.legacyMissingCosts).toBe(1);
    expect(report.totals.netCost).toBe(0);
  });
});
