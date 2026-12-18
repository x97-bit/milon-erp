import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileDown,
  FileSpreadsheet,
  RefreshCw,
  Scale,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { addBusinessDays, businessDate } from "@shared/businessDate";
import type { DailyMoneyReport as DailyMoneyReportData, MoneyCategory } from "@shared/dailyMoney";
import {
  businessWeekday,
  formatBaghdadDateTime,
  formatBusinessDay,
  formatIQDAmount,
  formatUSDAmount,
  reportHasUSD,
} from "@/utils/dailyMoneyExports";
import { ChecksPanel } from "./daily-money/ChecksPanel";
import { Pill, Section, type PillTone } from "./daily-money/format";
import { Ledger } from "./daily-money/Ledger";
import { CategoryBreakdown, ChannelBreakdown } from "./daily-money/MoneySources";
import { AdjustmentsList, DeferredList } from "./daily-money/Obligations";
import { TillReconciliation } from "./daily-money/TillReconciliation";
import { tillStatus, type TillState } from "./daily-money/selectors";

/**
 * Comprehensive daily money report: every amount that came in, went out or
 * was withdrawn on one Baghdad business day. All figures come from the server
 * (accounting.reports.dailyMoney); these components only filter and lay out.
 *
 * Reading order: day + status → headline totals → what needs attention →
 * does the till balance → where the money came from → every movement →
 * credit that is not money yet → (optional) the day's profit.
 */
export { LEDGER_FILTERS, filterDailyMovements, type LedgerFilter } from "./daily-money/selectors";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface DailyMoneyNavItem {
  id: string;
  label: string;
}

const TILL_TONE: Record<TillState, PillTone> = { none: "neutral", open: "warning", closed: "success" };

function signedIQD(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatIQDAmount(Math.abs(value))}`;
}

function warningsLabel(count: number) {
  if (count === 1) return "تنبيه واحد يحتاج مراجعة";
  if (count === 2) return "تنبيهان يحتاجان مراجعة";
  return `${count} تنبيهات تحتاج مراجعة`;
}

/** Jump to a report section below the sticky app header (no scrollIntoView). */
function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const margin = Number.parseFloat(window.getComputedStyle(target).scrollMarginTop) || 0;
  const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const body = document.body;
  const bodyOverflow = window.getComputedStyle(body).overflowY;
  const bodyOwnsScroll = /^(auto|scroll)$/.test(bodyOverflow) && body.scrollHeight > body.clientHeight;
  const top = bodyOwnsScroll
    ? target.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientTop + body.scrollTop - margin
    : target.getBoundingClientRect().top + window.scrollY - margin;
  const options: ScrollToOptions = { top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" };
  if (bodyOwnsScroll) body.scrollTo(options);
  else window.scrollTo(options);
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

function ExportButton({ kind, exporting, onClick }: { kind: "pdf" | "xlsx"; exporting?: "pdf" | "xlsx" | null; onClick: () => void }) {
  const uiCopy = useDisplayCopy();
  const busy = exporting === kind;
  const Icon = busy ? RefreshCw : kind === "pdf" ? FileDown : FileSpreadsheet;
  return (
    <Button type="button" variant="outline" className="gap-2 bg-card" onClick={onClick} disabled={Boolean(exporting)} aria-busy={busy || undefined}>
      <Icon className={`h-4 w-4 ${busy ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
      {kind === "pdf" ? uiCopy("تصدير PDF") : uiCopy("تصدير Excel")}
    </Button>
  );
}

function ReportStatusBar({
  report,
  onExportPdf,
  onExportExcel,
  exporting,
  nav,
}: {
  report: DailyMoneyReportData;
  onExportPdf?: () => void;
  onExportExcel?: () => void;
  exporting?: "pdf" | "xlsx" | null;
  nav: DailyMoneyNavItem[];
}) {
  const uiCopy = useDisplayCopy();
  const till = tillStatus(report);
  const warnings = report.checks.filter((check) => check.severity === "warning").length;
  return (
    <div className="rounded-2xl border border-border bg-card" data-daily-money-status={till.state}>
      <div className="flex flex-col gap-3 px-4 py-3 sm:px-5 md:flex-row md:items-center md:justify-between">
        <ul className="flex min-w-0 flex-wrap items-center gap-2" aria-label={uiCopy("حالة اليوم")}>
          <li>
            <Pill tone={TILL_TONE[till.state]}>
              <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
              {till.label}
            </Pill>
          </li>
          {till.provisional ? (
            <li>
              <Pill tone="neutral">{uiCopy("الأرقام غير نهائية حتى إغلاق القاصة")}</Pill>
            </li>
          ) : null}
          <li>
            {warnings ? (
              <Pill tone="warning">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                {warningsLabel(warnings)}
              </Pill>
            ) : (
              <Pill tone="success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{uiCopy("لا توجد تنبيهات مهمة")}</Pill>
            )}
          </li>
          <li className="flex min-h-7 items-center gap-1.5 text-xs text-muted-foreground">
            <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{uiCopy("حُدّث ")}<bdi dir="ltr">{formatBaghdadDateTime(report.generatedAt)}</bdi>
            </span>
          </li>
        </ul>
        {onExportPdf || onExportExcel ? (
          <div className="flex shrink-0 flex-wrap gap-2" role="group" aria-label={uiCopy("تصدير التقرير")}>
            {onExportExcel ? <ExportButton kind="xlsx" exporting={exporting} onClick={onExportExcel} /> : null}
            {onExportPdf ? <ExportButton kind="pdf" exporting={exporting} onClick={onExportPdf} /> : null}
          </div>
        ) : null}
      </div>
      <nav aria-label={uiCopy("أقسام التقرير")} className="overflow-x-auto border-t border-border/70 px-3 py-2 [scrollbar-width:none] sm:px-4" data-daily-money-nav>
        <ul className="flex w-max items-center gap-1">
          {nav.map((item, index) => (
            <li key={item.id} className="flex items-center gap-1">
              {index > 0 ? <span className="h-3.5 w-px bg-border" aria-hidden="true" /> : null}
              <a
                href={`#${item.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  jumpTo(item.id);
                }}
                className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export function DailyMoneyReportView({
  report,
  onExportPdf,
  onExportExcel,
  exporting,
  extraNav = [],
}: {
  report: DailyMoneyReportData;
  onExportPdf?: () => void;
  onExportExcel?: () => void;
  exporting?: "pdf" | "xlsx" | null;
  /** Sections rendered after the report (e.g. the profit summary) to list in the jump bar. */
  extraNav?: DailyMoneyNavItem[];
}) {
  const uiCopy = useDisplayCopy();
  const showUsd = reportHasUSD(report);
  const [category, setCategory] = useState<MoneyCategory | null>(null);
  const t = report.totals;
  const hasAdjustments = report.adjustments.length > 0;
  const nav: DailyMoneyNavItem[] = [
    ...(report.checks.length ? [{ id: "dm-checks", label: uiCopy("التنبيهات") }] : []),
    { id: "dm-till", label: uiCopy("مطابقة القاصة") },
    { id: "dm-sources", label: uiCopy("مصادر الأموال") },
    { id: "dm-ledger", label: uiCopy("سجل الحركات") },
    { id: "dm-deferred", label: hasAdjustments ? uiCopy("الآجل والتسويات") : uiCopy("الآجل") },
    ...extraNav,
  ];
  const pickCategory = (value: MoneyCategory) => setCategory((current) => (current === value ? null : value));
  const withdrawalsHelper = [
    t.withdrawals.count === 0 ? "لا يوجد سحب" : t.withdrawals.count === 1 ? "سحب واحد" : `${t.withdrawals.count} عمليات سحب`,
    showUsd && t.withdrawals.USD ? formatUSDAmount(t.withdrawals.USD) : "",
    t.deposits.count ? `إيداع ${formatIQDAmount(t.deposits.IQD)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="space-y-5" data-daily-money-report={report.date}>
      <ReportStatusBar report={report} onExportPdf={onExportPdf} onExportExcel={onExportExcel} exporting={exporting} nav={nav} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-daily-money-kpis>
        <WorkspaceMetric
          icon={ArrowDownLeft}
          tone="navy"
          label={uiCopy("إجمالي الداخل")}
          value={formatIQDAmount(t.all.inIQD)}
          valueDir="ltr"
          helper={showUsd && t.all.inUSD ? `${formatUSDAmount(t.all.inUSD)} · نقد وغير نقدي` : "نقد وغير نقدي"}
        />
        <WorkspaceMetric
          icon={ArrowUpRight}
          tone="alert"
          label={uiCopy("إجمالي الخارج")}
          value={formatIQDAmount(t.all.outIQD)}
          valueDir="ltr"
          helper={showUsd && t.all.outUSD ? formatUSDAmount(t.all.outUSD) : "مصروفات ودفعات وردود وسحب"}
        />
        <WorkspaceMetric
          icon={Scale}
          tone={t.all.netIQD < 0 ? "alert" : "green"}
          label={uiCopy("صافي حركة اليوم")}
          value={signedIQD(t.all.netIQD)}
          valueDir="ltr"
          helper={showUsd && t.all.netUSD ? formatUSDAmount(t.all.netUSD) : `${t.all.count} حركة · الداخل ناقص الخارج`}
        />
        <WorkspaceMetric icon={Banknote} tone="orange" label={uiCopy("المسحوب من القاصة")} value={formatIQDAmount(t.withdrawals.IQD)} valueDir="ltr" helper={withdrawalsHelper} />
      </div>

      <ChecksPanel checks={report.checks} showUsd={showUsd} />

      <Section
        id="dm-till"
        title={uiCopy("مطابقة القاصة")}
        description={uiCopy("رصيد الافتتاح + النقد الداخل − النقد الخارج = المفروض في القاصة، ثم يُقارن بالمبلغ المعدود عند الإغلاق.")}
      >
        <TillReconciliation report={report} showUsd={showUsd} />
      </Section>

      <div id="dm-sources" className="grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Section id="dm-channels" title={uiCopy("نقد أم غير نقدي")} description={uiCopy("النقد من حركات القاصة فقط، وغير النقدي من قيود الدفتر حسب طريقة الدفع.")} flush>
          <ChannelBreakdown report={report} showUsd={showUsd} />
        </Section>
        <Section id="dm-categories" title={uiCopy("حسب نوع الحركة")} description={uiCopy("اختر نوعاً لعرض حركاته فقط في السجل.")}>
          <CategoryBreakdown report={report} showUsd={showUsd} active={category} onPick={pickCategory} />
        </Section>
      </div>

      <Section
        id="dm-ledger"
        title={uiCopy("سجل كل حركة أموال")}
        description={uiCopy("مرتب حسب الوقت. كل حركة تظهر مرة واحدة: النقد من القاصة، وغير النقدي من دفتر اليومية.")}
        flush
      >
        <Ledger report={report} showUsd={showUsd} category={category} onClearCategory={() => setCategory(null)} />
      </Section>

      <div id="dm-deferred" className={`grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-5 ${hasAdjustments ? "xl:grid-cols-2" : ""}`}>
        <Section
          id="dm-deferred-list"
          title={uiCopy("عمليات آجلة والتزامات (ليست أموالاً بعد)")}
          description={uiCopy("بيع بالدين أو بالأقساط أو بالتوصيل، صيانة بالآجل، ديون يدوية، ومشتريات على حساب المورد. تُحسب أموالاً عند التحصيل أو الدفع فقط.")}
        >
          <DeferredList report={report} showUsd={showUsd} />
        </Section>
        {hasAdjustments ? (
          <Section id="dm-adjustments" title={uiCopy("تسويات محاسبية بلا نقد")} description={uiCopy("إلغاء أو إرجاع أو استبدال غيّر الدين أو المخزون دون خروج نقد من القاصة.")}>
            <AdjustmentsList report={report} showUsd={showUsd} />
          </Section>
        ) : null}
      </div>
    </div>
  );
}

export function DailyMoneyReportPanel({
  date,
  onDateChange,
  children,
  childrenNav = [],
}: {
  date: string;
  onDateChange: (date: string) => void;
  children?: ReactNode;
  /** Jump-bar entries for sections passed as children. */
  childrenNav?: DailyMoneyNavItem[];
}) {
  const uiCopy = useDisplayCopy();
  const today = businessDate();
  const safeDate = DATE_PATTERN.test(date) && date <= today ? date : today;
  const query = trpc.accounting.reports.dailyMoney.useQuery({ date: safeDate }, { retry: 1 });
  const [exporting, setExporting] = useState<"pdf" | "xlsx" | null>(null);
  const report = query.data as DailyMoneyReportData | undefined;

  const changeDate = (next: string) => {
    if (!DATE_PATTERN.test(next)) return;
    onDateChange(next > today ? today : next);
  };

  const runExport = async (kind: "pdf" | "xlsx") => {
    if (!report || exporting) return;
    setExporting(kind);
    try {
      const exports = await import("@/utils/dailyMoneyExports");
      if (kind === "pdf") await exports.downloadDailyMoneyPdf(report);
      else await exports.downloadDailyMoneyExcel(report);
      toast.success(kind === "pdf" ? uiCopy("تم تنزيل التقرير بصيغة PDF") : uiCopy("تم تنزيل التقرير بصيغة Excel"));
    } catch {
      toast.error(uiCopy("تعذر إنشاء الملف. أعد المحاولة."));
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-7 text-foreground sm:text-xl">{uiCopy("التقرير اليومي الشامل لحركة الأموال")}</h2>
          <p className="mt-0.5 text-sm leading-6 text-muted-foreground [text-wrap:pretty]">
            <span className="font-semibold text-foreground">
              {businessWeekday(safeDate)} <bdi dir="ltr">{formatBusinessDay(safeDate)}</bdi>
              {safeDate === today ? uiCopy(" · اليوم") : ""}
            </span>
            {" — "}{uiCopy("كل ما دخل وخرج وانسحب، نقداً وغير نقدي، بتوقيت بغداد.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={uiCopy("اختيار يوم التقرير")}>
          <Button type="button" variant="outline" size="icon" className="bg-card" onClick={() => changeDate(addBusinessDays(safeDate, -1))} aria-label={uiCopy("اليوم السابق")}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <div className="relative">
            <CalendarDays className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="date" value={safeDate} max={today} onChange={(event) => changeDate(event.target.value)} aria-label={uiCopy("تاريخ التقرير")} className="w-[11.5rem] ps-9" />
          </div>
          <Button type="button" variant="outline" size="icon" className="bg-card" onClick={() => changeDate(addBusinessDays(safeDate, 1))} disabled={safeDate >= today} aria-label={uiCopy("اليوم التالي")}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          {safeDate !== today ? (
            <Button type="button" variant="outline" className="bg-card" onClick={() => changeDate(today)}>{uiCopy("اليوم")}</Button>
          ) : null}
          <Button type="button" variant="ghost" size="icon" onClick={() => { void query.refetch(); }} disabled={query.isFetching} aria-label={uiCopy("تحديث التقرير")}>
            <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
          </Button>
        </div>
      </header>

      {query.isError ? (
        <OperationalQueryState
          kind="error"
          title={uiCopy("تعذر تحميل حركة الأموال لهذا اليوم")}
          description={uiCopy("لم تُعرض أرقام مؤقتة. عدم ظهور الحركات الآن لا يعني أنها غير موجودة.")}
          onRetry={() => { void query.refetch(); }}
        />
      ) : query.isLoading || query.isFetching || !report ? (
        <OperationalQueryState kind="loading" title={uiCopy("جارٍ جمع كل حركات الأموال لهذا اليوم")} description={uiCopy("القاصة، الدفعات غير النقدية، الآجل، والتنبيهات.")} />
      ) : (
        <DailyMoneyReportView
          report={report}
          exporting={exporting}
          onExportPdf={() => { void runExport("pdf"); }}
          onExportExcel={() => { void runExport("xlsx"); }}
          extraNav={children ? childrenNav : []}
        />
      )}

      {children}
    </div>
  );
}
