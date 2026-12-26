import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { getTableColumns, getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  queries: [] as { table: string; sql: string; params: unknown[]; locked: boolean }[],
  writes: [] as { table: string; row: any }[],
  failTable: "", failAt: 1, failure: undefined as Error | undefined,
  counts: {} as Record<string, number>,
  lock: vi.fn(), period: vi.fn(), till: vi.fn(), sequence: vi.fn(), attribution: vi.fn(),
}));
const dialect = new MySqlDialect();
// Evaluate the real Drizzle predicates used by the access guard. Unsupported
// expressions fail the fixture instead of manufacturing an authorization result.
function evaluate(node: any, row: any): any {
  if (node?.table && typeof node.name === "string") {
    const property = Object.entries(getTableColumns(node.table)).find(([, column]) => column === node)?.[0];
    if (!property) throw new Error("Unknown synthetic column");
    return row[property];
  }
  if (node && Object.hasOwn(node, "value")) return node.value;
  if (Array.isArray(node)) return node.map(value => evaluate(value, row));
  if (node?.queryChunks) {
    const chunks = node.queryChunks;
    const text = chunks.filter((x: any) => Array.isArray(x?.value)).map((x: any) => x.value.join("")).join("");
    const args = chunks.filter((x: any) => !Array.isArray(x?.value)).map((x: any) => evaluate(x, row));
    if (text.includes(" in ")) return args[1].includes(args[0]);
    if (text.includes(" and ")) return args.every(Boolean);
    if (text.includes(" = ")) return args[0] === args[1];
    if (args.length === 1) return args[0];
    throw new Error(`Unsupported synthetic predicate: ${text}`);
  }
  return node;
}
function select(fields?: any): any {
  let table = "", predicate: any, limit = Infinity, offset = 0, locked = false;
  const q: any = {};
  q.from = (t: any) => { table = getTableName(t); return q; };
  q.where = (p: any) => { predicate = p; return q; };
  q.limit = (n: number) => { limit = n; return q; };
  q.offset = (n: number) => { offset = n; return q; };
  q.orderBy = () => q;
  q.for = () => { locked = true; return q; };
  q.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    h.queries.push({ table, ...(predicate ? dialect.sqlToQuery(predicate) : { sql: "", params: [] }), locked });
    h.counts[table] = (h.counts[table] || 0) + 1;
    if (table === h.failTable && h.counts[table] === h.failAt) throw h.failure;
    const rows = (h.rows[table] || []).filter(row => !predicate || evaluate(predicate, row)).slice(offset, offset + limit);
    return fields ? rows.map(row => Object.fromEntries(Object.entries(fields).map(([key, col]) => [key, evaluate(col, row)]))) : rows;
  }).then(resolve, reject);
  return q;
}
const executor = {
  select,
  insert: (t: any) => ({ values: async (row: any) => { h.writes.push({ table: getTableName(t), row }); } }),
};
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: (fields?: any) => select(fields), transaction: async (fn: any) => fn(executor) },
  queryCache: { get: async () => undefined, set: async () => {}, invalidate: async () => {} },
  CACHE_TTL: { SUBSCRIPTION: 1000 }, metricsCollector: {},
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.lock }));
vi.mock("./accountingPeriodGuard", async original => ({ ...await original<any>(), assertAccountingPeriodOpen: h.period }));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: h.till, reserveJournalSequence: h.sequence }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.attribution }));
const { partyVouchersRouter } = await import("./partyVouchers");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { businessDate } = await import("../shared/businessDate");
const ctx = { req: {} as any, res: {} as any, user: { userId: "operator", role: "user" as const, storeId: "store-a", name: "Synthetic operator" } };
const caller = () => partyVouchersRouter.createCaller(ctx);
const input = (partyKey: string) => ({ partyKey, idempotencyKey: "synthetic-request-0001", direction: "in" as const, currency: "IQD" as const, amount: "10", effectiveDate: businessDate(), description: "Synthetic voucher" });
function permissions() { return h.rows.user_permissions[0]; }
function link(role: "employee" | "delivery", partyId = "p-a", storeId = "store-a") {
  h.rows.xm_party_links.push({ id: `link-${role}-${partyId}`, partyId, storeId, role, sourceKey: `${role}:synthetic` });
}
async function deniedWrite(partyKey: string) {
  await expect(caller().create(input(partyKey))).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(caller().reverse({ partyKey, voucherId: "synthetic-voucher", idempotencyKey: "synthetic-reverse-001", effectiveDate: businessDate(), reason: "Synthetic reversal" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(h.writes).toEqual([]);
  expect(h.period).not.toHaveBeenCalled(); expect(h.till).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); h.writes = []; h.queries = []; h.counts = {};
  h.failTable = ""; h.failAt = 1; h.failure = undefined;
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("MILON_UNIFIED_PARTIES", "off");
  vi.stubEnv("PLATFORM_ACCOUNT_GUARDS_ENABLED", "0");
  h.rows = {
    stores: [{ id: "store-a", isActive: true }],
    user_permissions: [{ userId: "operator", accountingView: true, accountingManage: true,
      hrEmployeesView: true, hrPayrollView: true, hrAdvancesView: true, hrRewardsView: true,
      hrEmployeesManage: false, salesView: true, suppliersView: true, purchasesView: true }],
    hr_employees: [{ id: "e-a", storeId: "store-a", name: "Synthetic employee", isArchived: false }],
    store_customers: [{ id: "c-a", storeId: "store-a", name: "Synthetic customer" }],
    suppliers: [{ id: "s-a", storeId: "store-a", name: "Synthetic supplier" }],
    delivery_companies: [{ id: "d-a", storeId: "store-a", name: "Synthetic delivery", isActive: true }],
    xm_parties: [{ id: "p-a", storeId: "store-a", name: "Synthetic party", archived: false }],
    xm_party_links: [], xm_party_vouchers: [],
  };
  h.till.mockResolvedValue({ sessionId: "synthetic-till" }); h.sequence.mockResolvedValue(1);
  h.attribution.mockResolvedValue({ employeeId: null });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("B8 voucher capability uses the actual write guard", () => {
  it.each([false, true])("matches employee posting with employee management=%s while keeping reads", async manage => {
    permissions().hrEmployeesManage = manage;
    expect(await caller().permissions({ partyKey: "employee:e-a" })).toMatchObject({ canWrite: manage, timeZone: "Asia/Baghdad", today: businessDate() });
    expect(h.queries.every(q => !q.locked)).toBe(true);
    expect(h.lock).not.toHaveBeenCalled(); expect(h.writes).toEqual([]);
    expect(await caller().history({ partyKey: "employee:e-a" })).toMatchObject({ rows: [] });
    if (manage) {
      expect(await caller().create(input("employee:e-a"))).toMatchObject({ state: "committed" });
      expect(h.queries.filter(q => ["stores", "hr_employees"].includes(q.table)).some(q => q.locked)).toBe(true);
      expect(h.writes.map(w => w.table)).toEqual(["cash_register_transactions", "journal_entries", "xm_party_vouchers"]);
    } else await deniedWrite("employee:e-a");
  });
  it.each([false, true])("honors an employee-linked profile even with unified UI OFF; management=%s", async manage => {
    link("employee"); permissions().hrEmployeesManage = manage;
    expect(await caller().permissions({ partyKey: "party:p-a" })).toMatchObject({ canWrite: manage });
    expect(await caller().history({ partyKey: "party:p-a" })).toMatchObject({ rows: [] });
    if (manage) expect(await caller().create(input("party:p-a"))).toMatchObject({ state: "committed" });
    else await deniedWrite("party:p-a");
    const roleQueries = h.queries.filter(q => q.table === "xm_party_links");
    expect(roleQueries.length).toBeGreaterThan(0);
    expect(roleQueries.every(q => q.params.includes("store-a") && q.params.includes("p-a"))).toBe(true);
  });
  it.each(["customer:c-a", "supplier:s-a", "delivery:d-a", "party:p-a"])("does not add employee management to %s", async partyKey => {
    expect(await caller().permissions({ partyKey })).toMatchObject({ canWrite: true });
    expect(await caller().create(input(partyKey))).toMatchObject({ state: "committed" });
  });
  it("does not inherit another store's or another party's employee links", async () => {
    link("employee", "p-a", "store-b"); link("employee", "p-other");
    expect(await caller().permissions({ partyKey: "party:p-a" })).toMatchObject({ canWrite: true });
  });
  it("retains read restrictions for every linked role rather than returning a readable capability", async () => {
    link("employee"); link("delivery"); permissions().hrEmployeesManage = true; permissions().salesView = false;
    await expect(caller().permissions({ partyKey: "party:p-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().history({ partyKey: "party:p-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await deniedWrite("party:p-a");
  });
  it.each(["hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"])("does not relax employee read permission %s", async permission => {
    permissions()[permission] = false;
    for (const partyKey of ["employee:e-a", "party:p-a"]) {
      link("employee");
      await expect(caller().permissions({ partyKey })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller().history({ partyKey })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it.each([false, null, undefined, "true"])("requires an explicit grant, not employee management=%s", async value => {
    permissions().hrEmployeesManage = value;
    expect(await caller().permissions({ partyKey: "employee:e-a" })).toMatchObject({ canWrite: false });
    await deniedWrite("employee:e-a");
  });
  it("requires accounting management even for an ordinary customer without hiding history", async () => {
    permissions().accountingManage = false;
    expect(await caller().permissions({ partyKey: "customer:c-a" })).toMatchObject({ canWrite: false });
    expect(await caller().history({ partyKey: "customer:c-a" })).toMatchObject({ rows: [] });
    await deniedWrite("customer:c-a");
  });
  it("does not expose a capability when accounting view is denied", async () => {
    permissions().accountingView = false;
    await expect(caller().permissions({ partyKey: "customer:c-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toEqual([]);
  });
  it.each(["employee:e-a", "party:p-a", "delivery:d-a"])("advertises read-only for an inactive %s using the write predicate", async partyKey => {
    permissions().hrEmployeesManage = true;
    h.rows.hr_employees[0].isArchived = true; h.rows.xm_parties[0].archived = true; h.rows.delivery_companies[0].isActive = false;
    expect(await caller().permissions({ partyKey })).toMatchObject({ canWrite: false });
    expect(await caller().history({ partyKey })).toMatchObject({ rows: [] });
    await deniedWrite(partyKey);
  });
  it("preserves the degraded directory read-only write fence", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    expect(await caller().permissions({ partyKey: "customer:c-a" })).toMatchObject({ canWrite: false });
    expect(await caller().history({ partyKey: "customer:c-a" })).toMatchObject({ rows: [] });
    await deniedWrite("customer:c-a");
  });
  it.each(["foreign", "inactive-store", "workflow-off", "directory-off"])("retains store and workflow read restriction %s", async mode => {
    if (mode === "foreign") h.rows.store_customers[0].storeId = "store-b";
    if (mode === "inactive-store") h.rows.stores[0].isActive = false;
    if (mode === "workflow-off") vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    if (mode === "directory-off") vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(caller().permissions({ partyKey: "customer:c-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toEqual([]);
  });
  it.each([new Error("Synthetic DB failure"), new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Synthetic system error" }), new TRPCError({ code: "PRECONDITION_FAILED", message: "Synthetic release fence" })])("propagates write-probe failures rather than reporting permission denied: %s", async error => {
    permissions().hrEmployeesManage = true;
    h.failTable = "hr_employees"; h.failAt = 2; h.failure = error;
    await expect(caller().permissions({ partyKey: "employee:e-a" })).rejects.toMatchObject({ code: error instanceof TRPCError ? error.code : "INTERNAL_SERVER_ERROR" });
    expect(h.writes).toEqual([]); expect(h.lock).not.toHaveBeenCalled();
  });
  it("propagates a linked-role read failure during the write probe", async () => {
    link("employee"); permissions().hrEmployeesManage = true;
    h.failTable = "xm_party_links"; h.failAt = 2; h.failure = new Error("Synthetic link query failure");
    await expect(caller().permissions({ partyKey: "party:p-a" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(h.writes).toEqual([]);
  });
});
