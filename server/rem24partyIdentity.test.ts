import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
const fixture = vi.hoisted(() => ({ rows: new Map<any, any[]>(), writes: [] as any[], cash: vi.fn(), journal: vi.fn() }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const executor: any = {
    select: () => {
      let table: any, where: any;
      const chain: any = { from(t: any) { table = t; return chain; }, where(w: any) { where = w; return chain; }, limit() { return chain; }, orderBy() { return chain; }, for() { return Promise.resolve(read()); }, then(resolve: any, reject: any) { return Promise.resolve(read()).then(resolve, reject); } };
      function read() {
        if (!where) return fixture.rows.get(table) || [];
        const query = drizzle.mock().select().from(table).where(where).toSQL();
        const columns = table[Symbol.for("drizzle:Columns")];
        return (fixture.rows.get(table) || []).filter(row => {
          let index = 0;
          return [...query.sql.matchAll(/`([^`]+)` = \?/g)].every(match => {
            const key = Object.keys(columns).find(key => columns[key].name === match[1]);
            return row[key!] === query.params[index++];
          });
        }).map(row => ({ ...row }));
      }
      return chain;
    },
    insert: (table: any) => ({ values: async (values: any) => { fixture.writes.push({ table, values }); const rows = fixture.rows.get(table) || []; rows.push({ ...values }); fixture.rows.set(table, rows); } }),
    update: (table: any) => ({ set: (values: any) => ({ where: async () => { fixture.writes.push({ table, values }); } }) }),
  };
  executor.transaction = async (callback: any) => callback(executor);
  return { db: executor, schema, queryCache: { get: vi.fn(), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: fixture.cash, addJournalEntry: fixture.journal }));
vi.mock("./customerStatementDirectory", () => ({ readInstallmentCustomerProfile: vi.fn(async () => "profile-a") }));
const { debtRouter } = await import("./debtRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { db, schema } = await import("./db");
const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
const { customerContractLinks } = await import("../drizzle/customerContractLinks");
const { lockSelectedReceivableDebtAccount, createReceivableDebtAccountWithIncrease } = await import("./debtAccountLedger");
const ctx: any = { req: {}, res: {}, user: { userId: "owner", storeId: "store-a", role: "store_admin", name: "Owner" } };
const profile = { id: "profile-a", storeId: "store-a", name: "Renamed profile", phone: "07700000000" };
const contractInput = { customerName: profile.name, customerProfileId: profile.id, itemDescription: "Synthetic charger", currency: "IQD" as const, totalPrice: 100, downPayment: 20, numberOfMonths: 4, startDate: "2026-12-01" };
beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.clearAllMocks(); fixture.rows.clear(); fixture.writes.length = 0;
  fixture.rows.set(storeCustomers, [profile, { ...profile, id: "foreign", storeId: "store-b" }]);
  fixture.cash.mockResolvedValue({ id: "cash-receipt" }); fixture.journal.mockResolvedValue({ id: "journal-receipt" });
});
afterEach(() => vi.unstubAllEnvs());
describe("saved creditor profile identity", () => {
  it.each(["IQD", "USD"] as const)("accepts the exact saved customer identity on a payable (%s), without cash", async currency => {
    await debtRouter.createCaller(ctx).create({ customerName: profile.name, customerPhone: profile.phone, customerProfileId: profile.id, direction: "payable", currency, totalAmount: 100 });
    expect(fixture.writes.find(w => w.table === schema.debts)?.values).toMatchObject({ customerProfileId: profile.id, direction: "payable", currency, customerName: profile.name });
    expect(fixture.writes.filter(w => w.table === schema.debtTransactions)).toHaveLength(1);
    expect(fixture.cash).not.toHaveBeenCalled(); expect(fixture.journal).not.toHaveBeenCalled();
  });
  it.each(["foreign", "missing"])("refuses foreign/missing creditor profiles (%s)", async customerProfileId => {
    await expect(debtRouter.createCaller(ctx).create({ customerName: profile.name, customerProfileId, direction: "payable", totalAmount: 100 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.writes).toHaveLength(0);
  });
  it("does not infer creditor identity from identical names or phones", async () => {
    await debtRouter.createCaller(ctx).create({ customerName: profile.name, customerPhone: profile.phone, direction: "payable", totalAmount: 100 });
    expect(fixture.writes.find(w => w.table === schema.debts)?.values).not.toHaveProperty("customerProfileId");
  });
});
