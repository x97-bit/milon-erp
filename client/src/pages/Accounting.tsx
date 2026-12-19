import { Spinner } from "@/components/ui/spinner";
import { useFinancialDay } from "@/hooks/useFinancialDay";
import { merchandiseRows } from "@/lib/merchandiseRows";
import { financialRange, financialReportLink, isFinancialPreset, validFinancialDate, type FinancialPreset } from "@shared/financialRange";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-09-statements.css";
import { formatDate } from "@/lib/formatDate";
import { lazy, Suspense, useEffect, useState, useMemo, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { Button } from "@/components/ui/button";
import { Link, useLocation, useSearch } from "wouter";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Receipt,
  PieChart,
  Calendar,
  Plus,
  Trash2,
  Edit,
  ArrowUpRight,
  ArrowDownRight,
  Wallet,
  ShoppingBag,
  Wrench,
  Headphones,
  BarChart3,
  ExternalLink,
  LockKeyhole,
  RotateCcw,
  CheckCircle2,
  FileText,
  FileSpreadsheet,
} from "lucide-react";
import { toast } from "sonner";
import { ReceivablesTab } from "@/components/accounting/ReceivablesTab";
import { OperationalEmptyState } from "@/components/OperationalEmptyState";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import {
  downloadConsolidatedAccountingExcel,
  downloadConsolidatedAccountingPdf,
  validateAccountingExportDateRange,
  type AccountingExportPeriod,
} from "@/utils/accountingReportExports";
import { businessDate } from "@shared/businessDate";
import {
  isFinancialAnalysisView,
  allowedFinancialAnalysisViews,
  type FinancialAnalysisView,
} from "@/lib/financialAnalysisViews";
// Charts and the moved financial sections load only when «التحليل المالي» opens.
const FinancialAnalysis = lazy(() =>
  import("@/components/reports/FinancialAnalysis").then(module => ({
    default: module.FinancialAnalysis,
  }))
);
type AccountingTab =
  | "overview"
  | "expenses"
  | "reports"
  | "analysis"
  | "receivables"
  | "periods";
const ACCOUNTING_TABS: readonly AccountingTab[] = [
  "overview",
  "expenses",
  "reports",
  "analysis",
  "receivables",
  "periods",
];

// Helper to format numbers
const formatDinar = (amount: number) => `${amount.toLocaleString("en-US")} IQD`;
const formatUSD = (amount: number) => `$${amount.toFixed(2)}`;

// Period options
const PERIODS = [
  { value: "today", label: "اليوم" },
  { value: "week", label: "آخر 7 أيام" },
  { value: "month", label: "هذا الشهر" },
  { value: "last30", label: "آخر 30 يوماً" },
  { value: "previousMonth", label: "الشهر السابق" },
  { value: "year", label: "هذه السنة" },
  { value: "custom", label: "نطاق مخصص" },
] as const;

// Expense category labels
const PERIOD_EN: Record<string, string> = {
  today: "Today",
  week: "Last 7 days",
  month: "This month",
  last30: "Last 30 days",
  previousMonth: "Previous calendar month",
  year: "This year",
  custom: "Custom range",
};
const CATEGORY_EN: Record<string, string> = {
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

const CATEGORY_LABELS: Record<string, string> = {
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

export default function Accounting({
  initialExportPeriod = "month",
}: { initialExportPeriod?: AccountingExportPeriod } = {}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const {
    canView,
    canManage,
    isAdmin,
    isLoading: permissionLoading,
    isError: permissionError,
  } = usePermissions();
  const canManageExpenses =
    !permissionLoading &&
    !permissionError &&
    canView("accounting") &&
    canManage("accounting");
  const canManagePeriods = canManageExpenses && isAdmin;
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<any>(null);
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
  const [periodStart, setPeriodStart] = useState(() => financialRange("month").startDate);
  const [periodEnd, setPeriodEnd] = useState(() => businessDate());
  const [closingNotes, setClosingNotes] = useState("");
  useWorkspaceLeaveGuard(Boolean(closingNotes.trim()), text(
    "ملاحظات إقفال الفترة غير محفوظة. هل تريد مغادرة الصفحة؟",
    "Your period-close notes are unsaved. Leave this page?"
  ));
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
  const managementReason = permissionLoading
    ? text("جارٍ التحقق من الصلاحيات", "Checking permissions")
    : permissionError
      ? text(
          "تعذر التحقق من الصلاحيات؛ إجراءات الإدارة متوقفة.",
          "Permissions could not be verified; management actions are unavailable."
        )
      : !canManageExpenses
        ? text(
            "عرض فقط: إدارة المصروفات تتطلب صلاحية عرض وإدارة المحاسبة.",
            "Read only: expenses require accounting view and management grants."
          )
        : "";
  const retryActiveQuery = () => {
    if (activeTab === "overview") return overview.refetch();
    if (activeTab === "expenses") return expensesList.refetch();
    if (activeTab === "reports") return periodReport.refetch();
    if (activeTab === "analysis") return undefined;
    if (activeTab === "receivables") return receivables.refetch();
    return accountingPeriods.refetch();
  };

  // Mutations
  const utils = trpc.useUtils();
  const createExpense = trpc.accounting.expenses.create.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setShowAddExpense(false);
      toast.success(
        text("تم إضافة المصروف بنجاح", "Expense added successfully")
      );
    },
  });
  const updateExpense = trpc.accounting.expenses.update.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setEditingExpense(null);
      toast.success(
        text("تم تحديث المصروف بنجاح", "Expense updated successfully")
      );
    },
  });
  const deleteExpense = trpc.accounting.expenses.delete.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      toast.success(text("تم حذف المصروف", "Expense deleted"));
    },
  });
  const closeAccountingPeriod = trpc.accounting.periods.close.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: result => {
      utils.accounting.periods.list.invalidate();
      utils.accounting.overview.invalidate();
      utils.accounting.reports.period.invalidate();
      toast.success(
        text("تم إقفال الفترة المحاسبية", "Accounting period closed"),
        { description: result.reconciliation }
      );
      setClosingNotes("");
    },
  });
  const reopenAccountingPeriod = trpc.accounting.periods.reopen.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.periods.list.invalidate();
      toast.success(
        text(
          "تمت إعادة فتح الفترة مع تسجيل السبب",
          "Period reopened with the reason recorded"
        )
      );
    },
  });

  const exportBusy = useRef(false);
  const exportKey = `${exportDateRange.startDate}/${exportDateRange.endDate}`;
  const liveExportKey = useRef(exportKey);
  useEffect(() => {
    liveExportKey.current = exportKey;
    return () => { liveExportKey.current = ""; };
  }, [exportKey]);
  const handleConsolidatedExport = async (format: "pdf" | "excel") => {
    if (exportBusy.current) return;
    const checkRange = () => {
      if (liveExportKey.current !== exportKey) throw new Error("ACCOUNTING_EXPORT_SCOPE_CHANGED");
    };
    if (exportDateRangeError) {
      toast.error(localizedExportDateRangeError);
      return;
    }
    exportBusy.current = true;
    setExportingFormat(format);
    toast.info(
      format === "pdf"
        ? text(
            "جارٍ تجهيز تقرير PDF المجمّع...",
            "Preparing consolidated PDF\u2026"
          )
        : text(
            "جارٍ تجهيز ملف Excel المجمّع...",
            "Preparing consolidated Excel\u2026"
          )
    );
    try {
      const result = await consolidatedExport.refetch();
      if (result.error || !result.data)
        throw result.error || new Error("ACCOUNTING_EXPORT_EMPTY_RESPONSE");
      checkRange();
      if (result.data.period.startDate !== exportDateRange.startDate || result.data.period.endDate !== exportDateRange.endDate)
        throw new Error("ACCOUNTING_EXPORT_RANGE_MISMATCH");
      if (format === "pdf")
        await downloadConsolidatedAccountingPdf(result.data, checkRange);
      else await downloadConsolidatedAccountingExcel(result.data, checkRange);
      toast.success(
        format === "pdf"
          ? text("تم تنزيل تقرير PDF المجمّع", "Consolidated PDF downloaded")
          : text("تم تنزيل ملف Excel المجمّع", "Consolidated Excel downloaded")
      );
    } catch (error) {
      console.error("Consolidated accounting export failed", error);
      toast.error(
        text(
          "تعذر تجهيز التقرير المجمّع. لم تتغير أي بيانات؛ أعد المحاولة.",
          "Unable to prepare the consolidated report. No data changed; please retry."
        )
      );
    } finally {
      exportBusy.current = false;
      setExportingFormat(null);
    }
  };

  return (
    <div data-milon-page="Accounting" className="min-w-0">
      <CounterPage page="accounting" className="pearl-09 milon-v8-page">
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
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-[430px]">
              <p className="milon-v8-section-title text-sm font-bold">
                {text("نطاق التصدير المجمّع", "Consolidated export range")}
              </p>
              <CounterToolbar
                label={text(
                  "تصدير التقارير المحاسبية",
                  "Export accounting reports"
                )}
                className="w-full justify-end"
              >
                <Select
                  value={followsSection && searchParams.has("from") ? "section" : periodForFile}
                  onValueChange={value => {
                    if (value === "section") { setPeriod(null); return; }
                    if (value === "custom") {
                      setCustomExportStartDate(exportDateRange.startDate);
                      setCustomExportEndDate(exportDateRange.endDate);
                    }
                    setPeriod(value as AccountingExportPeriod);
                  }}
                >
                  <SelectTrigger
                    className="min-w-[140px] flex-1 sm:flex-none"
                    aria-label={text(
                      "فترة تقرير المحاسبة المجمّع",
                      "Consolidated accounting report period"
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(activeTab === "expenses" || activeTab === "reports" || activeTab === "analysis") && searchParams.has("from") && (
                      <SelectItem value="section">{text("فترة القسم", "Section dates")}</SelectItem>
                    )}
                    {PERIODS.map(p => (
                      <SelectItem key={p.value} value={p.value}>
                        {text(p.label, PERIOD_EN[p.value])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  className="counter-action-secondary flex-1 sm:flex-none"
                  disabled={
                    exportingFormat !== null || Boolean(exportDateRangeError)
                  }
                  onClick={() => void handleConsolidatedExport("pdf")}
                >
                  {exportingFormat === "pdf" ? (
                    <Spinner className="me-2 h-4 w-4" />
                  ) : (
                    <FileText className="me-2 h-4 w-4" />
                  )}
                  {text("PDF مجمّع", "Consolidated PDF")}
                </Button>
                <Button
                  variant="outline"
                  className="counter-action-secondary flex-1 sm:flex-none"
                  disabled={
                    exportingFormat !== null || Boolean(exportDateRangeError)
                  }
                  onClick={() => void handleConsolidatedExport("excel")}
                >
                  {exportingFormat === "excel" ? (
                    <Spinner className="me-2 h-4 w-4" />
                  ) : (
                    <FileSpreadsheet className="me-2 h-4 w-4" />
                  )}
                  {text("Excel مجمّع", "Consolidated Excel")}
                </Button>
              </CounterToolbar>
              {period === "custom" && (
                <div className="grid w-full grid-cols-2 gap-2 border border-[var(--counter-line)] bg-[var(--counter-panel)] p-3">
                  <label
                    htmlFor="accounting-export-start-date"
                    className="space-y-1 text-xs font-bold text-[var(--counter-muted)]"
                  >
                    <span>{text("تاريخ البداية", "Start date")}</span>
                    <Input
                      id="accounting-export-start-date"
                      name="accountingExportStartDate"
                      type="date"
                      value={customExportStartDate}
                      max={customExportEndDate || undefined}
                      onChange={event =>
                        setCustomExportStartDate(event.target.value)
                      }
                      className="bg-[var(--milon-surface)] text-foreground"
                    />
                  </label>
                  <label
                    htmlFor="accounting-export-end-date"
                    className="space-y-1 text-xs font-bold text-[var(--counter-muted)]"
                  >
                    <span>{text("تاريخ النهاية", "End date")}</span>
                    <Input
                      id="accounting-export-end-date"
                      name="accountingExportEndDate"
                      type="date"
                      value={customExportEndDate}
                      min={customExportStartDate || undefined}
                      onChange={event =>
                        setCustomExportEndDate(event.target.value)
                      }
                      className="bg-[var(--milon-surface)] text-foreground"
                    />
                  </label>
                </div>
              )}
              {exportingFormat && (
                <p
                  role="status"
                  className="text-sm text-[var(--counter-muted)]"
                >
                  {text(
                    "جارٍ تجهيز التصدير؛ انتظر قبل طلب نسخة أخرى.",
                    "Preparing export; please wait before requesting another copy."
                  )}
                </p>
              )}
              {exportDateRangeError && (
                <p
                  className="text-xs font-bold text-[var(--milon-danger)]"
                  role="alert"
                >
                  {localizedExportDateRangeError}
                </p>
              )}
              <p className="px-1 text-sm text-[var(--counter-muted)]">
                <bdi dir="ltr">
                  {exportDateRange.startDate} — {exportDateRange.endDate}
                </bdi>
              </p>
              <p className="px-1 text-sm text-[var(--counter-muted)]">
                {text(
                  "تقدر تختار فترة مستقلة للملف المجمّع. أرصدة الذمم حالية.",
                  "Choose a separate period here for the consolidated file. Receivables are current balances."
                )}
              </p>
            </div>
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
          {activeQueryError ? (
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
                  />
                </>
              )}

              {/* Expenses Tab */}
              {activeTab === "expenses" && (
                <ExpensesTab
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
                <section
                  className="pearl-09-period-grid"
                  aria-label={text("إقفال الفترة", "Period close")}
                >
                  {canManagePeriods ? (
                    <CounterPanel
                      title={text(
                        "إقفال فترة محاسبية",
                        "Close an accounting period"
                      )}
                      className="pearl-09-period-task"
                    >
                      <div className="flex items-start gap-3">
                        <LockKeyhole
                          className="mt-0.5 h-5 w-5 text-[var(--milon-warning)]"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="text-sm leading-6 text-[var(--milon-muted)]">
                            {text(
                              "إقفال الفترة مستقل عن إغلاق القاصة اليومية وحفظ المصروف. يمنع الإقفال تسجيل المبيعات والشراء والدفعات والتحصيلات النقدية الجديدة ضمن المدة. لا تعيد فتح الفترة إلا بسبب موثق.",
                              "Period close is separate from daily cash-register close and saving expenses. Closing blocks new sales, purchases, payments and cash collections within the period. Reopen only with a documented reason."
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="mt-4 grid gap-3 md:grid-cols-3">
                        <div>
                          <label
                            htmlFor="accounting-period-start"
                            className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
                          >
                            {text("من تاريخ", "From date")}
                          </label>
                          <Input
                            id="accounting-period-start"
                            name="accounting-period-start"
                            type="date"
                            value={periodStart}
                            onChange={event =>
                              setPeriodStart(event.target.value)
                            }
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="accounting-period-end"
                            className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
                          >
                            {text("إلى تاريخ", "To date")}
                          </label>
                          <Input
                            id="accounting-period-end"
                            name="accounting-period-end"
                            type="date"
                            value={periodEnd}
                            onChange={event => setPeriodEnd(event.target.value)}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="accounting-period-notes"
                            className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
                          >
                            {text("ملاحظة الإقفال", "Closing note")}
                          </label>
                          <Input
                            id="accounting-period-notes"
                            name="accounting-period-notes"
                            value={closingNotes}
                            onChange={event =>
                              setClosingNotes(event.target.value)
                            }
                            placeholder={text(
                              "مثال: إقفال شهر آب بعد تسوية القاصة",
                              "For example: close August after cash-register reconciliation"
                            )}
                          />
                        </div>
                      </div>
                      <Button
                        className="counter-action-primary mt-4"
                        disabled={
                          closeAccountingPeriod.isPending ||
                          !periodStart ||
                          !periodEnd
                        }
                        onClick={() =>
                          closeAccountingPeriod.mutate({
                            periodStart,
                            periodEnd,
                            closingNotes: closingNotes || undefined,
                          })
                        }
                      >
                        <CheckCircle2 className="me-2 h-4 w-4" />
                        {closeAccountingPeriod.isPending
                          ? text("جارٍ الإقفال...", "Closing period\u2026")
                          : text(
                              "تسوية وإقفال الفترة",
                              "Reconcile and close period"
                            )}
                      </Button>
                      {(closeAccountingPeriod.isPending ||
                        !periodStart ||
                        !periodEnd) && (
                        <p
                          role="status"
                          className="mt-2 text-sm text-muted-foreground"
                        >
                          {closeAccountingPeriod.isPending
                            ? text(
                                "جارٍ تأكيد الإقفال من الخادم؛ لا تكرر الإجراء.",
                                "Waiting for server confirmation; do not repeat the close action."
                              )
                            : text(
                                "حدد تاريخ البداية والنهاية لتفعيل الإقفال.",
                                "Choose start and end dates to enable closing."
                              )}
                        </p>
                      )}
                    </CounterPanel>
                  ) : (
                    <CounterPanel>
                      <p className="text-sm leading-6 text-muted-foreground">
                        {managementReason && (
                          <span className="block mb-2">{managementReason}</span>
                        )}
                        {text(
                          "إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط. يمكنك مراجعة الفترات المسجلة دون تغييرها.",
                          "Only the owner or administration can close and reopen periods. You can review recorded periods without changing them."
                        )}
                      </p>
                    </CounterPanel>
                  )}

                  <CounterPanel
                    title={text("الفترات المسجلة", "Recorded periods")}
                    className="p-0"
                  >
                    {activeQueryLoading ? (
                      <div className="p-6 text-sm text-muted-foreground">
                        {text("جارٍ تحميل الفترات...", "Loading periods…")}
                      </div>
                    ) : accountingPeriods.data?.length ? (
                      <div className="divide-y divide-[var(--counter-grid)]">
                        {accountingPeriods.data.map(item => (
                          <div
                            key={item.id}
                            className="flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between"
                          >
                            <div>
                              <div className="counter-num font-bold">
                                {item.periodStart} — {item.periodEnd}
                              </div>
                              <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
                                {item.closingNotes ||
                                  text(
                                    "لا توجد ملاحظات تسوية",
                                    "No reconciliation notes"
                                  )}
                              </p>
                            </div>
                            {item.status === "closed" && (
                              <span className="counter-status border border-[var(--milon-line)] text-[var(--milon-warning)]">
                                {text("مقفلة", "Closed")}
                              </span>
                            )}
                            {item.status === "closed" ? (
                              canManagePeriods ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={reopenAccountingPeriod.isPending}
                                  title={
                                    reopenAccountingPeriod.isPending
                                      ? text(
                                          "جارٍ تأكيد إعادة الفتح",
                                          "Confirming reopening"
                                        )
                                      : undefined
                                  }
                                  onClick={() => {
                                    const reason = window.prompt(
                                      text(
                                        "سبب إعادة فتح الفترة:",
                                        "Reason for reopening the period:"
                                      )
                                    );
                                    if (reason?.trim())
                                      reopenAccountingPeriod.mutate({
                                        id: item.id,
                                        reason: reason.trim(),
                                      });
                                  }}
                                  className="counter-action-secondary"
                                >
                                  <RotateCcw className="me-2 h-4 w-4" />
                                  {text("إعادة فتح بسبب", "Reopen with reason")}
                                </Button>
                              ) : null
                            ) : (
                              <span className="counter-status border border-[var(--milon-success)] bg-[var(--milon-header)] text-[var(--milon-success)]">
                                {text("مفتوحة", "Open")}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-6 text-sm text-muted-foreground">
                        {text(
                          "لا توجد فترات مقفلة أو مفتوحة مسجلة بعد.",
                          "No closed or reopened periods have been recorded yet."
                        )}
                      </div>
                    )}
                  </CounterPanel>
                </section>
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

// ===== Overview Tab =====
function OverviewTab({
  overview,
  isLoading,
  canView,
}: {
  overview: any;
  isLoading: boolean;
  canView: (page: string) => boolean;
}) {
  const { text } = useWorkspaceLanguage();
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="h-32 animate-pulse border border-[var(--counter-line)] bg-[var(--counter-panel)]"
          />
        ))}
      </div>
    );
  }

  if (!overview) {
    return (
      <OperationalEmptyState
        icon={BarChart3}
        title={text(
          "لا توجد بيانات محاسبية لهذه الفترة",
          "No accounting data for this period"
        )}
        description={text(
          "لم يُرجع الخادم ملخصاً لهذه المدة. يمكنك تسجيل أول عملية أو اختيار فترة أخرى من أعلى الصفحة.",
          "The server returned no summary for this period. Record a transaction or choose another period above."
        )}
        primaryAction={canView("newSale") ? {
          href: "/new-sale",
          label: text("تسجيل أول بيع", "Record first sale"),
        } : undefined}
        secondaryAction={canView("inventory") ? {
          href: "/inventory",
          label: text("مراجعة المخزون", "Review inventory"),
        } : undefined}
      />
    );
  }

  // Calculated values
  const merchandise = merchandiseRows(overview);
  const productCount = overview.itemBreakdown
    ? overview.itemBreakdown.totals.invoiceCount + overview.itemBreakdown.totals.legacyCount
    : (overview.counts.phoneSales || 0) + (overview.counts.accessories || 0);
  const totalCOGS =
    (overview.itemBreakdown?.totals.netCost ?? ((overview.costs.purchases || 0) + (overview.costs.accessories || 0))) +
    (overview.costs.externalMaintenance || 0);
  const grossProfit =
    overview.profit.gross ?? overview.revenue.total - totalCOGS;
  // Payroll paid from HR and warranty refunds/replacements are operating
  // costs too; include them so revenue − costs − expenses equals net profit.
  const analysisLink = (tab: "expenses" | "daily" | "maintenance") => {
    const params = new URLSearchParams({ section: "analysis", tab });
    const scope = overview.period;
    if (scope && validFinancialDate(scope.startDate) && validFinancialDate(scope.endDate)) {
      if (isFinancialPreset(scope.type)) params.set("scope", scope.type);
      params.set("from", scope.startDate);
      params.set("to", scope.endDate);
    }
    return `/accounting?${params}`;
  };
  const payrollCost = overview.costs.payroll || 0;
  const warrantyCost =
    (overview.costs.warrantyRefunds || 0) +
    (overview.costs.warrantyReplacements || 0);
  const operatingExpenses =
    (overview.costs.expenses || 0) + payrollCost + warrantyCost;
  const netProfit =
    typeof overview.profit.net === "number"
      ? overview.profit.net
      : grossProfit - operatingExpenses;
  // Colour and icon follow the figure actually displayed, so a loss is never painted as profit.
  const profitColor =
    netProfit >= 0
      ? "text-[var(--milon-success)]"
      : "text-[var(--milon-danger)]";
  const profitBg = netProfit >= 0 ? "" : "border-[var(--milon-danger)]";
  const ProfitIcon = netProfit >= 0 ? TrendingUp : TrendingDown;

  const hasAccountingActivity = [
    productCount,
    overview.returns?.count,
    overview.revenue.total,
    overview.revenue.phonesUSD,
    totalCOGS,
    operatingExpenses,
  ].some(value => Number(value || 0) !== 0);

  if (!hasAccountingActivity) {
    return (
      <OperationalEmptyState
        icon={BarChart3}
        title={text(
          "الفترة المختارة بلا حركة مالية",
          "No financial activity for the selected period"
        )}
        description={text(
          "لا توجد مبيعات أو تكاليف أو مصروفات مسجلة ضمن هذه الفترة. ابدأ بعملية جديدة أو غيّر الفترة لعرض نشاط سابق.",
          "No sales, costs or expenses were recorded in this period. Start a transaction or choose another period."
        )}
        primaryAction={canView("newSale") ? {
          href: "/new-sale",
          label: text("تسجيل أول بيع", "Record first sale"),
        } : undefined}
        secondaryAction={canView("inventory") ? {
          href: "/inventory",
          label: text("مراجعة المخزون", "Review inventory"),
        } : undefined}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        aria-label={text(
          "ملخص المحاسبة للفترة المحددة",
          "Accounting summary for the selected period"
        )}
      >
        <Link href={financialReportLink("sales", overview.period)}>
          <CounterPanel className="h-full cursor-pointer transition-colors hover:border-[var(--milon-ink)] focus-within:border-[var(--milon-warning)]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[var(--counter-muted)]">
                {text("إجمالي الإيرادات", "Total revenue")}
              </span>
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)] text-[var(--milon-ink)]">
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <p className="counter-num mt-3 text-2xl font-bold tracking-tight text-foreground">
              <bdi dir="ltr">{formatDinar(overview.revenue.total)}</bdi>
            </p>
            {overview.revenue.phonesUSD > 0 && (
              <p className="counter-num mt-1 text-xs text-muted-foreground">
                <bdi dir="ltr">{formatUSD(overview.revenue.phonesUSD)}</bdi>
              </p>
            )}
            <p className="mt-3 flex items-center gap-1 text-xs font-bold text-[var(--milon-ink)]">
              <ExternalLink className="h-3 w-3" aria-hidden="true" />{" "}
              {text("فواتير المبيعات لنفس الفترة", "Sales invoices for this period")}
            </p>
          </CounterPanel>
        </Link>

        <Link href={financialReportLink("purchases", overview.period)}>
          <CounterPanel className="h-full cursor-pointer transition-colors hover:border-[var(--milon-ink)] focus-within:border-[var(--milon-warning)]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[var(--counter-muted)]">
                {text("تكلفة البضاعة المباعة", "Cost of goods sold")}
              </span>
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)] text-[var(--milon-muted)]">
                <ArrowDownRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <p className="counter-num mt-3 text-2xl font-bold tracking-tight text-foreground">
              <bdi dir="ltr">{formatDinar(totalCOGS)}</bdi>
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {text("هواتف:", "Phones:")}{" "}
              <bdi dir="ltr">{formatDinar(overview.costs.purchases)}</bdi>{" "}
              {text("| إكسسوارات:", "| Accessories:")}{" "}
              <bdi dir="ltr">
                {formatDinar(overview.costs.accessories || 0)}
              </bdi>{" "}
              {merchandise.map(row => <span key={row.key}> | {text(row.ar, row.en)}: <bdi dir="ltr">{formatDinar(row.cost)}</bdi> </span>)}
              {text("| صيانة:", "| Maintenance:")}{" "}
              <bdi dir="ltr">
                {formatDinar(overview.costs.externalMaintenance)}
              </bdi>
            </p>
            <p className="mt-3 flex items-center gap-1 text-xs font-bold text-[var(--milon-ink)]">
              <ExternalLink className="h-3 w-3" aria-hidden="true" />{" "}
              {text("مشتريات الفترة، لا كلفة المبيعات", "Period purchases, not cost of sales")}
            </p>
          </CounterPanel>
        </Link>

        <Link href={analysisLink("expenses")}>
          <CounterPanel className="h-full cursor-pointer transition-colors hover:border-[var(--milon-ink)] focus-within:border-[var(--milon-warning)]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[var(--counter-muted)]">
                {text("المصروفات التشغيلية", "Operating expenses")}
              </span>
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)] text-[var(--milon-ink)]">
                <Receipt className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <p className="counter-num mt-3 text-2xl font-bold tracking-tight text-foreground">
              <bdi dir="ltr">{formatDinar(operatingExpenses)}</bdi>
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {payrollCost > 0 || warrantyCost > 0 ? (
                <>
                  {text("تشمل رواتب مصروفة", "Includes paid payroll")}{" "}
                  <bdi dir="ltr">{formatDinar(payrollCost)}</bdi>
                  {warrantyCost > 0 && (
                    <>
                      {" "}
                      {text("وضمان", "and warranty")}{" "}
                      <bdi dir="ltr">{formatDinar(warrantyCost)}</bdi>
                    </>
                  )}
                </>
              ) : (
                text(
                  "إيجار، كهرباء، رواتب الموارد البشرية...",
                  "Rent, utilities, HR payroll\u2026"
                )
              )}
            </p>
            {(overview.costs.payrollUSD || 0) > 0 && (
              <p className="counter-num text-sm text-muted-foreground">
                {text("رواتب بالدولار: ", "USD payroll: ")}
                <bdi dir="ltr">
                  + $
                  {(overview.costs.payrollUSD || 0).toLocaleString("en-US", {
                    maximumFractionDigits: 2,
                  })}{" "}
                  USD
                </bdi>
              </p>
            )}
            <p className="mt-3 flex items-center gap-1 text-xs font-bold text-[var(--milon-ink)]">
              <ExternalLink className="h-3 w-3" aria-hidden="true" />{" "}
              {text("عرض التفاصيل في التقارير", "View details in reports")}
            </p>
          </CounterPanel>
        </Link>

        <Link href={analysisLink("daily")}>
          <CounterPanel
            className={`h-full cursor-pointer transition-colors hover:border-[var(--milon-ink)] focus-within:border-[var(--milon-warning)] ${profitBg}`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-[var(--counter-muted)]">
                {text("صافي الربح", "Net profit")}
              </span>
              <span
                className={`flex h-9 w-9 items-center justify-center border ${netProfit >= 0 ? "border-[var(--milon-success)] bg-[var(--milon-header)]" : "border-[var(--milon-danger)] bg-[var(--milon-header)]"}`}
              >
                <ProfitIcon
                  className={`h-4 w-4 ${profitColor}`}
                  aria-hidden="true"
                />
              </span>
            </div>
            <p
              className={`counter-num mt-3 text-2xl font-bold tracking-tight ${profitColor}`}
            >
              <bdi dir="ltr">{formatDinar(netProfit)}</bdi>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {text("هامش الربح:", "Profit margin:")} {overview.profit.margin}%
            </p>
            <p className="mt-3 flex items-center gap-1 text-xs font-bold text-[var(--milon-ink)]">
              <ExternalLink className="h-3 w-3" aria-hidden="true" />{" "}
              {text("عرض التقرير اليومي", "View daily report")}
            </p>
          </CounterPanel>
        </Link>
      </div>

      <CounterPanel
        title={text("مصادر الإيرادات", "Revenue sources")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="counter-status border border-[var(--counter-grid)] bg-[var(--counter-panel)] text-[var(--counter-muted)]">
              {productCount + (overview.counts.externalMaintenance || 0)}{" "}
              {text("عملية", "transactions")}
            </span>
            {overview.returns && overview.returns.count > 0 && (
              <span className="counter-status border border-[var(--milon-warning)] bg-[var(--milon-header)] text-[var(--milon-warning)]">
                {text("مرتجعات: -", "Returns: -")}
                <bdi className="counter-num" dir="ltr">
                  {formatDinar(overview.returns.totalDinar)}
                </bdi>{" "}
                ({overview.returns.count})
              </span>
            )}
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Link href={financialReportLink("sales", overview.period)}>
            <div className="flex cursor-pointer items-center gap-3 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 transition-colors hover:border-[var(--milon-ink)] hover:bg-[var(--counter-hover)]">
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-[var(--milon-ink)]">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  {text("موبايل", "Phones")}
                </p>
                <p className="counter-num text-sm font-bold text-foreground">
                  <bdi dir="ltr">{formatDinar(overview.revenue.phones)}</bdi>
                </p>
              </div>
              <span className="counter-status border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-[var(--counter-muted)]">
                {overview.counts.phoneSales}
              </span>
            </div>
          </Link>

          <Link href={financialReportLink("sales", overview.period)}>
            <div className="flex cursor-pointer items-center gap-3 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 transition-colors hover:border-[var(--milon-ink)] hover:bg-[var(--counter-hover)]">
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-[var(--milon-ink)]">
                <Headphones className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  {text("إكسسوارات", "Accessories")}
                </p>
                <p className="counter-num text-sm font-bold text-foreground">
                  <bdi dir="ltr">
                    {formatDinar(overview.revenue.accessories)}
                  </bdi>
                </p>
              </div>
              <span className="counter-status border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-[var(--counter-muted)]">
                {overview.counts.accessories}
              </span>
            </div>
          </Link>

          {merchandise.map(row => (
            <Link key={row.key} href={financialReportLink("sales", overview.period)}>
              <div className="flex min-h-16 items-center justify-between gap-2 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 hover:border-[var(--milon-ink)]">
                <div><p className="text-xs text-muted-foreground">{text(row.ar, row.en)}</p>
                  <bdi className="counter-num text-sm font-bold" dir="ltr">{formatDinar(row.revenue)}</bdi>
                </div><span className="counter-status">{row.count}</span>
              </div>
            </Link>
          ))}
          <Link href={analysisLink("maintenance")}>
            <div className="flex cursor-pointer items-center gap-3 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 transition-colors hover:border-[var(--milon-ink)] hover:bg-[var(--counter-hover)]">
              <span className="flex h-9 w-9 items-center justify-center border border-[var(--milon-warning)] bg-[var(--milon-surface)] text-[var(--milon-warning)]">
                <Wrench className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  {text("صيانة خارجية", "Customer maintenance")}
                </p>
                <p className="counter-num text-sm font-bold text-foreground">
                  <bdi dir="ltr">
                    {formatDinar(overview.revenue.externalMaintenance)}
                  </bdi>
                </p>
              </div>
              <span className="counter-status border border-[var(--counter-grid)] bg-[var(--milon-surface)] text-[var(--counter-muted)]">
                {overview.counts.externalMaintenance}
              </span>
            </div>
          </Link>
        </div>
        {overview.itemBreakdown && <p className="mt-2 text-xs text-muted-foreground">
          {text("قد تظهر الفاتورة المختلطة في أكثر من صنف وتُحسب مرة واحدة في الإجمالي.", "Mixed invoices appear in multiple categories but count once in the total.")}
          {overview.itemBreakdown.totals.legacyCount > 0 && text(" كلفة الإكسسوارات القديمة من سجل المخزون القديم.", " Legacy accessory costs use the legacy inventory record.")}
        </p>}
      </CounterPanel>

      <CounterPanel title={text("معادلة الربح", "Profit equation")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-[120px] flex-1 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-center">
            <p className="text-xs text-muted-foreground">
              {text("الإيرادات", "Revenue")}
            </p>
            <p className="counter-num mt-1 text-sm font-bold text-[var(--milon-ink)]">
              <bdi dir="ltr">{formatDinar(overview.revenue.total)}</bdi>
            </p>
          </div>
          <span
            className="text-lg font-bold text-[var(--counter-muted)]"
            aria-hidden="true"
          >
            −
          </span>
          <div className="min-w-[120px] flex-1 border border-[var(--milon-warning)] bg-[var(--milon-header)] p-3 text-center">
            <p className="text-xs text-muted-foreground">
              {text("التكاليف", "Costs")}
            </p>
            <p className="counter-num mt-1 text-sm font-bold text-[var(--milon-warning)]">
              <bdi dir="ltr">{formatDinar(totalCOGS)}</bdi>
            </p>
          </div>
          <span
            className="text-lg font-bold text-[var(--counter-muted)]"
            aria-hidden="true"
          >
            −
          </span>
          <div className="min-w-[120px] flex-1 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 text-center">
            <p className="text-xs text-muted-foreground">
              {text("المصروفات", "Expenses")}
            </p>
            <p className="counter-num mt-1 text-sm font-bold text-[var(--milon-ink)]">
              <bdi dir="ltr">{formatDinar(operatingExpenses)}</bdi>
            </p>
          </div>
          <span
            className="text-lg font-bold text-[var(--counter-muted)]"
            aria-hidden="true"
          >
            =
          </span>
          <div
            className={`min-w-[120px] flex-1 border p-3 text-center ${netProfit >= 0 ? "border-[var(--milon-success)] bg-[var(--milon-header)]" : "border-[var(--milon-danger)] bg-[var(--milon-header)]"}`}
          >
            <p className="text-xs text-muted-foreground">
              {text("صافي الربح", "Net profit")}
            </p>
            <p className={`counter-num mt-1 text-sm font-bold ${profitColor}`}>
              <bdi dir="ltr">{formatDinar(netProfit)}</bdi>
            </p>
          </div>
        </div>
      </CounterPanel>
    </div>
  );
}

// ===== Expenses Tab =====
function ExpensesTab({
  expenses,
  isLoading,
  canManageExpenses,
  managementReason,
  isDeleting,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onAdd,
  onEdit,
  onDelete,
}: {
  expenses: any;
  isLoading: boolean;
  canManageExpenses: boolean;
  managementReason: string;
  isDeleting: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
  onAdd: () => void;
  onEdit: (expense: any) => void;
  onDelete: (id: string) => void;
}) {
  const { text } = useWorkspaceLanguage();
  const totalExpenses = useMemo(() => {
    if (!expenses?.items) return 0;
    return expenses.items.reduce(
      (sum: number, e: any) => sum + (e.amountDinar || 0),
      0
    );
  }, [expenses]);

  return (
    <div className="space-y-4">
      <CounterToolbar
        label={text("تصفية المصروفات وإجراءاتها", "Filter and manage expenses")}
        className="justify-between"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Calendar
            className="h-4 w-4 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <Input
            type="date"
            value={startDate}
            aria-label={text("تاريخ بداية المصروفات", "Expense start date")}
            onChange={e => onStartDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
          <span
            className="font-bold text-[var(--counter-muted)]"
            aria-hidden="true"
          >
            —
          </span>
          <Input
            type="date"
            value={endDate}
            aria-label={text("تاريخ نهاية المصروفات", "Expense end date")}
            onChange={e => onEndDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
        </div>
        {canManageExpenses && (
          <Button
            onClick={onAdd}
            className="counter-action-primary w-full sm:w-auto"
          >
            <Plus className="me-2 h-4 w-4" />
            {text("إضافة مصروف", "Add expense")}
          </Button>
        )}
      </CounterToolbar>

      {managementReason && (
        <p role="note" className="pearl-09-readonly">
          {managementReason}
        </p>
      )}
      <CounterPanel
        title={text("إجمالي المصروفات المعروضة", "Total displayed expenses")}
        actions={
          <Wallet
            className="h-5 w-5 text-[var(--milon-ink)]"
            aria-hidden="true"
          />
        }
      >
        <p className="counter-num text-2xl font-bold tracking-tight text-foreground">
          <bdi dir="ltr">{isLoading ? "—" : formatDinar(totalExpenses)}</bdi>
        </p>
        {!isLoading && expenses?.items && (
          <p className="milon-v8-muted mt-2 text-sm">
            {text("عدد العناصر المعروضة: ", "Displayed items: ")}
            <bdi dir="ltr">{expenses.items.length}</bdi>
            {expenses.items.length >= 100 && (
              <span className="block mt-1">
                {text(
                  "بلغت القائمة حد الطلب (100 عنصر)؛ هذا المجموع للعناصر المعروضة فقط، وقد لا يشمل الفترة كاملة.",
                  "The list reached the request limit (100 items); this total covers displayed items only and may not cover the entire period."
                )}
              </span>
            )}
          </p>
        )}
      </CounterPanel>

      {isLoading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div
              key={i}
              className="h-20 animate-pulse border border-[var(--counter-line)] bg-[var(--counter-panel)]"
            />
          ))}
        </div>
      ) : expenses?.items?.length === 0 ? (
        <CounterPanel className="py-8 text-center">
          <Receipt
            className="mx-auto mb-3 h-10 w-10 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <p className="text-muted-foreground">
            {text(
              "لا توجد مصروفات في هذه الفترة",
              "No expenses in this period"
            )}
          </p>
        </CounterPanel>
      ) : (
        <div className="counter-table-wrap">
          <div
            className="pearl-09-expense-list"
            role="table"
            aria-label={text("قائمة المصروفات", "Expense register")}
          >
            <div
              role="row"
              className="pearl-09-expense-head grid grid-cols-[44px_minmax(240px,1fr)_130px_160px_112px] items-center gap-4 border-b border-[var(--counter-line)] bg-[var(--counter-bar)] px-4 py-3 text-sm font-extrabold text-[var(--milon-ink)]"
            >
              <div role="columnheader">
                <span className="sr-only">{text("النوع", "Type")}</span>
              </div>
              <div role="columnheader">
                {text("التصنيف / الوصف", "Category / description")}
              </div>
              <div role="columnheader" className="text-end">
                {text("التاريخ", "Date")}
              </div>
              <div role="columnheader" className="text-end">
                {text("المبلغ (IQD)", "Amount (IQD)")}
              </div>
              <div role="columnheader" className="text-center">
                {text("إجراءات", "Actions")}
              </div>
            </div>
            {expenses?.items?.map((expense: any) => (
              <div
                key={expense.id}
                role="row"
                className="pearl-09-expense-row grid grid-cols-[44px_minmax(240px,1fr)_130px_160px_112px] items-center gap-4 border-b border-[var(--counter-grid)] bg-[var(--milon-surface)] px-4 py-3 transition-colors last:border-b-0 hover:bg-[var(--counter-hover)]"
              >
                <div
                  role="cell"
                  className="flex h-10 w-10 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)]"
                >
                  <Receipt
                    className="h-5 w-5 text-[var(--counter-muted)]"
                    aria-hidden="true"
                  />
                </div>
                <div role="cell" className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[0.9375rem] font-bold text-[var(--milon-ink)]">
                      {text(
                        CATEGORY_LABELS[expense.category] || expense.category,
                        CATEGORY_EN[expense.category] || expense.category
                      )}
                    </span>
                    {expense.description && (
                      <span className="break-words text-sm text-[var(--counter-muted)]">
                        — {expense.description}
                      </span>
                    )}
                  </div>
                </div>
                <div
                  role="cell"
                  className="counter-num text-end text-sm text-[var(--counter-muted)]"
                >
                  {expense.expenseDate}
                </div>
                <div
                  role="cell"
                  className="counter-num text-end text-[0.9375rem] font-bold text-[var(--milon-ink)]"
                >
                  <bdi dir="ltr">{formatDinar(expense.amountDinar)}</bdi>
                </div>
                {canManageExpenses ? (
                  <div
                    role="cell"
                    className="flex items-center justify-center gap-1"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isDeleting}
                      onClick={() => onEdit(expense)}
                      aria-label={text("تعديل المصروف", "Edit expense")}
                      className="h-11 w-11 p-0 text-[var(--counter-muted)] hover:bg-[var(--counter-selected)] hover:text-[var(--milon-ink)]"
                    >
                      <Edit className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        if (
                          confirm(
                            text(
                              "هل تريد حذف هذا المصروف؟",
                              "Delete this expense?"
                            )
                          )
                        ) {
                          onDelete(expense.id);
                        }
                      }}
                      disabled={isDeleting}
                      title={
                        isDeleting
                          ? text("جارٍ تأكيد الحذف", "Confirming deletion")
                          : undefined
                      }
                      aria-label={text("حذف المصروف", "Delete expense")}
                      className="h-11 w-11 p-0 text-[var(--counter-muted)] hover:bg-[var(--milon-header)] hover:text-[var(--milon-danger)]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <div
                    role="cell"
                    className="text-center text-xs text-muted-foreground"
                  >
                    {text("عرض فقط", "Read only")}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ===== Reports Tab =====
function ReportsTab({
  report,
  isLoading,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}: {
  report: any;
  isLoading: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
}) {
  const { text } = useWorkspaceLanguage();
  const dateFilters = (
    <CounterToolbar
      label={text("نطاق التقرير المالي", "Financial report date range")}
    >
      <Calendar
        className="h-4 w-4 text-[var(--counter-muted)]"
        aria-hidden="true"
      />
      <Input
        type="date"
        value={startDate}
        aria-label={text("تاريخ بداية التقرير", "Report start date")}
        onChange={e => onStartDateChange(e.target.value)}
        className="w-[150px] bg-card"
      />
      <span
        className="font-bold text-[var(--counter-muted)]"
        aria-hidden="true"
      >
        —
      </span>
      <Input
        type="date"
        value={endDate}
        aria-label={text("تاريخ نهاية التقرير", "Report end date")}
        onChange={e => onEndDateChange(e.target.value)}
        className="w-[150px] bg-card"
      />
    </CounterToolbar>
  );
  if (isLoading) {
    return (
      <div className="space-y-3">
        {dateFilters}
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="h-40 animate-pulse border border-[var(--counter-line)] bg-[var(--counter-panel)]"
          />
        ))}
      </div>
    );
  }

  if (!report) {
    return (
      <div className="space-y-4">
        {dateFilters}
        <OperationalEmptyState
          icon={PieChart}
          title={text(
            "لا يوجد تقرير للفترة المحددة",
            "No report for the selected period"
          )}
          description={text(
            "لا تتوفر حركات مالية ضمن نطاق التاريخ الحالي. غيّر المدة أو سجّل أول عملية لتكوين التقرير.",
            "No financial entries are available for this date range. Choose another period or record a transaction."
          )}
          primaryAction={{
            href: "/new-sale",
            label: text("تسجيل أول بيع", "Record first sale"),
          }}
          secondaryAction={{
            href: "/inventory",
            label: text("مراجعة المخزون", "Review inventory"),
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {dateFilters}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <CounterPanel title={text("إجمالي الإيرادات", "Total revenue")}>
          <p className="counter-num text-2xl font-bold tracking-tight text-[var(--milon-ink)]">
            <bdi dir="ltr">{formatDinar(report.revenue.total)}</bdi>
          </p>
        </CounterPanel>
        <CounterPanel title={text("إجمالي التكاليف", "Total costs")}>
          <p className="counter-num text-2xl font-bold tracking-tight text-[var(--milon-warning)]">
            <bdi dir="ltr">{formatDinar(report.costs.total)}</bdi>
          </p>
        </CounterPanel>
        <CounterPanel
          title={text("صافي الربح", "Net profit")}
          className={
            report.profit.net >= 0
              ? "border-[var(--milon-success)]"
              : "border-[var(--milon-danger)]"
          }
        >
          <p
            className={`counter-num text-2xl font-bold tracking-tight ${report.profit.net >= 0 ? "text-[var(--milon-success)]" : "text-[var(--milon-danger)]"}`}
          >
            <bdi dir="ltr">{formatDinar(report.profit.net)}</bdi>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {text("هامش:", "Margin:")} {report.profit.margin}%
          </p>
        </CounterPanel>
      </div>

      {report.expensesByCategory && report.expensesByCategory.length > 0 && (
        <CounterPanel
          title={text("المصروفات حسب الفئة", "Expenses by category")}
        >
          <div className="space-y-3">
            {report.expensesByCategory.map((cat: any) => {
              const total = Number(cat.totalDinar) || 0;
              const maxExpense = Math.max(
                ...report.expensesByCategory.map(
                  (c: any) => Number(c.totalDinar) || 0
                )
              );
              const percentage =
                maxExpense > 0 ? (total / maxExpense) * 100 : 0;

              return (
                <div
                  key={cat.category}
                  className="grid min-w-0 gap-2 border-b border-[var(--milon-line)] pb-3 last:border-b-0 sm:grid-cols-[minmax(112px,1fr)_minmax(0,2fr)] sm:items-center sm:gap-3"
                >
                  <span className="text-sm font-bold text-[var(--counter-muted)]">
                    {text(
                      CATEGORY_LABELS[cat.category] || cat.category,
                      CATEGORY_EN[cat.category] || cat.category
                    )}
                  </span>
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <bdi
                        dir="ltr"
                        className="milon-v8-number text-base font-bold"
                      >
                        {formatDinar(total)}
                      </bdi>
                      <span className="text-sm text-[var(--counter-muted)]">
                        <bdi dir="ltr">{cat.count}</bdi>{" "}
                        {text("عملية", "transactions")}
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="h-3 overflow-hidden rounded border border-[var(--counter-grid)] bg-[var(--counter-bar)]"
                    >
                      <div
                        className="h-full bg-[var(--milon-action)]"
                        style={{ width: `${Math.max(percentage, 10)}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CounterPanel>
      )}

      {report.dailySales && report.dailySales.length > 0 && (
        <CounterPanel title={text("المبيعات اليومية", "Daily sales")}>
          <div
            aria-hidden="true"
            className="flex h-40 items-end gap-1 border-b border-[var(--counter-line)] px-1"
          >
            {report.dailySales.map((day: any, i: number) => {
              const maxRevenue = Math.max(
                ...report.dailySales.map((d: any) => d.revenue)
              );
              const height =
                maxRevenue > 0 ? (day.revenue / maxRevenue) * 100 : 0;

              return (
                <div
                  key={i}
                  className="flex flex-1 flex-col items-center justify-end gap-1"
                  title={`${day.date}: ${formatDinar(day.revenue)}`}
                >
                  <div
                    className="min-h-[2px] w-full bg-[var(--milon-action)]"
                    style={{ height: `${Math.max(height, 2)}%` }}
                  />
                  {report.dailySales.length <= 14 && (
                    <span className="origin-top whitespace-nowrap text-[0.75rem] text-muted-foreground">
                      {formatDate(day.date).slice(5)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <details className="mt-4">
            <summary className="min-h-11 cursor-pointer py-2 font-bold text-[var(--milon-action)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]">
              {text("تواريخ المبيعات والإيرادات", "Sales dates and revenue")}
            </summary>
            <div
              className="counter-table-wrap milon-v8-scroll"
              role="region"
              tabIndex={0}
              aria-label={text("جدول المبيعات اليومية", "Daily sales table")}
            >
              <table className="w-full text-base">
                <caption className="sr-only">
                  {text(
                    "بيانات الرسم اليومي بعملة IQD",
                    "Daily chart data in IQD"
                  )}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="p-3 text-start">
                      {text("التاريخ", "Date")}
                    </th>
                    <th scope="col" className="p-3 text-end">
                      {text("الإيرادات (IQD)", "Revenue (IQD)")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.dailySales.map((day: any, index: number) => (
                    <tr
                      key={`${day.date}-${index}`}
                      className="border-t border-[var(--milon-line)]"
                    >
                      <td className="p-3">
                        <bdi dir="ltr">{formatDate(day.date)}</bdi>
                      </td>
                      <td className="p-3 text-end milon-v8-number">
                        <bdi dir="ltr">{formatDinar(day.revenue)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </CounterPanel>
      )}
    </div>
  );
}

// ===== Expense Dialog =====
export function ExpenseDialog({
  open,
  onClose,
  onSubmit,
  isLoading,
  initialData,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<unknown>;
  isLoading: boolean;
  initialData?: any;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [category, setCategory] = useState(initialData?.category || "other");
  const [description, setDescription] = useState(
    initialData?.description || ""
  );
  const [amountDinar, setAmountDinar] = useState(
    initialData?.amountDinar?.toString() || ""
  );
  const [expenseDate, setExpenseDate] = useState(
    initialData?.expenseDate || businessDate()
  );
  const [paymentMethod, setPaymentMethod] = useState(
    initialData?.paymentMethod || "cash"
  );
  const [notes, setNotes] = useState(initialData?.notes || "");
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [amountError, setAmountError] = useState(false);
  const submitLock = useRef(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const pending = isLoading || submitting;
  const initialDraft = useRef(JSON.stringify([category, description, amountDinar, expenseDate, paymentMethod, notes]));
  const dirty = JSON.stringify([category, description, amountDinar, expenseDate, paymentMethod, notes]) !== initialDraft.current;
  // Cancel keeps the add draft in this page. Only leaving the workspace discards it.
  useWorkspaceLeaveGuard(dirty, text(
    "مسودة المصروف غير محفوظة. هل تريد مغادرة الصفحة؟",
    "Your expense draft is unsaved. Leave this page?"
  ));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || isLoading) return;
    if (!amountDinar || Number(amountDinar) <= 0) {
      setAmountError(true);
      amountInput.current?.focus();
      toast.error(
        text("الرجاء إدخال مبلغ صحيح", "Enter a valid positive amount")
      );
      return;
    }
    setAmountError(false);
    setSaveError("");
    submitLock.current = true;
    setSubmitting(true);
    try {
      await onSubmit({
        category,
        description: description || undefined,
        amountDinar: Number(amountDinar),
        expenseDate,
        paymentMethod,
        notes: notes || undefined,
      });
      // Only a confirmed response may clear the persistent add-dialog draft.
      if (!initialData) {
        setCategory("other");
        setDescription("");
        setAmountDinar("");
        setExpenseDate(businessDate());
        setPaymentMethod("cash");
        setNotes("");
      }
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : text(
              "تعذر حفظ المصروف. بقيت المسودة دون تغيير.",
              "The expense could not be saved. Your draft is unchanged."
            )
      );
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && !pending && !submitLock.current) onClose();
      }}
    >
      <DialogContent
        data-milon-page="Accounting"
        dir={isRtl ? "rtl" : "ltr"}
        className="pearl-09 pearl-09-expense-dialog max-w-md border-[var(--counter-line)] bg-[var(--counter-panel)]"
        showCloseButton={!pending}
        onEscapeKeyDown={event => {
          if (pending || submitLock.current) event.preventDefault();
        }}
        onPointerDownOutside={event => {
          if (pending || submitLock.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {initialData
              ? text("تعديل مصروف", "Edit expense")
              : text("إضافة مصروف جديد", "Add a new expense")}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription
          id="expense-dialog-description"
          className="text-sm text-muted-foreground"
        >
          {text(
            "مصروف مستقل بعملة IQD فقط. لا يُحفظ إلا عند تأكيد الإضافة؛ الإقفال في قسم منفصل.",
            "An independent expense in IQD only. It is saved only on confirmation; period close is a separate section."
          )}
        </DialogDescription>
        <form
          aria-describedby="expense-dialog-description"
          aria-busy={pending}
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          <fieldset
            disabled={pending}
            className="milon-v8-dialog-body min-w-0 space-y-4"
          >
            <div>
              <label
                htmlFor="expense-category"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("الفئة", "Category")}
              </label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger
                  id="expense-category"
                  aria-label={text("الفئة", "Category")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {text(label, CATEGORY_EN[value] || value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {category === "salaries" && (
                <p
                  className="mt-2 border border-[var(--milon-warning)] bg-[var(--milon-header)] px-3 py-2 text-xs text-[var(--milon-muted)]"
                  role="note"
                >
                  {text(
                    "رواتب الموظفين المصروفة من «الموارد البشرية» تُحتسب تلقائياً في الأرباح والقاصة. سجّل هنا فقط الرواتب غير المسجلة في الموارد البشرية حتى لا تُحتسب مرتين.",
                    "Payroll paid through HR is automatically included in profit and the cash register. Only record salaries not already recorded in HR to avoid counting them twice."
                  )}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="expense-description"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("الوصف", "Description")}
              </label>
              <Input
                id="expense-description"
                name="expense-description"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder={text(
                  "وصف المصروف (اختياري)",
                  "Expense description (optional)"
                )}
              />
            </div>

            <div>
              <label
                htmlFor="expense-amount"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("المبلغ (دينار)", "Amount (IQD)")}
              </label>
              <Input
                id="expense-amount"
                name="expense-amount"
                ref={amountInput}
                type="number"
                value={amountDinar}
                onChange={e => {
                  setAmountDinar(e.target.value);
                  setAmountError(false);
                }}
                placeholder="0"
                min="0"
                aria-invalid={amountError || undefined}
                aria-describedby={
                  amountError ? "expense-amount-error" : undefined
                }
              />
              {amountError && (
                <p
                  id="expense-amount-error"
                  role="alert"
                  className="milon-v8-status--danger mt-2 text-sm"
                >
                  {text(
                    "الرجاء إدخال مبلغ صحيح",
                    "Enter a valid positive amount"
                  )}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="expense-date"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("التاريخ", "Date")}
              </label>
              <Input
                id="expense-date"
                name="expense-date"
                type="date"
                value={expenseDate}
                onChange={e => setExpenseDate(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="expense-payment-method"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("طريقة الدفع", "Payment method")}
              </label>
              <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                <SelectTrigger
                  id="expense-payment-method"
                  aria-label={text("طريقة الدفع", "Payment method")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">{text("نقد", "Cash")}</SelectItem>
                  <SelectItem value="transfer">
                    {text("تحويل", "Transfer")}
                  </SelectItem>
                  <SelectItem value="card">{text("بطاقة", "Card")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <label
                htmlFor="expense-notes"
                className="text-sm text-muted-foreground mb-1 block"
              >
                {text("ملاحظات", "Notes")}
              </label>
              <Input
                id="expense-notes"
                name="expense-notes"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder={text(
                  "ملاحظات إضافية (اختياري)",
                  "Additional notes (optional)"
                )}
              />
            </div>
          </fieldset>

          {saveError && (
            <p role="alert" className="milon-v8-status--danger text-sm">
              {saveError}
            </p>
          )}
          {pending && (
            <p role="status" className="milon-v8-muted text-sm">
              {text(
                "جارٍ تأكيد الحفظ من الخادم؛ لا تكرر الإجراء أو تغلق النموذج.",
                "Waiting for server confirmation; do not repeat the action or close the form."
              )}
            </p>
          )}
          <DialogFooter className="milon-v8-dialog-footer">
            <Button
              type="button"
              variant="outline"
              className="counter-action-secondary"
              disabled={pending}
              onClick={onClose}
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending}
              className="counter-action-primary"
            >
              {pending
                ? text("جاري الحفظ...", "Saving\u2026")
                : initialData
                  ? text("تحديث", "Update")
                  : text("إضافة", "Add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
