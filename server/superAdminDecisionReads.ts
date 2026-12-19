import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { supportTickets, subscriptionPlanRevisions, platformPlanProposals } from "../drizzle/schema";
import type { db } from "./db";
import type { superAdminProcedure } from "./trpc";

type Reader = Pick<typeof db, "select">;

/** Latest *message* role, not read state or ticket updatedAt. ID breaks equal-time ties.
 * A ticket without reply rows is its original store-opened request; denormalized
 * lastReplyBy is retained for older imported tickets with no message history.
 */
export function waitingTicketPredicate() {
  return and(inArray(supportTickets.status, ["open", "in_progress"]), sql`COALESCE(
    (SELECT sr.sender_role FROM support_replies sr WHERE sr.ticket_id = ${supportTickets.id}
      ORDER BY sr.created_at DESC, sr.id DESC LIMIT 1), ${supportTickets.lastReplyBy}, 'store') = 'store'`);
}
const waitingSince = sql<Date>`COALESCE(
  (SELECT sr.created_at FROM support_replies sr WHERE sr.ticket_id = support_tickets.id
    ORDER BY sr.created_at DESC, sr.id DESC LIMIT 1), ${supportTickets.lastReplyAt}, ${supportTickets.createdAt})`;

/** Two narrow reads: total over the whole predicate and a bounded oldest record.
 * No source-row cap is applied before filtering, so a waiting ticket after 100
 * answered tickets remains discoverable. Read failures propagate, never become 0.
 */
export async function readWaitingTicketDecision(executor: Reader) {
  const predicate = waitingTicketPredicate();
  const [totals, rows] = await Promise.all([
    executor.select({ total: count() }).from(supportTickets).where(predicate),
    executor.select({ id: supportTickets.id, subject: supportTickets.subject, storeName: supportTickets.storeName, waitingSince })
      .from(supportTickets).where(predicate).orderBy(asc(waitingSince), asc(supportTickets.id)).limit(1),
  ]);
  return { total: Number(totals[0]?.total ?? 0), first: rows[0] ?? null, readAt: new Date() };
}
export type ProposalDecision = { id: string; planId: string; createdAt: Date; workflow: "legacy" | "v2" };

export async function readPendingPriceDecision(executor: Reader, includeV2: boolean) {
  const pendingLegacy = and(eq(subscriptionPlanRevisions.action, "proposed"), isNull(subscriptionPlanRevisions.processedAt));
  const [totals, rows] = await Promise.all([
    executor.select({ total: count() }).from(subscriptionPlanRevisions).where(pendingLegacy),
    executor.select({ id: subscriptionPlanRevisions.id, planId: subscriptionPlanRevisions.planId, createdAt: subscriptionPlanRevisions.createdAt })
      .from(subscriptionPlanRevisions).where(pendingLegacy).orderBy(asc(subscriptionPlanRevisions.createdAt), asc(subscriptionPlanRevisions.id)).limit(1),
  ]);
  const legacyTotal = Number(totals[0]?.total ?? 0);
  const candidates: ProposalDecision[] = rows.map(row => ({ ...row, workflow: "legacy" }));
  let v2Total = 0;
  // Existing V2 schemas are opt-in. OFF does not touch tables that may not exist.
  if (includeV2) {
    const predicate = eq(platformPlanProposals.status, "pending");
    const [v2Totals, v2Rows] = await Promise.all([
      executor.select({ total: count() }).from(platformPlanProposals).where(predicate),
      executor.select({ id: platformPlanProposals.id, planId: platformPlanProposals.planId, createdAt: platformPlanProposals.createdAt })
        .from(platformPlanProposals).where(predicate).orderBy(asc(platformPlanProposals.createdAt), asc(platformPlanProposals.id)).limit(1),
    ]);
    v2Total = Number(v2Totals[0]?.total ?? 0);
    candidates.push(...v2Rows.map(row => ({ ...row, workflow: "v2" as const })));
  }
  candidates.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt) || a.id.localeCompare(b.id));
  return { total: legacyTotal + v2Total, legacyTotal, v2Total, v2Enabled: includeV2, first: candidates[0] ?? null, readAt: new Date() };
}

/** Existing admin guard; no caller-controlled role/store or financial mutation. */
export function superAdminDecisionProcedures(executor: Reader, procedure: typeof superAdminProcedure, v2Enabled: () => boolean) {
  return {
    waitingTicketDecision: procedure.query(() => readWaitingTicketDecision(executor)),
    pendingPriceDecision: procedure.query(() => readPendingPriceDecision(executor, v2Enabled())),
  };
}
