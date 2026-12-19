import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const mock = vi.hoisted(() => ({ db: {} as any, state: {} as Record<string, any[]>, reads: [] as any[], writes: [] as any[], failTable: "", scope: "agent-a", queue: Promise.resolve() }));
vi.mock("drizzle-orm", async original => ({ ...await original<typeof import("drizzle-orm")>(),
  eq: (column: any, value: any) => ({ kind: "eq", column, value }),
  and: (...parts: any[]) => ({ kind: "and", parts }),
  or: (...parts: any[]) => ({ kind: "or", parts }),
  lte: (column: any, value: any) => ({ kind: "lte", column, value }),
  gt: (column: any, value: any) => ({ kind: "gt", column, value }),
  isNull: (column: any) => ({ kind: "null", column }),
}));
vi.mock("./db", async () => ({ db: mock.db, schema: await import("../drizzle/schema"), queryCache: { invalidate: vi.fn() } }));
const schema = await import("../drizzle/schema");
const { executeRequestEffect } = await import("./renewalRequestEffects");
const { originFingerprint } = await import("./renewalRequestDomain");
const { assertNoManagedRenewalRequest, legacyStoreTransaction } = await import("./renewalRequestFinanceFence");
const { mutateLegacyAdminSubscription } = await import("./renewalRequestFinanceLegacyAdmin");
const { renewUnmanagedAgentStore } = await import("./renewalRequestFinanceLegacyAgent");
const NOW = new Date("2026-12-09T20:00:00.987Z");

function field(column: any): string {
  const table = column?.table;
  return Object.keys(table ?? {}).find(k => table[k] === column) ?? "";
}
function matches(row: any, c: any): boolean {
  if (!c) return true;
  if (c.kind === "and") return c.parts.every((p: any) => matches(row, p));
  if (c.kind === "or") return c.parts.some((p: any) => matches(row, p));
  const v = row[field(c.column)];
  if (c.kind === "eq") return v === c.value;
  if (c.kind === "null") return v == null;
  if (c.kind === "lte") return v <= c.value;
  if (c.kind === "gt") return v > c.value;
  throw new Error("Unsupported predicate in synthetic double");
}
function executor(inTx: boolean): any {
  return {
    select(selection: any) {
      let table: any, condition: any, locked = false, maximum = Infinity;
      const run = async () => {
        const name = getTableName(table); mock.reads.push({ name, locked, inTx });
        let rows = (mock.state[name] ?? []).filter(r => matches(r, condition)).slice(0, maximum);
        if (selection?.agentId && name === "stores") return rows.map(() => ({ agentId: mock.scope }));
        if (selection) rows = rows.map(row => Object.fromEntries(Object.entries(selection).map(([key, col]) => [key, row[field(col)]])));
        return structuredClone(rows);
      };
      const chain: any = { from: (t: any) => { table = t; return chain; }, where: (c: any) => { condition = c; return chain; },
        limit: (n: number) => { maximum = n; return chain; }, orderBy: () => chain, for: () => { locked = true; return chain; },
        then: (yes: any, no: any) => run().then(yes, no) };
      return chain;
    },
    insert(table: any) { return { values: async (values: any) => {
      const name = getTableName(table); if (name === mock.failTable) throw new Error("synthetic write failure");
      mock.writes.push({ name, values, inTx }); (mock.state[name] ??= []).push(structuredClone(values));
    } }; },
    update(table: any) { return { set: (values: any) => ({ where: async (condition: any) => {
      const name = getTableName(table); if (name === mock.failTable) throw new Error("synthetic write failure");
      mock.writes.push({ name, values, inTx });
      for (const row of mock.state[name] ?? []) if (matches(row, condition)) {
        // Balance expressions are deliberately not reimplemented: assert SQL writes
        // exist, while pricing/commission tests inspect their canonical insert amounts.
        for (const [key, value] of Object.entries(values)) if (!(value && typeof value === "object" && "queryChunks" in value)) row[key] = value;
      }
    } }) }; },
  };
}
function seed(actor = "agent") {
  const origin = { id: "origin-a", storeId: "store-a", plan: "basic", status: "expired", amount: "300000", currency: "IQD",
    startDate: new Date("2025-01-01Z"), endDate: new Date("2026-11-01Z"), createdAt: new Date("2025-01-01Z"), updatedAt: new Date("2026-11-01Z") };
  mock.state = {
    stores: [{ id: "store-a", name: "Synthetic A", isActive: true }, { id: "store-b", name: "Synthetic B", isActive: true }],
    subscriptions: [origin],
    renewal_requests: [{ id: "request-a", storeId: "store-a", purpose: "access", kind: "renewal", status: "review", openSlot: 1, version: 2,
      assigneeAgentId: actor === "agent" ? "agent-a" : null, originSubscriptionId: origin.id, originFingerprint: originFingerprint(origin), subscriptionId: null }],
    renewal_request_events: [{ id: "claim-a", requestId: "request-a", storeId: "store-a", executionSlot: 1, outcome: "claimed", actorRole: actor, actorId: `${actor}-a`, subscriptionId: null }],
    agents: [{ id: "agent-a", name: "Synthetic agent", isActive: true, commissionType: "percentage", commissionRate: "20", fixedCommission: null }],
    users: [{ openId: "admin-a", role: "admin", isActive: true }],
    agent_commissions: [{ id: "prior", storeId: "store-a", agentId: "agent-a", subscriptionId: "origin-a", storeName: "Synthetic A" }],
    subscription_plans: [{ id: "price-a", planKey: "basic", name: "Basic", status: "approved", annualAmountIQD: 300000,
      maxUsers: 5, maxProducts: 1000, maxMonthlySales: 5000, storageQuotaMB: 1024,
      effectiveFrom: new Date("2025-01-01Z"), effectiveUntil: null }], audit_log: [],
  };
}
function effect(actor: "agent" | "admin" = "agent", storeId = "store-a") {
  return mock.db.transaction((tx: any) => executeRequestEffect(tx, { storeId, requestId: "request-a", actor: { role: actor, id: `${actor}-a` }, months: 3, now: NOW }));
}
beforeEach(() => {
  process.env.MILON_RENEWAL_REQUESTS = "1"; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  mock.reads = []; mock.writes = []; mock.failTable = ""; mock.scope = "agent-a"; mock.queue = Promise.resolve(); seed();
  Object.assign(mock.db, executor(false), { transaction: (run: any) => {
    const result = mock.queue.then(async () => {
      const before = structuredClone(mock.state), writes = mock.writes.length;
      try { return await run(executor(true)); } catch (error) { mock.state = before; mock.writes.length = writes; throw error; }
    });
    mock.queue = result.then(() => undefined, () => undefined); return result;
  } });
});
afterEach(() => { delete process.env.MILON_RENEWAL_REQUESTS; vi.useRealTimers(); });

describe("real finance effects in a deterministic transaction double (not database integration)", () => {
  it("writes a linked subscription, commission and balance under passed tx and locked approved price", async () => {
    const result = await effect();
    expect(result.startDate.toISOString()).toBe("2026-12-09T20:00:00.000Z");
    expect(result.endDate.toISOString()).toBe("2027-03-09T20:00:00.000Z");
    expect(mock.state.subscriptions.at(-1)).toMatchObject({ id: result.subscriptionId, storeId: "store-a", amount: "75000", currency: "IQD" });
    expect(mock.state.agent_commissions.at(-1)).toMatchObject({ id: result.commissionId, subscriptionId: result.subscriptionId, commissionAmount: "15000", ownerAmount: "60000" });
    expect(mock.reads.find(x => x.name === "subscription_plans")).toMatchObject({ inTx: true, locked: true });
    expect(mock.writes.every(w => w.inTx)).toBe(true);
    expect(mock.writes.some(w => w.name === "stores")).toBe(false);
  });
  it("permits only the exact existing admin principal and never adds agent commission", async () => {
    seed("admin"); const result = await effect("admin");
    expect(result.commissionId).toBeNull(); expect(mock.state.agent_commissions).toHaveLength(1);
  });
  it("denies admin execution of an assigned request, even with a matching claim", async () => {
    seed("admin"); mock.state.renewal_requests[0].assigneeAgentId = "agent-a";
    await expect(effect("admin")).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(mock.writes).toHaveLength(0);
  });
  it("denies unreviewed received execution even with a matching claim", async () => {
    mock.state.renewal_requests[0].status = "received";
    await expect(effect()).rejects.toMatchObject({ code: "CONFLICT" }); expect(mock.writes).toHaveLength(0);
  });
  it.each(["root", "super_admin", "store_admin", "user"])("rejects %s as an admin effect principal", async role => {
    seed("admin"); mock.state.users[0].role = role;
    await expect(effect("admin")).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(mock.writes).toHaveLength(0);
  });
  it.each(["scope", "agent-disabled", "store-disabled", "frozen", "cross-store", "completed", "missing-claim", "wrong-actor", "retired-price"])("fails closed on %s before money writes", async reason => {
    if (reason === "scope") mock.scope = "agent-b";
    if (reason === "agent-disabled") mock.state.agents[0].isActive = false;
    if (reason === "store-disabled") mock.state.stores[0].isActive = false;
    if (reason === "frozen") mock.state.subscriptions[0].status = "suspended";
    if (reason === "completed") mock.state.renewal_request_events[0].outcome = "succeeded";
    if (reason === "missing-claim") mock.state.renewal_request_events = [];
    if (reason === "wrong-actor") mock.state.renewal_request_events[0].actorId = "agent-b";
    if (reason === "retired-price") mock.state.subscription_plans[0].status = "retired";
    await expect(effect("agent", reason === "cross-store" ? "store-b" : "store-a")).rejects.toThrow(); expect(mock.writes).toHaveLength(0);
  });
  it("rolls back subscription if commission or balance write fails", async () => {
    for (const table of ["agent_commissions", "agents"]) {
      seed(); mock.failTable = table;
      await expect(effect()).rejects.toThrow("synthetic write failure"); expect(mock.state.subscriptions).toHaveLength(1); expect(mock.writes).toHaveLength(0);
    }
  });
  it("a serialized duplicate cannot repeat the financial effect even before receipt finalize", async () => {
    const results = await Promise.allSettled([effect(), effect()]);
    expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(mock.state.subscriptions).toHaveLength(2); expect(mock.state.agent_commissions).toHaveLength(2);
  });
  it("flag OFF touches no request table or money", async () => {
    delete process.env.MILON_RENEWAL_REQUESTS;
    await expect(effect()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await assertNoManagedRenewalRequest(executor(true), "store-a");
    expect(mock.reads).toHaveLength(0); expect(mock.writes).toHaveLength(0);
  });
});

describe("legacy fencing, negative races and deliberate administrative correction", () => {
  it.each(["review", "activated", "closed"])("blocks positive legacy for ANY %s managed request", async status => {
    mock.state.renewal_requests[0].status = status;
    if (status !== "review") mock.state.renewal_requests[0].openSlot = null;
    await expect(renewUnmanagedAgentStore({ storeId: "store-a", plan: "basic", months: 3 }, "agent-a")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mock.writes).toHaveLength(0);
  });
  it("never-managed legacy preserves historical commission scope, even when tracked scope is ambiguous", async () => {
    mock.state.renewal_requests = []; mock.scope = "agent-b";
    await expect(renewUnmanagedAgentStore({ storeId: "store-a", plan: "basic", months: 3 }, "agent-a")).resolves.toMatchObject({ success: true });
  });
  it("freeze first prevents a competing effect and atomically reroutes history", async () => {
    const freeze = mutateLegacyAdminSubscription({ kind: "freeze", id: "origin-a" }, { userId: "admin-a" });
    // The locator is not a lock: deliberately wait until the synthetic freeze
    // transaction acquired the store before launching the competing effect.
    while (!mock.reads.some(x => x.name === "stores" && x.locked)) await Promise.resolve();
    const results = await Promise.allSettled([freeze, effect()]);
    expect(results[0].status).toBe("fulfilled"); expect(results[1].status).toBe("rejected");
    expect(mock.state.subscriptions).toHaveLength(1); expect(mock.state.stores[0].isActive).toBe(false);
    expect(mock.state.renewal_requests[0]).toMatchObject({ assigneeAgentId: null, status: "review", version: 3 });
    expect(mock.state.renewal_request_events.at(-1).action).toBe("admin_review_required");
    const locks = mock.reads.filter(x => x.locked).map(x => x.name);
    expect(locks.indexOf("stores")).toBeLessThan(locks.indexOf("renewal_requests"));
    expect(locks.indexOf("renewal_requests")).toBeLessThan(locks.indexOf("subscriptions"));
  });
  it("effect first then freeze preserves one effect but blocks access", async () => {
    await effect(); await mutateLegacyAdminSubscription({ kind: "freeze", id: "origin-a" }, { userId: "admin-a" });
    expect(mock.state.subscriptions).toHaveLength(2); expect(mock.state.stores[0].isActive).toBe(false);
  });
  it("history failure rolls back the entire negative mutation", async () => {
    mock.failTable = "renewal_request_events";
    await expect(mutateLegacyAdminSubscription({ kind: "cancel", id: "origin-a" }, { userId: "admin-a" })).rejects.toThrow();
    expect(mock.state.stores[0].isActive).toBe(true); expect(mock.state.subscriptions[0].status).toBe("expired");
    expect(mock.state.renewal_requests[0].assigneeAgentId).toBe("agent-a"); expect(mock.writes).toHaveLength(0);
  });
  it("explicit unfreeze preserves dates and money and does not mark request activated", async () => {
    mock.state.subscriptions[0].status = "suspended"; mock.state.stores[0].isActive = false;
    const before = mock.state.subscriptions[0].endDate.getTime();
    await mutateLegacyAdminSubscription({ kind: "unfreeze", id: "origin-a" }, { userId: "admin-a" });
    expect(mock.state.stores[0].isActive).toBe(true); expect(mock.state.subscriptions[0].endDate.getTime()).toBe(before);
    expect(mock.state.renewal_requests[0]).toMatchObject({ status: "review", assigneeAgentId: null });
    expect(mock.state.subscriptions).toHaveLength(1); expect(mock.state.agent_commissions).toHaveLength(1);
  });
  it("generic status freeze preserves legacy subscription-only store behavior", async () => {
    await mutateLegacyAdminSubscription({ kind: "update", id: "origin-a", status: "suspended" }, { userId: "admin-a" });
    expect(mock.state.subscriptions[0].status).toBe("suspended"); expect(mock.state.stores[0].isActive).toBe(true);
  });
  it("positive duration and active status cannot replay a terminal receipt", async () => {
    mock.state.renewal_requests[0].status = "activated"; mock.state.renewal_requests[0].openSlot = null;
    for (const input of [{ kind: "adjust", id: "origin-a", days: 30 }, { kind: "update", id: "origin-a", status: "active" }] as const) {
      await expect(mutateLegacyAdminSubscription(input, { userId: "admin-a" })).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(mock.writes).toHaveLength(0);
  });
});
