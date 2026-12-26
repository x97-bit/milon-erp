import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  enabled: true, workflow: true, grants: new Set<string>(), executed: [] as any[],
  page: [] as Record<string, unknown>[], total: 0, requireParty: vi.fn(), select: vi.fn(),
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
  userHasPermission: async (_user: unknown, permission: string) => h.grants.has(permission),
  requirePermission: (...permissions: string[]) => async ({ next }: any) => {
    if (permissions.some(p => !h.grants.has(p))) {
      const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => h.enabled }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => h.workflow }));
vi.mock("./partyAccess", () => ({ requireParty: h.requireParty }));
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {
  transaction(run: (tx: unknown) => Promise<unknown>, options: unknown) {
    expect(options).toEqual({ isolationLevel: "repeatable read" });
    return run(this);
  },
  execute: async (query: any) => {
    const { MySqlDialect } = await import("drizzle-orm/mysql-core");
    const rendered = new MySqlDialect().sqlToQuery(query); h.executed.push(rendered);
    return rendered.sql.includes("SELECT COUNT(*) AS total") ? [[{ total: h.total }], []] : [h.page, []];
  }, select: h.select,
} }));

import { partyBrowseInput, partyBrowseRouter, partyBrowseSQL, PARTY_BROWSE_PAGE_SIZE } from "./partyBrowse";
const ctx = { user: { userId: "reader", storeId: "store-a", role: "user" }, req: {}, res: {} };
const caller = (context: any = ctx) => partyBrowseRouter.createCaller(context);
const full = { supplier: true, employee: true, delivery: true, debt: true, installment: true, maintenance: true, phone: true };
const none = Object.fromEntries(Object.keys(full).map(k => [k, false])) as typeof full;
const input = { filter: "all" as const, q: "", offset: 0 };
const compile = (access = full, overrides = {}, count = false) => new MySqlDialect().sqlToQuery(partyBrowseSQL("store-a", access, { ...input, ...overrides }, count));

beforeEach(() => {
  h.enabled = true; h.workflow = true; h.grants = new Set(["accountingView"]); h.executed = []; h.page = []; h.total = 0;
  h.select.mockReset(); h.requireParty.mockReset().mockResolvedValue({ storeId: "store-a", name: "Party" });
});

describe("partyBrowse scoped SQL contract", () => {
  it("limits on the server and counts the same filtered union independently of page size", () => {
    const page = compile(full, { offset: 96, q: "Alice", filter: "customer" });
    const total = compile(full, { offset: 96, q: "Alice", filter: "customer" }, true);
    expect(page.sql).toContain("LIMIT ? OFFSET ?"); expect(page.params.slice(-2)).toEqual([48, 96]);
    expect(total.sql).toContain("COUNT(*) AS total"); expect(total.sql).not.toContain("LIMIT");
    expect(page.sql).toContain("b.review=0"); expect(total.sql).toContain("b.review=0");
    expect(page.params.filter(v => v === "store-a").length).toBeGreaterThan(12);
    expect(page.params).not.toContain("store-b");
  });
  it("never reads unauthorized role tables, balances or customer phones", () => {
    const query = compile(none);
    expect(query.sql).toContain("store_customers"); expect(query.sql).toContain("xm_parties");
    for (const source of ["suppliers", "hr_employees", "delivery_companies", "debts", "installments", "external_maintenance"]) {
      expect(query.sql).not.toContain(`\`${source}\``);
    }
    expect(query.sql).not.toContain("p.phone"); expect(query.sql).not.toContain("a.phone");
    expect(query.sql).toContain("NULL AS iqd"); expect(query.sql).toContain("NULL AS usd");
  });
  it("uses only validated authorized links to suppress native identities and emits visible roles", () => {
    const query = compile(full);
    expect(query.sql).toContain("l.source_key=CONCAT('customer:',p.id)");
    expect(query.sql).toContain("l.source_key=CONCAT('supplier:',v.id)");
    expect(query.sql).toContain("NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=p.`key`)");
    expect(query.sql).toContain("GROUP_CONCAT(DISTINCT l.role ORDER BY l.role)");
    expect(compile(none).sql).not.toContain("'supplier' AS role");
    expect(query.sql).not.toMatch(/base_salary|parts_cost|labor_cost|national_id|a\.note|a\.address/);
  });
  it("keeps debts and open contracts separate from raw sale joins and marks ambiguous profile headlines NULL", () => {
    const query = compile(full);
    expect(query.sql).toContain("'active','overdue'"); expect(query.sql).toContain("o.evidence_count=1 AND o.profile_count=1 AND o.valid_count=1");
    expect(query.sql).toContain("unclear_claims"); expect(query.sql).toContain("uc.profile_id IS NOT NULL THEN NULL");
    expect(query.sql).toContain("COALESCE(ds.iqd,0)+COALESCE(cs.iqd,0)");
    expect(query.sql).toContain("COALESCE(ds.usd,0)+COALESCE(cs.usd,0)");
    expect(query.sql).toContain("='receivable'");
    expect(query.sql).not.toContain("sale_items");
  });
  it("keeps legitimate standalone payable debts and unlinked repairs in review without fuzzy ownership", () => {
    const query = compile(full, { filter: "review" });
    expect(query.sql).toContain("b.review=1"); expect(query.sql).toContain("IN ('receivable','payable')");
    expect(query.sql).toContain("NOT EXISTS (SELECT 1 FROM `store_customers`");
    expect(query.sql).not.toMatch(/SOUNDEX|LEVENSHTEIN|customer_phone.*=.*phone|customer_name.*=.*name/);
    for (const kind of ["installment", "maintenance"]) {
      const activity = compile(full, { filter: kind });
      expect(activity.sql).toContain("(b.review=0 OR (b.review=1 AND b.kind=?))");
      expect(activity.params).toContain(kind);
    }
    for (const filter of ["all", "customer", "party", "favorites", "recent", "archived"]) {
      const ordinary = compile(full, { filter });
      expect(ordinary.sql).toContain("b.review=0"); expect(ordinary.sql).not.toContain("b.review=1");
    }
  });
  it("starts debt browsing at the store ledger and selects whole identity groups even for a single debt ID", () => {
    for (const count of [false, true]) {
      const query = compile({ ...none, debt: true }, { filter: "debt", q: "أحمد" }, count);
      expect(query.sql).toContain("FROM `debts` LEFT JOIN `store_customers`");
      expect(query.sql).toContain("WHERE `debts`.`store_id`=?");
      expect(query.sql).toContain("GROUP BY owner_key HAVING MAX(matched)=1");
      expect(query.sql).not.toMatch(/b.review=0|customer_phone|p\.phone|a\.phone|`installments`|`sales`/);
      expect(query.params).toContain("%احمد%");
      expect(compile(none, {filter:"debt"}, count).sql).not.toContain("`debts`");
      if(count) expect(query.sql).toContain("SUM(debtCount)");
      else expect(query.params.slice(-2)).toEqual([48,0]);
    }
  });
  it("keeps native debts visible when profile tables are unavailable", () => {
    h.enabled = false;
    const query = compile(full, {filter:"debt", q:"D-1"});
    expect(query.sql).toContain("CONCAT('debt:',`debts`.`id`)");
    expect(query.sql).not.toMatch(/`store_customers`|customer_profile_id|`xm_party_links`/);
  });
  it("excludes positively marked guests while retaining exact legacy-name groups", () => {
    const query = compile(full);
    expect(query.sql).toContain("customer_guest_sales"); expect(query.sql).toContain("g.store_id=? AND g.sale_id=`sales`.`id`");
    expect(query.sql).toContain("'customer:legacy:'"); expect(query.sql).toContain("GROUP BY BINARY");
  });
  it("normalizes Arabic digits and names for lookup only and escapes literal wildcards", () => {
    const query = compile(full, { q: "  أحمَد ١۲_%!  " });
    expect(query.params).toContain("%احمد 12!_!%!!%");
    expect(query.sql).toContain("ESCAPE '!'"); expect(query.sql).toContain("REPLACE");
    expect(query.sql).toContain("pc.code"); expect(query.sql).toContain("l.source_key");
  });
  it("searches authorized phones and linked supplier names/IDs without unauthorized role or customer contact leakage", () => {
    const query = compile(full, { q: "٠٧٧٠" });
    expect(query.sql).toContain("pc.phone"); expect(query.sql).toContain("linked_supplier.name");
    expect(query.sql).toContain("linked_supplier.phone"); expect(query.sql).toContain("linked_supplier.store_id=?");
    expect(query.params).toContain("%0770%");
    const denied = compile(none, { q: "٠٧٧٠" });
    expect(denied.sql).not.toContain("pc.phone"); expect(denied.sql).not.toContain("linked_supplier");
    expect(denied.sql).not.toContain("p.phone"); expect(denied.sql).not.toContain("a.phone");
  });
  it("does not normalize a binary NULL-only phone union on restricted page or count queries", () => {
    for (const count of [false, true]) {
      const restricted = compile({ ...none, debt: true }, { q: "محمد" }, count).sql;
      expect(restricted).toContain("TRIM(b.name)");
      expect(restricted).not.toContain("TRIM(b.phone)");
      for (const role of ["supplier", "delivery", "phone"]) {
        expect(compile({ ...none, [role]: true }, { q: "٠٧٧" }, count).sql).toContain("TRIM(b.phone)");
      }
    }
  });
  it("favorites/recent use only supplied scoped keys, never uncapped browser-side slicing", () => {
    expect(compile(full, { filter: "favorites" }).sql).toContain("AND FALSE");
    const recent = compile(full, { filter: "recent", keys: ["customer:p", "party:a"] });
    expect(recent.sql).toContain("b.`key` IN (?,?)"); expect(recent.sql).toContain("FIELD(b.`key`,?,?)");
    expect(recent.params).toContain("customer:p"); expect(recent.params).toContain("party:a");
    expect(compile(full, { filter: "archived" }).sql).toContain("b.archived=1");
  });
  it("legacy gate OFF never touches undeployed profiles, ownership links or guest tables", () => {
    h.enabled = false; h.workflow = false;
    const query = compile(full);
    for (const field of ["store_customers", "customer_profile_id", "customer_contract_links", "customer_guest_sales"]) expect(query.sql).not.toContain(field);
  });
});

describe("partyBrowse caller authorization and shape", () => {
  it("requires an authenticated accounting reader and active nondefault store before DB access", async () => {
    await expect(caller({ ...ctx, user: null }).list(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    h.grants.clear(); await expect(caller().list(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.grants.add("accountingView");
    for (const storeId of ["", " ", "default"]) await expect(caller({ ...ctx, user: { ...ctx.user, storeId } }).list(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.executed).toHaveLength(0);
  });
  it("rejects unbounded or scope-injecting input", () => {
    for (const value of [{ ...input, offset: -1 }, { ...input, offset: 1.5 }, { ...input, limit: 500 }, { ...input, storeId: "foreign" },
      { ...input, q: "x".repeat(201) }, { ...input, keys: Array(501).fill("party:a") }]) expect(partyBrowseInput.safeParse(value).success).toBe(false);
    expect(PARTY_BROWSE_PAGE_SIZE).toBe(48);
  });
  it("returns nullable indicative balances, explicit review/roles, total and more with two SQL reads", async () => {
    h.page = [{ key: "party:a", name: "Alice", code: "P-12", kind: "party", metric: "due", iqd: "120", usd: null,
      roles: "customer,supplier", archived: 0, review: 0, debtCount: "2", contractCount: null, repairCount: "3", note: "opaque" }];
    h.total = 100;
    const result = await caller().list(input);
    expect(result).toMatchObject({ total: 100, more: true, items: [{ key: "party:a", iqd: 120, usd: null, debtCount: 2, repairCount: 3, roles: ["customer", "supplier"] }] });
    expect(result.items[0]).not.toHaveProperty("note"); expect(result.items[0]).not.toHaveProperty("contractCount");
    expect(h.executed).toHaveLength(2); expect(h.requireParty).not.toHaveBeenCalled();
  });
  it("requires both supplier gates and all HR gates rather than leaking role metadata", async () => {
    h.grants.add("suppliersView"); h.grants.add("hrEmployeesView"); h.grants.add("hrPayrollView"); h.grants.add("hrAdvancesView");
    await caller().list(input);
    expect(h.executed[0].sql).not.toContain("`suppliers`"); expect(h.executed[0].sql).not.toContain("`hr_employees`");
  });
  it("rejects unauthorized nonparty related statements without source lookup", async () => {
    for (const key of ["debt:d", "supplier:s", "employee:e", "delivery:d", "maintenance:m", "installment:i", "unknown:x"])
      await expect(caller().related({ key })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.select).not.toHaveBeenCalled(); expect(h.requireParty).not.toHaveBeenCalled();
  });
  it("uses parent's exact party access guard on customer related only, never silently legacy-demotes", async () => {
    const { TRPCError } = await import("@trpc/server"); h.requireParty.mockRejectedValue(new TRPCError({ code: "NOT_FOUND" }));
    await expect(caller().related({ key: "customer:foreign" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.requireParty).toHaveBeenCalledWith(expect.anything(), expect.anything(), "customer:foreign", false);
    expect(h.select).not.toHaveBeenCalled();
  });
  it("propagates incomplete source errors instead of reporting fabricated zero totals", async () => {
    h.enabled = true;
    // The caller can distinguish failure from a truly empty completed directory.
    expect(compile(none).sql).toContain("NULL AS iqd");
    h.requireParty.mockRejectedValue(new Error("schema unavailable"));
    await expect(caller().related({ key: "party:a" })).rejects.toThrow("schema unavailable");
  });
});

describe('combined account directory', () => {
  it('opts in only on the directory and saved lists, leaving source filters strict', () => {
    for (const filter of ['all','favorites','recent']) {
      const data = partyBrowseInput.parse({ ...input, filter, includeUnlinked:true, keys:['debt:X'] });
      expect(compile(full,data).sql).not.toContain('b.review=0');
      if (filter !== 'all') expect(compile(full,data).params).toContain('debt:X');
    }
    for (const filter of ['review','debt','archived','supplier'])
      expect(partyBrowseInput.safeParse({...input,filter,includeUnlinked:true}).success).toBe(false);
  });
  it('counts the same combined rows and never selects balances by matching a single movement', () => {
    const data={...input,includeUnlinked:true,q:'ZZDESC9'};
    const page=compile(full,data), summary=compile(full,data,true);
    expect(page.params.slice(0,-2)).toEqual(summary.params);
    expect(summary.sql).toContain('COUNT(DISTINCT CASE WHEN b.review=1 THEN BINARY b.`key` END)');
    for(const query of [page,summary]) {
      expect(query.sql).toContain('IN (SELECT owner_key FROM debt_hits)');
      expect(query.sql).toContain('`debts`.`description`');
      expect(query.sql).toContain('dl.customer_id=dp.id');
      expect(query.sql).not.toMatch(/JOIN debt_hits/);
      expect(query.params).toContain('%zzdesc9%');
    }
  });
  it.each(['debt','all'])('gates description, historical name and normalized phone on %s',filter=>{
    const data={filter,q:'٠٧٧٠-۱۲۳'};
    expect(compile(none,data).sql).not.toContain('`debts`');
    const limited=compile({...none,debt:true},data);
    expect(limited.sql).toContain('`debts`.`description`');
    expect(limited.sql).not.toContain('customer_phone');
    expect(compile(full,data).params).toContain('%0770123%');
  });
});
