import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const state = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  select: vi.fn(),
}));

// Use the real tRPC caller and real SQL expressions, but never load live auth,
// database, cache, cash-register or other service modules in this unit suite.
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => ({ next }: any) => next() }));
vi.mock("./db", async () => ({ db: { select: state.select }, schema: await import("../drizzle/schema") }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), getLiveTillBalance: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(), parseCanonicalBusinessDate: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./customerStatement", () => ({ buildCustomerStatement: vi.fn() }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: vi.fn() }));
vi.mock("./supplierStatement", () => ({ buildSupplierStatement: vi.fn() }));
vi.mock("./dailyMoneyReport", () => ({ loadDailyMoneyReport: vi.fn() }));
vi.mock("./accountingPeriodAuthorization", () => ({ assertAccountingPeriodOwner: vi.fn() }));
vi.mock("./accountingFragments", () => ({ returnOnPostedSale: vi.fn(), saleItemNotExchangedOut: vi.fn(), saleDiscountFactor: vi.fn(), discountFactorFor: vi.fn(), operatingCostsOutsideExpenses: vi.fn() }));

const { accountingRouter } = await import("./accountingRouter");
const dialect = new MySqlDialect();

function selectChain() {
  let table = "";
  let query: { sql: string; params: unknown[] };
  const chain: any = {
    from(value: any) { table = getTableName(value); return chain; },
    where(condition: any) { query = dialect.sqlToQuery(condition); state.queries.push(query); return chain; },
    orderBy() { return chain; },
    then(resolve: any, reject: any) {
      // Minimal in-memory evaluator for this report's predicates; it consumes
      // actual compiled SQL/parameters rather than returning prefiltered rows.
      const text = query.sql.replaceAll("`", "");
      const parameter = (column: string) => {
        const match = new RegExp(`\\.${column} = \\?`).exec(text);
        if (!match) return undefined;
        return query.params[(text.slice(0, match.index).match(/\?/g) || []).length];
      };
      const statuses = /\.status in \(([^)]+)\)/.exec(text);
      const start = statuses ? (text.slice(0, statuses.index).match(/\?/g) || []).length : 0;
      const allowed = statuses ? query.params.slice(start, start + (statuses[1].match(/\?/g) || []).length) : null;
      const rows = (state.rows[table] || []).filter(row =>
        row.storeId === parameter("store_id")
        && (parameter("direction") === undefined || row.direction === parameter("direction"))
        && (!allowed || allowed.includes(row.status))
        && (!text.includes("remaining_amount > 0") || Number(row.remainingAmount) > 0)
        && (!text.includes("pending_balance_dinar > 0") || Number(row.pendingBalanceDinar) > 0));
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

function caller(storeId = "store-a") {
  return accountingRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "owner", storeId, role: "store_admin", name: "Owner" } });
}
const debt = (id: string, status: string, remainingAmount: string, overrides = {}) => ({
  id, storeId: "store-a", customerName: id, status, direction: "receivable", currency: "IQD", totalAmount: remainingAmount,
  remainingAmount, dueDate: "2026-12-15", ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T21:00:00Z"));
  state.rows = {};
  state.queries.length = 0;
  state.select.mockImplementation(selectChain);
});
afterEach(() => vi.useRealTimers());

describe("accounting.receivables caller policy", () => {
  it("includes positive active/overdue debts and actual open installments, never payables or closed balances", async () => {
    state.rows.debts = [
      debt("active", "active", "0.10"), debt("overdue", "overdue", "0.20"),
      debt("paid", "paid", "99"), debt("zero", "active", "0"), debt("negative", "overdue", "-1"),
      debt("payable", "active", "99", { direction: "payable" }), debt("foreign", "overdue", "99", { storeId: "store-b" }),
      debt("undated", "overdue", "1.11", { dueDate: null, currency: "USD" }),
    ];
    state.rows.installments = ["active", "overdue", "completed", "cancelled"].map(status => ({
      ...debt(`plan-${status}`, status, "0.10", { currency: "USD" }), totalPrice: "1.00", nextPaymentDate: "2026-12-15", paidMonths: 1, numberOfMonths: 3,
    }));
    state.rows.installments.push({ ...state.rows.installments[0], id: "plan-zero", remainingAmount: "0" });
    const result = await caller().receivables();
    expect(result.debts.items.map(row => row.id)).toEqual(["active", "overdue", "undated"]);
    expect(result.installments.items.map(row => row.id)).toEqual(["plan-active", "plan-overdue"]);
    expect(result.grandTotal).toBe(0.3);
    expect(result.grandTotalUSD).toBe(1.31);
    expect(result.aging.overdue_1_30).toBe(0.3);
    expect(result.agingUSD).toMatchObject({ overdue_1_30: 0.2, undated: 1.11 });
    expect(result.debts.items[0].daysOverdue).toBe(1);
    expect(state.queries[0].params).toEqual(["store-a", "receivable", "active", "overdue"]);
    expect(state.queries[1].params).toEqual(["store-a", "active", "overdue"]);
    expect(state.queries[0].sql).toContain("`remaining_amount` > 0");
    expect(state.queries[1].sql).toContain("`remaining_amount` > 0");
  });

  it("scopes all three report queries to the authenticated tenant, including delivery", async () => {
    state.rows.debts = [debt("a", "active", "1"), debt("b", "overdue", "2", { storeId: "store-b" })];
    state.rows.delivery_companies = [
      { id: "delivery-a", name: "a", storeId: "store-a", pendingBalanceDinar: 5 },
      { id: "delivery-b", name: "b", storeId: "store-b", pendingBalanceDinar: 0.25 },
      { id: "delivery-b-zero", name: "b", storeId: "store-b", pendingBalanceDinar: 0 },
    ];
    const result = await caller("store-b").receivables();
    expect(result.debts.items.map(row => row.id)).toEqual(["b"]);
    expect(result.delivery.items.map(row => row.id)).toEqual(["delivery-b"]);
    expect(result.grandTotal).toBe(2.25);
    expect(state.queries).toHaveLength(3);
    for (const query of state.queries) expect(query.params[0]).toBe("store-b");
  });
});
