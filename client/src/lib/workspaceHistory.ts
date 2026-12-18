import { useLocationProperty } from "wouter/use-browser-location";

const STATE_KEY = "xmWorkspaceHistory";
export const workspaceHref = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
export const useWorkspaceHref = () => useLocationProperty(workspaceHref, () => "/dashboard");

type Entry = { scope: string; index: number };
function metadata(state: unknown): Entry | null {
  const entry = state && typeof state === "object" ? (state as Record<string, unknown>)[STATE_KEY] : null;
  if (!entry || typeof entry !== "object") return null;
  const { scope, index } = entry as Entry;
  return typeof scope === "string" && Number.isInteger(index) && index >= 0 ? { scope, index } : null;
}

/** Track only entries witnessed by this mounted authenticated workspace.
 * Never infer a safe Back from history.length or a stale sessionStorage list.
 * URL strings are ephemeral; state contains only an opaque scope and index.
 */
export function trackWorkspaceHistory(browser: Window = window) {
  let scope = `${Date.now()}-${Math.random()}`;
  let index = 0;
  let stamping = false;
  let observedLength = browser.history.length;
  const entries = new Map<number, string>();
  const href = () => `${browser.location.pathname}${browser.location.search}${browser.location.hash}`;
  const stamp = () => {
    stamping = true;
    try {
      const state = browser.history.state;
      browser.history.replaceState({ ...(state && typeof state === "object" ? state : {}), [STATE_KEY]: { scope, index } }, "", href());
    } finally { stamping = false; }
  };
  const reset = () => {
    scope = `${Date.now()}-${Math.random()}`;
    index = 0;
    entries.clear();
    entries.set(index, href());
    stamp();
    observedLength = browser.history.length;
  };
  entries.set(index, href());
  stamp();
  const onPush = () => {
    if (stamping) return;
    for (const key of entries.keys()) if (key > index) entries.delete(key);
    entries.set(++index, href());
    stamp();
    observedLength = browser.history.length;
  };
  const onReplace = (event: Event) => {
    if (stamping) return;
    // Wouter emits nested replaceState when the parent's capture listener tags
    // an incoming push. A state-only write must not replace our previous URL.
    const args = (event as Event & { arguments?: IArguments }).arguments;
    if (args && (args.length < 3 || args[2] == null)) return;
    entries.set(index, href());
    stamp();
  };
  const onPop = () => {
    const entry = metadata(browser.history.state);
    const previous = entries.get(index);
    if (!entry && previous && previous.split("#")[0] === href().split("#")[0] && browser.history.length > observedLength) { onPush(); return; }
    if (!entry || entry.scope !== scope || !entries.has(entry.index)) { reset(); return; }
    if (entry.index === index && entries.get(index) !== href()) { onPush(); return; }
    index = entry.index;
    entries.set(index, href());
    observedLength = browser.history.length;
  };
  // A native hash anchor creates an entry without pushState. Its copied state
  // is recognized in onPop, or hashchange records it when popstate is absent.
  const onHash = () => {
    if (entries.get(index) === href()) return;
    onPush();
  };
  browser.addEventListener("pushState", onPush);
  browser.addEventListener("replaceState", onReplace);
  browser.addEventListener("popstate", onPop);
  browser.addEventListener("hashchange", onHash);
  return {
    previousHref: () => {
      const entry = metadata(browser.history.state);
      return entry?.scope === scope && entry.index === index ? entries.get(index - 1) ?? null : null;
    },
    dispose: () => {
      browser.removeEventListener("pushState", onPush);
      browser.removeEventListener("replaceState", onReplace);
      browser.removeEventListener("popstate", onPop);
      browser.removeEventListener("hashchange", onHash);
      entries.clear();
    },
  };
}
