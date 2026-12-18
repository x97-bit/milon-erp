import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Real-SQL tests for «نقد / آجل / جزئي» at purchase time (supplier + customer).
 * Runs ONLY against an explicitly provided local MySQL test database via
 * REPORTS_TEST_DATABASE_URL (127.0.0.1/localhost, name containing "test").
 * Synthetic store ids only; rows are deleted before/after.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const isLocal = /^mysql:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url);
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any, debtsManage: true }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    db: new Proxy({}, { get: (_t, key) => holder.db[key] }), schema, pool: null,
    queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  userHasPermission: async (_user: unknown, permission: string) => permission === "debtsManage" ? holder.debtsManage : true,
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./customerPurchaseStorage", () => ({
  uploadPrivateCustomerIdPhoto: async ({ customerPurchaseId }: any) => ({ fileKey: `private/test/${customerPurchaseId}.jpg` }),
  getPrivateCustomerIdPhotoUrl: async (key: string) => `https://signed.invalid/${key}`,
}));

const A = "ppt-test-store-a";
const B = "ppt-test-store-b";
const SUP = "ppt-sup-1";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "مالك" } });
let today = "";
async function q<T = any>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await holder.pool.query(sqlText, params);
  return rows as T[];
}
async function cleanup() {
  await q("DELETE FROM debt_transactions WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?, ?))", [A, B]);
  for (const table of [
    "purchase_payment_terms", "customer_purchases", "supplier_purchases", "supplier_payments", "suppliers", "inventory", "inventory_movements",
    "maintenance", "maintenance_events", "cash_register_transactions", "cash_register_sessions", "journal_entries",
    "journal_sequences", "debts", "financial_reversals",
  ]) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?, ?)", [A, B]);
}
const supplierInput = (overrides: Record<string, any> = {}) => ({
  supplierId: SUP, purchaseDate: today, productType: "accessory" as const, name: "كفر", quantity: 1,
  purchaseCurrency: "IQD" as const, priceOriginal: 100000, destination: "inventory" as const, ...overrides,
});
const custInput = (n: number, overrides: Record<string, any> = {}) => ({
  purchaseDate: today,
  seller: { name: `زبون ${n}`, phone: `0770000010${n}`, idNumber: `T-${n}` },
  device: { productType: "phone" as const, name: "iPhone 13", model: "iPhone 13", imei: `35600000000010${n}` },
  condition: { grade: "good" as const },
  currency: "IQD" as const, price: 400000, settlement: "partial" as const, paidAmount: 150000,
  destination: "inventory" as const, salePriceDinar: 500000, ...overrides,
});
const tillOut = async (store: string) =>
  Number((await q("SELECT COALESCE(SUM(amount_iqd),0) AS s FROM cash_register_transactions WHERE store_id = ? AND direction = 'out'", [store]))[0].s);
const balance = async () => (await q("SELECT balance_usd, balance_iqd FROM suppliers WHERE id = ?", [SUP]))[0];

describe.skipIf(!isLocal)("payment terms on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    const { businessDate } = await import("../shared/businessDate");
    today = businessDate();
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    await cleanup();
    await q("INSERT INTO stores (id, name, owner_open_id, slug, exchange_rate) VALUES (?, 'متجر أ', ?, ?, 1500), (?, 'متجر ب', ?, ?, 1500)",
      [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO cash_register_sessions (id, store_id, opened_by, session_date, status, opening_balance_iqd) VALUES ('ppt-sess-a', ?, 'مالك', ?, 'open', 5000000)", [A, today]);
    await q("INSERT INTO suppliers (id, user_id, store_id, name, balance_usd, balance_iqd) VALUES (?, 'owner', ?, 'مورد تجريبي', 0, 0)", [SUP, A]);
  });
  afterAll(async () => {
    if (holder.pool) {
      await cleanup();
      await holder.pool.end();
    }
  });

  it("supplier CASH IQD: till out, supplier balance back to zero, payment row + terms row, status paid", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const r = await caller.create(supplierInput({ payment: { method: "cash" } }));
    expect(r).toMatchObject({ paymentMethod: "cash", paidNow: 100000, remaining: 0 });
    expect(Number((await balance()).balance_iqd)).toBe(0);
    expect(await tillOut(A)).toBe(100000);
    const [pay] = await q("SELECT * FROM supplier_payments WHERE supplier_id = ?", [SUP]);
    expect(pay).toMatchObject({ payment_currency: "IQD", payment_method: "cash" });
    expect(Number(pay.amount_original)).toBe(100000);
    expect(String(pay.notes)).toContain("دفعة عند الشراء");
    const [terms] = await q("SELECT * FROM purchase_payment_terms WHERE purchase_id = ?", [r.id]);
    expect(terms).toMatchObject({ source_type: "supplier", method: "cash", currency: "IQD", payment_channel: "cash", supplier_payment_id: pay.id });
    expect(Number(terms.paid_now)).toBe(100000);
    const list = await caller.list({ page: 1, limit: 50 });
    expect((list.items.find((i: any) => i.id === r.id) as any).paymentTerms).toMatchObject({ status: "paid", paid: 100000, remaining: 0, method: "cash", paymentReversed: false });
  });

  it("supplier CREDIT USD: whole amount is debt, no till movement, due date kept as its own field", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const tillBefore = await tillOut(A);
    const r = await caller.create(supplierInput({
      purchaseCurrency: "USD", priceOriginal: 200.5, name: "شاحن", payment: { method: "credit", dueDate: "2099-01-31" },
    }));
    expect(r).toMatchObject({ paymentMethod: "credit", paidNow: 0, remaining: 200.5 });
    expect(Number((await balance()).balance_usd)).toBe(200.5);
    expect(await tillOut(A)).toBe(tillBefore);
    const [terms] = await q("SELECT * FROM purchase_payment_terms WHERE purchase_id = ?", [r.id]);
    expect(terms).toMatchObject({ method: "credit", due_date: "2099-01-31", supplier_payment_id: null });
  });

  let partialId = "";
  let partialPaymentId = "";
  it("supplier PARTIAL IQD: till pays the part, remainder stays on the account, currencies stay separate", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const before = await balance();
    const tillBefore = await tillOut(A);
    const r = await caller.create(supplierInput({
      name: "سماعة", quantity: 2, priceOriginal: 50000,
      payment: { method: "partial", paidAmount: 30000, dueDate: "2099-02-01" },
    }));
    partialId = r.id;
    expect(r).toMatchObject({ paymentMethod: "partial", paidNow: 30000, remaining: 70000 });
    const after = await balance();
    expect(Number(after.balance_iqd) - Number(before.balance_iqd)).toBe(70000);
    expect(Number(after.balance_usd)).toBe(Number(before.balance_usd));
    expect(await tillOut(A) - tillBefore).toBe(30000);
    const [terms] = await q("SELECT * FROM purchase_payment_terms WHERE purchase_id = ?", [r.id]);
    partialPaymentId = terms.supplier_payment_id;
    const [journal] = await q("SELECT * FROM journal_entries WHERE id = ?", [terms.journal_entry_id]);
    expect(journal).toMatchObject({ entry_type: "supplier_payment" });
    expect(Number(journal.credit_amount_iqd)).toBe(30000);
    expect(terms).toMatchObject({ method: "partial", due_date: "2099-02-01", total_amount: "100000.00" });
  });

  it("supplier validation: bounds, due date, bank reference, till closed, nothing written", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const count = async () => Number((await q("SELECT COUNT(*) AS n FROM supplier_purchases WHERE store_id = ?", [A]))[0].n);
    const n0 = await count();
    for (const payment of [
      { method: "partial" as const },
      { method: "partial" as const, paidAmount: 100000 },
      { method: "partial" as const, paidAmount: 120000 },
      { method: "partial" as const, paidAmount: 1000.5 },
      { method: "credit" as const, dueDate: "2020-01-01" },
      { method: "cash" as const, channel: "bank_transfer" as const },
      { method: "cash" as const, dueDate: "2099-01-01" },
    ]) {
      await expect(caller.create(supplierInput({ name: "x", imei: undefined, payment }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(await count()).toBe(n0);
    // bank transfer with a reference needs no till
    await q("UPDATE cash_register_sessions SET status = 'closed' WHERE id = 'ppt-sess-a'");
    try {
      const ok = await caller.create(supplierInput({ name: "بنك", payment: { method: "cash", channel: "bank_transfer", reference: "TRX-12345" } }));
      expect(ok.paidNow).toBe(100000);
      const [pay] = await q("SELECT * FROM supplier_payments WHERE reference = 'TRX-12345'");
      expect(pay).toMatchObject({ payment_method: "bank_transfer", cash_transaction_id: null });
      // cash with the till closed fails and rolls everything back
      const n1 = await count();
      await expect(caller.create(supplierInput({ name: "كاش", payment: { method: "cash" } }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await count()).toBe(n1);
      // credit never needs a till
      await caller.create(supplierInput({ name: "آجل", payment: { method: "credit" } }));
    } finally {
      await q("UPDATE cash_register_sessions SET status = 'open' WHERE id = 'ppt-sess-a'");
    }
  });

  it("supplier legacy call without payment is unchanged (full credit, no terms row)", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const r = await caller.create(supplierInput({ name: "قديم" }));
    expect(r).toMatchObject({ paymentMethod: "credit", paidNow: 0, remaining: 100000 });
    expect(await q("SELECT id FROM purchase_payment_terms WHERE purchase_id = ?", [r.id])).toEqual([]);
  });

  it("paid purchase cannot change price or be deleted; reversing the payment flips the badge and unlocks edits", async () => {
    const { supplierPurchasesRouter, supplierPaymentsRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    await expect(caller.update({ id: partialId, data: { priceOriginal: 60000 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.delete(partialId)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // non-money edits still work
    await expect(caller.update({ id: partialId, data: { notes: "ملاحظة" } })).resolves.toMatchObject({ success: true });
    const balBefore = await balance();
    await supplierPaymentsRouter.createCaller(ctxFor(A)).void({ id: partialPaymentId, reason: "خطأ في الدفع" });
    const balAfter = await balance();
    expect(Number(balAfter.balance_iqd) - Number(balBefore.balance_iqd)).toBe(30000);
    const list = await caller.list({ page: 1, limit: 100 });
    expect((list.items.find((i: any) => i.id === partialId) as any).paymentTerms).toMatchObject({ status: "credit", paid: 0, remaining: 100000, paymentReversed: true });
    // the initial snapshot is history: even after reversal, money edits stay blocked and nothing is rewritten
    await expect(caller.update({ id: partialId, data: { priceOriginal: 60000 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const [terms] = await q("SELECT * FROM purchase_payment_terms WHERE purchase_id = ?", [partialId]);
    expect(terms).toMatchObject({ method: "partial", total_amount: "100000.00" });
    expect(Number(terms.paid_now)).toBe(30000);
    expect(terms.supplier_payment_id).toBeTruthy();
  });
  it("precision: fractional IQD unit price or sub-cent USD unit price is rejected before any write when paying", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const before = await q("SELECT COUNT(*) AS n FROM supplier_purchases");
    await expect(caller.create(supplierInput({ priceOriginal: 1000.5, payment: { method: "cash" } }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(supplierInput({ purchaseCurrency: "USD", priceOriginal: 100.005, quantity: 3, payment: { method: "partial", paidAmount: 100 } }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const after = await q("SELECT COUNT(*) AS n FROM supplier_purchases");
    expect(Number(after[0].n)).toBe(Number(before[0].n));
  });

  it("store isolation: another store cannot use this supplier or see its payments", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    await expect(supplierPurchasesRouter.createCaller(ctxFor(B)).create(supplierInput({ payment: { method: "cash" } }))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  let partialCustomer: { purchaseId: string; customerPurchaseId: string; debtId: string | null } | null = null;
  it("customer PARTIAL IQD: till pays part, payable debt for the rest with due date, amount stays the full price", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const tillBefore = await tillOut(A);
    const r = await caller.create(custInput(1, { dueDate: "2099-03-01" }));
    partialCustomer = r as any;
    expect(r.cashTransactionId).toBeTruthy();
    expect(r.debtId).toBeTruthy();
    expect(await tillOut(A) - tillBefore).toBe(150000);
    const [debt] = await q("SELECT * FROM debts WHERE id = ?", [r.debtId]);
    expect(debt).toMatchObject({ direction: "payable", currency: "IQD", status: "active" });
    expect(Number(debt.remaining_amount)).toBe(250000);
    expect(String(debt.due_date)).toContain("2099-03-01");
    const [record] = await q("SELECT * FROM customer_purchases WHERE id = ?", [r.customerPurchaseId]);
    expect(record).toMatchObject({ settlement: "partial" });
    expect(Number(record.amount)).toBe(400000);
    const [terms] = await q("SELECT * FROM purchase_payment_terms WHERE purchase_id = ?", [r.purchaseId]);
    expect(terms).toMatchObject({ source_type: "customer", method: "partial", due_date: "2099-03-01" });
    expect(Number(terms.paid_now)).toBe(150000);
    const detail = await caller.get({ purchaseId: r.purchaseId });
    expect(detail.settlement).toBe("partial");
  });

  it("customer partial guards: bounds, needs debtsManage, till required, bad due date; nothing written", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const n0 = Number((await q("SELECT COUNT(*) AS n FROM supplier_purchases WHERE store_id = ?", [A]))[0].n);
    await expect(caller.create(custInput(2, { paidAmount: undefined }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(custInput(2, { paidAmount: 400000 }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(custInput(2, { paidAmount: 0 }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(custInput(2, { dueDate: "2020-01-01" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    holder.debtsManage = false;
    try {
      await expect(caller.create(custInput(2))).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally { holder.debtsManage = true; }
    await expect(customerPurchasesRouter.createCaller(ctxFor(B)).create(custInput(2))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(Number((await q("SELECT COUNT(*) AS n FROM supplier_purchases WHERE store_id = ?", [A]))[0].n)).toBe(n0);
    expect(await q("SELECT id FROM purchase_payment_terms WHERE store_id = ? AND purchase_id NOT IN (SELECT id FROM supplier_purchases)", [A])).toEqual([]);
  });

  it("purchases report exposes status, paid, remaining and due date for both sources", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(ctxFor(A)).purchases({ startDate: today, endDate: today });
    const cust = report.rows.find((row: any) => row.id === partialCustomer!.purchaseId) as any;
    expect(cust).toMatchObject({ sourceType: "customer", settlement: "partial", paymentStatus: "partial", paidNow: 150000, remaining: 250000, dueDate: "2099-03-01" });
    const credit = report.rows.find((row: any) => row.name === "شاحن") as any;
    expect(credit).toMatchObject({ paymentStatus: "credit", paidNow: 0, remaining: 200.5, dueDate: "2099-01-31" });
    const legacy = report.rows.find((row: any) => row.name === "قديم") as any;
    expect(legacy).toMatchObject({ paymentStatus: "credit" });
  });

  it("void customer partial: cash part back in the till, debt part cancelled, reversal for the full amount; blocked if the debt was paid", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    await q("UPDATE debts SET paid_amount = 10000 WHERE id = ?", [partialCustomer!.debtId]);
    await expect(caller.void({ id: partialCustomer!.customerPurchaseId, reason: "إلغاء" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await q("UPDATE debts SET paid_amount = 0 WHERE id = ?", [partialCustomer!.debtId]);
    const result = await caller.void({ id: partialCustomer!.customerPurchaseId, reason: "اتفاق ملغى" });
    const [cash] = await q("SELECT * FROM cash_register_transactions WHERE id = ?", [result.reversalCashTransactionId]);
    expect(cash).toMatchObject({ direction: "in", amount_iqd: 150000 });
    const [debt] = await q("SELECT * FROM debts WHERE id = ?", [partialCustomer!.debtId]);
    expect(debt).toMatchObject({ status: "paid" });
    expect(Number(debt.remaining_amount)).toBe(0);
    const [reversal] = await q("SELECT * FROM financial_reversals WHERE id = ?", [result.reversalId]);
    expect(Number(reversal.amount_iqd)).toBe(400000);
  });
});
