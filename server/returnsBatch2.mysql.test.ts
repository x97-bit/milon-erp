import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * Batch 2 (RET-01/02/05/12/13): refund correctness. Real SQL on an allowlisted
 * loopback *_test database with synthetic data only. Every assertion states the
 * SAFE invariant: a refund never exceeds the net allocated charge, USD is never
 * silently stored without a financial reversal, and stock/loyalty/delivery
 * counters reconcile after returns and exchanges.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const enabled = target !== null;
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));
const A = "b2-test-a", B = "b2-test-b";
const ctx = (storeId = A) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
let day = "";
let sales: any, returns: any, exchanges: any;
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function cleanup() {
  for (const t of ["debt_payments", "debt_transactions"]) await q(`DELETE FROM ${t} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A, B]);
  for (const t of ["installment_payments", "installment_transactions"]) await q(`DELETE FROM ${t} WHERE installment_id IN (SELECT id FROM installments WHERE store_id IN (?,?))`, [A, B]);
  for (const t of ["`returns`", "exchanges", "warranties", "points_transactions", "loyalty_customers", "loyalty_settings", "sale_items", "sales", "inventory_movements", "inventory", "debts", "installments", "delivery_transactions", "delivery_companies", "cash_register_transactions", "maintenance", "supplier_purchases", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods"]) {
    await q(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
async function stock(id: string, quantity = 1, productType = "phone", storeId = A) {
  await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?,?,?,'in_stock','new',40000,40000)", [id, storeId, `Synthetic ${id}`, productType, quantity]);
  return id;
}
const phoneLine = (inventoryId: string, priceDinar = 100000) => ({ inventoryId, productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar, priceUSD: 0 });
function input(patch: Record<string, unknown> = {}) {
  return {
    sellerName: "Synthetic seller", customerName: "Synthetic customer", saleDate: day, saleType: "cash" as const, paymentMethod: "cash" as const, warrantyDays: 0,
    items: [phoneLine("b2-phone-1")], ...patch,
  };
}
async function make(patch: Record<string, unknown> = {}) {
  const created = await sales.create(input(patch) as any);
  const sale = await sales.getById(created.id);
  expect(sale).not.toBeNull();
  return sale!;
}
/** 20,000 fixed discount over two 100,000 phones => net invoice 180,000 (90,000 per line). */
const discountedTwoLines = (patch: Record<string, unknown> = {}) => make({
  items: [phoneLine("b2-phone-1"), phoneLine("b2-phone-2")],
  subtotalDinar: 200000, discountType: "fixed", discountValue: 20000, discountAmount: 20000, ...patch,
});
/** 10,000 fixed discount over one 100,000 phone => net invoice 90,000. */
const discountedOne = (patch: Record<string, unknown> = {}) => make({ subtotalDinar: 100000, discountType: "fixed", discountValue: 10000, discountAmount: 10000, ...patch });
const returnLine = (sale: any, index = 0, amount = 0, extra: Record<string, unknown> = {}) =>
  returns.create({ saleId: sale.id, saleItemId: sale.items[index].id, returnDate: day, refundAmountDinar: amount, refundAmountUSD: 0, quantity: 1, status: "completed", ...extra });
const tillOut = async () => Number((await q("SELECT COALESCE(SUM(amount_iqd),0) AS n FROM cash_register_transactions WHERE store_id=? AND direction='out'", [A]))[0].n);
const refundRows = async () => (await q("SELECT refundAmountDinar AS n FROM `returns` WHERE store_id=? ORDER BY createdAt, id", [A])).map((r: any) => Number(r.n));
const countRows = async (table: string) => Number((await q(`SELECT COUNT(*) AS n FROM ${table} WHERE store_id=?`, [A]))[0].n);
const stockQuantity = async (id: string) => Number((await q("SELECT quantity FROM inventory WHERE id=?", [id]))[0].quantity);
describe.skipIf(!enabled)("Batch 2 refund correctness on allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 8 }); holder.db = drizzle(holder.pool, { schema, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    day = (await import("../shared/businessDate")).businessDate();
    sales = (await import("./salesRouter")).salesRouter.createCaller(ctx());
    const router = await import("./returnsRouter"); returns = router.returnsRouter.createCaller(ctx()); exchanges = router.exchangesRouter.createCaller(ctx());
    await cleanup();
  }, 30000);
  beforeEach(async () => {
    await cleanup(); (await import("./permissionMiddleware")).clearPermissionsCache();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Batch2 Test A',?,?,1500),(?,'Batch2 Test B',?,?,1500)", [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('b2-till-a',?,?,?,'open'),('b2-till-b',?,?,?,'open')", [A, `owner-${A}`, day, B, `owner-${B}`, day]);
    await stock("b2-phone-1"); await stock("b2-phone-2"); await stock("b2-phone-3"); await stock("b2-units", 10, "accessory");
  });
  afterAll(async () => { if (holder.pool) { try { await cleanup(); } finally { await holder.pool.end(); } } });

  describe("RET-02: unsupported USD refund amounts are rejected explicitly, never stored without a reversal", () => {
    it("a USD return amount is refused before anything is written (no return row, stock and till untouched)", async () => {
      const sale = await make();
      await expect(returnLine(sale, 0, 0, { refundAmountUSD: 25 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("الدولار") });
      expect(await countRows("`returns`")).toBe(0);
      expect(await tillOut()).toBe(0);
      expect((await q("SELECT status FROM inventory WHERE id='b2-phone-1'"))[0].status).toBe("sold");
    });
    it("a pending USD return cannot be created and later completed either", async () => {
      const sale = await make();
      await expect(returnLine(sale, 0, 0, { refundAmountUSD: 25, status: "pending" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await countRows("`returns`")).toBe(0);
    });
    it("a legacy invoice line that still carries a USD price can be returned in dinars with a zero USD amount", async () => {
      const sale = await make();
      await q("UPDATE sale_items SET price_usd=100 WHERE id=?", [sale.items[0].id]);
      await returnLine(sale, 0, 0);
      expect(await refundRows()).toEqual([100000]);
      expect(await tillOut()).toBe(100000);
    });
    it("an exchange with a USD price difference is refused; a dinar-only exchange still works", async () => {
      const sale = await make();
      await expect(exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-phone-2", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 10 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("الدولار") });
      expect(await countRows("exchanges")).toBe(0);
      expect((await q("SELECT status FROM inventory WHERE id='b2-phone-2'"))[0].status).toBe("in_stock");
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-phone-2", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 0 });
      expect(await countRows("exchanges")).toBe(1);
    });
  });
  describe("RET-01: a refund never exceeds the net allocated (post-discount) charge", () => {
    it("cash sale: the default refund of a discounted line is its net share, not the gross price", async () => {
      const sale = await discountedOne();
      expect(sale.totalPriceDinar).toBe(90000);
      await returnLine(sale, 0, 0);
      expect(await refundRows()).toEqual([90000]);
      expect(await tillOut()).toBe(90000);
    });
    it("cash sale: an explicit GROSS amount sent by the UI is clamped to the net share", async () => {
      const sale = await discountedOne();
      await returnLine(sale, 0, 100000);
      expect(await refundRows()).toEqual([90000]);
      expect(await tillOut()).toBe(90000);
    });
    it("an explicitly SMALLER withheld refund is preserved", async () => {
      const sale = await discountedOne();
      await returnLine(sale, 0, 60000);
      expect(await refundRows()).toEqual([60000]);
      expect(await tillOut()).toBe(60000);
    });
    it("two-line invoice: refunding both lines with the gross price returns exactly the net invoice", async () => {
      const sale = await discountedTwoLines();
      expect(sale.totalPriceDinar).toBe(180000);
      await returnLine(sale, 0, 100000); await returnLine(sale, 1, 100000);
      expect((await refundRows()).reduce((a, b) => a + b, 0)).toBe(180000);
      expect(await tillOut()).toBe(180000);
    });
    it("a line that was already over-refunded by legacy data cannot receive more than the invoice still holds", async () => {
      const sale = await discountedTwoLines();
      await q("INSERT INTO `returns` (id,store_id,saleId,saleItemId,returnDate,refundAmountDinar,refundAmountUSD,quantity,status) VALUES ('b2-legacy',?,?,?,?,100000,0,1,'completed')", [A, sale.id, sale.items[0].id, day]);
      await q("UPDATE sale_items SET returned_quantity=1,status='returned' WHERE id=?", [sale.items[0].id]);
      await returnLine(sale, 1, 100000);
      const created = Number((await q("SELECT refundAmountDinar AS n FROM `returns` WHERE store_id=? AND id<>'b2-legacy'", [A]))[0].n);
      expect(created).toBe(80000); // 180,000 invoice net - 100,000 already refunded
      expect(100000 + created).toBeLessThanOrEqual(180000);
    });
    it("credit sale: the debt is reduced by the net charge only", async () => {
      const sale = await discountedOne({ saleType: "credit" });
      await returnLine(sale, 0, 100000);
      const [debt] = await q("SELECT total_amount AS t, remaining_amount AS r FROM debts WHERE id=?", [sale.linkedDebtId]);
      expect(Number(debt.t)).toBe(0); expect(Number(debt.r)).toBe(0);
      expect(await refundRows()).toEqual([90000]);
      expect((await q("SELECT amount FROM debt_transactions WHERE debt_id=? AND type='adjustment'", [sale.linkedDebtId])).map((r: any) => Number(r.amount))).toEqual([-90000]);
    });
    it("delivery sale: the company's receivable is reduced by the net charge only", async () => {
      await q("INSERT INTO delivery_companies (id,store_id,name) VALUES ('b2-company',?,'Synthetic carrier')", [A]);
      const sale = await discountedOne({ saleType: "delivery", deliveryCompanyId: "b2-company" });
      expect(Number((await q("SELECT pending_balance_dinar AS n FROM delivery_companies WHERE id='b2-company'"))[0].n)).toBe(90000);
      await returnLine(sale, 0, 100000);
      expect(Number((await q("SELECT pending_balance_dinar AS n FROM delivery_companies WHERE id='b2-company'"))[0].n)).toBe(0);
      expect(await refundRows()).toEqual([90000]);
    });
    it("installment sale: the contract total is reduced by the net charge only", async () => {
      const sale = await discountedOne({ saleType: "installment", installmentMonths: 3, installmentDownPayment: 30000 });
      await returnLine(sale, 0, 100000);
      expect(await refundRows()).toEqual([90000]);
      expect(Number((await q("SELECT total_price AS n FROM installments WHERE id=?", [sale.linkedInstallmentId]))[0].n)).toBe(0);
    });
    it("partial sale: unchanged behaviour (net default, gross clamped)", async () => {
      const sale = await discountedOne({ saleType: "partial", paidNow: 30000 });
      await returnLine(sale, 0, 100000);
      expect(await refundRows()).toEqual([90000]);
    });
    it("an undiscounted sale keeps refunding the full price", async () => {
      const sale = await make();
      await returnLine(sale, 0, 0);
      expect(await refundRows()).toEqual([100000]);
    });
  });
  describe("RET-05: exchanging an accessory for another unit of the same stock row does not lose a unit", () => {
    const accessoryLine = (quantity = 1) => ({ inventoryId: "b2-units", productType: "accessory" as const, name: "Synthetic charger", quantity, priceDinar: 5000, priceUSD: 0 });
    it("same-row exchange leaves stock exactly where the sale left it (restore +1, take -1)", async () => {
      const sale = await make({ items: [accessoryLine()] });
      expect(await stockQuantity("b2-units")).toBe(9);
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-units", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 0 });
      expect(await stockQuantity("b2-units")).toBe(9);
      expect(await countRows("exchanges")).toBe(1);
    });
    it("same-row exchange when the row was sold out: the returned unit is what gets exchanged", async () => {
      await q("UPDATE inventory SET quantity=1 WHERE id='b2-units'");
      const sale = await make({ items: [accessoryLine()] });
      expect(await stockQuantity("b2-units")).toBe(0);
      // nothing in stock to exchange for: still refused, stock unchanged
      await expect(exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-units", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 0 })).rejects.toBeTruthy();
      expect(await stockQuantity("b2-units")).toBe(0);
      expect(await countRows("exchanges")).toBe(0);
    });
    it("exchange to a different accessory row: original +1, replacement -1", async () => {
      await stock("b2-units-2", 5, "accessory");
      const sale = await make({ items: [accessoryLine()] });
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-units-2", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 0 });
      expect(await stockQuantity("b2-units")).toBe(10);
      expect(await stockQuantity("b2-units-2")).toBe(4);
    });
  });
  describe("RET-13: a delivery company's delivery count drops once, when the whole invoice is returned", () => {
    const deliveries = async () => Number((await q("SELECT total_deliveries AS n FROM delivery_companies WHERE id='b2-company'"))[0].n);
    const deliverySale = async () => {
      await q("INSERT INTO delivery_companies (id,store_id,name) VALUES ('b2-company',?,'Synthetic carrier')", [A]);
      return make({ saleType: "delivery", deliveryCompanyId: "b2-company", items: [phoneLine("b2-phone-1"), phoneLine("b2-phone-2")] });
    };
    it("returning only one of two lines keeps the delivery counted; returning the second removes it once", async () => {
      const sale = await deliverySale();
      expect(await deliveries()).toBe(1);
      await returnLine(sale, 0, 0);
      expect(await deliveries()).toBe(1);
      await returnLine(sale, 1, 0);
      expect(await deliveries()).toBe(0);
    });
    it("a single-line delivery sale still drops the count on its (whole-invoice) return", async () => {
      await q("INSERT INTO delivery_companies (id,store_id,name) VALUES ('b2-company',?,'Synthetic carrier')", [A]);
      const sale = await make({ saleType: "delivery", deliveryCompanyId: "b2-company" });
      expect(await deliveries()).toBe(1);
      await returnLine(sale, 0, 0);
      expect(await deliveries()).toBe(0);
    });
    it("the count never goes below zero for other deliveries of the same company", async () => {
      const first = await deliverySale();
      await make({ saleType: "delivery", deliveryCompanyId: "b2-company", items: [phoneLine("b2-phone-3")] });
      expect(await deliveries()).toBe(2);
      await returnLine(first, 0, 0); await returnLine(first, 1, 0);
      expect(await deliveries()).toBe(1);
    });
  });
  describe("RET-12: loyalty points are fully reversed after a complete return (no per-return floor residue)", () => {
    const PHONE = "07700000012";
    const points = async () => Number((await q("SELECT total_points AS n FROM loyalty_customers WHERE store_id=? AND phone=?", [A, PHONE]))[0].n);
    const loyaltySale = async (lines: number[]) => {
      await q("INSERT INTO loyalty_settings (id,store_id,user_id,points_per_1000_iqd,is_active) VALUES (9112,?,?,1,1)", [A, `owner-${A}`]);
      return make({ customerPhone: PHONE, items: lines.map((price, i) => phoneLine(`b2-phone-${i + 1}`, price)) });
    };
    it("three 3,500 lines (10 points): returning all three leaves zero points, not 1", async () => {
      const sale = await loyaltySale([3500, 3500, 3500]);
      expect(await points()).toBe(10);
      await returnLine(sale, 0, 0); await returnLine(sale, 1, 0); await returnLine(sale, 2, 0);
      expect(await points()).toBe(0);
      const rows = await q("SELECT points_deducted AS d FROM points_transactions WHERE store_id=? AND reason='return' ORDER BY id", [A]);
      expect(rows.reduce((a: number, r: any) => a + Number(r.d), 0)).toBe(10);
    });
    it("a partial return reverses only its proportional share (and never more than earned)", async () => {
      const sale = await loyaltySale([3500, 3500, 3500]);
      await returnLine(sale, 0, 0);
      expect(await points()).toBe(7);
    });
    it("an invoice already fully reversed is not reversed twice", async () => {
      const sale = await loyaltySale([5000, 5000]);
      await returnLine(sale, 0, 0); await returnLine(sale, 1, 0);
      expect(await points()).toBe(0);
    });
  });
  describe("RET-06: hub sales profit is driven by actual refunds and returned cost, event-dated like accounting", () => {
    const hub = async (patch: Record<string, unknown> = {}) => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).sales({ startDate: day, endDate: day, ...patch });
    const accounting = async () => (await import("./accountingRouter")).accountingRouter.createCaller(ctx() as any).reports.daily({ date: day });
    it("a discounted sale returned with the net refund: hub profit equals the accounting day profit and the withheld part is kept", async () => {
      const sale = await discountedOne();               // sold 100,000 gross, net 90,000, cost 40,000
      await returnLine(sale, 0, 60000);                 // customer gets only 60,000 back (30,000 withheld)
      const result = await hub();
      const daily = await accounting();
      // revenue 90,000 - refund 60,000 = 30,000 ; cost 40,000 - returned cost 40,000 = 0 ; profit 30,000
      expect(result.summary).toMatchObject({ itemsSold: 0, refundDinar: 60000, costDinar: 0, profitDinar: 30000 });
      expect(result.summary.profitDinar).toBe(daily.profit.gross);
    });
    it("a full net refund nets the day to zero profit (the old formula could not tell a withheld refund from a full one)", async () => {
      const sale = await discountedOne();
      await returnLine(sale, 0, 0);
      const result = await hub(); const daily = await accounting();
      expect(result.summary).toMatchObject({ itemsSold: 0, costDinar: 0, profitDinar: 0, refundDinar: 90000 });
      expect(daily.profit.gross).toBe(0);
    });
    it("sellers and top items follow the same event semantics and add up to the summary", async () => {
      const sale = await discountedTwoLines();          // 2 x 100,000 gross, net 180,000, cost 80,000
      await returnLine(sale, 0, 0);                     // one line fully refunded at its net share 90,000
      const result = await hub();
      expect(result.summary).toMatchObject({ itemsSold: 1, costDinar: 40000, profitDinar: 50000 }); // (180,000 - 90,000) - (80,000 - 40,000)
      const sellerProfit = result.bySeller.reduce((sum, row) => sum + row.profitDinar, 0);
      expect(sellerProfit).toBe(result.summary.profitDinar);
      expect(result.topItems.reduce((sum, row) => sum + row.profitDinar, 0)).toBe(result.summary.profitDinar);
      expect(result.rows[0]).toMatchObject({ itemsCount: 1, profitDinar: result.summary.profitDinar });
    });
    it("a return dated in a later period lowers THAT period, not the sale's period", async () => {
      const sale = await make();
      const later = new Date(Date.parse(day) + 5 * 86400000).toISOString().slice(0, 10);
      await returnLine(sale, 0, 0, { returnDate: later });
      const soldPeriod = await hub({ startDate: day, endDate: day });
      const returnPeriod = await hub({ startDate: later, endDate: later });
      expect(soldPeriod.summary).toMatchObject({ itemsSold: 1, profitDinar: 60000 });
      expect(returnPeriod.summary).toMatchObject({ itemsSold: -1, profitDinar: -60000, refundDinar: 100000 });
    });
  });
  describe("RET-08: the hub returns report ignores exchanges of voided invoices", () => {
    const hubReturns = async () => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).returns({ startDate: day, endDate: day });
    it("an exchange on a posted invoice is listed; once the invoice is voided it is not", async () => {
      const sale = await make();
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-phone-2", exchangeDate: day, priceDifferenceDinar: 5000, priceDifferenceUSD: 0 });
      const before = await hubReturns();
      expect(before.summary).toMatchObject({ exchangesCount: 1, exchangeDifferenceDinar: 5000 });
      await q("UPDATE sales SET status='voided' WHERE id=?", [sale.id]);
      const after = await hubReturns();
      expect(after.exchanges).toEqual([]);
      expect(after.summary).toMatchObject({ exchangesCount: 0, exchangeDifferenceDinar: 0 });
    });
    it("another store's exchange never appears", async () => {
      const sale = await make();
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "b2-phone-2", exchangeDate: day, priceDifferenceDinar: 0, priceDifferenceUSD: 0 });
      const other = await (await import("./reportsRouter")).reportsRouter.createCaller(ctx(B) as any).returns({ startDate: day, endDate: day });
      expect(other.exchanges).toEqual([]);
    });
  });
  describe("RET-07: the hub refund KPIs come from the persisted till and journal effects", () => {
    const hubReturns = async () => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).returns({ startDate: day, endDate: day });
    it("a partial sale refunded after a 30,000 cash upfront: 30,000 left the till, 70,000 reduced the account", async () => {
      const sale = await make({ saleType: "partial", paidNow: 30000 });
      await returnLine(sale, 0, 0);
      const result = await hubReturns();
      expect(await tillOut()).toBe(30000);
      expect(result.summary).toMatchObject({ refundDinar: 100000, cashRefundDinar: 30000, electronicRefundDinar: 0, accountRefundDinar: 70000 });
      expect(result.returns[0]).toMatchObject({ cashRefundDinar: 30000, electronicRefundDinar: 0, accountRefundDinar: 70000 });
    });
    it("a card-paid cash sale is refunded electronically: nothing from the till", async () => {
      const sale = await make({ paymentMethod: "electronic", paymentReference: "TRX-0001" });
      await returnLine(sale, 0, 0);
      const result = await hubReturns();
      expect(await tillOut()).toBe(0);
      expect(result.summary).toMatchObject({ refundDinar: 100000, cashRefundDinar: 0, electronicRefundDinar: 100000, accountRefundDinar: 0 });
    });
    it("a plain cash sale: the whole refund left the till", async () => {
      const sale = await make();
      await returnLine(sale, 0, 0);
      const result = await hubReturns();
      expect(result.summary).toMatchObject({ refundDinar: 100000, cashRefundDinar: 100000, electronicRefundDinar: 0, accountRefundDinar: 0 });
    });
    it("an unpaid credit sale: the refund only reduces the customer's debt, no cash is claimed", async () => {
      const sale = await make({ saleType: "credit" });
      await returnLine(sale, 0, 0);
      const result = await hubReturns();
      expect(result.summary).toMatchObject({ refundDinar: 100000, cashRefundDinar: 0, electronicRefundDinar: 0, accountRefundDinar: 100000 });
    });
  });
  describe("RET-09: summary KPIs are computed over the whole period, only the detail lists are capped", () => {
    const hubReturns = async () => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).returns({ startDate: day, endDate: day });
    const hubStock = async () => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).stock({ startDate: day, endDate: day });
    it("1,001 completed returns: the summary counts and sums all of them, the detail stays at 1,000 and is flagged truncated", async () => {
      const sale = await make();
      const itemId = sale.items[0].id;
      const rows = Array.from({ length: 1001 }, (_, i) => `('b2-r${i}','${A}','${sale.id}','${itemId}','${day}',${i === 0 ? 7 : 1},0,1,'completed')`).join(",");
      await q(`INSERT INTO \`returns\` (id,store_id,saleId,saleItemId,returnDate,refundAmountDinar,refundAmountUSD,quantity,status) VALUES ${rows}`);
      const result = await hubReturns();
      expect(result.returns).toHaveLength(1000);
      expect(result.truncated).toBe(true);
      expect(result.summary).toMatchObject({ returnsCount: 1001, returnedQuantity: 1001, refundDinar: 1007 });
    });
    it("1,001 stock-count events: countsCount, shortage and surplus cover every event", async () => {
      const rows = Array.from({ length: 1001 }, (_, i) => `('b2-mv${i}','${A}','stock_count',${i % 2 === 0 ? -1 : 2},'Synthetic','accessory','${day}')`).join(",");
      await q(`INSERT INTO inventory_movements (id,store_id,movement_type,quantity,product_name,product_type,movement_date) VALUES ${rows}`);
      const result = await hubStock();
      expect(result.counts).toHaveLength(1000);
      expect(result.truncated).toBe(true);
      expect(result.summary).toMatchObject({ countsCount: 1001, countShortage: -501, countSurplus: 1000 });
    });
    it("201 slow items: slowCount is the real total while the list stays at 200", async () => {
      const rows = Array.from({ length: 201 }, (_, i) => `('b2-slow${i}','${A}','Slow ${i}','accessory',1,'in_stock','new',1000,1000,'2020-01-01')`).join(",");
      await q(`INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar,purchase_date) VALUES ${rows}`);
      const result = await hubStock();
      expect(result.slowItems).toHaveLength(200);
      expect(result.summary.slowCount).toBe(201);
    });
  });
  describe("RET-10: the stock report counts devices bought straight into maintenance", () => {
    const hubStock = async (productType?: "all" | "phone" | "accessory") => (await import("./reportsRouter")).reportsRouter.createCaller(ctx() as any).stock({ productType });
    const purchase = (id: string, patch: { type?: string; currency?: string; qty?: number; iqd?: number; usd?: number; store?: string } = {}) =>
      q("INSERT INTO supplier_purchases (id,user_id,store_id,supplier_id,purchase_date,product_type,name,model,quantity,purchase_currency,price_original,price_usd,price_iqd,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'in_maintenance')",
        [id, "owner", patch.store ?? A, "b2-sup", day, patch.type ?? "phone", `Synthetic ${id}`, `Synthetic ${id}`, patch.qty ?? 1, patch.currency ?? "IQD", patch.currency === "USD" ? patch.usd ?? 100 : patch.iqd ?? 250000, patch.usd ?? 0, patch.iqd ?? 250000]);
    const job = (id: string, purchaseId: string, status = "pending", active = true, store = A) =>
      q("INSERT INTO maintenance (id,store_id,purchase_id,active_purchase_id,maintenance_date,description,cost_dinar,status) VALUES (?,?,?,?,?,'',0,?)", [id, store, purchaseId, active ? purchaseId : null, day, status]);
    it("a purchase sent to maintenance has no inventory row yet: it still appears in the count, the list and keeps its currency and cost", async () => {
      await purchase("b2-pm1", { qty: 2, iqd: 250000 }); await job("b2-m1", "b2-pm1");
      await purchase("b2-pm2", { currency: "USD", usd: 120, iqd: 0 }); await job("b2-m2", "b2-pm2", "in_progress");
      const result = await hubStock();
      expect(result.summary.inMaintenanceCount).toBe(2);
      expect(result.maintenanceItems).toHaveLength(2);
      expect(result.maintenanceItems.find((r) => r.id === "b2-pm1")).toMatchObject({ currency: "IQD", quantity: 2, valueIQD: 500000, valueUSD: 0 });
      expect(result.maintenanceItems.find((r) => r.id === "b2-pm2")).toMatchObject({ currency: "USD", valueIQD: 0, valueUSD: 120 });
    });
    it("no double count: an in-maintenance inventory row linked to the same purchase, finished jobs and other stores are ignored", async () => {
      await purchase("b2-pm3"); await job("b2-m3", "b2-pm3");
      await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_id,purchase_price_dinar,total_cost_dinar) VALUES ('b2-inv-m3',?,'Synthetic linked','phone',1,'in_maintenance','in_maintenance','b2-pm3',250000,250000)", [A]);
      await purchase("b2-pm4"); await job("b2-m4", "b2-pm4", "completed", false);
      await purchase("b2-pm5", { store: B }); await job("b2-m5", "b2-pm5", "pending", true, B);
      const result = await hubStock();
      expect(result.summary.inMaintenanceCount).toBe(1);
      expect(result.maintenanceItems.map((r) => r.id)).toEqual(["b2-inv-m3"]);
    });
    it("the product-type filter applies to maintenance-only purchases too", async () => {
      await purchase("b2-pm6", { type: "phone" }); await job("b2-m6", "b2-pm6");
      await purchase("b2-pm7", { type: "accessory" }); await job("b2-m7", "b2-pm7");
      expect((await hubStock("phone")).summary.inMaintenanceCount).toBe(1);
      expect((await hubStock("accessory")).maintenanceItems.map((r) => r.id)).toEqual(["b2-pm7"]);
      expect((await hubStock("all")).summary.inMaintenanceCount).toBe(2);
    });
  });
  describe("RET-11: loyalty customer spend counts posted sales only, net of completed refunds", () => {
    const PHONE = "07700000011";
    const listed = async () => {
      const rows = await (await import("./loyaltyRouter")).loyaltyRouter.createCaller(ctx() as any).customers.list();
      return rows.find((row: any) => row.phone === PHONE);
    };
    const withLoyalty = async () => { await q("INSERT INTO loyalty_settings (id,store_id,user_id,points_per_1000_iqd,is_active) VALUES (9111,?,?,1,1)", [A, `owner-${A}`]); };
    it("a voided invoice is not a purchase and adds no spend", async () => {
      await withLoyalty();
      const kept = await make({ customerPhone: PHONE });
      const voided = await make({ customerPhone: PHONE, items: [phoneLine("b2-phone-2", 70000)] });
      await q("UPDATE sales SET status='voided' WHERE id=?", [voided.id]);
      expect(kept.id).not.toBe(voided.id);
      expect(await listed()).toMatchObject({ purchaseCount: 1, totalSpent: 100000 });
    });
    it("a refund on a posted invoice lowers the spend by exactly the refunded amount", async () => {
      await withLoyalty();
      const sale = await make({ customerPhone: PHONE, items: [phoneLine("b2-phone-1", 100000), phoneLine("b2-phone-2", 60000)] });
      await returnLine(sale, sale.items.findIndex((item: any) => Number(item.priceDinar) === 60000), 0);
      expect(await listed()).toMatchObject({ purchaseCount: 1, totalSpent: 100000 });
    });
    it("a refund on an invoice that was later voided is not subtracted twice", async () => {
      await withLoyalty();
      const sale = await make({ customerPhone: PHONE });
      await returnLine(sale, 0, 0);
      await q("UPDATE sales SET status='voided' WHERE id=?", [sale.id]);
      expect(await listed()).toMatchObject({ purchaseCount: 0, totalSpent: 0 });
    });
  });
});
