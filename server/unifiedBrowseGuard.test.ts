import { beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { TRPCContext } from "./trpc";

const state = vi.hoisted(() => ({
  profile: true, workflow: true, unified: true, grants: new Set<string>(),
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  links: [] as Array<{ key: string; role: string }>,
  activeStore: true, identityExists: true, failRead: false,
  requireParty: vi.fn(),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<TRPCContext>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<TRPCContext>().create();
  return {
    userHasPermission: async (_user: unknown, permission: string) => state.grants.has(permission),
    requirePermission: (...permissions: string[]) => t.middleware(({ next }) => {
      if (permissions.some(permission => !state.grants.has(permission)))
        throw new TRPCError({ code: "FORBIDDEN" });
      return next();
    }),
  };
});
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => state.profile }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => state.workflow }));
vi.mock("./unifiedGate", () => ({ isUnifiedOn: () => state.unified }));
vi.mock("./partyAccess", () => ({ requireParty: state.requireParty }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { xmParties, xmPartyLinks } = await import("../drizzle/partyDirectory");
  const dialect = new MySqlDialect();
  return { schema, db: {
    transaction(run: (tx: unknown) => Promise<unknown>, options: unknown) {
      expect(options).toEqual({ isolationLevel: "repeatable read" });
      return run(this);
    },
    execute: async (query: SQL) => {
      const rendered = dialect.sqlToQuery(query);
      state.queries.push(rendered);
      return rendered.sql.includes("SELECT COUNT(*) AS total") ? [[{ total: 0 }], []] : [[], []];
    },
    select: (fields: Record<string, unknown>) => ({ from: (table: unknown) => ({ where: (predicate: SQL) => {
      const rendered = dialect.sqlToQuery(sql`SELECT ${sql.join(Object.values(fields).map(field => sql`${field}`), sql`, `)} FROM ${table} WHERE ${predicate}`);
      state.queries.push(rendered);
      if (state.failRead) throw new Error("source unavailable");
      const hidden = state.links.some(link => rendered.sql.includes("hidden_link") && rendered.params.includes(link.role));
      const result = table === schema.stores ? (state.activeStore ? [{ id: "store-a" }] : [])
        : table === xmParties ? (state.identityExists && !hidden ? [{ id: "p", name: "Existing file", store: "store-a" }] : [])
        : table === xmPartyLinks ? state.links.map(link => ({ key: link.key })) : [];
      return Object.assign(Promise.resolve(result), { limit: () => Promise.resolve(result) });
    } }) }),
  } };
});

import { partyBrowseInput, partyBrowseRouter, partyBrowseSQL } from "./partyBrowse";
type BrowseInput = Parameters<typeof partyBrowseSQL>[2];
const none = { supplier: false, employee: false, delivery: false, debt: false, installment: false, maintenance: false, phone: false };
const full = { supplier: true, employee: true, delivery: true, debt: true, installment: true, maintenance: true, phone: true };
const input: BrowseInput = { filter: "all", q: "", offset: 0 };
const compile = (access = none, overrides: Partial<BrowseInput> = {}, count = false) =>
  new MySqlDialect().sqlToQuery(partyBrowseSQL("store-a", access, { ...input, ...overrides }, count));
const ctx: TRPCContext = {
  user: { userId: "reader", storeId: "store-a", role: "user", name: "Reader" },
  req: {} as TRPCContext["req"], res: {} as TRPCContext["res"],
};
const caller = () => partyBrowseRouter.createCaller(ctx);
const fence = /NOT EXISTS \(SELECT 1 FROM `xm_party_links` hidden_link\s+WHERE hidden_link\.store_id=\? AND hidden_link\.party_id=a\.id\s+AND hidden_link\.role IN \(\?,\?\)\)/g;

beforeEach(() => {
  state.profile = true; state.workflow = true; state.unified = true; state.grants = new Set(["accountingView"]);
  state.queries = []; state.links = []; state.activeStore = true; state.identityExists = true; state.failRead = false;
  state.requireParty.mockReset().mockResolvedValue({ storeId: "store-a", name: "Existing file" });
});

describe("sensitive physical-link browse scope", () => {
  it.each(["all", "customer", "party", "employee", "delivery", "supplier", "archived", "favorites", "recent", "review"] as const)(
    "fences %s page and total before search, key selection or archive predicates", filter => {
      for (const count of [false, true]) {
        const query = compile(none, { filter, q: "Hidden identity", keys: ["party:p", "employee:e", "delivery:d"] }, count);
        // Both the customer visible-link branch and the party branch reuse the fence.
        expect(query.sql.match(fence)).toHaveLength(2);
        expect(query.params.filter(value => value === "employee")).toHaveLength(filter === "employee" ? 4 : 2);
        expect(query.params.filter(value => value === "delivery")).toHaveLength(filter === "delivery" ? 4 : 2);
        expect(query.sql).not.toMatch(/`hr_employees`|`delivery_companies`/);
        expect(query.sql).toContain("FROM visible_links l");
        if (filter === "favorites" || filter === "recent") {
          expect(query.sql).toContain("b.`key` IN (?,?,?)");
          expect(query.params).toContain("party:p");
        }
      }
    }
  );

  it("does not rely on active sources, visible roles or the feature switch to detect hidden links", () => {
    state.profile = false; state.workflow = false;
    for (const count of [false, true]) {
      const query = compile(none, { q: "employee:e" }, count);
      expect(query.sql.match(fence)).toHaveLength(1);
      expect(query.sql).toContain("FROM `xm_parties` a");
      expect(query.sql).not.toMatch(/store_customers|customer_profile_id|customer_guest_sales|`hr_employees`|`delivery_companies`/);
      const guard = query.sql.match(fence)?.[0];
      expect(guard).not.toMatch(/archived|is_active|visible_links|source_key/);
      expect(query.params).toContain("employee"); expect(query.params).toContain("delivery");
    }
  });

  it.each(["employee", "delivery"] as const)("reuses the missing %s scope across every permitted visible-link branch", denied => {
    const access = { ...full, [denied]: false };
    for (const count of [false, true]) {
      const query = compile(access, { q: "identity" }, count);
      // Three permitted source branches plus the custom party branch.
      expect(query.sql.match(/hidden_link\.party_id=a\.id/g)).toHaveLength(4);
      expect(query.params.filter(value => value === denied)).toHaveLength(4);
      expect(query.sql).not.toContain(denied === "employee" ? "`hr_employees`" : "`delivery_companies`");
      expect(query.sql).toContain("GROUP_CONCAT(DISTINCT l.role ORDER BY l.role)");
    }
  });

  it("preserves authorized old customer/supplier links and unrestricted sensitive links", () => {
    const query = compile(full, { q: "source" });
    expect(query.sql).not.toContain("hidden_link");
    expect(query.sql).toContain("l.source_key=CONCAT('customer:',p.id)");
    expect(query.sql).toContain("l.source_key=CONCAT('supplier:',v.id)");
    expect(query.sql).toContain("BINARY l.source_key=BINARY CONCAT('employee:',emp.id)");
    expect(query.sql).toContain("BINARY l.source_key=BINARY CONCAT('delivery:',ship.id)");
    expect(query.sql).toContain("NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=p.`key`)");
  });

  it("hides sensitive linked roles and keys when unified is off, keeping authorized native cards and old links", () => {
    state.unified = false;
    for (const count of [false, true]) {
      const query = compile(full, { q: "employee:e" }, count);
      expect(query.sql).not.toContain("'employee' AS role");
      expect(query.sql).not.toContain("'delivery' AS role");
      expect(query.sql).not.toMatch(/emp\.id|ship\.id/);
      expect(query.sql).toContain("CONCAT('employee:',`hr_employees`.`id`)");
      expect(query.sql).toContain("CONCAT('delivery:',`delivery_companies`.`id`)");
      expect(query.sql).toContain("l.source_key=CONCAT('customer:',p.id)");
      expect(query.sql).toContain("l.source_key=CONCAT('supplier:',v.id)");
      expect(query.sql).not.toContain("hidden_link");
      const restricted = compile(none, { q: "employee:e" }, count);
      expect(restricted.sql.match(fence)).toHaveLength(2);
    }
  });

  it("fences debt presentation and search at the party join without dropping the ledger record", () => {
    for (const count of [false, true]) {
      const query = compile({ ...none, debt: true }, { filter: "debt", q: "party:p" }, count);
      expect(query.sql.match(fence)).toHaveLength(1);
      expect(query.sql).toMatch(/a\.archived=0\s+AND NOT EXISTS/);
      expect(query.sql).toContain("COALESCE(a.name,p.name,`debts`.`customer_name`)");
      expect(query.sql).toContain("COALESCE(CONCAT('party:',a.id),CONCAT('customer:',p.id),CONCAT('debt:',`debts`.`id`))");
      expect(query.sql).toContain("GROUP BY owner_key HAVING MAX(matched)=1");
      expect(query.sql).not.toMatch(/`hr_employees`|`delivery_companies`/);
    }
    state.profile = false;
    expect(compile({ ...none, debt: true }, { filter: "debt" }).sql).not.toContain("xm_party_links");
  });
});

describe("related key reads retain existing files safely", () => {
  it("keeps the established workflow-on authorization guard and propagates failures", async () => {
    state.requireParty.mockRejectedValue(new Error("source unavailable"));
    await expect(caller().related({ key: "party:p" })).rejects.toThrow("source unavailable");
    expect(state.requireParty).toHaveBeenCalledWith(expect.objectContaining({ select: expect.any(Function) }), ctx, "party:p", false);
    expect(state.queries).toHaveLength(0);
  });

  it("allows an existing ordinary file with profile and workflow switched off without profile reads", async () => {
    state.profile = false; state.workflow = false;
    state.links = [{ key: "customer:old", role: "customer" }, { key: "supplier:old", role: "supplier" }];
    await expect(caller().related({ key: "party:p" })).resolves.toEqual({ items: [] });
    expect(state.requireParty).not.toHaveBeenCalled();
    expect(state.queries).toHaveLength(3);
    expect(state.queries.map(query => query.sql).join(" ")).not.toMatch(/store_customers|`suppliers`|`hr_employees`|`delivery_companies`/);
    expect(state.queries[1].sql).toContain("hidden_link.party_id=`xm_parties`.`id`");
  });

  it.each(["employee", "delivery"] as const)("rejects a feature-off party with a hidden %s link before related source reads", async role => {
    state.profile = false; state.workflow = false;
    state.links = [{ key: `${role}:missing-or-archived`, role }];
    await expect(caller().related({ key: "party:p" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.queries).toHaveLength(2);
    expect(state.queries[1].params).toContain(role);
    expect(state.queries.map(query => query.sql).join(" ")).not.toMatch(/`hr_employees`|`delivery_companies`/);
  });

  it.each(["hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"])("requires %s as part of the complete employee permission set", async missing => {
    state.workflow = false;
    state.links = [{ key: "employee:e", role: "employee" }];
    for (const grant of ["hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"]) if (grant !== missing) state.grants.add(grant);
    await expect(caller().related({ key: "party:p" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.queries[1].params).toContain("employee");
  });

  it("allows authorized physical sensitive links with workflow off but emits no sensitive linked data", async () => {
    state.profile = false; state.workflow = false;
    for (const grant of ["salesView", "hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"]) state.grants.add(grant);
    state.links = [{ key: "employee:e", role: "employee" }, { key: "delivery:d", role: "delivery" }];
    await expect(caller().related({ key: "party:p" })).resolves.toEqual({ items: [] });
    expect(state.queries[1].sql).not.toContain("hidden_link");
    expect(state.queries).toHaveLength(3);
  });

  it("rejects absent stores, absent files and unavailable profile keys", async () => {
    state.workflow = false; state.activeStore = false;
    await expect(caller().related({ key: "party:p" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.queries).toHaveLength(1);
    state.activeStore = true; state.identityExists = false;
    await expect(caller().related({ key: "party:p" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    state.profile = false; state.queries = [];
    await expect(caller().related({ key: "customer:p" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller().related({ key: "party:p!" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.queries).toHaveLength(0);
  });

  it("does not fabricate a successful empty read on source failure or change the browse input shape", async () => {
    state.workflow = false; state.failRead = true;
    await expect(caller().related({ key: "party:p" })).rejects.toThrow("source unavailable");
    expect(partyBrowseInput.safeParse({ ...input, storeId: "foreign" }).success).toBe(false);
  });
});
