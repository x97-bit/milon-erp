import {
  BookOpen,
  Calendar,
  CreditCard,
  DollarSign,
  Receipt,
  TrendingUp,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

/** Sub-views of Accounting → «التحليل المالي» (light module; the charts load lazily). */
export type FinancialAnalysisView = "pnl" | "cashflow" | "expenses" | "daily" | "receivables" | "debts" | "installments" | "maintenance";
type AnalysisEntry = { id: FinancialAnalysisView; ar: string; en: string; permission: string; icon: LucideIcon };
export const FINANCIAL_ANALYSIS_VIEWS: readonly AnalysisEntry[] = [
  { id: "pnl", ar: "أرباح وخسائر", en: "Profit and loss", permission: "accounting", icon: TrendingUp },
  { id: "cashflow", ar: "التدفق النقدي", en: "Cash flow", permission: "accounting", icon: DollarSign },
  { id: "expenses", ar: "المصاريف", en: "Expenses", permission: "accounting", icon: Receipt },
  { id: "daily", ar: "التقرير اليومي", en: "Daily report", permission: "reports", icon: Calendar },
  { id: "receivables", ar: "الذمم المدينة", en: "Receivables", permission: "accounting", icon: Users },
  { id: "debts", ar: "الديون", en: "Debts", permission: "debts", icon: BookOpen },
  { id: "installments", ar: "الأقساط", en: "Installments", permission: "installments", icon: CreditCard },
  { id: "maintenance", ar: "الصيانة", en: "Maintenance", permission: "maintenance", icon: Wrench },
];
export function allowedFinancialAnalysisViews(canView: (page: string) => boolean) {
  return FINANCIAL_ANALYSIS_VIEWS.filter((view) => canView(view.permission));
}
export function isFinancialAnalysisView(value: unknown): value is FinancialAnalysisView {
  return typeof value === "string" && FINANCIAL_ANALYSIS_VIEWS.some((view) => view.id === value);
}
