import { MONITOR_REQUEST_TIMEOUT_MS, systemMonitoringSchema, type SystemMonitoringReading } from "@shared/systemMonitoring";

export class MonitoringRequestError extends Error {
  constructor(public readonly kind: "timeout" | "invalid" | "http", public readonly status?: number) {
    super(`Monitoring ${kind}`);
  }
}

/** Race the whole read, including JSON decoding; mocks/transports ignoring abort cannot pin Retry. */
export async function requestMonitoringReading(controller: AbortController): Promise<SystemMonitoringReading> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let removeAbort: (() => void) | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      controller.signal.addEventListener("abort", onAbort, { once: true });
      removeAbort = () => controller.signal.removeEventListener("abort", onAbort);
      timer = setTimeout(() => {
        // Settle with timeout before abort rejection; last good reading remains usable.
        reject(new MonitoringRequestError("timeout"));
        controller.abort();
      }, MONITOR_REQUEST_TIMEOUT_MS);
      if (controller.signal.aborted) onAbort();
    });
    const read = (async () => {
      const response = await fetch("/api/system/metrics", { credentials: "include", cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new MonitoringRequestError("http", response.status);
      const result = systemMonitoringSchema.safeParse(await response.json());
      if (!result.success) throw new MonitoringRequestError("invalid");
      return result.data;
    })();
    return await Promise.race([read, deadline]);
  } finally {
    clearTimeout(timer);
    removeAbort?.();
  }
}

/** Deterministic name order: no usage ranking can be inferred from capped samples. */
export function monitoringEndpointRows(metrics: SystemMonitoringReading | null) {
  return metrics ? Object.entries(metrics.endpoints).sort(([left], [right]) => left.localeCompare(right, "en")) : [];
}
