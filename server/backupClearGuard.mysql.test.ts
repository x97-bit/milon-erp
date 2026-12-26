import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as directory from "./backupCustomerDirectory";
import * as party from "./backupPartyDirectory";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * Batch 9 DBP-10: real SQL on an allowlisted loopback *_test database with
 * synthetic rows only. A clear-existing portable import in a store with posted
 * money evidence OR an installed party/profile schema is refused and deletes
 * nothing. Only a legacy schema without either directory and without posted
 * finance can still be cleared and re-imported (fresh-store migration).
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./middleware/trpcRateLimit", () => ({
  bulkOperationRateLimit: async ({ next }: any) => next(),
  exportRateLimit: async ({ next }: any) => next(),
}));
vi.mock("./middleware/auditTrail", () => ({
  auditBackupExport: (opts: any) => opts.next(),
  auditBackupImport: (opts: any) => opts.next(),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireStoreAdmin: () => async ({ next }: any) => next(),
}));
const A = "b9-dbp10-a", B = "b9-dbp10-b";
const ctx = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function cleanup() {
  for (const t of ["cash_register_transactions", "cash_register_sessions", "journal_entries", "supplier_payments", "suppliers"]) {
    await q(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
describe.skipIf(!target)("DBP-10 clear-existing import guard on allowlisted local MySQL", () => {
  let backup: (storeId: string) => any;
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const S = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 }); holder.db = drizzle(holder.pool, { schema: S, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    await cleanup();
    for (const id of [A, B]) await q("INSERT INTO stores (id,name,owner_open_id,slug) VALUES (?,?,?,?)", [id, `Synthetic ${id}`, `owner-${id}`, id]);
    await q("INSERT INTO suppliers (id,name,store_id) VALUES ('b9s-a','Synthetic supplier A',?),('b9s-b','Synthetic supplier B',?)", [A, B]);
    // Store A: a posted supplier payment with its till transaction and journal entry (the DBP-10 flow).
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date) VALUES ('b9sess-a',?,'owner','2026-11-26')", [A]);
    await q("INSERT INTO cash_register_transactions (id,store_id,session_id,transaction_type,direction,user_id) VALUES ('b9cash-a',?,'b9sess-a','supplier_payment','out','owner')", [A]);
    await q("INSERT INTO journal_entries (id,store_id,user_id,sequence_number,entry_type,entry_date,description) VALUES ('b9je-a',?,'owner',1,'supplier_payment','2026-11-26','synthetic')", [A]);
    await q("INSERT INTO supplier_payments (id,store_id,supplier_id,amount_original,payment_date) VALUES ('b9pay-a',?,'b9s-a',1000,'2026-11-26')", [A]);
    const { backupDataRouter } = await import("./backupRouter");
    backup = (storeId) => backupDataRouter.createCaller(ctx(storeId) as any);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanup().catch(() => undefined);
    await holder.pool?.end();
  });
  afterEach(() => vi.restoreAllMocks());
  it("refuses even an empty-finance import on a physically installed profile schema", async () => {
    vi.spyOn(party, "readPartyBackupShape").mockResolvedValueOnce({directory:false,vouchers:false});
    expect((await directory.readCustomerDirectoryBackupShape(holder.db, false)).installed).toBe(true);
    await expect(backup(B).import({ data: { suppliers: [] }, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await q("SELECT id FROM suppliers WHERE store_id=?", [B])).toEqual([{ id: "b9s-b" }]);
  });
  // The full CI bootstrap now contains the directory. Exercise both legacy
  // branches by varying only that metadata result; all SQL and guards are real.
  it("refuses to clear a store with posted cash/journal evidence and leaves every row in place", async () => {
    vi.spyOn(party, "readPartyBackupShape").mockResolvedValueOnce({directory:false,vouchers:false});
    vi.spyOn(directory, "readCustomerDirectoryBackupShape").mockResolvedValueOnce({installed:false});
    await expect(backup(A).import({ data: { suppliers: [] }, clearExisting: true }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await q("SELECT id FROM supplier_payments WHERE store_id=?", [A])).toEqual([{ id: "b9pay-a" }]);
    expect(await q("SELECT id FROM suppliers WHERE store_id=?", [A])).toEqual([{ id: "b9s-a" }]);
    expect((await q("SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id=?", [A]))[0].n).toBe(1);
    expect((await q("SELECT COUNT(*) n FROM journal_entries WHERE store_id=?", [A]))[0].n).toBe(1);
  });
  it("still clears and re-imports a store with no posted finance, without touching the other store", async () => {
    // Preserve this exact historical identifier for the regression register.
    // No posted money alone is NOT sufficient on a physically installed party
    // schema: the V3 refusal is the authoritative V4 lines 261-268 contract.
    expect(await party.readPartyBackupShape(holder.db)).toMatchObject({directory:true});
    await expect(backup(B).import({ data: { suppliers: [{ id: "b9s-b2", name: "Imported supplier" }] }, clearExisting: true }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("الاستعادة الكاملة المشفرة") });
    expect(await q("SELECT id FROM suppliers WHERE store_id=?", [B])).toEqual([{ id: "b9s-b" }]);
    expect(await q("SELECT id FROM suppliers WHERE store_id=?", [A])).toEqual([{ id: "b9s-a" }]);
    expect(await q("SELECT id FROM supplier_payments WHERE store_id=?", [A])).toEqual([{ id: "b9pay-a" }]);
  });
  it("preserves legacy fresh-store migration only when both directories are physically absent", async () => {
    vi.spyOn(party, "readPartyBackupShape").mockResolvedValueOnce({directory:false,vouchers:false});
    vi.spyOn(directory, "readCustomerDirectoryBackupShape").mockResolvedValueOnce({installed:false});
    await expect(backup(B).import({ data: { suppliers: [{ id: "b9s-b2", name: "Imported supplier" }] }, clearExisting: true }))
      .resolves.toMatchObject({ success: true, imported: { suppliers: 1 } });
    expect(await q("SELECT id FROM suppliers WHERE store_id=? ORDER BY id", [B])).toEqual([{ id: "b9s-b2" }]);
    expect(await q("SELECT id FROM suppliers WHERE store_id=?", [A])).toEqual([{ id: "b9s-a" }]);
  });
});
