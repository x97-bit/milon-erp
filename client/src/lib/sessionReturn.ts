// Navigation intent only. The destination must still pass the live access and
// route permission boundaries after login; this value never grants access.
const RETURN_KEY = "milon:store-session-return";
const STORE_PATHS = new Set([
  "/dashboard", "/sales", "/reports", "/stats", "/settings", "/suppliers", "/hr",
  "/inventory", "/inventory/movements", "/migrate", "/purchases", "/purchases/account-statement",
  "/maintenance", "/profile", "/admin/audit-log", "/accounting", "/debts", "/installments",
  "/warranties", "/loyalty", "/delivery", "/cash-register", "/trash", "/support",
  "/account-statements", "/journal", "/new-sale", "/attendance",
]);

export function safeStoreReturnPath(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\r\n]/.test(value)) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || !STORE_PATHS.has(url.pathname.replace(/\/$/, ""))) return null;
    return url.pathname + url.search + url.hash;
  } catch { return null; }
}

export function rememberStoreReturn(path = window.location.pathname + window.location.search + window.location.hash): void {
  const safe = safeStoreReturnPath(path);
  if (!safe) return;
  try { sessionStorage.setItem(RETURN_KEY, safe); } catch { /* Optional navigation hint. */ }
}

export function takeStoreReturn(): string | null {
  try {
    const path = safeStoreReturnPath(sessionStorage.getItem(RETURN_KEY));
    sessionStorage.removeItem(RETURN_KEY);
    return path;
  } catch { return null; }
}
