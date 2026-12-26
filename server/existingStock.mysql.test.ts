import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readSchemaMetadataEngine, schemaMetadataDefault, type SchemaMetadataEngine } from "./schemaMetadata";
/**
 * Real-SQL proof for «إضافة مخزون موجود». Runs ONLY against an explicitly allowlisted
 * local MySQL test database (REPORTS_TEST_DATABASE_URL, loopback, name contains "test");
 * never reads DATABASE_URL. Synthetic store ids only; rows are deleted before/after.
 * Permissions, accounting period, till, journal and sales are the REAL implementations.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const enabled = /^mysql:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/milon_[a-z0-9_]*test$/i.test(url) && !process.env.DATABASE_URL;
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_t, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));

const A = "exs-test-a";
const B = "exs-test-b";
const ctx = (storeId = A, role: "store_admin" | "user" = "store_admin", userId = `owner-${storeId}`) =>
  ({ req: {} as any, res: {} as any, user: { userId, storeId, role, name: "مالك تجريبي" } });
let day = "";
let seq = 0;
const reqId = () => `request-${Date.now()}-${++seq}`;
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function cleanup() {
  await q("DELETE FROM maintenance_events WHERE store_id IN (?,?)", [A, B]);
  for (const t of ["inventory_manual_audit", "inventory_manual_entries", "inventory_manual_batches", "returns", "sale_items", "sales", "inventory_movements",
    "maintenance", "inventory", "supplier_purchases", "cash_register_transactions", "cash_register_sessions", "journal_entries", "journal_sequences",
    "financial_reversals", "warranties", "points_transactions"]) {
    await q(`DELETE FROM \`${t}\` WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM inventory WHERE store_id = 'default' AND id LIKE 'exs-legacy-%'");
  await q("DELETE FROM inventory_imei_locks");
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
const phone = (imei: string, patch: Record<string, unknown> = {}) => ({
  productType: "phone", name: "iPhone 12", model: "iPhone 12", color: "أسود", storage: "128GB", imei, unitCost: 300000, currency: "IQD",
  condition: "used", reason: "opening_balance", destination: "inventory", ...patch,
});
const accessory = (patch: Record<string, unknown> = {}) => ({
  productType: "accessory", name: "كفر", quantity: 10, unitCost: 2500, currency: "IQD", condition: "new", reason: "inventory_surplus", ...patch,
});
async function counts() {
  const out: Record<string, number> = {};
  for (const t of ["supplier_purchases", "inventory", "inventory_movements", "journal_entries", "cash_register_transactions", "inventory_manual_batches", "inventory_manual_entries", "inventory_manual_audit", "maintenance"]) {
    out[t] = Number((await q(`SELECT COUNT(*) n FROM \`${t}\` WHERE store_id IN (?,?)`, [A, B]))[0].n);
  }
  return out;
}
let router: ReturnType<(typeof import("./existingStockRouter"))["existingStockRouter"]["createCaller"]>;
const caller = async (c = ctx()) => (await import("./existingStockRouter")).existingStockRouter.createCaller(c);
type ColorColumnMetadata = { columnType: string; isNullable: "YES" | "NO"; columnDefault: string | null };
let originalColorColumn: ColorColumnMetadata | null = null;
let metadataEngine: SchemaMetadataEngine;
async function colorColumnMetadata() {
  const rows = await q<ColorColumnMetadata>(`SELECT COLUMN_TYPE AS columnType, IS_NULLABLE AS isNullable, COLUMN_DEFAULT AS columnDefault
    FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier_purchases' AND COLUMN_NAME = 'color'`);
  return rows.map(row => ({ ...row, columnDefault: schemaMetadataDefault(row.columnDefault, metadataEngine) as string | null }));
}

describe.skipIf(!enabled)("existing stock on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 12 }); holder.db = drizzle(holder.pool, { schema, mode: "default" });
    day = (await import("../shared/businessDate")).businessDate();
    metadataEngine = await readSchemaMetadataEngine(holder.pool);
    await cleanup();
    if (!enabled) return;
    const [column] = await colorColumnMetadata();
    expect(column).toMatchObject({ columnType: "varchar(100)", isNullable: "YES", columnDefault: null });
    if (!column) throw new Error("supplier_purchases.color metadata is missing");
    originalColorColumn = column;
    const [purchaseCount] = await q<{ n: number }>("SELECT COUNT(*) n FROM supplier_purchases");
    expect(Number(purchaseCount.n)).toBe(0);
    await q("ALTER TABLE `supplier_purchases` MODIFY `color` varchar(100) NOT NULL");
    expect((await colorColumnMetadata())[0]).toMatchObject({ columnType: "varchar(100)", isNullable: "NO", columnDefault: null });
  }, 30000);
  beforeEach(async () => {
    await cleanup(); (await import("./permissionMiddleware")).clearPermissionsCache();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Existing A',?,?,1500),(?,'Existing B',?,?,1500)", [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('exs-till-a',?,?,?,'open'),('exs-till-b',?,?,?,'open')", [A, `owner-${A}`, day, B, `owner-${B}`, day]);
    router = await caller();
  });
  afterAll(async () => {
    if (!holder.pool) return;
    try {
      await cleanup();
    } finally {
      try {
        if (enabled && originalColorColumn) {
          const nullability = originalColorColumn.isNullable === "YES" ? "NULL" : "NOT NULL";
          const defaultClause = originalColorColumn.columnDefault === null
            ? "DEFAULT NULL"
            : `DEFAULT '${String(originalColorColumn.columnDefault).replaceAll("'", "''")}'`;
          await q(`ALTER TABLE \`supplier_purchases\` MODIFY \`color\` ${originalColorColumn.columnType} ${nullability} ${defaultClause}`);
          expect((await colorColumnMetadata())[0]).toMatchObject(originalColorColumn);
        }
      } finally {
        await holder.pool.end();
      }
    }
  });

  it("1. a non-manager is rejected on the server for single add, preview, commit and void", async () => {
    const employee = await caller(ctx(A, "user", "exs-employee"));
    const before = await counts();
    await expect(employee.create({ requestId: reqId(), item: phone("350000000000001") })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.previewImport({ rows: [phone("350000000000002")] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.commitImport({ rows: [phone("350000000000003")] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.void({ entryId: "x", reason: "سبب" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await counts()).toEqual(before);
  });

  it("2. a client store id is impossible: strict inputs reject it and the store always comes from the session", async () => {
    const before = await counts();
    await expect((router as any).create({ requestId: reqId(), storeId: B, item: phone("350000000000011") })).rejects.toThrow();
    await expect((router as any).create({ requestId: reqId(), item: { ...phone("350000000000012"), storeId: B } })).rejects.toThrow();
    await expect((router as any).commitImport({ storeId: B, rows: [phone("350000000000013")] })).rejects.toThrow();
    expect(await counts()).toEqual(before);
    const ok = await router.create({ requestId: reqId(), item: phone("350000000000014") });
    const [row] = await q("SELECT store_id FROM inventory_manual_entries WHERE id = ?", [ok.entries[0].entryId]);
    expect(row.store_id).toBe(A);
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE store_id = ?", [B]))[0].n)).toBe(0);
    // a user whose session has no real store cannot add stock at all
    const ghost = await caller(ctx("default"));
    await expect(ghost.create({ requestId: reqId(), item: phone("350000000000015") })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("3. a duplicate IMEI after TRIM is rejected in the same store and in another store", async () => {
    await router.create({ requestId: reqId(), item: phone("350000000000021") });
    await expect(router.create({ requestId: reqId(), item: phone("350000000000021") })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(router.create({ requestId: reqId(), item: phone("  350000000000021 ") })).rejects.toMatchObject({ code: "CONFLICT" });
    // legacy active row of ANOTHER store with leading/trailing spaces
    await q("INSERT INTO inventory (id,store_id,product_type,name,imei,quantity,status) VALUES ('exs-legacy-b1',?,'phone','Legacy',' 350000000000022 ',1,'in_stock')", [B]);
    await expect(router.create({ requestId: reqId(), item: phone("350000000000022") })).rejects.toMatchObject({ code: "CONFLICT" });
    // available is an active status too
    await q("INSERT INTO inventory (id,store_id,product_type,name,imei,quantity,status) VALUES ('exs-legacy-b2',?,'phone','Legacy','350000000000023',1,'available')", [B]);
    await expect(router.create({ requestId: reqId(), item: phone("350000000000023") })).rejects.toMatchObject({ code: "CONFLICT" });
    // a SOLD device is not active: it can be added again
    await q("INSERT INTO inventory (id,store_id,product_type,name,imei,quantity,status) VALUES ('exs-legacy-b3',?,'phone','Legacy','350000000000024',0,'sold')", [B]);
    await expect(router.create({ requestId: reqId(), item: phone("350000000000024") })).resolves.toMatchObject({ itemCount: 1 });
    // preview flags it without writing and does not run a query per row (set based)
    const preview = await router.previewImport({ rows: [phone("350000000000021"), phone("350000000000025"), phone("350000000000025")] });
    expect(preview.rows.map((r) => r.ok)).toEqual([false, true, false]);
    expect(preview.canCommit).toBe(false);
  });

  it("4. two concurrent requests with the same IMEI: exactly one succeeds", async () => {
    for (let round = 0; round < 3; round += 1) {
      const imei = `35000000000040${round}`;
      const results = await Promise.allSettled([
        router.create({ requestId: reqId(), item: phone(imei) }),
        router.create({ requestId: reqId(), item: phone(imei) }),
        (await caller(ctx(B))).create({ requestId: reqId(), item: phone(imei) }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled"), JSON.stringify(results.map((r) => r.status === "rejected" ? String(r.reason?.message) : "ok"))).toHaveLength(1);
      expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE imei = ? AND status = 'in_stock'", [imei]))[0].n)).toBe(1);
    }
  }, 40000);

  it("5. an Excel file with one error saves no rows", async () => {
    const rows = [phone("350000000000051"), phone("350000000000052"), phone("350000000000053", { unitCost: 0 })];
    const before = await counts();
    const preview = await router.previewImport({ rows });
    expect(preview.errors).toBe(1);
    expect(preview.rows[2].issues[0].field).toBe("unitCost");
    await expect(router.commitImport({ rows })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await counts()).toEqual(before);
    // unknown type and a duplicate IMEI inside the file are reported too
    const second = await router.previewImport({ rows: [phone("350000000000054"), phone("350000000000054"), { ...phone("350000000000055"), productType: "غير معروف" }] });
    expect(second.rows.map((r) => r.ok)).toEqual([true, false, false]);
    // over the cap
    await expect(router.commitImport({ rows: Array.from({ length: 501 }, (_, i) => accessory({ name: `x${i}` })) })).rejects.toThrow();
  });

  it("6. re-sending the same batch (or double confirming) creates no second copy", async () => {
    const rows = [phone("350000000000061"), phone("350000000000062"), accessory()];
    const first = await router.commitImport({ rows });
    expect(first.replayed).toBe(false);
    const again = await router.commitImport({ rows });
    expect(again.replayed).toBe(true);
    expect(again.batchId).toBe(first.batchId);
    const parallel = await Promise.all([router.commitImport({ rows }), router.commitImport({ rows })]);
    expect(parallel.every((r) => r.batchId === first.batchId)).toBe(true);
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE store_id = ?", [A]))[0].n)).toBe(3);
    expect(Number((await q("SELECT COUNT(*) n FROM journal_entries WHERE store_id = ? AND entry_type = 'inventory_opening'", [A]))[0].n)).toBe(1);
    // single add: same request id replays, a changed payload under that id is refused
    const id = reqId();
    const one = await router.create({ requestId: id, item: phone("350000000000063") });
    expect((await router.create({ requestId: id, item: phone("350000000000063") })).batchId).toBe(one.batchId);
    await expect(router.create({ requestId: id, item: phone("350000000000064") })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("7. journal: one aggregated entry debits inventory against the opening balance; till, daily money and purchase reports are unaffected", async () => {
    const { loadDailyMoneyReport } = await import("./dailyMoneyReport");
    const { reportsRouter } = await import("./reportsRouter");
    const reports = reportsRouter.createCaller(ctx());
    const stripTime = (r: any) => JSON.parse(JSON.stringify(r, (k, v) => (k === "generatedAt" ? undefined : v)));
    const dailyBefore = stripTime(await loadDailyMoneyReport({ storeId: A, date: day, storeName: "x" }));
    const purchasesBefore = JSON.stringify(await reports.purchases({}));
    const result = await router.commitImport({ rows: [phone("350000000000071"), accessory(), phone("350000000000072", { currency: "USD", unitCost: 200.5 })] });
    const journal = await q("SELECT * FROM journal_entries WHERE store_id = ?", [A]);
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ entry_type: "inventory_opening", related_party: "رصيد افتتاحي", reference_type: "inventory_manual_batch", reference_id: result.batchId });
    expect(Number(journal[0].debit_amount_iqd)).toBe(300000 + 25000);
    expect(Number(journal[0].debit_amount_usd)).toBe(200.5);
    expect(Number(journal[0].credit_amount_iqd)).toBe(0);
    expect(Number(journal[0].credit_amount_usd)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM supplier_payments WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM debts WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COALESCE(SUM(balance_iqd),0) n FROM suppliers WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(stripTime(await loadDailyMoneyReport({ storeId: A, date: day, storeName: "x" }))).toEqual(dailyBefore);
    expect(JSON.stringify(await reports.purchases({}))).toBe(purchasesBefore);
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    const list = await supplierPurchasesRouter.createCaller(ctx()).list({});
    expect(list.items).toHaveLength(0);
    // records carry source, reason, user and time; audit row per entry
    const entries = await q("SELECT * FROM inventory_manual_entries WHERE store_id = ? ORDER BY name", [A]);
    expect(entries.map((e: any) => e.source).sort()).toEqual(["manual_opening", "manual_opening", "stock_count_surplus"].sort());
    expect(entries.every((e: any) => e.created_by_user_id === `owner-${A}` && e.created_at)).toBe(true);
    expect(Number((await q("SELECT COUNT(*) n FROM inventory_manual_audit WHERE store_id = ? AND action = 'create'", [A]))[0].n)).toBe(3);
    const movements = await q("SELECT movement_type, source FROM inventory_movements WHERE store_id = ?", [A]);
    expect(movements).toHaveLength(3);
    expect(movements.every((m: any) => m.movement_type === "in")).toBe(true);
    // purchase edit/delete of such a record is refused through the purchases screens
    const { supplierPurchasesRouter: sp } = await import("./supplierRouter");
    await expect(sp.createCaller(ctx()).delete(entries[0].purchase_id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("8. a forced failure after the records are created rolls everything back", async () => {
    const { createExistingStockBatch } = await import("./existingStock");
    const before = await counts();
    await expect(createExistingStockBatch({
      storeId: A, actor: { userId: `owner-${A}`, name: "x" }, origin: "single", requestId: "forced-failure-1", rows: [phone("350000000000081")],
      hooks: { afterRecords: () => { throw new Error("forced failure"); } },
    })).rejects.toThrow("forced failure");
    expect(await counts()).toEqual(before);
    // the same request id is usable afterwards because even the idempotency row rolled back
    await expect(createExistingStockBatch({ storeId: A, actor: { userId: `owner-${A}`, name: "x" }, origin: "single", requestId: "forced-failure-1", rows: [phone("350000000000081")] }))
      .resolves.toMatchObject({ replayed: false });
  });

  it("9. routing to maintenance behaves like purchases", async () => {
    const result = await router.create({ requestId: reqId(), item: phone("350000000000091", { destination: "maintenance", condition: "needs_inspection" }) });
    expect(result.entries[0].inventoryId).toBeNull();
    const [purchase] = await q("SELECT * FROM supplier_purchases WHERE id = ?", [result.entries[0].purchaseId]);
    expect(purchase).toMatchObject({ status: "in_maintenance", supplier_id: "__existing_stock__" });
    const [maintenance] = await q("SELECT * FROM maintenance WHERE purchase_id = ?", [purchase.id]);
    expect(maintenance).toMatchObject({ status: "pending", active_purchase_id: purchase.id, store_id: A });
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM maintenance_events WHERE maintenance_id = ? AND event_type = 'created'", [maintenance.id]))[0].n)).toBe(1);
    // the IMEI is already taken while the device is in maintenance
    await expect(router.create({ requestId: reqId(), item: phone("350000000000091") })).rejects.toMatchObject({ code: "CONFLICT" });
    // the unchanged internal-maintenance completion puts it in stock with the entered cost
    const { maintenanceListRouter } = await import("./maintenanceRouter");
    await maintenanceListRouter.createCaller(ctx()).update({ id: maintenance.id, data: { status: "in_progress" } });
    await maintenanceListRouter.createCaller(ctx()).complete({ maintenanceId: maintenance.id, laborCostDinar: 10000 });
    const [inv] = await q("SELECT * FROM inventory WHERE purchase_id = ?", [purchase.id]);
    expect(inv).toMatchObject({ status: "in_stock", item_status: "ready" });
    expect(Number(inv.total_cost_dinar)).toBe(310000);
    // non-phone cannot be routed to maintenance
    await expect(router.create({ requestId: reqId(), item: accessory({ destination: "maintenance" }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // a pending maintenance device can be voided; the cycle is cancelled
    const second = await router.create({ requestId: reqId(), item: phone("350000000000092", { destination: "maintenance" }) });
    await router.void({ entryId: second.entries[0].entryId, reason: "تم الإدخال بالخطأ" });
    expect(Number((await q("SELECT COUNT(*) n FROM maintenance WHERE purchase_id = ?", [second.entries[0].purchaseId]))[0].n)).toBe(0);
    expect((await q("SELECT status FROM supplier_purchases WHERE id = ?", [second.entries[0].purchaseId]))[0].status).toBe("voided");
  });

  it("10. selling and returning a device added this way works and profit uses the entered cost", async () => {
    const added = await router.commitImport({ rows: [phone("350000000000101", { unitCost: 300000 }), phone("350000000000102", { currency: "USD", unitCost: 100 })] });
    const { salesRouter } = await import("./salesRouter");
    const { returnsRouter } = await import("./returnsRouter");
    const sales = salesRouter.createCaller(ctx());
    const [dev1] = await q("SELECT id FROM inventory WHERE imei = '350000000000101'");
    const sale = await sales.create({
      sellerName: "بائع", customerName: "زبون", saleDate: day, paymentMethod: "cash", saleType: "cash",
      items: [{ inventoryId: dev1.id, productType: "phone", name: "iPhone 12", quantity: 1, priceDinar: 400000, priceUSD: 0 }],
    } as any);
    const [item] = await q("SELECT * FROM sale_items WHERE sale_id = ?", [sale.id]);
    expect(Number(item.purchase_cost_dinar)).toBe(300000);
    expect(Number(item.price_dinar) - Number(item.purchase_cost_dinar)).toBe(100000);
    expect((await q("SELECT status FROM inventory WHERE id = ?", [dev1.id]))[0].status).toBe("sold");
    expect((await q("SELECT status FROM supplier_purchases WHERE imei = '350000000000101'"))[0].status).toBe("sold");
    // USD-cost device: cost converts at the store rate captured when it was added (100 * 1500)
    const [dev2] = await q("SELECT id, total_cost_dinar FROM inventory WHERE imei = '350000000000102'");
    expect(Number(dev2.total_cost_dinar)).toBe(150000);
    // a return restores the stock and the entered cost stays on the device
    const returns = returnsRouter.createCaller(ctx());
    await returns.create({ saleId: sale.id, saleItemId: item.id, returnDate: day, quantity: 1, refundAmountDinar: 400000 });
    const [back] = await q("SELECT status, quantity, total_cost_dinar FROM inventory WHERE id = ?", [dev1.id]);
    expect(back.status).toBe("in_stock");
    expect(Number(back.total_cost_dinar)).toBe(300000);
    expect(added.itemCount).toBe(2);
  });

  it("11. deleting before a sale reverses the journal and keeps history; deleting after a sale is refused", async () => {
    const a = await router.create({ requestId: reqId(), item: phone("350000000000111", { unitCost: 120000 }) });
    const b = await router.create({ requestId: reqId(), item: accessory({ unitCost: 1000, quantity: 5 }) });
    await expect(router.void({ entryId: a.entries[0].entryId, reason: "x" })).rejects.toThrow();
    await router.void({ entryId: a.entries[0].entryId, reason: "أُدخل مرتين" });
    const reversal = await q("SELECT * FROM journal_entries WHERE store_id = ? AND entry_type = 'inventory_opening_void'", [A]);
    expect(reversal).toHaveLength(1);
    expect(Number(reversal[0].credit_amount_iqd)).toBe(120000);
    expect(Number(reversal[0].debit_amount_iqd)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE purchase_id = ?", [a.entries[0].purchaseId]))[0].n)).toBe(0);
    const [entry] = await q("SELECT * FROM inventory_manual_entries WHERE id = ?", [a.entries[0].entryId]);
    expect(entry).toMatchObject({ status: "voided", void_reason: "أُدخل مرتين", voided_by_user_id: `owner-${A}` });
    expect(Number((await q("SELECT COUNT(*) n FROM inventory_manual_audit WHERE entry_id = ?", [a.entries[0].entryId]))[0].n)).toBe(2);
    await expect(router.void({ entryId: a.entries[0].entryId, reason: "ثانية" })).rejects.toMatchObject({ code: "CONFLICT" });
    // the IMEI is free again after a void
    await expect(router.create({ requestId: reqId(), item: phone("350000000000111") })).resolves.toMatchObject({ itemCount: 1 });
    // after a sale: refused
    const { salesRouter } = await import("./salesRouter");
    const [acc] = await q("SELECT id FROM inventory WHERE purchase_id = ?", [b.entries[0].purchaseId]);
    await salesRouter.createCaller(ctx()).create({
      sellerName: "بائع", customerName: "زبون", saleDate: day, paymentMethod: "cash", saleType: "cash",
      items: [{ inventoryId: acc.id, productType: "accessory", name: "كفر", quantity: 1, priceDinar: 3000, priceUSD: 0 }],
    } as any);
    await expect(router.void({ entryId: b.entries[0].entryId, reason: "بعد البيع" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await q("SELECT status FROM inventory_manual_entries WHERE id = ?", [b.entries[0].entryId]))[0].status).toBe("active");
    // the old inventory delete protection still refuses to delete a purchase-linked row
    const { inventoryRouter } = await import("./inventoryRouter");
    await expect(inventoryRouter.createCaller(ctx()).delete(acc.id)).rejects.toThrow();
    // another store's manager cannot void this store's entry
    await expect((await caller(ctx(B))).void({ entryId: b.entries[0].entryId, reason: "غير مصرح" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("12. old records without a store, duplicates and blank IMEIs stay byte-for-byte unchanged", async () => {
    await q("INSERT INTO inventory (id,store_id,product_type,name,imei,quantity,status) VALUES ('exs-legacy-1','default','phone','Legacy no store','350000000000121',1,'in_stock'),('exs-legacy-2',?,'phone','Legacy dup','350000000000122',1,'in_stock'),('exs-legacy-3',?,'phone','Legacy dup','350000000000122',1,'in_stock'),('exs-legacy-4',?,'accessory','Legacy blank','',3,'in_stock')", [A, A, A]);
    const snap = async () => (await q("SELECT * FROM inventory WHERE id LIKE 'exs-legacy-%' ORDER BY id"));
    const before = await snap();
    await router.commitImport({ rows: [phone("350000000000123"), accessory({ name: "جديد" })] });
    await expect(router.create({ requestId: reqId(), item: phone("350000000000122") })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(router.create({ requestId: reqId(), item: phone("350000000000121") })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await snap()).toEqual(before);
    // the feature never creates in-stock rows with an empty or default store
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE supplier_id = '__existing_stock__' AND (store_id = '' OR store_id = 'default')"))[0].n)).toBe(0);
  });

  it("13. omitted, empty, whitespace and null colours save as legacy empty strings while inventory keeps null; Arabic colour is preserved", async () => {
    const omitted = phone("350000000000151");
    delete (omitted as any).color;
    const cases = [
      { item: omitted, expected: "" },
      { item: phone("350000000000152", { color: "" }), expected: "" },
      { item: phone("350000000000153", { color: "   " }), expected: "" },
      { item: phone("350000000000154", { color: null }), expected: "" },
      { item: phone("350000000000155", { color: "أحمر" }), expected: "أحمر" },
    ];
    for (const [index, testCase] of cases.entries()) {
      const result = await router.create({ requestId: reqId(), item: testCase.item });
      expect(result.itemCount).toBe(1);
      const [purchase] = await q("SELECT color FROM supplier_purchases WHERE id = ?", [result.entries[0].purchaseId]);
      const [inventoryRow] = await q("SELECT color FROM inventory WHERE id = ?", [result.entries[0].inventoryId]);
      expect(purchase.color, `case ${index}`).toBe(testCase.expected);
      expect(inventoryRow.color, `case ${index}`).toBe(testCase.expected || null);
    }
  });

  it("14. an all-blank-colour three-row Excel batch previews, posts once, and replays idempotently", async () => {
    const rows = [
      accessory({ name: "كابل شحن", quantity: 5, unitCost: 3000, salePriceDinar: 5000, reason: "opening_balance", color: "" }),
      accessory({ name: "شاحن", quantity: 3, unitCost: 8000, salePriceDinar: 12000, reason: "opening_balance", color: "" }),
      accessory({ name: "سماعة", quantity: 4, unitCost: 4000, salePriceDinar: 7000, reason: "opening_balance", color: "" }),
    ];
    const preview = await router.previewImport({ rows });
    expect(preview).toMatchObject({ total: 3, errors: 0, canCommit: true });
    expect(preview.rows.every((row) => row.ok)).toBe(true);
    const first = await router.commitImport({ rows });
    expect(first).toMatchObject({ replayed: false, itemCount: 3, totalIqd: 55000, totalUsd: 0 });
    expect(first.entries).toHaveLength(3);
    expect((await q("SELECT color FROM supplier_purchases WHERE store_id = ? ORDER BY created_at", [A])).map((row: any) => row.color)).toEqual(["", "", ""]);
    expect((await q("SELECT color FROM inventory WHERE store_id = ? ORDER BY created_at", [A])).map((row: any) => row.color)).toEqual([null, null, null]);
    expect(Number((await q("SELECT COUNT(*) n FROM inventory WHERE store_id = ?", [A]))[0].n)).toBe(3);
    expect(Number((await q("SELECT COALESCE(SUM(quantity),0) n FROM inventory WHERE store_id = ?", [A]))[0].n)).toBe(12);
    const [journal] = await q("SELECT entry_type, debit_amount_iqd, credit_amount_iqd FROM journal_entries WHERE store_id = ?", [A]);
    expect(journal).toMatchObject({ entry_type: "inventory_opening", credit_amount_iqd: 0 });
    expect(Number(journal.debit_amount_iqd)).toBe(55000);
    expect(await q("SELECT id FROM journal_entries WHERE store_id = ?", [A])).toHaveLength(1);
    expect(Number((await q("SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM supplier_payments WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COUNT(*) n FROM debts WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(Number((await q("SELECT COALESCE(SUM(balance_iqd),0) n FROM suppliers WHERE store_id = ?", [A]))[0].n)).toBe(0);
    expect(await q("SELECT source FROM inventory_manual_entries WHERE store_id = ? AND batch_id = ?", [A, first.batchId])).toEqual([
      { source: "manual_opening" }, { source: "manual_opening" }, { source: "manual_opening" },
    ]);
    const afterFirst = await counts();
    const replay = await router.commitImport({ rows });
    expect(replay).toMatchObject({ replayed: true, batchId: first.batchId, itemCount: 3, totalIqd: 55000, totalUsd: 0 });
    expect(await counts()).toEqual(afterFirst);
    expect(await q("SELECT id FROM inventory_manual_entries WHERE store_id = ? AND batch_id = ?", [A, first.batchId])).toHaveLength(3);
  });

  it("15. a forced failure after blank-colour records rolls back every table and the same request retries", async () => {
    const { createExistingStockBatch } = await import("./existingStock");
    const options = {
      storeId: A, actor: { userId: `owner-${A}`, name: "x" }, origin: "single" as const, requestId: "forced-blank-colour-1",
      rows: [accessory({ name: "غطاء", quantity: 2, unitCost: 1500, salePriceDinar: 3000, reason: "opening_balance", color: "" })],
    };
    const before = await counts();
    await expect(createExistingStockBatch({ ...options, hooks: { afterRecords: () => { throw new Error("forced blank-colour failure"); } } }))
      .rejects.toThrow("forced blank-colour failure");
    expect(await counts()).toEqual(before);
    const retry = await createExistingStockBatch(options);
    expect(retry).toMatchObject({ replayed: false, itemCount: 1, totalIqd: 3000 });
    const [purchase] = await q("SELECT color FROM supplier_purchases WHERE id = ?", [retry.entries[0].purchaseId]);
    expect(purchase.color).toBe("");
  });

  it("stock report: manual badge source and the manual/regular source filter, scoped to the store", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const reports = reportsRouter.createCaller(ctx());
    await q("INSERT INTO inventory (id,store_id,product_type,name,imei,quantity,status,total_cost_dinar,purchase_price_dinar) VALUES ('exs-regular-1',?,'phone','Regular phone','350000000000141',1,'in_stock',100000,100000)", [A]);
    await router.create({ requestId: reqId(), item: phone("350000000000142") });
    const all: any = await reports.stock({});
    const manual: any = await reports.stock({ source: "manual" });
    const regular: any = await reports.stock({ source: "regular" });
    expect(all.items.map((i: any) => i.imei).sort()).toEqual(["350000000000141", "350000000000142"]);
    expect(manual.items.map((i: any) => i.imei)).toEqual(["350000000000142"]);
    expect(manual.items[0].manualSource).toBe("manual_opening");
    expect(regular.items.map((i: any) => i.imei)).toEqual(["350000000000141"]);
    expect(regular.items[0].manualSource).toBeNull();
    expect(manual.summary.itemsCount).toBe(1);
    expect(regular.summary.itemsCount).toBe(1);
    expect(all.summary.itemsCount).toBe(2);
    await expect(reports.stock({ source: "bogus" } as any)).rejects.toBeTruthy();
  });
  it("audit rows are append-only: the router exposes no update/delete path and list/audit are store-scoped managers-only", async () => {
    await router.create({ requestId: reqId(), item: phone("350000000000131") });
    expect(Object.keys((await import("./existingStockRouter")).existingStockRouter._def.procedures).sort())
      .toEqual(["audit", "commitImport", "create", "imeiCheck", "list", "manualFlags", "previewImport", "void"]);
    expect((await router.audit()).length).toBe(1);
    expect(await (await caller(ctx(B))).audit()).toHaveLength(0);
    await expect((await caller(ctx(A, "user", "exs-employee"))).audit()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await router.imeiCheck({ imei: "350000000000131" })).toMatchObject({ taken: true });
    expect(await router.imeiCheck({ imei: "350000000000999" })).toMatchObject({ taken: false });
    // badge flags: store-scoped, any inventory viewer, never another store's rows
    const [inv] = await q("SELECT id FROM inventory WHERE imei = '350000000000131'");
    expect(await router.manualFlags({ inventoryIds: [inv.id, "nope"] })).toEqual({ [inv.id]: "manual_opening" });
    expect(await (await caller(ctx(B))).manualFlags({ inventoryIds: [inv.id] })).toEqual({});
    await expect(router.manualFlags({ inventoryIds: [], storeId: B } as any)).rejects.toBeTruthy();
  });
});
