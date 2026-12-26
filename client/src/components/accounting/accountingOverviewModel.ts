/** Pure projections of the canonical report. Never recompute or confirm server profit. */
export function accountingOverviewModel(overview: {
  itemBreakdown?: {
    totals: {
      invoiceCount: number;
      legacyCount: number;
      netCost: number | null;
    };
  };
  counts: {
    phoneSales?: number;
    accessories?: number;
    externalMaintenance?: number;
  };
  costs: {
    purchases?: number;
    accessories?: number;
    externalMaintenance?: number;
    payroll?: number;
    payrollUSD?: number;
    warrantyRefunds?: number;
    warrantyReplacements?: number;
    expenses?: number;
  };
  profit: { net: number | null };
  revenue: { total: number; phonesUSD?: number };
  returns?: { count?: number };
  diagnostics?: { maintenanceMissingCosts?: number };
}) {
  const productCount = overview.itemBreakdown
    ? overview.itemBreakdown.totals.invoiceCount +
      overview.itemBreakdown.totals.legacyCount
    : (overview.counts.phoneSales || 0) + (overview.counts.accessories || 0);
  const totalCOGS =
    (overview.itemBreakdown?.totals.netCost ??
      (overview.costs.purchases || 0) + (overview.costs.accessories || 0)) +
    (overview.costs.externalMaintenance || 0);
  const payrollCost = overview.costs.payroll || 0;
  const warrantyCost =
    (overview.costs.warrantyRefunds || 0) +
    (overview.costs.warrantyReplacements || 0);
  const operatingExpenses =
    (overview.costs.expenses || 0) + payrollCost + warrantyCost;
  const netProfit = overview.profit.net;
  const hasAccountingActivity = [
    productCount,
    overview.returns?.count,
    overview.revenue.total,
    overview.revenue.phonesUSD,
    totalCOGS,
    operatingExpenses,
    overview.costs.payrollUSD,
    overview.counts.externalMaintenance,
    overview.diagnostics?.maintenanceMissingCosts,
  ].some(value => Number(value || 0) !== 0);

  return {
    productCount,
    totalCOGS,
    payrollCost,
    warrantyCost,
    operatingExpenses,
    netProfit,
    hasAccountingActivity,
  };
}
