import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("internal maintenance cost UI contract", () => {
  const source = readFileSync("client/src/pages/InternalMaintenanceTab.tsx", "utf8");

  it("submits labor only and renders registered parts as a server-calculated read-only amount", () => {
    expect(source).toContain("laborCostDinar: returnForm.laborCost");
    expect(source).toContain("completionPartsCost");
    expect(source).toContain("محسوبة خادمياً من القطع المصروفة");
    expect(source).not.toContain("returnForm.partsCost");
  });

  it("does not contain a hard-coded 1,480 purchase conversion", () => {
    expect(source).not.toMatch(/\*\s*1480/);
    expect(source).toContain("item.purchaseCostDinar");
    expect(source).toContain("item.totalDeviceCostDinar");
  });
});
