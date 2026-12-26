import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], locks: [] as string[], deletedTables: [] as unknown[], select: vi.fn(), insert: vi.fn(), values: vi.fn(), update: vi.fn(), set: vi.fn(), delete: vi.fn(), deleteWhere: vi.fn() }));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result); result.where = vi.fn(() => result); result.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  result.for = vi.fn((mode: string) => { mocks.locks.push(mode); return result; });
  result.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    maintenance: { id: "id", storeId: "storeId", status: "status", purchaseId: "purchaseId" }, supplierPurchases: { id: "id", storeId: "storeId", status: "status" },
    inventory: { id: "id", storeId: "storeId", status: "status", quantity: "quantity", imei: "imei" }, maintenanceParts: { id: "id", maintenanceId: "maintenanceId" }, inventoryMovements: { id: "id" },
    debts: {}, debtTransactions: {}, externalMaintenance: {}, cashRegisterSessions: {}, cashTransactions: {}, journalEntries: {}, subscriptions: { storeId: "storeId" }, trash: {},
  },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), ne: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: vi.fn(), gte: vi.fn(), lte: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
const { maintenanceListRouter } = await import("./maintenanceRouter");
const { schema } = await import("./db");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

describe("internal maintenance atomic workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.locks.length = 0; mocks.deletedTables.length = 0; mocks.select.mockImplementation(chain);
    mocks.values.mockResolvedValue({ affectedRows: 1 }); mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) }); mocks.update.mockReturnValue({ set: mocks.set });
    mocks.deleteWhere.mockResolvedValue({ affectedRows: 1 }); mocks.delete.mockImplementation((table) => { mocks.deletedTables.push(table); return { where: mocks.deleteWhere }; });
  });

  it("adds a part only after validating same-store maintenance and stock, then logs consumption", async () => {
    mocks.queue.push([{ id: "maintenance-a", storeId: "store-a", status: "in_progress" }], [{ id: "part-a", storeId: "store-a", status: "in_stock", productType: "spare_part", name: "شاشة", quantity: 4, purchasePriceDinar: 20_000, imei: null }]);
    const caller = maintenanceListRouter.createCaller(context);
    await expect(caller.addPart({ maintenanceId: "maintenance-a", inventoryId: "part-a", quantity: 2 })).resolves.toMatchObject({ remainingQuantity: 2 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ maintenanceId: "maintenance-a", inventoryId: "part-a", quantity: 2 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "out", source: "inventory", destination: "maintenance", referenceId: "maintenance-a" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "part_added", maintenanceType: "internal", maintenanceId: "maintenance-a" }));
  });

  it("completes same-store maintenance with an inventory row and movement in one transaction", async () => {
    mocks.queue.push(
      [{ id: "maintenance-a", storeId: "store-a", status: "in_progress", purchaseId: "purchase-a" }],
      [], // No stock row exists for a genuine first intake from a supplier.
      [{ id: "purchase-a", storeId: "store-a", productType: "phone", quantity: 1, status: "in_maintenance", name: "iPhone", model: "iPhone", imei: "IMEI-1", color: "Black", storage: "128GB", supplierId: "supplier-a", purchaseCurrency: "USD", priceOriginal: "500", priceUSD: "500", priceIQD: 740_000, exchangeRateAtPurchase: "1480", purchaseDate: "2026-09-03" }],
      [{ costDinar: 20_000, quantity: 1 }],
      [],
    );
    const caller = maintenanceListRouter.createCaller(context);
    await expect(caller.complete({ maintenanceId: "maintenance-a", laborCostDinar: 30_000 })).resolves.toMatchObject({ inventoryId: expect.any(String) });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", purchaseId: "purchase-a", purchasePriceDinar: 740_000,
      partsCost: 20_000, laborCost: 30_000, maintenanceCostDinar: 50_000,
      totalCostDinar: 790_000, status: "in_stock",
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "in", source: "maintenance", destination: "inventory", referenceId: "maintenance-a" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "completed", fromStatus: "in_progress", toStatus: "completed" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "completed", activePurchaseId: null, inventoryId: expect.any(String) }));
    expect(mocks.locks).toEqual(["update", "update", "update", "update", "update"]);
  });

  it("archives an active maintenance row atomically, restores its parts, and records the compensating movement", async () => {
    mocks.queue.push(
      [{ id: "maintenance-a", storeId: "store-a", status: "in_progress", purchaseId: "purchase-a", inventoryId: null }],
      [{ id: "used-part-a", maintenanceId: "maintenance-a", inventoryId: "part-a", partName: "شاشة", quantity: 1, costDinar: 20_000 }],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", quantity: 2, status: "in_stock", productType: "spare_part", imei: null }],
    );
    const caller = maintenanceListRouter.createCaller(context);
    await expect(caller.delete({ id: "maintenance-a", reason: "إيقاف الصيانة قبل الإكمال" })).resolves.toEqual({ success: true });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      itemType: "maintenance", storeId: "store-a", deletedBy: "owner-a",
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      movementType: "in", referenceType: "maintenance_cancellation", referenceId: "maintenance-a",
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cancelled", reason: "إيقاف الصيانة قبل الإكمال" }));
    expect(mocks.deleteWhere).toHaveBeenCalledTimes(1);
    expect(mocks.deletedTables).toEqual([schema.maintenanceParts]);
    expect(mocks.set).toHaveBeenCalledWith({ status: "cancelled", activePurchaseId: null });
    expect(mocks.deletedTables).not.toContain(schema.maintenance);
  });

  it("keeps the cancelled maintenance row and archives its parts, with no second restoration on retry", async () => {
    const record = { id: "maintenance-a", storeId: "store-a", status: "in_progress", purchaseId: "purchase-a", inventoryId: null };
    const part = { id: "used-part-a", maintenanceId: record.id, inventoryId: "part-a", partName: "شاشة", quantity: 1, costDinar: 20_000 };
    mocks.queue.push([record], [part], [{ id: "part-a", storeId: "store-a", name: "شاشة", quantity: 2, status: "in_stock", productType: "spare_part", imei: null }]);
    const caller = maintenanceListRouter.createCaller(context);
    await expect(caller.delete({ id: record.id, reason: "إيقاف الصيانة قبل الإكمال" })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith({ status: "cancelled", activePurchaseId: null });
    expect(mocks.deletedTables).toEqual([schema.maintenanceParts]);
    expect(mocks.deletedTables).not.toContain(schema.maintenance);
    const trash = mocks.values.mock.calls.find(([row]) => row?.itemType === "maintenance")?.[0];
    expect(JSON.parse(trash.itemData)).toEqual(record);
    expect(JSON.parse(trash.relatedData)).toEqual({ parts: [part] });
    expect(mocks.locks).toEqual(["update", "update"]);
    const beforeRetry = { values: mocks.values.mock.calls.length, updates: mocks.set.mock.calls.length, deletes: mocks.deleteWhere.mock.calls.length };
    mocks.queue.push([{ ...record, status: "cancelled" }]);
    await expect(caller.delete({ id: record.id, reason: "إيقاف الصيانة قبل الإكمال" })).resolves.toEqual({ success: true, alreadyCancelled: true });
    expect(mocks.values).toHaveBeenCalledTimes(beforeRetry.values);
    expect(mocks.set).toHaveBeenCalledTimes(beforeRetry.updates);
    expect(mocks.deleteWhere).toHaveBeenCalledTimes(beforeRetry.deletes);
    expect(mocks.values.mock.calls.filter(([row]) => row?.movementType === "in")).toHaveLength(1);
  });

  it("refuses internal cancellation when a consumed part is missing from the store, preserving the repair and consumption", async () => {
    mocks.queue.push(
      [{ id: "maintenance-a", storeId: "store-a", status: "in_progress", purchaseId: "purchase-a", inventoryId: null }],
      [{ id: "used-part-a", maintenanceId: "maintenance-a", inventoryId: "missing-part", partName: "شاشة", quantity: 1, costDinar: 20_000 }],
      [],
    );
    await expect(maintenanceListRouter.createCaller(context).delete({ id: "maintenance-a", reason: "إيقاف الصيانة قبل الإكمال" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.deleteWhere).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(mocks.values.mock.calls.filter(([row]) => row?.movementType === "in")).toHaveLength(0);
  });
});
