import HRPayrollWorkspace from "./workspace/HRPayrollWorkspace";

type PayrollCurrencyAmount = { currency?: string | null; amount?: number | string | null };

/**
 * The display boundary accepts stored signed integer amounts only. Missing or
 * malformed values stay unavailable rather than being changed to zero.
 */
function payrollCurrencyAmount(value: PayrollCurrencyAmount["amount"]): number {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const amount = Number(value);
    if (Number.isSafeInteger(amount)) return amount;
  }
  return Number.NaN;
}

/** Totals remain partitioned by the stored currency; this is never an FX conversion. */
function payrollCurrencyTotals(rows: PayrollCurrencyAmount[]): Record<string, number> {
  return rows.reduce<Record<string, number>>((totals, row) => {
    const currency = row.currency === "IQD" || row.currency === "USD" ? row.currency : "غير معروفة";
    const total = (totals[currency] ?? 0) + payrollCurrencyAmount(row.amount);
    totals[currency] = Number.isSafeInteger(total) ? total : Number.NaN;
    return totals;
  }, {});
}

function formatPayrollMoney(amount: number | string | null | undefined, currency: string): string {
  const value = payrollCurrencyAmount(amount);
  if (!Number.isSafeInteger(value) || (currency !== "IQD" && currency !== "USD")) return "غير متاح";
  return `${value.toLocaleString("en-US")} ${currency === "IQD" ? "د.ع" : currency}`;
}

/**
 * Transitional named export for existing imports and test coverage. The HR root
 * mounts HRPayrollWorkspace directly; this adapter preserves the old public API
 * until all consumers move together.
 */
export function HRPayroll() {
  return <HRPayrollWorkspace legacyReportFallback legacyReviewDialogBehavior />;
}

export default HRPayroll;
