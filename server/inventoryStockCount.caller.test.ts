import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountingPeriods, stores } from "../drizzle/schema";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), update: vi.fn(), set: vi.fn(), insert: vi.fn(), values: vi.fn(), transaction: vi.fn(), locks: [] as any[] }));
function chain(): any {
  let table: any;
  const result: any = {};
  result.from = vi.fn(target => { table = target; return result; });
  result.where = vi.fn(() => result); result.limit = vi.fn(() => result);
  result.for = vi.fn(mode => { mocks.locks.push({ table, mode }); return result; });
  result.then = (resolve: any, reject: any) => Promise.resolve(table === stores ? [{ id: "store-a" }] : table === accountingPeriods ? [] : mocks.queue.shift() || []).then(resolve, reject);
  return result;
}
vi.mock("./db", () => ({
  db: { select: mocks.select, update: mocks.update, insert: mocks.insert, transaction: mocks.transaction },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: { stores, accountingPeriods, maintenance: { storeId: "storeId", status: "status", inventoryId: "inventoryId", purchaseId: "purchaseId" }, inventory: { id: "id", storeId: "storeId", status: "status" }, inventoryMovements: { id: "id" }, subscriptions: { storeId: "storeId" } },
}));
vi.mock("drizzle-orm", async importOriginal => ({ ...await importOriginal<typeof import("drizzle-orm")>(), eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: Object.assign(vi.fn(), { raw: (await importOriginal<typeof import("drizzle-orm")>()).sql.raw }), like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: async ({ next }: any) => next(), auditInventoryUpdate: async ({ next }: any) => next(), auditInventoryDelete: async ({ next }: any) => next() }));
const { inventoryRouter } = await import("./inventoryRouter");
const { schema } = await import("./db");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

describe("documented stock count", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.locks.length = 0; mocks.select.mockImplementation(chain);
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.values.mockResolvedValue({ affectedRows: 1 }); mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.transaction.mockImplementation(async (callback: any) => callback({ select: mocks.select, update: mocks.update, insert: mocks.insert }));
  });

  it("updates actual quantity and inserts its signed difference in the same transaction", async () => {
    mocks.queue.push([{ id: "item-a", storeId: "store-a", status: "in_stock", productType: "accessory", name: "شاحن", quantity: 5, imei: null, totalCostDinar: 1250 }]);
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.stockCount({ id: "item-a", physicalQuantity: 7, countDate: "2026-09-03", notes: "جرد مسائي" })).resolves.toMatchObject({ difference: 2, recordedQuantity: 5, physicalQuantity: 7 });
    expect(mocks.set).toHaveBeenCalledWith({ quantity: 7 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: "item-a", movementType: "stock_count", quantity: 2, movementDate: "2026-09-03", referenceId: "item-a", notes: "جرد فعلي: 7، النظام: 5، فرق: +2 — جرد مسائي" }));
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.insert.mock.calls.map(([table]) => table)).toEqual([schema.inventoryMovements, rem24InventoryLedger]);
    expect(mocks.values).toHaveBeenCalledTimes(2);
    expect(mocks.values.mock.calls[1][0]).toMatchObject({ storeId: "store-a", inventoryIdentity: "inventory:item-a", postingId: mocks.values.mock.calls[0][0].id, trackingType: "quantity", eventType: "count", signedDelta: 2, quantityBefore: 5, quantityAfter: 7, unitCostDinar: 1250, valuationDeltaDinar: "2500", businessDate: "2026-09-03", actorId: "owner-a" });
    expect(mocks.locks).toEqual([{ table: stores, mode: "update" }, { table: schema.inventory, mode: "update" }]);
    expect(mocks.queue).toEqual([]);
  });

  it("rejects bulk quantity stock count for an IMEI-tracked phone", async () => {
    mocks.queue.push([{ id: "phone-a", storeId: "store-a", status: "in_stock", productType: "phone", name: "iPhone", quantity: 1 }]);
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.stockCount({ id: "phone-a", physicalQuantity: 0, countDate: "2026-09-03" })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("IMEI") });
    expect(mocks.values).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.queue).toEqual([]);
  });
});
