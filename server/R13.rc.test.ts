import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  queries: [] as any[],
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(),
}));

// Use the real Drizzle schema/SQL compiler but never load the database module.
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {
    select: mocks.select, insert: mocks.insert, update: mocks.update,
    transaction: async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update }),
  },
  queryCache: { get: async () => undefined, set: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./accountingPeriodGuard", async (importOriginal) => ({
  ...await importOriginal<typeof import("./accountingPeriodGuard")>(),
  assertAccountingPeriodOpen: async () => undefined,
}));
vi.mock("./accountingHistoryGuard", () => ({ assertSaleHistoryWritable: async () => undefined }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn(), assertSalesTillOpen: vi.fn() }));
vi.mock("./middleware/auditTrail", () => ({
  auditInventoryCreate: async ({ next }: any) => next(),
  auditInventoryUpdate: async ({ next }: any) => next(),
  auditInventoryDelete: async ({ next }: any) => next(),
}));

import { MySqlDialect } from "drizzle-orm/mysql-core";
const { inventoryRouter } = await import("./inventoryRouter");
const { exchangesRouter } = await import("./returnsRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const schema = await import("../drizzle/schema");
const { requireCashTransaction, addJournalEntry } = await import("./financePostingService");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-r13", storeId: "store-r13", role: "store_admin" as const, name: "Owner" } };
const dialect = new MySqlDialect();

function selectChain() {
  const query: any = {};
  const chain: any = {};
  chain.from = (table: unknown) => { query.table = table; return chain; };
  chain.where = (where: any) => { query.where = dialect.sqlToQuery(where); return chain; };
  chain.orderBy = (...order: unknown[]) => { query.order = order; return chain; };
  chain.limit = (limit: number) => { query.limit = limit; return chain; };
  chain.offset = (offset: number) => { query.offset = offset; return chain; };
  chain.for = (lock: string) => { query.lock = lock; return chain; };
  chain.then = (resolve: any, reject: any) => Promise.resolve(query.table === schema.warranties && query.lock === "update" ? [] : mocks.queue.shift() || []).then(resolve, reject);
  mocks.queries.push(query);
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPermissionsCache();
  mocks.queue.length = 0;
  mocks.queries.length = 0;
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.set.mockReturnValue({ where: vi.fn(async () => ({})) });
});

// Invoke the real tRPC procedure, including the actual permission middleware.
function lookup(input: unknown) { return (inventoryRouter.createCaller(context) as any).listReplacements(input); }

describe("R13 replacement inventory lookup", () => {
  it("finds a server-side searched item beyond the old first 50 with stable pagination and a matching count", async () => {
    mocks.queue.push([{ id: "item-76", name: "Needle" }], [{ count: "76" }]);
    const result = await lookup({ page: 4, limit: 25, search: " Needle " });
    expect(result.items).toEqual([{ id: "item-76", name: "Needle" }]);
    expect(result.pagination).toEqual({ page: 4, limit: 25, total: 76, totalPages: 4, hasNext: false, hasPrev: true });
    expect(mocks.queries[0]).toMatchObject({ limit: 25, offset: 75 });
    expect(mocks.queries[0].order).toHaveLength(2);
    expect(mocks.queries[0].where).toEqual(mocks.queries[1].where);
    const { sql, params } = mocks.queries[0].where;
    for (const field of ["name", "model", "imei", "barcode"]) expect(sql).toContain(`\`${field}\` LIKE`);
    expect(params.filter((value: unknown) => value === "%Needle%")).toHaveLength(4);
    expect(params).toContain("store-r13");
  });

  it("excludes sold, zero stock, fully reserved and maintenance stock in SQL before pagination", async () => {
    mocks.queue.push([], [{ count: 0 }]);
    await lookup({ page: 1, limit: 25 });
    const { sql, params } = mocks.queries[0].where;
    expect(sql).toContain("`inventory`.`status` = ?");
    expect(params).toContain("in_stock");
    expect(sql).toContain("`inventory`.`quantity`");
    expect(sql).toContain("`inventory`.`reserved_quantity`");
    expect(sql).toContain(" > ");
    expect(sql).toContain("`inventory`.`item_status`");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("`maintenance`.`store_id`");
    expect(sql).toContain("`maintenance`.`purchase_id`");
    expect(sql).toContain("in_maintenance");
    expect(sql).toContain("needs_maintenance");
    expect(mocks.queries[1].where).toEqual(mocks.queries[0].where);
  });

  it.each([{ page: 1.5 }, { page: 0 }, { limit: 1.5 }, { limit: 201 }])("rejects invalid page bounds %j", async (input) => {
    await expect(lookup(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("preserves inventoryView permission and never queries inventory for a denied employee", async () => {
    mocks.queue.push([{ userId: "denied-r13", inventoryView: false }]);
    const denied = { ...context, user: { ...context.user, userId: "denied-r13", role: "user" as const } };
    await expect((inventoryRouter.createCaller(denied) as any).listReplacements({ page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });
});

describe("R13 confirm-time replacement validation", () => {
  function queueExchange(replacement: unknown[], receipt = true) {
    const sale = { id: "sale-r13", invoiceNumber: "SN13", storeId: "store-r13", status: "posted", saleType: "cash", paymentMethod: "cash", totalPriceDinar: 100, subtotalDinar: 100, saleDate: "2026-12-18" };
    const original = { id: "line-r13", saleId: "sale-r13", storeId: "store-r13", inventoryId: "original-r13", productType: "phone", name: "Original", quantity: 1, returnedQuantity: 0, priceDinar: 100, status: "sold" };
    // Original context, then the real R1 history adapter's item/exchange/return reads.
    mocks.queue.push([sale], [original], [original], [], [], receipt ? [{ direction: "in", amountIQD: 100, amountUSD: 0 }] : [], replacement);
  }

  const validReplacement = { id: "replacement-r13", storeId: "store-r13", name: "Replacement", productType: "phone", status: "in_stock", itemStatus: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 60 };
  const exchangeInput = { saleId: "sale-r13", originalItemId: "line-r13", newInventoryId: "replacement-r13", exchangeDate: "2026-12-18", priceDifferenceDinar: 0 };

  it("rejects an otherwise valid replacement when the sale has no evidenced receipt before any write", async () => {
    queueExchange([validReplacement], false);
    await expect(exchangesRouter.createCaller(context).create(exchangeInput)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("السجل المالي") });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(requireCashTransaction).not.toHaveBeenCalled();
    expect(addJournalEntry).not.toHaveBeenCalled();
    expect(mocks.queries.some(query => query.where.params.includes("replacement-r13"))).toBe(false);
  });

  it("completes the full evidenced replacement, restoring the original once and preserving invoice value without fictional cash", async () => {
    queueExchange([validReplacement]);
    mocks.queue.push([{ id: "original-r13", storeId: "store-r13", productType: "phone", status: "sold", quantity: 1, reservedQuantity: 0 }]);
    const result = await exchangesRouter.createCaller(context).create(exchangeInput);
    expect(result).toEqual({ id: expect.any(String), newItemId: expect.any(String) });
    const writes = mocks.insert.mock.calls.map(([table], index) => ({ table, row: mocks.values.mock.calls[index][0] }));
    expect(writes).toHaveLength(6);
    const movementRows = writes.filter(w=>w.table === schema.inventoryMovements).map(w=>w.row);
    expect(writes.filter(w=>w.row.postingId).map(w=>[w.row.postingId,w.row.eventType])).toEqual(movementRows.map(w=>[w.id,w.movementType]));
    expect(writes.filter(write => write.table === schema.inventoryMovements).map(write => write.row)).toEqual([
      expect.objectContaining({ inventoryItemId: "original-r13", movementType: "in", quantity: 1, storeId: "store-r13", referenceId: result.id }),
      expect.objectContaining({ inventoryItemId: "replacement-r13", movementType: "out", quantity: 1, storeId: "store-r13", referenceId: result.id }),
    ]);
    expect(writes.find(write => write.table === schema.saleItems)?.row).toMatchObject({ id: result.newItemId, saleId: "sale-r13", storeId: "store-r13", inventoryId: "replacement-r13", quantity: 1, priceDinar: 100, purchaseCostDinar: 60 });
    expect(writes.find(write => write.table === schema.exchanges)?.row).toMatchObject({ id: result.id, originalItemId: "line-r13", newItemId: result.newItemId, status: "completed", priceDifferenceDinar: 0 });
    expect(mocks.update).toHaveBeenCalledTimes(5);
    expect(mocks.set.mock.calls.map(([row]) => row)).toEqual([
      { status: "in_stock", saleId: null, itemStatus: "in_stock" },
      { status: "returned", returnedQuantity: 1 },
      expect.objectContaining({ saleItemId: result.newItemId, deviceName: "Replacement" }),
      { status: "sold", saleId: "sale-r13", itemStatus: "sold" },
      expect.objectContaining({ totalPriceDinar: 100, subtotalDinar: 100, invoiceNumber: "SE13" }),
    ]);
    expect(mocks.queries.find(query => query.where.params.includes("replacement-r13"))?.lock).toBe("update");
    expect(mocks.queries.find(query => query.where.params.includes("original-r13"))?.lock).toBe("update");
    expect(mocks.queue).toHaveLength(0);
    expect(requireCashTransaction).not.toHaveBeenCalled();
    expect(addJournalEntry).not.toHaveBeenCalled();
  });

  it("rechecks the full availability predicate under a store-scoped row lock before any inventory or financial write", async () => {
    queueExchange([]); // Found at lookup, no longer eligible at confirmation.
    await expect(exchangesRouter.createCaller(context).create({ saleId: "sale-r13", originalItemId: "line-r13", newInventoryId: "replacement-r13", exchangeDate: "2026-12-18", priceDifferenceDinar: 0 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const query = mocks.queries.find(query => query.where.params.includes("replacement-r13"));
    expect(query).toBeTruthy();
    expect(query.lock).toBe("update");
    expect(query.where.params).toEqual(expect.arrayContaining(["store-r13", "replacement-r13", "in_stock"]));
    expect(query.where.sql).toContain("reserved_quantity");
    expect(query.where.sql).toContain("NOT EXISTS");
    expect(query.where.sql).toContain("item_status");
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each(["phone", "accessory"])("rejects newly fully reserved %s stock without writes", async (productType) => {
    queueExchange([{ id: "replacement-r13", productType, status: "in_stock", quantity: 1, reservedQuantity: 1 }]);
    await expect(exchangesRouter.createCaller(context).create({ saleId: "sale-r13", originalItemId: "line-r13", newInventoryId: "replacement-r13", exchangeDate: "2026-12-18", priceDifferenceDinar: 0 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.queries.find(query => query.where.params.includes("replacement-r13"))?.lock).toBe("update");
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
