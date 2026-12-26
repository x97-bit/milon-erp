import { compareInvoiceItemIds, cumulativeInvoiceShare } from "./invoiceRevenueMath";

/** DB-free merchandise accounting. All IQD source amounts are stored integers. */
export const accountingItemCategoryKeys = ["phones", "accessories", "spareParts", "other", "unknown", "invoiceAdjustments"] as const;
export type AccountingItemCategory = typeof accountingItemCategoryKeys[number];
type Amount = number | string | null | undefined;
export type AccountingInvoiceRow = {
  invoiceId: string; invoiceRevenue: Amount; invoiceRevenueUSD?: Amount;
  itemId?: string | null; productType?: string | null; quantity?: Amount;
  priceDinar?: Amount; purchaseCostDinar?: Amount;
};
export type AccountingReturnRow = {
  returnId: string; refundAmountDinar: Amount; refundAmountUSD?: Amount; quantity: Amount;
  itemId?: string | null; productType?: string | null; purchaseCostDinar?: Amount;
};
export type AccountingLegacyRow = {
  id: string; totalPrice: Amount; quantity: Amount; purchasePriceDinar?: Amount;
  overlapsInvoice?: boolean | number | string | null;
};
const number = (value: Amount) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
export function accountingCategoryFor(productType?: string | null): AccountingItemCategory {
  switch (productType) {
    case "phone": return "phones";
    case "accessory": return "accessories";
    case "spare_part": return "spareParts";
    case "other": return "other";
    default: return "unknown";
  }
}
const emptyCategory = () => ({ revenue: 0, returns: 0, netRevenue: 0, cost: 0, returnedCost: 0, netCost: 0, quantity: 0, returnedQuantity: 0, lineCount: 0, invoiceCount: 0, legacyCount: 0 });
/** Cumulative rational rounding matches the return allocator; shares telescope exactly. */
const roundedShare = cumulativeInvoiceShare;
export function buildAccountingItemBreakdown(
  invoiceRows: AccountingInvoiceRow[], returnRows: AccountingReturnRow[], legacyRows: AccountingLegacyRow[],
) {
  const categories = Object.fromEntries(accountingItemCategoryKeys.map(key => [key, emptyCategory()])) as Record<AccountingItemCategory, ReturnType<typeof emptyCategory>>;
  const diagnostics = { missingLineCosts: 0, unclassifiedLines: 0, invoicesWithoutItems: 0, excludedLegacyRows: 0, missingReturnItems: 0, legacyMissingCosts: 0, legacyCostBasis: "stored_legacy_inventory_purchase_price" as const };
  const invoices = new Map<string, AccountingInvoiceRow[]>();
  for (const row of invoiceRows) {
    if (!row.invoiceId) continue;
    const rows = invoices.get(row.invoiceId) || [];
    rows.push(row); invoices.set(row.invoiceId, rows);
  }
  let invoiceRevenue = 0, invoiceRevenueUSD = 0;
  for (const rows of invoices.values()) {
    const total = number(rows[0].invoiceRevenue);
    invoiceRevenue += total; invoiceRevenueUSD += number(rows[0].invoiceRevenueUSD);
    // Join multiplicity must not duplicate an immutable invoice line.
    const lines = [...new Map(rows.filter(row => row.itemId).map(row => [row.itemId!, row])).values()]
      .sort((a, b) => compareInvoiceItemIds(a.itemId!, b.itemId!));
    if (lines.length === 0) diagnostics.invoicesWithoutItems++;
    const gross = (row: AccountingInvoiceRow) => Math.max(0, number(row.priceDinar)) * Math.max(0, number(row.quantity));
    // Stored invoice total is already discounted; allocating it avoids a second
    // discount and reconciles even legacy/missing subtotal or exchange-adjusted invoices.
    const base = lines.reduce((sum, row) => sum + gross(row), 0);
    let position = 0;
    const seenCategories = new Set<AccountingItemCategory>();
    for (const row of lines) {
      const key = accountingCategoryFor(row.productType);
      if (key === "unknown") diagnostics.unclassifiedLines++;
      const category = categories[key];
      const next = position + gross(row);
      category.revenue += base > 0 ? roundedShare(next, total, base) - roundedShare(position, total, base) : 0;
      position = next;
      if (row.purchaseCostDinar == null) diagnostics.missingLineCosts++;
      category.cost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity));
      category.quantity += Math.max(0, number(row.quantity));
      category.lineCount++;
      seenCategories.add(key);
    }
    if (base === 0 && total !== 0) {
      categories.invoiceAdjustments.revenue += total;
      seenCategories.add("invoiceAdjustments");
    }
    for (const key of seenCategories) categories[key].invoiceCount++;
  }
  let returnsCount = 0, refundsUSD = 0;
  const seenReturns = new Set<string>();
  for (const row of returnRows) {
    if (!row.returnId || seenReturns.has(row.returnId)) continue;
    seenReturns.add(row.returnId); returnsCount++;
    if (!row.itemId) diagnostics.missingReturnItems++;
    else if (row.purchaseCostDinar == null) diagnostics.missingLineCosts++;
    const category = categories[row.itemId ? accountingCategoryFor(row.productType) : "unknown"];
    category.returns += number(row.refundAmountDinar);
    refundsUSD += number(row.refundAmountUSD);
    category.returnedQuantity += Math.max(0, number(row.quantity));
    // A missing line does not justify guessing a historical cost.
    if (row.itemId) category.returnedCost += number(row.purchaseCostDinar) * Math.max(0, number(row.quantity));
  }
  let legacyRevenue = 0, legacyCount = 0;
  const seenLegacy = new Set<string>();
  for (const row of legacyRows) {
    if (!row.id || seenLegacy.has(row.id)) continue;
    seenLegacy.add(row.id);
    if (row.overlapsInvoice === true || number(row.overlapsInvoice as Amount) !== 0) { diagnostics.excludedLegacyRows++; continue; }
    const category = categories.accessories;
    const revenue = number(row.totalPrice); // Already net of the legacy row discount.
    category.revenue += revenue; legacyRevenue += revenue;
    category.cost += number(row.purchasePriceDinar) * Math.max(0, number(row.quantity));
    if (row.purchasePriceDinar == null) diagnostics.legacyMissingCosts++;
    category.quantity += Math.max(0, number(row.quantity)); category.lineCount++; category.legacyCount++; legacyCount++;
  }
  for (const category of Object.values(categories)) {
    category.netRevenue = category.revenue - category.returns;
    category.netCost = category.cost - category.returnedCost;
  }
  const sum = (field: "revenue" | "returns" | "cost" | "returnedCost") => Object.values(categories).reduce((total, category) => total + category[field], 0);
  const grossRevenue = sum("revenue"), refunds = sum("returns"), cost = sum("cost"), returnedCost = sum("returnedCost");
  return { categories, totals: { invoiceRevenue, invoiceRevenueUSD, legacyRevenue, grossRevenue, refunds, refundsUSD, netRevenue: grossRevenue - refunds, cost, returnedCost, netCost: cost - returnedCost, invoiceCount: invoices.size, legacyCount, returnsCount }, diagnostics };
}
export type AccountingItemBreakdown = ReturnType<typeof buildAccountingItemBreakdown>;
