import { describe, expect, it, vi } from "vitest";
import mysql from "mysql2";
import { drizzle } from "drizzle-orm/mysql2";
import type { Connection, QueryOptions } from "mysql2/promise";
import * as schema from "../drizzle/schema";
import { localTestDatabase } from "./testSupport/localTestDatabase";

/**
 * Regression: TiDB's ONLY_FULL_GROUP_BY rejected the selected unaliased CASE
 * (unqualified user_id) against the separately emitted GROUP BY CASE (qualified
 * audit_log.user_id). Existing query-builder doubles never emitted either SQL.
 *
 * The production DB/cache module is isolated to prevent network initialization;
 * query builders, tRPC procedures and the mysql2 formatter are all real.
 * Only the SQL transport is replaced in the portable check.
 * The optional physical check uses the repository's REPORTS_TEST_DATABASE_URL
 * gate (loopback milon_*_test, DATABASE_URL absent) and session-local TEMPORARY
 * tables. It needs no application schema, never reads persistent tables, and
 * never drops/truncates/deletes persistent data. Closing the connection cleans up.
 * Run just this file on a disposable local TiDB/MySQL with ONLY_FULL_GROUP_BY;
 * a MySQL pass alone is not evidence of the original TiDB planner failure.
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
function groupedQuery(emitted: Emitted[]): Emitted {
  const grouped = emitted.filter((query) => /\bgroup by\b/i.test(query.sql));
  expect(grouped).toHaveLength(1);
  return grouped[0];
}
function expectStableGroupedSql(query: Emitted) {
  const compact = query.sql.replace(/\s+/g, " ");
  // Assert actual selected SQL, not the JS selection key or a hand-built query.
  expect(compact).toMatch(/CASE WHEN (?:`audit_log`\.)?`user_id` IS NULL THEN 0 ELSE 1 END as `signed_in`/);
  expect(compact).toMatch(/group by `audit_log`\.`action`, `signed_in`$/i);
  expect(compact.match(/CASE WHEN/gi)).toHaveLength(1);
  expect(query.params).toEqual(expect.arrayContaining(["login_success", "login_failed", "security_blocked"]));
  expect(query.wireSql).not.toContain("?");
  expect(query.wireSql).toContain("'login_success'");
  expect(query.wireSql).toContain("group by `audit_log`.`action`, `signed_in`");
}
async function callMountedRoute() {
  expect(appRouter._def.procedures["superAdmin.getAuditLog"])
    .toBe(superAdminRouter._def.procedures.getAuditLog);
  return appRouter.createCaller(context as any).superAdmin.getAuditLog(input);
}

// The driver receives positional rows and performs the real Drizzle field map,
// including mapping SQL alias signed_in back to the route's signedIn key.
const groupedRows = [
  ["ddos_blocked", 0, "2"], ["ddos_blocked", 1, "1"],
  ["login_failed", 0, "1"], ["login_failed", 1, "1"],
  ["login_success", 1, "1"], ["scanner_blocked", 1, "1"],
  ["ip_manual_blocked", 1, "1"],
];

describe("mounted getAuditLog grouped SQL regression", () => {
  it("emits one aliased CASE and groups by its identifier through the real mysql2 driver", async () => {
    const emitted: Emitted[] = [];
    const transport = {
      query: vi.fn(async (options: QueryOptions, params: unknown[]) => {
        emitted.push(recordQuery(options, params));
        expect(options.rowsAsArray).toBe(true);
        if (/\bgroup by\b/i.test(options.sql)) return [groupedRows, []];
        if (/^select COUNT\(\*\)/i.test(options.sql)) return [[[fixtures.length]], []];
        if (/^select distinct /i.test(options.sql)) {
          return [[...new Set(fixtures.map(([action]) => action))].sort().map((action) => [action]), []];
        }
        // Empty list/rescan avoids lookups; summary still uses both identity buckets.
        if (options.sql.includes("from `audit_log`")) return [[], []];
        throw new Error("Unexpected SQL in isolated audit regression");
      }),
      execute: vi.fn(() => { throw new Error("Expected mysql2 text-protocol query(), not execute()"); }),
    };
    holder.db = drizzle(transport as any, { schema, mode: "default" });
    const result = await callMountedRoute();
    expect(result.summary).toEqual(expectedSummary);
    expect(result.total).toBe(fixtures.length);
    expect(result.logs).toEqual([]);
    expect(transport.query).toHaveBeenCalledTimes(5);
    expect(transport.execute).not.toHaveBeenCalled();
    expectStableGroupedSql(groupedQuery(emitted));
  });

  const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
  it.skipIf(!target)("executes the mounted route with ONLY_FULL_GROUP_BY on synthetic temporary tables", async () => {
    const { createConnection } = await import("mysql2/promise");
    let connection: Connection | undefined;
    try {
      connection = await createConnection(target!.url);
      const [database] = await connection.query("SELECT DATABASE() AS name");
      expect((database as Array<{ name: string }>)[0].name).toBe(target!.name);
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
          // Refuse every route query except reads of our shadowing temp tables.
          expect(options.sql).toMatch(/^select /i);
          expect(options.sql).toMatch(/\bfrom `(audit_log|users)`/i);
          expect(options.sql).not.toMatch(/\b(join|union)\b/i);
          emitted.push(recordQuery(options, params));
          return connection!.query(options, params);
        },
      };
      holder.db = drizzle(transport as any, { schema, mode: "default" });
      const result = await callMountedRoute();
      expectStableGroupedSql(groupedQuery(emitted));
      expect(result.summary).toEqual(expectedSummary);
      expect(result.total).toBe(fixtures.length);
      expect(result.logs).toHaveLength(fixtures.length);
      expect(result.logs.filter((log) => log.signedIn)).toHaveLength(5);
      expect(result.logs.filter((log) => log.signedIn).every((log) => log.userName === "Synthetic User")).toBe(true);
    } finally {
      // No persistent DDL or cleanup statements, even when setup/the route fails.
      await connection?.end();
    }
  }, 30_000);
});
