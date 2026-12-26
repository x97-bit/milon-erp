import { statementOrder } from "./statementOrder";
import type { PurchaseCorrection } from "./purchaseCorrection";
/**
 * Pure supplier account-statement helpers (Phase E Batch 4: CSH-06, PUR-01,
 * PUR-02). No database access. Principal and payments are always expressed in
 * the ORIGINAL currency of the document. IQD and USD are never converted into
 * each other here; converted valuation is reported separately and is never part
 * of a payable balance.
 */
export type SupplierCurrency = "IQD" | "USD";
export type SupplierLedgerEntry = {
  id: string;
  date: string;
  currency: SupplierCurrency;
  type: "purchase" | "payment" | "payment_reversal" | "purchase_correction";
  description: string;
  debit: number;
  credit: number;
  quantity: number;
  referenceId: string;
  /** Informational recorded IQD valuation of a USD purchase. Not a payable. */
  valuationIQD?: number;
};

const n = (value: unknown) => Number(value) || 0;
const asCurrency = (value: unknown): SupplierCurrency =>
  value === "USD" ? "USD" : "IQD";
const add = (currency: SupplierCurrency, a: number, b: number) =>
  currency === "USD" ? Math.round((a + b) * 100) / 100 : a + b;
const mul = (currency: SupplierCurrency, unit: number, quantity: number) =>
  currency === "USD"
    ? Math.round(unit * quantity * 100) / 100
    : unit * quantity;

const entryOrder = { purchase: 0, payment: 1, payment_reversal: 2, purchase_correction: 3 };

/** Original-currency principal of a purchase line (unit price x quantity). */
export function purchasePrincipal(purchase: any): {
  currency: SupplierCurrency;
  amount: number;
  quantity: number;
  valuationIQD: number;
} {
  const quantity = purchase.quantity || 1;
  // Legacy rows without a stored currency are IQD documents priced in priceIQD.
  const currency: SupplierCurrency =
    purchase.purchaseCurrency === undefined ||
    purchase.purchaseCurrency === null
      ? "IQD"
      : asCurrency(purchase.purchaseCurrency);
  const original = n(purchase.priceOriginal);
  const unit =
    currency === "USD"
      ? original || n(purchase.priceUSD)
      : original || n(purchase.priceIQD);
  return {
    currency,
    amount: mul(currency, unit, quantity),
    quantity,
    valuationIQD: n(purchase.priceIQD) * quantity,
  };
}

export function buildSupplierLedgerEntries(input: {
  purchases: any[];
  payments: any[];
  reversals: Array<{ reversal: any; payment: any }>;
  corrections?: readonly PurchaseCorrection[];
}): SupplierLedgerEntry[] {
  const entries: SupplierLedgerEntry[] = [];
  const order = statementOrder<SupplierLedgerEntry>();
  for (const purchase of input.purchases) {
    const principal = purchasePrincipal(purchase);
    entries.push(order.record({
      id: `purchase-${purchase.id}`,
      date: purchase.purchaseDate,
      currency: principal.currency,
      type: "purchase",
      description: `${purchase.name}${purchase.imei ? ` — ${purchase.imei}` : ""}`,
      debit: principal.amount,
      credit: 0,
      quantity: principal.quantity,
      referenceId: purchase.id,
      ...(principal.currency === "USD"
        ? { valuationIQD: principal.valuationIQD }
        : {}),
    }, purchase.createdAt));
  }
  for (const payment of input.payments) {
    const currency = asCurrency(payment.paymentCurrency);
    entries.push(order.record({
      id: `payment-${payment.id}`,
      date: payment.paymentDate,
      currency,
      type: "payment",
      description: `دفعة${payment.reference ? ` — ${payment.reference}` : ""}`,
      debit: 0,
      credit: n(payment.amountOriginal),
      quantity: 0,
      referenceId: payment.id,
    }, payment.createdAt));
  }
  // PUR-02 / CSH-07: a voided payment stays visible and a dated reversal
  // entry re-opens the liability in the payment's own currency.
  for (const { reversal, payment } of input.reversals) {
    const currency = asCurrency(payment.paymentCurrency);
    entries.push(order.record({
      id: `reversal-${reversal.id}`,
      date: reversal.reversalDate,
      currency,
      type: "payment_reversal",
      description: `عكس دفعة${reversal.reason ? ` — ${reversal.reason}` : ""}`,
      debit: n(payment.amountOriginal),
      credit: 0,
      quantity: 0,
      referenceId: payment.id,
    }, reversal.createdAt));
  }
  const purchaseIds = new Set(input.purchases.map(row => row.id));
  for (const correction of input.corrections || []) {
    if (!purchaseIds.has(correction.purchaseId)) continue;
    entries.push(order.record({ id: `correction-${correction.id}`, date: correction.effectiveDate,
      currency: correction.currency, type: "purchase_correction", description: `تصحيح شراء — ${correction.reason}`,
      debit: Math.max(0, correction.delta), credit: Math.max(0, -correction.delta), quantity: 0,
      referenceId: correction.purchaseId }, correction.createdAt));
  }
  // Earlier advances remain first; purchase precedes payment only on ties.
  order.sort(entries, row => entryOrder[row.type]);
  return entries;
}

export function buildSupplierStatement(input: {
  opening?: {IQD:number;USD:number;proofId:string};
  purchases: any[];
  payments: any[];
  reversals: Array<{ reversal: any; payment: any }>;
  corrections?: readonly PurchaseCorrection[];
  dateFrom?: string;
  dateTo?: string;
}) {
  const entries = buildSupplierLedgerEntries(input);
  const initial = { IQD: input.opening?.IQD ?? 0, USD: input.opening?.USD ?? 0 };
  const running = { ...initial };
  const ledger = entries.map(entry => ({
    ...entry,
    runningBalance: (running[entry.currency] = add(
      entry.currency,
      running[entry.currency],
      add(entry.currency, entry.debit, -entry.credit)
    )),
  }));
  const totalsByCurrency = {} as Record<
    SupplierCurrency,
    { opening: number; closing: number; current: number }
  >;
  for (const currency of ["IQD", "USD"] as const) {
    const own = ledger.filter(entry => entry.currency === currency);
    const through = own.filter(
      entry => !input.dateTo || entry.date <= input.dateTo
    );
    const before = input.dateFrom
      ? through.filter(entry => entry.date < input.dateFrom!)
      : [];
    totalsByCurrency[currency] = {
      opening: before.length ? before[before.length - 1].runningBalance : initial[currency],
      closing: through.length ? through[through.length - 1].runningBalance : initial[currency],
      current: own.length ? own[own.length - 1].runningBalance : initial[currency],
    };
  }
  const visibleEntries = ledger.filter(
    entry =>
      (!input.dateTo || entry.date <= input.dateTo) &&
      (!input.dateFrom || entry.date >= input.dateFrom)
  );
  const usdValuation = entries
    .filter(entry => entry.type === "purchase" && entry.currency === "USD")
    .reduce((sum, entry) => sum + (entry.valuationIQD ?? 0), 0);
  return {
    entries: visibleEntries,
    openingProofId: input.opening?.proofId ?? null,
    totalsByCurrency,
    // Informational only: recorded IQD value of USD purchases at purchase
    // time. It is NOT payable and never feeds a balance.
    valuation: { usdPurchasesRecordedIQD: usdValuation },
    // Legacy scalar fields describe the IQD account ONLY.
    openingBalance: totalsByCurrency.IQD.opening,
    closingBalance: totalsByCurrency.IQD.closing,
    currentBalance: totalsByCurrency.IQD.current,
  };
}
