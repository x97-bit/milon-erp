import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), update: vi.fn(), set: vi.fn(), insert: vi.fn(), values: vi.fn() }));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result); result.where = vi.fn(() => result); result.limit = vi.fn(() => { const rows = Promise.resolve(mocks.queue.shift() || []); return Object.assign(rows, { for: vi.fn(() => rows) }); });
  result.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}
vi.mock("./db", () => ({
  db: { select: mocks.select, update: mocks.update, insert: mocks.insert, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, update: mocks.update, insert: mocks.insert })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: { maintenance: { storeId: "storeId", status: "status", inventoryId: "inventoryId", purchaseId: "purchaseId" }, inventory: { id: "id", storeId: "storeId", status: "status" }, inventoryMovements: { id: "id" }, subscriptions: { storeId: "storeId" } },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn() }));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: async ({ next }: any) => next(), auditInventoryUpdate: async ({ next }: any) => next(), auditInventoryDelete: async ({ next }: any) => next() }));
const { inventoryRouter } = await import("./inventoryRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

describe("documented stock count", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.values.mockResolvedValue({ affectedRows: 1 }); mocks.insert.mockReturnValue({ values: mocks.values });
  });

  it("updates actual quantity and inserts its signed difference in the same transaction", async () => {
    mocks.queue.push([{ id: "item-a", storeId: "store-a", status: "in_stock", productType: "accessory", name: "شاحن", quantity: 5, imei: null }]);
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.stockCount({ id: "item-a", physicalQuantity: 7, countDate: "2026-09-03", notes: "جرد مسائي" })).resolves.toMatchObject({ difference: 2, recordedQuantity: 5, physicalQuantity: 7 });
    expect(mocks.set).toHaveBeenCalledWith({ quantity: 7 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: "item-a", movementType: "stock_count", quantity: 2, movementDate: "2026-09-03", referenceId: "item-a", notes: "جرد فعلي: 7، النظام: 5، فرق: +2 — جرد مسائي" }));
  });

  it("rejects bulk quantity stock count for an IMEI-tracked phone", async () => {
    mocks.queue.push([{ id: "phone-a", storeId: "store-a", status: "in_stock", productType: "phone", name: "iPhone", quantity: 1 }]);
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.stockCount({ id: "phone-a", physicalQuantity: 0, countDate: "2026-09-03" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });
});
