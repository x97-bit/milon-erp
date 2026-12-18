/** Read-only statements: each record retains its own currency and direction. */
export type StatementKind = "debt" | "installment";
export type StatementCurrency = "IQD" | "USD";
export type FinancialStatementRow = {
  id: string;
  date: string;
  description: string;
  reference: string | null;
  increase: number;
  decrease: number;
  balance: number;
  paymentMethod: string | null;
  notes: string | null;
};
export type FinancialStatement = {
  kind: StatementKind;
  id: string;
  title: string;
  storeName: string;
  storePhone: string | null;
  storeAddress: string | null;
  partyName: string;
  partyPhone: string | null;
  description: string | null;
  direction: "receivable" | "payable";
  currency: StatementCurrency;
  status: string;
  issuedAt: string;
  period: { dateFrom: string | null; dateTo: string | null };
  openingBalance: number;
  periodIncreases: number;
  periodDecreases: number;
  closingBalance: number;
  currentBalance: number;
  registeredTotal: number;
  registeredPaid: number;
  warnings: string[];
  rows: FinancialStatementRow[];
  schedule: {
    startDate: string;
    numberOfMonths: number;
    monthlyPayment: number;
    downPayment: number;
    nextPaymentDate: string | null;
  } | null;
};
