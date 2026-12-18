import { describe, expect, it } from "vitest";
import { accountingCategoryFor, buildAccountingItemBreakdown, type AccountingInvoiceRow } from "./accountingItemCategories";

const line = (itemId: string, productType: string | null, priceDinar: number, quantity = 1, purchaseCostDinar = 0, invoiceRevenue = priceDinar * quantity, invoiceId = "invoice-1"): AccountingInvoiceRow => ({ invoiceId, invoiceRevenue, itemId, productType, quantity, priceDinar, purchaseCostDinar });
const sums = (result: ReturnType<typeof buildAccountingItemBreakdown>, key: "revenue" | "netRevenue" | "cost" | "netCost") => Object.values(result.categories).reduce((total, row) => total + row[key], 0);

describe("itemized merchandise accounting", () => {
  it("splits a discounted mixed invoice by product type and quantity, preserving every dinar", () => {
    const report = buildAccountingItemBreakdown([
      line("a", "phone", 100, 1, 60, 144), line("b", "accessory", 20, 3, 8, 144),
    ], [], []);
    expect(report.categories.phones).toMatchObject({ revenue: 90, cost: 60, quantity: 1, invoiceCount: 1 });
    expect(report.categories.accessories).toMatchObject({ revenue: 54, cost: 24, quantity: 3, invoiceCount: 1 });
    expect(report.totals).toMatchObject({ invoiceRevenue: 144, grossRevenue: 144, cost: 84, netCost: 84, invoiceCount: 1 });
  });

  it("uses cumulative integer rounding identical to returns, not rounded unit prices", () => {
    const report = buildAccountingItemBreakdown([
      line("a", "phone", 1, 1, 0, 2), line("b", "accessory", 1, 1, 0, 2), line("c", "spare_part", 1, 1, 0, 2),
    ], [], []);
    expect([report.categories.phones.revenue, report.categories.accessories.revenue, report.categories.spareParts.revenue]).toEqual([1, 0, 1]);
    expect(sums(report, "revenue")).toBe(2);
  });

  it("fully returned discounted mixed invoices reconcile all category nets to zero", () => {
    const report = buildAccountingItemBreakdown([
      line("a", "phone", 1, 1, 4, 2), line("b", "accessory", 1, 1, 2, 2), line("c", "spare_part", 1, 1, 3, 2),
    ], [
      { returnId: "ra", itemId: "a", productType: "phone", refundAmountDinar: 1, quantity: 1, purchaseCostDinar: 4 },
      { returnId: "rb", itemId: "b", productType: "accessory", refundAmountDinar: 0, quantity: 1, purchaseCostDinar: 2 },
      { returnId: "rc", itemId: "c", productType: "spare_part", refundAmountDinar: 1, quantity: 1, purchaseCostDinar: 3 },
    ], []);
    expect(report.totals).toMatchObject({ grossRevenue: 2, refunds: 2, netRevenue: 0, cost: 9, returnedCost: 9, netCost: 0 });
    for (const category of Object.values(report.categories)) {
      expect(category.netRevenue).toBe(0);
      expect(category.netCost).toBe(0);
    }
  });

  it("does not discount an already net invoice a second time", () => {
    const report = buildAccountingItemBreakdown([line("a", "phone", 1_000, 1, 700, 800)], [], []);
    expect(report.categories.phones.revenue).toBe(800);
    expect(report.categories.phones.netRevenue - report.categories.phones.netCost).toBe(100);
  });

  it("uses actual invoice totals even when an old subtotal or line price disagrees", () => {
    const report = buildAccountingItemBreakdown([line("a", "phone", 100, 1, 20, 210), line("b", "accessory", 50, 1, 10, 210)], [], []);
    expect(report.categories.phones.revenue).toBe(140);
    expect(report.categories.accessories.revenue).toBe(70);
    expect(sums(report, "revenue")).toBe(210);
  });

  it("treats other, spare parts and unknown types as distinct, never as phones", () => {
    const report = buildAccountingItemBreakdown([
      line("a", "spare_part", 10, 2, 3, 50), line("b", "other", 10, 1, 4, 50),
      line("c", null, 10, 1, 1, 50), line("d", "future-product", 10, 1, 2, 50),
    ], [], []);
    expect(report.categories.phones.revenue).toBe(0);
    expect(report.categories.spareParts).toMatchObject({ revenue: 20, cost: 6, quantity: 2 });
    expect(report.categories.other).toMatchObject({ revenue: 10, cost: 4 });
    expect(report.categories.unknown).toMatchObject({ revenue: 20, cost: 3, lineCount: 2 });
    expect(report.diagnostics.unclassifiedLines).toBe(2);
  });

  it("puts invoices without usable item prices into explicit adjustments", () => {
    const report = buildAccountingItemBreakdown([
      { invoiceId: "missing", invoiceRevenue: 37, itemId: null },
      line("zero", "accessory", 0, 2, 4, 8, "zero-priced"),
    ], [], []);
    expect(report.categories.invoiceAdjustments).toMatchObject({ revenue: 45, invoiceCount: 2 });
    expect(report.categories.accessories.cost).toBe(8);
    expect(report.diagnostics.invoicesWithoutItems).toBe(1);
    expect(report.totals.invoiceRevenue).toBe(45);
  });

  it("preserves free products cost and units without fabricating revenue", () => {
    const report = buildAccountingItemBreakdown([line("a", "accessory", 0, 4, 5, 0)], [], []);
    expect(report.categories.accessories).toMatchObject({ revenue: 0, cost: 20, quantity: 4 });
    expect(report.categories.invoiceAdjustments.revenue).toBe(0);
  });

  it("reverses partial accessory cost by returned units, not phone cost", () => {
    const report = buildAccountingItemBreakdown([
      line("a", "phone", 100, 1, 70, 180), line("b", "accessory", 20, 4, 8, 180),
    ], [{ returnId: "r", itemId: "b", productType: "accessory", refundAmountDinar: 40, quantity: 2, purchaseCostDinar: 8 }], []);
    expect(report.categories.phones).toMatchObject({ revenue: 100, returns: 0, netCost: 70 });
    expect(report.categories.accessories).toMatchObject({ revenue: 80, returns: 40, netRevenue: 40, cost: 32, returnedCost: 16, netCost: 16, returnedQuantity: 2 });
    expect(report.totals).toMatchObject({ grossRevenue: 180, refunds: 40, netRevenue: 140, cost: 102, returnedCost: 16, netCost: 86 });
  });

  it("does not subtract returnedQuantity/status from originals and then reverse returns again", () => {
    const original = { ...line("a", "accessory", 10, 3, 4, 30), returnedQuantity: 2, status: "returned" };
    const report = buildAccountingItemBreakdown([original], [{ returnId: "r", itemId: "a", productType: "accessory", refundAmountDinar: 20, quantity: 2, purchaseCostDinar: 4 }], []);
    expect(report.categories.accessories).toMatchObject({ revenue: 30, netRevenue: 10, cost: 12, netCost: 4 });
  });

  it("supports return-only periods with negative category nets", () => {
    const report = buildAccountingItemBreakdown([], [{ returnId: "r", itemId: "old", productType: "spare_part", refundAmountDinar: 18, quantity: 3, purchaseCostDinar: 4 }], []);
    expect(report.categories.spareParts).toMatchObject({ revenue: 0, netRevenue: -18, cost: 0, returnedCost: 12, netCost: -12 });
    expect(report.totals).toMatchObject({ netRevenue: -18, netCost: -12, invoiceCount: 0, returnsCount: 1 });
  });

  it("preserves actual smaller refunds, never reallocates them by sale price", () => {
    const report = buildAccountingItemBreakdown([line("a", "phone", 100, 1, 70, 90)], [{ returnId: "r", itemId: "a", productType: "phone", refundAmountDinar: 80, quantity: 1, purchaseCostDinar: 70 }], []);
    expect(report.categories.phones).toMatchObject({ revenue: 90, returns: 80, netRevenue: 10, netCost: 0 });
  });

  it("keeps missing-line refunds explicit and does not invent cost", () => {
    const report = buildAccountingItemBreakdown([], [{ returnId: "r", itemId: null, productType: "phone", refundAmountDinar: 42, quantity: 1, purchaseCostDinar: null }], []);
    expect(report.categories.unknown).toMatchObject({ returns: 42, netRevenue: -42, returnedCost: 0 });
    expect(report.diagnostics.missingReturnItems).toBe(1);
  });

  it("counts standalone legacy accessories at their already discounted total", () => {
    const report = buildAccountingItemBreakdown([], [], [{ id: "old", totalPrice: 27, quantity: 3, purchasePriceDinar: 4 }]);
    expect(report.categories.accessories).toMatchObject({ revenue: 27, cost: 12, quantity: 3, legacyCount: 1 });
    expect(report.totals).toMatchObject({ invoiceRevenue: 0, legacyRevenue: 27, grossRevenue: 27 });
    expect(report.diagnostics.legacyCostBasis).toBe("stored_legacy_inventory_purchase_price");
  });

  it.each([true, 1, "1"])("excludes proven overlapping legacy rows (%s)", overlapsInvoice => {
    const report = buildAccountingItemBreakdown([line("new", "accessory", 10, 2, 3, 20)], [], [{ id: "old", totalPrice: 20, quantity: 2, purchasePriceDinar: 3, overlapsInvoice }]);
    expect(report.totals).toMatchObject({ grossRevenue: 20, netCost: 6, legacyCount: 0 });
    expect(report.diagnostics.excludedLegacyRows).toBe(1);
  });

  it("does not deduplicate unrelated legacy sales by coincidentally matching amount", () => {
    const report = buildAccountingItemBreakdown([line("new", "accessory", 10, 2, 3, 20)], [], [{ id: "old", totalPrice: 20, quantity: 2, purchasePriceDinar: 3, overlapsInvoice: false }]);
    expect(report.totals).toMatchObject({ grossRevenue: 40, netCost: 12, legacyCount: 1 });
  });

  it("makes missing legacy cost visible instead of guessing FX or current unified inventory cost", () => {
    const report = buildAccountingItemBreakdown([], [], [{ id: "old", totalPrice: 20, quantity: 2, purchasePriceDinar: null }]);
    expect(report.categories.accessories.cost).toBe(0);
    expect(report.diagnostics.legacyMissingCosts).toBe(1);
  });

  it("deduplicates join multiplicity, not legitimate repeated invoice categories", () => {
    const a = line("a", "phone", 10, 1, 4, 30), b = line("b", "phone", 10, 2, 4, 30);
    const r = { returnId: "r", itemId: "a", productType: "phone", refundAmountDinar: 10, quantity: 1, purchaseCostDinar: 4 };
    const legacy = { id: "old", totalPrice: 5, quantity: 1, purchasePriceDinar: 2 };
    const report = buildAccountingItemBreakdown([a, a, b], [r, r], [legacy, legacy]);
    expect(report.categories.phones).toMatchObject({ revenue: 30, cost: 12, lineCount: 2, invoiceCount: 1, netCost: 8 });
    expect(report.totals).toMatchObject({ grossRevenue: 35, returnsCount: 1, legacyCount: 1 });
  });

  it("keeps stored USD separate without inferring conversion or category USD allocation", () => {
    const report = buildAccountingItemBreakdown([{ ...line("a", "phone", 100), invoiceRevenueUSD: 7 }, { ...line("b", "accessory", 0, 1, 0, 100), invoiceRevenueUSD: 7 }], [{ returnId: "r", itemId: "a", productType: "phone", refundAmountDinar: 0, refundAmountUSD: 2, quantity: 1, purchaseCostDinar: 0 }], []);
    expect(report.totals).toMatchObject({ invoiceRevenue: 100, invoiceRevenueUSD: 7, refundsUSD: 2, grossRevenue: 100, netRevenue: 100 });
  });

  it("is order-independent and conserves exact totals over many synthetic discount ratios", () => {
    for (let total = 0; total < 100; total++) {
      const rows = [line("a", "phone", 13, 3, 4, total), line("b", "accessory", 7, 5, 2, total), line("c", "spare_part", 1, 2, 1, total)];
      const report = buildAccountingItemBreakdown(rows, [], []);
      expect(sums(report, "revenue")).toBe(total);
      expect(report).toEqual(buildAccountingItemBreakdown([...rows].reverse(), [], []));
      expect(sums(report, "cost")).toBe(24);
      for (const row of Object.values(report.categories)) expect(Number.isInteger(row.revenue)).toBe(true);
    }
  });

  it("uses exact rational allocation even beyond safe intermediate floating-point multiplication", () => {
    const report = buildAccountingItemBreakdown([line("a", "phone", 2_000_000_000, 2, 0, 1_999_999_999), line("b", "accessory", 1_999_999_999, 2, 0, 1_999_999_999)], [], []);
    expect(sums(report, "revenue")).toBe(1_999_999_999);
    expect(report.categories.phones.revenue).toBe(1_000_000_000);
    expect(report.categories.accessories.revenue).toBe(999_999_999);
  });

  it("maps only the stored canonical type values", () => {
    expect([undefined, null, "", "PHONE", "accessories"].map(accountingCategoryFor)).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
  });
});
