import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * REAL SQL, synthetic-only. No application DATABASE_URL, dotenv, migration,
 * service startup, deployment, external calls, or database reset.
 * Run from source with a clean environment (never source an existing .env):
 * env -i PATH="$PATH" HOME=/home/ubuntu LANG=C.UTF-8 TZ=Asia/Baghdad CI=1 \
 *   NODE_ENV=test PROFILED_SALE_RUN=1 \
 *   PROFILED_SALE_TEST_DATABASE_URL='mysql://xm_profile_lab:synthetic-local-only@127.0.0.1:3349/xm_profile_20261211_test' \
 *   node node_modules/vitest/vitest.mjs run server/profiledSaleReal.integration.ts \
 *   --config vitest.integration.config.ts --maxWorkers=1 --no-file-parallelism
 *
 * ONLY the DB wiring/cache/metrics and non-financial audit/notification sinks
 * are replaced. Drizzle transactions, MySQL row locks, permissions, store
 * ownership, till, accounting period, journal, inventory and money math are real.
 * Router-generated IDs are intentionally untouched; every generated row belongs
 * to this run's exact prof-e2e-* store bucket or its debt/sale children.
 */
function assertSyntheticTarget(environment: NodeJS.ProcessEnv): string {
  if (environment.PROFILED_SALE_RUN !== "1" || environment.NODE_ENV !== "test") {
    throw new Error("Requires PROFILED_SALE_RUN=1 and NODE_ENV=test in a clean environment.");
  }
  const forbidden = Object.keys(environment).filter(key =>
    key !== "PROFILED_SALE_TEST_DATABASE_URL" &&
    /^(DATABASE_URL|REPORTS_TEST_DATABASE_URL|MYSQL.*|DB_HOST|DB_PORT|DB_NAME|DB_USER|DB_PASSWORD|REDIS.*|BUILT_IN_FORGE.*|AWS_.*|S3_.*|SMTP_.*|PLATFORM_.*|JWT_SECRET)$/.test(key));
  if (forbidden.length) throw new Error(`Ambient database/service settings forbidden: ${forbidden.join(", ")}`);
  const value = environment.PROFILED_SALE_TEST_DATABASE_URL || "";
  let target: URL;
  try { target = new URL(value); } catch { throw new Error("An explicit synthetic MySQL URL is required."); }
  if (target.protocol !== "mysql:" || target.hostname !== "127.0.0.1" || target.port !== "3349" ||
      target.pathname !== "/xm_profile_20261211_test" || target.username !== "xm_profile_lab" ||
      target.password !== "synthetic-local-only" || target.search || target.hash) {
    throw new Error("Only the exactly authorized 127.0.0.1:3349/xm_profile_20261211_test lab is allowed.");
  }
  return value;
}
const url = assertSyntheticTarget(process.env);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => {
    const value = holder.db[key];
    return typeof value === "function" ? value.bind(holder.db) : value;
  } }),
  schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => null, set: async () => undefined, invalidate: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: { recordRequest: () => undefined, recordError: () => undefined },
}));
vi.mock("./auth", async original => ({
  ...await original<typeof import("./auth")>(), logAuditEvent: async () => undefined,
}));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));

const prefix = `loyalty-e2e-${randomUUID().slice(0, 8)}-`;
const id = (suffix: string) => `${prefix}${suffix}`;
const A = id("store-a"), B = id("store-b");
const name = id("same-name"), phone = "07700000000";
const context = (storeId = A, role: "store_admin" | "user" = "store_admin") => ({
  req: {} as any, res: {} as any,
  user: { userId: id(role === "user" ? "denied-user" : `owner-${storeId === A ? "a" : "b"}`), storeId, role, name: id("owner") },
});
let day = "";
let salesRouter: typeof import("./salesRouter")["salesRouter"];
let debtRouter: typeof import("./debtRouter")["debtRouter"];
let directoryRouter: typeof import("./customerDirectoryRouter")["customerDirectoryRouter"];
let profileA: any, profileB: any, foreign: any, noPhoneA: any, noPhoneB: any;
const sales = (storeId = A) => salesRouter.createCaller(context(storeId));
const debts = (storeId = A) => debtRouter.createCaller(context(storeId));
const directory = (storeId = A) => directoryRouter.createCaller(context(storeId));
const scopedTables = ["sale_items", "sales", "inventory_movements", "inventory", "debts", "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods", "store_customers", "loyalty_settings", "loyalty_customers", "points_transactions", "warranties", "returns", "exchanges", "spin_log", "stores"];
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await holder.pool.query(text, params))[0] as T[];
}
async function cleanup() {
  // Exact owned stores, never a prefix-wide DELETE or any non-synthetic bucket.
  if (!A.startsWith(prefix) || !B.startsWith(prefix)) throw new Error("Synthetic scope lost.");
  for (const table of ["debt_payments", "debt_transactions"]) {
    await q(`DELETE FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A, B]);
  }
  for (const table of scopedTables.filter(table => table !== "stores")) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM user_permissions WHERE user_id=?", [id("denied-user")]);
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
async function snapshot() {
  const result: Record<string, any[]> = {};
  for (const table of scopedTables) {
    result[table] = await q(`SELECT * FROM ${table} WHERE ${table === "stores" ? "id" : "store_id"} IN (?,?) ORDER BY ${table === "journal_sequences" ? "store_id" : "id"}`, [A, B]);
  }
  for (const table of ["debt_transactions", "debt_payments"]) {
    result[table] = await q(`SELECT * FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?)) ORDER BY id`, [A, B]);
  }
  return result;
}
async function assertRejectedUnchanged(action: () => Promise<unknown>, code: string) {
  const before = await snapshot();
  await expect(action()).rejects.toMatchObject({ code });
  expect(await snapshot()).toEqual(before);
}
async function stock(suffix: string, storeId = A) {
  const key = id(suffix);
  await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?,'phone',1,'in_stock','new',40000,40000)", [key, storeId, id(`synthetic-${suffix}`)]);
  return key;
}
function input(inventoryId: string, customerProfileId: string | null | undefined = profileA.id, patch: Record<string, unknown> = {}) {
  return {
    sellerName: id("seller"), customerName: "", saleDate: day,
    saleType: "partial" as const, paymentMethod: "cash" as const, paidNow: 30000,
    customerProfileId, warrantyDays: 0,
    items: [{ inventoryId, productType: "phone" as const, name: id("synthetic-phone"), quantity: 1, priceDinar: 100000, priceUSD: 0 }],
    ...patch,
  };
}
async function make(suffix: string, profile = profileA, type: "cash" | "credit" | "partial" = "partial", storeId = A, patch: Record<string, unknown> = {}) {
  const inventoryId = await stock(suffix, storeId);
  const created = await sales(storeId).create(input(inventoryId, profile?.id ?? null, { saleType: type, paidNow: type === "partial" ? 30000 : undefined, ...patch }) as any);
  const sale = await sales(storeId).getById(created.id);
  expect(sale).not.toBeNull();
  return sale!;
}
async function accountEvidence(debtId: string, total: number, paid = 0, profile = profileA, storeId = A) {
  const rows = await q("SELECT * FROM debts WHERE id=? AND store_id=?", [debtId, storeId]);
  expect(rows).toHaveLength(1);
  const row = rows[0];
  expect(row).toMatchObject({ customer_profile_id: profile.id, customer_name: profile.name, customer_phone: profile.phone,
    direction: "receivable", currency: "IQD", total_amount: total.toFixed(2), paid_amount: paid.toFixed(2), remaining_amount: (total - paid).toFixed(2) });
  const [tx] = await q("SELECT COALESCE(SUM(amount),0) AS n FROM debt_transactions WHERE debt_id=?", [debtId]);
  const [pay] = await q("SELECT COALESCE(SUM(amount),0) AS n FROM debt_payments WHERE debt_id=?", [debtId]);
  expect(Number(tx.n) + Number(row.legacy_opening_total_amount || 0)).toBe(total);
  expect(Number(pay.n)).toBe(paid);
  return row;
}
async function saleEvidence(sale: any, profile: any, financed: number, storeId = A) {
  const [row] = await q("SELECT * FROM sales WHERE id=? AND store_id=?", [sale.id, storeId]);
  expect(row).toMatchObject({ customer_profile_id: profile.id, customerName: profile.name, customerPhone: profile.phone, totalPriceDinar: 100000, linked_debt_id: sale.linkedDebtId });
  if (financed) {
    const transactions = await q("SELECT dt.debt_id,dt.sale_id,dt.amount,d.customer_profile_id,d.store_id FROM debt_transactions dt JOIN debts d ON d.id=dt.debt_id WHERE dt.sale_id=?", [sale.id]);
    expect(transactions).toEqual([{ debt_id: sale.linkedDebtId, sale_id: sale.id, amount: financed.toFixed(2), customer_profile_id: profile.id, store_id: storeId }]);
  } else {
    expect(sale.linkedDebtId).toBeNull();
    expect(await q("SELECT * FROM debt_transactions WHERE sale_id=?", [sale.id])).toHaveLength(0);
  }
  const [journal] = await q("SELECT COUNT(*) AS n,COALESCE(SUM(debit_amount_iqd),0) AS n_money FROM journal_entries WHERE store_id=? AND reference_id=? AND entry_type='sale'", [storeId, sale.id]);
  expect(Number(journal.n)).toBe(1); expect(Number(journal.n_money)).toBe(100000);
  const [stockRow] = await q("SELECT quantity,status FROM inventory WHERE id=? AND store_id=?", [sale.items[0].inventoryId, storeId]);
  // Serialized phone quantity remains one; its sold status prevents resale.
  expect(stockRow).toMatchObject({ quantity: 1, status: "sold" });
}
async function legacyRows() {
  const created = await debts().create({ customerName: name, customerPhone: phone, totalAmount: 50000, currency: "IQD", notes: id("older-null-account") });
  await q("INSERT INTO sales (id,store_id,invoiceNumber,sellerName,customerName,customerPhone,saleDate,totalPriceDinar,sale_type,linked_debt_id) VALUES (?,?,?,?,?,?,?,50000,'credit',?)", [id("legacy-sale"), A, prefix, id("legacy-seller"), name, phone, day, created.id]);
  return { debtId: created.id, saleId: id("legacy-sale"), rows: {
    debt: await q("SELECT * FROM debts WHERE id=?", [created.id]),
    sale: await q("SELECT * FROM sales WHERE id=?", [id("legacy-sale")]),
    tx: await q("SELECT * FROM debt_transactions WHERE debt_id=?", [created.id]),
  } };
}
async function assertLegacyIntact(legacy: Awaited<ReturnType<typeof legacyRows>>) {
  expect(await q("SELECT * FROM debts WHERE id=?", [legacy.debtId])).toEqual(legacy.rows.debt);
  expect(await q("SELECT * FROM sales WHERE id=?", [legacy.saleId])).toEqual(legacy.rows.sale);
  expect(await q("SELECT * FROM debt_transactions WHERE debt_id=?", [legacy.debtId])).toEqual(legacy.rows.tx);
  expect(legacy.rows.debt[0].customer_profile_id).toBeNull();
  expect(legacy.rows.sale[0].customer_profile_id).toBeNull();
}

beforeAll(async () => {
  // Recheck immediately before opening the one and only connection pool.
  assertSyntheticTarget(process.env);
  const mysql = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const schema = await import("../drizzle/schema");
  holder.pool = mysql.createPool({ uri: url, connectionLimit: 12 });
  holder.db = drizzle(holder.pool, { schema, mode: "default" });
  const [environment] = await q("SELECT DATABASE() AS db,@@port AS serverPort,VERSION() AS version,@@transaction_isolation AS isolation");
  expect(environment.db).toBe("xm_profile_20261211_test");
  expect(environment.serverPort).toBe(3349);
  expect(environment.isolation).toBe("REPEATABLE-READ");
  const [tables] = await q("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()");
  expect(Number(tables.n)).toBeGreaterThanOrEqual(122);
  for (const table of ["sales", "debts", "loyalty_customers", "points_transactions"]) {
    const [column] = await q("SELECT IS_NULLABLE AS nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name='customer_profile_id'", [table]);
    expect(column.nullable).toBe("YES");
  }
  console.log("PROFILE_REAL_TARGET", JSON.stringify({ ...environment, tables: Number(tables.n), prefix }));
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  day = (await import("../shared/businessDate")).businessDate();
  ({ salesRouter } = await import("./salesRouter"));
  ({ debtRouter } = await import("./debtRouter"));
  ({ customerDirectoryRouter: directoryRouter } = await import("./customerDirectoryRouter"));
}, 30000);

beforeEach(async () => {
  await cleanup();
  (await import("./permissionMiddleware")).clearPermissionsCache();
  await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,?,?,?,1500),(?,?,?,?,1500)", [A, id("synthetic-store-a"), id("owner-a"), A, B, id("synthetic-store-b"), id("owner-b"), B]);
  await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES (?,?,?,?,'open'),(?,?,?,?,'open')", [id("till-a"), A, id("owner-a"), day, id("till-b"), B, id("owner-b"), day]);
  profileA = await directory().create({ name, phone, requestId: id("request-a") });
  profileB = await directory().create({ name, phone, requestId: id("request-b") });
  foreign = await directory(B).create({ name, phone, requestId: id("request-foreign") });
  noPhoneA = await directory().create({ name: id("no-phone-name"), requestId: id("request-no-phone-a") });
  noPhoneB = await directory().create({ name: id("no-phone-name"), requestId: id("request-no-phone-b") });
  await q("INSERT INTO loyalty_settings (id,store_id,user_id,is_active) VALUES (2000000123,?,?,1),(2000000124,?,?,1)", [A, context().user.userId, B, context(B).user.userId]);
  await q("INSERT INTO loyalty_customers (store_id,user_id,phone,name,total_points,lifetime_points) VALUES (?,?,?,?,777,999)", [A, context().user.userId, phone, name]);
});

afterAll(async () => {
  if (holder.pool) {
    try {
      await cleanup();
      const remaining = await snapshot();
      expect(Object.values(remaining).every(rows => rows.length === 0)).toBe(true);
      console.log("PROFILE_REAL_CLEANUP", JSON.stringify({ prefix, remainingOwnedRows: 0 }));
    } finally { await holder.pool.end(); }
  }
  vi.unstubAllEnvs();
}, 30000);


async function loyalty(storeId = A, role: "store_admin" | "user" = "store_admin") {
  const { loyaltyRouter } = await import("./loyaltyRouter");
  return loyaltyRouter.createCaller(context(storeId, role));
}
async function balance(profile: any, storeId = A) {
  const rows = await q("SELECT * FROM loyalty_customers WHERE store_id=? AND customer_profile_id=?", [storeId, profile.id]);
  expect(rows).toHaveLength(1); return rows[0];
}
async function legacyBalance() {
  return q("SELECT * FROM loyalty_customers WHERE store_id=? AND customer_profile_id IS NULL AND phone=?", [A, phone]);
}
describe("release loyalty exact-identity real SQL", () => {
  it.each(["cash", "credit", "partial"] as const)("%s earns to selected shared-phone profile only; legacy and other store distinct", async type => {
    const legacy = await legacyBalance();
    await make("shared-a", profileA, type); await make("shared-b", profileB, type); await make("shared-f", foreign, type, B);
    expect((await balance(profileA)).total_points).toBe(100);
    expect((await balance(profileB)).total_points).toBe(100);
    expect((await balance(foreign, B)).total_points).toBe(100);
    expect(await legacyBalance()).toEqual(legacy);
    const history = await (await loyalty()).customers.history({ customerProfileId: profileA.id });
    expect(history).toHaveLength(1); expect(history[0]).toMatchObject({ customerProfileId: profileA.id, reason: "purchase", pointsAdded: 100 });
  });
  it("absent phones remain separate and repeat selected profile reuses one account", async () => {
    await make("absent-a", noPhoneA); await make("absent-b", noPhoneB); await make("absent-repeat", noPhoneA);
    expect(await balance(noPhoneA)).toMatchObject({ phone: "", total_points: 200 });
    expect(await balance(noPhoneB)).toMatchObject({ phone: "", total_points: 100 });
  });
  it("concurrent earn credits once per actual posted sale without lost updates", async () => {
    await Promise.all([make("race-1"), make("race-2")]);
    expect((await balance(profileA)).total_points).toBe(200);
    const history = await (await loyalty()).customers.history({ customerProfileId: profileA.id });
    expect(history).toHaveLength(2); expect(new Set(history.map(row => row.invoiceId)).size).toBe(2);
  });
  it("manual add/deduct is identity-scoped, transactional, retains existing lifetime rules", async () => {
    await make("manual-a"); await make("manual-b", profileB);
    const l = await loyalty(); const legacy = await legacyBalance();
    await Promise.all([l.customers.addPoints({ customerProfileId: profileA.id, points: 11 }), l.customers.addPoints({ customerProfileId: profileA.id, points: 13 })]);
    await l.customers.deductPoints({ customerProfileId: profileA.id, points: 7 });
    expect(await balance(profileA)).toMatchObject({ total_points: 117, lifetime_points: 124 });
    expect((await balance(profileB)).total_points).toBe(100); expect(await legacyBalance()).toEqual(legacy);
    await assertRejectedUnchanged(() => l.customers.deductPoints({ customerProfileId: profileA.id, points: 1000 }), "BAD_REQUEST");
    await assertRejectedUnchanged(() => l.customers.addPoints({ customerProfileId: foreign.id, points: 1 }), "NOT_FOUND");
    await assertRejectedUnchanged(async () => (await loyalty(A, "user")).customers.addPoints({ customerProfileId: profileA.id, points: 1 }), "FORBIDDEN");
  });
  it("same legacy phone lookup/history never selects or adopts profile points", async () => {
    await make("phone-only");
    const l = await loyalty();
    expect(await l.customers.search({ phone })).toMatchObject({ customerProfileId: null, totalPoints: 777 });
    expect(await l.customers.history({ phone })).toEqual([]);
    expect(await l.customers.search({ customerProfileId: profileA.id })).toMatchObject({ customerProfileId: profileA.id, totalPoints: 100 });
  });
  it("existing discount formula and dormant deduction target only explicit profile, atomic audit", async () => {
    await make("redeem-a"); await make("redeem-b", profileB);
    const l = await loyalty(); const legacy = await legacyBalance();
    expect(await l.points.calculateDiscount({ customerProfileId: profileA.id, invoiceTotal: 100000, invoiceProfit: 50000 })).toMatchObject({ maxDiscount: 3000, customerPoints: 100 });
    await l.points.useDiscount({ customerProfileId: profileA.id, invoiceId: id("dormant-redemption-reference"), discountAmount: 1000, invoiceTotal: 100000, invoiceProfit: 50000 });
    expect(await balance(profileA)).toMatchObject({ total_points: 92, lifetime_points: 100 });
    expect((await balance(profileB)).total_points).toBe(100); expect(await legacyBalance()).toEqual(legacy);
    const h = await l.customers.history({ customerProfileId: profileA.id });
    expect(h.find(row => row.reason === "discount_used")).toMatchObject({ customerProfileId: profileA.id, pointsDeducted: 8 });
    console.log("LOYALTY_DORMANT_BOUNDARY: existing caller-supplied invoice/total/profit semantics retained; no checkout redemption UI was introduced");
  });
  it("full return reverses exact no-phone profile once and leaves shared phone legacy untouched", async () => {
    const sale = await make("return-no-phone", noPhoneA, "cash");
    const { returnsRouter } = await import("./returnsRouter"); const r = returnsRouter.createCaller(context());
    const legacy = await legacyBalance();
    const returned = await r.create({ saleId: sale.id, saleItemId: sale.items[0].id, returnDate: day, quantity: 1, refundAmountDinar: 100000 });
    expect(await balance(noPhoneA)).toMatchObject({ total_points: 0, lifetime_points: 0 });
    await r.updateStatus({ id: returned.id, status: "completed" });
    const h = await (await loyalty()).customers.history({ customerProfileId: noPhoneA.id });
    expect(h.filter(row => row.reason === "return")).toHaveLength(1); expect(await legacyBalance()).toEqual(legacy);
  });
  it("void reverses only selected shared-phone profile using existing capping/lifetime semantics", async () => {
    const a = await make("void-a", profileA, "cash"); await make("void-b", profileB, "cash");
    const legacy = await legacyBalance();
    await sales().delete({ id: a.id, reason: id("loyalty-void") });
    expect(await balance(profileA)).toMatchObject({ total_points: 0, lifetime_points: 0 });
    expect((await balance(profileB)).total_points).toBe(100); expect(await legacyBalance()).toEqual(legacy);
    await assertRejectedUnchanged(() => sales().delete({ id: a.id, reason: id("retry-void") }), "BAD_REQUEST");
  });
  it("loyalty audit failure rolls back sale/inventory/debt/journal and points together", async () => {
    const inventoryId = await stock("rollback-stock");
    const { pointsTransactions } = await import("../drizzle/schema");
    const actualTransaction = holder.db.transaction.bind(holder.db);
    const spy = vi.spyOn(holder.db, "transaction").mockImplementation((callback: any, ...args: any[]) => actualTransaction(async (tx: any) => {
      const wrapped = new Proxy(tx, { get(target, key) {
        if (key === "insert") return (table: any) => table === pointsTransactions
          ? { values: async () => { throw new Error("synthetic loyalty audit sink failure"); } } : target.insert(table);
        const value = target[key]; return typeof value === "function" ? value.bind(target) : value;
      } });
      return callback(wrapped);
    }, ...args));
    const before = await snapshot();
    try { await expect(sales().create(input(inventoryId))).rejects.toThrow("synthetic loyalty audit sink failure"); }
    finally { spy.mockRestore(); }
    expect(await snapshot()).toEqual(before);
  });
  it("list purchase/refund totals and codes distinguish profiles from null phone history", async () => {
    await make("list-a", profileA, "cash"); await make("list-a2", profileA, "cash"); await make("list-b", profileB, "cash");
    const list = await (await loyalty()).customers.list();
    expect(list.find(row => row.customerProfileId === profileA.id)).toMatchObject({ publicCode: profileA.publicCode, purchaseCount: 2, totalSpent: 200000 });
    expect(list.find(row => row.customerProfileId === profileB.id)).toMatchObject({ publicCode: profileB.publicCode, purchaseCount: 1, totalSpent: 100000 });
    expect(list.find(row => !row.customerProfileId)).toMatchObject({ identityKind: "legacy_phone", purchaseCount: 0, totalSpent: 0, totalPoints: 777 });
  });
});
