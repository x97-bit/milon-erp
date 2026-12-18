import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * Batch 1 (SAL-03/04/05/06/10, RET-03/04): void / return / exchange money
 * reversal. Real SQL on an allowlisted loopback *_test database with synthetic
 * data only. Every assertion states the SAFE invariant (not the old defect).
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
const A = "vr-test-a", B = "vr-test-b";
const ctx = (storeId = A) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
let day = "";
let sales: any, returns: any, exchanges: any, debts: any, installments: any, delivery: any;
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function cleanup() {
  for (const t of ["debt_payments", "debt_transactions"]) await q(`DELETE FROM ${t} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A, B]);
  for (const t of ["installment_payments", "installment_transactions"]) await q(`DELETE FROM ${t} WHERE installment_id IN (SELECT id FROM installments WHERE store_id IN (?,?))`, [A, B]);
  for (const t of ["`returns`", "exchanges", "warranties", "points_transactions", "sale_items", "sales", "inventory_movements", "inventory", "debts", "installments", "delivery_transactions", "delivery_companies", "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods"]) {
    await q(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM user_permissions WHERE user_id LIKE 'vr-employee-%'");
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
async function stock(id: string, quantity = 1, productType = "phone", storeId = A) {
  await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?,?,?,'in_stock','new',40000,40000)", [id, storeId, `Synthetic ${id}`, productType, quantity]);
  return id;
}
function input(patch: Record<string, unknown> = {}) {
  return {
    sellerName: "Synthetic seller", customerName: "Synthetic customer", saleDate: day, saleType: "cash" as const, paymentMethod: "cash" as const, warrantyDays: 0,
    items: [{ inventoryId: "vr-phone-1", productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar: 100000, priceUSD: 0 }], ...patch,
  };
}
async function make(patch: Record<string, unknown> = {}) {
  const created = await sales.create(input(patch) as any);
  const sale = await sales.getById(created.id);
  expect(sale).not.toBeNull();
  return sale!;
}
async function cashNet() {
  const [r] = await q("SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount_iqd ELSE -amount_iqd END),0) AS n FROM cash_register_transactions WHERE store_id=?", [A]);
  return Number(r.n);
}
async function voidSale(sale: any) { return sales.delete({ id: sale.id, reason: "Synthetic cancellation proof" }); }
async function stockQuantity(id: string) { return Number((await q("SELECT quantity FROM inventory WHERE id=?", [id]))[0].quantity); }

describe.skipIf(!enabled)("void/return/exchange money reversal on allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 8 }); holder.db = drizzle(holder.pool, { schema, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    day = (await import("../shared/businessDate")).businessDate();
    sales = (await import("./salesRouter")).salesRouter.createCaller(ctx());
    const router = await import("./returnsRouter"); returns = router.returnsRouter.createCaller(ctx()); exchanges = router.exchangesRouter.createCaller(ctx());
    debts = (await import("./debtRouter")).debtRouter.createCaller(ctx());
    installments = (await import("./installmentsInlineRouter")).installmentsInlineRouter.createCaller(ctx());
    delivery = (await import("./deliveryRouter")).deliveryRouter.createCaller(ctx());
    await cleanup();
  }, 30000);
  beforeEach(async () => {
    await cleanup(); (await import("./permissionMiddleware")).clearPermissionsCache();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Reversal Test A',?,?,1500),(?,'Reversal Test B',?,?,1500)", [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('vr-till-a',?,?,?,'open'),('vr-till-b',?,?,?,'open')", [A, `owner-${A}`, day, B, `owner-${B}`, day]);
    await stock("vr-phone-1"); await stock("vr-phone-2"); await stock("vr-units", 10, "accessory");
  });
  afterAll(async () => { if (holder.pool) { try { await cleanup(); } finally { await holder.pool.end(); } } });

  describe("SAL-03: posted-line edits cannot change inventory-restoration classification", () => {
    const accessorySale = () => make({ items: [{ inventoryId: "vr-units", productType: "accessory", name: "Units", quantity: 2, priceDinar: 10000, priceUSD: 0 }] });
    it("rejects a productType change and a later void restores the full accessory quantity", async () => {
      const sale = await accessorySale();
      expect(await stockQuantity("vr-units")).toBe(8);
      await expect(sales.updateItem({ saleId: sale.id, itemId: sale.items[0].id, data: { productType: "phone" } })).rejects.toThrow();
      expect((await q("SELECT product_type FROM sale_items WHERE id=?", [sale.items[0].id]))[0].product_type).toBe("accessory");
      await voidSale(sale);
      expect(await stockQuantity("vr-units")).toBe(10);
    });
    it("void restores by the TRUSTED inventory classification even if a legacy line was already corrupted", async () => {
      const sale = await accessorySale();
      await q("UPDATE sale_items SET product_type='phone' WHERE id=?", [sale.items[0].id]);
      await voidSale(sale);
      expect(await stockQuantity("vr-units")).toBe(10);
    });
    it("rejects an IMEI identity change on a posted line but still allows unchanged IMEI and safe display metadata", async () => {
      await q("UPDATE inventory SET imei='SYNTH-IMEI-1' WHERE id='vr-phone-1'");
      const sale = await make();
      await q("UPDATE sale_items SET imei='SYNTH-IMEI-1' WHERE id=?", [sale.items[0].id]);
      await expect(sales.updateItem({ saleId: sale.id, itemId: sale.items[0].id, data: { imei: "SYNTH-IMEI-2" } })).rejects.toThrow();
      await sales.updateItem({ saleId: sale.id, itemId: sale.items[0].id, data: { imei: "SYNTH-IMEI-1", color: "Blue", storage: "128GB" } });
      expect((await q("SELECT imei,color,storage FROM sale_items WHERE id=?", [sale.items[0].id]))[0]).toEqual({ imei: "SYNTH-IMEI-1", color: "Blue", storage: "128GB" });
    });
    it("an empty edit is a no-op and a foreign store line is not found", async () => {
      const sale = await accessorySale();
      await expect(sales.updateItem({ saleId: sale.id, itemId: "not-a-line", data: { color: "x" } })).rejects.toThrow();
      await expect(sales.updateItem({ saleId: sale.id, itemId: sale.items[0].id, data: {} })).resolves.toEqual({ success: true });
    });
  });

  // ---- helpers for the money blocks -------------------------------------------------------------
  const sumPayments = async (table: "debt_payments" | "installment_payments", col: "debt_id" | "installment_id", id: string) =>
    Number((await q(`SELECT COALESCE(SUM(amount),0) AS n FROM ${table} WHERE ${col}=?`, [id]))[0].n);
  const paidOf = async (table: "debts" | "installments", id: string) => Number((await q(`SELECT paid_amount AS n FROM ${table} WHERE id=?`, [id]))[0].n);
  const dailyMoney = async () => (await import("./dailyMoneyReport")).loadDailyMoneyReport({ storeId: A, date: day, storeName: "Synthetic" });
  const creditSale = async (patch: Record<string, unknown> = {}) => make({ saleType: "credit", ...patch });
  const returnWhole = (sale: any, amount = 100000) => returns.create({ saleId: sale.id, saleItemId: sale.items[0].id, returnDate: day, refundAmountDinar: amount, refundAmountUSD: 0, quantity: 1, status: "completed" });

  describe("SAL-04: void keeps SUM(receipts) == paidAmount by appending signed refund receipts", () => {
    it("paid credit sale: negative debt receipt appended, originals untouched, cash refunded once", async () => {
      const sale = await creditSale();
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 100000, paymentDate: day, paymentMethod: "cash" });
      await voidSale(sale);
      expect(await paidOf("debts", sale.linkedDebtId)).toBe(0);
      expect(await sumPayments("debt_payments", "debt_id", sale.linkedDebtId)).toBe(0);
      const pays = await q("SELECT amount,id FROM debt_payments WHERE debt_id=? ORDER BY amount", [sale.linkedDebtId]);
      expect(pays.map((r: any) => r.amount)).toEqual(["-100000.00", "100000.00"]);
      expect(pays[0].id).toMatch(/^dpay-refund-/);
      expect(await cashNet()).toBe(0);
    });
    it("electronic installment down payment: receipts reconcile and the statement has no warnings or malformed amounts", async () => {
      const sale = await make({ saleType: "installment", installmentMonths: 2, installmentDownPayment: 30000, paymentMethod: "electronic", paymentReference: "SYNTH-TRANSFER" });
      await voidSale(sale);
      expect(await paidOf("installments", sale.linkedInstallmentId)).toBe(0);
      expect(await sumPayments("installment_payments", "installment_id", sale.linkedInstallmentId)).toBe(0);
      const statement = await installments.statement({ id: sale.linkedInstallmentId });
      expect(statement.warnings).toEqual([]);
      // Only amounts are checked: generated ids may legitimately contain "-" characters.
      expect(JSON.stringify(statement)).not.toMatch(/"(amount|paid|total|remaining|balance)[A-Za-z]*":"?-{2,}/i);
    });
  });

  describe("SAL-04: signed refund receipts render correctly in customer statements", () => {
    it("customer ledger shows the refund as a debit and closes at zero after a paid credit sale is voided", async () => {
      const sale = await creditSale();
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 100000, paymentDate: day, paymentMethod: "cash" });
      await voidSale(sale);
      const { accountingRouter } = await import("./accountingRouter");
      const ledger = await accountingRouter.createCaller(ctx()).statements.customer({ customerName: "Synthetic customer" });
      expect(ledger.entries.every((entry: any) => entry.debit >= 0 && entry.credit >= 0)).toBe(true);
      expect(ledger.closingBalance).toBe(0);
    });
  });

  describe("RET-04: returns and exchanges keep SUM(receipts) == paidAmount", () => {
    it("full return of a paid credit invoice", async () => {
      const sale = await creditSale();
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 100000, paymentDate: day, paymentMethod: "cash" });
      await returnWhole(sale);
      expect(await paidOf("debts", sale.linkedDebtId)).toBe(0);
      expect(await sumPayments("debt_payments", "debt_id", sale.linkedDebtId)).toBe(0);
      expect(await cashNet()).toBe(0);
    });
    it("full return of a paid installment contract", async () => {
      const sale = await make({ saleType: "installment", installmentMonths: 2, installmentDownPayment: 30000, paymentMethod: "cash" });
      await returnWhole(sale);
      expect(await paidOf("installments", sale.linkedInstallmentId)).toBe(0);
      expect(await sumPayments("installment_payments", "installment_id", sale.linkedInstallmentId)).toBe(0);
      expect(await cashNet()).toBe(0);
    });
    it("exchange to a cheaper item releases only the paid excess as a negative receipt", async () => {
      const sale = await creditSale();
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 100000, paymentDate: day, paymentMethod: "cash" });
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "vr-phone-2", exchangeDate: day, priceDifferenceDinar: -30000 });
      expect(await paidOf("debts", sale.linkedDebtId)).toBe(70000);
      expect(await sumPayments("debt_payments", "debt_id", sale.linkedDebtId)).toBe(70000);
      expect(await cashNet()).toBe(70000); // +100000 collected, -30000 refunded
    });
  });

  const money = async () => (await dailyMoney()).movements as Array<{ channel: string; direction: string; amountIQD: number; type: string; method: string }>;
  const nonCashOut = async () => (await money()).filter((m) => m.channel === "non_cash" && m.direction === "out").reduce((sum, m) => sum + m.amountIQD, 0);
  const tillOut = async () => Number((await q("SELECT COALESCE(SUM(amount_iqd),0) AS n FROM cash_register_transactions WHERE store_id=? AND direction='out'", [A]))[0].n);
  describe("SAL-05 / SAL-10: refunds of money received on a non-cash channel never touch the till", () => {
    it("voiding an installment with an electronic down payment: no till cash-out, non-cash outflow evidenced with the original method", async () => {
      const sale = await make({ saleType: "installment", installmentMonths: 2, installmentDownPayment: 30000, paymentMethod: "electronic", paymentReference: "SYNTH-TRANSFER" });
      const before = await cashNet();
      await voidSale(sale);
      expect(await cashNet()).toBe(before);
      expect(await tillOut()).toBe(0);
      const refund = (await money()).filter((m) => m.type === "sale_refund");
      expect(refund).toHaveLength(1);
      expect(refund[0]).toMatchObject({ channel: "non_cash", direction: "out", amountIQD: 30000, method: "electronic" });
    });
    it("a transfer refund works while the till is closed (the closed-till guard applies only to cash refunds)", async () => {
      const sale = await make({ saleType: "installment", installmentMonths: 2, installmentDownPayment: 30000, paymentMethod: "electronic", paymentReference: "SYNTH-TRANSFER" });
      await q("UPDATE cash_register_sessions SET status='closed' WHERE store_id=?", [A]);
      await voidSale(sale);
      expect(await nonCashOut()).toBe(30000);
      expect(await tillOut()).toBe(0);
    });
    it("voiding an electronic cash-type sale records a non-cash outflow and no till movement", async () => {
      const sale = await make({ paymentMethod: "electronic", paymentReference: "SYNTH-REF" });
      await voidSale(sale);
      expect(await tillOut()).toBe(0);
      expect(await nonCashOut()).toBe(100000);
    });
    it("SAL-10: voiding an electronic partial sale records the upfront as a non-cash outflow (previously only an inflow remained)", async () => {
      const sale = await make({ saleType: "partial", paidNow: 30000, paymentMethod: "electronic", paymentReference: "SYNTH-REF" });
      await voidSale(sale);
      expect(await tillOut()).toBe(0);
      expect(await nonCashOut()).toBe(30000);
      const report = await dailyMoney();
      expect(report.totals.nonCash.netIQD).toBe(0);
    });
    it("mixed channels: a credit sale paid 40000 by transfer and 60000 cash refunds each on its own channel", async () => {
      const sale = await creditSale();
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 40000, paymentDate: day, paymentMethod: "transfer", paymentReference: "SYNTH-T" });
      await debts.recordPayment({ debtId: sale.linkedDebtId, amount: 60000, paymentDate: day, paymentMethod: "cash" });
      await voidSale(sale);
      expect(await tillOut()).toBe(60000);
      expect(await nonCashOut()).toBe(40000);
      expect(await paidOf("debts", sale.linkedDebtId)).toBe(0);
    });
    it("controls: an unpaid credit sale void moves no money, and a cash sale void still pays cash out of the till", async () => {
      const unpaid = await creditSale();
      await voidSale(unpaid);
      expect(await nonCashOut()).toBe(0);
      expect(await tillOut()).toBe(0);
      const cashSale = await make({ items: [{ inventoryId: "vr-phone-2", productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar: 50000, priceUSD: 0 }] });
      await voidSale(cashSale);
      expect(await tillOut()).toBe(50000);
      expect(await nonCashOut()).toBe(0);
      expect((await money()).filter((m) => m.type === "sale_refund")).toHaveLength(0);
    });
  });
  describe("RET-03: electronic returns and exchange refunds are non-cash outflows", () => {
    it("whole return of an electronic cash-type sale", async () => {
      const sale = await make({ paymentMethod: "electronic", paymentReference: "SYNTH-REF" });
      await returnWhole(sale);
      expect(await tillOut()).toBe(0);
      expect(await nonCashOut()).toBe(100000);
    });
    it("exchange to a cheaper item on an electronic sale refunds the difference on the same channel", async () => {
      const sale = await make({ paymentMethod: "electronic", paymentReference: "SYNTH-REF" });
      await exchanges.create({ saleId: sale.id, originalItemId: sale.items[0].id, newInventoryId: "vr-phone-2", exchangeDate: day, priceDifferenceDinar: -30000 });
      expect(await tillOut()).toBe(0);
      expect(await nonCashOut()).toBe(30000);
    });
    it("a return of an unpaid credit invoice is debt-only and is NOT counted as money", async () => {
      const sale = await creditSale();
      await returnWhole(sale);
      expect(await nonCashOut()).toBe(0);
      expect(await tillOut()).toBe(0);
      expect((await money()).filter((m) => m.type === "sale_refund" || m.type === "sale_return")).toHaveLength(0);
    });
    it("a cash sale return still pays out of the till", async () => {
      const sale = await make();
      await returnWhole(sale);
      expect(await tillOut()).toBe(100000);
      expect(await nonCashOut()).toBe(0);
    });
  });

  describe("SAL-06: voiding a delivery sale reverses only its own obligation", () => {
    const pendingOf = async () => Number((await q("SELECT pending_balance_dinar AS n FROM delivery_companies WHERE id='vr-company'"))[0].n);
    const deliverySale = (inventoryId: string, priceDinar: number) => make({ saleType: "delivery", deliveryCompanyId: "vr-company", items: [{ inventoryId, productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar, priceUSD: 0 }] });
    beforeEach(async () => { await q("INSERT INTO delivery_companies (id,store_id,name) VALUES ('vr-company',?,'Synthetic carrier')", [A]); });
    it("settled sale A + pending sale B: void A keeps B's receivable and shows the settled money as company credit", async () => {
      const saleA = await deliverySale("vr-phone-1", 100000);
      await delivery.recordSettlement({ companyId: "vr-company", amountDinar: 100000, settlementDate: day });
      await deliverySale("vr-phone-2", 40000);
      expect(await pendingOf()).toBe(40000);
      const till = await cashNet();
      await voidSale(saleA);
      // Account ledger: B (+40000) still owed, A's whole 100000 removed -> the company has overpaid by 60000.
      expect(await pendingOf()).toBe(-60000);
      const row = (await q("SELECT amount_dinar AS n FROM delivery_transactions WHERE sale_id=? AND transaction_type='void'", [saleA.id]))[0];
      expect(Number(row.n)).toBe(-100000);
      expect(await cashNet()).toBe(till); // no guessed cash movement; the credit is the evidence
      expect(await stockQuantity("vr-phone-1")).toBe(1);
    });
    it("unsettled sale: void removes exactly the sale's own receivable", async () => {
      const saleA = await deliverySale("vr-phone-1", 100000);
      await deliverySale("vr-phone-2", 40000);
      await voidSale(saleA);
      expect(await pendingOf()).toBe(40000);
    });
    it("company credit is not reported as a receivable and cannot be 'settled' as pending", async () => {
      const saleA = await deliverySale("vr-phone-1", 100000);
      await delivery.recordSettlement({ companyId: "vr-company", amountDinar: 100000, settlementDate: day });
      await voidSale(saleA);
      expect(await pendingOf()).toBe(-100000);
      await expect(delivery.recordSettlement({ companyId: "vr-company", amountDinar: 1000, settlementDate: day })).rejects.toThrow();
      const stats = await delivery.stats();
      expect(stats.totalPending).toBe(0);
    });
  });
});
