import { describe, expect, it } from "vitest";
import { inventoryDeleteReason, validateInventoryCount } from "./inventorySafety";

const item = { productType: "accessory", quantity: 5, reservedQuantity: 2 };
describe("inventory safety without financial writes", () => {
  it.each(["phone", "accessory", "spare_part", "other"])("protects purchase links for %s including zero quantity", productType => {
    const stock = { productType, quantity: 0, purchaseId: "historical-purchase", status: "in_stock" };
    expect(inventoryDeleteReason(stock)).toBe("purchase");
  });
  it.each([{ saleId: "sale-a" }, { status: "sold" }])("protects sale identity %j", linked => {
    expect(inventoryDeleteReason(linked)).toBe("sale");
  });
  it.each([{ status: "reserved" }, { reservedQuantity: 1 }])("protects reservations %j", reserved => {
    expect(inventoryDeleteReason(reserved)).toBe("reservation");
  });
  it("allows genuinely unlinked stock for trash", () => expect(inventoryDeleteReason({ status: "in_stock", reservedQuantity: 0 })).toBeNull());
  it.each(["damage", "loss"] as const)("records %s as a signed safe reduction", operation => {
    expect(validateInventoryCount(item, 2, operation, "documented reason", 5)).toEqual({ recordedQuantity: 5, difference: -3 });
    expect(() => validateInventoryCount(item, 1, operation, "reason", 5)).toThrow(/محجوزة/);
    expect(() => validateInventoryCount(item, 5, operation, "reason", 5)).toThrow(/موجبة/);
    expect(() => validateInventoryCount(item, 6, operation, "reason", 5)).toThrow(/موجبة/);
    expect(() => validateInventoryCount(item, 3, operation, " ", 5)).toThrow(/مطلوب/);
  });
  it("rejects stale stock before writing a count", () => expect(() => validateInventoryCount(item, 3, "count", undefined, 4)).toThrow(/تغيرت/));
  it.each([{ productType: "phone", quantity: 1 }, { productType: "other", imei: "tracked", quantity: 1 }])("never counts IMEI devices %j", device => {
    expect(() => validateInventoryCount(device, 0, "loss", "missing")).toThrow(/IMEI/);
  });
  it("supports a single untracked unit reduction separately from an IMEI device", () => {
    expect(validateInventoryCount({ productType: "other", quantity: 1 }, 0, "damage", "broken", 1).difference).toBe(-1);
  });
  it("protects maintenance and invalid legacy reservations", () => {
    expect(() => validateInventoryCount({ ...item, itemStatus: "in_maintenance" }, 3, "count")).toThrow(/الصيانة/);
    expect(() => validateInventoryCount({ ...item, reservedQuantity: 1.5 }, 3, "count")).toThrow(/غير صالحة/);
  });
});
