import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, like, lt, or } from "drizzle-orm";
import { db } from "./db";
import { superAdminProcedure } from "./trpc";
import { auditLog, stores, users } from "../drizzle/schema";
import { addBusinessDays, businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { classifySeverity, parseDetailsObject, parseUserAgent, type Severity } from "../shared/securityEventInsight";
import { rescanRecordedRequest } from "./middleware/security";
import type { DatabaseExecutor } from "./financePostingExecutor";
import { selectOnlySnapshot } from "./v4infraReadSnapshot";

export const AUDIT_B4_CATEGORIES = ["all", "security", "threats", "attacks", "user_rejected", "false_positives", "signin_failures", "security_admin"] as const;
export type AuditB4Category = typeof AUDIT_B4_CATEGORIES[number];
export function matchesAuditCategory(category: AuditB4Category, severity: Severity): boolean {
  if (category === "all") return true;
  if (category === "security") return severity !== "normal";
  if (category === "threats") return ["attack", "user_rejected", "false_positive"].includes(severity);
  return severity === ({ attacks: "attack", user_rejected: "user_rejected", false_positives: "false_positive", signin_failures: "signin_failure", security_admin: "admin" } as const)[category];
}
export const auditB4Input = z.object({
  storeId: z.string().max(64).optional(), action: z.string().max(100).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.number().int().min(1).max(100000).default(1), limit: z.number().int().min(1).max(200).default(50),
  ip: z.string().trim().max(45).regex(/^[0-9A-Fa-f:.]+$/).optional(),
  userId: z.string().max(64).optional(), user: z.string().trim().min(1).max(100).optional(),
  category: z.enum(AUDIT_B4_CATEGORIES).optional(),
}).optional();
export type AuditB4Input = z.infer<typeof auditB4Input>;
function validDay(day: string) {
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}
export function auditB4Period(input: AuditB4Input, now = new Date()) {
  const startDate = input?.startDate ?? addBusinessDays(businessDate(now), -6);
  const endDate = input?.endDate ?? businessDate(now);
  if (!validDay(startDate) || !validDay(endDate) || startDate > endDate)
    throw new TRPCError({ code: "BAD_REQUEST", message: "فترة التدقيق غير صالحة / Invalid audit period" });
  return { startDate, endDate, defaultedStart: !input?.startDate, now };
}

/** One snapshot/one classification feeds facets, count and page. Chunked reads bound memory;
 * classification requires recorded payloads and cannot safely be inferred from event names in SQL.
 * No sample is presented as a total. No historical audit record is changed. */
export async function readAuditB4(input: AuditB4Input, database: DatabaseExecutor = db, now = new Date()) {
  const period = auditB4Period(input, now);
  const page = input?.page ?? 1, limit = input?.limit ?? 50;
  const category = input?.category ?? "all";
  const base = [gte(auditLog.createdAt, businessDayStartUtc(period.startDate)),
    lt(auditLog.createdAt, businessDayEndUtcExclusive(period.endDate)), lt(auditLog.createdAt, new Date(now.getTime() + 1))];
  if (input?.storeId) base.push(eq(auditLog.storeId, input.storeId));
  if (input?.action) base.push(eq(auditLog.action, input.action));
  if (input?.userId) base.push(eq(auditLog.userId, input.userId));
  if (input?.ip) {
    const ip = input.ip.toLowerCase().startsWith("::ffff:") ? input.ip.slice(7) : input.ip;
    base.push(inArray(auditLog.ipAddress, [ip, `::ffff:${ip}`]));
  }
  return database.transaction(async tx => {
    // TiDB rejects START TRANSACTION READ ONLY. Match debtRouter's BEGIN +
    // repeatable-read snapshot and expose only SELECT to this reader.
    const reader = selectOnlySnapshot(tx);
    if (input?.user) {
      const prefix = `${input.user.replace(/[\\%_]/g, c => `\\${c}`)}%`;
      // Subquery, not a first-50-account sample. Identity derives from saved user ids only.
      base.push(inArray(auditLog.userId, reader.select({ id: users.openId }).from(users)
        .where(or(like(users.username, prefix), like(users.displayName, prefix), like(users.name, prefix)))));
    }
    const summary = { startDate: period.startDate, endDate: period.endDate, defaultedStart: period.defaultedStart,
      attacks: 0, userRejected: 0, falsePositives: 0, signinFailures: 0, signinSuccesses: 0, adminActions: 0, rescanPartial: false };
    let total = 0;
    const selected: Array<typeof auditLog.$inferSelect & { severity: Severity; rescan: ReturnType<typeof rescanRecordedRequest> | null; signedIn: boolean; identityState: "authenticated" | "unknown" }> = [];
    const actions = new Set<string>();
    let cursor: { createdAt: Date; id: string } | undefined;
    const chunkSize = 500;
    for (;;) {
      const where = cursor ? and(...base, or(lt(auditLog.createdAt, cursor.createdAt), and(eq(auditLog.createdAt, cursor.createdAt), lt(auditLog.id, cursor.id)))) : and(...base);
      const chunk = await reader.select().from(auditLog).where(where).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(chunkSize);
      for (const log of chunk) {
        const details = parseDetailsObject(log.details);
        const rescan = log.action === "security_blocked" ? rescanRecordedRequest(details) : undefined;
        const severity = classifySeverity({ action: log.action, userId: log.userId, details, rescan });
        actions.add(log.action);
        const key = ({ attack: "attacks", user_rejected: "userRejected", false_positive: "falsePositives", signin_failure: "signinFailures", admin: "adminActions", normal: null } as const)[severity];
        if (key) summary[key]++;
        if (log.action === "login_success") summary.signinSuccesses++;
        if (matchesAuditCategory(category, severity)) {
          if (total >= (page - 1) * limit && selected.length < limit) selected.push({ ...log, severity, rescan: rescan ?? null,
            signedIn: Boolean(log.userId), identityState: log.userId ? "authenticated" : "unknown" });
          total++;
        }
      }
      if (chunk.length < chunkSize) break;
      const last = chunk[chunk.length - 1]; cursor = { createdAt: last.createdAt, id: last.id };
    }
    const userIds = [...new Set(selected.flatMap(row => row.userId ? [row.userId] : []))];
    const storeIds = [...new Set(selected.flatMap(row => row.storeId ? [row.storeId] : []))];
    const userRows = userIds.length ? await reader.select({ openId: users.openId, displayName: users.displayName, username: users.username, name: users.name, role: users.role }).from(users).where(inArray(users.openId, userIds)) : [];
    const storeRows = storeIds.length ? await reader.select({ id: stores.id, name: stores.name }).from(stores).where(inArray(stores.id, storeIds)) : [];
    const userMap = new Map(userRows.map(row => [row.openId, row])); const storeMap = new Map(storeRows.map(row => [row.id, row.name]));
    return { logs: selected.map(log => { const user = log.userId ? userMap.get(log.userId) : undefined;
      return { ...log, userName: user ? user.displayName || user.username || user.name || null : null,
        userRole: user?.role ?? null, storeName: log.storeId ? storeMap.get(log.storeId) ?? null : null, device: parseUserAgent(log.userAgent) }; }),
      total, page, limit, actions: [...actions].sort(), summary,
      filterScope: { category, startDate: period.startDate, endDate: period.endDate },
      stateScope: "consistent database snapshot; current request-filter rules" };
  }, { isolationLevel: "repeatable read" });
}
export const auditB4Procedures = { getAuditLog: superAdminProcedure.input(auditB4Input).query(({ input }) => readAuditB4(input)) };
