// TEST ONLY. Reuses Domain double; complex SQL receives modeled fixture projections.
// Queue/current-agent projections below are NOT validation of production SQL.
import { getTableName } from "drizzle-orm";
import * as schema from "../../drizzle/schema";
import { createDomainDouble, compilePredicate, type DoubleQuery } from "../renewalRequestDomainTestDouble";
import { pickEffectiveSubscription } from "../subscriptionEffective";
import { subscriptionAccessStatus } from "../subscriptionAccess";
import { JOURNEY_NOW } from "./renewalRequestJourneySeeds";

export function createJourneyExecutor(seed: Record<string, any[]>) {
  const shared = createDomainDouble();
  const tables = schema as any;
  for (const [name, rows] of Object.entries(seed)) shared.seed(tables[name], rows);
  const rows = (name: string) => shared.rows(tables[name]);
  let failReceipt = false;
  const currentAgent = (storeId: string) => {
    const effective = pickEffectiveSubscription(rows("subscriptions").filter((r: any) => r.storeId === storeId), JOURNEY_NOW);
    const ids = [...new Set(rows("agentCommissions").filter((r: any) => r.storeId === storeId && r.subscriptionId === effective?.id && ["pending", "settled", "referral"].includes(r.status) && ["new_subscription", "renewal"].includes(r.type)).map((r: any) => r.agentId))];
    return ids.length === 1 && rows("agents").some((r: any) => r.id === ids[0] && r.isActive === true) ? ids[0] : null;
  };
  const validAssignment = (request: any) => {
    const store = rows("stores").find((r: any) => r.id === request.storeId);
    const effective = pickEffectiveSubscription(rows("subscriptions").filter((r: any) => r.storeId === request.storeId), JOURNEY_NOW);
    const status = subscriptionAccessStatus(effective, JOURNEY_NOW);
    return Boolean(request.assigneeAgentId && store?.isActive && !["suspended", "cancelled"].includes(status) && currentAgent(request.storeId) === request.assigneeAgentId);
  };
  const projectedQueue = (q: DoubleQuery) => {
    // Explicit modeled query fixture; no SQL engine. Read source's bound filter
    // values and provide joined rows/counts for actual route/service DTO handling.
    const dates = q.params.filter((v: any) => v instanceof Date || (typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v))).map((v: any) => v instanceof Date ? v : new Date(v.endsWith("Z") ? v : v.replace(" ", "T") + "Z")) as Date[];
    const from = dates[0]; const to = dates[1];
    const actorId = q.params.find((v: any) => typeof v === "string" && v.startsWith("agent-")) as string | undefined;
    const state = q.params.find((v: any) => ["received", "review", "needs_owner", "activated", "closed"].includes(v)) as string | undefined;
    const actionable = q.sql.includes("in ('received','review')");
    const adminActionable = !actorId && actionable;
    let selected = rows("renewalRequests").filter((r: any) => {
      const valid = validAssignment(r);
      const status = r.openSlot === 1 && r.assigneeAgentId && !valid ? "review" : r.status;
      return (!from || r.createdAt >= from) && (!to || r.createdAt < to) &&
        (!actorId || (r.assigneeAgentId === actorId && valid)) &&
        (!adminActionable || !valid) && (!actionable || ["received", "review"].includes(status)) && (!state || state === status);
    });
    selected = [...selected].sort((a: any, b: any) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
    if (q.projection.total) return [{ total: selected.length }];
    const cursorId = q.params.find((v: any) => typeof v === "string" && rows("renewalRequests").some((r: any) => r.id === v));
    const cursorAt = rows("renewalRequests").find((r: any) => r.id === cursorId)?.createdAt;
    if (cursorAt && cursorId) selected = selected.filter((r: any) => r.createdAt < cursorAt || (r.createdAt.getTime() === cursorAt.getTime() && String(r.id).localeCompare(String(cursorId)) < 0));
    return selected.slice(0, q.limit).map((request: any) => {
      const store = rows("stores").find((r: any) => r.id === request.storeId);
      const effective = pickEffectiveSubscription(rows("subscriptions").filter((r: any) => r.storeId === request.storeId), JOURNEY_NOW);
      const status = subscriptionAccessStatus(effective, JOURNEY_NOW);
      const expiredKnown = status === "expired" && ["basic", "trial"].includes((effective as any)?.plan);
      return { request, storeName: store?.name, agentName: rows("agents").find((r: any) => r.id === request.assigneeAgentId)?.name ?? null,
        valid: validAssignment(request), effective: effective ?? null, currentAgent: currentAgent(request.storeId), effectiveId: expiredKnown ? effective?.id : null, storeActive: store?.isActive };
    });
  };
  shared.overrides.push((q: DoubleQuery) => {
    if (q.op !== "select") return undefined;
    if (q.table === "subscription_plans") return rows("subscriptionPlans").filter((plan: any) => plan.planKey === q.params[0] && plan.status === q.params[1] && plan.effectiveFrom <= JOURNEY_NOW && (plan.effectiveUntil === null || plan.effectiveUntil > JOURNEY_NOW));
    if (q.table === "users" && q.projection?.userId && q.projection?.userActive) {
      const user = rows("users").find((r: any) => r.openId === q.params[0]);
      const store = rows("stores").find((r: any) => r.id === user?.storeId);
      return user ? [{ userId: user.openId, storeId: user.storeId, role: user.role, name: user.displayName, username: user.username, userActive: user.isActive, password: user.password, storeActive: store?.isActive ?? null }] : [];
    }
    if (q.table === "stores" && q.projection?.store && q.projection?.principal) {
      const storeId = q.params[0]; const actorId = q.params[1];
      const store = rows("stores").find((r: any) => r.id === storeId && r.ownerOpenId === actorId);
      const principal = rows("users").find((r: any) => r.openId === actorId);
      return store && principal ? [{ store, principal: { ...principal, active: principal.isActive } }] : [];
    }
    if (q.table === "stores" && q.projection?.agentId) return [{ agentId: currentAgent(q.params[0] as string) }];
    if (q.table === "renewal_requests" && (q.projection?.total || q.projection?.request)) return projectedQueue(q);
    return undefined;
  });
  const update = (table: any) => ({ set: (patch: any) => ({ where: async (predicate: any) => {
    const tableName = getTableName(table);
    if (tableName === "renewal_request_events" && patch.outcome === "succeeded" && failReceipt) {
      failReceipt = false;
      throw new Error("Synthetic receipt-finalization failure after actual finance writes");
    }
    if (tableName === "agents" && patch.totalEarnings?.queryChunks) {
      // Source finance already computed the amounts. Apply those bound increments
      // without copying quote/commission formulas or pretending to execute SQL.
      const id = compilePredicate(predicate).params[0];
      const agent = rows("agents").find((r: any) => r.id === id);
      const increment = (value: any) => value.queryChunks.find((chunk: any) => typeof chunk === "number");
      patch = { ...patch, totalEarnings: String(Number(agent.totalEarnings) + increment(patch.totalEarnings)), pendingBalance: String(Number(agent.pendingBalance) + increment(patch.pendingBalance)) };
    }
    return shared.db.update(table).set(patch).where(predicate);
  } }) });
  const db = { ...shared.db, update,
    transaction: (run: (tx: any) => any, config?: any) => shared.db.transaction((tx: any) => run({ ...tx, update }), config),
  };
  return { db, shared, rows,
    snapshot: () => structuredClone(Object.fromEntries(Object.keys(seed).map(name => [name, rows(name)]))),
    failNextReceipt: () => { failReceipt = true; },
    requestReads: () => shared.queries.filter((q: DoubleQuery) => q.op === "select" && ["renewal_requests", "renewal_request_events"].includes(q.table)).length,
  };
}
