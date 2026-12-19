/**
 * HRP-08: annual employee statement with one independent running balance per
 * currency. IQD and USD are never added together and never converted.
 */
export type StatementCurrency = "IQD" | "USD";

export interface PayrollStatementInput {
  id: string;
  year: number;
  month: number;
  status: string;
  currency?: string | null;
  netSalary?: number | null;
  [key: string]: unknown;
}

export interface CurrencyTotals {
  accrued: number;
  paid: number;
  outstanding: number;
}

const normalizeCurrency = (value: unknown): StatementCurrency =>
  String(value ?? "IQD").trim().toUpperCase() === "USD" ? "USD" : "IQD";

export function buildEmployeeStatement(payrolls: PayrollStatementInput[]) {
  const running: Record<StatementCurrency, number> = { IQD: 0, USD: 0 };
  const totalsByCurrency: Record<StatementCurrency, CurrencyTotals> = {
    IQD: { accrued: 0, paid: 0, outstanding: 0 },
    USD: { accrued: 0, paid: 0, outstanding: 0 },
  };
  const entries = payrolls.map((payroll) => {
    const currency = normalizeCurrency(payroll.currency);
    const accrued = payroll.netSalary || 0;
    const paid = payroll.status === "paid" ? accrued : 0;
    running[currency] += accrued - paid;
    totalsByCurrency[currency].accrued += accrued;
    totalsByCurrency[currency].paid += paid;
    totalsByCurrency[currency].outstanding += accrued - paid;
    return { payroll, currency, accrued, paid, remaining: running[currency] };
  });
  return { entries, totalsByCurrency };
}
