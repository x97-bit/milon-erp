import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { schema } from "./db";
import { legacyStoreTransaction } from "./renewalRequestFinanceFence";
import { quoteApprovedAgentSubscription } from "./agentSubscriptionPlans";
import { pickEffectiveSubscription, renewalStartDate } from "./subscriptionEffective";
import { writeApprovedSubscription } from "./renewalRequestFinanceWriter";

/** ON-only compatibility path for a store never managed by the request ledger.
 * Managed stores must use the tracked decision, including after terminal success. */
export async function renewUnmanagedAgentStore(input: { storeId: string; plan: "basic"; months: number }, agentId: string) {
  return legacyStoreTransaction(input.storeId, "positive", agentId, async (tx, now) => {
    const [store] = await tx.select().from(schema.stores).where(eq(schema.stores.id, input.storeId)).limit(1).for("update");
    if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
    const effective = pickEffectiveSubscription(await tx.select().from(schema.subscriptions)
      .where(eq(schema.subscriptions.storeId, input.storeId)).for("update"), now);
    if (effective && ["suspended", "cancelled"].includes(effective.status)) throw new TRPCError({ code: "FORBIDDEN", message: "الاشتراك موقوف أو ملغى" });
    const [agent] = await tx.select().from(schema.agents).where(eq(schema.agents.id, agentId)).limit(1).for("update");
    if (!agent || agent.isActive !== true) throw new TRPCError({ code: "FORBIDDEN" });
    // Compatibility only: keep the old any-matching-commission permission for
    // NEVER-managed stores. The stricter unique/current scope is tracked-only.
    const [scope] = await tx.select().from(schema.agentCommissions).where(and(
      eq(schema.agentCommissions.agentId, agentId), eq(schema.agentCommissions.storeId, input.storeId),
    )).limit(1).for("update");
    if (!scope) throw new TRPCError({ code: "FORBIDDEN", message: "هذا المتجر ليس من عملائك" });
    const quote = await quoteApprovedAgentSubscription(input.plan, input.months, tx, now);
    const result = await writeApprovedSubscription(tx, {
      storeId: input.storeId, storeName: scope.storeName, quote, startDate: renewalStartDate(effective, now), now, agent,
    });
    return { success: true, commissionAmount: result.amounts!.commissionAmount,
      ownerAmount: result.amounts!.ownerAmount, newEndDate: result.endDate };
  });
}
