// Keep optional monitoring off the initial render path without disabling it.
// Public lazy routes can still be showing a Suspense loader when main runs.
export function afterPrimaryContent(start: () => void): void {
  let queued = false;
  let observer: MutationObserver | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const defer = () => {
    if (queued) return;
    queued = true;
    observer?.disconnect();
    if (fallback !== undefined) clearTimeout(fallback);
    // A real delay (not an immediately available idle slot) lets content paint.
    setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(start, { timeout: 3_000 });
      } else {
        start();
      }
    }, 2_500);
  };

  const route = window.location.pathname;
  const page = route === "/" || route === "/landing" ? "Landing"
    : route === "/login" ? "Login" : null;
  if (!page) {
    defer();
    return;
  }
  const selector = `[data-milon-page="${page}"]`;
  const check = () => {
    if (document.querySelector(selector)) defer();
  };
  // Bound the wait even if a lazy route fails or navigation changes the route.
  fallback = setTimeout(defer, 8_000);
  observer = new MutationObserver(check);
  observer.observe(document.getElementById("root") ?? document.documentElement, {
    childList: true,
    subtree: true,
  });
  check();
}
