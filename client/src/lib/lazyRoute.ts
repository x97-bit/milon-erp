/**
 * Code-split route components that can be warmed before the user clicks.
 *
 * `lazyRoute(loader, paths)` behaves like React.lazy, and also registers the
 * loader under the route paths it serves. `prefetchRoute(path)` downloads that
 * page's chunk (and, with modulepreload, its dependencies in parallel) ahead of
 * navigation — on launcher hover/focus/touch, or when the browser is idle.
 *
 * Once a chunk has loaded, the lazy factory hands React an already-resolved
 * thenable, so React renders the page in the same pass instead of suspending and
 * flashing a loader for a frame. A failed download is not cached: the next
 * attempt (or the real navigation, which the ErrorBoundary covers) retries.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from "react";

type RouteModule<T> = { default: T };

const registry = new Map<string, () => Promise<unknown>>();
let lastIntentAt = Number.NEGATIVE_INFINITY;
const pendingIntents = new Set<Promise<unknown>>();
let idleImport: Promise<unknown> | undefined;
const INTENT_QUIET_MS = 1_200;
const MAX_IDLE_ROUTES = 2;

export type PreloadableComponent<T extends ComponentType<any>> = LazyExoticComponent<T> & {
  preload: () => Promise<RouteModule<T>>;
};

export function lazyRoute<T extends ComponentType<any>>(
  loader: () => Promise<RouteModule<T>>,
  paths: readonly string[] = [],
): PreloadableComponent<T> {
  let loaded: RouteModule<T> | undefined;
  let pending: Promise<RouteModule<T>> | undefined;

  const preload = () => {
    if (loaded) return Promise.resolve(loaded);
    if (!pending) {
      // Start in this render, not a later microtask. A synchronous failure
      // is still a rejected preload and must not poison the next attempt.
      pending = new Promise<RouteModule<T>>(resolve => resolve(loader())).then(
        (module) => {
          loaded = module;
          return module;
        },
        (error: unknown) => {
          pending = undefined;
          throw error;
        },
      );
    }
    return pending;
  };

  const Component = lazy(() => {
    if (loaded) {
      const module = loaded;
      // Synchronous thenable: React reads the module in the same render.
      const resolved = { then: (onFulfilled: (value: RouteModule<T>) => unknown) => onFulfilled(module) };
      return resolved as unknown as Promise<RouteModule<T>>;
    }
    return preload();
  }) as PreloadableComponent<T>;
  Component.preload = preload;

  for (const path of paths) registry.set(normalizePath(path), preload);
  return Component;
}

/** Strips query/hash and a trailing slash so "/sales?x=1" warms "/sales". */
function normalizePath(href: string): string {
  const path = href.split(/[?#]/, 1)[0] || "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** Exact matches only: public or unsupported descendants must not warm a parent. */
export function hasRegisteredRoute(href: string): boolean {
  return registry.has(normalizePath(href));
}

/** Starts downloading the page that serves `href`. Never throws. */
export function prefetchRoute(href: string): void {
  if (shouldSkipBackgroundPrefetch() || typeof document === "undefined" || document.visibilityState !== "visible") return;
  const preload = registry.get(normalizePath(href));
  if (!preload) return;
  lastIntentAt = Date.now();
  const pending = preload();
  pendingIntents.add(pending);
  // Both branches settle without an unhandled rejection; navigation may retry.
  void pending.then(
    () => { pendingIntents.delete(pending); },
    () => { pendingIntents.delete(pending); },
  );
}

type NetworkInformationLike = { saveData?: boolean; effectiveType?: string };

/** True when background warming would cost the user data or bandwidth. */
export function shouldSkipBackgroundPrefetch(): boolean {
  if (typeof navigator === "undefined" || navigator.onLine === false) return true;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g";
}

/**
 * Warms several pages one at a time while the browser is idle, so it never
 * competes with what the user is doing now. Returns a cancel function.
 */
export function prefetchRoutesWhenIdle(hrefs: readonly string[]): () => void {
  if (typeof window === "undefined" || hrefs.length === 0 || shouldSkipBackgroundPrefetch()) return () => {};
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idleId: number | undefined;
  const idleWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  // Do not eagerly download every permitted app from the launcher.
  const queue = hrefs.map(normalizePath).filter((path, index, all) => registry.has(path) && all.indexOf(path) === index).slice(0, MAX_IDLE_ROUTES);

  const step = () => {
    if (cancelled || shouldSkipBackgroundPrefetch()) return;
    const next = queue.shift();
    if (!next) return;
    if (document.visibilityState !== "visible" || idleImport || pendingIntents.size > 0 || Date.now() - lastIntentAt < INTENT_QUIET_MS) {
      queue.unshift(next);
      timer = setTimeout(schedule, 1_000);
      return;
    }
    const preload = registry.get(next);
    const request = preload ? preload() : Promise.resolve();
    idleImport = request;
    void request.catch(() => undefined).finally(() => {
      if (idleImport === request) idleImport = undefined;
      if (!cancelled) schedule();
    });
  };
  const schedule = () => {
    if (cancelled || queue.length === 0) return;
    if (typeof idleWindow.requestIdleCallback === "function") {
      idleId = idleWindow.requestIdleCallback(step, { timeout: 2_000 });
    } else {
      timer = setTimeout(step, 300);
    }
  };

  schedule();
  return () => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    if (idleId !== undefined && idleWindow.cancelIdleCallback) idleWindow.cancelIdleCallback(idleId);
  };
}

/** Test-only: forget registered routes. */
export function __resetRouteRegistryForTests(): void {
  registry.clear();
  lastIntentAt = Number.NEGATIVE_INFINITY;
  pendingIntents.clear();
  idleImport = undefined;
}
