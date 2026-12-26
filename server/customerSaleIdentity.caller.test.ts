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
const { debtRouter } = await import("./debtRouter");
const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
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
    insert(table: any) { return { async values(values: any) { fixture.writes.push({ table, values }); const rows = fixture.rows.get(table) || []; rows.push({ ...values }); fixture.rows.set(table, rows); return [{ affectedRows: 1 }]; } }; },
    update(table: any) { return { set(values: any) { return { async where(where: any) {
      fixture.writes.push({ table, values });
      let affectedRows = 0;
      for (const row of fixture.rows.get(table) || []) if (predicate(table, where, row)) { Object.assign(row, values); affectedRows++; }
      return [{ affectedRows }];
    } }; } }; },
  };
}
const owner = (storeId = "store-a") => ({ req: {} as any, res: {} as any, user: { userId: "owner", storeId, role: "store_admin" as const, name: "Owner" } });
const input = (changes: any = {}) => ({ sellerName: "Seller", customerName: "", saleDate: "2026-12-11", saleType: "credit" as const, customerProfileId: "p-a", items: [{ inventoryId: "stock", productType: "accessory" as const, name: "charger", quantity: 1, priceDinar: 100, priceUSD: 0 }], ...changes });
const profile = (id: string, storeId = "store-a", phone: string | null = null) => ({ id, storeId, name: "Shared name", phone });
const account = (id: string, customerProfileId: string | null, extra: any = {}) => ({ id, storeId: "store-a", customerName: "Shared name", customerPhone: "077111", customerProfileId, direction: "receivable", currency: "IQD", status: "active", totalAmount: "50.00", paidAmount: "0.00", remainingAmount: "50.00", legacyOpeningTotalAmount: null, ...extra });

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.clearAllMocks(); fixture.rows.clear(); fixture.writes.length = 0; fixture.locks.length = 0; fixture.tails.clear();
  fixture.db = adapter();
  fixture.transaction.mockImplementation(async (callback: any) => {
    const releases: (() => void)[] = [];
    const snapshot = structuredClone([...fixture.rows.entries()].map(([table, rows]) => ({ name: Object.keys(schema).find(key => schema[key] === table), rows })));
    try { return await callback(adapter(releases)); }
    catch (error) { // sequential negative caller tests assert rollback; race tests only succeed
      for (const entry of snapshot) if (entry.name) fixture.rows.set(schema[entry.name], entry.rows);
      throw error;
    } finally { releases.forEach(release => release()); }
  });
  fixture.till.mockResolvedValue({ id: "till" }); fixture.period.mockResolvedValue(undefined); fixture.journal.mockResolvedValue({ id: "journal" }); fixture.audit.mockResolvedValue(undefined);
  fixture.rows.set(storeCustomers, [profile("p-a"), profile("p-b"), profile("p-foreign", "store-b")]);
  fixture.rows.set(schema.inventory, [{ id: "stock", storeId: "store-a", name: "charger", productType: "accessory", quantity: 100, reservedQuantity: 0, status: "in_stock", totalCostDinar: 50 }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("profile checkout real tRPC caller (in-memory DB, no SQL connection)", () => {
  it("creates distinct same-name profile sales/debts and reuses only the same profile account", async () => {
    const caller = salesRouter.createCaller(owner());
    await caller.create(input()); await caller.create(input({ customerProfileId: "p-b" })); await caller.create(input());
    const debts = fixture.rows.get(schema.debts)!;
    expect(debts).toHaveLength(2);
    expect(debts.find(row => row.customerProfileId === "p-a").totalAmount).toBe("200.00");
    expect(debts.find(row => row.customerProfileId === "p-b").totalAmount).toBe("100.00");
    expect(fixture.rows.get(schema.sales)?.map(row => row.customerName)).toEqual(["Shared name", "Shared name", "Shared name"]);
    expect(fixture.rows.get(schema.sales)?.map(row => row.customerProfileId)).toEqual(["p-a", "p-b", "p-a"]);
    expect(fixture.locks).toEqual(["store-a:p-a:update", "store-a:p-b:update", "store-a:p-a:update"]);
  });
  it("shared phone does not absorb another profile or historical phone-only account", async () => {
    fixture.rows.set(storeCustomers, [profile("p-a", "store-a", "077111"), profile("p-b", "store-a", "077111")]);
    fixture.rows.set(schema.debts, [account("legacy", null), account("other", "p-b")]);
    await salesRouter.createCaller(owner()).create(input());
    const debts = fixture.rows.get(schema.debts)!;
    expect(debts).toHaveLength(3); expect(debts[0].totalAmount).toBe("50.00"); expect(debts[1].totalAmount).toBe("50.00");
    expect(fixture.rows.get(schema.sales)?.[0].customerPhone).toBe("077111");
  });
  it.each(["p-foreign", "stale"])("rejects %s profile before any business writes", async customerProfileId => {
    await expect(salesRouter.createCaller(owner()).create(input({ customerProfileId }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.writes).toEqual([]);
  });
  it.each([{ customerName: "Wrong" }, { customerPhone: "999" }])("rejects mismatched profile snapshot %j without writes", async overrides => {
    await expect(salesRouter.createCaller(owner()).create(input(overrides))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
  it.each([account("selected", "p-b"), account("selected", null), account("selected", "p-a", { storeId: "store-b" }), account("selected", "p-a", { currency: "USD" }), account("selected", "p-a", { direction: "payable" }), account("selected", "p-a", { status: "cancelled" })])("rejects incompatible explicit account %j without writes", async debt => {
    fixture.rows.set(schema.debts, [debt]);
    await expect(salesRouter.createCaller(owner()).create(input({ existingDebtId: "selected" }))).rejects.toBeDefined();
    expect(fixture.writes).toEqual([]);
  });
  it("explicit compatible profile account ignores shared-phone/name ambiguity", async () => {
    fixture.rows.set(schema.debts, [account("chosen", "p-a"), account("second", "p-a")]);
    await salesRouter.createCaller(owner()).create(input({ existingDebtId: "chosen" }));
    expect(fixture.rows.get(schema.debts)?.map(row => row.totalAmount)).toEqual(["150.00", "50.00"]);
  });
  it("ambiguous eligible profile accounts require explicit selection", async () => {
    fixture.rows.set(schema.debts, [account("one", "p-a"), account("two", "p-a")]);
    await expect(salesRouter.createCaller(owner()).create(input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
  it.each(["credit", "partial"])("ON preserves old-client no-profile %s as legacy-owned debt", async saleType => {
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a")]);
    await salesRouter.createCaller(owner()).create(input({ customerProfileId: null, customerName: "Legacy", customerPhone: "077111", saleType, ...(saleType === "partial" ? { paidNow: 30 } : {}) }));
    expect(fixture.rows.get(schema.debts)?.[0].totalAmount).toBe("50.00");
    expect(fixture.rows.get(schema.debts)).toHaveLength(2);
    expect(fixture.rows.get(schema.debts)?.[1]).not.toHaveProperty("customerProfileId");
  });
  it("partial keeps financed remainder/upfront equations and profile provenance", async () => {
    await salesRouter.createCaller(owner()).create(input({ saleType: "partial", paidNow: 30 }));
    expect(fixture.rows.get(schema.debts)?.[0]).toMatchObject({ customerProfileId: "p-a", totalAmount: "70.00", remainingAmount: "70.00" });
    expect(fixture.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_down_payment", debitAmountIQD: 30 }));
  });
  it("OFF rejects supplied profile without lookup and preserves legacy credit checkout", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(salesRouter.createCaller(owner()).create(input())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.transaction).not.toHaveBeenCalled(); expect(fixture.locks).toEqual([]);
    await salesRouter.createCaller(owner()).create(input({ customerProfileId: null, customerName: "Legacy" }));
    expect(fixture.rows.get(schema.debts)?.[0]).not.toHaveProperty("customerProfileId");
  });
  it("ON anonymous cash keeps no profile and no debt", async () => {
    await salesRouter.createCaller(owner()).create(input({ saleType: "cash", customerProfileId: null }));
    expect(fixture.rows.get(schema.sales)?.[0]).not.toHaveProperty("customerProfileId"); expect(fixture.rows.get(schema.debts) || []).toEqual([]);
  });
  it("active loyalty no longer blocks an explicitly selected profile sale below one earning unit", async () => {
    fixture.rows.set(storeCustomers, [profile("p-a", "store-a", "077111")]); fixture.rows.set(schema.loyaltySettings, [{ storeId: "store-a", isActive: true }]);
    await expect(salesRouter.createCaller(owner()).create(input())).resolves.toMatchObject({ loyaltyPointsEarned: 0 });
    expect(fixture.rows.get(schema.sales)?.[0]).toMatchObject({ customerProfileId: "p-a", customerPhone: "077111" });
    expect(fixture.rows.get(schema.loyaltyCustomers) || []).toEqual([]);
  });
  it("inventory failure rolls back and does not create profile debt", async () => {
    fixture.rows.set(schema.inventory, []);
    await expect(salesRouter.createCaller(owner()).create(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.rows.get(schema.debts) || []).toEqual([]); expect(fixture.writes).toEqual([]);
  });
  it("same name and phone in a second store remains independently scoped", async () => {
    fixture.rows.set(storeCustomers, [profile("p-a", "store-a", "077111"), profile("p-foreign", "store-b", "077111")]);
    fixture.rows.set(schema.inventory, [...fixture.rows.get(schema.inventory)!, { id: "stock-b", storeId: "store-b", name: "charger", productType: "accessory", quantity: 10, reservedQuantity: 0, status: "in_stock", totalCostDinar: 50 }]);
    await salesRouter.createCaller(owner()).create(input());
    await salesRouter.createCaller(owner("store-b")).create(input({ customerProfileId: "p-foreign", items: [{ inventoryId: "stock-b", productType: "accessory", name: "charger", quantity: 1, priceDinar: 100, priceUSD: 0 }] }));
    expect(fixture.rows.get(schema.debts)?.map(row => [row.storeId, row.customerProfileId, row.totalAmount])).toEqual([["store-a", "p-a", "100.00"], ["store-b", "p-foreign", "100.00"]]);
  });
  it("normalized supplied phone/name are verified then authoritative values are persisted", async () => {
    fixture.rows.set(storeCustomers, [profile("p-a", "store-a", "077111")]);
    await salesRouter.createCaller(owner()).create(input({ customerName: "Shared   name", customerPhone: "٠٧٧-١١١" }));
    expect(fixture.rows.get(schema.sales)?.[0]).toMatchObject({ customerName: "Shared name", customerPhone: "077111" });
  });
  it("profile phone incompatible with existing 20-character invoice field fails before writes", async () => {
    fixture.rows.set(storeCustomers, [profile("p-a", "store-a", "123456789012345678901")]);
    await expect(salesRouter.createCaller(owner()).create(input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
  it("profile debt contact edit cannot relabel ownership", async () => {
    fixture.rows.set(schema.debts, [account("chosen", "p-a")]);
    await expect(debtRouter.createCaller(owner()).update({ id: "chosen", customerPhone: "Different" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
  it("explicit manual addition uses only matching profile account and preserves financial equations", async () => {
    fixture.rows.set(schema.debts, [account("chosen", "p-a")]);
    await expect(debtRouter.createCaller(owner()).addTransaction({ debtId: "chosen", customerProfileId: "p-a", amount: 10, transactionDate: "2026-12-11" })).resolves.toMatchObject({ newTotal: 60, newRemaining: 60 });
    expect(fixture.rows.get(schema.debts)?.[0].customerProfileId).toBe("p-a");
  });
  it("role permission is enforced by server middleware, not profile availability", async () => {
    fixture.rows.set(schema.userPermissions, [{ userId: "staff", salesAdd: false }]);
    const ctx = { ...owner(), user: { ...owner().user, userId: "staff", role: "user" as const } };
    await expect(salesRouter.createCaller(ctx).create(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.writes).toEqual([]);
  });
  it("sale update cannot attach historical ownership or relabel a profile snapshot", async () => {
    const sales = [
      { id: "sale", storeId: "store-a", status: "posted", saleDate: "2026-12-11", customerProfileId: "p-a", customerName: "Shared name", customerPhone: null },
      { id: "legacy-sale", storeId: "store-a", status: "posted", saleDate: "2026-12-11", customerProfileId: null, customerName: "Legacy", customerPhone: null },
    ];
    fixture.rows.set(schema.sales, structuredClone(sales));
    const caller = salesRouter.createCaller(owner());
    // Valid dates let the real history guard pass; require the identity-specific errors.
    await expect(caller.update({ id: "sale", customerName: "Other" })).rejects.toMatchObject({
      code: "CONFLICT", message: "لا يمكن تعديل هوية العميل في سجل مرتبط بملف محفوظ",
    });
    await expect(caller.update({ id: "sale", customerPhone: "077111" })).rejects.toMatchObject({
      code: "CONFLICT", message: "لا يمكن تعديل هوية العميل في سجل مرتبط بملف محفوظ",
    });
    await expect(caller.update({ id: "sale", customerProfileId: "p-b" })).rejects.toMatchObject({
      code: "CONFLICT", message: "لا يمكن تغيير ملف العميل المرتبط بسجل مالي معتمد",
    });
    await expect(caller.update({ id: "legacy-sale", customerProfileId: "p-a" })).rejects.toMatchObject({
      code: "CONFLICT", message: "لا يمكن تغيير ملف العميل المرتبط بسجل مالي معتمد",
    });
    expect(fixture.writes).toEqual([]);
    expect(fixture.rows.get(schema.sales)).toEqual(sales);
  });
  it("manual legacy account additions cannot post to a profile account without explicit confirmation", async () => {
    fixture.rows.set(schema.debts, [account("chosen", "p-a")]);
    await expect(debtRouter.createCaller(owner()).addTransaction({ debtId: "chosen", amount: 10, transactionDate: "2026-12-11" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
});

describe("legacy compatibility and safe degraded mode after the first profile posting", () => {
  it.each(["cash", "credit", "partial"])("degraded keeps no-profile %s operational and cannot absorb a same-phone profile debtor", async saleType => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a"), account("legacy-debt", null)]);
    await salesRouter.createCaller(owner()).create(input({ customerProfileId: undefined, customerName: "Shared name", customerPhone: "077111", saleType, ...(saleType === "partial" ? { paidNow: 30 } : {}) }));
    expect(fixture.rows.get(schema.debts)?.[0]).toMatchObject({ totalAmount: "50.00", customerProfileId: "p-a" });
    expect(fixture.rows.get(schema.debts)?.[1].totalAmount).toBe(saleType === "cash" ? "50.00" : saleType === "partial" ? "120.00" : "150.00");
    expect(fixture.rows.get(schema.sales)?.[0]).not.toHaveProperty("customerProfileId");
  });
  it.each(["cash", "credit", "partial"])("degraded rejects stale profile-bearing %s before starting business transaction", async saleType => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    await expect(salesRouter.createCaller(owner()).create(input({ saleType, ...(saleType === "partial" ? { paidNow: 30 } : {}) }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.transaction).not.toHaveBeenCalled(); expect(fixture.writes).toEqual([]);
  });
  it.each(["0", "1"])("legacy explicit ID cannot select profile debt in degraded=%s", async degraded => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", degraded);
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a")]);
    await expect(salesRouter.createCaller(owner()).create(input({ customerProfileId: undefined, customerName: "Shared name", customerPhone: "077111", existingDebtId: "profile-debt" }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.rows.get(schema.debts)?.[0].totalAmount).toBe("50.00");
    expect(fixture.rows.get(schema.sales) || []).toEqual([]);
  });
  it("normal old-client payment and metadata edit cannot target a profile debtor by account ID alone", async () => {
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a")]);
    const caller = debtRouter.createCaller(owner());
    await expect(caller.recordPayment({ debtId: "profile-debt", amount: 10, paymentDate: "2026-12-11", paymentMethod: "transfer" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.update({ id: "profile-debt", description: "old client edit" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
  });
  it("normal explicitly confirmed profile payment works and wrong confirmation cannot cross account", async () => {
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a")]);
    const caller = debtRouter.createCaller(owner());
    await expect(caller.recordPayment({ debtId: "profile-debt", customerProfileId: "p-b", amount: 10, paymentDate: "2026-12-11", paymentMethod: "transfer" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.writes).toEqual([]);
    await caller.recordPayment({ debtId: "profile-debt", customerProfileId: "p-a", amount: 10, paymentDate: "2026-12-11", paymentMethod: "transfer" });
    expect(fixture.rows.get(schema.debts)?.[0]).toMatchObject({ customerProfileId: "p-a", paidAmount: "10", remainingAmount: "40" });
  });
  it("degraded makes profile edit, addition, payment and sale mutation read-only", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    fixture.rows.set(schema.debts, [account("profile-debt", "p-a")]);
    fixture.rows.set(schema.sales, [{ id: "profile-sale", storeId: "store-a", status: "posted", customerProfileId: "p-a", customerName: "Shared name", saleDate: "2026-12-11" }]);
    const debts = debtRouter.createCaller(owner()); const sales = salesRouter.createCaller(owner());
    await expect(debts.update({ id: "profile-debt", customerProfileId: "p-a", description: "no" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(debts.addTransaction({ debtId: "profile-debt", customerProfileId: "p-a", amount: 10, transactionDate: "2026-12-11" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(debts.recordPayment({ debtId: "profile-debt", customerProfileId: "p-a", amount: 10, paymentDate: "2026-12-11", paymentMethod: "transfer" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(sales.update({ id: "profile-sale", warrantyDays: 30 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(sales.updateItem({ saleId: "profile-sale", itemId: "line", data: { color: "black" } })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.writes).toEqual([]);
    expect(await debts.getById("profile-debt")).toMatchObject({ id: "profile-debt", customerProfileId: "p-a", totalAmount: "50.00" });
  });
  it("degraded legacy debt add, metadata edit and transfer collection remain usable", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    fixture.rows.set(schema.debts, [account("legacy", null)]);
    const caller = debtRouter.createCaller(owner());
    await caller.addTransaction({ debtId: "legacy", amount: 10, transactionDate: "2026-12-11" });
    await caller.update({ id: "legacy", description: "still editable" });
    await caller.recordPayment({ debtId: "legacy", amount: 10, paymentDate: "2026-12-11", paymentMethod: "transfer" });
    expect(fixture.rows.get(schema.debts)?.[0]).toMatchObject({ customerProfileId: null, totalAmount: "60.00", paidAmount: "10", remainingAmount: "50", description: "still editable" });
  });
  it("degraded profile void, return and exchange fail at the source lock before stock/money changes", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    fixture.rows.set(schema.sales, [{ id: "profile-sale", storeId: "store-a", status: "posted", customerProfileId: "p-a", customerName: "Shared name", saleDate: "2026-12-11" }]);
    await expect(salesRouter.createCaller(owner()).delete({ id: "profile-sale", reason: "safe mode test" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(returnsRouter.createCaller(owner()).create({ saleId: "profile-sale", saleItemId: "line", returnDate: "2026-12-11", refundAmountDinar: 10 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(exchangesRouter.createCaller(owner()).create({ saleId: "profile-sale", originalItemId: "line", newInventoryId: "replacement", exchangeDate: "2026-12-11", priceDifferenceDinar: 10 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fixture.writes).toEqual([]);
  });
  it("degraded cannot operate on foreign account IDs and does not disclose profile ownership", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    fixture.rows.set(schema.debts, [account("foreign", "p-a", { storeId: "store-b" })]);
    const caller = debtRouter.createCaller(owner());
    await expect(caller.recordPayment({ debtId: "foreign", customerProfileId: "p-a", amount: 10, paymentDate: "2026-12-11" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await caller.getById("foreign")).toBeNull(); expect(fixture.writes).toEqual([]);
  });
});

describe("profile row serialization and pure financial provenance guards", () => {
  it("concurrent new-account discovery is serialized by the profile row until transaction completes", async () => {
    await Promise.all(Array.from({ length: 8 }, () => fixture.transaction(async (tx: any) => {
      const identity = await lockCustomerSaleIdentity(tx, "store-a", { customerProfileId: "p-a", customerName: "" });
      const existing = await resolveReceivableDebtAccount(tx, { storeId: "store-a", source: identity });
      if (!existing) await createReceivableDebtAccountWithIncrease(tx, { storeId: "store-a", userId: "owner", ...identity, description: "test", amountMinor: 10000n, transactionDate: "2026-12-11", transactionDescription: "test" });
    })));
    expect(fixture.rows.get(schema.debts)).toHaveLength(1); expect(fixture.locks).toHaveLength(8);
    // This demonstrates the helper ordering using simulated locks, not live MySQL behavior.
  });
  it("legacy phone automatic reuse cannot find profile-owned accounts", async () => {
    fixture.rows.set(schema.debts, [account("profile", "p-a"), account("legacy", null)]);
    expect(await resolveReceivableDebtAccount(adapter(), { storeId: "store-a", source: { customerName: "Shared name", customerPhone: "077111" } })).toMatchObject({ id: "legacy" });
    await expect(resolveReceivableDebtAccount(adapter(), { storeId: "store-a", existingDebtId: "profile", source: { customerName: "Shared name", customerPhone: "077111" } })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("legacy identity cannot be attached on edit and settlement cannot cross profile or legacy ownership", () => {
    expect(() => assertProfileSnapshotUnchanged({ customerName: "Legacy" }, { customerProfileId: "p-a" })).toThrow();
    expect(() => assertSaleDebtProfileLink({ customerProfileId: "p-a" }, { customerProfileId: "p-b" })).toThrow();
    expect(() => assertSaleDebtProfileLink({}, { customerProfileId: "p-a" })).toThrow();
    expect(() => assertSaleDebtProfileLink({ customerProfileId: "p-a" }, { customerProfileId: "p-a" })).not.toThrow();
  });
});
