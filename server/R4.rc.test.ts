import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  schema: null as any, rows: new Map<any, any[]>(), writes: [] as any[], locks: [] as any[],
  transaction: vi.fn(), till: vi.fn(), journal: vi.fn(), cash: vi.fn(), period: vi.fn(), audit: vi.fn(),
  failTable: null as any, tail: Promise.resolve(),
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  state.schema = schema;
  return { schema, db: { select: (...args: any[]) => adapter().select(...args), transaction: state.transaction },
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./auth", () => ({ logAuditEvent: state.audit }));
vi.mock("./accountingPeriodGuard", async original => ({
  ...await original<typeof import("./accountingPeriodGuard")>(), assertAccountingPeriodOpen: state.period,
}));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: state.till, addCashTransaction: state.cash,
  requireCashTransaction: state.cash, addJournalEntry: state.journal }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: null })) }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: vi.fn() }));
// Do not run standalone router/database initialization to test the POS receipt boundary.
vi.mock("./installmentsInlineRouter", () => ({ postInstallmentReceipt: vi.fn(async () => undefined) }));

const { salesRouter } = await import("./salesRouter");
const { createSaleSchema } = await import("./schemas");
const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
const schema = state.schema;

/** Compile real Drizzle predicates, then evaluate only supported SQL against synthetic rows. */
function matches(table: any, condition: any, row: any) {
  if (!condition) return true;
  const compiled = drizzle.mock().select().from(table).where(condition).toSQL();
  const text = compiled.sql.split(" where ")[1];
  const columns = table[Symbol.for("drizzle:Columns")];
  let offset = 0;
  const clauses = [...text.matchAll(/`([^`]+)` (= \?|in \((?:\?,? ?)+\)|is null)/gi)];
  if (!clauses.length) throw new Error(`Unsupported fixture predicate: ${text}`);
  return clauses.map(match => {
    const key = Object.keys(columns).find(key => columns[key].name === match[1]);
    if (!key) throw new Error(`Unknown fixture column: ${match[1]}`);
    if (match[2].toLowerCase() === "is null") return row[key] == null;
    const size = (match[2].match(/\?/g) || []).length;
    const values = compiled.params.slice(offset, offset + size); offset += size;
    return values.some(value => value === row[key] || (typeof row[key] === "boolean" && value === Number(row[key])));
  }).every(Boolean);
}
function adapter() {
  return {
    async execute(statement: any) {
      const text = new MySqlDialect().sqlToQuery(statement).sql;
      if (!text.startsWith("INSERT INTO `settings`")) throw new Error("Unexpected fixture SQL");
      if (!state.rows.has(schema.settings)) state.rows.set(schema.settings, [{
        id: "system:sales:SN:sequence", storeId: "system", key: "sales_sn_sequence_lock", value: "0",
      }]);
      return [{ affectedRows: 1 }, []];
    },
    select(..._fields: any[]) {
      let table: any, condition: any, count: number | undefined;
      const read = () => (state.rows.get(table) || []).filter(row => matches(table, condition, row))
        .slice(0, count).map(row => ({ ...row }));
      const query: any = {
        from(value: any) { table = value; return query; }, where(value: any) { condition = value; return query; },
        limit(value: number) { count = value; return query; }, orderBy() { return query; },
        async for(mode: string) { state.locks.push({ table, mode, writes: state.writes.length }); return read(); },
        then(resolve: any, reject: any) { return Promise.resolve().then(read).then(resolve, reject); },
      };
      return query;
    },
    insert(table: any) { return { async values(values: any) {
      if (table === state.failTable) throw new Error("synthetic financial insert failure");
      const batch = Array.isArray(values) ? values : [values];
      state.writes.push({ table, values });
      const rows = state.rows.get(table) || [];
      for (const value of batch) {
        if (value.id && rows.some(row => row.id === value.id)) throw new Error("synthetic duplicate primary key");
        rows.push({ ...value });
      }
      state.rows.set(table, rows);
      return [{ affectedRows: batch.length }, []];
    } }; },
    update(table: any) { return { set(values: any) { return { async where(condition: any) {
      state.writes.push({ table, values });
      let affectedRows = 0;
      for (const row of state.rows.get(table) || []) if (matches(table, condition, row)) {
        affectedRows++;
        for (const [key, value] of Object.entries(values)) {
          if (value && typeof value === "object" && "queryChunks" in value) {
            const compiled = new MySqlDialect().sqlToQuery(value as any);
            const literal = compiled.sql.match(/ \+ (\d+)$/);
            if (!literal && (!/ \+ \?$/.test(compiled.sql) || compiled.params.length !== 1)) throw new Error("Unsupported fixture update");
            row[key] = (row[key] || 0) + Number(literal ? literal[1] : compiled.params[0]);
          } else row[key] = value;
        }
      }
      return [{ affectedRows }, []];
    } }; } }; },
  };
}
const ctx = (storeId = "store-a", userId = "owner") => ({ req: {} as any, res: {} as any,
  user: { storeId, userId, role: "store_admin" as const, name: "Owner" } });
const requestId = "123e4567-e89b-42d3-a456-426614174000";
function input(changes: Record<string, any> = {}) {
  const directory = process.env.MILON_CUSTOMER_DIRECTORY_ENABLED === "1";
  const workflow = directory && process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === "1";
  return { sellerName: "Seller", customerName: "Customer", saleDate: "2026-12-18", saleType: "cash" as const,
    ...(directory ? { customerProfileId: "profile-a" } : {}), ...(workflow ? { requestId } : {}),
    items: [{ inventoryId: "stock-a", productType: "accessory" as const, name: "charger", quantity: 1, priceDinar: 100, priceUSD: 0 }],
    ...changes };
}
const rows = (table: any) => state.rows.get(table) || [];
const stock = (storeId = "store-a") => ({ id: storeId === "store-a" ? "stock-a" : "stock-b", storeId,
  name: "charger", productType: "accessory", status: "in_stock", quantity: 20, reservedQuantity: 0, totalCostDinar: 50 });
beforeEach(() => {
  vi.clearAllMocks(); state.rows.clear(); state.writes.length = 0; state.locks.length = 0; state.failTable = null; state.tail = Promise.resolve();
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
  state.rows.set(schema.inventory, [stock(), stock("store-b")]);
  state.rows.set(schema.stores, [{ id: "store-a" }, { id: "store-b" }]);
  state.rows.set(storeCustomers, [{ id: "profile-a", storeId: "store-a", name: "Customer", phone: null }, { id: "profile-b", storeId: "store-b", name: "Customer", phone: null }]);
  state.rows.set(schema.deliveryCompanies, [{ id: "carrier", storeId: "store-a", isActive: true, pendingBalanceDinar: 0, totalDeliveries: 0 }]);
  // Serialize transactions as the real global invoice row lock does; snapshot each acquired transaction.
  state.transaction.mockImplementation(async callback => {
    const previous = state.tail; let release!: () => void;
    state.tail = new Promise<void>(resolve => { release = resolve; }); await previous;
    const snapshot = new Map([...state.rows].map(([table, values]) => [table, structuredClone(values)]));
    try { return await callback(adapter()); }
    catch (error) { state.rows.clear(); for (const [table, values] of snapshot) state.rows.set(table, values); throw error; }
    finally { release(); }
  });
  state.till.mockResolvedValue({ id: "till" }); state.period.mockResolvedValue(undefined); state.audit.mockResolvedValue(undefined);
  state.cash.mockImplementation(async (value: any) => { const { executor, ...record } = value;
    await executor.insert(schema.cashRegisterTransactions).values(record); return { id: "cash" }; });
  state.journal.mockImplementation(async (value: any) => { const { executor, ...record } = value;
    await executor.insert(schema.journalEntries).values(record); return { id: "journal" }; });
});
afterEach(() => vi.unstubAllEnvs());

for (const directory of ["0", "1"]) for (const workflow of ["0", "1"]) {
  describe(`R4 directory=${directory}, workflow=${workflow}`, () => {
    beforeEach(() => { vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", directory); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", workflow); });
    it.each([
      { saleType: "delivery" }, { saleType: "delivery", deliveryCompanyId: "   " },
      { saleType: "installment" }, { saleType: "installment", installmentMonths: 1.5 },
      { saleType: "installment", installmentMonths: 0 }, { saleType: "installment", installmentMonths: -1 },
      { saleType: "installment", installmentMonths: Infinity }, { saleType: "installment", installmentMonths: 2147483648 },
    ])("rejects missing/invalid financial prerequisites %j without business writes", async changes => {
      await expect(salesRouter.createCaller(ctx()).create(input(changes))).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(state.writes).toEqual([]); expect(rows(schema.sales)).toEqual([]); expect(rows(schema.inventory)[0].quantity).toBe(20);
    });
    it.each(["missing", "inactive", "foreign"])("rejects %s delivery company before any business write", async kind => {
      if (kind === "missing") state.rows.set(schema.deliveryCompanies, []);
      else Object.assign(rows(schema.deliveryCompanies)[0], kind === "inactive" ? { isActive: false } : { storeId: "store-b" });
      await expect(salesRouter.createCaller(ctx()).create(input({ saleType: "delivery", deliveryCompanyId: "carrier" }))).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(state.writes).toEqual([]); expect(rows(schema.sales)).toEqual([]); expect(rows(schema.inventory)[0].quantity).toBe(20);
    });
    it("creates and links a locked same-store delivery obligation exactly once", async () => {
      const receipt = await salesRouter.createCaller(ctx()).create(input({ saleType: "delivery", deliveryCompanyId: "carrier", deliveryFee: 5 }));
      expect(rows(schema.sales)).toHaveLength(1); expect(rows(schema.sales)[0].linkedDeliveryId).toBe(rows(schema.deliveryTransactions)[0].id);
      expect(rows(schema.deliveryTransactions)).toEqual([expect.objectContaining({ saleId: receipt.id, storeId: "store-a", deliveryCompanyId: "carrier", amountDinar: 100, deliveryFee: 5 })]);
      expect(rows(schema.deliveryCompanies)[0]).toMatchObject({ pendingBalanceDinar: 100, totalDeliveries: 1 });
      expect(state.locks.find(lock => lock.table === schema.deliveryCompanies)).toMatchObject({ mode: "update", writes: 0 });
      expect(rows(schema.inventory)[0].quantity).toBe(19); expect(rows(schema.inventory)[1].quantity).toBe(20);
    });
    it("creates the required installment contract and links it to its source sale", async () => {
      const receipt = await salesRouter.createCaller(ctx()).create(input({ saleType: "installment", installmentMonths: 3 }));
      expect(rows(schema.installments)).toEqual([expect.objectContaining({ storeId: "store-a", numberOfMonths: 3, totalPrice: "100", remainingAmount: "100", monthlyPayment: "34", status: "active" })]);
      expect(rows(schema.sales)[0]).toMatchObject({ id: receipt.id, linkedInstallmentId: rows(schema.installments)[0].id });
      expect(rows(schema.inventory)[0].quantity).toBe(19);
    });
    it.each(["delivery", "installment", "cash"])("rolls back every record and inventory when %s finance posting fails, then safely retries", async saleType => {
      const payload = input({ saleType, requestId, ...(saleType === "delivery" ? { deliveryCompanyId: "carrier" } : saleType === "installment" ? { installmentMonths: 3 } : {}) });
      state.failTable = saleType === "delivery" ? schema.deliveryTransactions : saleType === "installment" ? schema.installments : schema.journalEntries;
      await expect(salesRouter.createCaller(ctx()).create(payload)).rejects.toThrow("synthetic financial insert failure");
      expect(rows(schema.sales)).toEqual([]); expect(rows(schema.saleItems)).toEqual([]); expect(rows(schema.inventoryMovements)).toEqual([]);
      expect(rows(schema.deliveryTransactions)).toEqual([]); expect(rows(schema.installments)).toEqual([]);
      expect(rows(schema.cashRegisterTransactions)).toEqual([]); expect(rows(schema.journalEntries)).toEqual([]);
      expect(rows(schema.inventory)[0].quantity).toBe(20); expect(rows(schema.deliveryCompanies)[0].pendingBalanceDinar).toBe(0);
      state.failTable = null;
      const result = await salesRouter.createCaller(ctx()).create(payload);
      expect(rows(schema.sales)).toHaveLength(1); expect(rows(schema.sales)[0].id).toBe(result.id); expect(rows(schema.inventory)[0].quantity).toBe(19);
    });
    it("replays concurrent same-key submissions once, rejects changed intent and a different actor", async () => {
      const caller = salesRouter.createCaller(ctx()); const payload = input({ requestId });
      const [first, duplicate] = await Promise.all([caller.create(payload), caller.create(payload)]);
      expect(duplicate.id).toBe(first.id); expect(rows(schema.sales)).toHaveLength(1); expect(rows(schema.saleItems)).toHaveLength(1);
      expect(rows(schema.inventoryMovements)).toHaveLength(1); expect(rows(schema.cashRegisterTransactions)).toHaveLength(1); expect(rows(schema.journalEntries)).toHaveLength(1);
      expect(rows(schema.inventory)[0].quantity).toBe(19);
      const writes = state.writes.length;
      await expect(caller.create({ ...payload, customerName: "Different" })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(salesRouter.createCaller(ctx("store-a", "other-owner")).create(payload)).rejects.toMatchObject({ code: "CONFLICT" });
      expect(state.writes).toHaveLength(writes);
    });
    it("treats UUID case variants as the same receipt, not a second financial operation", async () => {
      const payload = input({ requestId }); const caller = salesRouter.createCaller(ctx());
      const first = await caller.create(payload); const second = await caller.create({ ...payload, requestId: requestId.toUpperCase() });
      expect(second.id).toBe(first.id); expect(rows(schema.sales)).toHaveLength(1); expect(rows(schema.inventory)[0].quantity).toBe(19);
    });
    it("replays before changed stock, company status, closed till and closed accounting period", async () => {
      const payload = input({ requestId, saleType: "delivery", deliveryCompanyId: "carrier" });
      const caller = salesRouter.createCaller(ctx()); const first = await caller.create(payload);
      state.rows.set(schema.inventory, []); rows(schema.deliveryCompanies)[0].isActive = false;
      state.period.mockRejectedValue(new Error("period now closed")); state.till.mockRejectedValue(new Error("till now closed"));
      const writes = state.writes.length; state.period.mockClear(); state.till.mockClear();
      const duplicate = await caller.create(payload);
      expect(duplicate.id).toBe(first.id); expect(state.writes).toHaveLength(writes);
      expect(state.period).not.toHaveBeenCalled(); expect(state.till).not.toHaveBeenCalled(); expect(rows(schema.deliveryTransactions)).toHaveLength(1);
    });
  });
}

describe("R4 schema bounds and replay across operational rollback", () => {
  it.each([
    { deliveryFee: 1.5 }, { discountAmount: 0.5 }, { discountValue: -1 },
    { deliveryCompanyId: "x".repeat(65) }, { paymentReference: "x".repeat(101) }, { customerPhone: "x".repeat(21) },
  ])("rejects non-date fields that cannot be persisted accurately: %j", changes => {
    expect(createSaleSchema.safeParse(input(changes)).success).toBe(false);
  });
  it("rejects an overflowing invoice aggregate before inventory or finance writes", async () => {
    await expect(salesRouter.createCaller(ctx()).create(input({ items: [{ inventoryId: "stock-a", name: "charger", quantity: 2, priceDinar: 2000000000 }] }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]); expect(state.transaction).not.toHaveBeenCalled();
  });
  it("keeps request IDs isolated across stores", async () => {
    const first = await salesRouter.createCaller(ctx()).create(input({ requestId }));
    const second = await salesRouter.createCaller(ctx("store-b")).create(input({ requestId, items: [{ inventoryId: "stock-b", name: "charger", quantity: 1, priceDinar: 100 }] }));
    expect(second.id).not.toBe(first.id); expect(rows(schema.sales)).toHaveLength(2); expect(rows(schema.inventory).map(row => row.quantity)).toEqual([19, 19]);
  });
  it("replays a previously posted workflow guest after the workflow is disabled, but rejects a new guest", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
    const caller = salesRouter.createCaller(ctx()); const payload = input({ requestId, guest: true, customerProfileId: undefined });
    const first = await caller.create(payload); const writes = state.writes.length;
    vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    const duplicate = await caller.create(payload);
    expect(duplicate).toMatchObject({ id: first.id, guest: true }); expect(state.writes).toHaveLength(writes);
    await expect(caller.create({ ...payload, requestId: "223e4567-e89b-42d3-a456-426614174000" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toHaveLength(writes);
  });
});
