import { and, eq, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import { warrantyCoverages } from "../drizzle/rem24warranty";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";

export type WarrantyCoveragePolicy = "single_claim" | "until_expiry";
export function warrantyCoverageEnabled() { return process.env.MILON_WARRANTY_COVERAGE_ENABLED === "1"; }
export function assertWarrantyCoverageEnabled() {
  if (!warrantyCoverageEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تغطية الضمان الإضافية غير مفعلة؛ يلزم تجهيز الجدول واعتماد سياسة المالك أولاً" });
}
export function assertWarrantyCoverageAllowsClaim(warranty: { status: string; startDate?: string; endDate: string }, policy: WarrantyCoveragePolicy, claims: Array<{ status: string; decision?: string; resolution?: string | null }>, today = businessDate()) {
  if (!isCanonicalBusinessDate(warranty.endDate) || warranty.endDate < today || (warranty.startDate && warranty.startDate > today) || !["active", "claimed"].includes(warranty.status)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الضمان منتهٍ أو غير ساري" });
  }
  if (claims.some(claim => ["open", "in_progress"].includes(claim.status))) throw new TRPCError({ code: "CONFLICT", message: "توجد مطالبة ضمان مفتوحة لهذا الجهاز" });
  const completed = claims.filter(claim => ["resolved", "closed"].includes(claim.status) && claim.decision !== "rejected");
  if (completed.some(claim => ["refunded", "replaced"].includes(claim.resolution || ""))) throw new TRPCError({ code: "CONFLICT", message: "انتهت التغطية باسترداد أو استبدال نهائي موثق" });
  if (completed.some(claim => claim.resolution !== "repaired")) throw new TRPCError({ code: "CONFLICT", message: "تاريخ حلول الضمان غير مكتمل؛ راجعه قبل فتح مطالبة أخرى" });
  if ((warranty.status !== "active" || completed.length > 0) && !(policy === "until_expiry" && completed.length > 0)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "التغطية مستهلكة حسب سياسة المطالبة الواحدة" });
  }
}
/** Gate prevents any new-table query on legacy installations. Service origins
 * exist only in the overlay and carry no fictional saleId or accounting row. */
export async function loadWarrantyRecord(executor: any, storeId: string, id: string, lock = false): Promise<any | null> {
  let query = executor.select().from(schema.warranties).where(and(eq(schema.warranties.id, id), eq(schema.warranties.storeId, storeId))).limit(1);
  const [legacy] = await (lock ? query.for("update") : query);
  if (!warrantyCoverageEnabled()) return legacy || null;
  let overlayQuery = executor.select().from(warrantyCoverages).where(and(eq(warrantyCoverages.id, id), eq(warrantyCoverages.storeId, storeId))).limit(1);
  const [coverage] = await (lock ? overlayQuery.for("update") : overlayQuery);
  if (!coverage) return legacy || null;
  if (coverage.origin === "sale" && legacy) return { ...legacy, coveragePolicy: coverage.policy };
  if (coverage.origin !== "maintenance" || legacy) throw new TRPCError({ code: "CONFLICT", message: "أصل تغطية الضمان غير متسق" });
  let snapshot: any;
  try { snapshot = JSON.parse(coverage.snapshot || ""); } catch { throw new TRPCError({ code: "CONFLICT", message: "لقطة ضمان الصيانة غير مكتملة" }); }
  return { ...snapshot, id: coverage.id, storeId: coverage.storeId, saleId: null, saleItemId: null,
    origin: "maintenance", originMaintenanceId: coverage.originMaintenanceId, coveragePolicy: coverage.policy,
    createdAt: coverage.createdAt, updatedAt: coverage.createdAt };
}
export async function coverageClaimHistory(executor: any, storeId: string, warrantyId: string) {
  return executor.select().from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, storeId), eq(schema.warrantyClaims.warrantyId, warrantyId))).orderBy(desc(schema.warrantyClaims.createdAt)).for("update");
}
