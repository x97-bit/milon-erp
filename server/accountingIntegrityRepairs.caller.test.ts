import { beforeEach, describe, expect, it, vi } from "vitest";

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
  return { whereCalls, select, update, remove };
});

vi.mock("./db", () => ({
  db: { select: mocks.select, update: mocks.update, delete: mocks.remove },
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
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((column: string, value: unknown): Condition => ({ kind: "eq", column, value })),
  inArray: vi.fn((column: string, values: unknown[]): Condition => ({ kind: "inArray", column, values })),
  and: vi.fn((...clauses: Condition[]): Condition => ({ kind: "and", clauses })),
  gte: vi.fn((column: string, value: unknown): Condition => ({ kind: "gte", column, value })),
  lte: vi.fn((column: string, value: unknown): Condition => ({ kind: "lte", column, value })),
  lt: vi.fn((column: string, value: unknown): Condition => ({ kind: "lt", column, value })),
  desc: vi.fn(), sql: Object.assign(vi.fn(() => ({})), { join: vi.fn(() => ({})) }), between: vi.fn(), sum: vi.fn(), count: vi.fn(),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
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
    // Daily, period, overview, plus both P&L revenue and cost aggregates.
    expect(maintenanceCalls).toHaveLength(5);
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
    await caller.reports.topItems({ startDate: "2026-09-01", endDate: "2026-09-18", limit: 10 });
    expect(mocks.whereCalls).toHaveLength(1);
    expectPostedSalesOnly(mocks.whereCalls[0], "saleItems");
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
