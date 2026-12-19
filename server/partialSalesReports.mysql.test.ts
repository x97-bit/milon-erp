import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import type { DailyMoneyReport } from "../shared/dailyMoney";
import type { FinancialStatement } from "../shared/financialStatement";

/** Never connect unless BOTH the exact local allowlist and production-env prohibition hold. */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const enabled = target !== null;
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }),
  schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
// Report proofs only: authorization is passthrough; accounting guards, till,
// journal, debt ledger, report loader and statement calculation remain REAL.
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  userHasPermission: async () => true,
  clearPermissionsCache: () => undefined,
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));

const A = "ps-rep-a", B = "ps-rep-b";
const ctx = (storeId = A) => ({ req: {} as any, res: {} as any,
  user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic reports owner" } });
const storeTables = [
  "`returns`", "exchanges", "warranties", "points_transactions", "sale_items", "sales",
  "inventory_movements", "inventory", "debts", "installments", "delivery_transactions", "delivery_companies",
  "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods",
] as const;
const seenDebtIds = new Set<string>();
const seenInstallmentIds = new Set<string>();
const seenSaleIds = new Set<string>();
let day = "";
let sales: ReturnType<(typeof import("./salesRouter"))["salesRouter"]["createCaller"]>;
let returns: ReturnType<(typeof import("./returnsRouter"))["returnsRouter"]["createCaller"]>;
let debts: ReturnType<(typeof import("./debtRouter"))["debtRouter"]["createCaller"]>;
let accounting: ReturnType<(typeof import("./accountingRouter"))["accountingRouter"]["createCaller"]>;

async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await holder.pool.query(text, params))[0] as T[];
}
async function rememberIds() {
  for (const row of await q("SELECT id FROM debts WHERE store_id IN (?,?)", [A, B])) seenDebtIds.add(row.id);
  for (const row of await q("SELECT id FROM installments WHERE store_id IN (?,?)", [A, B])) seenInstallmentIds.add(row.id);
  for (const row of await q("SELECT id FROM sales WHERE store_id IN (?,?)", [A, B])) seenSaleIds.add(row.id);
}
async function countIds(table: string, column: string, ids: Set<string>) {
  if (!ids.size) return 0;
  return Number((await q(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} IN (${[...ids].map(() => "?").join(",")})`, [...ids]))[0].n);
}
async function leftovers() {
  const counts: Record<string, number> = {};
  for (const table of storeTables) counts[table] = Number((await q(`SELECT COUNT(*) AS n FROM ${table} WHERE store_id IN (?,?)`, [A, B]))[0].n);
  counts.stores = Number((await q("SELECT COUNT(*) AS n FROM stores WHERE id IN (?,?)", [A, B]))[0].n);
  // Retained IDs catch orphan child rows even after their parent has been deleted.
  for (const table of ["debt_payments", "debt_transactions"]) counts[table] = await countIds(table, "debt_id", seenDebtIds);
  for (const table of ["installment_payments", "installment_transactions"]) counts[table] = await countIds(table, "installment_id", seenInstallmentIds);
  counts.sale_items_by_sale = await countIds("sale_items", "sale_id", seenSaleIds);
  counts.returns_by_sale = await countIds("`returns`", "saleId", seenSaleIds);
  counts.debt_transactions_by_sale = await countIds("debt_transactions", "sale_id", seenSaleIds);
  counts.inventory_by_prefix = Number((await q("SELECT COUNT(*) AS n FROM inventory WHERE id LIKE 'ps-rep-%'"))[0].n);
  return counts;
}
async function cleanup() {
  await rememberIds();
  for (const table of ["debt_payments", "debt_transactions"]) await q(`DELETE FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A, B]);
  for (const table of ["installment_payments", "installment_transactions"]) await q(`DELETE FROM ${table} WHERE installment_id IN (SELECT id FROM installments WHERE store_id IN (?,?))`, [A, B]);
  for (const table of storeTables) await q(`DELETE FROM ${table} WHERE store_id IN (?,?)`, [A, B]);
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
  const counts = await leftovers();
  expect(Object.values(counts).every(n => n === 0), JSON.stringify(counts)).toBe(true);
  return counts;
}
async function stock(id: string, storeId = A, quantity = 1, productType = "phone") {
  await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?,?,?,'in_stock','new',40000,40000)",
    [id, storeId, `Synthetic ${id}`, productType, quantity]);
}
function input(patch: Record<string, unknown> = {}) {
  return { sellerName: "Synthetic seller", customerName: "Synthetic reports customer", saleDate: day,
    saleType: "partial" as const, paymentMethod: "cash" as const, paidNow: 30000, warrantyDays: 0,
    items: [{ inventoryId: "ps-rep-phone", productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar: 100000, priceUSD: 0 }], ...patch };
}
async function make(patch: Record<string, unknown> = {}, storeId = A) {
  const caller = storeId === A ? sales : (await import("./salesRouter")).salesRouter.createCaller(ctx(storeId));
  const result = await caller.create(input(patch) as any);
  seenSaleIds.add(result.id);
  const sale = await caller.getById(result.id);
  expect(sale).not.toBeNull();
  expect(sale!.linkedDebtId).toBeTruthy();
  seenDebtIds.add(sale!.linkedDebtId!);
  return sale!;
}
async function money(storeId = A) {
  const caller = storeId === A ? accounting : (await import("./accountingRouter")).accountingRouter.createCaller(ctx(storeId));
  return caller.reports.dailyMoney({ date: day });
}
async function statement(debtId: string) { return debts.statement({ id: debtId }); }
async function cashRows(storeId = A) { return q("SELECT * FROM cash_register_transactions WHERE store_id=? ORDER BY created_at,id", [storeId]); }
async function voidSale(sale: Awaited<ReturnType<typeof make>>) { return sales.delete({ id: sale.id, reason: "Synthetic reports cancellation" }); }
async function returnOne(sale: Awaited<ReturnType<typeof make>>) {
  return returns.create({ saleId: sale.id, saleItemId: sale.items[0].id, returnDate: day, quantity: 1 });
}
async function discounted(paidNow = 30000) {
  return make({ paidNow, discountAmount: 10000,
    items: [{ inventoryId: "ps-rep-quantity", productType: "accessory", name: "Discounted units", quantity: 2, priceDinar: 50000, priceUSD: 0 }] });
}
function noUsd(report: DailyMoneyReport) {
  for (const totals of [report.totals.cash, report.totals.nonCash, report.totals.outsideTill, report.totals.all]) {
    expect(totals).toMatchObject({ inUSD: 0, outUSD: 0, netUSD: 0 });
  }
  expect(report.deferredTotals.USD).toBe(0);
  expect([...report.movements, ...report.adjustments, ...report.deferred].every(row => row.amountUSD === 0)).toBe(true);
  expect(report.cashReconciliation).toMatchObject({ openingUSD: 0, inUSD: 0, outUSD: 0, expectedUSD: 0 });
}
function noMoneyWarnings(report: DailyMoneyReport) {
  expect(report.checks.filter(check => check.severity === "warning")).toEqual([]);
  expect(report.truncated).toBe(false);
}
function balance(result: FinancialStatement, expected: number) {
  expect(result.currency).toBe("IQD");
  expect(result.direction).toBe("receivable");
  expect(result.warnings).toEqual([]);
  expect(result.openingBalance).toBe(0);
  expect(result.closingBalance).toBe(expected);
  expect(result.currentBalance).toBe(expected);
  expect(result.rows.reduce((sum, row) => sum + row.increase - row.decrease, result.openingBalance)).toBe(expected);
}
async function snapshot() {
  const out: Record<string, any[]> = {};
  for (const table of storeTables) out[table] = await q(`SELECT * FROM ${table} WHERE store_id IN (?,?) ORDER BY ${table === "journal_sequences" ? "store_id" : "id"}`, [A, B]);
  for (const table of ["debt_transactions", "debt_payments"]) out[table] = await q(`SELECT * FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?)) ORDER BY id`, [A, B]);
  return out;
}

// Imports and connections happen inside this guarded suite, never when skipped.
describe.skipIf(!enabled)("partial-sale report proof on explicitly allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 12 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    day = (await import("../shared/businessDate")).businessDate();
    sales = (await import("./salesRouter")).salesRouter.createCaller(ctx());
    returns = (await import("./returnsRouter")).returnsRouter.createCaller(ctx());
    debts = (await import("./debtRouter")).debtRouter.createCaller(ctx());
    accounting = (await import("./accountingRouter")).accountingRouter.createCaller(ctx());
    await cleanup();
    console.log(`REPORT_PROOF_DATABASE=${target!.name} BUSINESS_DATE=${day}`);
  }, 30000);
  beforeEach(async () => {
    await cleanup();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Partial Reports A',?,?,1500),(?,'Partial Reports B',?,?,1500)",
      [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('ps-rep-till-a',?,?,?,'open'),('ps-rep-till-b',?,?,?,'open')",
      [A, `owner-${A}`, day, B, `owner-${B}`, day]);
    await stock("ps-rep-phone");
    await stock("ps-rep-quantity", A, 10, "accessory");
    await stock("ps-rep-foreign", B);
  });
  afterAll(async () => {
    if (holder.pool) {
      try {
        console.log(`REPORT_PROOF_CLEANUP=${JSON.stringify(await cleanup())}`);
        console.log(`REPORT_PROOF_TRACKED=${JSON.stringify({ debts: seenDebtIds.size, sales: seenSaleIds.size, installments: seenInstallmentIds.size })}`);
      } finally { await holder.pool.end(); }
    }
  }, 30000);

  it("A: cash partial reports 30000 sales IN exactly once and 70000 deferred, never full invoice money", async () => {
    const sale = await make();
    const report = await money();
    expect(report.totals.cash).toMatchObject({ inIQD: 30000, outIQD: 0, netIQD: 30000, count: 1 });
    expect(report.totals.all).toMatchObject({ inIQD: 30000, outIQD: 0, count: 1 });
    expect(report.totals.nonCash.count).toBe(0);
    expect(report.totals.outsideTill.count).toBe(0);
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ source: "till", type: "sale_down_payment", typeLabel: "دفعة مقدمة لفاتورة جزئية", category: "sales", direction: "in", channel: "cash", amountIQD: 30000 });
    expect(report.byCategory).toEqual([{ category: "sales", label: "المبيعات", direction: "in", amountIQD: 30000, amountUSD: 0, count: 1 }]);
    expect(report.deferred).toHaveLength(1);
    expect(report.deferred[0]).toMatchObject({ kind: "partial_sale", kindLabel: "متبقي بيع جزئي", amountIQD: 70000, amountUSD: 0 });
    expect(report.deferredTotals).toEqual({ IQD: 70000, USD: 0, count: 1 });
    expect(await q("SELECT entry_type,debit_amount_iqd FROM journal_entries WHERE store_id=? AND reference_id=? ORDER BY sequence_number", [A, sale.id]))
      .toEqual([{ entry_type: "sale_down_payment", debit_amount_iqd: 30000 }, { entry_type: "sale", debit_amount_iqd: 100000 }]);
    expect((await cashRows()).map(row => ({ type: row.transaction_type, amount: row.amount_iqd, refType: row.reference_type, refId: row.reference_id })))
      .toEqual([{ type: "sale_down_payment", amount: 30000, refType: "sale", refId: sale.id }]);
    noUsd(report); noMoneyWarnings(report);
  });

  it.each(["cash", "electronic"])("A/B: %s initial statement charges only financed 70000, no fictional upfront debt receipt", async method => {
    const sale = await make({ paymentMethod: method, ...(method === "electronic" ? { paymentReference: "REP-INITIAL-30000" } : {}) });
    const result = await statement(sale.linkedDebtId!);
    balance(result, 70000);
    expect(result.registeredTotal).toBe(70000);
    expect(result.registeredPaid).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ increase: 70000, decrease: 0, balance: 70000, reference: sale.invoiceNumber });
    expect(await q("SELECT amount,sale_id FROM debt_transactions WHERE debt_id=?", [sale.linkedDebtId]))
      .toEqual([{ amount: "70000.00", sale_id: sale.id }]);
    expect(await q("SELECT id FROM debt_payments WHERE debt_id=?", [sale.linkedDebtId])).toEqual([]);
  });

  it("B: electronic partial reports only 30000 non-cash and 70000 deferred with no till transaction", async () => {
    await make({ paymentMethod: "electronic", paymentReference: "REP-ELECTRONIC-30000" });
    const report = await money();
    expect(await cashRows()).toEqual([]);
    expect(report.totals.cash).toMatchObject({ inIQD: 0, outIQD: 0, count: 0 });
    expect(report.totals.nonCash).toMatchObject({ inIQD: 30000, outIQD: 0, netIQD: 30000, count: 1 });
    expect(report.totals.all).toMatchObject({ inIQD: 30000, outIQD: 0, count: 1 });
    expect(report.totals.outsideTill.count).toBe(0);
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ source: "journal", type: "sale_down_payment", typeLabel: "دفعة مقدمة لفاتورة جزئية", category: "sales", channel: "non_cash", method: "electronic", direction: "in", amountIQD: 30000, reference: expect.stringContaining("REP-ELECTRONIC-30000") });
    expect(report.byMethod).toEqual([{ method: "electronic", label: "دفع إلكتروني", channel: "non_cash", direction: "in", amountIQD: 30000, amountUSD: 0, count: 1 }]);
    expect(report.byCategory.find(row => row.category === "sales")).toMatchObject({ amountIQD: 30000, count: 1 });
    expect(report.deferred).toHaveLength(1);
    expect(report.deferred[0]).toMatchObject({ kind: "partial_sale", kindLabel: "متبقي بيع جزئي", amountIQD: 70000, amountUSD: 0 });
    noUsd(report); noMoneyWarnings(report);
  });

  it.each(["cash", "electronic"])("C: %s upfront plus later cash debt payment then void reports refund OUT once, no receipt/journal duplication", async method => {
    const sale = await make({ paymentMethod: method, ...(method === "electronic" ? { paymentReference: "REP-VOID-PAID" } : {}) });
    await debts.recordPayment({ debtId: sale.linkedDebtId!, amount: 70000, paymentDate: day, paymentMethod: "cash" });
    const beforeVoid = await money();
    expect(beforeVoid.totals.all).toMatchObject({ inIQD: 100000, outIQD: 0, count: 2 });
    expect(beforeVoid.byCategory.find(row => row.category === "sales")).toMatchObject({ amountIQD: 30000, count: 1 });
    balance(await statement(sale.linkedDebtId!), 0);
    await voidSale(sale);
    const report = await money();
    const expectedCash = (method === "cash" ? 30000 : 0) + 70000;
    expect(report.totals.cash).toMatchObject({ inIQD: expectedCash, outIQD: expectedCash, netIQD: 0 });
    // SAL-10: the electronic upfront is refunded on its own channel, so the non-cash receipt is reversed by a non-cash outflow.
    const nonCashRefund = method === "cash" ? 0 : 30000;
    expect(report.totals.nonCash).toMatchObject({ inIQD: method === "cash" ? 0 : 30000, outIQD: nonCashRefund });
    expect(report.totals.all).toMatchObject({ inIQD: 100000, outIQD: expectedCash + nonCashRefund, count: 3 + (nonCashRefund ? 1 : 0) });
    expect(report.totals.outsideTill.count).toBe(0);
    const outgoing = report.movements.filter(row => row.direction === "out" && row.source === "till");
    expect(outgoing).toHaveLength(1);
    expect(outgoing[0]).toMatchObject({ source: "till", type: "sale_void", category: "refunds", channel: "cash", amountIQD: expectedCash });
    const nonCashOut = report.movements.filter(row => row.direction === "out" && row.channel === "non_cash");
    expect(nonCashOut).toHaveLength(nonCashRefund ? 1 : 0);
    if (nonCashRefund) expect(nonCashOut[0]).toMatchObject({ type: "sale_refund", category: "refunds", method: "electronic", amountIQD: nonCashRefund });
    expect(report.byCategory.find(row => row.category === "refunds" && row.direction === "out")).toMatchObject({ amountIQD: expectedCash + nonCashRefund, count: nonCashRefund ? 2 : 1 });
    expect(report.movements.filter(row => row.type === "debt_collection")).toHaveLength(1);
    expect((await cashRows()).filter(row => row.direction === "out")).toHaveLength(1);
    expect((await cashRows()).filter(row => row.direction === "out")[0].amount_iqd).toBe(expectedCash);
    noUsd(report); noMoneyWarnings(report);
  });

  it("C: paid cash remainder then void statement has +charge, -payment, -adjustment, +refund receipt and zero warning-free close", async () => {
    const sale = await make();
    const payment = await debts.recordPayment({ debtId: sale.linkedDebtId!, amount: 70000, paymentDate: day, paymentMethod: "cash" });
    const original = await q("SELECT * FROM debt_payments WHERE id=?", [payment.id]);
    await voidSale(sale);
    const result = await statement(sale.linkedDebtId!);
    balance(result, 0);
    expect(result).toMatchObject({ registeredTotal: 0, registeredPaid: 0, periodIncreases: 140000, periodDecreases: 140000 });
    expect(result.rows).toHaveLength(4);
    const tx = await q("SELECT id,type,amount FROM debt_transactions WHERE debt_id=?", [sale.linkedDebtId]);
    const charge = tx.find(row => row.type === "purchase")!;
    const adjustment = tx.find(row => row.type === "adjustment")!;
    const refund = (await q("SELECT id,amount FROM debt_payments WHERE debt_id=? AND amount<0", [sale.linkedDebtId]))[0];
    expect(charge.amount).toBe("70000.00"); expect(adjustment.amount).toBe("-70000.00"); expect(refund.amount).toBe("-70000.00");
    expect(result.rows.find(row => row.id === `debt-transaction-${charge.id}`)).toMatchObject({ increase: 70000, decrease: 0 });
    expect(result.rows.find(row => row.id === `debt-payment-${payment.id}`)).toMatchObject({ increase: 0, decrease: 70000, description: "تحصيل دفعة دين" });
    expect(result.rows.find(row => row.id === `debt-transaction-${adjustment.id}`)).toMatchObject({ increase: 0, decrease: 70000 });
    expect(result.rows.find(row => row.id === `debt-payment-${refund.id}`)).toMatchObject({ increase: 70000, decrease: 0, description: "رد دفعة زائدة", paymentMethod: "cash" });
    expect(await q("SELECT * FROM debt_payments WHERE id=?", [payment.id])).toEqual(original);
    expect(await q("SELECT total_amount,paid_amount,remaining_amount,currency FROM debts WHERE id=?", [sale.linkedDebtId]))
      .toEqual([{ total_amount: "0.00", paid_amount: "0.00", remaining_amount: "0.00", currency: "IQD" }]);
  });

  it.each([30000, 70000])("D: discounted partial quantity return with upfront %i reconciles net charge, remaining statement and actual cash refund", async paidNow => {
    const sale = await discounted(paidNow);
    const netTotal = 100000 - 10000;
    const originalDebt = netTotal - paidNow;
    const netLineReturn = netTotal / 2;
    const expectedRemaining = Math.max(0, originalDebt - netLineReturn);
    const expectedRefund = Math.max(0, netLineReturn - originalDebt);
    await returnOne(sale);
    expect(await q("SELECT refundAmountDinar,refundAmountUSD,quantity FROM `returns` WHERE saleId=?", [sale.id]))
      .toEqual([{ refundAmountDinar: netLineReturn, refundAmountUSD: 0, quantity: 1 }]);
    const result = await statement(sale.linkedDebtId!);
    balance(result, expectedRemaining);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map(row => row.increase - row.decrease).sort((a, b) => a - b))
      .toEqual([-Math.min(originalDebt, netLineReturn), originalDebt]);
    expect(result.registeredTotal).toBe(expectedRemaining);
    expect((await sales.getById(sale.id))!.remainingDinar).toBe(expectedRemaining);
    const report = await money();
    expect(report.totals.cash).toMatchObject({ inIQD: paidNow, outIQD: expectedRefund, netIQD: paidNow - expectedRefund });
    expect(report.totals.all.outIQD).toBe(expectedRefund);
    const outgoing = report.movements.filter(row => row.direction === "out");
    expect(outgoing).toHaveLength(expectedRefund > 0 ? 1 : 0);
    if (expectedRefund > 0) expect(outgoing[0]).toMatchObject({ type: "sale_return", category: "refunds", channel: "cash", amountIQD: expectedRefund });
    else expect(report.adjustments).toEqual([expect.objectContaining({ type: "sale_return", amountIQD: netLineReturn })]);
    expect((await cashRows()).filter(row => row.direction === "out").reduce((sum, row) => sum + row.amount_iqd, 0)).toBe(expectedRefund);
    noUsd(report); noMoneyWarnings(report);
  });

  it("D: discounted return after later paid remainder appends signed refund receipt and reports only net cash returned", async () => {
    const sale = await discounted();
    const netTotal = 100000 - 10000;
    const originalDebt = netTotal - 30000;
    const returned = netTotal / 2;
    await debts.recordPayment({ debtId: sale.linkedDebtId!, amount: originalDebt, paymentDate: day, paymentMethod: "cash" });
    await returnOne(sale);
    const result = await statement(sale.linkedDebtId!);
    balance(result, 0);
    expect(result).toMatchObject({ registeredTotal: originalDebt - returned, registeredPaid: originalDebt - returned });
    expect(result.rows).toHaveLength(4);
    expect(result.rows.find(row => row.description === "رد دفعة زائدة")).toMatchObject({ increase: returned, decrease: 0 });
    const report = await money();
    expect(report.totals.all).toMatchObject({ inIQD: netTotal, outIQD: returned, netIQD: netTotal - returned, count: 3 });
    expect(report.movements.filter(row => row.direction === "out")).toEqual([expect.objectContaining({ type: "sale_return", amountIQD: returned, channel: "cash" })]);
    noUsd(report); noMoneyWarnings(report);
  });

  it("D: two discounted returns then void never double-count the upfront refund in daily money or statement", async () => {
    const sale = await discounted();
    await returnOne(sale);
    balance(await statement(sale.linkedDebtId!), 15000);
    await returnOne(sale);
    balance(await statement(sale.linkedDebtId!), 0);
    const beforeVoid = await money();
    expect(beforeVoid.totals.all).toMatchObject({ inIQD: 30000, outIQD: 30000, netIQD: 0, count: 2 });
    await voidSale(sale);
    const report = await money();
    expect(report.movements).toEqual(beforeVoid.movements);
    expect(report.totals.all).toEqual(beforeVoid.totals.all);
    balance(await statement(sale.linkedDebtId!), 0);
    noUsd(report); noMoneyWarnings(report);
  });

  it("reports are read-only and both real callers isolate the other synthetic store", async () => {
    const sale = await make();
    const foreign = await make({ paymentMethod: "electronic", paymentReference: "REP-FOREIGN", items: [{ inventoryId: "ps-rep-foreign", productType: "phone", name: "Foreign", quantity: 1, priceDinar: 100000, priceUSD: 0 }] }, B);
    const before = await snapshot();
    const report = await money();
    expect(report.storeName).toBe("Partial Reports A");
    expect(report.totals.all).toMatchObject({ inIQD: 30000, count: 1 });
    expect(report.deferredTotals).toEqual({ IQD: 70000, USD: 0, count: 1 });
    balance(await statement(sale.linkedDebtId!), 70000);
    await expect(statement(foreign.linkedDebtId!)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const foreignReport = await money(B);
    expect(foreignReport.storeName).toBe("Partial Reports B");
    expect(foreignReport.totals.cash.count).toBe(0);
    expect(foreignReport.totals.nonCash).toMatchObject({ inIQD: 30000, count: 1 });
    expect(await snapshot()).toEqual(before);
    noUsd(report); noUsd(foreignReport); noMoneyWarnings(report); noMoneyWarnings(foreignReport);
  });
});
