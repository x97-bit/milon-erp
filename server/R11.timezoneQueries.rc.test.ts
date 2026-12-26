import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";

const state = vi.hoisted(() => ({ statements: [] as Array<{ sql: string; params: unknown[] }>, checks: [] as string[][], select: vi.fn(), execute: vi.fn() }));
vi.mock("./db", async () => ({
  db: { select: state.select, selectDistinct: state.select, execute: state.execute },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
// Exercise actual procedure inputs and SQL with an isolated tRPC context. No
// authentication, session store, cache or database connection is contacted.
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<{ user: { storeId: string; role: string } }>().create();
  return { router: t.router, middleware: t.middleware, publicProcedure: t.procedure, protectedProcedure: t.procedure, storeAdminProcedure: t.procedure, superAdminProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: vi.fn(),
  requirePermission: (...permissions: string[]) => ({ next }: { next: () => unknown }) => { state.checks.push(permissions); return next(); },
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn(), logAuditEvent: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), assertSalesTillOpen: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./partialSaleSettlement", () => ({ decreasePartialSaleCharge: vi.fn(), loadPartialSaleSummaries: vi.fn(async () => new Map()), runPartialSaleTransaction: vi.fn() }));

const { salesRouter } = await import("./salesRouter");
const { reportsRouter } = await import("./reportsRouter");
const dialect = new MySqlDialect();
const context = { user: { storeId: "r11-store-only", role: "admin" } };

beforeEach(() => {
  state.statements.length = 0;
  state.checks.length = 0;
  state.execute.mockImplementation(async (statement: SQL) => {
    state.statements.push(dialect.sqlToQuery(statement));
    return [[], []];
  });
  state.select.mockImplementation(() => {
    const chain = {
      from: () => chain,
      leftJoin: () => chain,
      where: (statement: SQL) => { state.statements.push(dialect.sqlToQuery(statement)); return chain; },
      orderBy: () => chain,
      limit: () => chain,
      offset: () => chain,
      then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve([]).then(resolve),
    };
    return chain;
  });
});

describe("R11 timezone-specific related queries", () => {
  it.each([
    ["2026-12-01", "2026-12-31", "2026-11-30 21:00:00.000", "2026-12-31 21:00:00.000"],
    ["2026-01-01", "2026-12-31", "2025-12-31 21:00:00.000", "2026-12-31 21:00:00.000"],
  ])("void archive %s through %s uses indexable half-open UTC bounds", async (dateFrom, dateTo, start, end) => {
    await salesRouter.createCaller(context as never).voidArchive({ dateFrom, dateTo });
    expect(state.checks).toContainEqual(["salesView"]);
    const archiveReads = state.statements.filter(({ sql }) => sql.includes("`sales`.`voided_at`"));
    expect(archiveReads).toHaveLength(2);
    for (const statement of archiveReads) {
      expect(statement.params).toEqual(["r11-store-only", "voided", start, end]);
      expect(statement.sql).toContain("`sales`.`voided_at` >= ?");
      expect(statement.sql).toContain("`sales`.`voided_at` < ?");
      expect(statement.sql).not.toContain("DATE(");
    }
    for (const statement of state.statements) expect(statement.params).toContain("r11-store-only");
  });

  it("stock activity applies Baghdad offset only to the UTC timestamp fallback, not business DATE fields", async () => {
    await reportsRouter.createCaller(context as never).stock({});
    expect(state.checks).toContainEqual(["reportsView", "inventoryView"]);
    const activityReads = state.statements.filter(({ sql }) => sql.includes("AS lastActivity"));
    expect(activityReads.length).toBeGreaterThan(0);
    for (const { sql, params } of activityReads) {
      expect(sql).toContain("i.purchase_date, DATE_FORMAT(DATE_ADD(i.created_at, INTERVAL 3 HOUR), '%Y-%m-%d')");
      expect(sql).not.toContain("DATE_ADD(i.purchase_date");
      expect(sql).not.toContain("DATE_ADD(s.saleDate");
      expect(params).toContain("r11-store-only");
    }
  });
});
