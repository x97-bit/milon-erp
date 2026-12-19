// Batch 9 DBP-10: a portable clear-existing import must not delete operational rows in a store
// that already holds posted money evidence the portable file cannot carry.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";
const h = vi.hoisted(() => ({
  queue: new Map<string, unknown[]>(),
  inserted: [] as { table: string; values: any }[],
  deleted: [] as string[],
  selects: [] as { table?: string; where?: any }[],
  order: [] as string[],
}));
const lockSpy = vi.hoisted(() => vi.fn(async () => { h.order.push("lock"); }));
const tbl = (name: string) => ({ __t: name, id: `${name}.id`, storeId: `${name}.storeId` });
vi.mock("./db", () => {
  const schema: any = {};
  for (const n of ["trash", "inventory", "maintenance", "supplierPurchases", "suppliers", "sales", "saleItems", "supplierPayments",
    "customerPurchases", "purchasePaymentTerms", "externalMaintenance", "returns", "exchanges", "settings", "users", "auditLog", "stores",
    "cashRegisterTransactions", "journalEntries", "debts", "installments", "financialReversals"]) schema[n] = tbl(n);
  const select = vi.fn(() => {
    const rec: any = {};
    h.selects.push(rec);
    const c: any = {};
    for (const n of ["orderBy", "limit", "groupBy", "for"]) c[n] = () => c;
    c.from = (t: any) => { rec.table = t?.__t; h.order.push(`select:${t?.__t}`); return c; };
    c.where = (w: any) => { rec.where = w; return c; };
    c.then = (res: any, rej: any) => Promise.resolve(h.queue.get(rec.table) || []).then(res, rej);
    return c;
  });
  const insert = vi.fn((t: any) => ({ values: vi.fn(async (v: any) => { h.inserted.push({ table: t.__t, values: v }); return {}; }) }));
  const del = vi.fn((t: any) => ({ where: vi.fn(async () => { h.deleted.push(t.__t); h.order.push(`delete:${t.__t}`); return {}; }) }));
  const db: any = { select, insert, delete: del, update: vi.fn(), execute: vi.fn(async () => [[], []]) };
  db.transaction = async (cb: any) => cb({ select, insert, delete: del, update: db.update, execute: db.execute });
  return { db, schema, queryCache: { get: vi.fn(), set: vi.fn() }, CACHE_TTL: {} };
});
vi.mock("drizzle-orm", () => {
  const f = (type: string) => (...args: any[]) => ({ type, args });
  return {
    eq: f("eq"), ne: f("ne"), and: f("and"), or: f("or"), inArray: f("in"), gte: f("gte"), lte: f("lte"), desc: f("desc"), like: f("like"),
    count: f("count"), countDistinct: f("countDistinct"), isNull: f("isNull"),
    sql: Object.assign(() => ({ type: "sql", as: () => ({ type: "sql" }) }), { raw: () => ({ type: "sql" }), join: () => ({ type: "sql" }) }),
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
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: lockSpy }));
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
}));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
vi.mock("./inventoryTrashRestore", () => ({ restoreInventoryTrash: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: null })) }));
const { backupDataRouter } = await import("./backupRouter");
const ctx = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "A" } };
const importer = () => backupDataRouter.createCaller(ctx as any);
const file = () => ({ suppliers: [{ id: "sup-1" }], supplierPurchases: [{ id: "pur-1", supplierId: "sup-1" }] });
beforeEach(() => { h.queue.clear(); h.inserted.length = 0; h.deleted.length = 0; h.selects.length = 0; h.order.length = 0; lockSpy.mockClear(); });

describe("DBP-10: clear-existing import refuses a store with posted money evidence", () => {
  it.each([
    ["cashRegisterTransactions"], ["journalEntries"], ["debts"], ["installments"], ["financialReversals"],
  ])("refuses with PRECONDITION_FAILED when %s rows exist, and deletes or writes nothing", async (evidence) => {
    h.queue.set(evidence, [{ id: "posted-1" }]);
    await expect(importer().import({ data: file(), clearExisting: true } as any))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.deleted).toEqual([]);
    expect(h.inserted).toEqual([]);
  });
  it("checks evidence only for the caller's store, under the store finance lock, before any delete", async () => {
    await expect(importer().import({ data: file(), clearExisting: true } as any)).resolves.toMatchObject({ success: true });
    expect(lockSpy).toHaveBeenCalledWith("store-a", expect.anything());
    const evidence = h.selects.filter((s) => ["cashRegisterTransactions", "journalEntries", "debts", "installments", "financialReversals"].includes(s.table!));
    expect(evidence.map((s) => s.table).sort()).toEqual(["cashRegisterTransactions", "debts", "financialReversals", "installments", "journalEntries"]);
    for (const s of evidence) expect(JSON.stringify(s.where)).toContain("store-a");
    const firstDelete = h.order.findIndex((o) => o.startsWith("delete:"));
    expect(h.order.indexOf("lock")).toBeGreaterThanOrEqual(0);
    expect(h.order.indexOf("lock")).toBeLessThan(firstDelete);
    for (const s of evidence) expect(h.order.indexOf(`select:${s.table}`)).toBeLessThan(firstDelete);
  });
  it("still clears and imports a store with no posted finance (fresh-store migration)", async () => {
    await expect(importer().import({ data: file(), clearExisting: true } as any)).resolves.toMatchObject({ success: true, imported: { suppliers: 1, purchases: 1 } });
    expect(h.deleted).toContain("supplierPayments");
    expect(h.inserted.map((i) => i.values.storeId)).toEqual(["store-a", "store-a"]);
  });
  it("does not run the evidence check for an additive import (nothing is deleted)", async () => {
    h.queue.set("journalEntries", [{ id: "posted-1" }]);
    await expect(importer().import({ data: file(), clearExisting: false } as any)).resolves.toMatchObject({ success: true });
    expect(h.deleted).toEqual([]);
    expect(h.selects.some((s) => s.table === "journalEntries")).toBe(false);
  });
});
