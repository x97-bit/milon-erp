import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { router, superAdminProcedure } from "./trpc";
import { awaitingSubscriptionPlanInput, effectivePlanPrice, readSubscriptionPlanCatalog, readSubscriptionPlanRevisions, readVersionedAwaitingPlans, subscriptionPlanPageInput, subscriptionPlanReadProcedures } from "./subscriptionPlanReads";

vi.mock("./db", () => ({ db: {}, queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() } }));
vi.mock("./auth", () => ({ isSessionActive: vi.fn(), credentialVersion: vi.fn(), credentialsMatch: vi.fn() }));
const now = new Date("2026-12-09T21:00:00Z");
const plan = { id: "synthetic-a", status: "approved", annualAmountIQD: 100000, effectiveFrom: new Date("2026-01-01"), effectiveUntil: null };
function fakeReader(rows: any[], failure?: Error) {
  const calls: Record<string, any> = {};
  const chain: any = {};
  for (const method of ["from", "leftJoin", "where", "orderBy", "limit", "offset"]) chain[method] = vi.fn((...args) => { calls[method] = args; return chain; });
  chain.then = (ok: any, fail: any) => (failure ? Promise.reject(failure) : Promise.resolve(rows)).then(ok, fail);
  return { executor: { select: vi.fn(() => chain) } as any, chain, calls };
}

describe("B4 subscription plan read semantics", () => {
  it("reads B6 versioned proposals with their original draft/actor/reason and exact identifier filter", async () => {
    const fixture = fakeReader([{ proposal: { id: "versioned-77", planId: plan.id, draft: '{"annualAmountIQD":150000}', reason: "Versioned synthetic reason", createdBy: "synthetic-proposer", createdAt: now, approvedAt: null, baseVersion: 3 }, currentPlan: plan }]);
    const result = await readVersionedAwaitingPlans(fixture.executor, { page: 1, pageSize: 20, revisionId: "versioned-77" });
    expect(getTableName(fixture.calls.from[0])).toBe("platform_plan_proposals");
    expect(result.items[0]).toMatchObject({ id: "versioned-77", snapshot: '{"annualAmountIQD":150000}', changedBy: "synthetic-proposer", reason: "Versioned synthetic reason", action: "proposed", source: "versioned", baseVersion: 3 });
    expect(fixture.calls.limit).toEqual([21]); expect(fixture.calls.offset).toEqual([0]); expect(fixture.chain.where).toHaveBeenCalledTimes(1);
  });
  it("uses approved state and a half-open effective window, never a proposed price", () => {
    expect(effectivePlanPrice(plan, now)).toBe(100000);
    for (const status of ["retired", "suspended", "draft", "unknown"]) expect(effectivePlanPrice({ ...plan, status }, now)).toBeNull();
    expect(effectivePlanPrice({ ...plan, effectiveFrom: now }, now)).toBe(100000);
    expect(effectivePlanPrice({ ...plan, effectiveUntil: now }, now)).toBeNull();
    expect(effectivePlanPrice({ ...plan, effectiveFrom: "bad date" }, now)).toBeNull();
    expect(effectivePlanPrice({ ...plan, effectiveUntil: "bad date" }, now)).toBeNull();
    expect(effectivePlanPrice({ ...plan, annualAmountIQD: Number.NaN }, now)).toBeNull();
  });
  it("reads the catalog without revisions and preserves a retired recorded price", async () => {
    const fixture = fakeReader([{ ...plan, status: "retired" }]);
    const result = await readSubscriptionPlanCatalog(fixture.executor, now);
    expect(getTableName(fixture.calls.from[0])).toBe("subscription_plans");
    expect(fixture.executor.select).toHaveBeenCalledTimes(1);
    expect(result.plans[0]).toMatchObject({ status: "retired", annualAmountIQD: 100000, effectiveAnnualAmountIQD: null });
    expect(result.readAt).toEqual(now);
  });
  it("requests a bounded lookahead and keeps proposal actor/time/reason and missing plan explicit", async () => {
    const rows = [1, 2, 3].map(i => ({ revision: { id: `proposal-${i}`, changedBy: "synthetic-actor", reason: "synthetic reason", createdAt: now }, currentPlan: null }));
    const fixture = fakeReader(rows);
    const result = await readSubscriptionPlanRevisions(fixture.executor, { page: 2, pageSize: 2 }, true);
    expect(fixture.calls.limit).toEqual([3]); expect(fixture.calls.offset).toEqual([2]);
    expect(fixture.calls.orderBy).toHaveLength(2); expect(fixture.chain.leftJoin).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ page: 2, pageSize: 2, hasMore: true });
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ id: "proposal-1", changedBy: "synthetic-actor", reason: "synthetic reason", currentPlan: null, createdAt: now });
  });
  it("returns the last historical row with no next page and does not substitute empty on failure", async () => {
    const fixture = fakeReader([{ revision: { id: "history-last", action: "approved" }, currentPlan: plan }]);
    expect(await readSubscriptionPlanRevisions(fixture.executor, { page: 6, pageSize: 20 }, false)).toMatchObject({ items: [{ id: "history-last" }], hasMore: false });
    const failed = fakeReader([], new Error("synthetic read failure"));
    await expect(readSubscriptionPlanRevisions(failed.executor, { page: 1, pageSize: 20 }, false)).rejects.toThrow("synthetic read failure");
  });
  it("rejects oversized/fractional pages and caller-controlled scope", () => {
    expect(subscriptionPlanPageInput.parse(undefined)).toEqual({ page: 1, pageSize: 20 });
    for (const input of [{ page: 0 }, { page: 1.5 }, { pageSize: 51 }, { page: 100001 }, { storeId: "another-store" }, { actor: "admin" }]) expect(subscriptionPlanPageInput.safeParse(input).success).toBe(false);
    expect(awaitingSubscriptionPlanInput.parse({ revisionId: "target-77" })).toEqual({ page: 1, pageSize: 20, revisionId: "target-77" });
    expect(awaitingSubscriptionPlanInput.safeParse({ revisionId: "x".repeat(65) }).success).toBe(false);
  });
});

describe("B4 plan procedure permissions", () => {
  beforeEach(() => vi.clearAllMocks());
  it("exposes read procedures through the existing super-admin guard and refuses employees/owners/agents", async () => {
    const fixture = fakeReader([]);
    const app = router(subscriptionPlanReadProcedures(fixture.executor, superAdminProcedure));
    const context = (role: string | null) => ({ req: {}, res: {}, user: role ? { userId: "synthetic-user", storeId: "synthetic-store", role, name: "Synthetic" } : null } as any);
    for (const role of ["user", "store_admin", "agent", "root", null]) {
      const caller = app.createCaller(context(role));
      await expect(caller.listSubscriptionPlanCatalog()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "NOT_FOUND" });
      await expect(caller.awaitingSubscriptionPlanDecisions()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "NOT_FOUND" });
      await expect(caller.subscriptionPlanDecisionLog()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "NOT_FOUND" });
    }
    expect(fixture.executor.select).not.toHaveBeenCalled();
    await expect(app.createCaller(context("admin")).subscriptionPlanDecisionLog()).resolves.toMatchObject({ items: [], hasMore: false });
    expect(fixture.executor.select).toHaveBeenCalledTimes(1);
  });
});
