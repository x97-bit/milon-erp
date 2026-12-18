import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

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

    expect(source).toContain("const restoreDrill = assessRestoreDrillHealth");
    expect(source).toContain('latest?.status === "succeeded" && latest.integrityCheckedAt && restoreDrill.ok');
    expect(source).toContain('health: ok ? "healthy" : "degraded"');
    expect(source).toContain("restoreDrill,");
  });

  it("does not report a skipped or unconfigured scheduled restore drill as ok", () => {
    const source = read("server/scheduledBackup.ts");

    expect(source).toContain('res.status(503).json({\n        ok: false,\n        code: "RESTORE_DRILL_PENDING"');
    expect(source).toContain('res.status(503).json({\n        ok: false,\n        code: "RESTORE_DRILL_NOT_CONFIGURED"');
    expect(source).toContain('if (result.status !== "passed")');
  });
});
