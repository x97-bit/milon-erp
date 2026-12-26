import { buildSupplierStatement } from "./supplierStatement";
import type { readSupplierStatementPage } from "./supplierStatementPerformance";

/** Read-only adapter; never treats a stored/event mismatch as an approved opening. */
export function buildSupplierPurchaseStatement(input: Parameters<typeof buildSupplierStatement>[0] & { supplier: any }) {
  const statement = buildSupplierStatement(input);
  let usd = statement.totalsByCurrency.USD.opening;
  let iqd = statement.totalsByCurrency.IQD.opening;
  const paymentsById = new Map(input.payments.map(payment => [payment.id, payment]));
  const reversalsByPayment = new Map(input.reversals.map(row => [row.payment.id, row.reversal]));
  const timeline = statement.entries.map(entry => {
    const delta = entry.debit - entry.credit;
    if (entry.currency === "USD") usd = Math.round((usd + delta) * 100) / 100;
    else iqd += delta;
    return {
      ...entry,
      id: entry.type === "payment_reversal" || entry.type === "purchase_correction" ? entry.id : entry.referenceId,
      amountUSD: entry.currency === "USD" ? entry.debit + entry.credit : 0,
      amountIQD: entry.currency === "IQD" ? entry.debit + entry.credit : 0,
      runningBalanceUSD: usd,
      runningBalanceIQD: iqd,
      cashTransactionId: entry.type === "payment" ? paymentsById.get(entry.referenceId)?.cashTransactionId ?? null : null,
      reversal: entry.type === "payment" ? reversalsByPayment.get(entry.referenceId) ?? null : null,
    };
  });
  const sum = (type: string, currency: "USD" | "IQD") => {
    const value = timeline.filter(row => row.type === type && row.currency === currency)
      .reduce((total, row) => total + row.debit + row.credit, 0);
    return currency === "USD" ? Math.round(value * 100) / 100 : value;
  };
  const currentUSD = statement.totalsByCurrency.USD.current;
  const currentIQD = statement.totalsByCurrency.IQD.current;
  const storedUSD = Number(input.supplier.balanceUSD || 0);
  const storedIQD = Number(input.supplier.balanceIQD || 0);
  return {
    supplier: input.supplier,
    ...statement,
    reconciliation: {
      USD: { stored: storedUSD, rebuilt: currentUSD, difference: Math.round((storedUSD - currentUSD) * 100) / 100 },
      IQD: { stored: storedIQD, rebuilt: currentIQD, difference: storedIQD - currentIQD },
    },
    timeline,
    summary: {
      totalPurchasesUSD: sum("purchase", "USD"), totalPurchasesIQD: sum("purchase", "IQD"),
      netCorrectionsUSD: Math.round(timeline.filter(row => row.type === "purchase_correction" && row.currency === "USD").reduce((total, row) => total + row.debit - row.credit, 0) * 100) / 100,
      netCorrectionsIQD: timeline.filter(row => row.type === "purchase_correction" && row.currency === "IQD").reduce((total, row) => total + row.debit - row.credit, 0),
      totalPaidUSD: sum("payment", "USD"), totalPaidIQD: sum("payment", "IQD"),
      totalReversedUSD: sum("payment_reversal", "USD"), totalReversedIQD: sum("payment_reversal", "IQD"),
      netPaidUSD: Math.round((sum("payment", "USD") - sum("payment_reversal", "USD")) * 100) / 100,
      netPaidIQD: sum("payment", "IQD") - sum("payment_reversal", "IQD"),
      openingBalanceUSD: statement.totalsByCurrency.USD.opening, openingBalanceIQD: statement.totalsByCurrency.IQD.opening,
      closingBalanceUSD: statement.totalsByCurrency.USD.closing, closingBalanceIQD: statement.totalsByCurrency.IQD.closing,
      remainingBalanceUSD: statement.totalsByCurrency.USD.closing, remainingBalanceIQD: statement.totalsByCurrency.IQD.closing,
      currentBalanceUSD: currentUSD, currentBalanceIQD: currentIQD,
      storedBalanceUSD: storedUSD, storedBalanceIQD: storedIQD,
      reconciliationDifferenceUSD: Math.round((storedUSD - currentUSD) * 100) / 100,
      reconciliationDifferenceIQD: storedIQD - currentIQD,
      purchaseCount: timeline.filter(row => row.type === "purchase").length,
      paymentCount: timeline.filter(row => row.type === "payment").length,
    },
  };
}

/** Same public purchase-statement contract, from a complete selected period.
 * Monetary balances are authoritative SQL aggregates, never page subtotals.
 */
export function buildSupplierPeriodReadModel(supplier: any, statement: Awaited<ReturnType<typeof readSupplierStatementPage>>, payments: readonly any[], reversals: readonly any[]) {
  const paymentsById = new Map(payments.map(row => [row.id, row]));
  const reversalsByPayment = new Map(reversals.map(row => [row.sourceId, row]));
  let usd = statement.totalsByCurrency.USD.opening, iqd = statement.totalsByCurrency.IQD.opening;
  const timeline = statement.entries.map(entry => {
    if (entry.currency === "USD") usd = entry.runningBalance;
    else iqd = entry.runningBalance;
    return { ...entry, id: entry.type === "payment_reversal" || entry.type === "purchase_correction" ? entry.id : entry.referenceId,
      amountUSD: entry.currency === "USD" ? entry.debit + entry.credit : 0,
      amountIQD: entry.currency === "IQD" ? entry.debit + entry.credit : 0,
      runningBalanceUSD: usd, runningBalanceIQD: iqd,
      cashTransactionId: entry.type === "payment" ? paymentsById.get(entry.referenceId)?.cashTransactionId ?? null : null,
      reversal: entry.type === "payment" ? reversalsByPayment.get(entry.referenceId) ?? null : null };
  });
  const sum = (type: string, currency: "IQD" | "USD") => Math.round(statement.entries.filter(row => row.type === type && row.currency === currency).reduce((n, row) => n + Math.round((row.debit + row.credit) * 100), 0)) / 100;
  const currentUSD = statement.totalsByCurrency.USD.current, currentIQD = statement.totalsByCurrency.IQD.current;
  const storedUSD = Number(supplier.balanceUSD || 0), storedIQD = Number(supplier.balanceIQD || 0);
  const result = { supplier, ...statement, timeline,
    reconciliation: { USD: { stored: storedUSD, rebuilt: currentUSD, difference: Math.round((storedUSD - currentUSD) * 100) / 100 }, IQD: { stored: storedIQD, rebuilt: currentIQD, difference: storedIQD - currentIQD } },
    summary: { totalPurchasesUSD: sum("purchase", "USD"), totalPurchasesIQD: sum("purchase", "IQD"),
      netCorrectionsUSD: Math.round(statement.entries.filter(row => row.type === "purchase_correction" && row.currency === "USD").reduce((n, row) => n + Math.round((row.debit - row.credit) * 100), 0)) / 100,
      netCorrectionsIQD: statement.entries.filter(row => row.type === "purchase_correction" && row.currency === "IQD").reduce((n, row) => n + row.debit - row.credit, 0),
      totalPaidUSD: sum("payment", "USD"), totalPaidIQD: sum("payment", "IQD"), totalReversedUSD: sum("payment_reversal", "USD"), totalReversedIQD: sum("payment_reversal", "IQD"),
      netPaidUSD: Math.round((sum("payment", "USD") - sum("payment_reversal", "USD")) * 100) / 100, netPaidIQD: sum("payment", "IQD") - sum("payment_reversal", "IQD"),
      openingBalanceUSD: statement.totalsByCurrency.USD.opening, openingBalanceIQD: statement.totalsByCurrency.IQD.opening,
      closingBalanceUSD: statement.totalsByCurrency.USD.closing, closingBalanceIQD: statement.totalsByCurrency.IQD.closing,
      remainingBalanceUSD: statement.totalsByCurrency.USD.closing, remainingBalanceIQD: statement.totalsByCurrency.IQD.closing,
      currentBalanceUSD: currentUSD, currentBalanceIQD: currentIQD, storedBalanceUSD: storedUSD, storedBalanceIQD: storedIQD,
      reconciliationDifferenceUSD: Math.round((storedUSD - currentUSD) * 100) / 100, reconciliationDifferenceIQD: storedIQD - currentIQD,
      purchaseCount: statement.entries.filter(row => row.type === "purchase").length, paymentCount: statement.entries.filter(row => row.type === "payment").length } };
  const period = statement.periodTotalsByCurrency;
  if (period?.IQD && period?.USD) {
    for (const currency of ["IQD", "USD"] as const) {
      result.summary[`totalPurchases${currency}`] = period[currency].purchases;
      result.summary[`totalPaid${currency}`] = period[currency].payments;
      result.summary[`totalReversed${currency}`] = period[currency].reversals;
      result.summary[`netPaid${currency}`] = Math.round((period[currency].payments - period[currency].reversals) * 100) / 100;
      result.summary[`netCorrections${currency}`] = period[currency].netCorrections;
    }
    result.summary.purchaseCount = period.IQD.purchaseCount + period.USD.purchaseCount;
    result.summary.paymentCount = period.IQD.paymentCount + period.USD.paymentCount;
  }
  return result;
}

export function supplierPaymentHistory<T extends { id: string }>(payments: readonly T[], reversals: readonly any[]) {
  const bySource = new Map(reversals.map(row => [row.sourceId, row]));
  return payments.map(payment => ({ ...payment, reversal: bySource.get(payment.id) ?? null, status: bySource.has(payment.id) ? "reversed" as const : "active" as const }));
}
