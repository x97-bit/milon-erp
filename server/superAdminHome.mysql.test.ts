import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import * as schema from "../drizzle/schema";
import {
  businessDate,
  addBusinessDays,
  businessDayStartUtc,
} from "../shared/businessDate";
import { and, eq, gte, sql } from "drizzle-orm";
import { describe, it, expect } from "vitest";
import {
  homePeriod,
  readHomeOverview,
  readHomeSalesTrend,
} from "./superAdminHome";
import superjson from "superjson";
import { transformSync } from "esbuild";
const ROOT = "/home/ubuntu/xm-renewal-lab-20261209/continuation";
const SOCKET = `${ROOT}/mysql/m.sock`;
const now = new Date("2026-12-09T22:15:00Z");
const period = homePeriod(30, now);

describe.skipIf(process.env.XM_ISOLATED_HOME_TEST !== "1")("B4 home isolated socket MySQL and measured same-fixture baseline", () => {
  it("uses half-open Baghdad bounds, zero-fills only success, preserves last day, and measures actual functions", async () => {
    const ready = readFileSync(`${ROOT}/mysql/READY`, "utf8");
    expect(ready).toContain(SOCKET);
    expect(ready).toContain("skip_networking=1");
    const control = mysql.createPool({
      socketPath: SOCKET,
      user: "root",
      connectionLimit: 1,
    });
    const [settings] = await control.query(
      "SELECT @@socket AS socket, @@skip_networking AS offline, @@session.time_zone AS timezone",
    );
    expect((settings as any[])[0].socket).toBe(SOCKET);
    expect(Number((settings as any[])[0].offline)).toBe(1);
    await control.query("CREATE DATABASE IF NOT EXISTS xm_home_lab");
    await control.end();
    const pool = mysql.createPool({
      socketPath: SOCKET,
      user: "root",
      database: "xm_home_lab",
      connectionLimit: 4,
      timezone: "Z",
    });
    const connections = new Set<any>();
    pool.on("connection", (connection) => connections.add(connection));
    const wire = () =>
      Array.from(connections).reduce(
        (n, c) => n + (c.stream?.bytesRead ?? 0),
        0,
      );
    let queryCount = 0;
    const database = drizzle(pool, {
      schema,
      mode: "default",
      logger: {
        logQuery() {
          queryCount++;
        },
      },
    });
    try {
      await pool.query("SET time_zone = '+00:00'");
      // Minimal synthetic schema; no migrations, foreign customer rows or default connection.
      for (const ddl of [
        "CREATE TABLE IF NOT EXISTS stores (id VARCHAR(64) PRIMARY KEY, is_active BOOLEAN NOT NULL, created_at TIMESTAMP NOT NULL)",
        "CREATE TABLE IF NOT EXISTS users (id VARCHAR(64) PRIMARY KEY)",
        "CREATE TABLE IF NOT EXISTS inventory (id VARCHAR(64) PRIMARY KEY)",
        "CREATE TABLE IF NOT EXISTS subscriptions (id VARCHAR(64) PRIMARY KEY, status VARCHAR(20))",
        "CREATE TABLE IF NOT EXISTS sales (id VARCHAR(64) PRIMARY KEY, saleDate VARCHAR(10), status VARCHAR(20), totalPriceDinar INT, totalPriceUSD INT)",
      ])
        await pool.query(ddl);
      const before = readFileSync(
        resolve(ROOT, "../source/server/superAdminRouter.ts"),
        "utf8",
      );
      // Execute the immutable baseline's exact procedure bodies, injected only with this lab DB.
      const overviewBody = before
        .slice(
          before.indexOf("overview: superAdminProcedure.query(async () => {") +
            "overview: superAdminProcedure.query(async () => {".length,
          before.indexOf("  // ==================== BACKUP MONITORING"),
        )
        .replace(/\}\),\s*$/, "");
      const trendBody = before
        .slice(
          before.indexOf(
            ".query(async ({ input }) => {",
            before.indexOf("  salesTrend:"),
          ) + ".query(async ({ input }) => {".length,
          before.indexOf(
            "  // ==================== STORES",
            before.indexOf("  salesTrend:"),
          ),
        )
        .replace(/\}\),\s*$/, "");
      const AsyncFunction = Object.getPrototypeOf(
        async function () {},
      ).constructor;
      const injected = {
        db: database,
        ...schema,
        sql,
        eq,
        and,
        gte,
        businessDate: (at?: Date) => businessDate(at ?? now),
        addBusinessDays,
      };
      const jsBody = (body: string) =>
        transformSync(`async function baseline() {${body}}`, {
          loader: "ts",
          target: "es2022",
        })
          .code.replace(/^async function baseline\(\) \{/, "")
          .replace(/\}\s*$/, "");
      const baselineOverview = new AsyncFunction(
        ...Object.keys(injected),
        jsBody(overviewBody),
      ).bind(null, ...Object.values(injected));
      const baselineTrend = new AsyncFunction(
        ...Object.keys(injected),
        "input",
        jsBody(trendBody),
      ).bind(null, ...Object.values(injected), { days: 30 });
      async function fixture(storesCount: number) {
        for (const table of [
          "stores",
          "users",
          "inventory",
          "subscriptions",
          "sales",
        ])
          await pool.query(`DELETE FROM ${table}`);
        const storeRows = Array.from({ length: storesCount }, (_, i) => [
          `fixture-${i}`,
          i % 2 === 0,
          new Date(period.startInstant.getTime() + i * 1000),
        ]);
        // Crosses UTC midnight at Baghdad day boundary and excludes timestamps later today.
        storeRows[0][2] = period.startInstant;
        await pool.query(
          "INSERT INTO stores (id,is_active,created_at) VALUES ?",
          [storeRows],
        );
        await pool.query("INSERT INTO stores VALUES ?", [
          [
            [
              "outside-before",
              1,
              new Date(period.startInstant.getTime() - 1000),
            ],
            ["today-past", 1, new Date(now.getTime() - 1000)],
            ["today-future", 1, new Date(now.getTime() + 1000)],
            ["next-day", 1, businessDayStartUtc(period.endDayExclusive)],
          ],
        ]);
        await pool.query("INSERT INTO users VALUES ?", [
          Array.from({ length: 300 }, (_, i) => [`user-${i}`]),
        ]);
        await pool.query("INSERT INTO inventory VALUES ('synthetic-item')");
        await pool.query("INSERT INTO subscriptions VALUES ?", [
          Array.from({ length: 210 }, (_, i) => [`sub-${i}`, "active"]),
        ]);
        await pool.query("INSERT INTO sales VALUES ?", [
          [
            ["before", addBusinessDays(period.startDay, -1), "posted", 5, 0],
            ["first", period.startDay, "posted", 20, 1],
            ["last", businessDate(now), "posted", 40, 2],
            ["future", period.endDayExclusive, "posted", 500, 9],
            ["voided", businessDate(now), "voided", 600, 9],
          ],
        ]);
      }
      await fixture(10);
      const result = await readHomeSalesTrend(database, 30, now);
      expect(result.dailySales).toHaveLength(30);
      expect(result.newStores).toHaveLength(30);
      expect(result.dailySales[0]).toMatchObject({
        date: period.startDay,
        count: 1,
        totalDinar: 20,
      });
      expect(result.dailySales.at(-1)).toMatchObject({
        date: "2026-12-10",
        count: 1,
        totalDinar: 40,
      });
      expect(result.dailySales[1].count).toBe(0);
      expect(result.newStores[0].count).toBe(10);
      expect(result.newStores.at(-1)?.count).toBe(1);
      expect(result.period.endDayExclusive).toBe("2026-12-11");
      const overview = await readHomeOverview(database, now);
      expect(overview.totalSales).toBe(3);
      expect(overview.totalRevenueDinar).toBe(65);
      expect(overview.recentSalesWeek).toBe(1);
      expect(overview.activeSubscriptions).toBe(210);
      const evidence: any = {
        scope:
          "Local MySQL private socket. 30 serial samples per fixture/path after one warmup; exact immutable B2 procedure bodies vs new actual functions. UI render and HTTP excluded. DB wire bytesRead and serialized superjson response bytes measured; no modeled counts.",
        now: now.toISOString(),
        fixtures: [],
      };
      const p95 = (values: number[]) =>
        [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
      for (const size of [10, 100]) {
        await fixture(size);
        const paths: any[] = [];
        for (const name of ["before", "after"]) {
          const read = async () => {
            const start = performance.now();
            let first = 0;
            let data;
            if (name === "before") {
              const metrics = await baselineOverview();
              first = performance.now() - start;
              const charts = await baselineTrend();
              data = { metrics, charts };
            } else {
              const useful = (value: unknown) => {
                if (!first) first = performance.now() - start;
                return value;
              };
              const [metrics, charts] = await Promise.all([
                readHomeOverview(database, now).then(useful),
                readHomeSalesTrend(database, 30, now).then(useful),
              ]);
              data = { metrics, charts };
            }
            return {
              firstUsefulReadMs: first,
              totalMs: performance.now() - start,
              responseBytes: Buffer.byteLength(
                JSON.stringify(superjson.serialize(data)),
              ),
            };
          };
          await read();
          const samples = [];
          for (let n = 0; n < 30; n++) {
            queryCount = 0;
            const bytes = wire();
            const sample = await read();
            samples.push({
              ...sample,
              queryCount,
              dbWireBytes: wire() - bytes,
            });
          }
          paths.push({
            name,
            samples,
            p95FirstUsefulReadMs: p95(samples.map((s) => s.firstUsefulReadMs)),
            p95TotalMs: p95(samples.map((s) => s.totalMs)),
            queryCounts: [...new Set(samples.map((s) => s.queryCount))],
            responseBytes: samples[0].responseBytes,
            dbWireBytesRange: [
              Math.min(...samples.map((s) => s.dbWireBytes)),
              Math.max(...samples.map((s) => s.dbWireBytes)),
            ],
          });
        }
        evidence.fixtures.push({
          nominalStores: size,
          actualStores: size + 4,
          subscriptions: 210,
          paths,
        });
        console.log(`Measured fixture ${size}: completed 60 serial samples`);
      }
      writeFileSync(
        `${ROOT}/evidence/home/performance.json`,
        JSON.stringify(evidence, null, 2) + "\n",
      );
      await pool.query("RENAME TABLE sales TO home_sales_unavailable");
      try {
        await expect(readHomeSalesTrend(database, 30, now)).rejects.toThrow();
      } finally {
        await pool.query("RENAME TABLE home_sales_unavailable TO sales");
      }
      writeFileSync(
        `${ROOT}/evidence/home/fixture-summary.json`,
        JSON.stringify(
          {
            period: result.period,
            first: result.dailySales[0],
            last: result.dailySales.at(-1),
            zeroDay: result.dailySales[1],
            storeFirst: result.newStores[0],
            storeLast: result.newStores.at(-1),
            overview,
            settings,
          },
          null,
          2,
        ) + "\n",
      );
    } finally {
      await pool.end();
    }
  }, 30000);
});
