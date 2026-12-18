import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Real-SQL proof that a return belonging to a VOIDED invoice is not subtracted
 * twice from revenue, cost or profit (production incident: sale 775,000 / cost
 * 665,000 -> returned -> voided showed -110,000 daily profit and -775,000 net).
 * Runs ONLY against a local MySQL test database (REPORTS_TEST_DATABASE_URL,
 * 127.0.0.1/localhost, name containing "test"). Synthetic store ids; rows are
 * deleted before and after.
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
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  userHasPermission: async () => true,
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));

const A = "rvs-test-store-a";
const B = "rvs-test-store-b";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "مالك" } });
let day = "";
async function q<T = any>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await holder.pool.query(sqlText, params);
  return rows as T[];
}
async function cleanup() {
  for (const table of ["`returns`", "sale_items", "sales"]) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  }
}

describe.skipIf(!isLocal)("returns of voided invoices on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    const { businessDate } = await import("../shared/businessDate");
    day = businessDate();
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 4 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    await cleanup();
    // V: sold 775,000 (cost 665,000), fully returned, then voided  -> must net to zero everywhere.
    // P: a normal posted sale 500,000 (cost 400,000) with a real partial return of 100,000 (cost 80,000 for 1 of 5 units... see below).
    // F: foreign store voided sale with a return; must never leak.
    await q(`INSERT INTO sales (id, store_id, sellerName, customerName, saleDate, invoiceNumber, totalPriceDinar, totalPriceUSD, subtotalDinar, discountAmount, payment_method, sale_type, status) VALUES
      ('rvs-v', ?, 'علي', 'زبون ملغى', ?, 'RVS0001', 0, 0, 775000, 0, 'cash', 'cash', 'voided'),
      ('rvs-p', ?, 'علي', 'زبون فعلي', ?, 'RVS0002', 500000, 0, 500000, 0, 'cash', 'cash', 'posted'),
      ('rvs-f', ?, 'غريب', 'زبون غريب', ?, 'RVS0003', 0, 0, 111000, 0, 'cash', 'cash', 'voided')`, [A, day, A, day, B, day]);
    await q(`INSERT INTO sale_items (id, store_id, sale_id, inventory_id, product_type, name, model, quantity, returned_quantity, price_dinar, price_usd, purchase_cost_dinar, status) VALUES
      ('rvs-iv', ?, 'rvs-v', 'inv-v', 'phone', 'iPad', 'iPad 9', 1, 1, 775000, 0, 665000, 'voided'),
      ('rvs-ip', ?, 'rvs-p', 'inv-p', 'accessory', 'شاحن', 'شاحن 20W', 5, 1, 100000, 0, 80000, 'sold'),
      ('rvs-if', ?, 'rvs-f', 'inv-f', 'phone', 'Foreign', 'Foreign', 1, 1, 111000, 0, 100000, 'voided')`, [A, A, B]);
    await q(`INSERT INTO \`returns\` (id, store_id, saleId, saleItemId, returnDate, reason, refundAmountDinar, refundAmountUSD, quantity, status) VALUES
      ('rvs-rv', ?, 'rvs-v', 'rvs-iv', ?, 'إرجاع قبل الإلغاء', 775000, 0, 1, 'completed'),
      ('rvs-rp', ?, 'rvs-p', 'rvs-ip', ?, 'عيب', 100000, 0, 1, 'completed'),
      ('rvs-rf', ?, 'rvs-f', 'rvs-if', ?, 'غريب', 111000, 0, 1, 'completed')`, [A, day, A, day, B, day]);
  });
  afterAll(async () => {
    if (holder.pool) {
      await cleanup();
      await holder.pool.end();
    }
  });

  it("daily report: only the real return on the posted invoice is deducted (no -110,000 / -775,000 phantom)", async () => {
    const { accountingRouter } = await import("./accountingRouter");
    const r = await accountingRouter.createCaller(ctxFor(A)).reports.daily({ date: day });
    // revenue 500,000 - refund 100,000; cost 5*80,000 - returned 80,000 = 320,000; profit 80,000
    expect(r.revenue.returns).toBe(100000);
    expect(r.revenue.total).toBe(400000);
    expect(r.counts.returns).toBe(1);
    expect(r.costs.phonePurchase).toBe(320000);
    expect(r.profit.gross).toBe(80000);
  });

  it("period report, overview and profit-and-loss agree with the daily report", async () => {
    const { accountingRouter } = await import("./accountingRouter");
    const caller = accountingRouter.createCaller(ctxFor(A));
    const period = await caller.reports.period({ startDate: day, endDate: day });
    expect(period.revenue.returns).toBe(100000);
    expect(period.profit.gross).toBe(80000);
    const overview = await caller.overview({ period: "week" });
    expect(overview.returns).toMatchObject({ totalDinar: 100000, count: 1 });
    expect(overview.profit.gross).toBe(80000);
    const pnl = await caller.profitAndLoss({ dateFrom: day, dateTo: day });
    expect(pnl.revenue).toMatchObject({ returns: 100000, returnsCount: 1 });
    expect(pnl.grossProfit).toBe(80000);
  });

  it("profitStats no longer subtracts the refund of a voided invoice", async () => {
    const { salesRouter } = await import("./salesRouter");
    const stats: any = await salesRouter.createCaller(ctxFor(A)).profitStats();
    expect(stats.totalRefundsDinar).toBe(100000);
    // gross = 500,000 - 5*... posted lines only; refund counted once: net = gross - 100,000
    expect(stats.netProfitDinar).toBe(stats.grossProfitDinar - 100000);
    expect(stats.netProfitDinar).toBeGreaterThan(-775000);
  });

  it("reports hub: sales and returns summaries skip the voided invoice's return and never see other stores", async () => {
    const { reportsRouter } = await import("./reportsRouter");
    const caller = reportsRouter.createCaller(ctxFor(A));
    const sales = await caller.sales({ startDate: day, endDate: day });
    expect(sales.summary).toMatchObject({ returnsCount: 1, refundDinar: 100000 });
    const returns = await caller.returns({ startDate: day, endDate: day });
    expect(returns.returns.map((row) => row.id)).toEqual(["rvs-rp"]);
    expect(returns.summary).toMatchObject({ returnsCount: 1, refundDinar: 100000 });
    const other = await reportsRouter.createCaller(ctxFor(B)).returns({ startDate: day, endDate: day });
    expect(other.returns).toEqual([]);
  });

  it("a store whose only history is sold -> returned -> voided reports exactly zero profit", async () => {
    const { accountingRouter } = await import("./accountingRouter");
    const { salesRouter } = await import("./salesRouter");
    await q("DELETE FROM `returns` WHERE id = 'rvs-rp' AND store_id = ?", [A]);
    await q("DELETE FROM sale_items WHERE id = 'rvs-ip' AND store_id = ?", [A]);
    await q("DELETE FROM sales WHERE id = 'rvs-p' AND store_id = ?", [A]);
    const daily = await accountingRouter.createCaller(ctxFor(A)).reports.daily({ date: day });
    expect(daily.revenue.total).toBe(0);
    expect(daily.profit.gross).toBe(0);
    expect(daily.profit.net).toBe(0);
    const stats: any = await salesRouter.createCaller(ctxFor(A)).profitStats();
    expect(stats.totalRefundsDinar).toBe(0);
    expect(stats.netProfitDinar).toBe(0);
  });
});
