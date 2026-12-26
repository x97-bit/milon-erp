import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const state = vi.hoisted(() => ({ results: [] as any[][], calls: [] as any[], select: vi.fn() }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => true, customerDirectoryWritesEnabled: () => true, customerDirectoryDegraded: () => false }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./db", async () => ({
  db: { select: state.select },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn(), logAuditEvent: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), assertSalesTillOpen: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./partialSaleSettlement", () => ({ decreasePartialSaleCharge: vi.fn(), loadPartialSaleSummaries: vi.fn(async () => new Map()), runPartialSaleTransaction: vi.fn() }));
const { salesRouter } = await import("./salesRouter");
const dialect = new MySqlDialect();
const context = (user: any = { userId: "synthetic-owner-1218", role: "admin", storeId: "tenant-a", name: "Owner" }) => ({ req: {} as any, res: {} as any, user });
const sale = { id: "invoice", storeId: "tenant-a", status: "posted", invoiceNumber: "SN-TEST", customerName: "Customer", sellerName: "Seller", saleType: "cash", totalPriceDinar: 1000, totalPriceUSD: "0" };
beforeEach(() => {
  state.results = []; state.calls = []; vi.clearAllMocks();
  state.select.mockImplementation((fields: any) => {
    const call: any = { fields }; state.calls.push(call);
    const chain: any = {
      from: (table: any) => { call.table = table; return chain; },
      where: (where: any) => { call.where = where; return chain; },
      orderBy: (...order: any[]) => { call.order = order; return chain; },
      limit: (limit: number) => { call.limit = limit; return chain; },
      offset: (offset: number) => { call.offset = offset; return chain; },
      then: (resolve: any, reject: any) => Promise.resolve(state.results.shift() ?? []).then(resolve, reject),
    };
    return chain;
  });
});
describe("sales.list register 1218 actual caller with mocked reads only", () => {
  it("keeps its permission/auth boundary and performs no reads for unauthenticated callers", async () => {
    await expect(salesRouter.createCaller(context(null)).list({ search: "needle", includeSummary: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.select).not.toHaveBeenCalled();
  });
  it("denies salesView=false before allowing a filtered register read", async () => {
    state.results = [[{ salesView: false }]];
    await expect(salesRouter.createCaller(context({ userId: "synthetic-denied-1218", role: "user", storeId: "tenant-a", name: "Employee" })).list({ search: "needle" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.calls).toHaveLength(1); // permission lookup only, no sales read
  });
  it("returns page rows, complete invoice items, and matching metadata using a shared predicate", async () => {
    state.results = [[{ count: 101, totalDinar: "505000", totalUSD: "0", uniqueCustomers: 8, guestInvoiceCount: 13, unprofiledInvoiceCount: 30, uniqueSellers: 3, totalDevicesSold: 202 }], [sale], [{ id: "first", saleId: "invoice", name: "Other line", quantity: 1, purchaseCostDinar: 100 }, { id: "second", saleId: "invoice", name: "Needle", quantity: 2, purchaseCostDinar: 200 }], [], []];
    const result = await salesRouter.createCaller(context()).list({ search: "needle", saleType: "cash", page: 3, limit: 50, sortBy: "saleDate", sortDirection: "asc", includeSummary: true });
    expect(result.pagination).toEqual({ page: 3, limit: 50, total: 101, totalPages: 3, hasNext: false, hasPrev: true });
    expect(result.summary).toMatchObject({ totalSales: 101, totalDinar: 505000, totalDevicesSold: 202, amountBasis: "recorded_invoice_value", customerIdentityBasis: "linked_customer_profile_id", uniqueCustomers: 8, guestInvoiceCount: 13, unlinkedInvoiceCount: 17 });
    expect(result.items).toHaveLength(1); expect(result.items[0]).toMatchObject({ id: "invoice", totalCost: 500, profit: 500 });
    expect(result.items[0].items.map(item => item.id)).toEqual(["first", "second"]);
    expect(state.calls[0].where).toBe(state.calls[1].where);
    expect(state.calls[1].offset).toBe(100);
    expect(state.calls[1].order.map((order: any) => dialect.sqlToQuery(order).sql)).toEqual(["`sales`.`saleDate` asc", "`sales`.`id` asc"]);
    const where = dialect.sqlToQuery(state.calls[0].where);
    expect(where.params.slice(0, 3)).toEqual(["tenant-a", "posted", "cash"]); expect(where.params).toContain("needle");
    for (const call of state.calls.slice(2)) expect(dialect.sqlToQuery(call.where).params).toContain("tenant-a");
  });
  it("preserves exact legacy empty response/defaults, and adds explicit zero metadata only when requested", async () => {
    state.results = [[{ count: 0 }]];
    expect(await salesRouter.createCaller(context()).list()).toEqual({ items: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0, hasNext: false, hasPrev: false } });
    state.results = [[{ count: 0, totalDinar: 0, totalUSD: 0, uniqueCustomers: 0, uniqueSellers: 0, totalDevicesSold: 0 }]];
    const result = await salesRouter.createCaller(context()).list({ search: "missing", page: 9, includeSummary: true });
    expect(result.pagination.page).toBe(1); expect(result.summary).toMatchObject({ totalSales: 0, totalDinar: 0, totalDevicesSold: 0, uniqueCustomers: 0, guestInvoiceCount: 0, unlinkedInvoiceCount: 0 });
  });
  it("validates dates and the sort allowlist at the actual procedure boundary", async () => {
    for (const input of [{ dateFrom: "2026-02-30" }, { dateFrom: "2026-12-19", dateTo: "2026-12-18" }, { sortBy: "DROP TABLE sales" }]) {
      await expect(salesRouter.createCaller(context()).list(input as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(state.select).not.toHaveBeenCalled();
  });
});
