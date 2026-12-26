import { trpc } from "@/lib/trpc";
import type { FinancialPreset } from "@shared/financialRange";
import type { AccountingTab } from "./accountingModel";

export function useAccountingData({
  activeTab,
  overviewPeriod,
  today,
  customStartDate,
  customEndDate,
  sectionInvalid,
  exportDateRange,
}: {
  activeTab: AccountingTab;
  overviewPeriod: FinancialPreset;
  today: string;
  customStartDate: string;
  customEndDate: string;
  sectionInvalid: boolean;
  exportDateRange: { startDate: string; endDate: string };
}) {
  // Queries
  const overview = trpc.accounting.overview.useQuery(
    { period: overviewPeriod, asOf: today },
    { enabled: activeTab === "overview" }
  );
  const expensesList = trpc.accounting.expenses.list.useQuery(
    {
      startDate: customStartDate,
      endDate: customEndDate,
      limit: 100,
    },
    { enabled: activeTab === "expenses" && !sectionInvalid }
  );
  const periodReport = trpc.accounting.reports.period.useQuery(
    {
      startDate: customStartDate,
      endDate: customEndDate,
    },
    { enabled: activeTab === "reports" && !sectionInvalid }
  );
  const receivables = trpc.accounting.receivables.useQuery(undefined, {
    enabled: activeTab === "receivables",
  });
  const accountingPeriods = trpc.accounting.periods.list.useQuery(undefined, {
    enabled: activeTab === "periods",
  });
  const consolidatedExport = trpc.accounting.reports.consolidated.useQuery(
    exportDateRange,
    { enabled: false, retry: false }
  );

  const activeQueryError =
    activeTab === "overview"
      ? overview.error
      : activeTab === "expenses"
        ? expensesList.error
        : activeTab === "reports"
          ? periodReport.error
          : activeTab === "analysis"
            ? null
            : activeTab === "receivables"
              ? receivables.error
              : accountingPeriods.error;
  const activeQueryLoading =
    activeTab === "overview"
      ? overview.isLoading || overview.isFetching
      : activeTab === "expenses"
        ? expensesList.isLoading || expensesList.isFetching
        : activeTab === "reports"
          ? periodReport.isLoading || periodReport.isFetching
          : activeTab === "analysis"
            ? false
            : activeTab === "receivables"
              ? receivables.isLoading || receivables.isFetching
              : accountingPeriods.isLoading || accountingPeriods.isFetching;
  const retryActiveQuery = () => {
    if (activeTab === "overview") return overview.refetch();
    if (activeTab === "expenses") return expensesList.refetch();
    if (activeTab === "reports") return periodReport.refetch();
    if (activeTab === "analysis") return undefined;
    if (activeTab === "receivables") return receivables.refetch();
    return accountingPeriods.refetch();
  };

  return {
    overview,
    expensesList,
    periodReport,
    receivables,
    accountingPeriods,
    consolidatedExport,
    activeQueryError,
    activeQueryLoading,
    retryActiveQuery,
  };
}
