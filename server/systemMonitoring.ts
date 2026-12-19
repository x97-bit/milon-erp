import type { Request, RequestHandler } from "express";
import { MONITOR_ENDPOINT_SAMPLE_LIMIT, MONITOR_ENDPOINT_SERIES_LIMIT, MONITOR_ENDPOINT_INACTIVITY_TTL_MS } from "../shared/systemMonitoring";

export interface SystemMonitoringSources {
  cache: () => unknown;
  system: () => unknown;
  endpoints: () => Record<string, unknown>;
  memory: () => unknown;
  uptime: () => number;
  now?: () => number;
}

/** Process-local snapshot only. Authentication stays at the existing live-admin gate. */
export function buildSystemMonitoringReading(sources: SystemMonitoringSources) {
  return {
    cache: sources.cache(), system: sources.system(), endpoints: sources.endpoints(),
    memory: sources.memory(), uptime: sources.uptime(),
    reading: {
      collectedAt: (sources.now ?? Date.now)(),
      endpointSample: {
        kind: "last-completed-requests" as const,
        maxPerEndpoint: MONITOR_ENDPOINT_SAMPLE_LIMIT,
        maxEndpointSeries: MONITOR_ENDPOINT_SERIES_LIMIT,
        inactiveSeriesTtlMs: MONITOR_ENDPOINT_INACTIVITY_TTL_MS,
        periodCountsAvailable: false as const,
      },
    },
  };
}

export function createSystemMonitoringHandler(dependencies: {
  authorize: (req: Request) => Promise<unknown | null>;
  sources: SystemMonitoringSources;
}): RequestHandler {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!await dependencies.authorize(req)) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.json(buildSystemMonitoringReading(dependencies.sources));
    } catch {
      // Never expose SQL/configuration details or turn a failed read into zero values.
      res.status(503).json({ error: "Monitoring reading unavailable" });
    }
  };
}
