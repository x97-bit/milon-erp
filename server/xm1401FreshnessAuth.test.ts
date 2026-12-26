import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TRPCContext } from "./trpc";

const mocks = vi.hoisted(() => ({
  active: vi.fn(async () => true),
  subscription: undefined as unknown,
  principal: { userId: "cashier-a", storeId: "shop-a", role: "user", name: "synthetic", credentialVersion: "synthetic-version" },
  get: vi.fn(), select: vi.fn(() => { throw Error("DB must not be used in synthetic tests"); }),
}));
vi.mock("./auth", () => ({
  isSessionActive: mocks.active, credentialVersion: () => "synthetic-version",
  credentialsMatch: (a: string, b: string) => a === b,
}));
vi.mock("./db", () => ({
  db: { select: mocks.select }, schema: {}, metricsCollector: {}, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  queryCache: { get: mocks.get, set: vi.fn(), invalidate: vi.fn() },
}));
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "./trpc";
import { businessFreshnessRouter } from "./businessFreshnessRouter";
import { businessFreshnessHints } from "./businessFreshness";

function context(user: TRPCContext["user"] = mocks.principal): TRPCContext {
  return { user, req: { headers: {} }, res: { setHeader: vi.fn(), vary: vi.fn() } } as unknown as TRPCContext;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.subscription = undefined; mocks.active.mockResolvedValue(true);
  mocks.principal = { userId: "cashier-a", storeId: "shop-a", role: "user", name: "synthetic", credentialVersion: "synthetic-version" };
  mocks.get.mockImplementation(async (key: string) => key.startsWith("principal:") ? mocks.principal : mocks.subscription);
});

describe("XM-14-01 actual authenticated initialization (synthetic, no DB)", () => {
  it("requires a live session and derives its only store from the authenticated principal", async () => {
    const first = businessFreshnessHints.snapshot("shop-a"); businessFreshnessHints.committed("shop-a", "inventory.update");
    businessFreshnessHints.committed("shop-b", "sales.create");
    const ctx = context(), caller = businessFreshnessRouter.createCaller(ctx);
    expect(await caller.changes({ cursor: { epoch: first.epoch, revision: first.revision } })).toMatchObject({ store: "shop-a", paths: ["inventory.update"] });
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(mocks.active).toHaveBeenCalledOnce(); expect(mocks.select).not.toHaveBeenCalled();
    await expect(caller.changes({ storeId: "shop-b" } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("denies anonymous, terminated and changed-account sessions without exposing store changes", async () => {
    await expect(businessFreshnessRouter.createCaller(context(null)).changes({})).rejects.toMatchObject({ code: "NOT_FOUND" });
    mocks.active.mockResolvedValue(false);
    await expect(businessFreshnessRouter.createCaller(context()).changes({})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    mocks.active.mockResolvedValue(true); mocks.principal = { ...mocks.principal, storeId: "shop-b" };
    await expect(businessFreshnessRouter.createCaller(context({ ...mocks.principal, storeId: "shop-a" })).changes({})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it("refuses platform/no-store scopes and suspended subscriptions", async () => {
    for (const change of [{ role: "admin" }, { role: "root" }, { storeId: "default" }, { storeId: "" }]) {
      mocks.principal = { ...mocks.principal, ...change };
      await expect(businessFreshnessRouter.createCaller(context()).changes({})).rejects.toMatchObject({ code: "FORBIDDEN" });
      mocks.principal = { ...mocks.principal, role: "user", storeId: "shop-a" };
    }
    mocks.subscription = { status: "suspended" };
    await expect(businessFreshnessRouter.createCaller(context()).changes({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it("actual mutation middleware publishes only after handler and permission middleware succeed", async () => {
    const changes = vi.spyOn(businessFreshnessHints, "committed");
    const deny = protectedProcedure.use(() => { throw new TRPCError({ code: "FORBIDDEN" }); });
    const synthetic = router({ sales: router({
      create: protectedProcedure.mutation(() => ({ pendingIdentity: "original", privateRow: "not-in-notice" })),
      update: protectedProcedure.mutation(() => { throw new TRPCError({ code: "CONFLICT" }); }),
      delete: deny.mutation(() => ({ impossible: true })),
    }) });
    const caller = synthetic.createCaller(context());
    expect(await caller.sales.create()).toEqual({ pendingIdentity: "original", privateRow: "not-in-notice" });
    expect(changes).toHaveBeenCalledOnce();
    expect(changes).toHaveBeenCalledWith("shop-a", "sales.create");
    await expect(caller.sales.update()).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.sales.delete()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(changes).toHaveBeenCalledOnce(); expect(mocks.select).not.toHaveBeenCalled(); changes.mockRestore();
  });
});
