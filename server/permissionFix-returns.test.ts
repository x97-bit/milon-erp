import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  transaction: vi.fn(),
  writes: vi.fn(),
  selectedFields: [] as unknown[],
  whereCalls: [] as unknown[],
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn((condition: unknown) => {
    mocks.whereCalls.push(condition);
    return chain;
  });
  chain.orderBy = vi.fn(() => chain);
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    transaction: mocks.transaction,
    insert: mocks.writes,
    update: mocks.writes,
    delete: mocks.writes,
  },
  queryCache: { get: vi.fn(async () => ({ status: "active" })), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    sales: { id: "sales.id", storeId: "sales.storeId", customerName: "sales.customerName", invoiceNumber: "sales.invoiceNumber" },
    returns: { id: "returns.id", storeId: "returns.storeId", saleId: "returns.saleId", saleItemId: "returns.saleItemId", status: "returns.status", createdAt: "returns.createdAt" },
    exchanges: { id: "exchanges.id", storeId: "exchanges.storeId", saleId: "exchanges.saleId", createdAt: "exchanges.createdAt" },
    saleItems: { id: "saleItems.id", storeId: "saleItems.storeId", saleId: "saleItems.saleId", status: "saleItems.status" },
    inventory: { id: "inventory.id", storeId: "inventory.storeId", status: "inventory.status" },
    supplierPurchases: { id: "supplierPurchases.id", storeId: "supplierPurchases.storeId" },
    inventoryMovements: { id: "inventoryMovements.id", storeId: "inventoryMovements.storeId" },
    debts: { id: "debts.id", storeId: "debts.storeId" },
    debtTransactions: { id: "debtTransactions.id", storeId: "debtTransactions.storeId" },
    installments: { id: "installments.id", storeId: "installments.storeId" },
    installmentTransactions: { id: "installmentTransactions.id", storeId: "installmentTransactions.storeId" },
    deliveryCompanies: { id: "deliveryCompanies.id", storeId: "deliveryCompanies.storeId" },
    deliveryTransactions: { id: "deliveryTransactions.id", storeId: "deliveryTransactions.storeId" },
    warranties: { id: "warranties.id", storeId: "warranties.storeId", saleId: "warranties.saleId", saleItemId: "warranties.saleItemId", status: "warranties.status" },
    loyaltyCustomers: { id: "loyaltyCustomers.id", storeId: "loyaltyCustomers.storeId", phone: "loyaltyCustomers.phone" },
    pointsTransactions: { id: "pointsTransactions.id", storeId: "pointsTransactions.storeId", invoiceId: "pointsTransactions.invoiceId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((column, value) => ({ type: "eq", column, value })),
  and: vi.fn((...conditions) => ({ type: "and", conditions })),
  inArray: vi.fn((column, values) => ({ type: "inArray", column, values })),
  desc: vi.fn((column) => ({ type: "desc", column })),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));

vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await vi.importActual<typeof import("./trpc")>("./trpc");
  const { TRPCError } = await import("@trpc/server");
  const requireAll = (...required: string[]) => middleware(async ({ ctx, next }) => {
    const permissions = (ctx.user as any)?.permissions || {};
    if ((ctx.user as any)?.role === "store_admin" || required.every((permission) => permissions[permission])) return next();
    throw new TRPCError({ code: "FORBIDDEN" });
  });
  const requireAny = (...required: string[]) => middleware(async ({ ctx, next }) => {
    const permissions = (ctx.user as any)?.permissions || {};
    if ((ctx.user as any)?.role === "store_admin" || required.some((permission) => permissions[permission])) return next();
    throw new TRPCError({ code: "FORBIDDEN" });
  });
  return { requirePermission: requireAll, requireAnyPermission: requireAny };
});

vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn() }));

const { returnsRouter, exchangesRouter } = await import("./returnsRouter");

const contextFor = (storeId: string, permissions: Record<string, boolean>) => ({
  req: {} as any,
  res: {} as any,
  user: { userId: `employee-${storeId}`, storeId, role: "user" as const, permissions },
});

describe("permission fix: returns viewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.selectedFields.length = 0;
    mocks.whereCalls.length = 0;
    mocks.select.mockImplementation((fields?: unknown) => {
      if (fields) mocks.selectedFields.push(fields);
      return selectChain();
    });
    mocks.transaction.mockImplementation(async (callback: any) => callback({}));
  });

  it("lets a returns-only viewer read exchange history without salesView", async () => {
    mocks.queue.push([{ id: "exchange-a", storeId: "store-a", saleId: "sale-a" }]);

    await expect(exchangesRouter.createCaller(contextFor("store-a", { returnsView: true })).list())
      .resolves.toEqual([{ id: "exchange-a", storeId: "store-a", saleId: "sale-a" }]);
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });

  it("keeps exchange history available to an existing sales viewer", async () => {
    mocks.queue.push([{ id: "exchange-a", storeId: "store-a", saleId: "sale-a" }]);

    await expect(exchangesRouter.createCaller(contextFor("store-a", { salesView: true })).list())
      .resolves.toHaveLength(1);
  });

  it("denies a caller without either exchange-history viewer permission before any database read", async () => {
    await expect(exchangesRouter.createCaller(contextFor("store-a", {})).list())
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("loads only requested local sale labels for a returns viewer", async () => {
    mocks.queue.push([{ id: "sale-a", customerName: "عميل محلي", invoiceNumber: "SN-1" }]);

    await expect(returnsRouter.createCaller(contextFor("store-a", { returnsView: true })).saleSummaries({
      saleIds: ["sale-a", "foreign-sale", "sale-a"],
    })).resolves.toEqual([{ id: "sale-a", customerName: "عميل محلي", invoiceNumber: "SN-1" }]);

    expect(mocks.selectedFields).toEqual([{
      id: "sales.id",
      customerName: "sales.customerName",
      invoiceNumber: "sales.invoiceNumber",
    }]);
    expect(mocks.whereCalls).toEqual([{
      type: "and",
      conditions: [
        { type: "eq", column: "sales.storeId", value: "store-a" },
        { type: "inArray", column: "sales.id", values: ["sale-a", "foreign-sale"] },
      ],
    }]);
  });

  it("keeps status and delete callbacks server-guarded for a returns viewer", async () => {
    const caller = returnsRouter.createCaller(contextFor("store-a", { returnsView: true }));

    await expect(caller.updateStatus({ id: "return-a", status: "cancelled" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.delete("return-a")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("keeps the page callbacks and management controls bound to returnsManage", async () => {
    const page = await import("node:fs/promises").then(({ readFile }) => readFile(new URL("../client/src/pages/Returns.tsx", import.meta.url), "utf8"));

    expect(page).toContain('const canManageReturns = canManage("returns");');
    expect(page).toContain("if (!canManageReturns) return;");
    expect(page).toContain("{canManageReturns && status !== \"completed\" && status !== \"reversed\" && (");
    expect(page).toContain("{canManageReturns && status !== \"completed\" && status !== \"reversed\" ? <AlertDialog>");
    expect(page).toContain("const canReverseReturns = canManageReturns && permissions.accountingManage;");
    expect(page).toContain('if (!canManageReturns || newStatus === "reversed") return;');
    expect(page).not.toContain("trpc.sales.list.useQuery()");
  });
});
