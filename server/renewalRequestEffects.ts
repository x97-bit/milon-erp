import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { schema } from "./db";
import type { RenewalActor } from "../shared/renewalRequests";
import type { FinanceTx } from "./renewalRequestFinanceFence";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { quoteApprovedAgentSubscription, validateAgentSubscriptionRequest } from "./agentSubscriptionPlans";
import { isLiveSubscription, pickEffectiveSubscription, renewalStartDate } from "./subscriptionEffective";
import { currentAgentId, entitlement, originFingerprint } from "./renewalRequestDomain";
import { writeApprovedSubscription } from "./renewalRequestFinanceWriter";
import { isPinnedPlatformOwner } from "./platformIdentity";

export type RequestEffectInput = { storeId: string; requestId: string; actor: RenewalActor; months: number; now: Date };
export type RequestEffect = { subscriptionId: string; commissionId: string | null; startDate: Date; endDate: Date };

/** The domain owns store -> request locking and the execution claim. No nested
 * transaction, receipt, cache operation, new store or caller-supplied price here. */
export async function executeRequestEffect(tx: FinanceTx, input: RequestEffectInput): Promise<RequestEffect> {
  if (!renewalRequestsEnabled()) throw new TRPCError({ code: "NOT_FOUND", message: "الميزة غير مفعلة" });
  validateAgentSubscriptionRequest("basic", input.months);
  if (!Number.isFinite(input.now.getTime())) throw new TRPCError({ code: "BAD_REQUEST" });
  const [store] = await tx.select().from(schema.stores).where(eq(schema.stores.id, input.storeId)).limit(1).for("update");
  if (!store || store.isActive !== true) throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير متاح للتفعيل" });
  const [request] = await tx.select().from(schema.renewalRequests).where(and(
    eq(schema.renewalRequests.id, input.requestId), eq(schema.renewalRequests.storeId, input.storeId),
  )).limit(1).for("update");
  if (!request || request.openSlot !== 1 || request.status !== "review" || request.subscriptionId || request.kind === "access") {
    throw new TRPCError({ code: "CONFLICT", message: "الطلب لا يقبل التنفيذ المالي؛ أعد المراجعة" });
  }
  // Require the domain's unique, transaction-local execution claim. A completed
  // claim must never run finance again, even if someone calls this helper directly.
  const [claim] = await tx.select().from(schema.renewalRequestEvents).where(and(
    eq(schema.renewalRequestEvents.requestId, input.requestId),
    eq(schema.renewalRequestEvents.storeId, input.storeId),
    eq(schema.renewalRequestEvents.executionSlot, 1),
  )).limit(1).for("update");
  if (!claim || claim.outcome !== "claimed" || claim.actorRole !== input.actor.role || claim.actorId !== input.actor.id || claim.subscriptionId) {
    throw new TRPCError({ code: "CONFLICT", message: "يلزم أمر تنفيذ متتبّع صالح" });
  }
  const rows = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.storeId, input.storeId)).for("update");
  const effective = pickEffectiveSubscription(rows, input.now);
  if (!effective || effective.status === "suspended" || effective.status === "cancelled" || isLiveSubscription(effective, input.now) || !effective.endDate || effective.endDate >= input.now) {
    throw new TRPCError({ code: "CONFLICT", message: "تغير الاستحقاق أو أوقفته الإدارة؛ أعد المراجعة بدون تحصيل" });
  }
  if (effective.id !== request.originSubscriptionId || originFingerprint(effective) !== request.originFingerprint || entitlement(rows, input.now).kind !== request.kind) {
    throw new TRPCError({ code: "CONFLICT", message: "تغير الاشتراك الأصلي؛ أعد المراجعة" });
  }

  let agent: typeof schema.agents.$inferSelect | undefined;
  if (input.actor.role === "agent") {
    if (request.assigneeAgentId !== input.actor.id) throw new TRPCError({ code: "FORBIDDEN" });
    [agent] = await tx.select().from(schema.agents).where(eq(schema.agents.id, input.actor.id)).limit(1).for("update");
    if (!agent || agent.isActive !== true) throw new TRPCError({ code: "FORBIDDEN" });
    // Shared domain predicate: only one legitimate principal linked to the
    // current entitlement, never an arbitrary historical commission.
    const [scope] = await tx.select({ agentId: currentAgentId(schema.stores.id, input.now) }).from(schema.stores)
      .where(eq(schema.stores.id, input.storeId)).limit(1).for("update");
    if (scope?.agentId !== agent.id) throw new TRPCError({ code: "FORBIDDEN", message: "علاقة الوكيل غير صالحة أو ملتبسة" });
  } else {
    if (request.assigneeAgentId !== null) throw new TRPCError({ code: "FORBIDDEN", message: "يلزم تحويل الطلب للإدارة قبل التنفيذ" });
    const [admin] = await tx.select().from(schema.users).where(eq(schema.users.openId, input.actor.id)).limit(1).for("update");
    // Recheck the persisted identity under the effect lock, never an effective/client role hint.
    if (!admin || admin.openId !== input.actor.id || admin.isActive !== true ||
        (admin.role !== "admin" && !isPinnedPlatformOwner(admin.openId))) throw new TRPCError({ code: "FORBIDDEN" });
  }
  const quote = await quoteApprovedAgentSubscription("basic", input.months, tx, input.now);
  // subscriptions dates are TIMESTAMP(0); return precisely the values which
  // MySQL persists, not millisecond dates a receipt could never match.
  const effectNow = new Date(Math.floor(input.now.getTime() / 1000) * 1000);
  const startDate = agent ? renewalStartDate(effective, effectNow) : effectNow;
  const { subscriptionId, commissionId, endDate } = await writeApprovedSubscription(tx, {
    storeId: store.id, storeName: store.name, quote, startDate, now: effectNow, agent,
  });
  return { subscriptionId, commissionId, startDate, endDate };
}
