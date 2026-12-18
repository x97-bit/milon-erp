import { and, eq, gte, lt, sql } from "drizzle-orm";
import {
  inventory,
  sales,
  stores,
  subscriptions,
  users,
} from "../drizzle/schema";
import {
  addBusinessDays,
  businessDate,
  businessDayStartUtc,
} from "../shared/businessDate";

type HomeDb = Pick<typeof import("./db").db, "select">;

/** Calendar dates are [startDay, endDayExclusive); timestamp reads also stop at now. */
export function homePeriod(days: number, now: Date) {
  const length = Math.min(366, Math.max(1, Math.trunc(days || 30)));
  const today = businessDate(now);
  const startDay = addBusinessDays(today, -(length - 1));
  return {
    startDay,
    endDayExclusive: addBusinessDays(today, 1),
    startInstant: businessDayStartUtc(startDay),
    endInstantExclusive: now,
    days: Array.from({ length }, (_, index) =>
      addBusinessDays(startDay, index),
    ),
    timeZone: "Asia/Baghdad" as const,
  };
}

export async function readHomeOverview(database: HomeDb, now = new Date()) {
  const week = homePeriod(7, now);
  // Independent bounded aggregates; no per-store queries and no financial writes.
  const [
    storeRows,
    userRows,
    salesRows,
    subscriptionRows,
    inventoryRows,
    recentRows,
  ] = await Promise.all([
    database
      .select({
        count: sql<number>`COUNT(*)`,
        active: sql<number>`COALESCE(SUM(CASE WHEN ${stores.isActive} = 1 THEN 1 ELSE 0 END), 0)`,
      })
      .from(stores),
    database.select({ count: sql<number>`COUNT(*)` }).from(users),
    database
      .select({
        count: sql<number>`COUNT(*)`,
        totalDinar: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)`,
        totalUSD: sql<number>`COALESCE(SUM(${sales.totalPriceUSD}), 0)`,
      })
      .from(sales)
      .where(
        and(
          eq(sales.status, "posted"),
          lt(sales.saleDate, week.endDayExclusive),
        ),
      ),
    database
      .select({ count: sql<number>`COUNT(*)` })
      .from(subscriptions)
      .where(eq(subscriptions.status, "active")),
    database.select({ count: sql<number>`COUNT(*)` }).from(inventory),
    database
      .select({ count: sql<number>`COUNT(*)` })
      .from(sales)
      .where(
        and(
          eq(sales.status, "posted"),
          gte(sales.saleDate, week.startDay),
          lt(sales.saleDate, week.endDayExclusive),
        ),
      ),
  ]);
  return {
    totalStores: Number(storeRows[0]?.count ?? 0),
    activeStores: Number(storeRows[0]?.active ?? 0),
    totalUsers: Number(userRows[0]?.count ?? 0),
    totalSales: Number(salesRows[0]?.count ?? 0),
    totalRevenueDinar: Number(salesRows[0]?.totalDinar ?? 0),
    totalRevenueUSD: Number(salesRows[0]?.totalUSD ?? 0),
    activeSubscriptions: Number(subscriptionRows[0]?.count ?? 0),
    totalInventory: Number(inventoryRows[0]?.count ?? 0),
    recentSalesWeek: Number(recentRows[0]?.count ?? 0),
    period: {
      startDay: week.startDay,
      endDayExclusive: week.endDayExclusive,
      timeZone: week.timeZone,
    },
    lastSuccessAt: new Date().toISOString(),
  };
}

export async function readHomeSalesTrend(
  database: HomeDb,
  days = 30,
  now = new Date(),
) {
  const period = homePeriod(days, now);
  // Existing timestamp storage uses UTC. Bucket in MySQL, never transfer a row per store.
  const storeDay = sql<string>`DATE_FORMAT(DATE_ADD(${stores.createdAt}, INTERVAL 3 HOUR), '%Y-%m-%d')`;
  const [dailySales, newStores] = await Promise.all([
    database
      .select({
        date: sales.saleDate,
        count: sql<number>`COUNT(*)`,
        totalDinar: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)`,
        totalUSD: sql<number>`COALESCE(SUM(${sales.totalPriceUSD}), 0)`,
      })
      .from(sales)
      .where(
        and(
          eq(sales.status, "posted"),
          gte(sales.saleDate, period.startDay),
          lt(sales.saleDate, period.endDayExclusive),
        ),
      )
      .groupBy(sales.saleDate)
      .orderBy(sales.saleDate),
    database
      .select({ date: storeDay, count: sql<number>`COUNT(*)` })
      .from(stores)
      .where(
        and(
          gte(stores.createdAt, period.startInstant),
          lt(stores.createdAt, period.endInstantExclusive),
        ),
      )
      .groupBy(storeDay)
      .orderBy(storeDay),
  ]);
  // Reaching here proves BOTH reads succeeded. An exception never becomes zero activity.
  const salesByDay = new Map(dailySales.map((row) => [String(row.date), row]));
  const storesByDay = new Map(
    newStores.map((row) => [String(row.date), Number(row.count)]),
  );
  return {
    dailySales: period.days.map((date) => {
      const row = salesByDay.get(date);
      return {
        date,
        count: Number(row?.count ?? 0),
        totalDinar: Number(row?.totalDinar ?? 0),
        totalUSD: Number(row?.totalUSD ?? 0),
      };
    }),
    newStores: period.days.map((date) => ({
      date,
      count: storesByDay.get(date) ?? 0,
    })),
    period: {
      startDay: period.startDay,
      endDayExclusive: period.endDayExclusive,
      through: now.toISOString(),
      timeZone: period.timeZone,
    },
    lastSuccessAt: new Date().toISOString(),
  };
}
