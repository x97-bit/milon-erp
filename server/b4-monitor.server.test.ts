import { EventEmitter } from "node:events";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createSystemMonitoringHandler, buildSystemMonitoringReading } from "./systemMonitoring";

const sources = () => ({ cache: vi.fn(() => ({ hits: 1 })), system: vi.fn(() => ({ totalRequests: 321 })), endpoints: vi.fn(() => ({})), memory: vi.fn(() => ({})), uptime: vi.fn(() => 1), now: () => 2000 });
function response() {
  const res = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown, setHeader(key: string, value: string) { this.headers[key] = value; }, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = body; return this; } };
  return res;
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.restoreAllMocks());
describe("B4 monitor server snapshot", () => {
  it.each(["anonymous", "employee", "different store", "revoked admin", "unverified identity"])("denies %s before reading any metrics", async () => {
    const data = sources();
    const authorize = vi.fn(async () => null);
    const res = response();
    await createSystemMonitoringHandler({ authorize, sources: data })({} as any, res as any, () => {});
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
    for (const read of [data.cache, data.system, data.endpoints, data.memory, data.uptime]) expect(read).not.toHaveBeenCalled();
    expect(res.headers["Cache-Control"]).toBe("no-store");
  });
  it("reads once from authorized sources, returns precise scope and omits security/session data", async () => {
    const data = sources(); const res = response();
    await createSystemMonitoringHandler({ authorize: async () => ({ role: "admin" }), sources: data })({} as any, res as any, () => {});
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(buildSystemMonitoringReading(data));
    expect((res.body as any).reading.endpointSample).toEqual({ kind: "last-completed-requests", maxPerEndpoint: 100, maxEndpointSeries: 250, inactiveSeriesTtlMs: 3600000, periodCountsAvailable: false });
    expect(res.body).not.toHaveProperty("sessions"); expect(res.body).not.toHaveProperty("blockedIPs");
  });
  it.each(["authorization", "snapshot"])("returns a redacted failure on rejected %s instead of zeros", async stage => {
    const data = sources(); const res = response();
    if (stage === "snapshot") data.cache.mockImplementation(() => { throw new Error("synthetic private failure"); });
    await createSystemMonitoringHandler({ authorize: async () => { if (stage === "authorization") throw new Error("synthetic private failure"); return { role: "admin" }; }, sources: data })({} as any, res as any, () => {});
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: "Monitoring reading unavailable" });
    expect(res.body).not.toHaveProperty("system");
  });
  it("retains the last 100 of 150 requests and exposes actual start/end bounds, not total usage", async () => {
    const { performanceMiddleware, getMetrics } = await import("./middleware/performance");
    let now = 1000; vi.spyOn(Date, "now").mockImplementation(() => now);
    for (let index = 0; index < 150; index++) {
      const res = new EventEmitter() as EventEmitter & { statusCode: number }; res.statusCode = 200;
      now = 1000 + index * 10;
      performanceMiddleware({ method: "GET", path: "/api/synthetic" } as any, res as any, () => {});
      now += 2; res.emit("finish");
    }
    expect((getMetrics() as any)["GET /api/synthetic"]).toEqual({ requestCount: 100, sampleCount: 100, sampleStartedAt: 1500, sampleEndedAt: 2492, avgDuration: 2, maxDuration: 2, minDuration: 2 });
    now += 3600001;
    expect(getMetrics()).toEqual({});
  });
  it("reading at capacity retains all 250 series, includes last row, then evicts only on insertion", async () => {
    const { performanceMiddleware, getMetrics } = await import("./middleware/performance");
    let now = 1000; vi.spyOn(Date, "now").mockImplementation(() => now);
    const record = (index: number) => { now++; const res = new EventEmitter() as EventEmitter & { statusCode: number }; res.statusCode = 200; performanceMiddleware({ method: "GET", path: `/api/fixture/series-${String(index).padStart(3, "0")}` } as any, res as any, () => {}); res.emit("finish"); };
    for (let index = 0; index < 250; index++) record(index);
    expect(Object.keys(getMetrics())).toHaveLength(250);
    expect(Object.keys(getMetrics())).toHaveLength(250);
    expect(getMetrics()).toHaveProperty("GET /api/fixture/series-249");
    record(250);
    expect(Object.keys(getMetrics())).toHaveLength(250);
    expect(getMetrics()).not.toHaveProperty("GET /api/fixture/series-000");
    expect(getMetrics()).toHaveProperty("GET /api/fixture/series-250");
  });
  it("uses earliest retained start even when overlapping requests finish out of order", async () => {
    const { performanceMiddleware, getMetrics } = await import("./middleware/performance");
    let now = 1000; vi.spyOn(Date, "now").mockImplementation(() => now);
    const slow = new EventEmitter() as EventEmitter & { statusCode: number }; slow.statusCode = 200;
    const fast = new EventEmitter() as EventEmitter & { statusCode: number }; fast.statusCode = 200;
    const req = { method: "GET", path: "/api/overlap" } as any;
    performanceMiddleware(req, slow as any, () => {});
    now = 1100; performanceMiddleware(req, fast as any, () => {});
    now = 1150; fast.emit("finish");
    now = 1200; slow.emit("finish");
    expect((getMetrics() as any)["GET /api/overlap"]).toMatchObject({ sampleStartedAt: 1000, sampleEndedAt: 1200, sampleCount: 2 });
  });
});
