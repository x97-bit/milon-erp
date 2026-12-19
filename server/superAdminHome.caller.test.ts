import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  queue: [] as any[],
  session: vi.fn(),
  matches: vi.fn(),
  cache: vi.fn(),
  failure: null as Error | null,
}));
vi.mock("./db", async () => ({
  db: { select: mocks.select },
  schema: await import("../drizzle/schema"),
  queryCache: { get: mocks.cache, set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: {},
  metricsCollector: {},
}));
vi.mock("./auth", () => ({
  credentialVersion: vi.fn(),
  credentialsMatch: mocks.matches,
  isSessionActive: mocks.session,
}));
vi.mock("./platformIdentity", () => ({
  isPinnedPlatformOwner: () => false,
  platformAccountGuardsEnabled: () => false,
}));
import { router } from "./trpc";
import { superAdminHomeProcedures } from "./superAdminHomeProcedures";
const homeRouter = router(superAdminHomeProcedures);
function context(role: string | null, headers = false): any {
  return {
    req: headers ? { headers: {} } : {},
    res: {},
    user: role
      ? {
          userId: "synthetic-admin",
          storeId: "synthetic",
          role,
          name: "Synthetic",
          credentialVersion: "synthetic-version",
        }
      : null,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue = [];
  mocks.failure = null;
  mocks.cache.mockResolvedValue(null);
  mocks.session.mockResolvedValue(true);
  mocks.matches.mockReturnValue(true);
  mocks.select.mockImplementation(() => {
    const rows = mocks.queue.shift() ?? [];
    const chain: any = {};
    for (const method of [
      "from",
      "where",
      "groupBy",
      "orderBy",
      "leftJoin",
      "limit",
    ])
      chain[method] = () => chain;
    chain.then = (yes: any, no: any) =>
      (mocks.failure
        ? Promise.reject(mocks.failure)
        : Promise.resolve(rows)
      ).then(yes, no);
    return chain;
  });
});
describe("B4 actual home procedures preserve server authority", () => {
  it.each([null, "user", "store_admin", "agent"])(
    "rejects %s for both resources before any aggregate",
    async (role) => {
      const caller = homeRouter.createCaller(context(role));
      await expect(caller.overview()).rejects.toMatchObject({
        code: role ? "FORBIDDEN" : "NOT_FOUND",
      });
      await expect(caller.salesTrend()).rejects.toMatchObject({
        code: role ? "FORBIDDEN" : "NOT_FOUND",
      });
      expect(mocks.select).not.toHaveBeenCalled();
    },
  );
  it("allows a platform admin without a store subscription lookup and returns independent read metadata", async () => {
    const caller = homeRouter.createCaller(context("admin"));
    const metrics = await caller.overview();
    expect(metrics.totalStores).toBe(0);
    expect(metrics.lastSuccessAt).toMatch(/^\d{4}-/);
    expect(mocks.select).toHaveBeenCalledTimes(6);
    mocks.select.mockClear();
    const charts = await caller.salesTrend({ days: 1 });
    expect(charts.dailySales).toHaveLength(1);
    expect(charts.newStores).toHaveLength(1);
    expect(mocks.select).toHaveBeenCalledTimes(2);
  });
  it("rejects invalid chart windows before a DB read", async () => {
    for (const days of [0, 367, 1.5])
      await expect(
        homeRouter.createCaller(context("admin")).salesTrend({ days }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it("a real headers-bearing revoked session fails before private aggregation", async () => {
    mocks.session.mockResolvedValue(false);
    await expect(
      homeRouter.createCaller(context("admin", true)).overview(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it("a live principal demoted to employee cannot reuse an admin token", async () => {
    mocks.queue.push([
      {
        openId: "synthetic-admin",
        role: "user",
        password: "synthetic",
        userActive: true,
        storeActive: true,
        storeId: "synthetic",
      },
    ]);
    await expect(
      homeRouter.createCaller(context("admin", true)).salesTrend(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });
  it("aggregate failure rejects, never returns fabricated zeros or success metadata", async () => {
    mocks.failure = Error("synthetic read failure");
    await expect(
      homeRouter.createCaller(context("admin")).salesTrend(),
    ).rejects.toThrow("synthetic read failure");
  });
});
