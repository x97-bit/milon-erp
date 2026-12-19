import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

export const usageInput = z.object({
  storeId: z.string().min(1).max(64).optional(),
  search: z.string().max(100).default(""),
  page: z.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
}).optional();

export type UsageInput = z.input<typeof usageInput>;
export type UsageExecutor = (statement: SQL) => PromiseLike<unknown>;
export type UsageStore = { storeId: string; storeName: string; sales: number; inventory: number; users: number; rank: number };
export type UsagePage = {
  stores: UsageStore[];
  totals: { stores: number; sales: number; inventory: number; users: number };
  maxima: { sales: number; inventory: number };
  matchedCount: number; page: number; pageSize: number; updatedAt: string;
};

// Counts are grouped independently to avoid multiplying records through joins.
// No per-store requests, and every store starts from stores (including zero activity).
const usageCte = sql`WITH usage_counts AS (
  SELECT st.id AS storeId, st.name AS storeName,
    COALESCE(sa.n, 0) AS sales, COALESCE(inv.n, 0) AS inventory, COALESCE(us.n, 0) AS users
  FROM stores st
  LEFT JOIN (SELECT store_id AS storeId, COUNT(*) AS n FROM sales GROUP BY store_id) sa ON sa.storeId = st.id
  LEFT JOIN (SELECT store_id AS storeId, COUNT(*) AS n FROM inventory GROUP BY store_id) inv ON inv.storeId = st.id
  LEFT JOIN (SELECT store_id AS storeId, COUNT(*) AS n FROM users GROUP BY store_id) us ON us.storeId = st.id
)`;

function rowsFrom(result: unknown): Record<string, unknown>[] {
  // mysql2/Drizzle execute returns [rows, fields]; never turn a failed read into zeros.
  if (!Array.isArray(result) || !Array.isArray(result[0])) throw new Error("Invalid usage database result");
  return result[0] as Record<string, unknown>[];
}
function count(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid usage count");
  return n;
}

export async function readUsagePage(execute: UsageExecutor, rawInput: UsageInput, now = () => new Date()): Promise<UsagePage> {
  const input = usageInput.parse(rawInput) ?? { search: "", page: 1, pageSize: 25 };
  const search = input.search.trim();
  // Literal substring search; user-entered %, _ and ! are not SQL wildcards.
  const pattern = `%${search.replace(/[!%_]/g, "!$&")}%`;
  const matching = search ? sql`WHERE storeName LIKE ${pattern} ESCAPE '!'` : sql``;
  const rows = rowsFrom(await execute(sql`${usageCte},
    ranked AS (SELECT *, ROW_NUMBER() OVER (ORDER BY sales + inventory + users DESC, storeId ASC) AS globalRank FROM usage_counts),
    summary AS (SELECT COUNT(*) AS totalStores, COALESCE(SUM(sales), 0) AS totalSales,
      COALESCE(SUM(inventory), 0) AS totalInventory, COALESCE(SUM(users), 0) AS totalUsers,
      COALESCE(MAX(sales), 0) AS maxSales, COALESCE(MAX(inventory), 0) AS maxInventory FROM usage_counts),
    matching AS (SELECT * FROM ranked ${matching}),
    paged AS (SELECT * FROM matching ORDER BY globalRank LIMIT ${input.pageSize} OFFSET ${(input.page - 1) * input.pageSize})
    SELECT summary.*, (SELECT COUNT(*) FROM matching) AS matchedCount, paged.*
    FROM summary LEFT JOIN paged ON TRUE ORDER BY paged.globalRank`));
  const meta = rows[0];
  if (!meta) throw new Error("Missing usage summary");
  return {
    stores: rows.filter(row => row.storeId != null).map(row => ({
      storeId: String(row.storeId), storeName: String(row.storeName), sales: count(row.sales),
      inventory: count(row.inventory), users: count(row.users), rank: count(row.globalRank),
    })),
    totals: { stores: count(meta.totalStores), sales: count(meta.totalSales), inventory: count(meta.totalInventory), users: count(meta.totalUsers) },
    maxima: { sales: count(meta.maxSales), inventory: count(meta.maxInventory) },
    matchedCount: count(meta.matchedCount), page: input.page, pageSize: input.pageSize,
    updatedAt: now().toISOString(),
  };
}

export async function readUsageDetails(execute: UsageExecutor, storeId: string, now = () => new Date()) {
  const rows = rowsFrom(await execute(sql`${usageCte}
    SELECT usage_counts.*, (SELECT COUNT(*) FROM suppliers WHERE store_id = ${storeId}) AS suppliers,
      (SELECT COUNT(*) FROM maintenance WHERE store_id = ${storeId}) AS maintenance
    FROM usage_counts WHERE storeId = ${storeId}`));
  const row = rows[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Store not found / المتجر غير موجود" });
  return { storeId, sales: count(row.sales), inventory: count(row.inventory), users: count(row.users),
    suppliers: count(row.suppliers), maintenance: count(row.maintenance), updatedAt: now().toISOString() };
}
