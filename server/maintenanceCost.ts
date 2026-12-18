export type NumericValue = number | string | null | undefined;

function nonNegative(value: NumericValue): number {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function calculatePurchaseUnitCostIQD(purchase: {
  purchaseCurrency?: string | null;
  priceOriginal?: NumericValue;
  priceIQD?: NumericValue;
  priceUSD?: NumericValue;
  exchangeRateAtPurchase?: NumericValue;
}): number {
  const storedIQD = nonNegative(purchase.priceIQD);
  if (storedIQD > 0) return Math.round(storedIQD);

  const original = nonNegative(purchase.priceOriginal);
  if (purchase.purchaseCurrency === "IQD") return Math.round(original);

  const usd = original || nonNegative(purchase.priceUSD);
  const rate = nonNegative(purchase.exchangeRateAtPurchase);
  if (usd <= 0 || rate <= 0) return 0;
  return Math.round(usd * rate);
}

export function calculateMaintenanceCostIQD(input: {
  laborCostDinar?: NumericValue;
  partsCostDinar?: NumericValue;
}): { laborCostDinar: number; partsCostDinar: number; totalMaintenanceCostDinar: number } {
  const laborCostDinar = Math.round(nonNegative(input.laborCostDinar));
  const partsCostDinar = Math.round(nonNegative(input.partsCostDinar));
  return {
    laborCostDinar,
    partsCostDinar,
    totalMaintenanceCostDinar: laborCostDinar + partsCostDinar,
  };
}
