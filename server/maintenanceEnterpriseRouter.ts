import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema } from "./db";
import { protectedProcedure, router } from "./trpc";
import { requirePermission, requireStoreAdmin } from "./permissionMiddleware";
import { sanitizeInput } from "./schemas";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { assignMaintenanceTechnician } from "./maintenanceQueue";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { assertAppointmentWindow, assertServiceAgreement, assertTransferTransition, buildAgreementSnapshot, buildTransferReadiness, buildWorkflowSnapshot, hasAppointmentOverlap, sanitizeChecklist } from "./maintenanceEnterpriseRules";
import { addBusinessDays, businessDate } from "../shared/businessDate";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const priority = z.enum(["low", "normal", "high", "urgent"]);
const appointmentStatuses = ["scheduled", "confirmed", "checked_in"] as const;
const cleanOptional = (value?: string) => value?.trim() ? sanitizeInput(value.trim()) : undefined;

async function requireSameStoreActiveTechnician(executor: any, storeId: string, employeeId?: string | null) {
  if (!employeeId) return null;
  const [employee] = await executor.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name }).from(schema.hrEmployees).where(and(eq(schema.hrEmployees.id, employeeId), eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.status, "active"))).limit(1);
  if (!employee) throw new TRPCError({ code: "BAD_REQUEST", message: "الفني غير نشط أو لا ينتمي إلى المتجر" });
  return employee;
}

async function resolveAppointmentContext(executor: any, storeId: string, input: { businessAccountId?: string | null; serviceAgreementId?: string | null; workflowTemplateId?: string | null }) {
  let business: any = null;
  let agreement: any = null;
  let template: any = null;
  if (input.businessAccountId) {
    [business] = await executor.select().from(schema.maintenanceBusinessAccounts).where(and(eq(schema.maintenanceBusinessAccounts.id, input.businessAccountId), eq(schema.maintenanceBusinessAccounts.storeId, storeId), eq(schema.maintenanceBusinessAccounts.active, true))).limit(1);
    if (!business) throw new TRPCError({ code: "BAD_REQUEST", message: "حساب الشركة غير نشط أو لا ينتمي إلى المتجر" });
  }
  if (input.serviceAgreementId) {
    [agreement] = await executor.select().from(schema.maintenanceServiceAgreements).where(and(eq(schema.maintenanceServiceAgreements.id, input.serviceAgreementId), eq(schema.maintenanceServiceAgreements.storeId, storeId), eq(schema.maintenanceServiceAgreements.status, "active"))).limit(1);
    if (!agreement || !business || agreement.businessAccountId !== business.id) throw new TRPCError({ code: "BAD_REQUEST", message: "اتفاقية الخدمة لا تطابق حساب الشركة" });
    const today = businessDate();
    if (agreement.effectiveFrom > today || (agreement.effectiveUntil && agreement.effectiveUntil < today)) throw new TRPCError({ code: "CONFLICT", message: "اتفاقية الخدمة ليست نافذة اليوم" });
  }
  if (input.workflowTemplateId) {
    [template] = await executor.select().from(schema.maintenanceWorkflowTemplates).where(and(eq(schema.maintenanceWorkflowTemplates.id, input.workflowTemplateId), eq(schema.maintenanceWorkflowTemplates.storeId, storeId), eq(schema.maintenanceWorkflowTemplates.status, "active"))).limit(1);
    if (!template) throw new TRPCError({ code: "BAD_REQUEST", message: "قالب الإجراء غير نشط أو لا ينتمي إلى المتجر" });
  }
  return { business, agreement, template };
}

export function agreementFields(agreement: any) {
  if (!agreement) return { serviceAgreementId: null, serviceAgreementSnapshot: null, priority: "normal" as const, expectedCompletionDate: null };
  // Counted on the Baghdad business calendar: between 00:00 and 03:00 the UTC date is still the previous day.
  const expectedCompletionDate = addBusinessDays(businessDate(), Math.max(1, Math.ceil(Number(agreement.repairHours || 24) / 24)));
  return { serviceAgreementId: agreement.id, serviceAgreementSnapshot: buildAgreementSnapshot(agreement), priority: agreement.defaultPriority, expectedCompletionDate };
}

const appointmentInput = z.object({
  customerName: z.string().trim().min(2).max(255), customerPhone: z.string().trim().min(7).max(50), deviceModel: z.string().trim().min(2).max(255), issueSummary: z.string().trim().min(3).max(2000),
  scheduledStartAt: z.coerce.date(), durationMinutes: z.number().int().min(15).max(240), assignedTechnicianEmployeeId: z.string().max(64).optional(),
  businessAccountId: z.string().max(64).optional(), serviceAgreementId: z.string().max(64).optional(), workflowTemplateId: z.string().max(64).optional(), notes: z.string().trim().max(1000).optional(),
}).strict();

export const maintenanceEnterpriseRouter = router({
  overview: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const now = new Date();
    const horizon = new Date(now.getTime() + 60 * 24 * 60 * 60_000);
    const [appointments, businessOptions, agreementOptions, templateOptions] = await Promise.all([
      db.select().from(schema.maintenanceAppointments).where(and(eq(schema.maintenanceAppointments.storeId, ctx.user.storeId), gte(schema.maintenanceAppointments.scheduledStartAt, new Date(now.getTime() - 24 * 60 * 60_000)), lte(schema.maintenanceAppointments.scheduledStartAt, horizon))).orderBy(asc(schema.maintenanceAppointments.scheduledStartAt)).limit(300),
      db.select({ id: schema.maintenanceBusinessAccounts.id, displayName: schema.maintenanceBusinessAccounts.displayName, active: schema.maintenanceBusinessAccounts.active }).from(schema.maintenanceBusinessAccounts).where(and(eq(schema.maintenanceBusinessAccounts.storeId, ctx.user.storeId), eq(schema.maintenanceBusinessAccounts.active, true))).orderBy(asc(schema.maintenanceBusinessAccounts.displayName)).limit(300),
      db.select({ id: schema.maintenanceServiceAgreements.id, businessAccountId: schema.maintenanceServiceAgreements.businessAccountId, title: schema.maintenanceServiceAgreements.title, version: schema.maintenanceServiceAgreements.version, status: schema.maintenanceServiceAgreements.status, effectiveFrom: schema.maintenanceServiceAgreements.effectiveFrom, effectiveUntil: schema.maintenanceServiceAgreements.effectiveUntil }).from(schema.maintenanceServiceAgreements).where(and(eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId), eq(schema.maintenanceServiceAgreements.status, "active"))).orderBy(desc(schema.maintenanceServiceAgreements.version)).limit(300),
      db.select({ id: schema.maintenanceWorkflowTemplates.id, seriesId: schema.maintenanceWorkflowTemplates.seriesId, version: schema.maintenanceWorkflowTemplates.version, status: schema.maintenanceWorkflowTemplates.status, name: schema.maintenanceWorkflowTemplates.name, deviceCategory: schema.maintenanceWorkflowTemplates.deviceCategory, faultCategory: schema.maintenanceWorkflowTemplates.faultCategory }).from(schema.maintenanceWorkflowTemplates).where(and(eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId), eq(schema.maintenanceWorkflowTemplates.status, "active"))).orderBy(asc(schema.maintenanceWorkflowTemplates.name)).limit(300),
    ]);
    return { appointments, businessOptions, agreementOptions, templateOptions };
  }),

  adminOverview: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    const [businesses, agreements, templates, transfers] = await Promise.all([
      db.select().from(schema.maintenanceBusinessAccounts).where(eq(schema.maintenanceBusinessAccounts.storeId, ctx.user.storeId)).orderBy(desc(schema.maintenanceBusinessAccounts.active), asc(schema.maintenanceBusinessAccounts.displayName)).limit(300),
      db.select().from(schema.maintenanceServiceAgreements).where(eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId)).orderBy(desc(schema.maintenanceServiceAgreements.createdAt)).limit(300),
      db.select().from(schema.maintenanceWorkflowTemplates).where(eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId)).orderBy(desc(schema.maintenanceWorkflowTemplates.createdAt)).limit(300),
      db.select().from(schema.maintenanceBranchTransferPackages).where(eq(schema.maintenanceBranchTransferPackages.storeId, ctx.user.storeId)).orderBy(desc(schema.maintenanceBranchTransferPackages.createdAt)).limit(200),
    ]);
    return { businesses, agreements, templates, transfers };
  }),

  branchCandidates: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    const [current] = await db.select({ ownerOpenId: schema.stores.ownerOpenId }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).limit(1);
    if (!current) return [];
    return db.select({ id: schema.stores.id, name: schema.stores.name, city: schema.stores.city }).from(schema.stores).where(and(eq(schema.stores.ownerOpenId, current.ownerOpenId), eq(schema.stores.isActive, true), ne(schema.stores.id, ctx.user.storeId))).orderBy(asc(schema.stores.name));
  }),

  createAppointment: protectedProcedure.use(requirePermission("maintenanceReceive")).input(appointmentInput).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    try { assertAppointmentWindow(input.scheduledStartAt, input.durationMinutes); } catch (error: any) { throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); }
    await requireSameStoreActiveTechnician(tx, ctx.user.storeId, input.assignedTechnicianEmployeeId);
    await resolveAppointmentContext(tx, ctx.user.storeId, input);
    const windowEnd = new Date(input.scheduledStartAt.getTime() + input.durationMinutes * 60_000);
    const overlapFloor = new Date(input.scheduledStartAt.getTime() - 240 * 60_000);
    const existing = await tx.select().from(schema.maintenanceAppointments).where(and(eq(schema.maintenanceAppointments.storeId, ctx.user.storeId), inArray(schema.maintenanceAppointments.status, [...appointmentStatuses]), gte(schema.maintenanceAppointments.scheduledStartAt, overlapFloor), lte(schema.maintenanceAppointments.scheduledStartAt, windowEnd))).limit(500).for("update");
    if (hasAppointmentOverlap({ ...input, existing })) throw new TRPCError({ code: "CONFLICT", message: input.assignedTechnicianEmployeeId ? "الفني لديه موعد متداخل" : "سعة المواعيد غير المسندة مكتملة في هذا الوقت" });
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const id = nanoid();
    const appointmentNumber = `APT-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${nanoid(5).toUpperCase()}`;
    await tx.insert(schema.maintenanceAppointments).values({ id, storeId: ctx.user.storeId, appointmentNumber, customerName: sanitizeInput(input.customerName), customerPhone: sanitizeInput(input.customerPhone), deviceModel: sanitizeInput(input.deviceModel), issueSummary: sanitizeInput(input.issueSummary), scheduledStartAt: input.scheduledStartAt, durationMinutes: input.durationMinutes, assignedTechnicianEmployeeId: input.assignedTechnicianEmployeeId || null, businessAccountId: input.businessAccountId || null, serviceAgreementId: input.serviceAgreementId || null, workflowTemplateId: input.workflowTemplateId || null, notes: cleanOptional(input.notes), createdByUserId: actor.userId, createdByEmployeeId: actor.employeeId, updatedByUserId: actor.userId });
    await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: ctx.user.storeId, userId: actor.userId, action: "maintenance_appointment_created", resource: "maintenance_appointment", resourceId: id, details: JSON.stringify({ appointmentNumber, scheduledStartAt: input.scheduledStartAt.toISOString(), durationMinutes: input.durationMinutes, technicianEmployeeId: input.assignedTechnicianEmployeeId || null }) });
    return { id, appointmentNumber };
  })),

  transitionAppointment: protectedProcedure.use(requirePermission("maintenanceReceive")).input(z.object({ id: z.string().max(64), action: z.enum(["confirm", "check_in", "no_show", "cancel"]), reason: z.string().trim().max(500).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.maintenanceAppointments).where(and(eq(schema.maintenanceAppointments.id, input.id), eq(schema.maintenanceAppointments.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "الموعد غير موجود" });
    const next = input.action === "confirm" ? "confirmed" : input.action === "check_in" ? "checked_in" : input.action === "no_show" ? "no_show" : "cancelled";
    const allowed: Record<string, string[]> = { scheduled: ["confirmed", "checked_in", "cancelled", "no_show"], confirmed: ["checked_in", "cancelled", "no_show"], checked_in: ["cancelled"] };
    if (!(allowed[row.status] || []).includes(next)) throw new TRPCError({ code: "CONFLICT", message: "انتقال حالة الموعد غير مسموح" });
    if ((next === "cancelled" || next === "no_show") && (!input.reason || input.reason.length < 3)) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب الإلغاء أو عدم الحضور مطلوب" });
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    await tx.update(schema.maintenanceAppointments).set({ status: next, cancellationReason: next === "cancelled" || next === "no_show" ? sanitizeInput(input.reason!) : null, updatedByUserId: actor.userId, updatedAt: new Date() }).where(and(eq(schema.maintenanceAppointments.id, row.id), eq(schema.maintenanceAppointments.storeId, ctx.user.storeId)));
    await tx.insert(schema.auditLog).values({ id: nanoid(), storeId: ctx.user.storeId, userId: actor.userId, action: `maintenance_appointment_${next}`, resource: "maintenance_appointment", resourceId: row.id, details: JSON.stringify({ fromStatus: row.status, toStatus: next, reason: input.reason || null }) });
    return { success: true, status: next };
  })),

  convertAppointment: protectedProcedure.use(requirePermission("maintenanceReceive")).input(z.object({
    appointmentId: z.string().max(64), deviceColor: z.string().trim().max(100).optional(), deviceImei: z.string().trim().max(50).optional(),
    intakeScreenCondition: z.enum(["good", "scratched", "cracked", "unknown"]), intakeBodyCondition: z.enum(["good", "scratched", "dented", "damaged", "unknown"]), intakePowersOn: z.boolean(), intakeLiquidDamage: z.boolean().default(false), intakeAccessories: z.array(z.string().trim().min(1).max(80)).max(20).default([]), intakeNotes: z.string().trim().max(1000).optional(),
    privacyAcknowledged: z.literal(true), backupConfirmed: z.boolean().default(false), simRemovedConfirmed: z.boolean().default(false), repairModeConfirmed: z.boolean().default(false), deviceLockRemovedConfirmed: z.boolean().default(false), notes: z.string().trim().max(1000).optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [appointment] = await tx.select().from(schema.maintenanceAppointments).where(and(eq(schema.maintenanceAppointments.id, input.appointmentId), eq(schema.maintenanceAppointments.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!appointment) throw new TRPCError({ code: "NOT_FOUND", message: "الموعد غير موجود" });
    if (!appointmentStatuses.includes(appointment.status as any)) throw new TRPCError({ code: "CONFLICT", message: "تم تحويل أو إغلاق هذا الموعد مسبقاً" });
    const context = await resolveAppointmentContext(tx, ctx.user.storeId, appointment);
    const agreement = agreementFields(context.agreement);
    const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
    const id = nanoid();
    await tx.insert(schema.externalMaintenance).values({ id, storeId: ctx.user.storeId, appointmentId: appointment.id, businessAccountId: context.business?.id || null, serviceAgreementId: agreement.serviceAgreementId, serviceAgreementSnapshot: agreement.serviceAgreementSnapshot, workflowTemplateId: context.template?.id || null, workflowTemplateVersion: context.template?.version || null, workflowTemplateSnapshot: context.template ? buildWorkflowSnapshot(context.template) : null, customerName: appointment.customerName, customerPhone: appointment.customerPhone, deviceModel: appointment.deviceModel, deviceColor: cleanOptional(input.deviceColor), deviceImei: cleanOptional(input.deviceImei), issueDescription: appointment.issueSummary, intakeScreenCondition: input.intakeScreenCondition, intakeBodyCondition: input.intakeBodyCondition, intakePowersOn: input.intakePowersOn, intakeLiquidDamage: input.intakeLiquidDamage, intakeAccessories: JSON.stringify(input.intakeAccessories), intakeNotes: cleanOptional(input.intakeNotes), privacyAcknowledged: true, privacyAcknowledgedAt: new Date(), backupConfirmed: input.backupConfirmed, simRemovedConfirmed: input.simRemovedConfirmed, repairModeConfirmed: input.repairModeConfirmed, deviceLockRemovedConfirmed: input.deviceLockRemovedConfirmed, receivedDate: businessDate(), expectedCompletionDate: agreement.expectedCompletionDate, priority: agreement.priority, receivedByUserId: actor.userId, receivedByEmployeeId: actor.employeeId, notes: cleanOptional(input.notes), status: "received" });
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: id, eventType: "received", toStatus: "received", metadata: { source: "appointment", appointmentId: appointment.id, businessAccountId: context.business?.id || null, serviceAgreementId: agreement.serviceAgreementId, workflowTemplateId: context.template?.id || null }, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId });
    if (appointment.assignedTechnicianEmployeeId) await assignMaintenanceTechnician(tx, { type: "external", storeId: ctx.user.storeId, maintenanceId: id, technicianEmployeeId: appointment.assignedTechnicianEmployeeId, reason: "تكليف من الموعد", actor });
    await tx.update(schema.maintenanceAppointments).set({ status: "converted", convertedMaintenanceId: id, updatedByUserId: actor.userId, updatedAt: new Date() }).where(and(eq(schema.maintenanceAppointments.id, appointment.id), eq(schema.maintenanceAppointments.storeId, ctx.user.storeId)));
    return { id, appointmentNumber: appointment.appointmentNumber };
  })),

  createBusinessAccount: protectedProcedure.use(requireStoreAdmin()).input(z.object({ accountCode: z.string().trim().min(2).max(40), legalName: z.string().trim().min(2).max(255), displayName: z.string().trim().min(2).max(255), contactName: z.string().trim().min(2).max(255), contactPhone: z.string().trim().min(7).max(50), contactEmail: z.string().email().max(255).optional(), billingAddress: z.string().trim().max(1000).optional(), taxNumber: z.string().trim().max(100).optional(), billingCycle: z.enum(["per_repair", "weekly", "monthly"]), creditLimitDinar: z.number().int().min(0).max(2_000_000_000) }).strict()).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.maintenanceBusinessAccounts).values({ id, storeId: ctx.user.storeId, accountCode: sanitizeInput(input.accountCode).toUpperCase(), legalName: sanitizeInput(input.legalName), displayName: sanitizeInput(input.displayName), contactName: sanitizeInput(input.contactName), contactPhone: sanitizeInput(input.contactPhone), contactEmail: input.contactEmail || null, billingAddress: cleanOptional(input.billingAddress), taxNumber: cleanOptional(input.taxNumber), billingCycle: input.billingCycle, creditLimitDinar: input.creditLimitDinar, createdByUserId: ctx.user.userId, updatedByUserId: ctx.user.userId });
    return { id };
  }),

  createAgreementVersion: protectedProcedure.use(requireStoreAdmin()).input(z.object({ businessAccountId: z.string().max(64), title: z.string().trim().min(3).max(255), effectiveFrom: dateOnly, effectiveUntil: dateOnly.optional(), responseHours: z.number().int(), diagnosisHours: z.number().int(), repairHours: z.number().int(), pickupHours: z.number().int(), defaultPriority: priority, laborDiscountBps: z.number().int(), partsDiscountBps: z.number().int(), billingTermsDays: z.number().int(), terms: z.string().trim().max(3000).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    try { assertServiceAgreement(input); } catch (error: any) { throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); }
    const [business] = await tx.select().from(schema.maintenanceBusinessAccounts).where(and(eq(schema.maintenanceBusinessAccounts.id, input.businessAccountId), eq(schema.maintenanceBusinessAccounts.storeId, ctx.user.storeId), eq(schema.maintenanceBusinessAccounts.active, true))).limit(1).for("update");
    if (!business) throw new TRPCError({ code: "NOT_FOUND", message: "حساب الشركة غير موجود" });
    const [last] = await tx.select({ version: sql<number>`COALESCE(MAX(${schema.maintenanceServiceAgreements.version}), 0)` }).from(schema.maintenanceServiceAgreements).where(and(eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId), eq(schema.maintenanceServiceAgreements.businessAccountId, business.id))).for("update");
    const id = nanoid(); const version = Number(last?.version || 0) + 1;
    await tx.insert(schema.maintenanceServiceAgreements).values({ ...input, id, storeId: ctx.user.storeId, version, effectiveUntil: input.effectiveUntil || null, terms: cleanOptional(input.terms), status: "draft", createdByUserId: ctx.user.userId });
    return { id, version };
  })),

  activateAgreement: protectedProcedure.use(requireStoreAdmin()).input(z.object({ id: z.string().max(64) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [agreement] = await tx.select().from(schema.maintenanceServiceAgreements).where(and(eq(schema.maintenanceServiceAgreements.id, input.id), eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!agreement) throw new TRPCError({ code: "NOT_FOUND", message: "اتفاقية الخدمة غير موجودة" });
    if (agreement.status !== "draft") throw new TRPCError({ code: "CONFLICT", message: "لا يمكن اعتماد هذا الإصدار" });
    await tx.update(schema.maintenanceServiceAgreements).set({ status: "retired" }).where(and(eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId), eq(schema.maintenanceServiceAgreements.businessAccountId, agreement.businessAccountId), eq(schema.maintenanceServiceAgreements.status, "active")));
    await tx.update(schema.maintenanceServiceAgreements).set({ status: "active", approvedByUserId: ctx.user.userId, approvedAt: new Date() }).where(and(eq(schema.maintenanceServiceAgreements.id, agreement.id), eq(schema.maintenanceServiceAgreements.storeId, ctx.user.storeId)));
    return { success: true };
  })),

  createWorkflowVersion: protectedProcedure.use(requireStoreAdmin()).input(z.object({ seriesId: z.string().max(64).optional(), name: z.string().trim().min(3).max(255), deviceCategory: z.string().trim().min(1).max(80), faultCategory: z.string().trim().min(1).max(80), intakeChecklist: z.array(z.string()), diagnosisChecklist: z.array(z.string()), repairChecklist: z.array(z.string()), qaChecklist: z.array(z.string()), expectedLaborMinutes: z.number().int().min(15).max(10_080) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    let checklists: Record<string, string[]>;
    try { checklists = { intakeChecklist: sanitizeChecklist(input.intakeChecklist, "فحص الاستلام"), diagnosisChecklist: sanitizeChecklist(input.diagnosisChecklist, "فحص التشخيص"), repairChecklist: sanitizeChecklist(input.repairChecklist, "خطوات الإصلاح"), qaChecklist: sanitizeChecklist(input.qaChecklist, "فحص QA") }; } catch (error: any) { throw new TRPCError({ code: "BAD_REQUEST", message: error.message }); }
    const seriesId = input.seriesId || nanoid();
    if (input.seriesId) {
      const [series] = await tx.select({ id: schema.maintenanceWorkflowTemplates.id }).from(schema.maintenanceWorkflowTemplates).where(and(eq(schema.maintenanceWorkflowTemplates.seriesId, seriesId), eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId))).limit(1).for("update");
      if (!series) throw new TRPCError({ code: "NOT_FOUND", message: "سلسلة القالب غير موجودة" });
    }
    const [last] = await tx.select({ version: sql<number>`COALESCE(MAX(${schema.maintenanceWorkflowTemplates.version}), 0)` }).from(schema.maintenanceWorkflowTemplates).where(and(eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId), eq(schema.maintenanceWorkflowTemplates.seriesId, seriesId))).for("update");
    const id = nanoid(); const version = Number(last?.version || 0) + 1;
    await tx.insert(schema.maintenanceWorkflowTemplates).values({ id, storeId: ctx.user.storeId, seriesId, version, status: "draft", name: sanitizeInput(input.name), deviceCategory: sanitizeInput(input.deviceCategory), faultCategory: sanitizeInput(input.faultCategory), intakeChecklist: JSON.stringify(checklists.intakeChecklist), diagnosisChecklist: JSON.stringify(checklists.diagnosisChecklist), repairChecklist: JSON.stringify(checklists.repairChecklist), qaChecklist: JSON.stringify(checklists.qaChecklist), expectedLaborMinutes: input.expectedLaborMinutes, createdByUserId: ctx.user.userId });
    return { id, seriesId, version };
  })),

  activateWorkflow: protectedProcedure.use(requireStoreAdmin()).input(z.object({ id: z.string().max(64) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [template] = await tx.select().from(schema.maintenanceWorkflowTemplates).where(and(eq(schema.maintenanceWorkflowTemplates.id, input.id), eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!template) throw new TRPCError({ code: "NOT_FOUND", message: "قالب الإجراء غير موجود" });
    if (template.status !== "draft") throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تفعيل هذا الإصدار" });
    await tx.update(schema.maintenanceWorkflowTemplates).set({ status: "retired" }).where(and(eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId), eq(schema.maintenanceWorkflowTemplates.seriesId, template.seriesId), eq(schema.maintenanceWorkflowTemplates.status, "active")));
    await tx.update(schema.maintenanceWorkflowTemplates).set({ status: "active", activatedByUserId: ctx.user.userId, activatedAt: new Date() }).where(and(eq(schema.maintenanceWorkflowTemplates.id, template.id), eq(schema.maintenanceWorkflowTemplates.storeId, ctx.user.storeId)));
    return { success: true };
  })),

  previewTransfer: protectedProcedure.use(requireStoreAdmin()).input(z.object({ maintenanceId: z.string().max(64), destinationStoreId: z.string().max(64) }).strict()).query(async ({ input, ctx }) => {
    const [current] = await db.select({ ownerOpenId: schema.stores.ownerOpenId }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).limit(1);
    const [destination] = current ? await db.select({ id: schema.stores.id, name: schema.stores.name, ownerOpenId: schema.stores.ownerOpenId }).from(schema.stores).where(and(eq(schema.stores.id, input.destinationStoreId), eq(schema.stores.ownerOpenId, current.ownerOpenId), eq(schema.stores.isActive, true), ne(schema.stores.id, ctx.user.storeId))).limit(1) : [];
    if (!destination) throw new TRPCError({ code: "BAD_REQUEST", message: "الفرع الوجهة غير متاح ضمن ملكية المتجر" });
    const [repair] = await db.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1);
    if (!repair) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة غير موجود" });
    const [diagnosis, estimate, partRequests, photos, linkedClaims] = await Promise.all([
      db.select({ id: schema.maintenanceDiagnoses.id }).from(schema.maintenanceDiagnoses).where(and(eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId), eq(schema.maintenanceDiagnoses.externalMaintenanceId, repair.id))).orderBy(desc(schema.maintenanceDiagnoses.version)).limit(1),
      db.select({ id: schema.maintenanceEstimates.id }).from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, repair.id), eq(schema.maintenanceEstimates.status, "approved"))).orderBy(desc(schema.maintenanceEstimates.version)).limit(1),
      db.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, repair.id))),
      db.select({ id: schema.externalMaintenancePhotos.id }).from(schema.externalMaintenancePhotos).where(and(eq(schema.externalMaintenancePhotos.storeId, ctx.user.storeId), eq(schema.externalMaintenancePhotos.externalMaintenanceId, repair.id))),
      db.select({ id: schema.warrantyClaims.id }).from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.maintenanceId, repair.id), eq(schema.warrantyClaims.decision, "approved"))).limit(1),
    ]);
    const readiness = buildTransferReadiness({ status: repair.status, privacyAcknowledged: Boolean(repair.privacyAcknowledged), intakeScreenCondition: repair.intakeScreenCondition, intakeBodyCondition: repair.intakeBodyCondition, diagnosisId: diagnosis[0]?.id, approvedEstimateId: estimate[0]?.id, linkedWarrantyClaimId: linkedClaims[0]?.id, openSpecialOrderCount: partRequests.filter((row) => row.requestType === "special_order" && ["requested", "ordered"].includes(row.status)).length, photoCount: photos.length, reservedPartCount: partRequests.filter((row) => row.status === "reserved").length, netDepositAmount: partRequests.reduce((sum, row) => sum + Math.max(0, Number(row.depositAmount || 0) - Number(row.depositRefundAmount || 0)), 0) });
    return { destination: { id: destination.id, name: destination.name }, repair: { id: repair.id, customerName: repair.customerName, deviceModel: repair.deviceModel, status: repair.status }, ...readiness };
  }),

  createTransferPackage: protectedProcedure.use(requireStoreAdmin()).input(z.object({ maintenanceId: z.string().max(64), destinationStoreId: z.string().max(64) }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [current] = await tx.select({ ownerOpenId: schema.stores.ownerOpenId }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).limit(1);
    const [destination] = current ? await tx.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores).where(and(eq(schema.stores.id, input.destinationStoreId), eq(schema.stores.ownerOpenId, current.ownerOpenId), eq(schema.stores.isActive, true), ne(schema.stores.id, ctx.user.storeId))).limit(1) : [];
    const [repair] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!destination || !repair) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة أو الفرع الوجهة غير متاح" });
    const diagnosis = await tx.select({ id: schema.maintenanceDiagnoses.id }).from(schema.maintenanceDiagnoses).where(and(eq(schema.maintenanceDiagnoses.storeId, ctx.user.storeId), eq(schema.maintenanceDiagnoses.externalMaintenanceId, repair.id))).orderBy(desc(schema.maintenanceDiagnoses.version)).limit(1);
    const estimate = await tx.select({ id: schema.maintenanceEstimates.id }).from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), eq(schema.maintenanceEstimates.externalMaintenanceId, repair.id), eq(schema.maintenanceEstimates.status, "approved"))).orderBy(desc(schema.maintenanceEstimates.version)).limit(1);
    const partRequests = await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), eq(schema.maintenancePartRequests.externalMaintenanceId, repair.id)));
    const photos = await tx.select({ id: schema.externalMaintenancePhotos.id }).from(schema.externalMaintenancePhotos).where(and(eq(schema.externalMaintenancePhotos.storeId, ctx.user.storeId), eq(schema.externalMaintenancePhotos.externalMaintenanceId, repair.id)));
    const linkedClaims = await tx.select({ id: schema.warrantyClaims.id }).from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.maintenanceId, repair.id), eq(schema.warrantyClaims.decision, "approved"))).limit(1);
    const readiness = buildTransferReadiness({ status: repair.status, privacyAcknowledged: Boolean(repair.privacyAcknowledged), intakeScreenCondition: repair.intakeScreenCondition, intakeBodyCondition: repair.intakeBodyCondition, diagnosisId: diagnosis[0]?.id, approvedEstimateId: estimate[0]?.id, linkedWarrantyClaimId: linkedClaims[0]?.id, openSpecialOrderCount: partRequests.filter((row) => row.requestType === "special_order" && ["requested", "ordered"].includes(row.status)).length, photoCount: photos.length, reservedPartCount: partRequests.filter((row) => row.status === "reserved").length, netDepositAmount: partRequests.reduce((sum, row) => sum + Math.max(0, Number(row.depositAmount || 0) - Number(row.depositRefundAmount || 0)), 0) });
    if (!readiness.ready) throw new TRPCError({ code: "CONFLICT", message: `حزمة النقل غير جاهزة: ${readiness.blockers.join("، ")}` });
    const id = nanoid();
    const snapshot = JSON.stringify({ repairId: repair.id, destinationStoreId: destination.id, destinationStoreName: destination.name, diagnosisId: diagnosis[0]?.id || null, approvedEstimateId: estimate[0]?.id || null, ...readiness.evidence });
    await tx.insert(schema.maintenanceBranchTransferPackages).values({ id, storeId: ctx.user.storeId, externalMaintenanceId: repair.id, destinationStoreId: destination.id, destinationStoreNameSnapshot: destination.name, status: "ready", readinessSnapshot: snapshot, manifestHash: readiness.manifestHash, createdByUserId: ctx.user.userId });
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: repair.id, eventType: "branch_transfer_ready", fromStatus: repair.status, toStatus: repair.status, metadata: { transferPackageId: id, destinationStoreId: destination.id, manifestHash: readiness.manifestHash }, performedByUserId: ctx.user.userId });
    return { id, manifestHash: readiness.manifestHash };
  })),

  transitionTransfer: protectedProcedure.use(requireStoreAdmin()).input(z.object({ id: z.string().max(64), action: z.enum(["dispatch", "acknowledge", "cancel"]), reference: z.string().trim().min(3).max(120), reason: z.string().trim().max(500).optional() }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.maintenanceBranchTransferPackages).where(and(eq(schema.maintenanceBranchTransferPackages.id, input.id), eq(schema.maintenanceBranchTransferPackages.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "حزمة النقل غير موجودة" });
    const next = input.action === "dispatch" ? "dispatched" : input.action === "acknowledge" ? "acknowledged" : "cancelled";
    try { assertTransferTransition(row.status, next); } catch (error: any) { throw new TRPCError({ code: "CONFLICT", message: error.message }); }
    if (next === "cancelled" && (!input.reason || input.reason.length < 3)) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب إلغاء حزمة النقل مطلوب" });
    const now = new Date();
    await tx.update(schema.maintenanceBranchTransferPackages).set({ status: next, custodyReference: next === "dispatched" ? sanitizeInput(input.reference) : row.custodyReference, acknowledgementReference: next === "acknowledged" ? sanitizeInput(input.reference) : row.acknowledgementReference, cancellationReason: next === "cancelled" ? sanitizeInput(input.reason!) : row.cancellationReason, dispatchedByUserId: next === "dispatched" ? ctx.user.userId : row.dispatchedByUserId, acknowledgedByUserId: next === "acknowledged" ? ctx.user.userId : row.acknowledgedByUserId, dispatchedAt: next === "dispatched" ? now : row.dispatchedAt, acknowledgedAt: next === "acknowledged" ? now : row.acknowledgedAt, cancelledAt: next === "cancelled" ? now : row.cancelledAt, updatedAt: now }).where(and(eq(schema.maintenanceBranchTransferPackages.id, row.id), eq(schema.maintenanceBranchTransferPackages.storeId, ctx.user.storeId)));
    await appendMaintenanceEvent(tx, { storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: row.externalMaintenanceId, eventType: `branch_transfer_${next}`, reason: input.reason || input.reference, metadata: { transferPackageId: row.id, destinationStoreId: row.destinationStoreId, reference: input.reference }, performedByUserId: ctx.user.userId });
    return { success: true, status: next };
  })),
});
