/**
 * Session-expiry signal shared by the server and the browser.
 *
 * For security every protected tRPC call made without a valid session answers
 * 404 "No procedure found" (route enumeration is hidden). The browser could not
 * tell "my 12-hour session ended" from a real failure, so an open page kept
 * showing generic errors ("تعذر التحقق من حالة القاصة", "تعذر تحميل المخزون")
 * instead of asking the user to sign in again.
 *
 * The server now marks every tRPC response it handled without a valid session
 * cookie with `x-milon-auth: none`. The header depends only on the request's
 * own cookie — never on the path — so it reveals nothing about which routes
 * exist. The browser treats "404 + anonymous" as an ended session only when it
 * still believed it was signed in as the same user for the whole request.
 */

export const AUTH_STATE_HEADER = "x-milon-auth";
export const AUTH_STATE_ANONYMOUS = "none";
/** sessionStorage key read once by the login page to explain why it opened. */
export const SESSION_ENDED_REASON_KEY = "authEndedReason";
export const SESSION_ENDED_EXPIRED = "expired";

export const SESSION_EXPIRED_NOTICE = "انتهت جلستك لحماية حسابك. سجّل الدخول مجدداً لمتابعة العمل.";

/** Pages that work without a store session; never redirected to /login. */
const PUBLIC_PAGE_PREFIXES = [
  "/landing",
  "/login",
  "/register",
  "/play",
  "/warranty/verify",
  "/attendance/enroll",
  "/repair-tracking",
  "/blog",
  "/about",
  "/terms",
  "/privacy",
  "/agent",
  "/ref",
  "/404",
] as const;

export function isPublicPagePath(pathname: string): boolean {
  if (pathname === "/" || pathname === "") return true;
  return PUBLIC_PAGE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export interface SessionResponseCheck {
  status: number;
  /** Value of the `x-milon-auth` response header (null when absent). */
  authHeader: string | null;
  /** Signed-in user id stored in the tab when the request started. */
  openIdAtRequest: string | null;
  /** Signed-in user id stored in the tab when the response arrived. */
  openIdNow: string | null;
}

/**
 * True when the server answered without a session although this tab was
 * signed in as the same user from before the request until now. Requests
 * started before login, or finishing after logout/another login, never count.
 */
export function isSessionExpiredResponse(check: SessionResponseCheck): boolean {
  if (check.status !== 404) return false;
  if ((check.authHeader ?? "").trim().toLowerCase() !== AUTH_STATE_ANONYMOUS) return false;
  if (!check.openIdAtRequest) return false;
  return check.openIdAtRequest === check.openIdNow;
}

const ARABIC = /[\u0600-\u06FF]/;
const SHOWN_SERVER_CODES = new Set(["FORBIDDEN", "TOO_MANY_REQUESTS"]);

/**
 * Human reason for a failed query: the server's Arabic explanation for a
 * permission or rate-limit refusal, a clear message when the server is
 * unreachable, otherwise the caller's generic fallback.
 */
export function describeQueryFailure(error: unknown, fallback: string): string {
  const err = error as { message?: unknown; data?: { code?: unknown; httpStatus?: unknown } } | null | undefined;
  const code = typeof err?.data?.code === "string" ? err.data.code : "";
  const status = typeof err?.data?.httpStatus === "number" ? err.data.httpStatus : 0;
  const message = typeof err?.message === "string" ? err.message.trim() : "";
  if (SHOWN_SERVER_CODES.has(code) && message && ARABIC.test(message) && message.length <= 160) return message;
  if (status === 502 || status === 503 || status === 504) return "الخادم غير متاح مؤقتاً. أعد المحاولة بعد لحظات.";
  if (!status && /failed to fetch|networkerror|load failed/i.test(message)) return "انقطع الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.";
  return fallback;
}
