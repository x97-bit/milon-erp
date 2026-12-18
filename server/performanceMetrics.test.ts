import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

function response(statusCode = 200) {
  const emitter = new EventEmitter() as EventEmitter & { statusCode: number };
  emitter.statusCode = statusCode;
  return emitter;
}

describe("bounded performance metrics", () => {
  beforeEach(() => vi.resetModules());

  it("ignores arbitrary static paths and collapses dynamic warranty identifiers", async () => {
    const { performanceMiddleware, getMetrics, normalizeMetricEndpoint } = await import("./middleware/performance");

    for (let index = 0; index < 1_000; index += 1) {
      const res = response();
      performanceMiddleware({ method: "GET", path: `/random-${index}.js` } as any, res as any, () => undefined);
      res.emit("finish");
    }
    expect(Object.keys(getMetrics())).toHaveLength(0);

    for (let index = 0; index < 1_000; index += 1) {
      const res = response();
      performanceMiddleware({ method: "GET", path: `/api/public/warranty/verify/WR-2026-${String(index).padStart(4, "0")}` } as any, res as any, () => undefined);
      res.emit("finish");
    }

    const metrics = getMetrics() as Record<string, { requestCount: number }>;
    expect(Object.keys(metrics)).toEqual(["GET /api/public/warranty/verify/:id"]);
    expect(metrics["GET /api/public/warranty/verify/:id"].requestCount).toBe(100);
    expect(normalizeMetricEndpoint({ method: "GET", path: "/healthz" } as any)).toBe("GET /healthz");
  });
});
