import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { buildBackupMonitoring, BACKUP_MAX_AGE_MS, RESTORE_MAX_AGE_MS, type BackupMonitoringRun } from "./backupMonitoring";

vi.mock("./db", () => ({
  db: {},
  pool: {},
}));

import { assessRestoreDrillHealth, RESTORE_DRILL_MAX_AGE_MS } from "./scheduledBackup";

const root = path.resolve(import.meta.dirname, "..");
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8");

describe("operations health contracts", () => {
  const now = new Date("2026-09-18T12:00:00.000Z");

  it("starts only the real production artifact without an unsupported PM2 ready handshake", () => {
    const configPath = path.join(root, "server/infrastructure/ecosystem.config.cjs");
    const config = require(configPath) as { apps: Array<Record<string, unknown>> };

    expect(config.apps).toHaveLength(1);
    expect(config.apps[0]).toMatchObject({ name: "x-states", script: "./dist/index.js" });
    expect(config.apps[0]).not.toHaveProperty("wait_ready");
    expect(config.apps[0]).not.toHaveProperty("listen_timeout");
    expect(read("server/infrastructure/ecosystem.config.cjs")).not.toContain("dist/worker.js");
  });

  it.each([
    ["not_configured", null],
    ["pending", null],
    ["failed", new Date(now.getTime() - 1_000)],
  ] as const)("marks a %s restore drill degraded", (status, restoreDrillAt) => {
    expect(assessRestoreDrillHealth({ status, restoreDrillAt, now })).toEqual({ status, ok: false });
  });

  it("treats absent restore-drill metadata as pending and degraded", () => {
    expect(assessRestoreDrillHealth({ status: undefined, restoreDrillAt: null, now }))
      .toEqual({ status: "pending", ok: false });
  });

  it("marks a missing, future, malformed, or expired passed drill as stale", () => {
    for (const restoreDrillAt of [
      null,
      new Date(now.getTime() + 1),
      "not-a-date",
      new Date(now.getTime() - RESTORE_DRILL_MAX_AGE_MS - 1),
    ]) {
      expect(assessRestoreDrillHealth({ status: "passed", restoreDrillAt, now })).toEqual({ status: "stale", ok: false });
    }
  });

  it("treats only a recent passed isolated restore drill as healthy", () => {
    expect(assessRestoreDrillHealth({
      status: "passed",
      restoreDrillAt: new Date(now.getTime() - RESTORE_DRILL_MAX_AGE_MS),
      now,
    })).toEqual({ status: "passed", ok: true });
  });

  it("keeps the monitoring endpoint degraded until backup integrity and a recent restore pass both succeed", () => {
    const source = read("server/superAdminRouter.ts");

    // Monitoring moved out of the large router. Keep the authorization and actual
    // adapter wiring protected, then execute the health decision rather than pin its spelling.
    expect(containsCode(source, 'import { backupMonitoringProcedures } from "./backupMonitoringRouter"')).toBe(true);
    expect(containsCode(source, "...backupMonitoringProcedures")).toBe(true);
    expect(containsCode(read("server/backupMonitoringRouter.ts"),
      "backupMonitoring: superAdminProcedure.query(() => readBackupMonitoring(db))")).toBe(true);
    expect(containsCode(read("server/backupMonitoring.ts"),
      "return buildBackupMonitoring({ runs, failures, lastSuccess: success[0] ?? null, lastRestoreDrill: drills[0] ?? null, now })")).toBe(true);

    const successfulRun: BackupMonitoringRun = {
      id: "synthetic-backup", status: "succeeded", encryption: "aes-256-gcm",
      tableCount: 2, totalRows: 10, sizeBytes: 128,
      createdAt: new Date(now.getTime() - 60_000),
      retentionUntil: new Date(now.getTime() + 60_000),
      integrityCheckedAt: new Date(now.getTime() - 30_000),
      restoreDrillStatus: "passed", restoreDrillAt: new Date(now.getTime() - 1_000),
      restoreDrillSummary: null, expiresAt: null,
    };
    const monitor = (patch: Partial<BackupMonitoringRun> = {}) => {
      const run = { ...successfulRun, ...patch };
      return buildBackupMonitoring({ runs: [run], failures: [], lastSuccess: run, lastRestoreDrill: run, now });
    };
    expect(monitor()).toMatchObject({
      ok: true, health: "healthy", backup: { ok: true, retained: true },
      restoreDrill: { status: "passed", ok: true },
    });
    for (const patch of [
      { status: "failed" },
      { integrityCheckedAt: null },
      { integrityCheckedAt: new Date(now.getTime() + 1) },
      { integrityCheckedAt: new Date("invalid") },
      { retentionUntil: null },
      { retentionUntil: now },
      { createdAt: new Date(now.getTime() - BACKUP_MAX_AGE_MS - 1) },
      { createdAt: new Date(now.getTime() + 1) },
      ...["pending", "failed", "not_configured", "unexpected"].map(restoreDrillStatus => ({ restoreDrillStatus })),
      { restoreDrillAt: null },
      { restoreDrillAt: new Date("invalid") },
      { restoreDrillAt: new Date(now.getTime() + 1) },
      { restoreDrillAt: new Date(now.getTime() - RESTORE_MAX_AGE_MS - 1) },
    ] satisfies Partial<BackupMonitoringRun>[]) {
      expect(monitor(patch), `unsafe monitoring input ${JSON.stringify(patch)}`)
        .toMatchObject({ ok: false, health: "degraded" });
    }
    // A previous success and passed drill must not conceal a newer failed attempt.
    expect(buildBackupMonitoring({
      runs: [successfulRun],
      failures: [{ id: "synthetic-failure", createdAt: now, details: null }],
      lastSuccess: successfulRun, lastRestoreDrill: successfulRun, now,
    })).toMatchObject({ ok: false, health: "degraded", lastAttempt: { status: "failed" }, restoreDrill: { ok: true } });
    for (const missing of [{ lastSuccess: null }, { lastRestoreDrill: null }]) {
      expect(buildBackupMonitoring({
        runs: [successfulRun], failures: [], lastSuccess: successfulRun, lastRestoreDrill: successfulRun, now, ...missing,
      })).toMatchObject({ ok: false, health: "degraded" });
    }
  });

  it("does not report a skipped or unconfigured scheduled restore drill as ok", () => {
    const source = read("server/scheduledBackup.ts");

    expect(source).toContain('res.status(503).json({\n        ok: false,\n        code: "RESTORE_DRILL_PENDING"');
    expect(source).toContain('res.status(503).json({\n        ok: false,\n        code: "RESTORE_DRILL_NOT_CONFIGURED"');
    expect(source).toContain('if (result.status !== "passed")');
  });
});
