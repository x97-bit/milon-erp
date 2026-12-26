import { describe, it, expect, vi } from "vitest";
import { buildSupplierStatement } from "./supplierStatement";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { supplierStatementEventSql } from "./supplierStatementPerformance";
vi.mock("./db", async () => ({ db: {}, schema: await import("../drizzle/schema") }));
import { correctionDelta, correctedPurchase, decodePurchaseCorrections } from "./purchaseCorrection";
const purchase = { id: "source", storeId: "a", supplierId: "s", name: "phone", quantity: 3, purchaseCurrency: "IQD", priceOriginal: "200000", priceIQD: 200000, purchaseDate: "2026-10-10" };
const event = (id: string, sequence: number, date: string, delta: number, before: any, after: any): any => ({ id, storeId: "a", resourceId: "source", details: JSON.stringify({ version: 2, storeId: "a", purchaseId: "source", supplierId: "s", currency: "IQD", effectiveDate: date, reason: "dated correction", sequence, delta, before, after }), createdAt: `${date}T12:00:00Z` });
describe("XM-07-02 dated purchase correction", () => {
  it("preserves original purchase and prior closing across three periods, with one positive then negative event", () => {
    const input = [event("b", 2, "2026-12-10", -30000, { ...purchase, priceOriginal: "240000" }, { ...purchase, priceOriginal: "230000" }), event("a", 1, "2026-11-10", 120000, purchase, { ...purchase, priceOriginal: "240000" })];
    const corrections = decodePurchaseCorrections(input);
    const history = { purchases: [purchase], payments: [], reversals: [], corrections };
    const original = buildSupplierStatement({ ...history, dateTo: "2026-10-31" });
    expect(original.entries).toHaveLength(1); expect(original.closingBalance).toBe(600000); expect(original.currentBalance).toBe(690000);
    const november = buildSupplierStatement({ ...history, dateFrom: "2026-11-01", dateTo: "2026-11-30" });
    expect(november.openingBalance).toBe(600000); expect(november.entries[0]).toMatchObject({ type: "purchase_correction", date: "2026-11-10", debit: 120000, credit: 0 }); expect(november.closingBalance).toBe(720000);
    const december = buildSupplierStatement({ ...history, dateFrom: "2026-12-01" });
    expect(december.openingBalance).toBe(720000); expect(december.entries[0]).toMatchObject({ type: "purchase_correction", credit: 30000, debit: 0 }); expect(december.closingBalance).toBe(690000);
    expect(correctedPurchase(purchase, corrections)).toMatchObject({ priceOriginal: "230000", correctionCount: 2 }); expect(purchase.priceOriginal).toBe("200000");
  });
  it("does not double recognize version 1 historical audit evidence", () => {
    const legacy = { id: "old", details: JSON.stringify({ version: 1, before: purchase, after: { ...purchase, priceOriginal: "240000" } }) };
    expect(decodePurchaseCorrections([legacy])).toEqual([]);
    expect(buildSupplierStatement({ purchases: [purchase], payments: [], reversals: [], corrections: [] }).closingBalance).toBe(600000);
  });
  it("rejects corrupt or mismatched correction evidence rather than inventing a balance", () => {
    expect(() => decodePurchaseCorrections([{ ...event("a", 1, "2026-11-10", 120000, purchase, purchase), storeId: "foreign" }])).toThrow();
    expect(() => decodePurchaseCorrections([{ details: "invalid json" }])).toThrow();
    expect(() => correctedPurchase(purchase, decodePurchaseCorrections([event("missing-first", 2, "2026-11-10", 120000, purchase, purchase)]))).toThrow();
    expect(() => decodePurchaseCorrections([event("bad-date", 1, "2026-02-30", 120000, purchase, purchase)])).toThrow();
  });
  it.each([[1.15, 1.16, 3, 0.03], [240.01, 230.02, 7, -69.93], [0.01, 0, 100000, -1000]])("uses exact USD currency units for %s -> %s times %s", (previous, next, quantity, expected) => {
    expect(correctionDelta(previous, next, quantity, "USD")).toBe(expected);
  });
  it("reversal after later purchases preserves old paid period and restores exactly the old payment", () => {
    const payment = { id: "payment", paymentCurrency: "IQD", amountOriginal: "100000", paymentDate: "2026-10-10" };
    const history = { purchases: [purchase, { ...purchase, id: "later", purchaseDate: "2026-12-10", quantity: 1, priceOriginal: "50000" }], payments: [payment], reversals: [{ payment, reversal: { id: "reverse", reversalDate: "2026-12-11", reason: "error" } }] };
    expect(buildSupplierStatement({ ...history, dateTo: "2026-10-31" }).closingBalance).toBe(500000);
    expect(buildSupplierStatement(history).closingBalance).toBe(650000);
  });
  it("paged SQL projects only dated v2 corrections with tenant-bound original references", () => {
    const query = new MySqlDialect().sqlToQuery(supplierStatementEventSql("store-a", "supplier-a"));
    expect(query.sql).toContain("'purchase_correction'"); expect(query.sql).toContain("p.store_id = a.store_id"); expect(query.sql).toContain("JSON_EXTRACT(a.details, '$.version') = 2"); expect(query.sql).toContain("'$.effectiveDate'"); expect(query.sql).toContain("GREATEST(-CAST"); expect(query.params).toContain("store-a"); expect(query.params).toContain("supplier-a");
  });
});
