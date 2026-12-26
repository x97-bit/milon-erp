import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

// No DB/client/credentials: the real Drizzle AST is compiled, and only read
// results are synthetic. Authentication and permission middleware remain real.
const state = vi.hoisted(() => ({ calls: [] as any[], select: vi.fn(), row: {} as Record<string, unknown>, permissions: true }));
vi.mock("./db", async () => ({
  db: { select: state.select }, schema: await import("../drizzle/schema"),
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn(), logAuditEvent: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), assertSalesTillOpen: vi.fn(), requireCashTransaction: vi.fn() }));
const { salesRouter } = await import("./salesRouter");
const dialect = new MySqlDialect();
const ctx = (storeId = "r6-store-a", user: any = { userId: "r6-owner", role: "admin", storeId, name: "Owner" }) => ({ req: {} as any, res: {} as any, user });
const caller = () => salesRouter.createCaller(ctx());
const compiled = (expression: any) => dialect.sqlToQuery(expression);
const expression = (key: string) => compiled(state.calls[0].fields[key]).sql;

beforeEach(() => {
  vi.clearAllMocks(); state.calls = []; state.permissions = true;
  // Mixed posted invoices: 100k settled cash + 50k non-cash, 200k unpaid
  // credit, 100k partial (30k upfront), 300k installments (20k upfront),
  // and 80k delivery. Later debt/monthly receipts are NOT upfront receipts.
  state.row = {
    count: "9", total: "830000", // legacy bug: full invoice values as cash
    cashCount: "3", cashTotal: "150000", electronicCount: "1", electronicTotal: "50000",
    creditCount: "1", creditTotal: "200000", installmentCount: "3", installmentTotal: "300000",
    deliveryCount: "1", deliveryTotal: "80000", partialCount: "1", partialTotal: "100000",
    revenueCount: "9", revenueTotal: "830000", debtsDue: "250000", debtsDueUSD: "12.34",
    installmentsDue: "260000", installmentsDueUSD: "0.21", deliveryDue: "60000",
  };
  state.select.mockImplementation((fields: any) => {
    const call: any = { fields }; state.calls.push(call);
    const chain: any = {
      from: (table: any) => { call.table = table; return chain; },
      where: (where: any) => { call.where = where; return chain; },
      then: (resolve: any, reject: any) => Promise.resolve(fields ? [state.row] : [{ salesView: state.permissions }]).then(resolve, reject),
    };
    return chain;
  });
});

describe("R6 paymentSummary: invoice value is not money received", () => {
  it("returns numeric legacy buckets but only genuine upfront money in method totals", async () => {
    const result = await caller().paymentSummary();
    expect(result.cash).toEqual({ count: 3, total: 150000 });
    expect(result.electronic).toEqual({ count: 1, total: 50000 });
    expect(result.credit).toEqual({ count: 1, total: 200000 });
    expect(result.installment).toEqual({ count: 3, total: 300000 });
    expect(result.partial).toEqual({ count: 1, total: 100000 });
    expect(result.delivery).toEqual({ count: 1, total: 80000 });
    expect(result.collections).toEqual({ total: 200000, basis: "original_upfront_receipts", currency: "IQD" });
    expect(result.revenue).toEqual({ count: 9, total: 830000, basis: "posted_invoice_value_before_returns", currency: "IQD" });
    // Account-level dues are independent: never allocate a shared debt's later
    // payments to an arbitrary invoice or subtract them from upfront receipts.
    expect(result.receivables).toEqual({ total: 570000, totalUSD: 12.55, basis: "current_store_accounts" });
  });

  it("uses a single store/status-scoped statement for a consistent read snapshot", async () => {
    await caller().paymentSummary();
    expect(state.calls).toHaveLength(1);
    const where = compiled(state.calls[0].where);
    expect(where.sql).toContain("`sales`.`store_id` = ?");
    expect(where.sql).toContain("`sales`.`status` = ?");
    expect(where.params).toEqual(["r6-store-a", "posted"]);
    for (const key of ["cashTotal", "electronicTotal"]) {
      const sql = expression(key);
      expect(sql).toMatch(/CASE WHEN `sales`\.`sale_type` = 'cash'/);
      expect(sql).toContain("WHEN `sales`.`sale_type` = 'partial'");
      expect(sql).toContain("WHEN `sales`.`sale_type` = 'installment'");
      expect(sql).toMatch(/ELSE 0 END/);
      expect(sql).not.toMatch(/ELSE `sales`\.`totalPriceDinar`/);
    }
  });

  it("requires same-store partial receipt evidence and never treats the sale journal as cash", async () => {
    await caller().paymentSummary();
    for (const key of ["cashTotal", "electronicTotal"]) {
      const sql = expression(key);
      expect(sql).toContain("j.store_id = `sales`.`store_id`");
      expect(sql).toContain("j.reference_id = `sales`.`id`");
      expect(sql).toContain("j.reference_type = 'sale'");
      expect(sql).toContain("j.entry_type = 'sale_down_payment'");
      expect(sql).toContain("j.debit_amount_iqd > 0");
      expect(sql).not.toContain("debt_payments");
    }
  });

  it("uses only actual month-zero installment receipts, not schedule downPayment or cumulative paidAmount", async () => {
    await caller().paymentSummary();
    for (const key of ["cashTotal", "electronicTotal"]) {
      const sql = expression(key);
      expect(sql).toContain("p.installment_id = i.id");
      expect(sql).toContain("i.id = `sales`.`linked_installment_id`");
      expect(sql).toContain("i.store_id = `sales`.`store_id`");
      expect(sql).toContain("i.currency = 'IQD'");
      expect(sql).toContain("p.month_number = 0");
      expect(sql).toContain("p.amount > 0");
      const installmentBranch = sql.split("WHEN `sales`.`sale_type` = 'installment' THEN")[1];
      expect(installmentBranch).toBeDefined();
      expect(installmentBranch).not.toMatch(/down_payment|paid_amount/);
      expect(sql).not.toMatch(/i\.(down_payment|paid_amount)|`installments`\.`(down_payment|paid_amount)`/);
    }
    expect(expression("cashTotal")).toContain("p.payment_method = 'cash'");
    for (const method of ["electronic", "card", "transfer", "zain_cash"]) {
      expect(expression("electronicTotal")).toContain(`'${method}'`);
    }
  });

  it("scopes receivables to tenant and currency, includes overdue and inactive-carrier dues, excludes payables", async () => {
    await caller().paymentSummary();
    for (const key of ["debtsDue", "debtsDueUSD", "installmentsDue", "installmentsDueUSD", "deliveryDue"]) {
      const query = compiled(state.calls[0].fields[key]);
      expect(query.sql).toContain("store_id = ?");
      expect(query.params).toContain("r6-store-a");
      expect(query.sql).toContain("GREATEST(0,");
    }
    expect(expression("debtsDue")).toContain("direction = 'receivable'");
    expect(expression("debtsDue")).toContain("status IN ('active', 'overdue')");
    expect(expression("debtsDue")).toContain("currency = 'IQD'");
    expect(expression("debtsDueUSD")).toContain("currency = 'USD'");
    expect(expression("installmentsDueUSD")).toContain("currency = 'USD'");
    expect(expression("deliveryDue")).not.toContain("is_active");
  });

  it("keeps empty/missing aggregates as numeric zeros and does not invent missing upfront evidence", async () => {
    state.row = {};
    const result = await caller().paymentSummary();
    for (const key of ["cash", "electronic", "credit", "installment", "partial", "delivery"] as const) {
      expect(result[key]).toEqual({ count: 0, total: 0 });
    }
    expect(result.collections.total).toBe(0); expect(result.revenue.total).toBe(0);
    expect(result.receivables).toMatchObject({ total: 0, totalUSD: 0 });
  });

  it("binds a different store to every account subquery", async () => {
    await salesRouter.createCaller(ctx("r6-store-b")).paymentSummary();
    expect(compiled(state.calls[0].where).params).toEqual(["r6-store-b", "posted"]);
    for (const key of ["debtsDue", "debtsDueUSD", "installmentsDue", "installmentsDueUSD", "deliveryDue"]) {
      expect(compiled(state.calls[0].fields[key]).params).toEqual(["r6-store-b"]);
    }
  });

  it("preserves unauthenticated and salesView permission boundaries", async () => {
    await expect(salesRouter.createCaller(ctx("r6-store-a", null)).paymentSummary()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.select).not.toHaveBeenCalled();
    state.permissions = false;
    await expect(salesRouter.createCaller(ctx("r6-store-a", { userId: "r6-denied", role: "user", storeId: "r6-store-a" })).paymentSummary()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.calls).toHaveLength(1); expect(state.calls[0].fields).toBeUndefined();
  });
});
