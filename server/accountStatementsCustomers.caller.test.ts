import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * accounting.statements.customers — synthetic caller contract.
 * The statements directory used to be built in the browser from a capped
 * invoice fetch that the server rejected (limit 500 > max 200). It is now an
 * SQL aggregate. These tests pin the safety properties of that aggregate:
 * store scoping, posted invoices only, and IQD/USD never added together.
 */
type Condition = { kind: string; column?: string; value?: unknown; values?: unknown[]; clauses?: Condition[] };

const mocks = vi.hoisted(() => {
  const whereCalls: Array<{ from: string; condition: Condition }> = [];
  const rows: Record<string, unknown[]> = { sales: [], saleItems: [], debts: [], installments: [] };
  const select = vi.fn(() => {
    let from = "";
    const chain: any = {};
    chain.from = vi.fn((table: any) => {
      from = table?.__name ?? "other";
      return chain;
    });
    chain.innerJoin = vi.fn(() => chain);
    chain.where = vi.fn((condition: Condition) => { whereCalls.push({ from, condition }); return chain; });
    chain.groupBy = vi.fn(() => chain);
    chain.orderBy = vi.fn(() => chain);
    chain.limit = vi.fn(() => chain);
    chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(rows[from] ?? []).then(resolve, reject);
    return chain;
  });
  return { whereCalls, rows, select };
});

const table = (name: string, columns: string[]) =>
  Object.fromEntries([["__name", name], ...columns.map((column) => [column, `${name}.${column}`])]);

vi.mock("./db", () => ({
  db: { select: mocks.select, update: vi.fn(), delete: vi.fn() },
  schema: { stores: { id: "stores.id", name: "stores.name" } },
  queryCache: { get: vi.fn(), set: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("../drizzle/schema", () => ({
  expenses: {}, inventory: {}, accessoriesSales: {}, accessoriesInventory: {}, externalMaintenance: {},
  dailyFinancialSummary: {}, settings: {}, returns: {},
  supplierPayments: {}, supplierPurchases: {}, debtPayments: {}, installmentPayments: {}, deliveryTransactions: {},
  sales: table("sales", ["id", "storeId", "status", "customerName", "saleDate", "totalPriceDinar", "totalPriceUSD"]),
  saleItems: table("saleItems", ["id", "saleId", "storeId", "quantity", "returnedQuantity"]),
  debts: table("debts", ["id", "storeId", "status", "customerName", "currency", "remainingAmount"]),
  installments: table("installments", ["id", "storeId", "status", "customerName", "currency", "remainingAmount"]),
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((column: string, value: unknown): Condition => ({ kind: "eq", column, value })),
  inArray: vi.fn((column: string, values: unknown[]): Condition => ({ kind: "inArray", column, values })),
  and: vi.fn((...clauses: Condition[]): Condition => ({ kind: "and", clauses })),
  gte: vi.fn(), lte: vi.fn(), lt: vi.fn(), desc: vi.fn(), between: vi.fn(), sum: vi.fn(), count: vi.fn(),
  sql: Object.assign(vi.fn(() => ({})), { join: vi.fn(() => ({})) }),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./accountingPeriodAuthorization", () => ({ assertAccountingPeriodOwner: vi.fn() }));
vi.mock("./accountingExport", () => ({ assembleConsolidatedAccountingExport: vi.fn() }));

const { accountingRouter } = await import("./accountingRouter");
const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function contains(condition: Condition, predicate: (part: Condition) => boolean): boolean {
  if (predicate(condition)) return true;
  return condition.clauses?.some((part) => contains(part, predicate)) ?? false;
}

describe("accounting.statements.customers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.whereCalls.length = 0;
    mocks.rows.sales = [
      { name: "زبون تجريبي أ", invoices: 2, totalIQD: "1500000", totalUSD: "0", lastSaleDate: "2026-09-20" },
      { name: "زبون تجريبي ب", invoices: 1, totalIQD: "0", totalUSD: "850.5", lastSaleDate: "2026-09-25" },
    ];
    mocks.rows.saleItems = [
      { name: "زبون تجريبي أ", units: "3" },
      { name: "زبون تجريبي ب", units: "1" },
    ];
    mocks.rows.debts = [
      { name: "زبون تجريبي أ", currency: "IQD", remaining: "250000", records: 1 },
      { name: "زبون تجريبي أ", currency: "USD", remaining: "40", records: 1 },
      { name: "زبون ديون فقط", currency: "IQD", remaining: "90000", records: 1 },
    ];
    mocks.rows.installments = [
      { name: "زبون تجريبي ب", currency: "USD", remaining: "300", records: 1 },
    ];
  });

  it("scopes every aggregate to the caller's store and counts posted invoices only", async () => {
    await accountingRouter.createCaller(context).statements.customers();
    const tables = mocks.whereCalls.map((call) => call.from).sort();
    expect(tables).toEqual(["debts", "installments", "saleItems", "sales"]);
    for (const call of mocks.whereCalls) {
      expect(contains(call.condition, (part) => part.kind === "eq" && String(part.column).endsWith(".storeId") && part.value === "store-a")).toBe(true);
    }
    for (const call of mocks.whereCalls.filter((entry) => entry.from === "sales" || entry.from === "saleItems")) {
      expect(contains(call.condition, (part) => part.kind === "eq" && part.column === "sales.status" && part.value === "posted")).toBe(true);
    }
    const installmentCall = mocks.whereCalls.find((call) => call.from === "installments")!;
    expect(contains(installmentCall.condition, (part) => part.kind === "inArray" && JSON.stringify(part.values) === JSON.stringify(["active", "overdue"]))).toBe(true);
  });

  it("keeps IQD and USD balances separate and includes customers who only have debts", async () => {
    const result = await accountingRouter.createCaller(context).statements.customers();
    const byName = Object.fromEntries(result.map((row) => [row.name, row]));

    expect(byName["زبون تجريبي أ"]).toMatchObject({
      invoices: 2,
      units: 3,
      salesTotal: { IQD: 1500000, USD: 0 },
      openDebt: { IQD: 250000, USD: 40 },
      openRecords: 2,
    });
    expect(byName["زبون تجريبي ب"]).toMatchObject({
      salesTotal: { IQD: 0, USD: 850.5 },
      openInstallments: { IQD: 0, USD: 300 },
    });
    expect(byName["زبون ديون فقط"]).toMatchObject({ invoices: 0, openDebt: { IQD: 90000, USD: 0 } });
    // Most recent buyer first; customers without invoices follow.
    expect(result.map((row) => row.name)).toEqual(["زبون تجريبي ب", "زبون تجريبي أ", "زبون ديون فقط"]);
  });
});
