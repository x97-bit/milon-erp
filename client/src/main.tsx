import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import { trpc } from "./lib/trpc";
import superjson from "superjson";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 300_000, // Cache data for 5 minutes - show cached data instantly
      gcTime: 1_800_000, // Keep unused data for 30 minutes
      refetchOnWindowFocus: false, // Don't refetch when window regains focus
      refetchOnMount: false, // Don't refetch on component mount if data exists
      refetchOnReconnect: false, // Don't refetch on reconnect
      retry: 1, // Only retry once on failure
      retryDelay: 200, // Quick retry
      networkMode: 'offlineFirst', // Use cache first, network second
    },
    mutations: {
      retry: 0, // Don't retry mutations
      networkMode: 'always', // Always try to send mutations
    },
  },
});

// Helper to read CSRF token from cookie
function getCSRFToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)milon_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : '';
}

const trpcClient = trpc.createClient({
  links: [
    httpLink({
      url: "/api/trpc",
      transformer: superjson,
      async fetch(url, options) {
        // SECURITY: Auth relies exclusively on the HttpOnly session cookie.
        // No Bearer token from web storage (prevents XSS token theft).
        // CSRF: Send the milon_csrf cookie value as x-csrf-token header
        const headers = new Headers(options?.headers);
        const csrfToken = getCSRFToken();
        if (csrfToken) {
          headers.set('x-csrf-token', csrfToken);
        }
        const response = await globalThis.fetch(url, { ...options, headers, credentials: "include" });
        
        // If server returned 419 (CSRF token missing), it has now set the cookie.
        // Wait briefly for the cookie to be available, then retry once.
        if (response.status === 419) {
          await new Promise(resolve => setTimeout(resolve, 100));
          const retryHeaders = new Headers(options?.headers);
          const newToken = getCSRFToken();
          if (newToken) {
            retryHeaders.set('x-csrf-token', newToken);
          }
          return globalThis.fetch(url, { ...options, headers: retryHeaders, credentials: "include" });
        }
        
        return response;
      },
    }),
  ],
});

// Clear all auth from both storages
function clearAuth() {
  const authKeys = ["authToken", "isAuthenticated", "authUser", "authRole", "authDisplayName", "authStoreName", "authOpenId", "authLogoUrl", "authTime", "currentStoreId", "currentStoreName"];
  authKeys.forEach(key => {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  });
}

// Restore session from localStorage if "Remember Me" was used
(function restoreRememberedSession() {
  if (sessionStorage.getItem("isAuthenticated")) return; // Already has session
  if (localStorage.getItem("rememberMe") !== "true") return;
  if (!localStorage.getItem("isAuthenticated")) return;
  // Copy remembered auth to sessionStorage
  const authKeys = ["authToken", "isAuthenticated", "authUser", "authRole", "authDisplayName", "authStoreName", "authOpenId", "authLogoUrl", "authTime", "currentStoreId", "currentStoreName"];
  authKeys.forEach(key => {
    const val = localStorage.getItem(key);
    if (val) sessionStorage.setItem(key, val);
  });
})();

// Public routes that should never be redirected to /login
const PUBLIC_PATHS = ["/", "/landing", "/login", "/play", "/warranty/verify"];
function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(p + "/"));
}

// Global error handler - redirect to login on 401 (only from protected routes)
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.action.error as any;
    if (error?.data?.code === "UNAUTHORIZED" || error?.message?.includes("UNAUTHORIZED")) {
      clearAuth();
      if (!isPublicPath(window.location.pathname)) {
        window.location.href = "/login";
      }
    }
  }
});

queryClient.getMutationCache().subscribe((event) => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = (event.mutation?.state?.error) as any;
    if (error?.data?.code === "UNAUTHORIZED" || error?.message?.includes("UNAUTHORIZED")) {
      clearAuth();
      if (!isPublicPath(window.location.pathname)) {
        window.location.href = "/login";
      }
    }
  }
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);

// Signal that the app is ready - hide splash screen
requestAnimationFrame(() => {
  window.dispatchEvent(new Event('app-ready'));
});
