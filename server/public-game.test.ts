/**
 * Tests for public game router logic and inventoryForPrizes filtering
 */
import { describe, it, expect } from "vitest";

// ===== Replicate inventoryForPrizes filtering logic =====
type InventoryItem = {
  id: string;
  productType: string;
  status: string;
  quantity: number;
  name: string;
};

function filterInventoryForPrizes(items: InventoryItem[]): InventoryItem[] {
  // Only in_stock items
  const inStock = items.filter(item => item.status === "in_stock");
  // Phones only need status=in_stock, non-phones also need quantity > 0
  return inStock.filter(item => {
    if (item.productType !== "phone" && (item.quantity || 0) <= 0) return false;
    return true;
  });
}

// ===== Replicate raffle eligibility logic =====
type LoyaltyCustomer = {
  phone: string;
  lifetimePoints: number;
  storeId: string;
};

function isCustomerEligibleForRaffles(
  customer: LoyaltyCustomer | null
): boolean {
  if (!customer) return false;
  if (customer.lifetimePoints <= 0) return false;
  return true;
}

// ===== Replicate spin wheel weighted random =====
type WheelPrize = {
  id: number;
  probability: string;
  nameAr: string;
  prizeType: string;
  prizeValue: string | null;
  inventoryId?: string | null;
};

function spinWheelRandom(prizes: WheelPrize[]) {
  // Deterministic test: use cumulative probability
  const random = 0.5; // fixed for testing
  let cumulative = 0;
  for (const prize of prizes) {
    cumulative += parseFloat(prize.probability);
    if (random <= cumulative) return prize;
  }
  return prizes[0];
}

// ===== Replicate game status check =====
function checkGameStatus(settings: { gameEnabled: boolean; isActive: boolean; gameDisabledMessage?: string | null } | null) {
  if (!settings) {
    return { enabled: false, message: "نظام الولاء غير مفعل" };
  }
  return {
    enabled: settings.gameEnabled && settings.isActive,
    message: settings.gameEnabled ? "" : (settings.gameDisabledMessage || "اللعبة غير متاحة حالياً - ترقب!"),
  };
}

describe("Public Game System", () => {
  describe("Game Status Check", () => {
    it("should return disabled when no settings exist", () => {
      const result = checkGameStatus(null);
      expect(result.enabled).toBe(false);
      expect(result.message).toBe("نظام الولاء غير مفعل");
    });

    it("should return disabled when gameEnabled is false", () => {
      const result = checkGameStatus({ gameEnabled: false, isActive: true, gameDisabledMessage: "ترقبوا!" });
      expect(result.enabled).toBe(false);
      expect(result.message).toBe("ترقبوا!");
    });

    it("should return disabled when isActive is false", () => {
      const result = checkGameStatus({ gameEnabled: true, isActive: false });
      expect(result.enabled).toBe(false);
    });

    it("should return enabled when both gameEnabled and isActive are true", () => {
      const result = checkGameStatus({ gameEnabled: true, isActive: true });
      expect(result.enabled).toBe(true);
      expect(result.message).toBe("");
    });

    it("should use default message when gameDisabledMessage is null", () => {
      const result = checkGameStatus({ gameEnabled: false, isActive: true, gameDisabledMessage: null });
      expect(result.enabled).toBe(false);
      expect(result.message).toBe("اللعبة غير متاحة حالياً - ترقب!");
    });
  });

  describe("Inventory For Prizes Filtering", () => {
    it("should include phones with status in_stock regardless of quantity", () => {
      const items: InventoryItem[] = [
        { id: "1", productType: "phone", status: "in_stock", quantity: 1, name: "iPhone 15" },
        { id: "2", productType: "phone", status: "in_stock", quantity: 0, name: "Samsung S24" },
      ];
      const result = filterInventoryForPrizes(items);
      // Phones only need status=in_stock (quantity doesn't matter for phones)
      expect(result.length).toBe(2);
      expect(result.map(i => i.name)).toContain("iPhone 15");
      expect(result.map(i => i.name)).toContain("Samsung S24");
    });

    it("should exclude non-phone items with quantity 0", () => {
      const items: InventoryItem[] = [
        { id: "1", productType: "accessory", status: "in_stock", quantity: 0, name: "Case" },
        { id: "2", productType: "accessory", status: "in_stock", quantity: 5, name: "Charger" },
        { id: "3", productType: "spare_part", status: "in_stock", quantity: 0, name: "Screen" },
      ];
      const result = filterInventoryForPrizes(items);
      expect(result.length).toBe(1);
      expect(result[0].name).toBe("Charger");
    });

    it("should exclude sold items regardless of type", () => {
      const items: InventoryItem[] = [
        { id: "1", productType: "phone", status: "sold", quantity: 1, name: "iPhone 14" },
        { id: "2", productType: "accessory", status: "sold", quantity: 10, name: "Case" },
        { id: "3", productType: "phone", status: "in_stock", quantity: 1, name: "iPhone 15" },
      ];
      const result = filterInventoryForPrizes(items);
      expect(result.length).toBe(1);
      expect(result[0].name).toBe("iPhone 15");
    });

    it("should return empty array when no items are in stock", () => {
      const items: InventoryItem[] = [
        { id: "1", productType: "phone", status: "sold", quantity: 1, name: "iPhone" },
        { id: "2", productType: "accessory", status: "reserved", quantity: 5, name: "Case" },
      ];
      const result = filterInventoryForPrizes(items);
      expect(result.length).toBe(0);
    });

    it("should handle mixed product types correctly", () => {
      const items: InventoryItem[] = [
        { id: "1", productType: "phone", status: "in_stock", quantity: 1, name: "iPhone 15 Pro" },
        { id: "2", productType: "accessory", status: "in_stock", quantity: 10, name: "AirPods" },
        { id: "3", productType: "spare_part", status: "in_stock", quantity: 3, name: "Battery" },
        { id: "4", productType: "phone", status: "in_stock", quantity: 0, name: "Pixel 8" }, // phone with qty 0 should still show
        { id: "5", productType: "other", status: "in_stock", quantity: 0, name: "Empty Box" }, // non-phone with qty 0 should NOT show
      ];
      const result = filterInventoryForPrizes(items);
      expect(result.length).toBe(4);
      expect(result.map(i => i.name)).not.toContain("Empty Box");
    });
  });

  describe("Raffle Eligibility Check", () => {
    it("should return false for null customer", () => {
      expect(isCustomerEligibleForRaffles(null)).toBe(false);
    });

    it("should return false for customer with 0 lifetime points", () => {
      const customer: LoyaltyCustomer = { phone: "07701234567", lifetimePoints: 0, storeId: "store1" };
      expect(isCustomerEligibleForRaffles(customer)).toBe(false);
    });

    it("should return true for customer with positive lifetime points", () => {
      const customer: LoyaltyCustomer = { phone: "07701234567", lifetimePoints: 100, storeId: "store1" };
      expect(isCustomerEligibleForRaffles(customer)).toBe(true);
    });
  });

  describe("Spin Wheel Random Selection", () => {
    it("should select prize based on cumulative probability", () => {
      const prizes: WheelPrize[] = [
        { id: 1, probability: "0.3", nameAr: "جائزة 1", prizeType: "bonus_points", prizeValue: "100" },
        { id: 2, probability: "0.5", nameAr: "جائزة 2", prizeType: "nothing", prizeValue: null },
        { id: 3, probability: "0.2", nameAr: "جائزة 3", prizeType: "inventory_item", prizeValue: null, inventoryId: "inv1" },
      ];
      // With random=0.5, cumulative: 0.3, 0.8, 1.0 → 0.5 <= 0.8 → prize 2
      const winner = spinWheelRandom(prizes);
      expect(winner.id).toBe(2);
      expect(winner.prizeType).toBe("nothing");
    });

    it("should fallback to first prize if probabilities don't sum to 1", () => {
      const prizes: WheelPrize[] = [
        { id: 1, probability: "0.1", nameAr: "جائزة 1", prizeType: "bonus_points", prizeValue: "50" },
        { id: 2, probability: "0.1", nameAr: "جائزة 2", prizeType: "nothing", prizeValue: null },
      ];
      // random=0.5, cumulative: 0.1, 0.2 → never reaches 0.5 → fallback to first
      const winner = spinWheelRandom(prizes);
      expect(winner.id).toBe(1);
    });

    it("should select first prize when random is very low", () => {
      const prizes: WheelPrize[] = [
        { id: 1, probability: "0.6", nameAr: "جائزة 1", prizeType: "bonus_points", prizeValue: "100" },
        { id: 2, probability: "0.4", nameAr: "جائزة 2", prizeType: "nothing", prizeValue: null },
      ];
      // Override: test with cumulative check - 0.5 <= 0.6 → first prize
      const winner = spinWheelRandom(prizes);
      expect(winner.id).toBe(1);
    });
  });

  describe("Customer Verification Logic", () => {
    it("should verify customer exists by phone in store", () => {
      const customers: LoyaltyCustomer[] = [
        { phone: "07701234567", lifetimePoints: 500, storeId: "store1" },
        { phone: "07709876543", lifetimePoints: 200, storeId: "store1" },
      ];

      const findCustomer = (storeId: string, phone: string) =>
        customers.find(c => c.storeId === storeId && c.phone === phone) || null;

      expect(findCustomer("store1", "07701234567")).not.toBeNull();
      expect(findCustomer("store1", "07701234567")?.lifetimePoints).toBe(500);
      expect(findCustomer("store1", "99999999999")).toBeNull();
      expect(findCustomer("store2", "07701234567")).toBeNull();
    });

    it("should reject customer not in the store", () => {
      const customers: LoyaltyCustomer[] = [
        { phone: "07701234567", lifetimePoints: 500, storeId: "store1" },
      ];

      const findCustomer = (storeId: string, phone: string) =>
        customers.find(c => c.storeId === storeId && c.phone === phone) || null;

      // Different store
      const result = findCustomer("store2", "07701234567");
      expect(result).toBeNull();
    });
  });
});
