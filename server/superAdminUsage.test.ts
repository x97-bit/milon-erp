import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { readUsageDetails, readUsagePage, usageInput } from "./superAdminUsage";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const summary = { totalStores: "100", totalSales: "210", totalInventory: "90", totalUsers: "60", maxSales: "15", maxInventory: "10", matchedCount: "100" };
const row = { ...summary, storeId: "zero", storeName: "Zero store", sales: "0", inventory: "0", users: "0", globalRank: "100" };

describe("bounded usage service", () => {
  it("uses one query and returns global totals/maxima/rank even on the final page", async () => {
    const execute = vi.fn(async () => [[row], []]);
    const data = await readUsagePage(execute, { page: 4 }, () => new Date("2026-12-09T22:00:00Z"));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(data.stores).toEqual([{ storeId: "zero", storeName: "Zero store", sales: 0, inventory: 0, users: 0, rank: 100 }]);
    expect(data.totals).toEqual({ stores: 100, sales: 210, inventory: 90, users: 60 });
    expect(data.maxima).toEqual({ sales: 15, inventory: 10 });
    expect(data.updatedAt).toBe("2026-12-09T22:00:00.000Z");
    const q = new MySqlDialect().sqlToQuery(execute.mock.calls[0][0]);
    expect(q.params.slice(-2)).toEqual([25, 75]);
    expect(q.sql).toContain("ROW_NUMBER() OVER");
    expect(q.sql).toContain("LEFT JOIN");
  });
  it("retains successful totals on a page beyond the end without inventing a store", async () => {
    const data = await readUsagePage(async () => [[{ ...summary, storeId: null }]], { page: 9 });
    expect(data.stores).toEqual([]); expect(data.matchedCount).toBe(100); expect(data.totals.stores).toBe(100);
  });
  it("escapes search wildcards and binds rather than interpolates the query", async () => {
    const execute = vi.fn(async () => [[{ ...summary, storeId: null, matchedCount: 0 }]]);
    const data = await readUsagePage(execute, { search: "_%!' OR 1=1" });
    const q = new MySqlDialect().sqlToQuery(execute.mock.calls[0][0]);
    expect(q.params[0]).toBe("%!_!%!!' OR 1=1%");
    expect(q.sql).not.toContain("OR 1=1"); expect(data.matchedCount).toBe(0); expect(data.totals.stores).toBe(100);
  });
  it.each([{ page: 0 }, { pageSize: 101 }, { pageSize: 0 }, { page: 1.5 }, { search: "x".repeat(101) }])("rejects unbounded/malformed input %j before executing", async input => {
    const execute = vi.fn(); await expect(readUsagePage(execute, input)).rejects.toThrow(); expect(execute).not.toHaveBeenCalled();
  });
  it("does not convert database failure or malformed results into empty activity", async () => {
    await expect(readUsagePage(async () => { throw new Error("socket failure"); }, {})).rejects.toThrow("socket failure");
    await expect(readUsagePage(async () => [], {})).rejects.toThrow("Invalid usage");
    await expect(readUsagePage(async () => [[{ ...summary, totalStores: "bad" }]], {})).rejects.toThrow("Invalid usage count");
  });
  it("distinguishes missing store from a real zero-activity store in details", async () => {
    await expect(readUsageDetails(async () => [[]], "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(readUsageDetails(async () => [[{ ...row, suppliers: 0, maintenance: 0 }]], "zero")).resolves.toMatchObject({ sales: 0, inventory: 0, users: 0 });
  });
  it("keeps backward compatible empty input bounded", () => {
    expect(usageInput.parse({})).toEqual({ search: "", page: 1, pageSize: 25 });
  });
});

const auth = vi.hoisted(() => ({ live: null as any, execute: vi.fn(), select: vi.fn() }));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: auth.select, execute: auth.execute },
  queryCache: { get: vi.fn(async () => null), set: vi.fn(), invalidate: vi.fn() }, CACHE_TTL: {},
}));
const { router, superAdminProcedure } = await import("./trpc");
// Compile only the CURRENT real usage procedure, not unrelated shared router modules.
const routerSource = readFileSync(new URL("./superAdminRouter.ts", import.meta.url), "utf8");
const procedureSource = routerSource.split("// ==================== USAGE STATS ====================")[1]
  .split("// ==================== SUBSCRIPTION PLAN GOVERNANCE")[0];
const runtime = transformSync(`const result = router({${procedureSource}});`, { loader: "ts", target: "es2022" }).code;
const protectedUsage = new Function("router", "superAdminProcedure", "usageInput", "readUsagePage", "readUsageDetails", "db", `${runtime};return result;`)
  (router, superAdminProcedure, usageInput, readUsagePage, readUsageDetails, { execute: auth.execute });
function caller(role: string | null, headers = false) {
  return protectedUsage.createCaller({ req: headers ? { headers: {} } : {}, res: {}, user: role ? { userId: "synthetic-admin", storeId: "lab", name: "Lab", role } : null } as any);
}
describe("existing usage authorization middleware", () => {
  it.each(["user", "store_admin", "agent"])("denies %s before usage SQL", async role => {
    auth.execute.mockClear(); await expect(caller(role).getUsageStats({})).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(auth.execute).not.toHaveBeenCalled();
  });
  it("denies expired identity before usage SQL", async () => {
    auth.execute.mockClear(); await expect(caller(null).getUsageStats({})).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(auth.execute).not.toHaveBeenCalled();
  });
  it("allows the existing platform admin read without introducing a subscription policy", async () => {
    auth.execute.mockResolvedValue([[row]]); await expect(caller("admin").getUsageStats({})).resolves.toMatchObject({ totals: { stores: 100 } });
  });
  it("rechecks HTTP principal and refuses a changed account role before usage SQL", async () => {
    auth.execute.mockClear();
    const chain: any = {}; chain.from = () => chain; chain.leftJoin = () => chain; chain.where = () => chain;
    chain.limit = async () => [{ userId: "synthetic-admin", storeId: "lab", role: "user", isActive: true, storeActive: true }];
    auth.select.mockReturnValue(chain);
    await expect(caller("admin", true).getUsageStats({})).rejects.toBeDefined(); expect(auth.execute).not.toHaveBeenCalled();
  });
});
