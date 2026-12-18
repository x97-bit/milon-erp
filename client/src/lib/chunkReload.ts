/**
 * Recovery for a tab that stayed open across a new release: its page still
 * points at the previous build's hashed chunks, which are gone, so opening a
 * page fails with "Failed to fetch dynamically imported module". Reloading once
 * picks up the new build. A timestamp in sessionStorage stops reload loops when
 * the failure is real (offline, blocked), in which case the error UI shows.
 */
const RELOAD_KEY = "milon:chunk-reload-at";
const RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /ChunkLoadError/i,
];

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

/** Reloads once per cooldown window. Returns true when a reload was started. */
export function reloadOnceForStaleChunks(now = Date.now()): boolean {
  if (typeof window === "undefined") return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Number.isFinite(last) && now - last < RELOAD_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/** Vite fires `vite:preloadError` when a chunk or its preloaded dependency fails. */
export function installStaleChunkRecovery(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadOnceForStaleChunks()) event.preventDefault();
  });
}
