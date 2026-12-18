import type { Request, Response } from "express";
import { and, desc, eq, inArray, ne, notInArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, schema } from "./db";
import { applyServiceAgreementSla, evaluateMaintenanceSla, MAINTENANCE_SLA_RULE_LABELS, type MaintenanceSlaPolicy } from "./maintenanceSla";
import type { VerifiedScheduledTaskRequest } from "./middleware/scheduledTaskAuth";

const DEFAULT_POLICY: MaintenanceSlaPolicy = {
  diagnosisHours: 24,
  approvalHours: 48,
  partsHours: 72,
  repairHours: 72,
  qaHours: 24,
  pickupHours: 72,
  expectedDateGraceHours: 24,
};

const ACTIVE_STATUSES = ["received", "in_progress", "awaiting_approval", "waiting_for_parts", "qa_pending", "completed"];

async function resolveStageStart(repair: any) {
  if (repair.status === "awaiting_approval") {
    const [estimate] = await db.select({ sentAt: schema.maintenanceEstimates.sentAt, createdAt: schema.maintenanceEstimates.createdAt })
      .from(schema.maintenanceEstimates).where(and(
        eq(schema.maintenanceEstimates.storeId, repair.storeId),
        eq(schema.maintenanceEstimates.externalMaintenanceId, repair.id),
        eq(schema.maintenanceEstimates.status, "sent"),
      )).orderBy(desc(schema.maintenanceEstimates.version)).limit(1);
    return estimate?.sentAt || estimate?.createdAt || repair.createdAt;
  }
  if (repair.status === "waiting_for_parts") {
    const [request] = await db.select({ createdAt: schema.maintenancePartRequests.createdAt, orderedAt: schema.maintenancePartRequests.orderedAt })
      .from(schema.maintenancePartRequests).where(and(
        eq(schema.maintenancePartRequests.storeId, repair.storeId),
        eq(schema.maintenancePartRequests.externalMaintenanceId, repair.id),
        inArray(schema.maintenancePartRequests.status, ["requested", "ordered"]),
      )).orderBy(schema.maintenancePartRequests.createdAt).limit(1);
    return request?.orderedAt || request?.createdAt || repair.startedAt || repair.createdAt;
  }
  if (repair.status === "qa_pending") {
    const [event] = await db.select({ createdAt: schema.maintenanceEvents.createdAt }).from(schema.maintenanceEvents).where(and(
      eq(schema.maintenanceEvents.storeId, repair.storeId),
      eq(schema.maintenanceEvents.maintenanceType, "external"),
      eq(schema.maintenanceEvents.maintenanceId, repair.id),
      eq(schema.maintenanceEvents.eventType, "submitted_for_qa"),
    )).orderBy(desc(schema.maintenanceEvents.createdAt)).limit(1);
    return event?.createdAt || repair.createdAt;
  }
  if (repair.status === "completed") return repair.qaPassedAt || repair.createdAt;
  if (repair.status === "in_progress") return repair.startedAt || repair.createdAt;
  return repair.createdAt;
}

async function insertSlaAlert(repair: any, breach: ReturnType<typeof evaluateMaintenanceSla>[number]) {
  const [existing] = await db.select({ id: schema.maintenanceSlaAlerts.id }).from(schema.maintenanceSlaAlerts)
    .where(eq(schema.maintenanceSlaAlerts.alertKey, breach.alertKey)).limit(1);
  if (existing) {
    await db.update(schema.maintenanceSlaAlerts).set({ elapsedHours: breach.elapsedHours }).where(eq(schema.maintenanceSlaAlerts.id, existing.id));
    return false;
  }
  const alertId = nanoid();
  const notificationId = nanoid();
  const label = MAINTENANCE_SLA_RULE_LABELS[breach.ruleKey] || "تأخر في مسار الصيانة";
  await db.transaction(async (tx) => {
    await tx.insert(schema.maintenanceSlaAlerts).values({
      id: alertId,
      storeId: repair.storeId,
      externalMaintenanceId: repair.id,
      alertKey: breach.alertKey,
      ruleKey: breach.ruleKey,
      stageStatus: breach.stageStatus,
      thresholdHours: breach.thresholdHours,
      elapsedHours: breach.elapsedHours,
      sourceStartedAt: breach.sourceStartedAt,
      status: "active",
      storeNotificationId: notificationId,
    });
    await tx.insert(schema.storeNotifications).values({
      id: notificationId,
      storeId: repair.storeId,
      recipientId: null,
      type: "maintenance_sla_breach",
      category: "maintenance",
      title: `${label}: ${repair.deviceModel}`,
      message: `طلب الصيانة ${repair.id} متجاوز للمهلة التشغيلية بـ ${breach.elapsedHours} ساعة منذ بداية المرحلة.`,
      relatedEntityId: repair.id,
      relatedEntityType: "maintenance",
      actionUrl: "/maintenance",
      priority: breach.elapsedHours >= breach.thresholdHours * 2 ? "urgent" : "high",
    });
  });
  return true;
}

export async function scanMaintenanceSla(input: { storeId?: string; now?: Date } = {}) {
  const now = input.now || new Date();
  const stores = await db.select({ id: schema.stores.id }).from(schema.stores).where(input.storeId
    ? and(eq(schema.stores.id, input.storeId), eq(schema.stores.isActive, true))
    : eq(schema.stores.isActive, true));
  let repairsChecked = 0;
  let alertsCreated = 0;
  let alertsResolved = 0;

  for (const store of stores) {
    const [savedPolicy] = await db.select().from(schema.maintenanceSlaPolicies).where(eq(schema.maintenanceSlaPolicies.storeId, store.id)).limit(1);
    if (savedPolicy && !savedPolicy.enabled) continue;
    const policy: MaintenanceSlaPolicy = savedPolicy ? {
      diagnosisHours: savedPolicy.diagnosisHours,
      approvalHours: savedPolicy.approvalHours,
      partsHours: savedPolicy.partsHours,
      repairHours: savedPolicy.repairHours,
      qaHours: savedPolicy.qaHours,
      pickupHours: savedPolicy.pickupHours,
      expectedDateGraceHours: savedPolicy.expectedDateGraceHours,
    } : DEFAULT_POLICY;
    const repairs = await db.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.storeId, store.id),
      inArray(schema.externalMaintenance.status, ACTIVE_STATUSES),
    ));
    repairsChecked += repairs.length;
    const activeRepairIds = repairs.map((repair) => repair.id);
    if (activeRepairIds.length === 0) {
      const result: any = await db.update(schema.maintenanceSlaAlerts).set({ status: "resolved", resolvedAt: now }).where(and(eq(schema.maintenanceSlaAlerts.storeId, store.id), eq(schema.maintenanceSlaAlerts.status, "active")));
      alertsResolved += Number(result?.[0]?.affectedRows || result?.affectedRows || 0);
      continue;
    }
    const staleResult: any = await db.update(schema.maintenanceSlaAlerts).set({ status: "resolved", resolvedAt: now }).where(and(
      eq(schema.maintenanceSlaAlerts.storeId, store.id),
      eq(schema.maintenanceSlaAlerts.status, "active"),
      notInArray(schema.maintenanceSlaAlerts.externalMaintenanceId, activeRepairIds),
    ));
    alertsResolved += Number(staleResult?.[0]?.affectedRows || staleResult?.affectedRows || 0);

    for (const repair of repairs) {
      const stageStartedAt = await resolveStageStart(repair);
      const effectivePolicy = applyServiceAgreementSla(policy, repair.serviceAgreementSnapshot);
      const breaches = evaluateMaintenanceSla({ repairId: repair.id, status: repair.status, stageStartedAt, expectedCompletionDate: repair.expectedCompletionDate }, effectivePolicy, now);
      const currentRuleKeys = breaches.map((breach) => breach.ruleKey);
      const resolutionWhere = currentRuleKeys.length
        ? and(eq(schema.maintenanceSlaAlerts.storeId, store.id), eq(schema.maintenanceSlaAlerts.externalMaintenanceId, repair.id), eq(schema.maintenanceSlaAlerts.status, "active"), notInArray(schema.maintenanceSlaAlerts.ruleKey, currentRuleKeys))
        : and(eq(schema.maintenanceSlaAlerts.storeId, store.id), eq(schema.maintenanceSlaAlerts.externalMaintenanceId, repair.id), eq(schema.maintenanceSlaAlerts.status, "active"));
      const resolved: any = await db.update(schema.maintenanceSlaAlerts).set({ status: "resolved", resolvedAt: now }).where(resolutionWhere);
      alertsResolved += Number(resolved?.[0]?.affectedRows || resolved?.affectedRows || 0);
      for (const breach of breaches) if (await insertSlaAlert(repair, breach)) alertsCreated++;
    }
  }
  return { storesChecked: stores.length, repairsChecked, alertsCreated, alertsResolved };
}

export async function maintenanceSlaCheckHandler(req: Request, res: Response): Promise<void> {
  const startedAt = Date.now();
  const taskUid = (req as VerifiedScheduledTaskRequest).scheduledTask?.taskUid;
  try {
    if (!taskUid) return void res.status(403).json({ success: false, error: "missing-task-identity" });
    const scheduler = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.maintenanceSlaSchedulers).where(eq(schema.maintenanceSlaSchedulers.scheduleCronTaskUid, taskUid)).limit(1).for("update");
      if (!row || !row.enabled) return row || null;
      if (row.lastRunAt && Date.now() - row.lastRunAt.getTime() < 5 * 60_000) return { ...row, recentlyStarted: true };
      await tx.update(schema.maintenanceSlaSchedulers).set({ lastRunAt: new Date(), lastResult: JSON.stringify({ status: "running" }), updatedAt: new Date() }).where(eq(schema.maintenanceSlaSchedulers.id, row.id));
      return row;
    });
    if (!scheduler || !scheduler.enabled) return void res.json({ success: true, skipped: scheduler ? "disabled" : "orphan" });
    if ("recentlyStarted" in scheduler) return void res.json({ success: true, skipped: "recently_started" });
    const result = await scanMaintenanceSla();
    await db.update(schema.maintenanceSlaSchedulers).set({ lastRunAt: new Date(), lastResult: JSON.stringify(result), updatedAt: new Date() }).where(eq(schema.maintenanceSlaSchedulers.id, scheduler.id));
    res.json({ success: true, ...result, durationMs: Date.now() - startedAt });
  } catch (error: any) {
    console.error("[MaintenanceSLA] scheduled scan failed", error?.message || error);
    res.status(500).json({ success: false, error: "تعذر إكمال فحص SLA", context: { path: req.path, taskUid: taskUid || null }, timestamp: new Date().toISOString() });
  }
}
