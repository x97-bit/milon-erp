import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-09-statements.css";
import { Link } from "wouter";
import { usePermissions } from "@/hooks/usePermissions";
import { journalActivityCopy1218 } from "@/lib/journalActivityCopy1218";
import { journalActivityExportRows1218 } from "@/utils/journalActivityExport1218";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CalendarRange,
  FileSpreadsheet,
  Hash,
  RefreshCw,
  Scale,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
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
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { formatDateTime } from "@/lib/formatDate";
import {
  JOURNAL_PERIOD_OPTIONS,
  type JournalPeriodPreset,
  formatIqd,
  formatUsd,
  isReversalEntry,
  journalEntryTypeLabel,
  journalPeriodRange,
  journalReferenceLabel,
} from "@/lib/journalPresentation";
import {
  addWorksheetFromRows,
  createExcelWorkbook,
  downloadExcelWorkbook,
} from "@/utils/excelWorkbook";

const JOURNAL_LABEL_EN: Record<string, string> = {
  بيع: "Sale",
  "دفعة مقدمة لفاتورة جزئية": "Partial-invoice down payment",
  "رد غير نقدي لعميل": "Non-cash customer refund",
  "سداد قسط سلفة": "Advance installment repayment",
  "رصيد افتتاحي للمخزون": "Inventory opening balance",
  "إلغاء إضافة مخزون موجود": "Existing inventory addition void",
  "إضافة مخزون موجود": "Existing inventory addition",
  "مرتجع مبيعات": "Sales return",
  "إلغاء فاتورة": "Invoice void",
  "فرق استبدال": "Exchange adjustment",
  مصروف: "Expense",
  شراء: "Purchase",
  "دفعة مورد": "Supplier payment",
  "تحصيل دين": "Debt collection",
  "سداد دين علينا": "Payable debt payment",
  "تحصيل قسط": "Installment collection",
  إيداع: "Deposit",
  سحب: "Withdrawal",
  "فتح القاصة": "Cash-register open",
  "إغلاق القاصة": "Cash-register close",
  "تسوية توصيل": "Delivery settlement",
  صيانة: "Maintenance",
  "عربون قطعة صيانة": "Maintenance part deposit",
  "رد عربون قطعة": "Part deposit refund",
  "صرف راتب": "Payroll payment",
  راتب: "Salary",
  "استرداد ضمان": "Warranty refund",
  مرتجع: "Return",
  استبدال: "Exchange",
  "غير مصنف": "Unclassified",
  "فاتورة بيع": "Sales invoice",
  مشتريات: "Purchases",
  "دفعة دين": "Debt payment",
  "دفعة قسط": "Installment payment",
  "جلسة قاصة": "Cash-register session",
  "حركة قاصة": "Cash movement",
  "صيانة داخلية": "Internal maintenance",
  "صيانة مؤرشفة": "Archived maintenance",
  "إلغاء صيانة": "Maintenance cancellation",
  "طلب قطعة": "Part request",
  "صيانة زبون": "Customer maintenance",
  "إلغاء صيانة زبون": "Customer maintenance cancellation",
  "مسير رواتب": "Payroll",
  "قيد عكسي": "Reversal entry",
  "مطالبة ضمان": "Warranty claim",
  "استبدال ضمان": "Warranty replacement",
  جرد: "Stock count",
  "تسوية حذف مخزون": "Inventory deletion cleanup",
  تسوية: "Adjustment",
  يدوي: "Manual",
};
function useJournalLabel() {
  const { text } = useWorkspaceLanguage();
  return (ar: string | null) => {
    if (!ar) return "—";
    const en = ar.startsWith("عكس ")
      ? `Reversal: ${JOURNAL_LABEL_EN[ar.slice(4)] || ar.slice(4)}`
      : JOURNAL_LABEL_EN[ar] || ar;
    return text(ar, en);
  };
}

const PAGE_SIZE = 100;
const MAX_LIMIT = 500;

type JournalRow = {
  id: string;
  sequenceNumber: number;
  entryDate: string;
  entryType: string;
  description: string;
  debitAmountIQD: number | null;
  creditAmountIQD: number | null;
  debitAmountUSD: string | number | null;
  creditAmountUSD: string | number | null;
  referenceType: string | null;
  referenceId: string | null;
  relatedParty: string | null;
  createdAt: Date | string;
};

function amounts(entry: JournalRow) {
  return {
    debitIQD: Number(entry.debitAmountIQD) || 0,
    creditIQD: Number(entry.creditAmountIQD) || 0,
    debitUSD: Number(entry.debitAmountUSD) || 0,
    creditUSD: Number(entry.creditAmountUSD) || 0,
  };
}

function AmountCell({
  iqd,
  usd,
  tone,
}: {
  iqd: number;
  usd: number;
  tone: "debit" | "credit";
}) {
  if (!iqd && !usd) return <span className="text-muted-foreground/60">—</span>;
  const color =
    tone === "debit"
      ? "text-[var(--milon-success)]"
      : "text-[var(--milon-danger)]";
  return (
    <div
      className={`counter-num milon-v8-number flex flex-col items-end gap-0.5 whitespace-nowrap ${color}`}
      dir="ltr"
    >
      {iqd > 0 && <span className="text-base font-bold">{formatIqd(iqd)}</span>}
      {usd > 0 && (
        <span className="text-base font-semibold">{formatUsd(usd)}</span>
      )}
    </div>
  );
}

function TypeBadge({ type }: { type: string }) {
  const label = useJournalLabel();
  const reversal = isReversalEntry(type);
  return (
    <span
      className={`counter-status max-w-full whitespace-normal break-words border ${
        reversal
          ? "milon-v8-status--danger border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-danger)]"
          : "milon-v8-status--neutral border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-ink)]"
      }`}
    >
      {label(journalEntryTypeLabel(type))}
    </span>
  );
}

function DetailRow({
  label,
  children,
  help,
}: {
  label: string;
  children: ReactNode;
  help?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 border-b border-[var(--milon-line)] py-3 last:border-0 sm:flex-row sm:justify-between sm:gap-4">
      <dt title={help} className="shrink-0 text-sm text-[var(--milon-muted)]">{label}</dt>
      <dd
        className="min-w-0 max-w-full text-start text-base font-semibold text-[var(--milon-ink)] [overflow-wrap:anywhere] sm:text-end"
        dir="auto"
      >
        {children}
      </dd>
    </div>
  );
}

function JournalSummaryMetric({
  icon: Icon,
  label,
  value,
  helper,
  tone,
  valueDir,
  help,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  helper?: ReactNode;
  tone: "neutral" | "success" | "danger" | "navy";
  valueDir?: "ltr" | "rtl";
  help?: string;
}) {
  const tones = {
    neutral: "bg-[var(--milon-header)] text-[var(--milon-ink)]",
    success: "bg-[var(--milon-header)] text-[var(--milon-success)]",
    danger: "bg-[var(--milon-header)] text-[var(--milon-danger)]",
    navy: "bg-[var(--milon-header)] text-[var(--milon-ink)]",
  };

  return (
    <div title={help} aria-describedby={help ? "journal-activity-help" : undefined} className="milon-v8-panel min-w-0 border border-[var(--milon-line)] bg-[var(--milon-surface)] px-4 py-3.5 text-[var(--milon-ink)]">
      <div className="flex items-center gap-2.5">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tones[tone]}`}
        >
          <Icon
            className="h-[1.125rem] w-[1.125rem]"
            strokeWidth={1.9}
            aria-hidden="true"
          />
        </span>
        <p className="min-w-0 text-[0.8125rem] font-bold leading-5 text-[var(--milon-muted)]">
          {label}
        </p>
      </div>
      <p
        className={`counter-num milon-v8-number mt-2.5 text-[1.625rem] font-extrabold leading-tight ${tone === "danger" ? "text-[var(--milon-danger)]" : "text-[var(--milon-ink)]"}`}
      >
        {valueDir ? (
          <bdi dir={valueDir} className="whitespace-nowrap">
            {value}
          </bdi>
        ) : (
          value
        )}
      </p>
      {helper ? (
        <p className="mt-1 text-sm leading-5 text-[var(--milon-muted)]">
          {valueDir ? <bdi dir={valueDir}>{helper}</bdi> : helper}
        </p>
      ) : null}
    </div>
  );
}

function JournalQueryState({
  kind,
  title,
  description,
  onRetry,
  descriptionId,
}: {
  kind: "loading" | "error";
  title: string;
  description: string;
  onRetry?: () => void;
  descriptionId?: string;
}) {
  const { text } = useWorkspaceLanguage();
  const isError = kind === "error";
  const Icon = isError ? AlertCircle : Spinner;

  return (
    <section
      className="milon-v8-state milon-v8-panel border border-[var(--milon-line)] bg-[var(--milon-surface)] px-5 py-10 text-[var(--milon-ink)] sm:px-8"
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={!isError}
      data-operational-query-state={kind}
    >
      <div className="mx-auto flex max-w-xl flex-col items-center gap-2 text-center">
        <span
          className={`flex h-11 w-11 items-center justify-center rounded-lg ${isError ? "bg-[var(--milon-header)] text-[var(--milon-danger)]" : "bg-[var(--milon-header)] text-[var(--milon-ink)]"}`}
        >
          <Icon
            className={isError ? "h-5 w-5" : "h-9 w-9"}
            aria-hidden="true"
          />
        </span>
        <h2 className="text-lg font-extrabold">{title}</h2>
        <p
          id={descriptionId}
          className="text-base leading-6 text-[var(--milon-muted)]"
        >
          {description}
        </p>
        {isError && onRetry && (
          <Button
            type="button"
            variant="outline"
            onClick={onRetry}
            className="counter-action-secondary mt-2 min-w-36 gap-2"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {text("إعادة المحاولة", "Retry")}
          </Button>
        )}
      </div>
    </section>
  );
}

function JournalEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section
      className="milon-v8-state milon-v8-panel border border-dashed border-[var(--milon-line)] bg-[var(--milon-surface)] px-5 py-12 text-center text-[var(--milon-ink)] sm:px-8 sm:py-14"
      role="status"
      data-testid="operational-empty-state"
    >
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg bg-[var(--milon-header)] text-[var(--milon-ink)]">
        <Icon className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-extrabold sm:text-xl">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--milon-muted)]">
        {description}
      </p>
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </section>
  );
}

export default function Journal() {
  const uiCopy = useDisplayCopy();
  const { text, locale, language } = useWorkspaceLanguage();
  const activityCopy = journalActivityCopy1218(locale ?? language);
  const access = usePermissions();
  const canOpenTill = (access.isAdmin || (!access.isLoading && !access.isError)) && access.canView("cashRegister");
  const label = useJournalLabel();
  const [period, setPeriod] = useState<JournalPeriodPreset>("thisMonth");
  const initialRange = useMemo(() => journalPeriodRange("thisMonth"), []);
  const [dateFrom, setDateFrom] = useState(initialRange.from);
  const [dateTo, setDateTo] = useState(initialRange.to);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<JournalRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const detailSession = useRef<{ opener: HTMLButtonElement; href: string; open: boolean } | null>(null);
  const openEntry = (entry: JournalRow, opener: HTMLButtonElement) => {
    opener.focus({ preventScroll: true });
    detailSession.current = { opener, href: window.location.href, open: true };
    setSelected(entry);
  };

  useEffect(() => {
    const handle = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [search, typeFilter, dateFrom, dateTo]);

  const queryInput = useMemo(
    () => ({
      search: search || undefined,
      entryType: typeFilter !== "all" ? typeFilter : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      limit,
    }),
    [search, typeFilter, dateFrom, dateTo, limit]
  );

  // "Load more" only raises the page limit: the period totals stay valid, so the
  // previous page is kept while the longer page loads. Any filter/period change
  // or background refetch hides figures until the server confirms them.
  const filterKey = JSON.stringify([search, typeFilter, dateFrom, dateTo]);
  const loadedFilterKey = useRef<string | null>(null);
  const journalQuery = trpc.cashRegister.journal.useQuery(queryInput, {
    placeholderData: (previous: unknown) =>
      (previous && loadedFilterKey.current === filterKey
        ? previous
        : undefined) as never,
  });
  useEffect(() => {
    if (
      journalQuery.data &&
      !journalQuery.isPlaceholderData &&
      !journalQuery.isError
    )
      loadedFilterKey.current = filterKey;
  }, [
    journalQuery.data,
    journalQuery.isPlaceholderData,
    journalQuery.isError,
    filterKey,
  ]);
  const loadingMore = Boolean(
    journalQuery.isFetching && journalQuery.isPlaceholderData
  );
  const refreshing = Boolean(
    journalQuery.isFetching &&
    !journalQuery.isPlaceholderData &&
    !journalQuery.isLoading
  );
  const data =
    journalQuery.isError || refreshing ? undefined : journalQuery.data;
  const entries = (data?.entries ?? []) as JournalRow[];
  const totals = data?.totals;
  const hasFilters = Boolean(search || typeFilter !== "all");
  const invalidRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const typeOptions = useMemo(() => {
    const types = new Set<string>(data?.entryTypes ?? []);
    if (typeFilter !== "all") types.add(typeFilter);
    return Array.from(types).sort((a, b) =>
      journalEntryTypeLabel(a).localeCompare(journalEntryTypeLabel(b), "ar")
    );
  }, [data?.entryTypes, typeFilter]);

  const applyPeriod = (preset: Exclude<JournalPeriodPreset, "custom">) => {
    const range = journalPeriodRange(preset);
    setPeriod(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const clearFilters = () => {
    setSearchInput("");
    setSearch("");
    setTypeFilter("all");
  };

  const periodLabel =
    dateFrom || dateTo
      ? text(
          uiCopy`من ${dateFrom || uiCopy("البداية")} إلى ${dateTo || uiCopy("اليوم")}`,
          `From ${dateFrom || "beginning"} to ${dateTo || "today"}`
        )
      : text("كل الفترات", "All periods");

  const periodName =
    period === "custom"
      ? text("فترة مخصصة", "Custom period")
      : text(
          JOURNAL_PERIOD_OPTIONS.find(option => option.id === period)?.label ??
            "الفترة المحددة",
          (
            {
              today: "Today",
              last7: "Last 7 days",
              thisMonth: "This month",
              lastMonth: "Last month",
              all: "All periods",
            } as Record<string, string>
          )[period] || "Selected period"
        );
  const netIQD = (totals?.debitIQD ?? 0) - (totals?.creditIQD ?? 0);
  const netUSD =
    Math.round(((totals?.debitUSD ?? 0) - (totals?.creditUSD ?? 0)) * 100) /
    100;
  const showUsd = Boolean(totals && (totals.debitUSD || totals.creditUSD));

  const exportExcel = async () => {
    if (!entries.length) return;
    setExporting(true);
    try {
      const workbook = await createExcelWorkbook();
      const rows = journalActivityExportRows1218({
        entries,
        totals,
        periodLabel,
        copy: activityCopy,
        label,
      });
      addWorksheetFromRows(
        workbook,
        activityCopy.journal,
        rows,
        [11, 13, 18, 48, 22, 18, 16, 16, 13, 13]
      );
      await downloadExcelWorkbook(
        workbook,
        `milon-journal-${dateFrom || "all"}-${dateTo || "today"}.xlsx`
      );
      if (data?.hasMore) {
        toast.info(
          text(
            uiCopy`تم تصدير ${entries.length} قيداً من ${totals?.count ?? entries.length}. ${limit < MAX_LIMIT ? uiCopy("اعرض المزيد لتصدير بقية الفترة.") : uiCopy("بلغ العرض حد 500 قيد؛ ضيّق الفترة لتصدير البقية.")}`,
            `Exported ${entries.length} of ${totals?.count ?? entries.length} entries. ${limit < MAX_LIMIT ? "Load more to export the rest of the period." : "The 500-entry display limit was reached; narrow the period to export the rest."}`
          )
        );
      } else {
        toast.success(text("تم تصدير دفتر اليومية", "Journal exported"));
      }
    } catch {
      toast.error(
        text(
          "تعذر تصدير الملف، حاول مرة أخرى",
          "Unable to export the file. Please try again."
        )
      );
    } finally {
      setExporting(false);
    }
  };

  const showStateOnly =
    journalQuery.isLoading ||
    refreshing ||
    journalQuery.isError ||
    invalidRange;

  return (
    <CounterPage page="journal" className="pearl-09 milon-v8-page">
      <div
        className="min-w-0 space-y-4"
        data-testid="journal-page"
        data-milon-page="Journal"
      >
        <CounterPageHeader
          eyebrow={text("السجل المالي", "Financial register")}
          icon={BookOpen}
          title={text("دفتر اليومية", "Journal")}
          subtitle={activityCopy.subtitle}
          actions={
            <Button
              type="button"
              variant="outline"
              className="counter-action-secondary gap-2 px-4"
              disabled={!entries.length || exporting || showStateOnly}
              aria-describedby="journal-export-status"
              aria-busy={exporting}
              onClick={exportExcel}
            >
              <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
              {exporting
                ? text("جارٍ التصدير...", "Exporting\u2026")
                : text("تصدير المعروض — Excel", "Export displayed — Excel")}
            </Button>
          }
        />
        <div className="milon-v8-panel border border-[var(--milon-line)] bg-[var(--milon-surface)] px-4 py-3 text-sm leading-6 text-[var(--milon-muted)]">
          <p id="journal-activity-help">{activityCopy.explanation}</p>
          {canOpenTill && (
            <Link href="/cash-register" title={activityCopy.tillHelp} aria-describedby="journal-activity-help" className="counter-action-secondary mt-2 inline-flex min-h-11 items-center px-4 font-bold">
              {activityCopy.tillLink}
            </Link>
          )}
        </div>
        <p
          id="journal-export-status"
          role="status"
          className="milon-v8-muted text-sm text-[var(--milon-muted)]"
        >
          {exporting
            ? text(
                "جارٍ التصدير؛ انتظر اكتمال التنزيل.",
                "Exporting; wait for the download to complete."
              )
            : !entries.length || showStateOnly
              ? text(
                  "التصدير متاح عند اكتمال تحميل قيود مؤكدة للفترة المختارة.",
                  "Export is available when confirmed entries finish loading for the selected period."
                )
              : text(
                  uiCopy`الملف يضم القيود المعروضة: ${entries.length} من ${totals?.count ?? entries.length}، بينما إجمالياته تشمل كامل الفترة والفلاتر المحددة. ${data?.hasMore ? (limit < MAX_LIMIT ? uiCopy("اعرض المزيد لتضمين قيود إضافية.") : uiCopy("بلغ العرض حد 500 قيد؛ ضيّق الفترة لتصدير البقية.")) : ""}`,
                  `The file contains displayed entries: ${entries.length} of ${totals?.count ?? entries.length}; its totals cover the entire selected period and filters. ${data?.hasMore ? (limit < MAX_LIMIT ? "Load more to include additional entries." : "The 500-entry display limit was reached; narrow the period to export the rest.") : ""}`
                )}
        </p>

        <CounterPanel
          className="milon-v8-panel"
          title={text("الفترة والبحث", "Period and search")}
          actions={
            <span className="counter-status border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)]">
              <CalendarRange
                className="h-4 w-4 text-[var(--milon-muted)]"
                aria-hidden="true"
              />
              {periodLabel}
            </span>
          }
        >
          <div className="space-y-3">
            <CounterToolbar
              className="milon-v8-toolbar"
              label={text("اختيار فترة دفتر اليومية", "Choose journal period")}
            >
              <div
                className="xm-torino-control-group flex flex-wrap items-center gap-2"
                role="group"
                aria-label={text("الفترة", "Period")}
              >
                <CalendarRange
                  className="h-5 w-5 text-[var(--milon-muted)]"
                  aria-hidden="true"
                />
                {JOURNAL_PERIOD_OPTIONS.map(option => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={period === option.id}
                    onClick={() => applyPeriod(option.id)}
                    className={`min-h-11 whitespace-nowrap px-4 text-[0.9375rem] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] focus-visible:ring-offset-2 ${
                      period === option.id
                        ? "counter-action-primary"
                        : "counter-action-secondary"
                    }`}
                  >
                    {text(
                      option.label,
                      (
                        {
                          today: "Today",
                          last7: "Last 7 days",
                          thisMonth: "This month",
                          lastMonth: "Last month",
                          all: "All periods",
                        } as Record<string, string>
                      )[option.id]
                    )}
                  </button>
                ))}
              </div>
            </CounterToolbar>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_200px_170px_170px]">
              <label htmlFor="journal-search" className="block min-w-0">
                <span className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">
                  {text("بحث في دفتر اليومية", "Search journal")}
                </span>
                <span className="relative block">
                  <Search
                    className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--milon-muted)]"
                    aria-hidden="true"
                  />
                  <Input
                    id="journal-search"
                    name="journal-search"
                    value={searchInput}
                    onChange={event => setSearchInput(event.target.value)}
                    placeholder={text(
                      "ابحث بالبيان أو الطرف أو رقم القيد",
                      "Search description, party or entry number"
                    )}
                    className="h-12 ps-11 text-base"
                  />
                </span>
              </label>
              <div className="min-w-0">
                <label
                  htmlFor="journal-entry-type"
                  className="mb-1 block text-sm font-bold text-[var(--milon-muted)]"
                >
                  {text("نوع القيد", "Entry type")}
                </label>
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger
                    id="journal-entry-type"
                    className="h-12 w-full text-base"
                    aria-label={text("نوع القيد", "Entry type")}
                  >
                    <SelectValue
                      placeholder={text("نوع القيد", "Entry type")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {text("كل الأنواع", "All types")}
                    </SelectItem>
                    {typeOptions.map(type => (
                      <SelectItem key={type} value={type}>
                        {label(journalEntryTypeLabel(type))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label htmlFor="journal-from" className="block min-w-0">
                <span className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">
                  {text("من تاريخ", "From date")}
                </span>
                <Input
                  type="date"
                  id="journal-from"
                  name="journal-from"
                  value={dateFrom}
                  max={dateTo || undefined}
                  aria-invalid={invalidRange || undefined}
                  aria-describedby={
                    invalidRange ? "journal-range-error" : undefined
                  }
                  onChange={event => {
                    setPeriod("custom");
                    setDateFrom(event.target.value);
                  }}
                  className="h-12 text-base"
                />
              </label>
              <label htmlFor="journal-to" className="block min-w-0">
                <span className="mb-1 block text-sm font-bold text-[var(--milon-muted)]">
                  {text("إلى تاريخ", "To date")}
                </span>
                <Input
                  type="date"
                  id="journal-to"
                  name="journal-to"
                  value={dateTo}
                  min={dateFrom || undefined}
                  aria-invalid={invalidRange || undefined}
                  aria-describedby={
                    invalidRange ? "journal-range-error" : undefined
                  }
                  onChange={event => {
                    setPeriod("custom");
                    setDateTo(event.target.value);
                  }}
                  className="h-12 text-base"
                />
              </label>
            </div>

            {hasFilters && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--milon-line)] pt-3 text-sm text-[var(--milon-muted)]">
                <span>
                  {text(
                    "الفلاتر مفعلة على كامل الفترة المحددة.",
                    "Filters apply to the entire selected period."
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="counter-action-secondary gap-1.5"
                  onClick={clearFilters}
                >
                  <X className="h-4 w-4" aria-hidden="true" />{" "}
                  {text("مسح البحث والنوع", "Clear search and type")}
                </Button>
              </div>
            )}
          </div>
        </CounterPanel>

        {invalidRange ? (
          <JournalQueryState
            kind="error"
            title={text("نطاق التاريخ غير صحيح", "Invalid date range")}
            descriptionId="journal-range-error"
            description={text(
              "تاريخ البداية يجب أن يسبق تاريخ النهاية.",
              "The start date must precede the end date."
            )}
          />
        ) : journalQuery.isLoading || refreshing ? (
          <JournalQueryState
            kind="loading"
            title={
              refreshing
                ? text("جارٍ تحديث القيود", "Refreshing entries")
                : text("جارٍ تحميل القيود", "Loading entries")
            }
            description={text(
              "نجمع قيود الفترة المحددة وإجمالياتها من الخادم.",
              "Retrieving entries and period totals from the server."
            )}
          />
        ) : journalQuery.isError ? (
          <JournalQueryState
            kind="error"
            title={text("تعذر تحميل دفتر اليومية", "Unable to load journal")}
            description={text(
              "لم نعرض أي أرقام حتى لا تظهر بيانات غير مؤكدة. أعد المحاولة.",
              "Unconfirmed amounts are hidden. Please retry."
            )}
            onRetry={() => journalQuery.refetch()}
          />
        ) : (
          <>
            <section
              aria-label={text("ملخص الفترة", "Period summary")}
              className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
            >
              <JournalSummaryMetric
                icon={Hash}
                label={text("عدد القيود", "Entry count")}
                value={(totals?.count ?? 0).toLocaleString("en-US")}
                helper={periodName}
                tone="neutral"
                valueDir="ltr"
              />
              <JournalSummaryMetric
                icon={ArrowDownLeft}
                label={activityCopy.totalDebit}
                help={activityCopy.debitHelp}
                value={formatIqd(totals?.debitIQD ?? 0)}
                helper={
                  showUsd
                    ? formatUsd(totals?.debitUSD ?? 0)
                    : text("للفترة المحددة", "For the selected period")
                }
                tone="success"
                valueDir="ltr"
              />
              <JournalSummaryMetric
                icon={ArrowUpRight}
                label={activityCopy.totalCredit}
                help={activityCopy.creditHelp}
                value={formatIqd(totals?.creditIQD ?? 0)}
                helper={
                  showUsd
                    ? formatUsd(totals?.creditUSD ?? 0)
                    : text("للفترة المحددة", "For the selected period")
                }
                tone="danger"
                valueDir="ltr"
              />
              <JournalSummaryMetric
                icon={Scale}
                label={activityCopy.net}
                help={activityCopy.netHelp}
                value={`${netIQD < 0 ? "-" : ""}${formatIqd(Math.abs(netIQD))}`}
                helper={
                  showUsd
                    ? `${netUSD < 0 ? "-" : ""}${formatUsd(Math.abs(netUSD))}`
                    : activityCopy.netHelp
                }
                tone={netIQD < 0 ? "danger" : "navy"}
                valueDir="ltr"
              />
            </section>

            {entries.length === 0 ? (
              hasFilters ? (
                <JournalEmptyState
                  icon={Search}
                  title={text("لا توجد قيود مطابقة", "No matching entries")}
                  description={text(
                    "لم يطابق البحث أو النوع أي قيد في الفترة المحددة.",
                    "No entries matched the search or type in this period."
                  )}
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      className="counter-action-secondary px-4"
                      onClick={clearFilters}
                    >
                      {text("مسح البحث والنوع", "Clear search and type")}
                    </Button>
                  }
                />
              ) : (
                <JournalEmptyState
                  icon={BookOpen}
                  title={text(
                    "لا توجد قيود في هذه الفترة",
                    "No entries in this period"
                  )}
                  description={text(
                    "تظهر القيود هنا تلقائياً عند تسجيل بيع أو مصروف أو دفعة أو حركة قاصة. جرّب فترة أخرى.",
                    "Entries appear automatically after a sale, expense, payment or cash-register movement. Try another period."
                  )}
                />
              )
            ) : (
              <CounterPanel
                className="milon-v8-panel"
                title={text("القيود", "Entries")}
                actions={
                  <p className="text-sm text-[var(--milon-muted)]">
                    {text("يعرض", "Showing")}{" "}
                    <bdi className="counter-num">
                      {entries.length.toLocaleString("en-US")}
                    </bdi>{" "}
                    {text("من", "From")}{" "}
                    <bdi className="counter-num">
                      {(totals?.count ?? entries.length).toLocaleString(
                        "en-US"
                      )}
                    </bdi>{" "}
                    {text("قيداً · الأحدث أولاً", "entries · newest first")}
                  </p>
                }
              >
                <div className="space-y-3">
                  <p className="text-xs text-[var(--milon-muted)]">
                    {dateFrom || dateTo ? (
                      <>
                        {text("الفترة: من", "Period: from")}{" "}
                        <bdi className="counter-num">
                          {dateFrom || text("البداية", "Beginning")}
                        </bdi>{" "}
                        {text("إلى", "To")}{" "}
                        <bdi className="counter-num">
                          {dateTo || text("اليوم", "Today")}
                        </bdi>
                      </>
                    ) : (
                      text("الفترة: كل الفترات", "Period: all periods")
                    )}
                  </p>

                  <p
                    id="journal-table-help"
                    className="hidden text-sm text-[var(--milon-muted)] md:block"
                  >
                    {text(
                      "عند ضيق العرض، مرّر الجدول أفقياً لقراءة جميع الأعمدة؛ ويمكن استخدام مفاتيح الأسهم بعد تركيز منطقة الجدول.",
                      "On narrow screens, scroll the table horizontally to read every column; arrow keys are available after focusing the table region."
                    )}
                  </p>
                  <div
                    className="counter-table-wrap milon-v8-scroll focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                    role="region"
                    tabIndex={0}
                    aria-label={text("قيود دفتر اليومية", "Journal entries")}
                    aria-describedby="journal-table-help"
                  >
                    {/* Desktop / tablet ledger table */}
                    <div className="hidden md:block">
                      <table className="w-full min-w-[920px] border-collapse text-start">
                        <caption className="sr-only">
                          {text(
                            "قيود دفتر اليومية — الأحدث أولاً؛ الإجماليات لكامل الفترة والفلاتر المحددة.",
                            "Journal entries — newest first; totals cover the entire selected period and filters."
                          )}
                        </caption>
                        <thead>
                          <tr className="border-b border-[var(--milon-line)] bg-[var(--milon-header)] text-sm font-extrabold text-[var(--milon-ink)]">
                            <th
                              scope="col"
                              className="w-[96px] px-4 py-3.5 text-start"
                            >
                              {text("رقم القيد", "Entry number")}
                            </th>
                            <th
                              scope="col"
                              className="w-[120px] px-4 py-3.5 text-start"
                            >
                              {text("التاريخ", "Date")}
                            </th>
                            <th
                              scope="col"
                              className="w-[150px] px-4 py-3.5 text-start"
                            >
                              {text("النوع", "Type")}
                            </th>
                            <th scope="col" className="px-4 py-3.5 text-start">
                              {text("البيان", "Description")}
                            </th>
                            <th
                              scope="col"
                              className="w-[150px] px-4 py-3.5 text-start"
                            >
                              {text("المرجع", "Reference")}
                            </th>
                            <th
                              scope="col"
                              className="w-[150px] px-4 py-3.5 text-end"
                              title={activityCopy.debitHelp}
                              aria-describedby="journal-activity-help"
                            >
                              {activityCopy.debit}
                            </th>
                            <th
                              scope="col"
                              className="w-[150px] px-4 py-3.5 text-end"
                              title={activityCopy.creditHelp}
                              aria-describedby="journal-activity-help"
                            >
                              {activityCopy.credit}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {entries.map(entry => {
                            const a = amounts(entry);
                            return (
                              <tr
                                key={entry.id}
                                className="cursor-pointer border-t border-[var(--milon-line)] align-top transition-colors hover:bg-[var(--milon-hover)]"
                                onClick={event => {
                                  const opener = event.currentTarget.querySelector<HTMLButtonElement>("button");
                                  if (opener) openEntry(entry, opener);
                                }}
                              >
                                <td className="px-4 py-3.5">
                                  <button
                                    type="button"
                                    className="min-h-11 min-w-11 rounded-lg px-1.5 py-0.5 text-base font-bold text-[var(--milon-ink)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                                    aria-label={text(
                                      uiCopy`عرض تفاصيل القيد رقم ${entry.sequenceNumber}`,
                                      `View entry ${entry.sequenceNumber} details`
                                    )}
                                    onClick={event => {
                                      event.stopPropagation();
                                      openEntry(entry, event.currentTarget);
                                    }}
                                  >
                                    <bdi className="counter-num">
                                      #{entry.sequenceNumber}
                                    </bdi>
                                  </button>
                                </td>
                                <td className="counter-num whitespace-nowrap px-4 py-3.5 text-[0.9375rem] text-[var(--milon-ink)]">
                                  {entry.entryDate}
                                </td>
                                <td className="px-4 py-3.5">
                                  <TypeBadge type={entry.entryType} />
                                </td>
                                <td className="px-4 py-3.5">
                                  <p
                                    dir="auto"
                                    className="text-base font-medium leading-7 text-[var(--milon-ink)] [overflow-wrap:anywhere]"
                                  >
                                    {entry.description}
                                  </p>
                                  {entry.relatedParty && (
                                    <p className="text-sm text-[var(--milon-muted)] [overflow-wrap:anywhere]">
                                      {text("الطرف:", "Party:")}{" "}
                                      <bdi dir="auto">{entry.relatedParty}</bdi>
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-sm text-[var(--milon-muted)]">
                                  {label(
                                    journalReferenceLabel(entry.referenceType)
                                  )}
                                  {entry.referenceId && <bdi dir="ltr" className="mt-1 block break-all select-text">{entry.referenceId}</bdi>}
                                </td>
                                <td className="px-4 py-3.5 text-end">
                                  <AmountCell
                                    iqd={a.debitIQD}
                                    usd={a.debitUSD}
                                    tone="debit"
                                  />
                                </td>
                                <td className="px-4 py-3.5 text-end">
                                  <AmountCell
                                    iqd={a.creditIQD}
                                    usd={a.creditUSD}
                                    tone="credit"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-[var(--milon-line)] bg-[var(--milon-header)]">
                            <th
                              scope="row"
                              colSpan={5}
                              className="px-4 py-4 text-start text-[0.9375rem] font-extrabold text-[var(--milon-ink)]"
                            >
                              {activityCopy.periodTotal}{" "}
                              <span className="text-sm font-medium text-[var(--milon-muted)]">
                                ({(totals?.count ?? 0).toLocaleString("en-US")}{" "}
                                {text("قيد)", "entries)")}
                              </span>
                            </th>
                            <td className="px-4 py-4 text-end">
                              <AmountCell
                                iqd={totals?.debitIQD ?? 0}
                                usd={totals?.debitUSD ?? 0}
                                tone="debit"
                              />
                            </td>
                            <td className="px-4 py-4 text-end">
                              <AmountCell
                                iqd={totals?.creditIQD ?? 0}
                                usd={totals?.creditUSD ?? 0}
                                tone="credit"
                              />
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* Mobile ledger rows */}
                    <ul className="divide-y divide-[var(--milon-line)] md:hidden">
                      {entries.map(entry => {
                        const a = amounts(entry);
                        return (
                          <li key={entry.id}>
                            <button
                              type="button"
                              className="flex w-full flex-col gap-2.5 px-4 py-4 text-start transition-colors hover:bg-[var(--milon-hover)] focus-visible:bg-[var(--milon-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--milon-focus)]"
                              aria-label={text(
                                uiCopy`عرض تفاصيل القيد رقم ${entry.sequenceNumber}`,
                                `View entry ${entry.sequenceNumber} details`
                              )}
                              onClick={event => openEntry(entry, event.currentTarget)}
                            >
                              <span className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
                                <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                                  <span className="counter-num whitespace-nowrap text-base font-bold text-[var(--milon-ink)]">
                                    #{entry.sequenceNumber}
                                  </span>
                                  <TypeBadge type={entry.entryType} />
                                </span>
                                <span className="counter-num shrink-0 whitespace-nowrap text-sm text-[var(--milon-muted)]">
                                  {entry.entryDate}
                                </span>
                              </span>
                              <span
                                dir="auto"
                                className="max-w-full text-base font-medium leading-7 text-[var(--milon-ink)] [overflow-wrap:anywhere]"
                              >
                                {entry.description}
                              </span>
                              {entry.referenceId && <span className="max-w-full break-all text-sm text-[var(--milon-muted)]">{text("المرجع:", "Reference:")} <bdi dir="ltr">{entry.referenceId}</bdi></span>}
                              {entry.relatedParty && (
                                <span className="max-w-full text-sm text-[var(--milon-muted)] [overflow-wrap:anywhere]">
                                  {text("الطرف:", "Party:")}{" "}
                                  <bdi dir="auto">{entry.relatedParty}</bdi>
                                </span>
                              )}
                              <span className="grid w-full min-w-0 grid-cols-1 gap-2 border border-[var(--milon-line)] bg-[var(--milon-header)] px-3 py-2 min-[480px]:grid-cols-2">
                                <span className="flex flex-col gap-0.5">
                                  <span title={activityCopy.debitHelp} className="text-xs font-bold text-[var(--milon-muted)]">
                                    {activityCopy.debit}
                                  </span>
                                  <AmountCell
                                    iqd={a.debitIQD}
                                    usd={a.debitUSD}
                                    tone="debit"
                                  />
                                </span>
                                <span className="flex flex-col gap-0.5">
                                  <span title={activityCopy.creditHelp} className="text-xs font-bold text-[var(--milon-muted)]">
                                    {activityCopy.credit}
                                  </span>
                                  <AmountCell
                                    iqd={a.creditIQD}
                                    usd={a.creditUSD}
                                    tone="credit"
                                  />
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {data?.hasMore && (
                    <div className="flex flex-col items-center gap-2 border-t border-[var(--milon-line)] pt-3">
                      {limit < MAX_LIMIT ? (
                        <Button
                          type="button"
                          variant="outline"
                          className="counter-action-secondary px-5"
                          disabled={loadingMore}
                          onClick={() =>
                            setLimit(current =>
                              Math.min(current + PAGE_SIZE, MAX_LIMIT)
                            )
                          }
                        >
                          {loadingMore
                            ? text("جارٍ التحميل...", "Loading\u2026")
                            : text("عرض المزيد من القيود", "Load more entries")}
                        </Button>
                      ) : (
                        <p className="text-sm text-[var(--milon-muted)]">
                          {text(
                            "يعرض الدفتر حتى 500 قيد في المرة الواحدة؛ ضيّق الفترة لرؤية البقية.",
                            "Up to 500 entries can be shown at once. Narrow the period to see the rest."
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </CounterPanel>
            )}
          </>
        )}

        <Dialog
          open={selected !== null}
          onOpenChange={open => {
            if (!open) {
              if (detailSession.current) detailSession.current.open = false;
              setSelected(null);
            }
          }}
        >
          <DialogContent
            data-milon-page="Journal"
            className="pearl-09 pearl-09-journal-dialog max-h-[90vh] overflow-y-auto rounded-lg border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] shadow-none sm:max-w-lg"
            onCloseAutoFocus={event => {
              event.preventDefault();
              const session = detailSession.current;
              if (!session || session.open) return;
              queueMicrotask(() => {
                if (detailSession.current !== session || session.open || window.location.href !== session.href) return;
                detailSession.current = null;
                if (session.opener.isConnected && !session.opener.disabled) session.opener.focus({ preventScroll: true });
              });
            }}
          >
            {selected &&
              (() => {
                const a = amounts(selected);
                return (
                  <>
                    <DialogHeader className="pe-10 text-start">
                      <DialogTitle className="flex items-center gap-2 text-xl">
                        {text("قيد رقم", "Entry number")}{" "}
                        <bdi dir="ltr" className="font-semibold">
                          #{selected.sequenceNumber}
                        </bdi>
                      </DialogTitle>
                      <DialogDescription>
                        {label(journalEntryTypeLabel(selected.entryType))} ·{" "}
                        <bdi dir="ltr">{selected.entryDate}</bdi>
                      </DialogDescription>
                    </DialogHeader>
                    <dl className="mt-2">
                      <DetailRow label={text("البيان", "Description")}>
                        <bdi dir="auto">{selected.description}</bdi>
                      </DetailRow>
                      {selected.relatedParty && (
                        <DetailRow label={text("الطرف", "Party")}>
                          <bdi dir="auto">{selected.relatedParty}</bdi>
                        </DetailRow>
                      )}
                      <DetailRow label={text("المرجع", "Reference")}>
                        {label(journalReferenceLabel(selected.referenceType))}
                        {selected.referenceId ? (
                          <div className="mt-1 space-y-2">
                            <bdi dir="ltr" className="block break-all select-text">{selected.referenceId}</bdi>
                            <Button type="button" variant="outline" size="sm" onClick={async () => {
                              try {
                                if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
                                await navigator.clipboard.writeText(selected.referenceId!);
                                toast.success(text("تم نسخ معرف المرجع", "Reference ID copied"));
                              } catch {
                                toast.error(text("تعذر النسخ؛ حدد معرف المرجع وانسخه يدوياً.", "Could not copy; select the reference ID and copy it manually."));
                              }
                            }}>{text("نسخ معرف المرجع", "Copy reference ID")}</Button>
                            <p className="text-sm font-normal text-[var(--milon-muted)]">{text("لا يتوفر رابط مباشر لهذا المصدر؛ استخدم معرف المرجع للعثور على العملية في قسمها.", "No direct link is available for this source; use the reference ID to locate the transaction in its section.")}</p>
                          </div>
                        ) : (
                          <p className="mt-1 text-sm font-normal text-[var(--milon-muted)]">{text("معرف المرجع غير متوفر", "Reference ID unavailable")}</p>
                        )}
                      </DetailRow>
                      <DetailRow label={activityCopy.debit} help={activityCopy.debitHelp}>
                        <AmountCell
                          iqd={a.debitIQD}
                          usd={a.debitUSD}
                          tone="debit"
                        />
                      </DetailRow>
                      <DetailRow label={activityCopy.credit} help={activityCopy.creditHelp}>
                        <AmountCell
                          iqd={a.creditIQD}
                          usd={a.creditUSD}
                          tone="credit"
                        />
                      </DetailRow>
                      <DetailRow label={text("وقت التسجيل", "Recorded at")}>
                        <bdi dir="ltr">
                          {formatDateTime(selected.createdAt)}
                        </bdi>
                      </DetailRow>
                    </dl>
                    <p className="mt-3 text-sm leading-6 text-[var(--milon-muted)]">{activityCopy.explanation}</p>
                    <p className="mt-3 border border-[var(--milon-line)] bg-[var(--milon-header)] px-3 py-2.5 text-sm leading-6 text-[var(--milon-muted)]">
                      {text(
                        "القيود لا تُعدّل يدوياً؛ أي تصحيح يتم من العملية الأصلية فيُسجل قيد عكسي جديد بتسلسل مستقل.",
                        "Entries cannot be edited manually. Correct the original transaction to create a separate sequential reversal entry."
                      )}
                    </p>
                  </>
                );
              })()}
          </DialogContent>
        </Dialog>
      </div>
    </CounterPage>
  );
}
