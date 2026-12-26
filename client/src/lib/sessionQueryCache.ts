import type { QueryClient } from "@tanstack/react-query";
import { sessionChangeStamp } from "./sessionEvents";

export const AUTH_STORAGE_KEYS = [
  "authToken",
  "isAuthenticated",
  "authUser",
  "authRole",
  "authDisplayName",
  "authStoreName",
  "authOpenId",
  "authLogoUrl",
  "authTime",
  "currentStoreId",
  "currentStoreName",
] as const;

/** Forget this tab's UI hints without touching the shared cookie or another tab. */
export function clearTabSession(): void {
  try {
    AUTH_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Cookie-backed session verification also works when storage is blocked.
  }
}

export function clearClientSession() {
  AUTH_STORAGE_KEYS.forEach((key) => {
    try { sessionStorage.removeItem(key); } catch { /* Blocked tab storage must not prevent shared-hint cleanup. */ }
    try { localStorage.removeItem(key); } catch { /* Cookie revocation and cache isolation do not depend on storage. */ }
  });
  try { localStorage.removeItem("rememberMe"); } catch { /* Optional UI hint only. */ }
}

// Awaiting cancellation ensures active requests are stopped before both caches are discarded.
export async function cancelAndClearSessionQueryCache(queryClient: QueryClient): Promise<void> {
  const stamp = sessionChangeStamp();
  await queryClient.cancelQueries();
  if (stamp !== sessionChangeStamp()) return;
  queryClient.clear();
}

// Keep the current login mutation observer alive while immediately discarding prior-user queries.
export function resetSessionQueriesForIdentityHandoff(queryClient: QueryClient): void {
  void queryClient.cancelQueries().catch(() => {});
  queryClient.removeQueries();
}
