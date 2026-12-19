import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(), insert: vi.fn(), values: vi.fn(), update: vi.fn(), set: vi.fn(),
  remove: vi.fn(), deleteWhere: vi.fn(), transaction: vi.fn(), lock: vi.fn(), storeLock: vi.fn(async () => undefined),
  eq: vi.fn((...args) => args), and: vi.fn((...args) => args), or: vi.fn((...args) => args), inArray: vi.fn((...args) => args),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = mocks.lock.mockImplementation(async () => mocks.queue.shift() || []);
  chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => {
  const tx = {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.remove,
  };
  return {
    db: {
      ...tx,
      transaction: mocks.transaction,
    },
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
    schema: {
      inventory: { _name: "inventory", id: "inventory.id", storeId: "inventory.storeId", purchaseId: "inventory.purchaseId", status: "inventory.status", quantity: "inventory.quantity" },
      maintenance: { _name: "maintenance", id: "maintenance.id", storeId: "maintenance.storeId", purchaseId: "maintenance.purchaseId", inventoryId: "maintenance.inventoryId" },
      maintenanceParts: { _name: "maintenanceParts", id: "part.id", maintenanceId: "part.maintenanceId" },
      maintenanceEvents: { _name: "maintenanceEvents", id: "event.id", storeId: "event.storeId", maintenanceType: "event.maintenanceType", maintenanceId: "event.maintenanceId" },
      inventoryMovements: { _name: "inventoryMovements", id: "movement.id", storeId: "movement.storeId", inventoryItemId: "movement.inventoryItemId", referenceId: "movement.referenceId", referenceType: "movement.referenceType" },
      saleItems: { _name: "saleItems", id: "saleItem.id", inventoryId: "saleItem.inventoryId" },
      trash: { _name: "trash", id: "trash.id" },
      subscriptions: { storeId: "subscription.storeId" },
    },
  };
});
vi.mock("drizzle-orm", () => ({
  eq: mocks.eq, and: mocks.and, desc: vi.fn(),
  sql: Object.assign(vi.fn(() => ({})), { join: vi.fn(() => ({})) }),
  like: vi.fn(), or: mocks.or, inArray: mocks.inArray,
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({
  auditInventoryCreate: async ({ next }: any) => next(),
  auditInventoryUpdate: async ({ next }: any) => next(),
  auditInventoryDelete: async ({ next }: any) => next(),
}));
// The store-first lock (PUR-07 lock order) is asserted as a call; its row read is not part of this queue.
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.storeLock }));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: "employee-a" })),
}));

const { inventoryRouter } = await import("./inventoryRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

describe("inventory device maintenance cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.set.mockReturnValue({ where: vi.fn(async () => ({ affectedRows: 1 })) });
    mocks.update.mockReturnValue({ set: mocks.set });
    mocks.deleteWhere.mockResolvedValue({ affectedRows: 1 });
    mocks.remove.mockReturnValue({ where: mocks.deleteWhere });
    mocks.transaction.mockImplementation(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.remove }));
  });

  it("cleans an inventory-linked maintenance without a purchase ID, deletes only live internal events, and preserves movement history atomically", async () => {
    mocks.queue.push(
      [{ id: "device-a", storeId: "store-a", purchaseId: null, status: "in_stock", productType: "phone", name: "iPhone", quantity: 1 }],
      [{ id: "maintenance-active", storeId: "store-a", purchaseId: null, inventoryId: "device-a", status: "in_progress" }],
      [{ id: "part-use", maintenanceId: "maintenance-active", inventoryId: "part-a", quantity: 1 }],
      [{ id: "move-device" }, { id: "move-maintenance" }],
      [{ id: "event-internal", storeId: "store-a", maintenanceType: "internal", maintenanceId: "maintenance-active" }],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", quantity: 2, productType: "spare_part", imei: null }],
    );
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.delete("device-a")).resolves.toEqual({ success: true });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.storeLock).toHaveBeenCalledWith("store-a", expect.anything());
    expect(mocks.lock).toHaveBeenCalledTimes(6);
    expect(mocks.eq).toHaveBeenCalledWith("maintenance.inventoryId", "device-a");
    expect(mocks.eq).toHaveBeenCalledWith("event.maintenanceType", "internal");
    expect(mocks.eq).not.toHaveBeenCalledWith("event.maintenanceType", "external");
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      movementType: "in", referenceType: "inventory_deletion_cleanup", referenceId: "device-a",
    }));
    expect(mocks.set).toHaveBeenCalledWith({ referenceType: "maintenance_archived" });
    expect(mocks.set).toHaveBeenCalledWith({ inventoryItemId: null });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      itemType: "inventory",
      relatedData: expect.stringContaining("move-maintenance"),
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      relatedData: expect.stringContaining("event-internal"),
    }));
    const deletedTableNames = mocks.remove.mock.calls.map(([table]) => table._name);
    expect(deletedTableNames).toContain("maintenanceEvents");
    expect(deletedTableNames.indexOf("maintenanceEvents")).toBeLessThan(deletedTableNames.indexOf("maintenance"));
  });

  it("archives completed-maintenance history without restoring already-consumed parts twice", async () => {
    mocks.queue.push(
      [{ id: "device-completed", storeId: "store-a", purchaseId: null, status: "in_stock", productType: "phone", name: "iPhone", quantity: 1 }],
      [{ id: "maintenance-completed", storeId: "store-a", purchaseId: null, inventoryId: "device-completed", status: "completed" }],
      [{ id: "part-use-completed", maintenanceId: "maintenance-completed", inventoryId: "part-a", quantity: 1 }],
      [{ id: "move-completed" }],
      [{ id: "event-completed", storeId: "store-a", maintenanceType: "internal", maintenanceId: "maintenance-completed" }],
    );
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.delete("device-completed")).resolves.toEqual({ success: true });

    expect(mocks.values).not.toHaveBeenCalledWith(expect.objectContaining({ referenceType: "inventory_deletion_cleanup" }));
    expect(mocks.set).toHaveBeenCalledWith({ referenceType: "maintenance_archived" });
    expect(mocks.set).toHaveBeenCalledWith({ inventoryItemId: null });
    expect(mocks.lock).toHaveBeenCalledTimes(5);
    expect(mocks.deleteWhere).toHaveBeenCalledTimes(4);
  });

  it.each([
    { purchaseId: "supplier-purchase", status: "in_stock", productType: "accessory", quantity: 3 },
    { purchaseId: "customer-purchase", status: "in_stock", productType: "phone", quantity: 1 },
    { purchaseId: "depleted-purchase", status: "in_stock", productType: "spare_part", quantity: 0 },
    { purchaseId: "sold-purchase", status: "sold", productType: "phone", quantity: 1 },
    { purchaseId: "legacy-missing-purchase", status: "in_stock", productType: "other", quantity: 1 },
  ])("rejects deletion of $purchaseId before archiving or changing stock/history", async (linkedItem) => {
    mocks.queue.push([{ id: "linked-item", storeId: "store-a", name: "صنف مشترى", ...linkedItem }]);

    await expect(inventoryRouter.createCaller(context).delete("linked-item")).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("لا يمكن حذف صنف مخزون مرتبط بشراء"),
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lock).toHaveBeenCalledTimes(1);
    expect(mocks.lock).toHaveBeenCalledWith("update");
    expect(mocks.eq).toHaveBeenCalledWith("inventory.storeId", "store-a");
    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("does not disclose a foreign-store purchase link when the scoped item is absent", async () => {
    mocks.queue.push([]);
    await expect(inventoryRouter.createCaller(context).delete("foreign-linked-item")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mocks.eq).toHaveBeenCalledWith("inventory.id", "foreign-linked-item");
    expect(mocks.eq).toHaveBeenCalledWith("inventory.storeId", "store-a");
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
