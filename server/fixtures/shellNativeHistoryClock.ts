import { setTimeout as nativeTimeout } from "node:timers";

/** JSDOM traverses history in two nested timer tasks. Let those real tasks run
 * without advancing the fake Date/performance clock used by motion budgets.
 * This delegates to native history; it never replaces an entry or dispatches
 * a synthetic popstate. Other timers retain the suite's normal fake clock.
 */
export function nativeHistoryTask(action: () => void) {
  // `window` also has Node globals in this test project. The Window interface
  // selects the actual DOM timer API, not Node's promisifiable overload.
  const browser: Window = window;
  const schedule: Window["setTimeout"] = (callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (typeof callback !== "function") throw new Error("History task must be a function");
    return nativeTimeout(() => {
      const saved = browser.setTimeout;
      browser.setTimeout = schedule;
      try { callback(...args); } finally { browser.setTimeout = saved; }
    }, delay) as unknown as number;
  };
  const saved = browser.setTimeout;
  browser.setTimeout = schedule;
  try { action(); } finally { browser.setTimeout = saved; }
}
