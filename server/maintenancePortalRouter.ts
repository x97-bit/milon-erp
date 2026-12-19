import { timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { db, schema } from "./db";
import { publicProcedure, router } from "./trpc";
import { getRealClientIp } from "./auth";
import { sanitizeInput } from "./schemas";
import { appendMaintenanceEvent, assertMaintenanceTransition } from "./maintenanceWorkflow";
import { assertEstimateValidityDate } from "./maintenanceEstimate";
import { replaceEstimatePartRequests } from "./maintenanceRouter";
import {
  MAINTENANCE_TRACKING_MAX_ATTEMPTS,
  MAINTENANCE_TRACKING_WINDOW_MINUTES,
  buildPublicMaintenanceView,
  createTrackingToken,
  hashTrackingValue,
  isTrackingSessionUsable,
  normalizePhoneSuffix,
  normalizeRepairLookup,
  trackingSessionExpiry,
  trackingTokenHash,
} from "./maintenanceTracking";

const GENERIC_LOOKUP_ERROR = "تعذر التحقق من بيانات طلب الصيانة";

function requestFingerprints(req: any) {
  const ip = getRealClientIp(req) || "unknown";
  const userAgent = String(req.headers?.["user-agent"] || "unknown").slice(0, 500);
  return {
    ipHash: hashTrackingValue("maintenance-portal-ip-v1", ip),
    userAgentHash: hashTrackingValue("maintenance-portal-user-agent-v1", userAgent),
  };
}

function suffixMatches(phone: string | null | undefined, suppliedSuffix: string) {
  const actual = normalizePhoneSuffix(phone || "");
  if (actual.length !== 4 || suppliedSuffix.length !== 4) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(suppliedSuffix));
}

async function writeAccess(executor: any, input: {
  storeId?: string | null;
  maintenanceId?: string | null;
  sessionId?: string | null;
  repairLookupHash: string;
  ipHash: string;
  userAgentHash?: string | null;
  action: string;
  outcome: string;
}) {
  await executor.insert(schema.maintenanceTrackingAccesses).values({
    id: nanoid(),
    storeId: input.storeId || null,
    externalMaintenanceId: input.maintenanceId || null,
    sessionId: input.sessionId || null,
    repairLookupHash: input.repairLookupHash,
    ipHash: input.ipHash,
    userAgentHash: input.userAgentHash || null,
    action: input.action,
    outcome: input.outcome,
  });
}

async function getUsableSession(executor: any, token: string) {
  const tokenHash = trackingTokenHash(token);
  const [session] = await executor.select().from(schema.maintenanceTrackingSessions)
    .where(eq(schema.maintenanceTrackingSessions.tokenHash, tokenHash)).limit(1);
  if (!session || !isTrackingSessionUsable(session)) return null;
  return session;
}

export const maintenancePortalRouter = router({
  verify: publicProcedure.input(z.object({
    repairId: z.string().trim().min(8).max(64),
    phoneSuffix: z.string().regex(/^\d{4}$/),
  }).strict()).mutation(async ({ input, ctx }) => {
    const repairId = normalizeRepairLookup(input.repairId);
    const repairLookupHash = hashTrackingValue("maintenance-portal-repair-v1", repairId);
    const fingerprints = requestFingerprints(ctx.req);
    const windowStart = new Date(Date.now() - MAINTENANCE_TRACKING_WINDOW_MINUTES * 60_000);
    const [attempts] = await db.select({ count: sql<number>`COUNT(*)` }).from(schema.maintenanceTrackingAccesses).where(and(
      eq(schema.maintenanceTrackingAccesses.ipHash, fingerprints.ipHash),
      eq(schema.maintenanceTrackingAccesses.action, "verify"),
      gte(schema.maintenanceTrackingAccesses.createdAt, windowStart),
    ));
    const [repairAttempts] = await db.select({ count: sql<number>`COUNT(*)` }).from(schema.maintenanceTrackingAccesses).where(and(
      eq(schema.maintenanceTrackingAccesses.repairLookupHash, repairLookupHash),
      eq(schema.maintenanceTrackingAccesses.action, "verify"),
      gte(schema.maintenanceTrackingAccesses.createdAt, windowStart),
    ));
    if (Number(attempts?.count || 0) >= MAINTENANCE_TRACKING_MAX_ATTEMPTS || Number(repairAttempts?.count || 0) >= MAINTENANCE_TRACKING_MAX_ATTEMPTS) {
      await writeAccess(db, { ...fingerprints, repairLookupHash, action: "verify", outcome: "rate_limited" });
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "محاولات كثيرة، انتظر قليلاً ثم حاول مرة أخرى" });
    }

    const [repair] = await db.select().from(schema.externalMaintenance).where(eq(schema.externalMaintenance.id, repairId)).limit(1);
    if (!repair || !suffixMatches(repair.customerPhone, normalizePhoneSuffix(input.phoneSuffix))) {
      await writeAccess(db, { ...fingerprints, repairLookupHash, action: "verify", outcome: "denied" });
      throw new TRPCError({ code: "NOT_FOUND", message: GENERIC_LOOKUP_ERROR });
    }

    const token = createTrackingToken();
    const sessionId = nanoid();
    await db.transaction(async (tx) => {
      await tx.update(schema.maintenanceTrackingSessions).set({ revokedAt: new Date() }).where(and(
        eq(schema.maintenanceTrackingSessions.storeId, repair.storeId),
        eq(schema.maintenanceTrackingSessions.externalMaintenanceId, repair.id),
        sql`${schema.maintenanceTrackingSessions.revokedAt} IS NULL`,
      ));
      await tx.insert(schema.maintenanceTrackingSessions).values({
        id: sessionId,
        storeId: repair.storeId,
        externalMaintenanceId: repair.id,
        tokenHash: trackingTokenHash(token),
        createdIpHash: fingerprints.ipHash,
        expiresAt: trackingSessionExpiry(),
      });
      await writeAccess(tx, { ...fingerprints, storeId: repair.storeId, maintenanceId: repair.id, sessionId, repairLookupHash, action: "verify", outcome: "success" });
    });
    return { token, expiresInSeconds: 15 * 60 };
  }),

  view: publicProcedure.input(z.object({ token: z.string().min(32).max(200) }).strict()).query(async ({ input, ctx }) => {
    const fingerprints = requestFingerprints(ctx.req);
    const invalidLookupHash = hashTrackingValue("maintenance-portal-invalid-token-v1", input.token);
    const session = await getUsableSession(db, input.token);
    if (!session) {
      await writeAccess(db, { ...fingerprints, repairLookupHash: invalidLookupHash, action: "view", outcome: "expired" });
      throw new TRPCError({ code: "UNAUTHORIZED", message: "انتهت جلسة التتبع، أعد التحقق" });
    }
    const [repair] = await db.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.id, session.externalMaintenanceId),
      eq(schema.externalMaintenance.storeId, session.storeId),
    )).limit(1);
    if (!repair) throw new TRPCError({ code: "NOT_FOUND", message: GENERIC_LOOKUP_ERROR });
    const [estimate] = await db.select({
      id: schema.maintenanceEstimates.id,
      version: schema.maintenanceEstimates.version,
      status: schema.maintenanceEstimates.status,
      totalAmount: schema.maintenanceEstimates.totalAmount,
      validUntil: schema.maintenanceEstimates.validUntil,
      expectedDurationDays: schema.maintenanceEstimates.expectedDurationDays,
      scopeSummary: schema.maintenanceEstimates.scopeSummary,
    }).from(schema.maintenanceEstimates).where(and(
      eq(schema.maintenanceEstimates.storeId, session.storeId),
      eq(schema.maintenanceEstimates.externalMaintenanceId, session.externalMaintenanceId),
    )).orderBy(desc(schema.maintenanceEstimates.version)).limit(1);
    const events = await db.select({ eventType: schema.maintenanceEvents.eventType, createdAt: schema.maintenanceEvents.createdAt })
      .from(schema.maintenanceEvents).where(and(
        eq(schema.maintenanceEvents.storeId, session.storeId),
        eq(schema.maintenanceEvents.maintenanceType, "external"),
        eq(schema.maintenanceEvents.maintenanceId, session.externalMaintenanceId),
      )).orderBy(schema.maintenanceEvents.createdAt);
    await db.transaction(async (tx) => {
      await tx.update(schema.maintenanceTrackingSessions).set({ lastAccessedAt: new Date() }).where(eq(schema.maintenanceTrackingSessions.id, session.id));
      await writeAccess(tx, { ...fingerprints, storeId: session.storeId, maintenanceId: session.externalMaintenanceId, sessionId: session.id, repairLookupHash: hashTrackingValue("maintenance-portal-repair-v1", session.externalMaintenanceId), action: "view", outcome: "success" });
    });
    return buildPublicMaintenanceView({ repair, estimate: estimate || null, events });
  }),

  decideEstimate: publicProcedure.input(z.object({
    token: z.string().min(32).max(200),
    estimateId: z.string().min(1).max(64),
    decision: z.enum(["approved", "rejected"]),
    rejectionReason: z.string().trim().min(3).max(1000).optional(),
  }).strict()).mutation(async ({ input, ctx }) => {
    if (input.decision === "rejected" && !input.rejectionReason) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب رفض العرض مطلوب" });
    const fingerprints = requestFingerprints(ctx.req);
    return db.transaction(async (tx) => {
      const session = await getUsableSession(tx, input.token);
      if (!session) throw new TRPCError({ code: "UNAUTHORIZED", message: "انتهت جلسة التتبع، أعد التحقق" });
      const [repair] = await tx.select().from(schema.externalMaintenance).where(and(
        eq(schema.externalMaintenance.id, session.externalMaintenanceId),
        eq(schema.externalMaintenance.storeId, session.storeId),
      )).limit(1).for("update");
      const [estimate] = await tx.select().from(schema.maintenanceEstimates).where(and(
        eq(schema.maintenanceEstimates.id, input.estimateId),
        eq(schema.maintenanceEstimates.storeId, session.storeId),
        eq(schema.maintenanceEstimates.externalMaintenanceId, session.externalMaintenanceId),
      )).limit(1).for("update");
      if (!repair || !estimate) throw new TRPCError({ code: "NOT_FOUND", message: GENERIC_LOOKUP_ERROR });
      if (estimate.status !== "sent" || repair.status !== "awaiting_approval") throw new TRPCError({ code: "CONFLICT", message: "عرض السعر لم يعد بانتظار قرار" });
      if (input.decision === "approved") assertEstimateValidityDate(estimate.validUntil);
      let partRequestResult = { requestCount: 0, hasSpecialOrder: false };
      if (input.decision === "approved") {
        partRequestResult = await replaceEstimatePartRequests(tx, { storeId: session.storeId, maintenanceId: repair.id, estimateId: estimate.id, actor: { userId: null, employeeId: null } });
        await tx.update(schema.maintenanceEstimates).set({ status: "superseded" }).where(and(
          eq(schema.maintenanceEstimates.storeId, session.storeId),
          eq(schema.maintenanceEstimates.externalMaintenanceId, repair.id),
          eq(schema.maintenanceEstimates.status, "approved"),
          ne(schema.maintenanceEstimates.id, estimate.id),
        ));
      }
      const nextStatus = input.decision === "approved" ? (partRequestResult.hasSpecialOrder ? "waiting_for_parts" : "in_progress") : "received";
      assertMaintenanceTransition("external", repair.status, nextStatus);
      const evidence = "قرار مسجل عبر بوابة تتبع محمية بجلسة قصيرة العمر";
      await tx.update(schema.maintenanceEstimates).set({
        status: input.decision,
        decidedAt: new Date(),
        decisionCustomerName: repair.customerName,
        decisionEvidence: evidence,
        rejectionReason: input.rejectionReason ? sanitizeInput(input.rejectionReason) : null,
      }).where(and(eq(schema.maintenanceEstimates.id, estimate.id), eq(schema.maintenanceEstimates.storeId, session.storeId)));
      await tx.update(schema.externalMaintenance).set({ status: nextStatus }).where(and(eq(schema.externalMaintenance.id, repair.id), eq(schema.externalMaintenance.storeId, session.storeId)));
      await appendMaintenanceEvent(tx, { storeId: session.storeId, maintenanceType: "external", maintenanceId: repair.id, eventType: input.decision === "approved" ? "estimate_approved" : "estimate_rejected", fromStatus: repair.status, toStatus: nextStatus, reason: input.rejectionReason || evidence, metadata: { estimateId: estimate.id, version: estimate.version, source: "customer_portal", partRequestCount: partRequestResult.requestCount, waitingForSpecialOrder: partRequestResult.hasSpecialOrder }, performedByUserId: null, performedByEmployeeId: null });
      await writeAccess(tx, { ...fingerprints, storeId: session.storeId, maintenanceId: repair.id, sessionId: session.id, repairLookupHash: hashTrackingValue("maintenance-portal-repair-v1", repair.id), action: input.decision === "approved" ? "estimate_approve" : "estimate_reject", outcome: "success" });
      return { success: true, status: input.decision, nextStatus };
    });
  }),
});
