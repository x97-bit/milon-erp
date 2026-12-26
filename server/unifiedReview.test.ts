import { beforeEach, describe, expect, it, vi } from "vitest";
import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Access, Tx } from "./unifiedDirectory";
import type { TRPCContext } from "./trpc";

const h = vi.hoisted(() => ({
  manage: true, denied: false,
  visible: { customer: true, supplier: true, employee: false, delivery: false },
  phone: false, debt: true,
  results: [] as Record<string, unknown>[][],
  queries: [] as { sql: string; params: unknown[] }[],
  permissions: [] as string[],
}));
const dialect = new MySqlDialect();
vi.mock("./unifiedDirectory", () => ({
  authorized: vi.fn(async () => {
    if (h.denied) throw new Error("FORBIDDEN");
    return { storeId: "store-a", rights: {
      enabled: true, write: false, deliverySettlement: false, roles: [], visible: h.visible, phone: h.phone,
      can: { sale: false, maintenance: false, debt: h.debt, installment: false,
        supplier: h.visible.supplier, delivery: h.visible.delivery, voucher: true },
    } satisfies Access };
  }),
  rows: async (_tx: Tx, query: SQL) => {
    h.queries.push(dialect.sqlToQuery(query));
    const result = h.results.shift();
    if (!result) throw new Error("Unexpected SELECT");
    return result;
  },
}));
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: TRPCContext["user"], key: string) => {
    h.permissions.push(key); return h.manage;
  },
}));
vi.mock("./partyAccess", () => ({ partyDenied: () => { throw new Error("FORBIDDEN"); } }));
const { readReview, reviewSchema } = await import("./unifiedReview");
const { authorized } = await import("./unifiedDirectory");
const tx = {} as Tx;
const ctx = { req: {}, res: {}, user: { userId: "actor-a", storeId: "store-a", role: "user", name: "Test" } } as unknown as TRPCContext;
const counts = () => [[{ total: "4" }], [{ total: "2" }], [{ total: "1" }], [{ total: "3" }]];
const pair = (id: string) => ({ id, name: "Central", code: "A-1", sourceKey: null,
  otherId: "peer-" + id, otherName: "Peer", otherCode: "A-2" });
beforeEach(() => {
  h.manage = true; h.denied = false; h.phone = false; h.debt = true;
  h.visible = { customer: true, supplier: true, employee: false, delivery: false };
  h.results = []; h.queries = []; h.permissions = []; vi.clearAllMocks();
});

describe("unified review read-only security", () => {
  it("validates strict bounded pagination and section", () => {
    expect(reviewSchema.parse({})).toEqual({ page: 1, limit: 20, section: "similar" });
    for (const input of [{ page: 0 }, { page: 1.5 }, { limit: 51 }, { page: 1000001 },
      { section: "employee" }, { storeId: "other" }]) expect(reviewSchema.safeParse(input).success).toBe(false);
  });
  it("requires accountingManage even when called without the router middleware", async () => {
    h.manage = false;
    await expect(readReview(tx, ctx, reviewSchema.parse({}))).rejects.toThrow("FORBIDDEN");
    expect(authorized).toHaveBeenCalledWith(tx, ctx);
    expect(h.permissions).toEqual(["accountingManage"]);
    expect(h.queries).toEqual([]);
  });
  it("fails closed on the existing unified/store authorization", async () => {
    h.denied = true;
    await expect(readReview(tx, ctx, reviewSchema.parse({}))).rejects.toThrow("FORBIDDEN");
    expect(h.queries).toEqual([]);
  });
  it.each(["customer", "supplier", "debt"] as const)("denies the %s section without source visibility", async section => {
    if (section === "debt") h.debt = false; else h.visible[section] = false;
    await expect(readReview(tx, ctx, reviewSchema.parse({ section }))).rejects.toThrow("FORBIDDEN");
    expect(h.queries).toEqual([]);
  });
  it("counts and pages pairs with hidden-role exclusions on both identities; filters linked sources", async () => {
    h.results = [...counts(), [pair("p-1"), pair("p-2")], [
      { partyId: "p-1", role: "customer", sourceKey: "customer:c-1", name: "Customer" },
    ]];
    const result = await readReview(tx, ctx, reviewSchema.parse({ limit: 1, page: 3 }));
    expect(result.counts).toEqual({ similar: 4, customer: 2, supplier: 1, debt: 3 });
    expect(result.items).toHaveLength(1); expect(result.more).toBe(true);
    expect(result.items[0].links).toEqual([{ role: "customer", sourceKey: "customer:c-1", name: "Customer" }]);
    for (const query of [h.queries[0], h.queries[4]]) {
      expect(query.sql).toContain("hidden.store_id=`p`.store_id");
      expect(query.sql).toContain("hidden.store_id=`peer`.store_id");
      expect(query.params.filter(value => value === "employee")).toHaveLength(2);
      expect(query.params.filter(value => value === "delivery")).toHaveLength(2);
      expect(query.sql).not.toContain("p.phone");
    }
    expect(h.queries[4].params.slice(-2)).toEqual([2, 2]);
    const links = h.queries[5];
    expect(links.sql).not.toMatch(/hr_employees|delivery_companies/);
    expect(links.params).not.toContain("p-2");
    expect(links.params).not.toContain("employee");
    for (const query of h.queries) {
      expect(query.sql.trim()).toMatch(/^SELECT /);
      expect(query.params).toContain("store-a");
      expect(query.sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|salary|amount|email|address|note|customer_phone)\b/i);
    }
  });
  it("does not count inaccessible stores/sources and returns null rather than a hidden count", async () => {
    h.visible.customer = false; h.visible.supplier = false; h.debt = false;
    h.results = [[{ total: 0 }], []];
    const result = await readReview(tx, ctx, reviewSchema.parse({}));
    expect(result.counts).toEqual({ similar: 0, customer: null, supplier: null, debt: null });
    expect(result.items).toEqual([]); expect(result.more).toBe(false);
    expect(h.queries).toHaveLength(2);
  });
  it("permits explicit HR/delivery visibility and phone similarity only with the corresponding rights", async () => {
    h.visible.employee = true; h.visible.delivery = true; h.phone = true;
    h.results = [...counts(), [pair("p-1")], []];
    await readReview(tx, ctx, reviewSchema.parse({}));
    expect(h.queries[0].sql).not.toContain("hidden.role");
    expect(h.queries[0].sql).toContain("BINARY peer.phone=BINARY p.phone");
    expect(h.queries[5].sql).toContain("s.is_archived=0");
    expect(h.queries[5].sql).toContain("s.is_active=1");
  });
  it.each(["customer", "supplier", "debt"] as const)("returns %s source references without inventing central IDs or money", async section => {
    h.results = [...counts(), [{ id: "source-1", name: "Source", code: "S-1", sourceKey: section + ":source-1",
      otherId: null, otherName: null, otherCode: null }]];
    const result = await readReview(tx, ctx, reviewSchema.parse({ section, limit: 1 }));
    expect(result.items[0]).toEqual({ id: "source-1", name: "Source", code: "S-1", sourceKey: section + ":source-1", other: null, links: [] });
    expect(result.more).toBe(false); expect(h.queries).toHaveLength(5);
    expect(h.queries[4].sql).toContain("NOT EXISTS");
    if (section === "debt") {
      expect(h.queries[4].sql).toContain("s.store_id=d.store_id");
      expect(h.queries[4].sql).toContain("BINARY s.id=BINARY d.customer_profile_id");
      expect(h.queries[4].sql).not.toMatch(/total_amount|remaining_amount|paid_amount|customer_phone/);
    }
  });
  it("rejects malformed aggregate results rather than returning invalid counts", async () => {
    h.results = [[{ total: "not-a-number" }]];
    await expect(readReview(tx, ctx, reviewSchema.parse({}))).rejects.toThrow("Invalid review count");
  });
});
