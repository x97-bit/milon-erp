import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ queue: [] as any[][], select: vi.fn(), update: vi.fn(), set: vi.fn(), insert: vi.fn(), values: vi.fn(), lock: vi.fn(async () => undefined), remove: vi.fn(), sql: Object.assign(vi.fn((parts: TemplateStringsArray) => parts.join("?")), { join: vi.fn() }) }));
function chain(): any { const result: any = {}; for (const key of ["from", "where", "limit", "for"]) result[key] = vi.fn(() => result); result.then = (yes: any, no: any) => Promise.resolve(mocks.queue.shift() || []).then(yes, no); return result; }
vi.mock("./db", () => ({ db: { select: mocks.select, update: mocks.update, insert: mocks.insert, transaction: vi.fn(async (fn: any) => fn({ select: mocks.select, update: mocks.update, insert: mocks.insert, delete: mocks.remove })) }, schema: { inventory: { id: "id", storeId: "storeId", status: "status", quantity: "quantity" }, inventoryMovements: { id: "movement.id" }, maintenance: { id: "maintenance.id", storeId: "maintenance.storeId", status: "maintenance.status", inventoryId: "maintenance.inventoryId", purchaseId: "maintenance.purchaseId" }, maintenanceParts: { id: "part.id", inventoryId: "part.inventoryId" }, saleItems: { id: "sale.id", inventoryId: "sale.inventoryId", storeId: "sale.storeId" }, subscriptions: { storeId: "subscription.storeId" } }, queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: mocks.sql, like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: async ({ next }: any) => next(), auditInventoryUpdate: async ({ next }: any) => next(), auditInventoryDelete: async ({ next }: any) => next() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lock }));
const { inventoryRouter } = await import("./inventoryRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
beforeEach(() => { vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain); mocks.set.mockReturnValue({ where: vi.fn(async () => undefined) }); mocks.update.mockReturnValue({ set: mocks.set }); mocks.values.mockResolvedValue(undefined); mocks.insert.mockReturnValue({ values: mocks.values }); });
describe("inventory count and delete protected controls", () => {
  it.each(["damage", "loss"] as const)("writes %s as one stock count and movement without financial tables", async operation => {
    mocks.queue.push([{ id: "stock-a", productType: "accessory", status: "in_stock", quantity: 5, reservedQuantity: 2, name: "Cable", purchaseId: "protected-purchase" }]);
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", physicalQuantity: 2, expectedQuantity: 5, operation, notes: "broken/missing", countDate: "2026-12-16" })).resolves.toMatchObject({ difference: -3 });
    expect(mocks.set).toHaveBeenCalledWith({ quantity: 2 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "stock_count", performedByUserId: "owner-a", quantity: -3, notes: expect.stringContaining(operation === "damage" ? "Damage" : "Loss") }));
    expect(mocks.update).toHaveBeenCalledTimes(1); expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.sql.mock.results.some(result => String(result.value).includes("NOT EXISTS"))).toBe(true);
  });
  it.each([{ physicalQuantity: 1, expectedQuantity: 5, operation: "loss", notes: "missing" }, { physicalQuantity: 3, expectedQuantity: 4, operation: "count" }, { physicalQuantity: 3, expectedQuantity: 5, operation: "damage", notes: " " }])("rejects unsafe count before any write %j", async input => {
    mocks.queue.push([{ id: "stock-a", productType: "other", status: "in_stock", quantity: 5, reservedQuantity: 2 }]);
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", countDate: "2026-12-16", ...input } as any)).rejects.toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });
  it.each(["damage", "loss"] as const)("requires an expected quantity for %s before reading stock", async operation => {
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", physicalQuantity: 0, operation, notes: "missing", countDate: "2026-12-16" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("returns a source purchase reference without touching linked stock", async () => {
    mocks.queue.push([{ id: "stock-a", purchaseId: "purchase-a", name: "Cable", productType: "spare_part", quantity: 0 }]);
    await expect(inventoryRouter.createCaller(context).deletionInfo("stock-a")).resolves.toEqual({ allowed: false, reason: "purchase", purchaseId: "purchase-a", manualStock: false, retentionDays: 30, name: "Cable", quantity: 0 });
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("applies sale and maintenance-part existence guards before deletion", async () => {
    mocks.queue.push([]);
    await expect(inventoryRouter.createCaller(context).delete("linked-a")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.lock).toHaveBeenCalledTimes(1);
    expect(mocks.sql.mock.results.filter(result => String(result.value).includes("NOT EXISTS"))).toHaveLength(2);
    expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });
});
