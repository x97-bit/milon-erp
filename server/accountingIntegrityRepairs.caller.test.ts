import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

type Condition = {
  kind: string;
  column?: string;
  value?: unknown;
  values?: unknown[];
  clauses?: Condition[];
};

const mocks = vi.hoisted(() => {
  const whereCalls: Array<{ from: string; condition: Condition }> = [];
  const update = vi.fn();
  const remove = vi.fn();
  const execute = vi.fn(async (_query: unknown): Promise<[Array<Record<string, unknown>>, unknown[]]> => [[], []]);
  const select = vi.fn(() => {
    let from = "";
    const chain: any = {};
    chain.from = vi.fn((table: any) => {
      from = table?.status === "externalMaintenance.status"
        ? "externalMaintenance"
        : table?.status === "sales.status"
          ? "sales"
          : table?.model === "saleItems.model"
            ? "saleItems"
            : "other";
      return chain;
    });
    chain.innerJoin = vi.fn(() => chain);
    chain.leftJoin = vi.fn(() => chain);
    chain.where = vi.fn((condition: Condition) => { whereCalls.push({ from, condition }); return chain; });
    chain.groupBy = vi.fn(() => chain);
    chain.orderBy = vi.fn(() => chain);
    chain.limit = vi.fn(() => Promise.resolve([{}]));
    chain.offset = vi.fn(() => Promise.resolve([{}]));
    chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve([{}]).then(resolve, reject);
    return chain;
  });
  return { whereCalls, select, update, remove, execute };
});

vi.mock("./db", () => ({
  db: { select: mocks.select, update: mocks.update, delete: mocks.remove, execute: mocks.execute },
  schema: { stores: { id: "stores.id", name: "stores.name" } },
  queryCache: { get: vi.fn(), set: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("../drizzle/schema", () => ({
  expenses: { id: "expenses.id", storeId: "expenses.storeId", category: "expenses.category", amountDinar: "expenses.amountDinar", expenseDate: "expenses.expenseDate", createdAt: "expenses.createdAt" },
  sales: { id: "sales.id", storeId: "sales.storeId", status: "sales.status", saleDate: "sales.saleDate", totalPriceDinar: "sales.totalPriceDinar", totalPriceUSD: "sales.totalPriceUSD" },
  saleItems: { id: "saleItems.id", saleId: "saleItems.saleId", storeId: "saleItems.storeId", productType: "saleItems.productType", model: "saleItems.model", quantity: "saleItems.quantity", returnedQuantity: "saleItems.returnedQuantity", priceDinar: "saleItems.priceDinar", purchaseCostDinar: "saleItems.purchaseCostDinar", color: "saleItems.color", imei: "saleItems.imei" },
  inventory: {}, accessoriesSales: { id: "accessoriesSales.id", saleId: "accessoriesSales.saleId", storeId: "accessoriesSales.storeId", saleDate: "accessoriesSales.saleDate", totalPrice: "accessoriesSales.totalPrice", quantity: "accessoriesSales.quantity", inventoryItemId: "accessoriesSales.inventoryItemId" },
  accessoriesInventory: { storeId: "accessoriesInventory.storeId", purchasePriceDinar: "accessoriesInventory.purchasePriceDinar", id: "accessoriesInventory.id" },
  externalMaintenance: { storeId: "externalMaintenance.storeId", status: "externalMaintenance.status", completedDate: "externalMaintenance.completedDate", chargeAmount: "externalMaintenance.chargeAmount", partsCost: "externalMaintenance.partsCost", laborCost: "externalMaintenance.laborCost" },
  dailyFinancialSummary: {}, settings: {},
  returns: { id: "returns.id", saleId: "returns.saleId", storeId: "returns.storeId", returnDate: "returns.returnDate", status: "returns.status", refundAmountDinar: "returns.refundAmountDinar", refundAmountUSD: "returns.refundAmountUSD", quantity: "returns.quantity", saleItemId: "returns.saleItemId" },
  supplierPayments: {}, supplierPurchases: {}, debtPayments: {}, installmentPayments: {}, deliveryTransactions: {}, debts: {}, installments: {},
  exchanges: { originalItemId: "exchanges.originalItemId", storeId: "exchanges.storeId", status: "exchanges.status" },
  hrPayroll: { storeId: "hrPayroll.storeId", status: "hrPayroll.status", paidAt: "hrPayroll.paidAt", netSalary: "hrPayroll.netSalary", currency: "hrPayroll.currency" },
  warrantyClaims: { storeId: "warrantyClaims.storeId", status: "warrantyClaims.status", resolution: "warrantyClaims.resolution", resolvedDate: "warrantyClaims.resolvedDate", refundAmount: "warrantyClaims.refundAmount", costDinar: "warrantyClaims.costDinar" },
}));
vi.mock("drizzle-orm", async (importOriginal) => ({
  // Keep real SQL construction (including raw/join) so raw financial queries
  // can be compiled and inspected instead of disappearing into empty objects.
  sql: (await importOriginal<typeof import("drizzle-orm")>()).sql,
  eq: vi.fn((column: string, value: unknown): Condition => ({ kind: "eq", column, value })),
  inArray: vi.fn((column: string, values: unknown[]): Condition => ({ kind: "inArray", column, values })),
  and: vi.fn((...clauses: Condition[]): Condition => ({ kind: "and", clauses })),
  gte: vi.fn((column: string, value: unknown): Condition => ({ kind: "gte", column, value })),
  lte: vi.fn((column: string, value: unknown): Condition => ({ kind: "lte", column, value })),
  lt: vi.fn((column: string, value: unknown): Condition => ({ kind: "lt", column, value })),
  desc: vi.fn(), between: vi.fn(), sum: vi.fn(), count: vi.fn(),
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

function containsCondition(condition: Condition, predicate: (part: Condition) => boolean): boolean {
  if (predicate(condition)) return true;
  return condition.clauses?.some((part) => containsCondition(part, predicate)) ?? false;
}

function expectRecognizedMaintenanceOnly(whereCall: { from: string; condition: Condition }) {
  expect(whereCall.from).toBe("externalMaintenance");
  expect(containsCondition(whereCall.condition, (part) => (
    part.kind === "inArray"
    && part.column === "externalMaintenance.status"
    && JSON.stringify(part.values) === JSON.stringify(["completed", "delivered"])
  ))).toBe(true);
  expect(JSON.stringify(whereCall.condition)).not.toContain("cancelled");
}

function expectPostedSalesOnly(whereCall: { from: string; condition: Condition }, expectedFrom = "sales") {
  expect(whereCall.from).toBe(expectedFrom);
  expect(containsCondition(whereCall.condition, (part) => (
    part.kind === "eq" && part.column === "sales.status" && part.value === "posted"
  ))).toBe(true);
  expect(JSON.stringify(whereCall.condition)).not.toContain("voided");
}

describe("accounting integrity caller contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.whereCalls.length = 0;
  });

  it("recognizes only completed or delivered maintenance in daily, period, overview, and P&L aggregates", async () => {
    const caller = accountingRouter.createCaller(context);
    await caller.reports.daily({ date: "2026-09-18" });
    await caller.reports.period({ startDate: "2026-09-01", endDate: "2026-09-18" });
    await caller.overview({ period: "month" });
    await caller.profitAndLoss({ dateFrom: "2026-09-01", dateTo: "2026-09-18" });

    const maintenanceCalls = mocks.whereCalls.filter((call) => call.from === "externalMaintenance");
    // Daily, period, overview, plus the single P&L revenue/cost aggregate.
    // Exactly one maintenance read per report; retain every status check.
    expect(maintenanceCalls).toHaveLength(4);
    maintenanceCalls.forEach(expectRecognizedMaintenanceOnly);
  });

  it("excludes voided sales from period daily-sales and top-item operational queries", async () => {
    const caller = accountingRouter.createCaller(context);
    await caller.reports.period({ startDate: "2026-09-01", endDate: "2026-09-18" });
    const periodSalesCalls = mocks.whereCalls.filter((call) => call.from === "sales");
    // The invoice/item loader and daily-sales breakdown must both stay posted-only.
    expect(periodSalesCalls).toHaveLength(2);
    periodSalesCalls.forEach(call => expectPostedSalesOnly(call));

    mocks.whereCalls.length = 0;
    mocks.execute.mockResolvedValueOnce([[{
      productName: "Phone A", productType: "phone", totalQuantitySold: "2",
      totalTransactions: "2", totalRevenueDinar: "180000", totalRevenueUSD: "0",
      totalCostDinar: "140000", totalProfitDinar: "40000", profitMarginPercent: "22.2",
    }], []]);
    const result = await caller.reports.topItems({ startDate: "2026-09-01", endDate: "2026-09-18", limit: 10 });

    // Top items now use event-dated sale/return SQL rather than a lifetime
    // returnedQuantity projection. Both event branches must stay posted-only.
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const query = new MySqlDialect().sqlToQuery(mocks.execute.mock.calls[0][0] as SQL);
    const statement = query.sql.replace(/\s+/g, " ");
    // The allocator also has an internal UNION for no-price invoice adjustments.
    const eventUnion = statement.lastIndexOf(" UNION ALL SELECT COALESCE(NULLIF(TRIM(si.model)");
    expect(eventUnion).toBeGreaterThan(0);
    const branches = [statement.slice(0, eventUnion), statement.slice(eventUnion)];
    expect(branches).toHaveLength(2);
    expect(branches[0]).toContain("WHERE s.store_id = ? AND s.status = 'posted'");
    expect(branches[0]).toContain("si.sale_id = s.id AND si.store_id = s.store_id");
    expect(branches[0]).toContain("a.allocatedRevenueDinar AS revenueDinar");
    expect(branches[0]).toContain("ORDER BY BINARY itemId");
    expect(branches[0]).toContain("s.saleDate >= ?");
    expect(branches[0]).toContain("s.saleDate <= ?");
    expect(branches[1]).toContain("WHERE r.store_id = ? AND r.status = 'completed' AND s.status = 'posted'");
    expect(branches[1]).toContain("si.id = r.saleItemId AND si.sale_id = r.saleId AND si.store_id = r.store_id");
    expect(branches[1]).toContain("s.id = r.saleId AND s.store_id = r.store_id");
    expect(branches[1]).toContain("r.returnDate >= ?");
    expect(branches[1]).toContain("r.returnDate <= ?");
    expect(statement).not.toContain("voided");
    expect(query.params).toEqual([
      "store-a", "store-a", "2026-09-01", "2026-09-18",
      "store-a", "2026-09-01", "2026-09-18", 10,
    ]);
    expect(result).toEqual({ phones: [{ model: "Phone A", count: 2, revenue: 180_000, profit: 40_000 }] });
  });

  it("rejects expense update and delete rather than desynchronizing posted cash and journal entries", async () => {
    const caller = accountingRouter.createCaller(context);
    await expect(caller.expenses.update({ id: "expense-a", amountDinar: 1_000 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("لا يمكن تعديل المصروفات") });
    await expect(caller.expenses.delete({ id: "expense-a" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("لا يمكن حذف المصروفات") });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
