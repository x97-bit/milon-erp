import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * Batch 9 DBP-09: inventory.listAvailable can filter by product type in SQL, so
 * the maintenance spare-part picker no longer downloads the whole store. Real SQL
 * on an allowlisted loopback *_test database with synthetic rows only. Without
 * input the result is the same full available list as before (POS/Loyalty).
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireStoreAdmin: () => async ({ next }: any) => next(),
}));
const A = "b9-dbp09-a", B = "b9-dbp09-b";
const ctx = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
describe.skipIf(!target)("DBP-09 listAvailable type filter on allowlisted local MySQL", () => {
  let inv: any;
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const S = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 2 }); holder.db = drizzle(holder.pool, { schema: S, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    await q("DELETE FROM inventory WHERE store_id IN (?,?)", [A, B]);
    const rows: unknown[][] = [
      ["b9i-phone", A, "phone", "Synthetic phone", 1, "in_stock"],
      ["b9i-part", A, "spare_part", "Synthetic screen", 3, "in_stock"],
      ["b9i-part-empty", A, "spare_part", "Synthetic empty part", 0, "in_stock"],
      ["b9i-part-sold", A, "spare_part", "Synthetic sold part", 1, "sold"],
      ["b9i-acc", A, "accessory", "Synthetic charger", 2, "in_stock"],
      ["b9i-part-b", B, "spare_part", "Other store part", 5, "in_stock"],
    ];
    for (const r of rows) await q("INSERT INTO inventory (id,store_id,product_type,name,quantity,status) VALUES (?,?,?,?,?,?)", r);
    inv = (await import("./inventoryRouter")).inventoryRouter.createCaller(ctx(A) as any);
  });
  afterAll(async () => {
    await q("DELETE FROM inventory WHERE store_id IN (?,?)", [A, B]).catch(() => undefined);
    await holder.pool?.end();
  });
  it("returns only this store's available spare parts when productType is given", async () => {
    const parts = await inv.listAvailable({ productType: "spare_part" });
    expect(parts.map((r: any) => r.id)).toEqual(["b9i-part"]);
  });
  it("keeps the unfiltered call unchanged for the POS and loyalty pickers", async () => {
    const all = await inv.listAvailable();
    expect(all.map((r: any) => r.id).sort()).toEqual(["b9i-acc", "b9i-part", "b9i-phone"]);
  });
});
