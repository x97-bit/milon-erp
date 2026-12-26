import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import type { DatabaseSync as MemoryDatabase } from "node:sqlite";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  debtPagedSearchInput, debtSearchWhere, readDebtSearchPage,
} from "./debtPagedSearch";
import * as schema from "../drizzle/schema";
import { applyCustomerFinancialLegacyProjection } from "./customerFinancialSchema";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn(),
  permissions: { debtsView: true, debtsManage: false },
  queries: [] as Array<{ sql: string; params: unknown[] }>,
}));
vi.mock("./db", async () => ({
  db: { select: fixture.select, transaction: fixture.transaction, insert: fixture.insert, update: fixture.update },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
const { debtRouter } = await import("./debtRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const DAY = "2026-12-23";
const STORE = "synthetic-A";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const columnsSymbol = Symbol.for("drizzle:Columns");
const canonicalDebtColumns = getTableColumns(schema.debts);
const owner = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: STORE, role: "store_admin" as const, name: "Synthetic" } };
const employee = { ...owner, user: { ...owner.user, userId: "synthetic-viewer", role: "user" as const } };
let memory: MemoryDatabase;
const parse = (input: Record<string, unknown> = {}) => debtPagedSearchInput.parse(input);

// Execute the application's actual compiled SQL, not a second JS search predicate.
// SQLite is in-memory only; MySQL execution is separately proved by the local probe.
function select(selection?: Record<string, any>) {
  const builder = drizzle.mock().select(selection);
  const original = builder.from.bind(builder);
  builder.from = ((table: any) => {
    const chain: any = original(table);
    chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
      const query = chain.toSQL(); fixture.queries.push(query);
      if (query.sql.includes(" from `user_permissions`")) return [fixture.permissions];
      if (!query.sql.includes(" from `debts`")) throw new Error(`Unexpected isolated SQL: ${query.sql}`);
      const keys = Object.keys(selection ?? getTableColumns(table));
      return memory.prepare(query.sql).all(...query.params).map(record => {
        const values = Object.values(record);
        return Object.fromEntries(keys.map((key, index) => [key, values[index]]));
      });
    }).then(resolve, reject);
    return chain;
  }) as any;
  return builder;
}
function addDebt(id: string, extra: Record<string, unknown> = {}) {
  const row = { id, storeId: STORE, userId: "synthetic-owner", customerName: "سامي قبل التغيير", customerProfileId: "profile-a", currency: "IQD", direction: "receivable", totalAmount: "10000.00", paidAmount: "0.00", remainingAmount: "10000.00", status: "active", createdAt: "2026-12-23 08:00:00", updatedAt: "2026-12-23 08:00:00", ...extra };
  const columns = getTableColumns(schema.debts);
  const keys = Object.keys(row).filter(key => (row as Record<string, unknown>)[key] !== undefined) as Array<keyof typeof columns>;
  memory.prepare(`insert into debts (${keys.map(key => `\`${columns[key].name}\``).join(",")}) values (${keys.map(() => "?").join(",")})`)
    .run(...keys.map(key => (row as Record<string, any>)[key]));
}
const page = (input: Record<string, unknown> = {}, authorized = true) => readDebtSearchPage({ select: fixture.select } as any, parse(input), STORE, DAY, authorized);
const ids = (result: Awaited<ReturnType<typeof page>>) => result.rows.map(row => row.id);
const debtQueries = () => fixture.queries.filter(query => query.sql.includes(" from `debts`"));

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); fixture.queries.length = 0;
  fixture.permissions = { debtsView: true, debtsManage: false };
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  memory = new DatabaseSync(":memory:");
  memory.function("regexp", (pattern, value) => value === null ? null : Number(new RegExp(String(pattern)).test(String(value))));
  // Null due dates never reach these MySQL functions in the tested no_due bucket.
  for (const name of ["date_format", "last_day", "concat", "datediff"]) memory.function(name, { varargs: true }, () => null);
  memory.exec(`create table debts (${Object.values(getTableColumns(schema.debts)).map(column => `\`${column.name}\` ${column.getSQLType()}`).join(",")});
    create table store_customers (id text primary key, store_id text, name text);
    insert into store_customers values ('profile-a', '${STORE}', 'سامي قبل التغيير');`);
  fixture.select.mockImplementation(select);
  fixture.transaction.mockImplementation(async (callback: any) => callback({ select: fixture.select }));
  addDebt("debt-iqd");
  addDebt("debt-usd", { currency: "USD", totalAmount: "12.50", remainingAmount: "12.50" });
  memory.prepare("update store_customers set name = ? where id = ? and store_id = ?").run("سامي بعد التغيير", "profile-a", STORE);
});
afterEach(() => {
  (schema.debts as any)[columnsSymbol] = canonicalDebtColumns;
  memory.close(); vi.unstubAllEnvs();
});

describe("B5 debt history: explicit current customer identity", () => {
  it("finds both renamed IQD/USD accounts while preserving historical names, IDs and balances", async () => {
    const current = await page({ search: "سامي بعد التغيير" });
    expect(new Set(ids(current))).toEqual(new Set(["debt-iqd", "debt-usd"]));
    expect(current.totalCount).toBe(2);
    expect(current.summary.receivable).toEqual({ iqd: 10000, usd: 12.5 });
    expect(current.rows.every(row => row.customerName === "سامي قبل التغيير" && row.customerProfileId === "profile-a")).toBe(true);
    expect(new Set(ids(await page({ search: "سامي قبل التغيير" })))).toEqual(new Set(ids(current)));
    expect(ids(await page({ search: "debt-iqd" }))).toEqual(["debt-iqd"]);
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });

  it("keeps counts, currency-separated totals, unique paging and stale-page clamping consistent", async () => {
    const input = { search: "سامي بعد التغيير", pageSize: 1, sortField: "customerName", sortDirection: "asc" };
    const first = await page(input), second = await page({ ...input, page: 2 });
    expect(first).toMatchObject({ totalCount: 2, pageCount: 2, page: 1 });
    expect(second).toMatchObject({ totalCount: 2, pageCount: 2, page: 2 });
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(2);
    expect(first.summary).toEqual(second.summary); expect(first.agingReport.total.count).toBe(2);
    expect(ids(await page({ ...input, page: 999 }))).toEqual(ids(second));
    const [aggregate, rows] = debtQueries();
    expect(aggregate.sql.split(" where ")[1].split(" group by ")[0]).toBe(rows.sql.split(" where ")[1].split(" order by ")[0]);
    expect(aggregate.sql).not.toMatch(/\bjoin\b|\blimit\b/i);
    expect(rows.sql).toContain("`store_customers`.`id` = `debts`.`customer_profile_id`");
    expect(rows.sql).toContain("`store_customers`.`store_id` = `debts`.`store_id`");
    expect(rows.sql).toContain("exists (select 1 from `store_customers`");
  });

  it("does not link historical names, shared phones or missing/foreign profile IDs to a renamed profile", async () => {
    memory.exec(`insert into store_customers values ('foreign-profile', 'synthetic-B', 'سامي بعد التغيير');
      insert into store_customers values ('same-name-profile', '${STORE}', 'سامي قبل التغيير');`);
    addDebt("legacy-unlinked", { customerProfileId: null, customerPhone: "07701234567" });
    addDebt("same-historical-name", { customerProfileId: "same-name-profile", customerPhone: "07701234567" });
    addDebt("invalid-foreign-link", { customerProfileId: "foreign-profile" });
    addDebt("missing-profile-link", { customerProfileId: "missing-profile" });
    addDebt("foreign-debt", { storeId: "synthetic-B" });
    expect(new Set(ids(await page({ search: "سامي بعد التغيير" })))).toEqual(new Set(["debt-iqd", "debt-usd"]));
    expect((await page({ search: "سامي قبل التغيير" })).totalCount).toBe(6);
    expect((await page({ search: "foreign-debt" })).totalCount).toBe(0);
    memory.prepare("insert into store_customers values (?, ?, ?)").run("independent-profile", STORE, "سامي بعد التغيير");
    addDebt("independent-debt", { customerProfileId: "independent-profile", customerName: "عميل مستقل", remainingAmount: "7.00" });
    const independent = await page({ search: "سامي بعد التغيير" });
    expect(independent.totalCount).toBe(3); expect(ids(independent)).toContain("independent-debt");
    expect(independent.rows.find(row => row.id === "independent-debt")?.customerProfileId).toBe("independent-profile");
  });

  it("keeps direction, currency and status outside the current-name search OR", async () => {
    addDebt("payable-usd", { direction: "payable", currency: "USD", remainingAmount: "4.25", totalAmount: "4.25" });
    addDebt("paid-iqd", { status: "paid", remainingAmount: "0.00", paidAmount: "10000.00" });
    expect(ids(await page({ search: "سامي بعد التغيير", currency: "IQD", direction: "receivable", status: "active" }))).toEqual(["debt-iqd"]);
    const payable = await page({ search: "سامي بعد التغيير", currency: "USD", direction: "payable" });
    expect(ids(payable)).toEqual(["payable-usd"]); expect(payable.summary.payable).toEqual({ iqd: 0, usd: 4.25 });
  });

  it("treats %, _ and ! literally for the current name too", async () => {
    memory.prepare("update store_customers set name = ? where id = ?").run("مختبر A%_!", "profile-a");
    expect((await page({ search: "A%_!" })).totalCount).toBe(2);
    expect((await page({ search: "A__!" })).totalCount).toBe(0);
    const query = debtQueries()[0];
    expect(query.params.filter(value => value === "%a!%!_!!%")).toHaveLength(5);
    expect(query.sql).not.toContain("A%_!");
  });

  it.each(["0", ""])("emits no profile table/column dependency when directory gate=%j", async gate => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", gate);
    const query = drizzle.mock().select({ id: schema.debts.id }).from(schema.debts)
      .where(debtSearchWhere(parse({ search: "سامي بعد التغيير" }), STORE, DAY, true)).toSQL();
    expect(query.sql).not.toMatch(/store_customers|customer_profile_id/);
    // Reproduce db.ts's existing OFF projection in a namespace with neither
    // physical directory table nor profile column; restore canonical metadata.
    applyCustomerFinancialLegacyProjection({ sales: { [columnsSymbol]: {} }, debts: schema.debts }, false);
    memory.close(); memory = new DatabaseSync(":memory:");
    memory.function("regexp", { varargs: true }, () => null);
    for (const name of ["date_format", "last_day", "concat", "datediff"]) memory.function(name, { varargs: true }, () => null);
    memory.exec(`create table debts (${Object.values(getTableColumns(schema.debts)).map(column => `\`${column.name}\` ${column.getSQLType()}`).join(",")});`);
    addDebt("debt-iqd", { customerProfileId: undefined });
    addDebt("debt-usd", { customerProfileId: undefined, currency: "USD", totalAmount: "12.50", remainingAmount: "12.50" });
    expect((await page({ search: "سامي بعد التغيير" })).totalCount).toBe(0);
    expect((await page({ search: "سامي قبل التغيير" })).totalCount).toBe(2);
    expect(ids(await page({ search: "debt-usd" }))).toEqual(["debt-usd"]);
    expect(debtQueries().every(query => !/store_customers|customer_profile_id/.test(query.sql))).toBe(true);
  });

  it("retains identity-aware reads in degraded mode and does not require financial workflow for the existing picker contract", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    expect((await debtRouter.createCaller(owner).searchPage({ search: "سامي بعد التغيير" })).totalCount).toBe(2);
  });
});

describe("B5 debt history: unchanged permission boundary", () => {
  it("authorizes current names only with debt management and leaves view-only historical/ID reads available", async () => {
    const caller = debtRouter.createCaller(employee);
    expect((await caller.searchPage({ search: "سامي بعد التغيير" })).totalCount).toBe(0);
    expect(debtQueries().every(query => !query.sql.includes("store_customers"))).toBe(true);
    expect((await caller.searchPage({ search: "سامي قبل التغيير" })).totalCount).toBe(2);
    expect((await caller.searchPage({ search: "debt-iqd" })).totalCount).toBe(1);
    fixture.permissions.debtsManage = true; clearPermissionsCache(); fixture.queries.length = 0;
    expect((await caller.searchPage({ search: "سامي بعد التغيير" })).totalCount).toBe(2);
    expect(debtQueries().every(query => query.sql.includes("store_customers"))).toBe(true);
    expect(fixture.transaction).toHaveBeenLastCalledWith(expect.any(Function), { isolationLevel: "repeatable read" });
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });

  it("rejects absent read authority, anonymous/tenant-injected requests and owner-only filters before debt reads", async () => {
    fixture.permissions.debtsView = false; clearPermissionsCache();
    await expect(debtRouter.createCaller(employee).searchPage({ search: "سامي بعد التغيير" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(debtRouter.createCaller({ ...owner, user: null }).searchPage({})).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(debtRouter.createCaller(owner).searchPage({ storeId: "synthetic-B" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    fixture.permissions.debtsView = true; fixture.permissions.debtsManage = true; clearPermissionsCache();
    await expect(debtRouter.createCaller(employee).searchPage({ creator: "synthetic-owner", search: "سامي بعد التغيير" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(debtQueries()).toHaveLength(0); expect(fixture.transaction).not.toHaveBeenCalled();
  });

  it("keeps current identity opt-in on the internal reader, not a user-supplied capability", async () => {
    expect((await readDebtSearchPage({ select: fixture.select } as any, parse({ search: "سامي بعد التغيير" }), STORE, DAY)).totalCount).toBe(0);
    expect(() => parse({ search: "سامي بعد التغيير", currentCustomerName: true })).toThrow();
  });
});
