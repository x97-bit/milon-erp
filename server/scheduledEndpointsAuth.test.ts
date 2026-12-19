import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const serverDir = path.resolve(import.meta.dirname);

describe("scheduled endpoint security contract", () => {
  it("protects every registered scheduled HTTP route with signed task authentication", () => {
    const source = fs.readFileSync(path.join(serverDir, "index.ts"), "utf8");

    expect(source).toContain('app.post("/api/scheduled/backup", scheduledJson, scheduledTaskAuth, backupHandler)');
    expect(source).toContain('app.post("/api/scheduled/backup-restore-drill", scheduledJson, scheduledTaskAuth, restoreDrillHandler)');
    expect(source).toContain('app.post("/api/scheduled/warranty-check", scheduledJson, scheduledTaskAuth, warrantyCheckHandler)');
    expect(source).toContain('app.post("/api/scheduled/subscription-check", scheduledJson, scheduledTaskAuth, subscriptionCheckHandler)');
    expect(source).toContain('app.post("/api/scheduled/notification-check", scheduledJson, scheduledTaskAuth, notificationCheckHandler)');
  });

  it("does not return raw runtime errors from periodic handlers", () => {
    const handlers = ["scheduledBackup.ts", "scheduledWarrantyCheck.ts", "scheduledSubscriptionCheck.ts", "scheduledNotificationCheck.ts"];
    for (const handler of handlers) {
      const source = fs.readFileSync(path.join(serverDir, handler), "utf8");
      expect(source).not.toMatch(/res\.status\(500\)\.json\(\{[^}]*error:\s*error\?\.message/s);
    }
  });
});
