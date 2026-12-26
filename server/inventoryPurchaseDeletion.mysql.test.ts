import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Explicit opt-in only: never reads DATABASE_URL/REPORTS_TEST_DATABASE_URL.
 * Existing schema only, synthetic stores only, no migration or production access.
 * MILON_INVENTORY_MYSQL_URL must name a *_test database on 127.0.0.1 (any port).
 */
const url = process.env.MILON_INVENTORY_MYSQL_URL || "";
let safeLocalUrl = false;
if (url) {
  try {
    const parsed = new URL(url);
    safeLocalUrl = parsed.protocol === "mysql:"
      && parsed.hostname === "127.0.0.1"
      && /^\/[a-z0-9_]+_test$/i.test(parsed.pathname)
      && !parsed.search && !parsed.hash;
  } catch { /* Never include a malformed URL (potential credentials) in errors. */ }
  if (!safeLocalUrl) throw new Error("MILON_INVENTORY_MYSQL_URL must use local 127.0.0.1 and a *_test database; no connection attempted.");
}

const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema, pool: null,
    queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  requireStoreAdmin: (options?: any) => options?.next ? options.next() : async ({ next }: any) => next(),
  userHasPermission: async () => true,
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./customerPurchaseStorage", () => ({
  uploadPrivateCustomerIdPhoto: async () => { throw new Error("No identity photos in this synthetic test"); },
  getPrivateCustomerIdPhotoUrl: async () => { throw new Error("No identity photos in this synthetic test"); },
}));

const A = "invdel-test-store-a";
const B = "invdel-test-store-b";
const SUP = "invdel-test-supplier";
const SESSION = "invdel-test-session";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "مالك تجريبي" } });
const TABLES = [
  "inventory", "supplier_purchases", "customer_purchases", "inventory_movements", "suppliers",
  "purchase_payment_terms", "supplier_payments", "cash_register_transactions", "cash_register_sessions",
  "journal_entries", "journal_sequences", "debts", "financial_reversals", "trash", "maintenance", "maintenance_events", "accounting_periods", "audit_log",
] as const;
let today = "";
async function q<T = any>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await holder.pool.query(sqlText, params);
  return rows as T[];
}
async function cleanup() {
  await q("DELETE FROM debt_transactions WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?, ?))", [A, B]);
  for (const table of [...TABLES].reverse()) await q(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  await q("DELETE FROM stores WHERE id IN (?, ?)", [A, B]);
}
async function snapshot() {
  const result: Record<string, unknown> = {};
  for (const table of TABLES) {
    const key = table === "journal_sequences" ? "store_id" : "id";
    result[table] = await q(`SELECT * FROM ${table} WHERE store_id IN (?, ?) ORDER BY ${key}`, [A, B]);
  }
  result.debtTransactions = await q("SELECT * FROM debt_transactions WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?, ?)) ORDER BY id", [A, B]);
  return result;
}
async function assertDeleteBlocked(inventoryId: string) {
  const { inventoryRouter } = await import("./inventoryRouter");
  const before = await snapshot();
  await expect(inventoryRouter.createCaller(ctxFor(A)).delete(inventoryId)).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringContaining("Purchase-linked inventory cannot be deleted"),
  });
  expect(await snapshot()).toEqual(before);
}

// No schema creation: the configured isolated database must already be prepared.
describe.skipIf(!safeLocalUrl)("purchase-linked inventory deletion on strictly isolated MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    const { businessDate } = await import("../shared/businessDate");
    today = businessDate();
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    const [database] = await q("SELECT DATABASE() AS name");
    expect(database.name).toBe(new URL(url).pathname.slice(1));
    await cleanup();
    await q("INSERT INTO stores (id, name, owner_open_id, slug, exchange_rate) VALUES (?, 'متجر حذف تجريبي أ', ?, ?, 1500), (?, 'متجر حذف تجريبي ب', ?, ?, 1500)", [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO suppliers (id, user_id, store_id, name, balance_usd, balance_iqd) VALUES (?, ?, ?, 'مورد حذف تجريبي', 0, 0)", [SUP, `owner-${A}`, A]);
    await q("INSERT INTO cash_register_sessions (id, store_id, opened_by, session_date, status, opening_balance_iqd) VALUES (?, ?, 'مالك تجريبي', ?, 'open', 5000000)", [SESSION, A, today]);
  });
  afterAll(async () => {
    if (holder.pool) {
      try { await cleanup(); } finally { await holder.pool.end(); }
    }
  });

  it.each([
    { name: "IQD partial", currency: "IQD" as const, price: 50000, quantity: 3, payment: { method: "partial" as const, paidAmount: 30000 } },
    { name: "USD credit", currency: "USD" as const, price: 125.5, quantity: 2, payment: { method: "credit" as const } },
    { name: "legacy supplier credit", currency: "IQD" as const, price: 20000, quantity: 1, payment: undefined },
  ])("real supplier create → rejected delete keeps all rows and balances unchanged ($name)", async (fixture) => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const beforeBalance = (await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP]))[0];
    const purchase = await supplierPurchasesRouter.createCaller(ctxFor(A)).create({
      supplierId: SUP, purchaseDate: today, name: `صنف حذف تجريبي ${fixture.name}`,
      productType: "accessory", quantity: fixture.quantity, purchaseCurrency: fixture.currency,
      priceOriginal: fixture.price, salePriceDinar: 75000, destination: "inventory", payment: fixture.payment,
    });
    expect(purchase.inventoryId).toBeTruthy();
    const inventoryId = purchase.inventoryId!;
    expect(await q("SELECT id, purchase_id, quantity, status FROM inventory WHERE id = ?", [inventoryId]))
      .toEqual([{ id: inventoryId, purchase_id: purchase.id, quantity: fixture.quantity, status: "in_stock" }]);
    expect(await q("SELECT inventory_item_id, movement_type, quantity, reference_id FROM inventory_movements WHERE inventory_item_id = ?", [inventoryId]))
      .toEqual([{ inventory_item_id: inventoryId, movement_type: "in", quantity: fixture.quantity, reference_id: purchase.id }]);
    const afterBalance = (await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP]))[0];
    const column = fixture.currency === "IQD" ? "balance_iqd" : "balance_usd";
    expect(Number(afterBalance[column]) - Number(beforeBalance[column])).toBe(purchase.remaining);
    await assertDeleteBlocked(inventoryId);
    const list = await supplierPurchasesRouter.createCaller(ctxFor(A)).list({ page: 1, limit: 50 });
    expect(list.items.find((item: any) => item.id === purchase.id)?.inventoryAvailability)
      .toMatchObject({ state: "available", recordedQuantity: fixture.quantity, availableQuantity: fixture.quantity });
  });

  it.each(["cash", "payable"] as const)("real customer %s create → rejected delete preserves purchase, movements, till/debt and balances", async (settlement) => {
    const { customerPurchasesRouter } = await import("./customerPurchaseRouter");
    const purchase = await customerPurchasesRouter.createCaller(ctxFor(A)).create({
      purchaseDate: today, seller: { name: "بائع حذف تجريبي", phone: "07700000000" },
      device: { productType: "phone", name: "Synthetic phone", imei: settlement === "cash" ? "356990000000001" : "356990000000002" },
      condition: { grade: "good" }, currency: "IQD", price: 250000,
      settlement, destination: "inventory", salePriceDinar: 350000,
    });
    const [item] = await q("SELECT id, purchase_id FROM inventory WHERE purchase_id = ? AND store_id = ?", [purchase.purchaseId, A]);
    expect(item.purchase_id).toBe(purchase.purchaseId);
    expect(await q("SELECT inventory_item_id, source FROM inventory_movements WHERE inventory_item_id = ?", [item.id]))
      .toEqual([{ inventory_item_id: item.id, source: "customer_purchase" }]);
    await assertDeleteBlocked(item.id);
  });

  it("zero stock stays linked and depleted while the historical purchase and supplier payable remain", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { inventoryRouter } = await import("./inventoryRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const purchase = await caller.create({ supplierId: SUP, purchaseDate: today, productType: "spare_part", name: "قطعة جرد تجريبية", quantity: 1, purchaseCurrency: "IQD", priceOriginal: 10000 });
    const purchaseBefore = await q("SELECT * FROM supplier_purchases WHERE id = ?", [purchase.id]);
    const balanceBefore = await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP]);
    await inventoryRouter.createCaller(ctxFor(A)).stockCount({ id: purchase.inventoryId!, physicalQuantity: 0, countDate: today, notes: "جرد اصطناعي فقط" });
    await assertDeleteBlocked(purchase.inventoryId!);
    expect(await q("SELECT * FROM supplier_purchases WHERE id = ?", [purchase.id])).toEqual(purchaseBefore);
    expect(await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP])).toEqual(balanceBefore);
    expect((await caller.list({ page: 1, limit: 50 })).items.find((item: any) => item.id === purchase.id)?.inventoryAvailability)
      .toEqual({ state: "depleted", recordedQuantity: 0, availableQuantity: 0, linkedInventoryCount: 1 });
  });

  it("foreign-store caller cannot discover or delete a linked purchase row", async () => {
    const { inventoryRouter } = await import("./inventoryRouter");
    const [item] = await q("SELECT id FROM inventory WHERE store_id = ? LIMIT 1", [A]);
    const before = await snapshot();
    await expect(inventoryRouter.createCaller(ctxFor(B)).delete(item.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await snapshot()).toEqual(before);
  });

  // Appended cancellation coverage: use real callers; SQL is fixture setup/assertion only.
  const reason = "mistaken duplicate";
  type Receipt = { id: string; inventoryId: string; remaining: number; quantity: number; unitPrice: string; currency: "IQD" | "USD" };
  async function receipt(options: { currency?: "IQD" | "USD"; quantity?: number; price?: number; payment?: { method: "credit" } | { method: "partial"; paidAmount: number }; imei?: string } = {}): Promise<Receipt> {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const quantity = options.quantity ?? 1;
    const unitPrice = String(options.price ?? 20000);
    const currency = options.currency ?? "IQD";
    const created = await supplierPurchasesRouter.createCaller(ctxFor(A)).create({
      supplierId: SUP, purchaseDate: today, name: "Synthetic untouched cancellation receipt",
      productType: options.imei ? "phone" : "accessory", imei: options.imei,
      quantity, purchaseCurrency: currency, priceOriginal: Number(unitPrice),
      salePriceDinar: 75000, destination: "inventory", payment: options.payment,
    });
    expect(created.inventoryId).toBeTruthy();
    return { id: created.id, inventoryId: created.inventoryId!, remaining: created.remaining, quantity, unitPrice, currency };
  }
  function deletionInput(purchase: Receipt) {
    return { id: purchase.id, expectedQuantity: purchase.quantity, expectedUnitPrice: purchase.unitPrice,
      expectedCurrency: purchase.currency, expectedSupplierId: SUP, reason };
  }
  async function trashFor(purchase: Receipt) {
    const rows = await q("SELECT * FROM trash WHERE store_id = ? AND original_id = ? ORDER BY id", [A, purchase.id]);
    expect(rows).toHaveLength(1);
    return rows[0];
  }
  async function liveSnapshot() {
    const { trash: _trash, audit_log: _audit, ...live } = await snapshot();
    // Keep actual mysql DATE/DECIMAL/Date values, including every timestamp.
    return live;
  }
  async function originalRows(purchase: Receipt) {
    return {
      purchase: await q("SELECT * FROM supplier_purchases WHERE store_id = ? AND id = ?", [A, purchase.id]),
      inventory: await q("SELECT * FROM inventory WHERE store_id = ? AND purchase_id = ? ORDER BY id", [A, purchase.id]),
      terms: await q("SELECT * FROM purchase_payment_terms WHERE store_id = ? AND purchase_id = ?", [A, purchase.id]),
      movements: await q("SELECT * FROM inventory_movements WHERE store_id = ? AND inventory_item_id = ? ORDER BY id", [A, purchase.inventoryId]),
    };
  }
  function archivedObjects(trash: Record<string, unknown>): Record<string, unknown>[] {
    const objects: Record<string, unknown>[] = [];
    const visit = (value: unknown) => {
      if (typeof value === "string" && /^[\[{]/.test(value.trim())) {
        try { visit(JSON.parse(value)); } catch { /* Non-JSON text is not an archive row. */ }
      } else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object" && !(value instanceof Date)) {
        objects.push(value as Record<string, unknown>);
        Object.values(value).forEach(visit);
      }
    };
    Object.values(trash).forEach(visit);
    return objects;
  }
  async function assertArchived(purchase: Receipt, original: Awaited<ReturnType<typeof originalRows>>) {
    expect(original.purchase).toHaveLength(1);
    expect(original.inventory).toHaveLength(1);
    expect(original.movements).toHaveLength(1);
    const removed = await originalRows(purchase);
    expect(removed).toEqual({ purchase: [], inventory: [], terms: [], movements: [] });
    const trash = await trashFor(purchase);
    expect(JSON.parse(trash.related_data).reason).toBe(reason);
    const archived = archivedObjects(trash);
    for (const row of [...original.purchase, ...original.inventory, ...original.terms, ...original.movements]) {
      expect(archived.filter(value => value.id === row.id)).toHaveLength(1);
    }
    // An archived original movement must never remain in the live movement table.
    expect(await q("SELECT * FROM inventory_movements WHERE id = ?", [original.movements[0].id])).toEqual([]);
    return trash;
  }
  async function assertCancellationBlocked(purchase: Receipt, input = deletionInput(purchase), storeId = A) {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const before = await snapshot();
    const deletion = supplierPurchasesRouter.createCaller(ctxFor(storeId)).delete(input);
    if (storeId === A) await expect(deletion).rejects.toMatchObject({code: expect.stringMatching(/^(BAD_REQUEST|CONFLICT)$/)});
    else await expect(deletion).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await snapshot()).toEqual(before);
  }
  async function insertCopy(table: "inventory" | "inventory_movements", row: Record<string, unknown>) {
    const columns = Object.keys(row);
    await q(`INSERT INTO ${table} (${columns.map(key => `\`${key}\``).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, Object.values(row));
  }

  it.each([
    { name: "legacy IQD without terms", options: {}, terms: 0 },
    { name: "explicit USD credit, 3 × 1.15", options: { currency: "USD" as const, quantity: 3, price: 1.15, payment: { method: "credit" as const } }, terms: 1 },
  ])("supplier delete → trash restore preserves complete original rows ($name)", async ({ options, terms }) => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt(options);
    const original = await originalRows(purchase);
    expect(original.terms).toHaveLength(terms);
    const before = await liveSnapshot();
    const [balance] = await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP]);
    await supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase));
    const trash = await assertArchived(purchase, original);
    expect((await trashRouter.createCaller(ctxFor(A)).list()).find(row => row.id === trash.id)?.relatedData).toBeNull();
    const deleted = await liveSnapshot();
    for (const table of ["supplier_payments", "financial_reversals", "cash_register_transactions", "cash_register_sessions", "journal_entries", "journal_sequences"] as const) {
      expect(deleted[table]).toEqual(before[table]);
    }
    const [afterBalance] = await q("SELECT balance_iqd, balance_usd FROM suppliers WHERE id = ?", [SUP]);
    const column = purchase.currency === "USD" ? "balance_usd" : "balance_iqd";
    const other = purchase.currency === "USD" ? "balance_iqd" : "balance_usd";
    expect(Number(afterBalance[column])).toBe(Number((Number(balance[column]) - purchase.remaining).toFixed(2)));
    expect(afterBalance[other]).toEqual(balance[other]);
    await trashRouter.createCaller(ctxFor(A)).restore({ trashId: trash.id, userId: ctxFor(A).user.userId });
    expect(await originalRows(purchase)).toEqual(original);
    expect(await liveSnapshot()).toEqual(before);
    const found = await supplierPurchasesRouter.createCaller(ctxFor(A)).list({ page: 1, limit: 50, search: purchase.id });
    expect(found.items.map((item: any) => item.id)).toEqual([purchase.id]);
    expect(found.items[0].inventoryAvailability).toEqual({ state: "available", recordedQuantity: purchase.quantity,
      availableQuantity: purchase.quantity, linkedInventoryCount: 1 });
  });

  it("blocks active partial payment, then permits voided payment without removing its reversal, till or ledger history", async () => {
    const { supplierPurchasesRouter, supplierPaymentsRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt({ price: 50000, quantity: 3, payment: { method: "partial", paidAmount: 30000 } });
    await assertCancellationBlocked(purchase);
    const original = await originalRows(purchase);
    expect(original.terms).toHaveLength(1);
    const payments = await q("SELECT * FROM supplier_payments WHERE store_id = ? AND id = ?", [A, original.terms[0].supplier_payment_id]);
    expect(payments).toHaveLength(1);
    const reversalsBefore = await q("SELECT * FROM financial_reversals WHERE store_id = ? ORDER BY id", [A]);
    await supplierPaymentsRouter.createCaller(ctxFor(A)).void({ id: payments[0].id, reason });
    const reversals = await q("SELECT * FROM financial_reversals WHERE store_id = ? ORDER BY id", [A]);
    expect(reversals).toHaveLength(reversalsBefore.length + 1);
    const before = await liveSnapshot();
    const voidedOriginal = await originalRows(purchase);
    await supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase));
    const trash = await assertArchived(purchase, voidedOriginal);
    const deleted = await liveSnapshot();
    for (const table of ["supplier_payments", "financial_reversals", "cash_register_transactions", "cash_register_sessions", "journal_entries", "journal_sequences"] as const) {
      expect(deleted[table]).toEqual(before[table]);
    }
    await trashRouter.createCaller(ctxFor(A)).restore({ trashId: trash.id, userId: ctxFor(A).user.userId });
    expect(await originalRows(purchase)).toEqual(voidedOriginal);
    expect(await liveSnapshot()).toEqual(before);
    expect(await q("SELECT * FROM financial_reversals WHERE store_id = ? ORDER BY id", [A])).toEqual(reversals);
  });

  it("concurrent cancellation and restoration each succeed exactly once", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt({ currency: "USD", quantity: 3, price: 1.15, payment: { method: "credit" } });
    const before = await liveSnapshot();
    const original = await originalRows(purchase);
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const deletions = await Promise.allSettled([caller.delete(deletionInput(purchase)), caller.delete(deletionInput(purchase))]);
    expect(deletions.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(deletions.filter(result => result.status === "rejected")).toHaveLength(1);
    const trash = await assertArchived(purchase, original);
    const restore = trashRouter.createCaller(ctxFor(A));
    const input = { trashId: trash.id, userId: ctxFor(A).user.userId };
    const restorations = await Promise.allSettled([restore.restore(input), restore.restore(input)]);
    expect(restorations.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(restorations.filter(result => result.status === "rejected")).toHaveLength(1);
    expect(await originalRows(purchase)).toEqual(original);
    expect(await liveSnapshot()).toEqual(before);
    const entries = await q("SELECT action, user_id, details FROM audit_log WHERE store_id=? AND resource_id=? ORDER BY action", [A,purchase.id]);
    expect(entries.map(r => r.action)).toEqual(["supplierPurchases.delete", "supplierPurchases.restore"]);
    for (const entry of entries) {
      expect(entry.user_id).toBe(ctxFor(A).user.userId);
      expect(JSON.parse(entry.details)).toMatchObject({reason, trashId:trash.id, inventoryId:purchase.inventoryId, currency:"USD", quantity:3});
    }
    const restored = await snapshot();
    await expect(restore.restore(input)).rejects.toBeDefined();
    expect(await snapshot()).toEqual(restored);
  });

  it("wrong-store callers cannot cancel a purchase or restore its trash", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt();
    await assertCancellationBlocked(purchase, deletionInput(purchase), B);
    await supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase));
    const trash = await trashFor(purchase);
    const before = await snapshot();
    await expect(trashRouter.createCaller(ctxFor(B)).restore({ trashId: trash.id, userId: ctxFor(B).user.userId }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await snapshot()).toEqual(before);
    expect((await supplierPurchasesRouter.createCaller(ctxFor(B)).list({ page: 1, limit: 50, search: purchase.id })).items).toEqual([]);
    await trashRouter.createCaller(ctxFor(A)).restore({ trashId: trash.id, userId: ctxFor(A).user.userId });
  });

  it.each(["quantity", "unitPrice", "currency", "supplier"] as const)("stale %s confirmation rolls back every row and balance", async (field) => {
    const purchase = await receipt();
    const input = deletionInput(purchase);
    if (field === "quantity") input.expectedQuantity += 1;
    if (field === "unitPrice") input.expectedUnitPrice = "20001";
    if (field === "currency") input.expectedCurrency = "USD";
    if (field === "supplier") input.expectedSupplierId = "invdel-test-stale-supplier";
    await assertCancellationBlocked(purchase, input);
  });

  it("reserved stock cannot be cancelled even when the receipt quantity is untouched", async () => {
    const purchase = await receipt({ quantity: 3 });
    await q("UPDATE inventory SET reserved_quantity = 1 WHERE id = ? AND store_id = ?", [purchase.inventoryId, A]);
    await assertCancellationBlocked(purchase);
  });

  it("any additional movement blocks cancellation, including a zero-net out/in pair", async () => {
    const purchase = await receipt({ quantity: 3 });
    const [movement] = await q("SELECT * FROM inventory_movements WHERE inventory_item_id = ?", [purchase.inventoryId]);
    await insertCopy("inventory_movements", { ...movement, id: `invdel-out-${purchase.id.slice(-16)}`, movement_type: "out", quantity: 1 });
    await assertCancellationBlocked(purchase);
    await insertCopy("inventory_movements", { ...movement, id: `invdel-in-${purchase.id.slice(-16)}`, movement_type: "in", quantity: 1 });
    expect((await q("SELECT quantity FROM inventory WHERE id = ?", [purchase.inventoryId]))[0].quantity).toBe(purchase.quantity);
    await assertCancellationBlocked(purchase);
  });

  it("insufficient supplier payable blocks cancellation without partial archival", async () => {
    const purchase = await receipt({ payment: { method: "credit" } });
    const [balance] = await q("SELECT balance_iqd FROM suppliers WHERE id = ?", [SUP]);
    await q("UPDATE suppliers SET balance_iqd = 0 WHERE id = ? AND store_id = ?", [SUP, A]);
    try { await assertCancellationBlocked(purchase); }
    finally { await q("UPDATE suppliers SET balance_iqd = ? WHERE id = ? AND store_id = ?", [balance.balance_iqd, SUP, A]); }
  });

  it("IMEI conflict rolls back restoration completely; removing conflict permits exact restoration", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt({ imei: "356990000000099" });
    const original = await originalRows(purchase);
    expect(original.inventory[0].imei).toBe("356990000000099");
    const before = await liveSnapshot();
    await supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase));
    const trash = await assertArchived(purchase, original);
    const conflictId = `invdel-conflict-${purchase.id.slice(-16)}`;
    await insertCopy("inventory", { ...original.inventory[0], id: conflictId, purchase_id: null });
    const conflicted = await snapshot();
    const caller = trashRouter.createCaller(ctxFor(A));
    await expect(caller.restore({ trashId: trash.id, userId: ctxFor(A).user.userId })).rejects.toBeDefined();
    expect(await snapshot()).toEqual(conflicted);
    await q("DELETE FROM inventory WHERE id = ? AND store_id = ?", [conflictId, A]);
    await caller.restore({ trashId: trash.id, userId: ctxFor(A).user.userId });
    expect(await originalRows(purchase)).toEqual(original);
    expect(await liveSnapshot()).toEqual(before);
  });

  it("closed periods protect both the original purchase and the archived receipt", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const purchase = await receipt();
    const close = () => q("INSERT INTO accounting_periods (id,store_id,period_start,period_end,status) VALUES ('invdel-period',?,?,?,'closed')", [A,today,today]);
    const reopen = () => q("DELETE FROM accounting_periods WHERE store_id=? AND id='invdel-period'", [A]);
    await close();
    try { await assertCancellationBlocked(purchase); } finally { await reopen(); }
    await supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase));
    const trash = await trashFor(purchase);
    await close();
    try {
      const before = await snapshot();
      await expect(trashRouter.createCaller(ctxFor(A)).restore({trashId:trash.id,userId:"ignored"})).rejects.toMatchObject({code:"CONFLICT"});
      expect(await snapshot()).toEqual(before);
    } finally { await reopen(); }
  });

  it("requires a reviewed correction and refuses a damaged archive without changing money", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { trashRouter } = await import("./backupRouter");
    const caller = supplierPurchasesRouter.createCaller(ctxFor(A));
    const purchase = await receipt();
    const before = await snapshot();
    await expect(caller.delete(purchase.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.delete({...deletionInput(purchase), reason:"  "})).rejects.toMatchObject({ code:"BAD_REQUEST" });
    expect(await snapshot()).toEqual(before);
    expect((await caller.list({purchaseId:purchase.id,search:"Synthetic"})).items.map(row=>row.id)).toEqual([purchase.id]);
    await caller.delete(deletionInput(purchase));
    const trash = await trashFor(purchase), data = JSON.parse(trash.related_data);
    data.inventory[0].quantity++;
    await q("UPDATE trash SET related_data=? WHERE id=? AND store_id=?", [JSON.stringify(data),trash.id,A]);
    const changed = await snapshot();
    await expect(trashRouter.createCaller(ctxFor(A)).restore({trashId:trash.id,userId:"ignored"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(await snapshot()).toEqual(changed);
  });

  it("never leaves a dangling manual movement when cancellation races a stock writer", async () => {
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const { inventoryMovementsRouter } = await import("./settingsRouter");
    const purchase = await receipt();
    const movement = {inventoryItemId:purchase.inventoryId, movementType:"in" as const, quantity:1, productName:"fixture", movementDate:today};
    const writer = inventoryMovementsRouter.createCaller(ctxFor(A));
    // An invalid legacy payload must never count as the losing side of a race.
    await expect(writer.create({...movement,movementType:"adjustment" as never})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(writer.create({...movement,source:"purchase",referenceType:"purchase"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const outcomes = await Promise.allSettled([supplierPurchasesRouter.createCaller(ctxFor(A)).delete(deletionInput(purchase)),writer.create(movement)]);
    expect(outcomes.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const deleted = outcomes[0].status === "fulfilled";
    if (deleted) expect(outcomes[1]).toMatchObject({status:"rejected",reason:{code:"NOT_FOUND"}});
    expect((await originalRows(purchase)).movements).toHaveLength(deleted ? 0 : 2);
    expect((await originalRows(purchase)).inventory).toHaveLength(deleted ? 0 : 1);
    if (deleted) await expect(writer.create(movement)).rejects.toMatchObject({code:"NOT_FOUND"});
  });
});
