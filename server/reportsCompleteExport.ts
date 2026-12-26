import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const REPORT_EXPORT_MAX_ROWS = 10_000;
export const completeReportExportInput = z.object({ snapshot: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
/** Snapshot is bound to tenant, selected scope and every exported value. The
 * caller reads in one READ ONLY REPEATABLE READ transaction. At most 10,001
 * rows/source are fetched, with no persisted token or cross-request lock.
 */
export function completeReportExport<T extends { truncated: boolean; itemsTruncated?: boolean; maintenanceTruncated?: boolean; slowTruncated?: boolean }>(
  storeId: string, scope: unknown, data: T, request?: z.infer<typeof completeReportExportInput>,
): T & { completeExport?: { snapshot: string; maxRowsPerSource: number } } {
  if (!request) return data;
  if (data.truncated || data.itemsTruncated || data.maintenanceTruncated || data.slowTruncated) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "REPORT_EXPORT_TOO_LARGE: ضيّق الفترة أو فلتر الأصناف / Narrow the period or item filter" });
  }
  const snapshot = createHash("sha256").update(JSON.stringify(["reports-complete-v1", storeId, scope, data])).digest("hex");
  if (request.snapshot && request.snapshot !== snapshot) throw new TRPCError({ code: "CONFLICT", message: "REPORT_EXPORT_CHANGED" });
  return { ...data, completeExport: { snapshot, maxRowsPerSource: REPORT_EXPORT_MAX_ROWS } };
}
