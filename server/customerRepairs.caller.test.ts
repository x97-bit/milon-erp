import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";

const state = vi.hoisted(() => ({ grants: new Set<string>(), enabled: true, workflow: true,
  queries: [] as { table: string; sql: string; params: unknown[]; limit?: number }[], rows: {} as Record<string, any[]> }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context().create();
  return { protectedProcedure: t.procedure, router: t.router };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: unknown, permission: string) => state.grants.has(permission),
  requirePermission: (permission: string) => async ({ next }: { next: () => unknown }) => {
    if (!state.grants.has(permission)) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "FORBIDDEN" }); }
    return next();
  },
}));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => state.enabled }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => state.workflow }));
vi.mock("./customerBalance", () => ({ readCustomerBalance: vi.fn() }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: { select(fields: object) {
    let query: any, table: any, cap: number | undefined;
    const chain: any = {
      from(value: any) { table = value; query = drizzle.mock().select(fields as any).from(value); return chain; },
      where(value: any) { query = query.where(value); return chain; },
      orderBy(...values: any[]) { query = query.orderBy(...values); return chain; },
      groupBy(...values: any[]) { query = query.groupBy(...values); return chain; },
      limit(value: number) { cap = value; query = query.limit(value); return chain; },
      offset(value: number) { query = query.offset(value); return chain; },
      then(resolve: (rows: any[]) => unknown, reject: (error: unknown) => unknown) {
        try { const name = getTableName(table); state.queries.push({ table: name, ...query.toSQL(), limit: cap }); return Promise.resolve(state.rows[name] ?? []).then(resolve, reject); }
        catch (error) { return Promise.reject(error).then(resolve, reject); }
      },
    };
    return chain;
  } } };
});
const { customerViewRouter } = await import("./customerViewRouter");
const caller = (storeId = "store-a") => customerViewRouter.createCaller({ user: { userId: "cashier", storeId, role: "user" } } as any);
const repair = (id = "repair-a", extra = {}) => ({ id, storeId: "store-a", profileId: "profile-a", device: "Device A", date: "2026-12-01", status: "delivered", linkedDebtId: "debt-a", ...extra });
beforeEach(() => {
  state.grants = new Set(["salesAdd", "maintenanceView"]); state.enabled = true; state.workflow = true; state.queries.length = 0;
  state.rows = { stores: [{ id: "store-a" }], store_customers: [{ id: "profile-a", storeId: "store-a" }], external_maintenance: [repair()], debts: [{ id: "debt-a", storeId: "store-a", profileId: "profile-a", status: "paid" }] };
});
describe("explicit-owner customer repairs", () => {
  it.each(["salesAdd", "maintenanceView"])("requires %s before any read", async permission => {
    state.grants.delete(permission); await expect(caller().repairs({ id: "profile-a" })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(state.queries).toHaveLength(0);
  });
  it.each(["directory", "workflow"])("fails closed with %s disabled before additive-column reads", async gate => {
    if (gate === "directory") state.enabled = false; else state.workflow = false;
    await expect(caller().repairs({ id: "profile-a" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(state.queries).toHaveLength(0);
  });
  it.each(["default", ""])("rejects invalid active store %s", async store => {
    await expect(caller(store).repairs({ id: "profile-a" })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(state.queries).toHaveLength(0);
  });
  it("verifies the store and profile before repair reads", async () => {
    state.rows.store_customers = [{ id: "profile-a", storeId: "store-b" }];
    await expect(caller().repairs({ id: "profile-a" })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(state.queries.map(query => query.table)).toEqual(["stores", "store_customers"]);
  });
  it.each([-1, 1.5, 10001])("rejects an invalid offset %s", async offset => {
    await expect(caller().repairs({ id: "profile-a", offset })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(state.queries).toHaveLength(0);
  });
  it("bounds pages with stable ordering and explicit store/profile equality, never fuzzy identity", async () => {
    state.rows.external_maintenance = Array.from({ length: 21 }, (_, i) => repair(`repair-${i}`));
    const result = await caller().repairs({ id: "profile-a", offset: 20 });
    expect(result.repairs).toHaveLength(20); expect(result.hasMore).toBe(true); expect(result.offset).toBe(20);
    const query = state.queries.find(query => query.table === "external_maintenance")!;
    expect(query.limit).toBe(21); expect(query.params).toEqual(["store-a", "profile-a", 21, 20]);
    expect(query.sql).toContain('`external_maintenance`.`store_id` = ?'); expect(query.sql).toContain('`external_maintenance`.`customer_profile_id` = ?');
    expect(query.sql).toContain('order by `external_maintenance`.`created_at` desc, `external_maintenance`.`id` desc');
    for (const forbidden of ["customer_name", "customer_phone", "device_imei", "parts_cost", "labor_cost", "charge_amount", "notes", "document", "remaining_amount"]) expect(query.sql).not.toContain(forbidden);
    expect(state.queries.map(query => query.table)).not.toContain("debts"); expect(result.repairs.every(row => row.debt === null)).toBe(true);
  });
  it("returns a whitelist even if a mocked adapter supplies sensitive columns", async () => {
    state.rows.external_maintenance = [repair("repair-a", { partsCost: 999, laborCost: 999, chargeAmount: 999, remaining: 999, deviceImei: "SECRET", notes: "SECRET", identityDocuments: "SECRET" })];
    const result = await caller().repairs({ id: "profile-a" });
    expect(result.repairs).toEqual([{ id: "repair-a", reference: "repair-a", device: "Device A", date: "2026-12-01", status: "delivered", debt: null }]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("drops null/foreign repair ownership even from a malformed adapter result", async () => {
    state.rows.external_maintenance = [repair(), repair("foreign-store", { storeId: "store-b" }), repair("foreign-profile", { profileId: "profile-b" }), repair("legacy", { profileId: null })];
    expect((await caller().repairs({ id: "profile-a" })).repairs.map(row => row.id)).toEqual(["repair-a"]);
  });
  it("reads references/status only from same-store, same-profile debts, with no account money", async () => {
    state.grants.add("debtsView");
    expect((await caller().repairs({ id: "profile-a" })).repairs[0].debt).toEqual({ id: "debt-a", reference: "debt-a", status: "paid" });
    const query = state.queries.find(query => query.table === "debts")!;
    expect(query.params).toEqual(["store-a", "profile-a", "receivable", "IQD", "debt-a", 20]); expect(query.sql).not.toContain("remaining_amount"); expect(query.sql).not.toContain("total_amount"); expect(query.sql).not.toContain("notes");
  });
  it.each([{ storeId: "store-b" }, { profileId: "profile-b" }, { profileId: null }])("hides unverified debt reference %o", async owner => {
    state.grants.add("debtsView"); state.rows.debts = [{ ...state.rows.debts[0], ...owner }];
    expect((await caller().repairs({ id: "profile-a" })).repairs[0].debt).toBeNull();
  });
  it("requires debt visibility for account filtering and scopes the filter through owner evidence", async () => {
    await expect(caller().repairs({ id: "profile-a", debtId: "debt-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries.map(query => query.table)).not.toContain("external_maintenance");
    state.queries.length = 0; state.grants.add("debtsView");
    const result = await caller().repairs({ id: "profile-a", debtId: "debt-a" }); expect(result.debtId).toBe("debt-a");
    const query = state.queries.find(query => query.table === "external_maintenance")!;
    expect(query.sql).toContain("EXISTS"); expect(query.sql).toContain('`debts`.`store_id` = ?'); expect(query.sql).toContain('`debts`.`customer_profile_id` = ?');
    expect(query.params).toEqual(["store-a", "profile-a", "debt-a", "debt-a", "store-a", "profile-a", 21]);
  });
  it("returns an empty page without debt lookups", async () => {
    state.grants.add("debtsView"); state.rows.external_maintenance = [];
    expect(await caller().repairs({ id: "profile-a" })).toMatchObject({ repairs: [], hasMore: false }); expect(state.queries.map(query => query.table)).not.toContain("debts");
  });
  it("advertises the repairs capability only to maintenance viewers without extra summary reads", async () => {
    expect((await caller().summary({ id: "profile-a" })).permissions.repairsView).toBe(true);
    expect(state.queries.map(query => query.table)).toEqual(["stores", "store_customers"]);
    state.grants.delete("maintenanceView"); expect((await caller().summary({ id: "profile-a" })).permissions.repairsView).toBe(false);
  });
});
