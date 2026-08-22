import { describe, it, expect } from "vitest";

/**
 * Financial Reports Consistency Tests
 * 
 * These tests verify that all financial report endpoints use the same
 * data sources and calculation methods for consistent results.
 * 
 * Key consistency rules:
 * 1. COGS always comes from saleItems.purchaseCostDinar (not supplier_purchases or inventory)
 * 2. Maintenance revenue uses chargeAmount column (not service_charge)
 * 3. Maintenance date filter uses completedDate (not receivedDate)
 * 4. Returns are deducted from revenue in all reports
 * 5. Accessories revenue is included in all reports
 * 6. Margin is calculated from netProfit (not grossProfit)
 */

import * as fs from "fs";
import * as path from "path";

const ROUTER_PATH = path.join(__dirname, "accountingRouter.ts");

describe("Financial Reports Consistency", () => {
  let routerCode: string;

  beforeAll(() => {
    routerCode = fs.readFileSync(ROUTER_PATH, "utf-8");
  });

  describe("P&L Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS, not supplier_purchases", () => {
      // P&L should NOT use supplier_purchases for cost
      const pnlSection = extractSection(routerCode, "profitAndLoss:", "cashFlow:");
      expect(pnlSection).not.toContain("total_cost_iqd");
      expect(pnlSection).not.toContain("supplierPurchases");
      // Should use saleItems.purchaseCostDinar
      expect(pnlSection).toContain("saleItems.purchaseCostDinar");
    });

    it("should use chargeAmount for maintenance revenue, not service_charge", () => {
      const pnlSection = extractSection(routerCode, "profitAndLoss:", "cashFlow:");
      expect(pnlSection).not.toContain("service_charge");
      expect(pnlSection).toContain("chargeAmount");
    });

    it("should use completedDate for maintenance date filter", () => {
      const pnlSection = extractSection(routerCode, "profitAndLoss:", "cashFlow:");
      expect(pnlSection).toContain("completedDate");
      // Should NOT use receivedDate for revenue filtering
      expect(pnlSection).not.toContain("receivedDate");
    });

    it("should include accessories revenue", () => {
      const pnlSection = extractSection(routerCode, "profitAndLoss:", "cashFlow:");
      expect(pnlSection).toContain("accessoriesSales");
    });

    it("should deduct returns from revenue", () => {
      const pnlSection = extractSection(routerCode, "profitAndLoss:", "cashFlow:");
      expect(pnlSection).toContain("returns");
      expect(pnlSection).toContain("refundAmountDinar");
    });
  });

  describe("Period Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expect(periodSection).toContain("saleItems.purchaseCostDinar");
    });

    it("should deduct returns from revenue", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expect(periodSection).toContain("returns");
      expect(periodSection).toContain("totalRefunds");
    });

    it("should use netProfit for margin calculation", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expect(periodSection).toContain("netProfit / totalRevenue");
    });
  });

  describe("Daily Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expect(dailySection).toContain("saleItems.purchaseCostDinar");
    });

    it("should deduct returns from revenue", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expect(dailySection).toContain("returns");
      expect(dailySection).toContain("totalRefunds");
    });

    it("should use netProfit for margin calculation", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expect(dailySection).toContain("netProfit / totalRevenue");
    });
  });

  describe("Overview Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expect(overviewSection).toContain("saleItems.purchaseCostDinar");
    });

    it("should deduct returns from revenue", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expect(overviewSection).toContain("totalRefundsDinar");
    });

    it("should include accessories revenue", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expect(overviewSection).toContain("accessoriesSales");
    });
  });

  describe("Cash Flow Report", () => {
    it("should have fallback when journal_entries is empty", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("hasJournalData");
      expect(cashFlowSection).toContain("direct");
    });

    it("should include supplier payments in fallback", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("supplier_payment");
    });

    it("should include debt collections in fallback", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("debt_collection");
    });

    it("should include installment collections in fallback", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("installment_collection");
    });

    it("should include delivery settlements in fallback", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("delivery_settlement");
    });

    it("should include return refunds in fallback", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("return_refund");
    });
  });
});

/**
 * Extract a section of code between two markers
 */
function extractSection(code: string, startMarker: string, endMarker: string): string {
  const startIdx = code.indexOf(startMarker);
  const endIdx = code.indexOf(endMarker, startIdx + 1);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`Could not find section between "${startMarker}" and "${endMarker}"`);
  }
  return code.substring(startIdx, endIdx);
}
