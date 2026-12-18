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

const prefix = `prof-e2e-${randomUUID().slice(0, 8)}-`;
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
const scopedTables = ["sale_items", "sales", "inventory_movements", "inventory", "debts", "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods", "store_customers", "loyalty_settings", "loyalty_customers", "points_transactions", "warranties", "stores"];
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
  for (const table of ["sales", "debts"]) {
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

describe("profile checkout on exactly authorized real synthetic MySQL", () => {
  it("new directory customers: same-name shared-phone A/B and foreign store remain distinct and idempotent", async () => {
    expect(new Set([profileA.id, profileB.id, foreign.id]).size).toBe(3);
    expect(new Set([profileA.publicCode, profileB.publicCode, foreign.publicCode]).size).toBe(3);
    expect(await directory().create({ name, phone, requestId: id("request-a") })).toEqual(profileA);
    const matches = await directory().search({ query: name });
    expect(matches.exactNameCount).toBe(2);
    expect(new Set(matches.items.map(item => item.id))).toEqual(new Set([profileA.id, profileB.id]));
    expect((await directory(B).search({ query: name })).items.map(item => item.id)).toEqual([foreign.id]);
    await assertRejectedUnchanged(() => directory().create({ name: id("different"), phone, requestId: id("request-a") }), "CONFLICT");
  });

  it.each(["cash", "credit", "partial"] as const)("%s: same-name/shared-phone profiles and other store persist solely selected sale/debt/source links", async type => {
    const legacy = await legacyRows();
    const a = await make("sale-a", profileA, type);
    const b = await make("sale-b", profileB, type);
    const f = await make("sale-f", foreign, type, B);
    const financed = type === "credit" ? 100000 : type === "partial" ? 70000 : 0;
    for (const [sale, profile, storeId] of [[a, profileA, A], [b, profileB, A], [f, foreign, B]] as const) {
      await saleEvidence(sale, profile, financed, storeId);
      if (financed) await accountEvidence(sale.linkedDebtId!, financed, 0, profile, storeId);
      if (type === "partial") {
        expect(sale).toMatchObject({ paidNowDinar: 30000, remainingDinar: 70000, remainingBalanceBasis: "financed_charge" });
        const upfront = await q("SELECT direction,amount_iqd,reference_id FROM cash_register_transactions WHERE store_id=? AND reference_id=? AND transaction_type='sale_down_payment'", [storeId, sale.id]);
        expect(upfront).toEqual([{ direction: "in", amount_iqd: 30000, reference_id: sale.id }]);
        expect(await q("SELECT * FROM debt_payments WHERE debt_id=?", [sale.linkedDebtId])).toHaveLength(0);
      }
    }
    if (financed) expect(new Set([a.linkedDebtId, b.linkedDebtId, f.linkedDebtId]).size).toBe(3);
    await assertLegacyIntact(legacy);
  });

  it("100000 invoice / 30000 upfront / 70000 selected A: subsequent real cash payment leaves B, foreign and older null history intact", async () => {
    const legacy = await legacyRows();
    const a = await make("payment-a"), b = await make("payment-b", profileB), f = await make("payment-f", foreign, "partial", B);
    const untouched = { b: await accountEvidence(b.linkedDebtId!, 70000, 0, profileB), f: await accountEvidence(f.linkedDebtId!, 70000, 0, foreign, B),
      bTx: await q("SELECT * FROM debt_transactions WHERE debt_id=?", [b.linkedDebtId]), bPay: await q("SELECT * FROM debt_payments WHERE debt_id=?", [b.linkedDebtId]) };
    await assertRejectedUnchanged(() => debts().recordPayment({ debtId: a.linkedDebtId!, amount: 20000, paymentDate: day, paymentMethod: "cash" }), "CONFLICT");
    await assertRejectedUnchanged(() => debts().recordPayment({ debtId: a.linkedDebtId!, customerProfileId: profileB.id, amount: 20000, paymentDate: day, paymentMethod: "cash" }), "CONFLICT");
    const payment = await debts().recordPayment({ debtId: a.linkedDebtId!, customerProfileId: profileA.id, amount: 20000, paymentDate: day, paymentMethod: "cash", notes: id("a-only-payment") });
    await accountEvidence(a.linkedDebtId!, 70000, 20000);
    expect(await accountEvidence(b.linkedDebtId!, 70000, 0, profileB)).toEqual(untouched.b);
    expect(await accountEvidence(f.linkedDebtId!, 70000, 0, foreign, B)).toEqual(untouched.f);
    expect(await q("SELECT * FROM debt_transactions WHERE debt_id=?", [b.linkedDebtId])).toEqual(untouched.bTx);
    expect(await q("SELECT * FROM debt_payments WHERE debt_id=?", [b.linkedDebtId])).toEqual(untouched.bPay);
    expect(await q("SELECT debt_id,amount FROM debt_payments WHERE id=?", [payment.id])).toEqual([{ debt_id: a.linkedDebtId, amount: "20000.00" }]);
    expect(await q("SELECT direction,amount_iqd,reference_id FROM cash_register_transactions WHERE id=?", [payment.cashTransactionId])).toEqual([{ direction: "in", amount_iqd: 20000, reference_id: payment.id }]);
    expect(await q("SELECT entry_type,debit_amount_iqd,reference_id FROM journal_entries WHERE id=?", [payment.journalEntryId])).toEqual([{ entry_type: "debt_collection", debit_amount_iqd: 20000, reference_id: payment.id }]);
    await assertLegacyIntact(legacy);
    console.log("PROFILE_REAL_PAYMENT", JSON.stringify({ invoice: 100000, upfront: 30000, selectedFinanced: 70000,
      subsequentPayment: 20000, selectedRemaining: 50000, untouchedBRemaining: 70000, untouchedForeignRemaining: 70000,
      legacyAdopted: false, sourceDebt: a.linkedDebtId, paymentId: payment.id }));
  });

  it.each(["cash", "credit", "partial"] as const)("%s: no-phone same-name A/B still isolate by explicit profile; repeat A reuses only A", async type => {
    const a = await make("no-phone-a", noPhoneA, type), b = await make("no-phone-b", noPhoneB, type);
    const repeated = await make("no-phone-repeat", noPhoneA, type);
    const financed = type === "credit" ? 100000 : type === "partial" ? 70000 : 0;
    await saleEvidence(a, noPhoneA, financed); await saleEvidence(b, noPhoneB, financed); await saleEvidence(repeated, noPhoneA, financed);
    if (financed) {
      expect(repeated.linkedDebtId).toBe(a.linkedDebtId); expect(b.linkedDebtId).not.toBe(a.linkedDebtId);
      await accountEvidence(a.linkedDebtId!, financed * 2, 0, noPhoneA);
      await accountEvidence(b.linkedDebtId!, financed, 0, noPhoneB);
    }
  });

  it.each(["foreign-profile", "unknown-profile", "foreign-inventory", "foreign-debt", "wrong-profile-debt", "null-history-debt", "snapshot-name", "snapshot-phone"])("malicious %s rejected with exact zero business/financial/inventory side effects", async kind => {
    const legacy = await legacyRows();
    const b = await make("decoy-b", profileB), f = await make("decoy-f", foreign, "partial", B);
    const inventoryId = await stock("rejection-stock");
    const patch: Record<string, unknown> = {};
    let selected = profileA.id, code = "NOT_FOUND";
    if (kind === "foreign-profile") selected = foreign.id;
    if (kind === "unknown-profile") selected = id("unknown-profile");
    if (kind === "foreign-inventory") patch.items = [{ inventoryId: await stock("foreign-stock", B), productType: "phone", name: id("foreign-item"), quantity: 1, priceDinar: 100000, priceUSD: 0 }];
    if (kind === "foreign-debt") patch.existingDebtId = f.linkedDebtId;
    if (kind === "wrong-profile-debt") { patch.existingDebtId = b.linkedDebtId; code = "CONFLICT"; }
    if (kind === "null-history-debt") { patch.existingDebtId = legacy.debtId; code = "CONFLICT"; }
    if (kind === "snapshot-name") { patch.customerName = id("wrong-name"); code = "CONFLICT"; }
    if (kind === "snapshot-phone") { patch.customerPhone = "07799999999"; code = "CONFLICT"; }
    await assertRejectedUnchanged(() => sales().create(input(inventoryId, selected, patch) as any), code);
    await assertLegacyIntact(legacy);
  });

  it("a client-supplied store override is forbidden by strict input validation, with no writes", async () => {
    const inventoryId = await stock("store-override-stock");
    await assertRejectedUnchanged(() => sales().create(input(inventoryId, profileA.id, { storeId: B }) as any), "BAD_REQUEST");
  });

  it("same-store wrong ID, foreign payment/source lookup and profile relabeling fail without side effects", async () => {
    const a = await make("ownership-a"), f = await make("ownership-f", foreign, "partial", B);
    await assertRejectedUnchanged(() => debts().recordPayment({ debtId: f.linkedDebtId!, amount: 1000, paymentDate: day, paymentMethod: "cash" }), "NOT_FOUND");
    await assertRejectedUnchanged(() => debts().recordPayment({ debtId: id("missing-debt"), amount: 1000, paymentDate: day }), "NOT_FOUND");
    await assertRejectedUnchanged(() => debts().addTransaction({ debtId: a.linkedDebtId!, customerProfileId: profileB.id, amount: 1000, transactionDate: day }), "CONFLICT");
    await assertRejectedUnchanged(() => sales().update({ id: a.id, customerProfileId: profileB.id }), "CONFLICT");
    expect(await sales(B).getById(a.id)).toBeNull();
    await expect(debts().statement({ id: f.linkedDebtId! })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it.each(["credit", "partial"] as const)("ON %s without profile stays legacy and cannot merge saved profiles by phone", async type => {
    const a = await make("legacy-client-a"), b = await make("legacy-client-b", profileB);
    const beforeA = await accountEvidence(a.linkedDebtId!, 70000), beforeB = await accountEvidence(b.linkedDebtId!, 70000, 0, profileB);
    const sale = await make("legacy-client-sale", null, type, A, { customerName: name, customerPhone: phone });
    const [saved] = await q("SELECT customer_profile_id,linked_debt_id FROM sales WHERE id=?", [sale.id]);
    expect(saved.customer_profile_id).toBeNull();
    const [legacy] = await q("SELECT customer_profile_id,total_amount FROM debts WHERE id=?", [saved.linked_debt_id]);
    expect(legacy).toEqual({ customer_profile_id: null, total_amount: type === "credit" ? "100000.00" : "70000.00" });
    expect(saved.linked_debt_id).not.toBe(a.linkedDebtId); expect(saved.linked_debt_id).not.toBe(b.linkedDebtId);
    expect(await accountEvidence(a.linkedDebtId!, 70000)).toEqual(beforeA); expect(await accountEvidence(b.linkedDebtId!, 70000, 0, profileB)).toEqual(beforeB);
  });

  it("ON cash without profile is a null-linked legacy sale and does not adopt saved same-name/shared-phone A/B", async () => {
    const a = await make("legacy-cash-a"), b = await make("legacy-cash-b", profileB);
    const beforeA = await accountEvidence(a.linkedDebtId!, 70000), beforeB = await accountEvidence(b.linkedDebtId!, 70000, 0, profileB);
    const sale = await make("unselected-cash", null, "cash", A, { customerName: name, customerPhone: phone });
    expect((await q("SELECT customer_profile_id,linked_debt_id FROM sales WHERE id=?", [sale.id]))[0]).toEqual({ customer_profile_id: null, linked_debt_id: null });
    expect(await accountEvidence(a.linkedDebtId!, 70000)).toEqual(beforeA); expect(await accountEvidence(b.linkedDebtId!, 70000, 0, profileB)).toEqual(beforeB);
  });

  it.each(["credit", "partial"] as const)("OFF %s without profile remains isolated legacy behavior; explicit saved profile is forbidden", async type => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    try {
      const sale = await make("off-legacy", null, type, A, { customerName: name, customerPhone: phone });
      expect((await q("SELECT customer_profile_id FROM sales WHERE id=?", [sale.id]))[0].customer_profile_id).toBeNull();
      expect((await q("SELECT customer_profile_id,total_amount FROM debts WHERE id=?", [sale.linkedDebtId]))[0]).toEqual({ customer_profile_id: null, total_amount: type === "credit" ? "100000.00" : "70000.00" });
      const inventoryId = await stock("off-profile-reject");
      await assertRejectedUnchanged(() => sales().create(input(inventoryId, profileA.id, { saleType: type, paidNow: type === "partial" ? 30000 : undefined }) as any), "PRECONDITION_FAILED");
    } finally { vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); }
  });

  it("real permission middleware blocks sales/directory/debt employee mutations with no writes", async () => {
    const sale = await make("permission-source"), inventoryId = await stock("permission-stock");
    await q("INSERT INTO user_permissions (id,user_id,sales_add,debts_manage) VALUES (?,?,0,0)", [id("denied-permission"), id("denied-user")]);
    await assertRejectedUnchanged(() => salesRouter.createCaller(context(A, "user")).create(input(inventoryId) as any), "FORBIDDEN");
    await assertRejectedUnchanged(() => directoryRouter.createCaller(context(A, "user")).create({ name: id("denied-name"), requestId: id("denied-request") }), "FORBIDDEN");
    await assertRejectedUnchanged(() => debtRouter.createCaller(context(A, "user")).recordPayment({ debtId: sale.linkedDebtId!, amount: 1000, paymentDate: day }), "FORBIDDEN");
  });

  it.each(["closed-till", "closed-period"])("real %s gate rolls back every source, stock, profile debt, cash and journal write", async kind => {
    const inventoryId = await stock("gate-stock");
    if (kind === "closed-till") await q("UPDATE cash_register_sessions SET status='closed' WHERE store_id=?", [A]);
    else await q("INSERT INTO accounting_periods (id,store_id,period_start,period_end,status) VALUES (?,?,?,?,'closed')", [id("closed-period"), A, day, day]);
    await assertRejectedUnchanged(() => sales().create(input(inventoryId) as any), kind === "closed-till" ? "PRECONDITION_FAILED" : "CONFLICT");
  });

  it.each(["credit", "partial"] as const)("two simultaneous %s checkouts on distinct stock and the same new profile create ONE combined debt under real RR locks", async type => {
    const first = await stock("concurrent-1"), second = await stock("concurrent-2");
    const makeInput = (inventoryId: string) => input(inventoryId, profileA.id, { saleType: type, paidNow: type === "partial" ? 30000 : undefined });
    // No preexisting A account; both actual caller requests start before await.
    const results = await Promise.allSettled([sales().create(makeInput(first) as any), sales().create(makeInput(second) as any)]);
    const rows = await q("SELECT id,total_amount,paid_amount,remaining_amount,customer_profile_id FROM debts WHERE store_id=? AND customer_profile_id=?", [A, profileA.id]);
    console.log("PROFILE_REAL_CONCURRENT", JSON.stringify({ type, statuses: results.map(result => result.status), debts: rows,
      errors: results.filter(result => result.status === "rejected").map(result => String((result as PromiseRejectedResult).reason)) }));
    expect(results.map(result => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(rows).toHaveLength(1);
    const financed = type === "credit" ? 100000 : 70000;
    await accountEvidence(rows[0].id, financed * 2);
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      const sale = (await sales().getById(result.value.id))!;
      expect(sale.linkedDebtId).toBe(rows[0].id);
      await saleEvidence(sale, profileA, financed);
    }
    expect(await q("SELECT * FROM debt_transactions WHERE debt_id=?", [rows[0].id])).toHaveLength(2);
    expect(await q("SELECT * FROM sales WHERE store_id=? AND customer_profile_id=?", [A, profileA.id])).toHaveLength(2);
  });
});
