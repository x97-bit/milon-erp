import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
const external = vi.hoisted(() => ({ queue: vi.fn(), worker: vi.fn(), events: vi.fn() }));
vi.mock("bullmq", () => ({ Queue: external.queue, Worker: external.worker, QueueEvents: external.events }));
const legacy = await import("./infrastructure/bullmq");
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("XM-02-02 unsupported tasks cannot claim fictional success", () => {
  it("module import opens no Redis queues, workers or events", () => {
    expect(external.queue).not.toHaveBeenCalled();
    expect(external.worker).not.toHaveBeenCalled();
    expect(external.events).not.toHaveBeenCalled();
  });
  it("rejects every direct queue handle with an explicit unsupported error", async () => {
    for (const queue of [legacy.backupQueue, legacy.reportQueue, legacy.notificationQueue, legacy.cleanupQueue, legacy.subscriptionQueue]) {
      await expect(queue.add("synthetic", {})).rejects.toMatchObject({ code: "BACKGROUND_TASK_UNSUPPORTED", task: queue.name });
    }
  });
  it("rejects all entry points without starting work or returning job IDs", async () => {
    expect(() => legacy.startWorkers()).toThrow(legacy.UnsupportedBackgroundTaskError);
    await expect(legacy.scheduleRecurringJobs()).rejects.toMatchObject({ code: "BACKGROUND_TASK_UNSUPPORTED" });
    await expect(legacy.queueBackup("s1", "u1")).rejects.toMatchObject({ code: "BACKGROUND_TASK_UNSUPPORTED", task: "backup" });
    await expect(legacy.queueReport({ storeId: "s1", reportType: "daily", dateFrom: "2026-12-24", dateTo: "2026-12-24", requestedBy: "u1" })).rejects.toMatchObject({ code: "BACKGROUND_TASK_UNSUPPORTED", task: "report" });
    await expect(legacy.queueNotification({ storeId: "s1", type: "low_stock", recipients: ["u1"], data: {} })).rejects.toMatchObject({ code: "BACKGROUND_TASK_UNSUPPORTED", task: "notification" });
    expect(external.queue).not.toHaveBeenCalled(); expect(external.worker).not.toHaveBeenCalled();
  });
  it("points only at real authenticated HTTP routes and preserves Manus Heartbeat", () => {
    expect(legacy.SUPPORTED_BACKGROUND_EXECUTION).toMatchObject({ scheduler: "Manus Heartbeat", transport: "authenticated HTTP" });
    const index = read("server/index.ts");
    for (const route of legacy.SUPPORTED_BACKGROUND_EXECUTION.routes) {
      const registration = index.split("\n").find(line => line.includes(`app.post("${route}"`));
      expect(registration, route).toContain("scheduledTaskAuth");
    }
    expect(read("server/scheduledNotificationCheck.ts")).toContain("Manus Heartbeat");
    const build = read("scripts/build-server.mjs");
    expect(build).toContain('"server/index.ts"'); expect(build).toContain('"dist/face-worker.js"');
    expect(build).not.toContain('"dist/worker.js"');
    const pm2 = require(path.join(root, "server/infrastructure/ecosystem.config.cjs"));
    expect(pm2.apps).toHaveLength(1); expect(pm2.apps[0].script).toBe("./dist/index.js");
  });
  it("no live server or scripts import the unsupported proposal", () => {
    const files = (folder: string): string[] => readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(entry => {
      const relative = `${folder}/${entry.name}`;
      return entry.isDirectory() ? files(relative) : /\.(?:ts|mjs|cjs)$/.test(entry.name) ? [relative] : [];
    });
    const consumers = [...files("server"), ...files("scripts")].filter(file => !file.endsWith("/bullmq.ts") && !file.endsWith(".test.ts") && /(?:from\s*["'][^"']*bullmq["']|(?:require|import)\(["'][^"']*bullmq["']\))/.test(read(file)));
    expect(consumers).toEqual([]);
  });
});
