import { describe, expect, it } from "vitest";
import {
  EXISTING_STOCK_MAX_IMPORT_ROWS,
  EXISTING_STOCK_REASON_TO_SOURCE,
  EXISTING_STOCK_REASONS,
  EXISTING_STOCK_SUPPLIER_ID,
  EXISTING_STOCK_TEMPLATE_COLUMNS,
  EXISTING_STOCK_VOID_JOURNAL_TYPE,
  canonicalExistingStockItems,
  existingStockColumnKey,
  isExistingStockSupplierId,
  normalizeExistingStockRow,
  sumExistingStockCost,
  type ExistingStockRawRow,
} from "../shared/existingStock";

const phone = (over: ExistingStockRawRow = {}): ExistingStockRawRow => ({
  productType: "phone", name: "iPhone 13", imei: "350000000000001", unitCost: 300000, currency: "IQD", condition: "used", reason: "opening_balance", ...over,
});
const accessory = (over: ExistingStockRawRow = {}): ExistingStockRawRow => ({
  productType: "accessory", name: "Cable", quantity: 10, unitCost: 2500, currency: "IQD", condition: "new", reason: "opening_balance", ...over,
});
const issues = (raw: ExistingStockRawRow) => {
  const result = normalizeExistingStockRow(raw);
  return result.ok ? [] : result.issues.map((i) => i.field);
};

describe("existing stock: shared rules", () => {
  it("accepts a valid phone and forces quantity 1", () => {
    const result = normalizeExistingStockRow(phone());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.item).toMatchObject({ productType: "phone", quantity: 1, imei: "350000000000001", destination: "inventory", unitCost: 300000 });
  });
  it("requires an IMEI for phones but not for accessories", () => {
    expect(issues(phone({ imei: "" }))).toContain("imei");
    expect(issues(accessory())).toEqual([]);
  });
  it("a phone quantity other than 1 is rejected", () => {
    expect(issues(phone({ quantity: 2 }))).toContain("quantity");
    expect(issues(phone({ quantity: 1 }))).toEqual([]);
  });
  it("non-phone quantity must be a positive integer", () => {
    for (const quantity of [0, -1, 1.5, "abc"]) expect(issues(accessory({ quantity }))).toContain("quantity");
    expect(issues(accessory({ quantity: undefined }))).toContain("quantity");
    expect(issues(accessory({ quantity: "١٢" }))).toEqual([]);
  });
  it("cost is mandatory and positive", () => {
    for (const unitCost of [0, -5, "x", ""]) expect(issues(phone({ unitCost }))).toContain("unitCost");
    expect(issues(phone({ unitCost: undefined }))).toContain("unitCost");
  });
  it("keeps IQD whole and USD to two decimals, never mixed", () => {
    expect(issues(phone({ unitCost: 1000.5, currency: "IQD" }))).toContain("unitCost");
    expect(issues(phone({ unitCost: 200.55, currency: "USD" }))).toEqual([]);
    expect(issues(phone({ unitCost: 200.555, currency: "USD" }))).toContain("unitCost");
    expect(issues(phone({ currency: "EUR" }))).toContain("currency");
  });
  it("sums cost per currency without mixing and without float drift", () => {
    const a = normalizeExistingStockRow(phone({ unitCost: 0.1, currency: "USD" }));
    const b = normalizeExistingStockRow(accessory({ quantity: 3, unitCost: 0.2, currency: "USD" }));
    const c = normalizeExistingStockRow(accessory({ quantity: 4, unitCost: 2500 }));
    if (!a.ok || !b.ok || !c.ok) throw new Error("fixtures must be valid");
    expect(sumExistingStockCost([a.item, b.item, c.item])).toEqual({ iqd: 10000, usd: 0.7 });
  });
  it("reason is mandatory and 'other' needs a note", () => {
    expect(issues(phone({ reason: "" }))).toContain("reason");
    expect(issues(phone({ reason: "nonsense" }))).toContain("reason");
    expect(issues(phone({ reason: "other" }))).toContain("reasonNote");
    expect(issues(phone({ reason: "other", reasonNote: "ab" }))).toContain("reasonNote");
    expect(issues(phone({ reason: "other", reasonNote: "جهاز قديم من الشريك" }))).toEqual([]);
  });
  it("accepts Arabic and English labels and aliases for type, condition, reason and destination", () => {
    const arabic = normalizeExistingStockRow({ productType: "موبايل", name: "x", imei: "350000000000002", unitCost: "250,000", condition: "مستعمل", reason: "زيادة جرد", destination: "صيانة" });
    expect(arabic.ok).toBe(true);
    if (arabic.ok) expect(arabic.item).toMatchObject({ productType: "phone", condition: "used", reason: "inventory_surplus", destination: "maintenance", unitCost: 250000 });
    const english = normalizeExistingStockRow({ productType: "Accessory", name: "x", quantity: 2, unitCost: 5, currency: "usd", condition: "NEW", reason: "Opening balance" });
    expect(english.ok).toBe(true);
  });
  it("rejects unknown type and an unknown condition", () => {
    expect(issues(phone({ productType: "car" }))).toContain("productType");
    expect(issues(phone({ condition: "broken?" }))).toContain("condition");
    expect(issues(phone({ condition: "" }))).toContain("condition");
  });
  it("maintenance routing is for phones only", () => {
    expect(issues(phone({ destination: "maintenance" }))).toEqual([]);
    expect(issues(accessory({ destination: "maintenance" }))).toContain("destination");
  });
  it("rejects spreadsheet formula starts in text cells", () => {
    expect(issues(phone({ name: "=HYPERLINK(\"http://x\")" }))).toContain("name");
    expect(issues(phone({ name: "+cmd" }))).toContain("name");
    expect(issues(phone({ name: "@SUM(1)" }))).toContain("name");
    expect(issues(phone({ name: "-1+1" }))).toContain("name");
  });
  it("trims the IMEI and rejects implausible values", () => {
    const result = normalizeExistingStockRow(phone({ imei: "  350000000000003  " }));
    expect(result.ok && result.item.imei).toBe("350000000000003");
    expect(issues(phone({ imei: "12" }))).toContain("imei");
  });
  it("sale price is optional and must be a whole non-negative dinar amount", () => {
    expect(issues(phone({ salePriceDinar: "" }))).toEqual([]);
    expect(issues(phone({ salePriceDinar: -1 }))).toContain("salePriceDinar");
    expect(issues(phone({ salePriceDinar: 10.5 }))).toContain("salePriceDinar");
  });
  it("strips control characters and truncates long text", () => {
    const result = normalizeExistingStockRow(phone({ name: "A\u0000B\n" + "x".repeat(400) }));
    expect(result.ok && result.item.name.length).toBe(255);
    expect(result.ok && result.item.name.startsWith("A B")).toBe(true);
  });
  it("every reason maps to a source and the void journal type is not a money reversal", () => {
    for (const reason of EXISTING_STOCK_REASONS) expect(EXISTING_STOCK_REASON_TO_SOURCE[reason]).toBeTruthy();
    expect(EXISTING_STOCK_REASON_TO_SOURCE.inventory_surplus).toBe("stock_count_surplus");
    expect(EXISTING_STOCK_REASON_TO_SOURCE.opening_balance).toBe("manual_opening");
    expect(EXISTING_STOCK_VOID_JOURNAL_TYPE.endsWith("_reversal")).toBe(false);
  });
  it("marks only the reserved supplier id as existing stock", () => {
    expect(isExistingStockSupplierId(EXISTING_STOCK_SUPPLIER_ID)).toBe(true);
    expect(isExistingStockSupplierId("supplier-1")).toBe(false);
    expect(isExistingStockSupplierId(null)).toBe(false);
  });
  it("the import cap is 500 rows", () => {
    expect(EXISTING_STOCK_MAX_IMPORT_ROWS).toBe(500);
  });
  it("canonical batch text ignores whitespace noise but changes with any business field", () => {
    const a = normalizeExistingStockRow(phone());
    const b = normalizeExistingStockRow(phone({ name: "  iPhone   13 " }));
    const c = normalizeExistingStockRow(phone({ unitCost: 300001 }));
    if (!a.ok || !b.ok || !c.ok) throw new Error("fixtures must be valid");
    expect(canonicalExistingStockItems([a.item])).toBe(canonicalExistingStockItems([b.item]));
    expect(canonicalExistingStockItems([a.item])).not.toBe(canonicalExistingStockItems([c.item]));
  });
  it("template columns round-trip through the header mapper in Arabic, English and key form", () => {
    for (const column of EXISTING_STOCK_TEMPLATE_COLUMNS) {
      expect(existingStockColumnKey(column.ar)).toBe(column.key);
      expect(existingStockColumnKey(column.en.toUpperCase())).toBe(column.key);
      expect(existingStockColumnKey(String(column.key))).toBe(column.key);
    }
    expect(existingStockColumnKey("something else")).toBeNull();
    const keys = EXISTING_STOCK_TEMPLATE_COLUMNS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining(["reason", "destination", "unitCost", "imei", "quantity"]));
  });
});
