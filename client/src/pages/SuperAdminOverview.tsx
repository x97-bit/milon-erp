import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/*
 * Super Admin Overview Dashboard
 * Operational Counter presentation for system-wide data. Sales figures exclude
 * voided invoices (server: status = "posted").
 */
import {
  formatAdminDate,
  formatAdminDateTime,
  formatAdminShortDay,
} from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import { sessionFailureFromError } from "@/lib/sessionEvents";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { OperatorRenewals } from "@/components/renewals/OperatorRenewals";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import {
  Store,
  Users,
  ShoppingBag,
  Banknote,
  DollarSign,
  CreditCard,
  Package,
  Activity,
  LayoutDashboard,
  TrendingUp,
  BarChart3,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useMemo, type ReactNode } from "react";

const num = (value: unknown) => Number(value || 0).toLocaleString("en-US");
const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;
const shortDate = (value: string) => formatAdminShortDay(value);

// Screen tokens follow the existing effective theme; no new theme state or storage.
const chartPalette = {
  primary: "var(--milon-action)",
  accent: "var(--milon-muted)",
  grid: "var(--milon-line)",
  tick: "var(--milon-muted)",
  tooltipBg: "var(--milon-surface)",
  tooltipBorder: "var(--milon-line)",
};
const metricGrid =
  "grid grid-cols-1 gap-3 min-[390px]:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-4";

function ChartCard({
  icon: Icon,
  title,
  description,
  children,
  className = "",
}: {
  icon: typeof TrendingUp;
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <CounterPanel
      className={`milon-v8-panel min-w-0 ${className}`}
      title={
        <span className="inline-flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-[var(--milon-surface)] text-[var(--milon-ink)]">
            <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span>{title}</span>
        </span>
      }
    >
      <p className="milon-v8-muted mb-3 text-base leading-6">{description}</p>
      {children}
    </CounterPanel>
  );
}

function EmptyChart({ children }: { children: ReactNode }) {
  return (
    <div className="milon-v8-state flex min-h-[220px] items-center justify-center rounded-xl border border-border bg-[var(--milon-surface)] px-4 text-center text-base leading-6 text-muted-foreground">
      {children}
    </div>
  );
}

/** Optional text equivalent: exact returned rows, without totals or currency conversion. */
function ChartDataTable({
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  rows: { date: string; values: string[] }[];
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  return (
    <details className="mt-3 rounded-xl border border-border bg-[var(--milon-surface)]">
      <summary className="min-h-11 cursor-pointer rounded-xl px-4 py-3 text-base font-semibold text-[var(--milon-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]">
        {text(uiCopy`عرض بيانات ${title}`, `View ${title.toLowerCase()} data`)}
      </summary>
      <p className="milon-v8-muted px-4 pb-3 text-sm leading-6">
        {text(
          "نفس بيانات الرسم · مرّر أفقياً لقراءة الأعمدة عند الحاجة",
          "Same data as the chart · Scroll horizontally to read columns if needed",
        )}
      </p>
      <div
        className="milon-v8-scroll overflow-x-auto rounded-b-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]"
        role="region"
        tabIndex={0}
        aria-label={text(uiCopy`بيانات ${title}`, `${title} data`)}
      >
        <table className="w-full min-w-[28rem] border-collapse text-start text-base">
          <caption className="sr-only">
            {text(uiCopy`${title} · آخر 30 يوماً`, `${title} · Last 30 days`)}
          </caption>
          <thead className="bg-[var(--milon-header)]">
            <tr>
              {columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="border-b border-border px-4 py-3 text-start font-semibold"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.date}>
                <th
                  scope="row"
                  className="border-b border-border px-4 py-3 text-start font-normal"
                >
                  <bdi dir="ltr">{formatAdminDate(row.date)}</bdi>
                </th>
                {row.values.map((value, index) => (
                  <td
                    key={index}
                    className="milon-v8-number whitespace-nowrap border-b border-border px-4 py-3 text-start"
                  >
                    <bdi dir="ltr">{value}</bdi>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function useHomeTrendQuery() {
  return trpc.superAdmin.salesTrend.useQuery(undefined, { retry: false });
}
type TrendQuery = ReturnType<typeof useHomeTrendQuery>;
function LastSuccess({ value, label }: { value?: string; label: string }) {
  const { text } = useWorkspaceLanguage();
  return (
    <p
      className="milon-v8-muted text-sm leading-6"
      role="status"
      aria-live="polite"
    >
      {label}:{" "}
      {value ? (
        <>
          <span>{text("آخر قراءة ناجحة", "Last successful read")}</span>{" "}
          <bdi dir="ltr">{formatAdminDateTime(value)}</bdi>
        </>
      ) : (
        text("لم تتأكد قراءة ناجحة بعد", "No successful read confirmed yet")
      )}
    </p>
  );
}
function SalesTrendCharts({ query }: { query: TrendQuery }) {
  const { data: trend, isLoading, error, refetch, isFetching } = query;
  const { text, isRtl } = useWorkspaceLanguage();
  const palette = chartPalette;
  const salesData = useMemo(
    () =>
      (trend?.dailySales ?? []).map((d) => ({
        date: d.date,
        count: d.count,
        iqd: d.totalDinar,
        usd: d.totalUSD,
      })),
    [trend],
  );
  const storeData = useMemo(
    () =>
      (trend?.newStores ?? []).map((s) => ({ date: s.date, count: s.count })),
    [trend],
  );
  const hasUsd = salesData.some((d) => d.usd > 0);
  const axisTick = { fontSize: 14, fill: palette.tick };
  const tooltipStyle = {
    borderRadius: 12,
    fontSize: 16,
    color: "var(--milon-ink)",
    background: palette.tooltipBg,
    border: `1px solid ${palette.tooltipBorder}`,
    direction: isRtl ? ("rtl" as const) : ("ltr" as const),
  };
  const salesTitle = text("عدد المبيعات اليومي", "Daily sales count");
  const revenueTitle = text("الإيراد اليومي", "Daily revenue");
  const storesTitle = text("المتاجر الجديدة", "New stores");

  if (isLoading && !trend) {
    return (
      <div
        className="grid grid-cols-1 gap-4 xl:grid-cols-2"
        aria-busy="true"
        aria-label={text("جارٍ تحميل الرسوم البيانية", "Loading charts")}
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className={`h-[292px] animate-pulse rounded-xl border border-border bg-muted/60 motion-reduce:animate-none ${i === 2 ? "xl:col-span-2" : ""}`}
          />
        ))}
      </div>
    );
  }

  const readError = error ? (
    <CounterPanel
      title={text("تعذر تحديث الرسوم", "Unable to refresh charts")}
      className="milon-v8-panel milon-v8-status--danger xl:col-span-2"
    >
      <div
        className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between"
        role="alert"
      >
        <div className="flex items-start gap-3 text-base leading-6">
          <AlertTriangle
            className="mt-1 h-5 w-5 shrink-0 text-[var(--milon-danger)]"
            aria-hidden="true"
          />
          <p>
            {trend
              ? text(
                  "لم يتأكد تحديث الرسوم. المعروض آخر قراءة متاحة؛ تحديث المؤشرات مستقل عنها.",
                  "Chart refresh was not confirmed. The last available reading is shown; metric refresh is independent.",
                )
              : text(
                  "تعذر تحميل اتجاه المبيعات. لا توجد بيانات رسوم مؤكدة؛ المؤشرات تُقرأ بشكل مستقل.",
                  "Unable to load sales trends. No chart data is confirmed; metrics are read independently.",
                )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="counter-action-secondary inline-flex min-h-12 items-center gap-2 px-4 text-base font-bold"
        >
          <RefreshCw
            className={`h-5 w-5 ${isFetching ? "animate-spin motion-reduce:animate-none" : ""}`}
            aria-hidden="true"
          />
          {isFetching
            ? text("جارٍ تحميل الرسوم…", "Loading charts…")
            : text("إعادة محاولة الرسوم", "Retry charts")}
        </button>
      </div>
    </CounterPanel>
  ) : null;

  if (error && !trend) return readError;

  return (
    <section aria-label={text("رسوم آخر 30 يوماً", "Last 30 days charts")}>
      <p
        className="milon-v8-muted mb-3 text-sm leading-6"
        role="status"
        aria-live="polite"
      >
        {isFetching
          ? text(
              "جارٍ تحديث الرسوم؛ تبقى آخر قراءة متاحة معروضة.",
              "Refreshing charts; the last available reading remains visible.",
            )
          : text(
              "الرسوم: آخر 30 يوماً بتوقيت بغداد · الأيام اللاحقة مستبعدة",
              "Charts: last 30 Baghdad days · Future days excluded",
            )}
      </p>
      <LastSuccess
        value={trend?.lastSuccessAt}
        label={text("الرسوم", "Charts")}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {readError}
        <ChartCard
          icon={TrendingUp}
          title={salesTitle}
          description={text(
            "آخر 30 يوماً · الفواتير الملغاة مستبعدة",
            "Last 30 days · Voided invoices excluded",
          )}
        >
          {salesData.length === 0 ? (
            <EmptyChart>
              {text(
                "لا توجد مبيعات في آخر 30 يوماً",
                "No sales in the last 30 days",
              )}
            </EmptyChart>
          ) : (
            <>
              <div
                dir="ltr"
                role="img"
                aria-label={text(
                  "رسم عدد المبيعات اليومي؛ البيانات متاحة أسفله",
                  "Daily sales count chart; data is available below",
                )}
              >
                <ResponsiveContainer width="100%" height={220}>
                  <AreaChart
                    data={salesData}
                    margin={{ top: 6, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="2 2"
                      stroke={palette.grid}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      tickFormatter={shortDate}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={axisTick}
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      width={44}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={v => `${text("التاريخ", "Date")}: ${formatAdminDate(v)}`}
                      formatter={(value) => [
                        num(value),
                        text("عدد المبيعات", "Sales count"),
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="count"
                      stroke={palette.primary}
                      fill={palette.primary}
                      fillOpacity={0.08}
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <ChartDataTable
                title={salesTitle}
                columns={[
                  text("التاريخ", "Date"),
                  text("عدد المبيعات", "Sales count"),
                ]}
                rows={salesData.map((d) => ({
                  date: d.date,
                  values: [num(d.count)],
                }))}
              />
            </>
          )}
        </ChartCard>

        <ChartCard
          icon={Banknote}
          title={revenueTitle}
          description={
            hasUsd
              ? text(
                  "آخر 30 يوماً · IQD: المحور الأيسر · USD: المحور الأيمن · بدون تحويل عملة",
                  "Last 30 days · IQD: left axis · USD: right axis · No currency conversion",
                )
              : text(
                  "بالدينار العراقي IQD · آخر 30 يوماً",
                  "Iraqi dinar IQD · Last 30 days",
                )
          }
        >
          {salesData.length === 0 ? (
            <EmptyChart>
              {text(
                "لا يوجد إيراد في آخر 30 يوماً",
                "No revenue in the last 30 days",
              )}
            </EmptyChart>
          ) : (
            <>
              <div
                dir="ltr"
                role="img"
                aria-label={text(
                  "رسم الإيراد اليومي بالدينار والدولار؛ القيم الكاملة متاحة أسفله",
                  "Daily IQD and USD revenue chart; full values are available below",
                )}
              >
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={salesData}
                    margin={{
                      top: 6,
                      right: hasUsd ? 0 : 8,
                      left: -4,
                      bottom: 0,
                    }}
                  >
                    <CartesianGrid
                      strokeDasharray="2 2"
                      stroke={palette.grid}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      tickFormatter={shortDate}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      yAxisId="iqd"
                      tick={axisTick}
                      tickLine={false}
                      axisLine={false}
                      width={56}
                      tickFormatter={(v) =>
                        Intl.NumberFormat("en-US", {
                          notation: "compact",
                        }).format(Number(v))
                      }
                    />
                    {hasUsd && (
                      <YAxis
                        yAxisId="usd"
                        orientation="right"
                        tick={axisTick}
                        tickLine={false}
                        axisLine={false}
                        width={48}
                        tickFormatter={(v) =>
                          `$${Intl.NumberFormat("en-US", { notation: "compact" }).format(Number(v))}`
                        }
                      />
                    )}
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={v => `${text("التاريخ", "Date")}: ${formatAdminDate(v)}`}
                      formatter={(value, name) =>
                        name === "usd"
                          ? [
                              `$${num(value)}`,
                              text("الدولار USD", "US dollar USD"),
                            ]
                          : [
                              `${num(value)} IQD`,
                              text("الدينار IQD", "Iraqi dinar IQD"),
                            ]
                      }
                    />
                    <Bar
                      yAxisId="iqd"
                      dataKey="iqd"
                      fill={palette.primary}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={22}
                    />
                    {hasUsd && (
                      <Bar
                        yAxisId="usd"
                        dataKey="usd"
                        fill={palette.accent}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={10}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ChartDataTable
                title={revenueTitle}
                columns={[
                  text("التاريخ", "Date"),
                  text("الدينار IQD", "Iraqi dinar IQD"),
                  text("الدولار USD", "US dollar USD"),
                ]}
                rows={salesData.map((d) => ({
                  date: d.date,
                  values: [`${num(d.iqd)} IQD`, `$${num(d.usd)} USD`],
                }))}
              />
            </>
          )}
        </ChartCard>

        <ChartCard
          icon={BarChart3}
          title={storesTitle}
          description={text(
            "حسب يوم التسجيل بتوقيت بغداد · آخر 30 يوماً",
            "By registration day in Baghdad time · Last 30 days",
          )}
          className="xl:col-span-2"
        >
          {storeData.length === 0 ? (
            <EmptyChart>
              {text(
                "لم يُسجَّل أي متجر جديد في آخر 30 يوماً",
                "No new stores registered in the last 30 days",
              )}
            </EmptyChart>
          ) : (
            <>
              <div
                dir="ltr"
                role="img"
                aria-label={text(
                  "رسم المتاجر الجديدة؛ البيانات متاحة أسفله",
                  "New stores chart; data is available below",
                )}
              >
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={storeData}
                    margin={{ top: 6, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="2 2"
                      stroke={palette.grid}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      tickFormatter={shortDate}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={axisTick}
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      width={44}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={v => `${text("التاريخ", "Date")}: ${formatAdminDate(v)}`}
                      formatter={(value) => [
                        num(value),
                        text("متاجر جديدة", "New stores"),
                      ]}
                    />
                    <Bar
                      dataKey="count"
                      fill={palette.accent}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ChartDataTable
                title={storesTitle}
                columns={[
                  text("التاريخ", "Date"),
                  text("متاجر جديدة", "New stores"),
                ]}
                rows={storeData.map((d) => ({
                  date: d.date,
                  values: [num(d.count)],
                }))}
              />
            </>
          )}
        </ChartCard>
      </div>
    </section>
  );
}

function SummaryFigure({
  label,
  value,
  helper,
}: {
  label: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="milon-v8-panel min-w-0 rounded-xl border border-border bg-[var(--milon-surface)] px-4 py-3">
      <p className="milon-v8-muted text-base font-bold leading-6">{label}</p>
      <p className="counter-num milon-v8-number mt-1 break-words text-2xl font-extrabold leading-tight text-foreground">
        <bdi dir="ltr">{value}</bdi>
      </p>
      <p className="milon-v8-muted mt-1 text-sm leading-6">{helper}</p>
    </div>
  );
}

function OverviewLoading() {
  const { text } = useWorkspaceLanguage();
  return (
    <div
      aria-busy="true"
      aria-label={text("جارٍ تحميل النظرة العامة", "Loading overview")}
      className="space-y-4"
    >
      <div className={metricGrid}>
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="h-[126px] animate-pulse rounded-xl border border-border bg-muted/60 motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}

export default function SuperAdminOverview() {
  const displayLocale = useDisplayLocale();
  const {
    data: overview,
    isLoading,
    error,
    refetch,
    isFetching,
  } = trpc.superAdmin.overview.useQuery(undefined, { retry: false });
  // Both hooks mount before any metric-dependent rendering; HTTP uses independent reads.
  const trendQuery = useHomeTrendQuery();
  const refreshAll = () => {
    if (isFetching || trendQuery.isFetching) return;
    void Promise.allSettled([refetch(), trendQuery.refetch()]);
  };
  const { text, language, isRtl } = useWorkspaceLanguage();
  const header = (
    <CounterPageHeader
      eyebrow={text("مركز تحكم النظام", "System control center")}
      title={text("نظرة عامة على النظام", "System overview")}
      subtitle={text(
        "جميع المتاجر والمستخدمين والاشتراكات في مكان واحد",
        "All stores, users and subscriptions in one place",
      )}
      icon={LayoutDashboard}
      actions={
        <button
          type="button"
          onClick={refreshAll}
          disabled={isFetching || trendQuery.isFetching}
          className="counter-action-secondary inline-flex min-h-12 items-center gap-2 px-4 text-base font-bold"
        >
          <RefreshCw
            className={`h-5 w-5 ${isFetching ? "animate-spin motion-reduce:animate-none" : ""}`}
            aria-hidden="true"
          />
          {isFetching || trendQuery.isFetching
            ? text("جارٍ تحديث الكل…", "Refreshing all…")
            : text("تحديث الكل", "Refresh all")}
        </button>
      }
    />
  );
  const readError = error ? (
    <CounterPanel
      title={text("تعذر تحديث المؤشرات", "Unable to refresh metrics")}
      className="milon-v8-panel milon-v8-status--danger"
    >
      <div className="flex flex-col items-start gap-4" role="alert">
        <div className="flex items-start gap-3 text-base leading-6">
          <AlertTriangle
            className="mt-1 h-5 w-5 shrink-0 text-[var(--milon-danger)]"
            aria-hidden="true"
          />
          <p>
            {overview
              ? text(
                  "لم يتأكد التحديث. القيم أدناه آخر قراءة متاحة وليست قراءة جديدة.",
                  "Refresh was not confirmed. Values below are the last available reading, not a new reading.",
                )
              : text(
                  "تعذر تحميل المؤشرات. لا تعني هذه الحالة أن القيم صفر؛ حاول قراءة البيانات مرة أخرى.",
                  "Unable to load metrics. This does not mean the values are zero; try reading the data again.",
                )}
          </p>
        </div>
        {error.message && (
          <p
            className="milon-v8-muted break-words text-sm leading-6"
            dir="auto"
          >
            {error.message}
          </p>
        )}
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="counter-action-primary inline-flex min-h-12 items-center gap-2 px-5 text-base font-bold"
        >
          <RefreshCw
            className={`h-5 w-5 ${isFetching ? "animate-spin motion-reduce:animate-none" : ""}`}
            aria-hidden="true"
          />
          {isFetching
            ? text("جارٍ تحديث المؤشرات…", "Refreshing metrics…")
            : text("إعادة محاولة المؤشرات", "Retry metrics")}
        </button>
      </div>
    </CounterPanel>
  ) : null;

  // A permissions/session refusal must not leave even a previous successful private read visible.
  if (
    sessionFailureFromError(error) ||
    sessionFailureFromError(trendQuery.error)
  ) {
    return (
      <p role="status">
        {text("جارٍ إعادة التحقق من الجلسة…", "Re-verifying session…")}
      </p>
    );
  }

  const totalStores = Number(overview?.totalStores || 0);
  const activeStores = Number(overview?.activeStores || 0);
  const totalUsers = Number(overview?.totalUsers || 0);
  const totalSales = Number(overview?.totalSales || 0);
  const activeSubscriptions = Number(overview?.activeSubscriptions || 0);

  return (
    <div
      data-milon-page="SuperAdminOverview"
      className="milon-v8-page"
      lang={displayLocale ?? language}
      dir={isRtl ? "rtl" : "ltr"}
    >
      <CounterPage page="super-admin-overview" className="space-y-4">
        {header}
        {readError}
        <OperatorRenewals role="admin" />
        <LastSuccess
          value={overview?.lastSuccessAt}
          label={text("المؤشرات", "Metrics")}
        />
        {isLoading && !overview ? <OverviewLoading /> : null}
        {overview ? (
          <>
            <p
              className="milon-v8-muted text-sm leading-6"
              role="status"
              aria-live="polite"
            >
              {isFetching
                ? text(
                    "جارٍ تحديث المؤشرات؛ تبقى آخر قراءة ناجحة معروضة.",
                    "Refreshing metrics; the last successful reading remains visible.",
                  )
                : text(
                    "تحديث المؤشرات مستقل عن رسوم آخر 30 يوماً",
                    "Metric refresh is independent of the last 30 days charts",
                  )}
            </p>
            <section aria-label={text("مؤشرات النظام", "System metrics")}>
              <CounterToolbar
                label={text("ملخص مؤشرات النظام", "System metric summary")}
                className="milon-v8-toolbar justify-between"
              >
                <div className="min-w-0">
                  <h2 className="milon-v8-section-title text-lg font-extrabold text-foreground">
                    {text("قاعدة النظام", "System base")}
                  </h2>
                  <p className="milon-v8-muted text-sm leading-6">
                    {text(
                      "تجميع لجميع المتاجر المسجلة",
                      "Across all registered stores",
                    )}
                  </p>
                </div>
              </CounterToolbar>
              <div className={`mt-3 ${metricGrid}`}>
                <WorkspaceMetric
                  icon={Store}
                  label={text("المتاجر", "Stores")}
                  value={num(totalStores)}
                  helper={
                    <>
                      <bdi dir="ltr">{num(activeStores)}</bdi>{" "}
                      {text("نشط", "active")}
                    </>
                  }
                />
                <WorkspaceMetric
                  icon={Users}
                  label={text("المستخدمون", "Users")}
                  value={num(totalUsers)}
                  helper={text("كل الحسابات", "All accounts")}
                />
                <WorkspaceMetric
                  icon={CreditCard}
                  label={text("الاشتراكات النشطة", "Active subscriptions")}
                  value={num(activeSubscriptions)}
                  tone="green"
                  helper={text("في جميع المتاجر", "Across all stores")}
                />
                <WorkspaceMetric
                  icon={Package}
                  label={text("أصناف المخزون", "Inventory items")}
                  value={num(overview.totalInventory)}
                  tone="neutral"
                  helper={text("في كل المتاجر", "Across all stores")}
                />
              </div>
              <h3 className="milon-v8-section-title mb-3 mt-6 text-lg font-extrabold">
                {text("النشاط والإيراد", "Activity and revenue")}
              </h3>
              <p className="milon-v8-muted mb-3 text-sm leading-6">
                {text(
                  "الإجمالي منذ البداية، ما لم يُذكر نطاق آخر · المبالغ مفصولة حسب العملة",
                  "All-time totals unless another scope is stated · Amounts separated by currency",
                )}
              </p>
              <div className={metricGrid}>
                <WorkspaceMetric
                  icon={ShoppingBag}
                  label={text("المبيعات", "Sales")}
                  value={num(totalSales)}
                  helper={text(
                    "فواتير مرحّلة · الملغاة مستبعدة",
                    "Posted invoices · Voided excluded",
                  )}
                />
                <WorkspaceMetric
                  icon={Activity}
                  label={text("مبيعات آخر 7 أيام", "Sales in the last 7 days")}
                  value={num(overview.recentSalesWeek)}
                  tone="orange"
                  helper={text("حسب تاريخ البيع", "By sale date")}
                />
                <WorkspaceMetric
                  icon={Banknote}
                  label={text("الإيراد بالدينار", "Revenue in IQD")}
                  value={`${num(overview.totalRevenueDinar)} IQD`}
                  valueDir="ltr"
                  className="min-[390px]:col-span-2 xl:col-span-1"
                  helper={text("منذ البداية", "All time")}
                />
                <WorkspaceMetric
                  icon={DollarSign}
                  label={text("الإيراد بالدولار", "Revenue in USD")}
                  value={`$${num(overview.totalRevenueUSD)}`}
                  valueDir="ltr"
                  className="min-[390px]:col-span-2 xl:col-span-1"
                  helper={text(
                    "منذ البداية · منفصل بدون تحويل",
                    "All time · Separate, no conversion",
                  )}
                />
              </div>
            </section>
          </>
        ) : null}
        <SalesTrendCharts query={trendQuery} />
        {overview ? (
          <CounterPanel
            title={text("مؤشرات سريعة", "Quick metrics")}
            className="milon-v8-panel"
          >
            <div className="grid grid-cols-1 gap-3 min-[390px]:grid-cols-[repeat(2,minmax(0,1fr))] md:grid-cols-4">
              <SummaryFigure
                label={text("المتاجر النشطة", "Active stores")}
                value={`${percent(activeStores, totalStores)}%`}
                helper={text("من إجمالي المتاجر", "Of all stores")}
              />
              <SummaryFigure
                label={text("المبيعات لكل متجر", "Sales per store")}
                value={num(
                  totalStores ? Math.round(totalSales / totalStores) : 0,
                )}
                helper={text(
                  "متوسط الفواتير المرحّلة",
                  "Average posted invoices",
                )}
              />
              <SummaryFigure
                label={text("المستخدمون لكل متجر", "Users per store")}
                value={num(
                  totalStores ? Math.round(totalUsers / totalStores) : 0,
                )}
                helper={text("متوسط", "Average")}
              />
              <SummaryFigure
                label={text("تغطية الاشتراكات", "Subscription coverage")}
                value={`${percent(activeSubscriptions, totalStores)}%`}
                helper={text(
                  "اشتراك نشط لكل متجر",
                  "Active subscription per store",
                )}
              />
            </div>
          </CounterPanel>
        ) : null}
      </CounterPage>
    </div>
  );
}
