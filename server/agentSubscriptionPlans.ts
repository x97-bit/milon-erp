import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { db, schema } from "./db";

export const AGENT_SUBSCRIPTION_PLAN_KEYS = ["basic"] as const;
export type AgentSubscriptionPlanKey = (typeof AGENT_SUBSCRIPTION_PLAN_KEYS)[number];

export function validateAgentSubscriptionRequest(planKey: string, months = 12): asserts planKey is AgentSubscriptionPlanKey {
  if (!AGENT_SUBSCRIPTION_PLAN_KEYS.includes(planKey as AgentSubscriptionPlanKey) || !Number.isInteger(months) || months < 1 || months > 12) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الخطة أو مدة الاشتراك غير معتمدة" });
  }
}

export function prorateApprovedPlanAmount(annualAmountIQD: number, months: number) {
  if (!Number.isInteger(annualAmountIQD) || annualAmountIQD <= 0 || !Number.isInteger(months) || months < 1 || months > 12) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "بيانات الخطة أو مدة الاشتراك غير معتمدة" });
  }
  return Math.round((annualAmountIQD * months) / 12);
}

export function calculateAgentCommissionAmounts(params: {
  commissionType: string;
  fixedCommission: string | null;
  commissionRate: string;
  quoteAmountIQD: number;
}) {
  const { commissionType, fixedCommission, commissionRate, quoteAmountIQD } = params;
  const commissionAmount = commissionType === "fixed"
    ? Number.parseFloat(fixedCommission || "15000")
    : quoteAmountIQD * (Number.parseFloat(commissionRate) / 100);
  const ownerAmount = quoteAmountIQD - commissionAmount;
  if (!Number.isFinite(quoteAmountIQD) || quoteAmountIQD <= 0 || !Number.isFinite(commissionAmount) || commissionAmount < 0 || commissionAmount > quoteAmountIQD || ownerAmount < 0) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "إعداد عمولة الوكيل غير صالح لهذه الخطة المعتمدة" });
  }
  return { commissionAmount, ownerAmount };
}

/**
 * Server-only source of truth. A sale or renewal cannot proceed unless an
 * effective plan has been explicitly approved by a super administrator.
 */
export async function quoteApprovedAgentSubscription(
  planKey: AgentSubscriptionPlanKey,
  months = 12,
  executor: Pick<typeof db, "select"> = db,
  now: Date = new Date(),
) {
  validateAgentSubscriptionRequest(planKey, months);
  const query = executor.select().from(schema.subscriptionPlans).where(and(
    eq(schema.subscriptionPlans.planKey, planKey),
    eq(schema.subscriptionPlans.status, "approved"),
    lte(schema.subscriptionPlans.effectiveFrom, now),
    or(isNull(schema.subscriptionPlans.effectiveUntil), gt(schema.subscriptionPlans.effectiveUntil, now)),
  )).orderBy(desc(schema.subscriptionPlans.effectiveFrom)).limit(1);
  // Current, locked pricing inside the caller's transaction. Public quotes retain
  // their historical non-locking behavior; never start a nested transaction here.
  const [plan] = await (executor === db ? query : query.for("update"));

  if (!plan) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا توجد خطة معتمدة وفعالة لهذا الاشتراك" });
  }

  return {
    id: plan.id,
    key: plan.planKey as AgentSubscriptionPlanKey,
    nameAr: plan.name,
    annualPriceIQD: plan.annualAmountIQD,
    maxUsers: plan.maxUsers,
    maxProducts: plan.maxProducts,
    maxMonthlySales: plan.maxMonthlySales,
    storageQuotaMB: plan.storageQuotaMB,
    months,
    amountIQD: prorateApprovedPlanAmount(plan.annualAmountIQD, months),
  };
}
