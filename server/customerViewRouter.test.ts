import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
const state = vi.hoisted(() => ({ grants: new Set<string>(), queries: [] as { table: string; sql: string; params: unknown[]; limit?: number }[], rows: {} as Record<string, unknown[]>, enabled: true, workflow: true, balance: vi.fn() }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context().create();
  return { protectedProcedure: t.procedure, router: t.router };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: unknown, key: string) => state.grants.has(key),
  requirePermission: (key: string) => async ({ next }: { next: () => unknown }) => {
    if (!state.grants.has(key)) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "FORBIDDEN" }); }
    return next();
  },
}));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => state.enabled }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => state.workflow }));
vi.mock("./customerBalance", () => ({ readCustomerBalance: state.balance }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: { select: (fields: object) => {
    let query: any; let table: any; let cap: number | undefined;
    const chain: any = {
      from(value: any) { table = value; query = drizzle.mock().select(fields as any).from(value); return chain; },
      where(value: any) { query = query.where(value); return chain; },
      innerJoin(...args: any[]) { query = query.innerJoin(...args); return chain; },
      groupBy(...args: any[]) { query = query.groupBy(...args); return chain; },
      orderBy(...args: any[]) { query = query.orderBy(...args); return chain; },
      limit(value: number) { cap = value; query = query.limit(value); return chain; },
      offset(value: number) { query = query.offset(value); return chain; },
      then(resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) {
        try { const compiled = query.toSQL(); const name = getTableName(table); state.queries.push({ table: name, ...compiled, limit: cap }); return Promise.resolve(state.rows[name] || []).then(resolve, reject); }
        catch (error) { return Promise.reject(error).then(resolve, reject); }
      },
    }; return chain;
  } } };
});
const { customerViewRouter } = await import("./customerViewRouter");
const caller = () => customerViewRouter.createCaller({ user: { userId: "cashier", storeId: "store-a", role: "user" } } as any);
beforeEach(() => {
  state.grants = new Set(["salesAdd"]); state.queries.length = 0; state.enabled = true; state.workflow = true;
  state.rows = { stores: [{ id: "store-a" }], store_customers: [{ id: "profile-a", storeId: "store-a" }] };
  state.balance.mockReset().mockImplementation(async (_executor, _store, _id, canRead) => ({ remaining: canRead ? 125000 : null, version: "opaque" }));
});
describe("customer view scoped reads", () => {
  it("requires salesAdd before any profile or balance query", async () => {
    state.grants.clear(); await expect(caller().balance({ id: "profile-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries).toHaveLength(0); expect(state.balance).not.toHaveBeenCalled();
  });
  it("does not query undeployed profile columns when directory is off", async () => {
    state.enabled = false; await expect(caller().summary({ id: "profile-a" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(state.queries).toHaveLength(0);
  });
  it("rejects missing and foreign-store profiles before financial reads", async () => {
    state.rows.store_customers = [{ id: "profile-a", storeId: "store-b" }];
    await expect(caller().balance({ id: "profile-a" })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(state.balance).not.toHaveBeenCalled();
    expect(state.queries[1].params).toEqual(expect.arrayContaining(["store-a", "profile-a"]));
  });
  it("returns opaque balance version but not the amount without debtsView", async () => {
    expect(await caller().balance({ id: "profile-a" })).toEqual({ remaining: null, version: "opaque" });
    state.grants.add("debtsView"); expect((await caller().balance({ id: "profile-a" })).remaining).toBe(125000);
    expect(state.balance).toHaveBeenLastCalledWith(expect.anything(), "store-a", "profile-a", true);
  });
  it("restricted cashier receives null summaries and no hidden module queries", async () => {
    const result = await caller().summary({ id: "profile-a" });
    expect(result).toMatchObject({ invoices: null, debts: null, installments: null, loyalty: null, debtAccounts: null, contracts: null });
    expect(result.permissions.statement).toBe(false); expect(state.queries.map(query => query.table)).toEqual(["stores", "store_customers"]);
  });
  it("uses fixed query bounds, separate debt directions/currencies and actor-scoped loyalty", async () => {
    state.grants = new Set(["salesAdd", "salesView", "debtsView", "debtsManage", "installmentsView", "installmentsManage", "loyaltyView", "accountingView"]);
    state.rows.sales = [{ count: 2, lastSale: "2026-12-01" }];
    const result = await caller().summary({ id: "profile-a" }); expect(result.invoices).toBe(2); expect(result.permissions.statement).toBe(true);
    expect(state.queries).toHaveLength(9);
    for (const query of state.queries) {
      expect(query.params).toContain("store-a");
      if (!["stores"].includes(query.table)) expect(query.params).toContain("profile-a");
      if (query.table !== "sales") expect(query.limit).toBeLessThanOrEqual(21);
    }
    expect(state.queries.find(query => query.table === "loyalty_customers")?.params).toContain("cashier");
    expect(state.queries.find(query => query.table === "debts" && query.limit === 4)?.sql).toContain("group by");
  });
  it("rejects ambiguous sale/direct installment evidence instead of partial totals", async () => {
    state.grants.add("installmentsView"); state.rows.installments = [{ id: "conflicting-contract" }];
    await expect(caller().summary({ id: "profile-a" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.queries).toHaveLength(3); expect(state.queries[2].sql).toContain("customer_contract_links"); expect(state.queries[2].sql).toContain("COUNT(*)");
  });
  it("workflow-off installment reads never reference the additive ownership table", async () => {
    state.workflow = false; state.grants.add("installmentsView"); await expect(caller().summary({ id: "profile-a" })).rejects.toMatchObject({code:"PRECONDITION_FAILED"}); expect(state.queries).toHaveLength(0);
    expect(state.queries.filter(query => query.table === "installments").every(query => !query.sql.includes("customer_contract_links"))).toBe(true);
  });
  it("invoice permission is mandatory and rejects unbounded offsets", async () => {
    await expect(caller().invoices({ id: "profile-a", offset: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    state.grants.add("salesView"); await expect(caller().invoices({ id: "profile-a", offset: 10001 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("batches invoice devices without service queries for a restricted viewer", async () => {
    state.grants.add("salesView"); state.rows.sales = Array.from({ length: 21 }, (_, i) => ({ id: `sale-${i}`, number: `INV-${i}`, date: "2026-12-01", status: "posted" }));
    const result = await caller().invoices({ id: "profile-a", offset: 0 }); expect(result.invoices).toHaveLength(20); expect(result.hasMore).toBe(true);
    expect(result.warranties).toEqual([]); expect(result.repairs).toEqual([]); expect(state.queries.map(query => query.table)).toEqual(["stores", "store_customers", "sales", "sale_items", "exchanges"]);
    expect(state.queries[3].limit).toBe(201); expect(state.queries[3].params).not.toContain("sale-20");
  });
  it("service history uses warranty and same-store claim ownership, never phone or IMEI matching", async () => {
    state.grants.add("salesView"); state.grants.add("maintenanceView"); state.rows.sales = [{ id: "sale-actual-id", number: "INV-display-only", date: "2026-12-01", status: "posted" }];
    state.rows.warranties = [{ id: "warranty-actual-id", saleId: "sale-actual-id" }];
    const result = await caller().invoices({ id: "profile-a", offset: 0 }); expect(result.warranties[0].id).toBe("warranty-actual-id");
    const repair = state.queries.find(query => query.table === "warranty_claims")!;
    expect(repair.sql).toContain("inner join `external_maintenance`"); expect(repair.sql).toContain("NOT EXISTS"); expect(repair.sql).not.toContain("customer_phone"); expect(repair.sql).not.toContain("device_imei");
  });
});
