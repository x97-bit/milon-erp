import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync } from "node:fs";
import { debtSearchPageForKey } from "../client/src/lib/debtPagedSearchState";
import {
  debtPagedSearchInput, debtSearchLikePattern, debtSearchWhere, normalizeDebtSearchPhone,
  readDebtSearchPage, summarizeDebtSearchGroups, type DebtPagedSearchInput,
} from "./debtPagedSearch";

const fixture = vi.hoisted(() => ({
  select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn(),
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  rows: [] as any[], groups: [] as any[], creators: [] as any[], permissions: { debtsView: true, debtsManage: false },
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
const schema = await import("../drizzle/schema");
const owner = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "synthetic-store-a", role: "store_admin" as const, name: "Synthetic" } };
const employee = { ...owner, user: { ...owner.user, userId: "synthetic-employee", role: "user" as const } };
const DAY = "2026-12-18";
const parse = (input: Record<string, unknown> = {}) => debtPagedSearchInput.parse(input);
const group = (extra: Record<string, unknown> = {}) => ({ direction: "receivable", currency: "IQD", aging: "no_due", count: 1, remaining: "50.00", paid: "25.00", ...extra });
const row = (id: string) => ({ id, storeId: owner.user.storeId, customerName: "SYNTHETIC", direction: "receivable", currency: "IQD", remainingAmount: "50.00", createdAt: new Date("2026-12-18T08:00:00Z") });
function compile(input: Record<string, unknown>) {
  return drizzle.mock().select().from(schema.debts).where(debtSearchWhere(parse(input), owner.user.storeId, DAY)).toSQL();
}

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); fixture.queries.length = 0;
  fixture.permissions = { debtsView: true, debtsManage: false };
  fixture.rows = [row("synthetic-a")]; fixture.groups = [group()]; fixture.creators = [];
  fixture.select.mockImplementation((selection?: any) => {
    const builder = drizzle.mock().select(selection);
    const original = builder.from.bind(builder);
    builder.from = ((table: any) => {
      const chain: any = original(table);
      chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
        const query = chain.toSQL(); fixture.queries.push(query);
        if (query.sql.includes(" from `user_permissions`")) return [fixture.permissions];
        if (!query.sql.includes(" from `debts`")) throw new Error(`Unexpected test query: ${query.sql}`);
        if (selection?.creator) return fixture.creators;
        if (selection?.count) return fixture.groups;
        // A synthetic ordered table; paging is driven exclusively by actual compiled LIMIT/OFFSET.
        const limitAt = query.sql.endsWith(" offset ?") ? query.params.length - 2 : query.params.length - 1;
        return fixture.rows.slice(Number(query.params[limitAt + 1] || 0), Number(query.params[limitAt + 1] || 0) + Number(query.params[limitAt]));
      }).then(resolve, reject);
      return chain;
    }) as any;
    return builder;
  });
  fixture.transaction.mockImplementation(async (callback: any) => callback({ select: fixture.select }));
});
const debtQueries = () => fixture.queries.filter(query => query.sql.includes(" from `debts`"));

describe("debt paged input and literal/phone normalization", () => {
  it("defaults to a bounded 50-row newest-first register with no tenant input", () => {
    expect(parse()).toMatchObject({ page: 1, pageSize: 50, search: "", direction: "all", currency: "all", sortField: "createdAt", sortDirection: "desc" });
  });
  it.each([
    { storeId: "synthetic-store-b" }, { page: 0 }, { page: 1.5 }, { pageSize: 0 }, { pageSize: 101 },
    { sortField: "userId; drop table debts" }, { status: "cancelled" }, { direction: "invalid" }, { currency: "EUR" },
    { document: "unknown" }, { aging: "-1" }, { search: "x".repeat(201) }, { today: "2000-01-01" },
    { dateFrom: "2026-02-30" }, { dateTo: "2026-13-01" }, { dateFrom: "2026-12-19", dateTo: DAY },
  ])("rejects invalid or injected input %j", value => {
    expect(() => parse(value)).toThrow();
  });
  it.each(["٠٧٧٠ ١٢٣-٤٥٦٧", "۰۷۷۰ ۱۲۳-۴۵۶۷", "+(0770)123.4567", "\u200f٠٧٧٠١٢٣٤٥٦٧\u200e"])("normalizes %s to the same phone fragment", value => {
    expect(normalizeDebtSearchPhone(value)).toBe("07701234567");
  });
  it("escapes SQL LIKE wildcards literally rather than turning them into broad matches", () => {
    expect(debtSearchLikePattern("A%_!\\B")).toBe("%a!%!_!!\\b%");
    const query = compile({ search: "A%_!" });
    expect(query.sql.match(/escape '!'/g)).toHaveLength(4);
    expect(query.params.filter(value => value === "%a!%!_!!%")).toHaveLength(4);
    expect(query.sql).not.toContain("A%_!");
  });
  it("normalizes both stored and incoming Arabic/Persian phones and keeps name/description/id search", () => {
    const query = compile({ search: "٠٧٧٠ ١٢٣-٤٥٦٧" });
    for (const column of ["id", "customer_name", "description", "customer_phone"]) expect(query.sql).toContain(`lower(\`debts\`.\`${column}\`) like ?`);
    expect(query.sql).toContain("replace(replace(");
    expect(query.params).toContain("%07701234567%");
    expect(query.params).toContain("٠"); expect(query.params).toContain("۰");
    expect(query.params).toContain("synthetic-store-a");
  });
  it("does not reinterpret a mixed alphanumeric query as just a phone", () => {
    expect(compile({ search: "client 123" }).sql).not.toContain("replace(");
  });
});

describe("full-scope server SQL filters", () => {
  it("always constrains the authoritative tenant and applies every scalar filter before paging", () => {
    const query = compile({ direction: "payable", status: "overdue", currency: "USD", creator: "synthetic-old-owner" });
    expect(query.sql).toContain("`debts`.`store_id` = ?");
    expect(query.sql).toContain("case when `debts`.`direction` = 'payable' then 'payable' else 'receivable' end = ?");
    expect(query.sql).toContain("`debts`.`status` = ?");
    expect(query.sql).toContain("`debts`.`currency` = ?"); expect(query.sql).toContain("`debts`.`user_id` = ?");
    expect(query.params).toEqual(["synthetic-store-a", "payable", "overdue", "USD", "synthetic-old-owner"]);
    expect(query.sql).not.toMatch(/limit|join/);
  });
  it("uses inclusive Baghdad creation dates with an exclusive next midnight, not UTC calendar dates", () => {
    const query = compile({ dateFrom: DAY, dateTo: DAY });
    expect(query.sql).toContain("`debts`.`created_at` >= ?"); expect(query.sql).toContain("`debts`.`created_at` < ?");
    expect(query.params).toEqual(["synthetic-store-a", "2026-12-17 21:00:00.000", "2026-12-18 21:00:00.000"]);
  });
  it("treats due dates as validated calendar strings and includes both date endpoints", () => {
    const query = compile({ dateBasis: "due", dateFrom: DAY, dateTo: DAY });
    expect(query.sql).toContain("regexp '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'");
    expect(query.sql).toContain("last_day(concat("); expect(query.sql).toContain("else null end else null end >= ?");
    expect(query.sql).toContain("else null end else null end <= ?");
    expect(query.params).toEqual(["synthetic-store-a", DAY, DAY]);
    expect(query.sql).not.toContain("created_at` >=");
  });
  it.each(["no_due", "not_due", "today", "1_7", "8_30", "31_60", "61_90", "over_90", "paid"])("builds the same paid-first age bucket predicate for %s", aging => {
    const query = compile({ aging });
    expect(query.sql).toContain("when `debts`.`status` = 'paid' then 'paid'");
    for (const limit of [7, 30, 60, 90]) expect(query.sql).toContain(`<= ${limit} then`);
    expect(query.sql).toContain("then 'no_due'"); expect(query.sql).toContain("then 'not_due'");
    expect(query.params.at(-1)).toBe(aging); expect(query.params).toContain(DAY);
  });
  it.each(["sale", "repair", "purchase", "none"])("uses correlated EXISTS for %s without duplicate account rows", document => {
    const query = compile({ document });
    expect(query.sql).toContain("`debts`.`store_id` = ?"); expect(query.sql).not.toMatch(/ join /);
    if (document !== "purchase") expect(query.sql).toContain("`debt_transactions`.`debt_id` = `debts`.`id`");
    if (document === "sale" || document === "none") expect(query.sql).toContain("`debt_transactions`.`sale_id` <> ''");
    if (document === "repair" || document === "none") expect(query.sql).toContain("`debt_transactions`.`external_maintenance_id` <> ''");
    if (document === "purchase" || document === "none") {
      expect(query.sql).toContain("`customer_purchases`.`debt_id` = `debts`.`id`");
      expect(query.sql).toContain("`customer_purchases`.`store_id` = ?");
      expect(query.params).toEqual(["synthetic-store-a", "synthetic-store-a"]);
    }
    if (document === "none") expect(query.sql.match(/not exists/g)).toHaveLength(3);
  });
});

describe("server paging and whole-filtered balances", () => {
  it("reaches records older than the latest 500 and returns full count/totals, not page totals", async () => {
    fixture.rows = Array.from({ length: 651 }, (_, index) => row(`synthetic-${String(651 - index).padStart(4, "0")}`));
    fixture.groups = [group({ count: 651, remaining: "32550.00", paid: "16275.00" })];
    const result = await readDebtSearchPage({ select: fixture.select } as any, parse({ page: 11 }), owner.user.storeId, DAY);
    expect(result.rows).toHaveLength(50); expect(result.rows[0].id).toBe("synthetic-0151");
    expect(result.totalCount).toBe(651); expect(result.pageCount).toBe(14); expect(result.page).toBe(11);
    expect(result.summary.receivable.iqd).toBe(32550); expect(result.agingReport.total.receivable.paidIQD).toBe(16275);
    expect(result.agingReport.total.count).toBe(651);
    const [aggregate, page] = debtQueries();
    expect(aggregate.sql).toContain("coalesce(sum(`remaining_amount`), 0)");
    expect(aggregate.sql).not.toMatch(/limit|offset| join /);
    expect(page.sql).toContain("order by `debts`.`created_at` desc, `debts`.`id` desc limit ? offset ?");
    expect(page.params.slice(-2)).toEqual([50, 500]);
  });
  it("shares precisely the same filtered predicate for aggregates and page, never latest-N then filter", async () => {
    await readDebtSearchPage({ select: fixture.select } as any, parse({ search: "SYNTHETIC", direction: "payable", currency: "USD", status: "active", document: "sale" }), owner.user.storeId, DAY);
    const [aggregate, page] = debtQueries();
    expect(aggregate.sql.split(" where ")[1].split(" group by ")[0]).toBe(page.sql.split(" where ")[1].split(" order by ")[0]);
    // SELECT/GROUP BY carry independent aging-day placeholders; isolate WHERE bindings.
    const whereStart = aggregate.params.indexOf(owner.user.storeId);
    const pageWhereParams = page.params.slice(0, -1);
    expect(aggregate.params.slice(whereStart, whereStart + pageWhereParams.length)).toEqual(pageWhereParams);
  });
  it.each(["createdAt", "customerName", "totalAmount", "remainingAmount"] as const)("has a unique id tiebreaker for %s in both directions", async sortField => {
    const names = { createdAt: "created_at", customerName: "customer_name", totalAmount: "total_amount", remainingAmount: "remaining_amount" };
    for (const sortDirection of ["asc", "desc"] as const) {
      fixture.queries.length = 0;
      await readDebtSearchPage({ select: fixture.select } as any, parse({ sortField, sortDirection }), owner.user.storeId, DAY);
      expect(debtQueries()[1].sql).toContain(`order by \`debts\`.\`${names[sortField]}\` ${sortDirection}, \`debts\`.\`id\` ${sortDirection}`);
    }
  });
  it("clamps a stale/deleted final page and handles a successful empty search without querying a page", async () => {
    const clamped = await readDebtSearchPage({ select: fixture.select } as any, parse({ page: 999 }), owner.user.storeId, DAY);
    expect(clamped.page).toBe(1); expect(clamped.rows).toHaveLength(1);
    fixture.groups = []; fixture.queries.length = 0;
    const empty = await readDebtSearchPage({ select: fixture.select } as any, parse({ page: 999 }), owner.user.storeId, DAY);
    expect(empty).toMatchObject({ totalCount: 0, page: 1, pageCount: 1, rows: [], summary: { count: 0 } });
    expect(debtQueries()).toHaveLength(1);
  });
  it.each(["aggregate", "page"])("propagates a synthetic %s read failure instead of confirming empty results or partial balances", async phase => {
    const original = fixture.select.getMockImplementation()!;
    fixture.select.mockImplementation((selection?: any) => {
      if (Boolean(selection?.count) === (phase === "aggregate")) throw new Error(`Synthetic ${phase} failure`);
      return original(selection);
    });
    await expect(debtRouter.createCaller(owner).searchPage({})).rejects.toThrow(`Synthetic ${phase} failure`);
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
  });
  it("separates directions and currencies, skips unsupported money without losing its record count", () => {
    const report = summarizeDebtSearchGroups([
      group({ remaining: "0.10", paid: "0.20" }), group({ aging: "today", remaining: "0.20", paid: "0.10" }),
      group({ direction: "payable", currency: "USD", aging: "1_7", remaining: "12.35", paid: "1.15", count: "2" }),
      group({ currency: "USD", remaining: "3.05", paid: "0.95" }), group({ currency: "EUR", count: 3, remaining: "99999" }),
    ]);
    expect(report.total).toEqual({ count: 8, receivable: { remainingIQD: 0.3, remainingUSD: 3.05, paidIQD: 0.3, paidUSD: 0.95 }, payable: { remainingIQD: 0, remainingUSD: 12.35, paidIQD: 0, paidUSD: 1.15 } });
    expect(report.unsupportedCurrencies).toBe(3); expect(report.buckets["1_7"].count).toBe(2);
  });
});

describe("protected debt screen read contract", () => {
  it.each([false, true])("uses one TiDB-compatible snapshot, SELECT only, page failure=%s", async failPage => {
    // Use the installed Drizzle dialect and session, not just a transaction-options mock.
    const wire: string[] = [];
    const client = { query: async ({ sql }: { sql: string }, params: unknown[]) => {
      wire.push(sql);
      if (/^start transaction read only/i.test(sql)) throw new Error("Unsupported READ ONLY modifier");
      if (["set transaction isolation level repeatable read", "begin", "commit", "rollback"].includes(sql)) return [[], []];
      if (!/^select .*from `debts`/is.test(sql) || !params.includes(owner.user.storeId)) throw new Error("Unexpected SQL");
      if (sql.includes("group by")) return [[["receivable", "IQD", "no_due", 1, "50.00", "25.00"]], []];
      if (failPage) throw new Error("Synthetic page read failed");
      return [[["synthetic-a", owner.user.storeId, "synthetic-owner", "SYNTHETIC"]], []];
    } };
    const release = vi.fn();
    const getConnection = vi.fn(async () => ({ ...client, release }));
    const driver = drizzle({ getConnection } as any);
    fixture.transaction.mockImplementationOnce(driver.transaction.bind(driver));
    const result = debtRouter.createCaller(owner).searchPage({});
    if (failPage) await expect(result).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    else await expect(result).resolves.toMatchObject({ totalCount: 1, rows: [{ id: "synthetic-a" }], summary: { receivable: { iqd: 50, usd: 0 } } });
    expect(wire).toEqual([
      "set transaction isolation level repeatable read", "begin",
      expect.stringMatching(/^select .*group by /is), expect.stringMatching(/^select .*order by .*limit \?$/is),
      failPage ? "rollback" : "commit",
    ]);
    expect(fixture.transaction).toHaveBeenCalledTimes(1);
    expect(getConnection).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(fixture.select).not.toHaveBeenCalled();
  });

  it("allows debt-view-only employees with no manage/accounting/sales authority", async () => {
    const result = await debtRouter.createCaller(employee).searchPage({ search: "SYNTHETIC" });
    expect(result.totalCount).toBe(1); expect(result.rows).toHaveLength(1);
    expect(fixture.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read" });
    expect(debtQueries()).toHaveLength(2);
    expect(debtQueries().every(query => /^select /i.test(query.sql))).toBe(true);
    expect(fixture.insert).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
    for (const query of debtQueries()) expect(query.params).toContain("synthetic-store-a");
  });
  it("denies missing read authority and anonymous callers before reading debt balances", async () => {
    fixture.permissions.debtsView = false;
    await expect(debtRouter.createCaller(employee).searchPage({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(debtRouter.createCaller({ ...owner, user: null }).searchPage({})).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(debtQueries()).toHaveLength(0); expect(fixture.transaction).not.toHaveBeenCalled();
  });
  it.each([{ creator: "synthetic-owner" }, { document: "sale" }, { document: "none" }])("preserves owner-only detail filters for %j", async input => {
    await expect(debtRouter.createCaller(employee).searchPage(input as any)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(debtQueries()).toHaveLength(0); expect(fixture.transaction).not.toHaveBeenCalled();
    await expect(debtRouter.createCaller(owner).searchPage(input as any)).resolves.toMatchObject({ totalCount: 1 });
  });
  it("rejects an injected tenant even for an owner before any debt SQL", async () => {
    await expect(debtRouter.createCaller(owner).searchPage({ storeId: "synthetic-store-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(debtQueries()).toHaveLength(0);
  });
  it("loads all distinct creators with a tenant-safe name join, never a 500-account cutoff", async () => {
    fixture.creators = [{ creator: "synthetic-historical", name: null }, { creator: "synthetic-owner", name: "Synthetic" }];
    await expect(debtRouter.createCaller(owner).searchCreators()).resolves.toEqual(fixture.creators);
    const [query] = debtQueries();
    expect(query.sql).toContain("`users`.`store_id` = ?"); expect(query.sql).toContain("`debts`.`store_id` = ?");
    expect(query.sql).toContain("group by `debts`.`user_id`, `users`.`name`"); expect(query.sql).not.toContain("limit");
    expect(query.params).toEqual(["synthetic-store-a", "synthetic-store-a"]);
    fixture.queries.length = 0;
    await expect(debtRouter.createCaller(employee).searchCreators()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(debtQueries()).toHaveLength(0);
  });
  it("keeps the legacy list unchanged, including its old bounded newest-first contract", async () => {
    await debtRouter.createCaller(owner).list();
    const [query] = debtQueries();
    expect(query.sql).toContain("order by `debts`.`created_at` desc, `debts`.`id` desc limit ?");
    expect(query.params).toEqual(["synthetic-store-a", 500]); expect(fixture.transaction).not.toHaveBeenCalled();
  });
});

describe("screen pagination state and wiring", () => {
  it("resets to page one immediately whenever search, filters, order or business day change", () => {
    const filters: DebtPagedSearchInput = parse();
    const oldKey = JSON.stringify([filters, DAY]);
    expect(debtSearchPageForKey({ key: oldKey, page: 11 }, oldKey)).toBe(11);
    for (const change of [{ search: "new" }, { direction: "payable" }, { status: "paid" }, { currency: "USD" }, { dateBasis: "due" }, { dateFrom: DAY }, { dateTo: DAY }, { creator: "old" }, { document: "sale" }, { aging: "today" }, { sortField: "customerName" }, { sortDirection: "asc" }]) {
      expect(debtSearchPageForKey({ key: oldKey, page: 11 }, JSON.stringify([{ ...filters, ...change }, DAY]))).toBe(1);
    }
    expect(debtSearchPageForKey({ key: oldKey, page: 11 }, JSON.stringify([filters, "2026-12-19"]))).toBe(1);
  });
  it("uses backend totals/aging and paged rows, never filters or counts only the visible slice", () => {
    const page = readFileSync(new URL("../client/src/pages/Debts.tsx", import.meta.url), "utf8");
    expect(page).toContain("trpc.debts.searchPage.useQuery("); expect(page).toContain("trpc.debts.searchCreators.useQuery");
    expect(page).toContain("const legacySuggestions = trpc.debts.list.useQuery");
    expect(page).toContain("showAddDialog && !editingDebt && !profileRequired && !profileAvailable && !workflowUnready && !secondaryAccountMode && !selectedProfile && canReadDebts && canEdit");
    expect(page).not.toContain("matchesDebtAgingFilters");
    expect(page).not.toContain("debts.filter((d:"); expect(page).not.toContain("byAccount");
    expect(page).toContain("const filteredSummary = debtPage?.summary"); expect(page).toContain("report={debtPage.agingReport}");
    expect(page).toContain("debtPage.totalCount"); expect(page).toContain('data-testid="debts-pagination"');
    expect(page).not.toContain("Filters and aging cover only the latest 500");
  });
});
