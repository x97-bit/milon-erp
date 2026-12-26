import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { formatDate } from "@/lib/formatDate";
import { Input } from "@/components/ui/input";
import { Calendar } from "lucide-react";
import {
  AccountingReportDiagnostics,
  AccountingReportFailure,
} from "@/components/accounting/AccountingReportStatus";
import { CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { CATEGORY_LABELS, CATEGORY_EN, formatDinar } from "./accountingModel";

export function ReportsTab({
  report,
  isLoading,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onRetry,
}: {
  report: any;
  isLoading: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
  onRetry: () => void;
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
        <AccountingReportFailure
          path="accounting.reports.period"
          startDate={startDate}
          endDate={endDate}
          onRetry={onRetry}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {dateFilters}
      <AccountingReportDiagnostics report={report} />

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
            report.profit.net == null || report.profit.net >= 0
              ? "border-[var(--milon-success)]"
              : "border-[var(--milon-danger)]"
          }
        >
          <p
            className={`counter-num text-2xl font-bold tracking-tight ${report.profit.net == null || report.profit.net >= 0 ? "text-[var(--milon-success)]" : "text-[var(--milon-danger)]"}`}
          >
            <bdi dir="ltr">
              {report.profit.net == null
                ? text(
                    "غير معتمد — التكلفة ناقصة",
                    "Unconfirmed — incomplete costs"
                  )
                : formatDinar(report.profit.net)}
            </bdi>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {text("هامش:", "Margin:")}{" "}
            {report.profit.margin == null ? "—" : `${report.profit.margin}%`}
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
