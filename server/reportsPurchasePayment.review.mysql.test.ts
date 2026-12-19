import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";

/** Rollback-only synthetic data. No DATABASE_URL, DDL, cloud or production access. */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
function authorizedLocalDatabase(value: string) {
  return localTestDatabase(value) !== null;
}
const holder = vi.hoisted(() => ({ db: null as any, connection: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_t, key) => holder.db[key] }),
  schema: await import("../drizzle/schema"),
  queryCache: { get: async () => undefined, set: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
const A = "rpt-pmt-review-a";
const B = "rpt-pmt-review-b";
const context = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: "rpt-pmt-review-owner", storeId, role: "store_admin" as const, name: "Synthetic" } });
const range = { startDate: "2026-11-01", endDate: "2026-11-30" };
async function exec(query: string, values: unknown[] = []) { await holder.connection.query(query, values); }
const id = (name: string) => `rpt-pmt-review-${name}`;

async function purchase(name: string, currency: string, total: number, options: { method?: string; paid?: number; reversed?: boolean; source?: string; settlement?: string; status?: string; termsCurrency?: string; termsTotal?: number; store?: string; dueDate?: string } = {}) {
  const store = options.store || A;
  const customer = options.source === "customer";
  await exec("INSERT INTO supplier_purchases (id, store_id, supplier_id, purchase_date, name, quantity, purchase_currency, price_original, status) VALUES (?, ?, ?, '2026-11-10', 'Synthetic report item', 1, ?, ?, ?)",
    [id(name), store, customer ? "__customer__" : id("supplier"), currency, total, options.status || "in_stock"]);
  if (customer) await exec("INSERT INTO customer_purchases (id, store_id, purchase_id, seller_name, seller_phone, device_condition, settlement, currency, amount, created_by_user_id) VALUES (?, ?, ?, 'Synthetic seller', '00000000000', 'used_good', ?, ?, ?, 'synthetic-owner')", [id(`cp-${name}`), store, id(name), options.settlement || "partial", currency, total]);
  if (options.method) await exec("INSERT INTO purchase_payment_terms (id, store_id, purchase_id, source_type, method, currency, total_amount, paid_now, due_date, supplier_payment_id, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synthetic-owner')", [id(`terms-${name}`), store, id(name), customer ? "customer" : "supplier", options.method, options.termsCurrency || currency, options.termsTotal ?? total, options.paid || 0, options.dueDate || null, options.reversed ? id(`pay-${name}`) : null]);
  if (options.reversed) {
    await payment(`pay-${name}`, currency, options.paid || 0);
    await reversal(`rev-${name}`, `pay-${name}`, A, "supplier_payment", "2026-12-01");
  }
}
async function payment(name: string, currency: string, amount: number, date = "2026-11-12", store = A) {
  await exec("INSERT INTO supplier_payments (id, store_id, supplier_id, payment_date, payment_currency, amount_original) VALUES (?, ?, ?, ?, ?, ?)", [id(name), store, id("supplier"), date, currency, amount]);
}
async function reversal(name: string, source: string, store = A, type = "supplier_payment", date = "2026-11-15") {
  await exec("INSERT INTO financial_reversals (id, store_id, source_type, source_id, reversal_date, reason, reversed_by, amount_usd) VALUES (?, ?, ?, ?, ?, 'Synthetic review reversal', 'synthetic-owner', ?)", [id(name), store, type, id(source), date, source === "pay-reversed-usd" ? 20.25 : 0]);
}

describe.skipIf(!authorizedLocalDatabase(url))("purchase payment reports on authorized local MySQL (rollback only)", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    holder.connection = await mysql.createConnection(url);
    await holder.connection.beginTransaction();
    holder.db = drizzle(holder.connection, { schema, mode: "default" });
    await exec("INSERT INTO suppliers (id, store_id, name, balance_iqd, balance_usd) VALUES (?, ?, 'Synthetic settled supplier', 0, 0)", [id("supplier"), A]);
    await purchase("cash-iqd", "IQD", 1000, { method: "cash", paid: 1000 });
    await purchase("partial-usd", "USD", 100.10, { method: "partial", paid: 40.05, dueDate: "2026-12-01" });
    await purchase("credit-iqd", "IQD", 2000, { method: "credit", dueDate: "2026-12-02" });
    await purchase("reversed-usd", "USD", 20.25, { method: "cash", paid: 20.25, reversed: true });
    await purchase("legacy-supplier", "USD", 30.50);
    await purchase("legacy-cash", "USD", 40.25, { source: "customer", settlement: "cash" });
    await purchase("legacy-payable", "IQD", 3000, { source: "customer", settlement: "payable" });
    await purchase("unknown-customer", "IQD", 4000, { source: "customer", settlement: "partial" });
    await purchase("customer-partial", "USD", 50.10, { source: "customer", method: "partial", paid: 10.05, dueDate: "2026-12-03" });
    await purchase("snapshot-currency", "IQD", 6000, { method: "partial", paid: 5.05, termsCurrency: "USD", termsTotal: 15.10 });
    await purchase("voided", "IQD", 999999, { method: "cash", paid: 999999, status: "voided" });
    await purchase("voided-customer-partial", "USD", 9999, { source: "customer", method: "partial", paid: 1, status: "voided" });
    await purchase("voided-legacy-customer", "IQD", 999999, { source: "customer", settlement: "cash", status: "voided" });
    await purchase("foreign", "USD", 999, { method: "credit", store: B });
    await payment("active-usd", "USD", 30.50);
    await payment("active-iqd", "IQD", 2000);
    await payment("foreign-reversal-target", "USD", 7.25);
    await reversal("foreign-reversal", "foreign-reversal-target", B);
    await payment("wrong-type-target", "USD", 2.05);
    await reversal("wrong-type", "wrong-type-target", A, "cash_transaction");
    await payment("outside", "USD", 888, "2026-10-01");
    await payment("foreign-payment", "USD", 999, "2026-11-12", B);
  });
  afterAll(async () => {
    if (holder.connection) {
      try { await holder.connection.rollback(); } finally { await holder.connection.end(); }
    }
  });

  it("reports cash/partial/credit snapshots for suppliers and customers without allocating general settlements", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(context(A)).purchases(range);
    const row = (name: string) => report.rows.find((r) => r.id === id(name));
    expect(row("cash-iqd")).toMatchObject({ paymentStatus: "paid", paidNow: 1000, remaining: 0, paymentCurrency: "IQD", dueDate: null });
    expect(row("partial-usd")).toMatchObject({ paymentStatus: "partial", paidNow: 40.05, remaining: 60.05, paymentCurrency: "USD", dueDate: "2026-12-01" });
    expect(row("credit-iqd")).toMatchObject({ paymentStatus: "credit", paidNow: 0, remaining: 2000, paymentBasis: "initial", dueDate: "2026-12-02" });
    expect(row("customer-partial")).toMatchObject({ sourceType: "customer", paymentStatus: "partial", paidNow: 10.05, remaining: 40.05, dueDate: "2026-12-03" });
    // Supplier running balances are zero (settled), not proof of which purchase was paid.
    expect(report.summary.remainingIQD).toBe(0);
    expect(report.summary.remainingUSD).toBe(0);
    expect(row("credit-iqd")?.remaining).toBe(2000);
  });

  it("preserves the November payment, reverses it in December only, and reconciles both paid aggregates", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const caller = reportsRouter.createCaller(context(A));
    const original = await caller.purchases(range);
    expect(original.rows.find(r => r.id === id("reversed-usd"))).toMatchObject({paymentStatus: "paid", paidNow: 20.25, remaining: 0, paymentReversed: false});
    expect(original.summary).toMatchObject({paidIQD: 2000, paidUSD: 60.05, paymentsCount: 5});
    const reversed = await caller.purchases({startDate: "2026-12-01", endDate: "2026-12-31"});
    expect(reversed.summary).toMatchObject({paidIQD: 0, paidUSD: -20.25, paymentsCount: 0});
    const report = await caller.purchases({...range, endDate: "2026-12-31"});
    expect(report.rows.find((r) => r.id === id("reversed-usd"))).toMatchObject({ paymentStatus: "paid", paidNow: 20.25, remaining: 0, paymentReversed: true });
    expect(report.summary).toMatchObject({ paidIQD: 2000, paidUSD: 39.8, paymentsCount: 4 });
    expect(report.suppliers[0]).toMatchObject({ paidIQD: 2000, paidUSD: 39.8 });
  });

  it("recovers legacy cash/payable originals and marks missing partial terms unknown", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(context(A)).purchases(range);
    const row = (name: string) => report.rows.find((r) => r.id === id(name));
    expect(row("legacy-supplier")).toMatchObject({ paymentBasis: "legacy_initial", paymentStatus: "credit", paidNow: 0, remaining: 30.5 });
    expect(row("legacy-cash")).toMatchObject({ paymentBasis: "legacy_initial", paymentStatus: "paid", paidNow: 40.25, remaining: 0 });
    expect(row("legacy-payable")).toMatchObject({ paymentBasis: "legacy_initial", paymentStatus: "credit", paidNow: 0, remaining: 3000 });
    expect(row("unknown-customer")).toMatchObject({ paymentBasis: "unknown", paymentStatus: null, paidNow: null, remaining: null });
  });

  it("does not mix snapshot/current purchase currencies or include voided or foreign purchases", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(context(A)).purchases(range);
    expect(report.rows.find((r) => r.id === id("snapshot-currency"))).toMatchObject({ currency: "IQD", total: 6000, paymentCurrency: "USD", paymentTotal: 15.1, paidNow: 5.05, remaining: 10.05 });
    const excluded = ["voided", "voided-customer-partial", "voided-legacy-customer", "foreign"].map(id);
    expect(report.rows.some((r) => excluded.includes(r.id))).toBe(false);
    expect(report.summary.purchasesCount).toBe(10);
    expect(report.summary.totalIQD).toBeLessThan(999999);
    expect(report.summary.customerCount).toBe(4);
  });
});
