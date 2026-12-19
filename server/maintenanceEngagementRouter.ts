import { and, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { db, schema } from "./db";
import { protectedProcedure, router } from "./trpc";
import { requirePermission, requireStoreAdmin } from "./permissionMiddleware";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { maskPhone } from "./maintenanceTracking";
import { scanMaintenanceSla } from "./maintenanceSlaService";

const SLA_DEFAULTS = {
  enabled: true,
  diagnosisHours: 24,
  approvalHours: 48,
  partsHours: 72,
  repairHours: 72,
  qaHours: 24,
  pickupHours: 72,
  expectedDateGraceHours: 24,
};

const STATUS_LABELS: Record<string, string> = {
  received: "تم استلام جهازك وهو بانتظار الفحص الفني.",
  in_progress: "جهازك قيد الفحص أو الإصلاح.",
  awaiting_approval: "عرض السعر جاهز وبانتظار موافقتك.",
  waiting_for_parts: "طلب الصيانة بانتظار توفر القطعة المطلوبة.",
  qa_pending: "اكتمل عمل الفني والجهاز قيد فحص الجودة النهائي.",
  completed: "جهازك جاهز للاستلام من المتجر.",
  delivered: "تم تسليم الجهاز وإغلاق طلب الصيانة.",
  cancelled: "تم إلغاء طلب الصيانة.",
};

function normalizeWhatsAppPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("964")) return digits;
  if (digits.startsWith("0")) return `964${digits.slice(1)}`;
  return digits;
}

function communicationMessage(input: { repair: any; eventType: string; estimate?: any | null }) {
  const baseUrl = (process.env.APP_URL || "https://x-milon.com").replace(/\/$/, "");
  const header = `Milon | متابعة صيانة ${input.repair.deviceModel}`;
  const reference = `رقم الطلب: ${input.repair.id}`;
  const tracking = `للمتابعة الآمنة: ${baseUrl}/repair-tracking`;
  if (input.eventType === "estimate" && input.estimate) {
    return `${header}\n${reference}\nعرض السعر رقم ${input.estimate.version}: ${Number(input.estimate.totalAmount).toLocaleString("en-US")} د.ع، صالح لغاية ${input.estimate.validUntil}.\n${tracking}`;
  }
  if (input.eventType === "ready") return `${header}\n${reference}\nجهازك جاهز للاستلام بعد اجتياز فحص الجودة.\n${tracking}`;
  if (input.eventType === "parts") return `${header}\n${reference}\nطلب الصيانة بانتظار القطعة المطلوبة وسنحدّث الحالة عند وصولها.\n${tracking}`;
  if (input.eventType === "reminder") return `${header}\n${reference}\nتذكير: جهازك جاهز للاستلام من المتجر.\n${tracking}`;
  return `${header}\n${reference}\n${STATUS_LABELS[input.repair.status] || "تم تحديث حالة طلب الصيانة."}\n${tracking}`;
}

export const maintenanceEngagementRouter = router({
  communicationList: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ maintenanceId: z.string().min(1).max(64) }).strict()).query(async ({ input, ctx }) => {
    const [repair] = await db.select({ id: schema.externalMaintenance.id }).from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!repair) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
    return db.select().from(schema.maintenanceCommunications).where(and(eq(schema.maintenanceCommunications.storeId, ctx.user.storeId), eq(schema.maintenanceCommunications.externalMaintenanceId, input.maintenanceId))).orderBy(desc(schema.maintenanceCommunications.createdAt));
  }),

  prepareCommunication: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    maintenanceId: z.string().min(1).max(64),
    channel: z.enum(["whatsapp", "sms", "manual"]),
    eventType: z.enum(["estimate", "status", "parts", "ready", "reminder"]),
    estimateId: z.string().min(1).max(64).optional(),
    retryOfCommunicationId: z.string().min(1).max(64).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [repair] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!repair?.customerPhone) throw new TRPCError({ code: "BAD_REQUEST", message: "رقم هاتف الزبون مطلوب لتحضير التواصل" });
    let estimate: any = null;
    if (input.eventType === "estimate") {
      if (!input.estimateId) throw new TRPCError({ code: "BAD_REQUEST", message: "حدد عرض السعر المراد إرساله" });
      [estimate] = await tx.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.id, input.estimateId), eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, repair.id))).limit(1);
      if (!estimate || !["sent", "approved"].includes(estimate.status)) throw new TRPCError({ code: "CONFLICT", message: "لا يمكن إرسال عرض غير مرسل أو غير معتمد" });
    }
    let previous: any = null;
    if (input.retryOfCommunicationId) {
      [previous] = await tx.select().from(schema.maintenanceCommunications).where(and(eq(schema.maintenanceCommunications.id, input.retryOfCommunicationId), eq(schema.maintenanceCommunications.storeId, ctx.user.storeId), eq(schema.maintenanceCommunications.externalMaintenanceId, repair.id))).limit(1);
      if (!previous || previous.status !== "failed") throw new TRPCError({ code: "CONFLICT", message: "إعادة المحاولة متاحة لمحاولة فاشلة فقط" });
    }
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const messageBody = communicationMessage({ repair, eventType: input.eventType, estimate });
    const communicationId = nanoid();
    await tx.insert(schema.maintenanceCommunications).values({
      id: communicationId,
      storeId: ctx.user.storeId,
      externalMaintenanceId: repair.id,
      estimateId: estimate?.id || null,
      eventType: input.eventType,
      channel: input.channel,
      provider: "manual",
      recipientMasked: maskPhone(repair.customerPhone),
      messageBody,
      status: "prepared",
      attemptCount: previous ? Number(previous.attemptCount || 1) + 1 : 1,
      retryOfCommunicationId: previous?.id || null,
      preparedByUserId: actor.userId,
      preparedByEmployeeId: actor.employeeId,
    });
    const digits = normalizeWhatsAppPhone(repair.customerPhone);
    const actionUrl = input.channel === "whatsapp"
      ? `https://wa.me/${digits}?text=${encodeURIComponent(messageBody)}`
      : input.channel === "sms"
        ? `sms:${digits}?body=${encodeURIComponent(messageBody)}`
        : null;
    return { communicationId, actionUrl, messageBody, recipientMasked: maskPhone(repair.customerPhone) };
  })),

  confirmCommunication: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    communicationId: z.string().min(1).max(64),
    outcome: z.enum(["sent", "failed"]),
    providerMessageId: z.string().trim().max(160).optional(),
    failureCode: z.string().trim().max(80).optional(),
    failureMessage: z.string().trim().max(1000).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [communication] = await tx.select().from(schema.maintenanceCommunications).where(and(eq(schema.maintenanceCommunications.id, input.communicationId), eq(schema.maintenanceCommunications.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!communication) throw new TRPCError({ code: "NOT_FOUND", message: "محاولة التواصل غير موجودة" });
    if (communication.status !== "prepared") throw new TRPCError({ code: "CONFLICT", message: "تم تثبيت نتيجة محاولة التواصل مسبقاً" });
    if (input.outcome === "failed" && !input.failureMessage) throw new TRPCError({ code: "BAD_REQUEST", message: "وصف فشل التواصل مطلوب" });
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await tx.update(schema.maintenanceCommunications).set({
      status: input.outcome,
      providerMessageId: input.providerMessageId || null,
      failureCode: input.outcome === "failed" ? input.failureCode || "manual_failure" : null,
      failureMessage: input.outcome === "failed" ? input.failureMessage || null : null,
      confirmedByUserId: actor.userId,
      confirmedByEmployeeId: actor.employeeId,
      sentAt: input.outcome === "sent" ? new Date() : null,
      failedAt: input.outcome === "failed" ? new Date() : null,
      updatedAt: new Date(),
    }).where(and(eq(schema.maintenanceCommunications.id, communication.id), eq(schema.maintenanceCommunications.storeId, ctx.user.storeId)));
    return { success: true, status: input.outcome };
  })),

  slaPolicy: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const [policy] = await db.select().from(schema.maintenanceSlaPolicies).where(eq(schema.maintenanceSlaPolicies.storeId, ctx.user.storeId)).limit(1);
    return policy || { id: null, storeId: ctx.user.storeId, ...SLA_DEFAULTS };
  }),

  updateSlaPolicy: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    enabled: z.boolean(),
    diagnosisHours: z.number().int().min(1).max(720),
    approvalHours: z.number().int().min(1).max(720),
    partsHours: z.number().int().min(1).max(2160),
    repairHours: z.number().int().min(1).max(2160),
    qaHours: z.number().int().min(1).max(720),
    pickupHours: z.number().int().min(1).max(2160),
    expectedDateGraceHours: z.number().int().min(1).max(720),
  }).strict()).mutation(async ({ input, ctx }) => {
    const [existing] = await db.select({ id: schema.maintenanceSlaPolicies.id }).from(schema.maintenanceSlaPolicies).where(eq(schema.maintenanceSlaPolicies.storeId, ctx.user.storeId)).limit(1);
    if (existing) {
      await db.update(schema.maintenanceSlaPolicies).set({ ...input, updatedByUserId: ctx.user.userId, updatedAt: new Date() }).where(and(eq(schema.maintenanceSlaPolicies.id, existing.id), eq(schema.maintenanceSlaPolicies.storeId, ctx.user.storeId)));
      return { id: existing.id };
    }
    const id = nanoid();
    await db.insert(schema.maintenanceSlaPolicies).values({ id, storeId: ctx.user.storeId, ...input, updatedByUserId: ctx.user.userId });
    return { id };
  }),

  slaAlerts: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ status: z.enum(["active", "resolved", "all"]).default("active") }).strict()).query(async ({ input, ctx }) => {
    const condition = input.status === "all"
      ? eq(schema.maintenanceSlaAlerts.storeId, ctx.user.storeId)
      : and(eq(schema.maintenanceSlaAlerts.storeId, ctx.user.storeId), eq(schema.maintenanceSlaAlerts.status, input.status));
    return db.select({
      id: schema.maintenanceSlaAlerts.id,
      externalMaintenanceId: schema.maintenanceSlaAlerts.externalMaintenanceId,
      ruleKey: schema.maintenanceSlaAlerts.ruleKey,
      stageStatus: schema.maintenanceSlaAlerts.stageStatus,
      thresholdHours: schema.maintenanceSlaAlerts.thresholdHours,
      elapsedHours: schema.maintenanceSlaAlerts.elapsedHours,
      status: schema.maintenanceSlaAlerts.status,
      detectedAt: schema.maintenanceSlaAlerts.detectedAt,
      resolvedAt: schema.maintenanceSlaAlerts.resolvedAt,
      deviceModel: schema.externalMaintenance.deviceModel,
      customerName: schema.externalMaintenance.customerName,
    }).from(schema.maintenanceSlaAlerts).innerJoin(schema.externalMaintenance, and(eq(schema.externalMaintenance.id, schema.maintenanceSlaAlerts.externalMaintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).where(condition).orderBy(desc(schema.maintenanceSlaAlerts.detectedAt));
  }),

  resolveSlaAlert: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({ alertId: z.string().min(1).max(64) }).strict()).mutation(async ({ input, ctx }) => {
    const [alert] = await db.select().from(schema.maintenanceSlaAlerts).where(and(eq(schema.maintenanceSlaAlerts.id, input.alertId), eq(schema.maintenanceSlaAlerts.storeId, ctx.user.storeId))).limit(1);
    if (!alert) throw new TRPCError({ code: "NOT_FOUND", message: "تنبيه SLA غير موجود" });
    if (alert.status === "resolved") return { success: true, alreadyResolved: true };
    await db.update(schema.maintenanceSlaAlerts).set({ status: "resolved", resolvedAt: new Date(), resolvedByUserId: ctx.user.userId }).where(and(eq(schema.maintenanceSlaAlerts.id, alert.id), eq(schema.maintenanceSlaAlerts.storeId, ctx.user.storeId)));
    return { success: true, alreadyResolved: false };
  }),

  scanStoreSlaNow: protectedProcedure.use(requirePermission("maintenanceManage")).mutation(async ({ ctx }) => scanMaintenanceSla({ storeId: ctx.user.storeId })),
});
