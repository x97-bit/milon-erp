import { z } from "zod";

const nonnegative = z.number().finite().nonnegative();
export const MONITOR_REQUEST_TIMEOUT_MS = 8_000;
export const MONITOR_ENDPOINT_SAMPLE_LIMIT = 100;
export const MONITOR_ENDPOINT_SERIES_LIMIT = 250;
export const MONITOR_ENDPOINT_INACTIVITY_TTL_MS = 3_600_000;

export const systemMonitoringSchema = z.object({
  cache: z.object({
    mode: z.string().optional(), localSize: nonnegative.optional(), maxLocalSize: nonnegative.optional(),
    hits: nonnegative, misses: nonnegative, sets: nonnegative, invalidations: nonnegative, evictions: nonnegative,
    redisHits: nonnegative.optional(), redisMisses: nonnegative.optional(), redisErrors: nonnegative.optional(),
    hitRate: nonnegative.max(100), totalRequests: nonnegative, uptimeMs: nonnegative, uptimeHours: nonnegative,
  }),
  system: z.object({
    totalRequests: nonnegative, totalErrors: nonnegative, errorRate: nonnegative.max(100),
    avgRequestsPerMinute: nonnegative, currentMinuteRequests: nonnegative,
    uptimeMs: nonnegative, uptimeHours: nonnegative, startTime: nonnegative,
  }),
  endpoints: z.record(z.string(), z.object({
    // Compatibility alias only; never an all-time or per-period endpoint count.
    requestCount: nonnegative.int().max(MONITOR_ENDPOINT_SAMPLE_LIMIT),
    sampleCount: nonnegative.int().max(MONITOR_ENDPOINT_SAMPLE_LIMIT),
    sampleStartedAt: nonnegative, sampleEndedAt: nonnegative,
    avgDuration: nonnegative, maxDuration: nonnegative, minDuration: nonnegative,
  }).refine(row => row.sampleCount === row.requestCount && row.sampleStartedAt <= row.sampleEndedAt, "Invalid endpoint sample")),
  memory: z.object({ rss: nonnegative, heapTotal: nonnegative, heapUsed: nonnegative, external: nonnegative, arrayBuffers: nonnegative }),
  uptime: nonnegative,
  reading: z.object({
    collectedAt: nonnegative,
    endpointSample: z.object({
      kind: z.literal("last-completed-requests"), maxPerEndpoint: z.literal(MONITOR_ENDPOINT_SAMPLE_LIMIT),
      maxEndpointSeries: z.literal(MONITOR_ENDPOINT_SERIES_LIMIT),
      inactiveSeriesTtlMs: z.literal(MONITOR_ENDPOINT_INACTIVITY_TTL_MS),
      periodCountsAvailable: z.literal(false),
    }),
  }),
});
export type SystemMonitoringReading = z.infer<typeof systemMonitoringSchema>;
