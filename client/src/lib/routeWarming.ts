import { lazyRoute, hasRegisteredRoute, prefetchRoute, shouldSkipBackgroundPrefetch } from "./lazyRoute";

/** Use this same lazy component in App.tsx to share the in-flight layout import. */
export const PreloadableAppLayout = lazyRoute(() =>
  import("../components/AppLayout").then(module => ({ default: module.AppLayout })),
);

/** Safe to invoke synchronously while authorizing: code only, no mount or data. */
export function warmProtectedRouteCode(pathname: string): void {
  if (typeof window === "undefined" || shouldSkipBackgroundPrefetch() ||
      document.visibilityState !== "visible" || !hasRegisteredRoute(pathname)) return;
  // Exact registered store routes only: never warm public/enrollment/admin-prefix lookalikes.
  void PreloadableAppLayout.preload().catch(() => undefined);
  prefetchRoute(pathname);
}
