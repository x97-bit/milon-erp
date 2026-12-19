import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2";
import { drizzle } from "drizzle-orm/mysql2";
import type { Connection, QueryOptions } from "mysql2/promise";
import * as schema from "../drizzle/schema";
import { localTestDatabase } from "./testSupport/localTestDatabase";

/**
 * Regression: TiDB's ONLY_FULL_GROUP_BY rejected mismatched selected/grouped
 * CASE expressions. The mounted B4 route now reads complete audit records and
 * classifies recorded payloads inside one repeatable-read, read-only snapshot.
 * Assert that its actual SQL cannot reintroduce that aggregate/planner mismatch,
 * and that both identity buckets still produce the exact summary and page.
 *
 * Only SQL transport and the production DB/cache module are replaced. Drizzle's
 * transaction implementation, positional row mapping, mysql2 formatter, real
 * classification/rescan functions, and the mounted tRPC procedure remain real.
 * The optional physical check retains its loopback milon_*_test safety gate and
 * session-local temporary tables. A portable pass is not a TiDB planner run.
 */
const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, {
    get: (_target, key) => {
      const value = holder.db[key];
      return typeof value === "function" ? value.bind(holder.db) : value;
    },
  }),
  schema: await import("../drizzle/schema"),
  pool: null,
  CACHE_TTL: { SUBSCRIPTION: 60_000, STATS: 30_000, LIST: 10_000 },
  metricsCollector: { recordRequest() {}, recordError() {} },
  queryCache: {
    get: async () => null,
    set: async () => undefined,
    invalidate: async () => undefined,
    getDurable: async () => null,
    setDurable: async () => undefined,
  },
}));
// Import the real aggregator: changing/removing its mount must break this test.
const { appRouter } = await import("./routers");
const { superAdminRouter } = await import("./superAdminRouter");

const context = {
  // Internal caller deliberately has no headers: no HTTP credential lookup.
  req: {}, res: {},
  user: { userId: "audit-regression-admin", storeId: "platform", role: "admin", name: "Synthetic Admin" },
};
const input = { startDate: "2026-11-20", endDate: "2026-11-27", page: 1, limit: 50 };
const signedUser = "audit-regression-user";
const fixtures = [
  ["ddos_blocked", null], ["ddos_blocked", null], ["ddos_blocked", signedUser],
  ["login_failed", null], ["login_failed", signedUser], ["login_success", signedUser],
  ["scanner_blocked", signedUser], ["ip_manual_blocked", signedUser],
] as const;
const expectedSummary = {
  startDate: input.startDate, endDate: input.endDate, defaultedStart: false,
  attacks: 3, userRejected: 1, falsePositives: 0, signinFailures: 2,
  signinSuccesses: 1, adminActions: 1, rescanPartial: false,
};

type Emitted = { sql: string; params: unknown[]; wireSql: string };
function recordQuery(options: QueryOptions, params: unknown[]): Emitted {
  // Same pinned mysql2 formatter used by its text-protocol query() transport.
  return { sql: options.sql, params: [...params], wireSql: mysql.format(options.sql, params) };
}
function expectClassificationSql(emitted: Emitted[], auditReads = 1, userReads = 1) {
  const reads = emitted.filter(query => /^select /i.test(query.sql));
  expect(reads).toHaveLength(auditReads + userReads);
  expect(reads.filter(query => query.sql.includes("from `audit_log`"))).toHaveLength(auditReads);
  expect(reads.filter(query => query.sql.includes("from `users`"))).toHaveLength(userReads);
  for (const query of reads) {
    // No aggregate CASE means ONLY_FULL_GROUP_BY has no selected/grouped
    // expression mismatch to reject. Require full raw classification inputs.
    expect(query.sql).not.toMatch(/\b(group by|case when|count\s*\(|join|union)\b/i);
    expect(query.wireSql).not.toContain("?");
  }
  for (const query of reads.filter(query => query.sql.includes("from `audit_log`"))) {
    expect(query.sql).toMatch(/^select `id`, `store_id`, `user_id`, `action`, `resource`, `resource_id`, `details`, `ip_address`, `user_agent`, `created_at` from `audit_log` /);
    expect(query.sql).toContain("`audit_log`.`created_at` >= ?");
    expect(query.sql).toContain("`audit_log`.`created_at` < ?");
    expect(query.sql).toMatch(/order by `audit_log`\.`created_at` desc, `audit_log`\.`id` desc limit \?$/);
    expect(query.params.slice(0, 2)).toEqual(["2026-11-19 21:00:00.000", "2026-11-27 21:00:00.000"]);
    expect(query.params.at(-1)).toBe(500);
  }
}
function expectTransaction(emitted: Emitted[], ending: "commit" | "rollback" = "commit") {
  expect(emitted.slice(0, 2).map(query => query.sql)).toEqual([
    "set transaction isolation level repeatable read", "start transaction read only",
  ]);
  expect(emitted.at(-1)?.sql).toBe(ending);
  expect(emitted.slice(2, -1).every(query => /^select /i.test(query.sql))).toBe(true);
  for (const query of [emitted[0], emitted[1], emitted.at(-1)!]) expect(query.params).toEqual([]);
}
type AuditInput = NonNullable<Parameters<ReturnType<typeof appRouter.createCaller>["superAdmin"]["getAuditLog"]>[0]>;
async function callMountedRoute(overrides: Partial<AuditInput> = {}) {
  expect(appRouter._def.procedures["superAdmin.getAuditLog"])
    .toBe(superAdminRouter._def.procedures.getAuditLog);
  return appRouter.createCaller(context as any).superAdmin.getAuditLog({ ...input, ...overrides });
}

// Positional rows follow the actual schema projection, so Drizzle must perform
// the real field and timestamp mapping. Never return route-shaped objects.
function auditRow(id: string, action: string, userId: string | null, details: string | null = null) {
  return [id, null, userId, action, null, null, details, "203.0.113.20", null, "2026-11-25 12:00:00"];
}
const auditRows = fixtures.map(([action, userId], index) => auditRow(`audit-regression-${index}`, action, userId)).reverse();
const userRows = [[signedUser, "Synthetic User", "audit_regression_user", "Synthetic User", "user"]];

function isolatedTransport(read: (query: Emitted) => unknown[][]) {
  const emitted: Emitted[] = [];
  let state: "idle" | "configured" | "active" | "finished" = "idle";
  const transport = {
    query: vi.fn(async (options: QueryOptions, params: unknown[]) => {
      const query = recordQuery(options, params);
      emitted.push(query);
      if (query.sql === "set transaction isolation level repeatable read") {
        expect(state).toBe("idle");
        state = "configured";
      } else if (query.sql === "start transaction read only") {
        expect(state).toBe("configured");
        state = "active";
      } else if (query.sql === "commit" || query.sql === "rollback") {
        expect(state).toBe("active");
        state = "finished";
      } else {
        expect(state).toBe("active");
        expect(options.rowsAsArray).toBe(true);
        expect(query.sql).toMatch(/^select /i);
        expect(query.sql).toMatch(/\bfrom `(audit_log|users)`/i);
        expect(query.sql).not.toMatch(/\b(join|union|group by|case when)\b/i);
        return [read(query), []];
      }
      // Transaction control statements use rawQuery, not rowsAsArray. Match
      // mysql2's ResultSetHeader instead of pretending they are SELECT rows.
      expect(options.rowsAsArray).toBeUndefined();
      expect(params).toEqual([]);
      return [{ fieldCount: 0, affectedRows: 0, insertId: 0, info: "", serverStatus: 2, warningStatus: 0, changedRows: 0 }, []];
    }),
    execute: vi.fn(() => { throw new Error("Expected mysql2 text-protocol query(), not execute()"); }),
  };
  holder.db = drizzle(transport as any, { schema, mode: "default" });
  return { emitted, transport };
}
function fixtureRead(rows: unknown[][]) {
  return (query: Emitted) => {
    if (query.sql.includes("from `audit_log`")) return rows;
    if (query.sql.includes("from `users`")) {
      expect(query.params).toEqual([signedUser]);
      return userRows;
    }
    throw new Error("Unexpected SQL in isolated audit regression");
  };
}
function expectIdentity(logs: Array<{ userId: string | null; signedIn: boolean; identityState: string; userName: string | null; userRole: string | null }>) {
  for (const log of logs) {
    expect(log.signedIn).toBe(Boolean(log.userId));
    expect(log.identityState).toBe(log.userId ? "authenticated" : "unknown");
    expect(log.userName).toBe(log.userId ? "Synthetic User" : null);
    expect(log.userRole).toBe(log.userId ? "user" : null);
  }
}

describe("mounted getAuditLog grouped SQL regression", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("replaces the legacy grouped CASE with snapshot classification through the real mysql2 driver", async () => {
    const { emitted, transport } = isolatedTransport(fixtureRead(auditRows));
    const result = await callMountedRoute();
    expect(result.summary).toEqual(expectedSummary);
    expect(result.total).toBe(fixtures.length);
    expect(result.logs).toHaveLength(fixtures.length);
    expect(result.logs.map(log => [log.id, log.severity])).toEqual([
      ["audit-regression-7", "admin"], ["audit-regression-6", "attack"],
      ["audit-regression-5", "normal"], ["audit-regression-4", "signin_failure"],
      ["audit-regression-3", "signin_failure"], ["audit-regression-2", "user_rejected"],
      ["audit-regression-1", "attack"], ["audit-regression-0", "attack"],
    ]);
    expect(result.logs.filter(log => log.signedIn)).toHaveLength(5);
    expectIdentity(result.logs);
    expect(result.logs.every(log => log.createdAt instanceof Date && log.createdAt.toISOString() === "2026-11-25T12:00:00.000Z")).toBe(true);
    expect(result.actions).toEqual([...new Set(fixtures.map(([action]) => action))].sort());
    expect(result.filterScope).toEqual({ category: "all", startDate: input.startDate, endDate: input.endDate });
    expect(transport.query).toHaveBeenCalledTimes(5);
    expect(transport.execute).not.toHaveBeenCalled();
    expectTransaction(emitted);
    expectClassificationSql(emitted);
  });

  it.each([
    ["all", 12, ["rescan-3", "rescan-2", "rescan-1", "rescan-0", ...auditRows.map(row => row[0])]],
    ["false_positives", 2, ["rescan-1", "rescan-0"]],
    ["attacks", 4, ["rescan-2", "audit-regression-6", "audit-regression-1", "audit-regression-0"]],
    ["user_rejected", 2, ["rescan-3", "audit-regression-2"]],
  ] as const)("classifies recorded payloads and identity consistently for category %s", async (category, total, ids) => {
    const safe = JSON.stringify({ location: "query.search", url: "/api/items?search=condition%3Dnew" });
    const unsafe = JSON.stringify({ location: "url", url: "/api/../../etc/passwd" });
    const rows = [
      auditRow("rescan-3", "security_blocked", signedUser, unsafe),
      auditRow("rescan-2", "security_blocked", null, unsafe),
      auditRow("rescan-1", "security_blocked", signedUser, safe),
      auditRow("rescan-0", "security_blocked", null, safe),
      ...auditRows,
    ];
    const { emitted } = isolatedTransport(fixtureRead(rows));
    const result = await callMountedRoute({ category });
    expect(result.summary).toEqual({ ...expectedSummary, attacks: 4, userRejected: 2, falsePositives: 2 });
    expect(result.total).toBe(total);
    expect(result.logs.map(log => log.id)).toEqual(ids);
    expectIdentity(result.logs);
    for (const log of result.logs.filter(log => log.id.startsWith("rescan-"))) {
      expect(log.rescan).toBe(["rescan-0", "rescan-1"].includes(log.id) ? "now_allowed" : "still_blocked");
    }
    expect(result.actions).toEqual([...new Set([...fixtures.map(([action]) => action), "security_blocked"])].sort());
    expectTransaction(emitted);
    expectClassificationSql(emitted);
  });

  it("counts every chunk beyond the old 2000-row sample and returns the exact last page", async () => {
    const rows = Array.from({ length: 2001 }, (_, index) => auditRow(`chunk-${String(2000 - index).padStart(4, "0")}`, "ddos_blocked", null));
    let offset = 0;
    const { emitted, transport } = isolatedTransport(query => {
      expect(query.sql).toContain("from `audit_log`");
      if (offset > 0) {
        expect(query.sql).toContain("`audit_log`.`id` < ?");
        expect(query.params.at(-2)).toBe(rows[offset - 1][0]);
      }
      const chunk = rows.slice(offset, offset + 500);
      offset += chunk.length;
      return chunk;
    });
    const result = await callMountedRoute({ page: 41 });
    expect(offset).toBe(2001);
    expect(result.summary).toEqual({ ...expectedSummary, attacks: 2001, userRejected: 0, signinFailures: 0, signinSuccesses: 0, adminActions: 0 });
    expect(result.total).toBe(2001);
    expect(result.page).toBe(41);
    expect(result.limit).toBe(50);
    expect(result.logs.map(log => log.id)).toEqual(["chunk-0000"]);
    expect(result.logs[0].severity).toBe("attack");
    expectIdentity(result.logs);
    expect(result.actions).toEqual(["ddos_blocked"]);
    expect(transport.query).toHaveBeenCalledTimes(8);
    expectTransaction(emitted);
    expectClassificationSql(emitted, 5, 0);
  });

  it("rolls back rather than returning a partial summary when identity lookup fails", async () => {
    const { emitted } = isolatedTransport(query => {
      if (query.sql.includes("from `users`")) throw new Error("Synthetic identity read failure");
      return fixtureRead(auditRows)(query);
    });
    await expect(callMountedRoute()).rejects.toThrow("Failed query: select");
    expectTransaction(emitted, "rollback");
    expect(emitted.some(query => query.sql === "commit")).toBe(false);
    expectClassificationSql(emitted);
  });

  const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
  it.skipIf(!target)("executes the mounted route with ONLY_FULL_GROUP_BY on synthetic temporary tables", async () => {
    const { createConnection } = await import("mysql2/promise");
    let connection: Connection | undefined;
    try {
      connection = await createConnection(target!.url);
      const [database] = await connection.query("SELECT DATABASE() AS name");
      expect((database as Array<{ name: string }>)[0].name).toBe(target!.name);
      await connection.query("SET SESSION time_zone = '+00:00'");
      // Session-only; retain the server's other SQL modes and do not change GLOBAL.
      await connection.query("SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'ONLY_FULL_GROUP_BY')");
      const [mode] = await connection.query("SELECT @@SESSION.sql_mode AS mode");
      expect((mode as Array<{ mode: string }>)[0].mode.split(",")).toContain("ONLY_FULL_GROUP_BY");
      await connection.query(`CREATE TEMPORARY TABLE audit_log (
        id VARCHAR(64) PRIMARY KEY, store_id VARCHAR(64), user_id VARCHAR(64),
        action VARCHAR(100) NOT NULL, resource VARCHAR(100), resource_id VARCHAR(64),
        details TEXT, ip_address VARCHAR(45), user_agent TEXT, created_at TIMESTAMP NOT NULL
      )`);
      await connection.query(`CREATE TEMPORARY TABLE users (
        openId VARCHAR(64) PRIMARY KEY, display_name VARCHAR(100), username VARCHAR(100),
        name TEXT, role VARCHAR(30)
      )`);
      await connection.query("INSERT INTO users (openId, display_name, username, name, role) VALUES (?, ?, ?, ?, ?)",
        [signedUser, "Synthetic User", "audit_regression_user", "Synthetic User", "user"]);
      for (const [index, [action, userId]] of fixtures.entries()) {
        await connection.query("INSERT INTO audit_log (id, user_id, action, created_at) VALUES (?, ?, ?, ?)",
          [`audit-regression-${index}`, userId, action, "2026-11-25 12:00:00"]);
      }
      const emitted: Emitted[] = [];
      const transport = {
        query: async (options: QueryOptions, params: unknown[]) => {
          // Only reads of our shadowing temp tables and exact read-only
          // transaction controls may reach the already isolated connection.
          if (["set transaction isolation level repeatable read", "start transaction read only", "commit", "rollback"].includes(options.sql)) {
            expect(params).toEqual([]);
          } else {
            expect(options.sql).toMatch(/^select /i);
            expect(options.sql).toMatch(/\bfrom `(audit_log|users)`/i);
            expect(options.sql).not.toMatch(/\b(join|union)\b/i);
          }
          emitted.push(recordQuery(options, params));
          return connection!.query(options, params);
        },
      };
      holder.db = drizzle(transport as any, { schema, mode: "default" });
      const result = await callMountedRoute();
      expectTransaction(emitted);
      expectClassificationSql(emitted);
      expect(result.summary).toEqual(expectedSummary);
      expect(result.total).toBe(fixtures.length);
      expect(result.logs).toHaveLength(fixtures.length);
      expect(result.logs.filter(log => log.signedIn)).toHaveLength(5);
      expectIdentity(result.logs);
    } finally {
      // No persistent DDL or cleanup statements, even when setup/the route fails.
      await connection?.end();
    }
  }, 30_000);
});
