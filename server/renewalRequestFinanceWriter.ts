import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { schema } from "./db";
import type { FinanceTx } from "./renewalRequestFinanceFence";
import { calculateAgentCommissionAmounts, type quoteApprovedAgentSubscription } from "./agentSubscriptionPlans";
import { addMonths } from "./subscriptionEffective";

type Quote = Awaited<ReturnType<typeof quoteApprovedAgentSubscription>>;
/** Shared exact writer, not a separate pricing engine. Caller establishes scope,
 * approved quote, locks and idempotency. Calculation functions remain canonical. */
export async function writeApprovedSubscription(tx: FinanceTx, input: {
  storeId: string; storeName: string | null; quote: Quote; startDate: Date; now: Date;
  agent?: typeof schema.agents.$inferSelect; paymentMethod?: string | null; notes?: string;
}) {
  const { agent, quote } = input;
  const amounts = agent ? calculateAgentCommissionAmounts({
    commissionType: agent.commissionType, fixedCommission: agent.fixedCommission,
    commissionRate: agent.commissionRate, quoteAmountIQD: quote.amountIQD,
  }) : null;
  const subscriptionId = nanoid();
  const commissionId = agent ? nanoid() : null;
  const endDate = addMonths(input.startDate, quote.months);
  await tx.insert(schema.subscriptions).values({
    id: subscriptionId, storeId: input.storeId, plan: quote.key, status: "active", startDate: input.startDate, endDate,
    maxUsers: quote.maxUsers, maxProducts: quote.maxProducts, maxMonthlySales: quote.maxMonthlySales,
    storageQuotaMB: quote.storageQuotaMB, amount: quote.amountIQD.toString(), currency: "IQD",
    paymentMethod: agent ? "cash" : input.paymentMethod ?? null,
    notes: input.notes ?? (agent ? `تجديد بواسطة الوكيل: ${agent.name} — تسعير خادمي للخطة الأساسية` : "تسعير الخطة الخادمي المعتمد"),
    createdAt: input.now, updatedAt: input.now,
  });
  if (agent && amounts && commissionId) {
    await tx.insert(schema.agentCommissions).values({
      id: commissionId, agentId: agent.id, storeId: input.storeId, subscriptionId,
      saleAmount: quote.amountIQD.toString(), commissionAmount: amounts.commissionAmount.toString(),
      ownerAmount: amounts.ownerAmount.toString(), currency: "IQD", status: "pending",
      storeName: input.storeName, planName: quote.key, type: "renewal", createdAt: input.now,
    });
    await tx.update(schema.agents).set({ totalEarnings: sql`total_earnings + ${amounts.commissionAmount}`,
      pendingBalance: sql`pending_balance + ${amounts.ownerAmount}`, updatedAt: input.now }).where(eq(schema.agents.id, agent.id));
  }
  return { subscriptionId, commissionId, startDate: input.startDate, endDate, amounts };
}
