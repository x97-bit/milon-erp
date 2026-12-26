import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const state = vi.hoisted(() => ({
  queue: [] as any[][], queries: [] as any[], executed: [] as any[], order: [] as string[],
  select: vi.fn(), execute: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(), lock: vi.fn(),
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {
    select: state.select, execute: state.execute, insert: state.insert, update: state.update,
    transaction: async (fn: any) => fn({ select: state.select, execute: state.execute, insert: state.insert, update: state.update }),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: state.lock }));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn(async () => undefined) }));
vi.mock("./financePostingService", () => ({
  addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn(),
  assertSalesTillOpen: vi.fn(), describeSalesTill: vi.fn(), getLiveTillBalance: vi.fn(),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  userHasPermission: vi.fn(async () => true),
}));
const { salesRouter } = await import("./salesRouter");
const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { accountingRouter } = await import("./accountingRouter");
const { reportsRouter } = await import("./reportsRouter");
const { assertSaleHistoryWritable } = await import("./accountingHistoryGuard");
const schema = await import("../drizzle/schema");
const dialect = new MySqlDialect();
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
const sale = { id: "sale-a", storeId: "store-a", saleDate: "2026-09-10", status: "posted", saleType: "cash", customerName: "Synthetic customer" };
const closed = { id: "period-a", periodStart: "2026-09-01", periodEnd: "2026-09-30", status: "closed" };
function chain(): any {
  const c: any = {};
  for (const name of ["from", "innerJoin", "leftJoin", "orderBy", "groupBy", "limit", "offset"]) c[name] = () => c;
  c.where = (query: any) => { state.queries.push(query); return c; };
  c.for = () => c;
  c.then = (resolve: any, reject: any) => Promise.resolve(state.queue.shift() ?? []).then(resolve, reject);
  return c;
}
function noWrites() { expect(state.insert).not.toHaveBeenCalled(); expect(state.update).not.toHaveBeenCalled(); }
beforeEach(() => {
  vi.clearAllMocks(); state.queue.length = 0; state.queries.length = 0; state.executed.length = 0; state.order.length = 0;
  state.lock.mockImplementation(async () => { state.order.push("lock"); });
  state.select.mockImplementation(() => { state.order.push("read"); return chain(); });
  state.execute.mockImplementation(async (query: any) => { state.executed.push(dialect.sqlToQuery(query)); return [[], []]; });
  state.values.mockResolvedValue(undefined);
  state.insert.mockReturnValue({ values: state.values });
  state.set.mockReturnValue({ where: vi.fn(async () => undefined) });
  state.update.mockReturnValue({ set: state.set });
});

describe("R2 closed historical projections", () => {
  it("rejects a later void of a closed source invoice before inventory, journal or invoice writes", async () => {
    state.queue.push([], [sale], [closed]);
    await expect(salesRouter.createCaller(context).delete({ id: sale.id, reason: "documented correction" })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites(); expect(state.queue).toHaveLength(0);
  });
  it("also protects an intermediate closed reporting interval even when both event endpoints are open", async () => {
    state.queue.push([closed]);
    await expect(assertSaleHistoryWritable({ storeId: "store-a", saleDate: "2026-08-01", effectiveDate: "2026-10-01", executor: { select: state.select } })).rejects.toMatchObject({ code: "CONFLICT" });
    const query = dialect.sqlToQuery(state.queries[0]);
    expect(query.params).toEqual(["store-a", "closed", "2026-10-01", "2026-08-01"]);
    expect(state.order).toEqual(["lock", "read"]);
  });
  it("requires reopening before seller metadata can restate a closed seller report", async () => {
    state.queue.push([sale], [closed]);
    await expect(salesRouter.createCaller(context).update({ id: sale.id, sellerName: "Different seller" })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });
  it("takes the finance lock before a sale-item row lock and protects closed product labels", async () => {
    state.queue.push([sale], [closed]);
    await expect(salesRouter.createCaller(context).updateItem({ saleId: sale.id, itemId: "item-a", data: { model: "Different label" } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.order[0]).toBe("lock"); noWrites();
  });
  it("blocks an exchange of closed history even when the exchange date itself is open", async () => {
    state.queue.push([], [sale], [{ id: "item-a", status: "sold", quantity: 1 }], [closed]);
    await expect(exchangesRouter.createCaller(context).create({ saleId: sale.id, originalItemId: "item-a", newInventoryId: "replacement-a", exchangeDate: "2026-10-02", priceDifferenceDinar: 0 })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });
  it("blocks completion of a pending return that would change closed history", async () => {
    const record = { id: "return-a", saleId: sale.id, saleItemId: "item-a", returnDate: "2026-10-02", status: "pending" };
    state.queue.push([record], [{ id: sale.id }], [record], [record], [], [sale], [{ id: "item-a", status: "sold" }], [closed]);
    await expect(returnsRouter.createCaller(context).updateStatus({ id: record.id, status: "completed" })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });
  it("keeps documented reopening history when the same period is closed again", async () => {
    state.queue.push([{ ...closed, status: "open", closingNotes: "Original close\nReopened by owner-a: invoice correction", reopenReason: "invoice correction" }], [], [], []);
    await accountingRouter.createCaller(context).periods.close({ periodStart: "2026-09-01", periodEnd: "2026-09-30", closingNotes: "Reconciled again" });
    const update = state.set.mock.calls[0][0];
    expect(update.closingNotes).toContain("Original close");
    expect(update.closingNotes).toContain("invoice correction");
    expect(update.closingNotes).toContain("Reconciled again");
    expect(update.reopenReason).not.toBeNull();
  });
  it("requires ownership and a documented reason for reopening", async () => {
    const employee = { ...context, user: { ...context.user, role: "user" as const } };
    await expect(accountingRouter.createCaller(employee).periods.reopen({ id: "period-a", reason: "documented correction" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(accountingRouter.createCaller(context).periods.reopen({ id: "period-a", reason: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    noWrites();
  });
  it("historical product reports use dated return facts rather than lifetime counters", async () => {
    await accountingRouter.createCaller(context).reports.topItems({ startDate: "2026-09-01", endDate: "2026-09-30" });
    await salesRouter.createCaller(context).productTurnover({ dateFrom: "2026-09-01", dateTo: "2026-09-30" });
    expect(state.executed.length).toBeGreaterThan(0);
    for (const query of state.executed) {
      expect(query.sql).toContain("UNION ALL");
      expect(query.sql).toContain("r.returnDate");
      expect(query.sql).not.toContain("returned_quantity");
      expect(query.params).toContain("store-a");
      expect(query.params).toContain("2026-09-30");
    }
  });
  it("does not hide return-only products from the selected period", async () => {
    const responses = [[], [], [], [], [], [], [{ label: "Phone", quantity: 1, revenueDinar: 90000, returnedProfitDinar: 20000 }], []];
    state.execute.mockImplementation(async () => [responses.shift() ?? [], []]);
    const result = await reportsRouter.createCaller(context).sales({ startDate: "2026-10-01", endDate: "2026-10-31" });
    expect(result.topItems).toEqual([expect.objectContaining({ label: "Phone", quantity: -1, revenueDinar: -90000, profitDinar: -20000 })]);
  });
  it("allows correction only when no same-store closed interval overlaps, including reversed date order", async () => {
    state.queue.push([]);
    await expect(assertSaleHistoryWritable({ storeId: "store-b", saleDate: "2026-10-31", effectiveDate: "2026-09-01", executor: { select: state.select } })).resolves.toBeUndefined();
    const query = dialect.sqlToQuery(state.queries[0]);
    expect(query.params).toEqual(["store-b", "closed", "2026-10-31", "2026-09-01"]);
    expect(query.sql).toContain("<="); expect(query.sql).toContain(">=");
  });
  it("rejects invalid source dates before taking locks or reading closed periods", async () => {
    await expect(assertSaleHistoryWritable({ storeId: "store-a", saleDate: "2026-02-30", effectiveDate: "2026-10-01", executor: { select: state.select } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.select).not.toHaveBeenCalled(); expect(state.lock).not.toHaveBeenCalled();
  });
  it("preserves ordinary metadata edits after all affected periods have been reopened", async () => {
    state.queue.push([sale], []);
    await expect(salesRouter.createCaller(context).update({ id: sale.id, sellerName: "Authorized corrected seller" })).resolves.toEqual({ success: true });
    expect(state.set).toHaveBeenCalledWith(expect.objectContaining({ sellerName: "Authorized corrected seller" }));
    // Metadata edits may append their mandatory audit event, but no financial,
    // inventory or invoice record may be inserted as a side effect.
    expect(state.insert.mock.calls.map(([table]) => table)).toEqual([schema.auditLog]);
    expect(state.values).toHaveBeenCalledTimes(1);
    const audit = state.values.mock.calls[0][0];
    expect(audit).toMatchObject({ storeId: "store-a", userId: "owner-a", action: "sales.update", resource: "sales", resourceId: sale.id });
    expect(JSON.parse(audit.details)).toEqual({ source: "sales.update", before: { sellerName: null }, after: { sellerName: "Authorized corrected seller" }, reason: null, reasonProvided: false, actorRole: "store_admin" });
    expect(state.queue).toHaveLength(0);
  });
  it("does not claim success when the required metadata audit insert fails", async () => {
    state.queue.push([sale], []);
    state.values.mockRejectedValueOnce(new Error("Synthetic mandatory audit failure"));
    await expect(salesRouter.createCaller(context).update({ id: sale.id, sellerName: "Authorized corrected seller" })).rejects.toThrow("Synthetic mandatory audit failure");
    expect(state.insert.mock.calls.map(([table]) => table)).toEqual([schema.auditLog]);
    expect(state.values).toHaveBeenCalledTimes(1);
    expect(state.update.mock.calls.map(([table]) => table)).toEqual([schema.sales]);
    expect(state.queue).toHaveLength(0);
  });
  it("keeps an unchanged metadata save free of financial inserts and duplicate audit events", async () => {
    state.queue.push([sale], []);
    await expect(salesRouter.createCaller(context).update({ id: sale.id, customerName: sale.customerName })).resolves.toEqual({ success: true });
    expect(state.set).toHaveBeenCalledWith(expect.objectContaining({ customerName: sale.customerName }));
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.queue).toHaveLength(0);
  });
  it("reopening appends actor, timestamp and reason without erasing the earlier close", async () => {
    state.queue.push([{ ...closed, closingNotes: "First closing reconciliation" }]);
    await accountingRouter.createCaller(context).periods.reopen({ id: closed.id, reason: "approved invoice correction" });
    const update = state.set.mock.calls[0][0];
    expect(update.closingNotes).toContain("First closing reconciliation");
    expect(update.closingNotes).toContain("owner-a");
    expect(update.closingNotes).toContain("approved invoice correction");
    expect(update.closingNotes).toContain(update.reopenedAt.toISOString());
    expect(update.reopenedBy).toBe("owner-a");
  });
  it("a repeated completion does not post a return twice, even after its period closes", async () => {
    const record = { id: "return-a", saleId: sale.id, saleItemId: "item-a", returnDate: "2026-09-10", status: "completed" };
    state.queue.push([record], [{ id: sale.id }], [record], [record]);
    await expect(returnsRouter.createCaller(context).updateStatus({ id: record.id, status: "completed" })).resolves.toEqual({ success: true });
    noWrites(); expect(state.queue).toHaveLength(0);
  });
  it("supplier payments remain original events with each reversal negative on its effective date", async () => {
    await reportsRouter.createCaller(context).purchases({ startDate: "2026-09-01", endDate: "2026-09-30" });
    expect(state.executed.slice(0, 5)).toHaveLength(5);
    expect(state.executed).toHaveLength(7);
    for (const query of [state.executed[2], state.executed[3]]) {
      expect(query.sql).toContain("UNION ALL");
      expect(query.sql).toContain("fr.reversal_date >= ?");
      expect(query.sql).toContain("fr.reversal_date <= ?");
      expect(query.sql).toContain("pay.store_id = fr.store_id");
      expect(query.sql).toContain("-CASE WHEN pay.payment_currency = 'USD' THEN fr.amount_usd ELSE fr.amount_iqd END");
      expect(query.sql).not.toContain("NOT EXISTS");
      expect(query.params.filter((v: unknown) => v === "store-a").length).toBeGreaterThanOrEqual(2);
    }
    expect(state.executed[4].sql).toContain("fr.reversal_date <= ?");
    for (const query of state.executed.slice(5)) {
      expect(query.sql).toContain("supplier_purchase_financial_correction");
      expect(query.sql).toContain("p.store_id = a.store_id");
      expect(query.sql).toContain("'$.version') = 2");
      expect(query.sql).toContain("ce.effectiveDate >= ?");
      expect(query.sql).toContain("ce.effectiveDate <= ?");
      expect(query.params).toEqual(expect.arrayContaining(["store-a", "2026-09-01", "2026-09-30"]));
    }
  });
  it("historical product SQL retains net discount and exact refund, cost, and independent USD reversals", async () => {
    await salesRouter.createCaller(context).productTurnover({ dateFrom: "2026-09-01", dateTo: "2026-09-30", productType: "phone" });
    expect(state.executed).toHaveLength(3);
    for (const { sql, params } of state.executed) {
      expect(sql).toContain("s.discountAmount");
      expect(sql).toContain("-r.refundAmountDinar");
      expect(sql).toContain("-r.refundAmountUSD");
      expect(sql).toContain("-si.purchase_cost_dinar * r.quantity");
      expect(sql).toContain("si.sale_id = r.saleId");
      expect(params.filter((v: unknown) => v === "phone")).toHaveLength(2);
      expect(params.filter((v: unknown) => v === "2026-09-01")).toHaveLength(2);
      expect(params.filter((v: unknown) => v === "2026-09-30")).toHaveLength(2);
    }
  });
  it("daily and period preserve 320000 net invoice COGS after a partial return, without including voided invoices", async () => {
    const invoice = [{ invoiceId: "posted-invoice", invoiceRevenue: 500000, itemId: "posted-accessory", productType: "accessory", quantity: 5, priceDinar: 100000, purchaseCostDinar: 80000 }];
    const refund = [{ returnId: "posted-refund", itemId: "posted-accessory", productType: "accessory", quantity: 1, refundAmountDinar: 100000, purchaseCostDinar: 80000 }];
    state.queue.push(invoice, refund, [], [], [], [], []);
    const caller = accountingRouter.createCaller(context);
    const daily = await caller.reports.daily({ date: "2026-09-10" });
    expect(daily.revenue.total).toBe(400000);
    expect(daily.costs.phonePurchase).toBe(320000);
    expect(daily.costs.phones).toBe(0);
    expect(daily.itemBreakdown.categories.accessories.netCost).toBe(320000);
    expect(daily.profit.gross).toBe(80000);
    expect(dialect.sqlToQuery(state.queries[0]).params).toContain("posted");
    expect(dialect.sqlToQuery(state.queries[1]).sql).toContain("rps.status = 'posted'");
    state.queue.push(invoice, refund, [], [], [], [], [], [], []);
    const period = await caller.reports.period({ startDate: "2026-09-10", endDate: "2026-09-10" });
    expect(period.costs).toEqual(daily.costs);
    expect(period.profit).toEqual(daily.profit);
    expect(period.revenue).toEqual(daily.revenue);
    const { dailyProfitStatement } = await import("../client/src/components/reports/daily-money/DailyProfitSummary");
    const statement = dailyProfitStatement(daily);
    expect(statement.filter(line => line.key === "cogs-phones")).toEqual([]);
    expect(statement.find(line => line.key === "cogs-accessories")?.amount).toBe(320000);
    expect(statement.filter(line => line.key.startsWith("cogs-")).reduce((total, line) => total + line.amount, 0)).toBe(320000);
    expect(state.queue).toHaveLength(0);
  });
});
