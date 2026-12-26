import "./lib/browserUuid";
import { OperationalCustomerRecordHost } from "./composition/customerRecordViews";
import "./styles/pure-system.css";
import "./styles/pure-admin.css";
import "./styles/pure-public.css";
import "./styles/pure-debt.css";
import { readWorkspaceLocale } from "./contexts/WorkspaceLocale";
import { loadSorani } from "./lib/sorani";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import { trpc } from "./lib/trpc";
import { AUTH_STORAGE_KEYS, clearClientSession, clearTabSession } from "./lib/sessionQueryCache";
import { isAccountSwitchLogin, isSuperAdminPath, notifyAdminSessionFailure, publishSessionChange, sessionChangeStamp, sessionFailureFromError } from "./lib/sessionEvents";
import { rememberStoreReturn } from "./lib/sessionReturn";
import { scheduleBoosthisWeb } from "./lib/boosthis";
import { installBusinessQueryFreshness } from "./lib/businessQueryFreshness";
import { installBusinessActiveFreshness } from "./lib/businessActiveFreshness";
import { installBusinessServerFreshness } from "./lib/businessServerFreshness";
import { installRem24FinancialRefresh } from "./lib/rem24RefreshFinancial";
import { businessSessionLink } from "./lib/businessSessionLink";
import { installStaleChunkRecovery } from "./lib/chunkReload";
import { normalizeTrpcResponse, shouldRetryQuery, trpcPathFromUrl } from "./lib/apiResponseGuard";
import { installStoreAccessFetchGuard, isStoreAccessInterrupted, storeAccessLink, storeAccessTicket } from "./lib/storeAccessGate";
import {
  AUTH_STATE_HEADER,
  SESSION_ENDED_EXPIRED,
  SESSION_ENDED_REASON_KEY,
  isPublicPagePath,
  isSessionExpiredResponse,
} from "@shared/sessionExpiry";
import superjson from "superjson";
import { operationLink } from "./lib/operationPending";
import { OperationRecovery } from "./components/OperationRecovery";
import App from "./App";
import { installWorkspaceLeaveGuard, clearWorkspaceLeaveGuards } from "./lib/navigationLeaveGuard";
import { installTorinoControlMotion } from "./lib/torinoControlMotion";
import "./index.css";
import "./styles/milon-v3.css";
import "./styles/milon-identity.css";
import "./styles/xm-platform-brand.css";
import "./styles/xm-trellis-interactions.css";
import "./styles/torino-controls.css";
import "./styles/torino-feedback.css";
import "./styles/torino-light-palette.css";
import "./styles/navigation-review.css";
import "./styles/sorani.css";
import "./styles/graphite/finishing.css";
import "./styles/graphite/precision.css";
import "./styles/graphite/inventory-focus.css";
import "./styles/graphite/pos-focus.css";
import "./styles/graphite/admin-focus.css";
import "./styles/graphite/studio.css";
import "./styles/graphite/sales-second.css";
import "./styles/graphite/stock-second.css";
import "./styles/graphite/graphite.css";


const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 300_000, // Cache data for 5 minutes - show cached data instantly
      gcTime: 1_800_000, // Keep unused data for 30 minutes
      refetchOnWindowFocus: false, // Don't refetch when window regains focus
      // Cached data still renders at once; a page refetches on mount only when
      // its data is older than staleTime or was invalidated by a business write.
      refetchOnMount: true,
      refetchOnReconnect: false, // Don't refetch on reconnect
      retry: (count, error) => !isStoreAccessInterrupted(error) && shouldRetryQuery(count, error),
      retryDelay: 200, // Quick retry
      networkMode: 'online', // Never show stale offline operational data
    },
    mutations: {
      retry: 0, // Don't retry mutations
      networkMode: 'always', // Fail offline now; never queue a write to replay after verification.
    },
  },
});

// Helper to read CSRF token from cookie
function getCSRFToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)milon_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : '';
}

function signedInOpenId(): string | null {
  try {
    return sessionStorage.getItem("authOpenId") || null;
  } catch {
    return null;
  }
}

/**
 * The 12-hour session cookie ended while the page stayed open: every
 * protected call now answers 404 + `x-milon-auth: none`. Send the user to
 * /login with a clear reason instead of leaving pages that only show
 * "تعذر..." load errors.
 */
function watchSessionExpiry(response: Response, openIdAtRequest: string | null): Response {
  if (isSuperAdminPath(window.location.pathname)) {
    // This also works for a direct cookie-backed visit without any UI hints.
    if (response.status === 404 && response.headers.get(AUTH_STATE_HEADER)?.trim().toLowerCase() === "none") {
      notifyAdminSessionFailure("unauthenticated");
    }
    return response;
  }
  if (isSessionExpiredResponse({
    status: response.status,
    authHeader: response.headers.get(AUTH_STATE_HEADER),
    openIdAtRequest,
    openIdNow: signedInOpenId(),
  })) {
    handleSessionExpired();
  }
  return response;
}

installStoreAccessFetchGuard();
const trpcClient = trpc.createClient({
  links: [
    storeAccessLink,
    operationLink,
    businessSessionLink,
    httpLink({
      url: "/api/trpc",
      transformer: superjson,
      async fetch(url, options) {
        const openIdAtRequest = signedInOpenId();
        const stampAtRequest = sessionChangeStamp();
        const procedurePath = trpcPathFromUrl(String(url));
        const assertStoreAccess = storeAccessTicket(procedurePath);
        const fresh = procedurePath === "operations.status" || procedurePath === "freshness.changes" || ["users.me", "users.checkSubscription", "permissions.get"].includes(procedurePath)
          || procedurePath.startsWith("renewals.") || procedurePath.startsWith("agent.renewal");
        const requestOptions = fresh ? { ...options, cache: "no-store" as const } : options;
        const assertSameSession = () => {
          assertStoreAccess();
          if (stampAtRequest !== sessionChangeStamp()) throw new DOMException("Session changed", "AbortError");
        };
        // SECURITY: Auth relies exclusively on the HttpOnly session cookie.
        // No Bearer token from web storage (prevents XSS token theft).
        // CSRF: Send the milon_csrf cookie value as x-csrf-token header
        const headers = new Headers(options?.headers);
        const csrfToken = getCSRFToken();
        if (csrfToken) {
          headers.set('x-csrf-token', csrfToken);
        }
        const response = await globalThis.fetch(url, { ...requestOptions, headers, credentials: "include" });
        assertSameSession();
        
        // If server returned 419 (CSRF token missing), it has now set the cookie.
        // Wait briefly for the cookie to be available, then retry once.
        if (response.status === 419) {
          await new Promise(resolve => setTimeout(resolve, 100));
          assertSameSession();
          const retryHeaders = new Headers(options?.headers);
          const newToken = getCSRFToken();
          if (newToken) {
            retryHeaders.set('x-csrf-token', newToken);
          }
          const retried = await globalThis.fetch(url, { ...requestOptions, headers: retryHeaders, credentials: "include" });
          assertSameSession();
          return normalizeTrpcResponse(watchSessionExpiry(retried, openIdAtRequest), trpcPathFromUrl(String(url)));
        }

        // Non-tRPC error bodies (edge 502 pages, proxy errors) become readable
        // tRPC errors instead of "Unable to transform response from server".
        return normalizeTrpcResponse(watchSessionExpiry(response, openIdAtRequest), trpcPathFromUrl(String(url)));
      },
    }),
  ],
});

// Restore session from localStorage if "Remember Me" was used
(function restoreRememberedSession() {
  if (isAccountSwitchLogin()) {
    clearTabSession();
    return; // Explicit account switch must never be bypassed by old UI hints.
  }
  if (sessionStorage.getItem("isAuthenticated")) return; // Already has session
  if (localStorage.getItem("rememberMe") !== "true") return;
  if (!localStorage.getItem("isAuthenticated")) return;
  // Copy remembered auth to sessionStorage
  AUTH_STORAGE_KEYS.forEach(key => {
    const val = localStorage.getItem(key);
    if (val) sessionStorage.setItem(key, val);
  });
})();

function handleUnauthorized() {
  if (isSuperAdminPath(window.location.pathname)) {
    notifyAdminSessionFailure("unauthenticated");
    return; // The boundary owns reauthentication; never delete another tab's hints.
  }
  if (isAccountSwitchLogin()) return;
  // This removes both query and mutation caches before this redirect.
  clearWorkspaceLeaveGuards();
  queryClient.clear();
  clearClientSession();
  publishSessionChange();
  if (!isPublicPagePath(window.location.pathname)) {
    rememberStoreReturn();
    window.location.href = "/login";
  }
}

let sessionExpiryHandled = false;
function handleSessionExpired() {
  // Many queries fail together when the session ends; act once.
  if (isSuperAdminPath(window.location.pathname)) {
    notifyAdminSessionFailure("unauthenticated");
    return;
  }
  if (sessionExpiryHandled) return;
  if (isPublicPagePath(window.location.pathname)) return;
  sessionExpiryHandled = true;
  try {
    sessionStorage.setItem(SESSION_ENDED_REASON_KEY, SESSION_ENDED_EXPIRED);
  } catch {
    // Storage blocked: the login page simply opens without the notice.
  }
  handleUnauthorized();
}

// Global error handler - redirect to login on 401 (only from protected routes)
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.action.error as any;
    if (isSuperAdminPath(window.location.pathname)) {
      const failure = sessionFailureFromError(error);
      if (failure) notifyAdminSessionFailure(failure);
      return;
    }
    if (error?.data?.code === "UNAUTHORIZED" || error?.message?.includes("UNAUTHORIZED")) {
      handleUnauthorized();
    }
  }
});

queryClient.getMutationCache().subscribe((event) => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = (event.mutation?.state?.error) as any;
    if (isSuperAdminPath(window.location.pathname)) {
      const failure = sessionFailureFromError(error);
      if (failure) notifyAdminSessionFailure(failure);
      return;
    }
    if (error?.data?.code === "UNAUTHORIZED" || error?.message?.includes("UNAUTHORIZED")) {
      handleUnauthorized();
    }
  }
});

// After any successful business write, every cached business figure is
// invalidated so summaries on other pages never show pre-write values.
const disposeBusinessEffects = installBusinessQueryFreshness(queryClient);
const disposeActiveFreshness = installBusinessActiveFreshness(queryClient);
const disposeRem24Refresh = installRem24FinancialRefresh(queryClient);
const disposeServerFreshness = installBusinessServerFreshness(queryClient, (cursor, signal) =>
  trpcClient.freshness.changes.query({ cursor }, { signal }));
if (import.meta.hot) import.meta.hot.dispose(disposeBusinessEffects);
if (import.meta.hot) import.meta.hot.dispose(disposeActiveFreshness);
if (import.meta.hot) import.meta.hot.dispose(disposeRem24Refresh);
if (import.meta.hot) import.meta.hot.dispose(disposeServerFreshness);

installStaleChunkRecovery();
const disposeWorkspaceGuard = installWorkspaceLeaveGuard();
if (import.meta.hot) import.meta.hot.dispose(disposeWorkspaceGuard);
const disposeTorinoControls = installTorinoControlMotion();
if (import.meta.hot) import.meta.hot.dispose(disposeTorinoControls);

function renderApplication() {
  createRoot(document.getElementById("root")!).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <OperationalCustomerRecordHost><App /></OperationalCustomerRecordHost>
        <OperationRecovery />
      </QueryClientProvider>
    </trpc.Provider>
  );

  // Signal that the app is ready - hide splash screen
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event('app-ready'));
    scheduleBoosthisWeb();
  });
}

if (readWorkspaceLocale() === "ckb") {
  // A missing language chunk must never block access to the app.
  void loadSorani().then(renderApplication, renderApplication);
} else {
  renderApplication();
}
