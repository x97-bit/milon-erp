import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { buildMaintenanceAnalytics } from "./maintenanceAnalytics";
import { requirePermission } from "./permissionMiddleware";
import { protectedProcedure, router } from "./trpc";

const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ACTIVE_STATUSES = ["received", "in_progress", "waiting_for_parts", "awaiting_approval", "qa_pending", "completed"];

export function validateAnalyticsRange(startDate: string, endDate: string) {
  if (startDate > endDate) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ البداية يجب أن يسبق تاريخ النهاية" });
  // Business days run Baghdad midnight to Baghdad midnight (UTC+3), not UTC midnight to UTC midnight.
  let start: Date;
  let end: Date;
  try {
    start = businessDayStartUtc(startDate);
    end = new Date(businessDayEndUtcExclusive(endDate).getTime() - 1);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "نطاق التاريخ غير صالح" });
  }
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw new TRPCError({ code: "BAD_REQUEST", message: "نطاق التاريخ غير صالح" });
  if (end.getTime() - start.getTime() > 366 * 86_400_000) throw new TRPCError({ code: "BAD_REQUEST", message: "الحد الأقصى لتقرير الصيانة 366 يوماً" });
  return { start, end };
}

export const maintenanceAnalyticsRouter = router({
  dashboard: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ startDate: dateKeySchema, endDate: dateKeySchema }).strict()).query(async ({ input, ctx }) => {
    const range = validateAnalyticsRange(input.startDate, input.endDate);
    const repairs = await db.select().from(schema.externalMaintenance).where(and(
      eq(schema.externalMaintenance.storeId, ctx.user.storeId),
      or(
        inArray(schema.externalMaintenance.status, ACTIVE_STATUSES),
        and(gte(schema.externalMaintenance.receivedDate, input.startDate), lte(schema.externalMaintenance.receivedDate, input.endDate)),
        and(gte(schema.externalMaintenance.completedDate, input.startDate), lte(schema.externalMaintenance.completedDate, input.endDate)),
        and(gte(schema.externalMaintenance.deliveredAt, range.start), lte(schema.externalMaintenance.deliveredAt, range.end)),
      ),
    ));
    const repairIds = repairs.map((repair) => repair.id);
    if (repairIds.length === 0) {
      return buildMaintenanceAnalytics({ startDate: input.startDate, endDate: input.endDate, now: new Date(), repairs: [], events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });
    }

    const [events, estimates, qaInspections, partRequests, warrantyClaims] = await Promise.all([
      db.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId, ctx.user.storeId), eq(schema.maintenanceEvents.maintenanceType, "external"), inArray(schema.maintenanceEvents.maintenanceId, repairIds))).orderBy(schema.maintenanceEvents.createdAt),
      db.select().from(schema.maintenanceEstimates).where(and(eq(schema.maintenanceEstimates.storeId, ctx.user.storeId), inArray(schema.maintenanceEstimates.externalMaintenanceId, repairIds))),
      db.select().from(schema.maintenanceQaInspections).where(and(eq(schema.maintenanceQaInspections.storeId, ctx.user.storeId), inArray(schema.maintenanceQaInspections.externalMaintenanceId, repairIds))),
      db.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId, ctx.user.storeId), inArray(schema.maintenancePartRequests.externalMaintenanceId, repairIds))),
      db.select().from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), or(
        and(gte(schema.warrantyClaims.claimDate, input.startDate), lte(schema.warrantyClaims.claimDate, input.endDate)),
        and(gte(schema.warrantyClaims.resolvedDate, input.startDate), lte(schema.warrantyClaims.resolvedDate, input.endDate)),
        inArray(schema.warrantyClaims.maintenanceId, repairIds),
      ))),
    ]);
    const debtIds = repairs.flatMap((repair) => repair.linkedDebtId ? [repair.linkedDebtId] : []);
    const debts = debtIds.length > 0 ? await db.select({ id: schema.debts.id, remainingAmount: schema.debts.remainingAmount }).from(schema.debts).where(and(eq(schema.debts.storeId, ctx.user.storeId), inArray(schema.debts.id, debtIds))) : [];

    return buildMaintenanceAnalytics({ startDate: input.startDate, endDate: input.endDate, now: new Date(), repairs, events, estimates, qaInspections, partRequests, debts, warrantyClaims });
  }),
});
