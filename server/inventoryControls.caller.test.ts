import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountingPeriods, stores } from "../drizzle/schema";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";

const mocks = vi.hoisted(() => ({ queue: [] as any[][], closedPeriods: [] as any[], select: vi.fn(), update: vi.fn(), set: vi.fn(), insert: vi.fn(), values: vi.fn(), lock: vi.fn(), transaction: vi.fn(), remove: vi.fn(), sql: Object.assign(vi.fn((parts: TemplateStringsArray) => parts.join("?")), { join: vi.fn() }) }));
function chain(): any {
  let table: any;
  const result: any = {};
  result.from = vi.fn(target => { table = target; return result; });
  for (const key of ["where", "limit"]) result[key] = vi.fn(() => result);
  result.for = vi.fn(mode => { if (table === stores) mocks.lock(mode); return result; });
  result.then = (yes: any, no: any) => Promise.resolve(table === stores ? [{ id: "store-a" }] : table === accountingPeriods ? mocks.closedPeriods : mocks.queue.shift() || []).then(yes, no);
  return result;
}
vi.mock("./db", () => ({ db: { select: mocks.select, update: mocks.update, insert: mocks.insert, transaction: mocks.transaction }, schema: { stores, accountingPeriods, inventory: { id: "id", storeId: "storeId", status: "status", quantity: "quantity" }, inventoryMovements: { id: "movement.id" }, maintenance: { id: "maintenance.id", storeId: "maintenance.storeId", status: "maintenance.status", inventoryId: "maintenance.inventoryId", purchaseId: "maintenance.purchaseId" }, maintenanceParts: { id: "part.id", inventoryId: "part.inventoryId" }, saleItems: { id: "sale.id", inventoryId: "sale.inventoryId", storeId: "sale.storeId" }, subscriptions: { storeId: "subscription.storeId" } }, queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } }));
vi.mock("drizzle-orm", async importOriginal => ({ ...await importOriginal<typeof import("drizzle-orm")>(), eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: Object.assign(mocks.sql, { raw: (await importOriginal<typeof import("drizzle-orm")>()).sql.raw }), like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: async ({ next }: any) => next(), auditInventoryUpdate: async ({ next }: any) => next(), auditInventoryDelete: async ({ next }: any) => next() }));
const { inventoryRouter } = await import("./inventoryRouter");
const { schema } = await import("./db");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
beforeEach(() => {
  vi.clearAllMocks(); mocks.queue.length = 0; mocks.closedPeriods.length = 0;
  mocks.select.mockImplementation(chain);
  mocks.set.mockReturnValue({ where: vi.fn(async () => ({ affectedRows: 1 })) });
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.values.mockResolvedValue({ affectedRows: 1 }); mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.transaction.mockImplementation(async (fn: any) => fn({ select: mocks.select, update: mocks.update, insert: mocks.insert, delete: mocks.remove }));
});
describe("inventory count and delete protected controls", () => {
  it.each(["damage", "loss"] as const)("writes %s as one stock count and movement without financial tables", async operation => {
    mocks.queue.push([{ id: "stock-a", productType: "accessory", status: "in_stock", quantity: 5, reservedQuantity: 2, name: "Cable", purchaseId: "protected-purchase", purchasePriceDinar: 1000 }]);
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", physicalQuantity: 2, expectedQuantity: 5, operation, notes: "broken/missing", countDate: "2026-12-16" })).resolves.toMatchObject({ difference: -3 });
    expect(mocks.set).toHaveBeenCalledWith({ quantity: 2 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "stock_count", performedByUserId: "owner-a", quantity: -3, notes: expect.stringContaining(operation === "damage" ? "Damage" : "Loss") }));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith(schema.inventory);
    expect(mocks.insert.mock.calls.map(([table]) => table)).toEqual([schema.inventoryMovements, rem24InventoryLedger]);
    expect(mocks.insert).toHaveBeenCalledTimes(2);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lock).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledWith("update");
    expect(mocks.values.mock.calls[1][0]).toMatchObject({ storeId: "store-a", postingId: mocks.values.mock.calls[0][0].id, eventType: operation, inventoryIdentity: "inventory:stock-a", quantityBefore: 5, quantityAfter: 2, signedDelta: -3, physicalDelta: -3, ownershipDelta: -3, reservationDelta: 0, unitCostDinar: 1000, valuationDeltaDinar: "-3000", businessDate: "2026-12-16", actorId: "owner-a" });
    expect(mocks.sql.mock.results.some(result => String(result.value).includes("NOT EXISTS"))).toBe(true);
    expect(mocks.queue).toEqual([]);
  });
  it.each([
    { physicalQuantity: 1, expectedQuantity: 5, operation: "loss", notes: "missing", code: "BAD_REQUEST" },
    { physicalQuantity: 3, expectedQuantity: 4, operation: "count", code: "CONFLICT" },
    { physicalQuantity: 3, expectedQuantity: 5, operation: "damage", notes: " ", code: "BAD_REQUEST" },
  ])("rejects unsafe count before any write %j", async ({ code, ...input }) => {
    mocks.queue.push([{ id: "stock-a", productType: "other", status: "in_stock", quantity: 5, reservedQuantity: 2 }]);
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", countDate: "2026-12-16", ...input } as any)).rejects.toMatchObject({ code });
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.queue).toEqual([]);
  });
  it.each(["damage", "loss"] as const)("requires an expected quantity for %s before reading stock", async operation => {
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", physicalQuantity: 0, operation, notes: "missing", countDate: "2026-12-16" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("refuses a closed accounting period before reading or changing stock", async () => {
    mocks.closedPeriods.push({ id: "closed", periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    await expect(inventoryRouter.createCaller(context).stockCount({ id: "stock-a", physicalQuantity: 2, expectedQuantity: 5, operation: "loss", notes: "missing", countDate: "2026-12-16" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("مقفلة") });
    expect(mocks.select).toHaveBeenCalledTimes(2); expect(mocks.lock).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledWith("update");
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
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
