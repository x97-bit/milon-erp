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
describe("manual financial workflow ownership (synthetic fixtures, no DB)", () => {
  it("requires explicit profiles for manual receivables but not unrelated payables", async () => {
    const caller = debtRouter.createCaller(ctx);
    await expect(caller.create({ customerName: "Typed only", totalAmount: 100 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.writes).toHaveLength(0);
    await caller.create({ customerName: profile.name, customerProfileId: profile.id, totalAmount: 100 });
    expect(fixture.writes.find(w => w.table === schema.debts)?.values).toMatchObject({ customerProfileId: profile.id, customerName: profile.name, customerPhone: profile.phone, direction: "receivable" });
    await caller.create({ customerName: "Supplier", direction: "payable", totalAmount: 100 });
    expect(fixture.writes.filter(w => w.table === schema.debts).at(-1)?.values).not.toHaveProperty("customerProfileId");
    expect(fixture.writes.some(w => w.table === schema.sales)).toBe(false);
  });
  it.each(["foreign", "missing"])("rejects foreign/missing profiles before posting a standalone contract (%s)", async customerProfileId => {
    await expect(installmentsInlineRouter.createCaller(ctx).create({ ...contractInput, customerProfileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.writes).toHaveLength(0);
  });
  it("creates only an explicit same-store contract link and preserves the original down-payment receipt", async () => {
    const result = await installmentsInlineRouter.createCaller(ctx).create(contractInput);
    expect(fixture.writes.find(w => w.table === customerContractLinks)?.values).toEqual({ storeId: "store-a", installmentId: result.id, customerProfileId: profile.id });
    expect(fixture.writes.filter(w => w.table === schema.installmentPayments)).toHaveLength(1);
    expect(fixture.writes.find(w => w.table === schema.installmentPayments)?.values).toMatchObject({ installmentId: result.id, amount: "20", monthNumber: 0 });
    expect(fixture.cash).toHaveBeenCalledTimes(1); expect(fixture.journal).toHaveBeenCalledTimes(1);
    expect(fixture.writes.some(w => w.table === schema.sales)).toBe(false);
  });
  it("keeps old clients compatible when workflow is off and rejects direct profile writes", async () => {
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    await expect(installmentsInlineRouter.createCaller(ctx).create(contractInput)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await installmentsInlineRouter.createCaller(ctx).create({ ...contractInput, customerProfileId: undefined });
    expect(fixture.writes.some(w => w.table === customerContractLinks)).toBe(false);
  });
  it("reuses a verified debt after profile rename without changing historical snapshots", async () => {
    const debt = { id: "existing", storeId: "store-a", customerProfileId: profile.id, customerName: "Old name", customerPhone: "07711111111", direction: "receivable", currency: "IQD", status: "active", totalAmount: "100", paidAmount: "0", legacyOpeningTotalAmount: null };
    fixture.rows.set(schema.debts, [debt]);
    const selected = await lockSelectedReceivableDebtAccount(db, { storeId: "store-a", debtId: debt.id, source: { customerProfileId: profile.id, customerName: profile.name, customerPhone: profile.phone } });
    expect(selected.customerName).toBe("Old name"); expect(fixture.writes).toHaveLength(0);
    await expect(lockSelectedReceivableDebtAccount(db, { storeId: "store-a", debtId: debt.id, source: { customerProfileId: "another", customerName: "Old name" } })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("accepts future debt payments after rename but keeps receipt and account snapshot names", async () => {
    const debt = { id: "existing", storeId: "store-a", customerProfileId: profile.id, customerName: "Old name", customerPhone: "07711111111", direction: "receivable", currency: "IQD", status: "active", totalAmount: "100", paidAmount: "0", remainingAmount: "100" };
    fixture.rows.set(schema.debts, [debt]);
    await debtRouter.createCaller(ctx).recordPayment({ debtId: debt.id, customerProfileId: profile.id, amount: 20, paymentDate: "2026-12-02", paymentMethod: "transfer" });
    expect(fixture.journal).toHaveBeenCalledWith(expect.objectContaining({ relatedParty: "Old name", referenceType: "debt_payment", debitAmountIQD: 20 }));
    expect(fixture.writes.find(w => w.table === schema.debts)?.values).not.toHaveProperty("customerName");
    expect(fixture.writes.filter(w => w.table === schema.debtPayments)).toHaveLength(1);
  });

  it("carries verified identity into the first debt increase's degraded-mode guard", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    await expect(createReceivableDebtAccountWithIncrease(db, { storeId: "store-a", userId: "owner", customerProfileId: profile.id, customerName: profile.name, amountMinor: 10000n, transactionDate: "2026-12-01", description: "Synthetic", transactionDescription: "Synthetic" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.writes).toHaveLength(0);
  });
});
