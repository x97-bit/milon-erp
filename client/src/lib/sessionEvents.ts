// Hints to recheck the HttpOnly cookie, never authentication or identity data.
export const SESSION_CHANGE_EVENT = "milon:session-change";
export const SESSION_CHANGE_STORAGE_KEY = "milon:session-change";
export const ADMIN_SESSION_FAILURE_EVENT = "milon:admin-session-failure";
export const ACCOUNT_SWITCH_LOGIN = "/login?switchAccount=1";
export type AdminSessionFailure = "unauthenticated" | "restricted" | "unavailable";
let localRevision = 0;

export function isSuperAdminPath(pathname: string): boolean {
  return pathname === "/super-admin" || pathname.startsWith("/super-admin/");
}

export function isAccountSwitchLogin(): boolean {
  return window.location.pathname === "/login" && new URLSearchParams(window.location.search).get("switchAccount") === "1";
}

/** Also changes before a queued storage event is delivered in another tab. */
export function sessionChangeStamp(): string {
  try {
    return `${localRevision}:${localStorage.getItem(SESSION_CHANGE_STORAGE_KEY) || ""}`;
  } catch {
    return String(localRevision);
  }
}

export function publishSessionChange(): void {
  localRevision += 1;
  try {
    // A nonce only: no user id, role, token, or other personal information.
    localStorage.setItem(SESSION_CHANGE_STORAGE_KEY, `${Date.now()}:${Math.random()}`);
  } catch {
    // With storage disabled, focus/pageshow still recheck the live cookie.
  }
  window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
}

export function subscribeToSessionChanges(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_CHANGE_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener(SESSION_CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SESSION_CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function notifyAdminSessionFailure(failure: AdminSessionFailure): void {
  window.dispatchEvent(new CustomEvent<AdminSessionFailure>(ADMIN_SESSION_FAILURE_EVENT, { detail: failure }));
}

export function sessionFailureFromError(error: unknown): AdminSessionFailure | null {
  const err = error as { message?: string; data?: { code?: string }; meta?: { response?: Response } } | null;
  if (err?.data?.code === "UNAUTHORIZED") return "unauthenticated";
  if (err?.data?.code === "FORBIDDEN") return "restricted";
  if (err?.data?.code === "NOT_FOUND" && (
    err.meta?.response?.headers.get("x-milon-auth")?.trim().toLowerCase() === "none" ||
    err.message === "جلسة غير صالحة" || err.message === "يجب تسجيل الدخول أولاً"
  )) return "unauthenticated";
  // An unmarked 404, malformed response, rate limit or network/server failure
  // does not establish either an expired session or a role refusal.
  return null;
}
