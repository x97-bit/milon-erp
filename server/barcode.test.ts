/**
 * Barcode Scanner Integration Tests
 * Tests the barcode detection logic and inventory lookup
 */

import { describe, it, expect } from "vitest";

// Simulate the barcode scanner detection logic
const SCANNER_CONFIG = {
  MAX_KEYSTROKE_INTERVAL: 50,
  MIN_BARCODE_LENGTH: 5,
  MAX_BARCODE_LENGTH: 50,
};

function isValidBarcode(input: string): boolean {
  const trimmed = input.trim();
  return (
    trimmed.length >= SCANNER_CONFIG.MIN_BARCODE_LENGTH &&
    trimmed.length <= SCANNER_CONFIG.MAX_BARCODE_LENGTH
  );
}

function findInventoryByBarcode(
  barcode: string,
  inventory: Array<{ id: string; imei: string; model: string; color: string }>
) {
  return inventory.find(
    (item) =>
      item.imei === barcode ||
      item.imei.includes(barcode) ||
      barcode.includes(item.imei)
  );
}

function isRapidInput(timestamps: number[]): boolean {
  if (timestamps.length < 3) return false;
  for (let i = 1; i < timestamps.length; i++) {
    if (timestamps[i] - timestamps[i - 1] > SCANNER_CONFIG.MAX_KEYSTROKE_INTERVAL) {
      return false;
    }
  }
  return true;
}

describe("Barcode Scanner Logic", () => {
  describe("Barcode Validation", () => {
    it("should accept valid IMEI numbers (15 digits)", () => {
      expect(isValidBarcode("352396471872693")).toBe(true);
    });

    it("should accept valid barcodes of minimum length", () => {
      expect(isValidBarcode("12345")).toBe(true);
    });

    it("should reject barcodes that are too short", () => {
      expect(isValidBarcode("1234")).toBe(false);
      expect(isValidBarcode("abc")).toBe(false);
      expect(isValidBarcode("")).toBe(false);
    });

    it("should reject barcodes that are too long", () => {
      const longBarcode = "1".repeat(51);
      expect(isValidBarcode(longBarcode)).toBe(false);
    });

    it("should handle whitespace-padded barcodes", () => {
      expect(isValidBarcode("  352396471872693  ")).toBe(true);
      expect(isValidBarcode("  12  ")).toBe(false);
    });
  });

  describe("Inventory Lookup by Barcode", () => {
    const mockInventory = [
      { id: "1", imei: "352396471872693", model: "iPhone 15 Pro", color: "Black" },
      { id: "2", imei: "867530912345678", model: "iPhone 14", color: "Blue" },
      { id: "3", imei: "490154203237518", model: "Samsung S24", color: "Green" },
    ];

    it("should find item by exact IMEI match", () => {
      const result = findInventoryByBarcode("352396471872693", mockInventory);
      expect(result).toBeDefined();
      expect(result!.model).toBe("iPhone 15 Pro");
    });

    it("should find item by partial IMEI match (barcode contains IMEI)", () => {
      const result = findInventoryByBarcode("00352396471872693", mockInventory);
      expect(result).toBeDefined();
      expect(result!.id).toBe("1");
    });

    it("should find item when IMEI contains barcode", () => {
      const result = findInventoryByBarcode("471872693", mockInventory);
      expect(result).toBeDefined();
      expect(result!.id).toBe("1");
    });

    it("should return undefined for non-matching barcode", () => {
      const result = findInventoryByBarcode("999999999999999", mockInventory);
      expect(result).toBeUndefined();
    });

    it("should handle empty inventory", () => {
      const result = findInventoryByBarcode("352396471872693", []);
      expect(result).toBeUndefined();
    });
  });

  describe("Rapid Input Detection (Scanner vs Manual)", () => {
    it("should detect rapid input as scanner (< 50ms between keystrokes)", () => {
      // Simulating scanner: keystrokes at 10ms intervals
      const timestamps = [1000, 1010, 1020, 1030, 1040, 1050];
      expect(isRapidInput(timestamps)).toBe(true);
    });

    it("should detect slow input as manual typing (> 50ms between keystrokes)", () => {
      // Simulating manual typing: keystrokes at 200ms intervals
      const timestamps = [1000, 1200, 1400, 1600, 1800];
      expect(isRapidInput(timestamps)).toBe(false);
    });

    it("should reject input with too few keystrokes", () => {
      const timestamps = [1000, 1010];
      expect(isRapidInput(timestamps)).toBe(false);
    });

    it("should detect mixed speed as manual (one slow gap breaks it)", () => {
      // Fast then slow
      const timestamps = [1000, 1010, 1020, 1200, 1210];
      expect(isRapidInput(timestamps)).toBe(false);
    });
  });
});
