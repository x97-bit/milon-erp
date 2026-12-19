import type { QueryClient } from "@tanstack/react-query";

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
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  });
  localStorage.removeItem("rememberMe");
}

// Awaiting cancellation ensures active requests are stopped before both caches are discarded.
export async function cancelAndClearSessionQueryCache(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries();
  queryClient.clear();
}

// Keep the current login mutation observer alive while immediately discarding prior-user queries.
export function resetSessionQueriesForIdentityHandoff(queryClient: QueryClient): void {
  void queryClient.cancelQueries();
  queryClient.removeQueries();
}
