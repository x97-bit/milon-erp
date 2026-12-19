import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const queue: unknown[][] = [];
  const values = vi.fn(async () => ({ affectedRows: 1 }));
  const insert = vi.fn(() => ({ values }));
  const where = vi.fn(async () => ({ affectedRows: 1 }));
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  const execute = vi.fn(async () => ({ affectedRows: 1 }));
  const deleteWhere = vi.fn(async () => ({ affectedRows: 1 }));
  const remove = vi.fn(() => ({ where: deleteWhere }));
  const select = vi.fn(() => {
    const chain: any = {};
    chain.from = vi.fn(() => chain);
    chain.where = vi.fn(() => chain);
    chain.for = vi.fn(() => chain);
    // limit() resolves the queued rows; a trailing .for("update") row lock returns the same result.
    chain.limit = vi.fn(() => {
      const rows: any = Promise.resolve(queue.shift() || []);
      rows.for = vi.fn(() => rows);
      return rows;
    });
    chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(queue.shift() || []).then(resolve, reject);
    return chain;
  });
  const tx = { select, insert, update, execute, delete: remove };
  const transaction = vi.fn(async (callback: (executor: typeof tx) => unknown) => callback(tx));
  return { queue, values, insert, where, set, update, execute, deleteWhere, remove, select, tx, transaction };
});

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    execute: mocks.execute,
    transaction: mocks.transaction,
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    suppliers: { id: "supplier.id", storeId: "supplier.storeId" },
    stores: { id: "store.id", exchangeRate: "store.exchangeRate" },
    supplierPurchases: {
      id: "purchase.id", storeId: "purchase.storeId", supplierId: "purchase.supplierId",
      imei: "purchase.imei", status: "purchase.status", productType: "purchase.productType",
    },
    purchasePaymentTerms: { id: "terms.id", storeId: "terms.storeId", purchaseId: "terms.purchaseId" },
    inventory: {
      id: "inventory.id", storeId: "inventory.storeId", purchaseId: "inventory.purchaseId",
      imei: "inventory.imei", status: "inventory.status", itemStatus: "inventory.itemStatus",
    },
    maintenance: {
      id: "maintenance.id", storeId: "maintenance.storeId", purchaseId: "maintenance.purchaseId",
      activePurchaseId: "maintenance.activePurchaseId",
    },
    maintenanceParts: { id: "maintenancePart.id", maintenanceId: "maintenancePart.maintenanceId" },
    inventoryMovements: { id: "movement.id" },
    supplierPayments: {}, subscriptions: { storeId: "subscription.storeId" }, trash: {},
    cashRegisterSessions: {}, cashTransactions: {}, journalEntries: {}, financialReversals: {},
  },
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => args), and: vi.fn((...args) => args), desc: vi.fn(),
  sql: Object.assign(vi.fn(() => ({})), { join: vi.fn(() => ({})) }),
  gte: vi.fn(), lte: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn(),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({
  auditPurchaseCreate: async ({ next }: any) => next(),
  auditPurchaseDelete: async ({ next }: any) => next(),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: "employee-a" })),
}));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { supplierPurchasesRouter } = await import("./supplierRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

describe("internal maintenance purchase integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
  });

  it("creates the purchase and its maintenance row in one transaction with immutable tenant scope", async () => {
    mocks.queue.push([{ id: "supplier-a" }], [{ exchangeRate: "1480" }]);
    const caller = supplierPurchasesRouter.createCaller(context);
    const result = await caller.create({
      supplierId: "supplier-a", purchaseDate: "2026-09-07", productType: "phone",
      name: "iPhone", quantity: 1, purchaseCurrency: "IQD", priceOriginal: 500_000,
      destination: "maintenance",
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ inventoryId: null, maintenanceId: expect.any(String), destination: "maintenance" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", supplierId: "supplier-a", status: "in_maintenance",
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", purchaseId: result.id, activePurchaseId: result.id,
      status: "pending", createdByEmployeeId: "employee-a",
    }));
  });

  it("captures the store exchange rate and persists the USD purchase cost in IQD", async () => {
    mocks.queue.push([{ id: "supplier-a" }], [{ exchangeRate: "1500" }]);
    const caller = supplierPurchasesRouter.createCaller(context);
    await caller.create({
      supplierId: "supplier-a", purchaseDate: "2026-09-07", productType: "phone",
      name: "iPhone", quantity: 1, purchaseCurrency: "USD", priceOriginal: 500,
      destination: "maintenance",
    });

    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      purchaseCurrency: "USD", priceOriginal: "500", priceUSD: "500",
      priceIQD: 750_000, exchangeRateAtPurchase: "1500",
    }));
  });

  it("updates a purchase and linked inventory atomically within the same store using the original rate snapshot", async () => {
    mocks.queue.push(
      [{ id: "purchase-a", storeId: "store-a", supplierId: "supplier-a", purchaseDate: "2026-09-07", purchaseCurrency: "USD", priceOriginal: "500", quantity: 1, exchangeRateAtPurchase: "1500" }],
      [], // Legacy purchase: no payment terms, so the historical money edit remains permitted.
      [{ id: "inventory-a", storeId: "store-a", maintenanceCostDinar: 50_000 }],
    );
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.update({ id: "purchase-a", data: { priceOriginal: 550, purchaseCurrency: "USD" } })).resolves.toMatchObject({
      success: true, purchasePriceDinar: 825_000, exchangeRateAtPurchase: 1500,
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
      priceIQD: 825_000, exchangeRateAtPurchase: "1500",
    }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
      purchasePriceDinar: 825_000, totalCostDinar: 875_000,
    }));
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it("refuses a cross-store or missing purchase before creating a maintenance row", async () => {
    mocks.queue.push([], []);
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.sendToMaintenance({
      purchaseId: "purchase-other-store", maintenanceDate: "2026-09-07",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("refuses a second active maintenance row for the same purchase", async () => {
    mocks.queue.push(
      [{ id: "inventory-a", storeId: "store-a", purchaseId: "purchase-a", productType: "phone", quantity: 1, reservedQuantity: 0, status: "in_stock" }],
      [{ id: "purchase-a", storeId: "store-a", productType: "phone", quantity: 1, status: "in_stock" }],
      [{ id: "maintenance-existing" }],
    );
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.sendToMaintenance({
      purchaseId: "purchase-a", maintenanceDate: "2026-09-07",
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("records the linked inventory device when an existing purchase enters maintenance", async () => {
    mocks.queue.push(
      [{ id: "inventory-a", storeId: "store-a", purchaseId: "purchase-a", productType: "phone", quantity: 1, reservedQuantity: 0, status: "in_stock", saleId: null }],
      [{ id: "purchase-a", storeId: "store-a", productType: "phone", quantity: 1, status: "in_stock" }],
      [],
    );
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.sendToMaintenance({
      purchaseId: "purchase-a", maintenanceDate: "2026-09-07", description: "فحص الجهاز",
    })).resolves.toMatchObject({ maintenanceId: expect.any(String) });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", purchaseId: "purchase-a", inventoryId: "inventory-a",
      activePurchaseId: "purchase-a",
    }));
    expect(mocks.set).toHaveBeenCalledWith({ status: "in_maintenance", itemStatus: "in_maintenance" });
  });

  it("refuses to delete a purchase linked to maintenance history", async () => {
    mocks.queue.push(
      [{ id: "inventory-device", storeId: "store-a", purchaseId: "purchase-a" }], // Lock physical inventory first.
      [{ id: "purchase-a", storeId: "store-a", supplierId: "supplier-a", purchaseCurrency: "IQD", priceOriginal: "500000", quantity: 1 }],
      [], // Legacy purchase: reach the maintenance-history guard, not a payment guard.
      [{ id: "maintenance-a", storeId: "store-a", purchaseId: "purchase-a", status: "in_progress" }],
      [{ id: "used-part-a", maintenanceId: "maintenance-a", inventoryId: "part-a", quantity: 1 }],
      [{ id: "movement-a", referenceId: "maintenance-a", inventoryItemId: "inventory-device" }],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", quantity: 2, productType: "spare_part", imei: null }],
    );
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.delete("purchase-a")).rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بسجل صيانة. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.deleteWhere).not.toHaveBeenCalled();
  });
});
