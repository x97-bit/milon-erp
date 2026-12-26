import { assessProfit } from './profitEvidence';
it('uses net, never gross or an invented zero for incomplete revenue margins', () => {
  const diagnostics = { legacyMissingCosts: 0, missingReturnItems: 0, invoicesWithoutItems: 0, missingLineCosts: 0 } as Parameters<typeof assessProfit>[0];
  expect(assessProfit(diagnostics, 0, 70, 30, 200).profit).toMatchObject({ gross: 70, net: 30, margin: '15.0' });
  expect(assessProfit(diagnostics, 1, 70, 30, 200).profit).toEqual({ knownGross: 70, knownNet: 30, gross: null, net: null, margin: null });
});
import { beforeAll, describe, it, expect } from "vitest";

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
const itemQueryCode = fs.readFileSync(path.join(__dirname, "accountingItemCategoryQuery.ts"), "utf-8");
const itemCategoryCode = fs.readFileSync(path.join(__dirname, "accountingItemCategories.ts"), "utf-8");

function expectStoredItemCostSource(section: string) {
  expect(section).toContain("const itemBreakdown = await loadAccountingItemBreakdown({");
  expect(section).toMatch(/const totalCosts? = itemBreakdown\.totals\.netCost \+/);
  expect(itemQueryCode).toContain("purchaseCostDinar: saleItems.purchaseCostDinar");
  expect(itemQueryCode).toContain(".from(sales).leftJoin(saleItems, and(");
  expect(itemQueryCode).toContain("eq(saleItems.saleId, sales.id), eq(saleItems.storeId, sales.storeId)");
  expect(itemQueryCode).toContain("return buildAccountingItemBreakdown(invoiceRows, returnRows, legacyRows)");
  expect(itemCategoryCode).toContain("category.cost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity))");
  expect(itemCategoryCode).toContain("category.returnedCost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity))");
  expect(itemCategoryCode).toContain("category.netCost = category.cost - category.returnedCost");
  expect(itemCategoryCode).toContain("netCost: cost - returnedCost");
  expect(itemQueryCode).not.toContain("supplierPurchases");
  expect(itemQueryCode).not.toContain("inventory.purchaseCostDinar");
}

function expectNetOfReturnsSource(section: string) {
  expect(section).toContain("const itemBreakdown = await loadAccountingItemBreakdown({");
  expect(section).toMatch(/returns: and\([^\n]*eq\(returns\.status, "completed"\), returnOnPostedSale\(\)\)/);
  expect(section).toContain("const totalRevenue = itemBreakdown.totals.netRevenue +");
  expect(itemQueryCode).toContain("refundAmountDinar: returns.refundAmountDinar");
  expect(itemQueryCode).toContain(".from(returns).leftJoin(saleItems, and(");
  expect(itemQueryCode).toContain(".where(conditions.returns)");
  expect(itemQueryCode).toContain("return buildAccountingItemBreakdown(invoiceRows, returnRows, legacyRows)");
  expect(itemCategoryCode).toContain("category.returns += number(row.refundAmountDinar)");
  expect(itemCategoryCode).toContain('refunds = sum("returns")');
  expect(itemCategoryCode).toContain("netRevenue: grossRevenue - refunds");
}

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
      // Trace the shared loader through to stored line costs, including returned units.
      expectStoredItemCostSource(pnlSection);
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
      expectNetOfReturnsSource(pnlSection);
    });
  });

  describe("Period Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expectStoredItemCostSource(periodSection);
    });

    it("should deduct returns from revenue", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expect(periodSection).toContain("returns");
      expect(periodSection).toContain("totalRefunds");
      expectNetOfReturnsSource(periodSection);
    });

    it("should use netProfit for margin calculation", () => {
      const periodSection = extractSection(routerCode, "period: protectedProcedure", "topItems:");
      expect(periodSection).toContain("grossProfit, netProfit, totalRevenue)");
      expect(periodSection).toContain("profit: assessment.profit");
      expect(fs.readFileSync(path.join(__dirname, "profitEvidence.ts"), "utf-8")).toContain("knownNet / revenue");
    });
  });

  describe("Daily Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expectStoredItemCostSource(dailySection);
    });

    it("should deduct returns from revenue", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expect(dailySection).toContain("returns");
      expect(dailySection).toContain("totalRefunds");
      expectNetOfReturnsSource(dailySection);
    });

    it("should use netProfit for margin calculation", () => {
      const dailySection = extractSection(routerCode, "daily: protectedProcedure", "period: protectedProcedure");
      expect(dailySection).toContain("grossProfit, netProfit, totalRevenue)");
      expect(dailySection).toContain("profit: assessment.profit");
      expect(fs.readFileSync(path.join(__dirname, "profitEvidence.ts"), "utf-8")).toContain("knownNet / revenue");
    });
  });

  describe("Overview Report", () => {
    it("should use saleItems.purchaseCostDinar for COGS", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expectStoredItemCostSource(overviewSection);
    });

    it("should deduct returns from revenue", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expect(overviewSection).toContain("totalRefundsDinar");
      expectNetOfReturnsSource(overviewSection);
    });

    it("should include accessories revenue", () => {
      const overviewSection = extractSection(routerCode, "overview: protectedProcedure", "profitAndLoss:");
      expect(overviewSection).toContain("accessoriesSales");
    });
  });

  describe("Cash Flow Report", () => {
    it("uses tenant-scoped cash-register movements rather than journals or reconstructed business aggregates", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain(".from(schema.cashRegisterTransactions)");
      expect(cashFlowSection).toContain("eq(schema.cashRegisterTransactions.storeId, storeId)");
      expect(cashFlowSection).not.toContain("journalEntries");
      expect(cashFlowSection).not.toContain("supplierPayments");
      expect(cashFlowSection).not.toContain("debtPayments");
      expect(cashFlowSection).not.toContain("installmentPayments");
      expect(cashFlowSection).not.toContain("deliveryTransactions");
      expect(cashFlowSection).not.toContain("externalMaintenance");
    });

    it("separates positive cash-in and cash-out drawer movements by direction and transaction type", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain('eq(schema.cashRegisterTransactions.direction, "in")');
      expect(cashFlowSection).toContain('eq(schema.cashRegisterTransactions.direction, "out")');
      expect(cashFlowSection).toContain("schema.cashRegisterTransactions.amountIQD} > 0");
      expect(cashFlowSection).toContain(".groupBy(schema.cashRegisterTransactions.transactionType)");
      expect(cashFlowSection).toContain("totalIn - totalOut");
    });

    it("uses an inclusive Baghdad business-date range via a half-open timestamp interval", () => {
      const cashFlowSection = extractSection(routerCode, "cashFlow:", "receivables:");
      expect(cashFlowSection).toContain("const periodStart = businessDayStartUtc(dateFrom)");
      expect(cashFlowSection).toContain("const periodEndExclusive = businessDayEndUtcExclusive(dateTo)");
      expect(cashFlowSection).toContain("gte(schema.cashRegisterTransactions.createdAt, periodStart)");
      expect(cashFlowSection).toContain("lt(schema.cashRegisterTransactions.createdAt, periodEndExclusive)");
      expect(cashFlowSection).toContain('source: "direct" as const');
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
