import { EventEmitter } from "node:events";
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";

// Run serially; process-only synthetic fixture. No auth/DB/network imports.
describe.runIf(process.env.RUN_MONITOR_LAB_BENCHMARK === "1")("B4 monitor measured same-fixture comparison", () => {
  it("records 100 serial response-construction samples and actual UTF-8 payload sizes", async () => {
    vi.resetModules();
    const { performanceMiddleware, getMetrics } = await import("./middleware/performance");
    const baseline = await import("../../../source/server/middleware/performance");
    vi.spyOn(Date, "now").mockReturnValue(1796850000000);
    for (let endpoint = 0; endpoint < 100; endpoint++) {
      for (let request = 0; request < 150; request++) {
        for (const record of [baseline.performanceMiddleware, performanceMiddleware]) {
          const response = new EventEmitter() as EventEmitter & { statusCode: number };
          response.statusCode = 200;
          record({ method: "GET", path: `/api/synthetic/endpoint-${String(endpoint).padStart(3, "0")}` } as any, response as any, () => {});
          response.emit("finish");
        }
      }
    }
    const fixed = {
      cache: { mode: "local-only", hits: 70, misses: 30, sets: 15, invalidations: 2, evictions: 0, hitRate: 70, totalRequests: 100, uptimeMs: 3600000, uptimeHours: 1 },
      system: { totalRequests: 15000, totalErrors: 0, errorRate: 0, avgRequestsPerMinute: 250, currentMinuteRequests: 15000, uptimeMs: 3600000, uptimeHours: 1, startTime: 0 },
      memory: { rss: 10485760, heapTotal: 5242880, heapUsed: 2097152, external: 1000, arrayBuffers: 500 }, uptime: 3600,
      security: { requests: 15000 }, blockedIPs: [], ids: { events: 0 }, sessions: { active: 0 },
    };
    const results: Record<string, unknown> = { fixture: "100 synthetic endpoint series x 150 completed requests; last 100 retained", scope: "same Node process; snapshot + JSON serialization only, no SQL, identity lookup, HTTP transfer or DOM paint", samples: 100, measuredSqlCallsInSnapshot: 0 };
    for (const phase of ["before", "after"] as const) {
      let build: () => unknown;
      if (phase === "before") build = () => ({ ...fixed, endpoints: baseline.getMetrics() });
      else {
        const { buildSystemMonitoringReading } = await import("./systemMonitoring");
        build = () => buildSystemMonitoringReading({ cache: () => fixed.cache, system: () => fixed.system, endpoints: getMetrics, memory: () => fixed.memory, uptime: () => fixed.uptime });
      }
      const times: number[] = [];
      const bytes: number[] = [];
      for (let index = 0; index < 100; index++) {
        const started = performance.now();
        const json = JSON.stringify(build());
        times.push(performance.now() - started);
        bytes.push(Buffer.byteLength(json, "utf8"));
      }
      const sorted = [...times].sort((a, b) => a - b);
      results[phase] = { serialSamplesMs: times, firstUsefulSnapshotMs: times[0], p95SnapshotAndSerializationMs: sorted[Math.ceil(times.length * 0.95) - 1], payloadBytes: bytes[0], minPayloadBytes: Math.min(...bytes), maxPayloadBytes: Math.max(...bytes) };
    }
    expect(Object.keys(getMetrics())).toHaveLength(100);
    writeFileSync(new URL("../../evidence/monitor/performance.json", import.meta.url), JSON.stringify(results, null, 2) + "\n");
    console.log(JSON.stringify(results));
    vi.restoreAllMocks();
  });
});
