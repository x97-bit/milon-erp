import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { SQL } from "drizzle-orm";

const h = vi.hoisted(() => ({
  permissions: {} as Record<string, boolean>,
  workflow: true,
  activation: true,
  rollout: JSON.stringify({ version: "xm-unified-read-v1", stores: ["store-a"], exclude: [], deliveryCheck: false }),
  replies: [] as any[][],
  queries: [] as { sql: string; params: unknown[] }[],
  snapshots: [] as unknown[],
  storeReads: 0,
}));
const dialect = new MySqlDialect();
vi.mock("node:fs", () => ({ readFileSync: (path: URL) => {
  const name = String(path);
  if (name.endsWith("/.xm-party-v1-active")) return h.activation ? "xm-party-v1" : "off";
  if (name.endsWith("/.xm-unified-read-v1")) return h.rollout;
  throw new Error("Unexpected filesystem access in isolated delivery test");
} }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => h.workflow }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryWritesEnabled: () => false }));
vi.mock("./db", async () => {
  const executor = {
    execute: async (query: SQL) => {
      h.queries.push(dialect.sqlToQuery(query));
      if (!h.replies.length) throw new Error("Unexpected SQL in isolated delivery test");
      return [h.replies.shift()];
    },
    select: () => {
      h.storeReads++;
      let store: unknown;
      const q: any = {
        from: () => q,
        where: (predicate: SQL) => { store = dialect.sqlToQuery(predicate).params[0]; return q; },
        limit: () => Promise.resolve(store === "store-a" || store === "store-b" ? [{ id: store }] : []),
      };
      return q;
    },
  };
  return { schema: await import("../drizzle/schema"), db: {
    ...executor,
    transaction: async (fn: any, options: unknown) => { h.snapshots.push(options); return fn(executor); },
  } };
});
// The route, input validation, access(), real rollout gate and emitted SQL run
// here. Authentication/subscriptions and row execution are isolated adapters;
// the synthetic MySQL probe separately exercises the complete real API.
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return {
    userHasPermission: async (_user: unknown, key: string) => h.permissions[key] === true,
    requirePermission: (...keys: string[]) => t.middleware(({ ctx, next }) => {
      if (!keys.every(key => h.permissions[key])) throw new TRPCError({ code: "FORBIDDEN" });
      return next({ ctx });
    }),
    requireAnyPermission: (...keys: string[]) => t.middleware(({ ctx, next }) => {
      if (!keys.some(key => h.permissions[key])) throw new TRPCError({ code: "FORBIDDEN" });
      return next({ ctx });
    }),
  };
});
vi.mock("./unifiedRole", async () => ({ addRoleSchema: (await import("zod")).z.object({}), createRole: () => { throw Error("No mutation allowed"); } }));
vi.mock("./unifiedStatement", async () => ({ statementSchema: (await import("zod")).z.object({}), readStatement: vi.fn() }));
vi.mock("./unifiedHistory", async () => ({ historySchema: (await import("zod")).z.object({}), readHistory: vi.fn() }));
vi.mock("./unifiedReview", async () => ({ reviewSchema: (await import("zod")).z.object({}), readReview: vi.fn() }));

import { unifiedRouter } from "./unifiedRouter";
import { isUnifiedOn } from "./unifiedGate";
const ctx = (storeId = "store-a") => ({ req: {} as any, res: {} as any, user: { userId: "collector-a", role: "user" as const, name: "Isolated collector", storeId } });
const caller = (store = "store-a") => unifiedRouter.createCaller(ctx(store));
const input = { q: "شركة توصيل", context: "delivery-settlement" as const };
const card = { id: "party-a", name: "شركة توصيل", kind: "company", code: "XM-A", version: 1, phone: null };
const link = (usable = 1, inactive = 1) => ({ partyId: card.id, role: "delivery", sourceKey: "delivery:carrier-a", name: card.name, usable, inactive });
function respond(links = [link()]) { h.replies.push([card], links); }
function firstSQL() { return h.queries[0].sql; }

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("MILON_UNIFIED_PARTIES", "read");
  h.workflow = true; h.activation = true;
  h.rollout = JSON.stringify({ version: "xm-unified-read-v1", stores: ["store-a"], exclude: [], deliveryCheck: false });
  h.permissions = { accountingView: true, accountingManage: true, salesView: true };
  h.replies = []; h.queries = []; h.snapshots = []; h.storeReads = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("B6: explicit read-only delivery settlement lookup", () => {
  it("selects the linked inactive IQD-balance company and marks it settlement-only", async () => {
    respond();
    const result = await caller().search(input);
    expect(result.items).toEqual([{ ...card, links: [{ role: "delivery", sourceKey: "delivery:carrier-a", name: card.name }], deliveryInactive: true }]);
    expect(firstSQL()).toContain("s.pending_balance_dinar<>0");
    expect(firstSQL()).toContain("AND p.kind=?");
    expect(h.queries[0].params).toContain("company");
    expect(firstSQL()).toContain("BINARY l.source_key=BINARY CONCAT");
    expect(h.queries[1].sql).toContain("(s.is_active=0)");
    expect(h.snapshots).toEqual([{ isolationLevel: "repeatable read" }]);
  });
  it("requires a balance for active companies too and preserves active labels", async () => {
    respond([link(1, 0)]);
    expect((await caller().search(input)).items[0].deliveryInactive).toBe(false);
    expect(firstSQL()).toContain("s.pending_balance_dinar<>0");
  });
  it("keeps ordinary delivery/new-order lookup active-only with no inactive metadata", async () => {
    respond([link(0)]);
    const result = await caller().search({ q: input.q, role: "delivery", kind: "company" });
    expect(firstSQL()).toContain("s.is_active=1");
    expect(firstSQL()).not.toContain("pending_balance_dinar");
    expect(result.items[0].links).toEqual([]);
    expect(result.items[0]).not.toHaveProperty("deliveryInactive");
  });
  it("does not expand general lookup or the role-creation source picker", async () => {
    respond([link(0)]);
    expect((await caller().search({ q: input.q })).items[0].links).toEqual([]);
    expect(h.queries.map(q => q.sql).join(" ")).not.toContain("pending_balance_dinar");
    await expect(caller().sources({ ...input, role: "delivery" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("revalidates settlement eligibility on exact selection instead of bypassing balance checks", async () => {
    respond();
    expect((await caller().byId({ id: card.id, context: input.context })).links[0].sourceKey).toBe("delivery:carrier-a");
    expect(firstSQL()).toContain("s.pending_balance_dinar<>0");
    expect(firstSQL()).toContain("BINARY p.id=BINARY");
    h.replies.push([]);
    await expect(caller().byId({ id: card.id, context: input.context })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("preserves historical byId compatibility without authorizing a new selection", async () => {
    respond([link(0)]);
    expect((await caller().byId({ id: card.id })).links).toHaveLength(1);
    expect(firstSQL()).not.toContain("pending_balance_dinar");
  });
  it.each(["accountingView", "accountingManage", "salesView"])("does not bypass missing %s", async permission => {
    h.permissions[permission] = false;
    await expect(caller().search(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().byId({ id: card.id, context: input.context })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.queries).toEqual([]);
  });
  it("retains store scope and hidden employee/delivery role guards before pagination", async () => {
    h.replies.push([]);
    expect((await caller("store-b").search(input)).items).toEqual([]);
    expect(firstSQL()).toContain("p.store_id=? AND p.archived=0");
    expect(firstSQL()).toContain("h.role='employee'");
    expect(firstSQL()).toContain("l.store_id=p.store_id");
    expect(h.queries[0].params[0]).toBe("store-b");
    expect(firstSQL().indexOf("h.role='employee'")).toBeLessThan(firstSQL().indexOf("LIMIT"));
    h.permissions.salesView = false;
    h.replies.push([]);
    await caller().search({ q: input.q });
    expect(h.queries.at(-1)?.sql).toContain("h.role='delivery'");
  });
  it.each([
    { ...input, role: "supplier" }, { ...input, kind: "person" },
    { ...input, context: "historical" }, { ...input, includeInactive: true },
  ])("rejects broad/invalid context %j", async request => {
    await expect(caller().search(request as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.queries).toEqual([]);
  });
  it("keeps gate OFF compatible without touching unified tables", async () => {
    vi.stubEnv("MILON_UNIFIED_PARTIES", "0");
    expect(await caller().capabilities()).toEqual({ enabled: false, write: false, roles: [], visible: [] });
    await expect(caller().search(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.queries).toEqual([]); expect(h.storeReads).toBe(0);
  });
  it("works with the actual production read-only rollout, without extended/write activation", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MILON_UNIFIED_PARTIES", "1");
    expect(isUnifiedOn()).toBe(false);
    expect(isUnifiedOn("store-a", "read")).toBe(true);
    expect(isUnifiedOn("store-a", "delivery-check")).toBe(false);
    expect(await caller().capabilities()).toMatchObject({ enabled: true, write: false, roles: [], visible: ["customer", "delivery"] });
    respond();
    expect((await caller().search(input)).items[0].deliveryInactive).toBe(true);
    expect(h.queries.map(q => q.sql).join(" ")).not.toContain("secondary_phone");
    expect(h.queries.every(q => q.sql.startsWith("SELECT"))).toBe(true);
  });
  it.each(["activation", "excluded", "malformed", "unselected"])("fails closed on production %s rollout", async scenario => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MILON_UNIFIED_PARTIES", "1");
    if (scenario === "activation") h.activation = false;
    if (scenario === "excluded") h.rollout = JSON.stringify({ version: "xm-unified-read-v1", stores: "*", exclude: ["store-a"], deliveryCheck: false });
    if (scenario === "malformed") h.rollout = "{}";
    if (scenario === "unselected") h.rollout = JSON.stringify({ version: "xm-unified-read-v1", stores: ["store-b"], exclude: [], deliveryCheck: false });
    await expect(caller().search(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.queries).toEqual([]); expect(h.storeReads).toBe(0);
  });
});
