import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const state = vi.hoisted(() => ({
  profile: true, grants: new Set<string>(), executed: [] as Array<{ sql: string; params: unknown[] }>,
  summary: {} as Record<string, unknown>, page: [] as Record<string, unknown>[], select: vi.fn(),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: unknown, grant: string) => state.grants.has(grant),
  requirePermission: (...grants: string[]) => async ({ next }: any) => {
    if (grants.some(grant => !state.grants.has(grant))) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => state.profile }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {
  transaction(run: (tx: unknown) => Promise<unknown>, options: unknown) {
    expect(options).toEqual({ isolationLevel: "repeatable read" });
    return run(this);
  },
  execute: async (query: any) => {
    const { MySqlDialect } = await import("drizzle-orm/mysql-core");
    const rendered = new MySqlDialect().sqlToQuery(query);
    state.executed.push(rendered);
    return rendered.sql.includes("SELECT COUNT(*) AS total") ? [[state.summary], []] : [state.page, []];
  }, select: state.select,
} }));

import { partyBrowseInput, partyBrowseRouter, partyBrowseSQL, partyReviewKinds } from "./partyBrowse";
const all = { supplier: true, employee: true, delivery: true, debt: true, installment: true, maintenance: true, phone: true };
const none = { supplier: false, employee: false, delivery: false, debt: false, installment: false, maintenance: false, phone: false };
const input = { filter: "all" as const, q: "", offset: 0 };
const compile = (overrides = {}, access = all, count = true) => new MySqlDialect().sqlToQuery(partyBrowseSQL("synthetic-store", access, { ...input, ...overrides }, count));
const ctx = { user: { userId: "synthetic-reader", storeId: "synthetic-store", role: "user" }, req: {}, res: {} };
const caller = (context: any = ctx) => partyBrowseRouter.createCaller(context);

beforeEach(() => {
  state.profile = true; state.grants = new Set(["accountingView"]); state.executed = [];
  state.summary = { total: 2, unlinkedCount: 5 }; state.page = [];
  state.select.mockReset();
});

describe("auditmod3 independent review counts", () => {
  it("keeps All as active non-review cards while counting distinct unlinked keys separately", () => {
    const page = compile({}, all, false), total = compile();
    expect(page.sql).toMatch(/WHERE b\.archived=0 AND b\.review=0/);
    expect(page.sql).not.toContain("b.review=1");
    expect(total.sql).toContain("COUNT(*) AS total, (SELECT COUNT(DISTINCT b.`key`)");
    expect(total.sql).toMatch(/WHERE b\.archived=0 AND b\.review=1/);
    expect(total.sql).toMatch(/AS unlinkedCount FROM cards b\s+WHERE b\.archived=0 AND b\.review=0/);
    expect(total.sql).not.toContain("LIMIT");
    expect(page.params.slice(-2)).toEqual([48, 0]);
  });

  it.each(partyReviewKinds)("scopes %s review results and distinct count identically", reviewKind => {
    const page = compile({ filter: "review", reviewKind, q: "أحمَد ١_%", offset: 96 }, all, false);
    const total = compile({ filter: "review", reviewKind, q: "أحمَد ١_%", offset: 96 });
    expect(page.sql).toContain("b.archived=0 AND b.review=1 AND b.kind=?");
    expect(total.sql.match(/b\.archived=0 AND b\.review=1 AND b\.kind=\?/g)).toHaveLength(2);
    expect(total.params.filter(p => p === reviewKind)).toHaveLength(2);
    expect(page.params).toContain("%احمد 1!_!%%");
    // The four debt evidence predicates are now shared in one CTE. Both
    // consumers must reference that exact set, not duplicate the ledger scan.
    const pattern = "%احمد 1!_!%%";
    const hits = (s: string) => s.match(/IN \(SELECT owner_key FROM debt_hits\)/g);
    expect(hits(page.sql)).toHaveLength(1);
    expect(hits(total.sql)).toHaveLength(2);
    const prefix = (s: string) => s.split(") SELECT ").at(0);
    expect(prefix(total.sql)).toEqual(prefix(page.sql));
    expect(total.sql.match(/debt_hits AS \(/g)).toHaveLength(1);
    expect(total.params.filter(p => p === pattern)).toHaveLength(2 * page.params.filter(p => p === pattern).length - 4);
    expect(page.params.slice(-2)).toEqual([48, 96]);
  });

  it.each(["customer", "installment", "maintenance"])("uses the %s activity scope for the unlinked count", filter => {
    const query = compile({ filter });
    expect(query.sql).toContain("b.archived=0 AND b.review=1 AND b.kind=?");
    expect(query.params).toContain(filter);
  });

  it("does not silently replace the debt record sum with account-card or unlinked counts", () => {
    const query = compile({ filter: "debt", q: "D-1" });
    expect(query.sql).toContain("COUNT(*) AS total, COUNT(DISTINCT CASE WHEN kind='debt' THEN b.`key` END) AS unlinkedCount");
    expect(query.sql).toContain("COALESCE(SUM(debtCount),0) AS records");
    expect(query.sql).toContain("GROUP BY owner_key HAVING MAX(matched)=1");
    expect(query.sql).toContain("WHERE `debts`.`store_id`=?");
    expect(query.params).toContain("synthetic-store");
    expect(query.params).toContain("%D-1%".toLowerCase());
  });

  it("does not add unrelated or global review counts to favorites, recent or archives", () => {
    for (const filter of ["favorites", "recent", "archived", "party", "supplier", "employee", "delivery"]) {
      expect(compile({ filter }).sql).not.toContain("AS unlinkedCount");
    }
  });

  it.each(partyReviewKinds)("scope %s never creates a grant, source read, phone or balance", reviewKind => {
    const query = compile({ filter: "review", reviewKind, q: "٠٧٧٠" }, none);
    for (const table of ["debts", "installments", "external_maintenance", "suppliers", "hr_employees", "delivery_companies"]) {
      expect(query.sql).not.toContain(`\`${table}\``);
    }
    expect(query.sql).not.toMatch(/p\.phone|a\.phone|TRIM\(b\.phone\)|national_id|base_salary|a\.note|a\.address/);
    expect(query.sql).toContain("NULL AS iqd");
    expect(query.params).not.toContain("foreign-store");
  });

  it("retains legacy gates without consulting undeployed profile tables", () => {
    state.profile = false;
    const query = compile({ filter: "debt" });
    expect(query.sql).not.toMatch(/store_customers|customer_profile_id|xm_party_links/);
    expect(query.sql).toContain("COUNT(DISTINCT CASE WHEN kind='debt'");
    expect(compile({ filter: "debt" }, none).sql).toBe("SELECT 0 AS total, 0 AS unlinkedCount");
  });
});

describe("auditmod3 read-only caller contract", () => {
  it("returns independent card, debt-record and unlinked counts using only the original two reads", async () => {
    state.grants.add("debtsView");
    state.summary = { total: "2", unlinkedCount: "1", records: "7", unsupported: 0, ri: "900", ru: 0, pi: 100, pu: 0 };
    state.page = [{ key: "debt:synthetic", kind: "debt", name: "Synthetic", code: "synthetic", metric: "payable", iqd: "100", usd: 0, review: 1, phone: null }];
    const result = await caller().list({ ...input, filter: "debt" });
    expect(result).toMatchObject({ total: 2, unlinkedCount: 1, more: true, debtSummary: { records: 7, receivableIqd: 900, payableIqd: 100 } });
    expect(result.items[0]).not.toHaveProperty("phone");
    expect(state.executed).toHaveLength(2);
    expect(state.select).not.toHaveBeenCalled();
    expect(state.executed.every(q => !/\b(INSERT|UPDATE|DELETE|REPLACE INTO)\b/.test(q.sql))).toBe(true);
  });

  it("retains a known zero and omits missing counters rather than fabricating them", async () => {
    state.summary = { total: 2, unlinkedCount: 0 };
    expect(await caller().list(input)).toMatchObject({ total: 2, unlinkedCount: 0 });
    state.summary = { total: 2 };
    expect(await caller().list(input)).not.toHaveProperty("unlinkedCount");
  });

  it("requires authentication, accounting grant and a concrete active store before any source read", async () => {
    await expect(caller({ ...ctx, user: null }).list(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    state.grants.clear();
    await expect(caller().list(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    state.grants.add("accountingView");
    for (const storeId of ["", " ", "default"]) {
      await expect(caller({ ...ctx, user: { ...ctx.user, storeId } }).list(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(state.executed).toHaveLength(0);
  });

  it("accepts only explicit review kinds on review requests and rejects scope injection", async () => {
    for (const reviewKind of partyReviewKinds) expect(partyBrowseInput.safeParse({ ...input, filter: "review", reviewKind }).success).toBe(true);
    for (const request of [
      { ...input, reviewKind: "debt" }, { ...input, filter: "review", reviewKind: "supplier" },
      { ...input, filter: "review", reviewKind: "debt", storeId: "foreign-store" },
      { ...input, filter: "review", reviewKind: "debt", offset: -1 },
    ]) await expect(caller().list(request as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.executed).toHaveLength(0);
  });
});
