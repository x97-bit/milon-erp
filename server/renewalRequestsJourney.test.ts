import "./v4sessionTestAdapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { journeySeedRows, JOURNEY_NOW, journeyKeys as keys, journeyFilter as filter, journeyUserContext, journeyAgentToken, journeyAgentContext } from "./fixtures/renewalRequestJourneySeeds";

/**
 * Composed SOURCE acceptance, not SQL integration: actual renewal/agent/users
 * routers, service, finance effect, plan quote, authentication and access picker.
 * Only db/cache are replaced by a test-only rollback-capable Drizzle double.
 * Transactions in that double serialize by construction. Promise.all models two
 * tabs arriving together but DOES NOT prove database locking or SQL concurrency.
 * Lost response is modeled by discarding a committed caller result, not HTTP.
 */
const boundary = vi.hoisted(() => ({
  current: null as any,
  cache: new Map<string, any>(),
  invalidate: vi.fn(async (_prefix: string) => {}),
  fetch: vi.fn(async () => { throw new Error("Journey tests forbid network"); }),
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    schema,
    db: new Proxy({}, { get: (_target, property) => {
      if (!boundary.current) throw new Error("Journey executor not seeded");
      const value = boundary.current.db[property];
      return typeof value === "function" ? value.bind(boundary.current.db) : value;
    } }),
    queryCache: {
      get: async (key: string) => boundary.cache.get(key) ?? null,
      set: async (key: string, value: any) => { boundary.cache.set(key, value); },
      invalidate: boundary.invalidate,
    },
    CACHE_TTL: { SUBSCRIPTION: 60_000 }, metricsCollector: {}, pool: {},
  };
});

// Domain-owned shared test executor. Never import a runtime memory replacement.
import { createJourneyExecutor } from "./fixtures/renewalRequestJourneyAdapter";
import { renewalRequestsRouter } from "./renewalRequestsRouter";
import { agentRouter } from "./agentRouter";
import { usersRouter } from "./usersRouter";
import { generateToken } from "./auth";
import { subscriptions, agents } from "../drizzle/schema";
import { rerouteRenewalOnFreeze } from "./renewalRequestDomainFreeze";
import { lockStoreFinance } from "./storeFinanceLock";

const owner = (which = "agent") => renewalRequestsRouter.createCaller(journeyUserContext(`owner-${which}`, `store-${which}`) as any);
const admin = () => renewalRequestsRouter.createCaller(journeyUserContext("platform-admin", "platform", "admin") as any);
const agent = (id = "agent-one") => {
  const context = journeyAgentContext(id);
  context.req.cookies["milon-agent-session"] = generateToken(journeyAgentToken(id));
  return agentRouter.createCaller(context as any);
};
const row = (id: string) => boundary.current.rows("renewalRequests").find((item: any) => item.id === id);
const events = (id: string) => boundary.current.rows("renewalRequestEvents").filter((item: any) => item.requestId === id);
const financialCounts = () => ({ subscriptions: boundary.current.rows("subscriptions").length, commissions: boundary.current.rows("agentCommissions").length });
const decide = (operator: any, input: any, isAgent = false) => isAgent ? operator.renewalDecide(input) : operator.decide(input);
const detail = (operator: any, id: string, isAgent = false) => isAgent ? operator.renewalDetail({ id }) : operator.detail({ id });
const queue = (operator: any, input: any = filter, isAgent = false) => isAgent ? operator.renewalQueue(input) : operator.queue(input);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(JOURNEY_NOW);
  vi.stubEnv("MILON_RENEWAL_REQUESTS", "1");
  vi.stubEnv("JWT_SECRET", "journey_hermetic_secret_not_production_1234567890");
  boundary.current = createJourneyExecutor(journeySeedRows());
  boundary.cache.clear(); boundary.invalidate.mockReset(); boundary.invalidate.mockResolvedValue(undefined);
  boundary.fetch.mockClear(); vi.stubGlobal("fetch", boundary.fetch);
});
afterEach(() => {
  expect(boundary.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers();
});

describe("renewal request composed journey • real routers and finance, modeled DB", () => {
  it.each(["agent", "admin"])("%s-managed expired-owner cycle joins two tabs, tracks, replies and executes once", async which => {
    const isAgent = which === "agent";
    const firstTab = owner(which); const secondTab = owner(which);
    const baseline = financialCounts();
    const [first, joined] = await Promise.all([firstTab.submit({ key: keys.first }), secondTab.submit({ key: keys.second })]);
    expect(joined.id).toBe(first.id); expect(joined.reference).toBe(first.reference);
    expect(first.kind).toBe(isAgent ? "renewal" : "activation");
    expect(first.status).toBe("received"); expect(first.endDate).toBeNull();
    expect(boundary.current.rows("renewalRequests")).toHaveLength(1);
    expect(events(first.id).filter((event: any) => event.operation === "submit")).toHaveLength(2);
    expect(financialCounts()).toEqual(baseline);
    expect(await firstTab.submit({ key: keys.first })).toEqual(first);
    expect((await secondTab.mine()).request).toEqual(first);
    const operator = isAgent ? agent() : admin();
    const op = await detail(operator, first.id, isAgent);
    expect(op.reference).toBe(first.reference);
    expect(op.assigneeAgentId).toBe(isAgent ? "agent-one" : null);
    expect((await queue(operator, filter, isAgent)).items.map((item: any) => item.id)).toEqual([first.id]);
    if (!isAgent) expect((await queue(agent(), filter, true)).total).toBe(0);
    const reviewed = await decide(operator, { id: first.id, version: first.version, key: keys.review, action: "review" }, isAgent);
    const needs = await decide(operator, { id: first.id, version: reviewed.version, key: keys.info, action: "need_info", reason: "Please confirm store contact" }, isAgent);
    expect(needs.status).toBe("needs_owner");
    expect((await firstTab.mine()).request?.publicReason).toBe("Please confirm store contact");
    const replyInput = { id: first.id, version: needs.version, key: keys.reply, message: "Confirmed contact" };
    const replied = await secondTab.reply(replyInput);
    expect(replied.status).toBe("review"); expect(replied.publicReason).toBeNull();
    expect(await firstTab.reply(replyInput)).toEqual(replied);
    await expect(firstTab.reply({ ...replyInput, message: "Changed contact" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await detail(operator, first.id, isAgent)).ownerMessage).toBe("Confirmed contact");
    expect((await detail(operator, first.id, isAgent)).allowedActions).toContain("execute");
    expect((await queue(operator, filter, isAgent)).items[0].allowedActions).toContain("execute");
    // Stale entitlement cache remains expired even after successful real finance.
    const expired = boundary.current.rows("subscriptions").find((item: any) => item.storeId === `store-${which}`);
    boundary.cache.set(`sub:store-${which}`, expired);
    boundary.invalidate.mockRejectedValue(new Error("modeled cache outage"));
    const command = { id: first.id, version: replied.version, key: keys.execute, action: "execute", months: 3 };
    const queryStart = boundary.current.shared.queries.length;
    await decide(operator, command, isAgent); // committed result deliberately discarded: lost execute response
    const executionQueries = boundary.current.shared.queries.slice(queryStart);
    expect(executionQueries.filter((q: any) => q.op === "begin")).toHaveLength(1); // finance did not nest its transaction
    expect(executionQueries.filter((q: any) => q.op === "commit")).toHaveLength(1);
    const claimIndex = executionQueries.findIndex((q: any) => q.op === "insert" && q.table === "renewal_request_events");
    const subIndex = executionQueries.findIndex((q: any) => q.op === "insert" && q.table === "subscriptions");
    expect(claimIndex).toBeGreaterThanOrEqual(0); expect(subIndex).toBeGreaterThan(claimIndex);
    const afterLostResponse = financialCounts();
    expect(afterLostResponse.subscriptions).toBe(baseline.subscriptions + 1);
    expect(afterLostResponse.commissions).toBe(baseline.commissions + (isAgent ? 1 : 0));
    const restored = await decide(operator, command, isAgent);
    expect(restored.status).toBe("activated"); expect(restored.id).toBe(first.id);
    expect(financialCounts()).toEqual(afterLostResponse);
    await expect(decide(operator, { ...command, months: 6 }, isAgent)).rejects.toMatchObject({ code: "CONFLICT" });
    if (isAgent) await expect(agent("agent-other").renewalDecide(command)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const receipt = events(first.id).filter((event: any) => event.outcome === "succeeded");
    expect(receipt).toHaveLength(1); expect(receipt[0].subscriptionId).toBe(row(first.id).subscriptionId);
    expect(receipt[0].commissionId === null).toBe(!isAgent);
    const actualSub = boundary.current.rows("subscriptions").find((item: any) => item.id === receipt[0].subscriptionId);
    expect(actualSub.amount).toBe("75000");
    expect(actualSub.startDate.toISOString()).toBe(JOURNEY_NOW.toISOString());
    expect(actualSub.endDate.toISOString()).toBe("2027-03-09T20:00:00.000Z");
    if (isAgent) {
      const commission = boundary.current.rows("agentCommissions").find((item: any) => item.id === receipt[0].commissionId);
      expect(commission).toMatchObject({ subscriptionId: actualSub.id, agentId: "agent-one", saleAmount: "75000", commissionAmount: "7500", ownerAmount: "67500", status: "pending" });
      expect(boundary.current.rows("agents").find((item: any) => item.id === "agent-one")).toMatchObject({ totalEarnings: "7500", pendingBalance: "67500" });
    }
    expect((await firstTab.mine()).request?.endDate).toBe(actualSub.endDate.toISOString());
    const fresh = await usersRouter.createCaller(journeyUserContext(`owner-${which}`, `store-${which}`) as any).checkSubscription();
    expect(fresh.status).toBe("active"); expect(new Date(fresh.endDate!).toISOString()).toBe(restored.endDate);
    expect(boundary.cache.get(`sub:store-${which}`).endDate.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(boundary.invalidate).toHaveBeenCalledWith(`sub:store-${which}`);
    expect(await secondTab.submit({ key: keys.second })).toEqual((await firstTab.mine()).request);
    await expect(decide(operator, { ...command, key: "journey_distinct_execute_2", version: restored.version }, isAgent)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(financialCounts()).toEqual(afterLostResponse);
    console.info("JOURNEY_RECEIPT", JSON.stringify({ route: which, reference: restored.reference, endDate: restored.endDate, subscriptionId: receipt[0].subscriptionId, commissionId: receipt[0].commissionId, subscriptionsAdded: 1, commissionsAdded: isAgent ? 1 : 0, freshAccess: fresh.status }));
  });

  it("keeps both stores and actors isolated through queue/detail/reply and an account switch", async () => {
    const a = await owner().submit({ key: keys.first });
    const b = await owner("admin").submit({ key: keys.first });
    expect((await queue(agent(), filter, true)).items.map((item: any) => item.id)).toEqual([a.id]);
    expect((await owner("admin").mine()).request?.id).toBe(b.id);
    await expect(agent("agent-other").renewalDetail({ id: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(agent().renewalDetail({ id: b.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(agent("agent-other").renewalDecide({ id: a.id, version: a.version, key: keys.review, action: "review" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(owner("admin").reply({ id: a.id, version: a.version, key: keys.reply, message: "Cross-store" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const switched = renewalRequestsRouter.createCaller(journeyUserContext("owner-admin", "store-agent") as any);
    await expect(switched.mine()).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
    await expect(switched.submit({ key: keys.first })).rejects.toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
    const employee = renewalRequestsRouter.createCaller(journeyUserContext("employee-agent", "store-agent", "user") as any);
    await expect(employee.submit({ key: keys.first })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const ordinaryOwner = owner();
    await expect(ordinaryOwner.detail({ id: b.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const dto = (await ordinaryOwner.mine()).request!;
    expect(Object.keys(dto).sort()).toEqual(["createdAt", "endDate", "id", "kind", "publicReason", "reference", "status", "updatedAt", "version"].sort());
    expect(JSON.stringify(dto)).not.toContain("owner-admin");
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
  });

  it("requires admin reassignment with reason before an admin executes an agent-owned request", async () => {
    const submitted = await owner().submit({ key: keys.first });
    const reviewed = await agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.review, action: "review" });
    await expect(admin().decide({ id: submitted.id, version: reviewed.version, key: keys.execute, action: "execute", months: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(admin().decide({ id: submitted.id, version: reviewed.version, key: "journey_assign_without_reason", action: "assign", agentId: null } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const assigned = await admin().decide({ id: submitted.id, version: reviewed.version, key: "journey_assign_to_admin_01", action: "assign", agentId: null, reason: "Authorized admin takeover" });
    expect(assigned.assigneeAgentId).toBeNull(); expect(assigned.status).toBe("review");
    await expect(agent().renewalDetail({ id: submitted.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const done = await admin().decide({ id: submitted.id, version: assigned.version, key: "journey_admin_after_assign", action: "execute", months: 3 });
    expect(done.status).toBe("activated"); expect(financialCounts()).toEqual({ subscriptions: 3, commissions: 1 });
    expect(events(submitted.id).some((event: any) => event.action === "assign" && event.internalReason === "Authorized admin takeover")).toBe(true);
  });

  it("blocks execution before review without writing a finance effect", async () => {
    const submitted = await owner().submit({ key: keys.first });
    await expect(agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.execute, action: "execute", months: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
    expect(events(submitted.id).filter((event: any) => event.executionSlot === 1)).toHaveLength(0);
  });

  it("reroutes freeze during review atomically and rejects both former agent and admin activation", async () => {
    const submitted = await owner().submit({ key: keys.first });
    const reviewed = await agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.review, action: "review" });
    await boundary.current.db.transaction(async (tx: any) => {
      await lockStoreFinance("store-agent", tx);
      await rerouteRenewalOnFreeze(tx, "store-agent", "platform-admin", JOURNEY_NOW);
      await tx.update(subscriptions).set({ status: "suspended", updatedAt: JOURNEY_NOW }).where(eq(subscriptions.id, "old-agent-sub"));
    });
    expect(row(submitted.id)).toMatchObject({ status: "review", assigneeAgentId: null, openSlot: 1 });
    await expect(agent().renewalDecide({ id: submitted.id, version: reviewed.version, key: keys.execute, action: "execute", months: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const frozen = await admin().detail({ id: submitted.id });
    expect(frozen.allowedActions).not.toContain("execute");
    await expect(admin().decide({ id: submitted.id, version: frozen.version, key: "journey_frozen_admin_exec", action: "execute", months: 3 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(boundary.current.rows("subscriptions").find((item: any) => item.id === "old-agent-sub").status).toBe("suspended");
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
    const fresh = await usersRouter.createCaller(journeyUserContext("owner-agent", "store-agent") as any).checkSubscription();
    expect(fresh.status).toBe("suspended");
    expect(events(submitted.id).some((event: any) => event.action === "admin_review_required")).toBe(true);
  });

  it("revoked live agent loses its old request; admin sees reassignment rather than another store's data", async () => {
    const submitted = await owner().submit({ key: keys.first });
    const oldAccount = agent();
    await boundary.current.db.update(agents).set({ isActive: false }).where(eq(agents.id, "agent-one"));
    await expect(oldAccount.renewalDetail({ id: submitted.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const view = await admin().detail({ id: submitted.id });
    expect(view.assigneeAgentId).toBeNull(); expect(view.lastAction).toBe("admin_review_required");
    expect((await agent("agent-other").renewalQueue(filter)).total).toBe(0);
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
  });

  it("rolls back real subscription, commission, balance and execution claim when receipt finalization fails", async () => {
    const submitted = await owner().submit({ key: keys.first });
    const reviewed = await agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.review, action: "review" });
    const before = boundary.current.snapshot();
    boundary.current.failNextReceipt();
    const command = { id: submitted.id, version: reviewed.version, key: keys.execute, action: "execute", months: 3 };
    await expect(agent().renewalDecide(command)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(boundary.current.shared.queries.some((q: any) => q.op === "insert" && q.table === "subscriptions")).toBe(true);
    expect(boundary.current.shared.queries.some((q: any) => q.op === "insert" && q.table === "agent_commissions")).toBe(true);
    expect(boundary.current.shared.queries.some((q: any) => q.op === "update" && q.table === "agents")).toBe(true);
    expect(boundary.current.snapshot()).toEqual(before);
    expect(boundary.invalidate).not.toHaveBeenCalled();
    const retry = await agent().renewalDecide(command);
    expect(retry.status).toBe("activated"); expect(financialCounts()).toEqual({ subscriptions: 3, commissions: 2 });
    expect(events(submitted.id).filter((event: any) => event.outcome === "succeeded")).toHaveLength(1);
  });

  it("admin actionable route excludes valid agent work and queue cursor binds actor/filter", async () => {
    const a = await owner().submit({ key: keys.first });
    const b = await owner("admin").submit({ key: keys.first });
    const actionable = await admin().queue({ ...filter, status: "actionable" });
    expect(actionable.total).toBe(1); expect(actionable.items.map((item: any) => item.id)).toEqual([b.id]);
    const agentWork = await agent().renewalQueue({ ...filter, status: "actionable" });
    expect(agentWork.total).toBe(1); expect(agentWork.items[0].id).toBe(a.id);
    const first = await admin().queue({ ...filter, limit: 1 });
    expect(first.total).toBe(2); expect(first.items).toHaveLength(1); expect(first.nextCursor).toBeTypeOf("string");
    const next = await admin().queue({ ...filter, limit: 1, cursor: first.nextCursor! });
    expect(next.total).toBe(2); expect(next.items).toHaveLength(1); expect(next.items[0].id).not.toBe(first.items[0].id); expect(next.nextCursor).toBeNull();
    await expect(agent().renewalQueue({ ...filter, cursor: first.nextCursor! })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(admin().queue({ ...filter, status: "actionable", cursor: first.nextCursor! })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(admin().queue({ ...filter, cursor: "not-valid-cursor" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
  });

  it("actual routes reject client authority and invalid review inputs before request writes", async () => {
    await expect(owner().submit({ key: keys.first, storeId: "store-admin" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(owner().submit({ key: keys.first, assigneeAgentId: "agent-one" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(boundary.current.rows("renewalRequests")).toHaveLength(0);
    const submitted = await owner().submit({ key: keys.first });
    await expect(agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.info, action: "need_info" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(agent().renewalDecide({ id: submitted.id, version: submitted.version, key: keys.review, action: "review", actorId: "platform-admin" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(agent().renewalDecide({ id: submitted.id, version: submitted.version, key: "journey_agent_assign_001", action: "assign", agentId: null, reason: "Cannot claim admin authority" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(row(submitted.id).version).toBe(submitted.version);
    expect(events(submitted.id)).toHaveLength(1);
  });

  it("unknown expired product reaches admin review but never gets automatic finance", async () => {
    await boundary.current.db.update(subscriptions).set({ plan: "unrecognized_product" }).where(eq(subscriptions.id, "old-agent-sub"));
    const submitted = await owner().submit({ key: keys.first });
    expect(submitted.kind).toBe("access"); expect(row(submitted.id).assigneeAgentId).toBeNull();
    expect((await agent().renewalQueue(filter)).total).toBe(0);
    const reviewed = await admin().decide({ id: submitted.id, version: submitted.version, key: keys.review, action: "review" });
    expect(reviewed.allowedActions).not.toContain("execute");
    expect((await admin().queue(filter)).items[0].allowedActions).not.toContain("execute");
    await expect(admin().decide({ id: submitted.id, version: reviewed.version, key: keys.execute, action: "execute", months: 3 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const fresh = await usersRouter.createCaller(journeyUserContext("owner-agent", "store-agent") as any).checkSubscription();
    expect(fresh.status).toBe("expired"); expect(fresh.expiryOrigin).toBe("unknown");
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
    expect(events(submitted.id).filter((event: any) => event.executionSlot === 1)).toHaveLength(0);
  });

  it.each([
    { label: "future active", status: "active", endDate: new Date("2027-01-01T00:00:00.000Z") },
    { label: "expired label with future date", status: "expired", endDate: new Date("2027-01-01T00:00:00.000Z") },
    { label: "expired label without end", status: "expired", endDate: null },
  ])("owner route fails closed for $label before creating a request", async patch => {
    await boundary.current.db.update(subscriptions).set({ status: patch.status, endDate: patch.endDate }).where(eq(subscriptions.id, "old-agent-sub"));
    await expect(owner().submit({ key: keys.first })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await owner().mine()).request).toBeNull();
    expect(boundary.current.rows("renewalRequests")).toHaveLength(0);
    expect(boundary.current.rows("renewalRequestEvents")).toHaveLength(0);
    expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
  });

  it("feature off does not enter request IO and leaves fresh subscription verification independent", async () => {
    vi.stubEnv("MILON_RENEWAL_REQUESTS", "0");
    expect(await owner().enabled()).toBe(false);
    await expect(owner().mine()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(owner().submit({ key: keys.first })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(admin().queue(filter)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(agent().renewalQueue(filter)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(boundary.current.requestReads()).toBe(0);
    const fresh = await usersRouter.createCaller(journeyUserContext("owner-agent", "store-agent") as any).checkSubscription();
    expect(fresh.status).toBe("expired"); expect(financialCounts()).toEqual({ subscriptions: 2, commissions: 1 });
  });
});
