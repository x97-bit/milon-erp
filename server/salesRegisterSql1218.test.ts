import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { sales, saleItems } from "../drizzle/schema";
import { buildSalesRegisterWhere1218, buildSalesRegisterOrder1218, readSalesRegisterPage1218, salesRegisterInputSchema1218 } from "./salesRegisterQuery1218";
import { normalizeSalesRegisterSearch1218 } from "../shared/salesRegister1218";

const tables = { sales, saleItems };
const dialect = new MySqlDialect();
const compile = (input: Parameters<typeof buildSalesRegisterWhere1218>[2]) => dialect.sqlToQuery(buildSalesRegisterWhere1218(tables, "tenant-a", input));

describe("sales register 1218 parameterized SQL (no database connection)", () => {
  it("scopes every default predicate to the server tenant and posted status", () => {
    const query = compile(undefined);
    expect(query.sql).toContain("`sales`.`store_id` = ?");
    expect(query.sql).toContain("`sales`.`status` = ?");
    expect(query.params).toEqual(["tenant-a", "posted"]);
  });
  it("allows explicit audit statuses without removing tenant scope", () => {
    expect(compile({ status: "voided" }).params).toEqual(["tenant-a", "voided"]);
    expect(compile({ status: "all" }).params).toEqual(["tenant-a"]);
    expect(compile({ status: "all" }).sql).not.toContain("`status`");
  });
  it("uses literal bound searches and tenant-correlated EXISTS, never wildcard LIKE or joins", () => {
    const input = "%_\\' OR 1=1 --";
    const query = compile({ search: input });
    expect(query.sql).toContain("LOCATE(?,");
    expect(query.sql).not.toMatch(/\bLIKE\b|\bJOIN\b/i);
    expect(query.sql).not.toContain(input);
    expect(query.params).toContain(input.toLowerCase());
    expect(query.sql).toContain("EXISTS (SELECT 1 FROM `sale_items`");
    expect(query.sql).toContain("`sale_items`.`sale_id` = `sales`.`id`");
    expect(query.sql).toContain("`sale_items`.`store_id` = `sales`.`store_id`");
    expect(query.sql).toContain("`sale_items`.`store_id` = ?");
    for (const field of ["invoiceNumber", "customerName", "sellerName", "customerPhone", "name", "model", "imei", "color", "storage"]) expect(query.sql).toContain(`\`${field}\``);
  });
  it("normalizes Arabic and Persian digits in both query and stored fields; strips only phone separators", () => {
    expect(normalizeSalesRegisterSearch1218("  SN٠١۲٣  ")).toBe("sn0123");
    const query = compile({ search: "+٩٦٤ (٠٧٧٠)-۱۲۳۴" });
    expect(query.params).toContain("+964 (0770)-1234");
    expect(query.params).toContain("96407701234");
    expect(query.params).toContain("٠"); expect(query.params).toContain("۰");
    expect(query.sql).toContain("REPLACE(REPLACE(");
    expect(compile({ search: "   " }).params).toEqual(["tenant-a", "posted"]);
  });
  it("conjoins inclusive canonical sale dates and sale type before pagination", () => {
    const query = compile({ search: "Pixel", saleType: "partial", dateFrom: "2026-12-01", dateTo: "2026-12-18" });
    expect(query.sql).toContain("`sales`.`sale_type` = ?");
    expect(query.sql).toContain("`sales`.`saleDate` >= ?");
    expect(query.sql).toContain("`sales`.`saleDate` <= ?");
    expect(query.params.slice(0, 5)).toEqual(["tenant-a", "posted", "partial", "2026-12-01", "2026-12-18"]);
  });
  it.each(["createdAt", "saleDate", "invoiceNumber", "customerName", "sellerName", "totalPriceDinar"] as const)("adds a deterministic unique id tiebreaker to %s in either direction", field => {
    for (const direction of ["asc", "desc"] as const) {
      const orders = buildSalesRegisterOrder1218(tables, { sortBy: field, sortDirection: direction }).map(order => dialect.sqlToQuery(order).sql);
      expect(orders).toEqual([`\`sales\`.\`${field}\` ${direction}`, `\`sales\`.\`id\` ${direction}`]);
    }
    expect(buildSalesRegisterOrder1218(tables).map(order => dialect.sqlToQuery(order).sql)).toEqual(["`sales`.`createdAt` desc", "`sales`.`id` desc"]);
  });
  it("rejects invalid dates, reversed ranges, unsafe sort/status/type and unbounded pages/search", () => {
    for (const input of [{ dateFrom: "2026-02-30" }, { dateFrom: "2026-13-01" }, { dateFrom: "not-a-date" }, { dateFrom: "2026-12-19", dateTo: "2026-12-18" }, { sortBy: "id; DROP TABLE sales" }, { sortDirection: "sideways" }, { status: "deleted" }, { saleType: "bogus" }, { page: 0 }, { page: 1.5 }, { limit: 201 }, { search: "a".repeat(121) }]) expect(salesRegisterInputSchema1218.safeParse(input).success).toBe(false);
    expect(salesRegisterInputSchema1218.safeParse({ dateFrom: "2024-02-29", dateTo: "2024-02-29" }).success).toBe(true);
  });
  it("generates matching aggregates without line joins or LIMIT and reuses exactly the same WHERE for rows", async () => {
    const queries: Array<{ query: string; params: unknown[] }> = [];
    // Proxy is a SQL compiler with a synthetic callback, never a DB client/connection.
    const executor = drizzle(async (query, params) => {
      queries.push({ query, params });
      return { rows: query.includes("COUNT(*)") ? [[101, "101000", "25", 8, 2, 205]] : [] };
    });
    const result = await readSalesRegisterPage1218(executor, tables, "tenant-a", { search: "Pixel", saleType: "cash", page: 99, limit: 50, includeSummary: true });
    expect(queries).toHaveLength(2);
    expect(queries[0].query).not.toMatch(/\bLIMIT\b|\bJOIN\b/i);
    expect(queries[0].query).toContain("COALESCE(SUM(`sales`.`totalPriceDinar`), 0)");
    expect(queries[0].query).toContain("`sale_items`.`store_id` = `sales`.`store_id`");
    expect(queries[0].query).toContain("GREATEST(0, `sale_items`.`quantity` - `sale_items`.`returned_quantity`)");
    expect(queries[0].query).toContain("`exchanges`.`store_id` = `sales`.`store_id`");
    expect(queries[0].query).toContain("`exchanges`.`saleId` = `sales`.`id`");
    expect(queries[0].query).toContain("`exchanges`.`originalItemId` = `sale_items`.`id`");
    expect(queries[0].query).toContain("`exchanges`.`status` = 'completed'");
    expect(queries[0].query.split(" where ")[1]).toBe(queries[1].query.split(" where ")[1].split(" order by ")[0]);
    expect(queries[1].query).toContain("order by `sales`.`createdAt` desc, `sales`.`id` desc limit ? offset ?");
    expect(queries[1].params.slice(-2)).toEqual([50, 100]);
    expect(result.pagination).toEqual({ page: 3, limit: 50, total: 101, totalPages: 3, hasNext: false, hasPrev: true });
    expect(result.summary).toEqual({ scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units", totalSales: 101, totalDinar: 101000, totalUSD: 25, uniqueCustomers: 8, uniqueSellers: 2, totalDevicesSold: 205 });
  });
  it("keeps the exact legacy empty-page shape when metadata was not requested", async () => {
    let calls = 0;
    const executor = drizzle(async () => { calls++; return { rows: [[0]] }; });
    const result = await readSalesRegisterPage1218(executor, tables, "tenant-a", { page: 99, limit: 50 });
    expect(calls).toBe(1);
    expect(result).toEqual({ rows: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0, hasNext: false, hasPrev: false } });
  });
});
