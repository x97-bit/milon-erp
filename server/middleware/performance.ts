import type { Request, Response, NextFunction } from "express";
import { getTrustedClientIp } from "../clientAddress";
import { MONITOR_ENDPOINT_SAMPLE_LIMIT, MONITOR_ENDPOINT_SERIES_LIMIT, MONITOR_ENDPOINT_INACTIVITY_TTL_MS } from "../../shared/systemMonitoring";

interface RequestMetrics {
  startTime: number;
  endTime?: number;
  duration?: number;
  statusCode?: number;
}

interface EndpointSeries {
  requests: RequestMetrics[];
  lastSeen: number;
}

const MAX_ENDPOINT_SERIES = MONITOR_ENDPOINT_SERIES_LIMIT;
const MAX_SAMPLES_PER_SERIES = MONITOR_ENDPOINT_SAMPLE_LIMIT;
const SERIES_TTL_MS = MONITOR_ENDPOINT_INACTIVITY_TTL_MS;
const metrics = new Map<string, EndpointSeries>();

export function normalizeMetricEndpoint(req: Pick<Request, "path" | "method">): string | null {
  if (!req.path.startsWith("/api/") && req.path !== "/healthz" && req.path !== "/readyz") return null;
  const normalizedPath = req.path
    .replace(/\/api\/public\/warranty\/verify\/[^/]+$/i, "/api/public/warranty/verify/:id")
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/:id")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:id")
    .replace(/\/\d+(?=\/|$)/g, "/:id");
  return `${req.method.toUpperCase()} ${normalizedPath}`;
}

function pruneSeries(now: number, reserveSlot = false) {
  for (const [key, series] of Array.from(metrics.entries())) {
    if (now - series.lastSeen > SERIES_TTL_MS) metrics.delete(key);
  }
  while (metrics.size > MAX_ENDPOINT_SERIES - (reserveSlot ? 1 : 0)) {
    let oldestKey: string | null = null;
    let oldestSeen = Number.POSITIVE_INFINITY;
    for (const [key, series] of Array.from(metrics.entries())) {
      if (series.lastSeen < oldestSeen) {
        oldestSeen = series.lastSeen;
        oldestKey = key;
      }
    }
    if (!oldestKey) break;
    metrics.delete(oldestKey);
  }
}

export function performanceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const endpoint = normalizeMetricEndpoint(req);
  if (!endpoint) {
    next();
    return;
  }

  const startTime = Date.now();
  res.on("finish", () => {
    const completedAt = Date.now();
    const duration = completedAt - startTime;
    let series = metrics.get(endpoint);
    if (!series) {
      pruneSeries(completedAt, true);
      series = { requests: [], lastSeen: completedAt };
      metrics.set(endpoint, series);
    }
    series.lastSeen = completedAt;
    series.requests.push({ startTime, endTime: completedAt, duration, statusCode: res.statusCode });
    if (series.requests.length > MAX_SAMPLES_PER_SERIES) series.requests.shift();
    if (duration > 1000) console.warn(`[SLOW REQUEST] ${endpoint} took ${duration}ms`);
  });
  next();
}

export function getMetrics(): Record<string, unknown> {
  pruneSeries(Date.now());
  const summary: Record<string, unknown> = {};
  for (const [endpoint, series] of Array.from(metrics.entries())) {
    if (series.requests.length === 0) continue;
    const durations = series.requests.map(request => request.duration || 0);
    summary[endpoint] = {
      requestCount: series.requests.length,
      sampleCount: series.requests.length,
      sampleStartedAt: Math.min(...series.requests.map(request => request.startTime)),
      sampleEndedAt: series.requests[series.requests.length - 1].endTime,
      avgDuration: Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length),
      maxDuration: Math.max(...durations),
      minDuration: Math.min(...durations),
    };
  }
  return summary;
}

export function rateLimitMiddleware(maxRequests = 1000, windowMs = 60_000) {
  const requestCounts = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = getTrustedClientIp(req);
    const now = Date.now();
    const validTimestamps = (requestCounts.get(clientIp) || []).filter(timestamp => now - timestamp < windowMs);
    if (validTimestamps.length >= maxRequests) {
      res.status(429).json({ error: "Too many requests", retryAfter: Math.ceil((validTimestamps[0] + windowMs - now) / 1000) });
      return;
    }
    validTimestamps.push(now);
    requestCounts.set(clientIp, validTimestamps);
    next();
  };
}

export function requestTimeoutMiddleware(timeoutMs = 30_000) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const timeout = setTimeout(() => {
      if (!res.headersSent) res.status(408).json({ error: "Request timeout" });
    }, timeoutMs);
    res.on("finish", () => clearTimeout(timeout));
    res.on("close", () => clearTimeout(timeout));
    next();
  };
}
