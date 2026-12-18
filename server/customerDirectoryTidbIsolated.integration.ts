import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const expected = "mysql://xm_profile_lab:synthetic-local-only@127.0.0.1:3349/xm_profile_20261211_test";
if (process.env.NODE_ENV !== "test" || process.env.TIDB_DIRECTORY_RUN !== "1" || process.env.TIDB_DIRECTORY_TEST_DATABASE_URL !== expected || process.env.DATABASE_URL) {
  throw new Error("Only the exactly authorized clean-environment disposable loopback TiDB directory lab is allowed");
}
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => {
    const value = holder.db[key]; return typeof value === "function" ? value.bind(holder.db) : value;
  } }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 }, metricsCollector: { recordRequest: () => undefined, recordError: () => undefined },
}));
vi.mock("./auth", () => ({ isSessionActive: async () => true, credentialVersion: () => "fixture", credentialsMatch: () => true, logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));
const prefix = `tidb-dir-${randomUUID().slice(0, 8)}`;
const A = `${prefix}-a`, B = `${prefix}-b`;
let router: typeof import("./customerDirectoryRouter")["customerDirectoryRouter"];
const caller = (storeId = A) => router.createCaller({ req: {} as any, res: {} as any, user: { userId: `${prefix}-owner`, storeId, role: "store_admin", name: "Synthetic owner" } });
async function q(text: string, values: unknown[] = []) { return (await holder.pool.query(text, values))[0] as any[]; }

beforeAll(async () => {
  const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
  holder.pool = mysql.createPool({ uri: expected, connectionLimit: 12 }); holder.db = drizzle(holder.pool, { schema, mode: "default" });
  const [target] = await q("SELECT DATABASE() AS db,VERSION() AS version,@@port AS port,@@transaction_isolation AS isolation,@@tidb_txn_mode AS txnMode");
  expect(target.db).toBe("xm_profile_20261211_test"); expect(target.port).toBe(3349); expect(target.version).toContain("TiDB");
  console.log("TIDB_DIRECTORY_TARGET", JSON.stringify({ ...target, prefix }));
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  ({ customerDirectoryRouter: router } = await import("./customerDirectoryRouter"));
  for (const storeId of [A, B]) await q("INSERT INTO stores(id,name,slug,owner_open_id) VALUES(?,?,?,?)", [storeId, prefix, storeId, `${prefix}-owner`]);
});
afterAll(async () => {
  // The supervisor stops and removes the ENTIRE newly owned disposable TiDB store.
  // No unsupported full-scan mocktikv DELETE is substituted for application SQL.
  if (holder.pool) await holder.pool.end(); vi.unstubAllEnvs();
});

describe("actual directory router on fresh local TiDB storage", () => {
  it("ten simultaneous exact create keys yield one committed profile", async () => {
    const input = { name: `${prefix}-same-name`, phone: "07700000000", requestId: `${prefix}-same-key` };
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => caller().create(input)));
    console.log("TIDB_DIRECTORY_TEN_WAY", JSON.stringify(results));
    expect(results.map(r => r.status)).toEqual(Array(10).fill("fulfilled"));
    const values = results.map(r => (r as PromiseFulfilledResult<any>).value);
    expect(new Set(values.map(row => row.id)).size).toBe(1);
    expect(new Set(values.map(row => row.publicCode)).size).toBe(1);
    const rows = await q("SELECT id,payload_hash FROM store_customers WHERE store_id=? AND request_key_hash=SHA2(?,256)", [A, input.requestId]);
    expect(rows).toHaveLength(1); expect(rows[0].id).toBe(values[0].id);
    await expect(caller().create({ ...input, name: `${prefix}-different` })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await caller().create(input)).toEqual(values[0]);
  });
  it("concurrent mismatched payloads commit one owner and deny one conflict", async () => {
    const common = { phone: "07700000000", requestId: `${prefix}-mismatch` };
    const results = await Promise.allSettled([caller().create({ ...common, name: `${prefix}-first` }), caller().create({ ...common, name: `${prefix}-second` })]);
    console.log("TIDB_DIRECTORY_MISMATCH", JSON.stringify(results));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
    expect((results.find(r => r.status === "rejected") as PromiseRejectedResult).reason.code).toBe("CONFLICT");
  });
  it("same shared phone and foreign store never claim an existing directory profile", async () => {
    const input = { name: `${prefix}-shared`, phone: "07700000000" };
    const a = await caller().create({ ...input, requestId: `${prefix}-share-a` });
    const b = await caller().create({ ...input, requestId: `${prefix}-share-b` });
    const foreign = await caller(B).create({ ...input, requestId: `${prefix}-share-a` });
    expect(new Set([a.id, b.id, foreign.id]).size).toBe(3);
    expect((await caller().search({ query: input.name })).items.map(r => r.id).sort()).toEqual([a.id, b.id].sort());
  });
  it("actual partial sale, exact selected profile debt and later payment commit together", async () => {
    const { salesRouter } = await import("./salesRouter"); const { debtRouter } = await import("./debtRouter");
    const { businessDate } = await import("../shared/businessDate"); const day = businessDate();
    const context = { req: {} as any, res: {} as any, user: { userId: `${prefix}-owner`, storeId: A, role: "store_admin" as const, name: "Synthetic owner" } };
    const customer = await caller().create({ name: `${prefix}-sale-profile`, phone: "07700000000", requestId: `${prefix}-sale-request` });
    await q("INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES(?,?,?,?,'open')", [`${prefix}-till`, A, `${prefix}-owner`, day]);
    const inventoryId = `${prefix}-inventory`;
    await q("INSERT INTO inventory(id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES(?,?,?,'phone',1,'in_stock','new',40000,40000)", [inventoryId, A, prefix]);
    const sale = await salesRouter.createCaller(context).create({ sellerName: prefix, customerName: "", saleDate: day, saleType: "partial", paymentMethod: "cash", paidNow: 30000, customerProfileId: customer.id, warrantyDays: 0,
      items: [{ inventoryId, productType: "phone", name: prefix, quantity: 1, priceDinar: 100000, priceUSD: 0 }] });
    const [saved] = await q("SELECT customer_profile_id,linked_debt_id,totalPriceDinar FROM sales WHERE id=?", [sale.id]);
    expect(saved).toMatchObject({ customer_profile_id: customer.id, totalPriceDinar: 100000 });
    const [account] = await q("SELECT customer_profile_id,total_amount,remaining_amount FROM debts WHERE id=?", [saved.linked_debt_id]);
    expect(account).toMatchObject({ customer_profile_id: customer.id, total_amount: "70000.00", remaining_amount: "70000.00" });
    const payment = await debtRouter.createCaller(context).recordPayment({ debtId: saved.linked_debt_id, customerProfileId: customer.id, amount: 20000, paymentDate: day, paymentMethod: "cash" });
    const [paid] = await q("SELECT remaining_amount FROM debts WHERE id=?", [saved.linked_debt_id]); expect(paid.remaining_amount).toBe("50000.00");
    console.log("TIDB_ACTUAL_SALE_PAYMENT", JSON.stringify({ sale: sale.id, selectedProfile: customer.id, financed: 70000, payment: payment.id, remaining: 50000 }));
  });

});
