import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { agents, agentCommissions, agentNotifications, subscriptionPlans, subscriptionPlanRevisions } from "../drizzle/schema";
import { platformFinanceAgentState, platformSettlements, platformSettlementAllocations, platformPlanVersions, platformPlanProposals, platformPlanDecisions } from "../drizzle/platformFinanceSchema";
import type { db } from "./db";
import { lockRetentionUser } from "./deletionRetention";

type Database = typeof db;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export const settlementV2Enabled = () => process.env.XM_ATOMIC_SETTLEMENTS_V2 === "1";
export const planApprovalV2Enabled = () => process.env.XM_VERSIONED_PLAN_APPROVAL_V2 === "1";
const fail = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };
const enabled = (value: boolean) => { if (!value) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Experimental financial workflow is OFF. No financial state was changed." }); };
export const financeHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// No rounding: reject excess precision rather than silently changing money.
export function exactMoney(value: string): bigint {
  if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)) throw new TRPCError({ code: "BAD_REQUEST", message: "Amount must fit the existing DECIMAL(12,2) precision; no rounding is applied." });
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function moneyText(value: bigint): string {
  if (value < 0n) fail("Negative balance or allocation: approved manual reconciliation is required.");
  return `${value / 100n}.${(value % 100n).toString().padStart(2, "0")}`;
}
export const settlementReviewInput = z.object({ agentId: z.string().min(1).max(64), amount: z.string().min(1).max(13), notes: z.string().max(1000).optional() }).strict();
export const settlementCommitInput = settlementReviewInput.extend({ requestKey: z.string().min(8).max(64), reviewToken: z.string().length(64) }).strict();
type SettlementInput = z.infer<typeof settlementReviewInput>;

async function lockedAgent(tx: Tx, agentId: string) {
  const [agent] = await tx.select().from(agents).where(eq(agents.id, agentId)).for("update");
  if (!agent) throw new TRPCError({ code: "NOT_FOUND", message: "Agent not found" });
  return agent;
}
async function buildSettlementReview(tx: Tx, input: SettlementInput, agent: Awaited<ReturnType<typeof lockedAgent>>) {
  const amount = exactMoney(input.amount);
  if (amount <= 0n) throw new TRPCError({ code: "BAD_REQUEST", message: "Amount must be positive." });
  const before = exactMoney(agent.pendingBalance);
  if (amount > before) fail("Amount exceeds current outstanding balance. Review again.");
  const [state] = await tx.select().from(platformFinanceAgentState).where(eq(platformFinanceAgentState.agentId, agent.id)).for("update");
  const lines = await tx.select().from(agentCommissions).where(eq(agentCommissions.agentId, agent.id)).orderBy(asc(agentCommissions.createdAt), asc(agentCommissions.id)).for("update");
  const allocations = await tx.select({ commissionId: platformSettlementAllocations.commissionId, amount: platformSettlementAllocations.amount })
    .from(platformSettlementAllocations).innerJoin(platformSettlements, eq(platformSettlements.id, platformSettlementAllocations.settlementId)).where(eq(platformSettlements.agentId, agent.id)).for("update");
  const applied = new Map<string, bigint>();
  for (const row of allocations) applied.set(row.commissionId, (applied.get(row.commissionId) ?? 0n) + exactMoney(row.amount));
  let outstanding = 0n;
  const available: { commissionId: string; outstanding: bigint }[] = [];
  for (const line of lines) {
    const used = applied.get(line.id) ?? 0n;
    const owner = exactMoney(line.ownerAmount);
    if (used > owner || (used > 0n && line.status !== "pending" && line.status !== "settled")) fail("Allocation discrepancy. Approved manual reconciliation is required.");
    if (line.status === "settled" && used > 0n && used !== owner) fail("Settled line has incomplete allocations. Approved manual reconciliation is required.");
    if (line.status !== "pending") continue;
    // Existing pendingBalance is IQD and represents ownerAmount, not commissionAmount.
    if (line.currency !== "IQD") fail("Mixed-currency legacy balance requires approved manual reconciliation; no conversion is applied.");
    const remaining = owner - used;
    outstanding += remaining;
    if (remaining > 0n) available.push({ commissionId: line.id, outstanding: remaining });
  }
  if (outstanding !== before) fail("Historical balance does not match explaining commission lines. Approved manual reconciliation is required; no automatic correction was made.");
  let remainder = amount;
  const planned: { commissionId: string; amount: string; remainingAfter: string }[] = [];
  for (const line of available) {
    if (!remainder) break;
    const take = line.outstanding < remainder ? line.outstanding : remainder;
    planned.push({ commissionId: line.commissionId, amount: moneyText(take), remainingAfter: moneyText(line.outstanding - take) });
    remainder -= take;
  }
  if (remainder) fail("Amount has no explaining allocation. No state was changed.");
  const review = {
    agentId: agent.id, agentName: agent.name, beneficiary: "Platform owner / administrator", currency: "IQD", amount: moneyText(amount),
    balanceBefore: moneyText(before), balanceAfter: moneyText(before - amount), version: state?.version ?? 0,
    notes: input.notes ?? "", allocations: planned,
  };
  return { ...review, reviewToken: financeHash({ review, available: available.map(l => ({ commissionId: l.commissionId, outstanding: moneyText(l.outstanding) })) }) };
}
export async function previewSettlement(database: Database, input: SettlementInput) {
  enabled(settlementV2Enabled());
  return database.transaction(async tx => buildSettlementReview(tx, input, await lockedAgent(tx, input.agentId)));
}
export async function commitSettlement(database: Database, input: z.infer<typeof settlementCommitInput>, actorId: string, fault?: (stage: string) => void) {
  enabled(settlementV2Enabled());
  const requestHash = financeHash({ agentId: input.agentId, amount: moneyText(exactMoney(input.amount)), notes: input.notes ?? "", reviewToken: input.reviewToken, actorId });
  return database.transaction(async tx => {
    const agent = await lockedAgent(tx, input.agentId);
    await lockRetentionUser(tx, actorId);
    const [prior] = await tx.select().from(platformSettlements).where(and(eq(platformSettlements.agentId, input.agentId), eq(platformSettlements.requestKey, input.requestKey))).for("update");
    if (prior) {
      if (prior.requestHash !== requestHash) fail("Request key was already used for a different settlement.");
      return { receiptId: prior.id, amount: prior.amount, balanceBefore: prior.balanceBefore, balanceAfter: prior.balanceAfter, replayed: true };
    }
    const review = await buildSettlementReview(tx, input, agent);
    if (review.reviewToken !== input.reviewToken) fail("Settlement review is stale. Balance and draft were preserved; review again before confirming.");
    const id = nanoid();
    await tx.insert(platformSettlements).values({ id, agentId: agent.id, requestKey: input.requestKey, requestHash, beneficiary: review.beneficiary, currency: review.currency, amount: review.amount, balanceBefore: review.balanceBefore, balanceAfter: review.balanceAfter, actorId, notes: input.notes });
    fault?.("after-receipt");
    for (const allocation of review.allocations) {
      await tx.insert(platformSettlementAllocations).values({ id: nanoid(), settlementId: id, commissionId: allocation.commissionId, amount: allocation.amount });
      if (allocation.remainingAfter === "0.00") await tx.update(agentCommissions).set({ status: "settled", settledAt: new Date(), settledBy: actorId, settlementNotes: input.notes ?? null }).where(eq(agentCommissions.id, allocation.commissionId));
    }
    fault?.("after-allocations");
    await tx.update(agents).set({ pendingBalance: review.balanceAfter, updatedAt: new Date() }).where(eq(agents.id, agent.id));
    const [state] = await tx.select().from(platformFinanceAgentState).where(eq(platformFinanceAgentState.agentId, agent.id));
    if (state) await tx.update(platformFinanceAgentState).set({ version: state.version + 1 }).where(eq(platformFinanceAgentState.agentId, agent.id));
    else await tx.insert(platformFinanceAgentState).values({ agentId: agent.id, version: 1 });
    fault?.("after-balance");
    await tx.insert(agentNotifications).values({ id: nanoid(), agentId: agent.id, type: "commission_settled", title: "تم تسجيل تسوية", message: `Recorded settlement ${id}: ${review.amount} IQD toward the platform owner balance. This is a recorded settlement, not an electronic payment.`, relatedId: id, amount: review.amount, isRead: false });
    fault?.("after-notification");
    return { receiptId: id, amount: review.amount, balanceBefore: review.balanceBefore, balanceAfter: review.balanceAfter, replayed: false };
  });
}

export const planDraftInput = z.object({ name: z.string().min(1).max(100), annualAmountIQD: z.number().int().positive().max(2147483647), maxUsers: z.number().int().positive().max(2147483647), maxProducts: z.number().int().positive().max(2147483647), maxMonthlySales: z.number().int().positive().max(2147483647), storageQuotaMB: z.number().int().positive().max(2147483647) }).strict();
export const proposePlanInput = planDraftInput.extend({ planId: z.string().min(1).max(64), requestKey: z.string().min(8).max(64), baseVersion: z.number().int().nonnegative(), baseHash: z.string().length(64), reason: z.string().min(4).max(1000) }).strict();
export const approvePlanInput = z.object({ proposalId: z.string().min(1).max(64), requestKey: z.string().min(8).max(64), baseVersion: z.number().int().nonnegative(), baseHash: z.string().length(64), reason: z.string().min(4).max(1000) }).strict();
export const lifecyclePlanInput = z.object({ planId: z.string().min(1).max(64), requestKey: z.string().min(8).max(64), baseVersion: z.number().int().nonnegative(), baseHash: z.string().length(64), reason: z.string().min(4).max(1000) }).strict();
type Plan = typeof subscriptionPlans.$inferSelect;
export function planSnapshot(plan: Plan) {
  return { id: plan.id, planKey: plan.planKey, name: plan.name, status: plan.status, annualAmountIQD: plan.annualAmountIQD, maxUsers: plan.maxUsers, maxProducts: plan.maxProducts, maxMonthlySales: plan.maxMonthlySales, storageQuotaMB: plan.storageQuotaMB,
    effectiveFrom: plan.effectiveFrom.toISOString(), effectiveUntil: plan.effectiveUntil?.toISOString() ?? null, approvedBy: plan.approvedBy, approvedAt: plan.approvedAt?.toISOString() ?? null, updatedAt: plan.updatedAt.toISOString() };
}
async function lockedPlan(tx: Tx, planId: string) {
  const [plan] = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).for("update");
  if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Plan not found" });
  const [state] = await tx.select().from(platformPlanVersions).where(eq(platformPlanVersions.planId, plan.id)).for("update");
  return { plan, version: state?.version ?? 0, hash: financeHash(planSnapshot(plan)), tracked: Boolean(state) };
}
async function trackPlan(tx: Tx, planId: string, version: number, tracked: boolean) {
  if (tracked) await tx.update(platformPlanVersions).set({ version }).where(eq(platformPlanVersions.planId, planId));
  else await tx.insert(platformPlanVersions).values({ planId, version });
}
export async function reviewPlan(database: Database, planId: string) {
  enabled(planApprovalV2Enabled());
  return database.transaction(async tx => {
    const current = await lockedPlan(tx, planId);
    const proposals = await tx.select().from(platformPlanProposals).where(eq(platformPlanProposals.planId, planId));
    return { snapshot: planSnapshot(current.plan), version: current.version, hash: current.hash, proposals };
  });
}
export async function proposePlan(database: Database, input: z.infer<typeof proposePlanInput>, actorId: string) {
  enabled(planApprovalV2Enabled());
  const draft = planDraftInput.parse({ name: input.name, annualAmountIQD: input.annualAmountIQD, maxUsers: input.maxUsers, maxProducts: input.maxProducts, maxMonthlySales: input.maxMonthlySales, storageQuotaMB: input.storageQuotaMB });
  const requestHash = financeHash({ input, actorId });
  return database.transaction(async tx => {
    const current = await lockedPlan(tx, input.planId);
    await lockRetentionUser(tx, actorId);
    const [prior] = await tx.select().from(platformPlanProposals).where(and(eq(platformPlanProposals.planId, input.planId), eq(platformPlanProposals.requestKey, input.requestKey))).for("update");
    if (prior) { if (prior.requestHash !== requestHash) fail("Proposal request key conflict."); return { proposalId: prior.id, replayed: true }; }
    if (input.baseVersion !== current.version || input.baseHash !== current.hash) fail("Reviewed price or state changed. Current price, status and local draft were preserved; fetch a fresh review.");
    await trackPlan(tx, input.planId, current.version, current.tracked);
    const id = nanoid();
    await tx.insert(platformPlanProposals).values({ id, planId: input.planId, requestKey: input.requestKey, requestHash, baseVersion: current.version, baseHash: current.hash, baseSnapshot: JSON.stringify(planSnapshot(current.plan)), draft: JSON.stringify(draft), reason: input.reason, createdBy: actorId });
    return { proposalId: id, replayed: false };
  });
}
export async function approvePlan(database: Database, input: z.infer<typeof approvePlanInput>, actorId: string, fault?: (stage: string) => void) {
  enabled(planApprovalV2Enabled());
  return database.transaction(async tx => {
    // Discover parent only; authoritative checks follow under the common plan lock.
    const [found] = await tx.select().from(platformPlanProposals).where(eq(platformPlanProposals.id, input.proposalId));
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "V2 proposal not found; legacy proposals require a fresh review." });
    const current = await lockedPlan(tx, found.planId);
    await lockRetentionUser(tx, actorId);
    const [proposal] = await tx.select().from(platformPlanProposals).where(eq(platformPlanProposals.id, found.id)).for("update");
    const requestHash = financeHash({ input, actorId, action: "approve" });
    const [prior] = await tx.select().from(platformPlanDecisions).where(and(eq(platformPlanDecisions.planId, found.planId), eq(platformPlanDecisions.requestKey, input.requestKey))).for("update");
    if (prior) { if (prior.requestHash !== requestHash) fail("Approval request key conflict."); return { decisionId: prior.id, status: JSON.parse(prior.snapshot).status as string, replayed: true }; }
    if (proposal.status !== "pending") fail("Proposal already approved. No second pricing effect was applied.");
    if (proposal.baseVersion !== current.version || proposal.baseHash !== current.hash || input.baseVersion !== proposal.baseVersion || input.baseHash !== proposal.baseHash) fail("Proposal conflicts with current price/version/state. Current price and status were preserved, the draft remains pending. A fresh proposal and review are required.");
    const draft = planDraftInput.parse(JSON.parse(proposal.draft));
    // Retired is the existing suspended state. Price approval must never reactivate it.
    const status = current.plan.status === "retired" ? "retired" : "approved";
    const now = new Date();
    const patch = { ...draft, status, approvedBy: actorId, approvedAt: now, updatedAt: now };
    const next = { ...current.plan, ...patch };
    await tx.update(subscriptionPlans).set(patch).where(eq(subscriptionPlans.id, current.plan.id));
    fault?.("after-price");
    await tx.update(platformPlanProposals).set({ status: "approved", approvedBy: actorId, approvedAt: now }).where(eq(platformPlanProposals.id, proposal.id));
    await trackPlan(tx, current.plan.id, current.version + 1, current.tracked);
    const id = nanoid();
    await tx.insert(platformPlanDecisions).values({ id, planId: current.plan.id, proposalId: proposal.id, requestKey: input.requestKey, requestHash, action: "approve", versionBefore: current.version, versionAfter: current.version + 1, snapshot: JSON.stringify(planSnapshot(next)), reason: input.reason, actorId });
    await tx.insert(subscriptionPlanRevisions).values({ id: nanoid(), planId: current.plan.id, action: "approved", snapshot: JSON.stringify(planSnapshot(next)), reason: input.reason, changedBy: actorId });
    fault?.("after-decision");
    return { decisionId: id, status, replayed: false };
  });
}
export async function changePlanLifecycle(database: Database, input: z.infer<typeof lifecyclePlanInput>, actorId: string, action: "suspend" | "reactivate") {
  enabled(planApprovalV2Enabled());
  return database.transaction(async tx => {
    const current = await lockedPlan(tx, input.planId);
    await lockRetentionUser(tx, actorId);
    const requestHash = financeHash({ input, actorId, action });
    const [prior] = await tx.select().from(platformPlanDecisions).where(and(eq(platformPlanDecisions.planId, input.planId), eq(platformPlanDecisions.requestKey, input.requestKey))).for("update");
    if (prior) { if (prior.requestHash !== requestHash) fail("Lifecycle request key conflict."); return { decisionId: prior.id, replayed: true }; }
    if (current.version !== input.baseVersion || current.hash !== input.baseHash) fail("Plan state changed. Refresh review; current price and status were preserved.");
    if (action === "reactivate" && (current.plan.status !== "retired" || !current.plan.approvedAt || !current.plan.approvedBy)) fail("Reactivation requires a suspended plan with separately approved pricing.");
    if (action === "suspend" && current.plan.status === "retired") fail("Plan is already suspended.");
    const now = new Date();
    const patch = action === "suspend" ? { status: "retired", effectiveUntil: now, updatedAt: now } : { status: "approved", effectiveFrom: now, effectiveUntil: null, updatedAt: now };
    await tx.update(subscriptionPlans).set(patch).where(eq(subscriptionPlans.id, input.planId));
    await trackPlan(tx, input.planId, current.version + 1, current.tracked);
    const id = nanoid();
    await tx.insert(platformPlanDecisions).values({ id, planId: input.planId, requestKey: input.requestKey, requestHash, action, versionBefore: current.version, versionAfter: current.version + 1, snapshot: JSON.stringify(planSnapshot({ ...current.plan, ...patch })), reason: input.reason, actorId });
    await tx.insert(subscriptionPlanRevisions).values({ id: nanoid(), planId: input.planId, action: action === "suspend" ? "retired" : "reactivated", snapshot: JSON.stringify(planSnapshot({ ...current.plan, ...patch })), reason: input.reason, changedBy: actorId });
    return { decisionId: id, replayed: false };
  });
}

// Uncached per-transaction metadata permits a genuinely original schema while OFF.
// A partial schema is never interpreted as an untracked legacy parent.
async function legacySchemaGroup(tx: Tx, names: readonly string[]) {
  const result = await tx.execute(sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
  const rows = result[0] as unknown as { name: string }[];
  const count = new Set(rows.map(row => row.name)).size;
  if (count === 0) return false;
  if (count !== names.length) fail("Incomplete V2 financial schema or restore. Legacy writes are blocked; restore the complete approved snapshot.");
  return true;
}
// Legacy callers MUST take the same parent-row lock and keep it until their write ends.
export async function guardLegacySettlement(tx: Tx, agentId: string) {
  await lockedAgent(tx, agentId);
  if (settlementV2Enabled()) fail("Use the reviewed atomic settlement workflow; legacy endpoint is disabled.");
  if (!await legacySchemaGroup(tx, ["platform_finance_agent_state", "platform_settlements", "platform_settlement_allocations"])) return;
  const [state] = await tx.select().from(platformFinanceAgentState).where(eq(platformFinanceAgentState.agentId, agentId)).for("update");
  const [receipt] = await tx.select().from(platformSettlements).where(eq(platformSettlements.agentId, agentId)).limit(1).for("update");
  if (state || receipt) fail("V2 financial records exist. Legacy settlement stays blocked after switch-off; retain records and use approved recovery.");
}
export async function guardLegacyPlan(tx: Tx, planId: string) {
  const [plan] = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).for("update");
  if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Plan not found" });
  if (planApprovalV2Enabled()) fail("Use versioned proposals and separate lifecycle decisions; legacy endpoint is disabled.");
  if (!await legacySchemaGroup(tx, ["platform_plan_versions", "platform_plan_proposals", "platform_plan_decisions"])) return;
  const [state] = await tx.select().from(platformPlanVersions).where(eq(platformPlanVersions.planId, planId)).for("update");
  const [proposal] = await tx.select().from(platformPlanProposals).where(eq(platformPlanProposals.planId, planId)).limit(1).for("update");
  const [decision] = await tx.select().from(platformPlanDecisions).where(eq(platformPlanDecisions.planId, planId)).limit(1).for("update");
  if (state || proposal || decision) fail("V2 plan records exist. Legacy pricing stays blocked after switch-off; no status or price was changed.");
}
