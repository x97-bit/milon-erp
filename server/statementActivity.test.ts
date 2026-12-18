import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

type Condition = { op: string; column?: any; value?: any; clauses?: Array<Condition | undefined> };
const h = vi.hoisted(() => ({
  tables: new Map<any, any[]>(), columns: new Map<any, { table: any; key: string }>(),
  queries: [] as Array<{ table: any; fields: any; limit: number; joins: any[]; condition: Condition }>,
  permissions: new Set<string>(), permissionCalls: [] as string[],
  enabled: true, workflow: true, injected: new Map<any, any[]>(),
}));
vi.mock("drizzle-orm", async original => ({
  ...await original<any>(),
  eq: (column: any, value: any) => ({ op: "eq", column, value }),
  gte: (column: any, value: any) => ({ op: "gte", column, value }),
  lte: (column: any, value: any) => ({ op: "lte", column, value }),
  inArray: (column: any, value: any) => ({ op: "in", column, value }),
  and: (...clauses: any[]) => ({ op: "and", clauses }),
  desc: (column: any) => ({ column, descending: true }),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!(ctx as any).user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({ userHasPermission: async (_user: any, key: string) => {
  h.permissionCalls.push(key);
  return h.permissions.has(key);
} }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => h.enabled }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => h.workflow }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  type Context = Map<any, any>;
  function value(context: Context, column: any): any {
    const info = h.columns.get(column);
    return info ? context.get(info.table)?.[info.key] : column;
  }
  function matches(context: Context, condition?: Condition): boolean {
    if (!condition) return true;
    if (condition.op === "and") return condition.clauses!.every(item => matches(context, item));
    const actual = value(context, condition.column), expected = value(context, condition.value);
    if (condition.op === "eq") return actual != null && actual === expected;
    if (condition.op === "gte") return actual != null && actual >= expected;
    if (condition.op === "lte") return actual != null && actual <= expected;
    if (condition.op === "in") return condition.value.includes(actual);
    throw new Error(`Unhandled predicate ${condition.op}`);
  }
  return { schema, db: { select: (fields: any) => {
    let table: any, condition: any, limit = Infinity;
    const joins: Array<{ table: any; condition: Condition }> = [], order: any[] = [];
    const chain: any = {
      from: (input: any) => { table = input; return chain; },
      innerJoin: (input: any, predicate: any) => { joins.push({ table: input, condition: predicate }); return chain; },
      where: (input: any) => { condition = input; return chain; },
      orderBy: (...input: any[]) => { order.push(...input); return chain; },
      limit: (input: number) => { limit = input; return chain; },
      then: (resolve: any, reject: any) => {
        h.queries.push({ table, fields, limit, joins, condition });
        if (h.injected.has(table)) return Promise.resolve(h.injected.get(table)).then(resolve, reject);
        let contexts: Context[] = (h.tables.get(table) || []).map(row => new Map([[table, row]]));
        for (const join of joins) contexts = contexts.flatMap(context => (h.tables.get(join.table) || []).flatMap(row => {
          const joined = new Map(context).set(join.table, row);
          return matches(joined, join.condition) ? [joined] : [];
        }));
        contexts = contexts.filter(context => matches(context, condition));
        contexts.sort((a, b) => {
          for (const part of order) {
            const av = value(a, part.column), bv = value(b, part.column);
            if (av === bv) continue;
            return (av == null ? -1 : bv == null ? 1 : av < bv ? -1 : 1) * (part.descending ? -1 : 1);
          }
          return 0;
        });
        const rows = contexts.slice(0, limit).map(context => Object.fromEntries(Object.entries(fields)
          .map(([key, column]) => [key, value(context, column)])));
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    return chain;
  } } };
});

import { getTableColumns } from "drizzle-orm";
import { schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { statementActivityRouter, statementActivityInput, STATEMENT_ACTIVITY_SOURCE_LIMIT,
  STATEMENT_ACTIVITY_DOCUMENT_LIMIT } from "./statementActivity";

const storeId = "store-a", customerProfileId = "profile-a";
const ctx = { req: {}, res: {}, user: { userId: "employee", storeId, role: "user", name: "Employee" } };
const api = (user: any = ctx.user) => statementActivityRouter.createCaller({ ...ctx, user } as any);
const query = (input: any = { customerProfileId }) => api().documents(input);
function sale(id = "sale-a", overrides: any = {}) {
  return { id, storeId, customerProfileId, saleDate: "2026-12-10", invoiceNumber: `INV-${id}`,
    saleType: "cash", status: "posted", totalPriceDinar: 10000, totalPriceUSD: 0,
    customerName: "Same Name", customerPhone: "07700000000", purchaseCostDinar: 9999,
    paymentReference: "SECRET", ...overrides };
}
function returned(id = "return-a", overrides: any = {}) {
  return { id, storeId, saleId: "sale-a", returnDate: "2026-12-11", status: "completed",
    refundAmountDinar: 2000, refundAmountUSD: 0, reason: "PRIVATE", notes: "PRIVATE", ...overrides };
}
function repair(id = "repair-a", overrides: any = {}) {
  return { id, storeId, customerProfileId, status: "completed", completedDate: "2026-12-12",
    receivedDate: "2026-12-01", chargeAmount: 3000, partsCost: 1234, laborCost: 4321,
    deviceImei: "PRIVATE", customerName: "Same Name", customerPhone: "07700000000", ...overrides };
}
function seed(table: any, rows: any[]) { h.tables.set(table, rows); }
function sourceQueries() { return h.queries.filter(row => [schema.sales, schema.returns, schema.externalMaintenance].includes(row.table)); }

beforeEach(() => {
  h.tables.clear(); h.columns.clear(); h.queries.length = 0; h.permissionCalls.length = 0;
  h.injected.clear(); h.enabled = true; h.workflow = true;
  h.permissions = new Set(["accountingView", "salesView", "returnsView", "maintenanceView"]);
  for (const table of [schema.stores, storeCustomers, schema.sales, schema.returns, schema.externalMaintenance]) {
    for (const [key, column] of Object.entries(getTableColumns(table))) h.columns.set(column, { table, key });
    seed(table, []);
  }
  seed(schema.stores, [{ id: storeId, isActive: true }]);
  seed(storeCustomers, [{ id: customerProfileId, storeId, name: "Renamed", phone: "different phone" }]);
});

describe("statementActivity.documents reference-only contract", () => {
  it("registers independently and has only a read-only documents procedure", () => {
    const registration = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(registration).toContain("statementActivity: statementActivityRouter");
    expect(Object.keys(statementActivityRouter._def.procedures)).toEqual(["documents"]);
    expect((statementActivityRouter._def.procedures.documents as any)._def.type).toBe("query");
  });
  it("returns all four posted sale types, completed returns, and explicitly owned eligible repairs", async () => {
    seed(schema.sales, ["cash", "partial", "credit", "installment"].map(type => sale(type, { saleType: type })),);
    seed(schema.returns, [returned("return-credit", { saleId: "credit" })]);
    seed(schema.externalMaintenance, [repair(), repair("delivered", { status: "delivered" })]);
    const result = await query();
    expect(result.sections).toEqual({ sales: true, returns: true, maintenance: true });
    expect(result.incomplete).toBe(false);
    expect(result.documents).toHaveLength(7);
    expect(result.documents.filter(row => row.kind === "sale").map(row => row.id).sort()).toEqual(["cash", "credit", "installment", "partial"]);
    expect(result.documents.find(row => row.id === "delivered")).toEqual({ id: "delivered", kind: "maintenance", date: "2026-12-12", reference: "delivered",
      description: "مستند صيانة مكتملة", iqd: 3000, usd: null });
    expect(result.documents.find(row => row.kind === "return")?.iqd).toBe(2000); // Not a negative ledger movement.
    expect(h.permissionCalls).toEqual(["accountingView", "salesView", "returnsView", "maintenanceView"]);
  });
  it("never matches name/phone and never crosses stores or includes ineligible statuses", async () => {
    seed(schema.sales, [sale(), sale("unassigned", { customerProfileId: null }), sale("foreign", { storeId: "store-b" }),
      sale("other-profile", { customerProfileId: "profile-b" }), sale("voided", { status: "voided" }), sale("delivery", { saleType: "delivery" })]);
    seed(schema.returns, [returned(), returned("foreign", { storeId: "store-b" }), returned("unassigned", { saleId: "unassigned" }),
      returned("foreign-parent", { saleId: "foreign" }), returned("void-parent", { saleId: "voided" }),
      returned("orphan", { saleId: "missing" }), returned("reversed", { status: "reversed" })]);
    seed(schema.externalMaintenance, [repair(), repair("legacy", { customerProfileId: null }), repair("foreign", { storeId: "store-b" }),
      repair("other-profile", { customerProfileId: "profile-b" }), repair("cancelled", { status: "cancelled" }), repair("received", { status: "received" })]);
    const result = await query();
    expect(result.documents.map(row => row.id).sort()).toEqual(["repair-a", "return-a", "sale-a"]);
  });
  it("requires accountingView before querying any activity or ownership data", async () => {
    h.permissions.delete("accountingView");
    await expect(query()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.queries).toHaveLength(0);
  });
  it.each(["salesView", "returnsView", "maintenanceView"])("omits denied source %s without querying it", async denied => {
    h.permissions.delete(denied);
    seed(schema.sales, [sale()]); seed(schema.returns, [returned()]); seed(schema.externalMaintenance, [repair()]);
    const result = await query();
    expect(result.incomplete).toBe(true);
    const tables = sourceQueries().map(row => row.table);
    if (denied === "salesView") {
      expect(result.sections.sales).toBe(false); expect(result.sections.returns).toBe(false);
      expect(tables).not.toContain(schema.sales); expect(tables).not.toContain(schema.returns);
    } else if (denied === "returnsView") { expect(result.sections.returns).toBe(false); expect(tables).not.toContain(schema.returns); }
    else { expect(result.sections.maintenance).toBe(false); expect(tables).not.toContain(schema.externalMaintenance); }
  });
  it("gates undeployed directory reads before SQL and workflow-only repair columns separately", async () => {
    h.enabled = false;
    await expect(query()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.queries).toHaveLength(0);
    h.enabled = true; h.workflow = false;
    const result = await query();
    expect(result.sections).toEqual({ sales: true, returns: true, maintenance: false });
    expect(result.incomplete).toBe(true);
    expect(sourceQueries().map(row => row.table)).not.toContain(schema.externalMaintenance);
  });
  it.each([undefined, "", " ", "default", " store-a"])("fails closed for invalid store %s", async invalid => {
    await expect(api({ ...ctx.user, storeId: invalid }).documents({ customerProfileId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.queries).toHaveLength(0);
  });
  it("rejects unauthenticated, disabled/missing stores, and missing/foreign profiles", async () => {
    await expect(api(null).documents({ customerProfileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    seed(schema.stores, [{ id: storeId, isActive: false }]);
    await expect(query()).rejects.toMatchObject({ code: "FORBIDDEN" });
    seed(schema.stores, []);
    await expect(query()).rejects.toMatchObject({ code: "FORBIDDEN" });
    seed(schema.stores, [{ id: storeId, isActive: true }]);
    seed(storeCustomers, [{ id: customerProfileId, storeId: "foreign" }]);
    await expect(query()).rejects.toMatchObject({ code: "NOT_FOUND" });
    seed(storeCustomers, []);
    await expect(query()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(sourceQueries()).toHaveLength(0);
  });
  it.each(["2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "2026-1-01", "2026-12-10T00:00:00Z", "", " 2026-12-10", "0999-01-01"])("strictly rejects invalid date %s", async date => {
    await expect(query({ customerProfileId, dateFrom: date })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.queries).toHaveLength(0);
  });
  it("rejects inverted ranges, unknown selectors and invalid profile IDs; accepts leap-day dates", async () => {
    expect(statementActivityInput.safeParse({ customerProfileId, dateFrom: "2024-02-29" }).success).toBe(true);
    for (const input of [{ customerProfileId, dateFrom: "2026-12-12", dateTo: "2026-12-11" },
      { customerProfileId, customerName: "Same Name" }, { customerProfileId: "" }, { customerProfileId: "x".repeat(65) }]) {
      await expect(query(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(h.queries).toHaveLength(0);
  });
  it("filters each source's actual day inclusively without substituting reception/creation/current dates", async () => {
    seed(schema.sales, [sale("before", { saleDate: "2026-12-09" }), sale(), sale("after", { saleDate: "2026-12-13" })]);
    seed(schema.returns, [returned()]);
    seed(schema.externalMaintenance, [repair(), repair("outside", { completedDate: "2026-12-13", receivedDate: "2026-12-10" })]);
    const result = await query({ customerProfileId, dateFrom: "2026-12-10", dateTo: "2026-12-12" });
    expect(result.documents.map(row => row.date)).toEqual(["2026-12-12", "2026-12-11", "2026-12-10"]);
  });
  it("does not invent dates or currency amounts and flags omitted/unknown data", async () => {
    seed(schema.sales, [sale("bad-date", { saleDate: "2026-02-30" }), sale("missing-money", { totalPriceDinar: null, totalPriceUSD: undefined }),
      sale("bad-money", { totalPriceDinar: NaN, totalPriceUSD: -1 })]);
    seed(schema.externalMaintenance, [repair("no-completion", { completedDate: null }), repair("bad-completion", { completedDate: "2026-02-30" })]);
    const result = await query();
    expect(result.incomplete).toBe(true);
    expect(result.documents).toHaveLength(2);
    expect(result.documents.every(row => row.iqd === null && row.usd === null)).toBe(true);
  });
  it("retains stored zero and both currencies without conversion or balance fields", async () => {
    seed(schema.sales, [sale("both", { totalPriceDinar: 4000, totalPriceUSD: 12 }), sale("zero", { totalPriceDinar: 0, totalPriceUSD: 0 })]);
    const result = await query();
    expect(result.incomplete).toBe(false);
    expect(result.documents.find(row => row.id === "both")).toMatchObject({ iqd: 4000, usd: 12 });
    expect(result.documents.find(row => row.id === "zero")).toMatchObject({ iqd: 0, usd: 0 });
    expect(Object.keys(result).sort()).toEqual(["customerProfileId", "documents", "incomplete", "sections"]);
    for (const row of result.documents) expect(Object.keys(row).sort()).toEqual(["date", "description", "id", "iqd", "kind", "reference", "usd"]);
  });
  it("has bounded constant queries and whitelisted fields without costs or sensitive optional columns", async () => {
    seed(schema.sales, Array.from({ length: 50 }, (_, i) => sale(`s${i}`)));
    seed(schema.returns, Array.from({ length: 50 }, (_, i) => returned(`r${i}`, { saleId: `s${i}` })));
    seed(schema.externalMaintenance, Array.from({ length: 50 }, (_, i) => repair(`m${i}`)));
    const result = await query();
    expect(result.documents).toHaveLength(150);
    expect(h.queries).toHaveLength(5);
    for (const row of sourceQueries()) {
      expect(row.limit).toBe(STATEMENT_ACTIVITY_SOURCE_LIMIT + 1);
      const selected = Object.values(row.fields).map(column => h.columns.get(column)?.key);
      expect(selected.some(key => /cost|imei|phone|name|notes|reason|payment|linked|created|workflow|estimate/i.test(key || ""))).toBe(false);
    }
    expect(sourceQueries().find(row => row.table === schema.returns)?.joins).toHaveLength(1);
  });
  it("finds returns independently of a truncated sale page", async () => {
    seed(schema.sales, [sale("old-parent", { saleDate: "2025-01-01" }),
      ...Array.from({ length: STATEMENT_ACTIVITY_SOURCE_LIMIT + 1 }, (_, i) => sale(`new-${i}`))]);
    seed(schema.returns, [returned("recent-return", { saleId: "old-parent", returnDate: "2026-12-12" })]);
    const result = await query();
    expect(result.documents.some(row => row.id === "old-parent")).toBe(false);
    expect(result.documents.some(row => row.id === "recent-return")).toBe(true);
    expect(result.incomplete).toBe(true);
  });
  it("flags source truncation and enforces the combined document cap with deterministic ties", async () => {
    seed(schema.sales, Array.from({ length: STATEMENT_ACTIVITY_SOURCE_LIMIT + 1 }, (_, i) => sale(`s${String(i).padStart(3, "0")}`)));
    seed(schema.returns, Array.from({ length: STATEMENT_ACTIVITY_SOURCE_LIMIT + 1 }, (_, i) => returned(`r${i}`, { saleId: "s000" })));
    seed(schema.externalMaintenance, Array.from({ length: STATEMENT_ACTIVITY_SOURCE_LIMIT + 1 }, (_, i) => repair(`m${i}`)));
    const result = await query();
    expect(result.incomplete).toBe(true);
    expect(result.documents).toHaveLength(STATEMENT_ACTIVITY_DOCUMENT_LIMIT);
    expect(result.documents.filter(row => row.kind === "maintenance")).toHaveLength(STATEMENT_ACTIVITY_SOURCE_LIMIT);
    expect(result.documents).toEqual((await query()).documents);
  });
  it("rechecks projected ownership and joins defensively, never falling back on identity text", async () => {
    h.injected.set(schema.sales, [{ id: "bad", storeId: "foreign", profileId: customerProfileId, date: "2026-12-10", reference: "INV", type: "cash", status: "posted", iqd: 1, usd: 0 }]);
    h.injected.set(schema.returns, [{ id: "bad-return", storeId, profileId: customerProfileId, saleStoreId: "foreign", saleId: "s", ownerSaleId: "s", status: "completed", saleStatus: "posted", date: "2026-12-10" }]);
    h.injected.set(schema.externalMaintenance, [{ id: "bad-repair", storeId, profileId: null, date: "2026-12-10", status: "completed", iqd: 1 }]);
    const result = await query();
    expect(result.documents).toEqual([]);
    expect(result.incomplete).toBe(true);
  });
});
