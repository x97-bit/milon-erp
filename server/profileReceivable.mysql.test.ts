import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import { businessDate } from "../shared/businessDate";
import { readCustomerBalance } from "./customerBalance";

// Exercise the real tRPC handlers and locking reads, never the application pool.
const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));
const day = businessDate();
const A = "pr-test-a", B = "pr-test-b", P = "pr-test-person", Q = "pr-test-other", F = "pr-test-foreign";
const ctx = (storeId = A, userId = `owner-${storeId}`) => ({ req: {} as any, res: {} as any,
  user: { userId, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
const manual = (customerProfileId = P, currency: "IQD" | "USD" = "IQD", totalAmount = 20000) =>
  ({ customerProfileId, customerName: "Test person", currency, totalAmount });
async function sql(text: string, params: unknown[] = []): Promise<any[]> { return (await holder.pool.query(text, params))[0]; }
const rows = () => sql("SELECT * FROM debts WHERE store_id=?", [A]);
let debtRouter: (typeof import("./debtRouter"))["debtRouter"];
let debts: ReturnType<typeof debtRouter.createCaller>;
let sales: ReturnType<(typeof import("./salesRouter"))["salesRouter"]["createCaller"]>;
let accounting: ReturnType<(typeof import("./accountingRouter"))["accountingRouter"]["createCaller"]>;
async function clean() {
  for (const t of ["debt_payments", "debt_transactions"]) await sql(`DELETE FROM ${t} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A, B]);
  for (const t of ["customer_guest_sales", "warranties", "points_transactions", "sale_items", "sales", "inventory_movements", "inventory", "debts", "store_customers", "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods"]) {
    await sql(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A, B]);
  }
  await sql("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
async function checkout() {
  const balance = await readCustomerBalance(holder.db, A, P, true);
  return { requestId: randomUUID(), sellerName: "Test seller", customerName: "Test person", customerProfileId: P,
    customerBalanceVersion: balance.version, saleDate: day, saleType: "credit" as const, paymentMethod: "cash" as const, warrantyDays: 0,
    items: [{ inventoryId: "pr-stock", productType: "accessory" as const, name: "Test item", quantity: 1, priceDinar: 100000, priceUSD: 0 }] };
}

describe.skipIf(!target)("profile receivable ownership on isolated MySQL", () => {
  let verified = false;
  beforeAll(async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: target!.url, connectionLimit: 12 });
    expect((await sql("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    verified = true;
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    debtRouter = (await import("./debtRouter")).debtRouter;
    debts = debtRouter.createCaller(ctx());
    sales = (await import("./salesRouter")).salesRouter.createCaller(ctx());
    accounting = (await import("./accountingRouter")).accountingRouter.createCaller(ctx());
  }, 30000);
  beforeEach(async () => {
    await clean();
    for (const store of [A, B]) await sql("INSERT INTO stores(id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Test store',?,?,1500)", [store, `owner-${store}`, store]);
    for (const id of [P, Q, F]) await sql(`INSERT INTO store_customers(id,store_id,name,name_key,phone,phone_key,public_code,request_key_hash,payload_hash)
      VALUES (?,?,'Test person','test person','07700000000','07700000000',?,?,?)`, [id, id === F ? B : A, id, id, id]);
    await sql("INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES ('pr-till',?,?,?,'open')", [A, `owner-${A}`, day]);
    await sql("INSERT INTO inventory(id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES ('pr-stock',?,'Test item','accessory',5,'in_stock','new',40000,40000)", [A]);
  });
  afterAll(async () => {
    try { if (verified) await clean(); } finally { await holder.pool?.end(); vi.unstubAllEnvs(); }
  });

  it("serializes eight concurrent requests: only one account and one opening movement", async () => {
    const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => debtRouter.createCaller(ctx(A, `test-op-${i}`)).create(manual())));
    expect(attempts.filter(x => x.status === "fulfilled")).toHaveLength(1);
    for (const x of attempts) if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "CONFLICT" });
    const accounts = await rows();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].remaining_amount).toBe("20000.00");
    expect(await sql("SELECT id FROM debt_transactions WHERE debt_id=?", [accounts[0].id])).toHaveLength(1);
  });
  it("keeps two currencies and distinct profiles with identical name and phone separate, including another store", async () => {
    await debts.create(manual());
    await debts.create(manual(P, "USD", 130.25));
    await debts.create(manual(Q));
    await debtRouter.createCaller(ctx(B)).create(manual(F));
    await expect(debts.create(manual(F))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(debts.create(manual(P, "USD", 30))).rejects.toMatchObject({ code: "CONFLICT" });
    // A saved person may be both creditor and debtor. The historical BAD_REQUEST
    // expectation incorrectly treated the profile as receivable-only. Payables
    // are separate obligations and must never absorb the checkout account.
    const payable = await debts.create({ ...manual(), direction: "payable" });
    expect(await rows()).toContainEqual(expect.objectContaining({ id: payable.id, customer_profile_id: P, direction: "payable", remaining_amount: "20000.00" }));
    await expect(debts.create({ ...manual(F), direction: "payable" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(debts.create({ customerName: "Test person", totalAmount: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await rows()).toHaveLength(4);
    expect(await debts.stats()).toMatchObject({ remainingIQD: 40000, remainingUSD: 130.25 });
  });
  it("looks up an exact saved profile beyond the recent list, not its namesake or a foreign profile", async () => {
    const { id } = await debts.create(manual());
    await sql("UPDATE debts SET created_at='2020-01-01' WHERE id=?", [id]);
    await debts.create(manual(P, "USD", 5));
    await debts.create(manual(Q));
    await debtRouter.createCaller(ctx(B)).create(manual(F));
    const older = Array.from({ length: 500 }, (_, i) => [`pr-row-${i}`, A, `owner-${A}`, "Test person", "receivable", "IQD", 1, 0, 1, "active"]);
    await sql("INSERT INTO debts(id,store_id,user_id,customer_name,direction,currency,total_amount,paid_amount,remaining_amount,status) VALUES ?", [older]);
    expect((await debts.list()).some(row => row.id === id)).toBe(false);
    const filter = { scope: "manual-adjustment", customerProfileId: P, direction: "receivable", currency: "IQD" } as const;
    expect(await debts.accountOptions(filter)).toMatchObject([{ id, customerProfileId: P }]);
    expect(await debts.accountOptions({ ...filter, customerProfileId: F })).toEqual([]);
    await expect(debts.accountOptions({ ...filter, scope: undefined })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(debts.create(manual())).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rejects a second account after settlement but accepts an explicit, retry-safe increase on the same ID", async () => {
    const { id } = await debts.create(manual());
    await debts.recordPayment({ debtId: id, customerProfileId: P, amount: 20000, paymentDate: day, paymentMethod: "transfer" });
    expect((await rows())[0].status).toBe("paid");
    await expect(debts.create(manual())).rejects.toMatchObject({ code: "CONFLICT" });
    const add = { debtId: id, customerProfileId: P, amount: 8000, transactionDate: day, requestId: randomUUID() };
    await debts.addTransaction(add);
    await expect(debts.addTransaction(add)).resolves.toMatchObject({ alreadyAdded: true });
    expect(await rows()).toMatchObject([{ id, paid_amount: "20000.00", remaining_amount: "8000.00", status: "active" }]);
  });
  it("reconciles collection to stats across statuses, currencies, direction and tenant", async () => {
    await debts.create(manual());
    const overdue = await debts.create(manual(Q, "IQD", 80000));
    await sql("UPDATE debts SET status='overdue',due_date='2020-01-01' WHERE id=?", [overdue.id]);
    await debts.create(manual(P, "USD", 130.25));
    await debts.create({ customerName: "Test person", direction: "payable", totalAmount: 55000 });
    await debtRouter.createCaller(ctx(B)).create(manual(F));
    const paid = await debts.create(manual(Q, "USD", 50));
    await debts.recordPayment({ debtId: paid.id, customerProfileId: Q, amount: 50, paymentDate: day, paymentMethod: "transfer" });
    const report = await accounting.receivables();
    expect(report.debts.items).toHaveLength(3);
    expect(report.debts).toMatchObject({ total: 100000, totalUSD: 130.25 });
    expect(report.aging.overdue_90_plus).toBe(80000);
    expect(await debts.stats()).toMatchObject({ remainingIQD: report.debts.total, remainingUSD: report.debts.totalUSD });
    await expect(debts.create(manual(Q))).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("resists a race between checkout and manual creation without double posting or phantom stock", async () => {
    const draft = await checkout();
    const [sold, created] = await Promise.allSettled([sales.create(draft), debts.create(manual())]);
    const results = [sold, created];
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "CONFLICT" });
    const saleWon = sold.status === "fulfilled";
    expect(await rows()).toMatchObject([{ remaining_amount: saleWon ? "100000.00" : "20000.00" }]);
    expect(await sql("SELECT id FROM sales WHERE store_id=?", [A])).toHaveLength(saleWon ? 1 : 0);
    expect((await sql("SELECT quantity FROM inventory WHERE id='pr-stock'"))[0].quantity).toBe(saleWon ? 4 : 5);
  });
  it("rejects stale checkout, then posts the partial remainder to the original ID exactly once", async () => {
    const stale = await checkout();
    const { id } = await debts.create(manual());
    await expect(sales.create(stale)).rejects.toMatchObject({ code: "CONFLICT" });
    const current = { ...await checkout(), saleType: "partial" as const, paidNow: 30000 };
    const sale = await sales.create(current);
    expect((await sales.create(current)).id).toBe(sale.id);
    expect(await rows()).toMatchObject([{ id, remaining_amount: "90000.00" }]);
    expect(await sql("SELECT linked_debt_id FROM sales WHERE store_id=?", [A])).toEqual([{ linked_debt_id: id }]);
  });
  it("allows cash guests only without financial profile side effects", async () => {
    const guest = { ...await checkout(), customerProfileId: undefined, customerBalanceVersion: undefined, guest: true, customerName: "" };
    await expect(sales.create(guest)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await sales.create({ ...guest, requestId: randomUUID(), saleType: "cash" });
    expect(await rows()).toEqual([]);
    expect(await sql("SELECT id FROM store_customers WHERE store_id=?", [A])).toHaveLength(2);
    expect(await sql("SELECT customer_profile_id FROM sales WHERE store_id=?", [A])).toEqual([{ customer_profile_id: null }]);
  });
  it("does not post into a closed period", async () => {
    await sql("INSERT INTO accounting_periods (id,store_id,period_start,period_end,status) VALUES ('pr-period',?,?,?,'closed')", [A,day,day]);
    await expect(debts.create(manual())).rejects.toThrow();
    expect(await rows()).toEqual([]);
  });
});
