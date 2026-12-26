import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect, QueryBuilder } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import {
  classifySeverity,
  parseUserAgent,
} from "../shared/securityEventInsight";
import * as snapshotCapability from "./v4infraReadSnapshot";

/**
 * SEC-F2: the super-admin security log must tell a real attack apart from a
 * signed-in shop user whose request was rejected, and from events written by
 * the old over-eager SQL rule (ids containing "--"). It must also show a
 * readable device, filter by IP/user/category and offer audited actions.
 */
const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  selectDistinct: vi.fn(),
  transaction: vi.fn(),
  logAuditEvent: vi.fn(),
  revokePrincipalSessions: vi.fn(),
  clearPrincipalCache: vi.fn(),
  forbiddenWrite: vi.fn(() => { throw new Error("Audit snapshot attempted a write or raw SQL"); }),
}));
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    selectDistinct: mocks.selectDistinct,
    transaction: mocks.transaction,
  },
  queryCache: { invalidate: vi.fn() },
}));
vi.mock("./auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth")>()),
  logAuditEvent: mocks.logAuditEvent,
  revokePrincipalSessions: mocks.revokePrincipalSessions,
}));
vi.mock("./trpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./trpc")>()),
  clearPrincipalCache: mocks.clearPrincipalCache,
}));
vi.mock("./scheduledBackup", () => ({ assessRestoreDrillHealth: vi.fn() }));
vi.mock("./agentSubscriptionPlans", () => ({
  quoteApprovedAgentSubscription: vi.fn(),
}));
const { superAdminRouter } = await import("./superAdminRouter");
const { getBlockedIPs, unblockIP } = await import("./middleware/security");

const actualSelectOnlySnapshot = snapshotCapability.selectOnlySnapshot;
const readCapability = vi.spyOn(snapshotCapability, "selectOnlySnapshot");
const dialect = new MySqlDialect();
const ADMIN_IP = "203.0.113.9";
const context = {
  // No headers: createCaller is the internal path (no live HTTP principal lookup).
  req: { socket: { remoteAddress: ADMIN_IP } } as any,
  res: {} as any,
  user: {
    userId: "synthetic-platform-admin",
    storeId: "platform",
    role: "admin" as const,
    name: "Synthetic Admin",
  },
};
const caller = () => superAdminRouter.createCaller(context as any);

// The exact production request shape (synthetic ids): 28 nanoid ids, one with "--".
const ids = Array.from({ length: 28 }, (_, i) =>
  i === 22
    ? "k5HNhyb2--TMD6AJsljYk"
    : `synthId${String(i).padStart(2, "0")}AbCdEfGhIjKl`,
);
const manualFlagsUrl = `/api/trpc/existingStock.manualFlags?input=${encodeURIComponent(JSON.stringify({ json: { inventoryIds: ids } }))}`;
const injectionUrl = `/api/trpc/inventory.search?input=${encodeURIComponent(JSON.stringify({ json: { q: "x' OR '1'='1" } }))}`;
const EDGE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0";

type Recorded = {
  table: string;
  fields: string[];
  where?: unknown;
  distinct: boolean;
  inTransaction: boolean;
  limit?: number;
  executed?: boolean;
};
let recorded: Recorded[];
let auditRows: any[];
let userLookup: any[];
let revokeTarget: any[];

// This is an in-memory transport, not a DB connection. Use Drizzle's real query
// builder so embedded username subqueries and parameterized predicates remain real.
function builder(
  fields: Record<string, unknown> | undefined,
  distinct: boolean,
  snapshot = auditRows,
  inTransaction = false,
) {
  const entry: Recorded = {
    table: "",
    fields: fields ? Object.keys(fields) : [],
    distinct,
    inTransaction,
  };
  recorded.push(entry);
  const queries = new QueryBuilder();
  let query: any = distinct
    ? queries.selectDistinct(fields as any)
    : queries.select(fields as any);
  const resolve = () => {
    entry.executed = true;
    const { sql, params } = whereSql(entry);
    if (entry.table === "users") {
      if (entry.fields.includes("storeId")) return revokeTarget;
      return userLookup.filter((user) => params.includes(user.openId));
    }
    if (entry.table === "stores")
      return [{ id: "s-lamsa", name: "Synthetic Store" }];
    expect(entry.table).toBe("audit_log");
    // Evaluate the emitted base predicates, then the stable (createdAt,id) cursor.
    const bindings = (pattern: RegExp) =>
      [...sql.matchAll(pattern)].map((match) => ({
        operator: match[1],
        value: params[(sql.slice(0, match.index).match(/\?/g) ?? []).length],
      }));
    const dates = bindings(/`audit_log`.`created_at` (>=|<|=) \?/g);
    let rows = snapshot.filter((log) =>
      dates
        .slice(0, 3)
        .every(({ operator, value }) =>
          operator === ">="
            ? log.createdAt >= new Date(value as string)
            : log.createdAt < new Date(value as string),
        ),
    );
    for (const [column, property] of [
      ["store_id", "storeId"],
      ["action", "action"],
      ["user_id", "userId"],
    ]) {
      const equal = bindings(
        new RegExp(`\u0060audit_log\u0060.\u0060${column}\u0060 (=) \\?`, "g"),
      );
      if (equal.length)
        rows = rows.filter((log) => log[property] === equal[0].value);
    }
    const ip = /`audit_log`.`ip_address` in \((\?, \?)\)/.exec(sql);
    if (ip) {
      const index = (sql.slice(0, ip.index).match(/\?/g) ?? []).length;
      rows = rows.filter((log) =>
        params.slice(index, index + 2).includes(log.ipAddress),
      );
    }
    if (sql.includes("select `openId` from `users`")) {
      const escapedPrefix = params.find(
        (value) => typeof value === "string" && value.endsWith("%"),
      ) as string;
      const prefix = escapedPrefix.slice(0, -1).replace(/\\([\\%_])/g, "$1");
      const matching = userLookup.filter((user) =>
        [user.username, user.displayName, user.name].some((name) =>
          name?.startsWith(prefix),
        ),
      );
      rows = rows.filter((log) =>
        matching.some((user) => user.openId === log.userId),
      );
    }
    if (dates.length > 3) {
      const cursorDate = new Date(dates[3].value as string);
      const cursorId = bindings(/`audit_log`.`id` (<) \?/g)[0].value as string;
      rows = rows.filter(
        (log) =>
          log.createdAt < cursorDate ||
          (log.createdAt.getTime() === cursorDate.getTime() &&
            log.id < cursorId),
      );
    }
    return rows
      .slice()
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          (a.id === b.id ? 0 : a.id < b.id ? 1 : -1),
      )
      .slice(0, entry.limit);
  };
  const chain: any = {
    from(table: any) {
      entry.table = getTableName(table);
      query = query.from(table);
      return chain;
    },
    where(clause: unknown) {
      entry.where = clause;
      query = query.where(clause);
      return chain;
    },
    orderBy(...clauses: any[]) {
      query = query.orderBy(...clauses);
      return chain;
    },
    limit(limit: number) {
      entry.limit = limit;
      query = query.limit(limit);
      return chain;
    },
    getSQL() {
      return query.getSQL();
    },
    then(onFulfilled: any, onRejected: any) {
      return Promise.resolve(resolve()).then(onFulfilled, onRejected);
    },
  };
  return chain;
}
const whereSql = (entry: Recorded | undefined) =>
  entry?.where
    ? dialect.sqlToQuery(entry.where as any)
    : { sql: "", params: [] as unknown[] };
const auditListQuery = () =>
  recorded.find(
    (r) => r.table === "audit_log" && r.fields.length === 0 && !r.distinct,
  );
const audited = (action: string) =>
  mocks.logAuditEvent.mock.calls
    .map(([event]) => event)
    .filter((event) => event.action === action);

const row = (over: Partial<any>) => ({
  id: over.id ?? "row",
  storeId: null,
  userId: null,
  action: "security_blocked",
  resource: null,
  resourceId: null,
  details: null,
  ipAddress: "169.224.13.229",
  userAgent: EDGE_UA,
  createdAt: new Date("2026-11-27T10:00:00Z"),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  readCapability.mockImplementation(transaction => {
    const reader = actualSelectOnlySnapshot(transaction);
    expect(Object.keys(reader)).toEqual(["select"]);
    expect(Object.isFrozen(reader)).toBe(true);
    for (const key of ["insert", "update", "delete", "execute", "transaction", "rollback", "$client"])
      expect(key in reader).toBe(false);
    return reader;
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T15:00:00Z"));
  recorded = [];
  userLookup = [
    {
      openId: "u-ali",
      displayName: "Synthetic Ali",
      username: "synthetic_ali",
      name: null,
      role: "store_admin",
    },
  ];
  revokeTarget = [];
  mocks.select.mockImplementation((fields?: Record<string, unknown>) =>
    builder(fields, false),
  );
  mocks.selectDistinct.mockImplementation((fields?: Record<string, unknown>) =>
    builder(fields, true),
  );
  mocks.transaction.mockImplementation(
    async (run: (tx: any) => Promise<unknown>, options: unknown) => {
      // TiDB-compatible BEGIN; READ ONLY SQL was replaced by a frozen,
      // independently verified SELECT capability, not a writable tx cast.
      expect(options).toEqual({
        isolationLevel: "repeatable read",
      });
      const snapshot = auditRows.map((log) => ({ ...log }));
      return run({
        select: (fields?: Record<string, unknown>) =>
          builder(fields, false, snapshot, true),
        insert: mocks.forbiddenWrite, update: mocks.forbiddenWrite,
        delete: mocks.forbiddenWrite, execute: mocks.forbiddenWrite,
        transaction: mocks.forbiddenWrite, rollback: mocks.forbiddenWrite,
      });
    },
  );
  mocks.logAuditEvent.mockResolvedValue(undefined);
  mocks.revokePrincipalSessions.mockResolvedValue(Date.now());
  mocks.clearPrincipalCache.mockResolvedValue(undefined);
  for (const entry of getBlockedIPs()) unblockIP(entry.ip);
  auditRows = [
    // Recorded by the OLD rule before SEC-F1, no session attribution yet.
    row({
      id: "legacy-false",
      details: JSON.stringify({
        threat: "sql_injection",
        location: "query.input",
        url: manualFlagsUrl,
      }),
    }),
    // Signed-in shop user whose request the CURRENT rule still rejects.
    row({
      id: "user-rejected",
      userId: "u-ali",
      storeId: "s-lamsa",
      details: JSON.stringify({
        threat: "sql_injection",
        location: "query.input",
        url: injectionUrl,
        signedIn: true,
      }),
    }),
    // Anonymous probe the current rule still rejects.
    row({
      id: "probe",
      ipAddress: "193.47.62.31",
      userAgent: "curl/8.4.0",
      details: JSON.stringify({
        threat: "path_traversal",
        location: "url",
        url: "/a/../config",
      }),
    }),
    row({
      id: "failed",
      action: "login_failed",
      ipAddress: "37.238.4.77",
      details: JSON.stringify({ reason: "invalid_password" }),
    }),
    row({
      id: "ok",
      action: "login_success",
      userId: "u-ali",
      storeId: "s-lamsa",
      details: JSON.stringify({ role: "store_admin" }),
    }),
  ];
});
afterEach(() => {
  expect(mocks.forbiddenWrite).not.toHaveBeenCalled();
  for (const [transaction] of readCapability.mock.calls) {
    expect(transaction).toHaveProperty("select");
    expect(transaction).toHaveProperty("execute", mocks.forbiddenWrite);
  }
  vi.useRealTimers();
});

describe("SEC-F2 security log insight", () => {
  it("labels each row: old-rule false positive, signed-in rejection, real attack, sign-in failure, normal", async () => {
    const result: any = await caller().getAuditLog({ page: 1, limit: 50 });
    const byId = Object.fromEntries(
      result.logs.map((log: any) => [log.id, log]),
    );
    expect(byId["legacy-false"].severity).toBe("false_positive");
    expect(byId["legacy-false"].rescan).toBe("now_allowed");
    expect(byId["legacy-false"].signedIn).toBe(false);
    expect(byId["user-rejected"].severity).toBe("user_rejected");
    expect(byId["user-rejected"].rescan).toBe("still_blocked");
    expect(byId["user-rejected"].userName).toBe("Synthetic Ali");
    expect(byId["user-rejected"].storeName).toBe("Synthetic Store");
    expect(byId["probe"].severity).toBe("attack");
    expect(byId["probe"].device.kind).toBe("bot");
    expect(byId["failed"].severity).toBe("signin_failure");
    expect(byId["ok"].severity).toBe("normal");
    expect(byId["ok"].device).toMatchObject({
      browser: "Edge",
      browserVersion: "158",
      os: "Windows 10/11",
      kind: "desktop",
      label: "Edge 158 · Windows 10/11",
    });
    expect(byId["legacy-false"].identityState).toBe("unknown");
    expect(byId["user-rejected"].identityState).toBe("authenticated");
    expect(result).toMatchObject({
      total: 5,
      page: 1,
      limit: 50,
      filterScope: {
        category: "all",
        startDate: "2026-11-21",
        endDate: "2026-11-27",
      },
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(readCapability).toHaveBeenCalledTimes(1);
    expect(
      recorded
        .filter((entry) => entry.executed)
        .every((entry) => entry.inTransaction),
    ).toBe(true);
  });

  it("summarises the range without counting re-checked false positives as attacks", async () => {
    const result: any = await caller().getAuditLog({
      startDate: "2026-11-20",
      endDate: "2026-11-27",
    });
    expect(result.summary).toEqual({
      startDate: "2026-11-20",
      endDate: "2026-11-27",
      defaultedStart: false,
      attacks: 1, // Only the still-blocked anonymous probe; never the old false alarm.
      userRejected: 1,
      falsePositives: 1,
      signinFailures: 1,
      signinSuccesses: 1,
      adminActions: 0,
      rescanPartial: false,
    });
    expect(result.total).toBe(result.logs.length);
    expect(result.actions).toEqual([
      "login_failed",
      "login_success",
      "security_blocked",
    ]);
    expect(
      recorded.filter((entry) => entry.table === "audit_log" && entry.executed),
    ).toHaveLength(1);
  });

  it("filters by exact IP including its IPv4-mapped form, by category and by user id", async () => {
    auditRows.push(
      row({
        id: "mapped",
        userId: "u-ali",
        ipAddress: "::ffff:169.224.13.229",
        action: "scanner_blocked",
      }),
    );
    const result = await caller().getAuditLog({
      ip: "::ffff:169.224.13.229",
      category: "threats",
      userId: "u-ali",
    });
    const { sql, params } = whereSql(auditListQuery());
    expect(params).toEqual(
      expect.arrayContaining([
        "169.224.13.229",
        "::ffff:169.224.13.229",
        "u-ali",
      ]),
    );
    expect(sql).toContain("`audit_log`.`ip_address` in");
    expect(result.logs.map((log) => log.id)).toEqual([
      "user-rejected",
      "mapped",
    ]);
    expect(result.total).toBe(2);
    expect(result.summary).toMatchObject({
      attacks: 1,
      userRejected: 1,
      falsePositives: 0,
      signinSuccesses: 1,
    });
    expect(result.logs.some((log) => log.action === "login_success")).toBe(
      false,
    );
    await expect(
      caller().getAuditLog({ ip: "169.224.13.229; DROP" } as any),
    ).rejects.toThrow();
  });

  it("resolves a username prefix to accounts and returns an empty page when nobody matches", async () => {
    const empty: any = await caller().getAuditLog({ user: "no_such_user" });
    expect(empty).toMatchObject({ logs: [], total: 0 });
    expect(empty.summary).toMatchObject({
      attacks: 0,
      userRejected: 0,
      falsePositives: 0,
      signinSuccesses: 0,
    });

    recorded = [];
    userLookup[0].username = "ali_%literal";
    userLookup.push({
      openId: "wildcard-decoy",
      username: "ali_XX",
      displayName: null,
      name: null,
    });
    auditRows.push(
      row({
        id: "wildcard-decoy-row",
        userId: "wildcard-decoy",
        action: "login_success",
      }),
    );
    const result = await caller().getAuditLog({ user: "ali_%" });
    const lookup = recorded.find(
      (r) => r.table === "users" && r.fields.length === 1,
    );
    expect(whereSql(lookup).params).toContain("ali\\_\\%%");
    expect(whereSql(auditListQuery()).sql).toContain(
      "select `openId` from `users`",
    );
    expect(whereSql(auditListQuery()).params).toContain("ali\\_\\%%");
    expect(lookup?.limit).toBeUndefined(); // No first-50-account cap or eager identity lookup.
    expect(lookup?.executed).toBeUndefined();
    expect(result.logs.map((log) => log.id)).toEqual(["user-rejected", "ok"]);
    expect(result.total).toBe(2);
  });

  it("uses inclusive Baghdad days, excludes future rows, and rejects impossible or reversed ranges before reading", async () => {
    vi.setSystemTime(new Date("2026-11-27T22:30:00Z")); // Already November 28 in Baghdad.
    auditRows = [
      row({
        id: "before",
        action: "login_success",
        createdAt: new Date("2026-11-27T20:59:59.999Z"),
      }),
      row({
        id: "start",
        action: "login_success",
        createdAt: new Date("2026-11-27T21:00:00Z"),
      }),
      row({
        id: "now",
        action: "login_success",
        createdAt: new Date("2026-11-27T22:30:00Z"),
      }),
      row({
        id: "future",
        action: "login_success",
        createdAt: new Date("2026-11-27T22:30:00.001Z"),
      }),
      row({
        id: "end",
        action: "login_success",
        createdAt: new Date("2026-11-28T20:59:59.999Z"),
      }),
      row({
        id: "next-day",
        action: "login_success",
        createdAt: new Date("2026-11-28T21:00:00Z"),
      }),
    ];
    const current = await caller().getAuditLog({
      startDate: "2026-11-28",
      endDate: "2026-11-28",
    });
    expect(current.logs.map((log) => log.id)).toEqual(["now", "start"]);
    expect(current.summary.signinSuccesses).toBe(2);
    vi.setSystemTime(new Date("2026-11-29T00:00:00Z"));
    const fullDay = await caller().getAuditLog({
      startDate: "2026-11-28",
      endDate: "2026-11-28",
    });
    expect(fullDay.logs.map((log) => log.id)).toEqual([
      "end",
      "future",
      "now",
      "start",
    ]);
    const transactions = mocks.transaction.mock.calls.length;
    await expect(
      caller().getAuditLog({ startDate: "2026-02-30" }),
    ).rejects.toThrow(/Invalid audit period/);
    await expect(
      caller().getAuditLog({ startDate: "2026-11-29", endDate: "2026-11-28" }),
    ).rejects.toThrow(/Invalid audit period/);
    expect(mocks.transaction).toHaveBeenCalledTimes(transactions);
  });

  it("rescans every chunk with a stable date/id keyset so exact false-alarm counts and final pages agree", async () => {
    auditRows = Array.from({ length: 2201 }, (_, index) =>
      row({
        id: `fp-${String(index).padStart(4, "0")}`,
        details: JSON.stringify({
          threat: "sql_injection",
          location: "query.input",
          url: manualFlagsUrl,
        }),
      }),
    );
    auditRows.push(row({ id: "real-probe", action: "scanner_blocked" }));
    const last = await caller().getAuditLog({
      category: "false_positives",
      page: 45,
      limit: 50,
    });
    expect(last.total).toBe(2201);
    expect(last.logs.map((log) => log.id)).toEqual(["fp-0000"]);
    expect(last.summary).toMatchObject({
      attacks: 1,
      falsePositives: 2201,
      rescanPartial: false,
    });
    const reads = recorded.filter(
      (entry) => entry.table === "audit_log" && entry.executed,
    );
    expect(reads).toHaveLength(5);
    expect(
      reads.every((entry) => entry.inTransaction && entry.limit === 500),
    ).toBe(true);
    expect(whereSql(reads[1]).sql).toContain("`audit_log`.`id` < ?");
    expect(whereSql(reads[1]).params).toContain("fp-1702");
    const beyond = await caller().getAuditLog({
      category: "false_positives",
      page: 46,
      limit: 50,
    });
    expect(beyond).toMatchObject({
      logs: [],
      total: 2201,
      summary: { attacks: 1, falsePositives: 2201, rescanPartial: false },
    });
  });

  it("does not promote a historical signed-in claim or a missing account name into verified identity", async () => {
    auditRows = [
      row({
        id: "claimed",
        details: JSON.stringify({
          signedIn: true,
          threat: "sql_injection",
          url: injectionUrl,
        }),
      }),
      row({
        id: "missing-name",
        userId: "deleted-account",
        action: "login_success",
      }),
    ];
    const result = await caller().getAuditLog();
    const claimed = result.logs.find((log) => log.id === "claimed");
    expect(claimed).toMatchObject({
      severity: "user_rejected",
      signedIn: false,
      identityState: "unknown",
      userName: null,
    });
    expect(result.logs.find((log) => log.id === "missing-name")).toMatchObject({
      signedIn: true,
      identityState: "authenticated",
      userName: null,
    });
    expect(result.summary.falsePositives).toBe(0);
  });

  it("classifies a scanner user-agent as an attack even with a session, and never trusts a missing verdict as false positive", () => {
    expect(
      classifySeverity({
        action: "scanner_blocked",
        userId: "u",
        details: { signedIn: true },
      }),
    ).toBe("attack");
    expect(
      classifySeverity({
        action: "security_blocked",
        userId: null,
        details: {},
        rescan: "not_rescannable",
      }),
    ).toBe("attack");
    expect(
      classifySeverity({
        action: "security_blocked",
        userId: null,
        details: { signedIn: true },
      }),
    ).toBe("user_rejected");
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      ),
    ).toMatchObject({ browser: "Safari", os: "iOS 18.2", kind: "mobile" });
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
      ),
    ).toMatchObject({
      browser: "Samsung Internet",
      os: "Android 14",
      kind: "mobile",
    });
    expect(parseUserAgent("")).toMatchObject({ label: "—", kind: "unknown" });
    // Scanners hiding behind a "Mozilla/5.0" prefix are named by the matched tool.
    expect(parseUserAgent("Mozilla/5.0 zgrab/0.x")).toMatchObject({
      browser: "zgrab",
      kind: "bot",
      label: "zgrab 0",
    });
    expect(
      parseUserAgent(
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      ),
    ).toMatchObject({ kind: "bot", label: "Googlebot 2" });
    expect(parseUserAgent("curl/8.4.0")).toMatchObject({
      browser: "curl",
      kind: "bot",
      label: "curl 8",
    });
  });
});

describe("v4infra audit snapshot regressions", () => {
  it("does not let concurrent audit inserts change facets, totals or later chunks of the snapshot", async () => {
    auditRows = Array.from({ length: 501 }, (_, index) => row({
      id: `snapshot-${String(index).padStart(4, "0")}`, action: "login_success",
    }));
    const snapshot = auditRows.map(log => ({ ...log }));
    let selects = 0;
    mocks.transaction.mockImplementation(async run => run({
      select: (fields?: Record<string, unknown>) => {
        if (++selects === 2) {
          auditRows[0].action = "scanner_blocked";
          auditRows.push(row({ id: "concurrent-attack", action: "scanner_blocked" }));
        }
        return builder(fields, false, snapshot, true);
      },
      insert: mocks.forbiddenWrite, update: mocks.forbiddenWrite,
      delete: mocks.forbiddenWrite, execute: mocks.forbiddenWrite,
      transaction: mocks.forbiddenWrite, rollback: mocks.forbiddenWrite,
    }));
    const result = await caller().getAuditLog({ page: 11, limit: 50 });
    expect(result.total).toBe(501);
    expect(result.logs.map(log => log.id)).toEqual(["snapshot-0000"]);
    expect(result.logs[0].action).toBe("login_success");
    expect(result.summary).toMatchObject({ signinSuccesses: 501, attacks: 0 });
    expect(auditRows).toHaveLength(502);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(readCapability).toHaveBeenCalledTimes(1);
    expect(recorded.filter(entry => entry.executed).every(entry => entry.inTransaction)).toBe(true);
  });

  it.each([
    ["2026-10-31", "2026-10-30", "2026-11-01"],
    ["2026-12-31", "2026-12-30", "2027-01-01"],
    ["2028-02-29", "2028-02-28", "2028-03-01"],
  ])("keeps inclusive Baghdad audit day %s exact through month/year boundaries", async (day, previous, next) => {
    vi.setSystemTime(new Date(`${next}T00:00:00.000Z`));
    auditRows = [
      row({ id: "before", action: "login_success", createdAt: new Date(`${previous}T20:59:59.999Z`) }),
      row({ id: "start", action: "login_success", createdAt: new Date(`${previous}T21:00:00.000Z`) }),
      row({ id: "end", action: "login_success", createdAt: new Date(`${day}T20:59:59.999Z`) }),
      row({ id: "next-day", action: "login_success", createdAt: new Date(`${day}T21:00:00.000Z`) }),
    ];
    const result = await caller().getAuditLog({ startDate: day, endDate: day });
    expect(result.logs.map(log => log.id)).toEqual(["end", "start"]);
    expect(result.total).toBe(2);
    expect(result.summary).toMatchObject({ startDate: day, endDate: day, signinSuccesses: 2 });
    expect(whereSql(auditListQuery()).params.slice(0, 2)).toEqual([`${previous} 21:00:00.000`, `${day} 21:00:00.000`]);
  });

  it("propagates a snapshot read failure instead of exposing partial totals or falling back to autocommit", async () => {
    const failure = new Error("synthetic audit snapshot read failure");
    mocks.transaction.mockImplementation(async run => run({
      select: () => { throw failure; },
      insert: mocks.forbiddenWrite, update: mocks.forbiddenWrite,
      delete: mocks.forbiddenWrite, execute: mocks.forbiddenWrite,
      transaction: mocks.forbiddenWrite, rollback: mocks.forbiddenWrite,
    }));
    await expect(caller().getAuditLog()).rejects.toThrow(failure.message);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.selectDistinct).not.toHaveBeenCalled();
    expect(mocks.logAuditEvent).not.toHaveBeenCalled();
    expect(readCapability).toHaveBeenCalledTimes(1);
  });
});

describe("SEC-F2 audited super-admin security actions", () => {
  it("blocks a public IP manually, lists it, audits it, then unblocks it", async () => {
    const blocked = await caller().blockIpAddress({
      ip: "::ffff:193.47.62.31",
      hours: 24,
    });
    expect(blocked.ip).toBe("193.47.62.31");
    const list = await caller().listBlockedIps();
    expect(list).toEqual([
      expect.objectContaining({ ip: "193.47.62.31", manual: true }),
    ]);
    expect(audited("ip_manual_blocked")).toEqual([
      expect.objectContaining({
        userId: "synthetic-platform-admin",
        ipAddress: ADMIN_IP,
        details: expect.objectContaining({ ip: "193.47.62.31", hours: 24 }),
      }),
    ]);
    const unblocked = await caller().unblockIpAddress({ ip: "193.47.62.31" });
    expect(unblocked.removed).toBe(true);
    expect(await caller().listBlockedIps()).toEqual([]);
    expect(audited("ip_unblocked")).toHaveLength(1);
  });

  it("refuses to block the admin's own address, private ranges, malformed input or arbitrary durations", async () => {
    await expect(
      caller().blockIpAddress({ ip: ADMIN_IP, hours: 1 }),
    ).rejects.toThrow(/عنوانك الحالي/);
    await expect(
      caller().blockIpAddress({ ip: "192.168.1.10", hours: 1 }),
    ).rejects.toThrow(/داخلي/);
    await expect(
      caller().blockIpAddress({ ip: "127.0.0.1", hours: 1 }),
    ).rejects.toThrow(/داخلي/);
    await expect(
      caller().blockIpAddress({ ip: "user:store:id", hours: 1 }),
    ).rejects.toThrow(/غير صالح/);
    await expect(
      caller().blockIpAddress({ ip: "193.47.62.31", hours: 9999 } as any),
    ).rejects.toThrow();
    expect(getBlockedIPs()).toEqual([]);
    expect(audited("ip_manual_blocked")).toEqual([]);
  });

  it("revokes every session of a store user and audits it, but never root or the caller", async () => {
    revokeTarget = [
      { openId: "u-ali", username: "synthetic_ali", storeId: "s-lamsa" },
    ];
    await caller().revokeUserSessions({ userId: "u-ali" });
    expect(mocks.revokePrincipalSessions).toHaveBeenCalledWith("u-ali");
    expect(mocks.clearPrincipalCache).toHaveBeenCalledWith("u-ali");
    expect(audited("sessions_revoked")).toEqual([
      expect.objectContaining({
        userId: "synthetic-platform-admin",
        storeId: "s-lamsa",
        resourceId: "u-ali",
      }),
    ]);

    vi.clearAllMocks();
    revokeTarget = [
      { openId: "u-root", username: "root", storeId: "platform" },
    ];
    await expect(
      caller().revokeUserSessions({ userId: "u-root" }),
    ).rejects.toThrow(/root/);
    revokeTarget = [
      {
        openId: "synthetic-platform-admin",
        username: "admin",
        storeId: "platform",
      },
    ];
    await expect(
      caller().revokeUserSessions({ userId: "synthetic-platform-admin" }),
    ).rejects.toThrow(/جلساتك/);
    revokeTarget = [];
    await expect(
      caller().revokeUserSessions({ userId: "missing" }),
    ).rejects.toThrow(/غير موجود/);
    expect(mocks.revokePrincipalSessions).not.toHaveBeenCalled();
    expect(audited("sessions_revoked")).toEqual([]);
  });

  it("keeps every action behind the super-admin gate", async () => {
    const storeAdmin = superAdminRouter.createCaller({
      ...context,
      user: { ...context.user, role: "store_admin" },
    } as any);
    await expect(
      storeAdmin.blockIpAddress({ ip: "193.47.62.31", hours: 1 }),
    ).rejects.toThrow();
    await expect(
      storeAdmin.revokeUserSessions({ userId: "u-ali" }),
    ).rejects.toThrow();
    await expect(storeAdmin.listBlockedIps()).rejects.toThrow();
    expect(getBlockedIPs()).toEqual([]);
  });
});
