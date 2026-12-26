import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ token: true, list: vi.fn(), detail: vi.fn(), decide: vi.fn(),
  legacy: vi.fn(), create: vi.fn(), mutate: vi.fn(), store: vi.fn(), fence: vi.fn(),
  select: vi.fn(), update: vi.fn(), insert: vi.fn(), invalidate: vi.fn(), tx: {} as any }));
vi.mock("./db", async () => ({ db: { select: mocks.select, update: mocks.update, insert: mocks.insert,
  transaction: (cb: any) => cb(mocks.tx) }, schema: await import("../drizzle/schema"), queryCache: { invalidate: mocks.invalidate } }));
vi.mock("./auth", () => ({ verifyToken: () => mocks.token ? { userId: "agent-a", role: "agent", name: "Synthetic", storeId: "agent-login" } : null,
  generateToken: vi.fn(), setSessionCookie: vi.fn(), isSessionActive: vi.fn(), revokeSession: vi.fn(),
  checkLoginRateLimit: vi.fn(), resetLoginRateLimit: vi.fn(), logAuditEvent: vi.fn(), getRealClientIp: vi.fn(), revokePrincipalSessions: vi.fn() }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server"); const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, publicProcedure: t.procedure, protectedProcedure: t.procedure, superAdminProcedure: t.procedure, clearPrincipalCache: vi.fn() };
});
vi.mock("./renewalRequestsService", () => ({ listForOperator: mocks.list, detailForOperator: mocks.detail, decideForOperator: mocks.decide }));
vi.mock("./renewalRequestFinanceLegacyAgent", () => ({ renewUnmanagedAgentStore: mocks.legacy }));
vi.mock("./renewalRequestFinanceLegacyAdmin", () => ({ createUnmanagedAdminSubscription: mocks.create, mutateLegacyAdminSubscription: mocks.mutate, adjustedSubscriptionEndDate: vi.fn() }));
vi.mock("./renewalRequestFinanceFence", () => ({ assertNoManagedRenewalRequest: mocks.fence, legacyStoreTransaction: mocks.store }));
vi.mock("./scheduledBackup", () => ({ assessRestoreDrillHealth: vi.fn() }));
vi.mock("./middleware/security", () => ({ blockIP: vi.fn(), getBlockedIPs: vi.fn(), rescanRecordedRequest: vi.fn(), unblockIP: vi.fn() }));
vi.mock("./storeHardDelete", () => ({ hardDeleteStoreData: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
const { agentRouter } = await import("./agentRouter");
const { superAdminRouter } = await import("./superAdminRouter");
const { trialRouter } = await import("./trialRouter");
const agentContext = { req: { cookies: { "milon-agent-session": "synthetic" }, headers: {} } as any, res: {} as any };
const adminContext = { req: {} as any, res: {} as any, user: { userId: "admin-a", role: "admin", storeId: "system", name: "Synthetic" } };
const filter = { from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z", status: "actionable" as const };
const decision = { id: "request-a", version: 1, key: "synthetic_key_12345", action: "execute" as const, months: 3 };
beforeEach(() => {
  vi.clearAllMocks(); process.env.MILON_RENEWAL_REQUESTS = "1"; mocks.token = true;
  mocks.list.mockResolvedValue({ items: [], total: 0, nextCursor: null }); mocks.detail.mockResolvedValue({ id: "request-a" }); mocks.decide.mockResolvedValue({ id: "request-a" });
  mocks.legacy.mockResolvedValue({ success: true }); mocks.create.mockResolvedValue({ id: "sub-a", success: true });
  mocks.mutate.mockResolvedValue({ success: true, storeId: "store-a", newEndDate: "2027-01-01T00:00:00Z" });
  mocks.store.mockImplementation((_id, _mode, _actor, cb) => cb(mocks.tx, new Date()));
  mocks.fence.mockResolvedValue(undefined);
  const chain: any = { from: () => chain, where: () => chain, limit: async () => [{ storeId: "store-a" }] };
  mocks.select.mockReturnValue(chain);
});
afterEach(() => { delete process.env.MILON_RENEWAL_REQUESTS; });

describe("agent request wrappers use authenticated principal, strict inputs and server flag", () => {
  it("delegates queue/detail/decision to domain with token agent, never browser identity", async () => {
    const caller = agentRouter.createCaller(agentContext);
    await caller.renewalQueue(filter); await caller.renewalDetail({ id: "request-a" }); await caller.renewalDecide(decision);
    expect(mocks.list).toHaveBeenCalledWith({ role: "agent", id: "agent-a" }, filter);
    expect(mocks.detail).toHaveBeenCalledWith({ role: "agent", id: "agent-a" }, "request-a");
    expect(mocks.decide).toHaveBeenCalledWith({ role: "agent", id: "agent-a" }, decision);
  });
  it("denies anonymous wrappers", async () => {
    mocks.token = false; await expect(agentRouter.createCaller(agentContext).renewalQueue(filter)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("OFF prevents domain call and new-table IO", async () => {
    delete process.env.MILON_RENEWAL_REQUESTS;
    await expect(agentRouter.createCaller(agentContext).renewalQueue(filter)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.list).not.toHaveBeenCalled(); expect(mocks.select).not.toHaveBeenCalled();
  });
  it("rejects injected actor/store or agent reassignment before domain call", async () => {
    const caller = agentRouter.createCaller(agentContext);
    await expect(caller.renewalDetail({ id: "request-a", storeId: "store-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.renewalDecide({ ...decision, actor: { id: "admin-a" } } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.renewalDecide({ id: "request-a", version: 1, key: decision.key, action: "assign", agentId: "agent-b", reason: "test" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.decide).not.toHaveBeenCalled();
  });
  it("ON direct agent renewal uses compatibility fence not old financial body", async () => {
    await agentRouter.createCaller(agentContext).renewSubscription({ storeId: "store-a", plan: "basic", months: 3 });
    expect(mocks.legacy).toHaveBeenCalledWith({ storeId: "store-a", plan: "basic", months: 3 }, "agent-a");
    expect(mocks.select).not.toHaveBeenCalled();
  });
});

describe("legacy admin routes dispatch to same-store transaction adapters (middleware tested by prior callers)", () => {
  it("create uses positive managed-store fence", async () => {
    await superAdminRouter.createCaller(adminContext).createSubscription({ storeId: "store-a", plan: "basic", months: 3 });
    expect(mocks.create).toHaveBeenCalledWith({ storeId: "store-a", plan: "basic", months: 3 }, adminContext.user);
  });
  it.each(["updateStoreStatus", "updateStore"] as const)("%s permits a deliberate no-money re-enable but routes a disable to admin review", async route => {
    const { stores, auditLog } = await import("../drizzle/schema");
    const set = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
    const values = vi.fn().mockResolvedValue(undefined);
    mocks.tx.update = vi.fn(() => ({ set })); mocks.tx.insert = vi.fn(() => ({ values }));
    for (const isActive of [false, true]) {
      await superAdminRouter.createCaller(adminContext)[route]({ storeId: "store-a", isActive });
      expect(mocks.store).toHaveBeenLastCalledWith("store-a", isActive ? "metadata" : "negative", "admin-a", expect.any(Function));
      expect(set).toHaveBeenLastCalledWith({ isActive, updatedAt: expect.any(Date) });
    }
    expect(mocks.tx.update.mock.calls.map(([table]: any[]) => table)).toEqual([stores, stores]);
    expect(mocks.tx.insert.mock.calls.map(([table]: any[]) => table)).toEqual([auditLog, auditLog]);
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledWith("sub:store-a");
  });
  it.each([
    ["updateSubscription", { id: "sub-a", status: "cancelled" }, "update"],
    ["adjustSubscriptionDuration", { id: "sub-a", days: 5 }, "adjust"],
    ["setSubscriptionEndDate", { id: "sub-a", endDate: "2027-01-01" }, "endDate"],
    ["freezeSubscription", { id: "sub-a" }, "freeze"],
    ["unfreezeSubscription", { id: "sub-a" }, "unfreeze"],
    ["deleteSubscription", { id: "sub-a" }, "cancel"],
  ])("%s uses transactional adapter", async (name, input, kind) => {
    await (superAdminRouter.createCaller(adminContext) as any)[name as string](input);
    expect(mocks.mutate).toHaveBeenCalledWith({ ...(input as object), kind }, adminContext.user);
    expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledWith("sub:store-a");
  });
  it("legacy trial conversion fence fails BEFORE mutating trial or creating commission", async () => {
    const { TRPCError } = await import("@trpc/server");
    mocks.store.mockRejectedValue(new TRPCError({ code: "CONFLICT" }));
    await expect(trialRouter.createCaller(adminContext).updateStatus({ id: "trial-a", status: "converted" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.store).toHaveBeenCalledWith("store-a", "positive", "admin-a", expect.any(Function));
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("hard-delete request evidence is fenced inside the transaction", async () => {
    const { TRPCError } = await import("@trpc/server");
    mocks.fence.mockRejectedValue(new TRPCError({ code: "CONFLICT" }));
    await expect(superAdminRouter.createCaller(adminContext).deleteStore({ storeId: "store-a", hardDelete: true })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.fence).toHaveBeenCalledWith(mocks.tx, "store-a"); expect(mocks.insert).not.toHaveBeenCalled();
  });
});
