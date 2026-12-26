import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useFinancialDay } from "@/hooks/useFinancialDay";
import { financialRange, isFinancialPreset, validFinancialDate, type FinancialPreset } from "@shared/financialRange";
import { validateAccountingExportDateRange, type AccountingExportPeriod } from "@/utils/accountingReportExports";
import { isFinancialAnalysisView, allowedFinancialAnalysisViews, type FinancialAnalysisView } from "@/lib/financialAnalysisViews";
import { useAccountingPeriodForm } from "@/components/accounting/useAccountingPeriodForm";
import { ACCOUNTING_TABS, type AccountingTab } from "@/components/accounting/accountingModel";

type Input = { initialExportPeriod: AccountingExportPeriod; permissionLoading: boolean; permissionError: boolean; canView: (page: string) => boolean; text: (ar: string, en: string) => string };
/** URL navigation and export drafts have separate lifetimes from remote reads and writes. */
export function useV4containerAccountingScope({ initialExportPeriod, permissionLoading, permissionError, canView, text }: Input) {
  const searchString = useSearch();
  const [, navigate] = useLocation();
  const searchParams = useMemo(
    () => new URLSearchParams(searchString),
    [searchString]
  );
  const requestedScope = searchParams.get("scope");
  const overviewPeriod: FinancialPreset = isFinancialPreset(requestedScope)
    ? requestedScope : initialExportPeriod === "custom" ? "month" : initialExportPeriod;
  const [period, setPeriod] = useState<AccountingExportPeriod | null>(initialExportPeriod === "custom" ? "custom" : null);
  const today = useFinancialDay();
  const selectedRange = financialRange(overviewPeriod, today);
  const setOverviewPeriod = (scope: FinancialPreset) => {
    const next = new URLSearchParams(searchString);
    next.set("scope", scope);
    next.delete("from"); next.delete("to");
    navigate(`/accounting?${next.toString()}`, { replace: true });
  };
  const requestedSection = searchParams.get("section");
  const requestedAnalysis = searchParams.get("tab");
  const analysisView: FinancialAnalysisView | null = isFinancialAnalysisView(
    requestedAnalysis
  )
    ? requestedAnalysis
    : null;
  const canOpenAnalysis =
    !permissionLoading &&
    !permissionError &&
    allowedFinancialAnalysisViews(canView).length > 0;
  const activeTab: AccountingTab =
    ACCOUNTING_TABS.includes(requestedSection as AccountingTab) &&
    (requestedSection !== "analysis" || canOpenAnalysis)
      ? (requestedSection as AccountingTab)
      : "overview";
  const setActiveTab = (tab: AccountingTab) => {
    const next = new URLSearchParams(searchString);
    next.set("section", tab);
    if (tab !== "analysis") next.delete("tab");
    navigate(`/accounting?${next.toString()}`, { replace: true });
  };
  const selectAnalysisView = (view: FinancialAnalysisView) => {
    const next = new URLSearchParams(searchString);
    next.set("section", "analysis");
    next.set("tab", view);
    navigate(`/accounting?${next.toString()}`, { replace: true });
  };
  useEffect(() => {
    if (permissionLoading || permissionError || requestedSection !== "analysis") return;
    const allowed = allowedFinancialAnalysisViews(canView);
    const next = new URLSearchParams(searchString);
    if (!allowed.length) {
      next.set("section", "overview");
      next.delete("tab");
    } else if (!allowed.some(view => view.id === requestedAnalysis)) {
      next.set("tab", allowed[0].id);
    } else return;
    navigate(`/accounting?${next.toString()}`, { replace: true });
  }, [permissionLoading, permissionError, requestedSection, requestedAnalysis, canView, searchString, navigate]);

  // Date range for custom reports
  const customStartDate = searchParams.get("from") ?? selectedRange.startDate;
  const customEndDate = searchParams.get("to") ?? selectedRange.endDate;
  const setSectionDate = (key: "from" | "to", value: string) => {
    const next = new URLSearchParams(searchString);
    next.set("from", customStartDate); next.set("to", customEndDate);
    next.set(key, value);
    navigate(`/accounting?${next.toString()}`, { replace: true });
  };
  const sectionInvalid = !validFinancialDate(customStartDate) || !validFinancialDate(customEndDate) || customStartDate > customEndDate;
  const periodForFile = period ?? overviewPeriod;
  const initialExportRange = selectedRange;
  const { periodStart, setPeriodStart, periodEnd, setPeriodEnd, closingNotes, setClosingNotes } = useAccountingPeriodForm(text);
  const [exportingFormat, setExportingFormat] = useState<
    "pdf" | "excel" | null
  >(null);
  const [customExportStartDate, setCustomExportStartDate] = useState(
    initialExportRange.startDate
  );
  const [customExportEndDate, setCustomExportEndDate] = useState(
    initialExportRange.endDate
  );
  const followsSection = !period && (activeTab === "expenses" || activeTab === "reports" || activeTab === "analysis");
  const exportDateRange = followsSection
    ? { startDate: customStartDate, endDate: customEndDate }
    : periodForFile === "custom"
      ? { startDate: customExportStartDate, endDate: customExportEndDate }
      : financialRange(periodForFile, today);
  const exportDateRangeError = validateAccountingExportDateRange(
    exportDateRange.startDate,
    exportDateRange.endDate
  );
  const localizedExportDateRangeError = exportDateRangeError
    ? text(
        exportDateRangeError,
        exportDateRangeError === "حدد تاريخ البداية والنهاية للتصدير"
          ? "Choose the export start and end dates"
          : "The end date must be on or after the start date"
      )
    : null;

  return { searchParams, overviewPeriod, period, setPeriod, today, selectedRange, setOverviewPeriod, analysisView, canOpenAnalysis, activeTab, setActiveTab, selectAnalysisView, customStartDate, customEndDate, setSectionDate, sectionInvalid, periodForFile, periodStart, setPeriodStart, periodEnd, setPeriodEnd, closingNotes, setClosingNotes, exportingFormat, setExportingFormat, customExportStartDate, setCustomExportStartDate, customExportEndDate, setCustomExportEndDate, followsSection, exportDateRange, exportDateRangeError, localizedExportDateRangeError };
}
