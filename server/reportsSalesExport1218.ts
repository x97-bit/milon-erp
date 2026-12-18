import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

/** Fixed-size requests, including one look-ahead row; never an unbounded detail query. */
export const SALES_EXPORT_PAGE_SIZE_1218 = 500;
export const SALES_EXPORT_MAX_ROWS_1218 = 10_000;
export const salesExportPageInput1218 = z.object({
  offset: z.number().int().min(0).max(SALES_EXPORT_MAX_ROWS_1218).refine((n) => n % SALES_EXPORT_PAGE_SIZE_1218 === 0),
  snapshot: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  verifyOnly: z.boolean().optional(),
}).strict().refine((value) => (!value.offset || Boolean(value.snapshot)) && (!value.verifyOnly || (!value.offset && Boolean(value.snapshot))), {
  message: "Invalid sales export continuation",
});
export type SalesExportPageInput1218 = z.infer<typeof salesExportPageInput1218>;

/** A commutative 256-bit content fingerprint with bounded aggregate output.
 * SHA-256 covers IDs and values, not just sums/timestamps (which can stay equal
 * after edits). Each 64-bit limb is summed as DECIMAL, avoiding float rounding.
 * No GROUP_CONCAT, full-row result set, persisted token or cross-request DB lock.
 */
export function salesSourceFingerprintSql1218(source: string, columns: SQL[], fromWhere: SQL): SQL {
  const digest = sql`SHA2(CAST(JSON_ARRAY(${sql.join(columns, sql`, `)}) AS CHAR), 256)`;
  const limbs = [1, 17, 33, 49].map((start, index) => sql`COALESCE(SUM(CAST(CONV(SUBSTRING(digest, ${sql.raw(String(start))}, 16), 16, 10) AS DECIMAL(65, 0))), 0) AS ${sql.raw(`h${index}`)}`);
  return sql`SELECT ${source} AS source, COUNT(*) AS rowCount, ${sql.join(limbs, sql`, `)}
    FROM (SELECT ${digest} AS digest ${fromWhere}) fingerprint_rows`;
}

export function salesExportSnapshot1218(storeId: string, range: { startDate?: string; endDate?: string }, rows: Array<Record<string, unknown>>) {
  const ordered = [...rows].sort((a, b) => String(a.source).localeCompare(String(b.source)));
  if (ordered.length !== 4 || new Set(ordered.map((r) => r.source)).size !== 4 || !ordered.some((r) => r.source === "sales")) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "SALES_EXPORT_SNAPSHOT_INVALID" });
  }
  for (const row of ordered) {
    if (!/^\d+$/.test(String(row.rowCount)) || !Number.isSafeInteger(Number(row.rowCount)) || ["h0", "h1", "h2", "h3"].some((key) => !/^\d+$/.test(String(row[key])))) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "SALES_EXPORT_SNAPSHOT_INVALID" });
    }
  }
  const rowCount = Number(ordered.find((r) => r.source === "sales")!.rowCount);
  if (rowCount > SALES_EXPORT_MAX_ROWS_1218) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "SALES_EXPORT_TOO_LARGE: ضيّق فترة التقرير / Narrow the report period" });
  }
  const snapshot = createHash("sha256").update(JSON.stringify([
    "sales-export-1218-v1", storeId, range.startDate ?? null, range.endDate ?? null,
    ordered.map((r) => [r.source, String(r.rowCount), ...["h0", "h1", "h2", "h3"].map((key) => String(r[key]))]),
  ])).digest("hex");
  return { snapshot, rowCount };
}

export function requireSalesExportSnapshot1218(expected: string | undefined, actual: string) {
  if (expected && expected !== actual) {
    throw new TRPCError({ code: "CONFLICT", message: "SALES_EXPORT_CHANGED: تغيّرت البيانات؛ أعد التصدير / Data changed; restart export" });
  }
}
