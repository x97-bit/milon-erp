export type SupplierHistoryPayment = { paymentCurrency?: string | null; amountOriginal?: string | number | null; amountUSD?: string | number | null; reversal?: unknown };
/** Never use a supplier's preferred currency to reinterpret a payment. */
export function supplierPaymentTotals(payments: readonly SupplierHistoryPayment[]) {
  const totals = { USD: { original: 0, reversed: 0, net: 0 }, IQD: { original: 0, reversed: 0, net: 0 } };
  for (const payment of payments) {
    const currency = payment.paymentCurrency === "IQD" ? "IQD" : "USD";
    const amount = Number(payment.amountOriginal ?? payment.amountUSD ?? 0);
    totals[currency].original += amount;
    if (payment.reversal) totals[currency].reversed += amount;
  }
  for (const currency of ["USD", "IQD"] as const) {
    if (currency === "USD") {
      totals[currency].original = Math.round(totals[currency].original * 100) / 100;
      totals[currency].reversed = Math.round(totals[currency].reversed * 100) / 100;
    }
    totals[currency].net = currency === "USD" ? Math.round((totals[currency].original - totals[currency].reversed) * 100) / 100 : totals[currency].original - totals[currency].reversed;
  }
  return totals;
}
