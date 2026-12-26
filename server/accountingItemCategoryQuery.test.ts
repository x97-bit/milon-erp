import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, gte, lte } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { accessoriesSales, returns, sales } from "../drizzle/schema";

const state = vi.hoisted(() => ({ queue: [] as unknown[][], reads: [] as Array<{ fields: unknown; joins: unknown[]; condition?: unknown }>, writes: vi.fn() }));
vi.mock("./db", () => ({ db: {
  select: vi.fn((fields: unknown) => {
    const read = { fields, joins: [] as unknown[], condition: undefined as unknown };
    state.reads.push(read);
    const rows = state.queue.shift() || [];
    const chain: any = {
      from: vi.fn(() => chain), leftJoin: vi.fn((table: unknown, condition: unknown) => { read.joins.push(condition); return chain; }),
      where: vi.fn((condition: unknown) => { read.condition = condition; return Promise.resolve(rows); }),
    };
    return chain;
  }), insert: state.writes, update: state.writes, delete: state.writes,
} }));
const { loadAccountingItemBreakdown } = await import("./accountingItemCategoryQuery");
const { returnOnPostedSale } = await import("./accountingFragments");
const dialect = new MySqlDialect();
const render = (sql: any) => dialect.sqlToQuery(sql);
const filters = () => ({
  invoices: and(eq(sales.storeId, "store-a"), eq(sales.status, "posted"), gte(sales.saleDate, "2026-12-01"), lte(sales.saleDate, "2026-12-18")),
  returns: and(eq(returns.storeId, "store-a"), eq(returns.status, "completed"), gte(returns.returnDate, "2026-12-01"), lte(returns.returnDate, "2026-12-18"), returnOnPostedSale()),
  legacy: and(eq(accessoriesSales.storeId, "store-a"), gte(accessoriesSales.saleDate, "2026-12-01"), lte(accessoriesSales.saleDate, "2026-12-18")),
});

beforeEach(() => { state.queue.length = 0; state.reads.length = 0; vi.clearAllMocks(); });
describe("accounting category query", () => {
  it("passes router predicates unchanged, performs only three reads and never writes", async () => {
    const input = filters();
    await loadAccountingItemBreakdown(input);
    expect(state.reads).toHaveLength(3);
    expect(state.reads.map(row => row.condition)).toEqual([input.invoices, input.returns, input.legacy]);
    expect(state.writes).not.toHaveBeenCalled();
    for (const row of state.reads) expect(render(row.condition).params).toContain("store-a");
  });

  it("includes invoices without lines but excludes only completed exchanged-out lines", async () => {
    await loadAccountingItemBreakdown(filters());
    const join = render(state.reads[0].joins[0]);
    expect(join.sql).toContain("`sale_items`.`sale_id` = `sales`.`id`");
    expect(join.sql).toContain("`sale_items`.`store_id` = `sales`.`store_id`");
    // TiDB 8.5 rejects subqueries in ON, even when the store has no sales.
    expect(join.sql).not.toMatch(/\b(?:select|exists)\b/i);
    expect(render(state.reads[0].condition).sql).not.toContain("exchanges");
    const fields = state.reads[0].fields as { itemId: unknown };
    const itemId = render(fields.itemId).sql.replace(/\s+/g, " ");
    expect(itemId).toMatch(/^CASE WHEN NOT EXISTS \( SELECT 1 FROM `exchanges` WHERE /);
    expect(itemId).toContain("`exchanges`.`originalItemId` = `sale_items`.`id`");
    expect(itemId).toContain("AND `exchanges`.`store_id` = `sale_items`.`store_id`");
    expect(itemId).toContain("AND `exchanges`.`status` = 'completed'");
    expect(itemId).toMatch(/\) THEN `sale_items`.`id` ELSE NULL END$/);
    for (const sql of [join.sql, itemId]) {
      expect(sql).not.toContain("returned_quantity");
      expect(sql).not.toContain("'returned'");
    }
  });

  it("keeps fully exchanged invoice totals once and ignores all fields of masked lines", async () => {
    const masked = { itemId: null, productType: "phone", priceDinar: 500, quantity: 2, purchaseCostDinar: 400 };
    state.queue.push([
      { ...masked, invoiceId: "all", invoiceRevenue: 40, invoiceRevenueUSD: 3 },
      { ...masked, invoiceId: "all", invoiceRevenue: 40, invoiceRevenueUSD: 3 },
      { ...masked, invoiceId: "partial", invoiceRevenue: 90 },
      { invoiceId: "partial", invoiceRevenue: 90, itemId: "new", productType: "accessory", priceDinar: 100, quantity: 1, purchaseCostDinar: 60 },
      { invoiceId: "bare", invoiceRevenue: 25, itemId: null },
    ], [], []);
    const result = await loadAccountingItemBreakdown(filters());
    expect(result.totals).toMatchObject({ invoiceRevenue: 155, invoiceRevenueUSD: 3, invoiceCount: 3, netRevenue: 155, netCost: 60 });
    expect(result.categories.invoiceAdjustments).toMatchObject({ revenue: 65, invoiceCount: 2 });
    expect(result.categories.phones).toMatchObject({ revenue: 0, cost: 0, lineCount: 0, quantity: 0 });
    expect(result.categories.accessories).toMatchObject({ revenue: 90, cost: 60, quantity: 1 });
    expect(result.diagnostics.invoicesWithoutItems).toBe(2);
  });

  it("matches returned lines on item, invoice and tenant and preserves missing-line refunds", async () => {
    state.queue.push([], [{ returnId: "r", itemId: null, quantity: 2, refundAmountDinar: 40 }], []);
    const result = await loadAccountingItemBreakdown(filters());
    const join = render(state.reads[1].joins[0]).sql;
    expect(join).toContain("`sale_items`.`id` = `returns`.`saleItemId`");
    expect(join).toContain("`sale_items`.`sale_id` = `returns`.`saleId`");
    expect(join).toContain("`sale_items`.`store_id` = `returns`.`store_id`");
    expect(render(state.reads[1].condition).sql).toContain("rps.status = 'posted'");
    expect(result.categories.unknown).toMatchObject({ returns: 40, returnedCost: 0, netRevenue: -40 });
  });

  it("removes exact linked legacy overlap regardless of invoice status or report date", async () => {
    await loadAccountingItemBreakdown(filters());
    const fields = state.reads[2].fields as any;
    const overlap = render(fields.overlapsInvoice).sql;
    expect(overlap).toContain("legacy_invoice.id = `accessories_sales`.`sale_id`");
    expect(overlap).toContain("legacy_invoice.store_id = `accessories_sales`.`store_id`");
    expect(overlap).toContain("legacy_item.id = `accessories_sales`.`id`");
    expect(overlap).toContain("legacy_item.store_id = `accessories_sales`.`store_id`");
    expect(overlap).not.toContain("'posted'");
    expect(overlap).not.toContain("saleDate");
    expect(overlap).not.toContain("total_price");
    expect(render(state.reads[2].joins[0]).sql).toContain("`accessories_inventory`.`store_id` = `accessories_sales`.`store_id`");
  });

  it("maps synthetic posted mixed invoice, returns and standalone legacy without duplicate totals", async () => {
    state.queue.push([
      { invoiceId: "i", invoiceRevenue: 135, itemId: "a", productType: "phone", priceDinar: 100, quantity: 1, purchaseCostDinar: 60 },
      { invoiceId: "i", invoiceRevenue: 135, itemId: "b", productType: "accessory", priceDinar: 10, quantity: 5, purchaseCostDinar: 3 },
    ], [{ returnId: "r", itemId: "b", productType: "accessory", quantity: 2, purchaseCostDinar: 3, refundAmountDinar: 18 }], [
      { id: "old-overlap", totalPrice: 45, quantity: 5, purchasePriceDinar: 3, overlapsInvoice: 1 },
      { id: "old-standalone", totalPrice: 20, quantity: 2, purchasePriceDinar: 4, overlapsInvoice: 0 },
    ]);
    const result = await loadAccountingItemBreakdown(filters());
    expect(result.categories.phones).toMatchObject({ revenue: 90, cost: 60, netCost: 60 });
    expect(result.categories.accessories).toMatchObject({ revenue: 65, returns: 18, netRevenue: 47, cost: 23, returnedCost: 6, netCost: 17 });
    expect(result.totals).toMatchObject({ grossRevenue: 155, netRevenue: 137, cost: 83, netCost: 77, invoiceCount: 1, legacyCount: 1 });
  });
});
