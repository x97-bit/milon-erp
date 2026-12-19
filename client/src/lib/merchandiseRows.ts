import type { AccountingItemBreakdown } from '../../../server/accountingItemCategories';

const labels = [
  ['spareParts', 'قطع الغيار', 'Spare parts'],
  ['other', 'منتجات أخرى', 'Other products'],
  ['unknown', 'غير مصنّف', 'Unclassified'],
  ['invoiceAdjustments', 'فروقات الفواتير', 'Invoice adjustments'],
] as const;

/** Gross line revenue: the statement shows all refunds once on its own line. Costs are after returns. */
export function merchandiseRows(data: { itemBreakdown?: AccountingItemBreakdown }) {
  const breakdown = data.itemBreakdown;
  if (!breakdown) return [];
  return labels.flatMap(([key, ar, en]) => {
    const r = breakdown.categories[key];
    return r && (r.revenue || r.returns || r.netCost || r.lineCount)
      ? [{ key, ar, en, revenue: r.revenue, cost: r.netCost, count: r.invoiceCount, net: r.netRevenue }]
      : [];
  });
}
