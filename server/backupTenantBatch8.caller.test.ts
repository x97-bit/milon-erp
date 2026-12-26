// Batch 8 TEN-02: portable backup import validates every relationship inside the tenant, and the
// product-turnover report no longer joins sale items to sales by id alone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  queue: [] as unknown[][],
  inserted: [] as { table: string; values: any }[],
  deleted: [] as string[],
  selects: [] as { table?: string; where?: any }[],
  joins: [] as { table: any; on: any }[],
  execute: vi.fn(async (_query: unknown): Promise<unknown> => [[], []]),
}));
const tbl = (name: string) => ({ __t: name, id: `${name}.id`, storeId: `${name}.storeId` });

vi.mock("./db", () => {
  const schema: any = {};
  for (const n of ["trash", "inventory", "maintenance", "supplierPurchases", "suppliers", "sales", "saleItems", "supplierPayments",
    "customerPurchases", "purchasePaymentTerms", "externalMaintenance", "returns", "exchanges", "settings", "users", "auditLog",
    // DBP-10 (Batch 9): evidence tables read by the clear-existing guard; empty queue = no posted finance.
    "cashRegisterTransactions", "journalEntries", "debts", "installments", "financialReversals"]) schema[n] = tbl(n);
  const select = vi.fn(() => {
    const rec: any = {};
    h.selects.push(rec);
    const c: any = {};
    for (const n of ["orderBy", "limit", "groupBy", "for"]) c[n] = () => c;
    c.from = (t: any) => { rec.table = t?.__t; return c; };
    c.where = (w: any) => { rec.where = w; return c; };
    c.innerJoin = (t: any, on: any) => { h.joins.push({ table: t, on }); return c; };
    c.then = (res: any, rej: any) => Promise.resolve(h.queue.shift() || []).then(res, rej);
    return c;
  });
  const insert = vi.fn((t: any) => ({ values: vi.fn(async (v: any) => { h.inserted.push({ table: t.__t, values: v }); return {}; }) }));
  const del = vi.fn((t: any) => ({ where: vi.fn(async () => { h.deleted.push(t.__t); return {}; }) }));
  const db: any = { select, insert, delete: del, update: vi.fn(), execute: h.execute };
  db.transaction = async (cb: any) => cb({ select, insert, delete: del, update: db.update, execute: db.execute });
  return { db, schema, queryCache: { get: vi.fn(), set: vi.fn() }, CACHE_TTL: {} };
});
vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  const f = (type: string) => (...args: any[]) => ({ type, args });
  return {
    ...actual,
    eq: f("eq"), ne: f("ne"), and: f("and"), or: f("or"), inArray: f("in"), gte: f("gte"), lte: f("lte"), desc: f("desc"), like: f("like"),
    count: f("count"), countDistinct: f("countDistinct"), isNull: f("isNull"),
    // Preserve real SQL construction so report isolation is checked at execution.
    sql: actual.sql,
  };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, publicProcedure: t.procedure, adminProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireStoreAdmin: () => async ({ next }: any) => next(),
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn(async () => undefined) }));
vi.mock("./imeiGuard", () => ({
  ACTIVE_INVENTORY_STATUSES: [], ACTIVE_PURCHASE_STATUSES: [],
  assertImeiAvailable: vi.fn(), assertImeisAvailable: vi.fn(),
  assertImportedImeisAvailable: vi.fn(async () => undefined), collectImportedActiveImeis: vi.fn(() => []), normalizeImei: (v: any) => v,
}));
vi.mock("./middleware/trpcRateLimit", () => ({
  bulkOperationRateLimit: async ({ next }: any) => next(),
  exportRateLimit: async ({ next }: any) => next(),
}));
vi.mock("./middleware/auditTrail", () => ({
  auditBackupExport: (opts: any) => opts.next(),
  auditBackupImport: (opts: any) => opts.next(),
  auditSaleCreate: (opts: any) => opts.next(),
  auditSaleUpdate: (opts: any) => opts.next(),
  auditSaleDelete: (opts: any) => opts.next(),
  auditSaleBulkDelete: (opts: any) => opts.next(),
  auditSaleItemUpdate: (opts: any) => opts.next(),
  auditSaleItemDelete: (opts: any) => opts.next(),
}));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
vi.mock("./financePostingService", () => ({
  addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn(),
  assertSalesTillOpen: vi.fn(), describeSalesTill: vi.fn(), getLiveTillBalance: vi.fn(),
}));
vi.mock("./inventoryTrashRestore", () => ({ restoreInventoryTrash: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: null })) }));

const { backupDataRouter } = await import("./backupRouter");
const { salesRouter } = await import("./salesRouter");
const ctx = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "A" } };
const importer = () => backupDataRouter.createCaller(ctx as any);

beforeEach(() => {
  h.queue.length = 0; h.inserted.length = 0; h.deleted.length = 0; h.selects.length = 0; h.joins.length = 0;
  h.execute.mockReset().mockResolvedValue([[], []]);
});

const consistent = () => ({
  suppliers: [{ id: "sup-1", storeId: "x" }],
  supplierPurchases: [{ id: "pur-1", supplierId: "sup-1" }],
  supplierPayments: [{ id: "pay-1", supplierId: "sup-1" }],
  inventory: [{ id: "inv-1", purchaseId: "pur-1", supplierId: "sup-1" }],
  sales: [{ id: "sale-1" }],
  saleItems: [{ id: "item-1", saleId: "sale-1", inventoryId: "inv-1", quantity: 2, returnedQuantity: 1, priceDinar: 1000, priceUSD: 0 }],
  returns: [{ id: "ret-1", saleId: "sale-1", saleItemId: "item-1", quantity: 1, refundAmountDinar: 1000, refundAmountUSD: 0, status: "completed" }],
  exchanges: [{ id: "ex-1", saleId: "sale-1", originalItemId: "item-1", newItemId: null }],
});

describe("TEN-02: backup import validates relationships before writing", () => {
  it("imports a consistent file", async () => {
    await expect(importer().import({ data: consistent(), clearExisting: false } as any)).resolves.toMatchObject({ success: true });
    expect(h.inserted.length).toBe(8);
    expect(h.inserted.find(row => row.table === "saleItems")?.values).toMatchObject({ storeId: "store-a", quantity: 2, returnedQuantity: 1, priceDinar: 1000 });
    expect(h.inserted.find(row => row.table === "returns")?.values).toMatchObject({ storeId: "store-a", quantity: 1, refundAmountDinar: 1000, status: "completed" });
  });

  it("rejects a return whose imported line omits its returned counter, without any writes", async () => {
    const data: any = consistent();
    delete data.saleItems[0].returnedQuantity;
    await expect(importer().import({ data, clearExisting: false } as any)).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("saleItems.returnedQuantity/evidence") });
    expect(h.inserted).toHaveLength(0);
    expect(h.deleted).toHaveLength(0);
  });

  it("rejects a sale item that points at a sale which is not in the file or the caller's store, and writes nothing", async () => {
    const data: any = consistent();
    data.saleItems = [{ id: "item-1", saleId: "FOREIGN-SALE", inventoryId: "inv-1" }];
    data.returns = []; data.exchanges = [];
    h.queue.push([]); // store-scoped lookup finds nothing
    await expect(importer().import({ data, clearExisting: false } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.inserted).toHaveLength(0);
    expect(h.deleted).toHaveLength(0);
  });

  it("looks missing parents up only inside the caller's store", async () => {
    const data: any = { saleItems: [{ id: "item-9", saleId: "sale-existing", inventoryId: "inv-existing" }] };
    h.queue.push([{ id: "sale-existing" }], [{ id: "inv-existing" }]);
    await expect(importer().import({ data, clearExisting: false } as any)).resolves.toMatchObject({ success: true });
    const lookups = h.selects.filter((s) => s.table === "sales" || s.table === "inventory");
    expect(lookups.length).toBeGreaterThan(0);
    for (const l of lookups) expect(JSON.stringify(l.where)).toContain("store-a");
  });

  it("does not accept stored parents when the import clears existing data (they are about to be deleted)", async () => {
    const data: any = { saleItems: [{ id: "item-9", saleId: "sale-existing", inventoryId: "inv-existing" }] };
    h.queue.push([{ id: "sale-existing" }], [{ id: "inv-existing" }]);
    await expect(importer().import({ data, clearExisting: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.deleted).toHaveLength(0);
    expect(h.inserted).toHaveLength(0);
  });

  it("rejects a required relationship that is empty or not a string", async () => {
    await expect(importer().import({ data: { saleItems: [{ id: "i", saleId: "", inventoryId: "inv" }], inventory: [{ id: "inv" }] }, clearExisting: false } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(importer().import({ data: { returns: [{ id: "r", saleId: 5, saleItemId: "x" }] }, clearExisting: false } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.inserted).toHaveLength(0);
  });

  it("keeps the purchase-from-customer sentinel valid", async () => {
    const data: any = { supplierPurchases: [{ id: "pur-c", supplierId: "__customer__" }], inventory: [{ id: "inv-c", purchaseId: "pur-c", supplierId: "__customer__" }] };
    await expect(importer().import({ data, clearExisting: true } as any)).resolves.toMatchObject({ success: true });
  });

  it("rejects poisoned maintenance, payment-term and customer-purchase parents", async () => {
    for (const data of [
      { maintenance: [{ id: "m", purchaseId: "FOREIGN" }] },
      { purchasePaymentTerms: [{ id: "t", purchaseId: "FOREIGN" }] },
      { customerPurchases: [{ id: "c", purchaseId: "FOREIGN" }] },
      { exchanges: [{ id: "e", saleId: "s", originalItemId: "i" }], sales: [{ id: "s" }] },
    ]) {
      h.queue.push([]);
      await expect(importer().import({ data, clearExisting: false } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(h.inserted).toHaveLength(0);
  });
});

describe("TEN-02: product turnover report joins sales inside the same store", () => {
  it("all three report queries join sale and return facts inside the caller's store", async () => {
    // Turnover now shares historicalProductReport rather than three inline joins.
    const result = await salesRouter.createCaller(ctx as any).productTurnover({
      dateFrom: "2026-09-01", dateTo: "2026-09-30", productType: "phone", limit: 5,
    });
    expect(result).toEqual({ topSellers: [], topProfit: [], stats: {
      uniqueProducts: 0, totalUnitsSold: 0, totalRevenueDinar: 0, totalProfitDinar: 0,
    } });
    expect(h.execute).toHaveBeenCalledTimes(3);
    const queries = h.execute.mock.calls.map(([query]) => new MySqlDialect().sqlToQuery(query as any));
    for (const { sql, params } of queries) {
      const text = sql.replace(/\s+/g, " ");
      expect(text).toContain("si.sale_id = s.id AND si.store_id = s.store_id");
      expect(text).toContain("a.allocatedRevenueDinar AS revenueDinar");
      expect(text).toContain(") a WHERE a.productType = ?");
      expect(text).toContain("WHERE s.store_id = ? AND s.status = 'posted'");
      expect(text).toContain("UNION ALL");
      expect(text).toContain("JOIN sale_items si ON si.id = r.saleItemId AND si.sale_id = r.saleId AND si.store_id = r.store_id");
      expect(text).toContain("JOIN sales s ON s.id = r.saleId AND s.store_id = r.store_id");
      expect(text).toContain("WHERE r.store_id = ? AND r.status = 'completed' AND s.status = 'posted'");
      expect(params).toEqual([
        "store-a", "store-a", "2026-09-01", "2026-09-30", "phone",
        "store-a", "phone", "2026-09-01", "2026-09-30",
        ...(text.includes(" LIMIT ?") ? [5] : []),
      ]);
    }
    expect(queries[0].sql).toContain("ORDER BY totalQuantitySold DESC");
    expect(queries[1].sql).toContain("ORDER BY totalProfitDinar DESC");
    expect(queries[2].sql).toContain("COUNT(DISTINCT e.productName) AS uniqueProducts");
  });
});
