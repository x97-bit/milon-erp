import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { auditLog, backupRuns } from "../drizzle/schema";

export const BACKUP_ATTEMPT_FAILED = "backup_attempt_failed";
export const BACKUP_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export const RESTORE_MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;
export const RECENT_BACKUP_LIMIT = 30;

// Never interpolate error.message, stack, SQL, URLs, identifiers or arbitrary codes.
export function redactedBackupFailure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ETIMEDOUT" || code === "ECONNREFUSED" || code === "ENOTFOUND") {
    return "Backup attempt failed (service unavailable)";
  }
  return "Backup attempt failed (validation, database or storage error)";
}

export function backupFailureAudit(input: { id: string; attemptedAt: Date; failedAt: Date; error: unknown }) {
  return {
    id: input.id, storeId: "system", userId: null, action: BACKUP_ATTEMPT_FAILED,
    resource: "backup_runs", resourceId: input.id,
    details: JSON.stringify({ summary: redactedBackupFailure(input.error), attemptedAt: input.attemptedAt.toISOString() }),
    createdAt: input.failedAt,
  };
}

export type BackupMonitoringRun = {
  id: string; status: string; encryption: string; tableCount: number; totalRows: number; sizeBytes: number;
  retentionUntil: Date | null; integrityCheckedAt: Date | null; restoreDrillStatus: string;
  restoreDrillAt: Date | null; restoreDrillSummary: string | null; expiresAt: Date | null; createdAt: Date;
  failureSummary?: string | null;
};
export type FailedAttemptRow = { id: string; createdAt: Date; details: string | null };

function failureRun(row: FailedAttemptRow): BackupMonitoringRun {
  // Old audit details are untrusted too. Only our exact fixed messages may leave the server.
  let summary = redactedBackupFailure(null);
  try {
    const candidate = JSON.parse(row.details ?? "{}").summary;
    if ([redactedBackupFailure(null), redactedBackupFailure({ code: "ETIMEDOUT" })].includes(candidate)) summary = candidate;
  } catch { /* malformed historic details remain explicitly redacted */ }
  return {
    id: row.id, status: "failed", encryption: "unknown", tableCount: 0, totalRows: 0, sizeBytes: 0,
    retentionUntil: null, integrityCheckedAt: null, restoreDrillStatus: "pending", restoreDrillAt: null,
    restoreDrillSummary: null, expiresAt: null, createdAt: row.createdAt, failureSummary: summary,
  };
}

function safeRun(row: BackupMonitoringRun): BackupMonitoringRun {
  return {
    ...row,
    failureSummary: row.status === "failed" ? redactedBackupFailure(null) : null,
    restoreDrillSummary: row.restoreDrillAt ? (row.restoreDrillStatus === "passed" ? "Restore drill passed (recorded)" :
      row.restoreDrillStatus === "failed" ? "Restore drill failed (validation or storage error)" :
      row.restoreDrillStatus === "not_configured" ? "No isolated restore database configured" : "Restore drill result unknown") : null,
  };
}

export function assessBackupTimestamp(value: Date | null | undefined, maxAgeMs: number, now: Date) {
  if (!value) return { status: "missing" as const, ok: false, ageMs: null };
  const time = new Date(value).getTime();
  if (!Number.isFinite(time) || time > now.getTime()) return { status: "unknown" as const, ok: false, ageMs: null };
  const ageMs = now.getTime() - time;
  return { status: ageMs > maxAgeMs ? "stale" as const : "current" as const, ok: ageMs <= maxAgeMs, ageMs };
}

export function buildBackupMonitoring(input: {
  runs: BackupMonitoringRun[]; failures: FailedAttemptRow[];
  lastSuccess: BackupMonitoringRun | null; lastRestoreDrill: BackupMonitoringRun | null; now: Date;
}) {
  const validPast = (row: BackupMonitoringRun) => Number.isFinite(new Date(row.createdAt).getTime()) && new Date(row.createdAt) <= input.now;
  const runs = [...input.runs.filter(validPast).map(safeRun), ...input.failures.map(failureRun).filter(validPast)]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id.localeCompare(a.id))
    .slice(0, RECENT_BACKUP_LIMIT);
  const lastAttempt = runs[0] ?? null;
  const lastSuccess = input.lastSuccess ? safeRun(input.lastSuccess) : null;
  const lastRestoreDrill = input.lastRestoreDrill ? safeRun(input.lastRestoreDrill) : null;
  const backup = assessBackupTimestamp(lastSuccess?.createdAt, BACKUP_MAX_AGE_MS, input.now);
  const restoreAge = assessBackupTimestamp(lastRestoreDrill?.restoreDrillAt, RESTORE_MAX_AGE_MS, input.now);
  const recordedStatus = lastRestoreDrill?.restoreDrillStatus;
  const restoreStatus = !lastRestoreDrill ? "pending" : recordedStatus === "passed" ?
    (restoreAge.status === "current" ? "passed" : restoreAge.status === "stale" ? "stale" : "unknown") :
    ["failed", "pending", "not_configured"].includes(recordedStatus ?? "") ? recordedStatus! : "unknown";
  const retained = Boolean(lastSuccess?.status === "succeeded" && lastSuccess.retentionUntil && new Date(lastSuccess.retentionUntil) > input.now);
  const ok = Boolean(lastAttempt?.status === "succeeded" && backup.ok && retained && lastSuccess?.integrityCheckedAt &&
    new Date(lastSuccess.integrityCheckedAt) <= input.now && restoreStatus === "passed");
  return {
    policy: { retentionDays: 30, successfulBackupsAreSilent: true, fullRestoreRequiresIsolatedDatabase: true,
      restoreDrillMaxAgeDays: 8, backupMaxAgeHours: 48, recentLimit: RECENT_BACKUP_LIMIT },
    observedAt: input.now, health: ok ? "healthy" as const : "degraded" as const, ok,
    backup: { ...backup, retained }, restoreDrill: { status: restoreStatus, ok: restoreStatus === "passed", ageMs: restoreAge.ageMs },
    lastAttempt, lastSuccess, lastRestoreDrill, latest: lastAttempt, runs,
  };
}

const projection = {
  id: backupRuns.id, status: backupRuns.status, encryption: backupRuns.encryption,
  tableCount: backupRuns.tableCount, totalRows: backupRuns.totalRows, sizeBytes: backupRuns.sizeBytes,
  retentionUntil: backupRuns.retentionUntil, integrityCheckedAt: backupRuns.integrityCheckedAt,
  restoreDrillStatus: backupRuns.restoreDrillStatus, restoreDrillAt: backupRuns.restoreDrillAt,
  restoreDrillSummary: backupRuns.restoreDrillSummary, expiresAt: backupRuns.expiresAt, createdAt: backupRuns.createdAt,
};

/** Read-only adapter: four bounded reads, independent of store count. No scheduler/storage imports. */
export async function readBackupMonitoring(database: Pick<typeof import("./db").db, "select">, now = new Date()) {
  const [runs, success, drills, failures] = await Promise.all([
    database.select(projection).from(backupRuns).where(lte(backupRuns.createdAt, now))
      .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id)).limit(RECENT_BACKUP_LIMIT),
    database.select(projection).from(backupRuns).where(and(inArray(backupRuns.status, ["succeeded", "expired"]), lte(backupRuns.createdAt, now)))
      .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id)).limit(1),
    database.select(projection).from(backupRuns).where(and(isNotNull(backupRuns.restoreDrillAt), lte(backupRuns.restoreDrillAt, now)))
      .orderBy(desc(backupRuns.restoreDrillAt), desc(backupRuns.id)).limit(1),
    database.select({ id: auditLog.id, createdAt: auditLog.createdAt, details: auditLog.details }).from(auditLog)
      .where(and(eq(auditLog.action, BACKUP_ATTEMPT_FAILED), eq(auditLog.resource, "backup_runs"), lte(auditLog.createdAt, now)))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(RECENT_BACKUP_LIMIT),
  ]);
  return buildBackupMonitoring({ runs, failures, lastSuccess: success[0] ?? null, lastRestoreDrill: drills[0] ?? null, now });
}
