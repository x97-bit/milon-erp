import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import type { TRPCContext } from "./trpc";

type Query = { table: string; sql: string; params: unknown[]; fields: string[]; limit?: number };
const state = vi.hoisted(() => ({
  enabled: true, writes: true, workflow: true,
  queries: [] as Query[],
  rows: {} as Record<string, Record<string, unknown>[]>,
  failTable: "",
}));

// Keep real permission decisions, input validation, router and service behavior.
// Only authentication/subscription infrastructure and SQL execution are synthetic.
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<TRPCContext>().create();
  const authenticated = t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx: { ...ctx, user: ctx.user } });
  });
  return { router: t.router, middleware: t.middleware, protectedProcedure: authenticated, liveSessionProcedure: authenticated };
});
vi.mock("./customerProfileGate", () => ({
  customerDirectoryEnabled: () => state.enabled,
  customerDirectoryWritesEnabled: () => state.enabled && state.writes,
}));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => state.workflow }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: { select: (fields?: Record<string, unknown>) => {
    let query: any;
    let table: any;
    let limit: number | undefined;
    const chain: any = {
      from(value: any) { table = value; query = drizzle.mock().select(fields as any).from(value); return chain; },
      where(value: any) { query = query.where(value); return chain; },
      orderBy(...values: any[]) { query = query.orderBy(...values); return chain; },
      limit(value: number) { limit = value; query = query.limit(value); return chain; },
      offset(value: number) { query = query.offset(value); return chain; },
      then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
        return Promise.resolve().then(() => {
          const compiled = query.toSQL();
          const name = getTableName(table);
          state.queries.push({ table: name, ...compiled, fields: Object.keys(fields ?? {}), limit });
          if (state.failTable === name) throw new Error("synthetic directory unavailable");
          let rows = state.rows[name] ?? [];
          if (name === "user_permissions") rows = rows.filter(row => row.userId === compiled.params[0]);
          if (name === "stores") rows = rows.filter(row => row.id === compiled.params[0] && row.isActive === true);
          if (name === "store_customers") {
            rows = rows.filter(row => row.storeId === compiled.params[0]);
            if (compiled.sql.includes(" LIKE ")) {
              rows = rows.filter(row => String(row.name).toLowerCase().startsWith(String(compiled.params[1]).slice(0, -1)));
            } else if (fields && "total" in fields) {
              return [{ total: rows.filter(row => String(row.name).toLowerCase() === compiled.params[1]).length }];
            } else rows = rows.filter(row => row.id === compiled.params[1]);
          }
          if (limit !== undefined) rows = rows.slice(0, limit);
          return fields ? rows.map(row => Object.fromEntries(Object.keys(fields).map(key => [key, row[key]]))) : rows;
        }).then(resolve, reject);
      },
    };
    return chain;
  } } };
});

const { customerDirectoryRouter } = await import("./customerDirectoryRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const profile = { id: "profile-a", publicCode: "C-A", name: "Renamed operational customer", phone: "07701234567" };
const context = (storeId: string | undefined = "store-a"): TRPCContext => ({
  req: {} as any, res: {} as any,
  user: { userId: "receiver", storeId, role: "user", name: "Receiver" },
});
const caller = (storeId?: string) => customerDirectoryRouter.createCaller(context(storeId));
const grants = (values: Record<string, unknown>) => {
  state.rows.user_permissions = [{ userId: "receiver", ...values }];
  clearPermissionsCache();
};
const profileQueries = () => state.queries.filter(query => query.table === "store_customers");

beforeEach(() => {
  clearPermissionsCache();
  state.enabled = true; state.writes = true; state.workflow = true; state.failTable = "";
  state.queries.length = 0;
  state.rows = {
    user_permissions: [{ userId: "receiver", maintenanceReceive: true, salesAdd: false }],
    stores: [{ id: "store-a", isActive: true, owner: "different-owner" }, { id: "store-b", isActive: true }],
    store_customers: [{ ...profile, storeId: "store-a", note: "Private note", payloadHash: "private", requestKeyHash: "private", balance: 12345 }],
  };
});

describe("maintenance-only exact-ID directory identity (synthetic SQL, no database)", () => {
  it("allows a receive-only employee and returns exactly the four maintenance-search fields", async () => {
    const result = await caller().maintenanceById({ id: profile.id });
    expect(result).toEqual(profile);
    expect(Object.keys(result).sort()).toEqual(["id", "name", "phone", "publicCode"]);
    expect(state.queries.map(query => query.table)).toEqual(["user_permissions", "stores", "store_customers"]);
    expect(profileQueries()[0].fields.sort()).toEqual(["id", "name", "phone", "publicCode"]);
    expect(profileQueries()[0].sql).not.toMatch(/note|hash|balance|version|owner/i);
  });

  it("uses the same projection as permitted maintenance search, not private detail", async () => {
    const result = await caller().maintenanceById({ id: profile.id });
    const exactFields = [...profileQueries()[0].fields].sort();
    const search = await caller().search({ query: profile.name, scope: "maintenance" });
    expect(search.items).toEqual([result]);
    expect([...profileQueries()[1].fields].sort()).toEqual(exactFields);
    expect(result).not.toHaveProperty("canEdit");
    expect(result).not.toHaveProperty("version");
  });

  it.each([
    {}, { maintenanceReceive: false }, { maintenanceReceive: null },
    { maintenanceView: true }, { maintenanceManage: true }, { salesAdd: true },
    { salesView: true, debtsManage: true, installmentsManage: true },
  ])("denies non-receive grants before store or profile access: %j", async permissions => {
    grants(permissions);
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries.map(query => query.table)).toEqual(["user_permissions"]);
  });

  it("does not grant maintenance intake access when the employee permission row is absent", async () => {
    state.rows.user_permissions = [];
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(profileQueries()).toEqual([]);
  });

  it.each(["directory", "workflow", "degraded"])("fails closed before permission or SQL access when %s is disabled", async gate => {
    if (gate === "directory") state.enabled = false;
    if (gate === "workflow") state.workflow = false;
    if (gate === "degraded") state.writes = false;
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.queries).toEqual([]);
  });

  it("does not broaden sales detail, sale search, sale creation or sales availability for receivers", async () => {
    const receiver = caller();
    await expect(receiver.detail({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(receiver.search({ query: profile.name, scope: "sale" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(receiver.create({ name: "Not allowed", requestId: "request-a", scope: "sale" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(receiver.availability()).resolves.toEqual({ enabled: false, workflow: true });
    expect(state.queries.every(query => query.table === "user_permissions")).toBe(true);
    await expect(receiver.maintenanceById({ id: profile.id })).resolves.toEqual(profile);
  });

  it("preserves existing sales detail access independently of maintenance receive", async () => {
    grants({ salesAdd: true, maintenanceReceive: false });
    await expect(caller().detail({ id: profile.id })).resolves.toMatchObject({ ...profile, note: "Private note", canEdit: false, version: expect.any(String) });
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(["", " ", "default"])("rejects an invalid active-store context %j before profile access", async storeId => {
    await expect(caller(storeId).maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries.map(query => query.table)).toEqual(["user_permissions"]);
  });

  it("rejects a missing store assignment", async () => {
    const ctx = context(); ctx.user!.storeId = undefined;
    await expect(customerDirectoryRouter.createCaller(ctx).maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(profileQueries()).toEqual([]);
  });

  it.each(["missing", "inactive"])("rejects a %s store before reading customer profiles", async condition => {
    state.rows.stores = condition === "missing" ? [] : [{ id: "store-a", isActive: false }];
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(profileQueries()).toEqual([]);
    expect(state.queries.at(-1)?.params).toEqual(["store-a", true, 1]);
  });

  it("returns NOT_FOUND for a foreign ID even when the same name and phone exist locally", async () => {
    state.rows.store_customers = [
      { ...profile, id: "same-text-local", storeId: "store-a" },
      { ...profile, storeId: "store-b" },
    ];
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(profileQueries()).toHaveLength(1);
    expect(profileQueries()[0].params).toEqual(["store-a", profile.id, 1]);
    expect(profileQueries()[0].sql).toContain("`store_customers`.`store_id` = ?");
    expect(profileQueries()[0].sql).toContain("`store_customers`.`id` = ?");
    await expect(caller("store-b").maintenanceById({ id: profile.id })).resolves.toEqual(profile);
  });

  it("does not choose a same-name or same-phone first result when the requested ID is absent", async () => {
    state.rows.store_customers = [{ ...profile, id: "different-customer", storeId: "store-a" }];
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(profileQueries()).toHaveLength(1);
    expect(profileQueries()[0].limit).toBe(1);
    expect(profileQueries()[0].sql).not.toMatch(/like|offset|count\(/i);
  });

  it("reads wildcard-looking IDs literally without names, pagination or fallback", async () => {
    const literal = { ...profile, id: "customer%_!", phone: null };
    state.rows.store_customers.push({ ...literal, storeId: "store-a" });
    await expect(caller().maintenanceById({ id: literal.id })).resolves.toEqual(literal);
    expect(profileQueries()[0].params).toEqual(["store-a", literal.id, 1]);
    expect(profileQueries()[0].sql).not.toMatch(/like|offset|count\(/i);
  });

  it.each([
    { id: "" }, { id: "x".repeat(65) }, { id: profile.id, storeId: "store-b" },
    { id: profile.id, scope: "sale" }, { id: profile.id, query: profile.name }, { id: profile.id, offset: 20 },
  ])("rejects malformed or injected lookup input without SQL: %j", async input => {
    await expect(caller().maintenanceById(input as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.queries).toEqual([]);
  });

  it("rejects unauthenticated profile probes without checking grants or querying SQL", async () => {
    const ctx = { ...context(), user: null };
    await expect(customerDirectoryRouter.createCaller(ctx).maintenanceById({ id: profile.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.queries).toEqual([]);
  });

  it("propagates read failure without retry, search or sales-detail fallback", async () => {
    state.failTable = "store_customers";
    await expect(caller().maintenanceById({ id: profile.id })).rejects.toThrow("synthetic directory unavailable");
    expect(profileQueries()).toHaveLength(1);
    expect(profileQueries()[0].fields.sort()).toEqual(["id", "name", "phone", "publicCode"]);
  });
});
