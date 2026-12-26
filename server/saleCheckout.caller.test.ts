import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";

const fixture = vi.hoisted(() => ({
  schema: null as any, db: null as any, rows: new Map<any, any[]>(), writes: [] as any[], locks: [] as string[],
  tails: new Map<string, Promise<void>>(), till: vi.fn(), journal: vi.fn(), audit: vi.fn(), period: vi.fn(), transaction: vi.fn(),
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  fixture.schema = schema;
  const db: any = { select: (...args: any[]) => fixture.db.select(...args), insert: (...args: any[]) => fixture.db.insert(...args), update: (...args: any[]) => fixture.db.update(...args), transaction: fixture.transaction };
  return { schema, db, queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./auth", () => ({ logAuditEvent: fixture.audit }));
vi.mock("./accountingPeriodGuard", async (original) => ({ ...await original<typeof import("./accountingPeriodGuard")>(), assertAccountingPeriodOpen: fixture.period }));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: fixture.till, addCashTransaction: vi.fn(), requireCashTransaction: vi.fn(async () => ({ id: "cash" })), addJournalEntry: fixture.journal }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: null })) }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: vi.fn() }));

const { salesRouter } = await import("./salesRouter");


const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
const { lockCustomerSaleIdentity, assertProfileSnapshotUnchanged, assertSaleDebtProfileLink } = await import("./customerSaleIdentity");
const { resolveReceivableDebtAccount, createReceivableDebtAccountWithIncrease } = await import("./debtAccountLedger");
const schema = fixture.schema;

/** Evaluate compiled Drizzle predicates against fixtures; never execute SQL. */
function predicate(table: any, where: any, row: any) {
  if (!where) return true;
  const query = drizzle.mock().select().from(table).where(where).toSQL();
  const sql = query.sql.split(" where ")[1] || "";
  const columns = (table as any)[Symbol.for("drizzle:Columns")];
  let p = 0;
  let result = true;
  const regex = /`([^`]+)` (\= \?|in \((?:\?,? ?)+\)|is null)/gi;
  for (const match of sql.matchAll(regex)) {
    const key = Object.keys(columns).find(key => columns[key].name === match[1]);
    if (!key) continue;
    if (match[2] === "= ?") result = (row[key] === query.params[p++]) && result;
    else if (match[2].toLowerCase() === "is null") result = (row[key] == null) && result;
    else { const size = (match[2].match(/\?/g) || []).length; result = query.params.slice(p, p + size).includes(row[key]) && result; p += size; }
  }
  return result;
}
function adapter(releases: (() => void)[] = []) {
  return {
    // Model only the sequence upsert; all subsequent reads/writes go through the adapter.
    async execute(statement: any) {
      const sql = new MySqlDialect().sqlToQuery(statement).sql;
      if (!sql.startsWith("INSERT INTO `settings`")) throw new Error("Unexpected raw statement");
      if (!fixture.rows.has(schema.settings)) fixture.rows.set(schema.settings, [{
        id: "system:sales:SN:sequence", storeId: "system", key: "sales_sn_sequence_lock", value: "0",
      }]);
    },
    select: (_fields?: any) => {
      let table: any, where: any;
      const query: any = {
        from(t: any) { table = t; return query; }, where(w: any) { where = w; return query; }, limit() { return query; }, orderBy() { return query; },
        async for(mode: string) {
          if (table === storeCustomers) {
            const profile = (fixture.rows.get(table) || []).find(row => predicate(table, where, row));
            if (profile) {
              const key = `${profile.storeId}:${profile.id}`;
              const previous = fixture.tails.get(key) || Promise.resolve();
              let release!: () => void;
              const tail = new Promise<void>(resolve => { release = resolve; });
              fixture.tails.set(key, previous.then(() => tail));
              await previous;
              releases.push(release);
              fixture.locks.push(`${key}:${mode}`);
            }
          }
          return read();
        },
        then(resolve: any, reject: any) { return Promise.resolve(read()).then(resolve, reject); },
      };
      function read() { return (fixture.rows.get(table) || []).filter(row => predicate(table, where, row)).map(row => ({ ...row })); }
      return query;
    },
    insert(table: any) { return { async values(values: any) { fixture.writes.push({ table, values }); const rows = fixture.rows.get(table) || []; rows.push({ ...values }); fixture.rows.set(table, rows); } }; },
    update(table: any) { return { set(values: any) { return { async where(where: any) { fixture.writes.push({ table, values }); let affectedRows=0; for (const row of fixture.rows.get(table) || []) if (predicate(table, where, row)) { Object.assign(row, values); affectedRows++; } return [{affectedRows}]; } }; } }; },
  };
}
const owner = (storeId = "store-a") => ({ req: {} as any, res: {} as any, user: { userId: "owner", storeId, role: "store_admin" as const, name: "Owner" } });
const input = (changes: any = {}) => ({ sellerName: "Seller", customerName: "", saleDate: "2026-12-11", saleType: "credit" as const, customerProfileId: "p-a", items: [{ inventoryId: "stock", productType: "accessory" as const, name: "charger", quantity: 1, priceDinar: 100, priceUSD: 0 }], ...changes });
const profile = (id: string, storeId = "store-a", phone: string | null = null) => ({ id, storeId, name: "Shared name", phone });
const account = (id: string, customerProfileId: string | null, extra: any = {}) => ({ id, storeId: "store-a", customerName: "Shared name", customerPhone: "077111", customerProfileId, direction: "receivable", currency: "IQD", status: "active", totalAmount: "50.00", paidAmount: "0.00", remainingAmount: "50.00", legacyOpeningTotalAmount: null, ...extra });

const { customerGuestSales } = await import("../drizzle/customerGuests");
beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.clearAllMocks(); fixture.rows.clear(); fixture.writes.length = 0; fixture.tails.clear(); fixture.db = adapter();
  fixture.transaction.mockImplementation(async (callback: any) => callback(adapter()));
  fixture.till.mockResolvedValue({ id: "till" }); fixture.period.mockResolvedValue(undefined); fixture.audit.mockResolvedValue(undefined);
  fixture.journal.mockImplementation(async (value: any) => { const rows = fixture.rows.get(schema.journalEntries) || []; rows.push(value); fixture.rows.set(schema.journalEntries, rows); return { id: "journal" }; });
  fixture.rows.set(storeCustomers, [profile("p-a")]);
  fixture.rows.set(schema.inventory, [{ id: "stock", storeId: "store-a", name: "charger", productType: "accessory", quantity: 100, reservedQuantity: 0, status: "in_stock", totalCostDinar: 50 }]);
});
afterEach(() => vi.unstubAllEnvs());
describe("Workflow sale caller, synthetic adapter only", () => {
  const requestId = "123e4567-e89b-42d3-a456-426614174000";
  const guest = () => input({ saleType: "cash", customerProfileId: undefined, customerName: "", guest: true, requestId });
  it("rejects unkeyed guest and saved-profile sales before the transaction while enabled", async () => {
    const caller = salesRouter.createCaller(owner());
    for (const payload of [{ ...guest(), requestId: undefined }, input({saleType: 'cash'})]) {
      await expect(caller.create(payload)).rejects.toMatchObject({code: 'BAD_REQUEST'});
    }
    expect(fixture.transaction).not.toHaveBeenCalled();
    expect(fixture.writes).toHaveLength(0);
  });
  it("keeps legacy cash sales when disabled but never silently posts a workflow guest", async () => {
    vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED', '0');
    const caller = salesRouter.createCaller(owner());
    await expect(caller.create(guest())).rejects.toMatchObject({code: 'BAD_REQUEST'});
    expect(fixture.transaction).not.toHaveBeenCalled();
    const cash = input({saleType: 'cash', customerName: 'Legacy', customerProfileId: undefined});
    const result = await caller.create(cash);
    expect(result.id).toBeTruthy();
    expect(fixture.rows.get(schema.sales)).toHaveLength(1);
    expect(fixture.rows.has(customerGuestSales)).toBe(false);
  });
  it("posts an atomic guest marker and replays without stock, journal, or receipt duplicates", async () => {
    const caller = salesRouter.createCaller(owner()); const first = await caller.create(guest());
    expect(fixture.rows.get(customerGuestSales)).toEqual([{ storeId: "store-a", saleId: first.id }]);
    // The display label is localized from the explicit marker, never stored as a fictional identity.
    expect(fixture.rows.get(schema.sales)?.[0]).toMatchObject({ customerName: "" });
    expect(fixture.rows.get(schema.sales)?.[0].customerProfileId).toBeUndefined();
    expect(fixture.rows.get(storeCustomers)).toEqual([profile("p-a")]);
    const writes = fixture.writes.length; const repeat = await caller.create(guest());
    expect(repeat.id).toBe(first.id); expect(fixture.writes).toHaveLength(writes); expect(fixture.journal).toHaveBeenCalledTimes(1);
  });
  it("rejects changed intent under the same receipt reference", async () => {
    const caller = salesRouter.createCaller(owner()); await caller.create(guest());
    await expect(caller.create({ ...guest(), customerName: "Another recipient" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.rows.get(schema.sales)).toHaveLength(1);
  });
  it.each(["credit", "installment"])("rejects guest %s before business writes", async saleType => {
    await expect(salesRouter.createCaller(owner()).create({ ...guest(), saleType, installmentMonths: saleType === "installment" ? 3 : undefined })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.writes).toHaveLength(0);
  });
  it("rejects an ambiguous guest-and-profile identity without invoice, stock or financial writes", async () => {
    await expect(salesRouter.createCaller(owner()).create({ ...guest(), customerProfileId: "p-a" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.writes).toHaveLength(0);
    expect(fixture.journal).not.toHaveBeenCalled();
    expect(fixture.rows.get(schema.inventory)?.[0]).toMatchObject({ quantity: 100, status: "in_stock" });
  });
  it("rejects a stale financed balance before posting anything", async () => {
    await expect(salesRouter.createCaller(owner()).create(input({ customerBalanceVersion: "stale", requestId }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toHaveLength(0);
  });
});
