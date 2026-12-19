/**
 * Safety guard for the real-SQL (*.mysql.test.ts) suites.
 *
 * A suite only connects when the URL names a loopback host and a database whose
 * name ends in `_test`, and DATABASE_URL (the application/production variable)
 * is absent. The database name and port are NOT hardwired, so CI can create a
 * fresh per-run database (TST-03).
 */
export function localTestDatabase(url: string | undefined): { url: string; name: string } | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const name = decodeURIComponent(u.pathname.replace(/^\//, ""));
    const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost";
    if (u.protocol !== "mysql:" || !loopback || u.search || !/^milon_[a-z0-9_]*_test$/i.test(name)) return null;
    if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== "") return null;
    return { url, name };
  } catch {
    return null;
  }
}
