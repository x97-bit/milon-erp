import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import type { QueryOptions } from "mysql2/promise";
import * as schema from "../drizzle/schema";

// No production DB, auth transport, service or socket is loaded. Keep the real
// Drizzle transaction/projection, audit classification and tRPC permission gate.
const runtime = vi.hoisted(() => ({ db: null as any, principal: null as any, active: true }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_, key) => {
    const value = runtime.db[key];
    return typeof value === "function" ? value.bind(runtime.db) : value;
  } }),
  schema: await import("../drizzle/schema"),
  queryCache: { get: async () => runtime.principal, set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: {}, metricsCollector: {},
}));
vi.mock("./auth", () => ({
  logAuditEvent: vi.fn(), isSessionActive: async () => runtime.active,
  credentialVersion: () => "synthetic", credentialsMatch: (a: string, b: string) => a === b,
}));
import { router } from "./trpc";
import { auditB4Procedures, readAuditB4 } from "./auditReadB4";
const auditRouter = router(auditB4Procedures);
const admin = { userId: "release-audit-admin", storeId: "platform", role: "admin", name: "Synthetic Admin", credentialVersion: "synthetic" };
const input = { startDate: "2026-12-20", endDate: "2026-12-21", page: 1, limit: 50 };
const now = new Date("2026-12-21T12:00:00.000Z");
type Emitted = { sql: string; params: unknown[] };

function auditRow(id: string, userId: string | null = null, action = "ddos_blocked") {
  // Real positional Drizzle projection, not route-shaped canned output.
  return [id, "store-a", userId, action, null, null, "{}", "203.0.113.20", null, "2026-12-21 10:00:00"];
}
function transportFixture(read: (query: Emitted) => unknown[][], onBegin = () => {}) {
  const emitted: Emitted[] = [];
  let state: "idle" | "configured" | "active" | "finished" = "idle";
  const query = vi.fn(async (options: QueryOptions, params: unknown[]) => {
    const event = { sql: options.sql, params: [...params] };
    emitted.push(event);
    // Reproduce the failing TiDB transport contract. Any legacy READ ONLY
    // statement fails before the fixture can serve even an empty result.
    if (/\bread only\b/i.test(event.sql)) throw Error("TiDB rejects READ ONLY");
    if (event.sql === "set transaction isolation level repeatable read") {
      expect(state).toBe("idle"); state = "configured";
    } else if (event.sql === "begin") {
      expect(state).toBe("configured"); state = "active"; onBegin();
    } else if (event.sql === "commit" || event.sql === "rollback") {
      expect(state).toBe("active"); state = "finished";
    } else {
      expect(state).toBe("active");
      expect(options.rowsAsArray).toBe(true);
      expect(event.sql).toMatch(/^select /i);
      expect(event.sql).not.toMatch(/\b(for update|lock in share|insert|update|delete|replace|alter|create|drop)\b/i);
      return [read(event), []];
    }
    expect(params).toEqual([]);
    return [{ affectedRows: 0, fieldCount: 0, serverStatus: 2 }, []];
  });
  const database = drizzle({ query, execute: () => { throw Error("Unexpected execute"); } } as any, { schema, mode: "default" });
  runtime.db = database;
  return { database, emitted, query };
}
function expectSnapshot(emitted: Emitted[], ending = "commit") {
  expect(emitted.slice(0, 2).map(q => q.sql)).toEqual(["set transaction isolation level repeatable read", "begin"]);
  expect(emitted.at(-1)?.sql).toBe(ending);
  expect(emitted.slice(2, -1).every(q => /^select /i.test(q.sql))).toBe(true);
  expect(emitted.some(q => /read only/i.test(q.sql))).toBe(false);
}
const internalCaller = () => auditRouter.createCaller({ req: {} as any, res: {} as any, user: admin as any });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  runtime.principal = { ...admin }; runtime.active = true;
});
afterEach(() => vi.useRealTimers());

describe("release 1221 TiDB-compatible admin audit reads", () => {
  it("keeps every chunk, count, last page and identity/store lookup in the same SELECT-only snapshot despite simulated concurrent changes", async () => {
    let liveRows = Array.from({ length: 501 }, (_, n) => auditRow(`evt-${String(500 - n).padStart(4, "0")}`, n === 500 ? "user-a" : null));
    let liveUsers = [["user-a", "Original User", "synthetic_user", "Synthetic User", "user"]];
    let liveStores = [["store-a", "Original Store"]];
    let snapshotRows: unknown[][] = [], snapshotUsers: unknown[][] = [], snapshotStores: unknown[][] = [];
    let offset = 0;
    const fixture = transportFixture(q => {
      if (q.sql.includes("from `audit_log`")) {
        if (offset) {
          expect(q.sql).toContain("`audit_log`.`id` < ?");
          expect(q.params.at(-2)).toBe("evt-0001");
        }
        expect(q.params.at(-1)).toBe(500);
        const chunk = snapshotRows.slice(offset, offset + 500); offset += chunk.length;
        // Only the transport models snapshot semantics: it never writes SQL.
        liveRows = [auditRow("new-concurrent-event")];
        liveUsers = [["user-a", "Changed User", "changed", "Changed", "user"]];
        liveStores = [["store-a", "Changed Store"]];
        return chunk;
      }
      if (q.sql.includes("from `users`")) { expect(q.params).toEqual(["user-a"]); return snapshotUsers; }
      if (q.sql.includes("from `stores`")) { expect(q.params).toEqual(["store-a"]); return snapshotStores; }
      throw Error("Unexpected snapshot SELECT");
    }, () => {
      snapshotRows = liveRows.map(row => [...row]);
      snapshotUsers = liveUsers.map(row => [...row]); snapshotStores = liveStores.map(row => [...row]);
    });
    const result = await internalCaller().getAuditLog({ ...input, page: 11 });
    expect(result.total).toBe(501); expect(result.logs).toHaveLength(1);
    expect(result.logs[0]).toMatchObject({ id: "evt-0000", severity: "user_rejected", userName: "Original User", storeName: "Original Store", signedIn: true, identityState: "authenticated" });
    expect(result.summary).toMatchObject({ attacks: 500, userRejected: 1, signinFailures: 0, adminActions: 0 });
    expect(result.actions).toEqual(["ddos_blocked"]);
    expect(result.page).toBe(11); expect(result.limit).toBe(50);
    expect(fixture.emitted.filter(q => q.sql.includes("from `audit_log`"))).toHaveLength(2);
    expectSnapshot(fixture.emitted);
  });

  it("preserves store, action, identity, IP and escaped user-prefix filters in the transaction's actual SQL", async () => {
    const fixture = transportFixture(q => {
      expect(q.sql).toContain("from `audit_log`");
      expect(q.sql).toContain("`audit_log`.`store_id` = ?");
      expect(q.sql).toContain("`audit_log`.`action` = ?");
      expect(q.sql).toContain("`audit_log`.`user_id` = ?");
      expect(q.sql).toContain("`audit_log`.`ip_address` in (?, ?)");
      expect(q.sql).toContain("select `openId` from `users`");
      for (const column of ["username", "display_name", "name"]) expect(q.sql).toContain(`\`users\`.\`${column}\` like ?`);
      expect(q.params).toEqual([
        "2026-12-19 21:00:00.000", "2026-12-21 21:00:00.000", "2026-12-21 12:00:00.001",
        "store-a", "login_failed", "user-a", "203.0.113.20", "::ffff:203.0.113.20",
        "A\\_\\%\\\\%", "A\\_\\%\\\\%", "A\\_\\%\\\\%", 500,
      ]);
      return [];
    });
    // A subquery must be constructed from tx.select too, not from the root DB.
    const rootSelect = vi.spyOn(fixture.database, "select");
    const result = await readAuditB4({ ...input, storeId: "store-a", action: "login_failed", userId: "user-a", ip: "::ffff:203.0.113.20", user: "A_%\\" }, fixture.database, now);
    expect(rootSelect).not.toHaveBeenCalled();
    expect(result.total).toBe(0); expect(result.logs).toEqual([]);
    expectSnapshot(fixture.emitted); rootSelect.mockRestore();
  });

  it("keeps filtered-category count independent of the requested page and preserves full summary facets", async () => {
    for (const page of [1, 2, 3]) {
      const rows = [auditRow("attack-2"), auditRow("attack-1"), auditRow("rejected", "user-a"), auditRow("signin", null, "login_failed")];
      const fixture = transportFixture(q => q.sql.includes("from `audit_log`") ? rows : [["store-a", "Synthetic Store"]]);
      const result = await readAuditB4({ ...input, category: "attacks", limit: 1, page }, fixture.database, now);
      expect(result.total).toBe(2);
      expect(result.logs.map(row => row.id)).toEqual(page === 1 ? ["attack-2"] : page === 2 ? ["attack-1"] : []);
      expect(result.summary).toMatchObject({ attacks: 2, userRejected: 1, signinFailures: 1 });
      expect(result.actions).toEqual(["ddos_blocked", "login_failed"]);
      expectSnapshot(fixture.emitted);
    }
  });

  it.each(["chunk", "identity"])("rolls back a failed %s SELECT instead of returning a partial count or page", async failure => {
    let reads = 0;
    const fixture = transportFixture(q => {
      if (q.sql.includes("from `audit_log`")) {
        reads++;
        if (failure === "chunk" && reads === 2) throw Error("Synthetic chunk failure");
        return failure === "chunk"
          ? Array.from({ length: 500 }, (_, n) => auditRow(`evt-${500 - n}`))
          : [auditRow("known-user", "user-a")];
      }
      throw Error("Synthetic identity failure");
    });
    await expect(internalCaller().getAuditLog(input)).rejects.toThrow("Failed query: select");
    expectSnapshot(fixture.emitted, "rollback");
    expect(fixture.emitted.some(q => q.sql === "commit")).toBe(false);
  });

  it("retains the real live-session super-admin gate and makes no audit read for denied identities", async () => {
    const fixture = transportFixture(() => []);
    const caller = (user: any) => auditRouter.createCaller({ req: { headers: {} } as any, res: {} as any, user });
    await expect(caller(null).getAuditLog(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const role of ["store_admin", "user", "agent"]) {
      runtime.principal = { ...admin, role };
      await expect(caller({ ...admin, role }).getAuditLog(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    runtime.principal = { ...admin }; runtime.active = false;
    await expect(caller(admin).getAuditLog(input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    runtime.active = true;
    await expect(caller({ ...admin, credentialVersion: "stale" }).getAuditLog(input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(fixture.emitted).toEqual([]);
    expect((await caller(admin).getAuditLog(input)).total).toBe(0);
    expectSnapshot(fixture.emitted);
  });

  it("rejects invalid periods and pagination before opening a transaction", async () => {
    const fixture = transportFixture(() => []);
    for (const patch of [{ startDate: "2026-02-30" }, { startDate: "2026-12-22" }, { page: 0 }, { limit: 201 }]) {
      await expect(internalCaller().getAuditLog({ ...input, ...patch })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(fixture.emitted).toEqual([]);
  });
});
