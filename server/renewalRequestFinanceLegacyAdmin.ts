import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { legacyStoreTransaction, legacySubscriptionTransaction } from "./renewalRequestFinanceFence";
import { quoteApprovedAgentSubscription } from "./agentSubscriptionPlans";
import { writeApprovedSubscription } from "./renewalRequestFinanceWriter";

type AdminActor = { userId: string; name?: string | null };
export function adjustedSubscriptionEndDate(currentEnd: Date, days: number): Date {
  return new Date(currentEnd.getTime() + days * 24 * 60 * 60 * 1000);
}
export async function createUnmanagedAdminSubscription(input: {
  storeId: string; plan: "basic"; months: number; paymentMethod?: string; notes?: string;
}, actor: AdminActor) {
  return legacyStoreTransaction(input.storeId, "positive", actor.userId, async (tx, now) => {
    const quote = await quoteApprovedAgentSubscription(input.plan, input.months, tx, now);
    const { subscriptionId: id } = await writeApprovedSubscription(tx, {
      storeId: input.storeId, storeName: null, quote, startDate: now, now, paymentMethod: input.paymentMethod || null,
      notes: input.notes ? `${input.notes} — تسعير الخطة الخادمي المعتمد` : "تسعير الخطة الخادمي المعتمد",
    });
    await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: input.storeId, userId: actor.userId,
      action: "subscription_created", resource: "subscriptions", resourceId: id,
      details: JSON.stringify({ plan: input.plan, createdBy: actor.name }), createdAt: now });
    return { id, success: true };
  });
}

type LegacyMutation =
  | { kind: "update"; id: string; status?: "active" | "expired" | "suspended" | "cancelled"; paymentMethod?: string; notes?: string }
  | { kind: "adjust"; id: string; days: number; reason?: string }
  | { kind: "endDate"; id: string; endDate: string; reason?: string }
  | { kind: "freeze"; id: string; reason?: string }
  | { kind: "cancel"; id: string; reason?: string }
  | { kind: "unfreeze"; id: string };

/** ON-only compatibility adapter. No new correction or payment policy: legacy
 * positive commands cannot be bound safely to a tracked request and fail closed.
 * A negative mutation and request reroute/history are one transaction. */
export async function mutateLegacyAdminSubscription(input: LegacyMutation, actor: AdminActor) {
  const result = await legacySubscriptionTransaction(input.id, sub => {
    if (input.kind === "update") return input.status === undefined ? "metadata" : input.status === "active" ? "positive" : "negative";
    if (input.kind === "freeze" || input.kind === "cancel") return "negative";
    // Explicit unfreeze is a deliberate access-only correction, never a renewal:
    // preserve dates/money and force any open request back to admin review.
    if (input.kind === "unfreeze") return "negative";
    if (input.kind === "adjust") return input.days > 0 ? "positive" : "negative";
    const end = new Date(input.endDate);
    if (!Number.isFinite(end.getTime())) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ غير صالح" });
    // setEndDate may reactivate even without extending: classify from locked state.
    return (end > new Date() && ["expired", "cancelled"].includes(sub.status)) || (sub.endDate !== null && end > sub.endDate) ? "positive" : "negative";
  }, actor.userId, async (tx, sub, now) => {
    const update: Record<string, unknown> = { updatedAt: now };
    let storeActive: boolean | undefined;
    let action: string;
    let details: Record<string, unknown>;
    let newEndDate: string | undefined;
    if (input.kind === "update") {
      if (input.status !== undefined) update.status = input.status;
      if (input.paymentMethod !== undefined) update.paymentMethod = input.paymentMethod;
      if (input.notes !== undefined) update.notes = input.notes;
      action = "subscription_updated";
      details = { changes: Object.keys(update), changedBy: actor.name };
    } else if (input.kind === "adjust" || input.kind === "endDate") {
      const currentEnd = sub.endDate ? new Date(sub.endDate) : new Date(now);
      const newEnd = input.kind === "adjust" ? adjustedSubscriptionEndDate(currentEnd, input.days) : new Date(input.endDate);
      if (!Number.isFinite(newEnd.getTime())) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ غير صالح" });
      const shouldReactivate = input.kind === "adjust"
        ? input.days > 0 && newEnd > now && sub.status === "expired"
        : newEnd > now && (sub.status === "expired" || sub.status === "cancelled");
      update.endDate = newEnd;
      if (shouldReactivate) { update.status = "active"; storeActive = true; }
      newEndDate = newEnd.toISOString();
      action = input.kind === "adjust" ? (input.days > 0 ? "subscription_extended" : "subscription_reduced") : "subscription_end_date_set";
      details = { ...(input.kind === "adjust" ? { days: input.days } : {}), previousEnd: sub.endDate?.toISOString() ?? null,
        newEnd: newEndDate, reason: input.reason, changedBy: actor.name };
    } else if (input.kind === "unfreeze") {
      update.status = "active"; update.notes = null; storeActive = true;
      action = "subscription_unfrozen"; details = { unfrozenBy: actor.name };
    } else {
      const freeze = input.kind === "freeze";
      update.status = freeze ? "suspended" : "cancelled";
      update.notes = input.reason || (freeze ? "تم التجميد من قبل مدير النظام" : "تم الحذف من قبل مدير النظام");
      storeActive = false;
      action = freeze ? "subscription_frozen" : "subscription_deleted";
      details = { reason: input.reason, [freeze ? "frozenBy" : "deletedBy"]: actor.name };
    }
    await tx.update(schema.subscriptions).set(update).where(eq(schema.subscriptions.id, sub.id));
    if (storeActive !== undefined) await tx.update(schema.stores).set({ isActive: storeActive, updatedAt: now }).where(eq(schema.stores.id, sub.storeId));
    await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: sub.storeId, userId: actor.userId, action,
      resource: "subscriptions", resourceId: sub.id, details: JSON.stringify(details), createdAt: now });
    return { success: true, storeId: sub.storeId, newEndDate };
  });
  return result;
}
