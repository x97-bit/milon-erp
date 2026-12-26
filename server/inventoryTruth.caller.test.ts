import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountingPeriods, stores } from "../drizzle/schema";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  transaction: vi.fn(),
  whereCalls: [] as unknown[],
  eq: vi.fn((column: string, value: unknown) => ({ type: "eq", column, value })),
  and: vi.fn((...conditions: unknown[]) => ({ type: "and", conditions })),
  sql: Object.assign(vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => ({ type: "sql", text: strings.join("?"), params })), {
    join: (parts: unknown[]) => ({ type: "sql", text: "join", params: parts }),
  }),
}));

function selectChain(): any {
  let table: any;
  const chain: any = {};
  chain.from = vi.fn(target => { table = target; return chain; });
  chain.where = vi.fn((condition) => {
    mocks.whereCalls.push(condition);
    return chain;
  });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => chain);
  chain.offset = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(table === stores ? [{ id: "store-a" }] : table === accountingPeriods ? [] : mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

const inventory = {
  id: "inventory.id", storeId: "inventory.storeId", status: "inventory.status",
  productType: "inventory.productType", name: "inventory.name", model: "inventory.model",
  imei: "inventory.imei", barcode: "inventory.barcode", quantity: "inventory.quantity",
  purchasePriceDinar: "inventory.purchasePriceDinar", salePriceDinar: "inventory.salePriceDinar",
  createdAt: "inventory.createdAt",
};

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    transaction: mocks.transaction,
  },
  schema: {
    inventory,
    maintenance: { storeId: "maintenance.storeId", purchaseId: "maintenance.purchaseId", status: "maintenance.status" },
    inventoryMovements: { id: "inventoryMovements.id" },
    stores, accountingPeriods,
    supplierPurchases: { id: "supplierPurchases.id", storeId: "supplierPurchases.storeId", status: "supplierPurchases.status", imei: "supplierPurchases.imei" },
    saleItems: { id: "saleItems.id", inventoryId: "saleItems.inventoryId" },
    trash: { id: "trash.id" },
    subscriptions: { storeId: "subscriptions.storeId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: mocks.eq,
  and: mocks.and,
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: Object.assign(mocks.sql, { raw: (await importOriginal<typeof import("drizzle-orm")>()).sql.raw }),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn((column, values) => ({ type: "inArray", column, values })),
  ne: vi.fn((column, value) => ({ type: "ne", column, value })),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({
  auditInventoryCreate: async ({ next }: any) => next(),
  auditInventoryUpdate: async ({ next }: any) => next(),
  auditInventoryDelete: async ({ next }: any) => next(),
}));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: "employee-a" })),
}));

const { inventoryRouter } = await import("./inventoryRouter");
const { schema } = await import("./db");
const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Store A Owner" },
};

function inventoryInput(overrides = {}) {
  return {
    name: "iPhone 16",
    productType: "phone" as const,
    imei: "imei-1",
    color: "Black",
    ...overrides,
  };
}

describe("inventory truth endpoints", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.whereCalls.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.transaction.mockImplementation(async (callback: any) => callback({
      select: mocks.select,
      insert: mocks.insert,
    }));
  });

  it("returns a normalized full filtered-store summary rather than a page array total", async () => {
    mocks.queue.push([{
      totalItems: "51", inStockItems: "49", soldItems: "2", phones: "20",
      accessories: "61", spareParts: "13", other: "5", totalCostDinar: "1250000",
      purchaseValueDinar: "1100000", totalSaleValueDinar: "1900000",
    }]);

    await expect(inventoryRouter.createCaller(context).summary({
      page: 2, limit: 50, search: "iPhone", productType: "phone", status: "in_stock",
    })).resolves.toEqual({
      totalItems: 51, inStockItems: 49, soldItems: 2, phones: 20, accessories: 61,
      spareParts: 13, other: 5, totalCostDinar: 1_250_000, totalSaleValueDinar: 1_900_000,
      inventoryBookValueIQD: 1_250_000, purchaseValueDinar: 1_100_000,
    });

    const filter = mocks.whereCalls[0] as any;
    expect(filter).toEqual(expect.objectContaining({ type: "and" }));
    expect(filter.conditions).toContainEqual({ type: "eq", column: "inventory.storeId", value: "store-a" });
    expect(filter.conditions).toContainEqual({ type: "eq", column: "inventory.productType", value: "phone" });
    expect(filter.conditions).toContainEqual({ type: "eq", column: "inventory.status", value: "in_stock" });
    expect(filter.conditions.some((condition: any) => condition.type === "sql" && condition.text.includes("LIKE"))).toBe(true);
  });

  it("uses the identical filter predicate for every list query and the summary", async () => {
    mocks.queue.push([{ id: "page-two-item" }], [{ count: 51 }], [{
      totalItems: 51, inStockItems: 51, soldItems: 0, phones: 51, accessories: 0,
      spareParts: 0, other: 0, totalCostDinar: 100, totalSaleValueDinar: 200,
    }]);
    const input = { page: 2, limit: 50, search: "needle", productType: "phone", status: "in_stock" };
    const caller = inventoryRouter.createCaller(context);

    await caller.list(input);
    await caller.summary(input);

    expect(mocks.whereCalls).toHaveLength(3);
    expect(mocks.whereCalls[0]).toBe(mocks.whereCalls[1]);
    expect(mocks.whereCalls[2]).toEqual(mocks.whereCalls[0]);
  });

  it("rejects duplicate import IMEIs before writing and keeps accepted bulk rows tenant-scoped in one transaction", async () => {
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.createBulk({ items: [inventoryInput(), inventoryInput()] }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.values).not.toHaveBeenCalled();

    // Store and period reads have table-specific fixtures; these are the two IMEI availability reads.
    mocks.queue.push([], []);
    await expect(caller.createBulk({ items: [inventoryInput({ imei: "imei-1" }), inventoryInput({ imei: "imei-2" })] }))
      .resolves.toMatchObject({ ids: expect.arrayContaining([expect.any(String)]) });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.values).toHaveBeenCalledTimes(5);
    expect(mocks.values).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ storeId: "store-a", imei: "imei-1", status: "in_stock" }),
      expect.objectContaining({ storeId: "store-a", imei: "imei-2", status: "in_stock" }),
    ]));
    const rows = mocks.values.mock.calls[0][0];
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row: any) => row.id)).size).toBe(2);
    expect(mocks.insert.mock.calls.map(([table]) => table)).toEqual([schema.inventory, schema.inventoryMovements, rem24InventoryLedger, schema.inventoryMovements, rem24InventoryLedger]);
    for (const [index, row] of rows.entries()) {
      const movement = mocks.values.mock.calls[1 + index * 2][0];
      const ledger = mocks.values.mock.calls[2 + index * 2][0];
      expect(movement).toMatchObject({ inventoryItemId: row.id, storeId: "store-a", movementType: "in", quantity: 1, imei: row.imei, referenceType: "opening" });
      expect(ledger).toMatchObject({ storeId: "store-a", postingId: movement.id, inventoryIdentity: `inventory:${row.id}`, trackingType: "serialized", signedDelta: 1, quantityBefore: 0, quantityAfter: 1, sourceType: "opening", sourceDocument: row.id, actorId: "owner-a" });
    }
    expect(mocks.queue).toEqual([]);
  });
});
