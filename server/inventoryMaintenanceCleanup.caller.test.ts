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
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: mocks.eq, and: mocks.and, desc: vi.fn(),
  sql: Object.assign(vi.fn(() => ({})), { join: vi.fn(() => ({})), raw: (await importOriginal<typeof import("drizzle-orm")>()).sql.raw }),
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
      [], // No durable ledger yet for this legacy device; this is a non-locking history read.
      [{ id: "maintenance-active", storeId: "store-a", purchaseId: null, inventoryId: "device-a", status: "in_progress" }],
      [{ id: "part-use", maintenanceId: "maintenance-active", inventoryId: "part-a", quantity: 1, costDinar: 5 }],
      [{ id: "move-device" }, { id: "move-maintenance" }],
      [{ id: "event-internal", storeId: "store-a", maintenanceType: "internal", maintenanceId: "maintenance-active" }],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", quantity: 2, productType: "spare_part", status: "in_stock", imei: null }],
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
    expect(mocks.set).toHaveBeenCalledWith({ quantity: expect.anything(), status: "in_stock" });
    const archive = mocks.values.mock.calls.map(([value]) => value).find(value => value.itemType === "inventory");
    expect(JSON.parse(archive.relatedData)).toMatchObject({
      maintenance: [{ id: "maintenance-active", status: "in_progress" }],
      parts: [{ id: "part-use", inventoryId: "part-a", quantity: 1 }],
      returnedParts: [{ partId: "part-use", inventoryId: "part-a", quantity: 1, movementId: expect.any(String) }],
      skippedParts: [],
    });
    const movementId = JSON.parse(archive.relatedData).returnedParts[0].movementId;
    expect(mocks.values).toHaveBeenCalledTimes(3);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({id: movementId, inventoryItemId: 'part-a', quantity: 1}));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({postingId:movementId, sourceType:'inventory_deletion_cleanup', sourceDocument:'device-a', inventoryIdentity:'inventory:part-a', quantityBefore:2, quantityAfter:3, signedDelta:1, physicalDelta:1, ownershipDelta:1}));
    expect(mocks.deleteWhere).toHaveBeenCalledTimes(4);
    expect(mocks.queue).toEqual([]);
  });

  it.each([2147483645,2147483646])('preflights repeated parts and preserves contiguous balances from %i',async quantity=>{
    const stock={id:'p',storeId:'store-a',quantity,productType:'spare_part',status:'in_stock',name:'part'};
    mocks.queue.push([{id:'d',storeId:'store-a',status:'in_stock',productType:'phone',quantity:1}],[],
      [{id:'repair',inventoryId:'d',storeId:'store-a',status:'in_progress'}],
      ['u1','u2'].map(id=>({id,maintenanceId:'repair',inventoryId:'p',quantity:1,costDinar:5})),[],[],[stock],[stock]);
    const run=inventoryRouter.createCaller(context).delete('d');
    if(quantity===2147483646){
      await expect(run).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
      expect(mocks.update).not.toHaveBeenCalled();expect(mocks.insert).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();
    }else{
      await expect(run).resolves.toEqual({success:true});
      const entries=mocks.values.mock.calls.map(([row])=>row).filter(row=>row.postingId);
      expect(entries.map(row=>[row.quantityBefore,row.quantityAfter,row.valuationDeltaDinar])).toEqual([[quantity,quantity+1,'5'],[quantity+1,quantity+2,'5']]);
      expect(new Set(entries.map(row=>row.postingId)).size).toBe(2);
    }
    expect(mocks.queue).toEqual([]);
  });

  it("archives completed-maintenance history without restoring already-consumed parts twice", async () => {
    mocks.queue.push(
      [{ id: "device-completed", storeId: "store-a", purchaseId: null, status: "in_stock", productType: "phone", name: "iPhone", quantity: 1 }],
      [], // No durable ledger yet; completed maintenance must still be the next row set.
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
    expect(mocks.set).not.toHaveBeenCalledWith(expect.objectContaining({ quantity: expect.anything() }));
    const archive = mocks.values.mock.calls[0][0];
    expect(JSON.parse(archive.relatedData)).toMatchObject({ maintenance: [{ id: "maintenance-completed", status: "completed" }], returnedParts: [], skippedParts: [] });
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.queue).toEqual([]);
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
