import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const state = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, reads: [] as any[], writes: [] as any[],
  sequence: vi.fn(),
}));
// Execute the real router, Zod, permissions, profile guard and Drizzle predicates;
// only the DB boundary and unrelated cash/number allocation are substituted.
vi.mock("./db", async () => {
  const schema = await vi.importActual<any>("../drizzle/schema");
  const dialect = new MySqlDialect();
  function matches(table: any, row: any, predicate: any) {
    const name = getTableName(table), { params } = dialect.sqlToQuery(predicate);
    if (name === "sales" || name === "warranties" || name === "warranty_claims" || name === "sale_items") {
      if (name === "sales" && params[0] === "A") return row.storeId === params[0] && row.id === params[1];
      return row.id === params[0] && (name === "sale_items"
        ? row.saleId === params[1] && row.storeId === params[2] : row.storeId === params[1]);
    }
    if (name === "store_customers") return row.storeId === params[0] && row.id === params[1];
    if (name === "user_permissions") return row.userId === params[0];
    if (name === "users") return row.storeId === params[0] && row.openId === params[1];
    throw new Error(`Unexpected synthetic read: ${name}`);
  }
  const executor: any = {
    select: (fields?: any) => {
      let table: any, predicate: any;
      const read = () => {
        state.reads.push({ table: getTableName(table), fields, query: dialect.sqlToQuery(predicate) });
        return (state.rows[getTableName(table)] || []).filter(row => matches(table, row, predicate)).map(row => {
          if (!fields) return { ...row };
          const columns = getTableColumns(table);
          return Object.fromEntries(Object.entries(fields).map(([alias, column]) => {
            const key = Object.keys(columns).find(key => columns[key] === column);
            return [alias, key ? row[key] : undefined];
          }));
        });
      };
      const chain: any = {
        from: (next: any) => { table = next; return chain; },
        where: (next: any) => { predicate = next; return chain; },
        limit: () => chain, orderBy: () => chain,
        for: (mode: string) => { state.reads.push({ lock: mode }); return chain; },
        then: (resolve: any, reject: any) => Promise.resolve().then(read).then(resolve, reject),
      };
      return chain;
    },
    insert: (table: any) => ({ values: async (value: any) => {
      const name = getTableName(table);
      state.writes.push({ table: name, value });
      (state.rows[name] ||= []).push({ ...value });
    } }),
    update: (table: any) => ({ set: (value: any) => ({ where: async (predicate: any) => {
      const name = getTableName(table);
      state.writes.push({ table: name, value });
      for (const row of state.rows[name] || []) if (matches(table, row, predicate)) Object.assign(row, value);
    } }) }),
  };
  const db = { ...executor, transaction: async (callback: any) => {
    const snapshot = structuredClone(state.rows);
    try { return await callback(executor); } catch (error) { state.rows = snapshot; throw error; }
  } };
  return { db, schema, queryCache: { get: async () => undefined, set: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./warrantySequence", () => ({ reserveWarrantyNumbers: state.sequence }));

import { warrantyRouter } from "./warrantyRouter";
import { clearPermissionsCache } from "./permissionMiddleware";
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", role: "store_admin" as const, storeId: "A", name: "Synthetic owner" } };
const input = { saleId: "sale-a", customerName: "أحمد مختبر", customerPhone: "07701234567", deviceName: "LabPhone", startDate: "2026-12-23", durationDays: 30 };
const caller = () => warrantyRouter.createCaller(context);
function warranty() { return state.rows.warranties?.[0]; }

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache();
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("PLATFORM_ACCOUNT_GUARDS_ENABLED", "0");
  state.rows = {
    sales: [{ id: "sale-a", storeId: "A", status: "posted", customerProfileId: "profile-a", customerName: input.customerName, customerPhone: input.customerPhone }],
    store_customers: [{ id: "profile-a", storeId: "A", name: "أحمد الاسم الحالي", phone: "07709999999" }],
    sale_items: [{ id: "line-a", saleId: "sale-a", storeId: "A" }],
  };
  state.reads = []; state.writes = [];
  state.sequence.mockResolvedValue(["WR-2026-0001"]);
});
afterEach(() => vi.unstubAllEnvs());

describe("B1: warranty issue must be consistent with the authoritative posted invoice", () => {
  it.each([
    { customerName: "باسم مختبر" },
    { customerPhone: "07709999999" },
    { customerPhone: "+9647701234567" },
  ])("rejects inconsistent supplied identity before allocating or inserting: %j", async (override) => {
    await expect(caller().create({ ...input, ...override })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.sequence).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it("stores the exact historical invoice name and phone, not the renamed profile or normalized request", async () => {
    await caller().create({ ...input, customerName: "  أحمد   مختبر  ", customerPhone: "٠٧٧٠ ١٢٣٤٥٦٧", saleItemId: "line-a" });
    expect(warranty()).toMatchObject({ customerName: input.customerName, customerPhone: input.customerPhone, saleId: "sale-a", saleItemId: "line-a" });
    expect(state.reads.filter(read => read.lock).map(read => read.lock)).toEqual(["update", "update"]);
  });
  it("fills omitted phone from the invoice, and does not invent a phone for a blank snapshot", async () => {
    await caller().create({ ...input, customerPhone: undefined });
    expect(warranty().customerPhone).toBe(input.customerPhone);
    state.rows.warranties = []; state.rows.sales[0].customerPhone = null;
    await expect(caller().create(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await caller().create({ ...input, customerPhone: undefined });
    expect(warranty().customerPhone).toBeNull();
  });
  it.each(["voided", "draft", "foreign", "missing"])("rejects %s invoice without a warranty write", async (status) => {
    if (status === "missing") state.rows.sales = [];
    else if (status === "foreign") state.rows.sales[0].storeId = "B";
    else state.rows.sales[0].status = status;
    await expect(caller().create(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]); expect(state.sequence).not.toHaveBeenCalled();
  });
  it.each(["other-sale", "other-store", "missing"])("rejects an optional line from %s", async (kind) => {
    if (kind === "missing") state.rows.sale_items = [];
    else if (kind === "other-sale") state.rows.sale_items[0].saleId = "other-sale";
    else state.rows.sale_items[0].storeId = "B";
    await expect(caller().create({ ...input, saleItemId: "line-a" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]);
  });
  it.each(["degraded", "workflow-off", "missing-profile", "foreign-profile", "invalid-profile"])("applies the approval profile eligibility guard at issue: %s", async (kind) => {
    if (kind === "degraded") vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    if (kind === "workflow-off") vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    if (kind === "missing-profile") state.rows.store_customers = [];
    if (kind === "foreign-profile") state.rows.store_customers[0].storeId = "B";
    if (kind === "invalid-profile") state.rows.store_customers[0].name = " ";
    await expect(caller().create(input)).rejects.toMatchObject({ code: ["degraded", "workflow-off"].includes(kind) ? "PRECONDITION_FAILED" : kind === "invalid-profile" ? "CONFLICT" : "NOT_FOUND" });
    expect(state.sequence).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
  });
  it("preserves explicit guest identity and never discovers or merges a matching profile", async () => {
    state.rows.sales[0].customerProfileId = null;
    await caller().create({ ...input, customerName: "ضيف مختلف", customerPhone: "07700000000" });
    expect(warranty()).toMatchObject({ customerName: "ضيف مختلف", customerPhone: "07700000000" });
    expect(state.reads.some(read => read.table === "store_customers")).toBe(false);
  });
  it("gate OFF reads no optional identity column/table and preserves legacy issuing", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await caller().create({ ...input, customerName: "هوية قديمة" });
    const saleRead = state.reads.find(read => read.table === "sales");
    expect(Object.keys(saleRead.fields)).toEqual(["id", "status"]);
    expect(state.reads.some(read => read.table === "store_customers")).toBe(false);
    expect(warranty().customerName).toBe("هوية قديمة");
  });
  it("an employee cannot issue without maintenanceQa; explicit permission permits the same guarded operation", async () => {
    const employee: any = { ...context, user: { ...context.user, role: "user", userId: "limited-a" } };
    state.rows.user_permissions = [{ userId: "limited-a", maintenanceView: true, maintenanceQa: false }];
    await expect(warrantyRouter.createCaller(employee).create(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.sequence).not.toHaveBeenCalled();
    state.rows.user_permissions[0].maintenanceQa = true; clearPermissionsCache();
    await warrantyRouter.createCaller(employee).create(input);
    expect(warranty()).toMatchObject({ customerName: input.customerName });
  });
  it("rejects invented/manual sale references and caller-controlled profile fields", async () => {
    await expect(caller().create({ ...input, saleId: "manual-123" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().create({ ...input, customerProfileId: "profile-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]);
  });
  it("correct historical issuance passes unchanged approval and writes its linked repair and immutable history", async () => {
    await caller().create(input);
    state.rows.warranty_claims = [{ id: "claim-a", storeId: "A", warrantyId: warranty().id, decision: "pending", status: "open", claimNumber: "CL-1", problemDescription: "عطل شاشة", maintenanceId: null }];
    const result = await caller().updateClaim({ id: "claim-a", decision: "approved" });
    expect(result.maintenanceId).toEqual(expect.any(String));
    expect(state.rows.external_maintenance[0]).toMatchObject({ customerProfileId: "profile-a", customerName: input.customerName, customerPhone: input.customerPhone, chargeAmount: 0 });
    expect(state.rows.maintenance_events[0]).toMatchObject({ eventType: "warranty_claim_approved", maintenanceId: result.maintenanceId, performedByUserId: "owner-a" });
    expect(state.rows.warranty_claims[0]).toMatchObject({ decision: "approved", status: "in_progress", maintenanceId: result.maintenanceId });
  });
  it.each([{ customerName: "ضمان قديم مخالف" }, { customerPhone: "07709999999" }])("does not relax approval for an already inconsistent historical warranty: %j", async (override) => {
    await caller().create(input); Object.assign(warranty(), override);
    state.rows.warranty_claims = [{ id: "claim-a", storeId: "A", warrantyId: warranty().id, decision: "pending", status: "open", maintenanceId: null }];
    await expect(caller().updateClaim({ id: "claim-a", decision: "approved" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.rows.external_maintenance).toBeUndefined(); expect(state.rows.maintenance_events).toBeUndefined();
  });
});
