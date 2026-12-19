import { describe, expect, it } from "vitest";
import { calculateSaleInventoryDecision } from "./saleInventory";

describe("sale inventory concurrency", () => {
  it("serializes two attempts for the last unit and permits exactly one sale", async () => {
    let locked = false;
    const waiters: Array<() => void> = [];
    let activeHolders = 0;
    let maxActiveHolders = 0;
    const inventory = { productType: "accessory", status: "in_stock", quantity: 1, reservedQuantity: 0 };

    const acquire = async () => {
      if (locked) await new Promise<void>((resolve) => waiters.push(resolve));
      else locked = true;
      activeHolders += 1;
      maxActiveHolders = Math.max(maxActiveHolders, activeHolders);
    };
    const release = () => {
      activeHolders -= 1;
      const next = waiters.shift();
      if (next) next();
      else locked = false;
    };

    const sellLastUnit = async () => {
      await acquire();
      try {
        const decision = calculateSaleInventoryDecision(inventory, 1);
        inventory.quantity = decision.remainingQuantity;
        inventory.status = decision.nextStatus;
        return "sold";
      } finally {
        release();
      }
    };

    const results = await Promise.allSettled([sellLastUnit(), sellLastUnit()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(inventory).toMatchObject({ quantity: 0, status: "sold" });
    expect(maxActiveHolders).toBe(1);
  });
});
