import { createRequire } from "node:module";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { describe, expect, it, vi } from "vitest";
import { readPendingPriceDecision, readWaitingTicketDecision, superAdminDecisionProcedures } from "./superAdminDecisionReads";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
import { router, superAdminProcedure } from "./trpc";
vi.mock("./db", () => ({ db: {}, queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() } }));
vi.mock("./auth", () => ({ isSessionActive: vi.fn(), credentialVersion: vi.fn(), credentialsMatch: vi.fn() }));

/** Actual generated SELECT SQL, executed by SQLite in memory. No disk DB, DDL
 * deployment, dependencies or real service connection. This is not MySQL acceptance.
 */
function relationalFixture(v2 = true) {
  const database = new DatabaseSync(":memory:");
  database.exec(`CREATE TABLE support_tickets (id TEXT PRIMARY KEY, subject TEXT, store_name TEXT, status TEXT, last_reply_by TEXT, last_reply_at TEXT, created_at TEXT);
    CREATE TABLE support_replies (id TEXT PRIMARY KEY, ticket_id TEXT, sender_role TEXT, created_at TEXT);
    CREATE TABLE subscription_plan_revisions (id TEXT PRIMARY KEY, plan_id TEXT, action TEXT, processed_at TEXT, created_at TEXT);`);
  if (v2) database.exec("CREATE TABLE platform_plan_proposals (id TEXT PRIMARY KEY, plan_id TEXT, status TEXT, created_at TEXT)");
  const sqlCalls: string[] = [];
  const executor = drizzle(async (query, parameters) => {
    sqlCalls.push(query);
    const statement = database.prepare(query);
    statement.setReturnArrays(true);
    return { rows: statement.all(...parameters as any[]) as any[] };
  });
  return { database, executor: executor as any, sqlCalls };
}
describe("B3 genuine relational decision reads (SQLite memory, generated MySQL SELECT syntax)", () => {
  it("finds the waiting record beyond 130 answered records; actual latest message overrides stale metadata", async () => {
    const f = relationalFixture();
    try {
      const ticket = f.database.prepare("INSERT INTO support_tickets VALUES (?, ?, ?, ?, ?, ?, ?)");
      const reply = f.database.prepare("INSERT INTO support_replies VALUES (?, ?, ?, ?)");
      for (let i = 0; i < 130; i++) { ticket.run(`answered-${i}`, "Answered", "Synthetic", "open", "store", "2026-12-09 12:00:00", "2026-12-09 10:00:00"); reply.run(`admin-${i}`, `answered-${i}`, "admin", "2026-12-09 12:00:00"); }
      ticket.run("waiting-beyond-100", "Synthetic waiting subject", "Synthetic store", "open", "admin", "2026-12-01 10:00:00", "2026-12-01 09:00:00");
      reply.run("last-store", "waiting-beyond-100", "store", "2026-12-02 11:00:00");
      ticket.run("closed-store", "Closed", "Synthetic", "closed", "store", "2026-11-01 10:00:00", "2026-11-01 09:00:00");
      const result = await readWaitingTicketDecision(f.executor);
      expect(result.total).toBe(1); expect(result.first?.id).toBe("waiting-beyond-100");
      expect(result.first?.waitingSince).toBe("2026-12-02 11:00:00");
      expect(f.sqlCalls).toHaveLength(2); expect(f.sqlCalls.every(q => q.includes("sender_role"))).toBe(true);
      expect(f.sqlCalls.filter(q => /limit \?/i.test(q))).toHaveLength(1);
    } finally { f.database.close(); }
  });
  it("counts all pending proposals beyond historical rows and includes V2 only when ON", async () => {
    const f = relationalFixture();
    try {
      const legacy = f.database.prepare("INSERT INTO subscription_plan_revisions VALUES (?, ?, ?, ?, ?)");
      for (let i = 0; i < 130; i++) legacy.run(`history-${i}`, "plan", "proposed", "2026-12-09 10:00:00", "2026-12-09 10:00:00");
      legacy.run("pending-old", "plan", "proposed", null, "2026-12-02 10:00:00");
      legacy.run("pending-new", "plan", "proposed", null, "2026-12-03 10:00:00");
      f.database.prepare("INSERT INTO platform_plan_proposals VALUES (?, ?, ?, ?)").run("v2-pending", "v2-plan", "pending", "2026-12-01 10:00:00");
      f.database.prepare("INSERT INTO platform_plan_proposals VALUES (?, ?, ?, ?)").run("v2-done", "v2-plan", "approved", "2026-11-01 10:00:00");
      const off = await readPendingPriceDecision(f.executor, false);
      expect(off).toMatchObject({ total: 2, v2Total: 0, first: { id: "pending-old", workflow: "legacy" } });
      expect(f.sqlCalls).toHaveLength(2); expect(f.sqlCalls.some(q => q.includes("platform_plan_proposals"))).toBe(false);
      const on = await readPendingPriceDecision(f.executor, true);
      expect(on).toMatchObject({ total: 3, legacyTotal: 2, v2Total: 1, v2Enabled: true, first: { id: "v2-pending", planId: "v2-plan", workflow: "v2" } });
    } finally { f.database.close(); }
  });
  it("OFF works without V2 tables; missing required table/error is never a false zero", async () => {
    const f = relationalFixture(false);
    try {
      await expect(readPendingPriceDecision(f.executor, false)).resolves.toMatchObject({ total: 0, first: null });
      await expect(readPendingPriceDecision(f.executor, true)).rejects.toThrow();
      f.database.exec("DROP TABLE support_tickets");
      await expect(readWaitingTicketDecision(f.executor)).rejects.toThrow();
    } finally { f.database.close(); }
  });
  it("keeps admin-only procedure authorization and exposes no write capability", async () => {
    const f = relationalFixture();
    try {
      const app = router(superAdminDecisionProcedures(f.executor, superAdminProcedure, () => false));
      const context = (role: string | null) => ({ req: {}, res: {}, user: role ? { userId: "synthetic", storeId: "synthetic", role } : null } as any);
      for (const role of ["user", "store_admin", "agent", "root", null]) {
        await expect(app.createCaller(context(role)).waitingTicketDecision()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "NOT_FOUND" });
        await expect(app.createCaller(context(role)).pendingPriceDecision()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "NOT_FOUND" });
      }
      expect(f.sqlCalls).toHaveLength(0);
      await expect(app.createCaller(context("admin")).waitingTicketDecision()).resolves.toMatchObject({ total: 0, first: null });
    } finally { f.database.close(); }
  });
});
