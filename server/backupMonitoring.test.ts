import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { buildBackupMonitoring, assessBackupTimestamp, backupFailureAudit, readBackupMonitoring, redactedBackupFailure, BACKUP_MAX_AGE_MS, RESTORE_MAX_AGE_MS, type BackupMonitoringRun } from "./backupMonitoring";

const now = new Date("2026-12-09T12:00:00Z");
const run = (id = "success", overrides: Partial<BackupMonitoringRun> = {}): BackupMonitoringRun => ({
  id, status: "succeeded", encryption: "aes-256-gcm", tableCount: 3, totalRows: 234, sizeBytes: 1024,
  retentionUntil: new Date("2027-01-01Z"), integrityCheckedAt: new Date("2026-12-09T10:00:00Z"),
  restoreDrillStatus: "passed", restoreDrillAt: new Date("2026-12-08T10:00:00Z"), restoreDrillSummary: "RAW-SECRET-SUMMARY",
  expiresAt: null, createdAt: new Date("2026-12-09T10:00:00Z"), ...overrides,
});
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NETWORK FORBIDDEN"); })); });

describe("B4 backup monitoring actual pure functions", () => {
  it("separates failed last attempt, previous success and independent drill without a healthy guarantee", () => {
    const success = run();
    const drill = run("older-drill", { createdAt: new Date("2026-12-01Z") });
    const result = buildBackupMonitoring({ runs: [success], failures: [{ id: "failure", createdAt: new Date("2026-12-09T11:00:00Z"), details: '{"summary":"Bearer SECRET-XYZ"}' }], lastSuccess: success, lastRestoreDrill: drill, now });
    expect(result.lastAttempt?.id).toBe("failure");
    expect(result.lastSuccess?.id).toBe("success");
    expect(result.lastRestoreDrill?.id).toBe("older-drill");
    expect(result.restoreDrill.status).toBe("passed");
    expect(result.ok).toBe(false);
    expect(result.health).toBe("degraded");
    expect(JSON.stringify(result)).not.toMatch(/SECRET|RAW-/);
  });
  it("keeps the newest 30 rows with a deterministic last row and excludes the future", () => {
    const rows = Array.from({ length: 42 }, (_, i) => run(`row-${i}`, { createdAt: new Date(now.getTime() - i * 60_000) }));
    const result = buildBackupMonitoring({ runs: [...rows, run("future", { createdAt: new Date(now.getTime() + 1) })], failures: [], lastSuccess: rows[0], lastRestoreDrill: null, now });
    expect(result.runs).toHaveLength(30);
    expect(result.runs[29].id).toBe("row-29");
    expect(result.lastAttempt?.id).toBe("row-0");
  });
  it.each([BACKUP_MAX_AGE_MS, RESTORE_MAX_AGE_MS])("computes server threshold %s inclusive, stale one millisecond later", max => {
    expect(assessBackupTimestamp(new Date(now.getTime() - max), max, now).status).toBe("current");
    expect(assessBackupTimestamp(new Date(now.getTime() - max - 1), max, now).status).toBe("stale");
    expect(assessBackupTimestamp(new Date(now.getTime() + 1), max, now).status).toBe("unknown");
    expect(assessBackupTimestamp(new Date("invalid"), max, now).status).toBe("unknown");
    expect(assessBackupTimestamp(null, max, now).status).toBe("missing");
  });
  it("never treats old success, expired retention or stale passed drill as current health", () => {
    for (const patch of [{ createdAt: new Date("2026-12-01Z") }, { retentionUntil: new Date("2026-12-09T12:00:00Z") }, { status: "expired" }, { restoreDrillAt: new Date("2026-11-01Z") }, { integrityCheckedAt: null }]) {
      const item = run("item", patch);
      expect(buildBackupMonitoring({ runs: [item], failures: [], lastSuccess: item, lastRestoreDrill: item, now }).ok).toBe(false);
    }
  });
  it("empty read has missing success and pending drill; malformed statuses are unknown", () => {
    const empty = buildBackupMonitoring({ runs: [], failures: [], lastSuccess: null, lastRestoreDrill: null, now });
    expect(empty.lastAttempt).toBeNull(); expect(empty.backup.status).toBe("missing"); expect(empty.restoreDrill.status).toBe("pending");
    const item = run("x", { restoreDrillStatus: "unexpected" });
    expect(buildBackupMonitoring({ runs: [item], failures: [], lastSuccess: item, lastRestoreDrill: item, now }).restoreDrill.status).toBe("unknown");
  });
  it.each([new Error("mysql://private:password@server/db token=SECRET"), { code: "PRIVATE_USER_TOKEN", stack: "SECRET" }, null, "phone 123 SECRET"])("redacts arbitrary errors in persistent audit records", error => {
    const audit = backupFailureAudit({ id: "attempt-id", attemptedAt: now, failedAt: now, error });
    expect(audit.action).toBe("backup_attempt_failed"); expect(audit.userId).toBeNull();
    expect(JSON.parse(audit.details)).toEqual({ summary: redactedBackupFailure(error), attemptedAt: now.toISOString() });
    expect(audit.details).not.toMatch(/SECRET|password|PRIVATE_USER_TOKEN/);
  });
});

function adapter(results: unknown[][], reject = false) {
  const calls: { table?: string; limit?: number; where?: unknown; ordered?: number }[] = [];
  const database = { select: vi.fn(() => {
    const index = calls.length; const call: typeof calls[number] = {}; calls.push(call);
    const chain: any = { from: (t: any) => { call.table = getTableName(t); return chain; },
      where: (w: unknown) => { call.where = w; return chain; }, orderBy: (...args: unknown[]) => { call.ordered = args.length; return chain; },
      limit: (n: number) => { call.limit = n; return chain; },
      then: (yes: any, no: any) => (reject ? Promise.reject(new Error("SYNTHETIC DATABASE FAILURE")) : Promise.resolve(results[index])).then(yes, no) };
    return chain;
  }) };
  return { database, calls };
}
describe("B4 read-only adapter", () => {
  it("reads success and drill beyond the recent page using four bounded queries, no writes/network", async () => {
    const success = run("success-beyond-30"); const drill = run("drill-beyond-30");
    const mock = adapter([Array.from({ length: 30 }, (_, i) => run(`failed-${i}`, { status: "failed" })), [success], [drill], []]);
    const result = await readBackupMonitoring(mock.database as any, now);
    expect(result.lastSuccess?.id).toBe("success-beyond-30"); expect(result.lastRestoreDrill?.id).toBe("drill-beyond-30");
    expect(mock.calls.map(c => c.limit)).toEqual([30, 1, 1, 30]);
    expect(mock.calls.map(c => c.table)).toEqual(["backup_runs", "backup_runs", "backup_runs", "audit_log"]);
    expect(mock.calls.every(c => c.where && c.ordered === 2)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("propagates a failed read instead of returning empty or healthy", async () => {
    const mock = adapter([[], [], [], []], true);
    await expect(readBackupMonitoring(mock.database as any, now)).rejects.toThrow("SYNTHETIC DATABASE FAILURE");
    expect(fetch).not.toHaveBeenCalled();
  });
});
