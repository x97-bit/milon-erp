/**
 * Tests for loyalty customer enrichment and raffle eligibility
 */
import { describe, it, expect } from "vitest";

// Test the getMembershipLevel logic (replicated from loyaltyRouter)
function getMembershipLevel(lifetimePoints: number): string {
  if (lifetimePoints >= 10000) return "platinum";
  if (lifetimePoints >= 5000) return "gold";
  if (lifetimePoints >= 1000) return "silver";
  return "bronze";
}

// Test the raffle weighted selection logic
function weightedRandomSelect(eligible: { phone: string; lifetimePoints: number }[], randomValue: number) {
  const totalPoints = eligible.reduce((sum, c) => sum + c.lifetimePoints, 0);
  let random = randomValue * totalPoints;
  let winner = eligible[0];
  for (const customer of eligible) {
    random -= customer.lifetimePoints;
    if (random <= 0) {
      winner = customer;
      break;
    }
  }
  return winner;
}

// Test the sales data enrichment mapping
function enrichCustomersWithSales(
  customers: { id: number; phone: string; totalPoints: number }[],
  salesData: { customerPhone: string; purchaseCount: number; totalSpent: number }[]
) {
  const salesMap: Record<string, { purchaseCount: number; totalSpent: number }> = {};
  salesData.forEach(s => {
    if (s.customerPhone) salesMap[s.customerPhone] = { purchaseCount: s.purchaseCount, totalSpent: s.totalSpent };
  });
  return customers.map(c => ({
    ...c,
    purchaseCount: salesMap[c.phone]?.purchaseCount || 0,
    totalSpent: salesMap[c.phone]?.totalSpent || 0,
  }));
}

// Test the validateLoyaltyAction logic
function validateLoyaltyAction(invoiceProfit: number, actionCost: number, maxLoyaltyCostPct: number) {
  const maxCost = invoiceProfit * maxLoyaltyCostPct;
  if (actionCost > maxCost) {
    return { allowed: false, reason: "يتجاوز الميزانية المسموحة", maxAllowed: maxCost };
  }
  return { allowed: true, maxAllowed: maxCost };
}

describe("Loyalty Customer System", () => {
  describe("Membership Level Calculation", () => {
    it("should return bronze for 0 points", () => {
      expect(getMembershipLevel(0)).toBe("bronze");
    });

    it("should return bronze for 999 points", () => {
      expect(getMembershipLevel(999)).toBe("bronze");
    });

    it("should return silver for 1000 points", () => {
      expect(getMembershipLevel(1000)).toBe("silver");
    });

    it("should return gold for 5000 points", () => {
      expect(getMembershipLevel(5000)).toBe("gold");
    });

    it("should return platinum for 10000+ points", () => {
      expect(getMembershipLevel(10000)).toBe("platinum");
      expect(getMembershipLevel(50000)).toBe("platinum");
    });
  });

  describe("Customer Enrichment with Sales Data", () => {
    it("should enrich customers with purchase count and total spent", () => {
      const customers = [
        { id: 1, phone: "07701234567", totalPoints: 100 },
        { id: 2, phone: "07709876543", totalPoints: 50 },
      ];
      const salesData = [
        { customerPhone: "07701234567", purchaseCount: 5, totalSpent: 500000 },
        { customerPhone: "07709876543", purchaseCount: 2, totalSpent: 200000 },
      ];

      const enriched = enrichCustomersWithSales(customers, salesData);
      expect(enriched[0].purchaseCount).toBe(5);
      expect(enriched[0].totalSpent).toBe(500000);
      expect(enriched[1].purchaseCount).toBe(2);
      expect(enriched[1].totalSpent).toBe(200000);
    });

    it("should return 0 for customers without sales", () => {
      const customers = [
        { id: 1, phone: "07701234567", totalPoints: 0 },
      ];
      const salesData: { customerPhone: string; purchaseCount: number; totalSpent: number }[] = [];

      const enriched = enrichCustomersWithSales(customers, salesData);
      expect(enriched[0].purchaseCount).toBe(0);
      expect(enriched[0].totalSpent).toBe(0);
    });
  });

  describe("Raffle Weighted Random Selection", () => {
    it("should select customer based on weighted random", () => {
      const eligible = [
        { phone: "07701111111", lifetimePoints: 100 },
        { phone: "07702222222", lifetimePoints: 900 },
      ];

      // randomValue 0.05 → 0.05 * 1000 = 50, first customer has 100 points → 50-100 = -50 → first wins
      const winner1 = weightedRandomSelect(eligible, 0.05);
      expect(winner1.phone).toBe("07701111111");

      // randomValue 0.5 → 0.5 * 1000 = 500, first has 100 → 500-100=400 → second has 900 → 400-900=-500 → second wins
      const winner2 = weightedRandomSelect(eligible, 0.5);
      expect(winner2.phone).toBe("07702222222");
    });

    it("should only select from customers with lifetimePoints > 0", () => {
      const allCustomers = [
        { phone: "07701111111", lifetimePoints: 0 },
        { phone: "07702222222", lifetimePoints: 500 },
        { phone: "07703333333", lifetimePoints: 300 },
      ];

      const eligible = allCustomers.filter(c => c.lifetimePoints > 0);
      expect(eligible.length).toBe(2);
      expect(eligible[0].phone).toBe("07702222222");
    });

    it("should handle single eligible customer", () => {
      const eligible = [
        { phone: "07701111111", lifetimePoints: 100 },
      ];

      const winner = weightedRandomSelect(eligible, 0.99);
      expect(winner.phone).toBe("07701111111");
    });
  });

  describe("Loyalty Action Validation (Auto-Guard)", () => {
    it("should allow action within budget", () => {
      const result = validateLoyaltyAction(100000, 5000, 0.1); // 10% of 100k = 10k, cost 5k
      expect(result.allowed).toBe(true);
      expect(result.maxAllowed).toBe(10000);
    });

    it("should reject action exceeding budget", () => {
      const result = validateLoyaltyAction(100000, 15000, 0.1); // 10% of 100k = 10k, cost 15k
      expect(result.allowed).toBe(false);
      expect(result.maxAllowed).toBe(10000);
    });

    it("should handle zero profit gracefully", () => {
      const result = validateLoyaltyAction(0, 5000, 0.1);
      expect(result.allowed).toBe(false);
      expect(result.maxAllowed).toBe(0);
    });
  });
});
