#!/usr/bin/env node
/**
 * DBP-01: `pnpm db:push` (drizzle-kit generate + migrate) replays the journal
 * blindly. On a fresh database the unmodified journal fails at 0029, and on an
 * existing store it would skip the reviewed standalone activation files. It is
 * therefore limited to loopback milon_*_test databases. Use
 * scripts/bootstrap-empty-database.mjs for new databases and the reviewed
 * deploy/compatibility runbooks for existing stores.
 */
const raw = process.env.DATABASE_URL || "";
let ok = false;
try {
  const u = new URL(raw);
  const name = decodeURIComponent(u.pathname.slice(1));
  ok = u.protocol === "mysql:" && ["127.0.0.1", "localhost"].includes(u.hostname) && /^milon_[a-z0-9_]*_test$/.test(name);
} catch {
  ok = false;
}
if (!ok) {
  console.error(
    "db:push refused: only a loopback milon_*_test database is allowed. " +
      "New database: scripts/bootstrap-empty-database.mjs. Existing store: deploy/compatibility/*_DEPLOYMENT.md.",
  );
  process.exit(1);
}
