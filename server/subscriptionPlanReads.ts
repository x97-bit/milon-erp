import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { subscriptionPlans, subscriptionPlanRevisions } from "../drizzle/schema";
import { platformPlanProposals } from "../drizzle/platformFinanceSchema";
import type { db } from "./db";
import type { superAdminProcedure } from "./trpc";

type Reader = Pick<typeof db, "select">;
export const subscriptionPlanPageInput = z.object({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
}).strict().default({ page: 1, pageSize: 20 });
export const awaitingSubscriptionPlanInput = z.object({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
  revisionId: z.string().min(1).max(64).optional(),
  planId: z.string().min(1).max(64).optional(),
  workflow: z.literal("v2").optional(),
}).strict().default({ page: 1, pageSize: 20 });
export type SubscriptionPlanPageInput = z.infer<typeof subscriptionPlanPageInput>;

/** Matches the existing agent quote's approved status and half-open effective window.
 * No proposal changes the catalog's state or price. Missing/invalid state stays unknown.
 */
export function effectivePlanPrice(plan: {
  status?: string | null; annualAmountIQD?: number | null;
  effectiveFrom?: Date | string | null; effectiveUntil?: Date | string | null;
}, now = new Date()): number | null {
  if (plan.status !== "approved" || !Number.isFinite(plan.annualAmountIQD) || !plan.effectiveFrom) return null;
  const from = new Date(plan.effectiveFrom).getTime();
  const until = plan.effectiveUntil == null ? Infinity : new Date(plan.effectiveUntil).getTime();
  return from <= now.getTime() && until > now.getTime() ? plan.annualAmountIQD! : null;
}

export async function readSubscriptionPlanCatalog(executor: Reader, now = new Date()) {
  const plans = await executor.select().from(subscriptionPlans)
    .orderBy(desc(subscriptionPlans.updatedAt), desc(subscriptionPlans.id));
  return { plans: plans.map(plan => ({ ...plan, effectiveAnnualAmountIQD: effectivePlanPrice(plan, now) })), readAt: now };
}

/** One joined read, with a lookahead row rather than an unbounded history or N+1 plan reads.
 * Awaiting and historical predicates are complements, including already processed proposals.
 * Stable ID tie-breaking ensures the final row is reachable on a fixed dataset.
 */
export async function readSubscriptionPlanRevisions(executor: Reader, input: SubscriptionPlanPageInput & { revisionId?: string }, awaiting: boolean) {
  const category = awaiting
    ? and(eq(subscriptionPlanRevisions.action, "proposed"), isNull(subscriptionPlanRevisions.processedAt))
    : sql`NOT (${subscriptionPlanRevisions.action} = 'proposed' AND ${subscriptionPlanRevisions.processedAt} IS NULL)`;
  const predicate = input.revisionId ? and(category, eq(subscriptionPlanRevisions.id, input.revisionId)) : category;
  const rows = await executor.select({ revision: subscriptionPlanRevisions, currentPlan: subscriptionPlans })
    .from(subscriptionPlanRevisions)
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptionPlanRevisions.planId))
    .where(predicate)
    .orderBy(desc(subscriptionPlanRevisions.createdAt), desc(subscriptionPlanRevisions.id))
    .limit(input.pageSize + 1).offset((input.page - 1) * input.pageSize);
  const now = new Date();
  return {
    items: rows.slice(0, input.pageSize).map(({ revision, currentPlan }) => ({
      ...revision,
      currentPlan: currentPlan ? { ...currentPlan, effectiveAnnualAmountIQD: effectivePlanPrice(currentPlan, now) } : null,
    })),
    page: input.page, pageSize: input.pageSize, hasMore: rows.length > input.pageSize, readAt: now,
  };
}

/** Reuses existing identity/access checks; introduces no delegated write capability. */
export async function readVersionedAwaitingPlans(executor: Reader, input: SubscriptionPlanPageInput & { revisionId?: string; planId?: string }) {
  const category = eq(platformPlanProposals.status, "pending");
  const rows = await executor.select({ proposal: platformPlanProposals, currentPlan: subscriptionPlans })
    .from(platformPlanProposals).leftJoin(subscriptionPlans, eq(subscriptionPlans.id, platformPlanProposals.planId))
    .where(and(category, input.revisionId ? eq(platformPlanProposals.id, input.revisionId) : undefined, input.planId ? eq(platformPlanProposals.planId, input.planId) : undefined))
    .orderBy(desc(platformPlanProposals.createdAt), desc(platformPlanProposals.id))
    .limit(input.pageSize + 1).offset((input.page - 1) * input.pageSize);
  const now = new Date();
  return { items: rows.slice(0, input.pageSize).map(({ proposal, currentPlan }) => ({
    id: proposal.id, planId: proposal.planId, action: "proposed", snapshot: proposal.draft, reason: proposal.reason,
    changedBy: proposal.createdBy, createdAt: proposal.createdAt, processedAt: proposal.approvedAt,
    processedBy: proposal.approvedBy,
    baseVersion: proposal.baseVersion, source: "versioned" as const,
    currentPlan: currentPlan ? { ...currentPlan, effectiveAnnualAmountIQD: effectivePlanPrice(currentPlan, now) } : null,
  })), page: input.page, pageSize: input.pageSize, hasMore: rows.length > input.pageSize, readAt: now };
}

export function subscriptionPlanReadProcedures(executor: Reader, procedure: typeof superAdminProcedure, versionedEnabled = () => false) {
  return {
    listSubscriptionPlanCatalog: procedure.query(() => readSubscriptionPlanCatalog(executor)),
    awaitingSubscriptionPlanDecisions: procedure.input(awaitingSubscriptionPlanInput)
      .query(async ({ input }) => {
        if (input.workflow === "v2" && (!versionedEnabled() || !input.revisionId || !input.planId)) return { items: [], page: input.page, pageSize: input.pageSize, hasMore: false, readAt: new Date() };
        return versionedEnabled() ? await readVersionedAwaitingPlans(executor, input) : await readSubscriptionPlanRevisions(executor, input, true);
      }),
    subscriptionPlanDecisionLog: procedure.input(subscriptionPlanPageInput)
      .query(({ input }) => readSubscriptionPlanRevisions(executor, input, false)),
  };
}
