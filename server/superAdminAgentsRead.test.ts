import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { createSuperAdminAgentsRead } from "./superAdminAgentsRead";
import { refreshAgentReads } from "../client/src/lib/agentReadRefresh";
const runtime = vi.hoisted(() => ({ principal: null as any, db: null as any, active: true }));
vi.mock("./db", async () => ({ db: new Proxy({}, { get: (_, key) => (...args: any[]) => runtime.db[key](...args) }), schema: await import("../drizzle/schema"), queryCache: { get: async () => runtime.principal, set: vi.fn(), invalidate: vi.fn() }, CACHE_TTL: {}, metricsCollector: {} }));
vi.mock("./auth", () => ({ isSessionActive: async () => runtime.active, credentialVersion: () => "synthetic", credentialsMatch: (a: string, b: string) => a === b }));
import { router } from "./trpc";
import { superAdminAgentsReadProcedures, agentAssignedRequestsInput } from "./superAdminAgentsReadProcedures";
const protectedRouter = router(superAdminAgentsReadProcedures);
function fixture(responses: any[][]) {
  const queries: any[] = [];
  const dialect = new MySqlDialect();
  const db: any = { transaction: async (fn: any, options: any) => { queries.push({ transaction: options }); return fn(db); }, select: (fields: any) => {
    const record: any = { fields }; const chain: any = {};
    for (const method of ["from", "where", "orderBy", "groupBy", "leftJoin", "innerJoin", "limit", "offset"]) chain[method] = (...args: any[]) => { record[method] = method === "from" ? getTableName(args[0]) : method === "where" ? dialect.sqlToQuery(args[0]) : args; return chain; };
    chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => { queries.push(record); const next = responses.shift(); if (!next) throw Error("synthetic read failure"); return next; }).then(resolve, reject); return chain;
  } };
  return { db, queries };
}
beforeEach(() => { runtime.active = true; runtime.principal = { userId: "admin-one", role: "admin", storeId: "synthetic", credentialVersion: "synthetic" }; vi.stubEnv("MILON_RENEWAL_REQUESTS", "1"); });
describe("Batch 4 agent reads", () => {
  it("uses two bounded selects, distinct stores and keeps a zero agent and last row; never exposes hash", async () => {
    const data = fixture([[{ id: "first", password: "secret", name: "First" }, { id: "last", password: "secret", name: "Last" }], [{ agentId: "first", count: "2" }]]);
    const result = await createSuperAdminAgentsRead(data.db, () => true).listAgents();
    expect(result).toEqual([{ id: "first", name: "First", clientCount: 2 }, { id: "last", name: "Last", clientCount: 0 }]);
    expect(data.queries).toHaveLength(2); expect(data.queries[1].groupBy).toBeDefined();
    expect(new MySqlDialect().sqlToQuery(data.queries[1].fields.count).sql).toContain("count(distinct");
  });
  it("preserves cumulative earnings and remittance independently without financial writes", async () => {
    const data = fixture([[{ totalAgents: "2", activeAgents: "1", totalPendingCommissions: "500.25", totalAgentCumulativeEarnings: "200.50" }], [{ total: "700.75" }]]);
    const result = await createSuperAdminAgentsRead(data.db, () => true).agentStats();
    expect(result).toMatchObject({ totalAgents: 2, activeAgents: 1, totalPendingCommissions: "500.25", totalAgentCumulativeEarnings: "200.50" }); expect(data.queries).toHaveLength(2);
  });
  it("fails missing agent rather than returning an empty ledger; rejects a failed read", async () => {
    await expect(createSuperAdminAgentsRead(fixture([[]]).db, () => true).agentDetails("absent")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createSuperAdminAgentsRead(fixture([]).db, () => true).listAgents()).rejects.toThrow("synthetic read failure");
  });
  it("request OFF makes no request read while ledger still works", async () => {
    const data = fixture([[{ id: "first", password: "hidden" }], []]); const reads = createSuperAdminAgentsRead(data.db, () => false);
    expect(await reads.assignedRequests({ agentId: "first", offset: 0, limit: 20 })).toEqual({ enabled: false, items: [], total: 0, nextOffset: null }); expect(data.queries).toHaveLength(0);
    expect((await reads.agentDetails("first")).commissions).toEqual([]);
  });
  it("uses same valid-assignment scope for count/page and reaches last row after page one", async () => {
    const data = fixture([[{ total: 21 }], [{ id: "last", reference: "LAB-21" }]]);
    const result = await createSuperAdminAgentsRead(data.db, () => true).assignedRequests({ agentId: "agent-one", offset: 20, limit: 20 });
    expect(result.nextOffset).toBeNull(); expect(result.items[0].id).toBe("last");
    expect(data.queries[1].where).toEqual(data.queries[2].where); expect(data.queries[2].offset).toEqual([20]);
    expect(data.queries[1].where.params).toContain("agent-one"); expect(data.queries[1].where.sql).toContain("agent_commissions");
    expect(data.queries[0].transaction).toEqual({ isolationLevel: "repeatable read", accessMode: "read only" });
  });
  it("preserves live-session admin check; denies employee, agent role, expired session, anonymous and changed account", async () => {
    runtime.db = fixture([[]]).db;
    const caller = (user: any) => protectedRouter.createCaller({ req: { headers: {} } as any, res: {} as any, user });
    const admin = { ...runtime.principal, name: "Synthetic" };
    expect(await caller(admin).listAgents()).toEqual([]);
    for (const role of ["user", "store_admin", "agent"]) { runtime.principal = { ...admin, role }; await expect(caller({ ...admin, role }).listAgents()).rejects.toMatchObject({ code: "FORBIDDEN" }); }
    runtime.principal = admin; runtime.active = false; await expect(caller(admin).listAgents()).rejects.toMatchObject({ code: "UNAUTHORIZED" }); runtime.active = true;
    await expect(caller(null).listAgents()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller({ ...admin, role: "user" }).listAgents()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("bounds and validates pagination; independently refreshes all four reads if one fails", async () => {
    for (const patch of [{ limit: 51 }, { offset: -1 }, { limit: 0 }, { storeId: "foreign" }]) expect(agentAssignedRequestsInput.safeParse({ agentId: "a", ...patch }).success).toBe(false);
    const calls = [vi.fn(async () => { throw Error("offline"); }), vi.fn(async () => null), vi.fn(async () => null), vi.fn(async () => null)];
    const result = await refreshAgentReads({ superAdmin: { listAgents: { invalidate: calls[0] }, agentStats: { invalidate: calls[1] }, agentDetails: { invalidate: calls[2] }, agentAssignedRequests: { invalidate: calls[3] } } });
    expect(result.map(r => r.status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled"]); calls.forEach(call => expect(call).toHaveBeenCalledTimes(1));
  });
});
