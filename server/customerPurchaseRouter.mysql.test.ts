import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
/**
 * Real-SQL proof for «شراء من زبون». Runs ONLY against an explicitly provided
 * local MySQL test database (127.0.0.1/localhost, name containing "test") via
 * REPORTS_TEST_DATABASE_URL; it never reads DATABASE_URL and is skipped
 * otherwise. Every row uses synthetic store ids and is deleted before/after.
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

const A = "cpur-test-store-a";
const B = "cpur-test-store-b";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "مالك" } });
let today = "";
async function q<T = any>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await holder.pool.query(sqlText, params);
  return rows as T[];
}
async function cleanup() {
  await q("DELETE FROM debt_transactions WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?, ?))", [A, B]);
  for (const table of [
    "customer_purchases", "supplier_purchases", "suppliers", "supplier_payments", "inventory", "inventory_movements",
    "maintenance", "maintenance_events", "cash_register_transactions", "cash_register_sessions", "journal_entries",
    "journal_sequences", "debts", "financial_reversals", "sale_items", "sales",
  ]) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?, ?)", [A, B]);
}
const baseInput = (overrides: Record<string, any> = {}) => ({
  purchaseDate: today,
  seller: { name: "زبون تجريبي", phone: "07700000001", idNumber: "TEST-ID-1" },
  device: { productType: "phone" as const, name: "iPhone 13", model: "iPhone 13", color: "أزرق", storage: "128GB", imei: "356000000000001" },
  condition: { grade: "good" as const, batteryHealth: 86, notes: "خدش خفيف" },
  currency: "IQD" as const,
  price: 450000,
  settlement: "cash" as const,
  destination: "inventory" as const,
  salePriceDinar: 550000,
  ...overrides,
});

describe.skipIf(!isLocal)("customer purchases on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    const { businessDate } = await import("../shared/businessDate");
    today = businessDate();
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    await cleanup();
    await q("INSERT INTO stores (id, name, owner_open_id, slug, exchange_rate) VALUES (?, 'متجر تجريبي أ', ?, ?, 1500), (?, 'متجر تجريبي ب', ?, ?, 1500)",
      [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    // Store A has an open till; store B deliberately has none.
    await q("INSERT INTO cash_register_sessions (id, store_id, opened_by, session_date, status, opening_balance_iqd) VALUES ('cpur-sess-a', ?, 'مالك', ?, 'open', 1000000)", [A, today]);
    // An earlier sale of IMEI ...0009 in store A (history, must not block) and a foreign-store stock row with ...0001.
    await q("INSERT INTO sales (id, store_id, sellerName, customerName, saleDate, invoiceNumber, totalPriceDinar, status) VALUES ('cpur-sale-1', ?, 'علي', 'مشتري سابق', '2026-06-01', 'CPT0001', 900000, 'posted')", [A]);
    await q("INSERT INTO sale_items (id, store_id, sale_id, inventory_id, product_type, name, model, imei, quantity, price_dinar, status) VALUES ('cpur-si-1', ?, 'cpur-sale-1', 'gone-inv', 'phone', 'iPhone 12', 'iPhone 12', '356000000000009', 1, 900000, 'sold')", [A]);
    await q("INSERT INTO inventory (id, store_id, product_type, name, model, imei, quantity, status) VALUES ('cpur-foreign-inv', ?, 'phone', 'Foreign', 'Foreign', '356000000000001', 1, 'in_stock')", [B]);
  });
  afterAll(async () => {
    if (holder.pool) {
      await cleanup();
      await holder.pool.end();
    }
  });

  let cashPurchaseId = "";
  let cashCustomerId = "";
  let payablePurchaseId = "";

  it("cash IQD buy: purchase + inventory + «in» movement + till out + journal credit + customer row", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const result = await caller.create(baseInput());
    cashPurchaseId = result.purchaseId;
    cashCustomerId = result.customerPurchaseId;
    expect(result.destination).toBe("inventory");
    expect(result.cashTransactionId).toBeTruthy();
    expect(result.journalEntryId).toBeTruthy();
    expect(result.debtId).toBeNull();

    const [purchase] = await q("SELECT * FROM supplier_purchases WHERE id = ?", [cashPurchaseId]);
    expect(purchase).toMatchObject({ store_id: A, supplier_id: "__customer__", status: "in_stock", imei: "356000000000001", purchase_currency: "IQD", quantity: 1 });
    expect(Number(purchase.price_iqd)).toBe(450000);
    const [inv] = await q("SELECT * FROM inventory WHERE purchase_id = ? AND store_id = ?", [cashPurchaseId, A]);
    expect(inv).toMatchObject({ status: "in_stock", imei: "356000000000001", quantity: 1, sale_price_dinar: 550000, supplier_id: null });
    expect(Number(inv.purchase_price_dinar)).toBe(450000);
    const movements = await q("SELECT movement_type, source FROM inventory_movements WHERE inventory_item_id = ?", [inv.id]);
    expect(movements).toEqual([{ movement_type: "in", source: "customer_purchase" }]);
    const [cash] = await q("SELECT * FROM cash_register_transactions WHERE id = ?", [result.cashTransactionId]);
    expect(cash).toMatchObject({ store_id: A, session_id: "cpur-sess-a", transaction_type: "customer_purchase", direction: "out", amount_iqd: 450000, reference_type: "customer_purchase", reference_id: cashCustomerId });
    const [journal] = await q("SELECT * FROM journal_entries WHERE id = ?", [result.journalEntryId]);
    expect(journal).toMatchObject({ entry_type: "customer_purchase", credit_amount_iqd: 450000, entry_date: today, related_party: "زبون تجريبي" });
    const [record] = await q("SELECT * FROM customer_purchases WHERE id = ?", [cashCustomerId]);
    expect(record).toMatchObject({ store_id: A, purchase_id: cashPurchaseId, settlement: "cash", currency: "IQD", device_condition: "good", battery_health: 86, status: "active", seller_id_number: "TEST-ID-1", id_photo_key: null });

    // The foreign-store row with the same IMEI never blocked store A, and store B cannot read A's record.
    await expect(customerPurchasesRouter.createCaller(ctxFor(B)).get({ purchaseId: cashPurchaseId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const detail = await caller.get({ purchaseId: cashPurchaseId });
    expect(detail).toMatchObject({ sellerName: "زبون تجريبي", hasIdPhoto: false, history: null });
    expect(detail).not.toHaveProperty("idPhotoKey");
  });

  it("IMEI in stock is blocked (CONFLICT, nothing written); imeiCheck reports it", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const check = await caller.imeiCheck({ imei: " 3560 0000 0000 001 " });
    expect(check.blocking).toMatchObject({ where: "inventory", status: "in_stock" });
    const before = await q("SELECT COUNT(*) AS n FROM supplier_purchases WHERE store_id = ?", [A]);
    await expect(caller.create(baseInput({ seller: { name: "شخص آخر", phone: "07700000002" } }))).rejects.toMatchObject({ code: "CONFLICT" });
    const after = await q("SELECT COUNT(*) AS n FROM supplier_purchases WHERE store_id = ?", [A]);
    expect(Number(after[0].n)).toBe(Number(before[0].n));
  });

  it("an earlier sale is history only: buy succeeds, history is stored and returned", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const check = await caller.imeiCheck({ imei: "356000000000009" });
    expect(check.blocking).toBeNull();
    expect(check.sales).toEqual([expect.objectContaining({ invoiceNumber: "CPT0001", customerName: "مشتري سابق", priceDinar: 900000 })]);
    const result = await caller.create(baseInput({
      seller: { name: "مشتري سابق", phone: "07700000003" },
      device: { productType: "phone", name: "iPhone 12", model: "iPhone 12", imei: "356000000000009" },
      condition: { grade: "excellent" },
      price: 300000,
      idPhoto: { contentType: "image/jpeg", base64: "data-is-not-checked-by-the-mocked-storage" },
    }));
    expect(result.priorSalesCount).toBe(1);
    const detail = await caller.get({ purchaseId: result.purchaseId });
    expect(detail.hasIdPhoto).toBe(true);
    expect(detail.history?.sales).toHaveLength(1);
    expect((await caller.idPhotoUrl({ purchaseId: result.purchaseId })).url).toContain(result.customerPurchaseId);
  });

  it("payable USD buy: store rate, payable debt with the link note, no till movement", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const tillBefore = await q("SELECT COUNT(*) AS n FROM cash_register_transactions WHERE store_id = ?", [A]);
    const result = await caller.create(baseInput({
      seller: { name: "بائع بالدين", phone: "07700000004" },
      device: { productType: "phone", name: "Galaxy S22", model: "Galaxy S22", imei: "356000000000004" },
      currency: "USD", price: 250.5, settlement: "payable",
    }));
    payablePurchaseId = result.purchaseId;
    expect(result.cashTransactionId).toBeNull();
    const [purchase] = await q("SELECT * FROM supplier_purchases WHERE id = ?", [payablePurchaseId]);
    expect(Number(purchase.exchange_rate_at_purchase)).toBe(1500);
    expect(Number(purchase.price_usd)).toBe(250.5);
    expect(Number(purchase.price_iqd)).toBe(375750);
    const [debt] = await q("SELECT * FROM debts WHERE id = ?", [result.debtId]);
    expect(debt).toMatchObject({ store_id: A, direction: "payable", currency: "USD", status: "active", customer_name: "بائع بالدين" });
    expect(Number(debt.remaining_amount)).toBe(250.5);
    expect(String(debt.notes)).toContain(result.customerPurchaseId);
    const tx = await q("SELECT type, amount FROM debt_transactions WHERE debt_id = ?", [result.debtId]);
    expect(tx.map((row) => [row.type, Number(row.amount)])).toEqual([["purchase", 250.5]]);
    const tillAfter = await q("SELECT COUNT(*) AS n FROM cash_register_transactions WHERE store_id = ?", [A]);
    expect(Number(tillAfter[0].n)).toBe(Number(tillBefore[0].n));
  });

  it("guards: payable needs debtsManage; cash needs an open till (rolled back); maintenance only for phones", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    holder.debtsManage = false;
    try {
      await expect(customerPurchasesRouter.createCaller(ctxFor(A)).create(baseInput({
        device: { productType: "phone", name: "X", imei: "356000000000005" }, settlement: "payable",
      }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      holder.debtsManage = true;
    }
    await expect(customerPurchasesRouter.createCaller(ctxFor(B)).create(baseInput({
      device: { productType: "phone", name: "X", imei: "356000000000006" },
    }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await q("SELECT id FROM supplier_purchases WHERE store_id = ?", [B])).toEqual([]);
    expect(await q("SELECT id FROM customer_purchases WHERE store_id = ?", [B])).toEqual([]);
    await expect(customerPurchasesRouter.createCaller(ctxFor(A)).create(baseInput({
      device: { productType: "accessory", name: "سماعة" }, destination: "maintenance",
    }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(customerPurchasesRouter.createCaller(ctxFor(A)).create(baseInput({
      device: { productType: "phone", name: "بلا IMEI" },
    }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("maintenance destination: no stock row, pending maintenance + event; void is refused", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const result = await caller.create(baseInput({
      device: { productType: "phone", name: "Pixel 7", model: "Pixel 7", imei: "356000000000007" },
      condition: { grade: "needs_maintenance", notes: "شاشة مكسورة" }, destination: "maintenance", price: 150000,
    }));
    expect(result.destination).toBe("maintenance");
    expect(await q("SELECT id FROM inventory WHERE purchase_id = ?", [result.purchaseId])).toEqual([]);
    const [maintenance] = await q("SELECT * FROM maintenance WHERE id = ?", [result.maintenanceId]);
    expect(maintenance).toMatchObject({ store_id: A, purchase_id: result.purchaseId, status: "pending", description: "شاشة مكسورة" });
    const events = await q("SELECT event_type FROM maintenance_events WHERE maintenance_id = ?", [result.maintenanceId]);
    expect(events).toEqual([{ event_type: "created" }]);
    const [purchase] = await q("SELECT status FROM supplier_purchases WHERE id = ?", [result.purchaseId]);
    expect(purchase.status).toBe("in_maintenance");
    // Device IMEI in an open purchase blocks a second buy.
    expect((await caller.imeiCheck({ imei: "356000000000007" })).blocking).toMatchObject({ where: "purchase" });
    await expect(caller.void({ id: result.customerPurchaseId, reason: "خطأ إدخال" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("supplier list shows the «من زبون» summary; supplier create/delete refuse customer rows", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const list = await caller.list({ page: 1, limit: 50 });
    const row = list.items.find((item: any) => item.id === cashPurchaseId) as any;
    expect(row.customerPurchase).toMatchObject({ id: cashCustomerId, sellerName: "زبون تجريبي", settlement: "cash", status: "active", hasIdPhoto: false });
    expect(row.customerPurchase).not.toHaveProperty("idPhotoKey");
    await expect(caller.delete(cashPurchaseId)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({ supplierId: "__customer__", purchaseDate: today, name: "تحايل", priceOriginal: 1, purchaseCurrency: "IQD" } as any))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await q("SELECT id FROM supplier_purchases WHERE id = ?", [cashPurchaseId])).toHaveLength(1);
  });

  it("purchases report counts customer buys separately inside the totals", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(ctxFor(A)).purchases({ startDate: today, endDate: today });
    // Active customer buys today: 450000 IQD + 300000 IQD + 150000 IQD (maintenance) + 250.50 USD.
    expect(report.summary).toMatchObject({ customerCount: 4, customerIQD: 900000, customerUSD: 250.5 });
    const cashRow = report.rows.find((row: any) => row.id === cashPurchaseId) as any;
    expect(cashRow).toMatchObject({ sourceType: "customer", sellerName: "زبون تجريبي", supplierName: "زبون تجريبي", settlement: "cash" });
  });

  it("daily money: till out under «شراء جهاز من زبون» and the payable listed as deferred", async () => {
    const { loadDailyMoneyReport } = await import("./dailyMoneyReport");
    const report = await loadDailyMoneyReport({ storeId: A, date: today, storeName: "متجر تجريبي أ", executor: holder.db });
    const category = report.byCategory.find((row) => row.category === "customerPurchases");
    // 450000 + 300000 + 150000 (maintenance destination, also paid cash)
    expect(category).toMatchObject({ direction: "out", amountIQD: 900000, count: 3 });
    const deferred = report.deferred.filter((row) => row.kind === "customer_purchase_payable");
    expect(deferred).toHaveLength(1);
    expect(deferred[0]).toMatchObject({ amountUSD: 250.5, party: "بائع بالدين" });
  });

  it("void cash: cash back in, journal debit, stock removed with «out», reversal saved, once only", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const [inv] = await q("SELECT id FROM inventory WHERE purchase_id = ?", [cashPurchaseId]);
    const result = await caller.void({ id: cashCustomerId, reason: "البائع استرجع جهازه" });
    const [cash] = await q("SELECT * FROM cash_register_transactions WHERE id = ?", [result.reversalCashTransactionId]);
    expect(cash).toMatchObject({ transaction_type: "customer_purchase_reversal", direction: "in", amount_iqd: 450000, reference_type: "financial_reversal", reference_id: result.reversalId });
    const [journal] = await q("SELECT * FROM journal_entries WHERE id = ?", [result.reversalJournalEntryId]);
    expect(journal).toMatchObject({ entry_type: "customer_purchase_reversal", debit_amount_iqd: 450000 });
    expect(await q("SELECT id FROM inventory WHERE id = ?", [inv.id])).toEqual([]);
    const movements = await q("SELECT movement_type FROM inventory_movements WHERE inventory_item_id = ? ORDER BY movement_type", [inv.id]);
    expect(movements.map((row) => row.movement_type)).toEqual(["in", "out"]);
    expect((await q("SELECT status FROM supplier_purchases WHERE id = ?", [cashPurchaseId]))[0].status).toBe("voided");
    const [record] = await q("SELECT * FROM customer_purchases WHERE id = ?", [cashCustomerId]);
    expect(record).toMatchObject({ status: "voided", void_reason: "البائع استرجع جهازه", reversal_id: result.reversalId });
    const [reversal] = await q("SELECT * FROM financial_reversals WHERE id = ?", [result.reversalId]);
    expect(reversal).toMatchObject({ source_type: "customer_purchase", source_id: cashCustomerId, amount_iqd: 450000 });
    await expect(caller.void({ id: cashCustomerId, reason: "مرة ثانية" })).rejects.toMatchObject({ code: "CONFLICT" });
    // The voided IMEI no longer blocks a new buy and the voided row leaves the report totals.
    expect((await caller.imeiCheck({ imei: "356000000000001" })).blocking).toBeNull();
    const { reportsRouter } = await import("./reportsRouter");
    const report = await reportsRouter.createCaller(ctxFor(A)).purchases({ startDate: today, endDate: today });
    expect(report.summary).toMatchObject({ customerCount: 3, customerIQD: 450000 });
    expect(report.rows.some((row: any) => row.id === cashPurchaseId)).toBe(false);
  });

  it("void payable: debt cancelled to zero/paid with an adjustment; blocked once anything was paid", async () => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const caller = customerPurchasesRouter.createCaller(ctxFor(A));
    const [record] = await q("SELECT id, debt_id FROM customer_purchases WHERE purchase_id = ?", [payablePurchaseId]);
    await q("UPDATE debts SET paid_amount = 10 WHERE id = ?", [record.debt_id]);
    await expect(caller.void({ id: payablePurchaseId, reason: "إلغاء" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await q("UPDATE debts SET paid_amount = 0 WHERE id = ?", [record.debt_id]);
    const tillBefore = await q("SELECT COUNT(*) AS n FROM cash_register_transactions WHERE store_id = ?", [A]);
    const result = await caller.void({ id: payablePurchaseId, reason: "اتفاق ملغى" });
    expect(result.reversalCashTransactionId).toBeNull();
    const [debt] = await q("SELECT * FROM debts WHERE id = ?", [record.debt_id]);
    expect(debt.status).toBe("paid");
    expect(Number(debt.total_amount)).toBe(0);
    expect(Number(debt.remaining_amount)).toBe(0);
    const tx = await q("SELECT type, amount FROM debt_transactions WHERE debt_id = ? ORDER BY type", [record.debt_id]);
    expect(tx.map((row) => [row.type, Number(row.amount)])).toEqual([["adjustment", -250.5], ["purchase", 250.5]]);
    const tillAfter = await q("SELECT COUNT(*) AS n FROM cash_register_transactions WHERE store_id = ?", [A]);
    expect(Number(tillAfter[0].n)).toBe(Number(tillBefore[0].n));
    expect((await q("SELECT status FROM customer_purchases WHERE id = ?", [record.id]))[0].status).toBe("voided");
  });
});
