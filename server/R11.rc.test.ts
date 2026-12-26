import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect, date, datetime, mysqlTable, timestamp } from "drizzle-orm/mysql-core";
import { format } from "mysql2";
import { businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { buildDailyMoneyReport, type DailyMoneyInput } from "../shared/dailyMoney";
import { databaseTimestamp } from "../shared/databaseTimestamp";

const driver = vi.hoisted(() => {
  const core = { getConnection: vi.fn() };
  return { core, pool: { pool: core, query: vi.fn() }, createPool: vi.fn(), redis: { ping: vi.fn(async () => "PONG") } };
});
vi.mock("mysql2/promise", () => ({ default: { createPool: driver.createPool.mockImplementation(() => driver.pool) } }));
vi.mock("./infrastructure/redis", () => ({ getRedis: () => driver.redis }));
vi.mock("./customerProfileGate", () => ({ assertCustomerDirectoryConfiguration: vi.fn(), customerDirectoryEnabled: () => false }));

let actualDb: typeof import("./db");
let loadDailyMoneyReport: typeof import("./dailyMoneyReport").loadDailyMoneyReport;
const pending: Array<{ connection: ReturnType<typeof connection>; callback: (error: Error | null, connection: ReturnType<typeof connection>) => void }> = [];
let reuseConnection: ReturnType<typeof connection> | undefined;
let acquisitionError: Error | null = null;
function connection() {
  return { query: vi.fn(), destroy: vi.fn(), release: vi.fn() };
}

beforeAll(async () => {
  vi.useFakeTimers();
  driver.core.getConnection.mockImplementation((callback) => {
    if (acquisitionError) return callback(acquisitionError);
    const c = reuseConnection ?? connection();
    reuseConnection = undefined;
    pending.push({ connection: c, callback });
    callback(null, c);
  });
  actualDb = await import("./db");
  ({ loadDailyMoneyReport } = await import("./dailyMoneyReport"));
  expect(driver.createPool).not.toHaveBeenCalled();
  expect(driver.redis.ping).not.toHaveBeenCalled();
});
afterAll(() => { vi.clearAllTimers(); vi.useRealTimers(); });
beforeEach(() => { pending.length = 0; reuseConnection = undefined; acquisitionError = null; });

function finishInitialization(index = 0, error: Error | null = null) {
  const call = pending[index].connection.query.mock.calls[0];
  expect(call?.[0]).toBe("SET SESSION time_zone = '+00:00'");
  call[1](error);
}

const dialect = new MySqlDialect();
const syntheticDates = mysqlTable("r11_dates", { instant: timestamp("instant"), utcDateTime: datetime("utc_datetime"), calendar: date("calendar", { mode: "string" }) });
function reportExecutor(rows: Array<Record<string, unknown>> = []) {
  const reads: Array<{ table: string; sql: string; params: unknown[] }> = [];
  const executor = {
    select: () => {
      let table = "";
      let result: Array<Record<string, unknown>> = [];
      const chain = {
        from: (value: unknown) => {
          table = dialect.sqlToQuery((value as { getSQL(): any }).getSQL()).sql.replaceAll("`", "");
          return chain;
        },
        where: (where: any) => {
          const query = dialect.sqlToQuery(where);
          reads.push({ table, ...query });
          if (table === "cash_register_transactions" && query.sql.includes(" >= ")) {
            const [storeId, start, end] = query.params as string[];
            result = rows.filter((row) => row.storeId === storeId && String(row.createdAt) >= start && String(row.createdAt) < end);
          }
          return chain;
        },
        innerJoin: () => chain,
        leftJoin: () => chain,
        orderBy: () => chain,
        groupBy: () => chain,
        limit: () => chain,
        then: (resolve: (rows: Array<Record<string, unknown>>) => unknown) => Promise.resolve(result).then(resolve),
      };
      return chain;
    },
  };
  return { executor: executor as unknown as typeof actualDb.db, reads };
}

function emptyInput(): DailyMoneyInput {
  return { date: "2026-12-31", today: "2026-12-31", generatedAt: "2026-12-31T20:00:00.000Z", storeName: "اختبار", tillDay: [], journalDay: [], journalForTill: [], tillForJournal: [], sources: {}, sessions: [], sessionTotals: [], names: {}, deferred: [], truncated: { till: false, journal: false } };
}

describe("R11 database UTC transport", () => {
  it("sets mysql2 Date serialization/parsing explicitly to UTC, independent of host TZ", () => {
    // Pool construction is intentionally lazy: import is not a DB operation.
    expect(actualDb.pool.pool).toBe(driver.core);
    expect(driver.createPool).toHaveBeenCalledTimes(1);
    expect(driver.createPool.mock.calls[0][0].timezone).toBe("Z");
    expect(driver.redis.ping).not.toHaveBeenCalled();
  });

  it.each(["UTC", "Asia/Baghdad", "America/Los_Angeles"])("serializes raw mysql2 Date parameters identically on host %s", tz => {
    const previous = process.env.TZ;
    process.env.TZ = tz;
    try {
      expect(actualDb.pool.pool).toBe(driver.core);
      const instant = new Date("2026-12-31T21:00:00.123Z");
      expect(format("SELECT ?", [instant], false, driver.createPool.mock.calls[0][0].timezone)).toBe("SELECT '2026-12-31 21:00:00.123'");
      expect(syntheticDates.instant.mapToDriverValue(instant)).toBe("2026-12-31 21:00:00.123");
      expect(syntheticDates.utcDateTime.mapFromDriverValue("2026-12-31 21:00:00.123").toISOString()).toBe(instant.toISOString());
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("preserves UTC for raw mysql2 Date parameters as well as Drizzle TIMESTAMP and DATETIME", async () => {
    // Also works when this case is run alone rather than after the options case.
    expect(actualDb.pool.pool).toBe(driver.core);
    const instant = new Date("2026-12-31T20:59:59.123Z");
    const text = "2026-12-31 20:59:59.123";
    expect(format("SELECT ?", [instant], false, driver.createPool.mock.calls[0][0].timezone)).toBe(`SELECT '${text}'`);
    expect(syntheticDates.instant.mapToDriverValue(instant)).toBe(text);
    // DATETIME has no MySQL timezone conversion: retain the application's UTC
    // date-mode convention instead of applying a Baghdad offset to its bytes.
    expect(syntheticDates.utcDateTime.mapToDriverValue(instant)).toBe(text);
    driver.pool.query.mockResolvedValueOnce([[[text, text, "2026-12-31"]], []]);
    const rows = await actualDb.db.select().from(syntheticDates);
    expect(rows[0].instant?.toISOString()).toBe(instant.toISOString());
    expect(rows[0].utcDateTime?.toISOString()).toBe(instant.toISOString());
    expect(rows[0].calendar).toBe("2026-12-31");
    const [options] = driver.pool.query.mock.calls.at(-1)!;
    for (const type of ["TIMESTAMP", "DATETIME", "DATE"]) {
      const next = vi.fn();
      expect(options.typeCast({ type, string: () => text }, next)).toBe(text);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("does not expose a new connection before the session initialization succeeds", () => {
    const acquired = vi.fn();
    actualDb.pool.pool.getConnection(acquired);
    expect(acquired).not.toHaveBeenCalled();
    finishInitialization();
    expect(acquired).toHaveBeenCalledOnce();
    expect(acquired).toHaveBeenCalledWith(null, pending[0].connection);
  });

  it("initializes each reused checkout and replacement connection after reconnect", () => {
    const acquired = vi.fn();
    actualDb.pool.pool.getConnection(acquired);
    finishInitialization();
    actualDb.pool.pool.getConnection(acquired);
    finishInitialization(1);
    expect(pending[1].connection).not.toBe(pending[0].connection);
    expect(acquired).toHaveBeenCalledTimes(2);
    // A queued checkout can reuse the very same physical connection.
    const sameConnection = pending[0].connection;
    reuseConnection = sameConnection;
    actualDb.pool.pool.getConnection(acquired);
    expect(acquired).toHaveBeenCalledTimes(2);
    expect(sameConnection.query).toHaveBeenCalledTimes(2);
    sameConnection.query.mock.calls[1][1](null);
    expect(acquired).toHaveBeenCalledTimes(3);
  });

  it("propagates connection acquisition errors without running an initializer", () => {
    acquisitionError = new Error("synthetic connect failure");
    const acquired = vi.fn();
    actualDb.pool.pool.getConnection(acquired);
    expect(acquired).toHaveBeenCalledOnce();
    expect(acquired.mock.calls[0][0]).toBe(acquisitionError);
    expect(pending).toHaveLength(0);
  });

  it("destroys a connection and propagates failure instead of querying in an unknown timezone", () => {
    const acquired = vi.fn();
    actualDb.pool.pool.getConnection(acquired);
    const error = new Error("synthetic timezone setup failure");
    finishInitialization(0, error);
    expect(pending[0].connection.destroy).toHaveBeenCalledOnce();
    expect(acquired.mock.calls[0][0]).toBe(error);
    expect(acquired.mock.calls.some(([err]) => err === null)).toBe(false);
  });

  it("rejects synchronous UTC setup failure even when disposal throws, preserving the original error", () => {
    const c = connection();
    const error = new Error("synthetic synchronous timezone failure");
    c.query.mockImplementationOnce(() => { throw error; });
    c.destroy.mockImplementationOnce(() => { throw new Error("synthetic disposal failure"); });
    reuseConnection = c;
    const acquired = vi.fn();
    expect(() => actualDb.pool.pool.getConnection(acquired)).not.toThrow();
    expect(acquired).toHaveBeenCalledOnce();
    expect(acquired).toHaveBeenCalledWith(error, c);
    expect(c.destroy).toHaveBeenCalledOnce();
  });

  it("publishes an initialized checkout only once even if the driver calls setup completion twice", () => {
    const acquired = vi.fn();
    actualDb.pool.pool.getConnection(acquired);
    finishInitialization();
    pending[0].connection.query.mock.calls[0][1](new Error("late duplicate setup callback"));
    expect(acquired).toHaveBeenCalledOnce();
    expect(pending[0].connection.destroy).not.toHaveBeenCalled();
  });

  it("does not reinterpret a consumer callback exception as timezone setup failure", () => {
    const c = connection();
    const consumerError = new Error("synthetic caller failure");
    c.query.mockImplementationOnce((_sql, callback) => callback(null));
    reuseConnection = c;
    const acquired = vi.fn(() => { throw consumerError; });
    expect(() => actualDb.pool.pool.getConnection(acquired)).toThrow(consumerError);
    expect(acquired).toHaveBeenCalledOnce();
    expect(c.destroy).not.toHaveBeenCalled();
  });
});

describe("R11 Baghdad boundaries and query encoders", () => {
  it.each([
    ["2026-10-31", "2026-10-30 21:00:00.000", "2026-10-31 21:00:00.000"],
    ["2026-12-31", "2026-12-30 21:00:00.000", "2026-12-31 21:00:00.000"],
    ["2027-01-01", "2026-12-31 21:00:00.000", "2027-01-01 21:00:00.000"],
    ["2028-02-29", "2028-02-28 21:00:00.000", "2028-02-29 21:00:00.000"],
  ])("queries %s exactly once in UTC while preserving DATE columns and store scope", async (date, start, end) => {
    const { executor, reads } = reportExecutor();
    const report = await loadDailyMoneyReport({ executor, storeId: "store-a", storeName: "متجر", date, now: businessDayStartUtc(date) });
    const till = reads.find((r) => r.table === "cash_register_transactions")!;
    expect(till.params).toEqual(["store-a", start, end]);
    expect(till.sql).toContain(" >= ");
    expect(till.sql).toContain(" < ");
    expect(reads.find((r) => r.table === "journal_entries")!.params).toEqual(["store-a", date]);
    expect(reads.find((r) => r.table === "hr_advances")!.params.slice(0, 3)).toEqual(["store-a", start, end]);
    expect(report.isToday).toBe(true);
  });

  it("includes evening cash, excludes the next Baghdad midnight and other stores", async () => {
    const common = { storeId: "store-a", userId: "", sessionId: "", transactionType: "deposit", direction: "in", amountIQD: 1000, amountUSD: 0 };
    const rows = [
      { ...common, id: "before", createdAt: "2026-12-30 20:59:59.999" },
      { ...common, id: "midnight", createdAt: "2026-12-30 21:00:00.000" },
      { ...common, id: "evening", createdAt: "2026-12-31 20:59:59.999" },
      { ...common, id: "tomorrow", createdAt: "2026-12-31 21:00:00.000" },
      { ...common, id: "other-store", storeId: "store-b", createdAt: "2026-12-31 20:30:00.000" },
    ];
    const { executor } = reportExecutor(rows);
    const report = await loadDailyMoneyReport({ executor, storeId: "store-a", storeName: "اختبار", date: "2026-12-31", now: new Date("2026-12-31T20:59:59Z") });
    expect(report.movements.map((r) => r.id)).toEqual(["midnight", "evening"]);
    expect(report.totals.cash.inIQD).toBe(2000);
  });

  it("keeps monthly and annual timestamp ranges adjacent without adding a second offset", () => {
    expect(businessDayStartUtc("2026-12-01").toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(businessDayEndUtcExclusive("2026-12-31").getTime()).toBe(businessDayStartUtc("2027-01-01").getTime());
    expect(businessDayStartUtc("2026-01-01").toISOString()).toBe("2025-12-31T21:00:00.000Z");
    expect(businessDate(new Date("2026-12-31T20:59:59.999Z"))).toBe("2026-12-31");
    expect(businessDate(new Date("2026-12-31T21:00:00.000Z"))).toBe("2027-01-01");
    const c = actualDb.schema.cashRegisterTransactions.createdAt;
    const instant = new Date("2026-12-31T20:59:59.999Z");
    expect(c.mapToDriverValue(instant)).toBe("2026-12-31 20:59:59.999");
    expect(c.mapFromDriverValue("2026-12-31 20:59:59.999").toISOString()).toBe(instant.toISOString());
  });
});

describe("R11 raw database report timestamps", () => {
  it("preserves Date instants and rejects invalid timestamp input", () => {
    const instant = new Date("2026-12-31T20:59:59.123Z");
    expect(databaseTimestamp(instant)).toBe(instant);
    expect(databaseTimestamp(null)).toBeNull();
    expect(databaseTimestamp("not-a-time")).toBeNull();
    expect(databaseTimestamp(new Date(Number.NaN))).toBeNull();
    expect(databaseTimestamp("2026-12-31 20:59:59.123456")?.toISOString()).toBe(instant.toISOString());
  });

  it.each(["UTC", "Asia/Baghdad", "America/Los_Angeles"])("does not reinterpret UTC SQL timestamps in host timezone %s", (tz) => {
    const previous = process.env.TZ;
    process.env.TZ = tz;
    try {
      const input = emptyInput();
      input.tillDay = [{ id: "raw", sessionId: "", userId: "", transactionType: "deposit", direction: "in", amountIQD: 1, amountUSD: 0, createdAt: "2026-12-31 20:59:59.000" }];
      expect(buildDailyMoneyReport(input).movements[0].at).toBe("2026-12-31T20:59:59.000Z");
      input.tillDay[0].createdAt = "2026-12-31T23:59:59.000+03:00";
      expect(buildDailyMoneyReport(input).movements[0].at).toBe("2026-12-31T20:59:59.000Z");
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});
