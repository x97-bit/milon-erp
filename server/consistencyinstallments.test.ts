import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { customerDirectorySearchSchema } from "../shared/customerDirectory";
import { customerDirectoryRouter } from "./customerDirectoryRouter";
import { unassignedParties } from "./accountAlias";

const h = vi.hoisted(() => ({
  parties: [] as any[], customers: [] as any[], exact: 0,
  denied: new Set<string>(), reads: [] as any[], select: vi.fn(),
}));
// No connection, session, or financial mutation: only the real search procedure
// and query construction run against a bounded synthetic reader.
vi.mock("./db", async () => ({ db: { select: h.select }, schema: await import("../drizzle/schema") }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, liveSessionProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: unknown, key: string) => !h.denied.has(key),
  requireAnyPermission: () => ({ next }: any) => next(),
}));
const account = (n: number) => ({ id: `party-${n}`, name: `مجموعة أقساط ${n}`, code: `A-${n}`, phone: null, version: 1 });
const customer = (n: number) => ({ id: `customer-${n}`, name: `مجموعة أقساط عميل ${n}`, publicCode: `C-${n}`, phone: null });
const caller = () => customerDirectoryRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "fixture", storeId: "A", role: "user", name: "Fixture" } });
const search = (extra = {}) => caller().search({ query: "مجموعة أقساط", scope: "installment", ...extra });
const rights = { store: "A", phone: true, manage: true, delivery: false, employee: false };
const dialect = new MySqlDialect();

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("MILON_UNIFIED_PARTIES", "read");
  h.parties = Array.from({ length: 7 }, (_, n) => account(n + 1));
  h.customers = []; h.exact = 0; h.denied.clear(); h.reads = [];
  h.select.mockReset().mockImplementation((fields: any) => {
    const read: any = { fields, offset: 0 };
    const chain: any = {
      from(table: any) { read.table = getTableName(table); return chain; },
      where(condition: any) { read.where = dialect.sqlToQuery(condition); return chain; },
      orderBy(...columns: any[]) { read.order = columns; return chain; },
      limit(limit: number) { read.limit = limit; return chain; },
      offset(offset: number) { read.offset = offset; return chain; },
      then(resolve: any, reject: any) {
        h.reads.push(read);
        const rows = read.table === "stores" ? [{ id: "A" }] : read.table === "xm_parties" ? h.parties : "total" in fields ? [{ total: h.exact }] : h.customers;
        return Promise.resolve(rows.slice(read.offset, read.limit === undefined ? undefined : read.offset + read.limit)).then(resolve, reject);
      },
    };
    return chain;
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("B4 independent unlinked customer search continuation", () => {
  it("returns six then the seventh with no profiles and a separate lookahead flag", async () => {
    const first = await search();
    expect(first).toMatchObject({ items: [], hasMore: false, unlinkedHasMore: true });
    expect(first.unlinked?.map(x => x.id)).toEqual(h.parties.slice(0, 6).map(x => x.id));
    const next = await search({ unlinkedOffset: 6 });
    expect(next).toMatchObject({ items: [], hasMore: false, unlinked: [account(7)], unlinkedHasMore: false });
    const reads = h.reads.filter(x => x.table === "xm_parties");
    expect(reads.map(x => [x.limit, x.offset])).toEqual([[7, 0], [7, 6]]);
    expect(reads[0].order).toHaveLength(2);
    expect(Object.keys(reads[0].fields)).toEqual(["id", "name", "code", "version", "phone"]);
  });

  it("keeps both offsets independent in mixed pages without skipping account rows", async () => {
    h.customers = Array.from({ length: 41 }, (_, n) => customer(n + 1)); h.exact = 2;
    const first = await search();
    const customerNext = await search({ offset: 20 });
    const accountNext = await search({ offset: 20, unlinkedOffset: 6 });
    expect(first.items).toEqual(h.customers.slice(0, 20));
    expect(first).toMatchObject({ hasMore: true, exactNameCount: 2, unlinkedHasMore: true });
    expect(customerNext.items).toEqual(h.customers.slice(20, 40));
    expect(customerNext.unlinked).toEqual(first.unlinked);
    expect(accountNext.items).toEqual(customerNext.items);
    expect(accountNext.unlinked).toEqual([account(7)]);
    expect(accountNext.exactNameCount).toBe(2);
    const last = await search({ offset: 40, unlinkedOffset: 6 });
    expect(last.items).toEqual([customer(41)]); expect(last.hasMore).toBe(false);
    expect(last.unlinked).toEqual([account(7)]);
  });

  it.each([0, 6])("does not advertise a next account page for exactly %i matches", async count => {
    h.parties = h.parties.slice(0, count);
    expect(await search()).toMatchObject({ unlinked: h.parties, unlinkedHasMore: false, items: [], hasMore: false });
  });

  it("returns an exhausted page, retaining profiles and the ability to request page zero", async () => {
    h.customers = [customer(1)];
    expect(await search({ unlinkedOffset: 12 })).toMatchObject({ unlinked: [], unlinkedHasMore: false, items: h.customers });
    expect((await search()).unlinked).toHaveLength(6);
  });

  it("preserves tenant, archive, physical-role exclusions, ordering and escaped prefix SQL", async () => {
    await unassignedParties({ select: h.select } as any, rights, "مجموعة%_!", 6);
    const read = h.reads[0];
    expect(read.where.sql).toContain("`xm_parties`.`store_id` = ?");
    expect(read.where.sql).toContain("`xm_parties`.`archived` = ?");
    expect(read.where.sql).toContain("l.role IN ('customer','employee','delivery')");
    expect(read.where.sql).toContain("h.role='employee'");
    expect(read.where.sql).toContain("h.role='delivery'");
    expect(read.where.params).toContain("A");
    expect(read.where.params).toContain("مجموعة!%!_!!%");
    expect([read.limit, read.offset]).toEqual([7, 6]);
  });

  it.each(["salesAdd", "accountingManage"])("does not read accounts when %s is denied", async permission => {
    h.denied.add(permission); h.customers = [customer(1)];
    expect(await search({ unlinkedOffset: 6 })).toMatchObject({ items: h.customers, unlinked: [], unlinkedHasMore: false });
    expect(h.reads.some(x => x.table === "xm_parties")).toBe(false);
  });

  it.each(["", "0"])("keeps unified OFF customer pages working without a party-table query (%s)", async flag => {
    vi.stubEnv("MILON_UNIFIED_PARTIES", flag); h.customers = [customer(1)];
    const result = await search({ unlinkedOffset: 6 });
    expect(result).toMatchObject({ items: h.customers, hasMore: false, unlinkedHasMore: false });
    expect(result.unlinked).toBeUndefined();
    expect(h.reads.some(x => x.table === "xm_parties")).toBe(false);
  });

  it("does not query accounts without accounting read and does not expand installment permissions", async () => {
    h.denied.add("accountingView");
    expect(await search()).toMatchObject({ unlinkedHasMore: false });
    expect(h.reads.some(x => x.table === "xm_parties")).toBe(false);
    h.reads = []; h.denied.add("installmentsManage");
    await expect(search()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.reads).toEqual([]);
  });

  it("keeps directory OFF fail-closed before any reader access", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(search({ unlinkedOffset: 6 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.select).not.toHaveBeenCalled();
  });

  it("accepts independent bounded offsets, existing inputs, and rejects extra grants/tenant input", () => {
    expect(customerDirectorySearchSchema.parse({ query: "x", offset: 20 })).toEqual({ query: "x", offset: 20 });
    expect(customerDirectorySearchSchema.safeParse({ query: "x", offset: 20, unlinkedOffset: 6 }).success).toBe(true);
    for (const unlinkedOffset of [-1, 0.5, 100001]) expect(customerDirectorySearchSchema.safeParse({ query: "x", unlinkedOffset }).success).toBe(false);
    expect(customerDirectorySearchSchema.safeParse({ query: "x", unlinkedOffset: 100000 }).success).toBe(true);
    expect(customerDirectorySearchSchema.safeParse({ query: "x", storeId: "B" }).success).toBe(false);
  });
});
