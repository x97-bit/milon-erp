import { useV6GAccountingWorkflow } from "./v6GAccountingWorkflow";
import DevelopmentPanels from "@/components/v2/DevelopmentPanels";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-09-statements.css";
import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog } from "@/components/ui/dialog";
import { TrendingUp, DollarSign, Receipt, PieChart, Edit, Wallet, BarChart3, LockKeyhole, RotateCcw } from "lucide-react";
import { ReceivablesTab } from "@/components/accounting/ReceivablesTab";
import { AccountingReportFailure } from "@/components/accounting/AccountingReportStatus";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { type AccountingExportPeriod } from "@/utils/accountingReportExports";
import { OverviewTab } from "@/components/accounting/OverviewTab";
import { ExpensesTab } from "@/components/accounting/ExpensesTab";
import { ReportsTab } from "@/components/accounting/ReportsTab";
import { ExpenseDialog } from "@/components/accounting/ExpenseDialog";
import { AccountingPeriodsTab } from "@/components/accounting/AccountingPeriodsTab";
import { AccountingExportToolbar } from "@/components/accounting/AccountingExportToolbar";
import { PERIODS, PERIOD_EN, type AccountingTab } from "@/components/accounting/accountingModel";
export { ExpenseDialog } from "@/components/accounting/ExpenseDialog";

const FinancialAnalysis = lazy(() =>
  import("@/components/reports/FinancialAnalysis").then(module => ({
    default: module.FinancialAnalysis,
  }))
);

export default function Accounting({
  initialExportPeriod = "month",
}: { initialExportPeriod?: AccountingExportPeriod } = {}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const {
    canView, canManageExpenses, canManagePeriods, managementReason,
    showAddExpense, setShowAddExpense, editingExpense, setEditingExpense,
    searchParams, overviewPeriod, period, setPeriod, selectedRange, setOverviewPeriod,
    analysisView, canOpenAnalysis, activeTab, setActiveTab, selectAnalysisView,
    customStartDate, customEndDate, setSectionDate, sectionInvalid, periodForFile,
    periodStart, setPeriodStart, periodEnd, setPeriodEnd, closingNotes, setClosingNotes,
    exportingFormat, customExportStartDate, setCustomExportStartDate,
    customExportEndDate, setCustomExportEndDate, followsSection, exportDateRange,
    exportDateRangeError, localizedExportDateRangeError,
    overview, expensesList, periodReport, receivables, accountingPeriods,
    activeQueryError, activeQueryLoading, retryActiveQuery,
    createExpense, updateExpense, deleteExpense, closeAccountingPeriod,
    reopenAccountingPeriod, handleConsolidatedExport, reverseExpense,
  } = useV6GAccountingWorkflow(initialExportPeriod, text);

  return (
    <div data-milon-page="Accounting" className="min-w-0">
      <CounterPage page="accounting" className="pearl-09 milon-v8-page">
        {import.meta.env.MODE === 'development' && <DevelopmentPanels />}
        <CounterPageHeader
          icon={DollarSign}
          eyebrow={text("السجل المالي", "Financial register")}
          title={text(
            "المحاسبة والتقارير المالية",
            "Accounting and financial reports"
          )}
          subtitle={text(
            "متابعة الإيرادات والتكاليف والتدفق والذمم من مصدر محاسبي موحّد",
            "Review revenue, costs, cash flow and receivables from the existing accounting source"
          )}
          actions={
            <AccountingExportToolbar {...{ followsSection, searchParams, periodForFile, setPeriod, setCustomExportStartDate, setCustomExportEndDate, exportDateRange, activeTab, exportingFormat, exportDateRangeError, handleConsolidatedExport, period, customExportStartDate, customExportEndDate, localizedExportDateRangeError }} />
          }
        />

        <CounterToolbar
          label={text("أقسام المحاسبة", "Accounting sections")}
          className="pearl-09-section-nav overflow-x-auto"
        >
          {[
            { id: "overview", label: uiCopy("نظرة عامة"), icon: BarChart3 },
            { id: "expenses", label: uiCopy("المصروفات"), icon: Receipt },
            { id: "reports", label: uiCopy("تقرير الفترة"), icon: PieChart },
            ...(canOpenAnalysis
              ? [{ id: "analysis", label: uiCopy("التحليل المالي"), icon: TrendingUp }]
              : []),
            { id: "receivables", label: uiCopy("الذمم والتحصيل"), icon: Wallet },
            { id: "periods", label: uiCopy("إقفال الفترة"), icon: LockKeyhole },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as AccountingTab)}
              className={`flex min-h-11 min-w-max items-center gap-2 border px-4 text-base font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
                activeTab === tab.id
                  ? "border-[var(--milon-ink)] bg-[var(--milon-action)] text-white"
                  : "border-transparent bg-transparent text-[var(--counter-muted)] hover:border-[var(--counter-line)] hover:bg-[var(--counter-hover)] hover:text-[var(--milon-ink)]"
              }`}
            >
              <tab.icon className="h-4 w-4" aria-hidden="true" />
              {text(
                tab.label,
                (
                  {
                    overview: "Overview",
                    expenses: "Expenses",
                    reports: "Period report",
                    analysis: "Financial analysis",
                    receivables: "Receivables and collection",
                    periods: "Period close",
                  } as Record<string, string>
                )[tab.id]
              )}
            </button>
          ))}
        </CounterToolbar>

        {activeTab === "analysis" && searchParams.has("legacyPeriod") && (
          <p role="status" className="mb-4 text-sm text-[var(--counter-muted)]">
            {text(
              "تم فتح التحليل من رابط إحصائيات قديم. فترة الرابط القديم لا تُطبق هنا؛ يعتمد التحليل على نطاق القسم المبين أدناه أو اختياره المستقل لليوم أو الشهر، وتعرض الذمم والديون والأقساط أرصدة حالية.",
              "Opened from a legacy statistics link. Its old period is not applied here: analysis uses the section range below or its own day/month selection; receivables, debts and installments show current balances."
            )}
          </p>
        )}
        {sectionInvalid && (activeTab === "reports" || activeTab === "expenses" || activeTab === "analysis") && (
          <p role="alert">{text("حدد فترة صحيحة", "Choose a valid range")}</p>
        )}
        <p role="note" className="milon-v8-muted mb-4 text-sm">
          {activeTab === "overview" ? (
            <>{text("نطاق النظرة العامة: ", "Overview scope: ")}
              {text(PERIODS.find(p => p.value === overviewPeriod)!.label, PERIOD_EN[overviewPeriod])}{" · "}
              <bdi dir="ltr">{selectedRange.startDate} — {selectedRange.endDate}</bdi>
            </>
          ) : activeTab === "analysis" ? (
            text(
              "التحليل المالي: الأرباح والتدفق والمصاريف بالفترة المختارة؛ الذمم والديون والأقساط أرصدة حالية. تقارير المبيعات والمشتريات والمرتجعات والمخزن في تطبيق التقارير.",
              "Financial analysis: profit, cash flow and expenses use the selected range; receivables, debts and installments are current balances. Sales, purchases, returns and stock reports live in the Reports app."
            )
          ) : activeTab === "expenses" || activeTab === "reports" ? (
            <>
              {text("نطاق عرض القسم: ", "Section display range: ")}
              <bdi dir="ltr">
                {customStartDate} — {customEndDate}
              </bdi>
            </>
          ) : activeTab === "receivables" ? (
            text(
              "الذمم أرصدة مفتوحة، ولا تتغير باختيار فترة التصدير.",
              "Receivables are open balances and are not filtered by the export period."
            )
          ) : (
            text(
              "فترات المتجر المسجلة؛ الإقفال يستخدم التاريخين في نموذجه.",
              "Recorded store periods; closing uses the dates in its form."
            )
          )}
        </p>
        <div>
          {activeQueryError && (activeTab === "overview" || activeTab === "reports") ? (
            <AccountingReportFailure
              path={activeTab === "overview" ? "accounting.overview" : "accounting.reports.period"}
              startDate={activeTab === "overview" ? selectedRange.startDate : customStartDate}
              endDate={activeTab === "overview" ? selectedRange.endDate : customEndDate}
              error={activeQueryError}
              retrying={Boolean(activeQueryLoading)}
              onRetry={() => void retryActiveQuery()}
            />
          ) : activeQueryError ? (
            <CounterPanel className="border-[var(--milon-danger)] bg-[var(--milon-header)] text-center">
              <div role="alert">
                <div className="mx-auto flex h-11 w-11 items-center justify-center border border-[var(--milon-danger)] bg-[var(--milon-surface)] text-[var(--milon-danger)]">
                  <RotateCcw className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-3 font-bold text-[var(--milon-ink)]">
                  {text("تعذر تحميل هذا القسم", "Unable to load this section")}
                </h2>
                <p className="mt-1 text-sm text-[var(--milon-muted)]">
                  {text(
                    "لم تتغير أي بيانات. تحقق من الاتصال ثم أعد المحاولة.",
                    "No data has changed. Check your connection and retry."
                  )}
                </p>
                <Button
                  variant="outline"
                  className="counter-action-secondary mt-4"
                  onClick={() => void retryActiveQuery()}
                >
                  <RotateCcw className="me-2 h-4 w-4" />{" "}
                  {text("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            </CounterPanel>
          ) : (
            <>
              {activeQueryLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pearl-09-query-progress"
                >
                  {text(
                    "جارٍ تحميل القسم وتأكيد بياناته…",
                    "Loading and confirming section data…"
                  )}
                </div>
              )}
              {/* Overview Tab */}
              {activeTab === "overview" && (
                <>
                  <div className="mb-4 max-w-xs">
                    <Select value={overviewPeriod} onValueChange={value => setOverviewPeriod(value as typeof overviewPeriod)}>
                      <SelectTrigger aria-label={text("فترة النظرة العامة", "Overview period")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PERIODS.filter(p => p.value !== "custom").map(p => (
                          <SelectItem key={p.value} value={p.value}>{text(p.label, PERIOD_EN[p.value])}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <OverviewTab
                    overview={activeQueryLoading ? undefined : overview.data}
                    isLoading={Boolean(activeQueryLoading)}
                    canView={canView}
                    onRetry={() => void overview.refetch()}
                  />
                </>
              )}

              {/* Expenses Tab */}
              {activeTab === "expenses" && (
                <ExpensesTab
                  reverse={reverseExpense}
                  expenses={activeQueryLoading ? undefined : expensesList.data}
                  isLoading={Boolean(activeQueryLoading)}
                  managementReason={managementReason}
                  isDeleting={deleteExpense.isPending}
                  canManageExpenses={canManageExpenses}
                  startDate={customStartDate}
                  endDate={customEndDate}
                  onStartDateChange={date => setSectionDate("from", date)}
                  onEndDateChange={date => setSectionDate("to", date)}
                  onAdd={() => setShowAddExpense(true)}
                  onEdit={setEditingExpense}
                  onDelete={id => deleteExpense.mutate({ id })}
                />
              )}

              {/* Reports Tab */}
              {activeTab === "reports" && (
                <ReportsTab
                  report={activeQueryLoading ? undefined : periodReport.data}
                  isLoading={Boolean(activeQueryLoading)}
                  startDate={customStartDate}
                  endDate={customEndDate}
                  onStartDateChange={date => setSectionDate("from", date)}
                  onEndDateChange={date => setSectionDate("to", date)}
                  onRetry={() => void periodReport.refetch()}
                />
              )}

              {activeTab === "analysis" && !sectionInvalid && (
                <Suspense
                  fallback={
                    <div role="status" className="pearl-09-query-progress">
                      {text("جارٍ تحميل التحليل المالي…", "Loading financial analysis…")}
                    </div>
                  }
                >
                  <FinancialAnalysis
                    view={analysisView}
                    onViewChange={selectAnalysisView}
                    canView={canView}
                    startDate={customStartDate}
                    endDate={customEndDate}
                  />
                </Suspense>
              )}
              {activeTab === "receivables" && (
                <ReceivablesTab
                  report={activeQueryLoading ? undefined : receivables.data}
                  isLoading={Boolean(activeQueryLoading)}
                />
              )}

              {activeTab === "periods" && (
                <AccountingPeriodsTab {...{ canManagePeriods, managementReason, periodStart, setPeriodStart, periodEnd, setPeriodEnd, closingNotes, setClosingNotes, closeAccountingPeriod, reopenAccountingPeriod, activeQueryLoading, accountingPeriods }} />
              )}
            </>
          )}
        </div>

        {/* Add Expense Dialog */}
        <ExpenseDialog
          open={canManageExpenses && showAddExpense}
          onClose={() => setShowAddExpense(false)}
          onSubmit={data => createExpense.mutateAsync(data)}
          isLoading={createExpense.isPending}
        />

        {/* Edit Expense Dialog */}
        {canManageExpenses && editingExpense && (
          <ExpenseDialog
            open={true}
            onClose={() => setEditingExpense(null)}
            onSubmit={data =>
              updateExpense.mutateAsync({ id: editingExpense.id, ...data })
            }
            isLoading={updateExpense.isPending}
            initialData={editingExpense}
          />
        )}
      </CounterPage>
    </div>
  );
}
