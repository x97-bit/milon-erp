import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Real-SQL proof for the read-only reports router. Runs ONLY against an
 * explicitly provided local MySQL test database (127.0.0.1/localhost) via
 * REPORTS_TEST_DATABASE_URL; it never reads DATABASE_URL and is skipped
 * otherwise. Every row it writes uses synthetic store ids and is deleted.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const isLocal = /^mysql:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/[a-z0-9_]*test[a-z0-9_]*$/i.test(url);

const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    db: new Proxy({}, { get: (_t, key) => holder.db[key] }), schema, pool: null,
    queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("../shared/businessDate", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/businessDate")>(),
  businessDate: () => "2026-11-24",
}));

const A = "rpt-test-store-a";
const B = "rpt-test-store-b";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "مالك" } });

async function exec(sqlText: string, params: unknown[] = []) {
  await holder.pool.query(sqlText, params);
}
async function cleanup() {
  for (const table of ["sale_items", "sales", "`returns`", "exchanges", "supplier_purchases", "supplier_payments", "suppliers", "inventory", "inventory_movements", "maintenance"]) {
    await exec(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  }
}

describe.skipIf(!isLocal)("reports router on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    await cleanup();
    // Sales: one discounted cash sale (2 lines), one credit sale with an exchanged-out line, one voided, one out of range, one foreign store.
    await exec(`INSERT INTO sales (id, store_id, sellerName, customerName, saleDate, invoiceNumber, totalPriceDinar, totalPriceUSD, subtotalDinar, discountAmount, payment_method, sale_type, status) VALUES
      ('rs1', ?, 'علي', 'زبون 1', '2026-11-10', 'RPT0001', 900000, 0, 1000000, 100000, 'cash', 'cash', 'posted'),
      ('rs2', ?, 'سارة', 'زبون 2', '2026-11-12', 'RPT0002', 500000, 0, 500000, 0, 'cash', 'credit', 'posted'),
      ('rs3', ?, 'علي', 'زبون 3', '2026-11-13', 'RPT0003', 777000, 0, 777000, 0, 'cash', 'cash', 'voided'),
      ('rs4', ?, 'علي', 'زبون 4', '2026-10-01', 'RPT0004', 300000, 0, 300000, 0, 'cash', 'cash', 'posted'),
      ('rs5', ?, 'غريب', 'زبون 5', '2026-11-10', 'RPT0005', 999000, 0, 999000, 0, 'cash', 'cash', 'posted')`, [A, A, A, A, B]);
    await exec(`INSERT INTO sale_items (id, store_id, sale_id, inventory_id, product_type, name, model, quantity, returned_quantity, price_dinar, price_usd, purchase_cost_dinar, status) VALUES
      ('ri1', ?, 'rs1', 'inv-x1', 'phone', 'iPhone', 'iPhone 15', 1, 0, 800000, 0, 600000, 'sold'),
      ('ri2', ?, 'rs1', 'inv-x2', 'accessory', 'شاحن', 'شاحن 20W', 2, 1, 100000, 0, 40000, 'sold'),
      ('ri3', ?, 'rs2', 'inv-x3', 'phone', 'Galaxy', 'Galaxy S24', 1, 0, 450000, 0, 350000, 'returned'),
      ('ri4', ?, 'rs2', 'inv-x4', 'phone', 'Galaxy', 'Galaxy S24+', 1, 0, 500000, 0, 380000, 'sold'),
      ('ri5', ?, 'rs3', 'inv-x5', 'phone', 'Voided', 'Voided', 1, 0, 777000, 0, 1, 'sold'),
      ('ri6', ?, 'rs5', 'inv-x6', 'phone', 'Foreign', 'Foreign', 1, 0, 999000, 0, 1, 'sold')`, [A, A, A, A, A, B]);
    await exec(`INSERT INTO exchanges (id, store_id, saleId, originalItemId, newItemId, exchangeDate, reason, priceDifferenceDinar, priceDifferenceUSD, status) VALUES
      ('re1', ?, 'rs2', 'ri3', 'ri4', '2026-11-14', 'لون مختلف', 50000, 0, 'completed')`, [A]);
    await exec(`INSERT INTO \`returns\` (id, store_id, saleId, saleItemId, returnDate, reason, refundAmountDinar, refundAmountUSD, quantity, status) VALUES
      ('rr1', ?, 'rs1', 'ri2', '2026-11-15', 'عيب مصنعي', 90000, 0, 1, 'completed'),
      ('rr2', ?, 'rs1', 'ri2', '2026-11-16', 'معلق', 10000, 0, 1, 'pending'),
      ('rr3', ?, 'rs5', 'ri6', '2026-11-15', 'غريب', 5, 0, 1, 'completed')`, [A, A, B]);
    // Purchases: IQD + USD, one sent to maintenance; payments per currency; supplier balances.
    await exec(`INSERT INTO suppliers (id, store_id, name, balance_usd, balance_iqd) VALUES
      ('rsup1', ?, 'مورد الدولار', 700.50, 0), ('rsup2', ?, 'مورد الدينار', 0, 250000), ('rsup3', ?, 'مورد غريب', 9999, 9999)`, [A, A, B]);
    await exec(`INSERT INTO supplier_purchases (id, store_id, supplier_id, purchase_date, product_type, name, model, quantity, purchase_currency, price_original, status) VALUES
      ('rp1', ?, 'rsup1', '2026-11-05', 'phone', 'iPhone', 'iPhone 15', 2, 'USD', 650.25, 'in_stock'),
      ('rp2', ?, 'rsup2', '2026-11-06', 'spare_part', 'شاشة', 'شاشة تكنو', 3, 'IQD', 40000, 'in_stock'),
      ('rp3', ?, 'rsup1', '2026-11-07', 'phone', 'Pixel', 'Pixel 8', 1, 'USD', 300, 'in_maintenance'),
      ('rp4', ?, 'rsup3', '2026-11-07', 'phone', 'Foreign', 'Foreign', 1, 'USD', 9999, 'in_stock')`, [A, A, A, B]);
    await exec(`INSERT INTO maintenance (id, store_id, purchase_id, maintenance_date, status) VALUES ('rm1', ?, 'rp3', '2026-11-07', 'pending')`, [A]);
    await exec(`INSERT INTO supplier_payments (id, store_id, supplier_id, payment_date, payment_currency, amount_original) VALUES
      ('rpay1', ?, 'rsup1', '2026-11-08', 'USD', 900), ('rpay2', ?, 'rsup2', '2026-11-09', 'IQD', 70000), ('rpay3', ?, 'rsup3', '2026-11-09', 'IQD', 1)`, [A, A, B]);
    // Inventory: IQD + USD valued stock, one slow, one low, one in maintenance, one sold.
    await exec(`INSERT INTO inventory (id, store_id, product_type, name, model, quantity, min_quantity, purchase_currency, purchase_price_dinar, purchase_price_usd, sale_price_dinar, status, purchase_date) VALUES
      ('rinv1', ?, 'accessory', 'شاحن', 'شاحن 20W', 10, 3, 'IQD', 40000, 0, 60000, 'in_stock', '2026-11-20'),
      ('rinv2', ?, 'phone', 'iPhone', 'iPhone 15', 1, 0, 'USD', 0, 650.25, 1000000, 'in_stock', '2026-08-01'),
      ('rinv3', ?, 'spare_part', 'شاشة', 'شاشة تكنو', 2, 2, 'IQD', 40000, 0, 0, 'available', '2026-11-20'),
      ('rinv4', ?, 'phone', 'Pixel', 'Pixel 8', 1, 0, 'USD', 0, 300, 0, 'in_maintenance', '2026-11-07'),
      ('rinv5', ?, 'phone', 'Sold', 'Sold', 1, 0, 'IQD', 1, 0, 0, 'sold', '2026-11-01'),
      ('rinv6', ?, 'phone', 'Foreign', 'Foreign', 1, 0, 'IQD', 9999, 0, 0, 'in_stock', '2026-01-01')`, [A, A, A, A, A, B]);
    await exec(`INSERT INTO inventory_movements (id, store_id, inventory_item_id, movement_type, quantity, product_name, product_type, performed_by, notes, movement_date) VALUES
      ('rmv1', ?, 'rinv1', 'stock_count', -2, 'شاحن', 'accessory', 'أحمد', 'جرد فعلي: 10، النظام: 12، فرق: -2 — جرد مسائي', '2026-11-18'),
      ('rmv2', ?, 'rinv3', 'stock_count', 1, 'شاشة', 'spare_part', 'حيدر', 'جرد فعلي: 2، فرق: +1', '2026-11-17'),
      ('rmv3', ?, 'rinv3', 'stock_count', 3, 'قديم', 'spare_part', 'حيدر', 'ملاحظة يدوية قديمة', '2026-11-16'),
      ('rmv4', ?, 'rinv1', 'in', 5, 'شاحن', 'accessory', 'أحمد', 'إدخال', '2026-11-18'),
      ('rmv5', ?, 'rinv6', 'stock_count', -9, 'غريب', 'phone', 'غريب', 'جرد فعلي: 0، فرق: -9', '2026-11-18')`, [A, A, A, A, B]);
  });
  afterAll(async () => {
    if (holder.pool) {
      await cleanup();
      await holder.pool.end();
    }
  });

  it("sales: period totals, discount-aware profit, exchanged-out lines excluded, sellers and top items", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const result = await reportsRouter.createCaller(ctxFor(A)).sales({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(result.summary).toMatchObject({ salesCount: 2, totalDinar: 1400000, totalUSD: 0, discountDinar: 100000, itemsSold: 3, costDinar: 1020000, returnsCount: 1, refundDinar: 90000 });
    // rs1: (800000*0.9-600000) + (100000*0.9-40000)*1 = 120000 + 50000; rs2: 500000-380000 = 120000 (ri3 exchanged out)
    expect(result.summary.profitDinar).toBe(290000);
    expect(result.bySeller).toEqual([
      { sellerName: "علي", salesCount: 1, totalDinar: 900000, totalUSD: 0, profitDinar: 170000 },
      { sellerName: "سارة", salesCount: 1, totalDinar: 500000, totalUSD: 0, profitDinar: 120000 },
    ]);
    expect(result.topItems.map((item) => item.label)).toEqual(expect.arrayContaining(["iPhone 15", "شاحن 20W", "Galaxy S24+"]));
    expect(result.topItems.map((item) => item.label)).not.toContain("Galaxy S24");
    expect(result.rows.map((row) => row.invoiceNumber)).toEqual(["RPT0002", "RPT0001"]);
    expect(result.truncated).toBe(false);
    const all = await reportsRouter.createCaller(ctxFor(A)).sales({});
    expect(all.summary.salesCount).toBe(3);
  });

  it("purchases: currencies apart, warehouse vs maintenance, payments and remaining per supplier", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const result = await reportsRouter.createCaller(ctxFor(A)).purchases({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(result.summary).toMatchObject({ purchasesCount: 3, quantity: 6, totalIQD: 120000, totalUSD: 1600.5, paidIQD: 70000, paidUSD: 900, remainingIQD: 250000, remainingUSD: 700.5, warehouseCount: 2, maintenanceCount: 1, inMaintenanceNow: 1 });
    const usdSupplier = result.suppliers.find((row) => row.id === "rsup1");
    expect(usdSupplier).toMatchObject({ purchasedUSD: 1600.5, purchasedIQD: 0, paidUSD: 900, balanceUSD: 700.5 });
    expect(result.suppliers.some((row) => row.id === "rsup3")).toBe(false);
    expect(result.rows.find((row) => row.id === "rp3")).toMatchObject({ destination: "maintenance", currency: "USD", total: 300 });
    expect(result.rows.find((row) => row.id === "rp2")).toMatchObject({ destination: "warehouse", currency: "IQD", total: 120000 });
  });

  it("returns: completed only, invoice/item joined, refund method derived, exchanges listed", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const result = await reportsRouter.createCaller(ctxFor(A)).returns({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(result.returns).toEqual([expect.objectContaining({ id: "rr1", invoiceNumber: "RPT0001", itemName: "شاحن 20W", refundDinar: 90000, refundMethod: "cash", reason: "عيب مصنعي" })]);
    expect(result.exchanges).toEqual([expect.objectContaining({ id: "re1", originalItem: "Galaxy S24", newItem: "Galaxy S24+", differenceDinar: 50000 })]);
    expect(result.summary).toMatchObject({ returnsCount: 1, refundDinar: 90000, cashRefundDinar: 90000, exchangesCount: 1, exchangeDifferenceDinar: 50000 });
  });

  it("stock: value per currency, slow items, low stock and count history with system vs actual", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const result = await reportsRouter.createCaller(ctxFor(A)).stock({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(result.summary).toMatchObject({ itemsCount: 3, quantity: 13, valueIQD: 480000, valueUSD: 650.25, lowStockCount: 1, inMaintenanceCount: 2, slowCount: 1, countsCount: 3, countShortage: -2, countSurplus: 4 });
    expect(result.slowItems).toEqual([expect.objectContaining({ id: "rinv2", currency: "USD", value: 650.25 })]);
    expect(result.counts).toEqual([
      expect.objectContaining({ id: "rmv1", recordedQuantity: 12, physicalQuantity: 10, difference: -2, performedBy: "أحمد", note: "جرد مسائي" }),
      expect.objectContaining({ id: "rmv2", recordedQuantity: 1, physicalQuantity: 2, difference: 1, note: "" }),
      expect.objectContaining({ id: "rmv3", recordedQuantity: null, physicalQuantity: null, difference: 3, note: "ملاحظة يدوية قديمة" }),
    ]);
  });

  it("stock: full count sheet lists every available item, maintenance apart, sold/foreign excluded", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const result = await reportsRouter.createCaller(ctxFor(A)).stock({});
    expect(result.productType).toBe("all");
    expect(result.items.map((row) => row.id).sort()).toEqual(["rinv1", "rinv2", "rinv3"]);
    expect(result.itemsTruncated).toBe(false);
    expect(result.items.reduce((sum, row) => sum + row.quantity, 0)).toBe(result.summary.quantity);
    expect(result.items.find((row) => row.id === "rinv1")).toMatchObject({ name: "شاحن 20W", productType: "accessory", quantity: 10, valueIQD: 400000, valueUSD: 0, salePriceDinar: 60000, lowStock: false });
    expect(result.items.find((row) => row.id === "rinv2")).toMatchObject({ currency: "USD", valueIQD: 0, valueUSD: 650.25 });
    expect(result.items.find((row) => row.id === "rinv3")).toMatchObject({ lowStock: true });
    // RET-10: purchase rp3 (pending maintenance job, no inventory row yet) is part of the maintenance list and count.
    expect(result.maintenanceItems.map((row) => row.id)).toEqual(["rinv4", "rp3"]);
  });
  it("stock: product-type filter scopes list, totals, by-type, slow items, maintenance and count history together", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const caller = reportsRouter.createCaller(ctxFor(A));
    const phones = await caller.stock({ startDate: "2026-11-01", endDate: "2026-11-30", productType: "phone" });
    expect(phones.items.map((row) => row.id)).toEqual(["rinv2"]);
    expect(phones.summary).toMatchObject({ itemsCount: 1, quantity: 1, valueIQD: 0, valueUSD: 650.25, inMaintenanceCount: 2, slowCount: 1, countsCount: 0 });
    expect(phones.byType.map((row) => row.productType)).toEqual(["phone"]);
    expect(phones.maintenanceItems.map((row) => row.id)).toEqual(["rinv4", "rp3"]);
    const accessories = await caller.stock({ startDate: "2026-11-01", endDate: "2026-11-30", productType: "accessory" });
    expect(accessories.items.map((row) => row.id)).toEqual(["rinv1"]);
    expect(accessories.summary).toMatchObject({ itemsCount: 1, quantity: 10, valueIQD: 400000, inMaintenanceCount: 0, slowCount: 0, countsCount: 1, countShortage: -2, countSurplus: 0 });
    expect(accessories.maintenanceItems).toEqual([]);
    const spare = await caller.stock({ productType: "spare_part" });
    expect(spare.items.map((row) => row.id)).toEqual(["rinv3"]);
    expect(spare.summary.countsCount).toBe(2);
    // «أخرى» = everything that is not phone/accessory/spare_part, never another store's rows.
    const other = await caller.stock({ productType: "other" });
    expect(other.items).toEqual([]);
    expect(other.summary).toMatchObject({ itemsCount: 0, quantity: 0, countsCount: 0 });
    // The filtered parts add up to the unfiltered total.
    const all = await caller.stock({});
    expect(phones.summary.quantity + accessories.summary.quantity + spare.summary.quantity + other.summary.quantity).toBe(all.summary.quantity);
  });
  it("stock: the count sheet is not capped at 1000 rows and the cap is reported honestly", async () => {
    const { reportsRouter, STOCK_ITEMS_LIMIT } = await import("./reportsRouter");
    const values: string[] = [];
    const params: unknown[] = [];
    for (let index = 0; index < 1200; index += 1) {
      values.push("(?, ?, 'accessory', ?, ?, 1, 'IQD', 1000, 'in_stock')");
      params.push(`rbulk${index}`, A, `كفر ${index}`, `كفر ${index}`);
    }
    await exec(`INSERT INTO inventory (id, store_id, product_type, name, model, quantity, purchase_currency, purchase_price_dinar, status) VALUES ${values.join(",")}`, params);
    try {
      const result = await reportsRouter.createCaller(ctxFor(A)).stock({ productType: "accessory" });
      expect(result.items).toHaveLength(1201);
      expect(result.summary.itemsCount).toBe(1201);
      expect(result.itemsTruncated).toBe(false);
      expect(STOCK_ITEMS_LIMIT).toBeGreaterThan(1200);
    } finally {
      await exec("DELETE FROM inventory WHERE id LIKE 'rbulk%' AND store_id = ?", [A]);
    }
  });
  it("never mixes another store's rows into any destination", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const caller = reportsRouter.createCaller(ctxFor(B));
    const [sales, purchases, returns, stock] = await Promise.all([caller.sales({}), caller.purchases({}), caller.returns({}), caller.stock({})]);
    expect(sales.summary).toMatchObject({ salesCount: 1, totalDinar: 999000 });
    expect(purchases.summary).toMatchObject({ purchasesCount: 1, totalUSD: 9999 });
    expect(returns.summary).toMatchObject({ returnsCount: 1, refundDinar: 5 });
    expect(stock.summary).toMatchObject({ itemsCount: 1, valueIQD: 9999, countsCount: 1 });
  });
});
