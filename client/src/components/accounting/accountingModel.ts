export type AccountingTab =
  "overview" | "expenses" | "reports" | "analysis" | "receivables" | "periods";

export const ACCOUNTING_TABS: readonly AccountingTab[] = [
  "overview",
  "expenses",
  "reports",
  "analysis",
  "receivables",
  "periods",
];

export const formatDinar = (amount: number) =>
  `${amount.toLocaleString("en-US")} IQD`;

export const formatUSD = (amount: number) => `$${amount.toFixed(2)}`;

export const PERIODS = [
  { value: "today", label: "اليوم" },
  { value: "week", label: "آخر 7 أيام" },
  { value: "month", label: "هذا الشهر" },
  { value: "last30", label: "آخر 30 يوماً" },
  { value: "previousMonth", label: "الشهر السابق" },
  { value: "year", label: "هذه السنة" },
  { value: "custom", label: "نطاق مخصص" },
] as const;

export const PERIOD_EN: Record<string, string> = {
  today: "Today",
  week: "Last 7 days",
  month: "This month",
  last30: "Last 30 days",
  previousMonth: "Previous calendar month",
  year: "This year",
  custom: "Custom range",
};

export const CATEGORY_EN: Record<string, string> = {
  rent: "Rent",
  electricity: "Electricity",
  internet: "Internet",
  salaries: "Salaries",
  supplies: "Supplies",
  marketing: "Marketing",
  maintenance_shop: "Shop maintenance",
  transport: "Transport",
  taxes: "Taxes",
  other: "Other",
};

export const CATEGORY_LABELS: Record<string, string> = {
  rent: "إيجار",
  electricity: "كهرباء",
  internet: "إنترنت",
  salaries: "رواتب",
  supplies: "مستلزمات",
  marketing: "تسويق",
  maintenance_shop: "صيانة المحل",
  transport: "نقل",
  taxes: "ضرائب",
  other: "أخرى",
};
