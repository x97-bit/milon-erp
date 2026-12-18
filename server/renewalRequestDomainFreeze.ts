import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { renewalRequests, renewalRequestEvents } from "../drizzle/renewalRequestsSchema";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { lockRetentionUser } from "./deletionRetention";

/** Caller MUST already hold the store finance row lock. Never opens a transaction.
 * No table access while disabled. Preserves the open slot and all prior financial evidence.
 */
export async function rerouteRenewalOnFreeze(tx: any, storeId: string, actorId: string, now: Date): Promise<void> {
  if (!renewalRequestsEnabled()) return;
  const pending = await tx.select().from(renewalRequests)
    .where(and(eq(renewalRequests.storeId, storeId), eq(renewalRequests.openSlot, 1)))
    .for("update");
  for (const request of pending) {
    if (request.assigneeAgentId === null && request.status === "review" && request.lastAction === "admin_review_required") continue;
    await lockRetentionUser(tx, actorId);
    await tx.update(renewalRequests).set({
      assigneeAgentId: null, status: "review", version: request.version + 1,
      publicReason: "الطلب قيد مراجعة الإدارة. يمكنك التواصل مع الدعم للمساعدة.",
      lastAction: "admin_review_required", updatedAt: now,
    }).where(eq(renewalRequests.id, request.id));
    await tx.insert(renewalRequestEvents).values({
      id: nanoid(), requestId: request.id, storeId, operation: "routing",
      actorRole: "admin", actorId, action: "admin_review_required",
      fromStatus: request.status, toStatus: "review", fromVersion: request.version, toVersion: request.version + 1,
      fromAssigneeAgentId: request.assigneeAgentId, toAssigneeAgentId: null,
      internalReason: "Administrative freeze, cancellation or store deactivation; no access or payment granted.",
      outcome: "recorded", createdAt: now,
    });
  }
}
