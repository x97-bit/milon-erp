/** Composition root: collectors know nothing about the optional bubble UI. */
import { startWebVitals as startCollector, type StartWebVitalsOptions } from "./vitals";
import { mountBubbleIfEnabled } from "./bubble";
import { isBoosthisDisabled } from "./runtimeFlags";

/** Guest instrumentation must never interrupt host business operations. */
export function composeWebRuntime(options: StartWebVitalsOptions, adapters: {
  collect: (options: StartWebVitalsOptions) => void;
  mount: (visible?: boolean) => void;
}): void {
  try { adapters.collect(options); } catch { /* optional measurement only */ }
  try { adapters.mount(options.bubble); } catch { /* optional presentation only */ }
}
export function startWebVitals(options: StartWebVitalsOptions = {}): void {
  try {
    if (typeof window === "undefined" || isBoosthisDisabled()) return;
    composeWebRuntime(options, { collect: startCollector, mount: mountBubbleIfEnabled });
  } catch { /* instrumentation never fails an ERP action */ }
}
