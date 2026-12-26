import { describe, expect, it } from "vitest";
import { and, eq, lte, sql } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { inventory, sales } from "../drizzle/schema";
import { lowStockThresholdExpression } from "./notificationPolicy";
const dialect = new MySqlDialect();

describe("notification SQL adapter contracts without a connection", () => {
  it("compiles the real CASE expression with store-scoped stock and a bound fallback", () => {
    const result = dialect.sqlToQuery(and(
      eq(inventory.storeId, "synthetic-store"),
      eq(inventory.status, "in_stock"),
      lte(inventory.quantity, lowStockThresholdExpression(inventory.minQuantity, 99)),
    )!);
    expect(result.sql).toContain("`inventory`.`min_quantity`");
    expect(result.sql).toContain("CASE WHEN"); expect(result.sql).toContain(" > 0 THEN "); expect(result.sql).toContain(" ELSE ? END");
    expect(result.params).toEqual(["synthetic-store", "in_stock", 99]);
  });
  it("uses the actual camel-case sales columns instead of nonexistent snake-case identifiers", () => {
    const result = dialect.sqlToQuery(sql`select count(*), COALESCE(SUM(${sales.totalPriceDinar}), 0), COALESCE(SUM(${sales.totalPriceUSD}), 0) from ${sales} where ${and(eq(sales.storeId, "synthetic-store"), eq(sales.status, "posted"), eq(sales.saleDate, "2026-12-24"))}`);
    expect(result.sql).toContain("`sales`.`totalPriceDinar`"); expect(result.sql).toContain("`sales`.`totalPriceUSD`");
    expect(result.sql).not.toContain("total_price_dinar"); expect(result.sql).not.toContain("total_price_usd");
    expect(result.params).toEqual(["synthetic-store", "posted", "2026-12-24"]);
  });
});
