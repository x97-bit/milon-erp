import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
vi.mock("./db", async () => ({ db: {}, schema: await import("../drizzle/schema"), queryCache: { invalidate: vi.fn() } }));
import * as schema from "../drizzle/schema";
import { createRenewalRequestsService } from "./renewalRequestsService";
import { executeRequestEffect } from "./renewalRequestEffects";
import { createDomainDouble } from "./renewalRequestDomainTestDouble";

// Portable transaction-double regressions for the two B2 persisted identity checks.
// Live session/signature and actual SQL locks are covered by the isolated appRouter harness.
const PIN = "portable-synthetic-platform-owner";
const actor = { role: "admin" as const, id: PIN };
const owner = { userId: "portable-store-owner", storeId: "portable-target", role: "store_admin" };
const now = new Date("2026-12-09T20:00:00.987Z");
const key = (s: string) => `portable-synthetic-command-${s}`;
let adapter: ReturnType<typeof createDomainDouble>;
let service: ReturnType<typeof createRenewalRequestsService>;
function makeService(effect = executeRequestEffect) {
  return createRenewalRequestsService({ db: adapter.db, enabled: () => process.env.MILON_RENEWAL_REQUESTS === "1", now: () => new Date(now), effect, invalidate: async () => {}, log: () => {} });
}
async function received() { return service.submit(owner, { key: key("submit") }); }
async function reviewed() { const r = await received(); return service.decideForOperator(actor, { id: r.id, version: r.version, key: key("review"), action: "review" }); }
const money = () => adapter.rows(schema.subscriptions).filter(r => r.id !== "portable-origin");
beforeEach(() => {
  vi.stubEnv("MILON_RENEWAL_REQUESTS", "1");
  vi.stubEnv("PLATFORM_OWNER_ACCESS_ENABLED", "1");
  vi.stubEnv("PLATFORM_OWNER_OPEN_ID", PIN);
  vi.stubEnv("PLATFORM_OWNER_OPEN_ID_SHA256", createHash("sha256").update(PIN).digest("hex"));
  adapter = createDomainDouble();
  adapter.seed(schema.users, [
    { openId: owner.userId, storeId: owner.storeId, role: "store_admin", employeeId: null, isActive: true },
    { openId: PIN, storeId: "portable-disabled-platform-store", role: "user", isActive: true },
    { openId: "portable-admin", role: "admin", isActive: true },
    { openId: "portable-employee", username: "admin", role: "user", employeeId: "portable-hr", isActive: true },
  ]);
  adapter.seed(schema.stores, [{ id: owner.storeId, name: "Synthetic expired target", ownerOpenId: owner.userId, isActive: true }]);
  adapter.seed(schema.subscriptions, [{ id: "portable-origin", storeId: owner.storeId, plan: "basic", status: "expired", amount: "300000", currency: "IQD", startDate: new Date("2025-01-01Z"), endDate: new Date("2026-11-01Z"), createdAt: new Date("2025-01-01Z"), updatedAt: new Date("2026-11-01Z") }]);
  adapter.seed(schema.subscriptionPlans, [{ id: "portable-approved-price", planKey: "basic", status: "approved", name: "Synthetic basic", annualAmountIQD: 300000, maxUsers: 5, maxProducts: 1000, maxMonthlySales: 5000, storageQuotaMB: 1024, effectiveFrom: new Date("2025-01-01Z"), effectiveUntil: null }]);
  // This double is not a SQL engine; supply the one known approved-plan SELECT response.
  // The canonical quote/amount/writer still run, while real SQL eligibility is tested separately.
  adapter.overrides.push(q => q.table === "subscription_plans" ? adapter.rows(schema.subscriptionPlans) : undefined);
  service = makeService();
});
afterEach(() => vi.unstubAllEnvs());

describe("B2 persisted pinned-owner operator and effect authorization (portable double)", () => {
  it("accepts raw non-admin persisted owner and executes using canonical approved writer with locked effect principal", async () => {
    const r = await reviewed(); expect((await service.detailForOperator(actor, r.id)).id).toBe(r.id);
    const done = await service.decideForOperator(actor, { id: r.id, version: r.version, key: key("execute"), action: "execute", months: 3 });
    expect(done.status).toBe("activated"); expect(money()).toHaveLength(1);
    expect(money()[0]).toMatchObject({ storeId: owner.storeId, plan: "basic", status: "active", amount: "75000", currency: "IQD" });
    expect(adapter.rows(schema.agentCommissions)).toHaveLength(0);
    expect(adapter.rows(schema.users).find(r => r.openId === PIN)?.role).toBe("user");
    expect(adapter.queries.some(q => q.table === "users" && q.locked)).toBe(true);
    expect(adapter.rows(schema.renewalRequestEvents).filter(r => r.executionSlot === 1)).toMatchObject([{ actorRole: "admin", actorId: PIN, outcome: "succeeded", commissionId: null }]);
  });
  it.each(["flag-off", "wrong-digest", "missing-pin", "inactive", "absent-account", "name-only-employee"])("operator rejects %s without financial writes", async reason => {
    const r = await received(); let principal = actor;
    if (reason === "flag-off") vi.stubEnv("PLATFORM_OWNER_ACCESS_ENABLED", "0");
    if (reason === "wrong-digest") vi.stubEnv("PLATFORM_OWNER_OPEN_ID_SHA256", "0".repeat(64));
    if (reason === "missing-pin") vi.stubEnv("PLATFORM_OWNER_OPEN_ID", "");
    if (reason === "inactive") adapter.rows(schema.users)[1].isActive = false;
    if (reason === "absent-account") adapter.seed(schema.users, adapter.rows(schema.users).filter(r => r.openId !== PIN));
    if (reason === "name-only-employee") principal = { role: "admin", id: "portable-employee" };
    await expect(service.detailForOperator(principal, r.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.decideForOperator(principal, { id: r.id, version: r.version, key: key("denied"), action: "review" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(money()).toHaveLength(0);
  });
  it("does not promote raw user/store-owner/agent actor roles into admin authority", async () => {
    const r = await received();
    for (const role of ["user", "store_admin", "agent"]) await expect(service.detailForOperator({ role, id: PIN } as any, r.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(money()).toHaveLength(0);
  });
  it("retains active persisted admin fallback with the owner flag OFF", async () => {
    vi.stubEnv("PLATFORM_OWNER_ACCESS_ENABLED", "0"); const r = await received(), admin = { role: "admin" as const, id: "portable-admin" };
    const review = await service.decideForOperator(admin, { id: r.id, version: r.version, key: key("admin-review"), action: "review" });
    expect((await service.decideForOperator(admin, { id: r.id, version: review.version, key: key("admin-execute"), action: "execute", months: 3 })).status).toBe("activated");
    expect(money()).toHaveLength(1); expect(adapter.rows(schema.agentCommissions)).toHaveLength(0);
  });
  it.each(["inactive", "pin-off", "changed-pin"])("locked effect snapshot rechecks %s after operator and rolls back claim and writes", async reason => {
    const r = await reviewed();
    const effect: typeof executeRequestEffect = async (tx, input) => {
      if (reason === "inactive") adapter.rows(schema.users)[1].isActive = false;
      if (reason === "pin-off") vi.stubEnv("PLATFORM_OWNER_ACCESS_ENABLED", "0");
      if (reason === "changed-pin") vi.stubEnv("PLATFORM_OWNER_OPEN_ID", "portable-other-pin");
      return executeRequestEffect(tx, input);
    };
    await expect(makeService(effect).decideForOperator(actor, { id: r.id, version: r.version, key: key("effect-denied"), action: "execute", months: 3 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(adapter.queries.some(q => q.table === "users" && q.locked)).toBe(true);
    expect(money()).toHaveLength(0); expect(adapter.rows(schema.renewalRequestEvents).filter(r => r.executionSlot === 1)).toHaveLength(0);
    expect(adapter.rows(schema.renewalRequests)[0]).toMatchObject({ status: "review", version: r.version, subscriptionId: null });
  });
  it("requires explicit null assignment fallback before pinned owner execution", async () => {
    const r = await reviewed(); adapter.rows(schema.renewalRequests)[0].assigneeAgentId = "portable-agent"; adapter.setRelation("portable-agent");
    await expect(service.decideForOperator(actor, { id: r.id, version: r.version, key: key("assigned"), action: "execute", months: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(money()).toHaveLength(0);
  });
  it("stale distinct owner command cancels after the first effect without replaying finance", async () => {
    const r = await reviewed(), command = { id: r.id, version: r.version, key: key("first"), action: "execute" as const, months: 3 };
    const first = await service.decideForOperator(actor, command); expect(await service.decideForOperator(actor, command)).toEqual(first);
    await expect(service.decideForOperator(actor, { ...command, key: key("stale") })).rejects.toMatchObject({ code: "CONFLICT" }); expect(money()).toHaveLength(1);
  });
});
