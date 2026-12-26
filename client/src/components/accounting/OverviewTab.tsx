import { accountingOverviewModel } from "./accountingOverviewModel";
import { merchandiseRows } from "@/lib/merchandiseRows";
import {
  financialReportLink,
  isFinancialPreset,
  validFinancialDate,
} from "@shared/financialRange";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Link } from "wouter";
import {
  TrendingUp,
  TrendingDown,
  Receipt,
  ArrowUpRight,
  ArrowDownRight,
  ShoppingBag,
  Wrench,
  Headphones,
  BarChart3,
  ExternalLink,
} from "lucide-react";
import { OperationalEmptyState } from "@/components/OperationalEmptyState";
import {
  AccountingReportDiagnostics,
  AccountingReportFailure,
} from "@/components/accounting/AccountingReportStatus";
import { CounterPanel } from "@/components/counter/CounterPage";
import { formatDinar, formatUSD } from "./accountingModel";

export function OverviewTab({
  overview,
  isLoading,
  canView,
  onRetry,
}: {
  overview: any;
  isLoading: boolean;
  canView: (page: string) => boolean;
  onRetry: () => void;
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
      <AccountingReportFailure path="accounting.overview" onRetry={onRetry} />
    );
  }

  // Calculated values
  const merchandise = merchandiseRows(overview);
  const {
    productCount,
    totalCOGS,
    payrollCost,
    warrantyCost,
    operatingExpenses,
    netProfit,
    hasAccountingActivity,
  } = accountingOverviewModel(overview);
  // Payroll paid from HR and warranty refunds/replacements are operating
  // costs too; include them so revenue − costs − expenses equals net profit.
  const analysisLink = (tab: "expenses" | "daily" | "maintenance") => {
    const params = new URLSearchParams({ section: "analysis", tab });
    const scope = overview.period;
    if (
      scope &&
      validFinancialDate(scope.startDate) &&
      validFinancialDate(scope.endDate)
    ) {
      if (isFinancialPreset(scope.type)) params.set("scope", scope.type);
      params.set("from", scope.startDate);
      params.set("to", scope.endDate);
    }
    return `/accounting?${params}`;
  };
  const unavailableProfit = text(
    "غير معتمد — التكلفة ناقصة",
    "Unconfirmed — incomplete costs"
  );
  // Colour and icon follow the figure actually displayed, so a loss is never painted as profit.
  const profitColor =
    netProfit == null || netProfit >= 0
      ? "text-[var(--milon-success)]"
      : "text-[var(--milon-danger)]";
  const profitBg =
    netProfit == null || netProfit >= 0 ? "" : "border-[var(--milon-danger)]";
  const ProfitIcon =
    netProfit == null || netProfit >= 0 ? TrendingUp : TrendingDown;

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
        primaryAction={
          canView("newSale")
            ? {
                href: "/new-sale",
                label: text("تسجيل أول بيع", "Record first sale"),
              }
            : undefined
        }
        secondaryAction={
          canView("inventory")
            ? {
                href: "/inventory",
                label: text("مراجعة المخزون", "Review inventory"),
              }
            : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <AccountingReportDiagnostics report={overview} />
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
              {text(
                "فواتير المبيعات لنفس الفترة",
                "Sales invoices for this period"
              )}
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
              {merchandise.map(row => (
                <span key={row.key}>
                  {" "}
                  | {text(row.ar, row.en)}:{" "}
                  <bdi dir="ltr">{formatDinar(row.cost)}</bdi>{" "}
                </span>
              ))}
              {text("| صيانة:", "| Maintenance:")}{" "}
              <bdi dir="ltr">
                {formatDinar(overview.costs.externalMaintenance)}
              </bdi>
            </p>
            <p className="mt-3 flex items-center gap-1 text-xs font-bold text-[var(--milon-ink)]">
              <ExternalLink className="h-3 w-3" aria-hidden="true" />{" "}
              {text(
                "مشتريات الفترة، لا كلفة المبيعات",
                "Period purchases, not cost of sales"
              )}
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
                className={`flex h-9 w-9 items-center justify-center border ${netProfit == null || netProfit >= 0 ? "border-[var(--milon-success)] bg-[var(--milon-header)]" : "border-[var(--milon-danger)] bg-[var(--milon-header)]"}`}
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
              <bdi dir="ltr">
                {netProfit == null ? unavailableProfit : formatDinar(netProfit)}
              </bdi>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {text("هامش الربح:", "Profit margin:")}{" "}
              {overview.profit.margin == null
                ? "—"
                : `${overview.profit.margin}%`}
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
            <Link
              key={row.key}
              href={financialReportLink("sales", overview.period)}
            >
              <div className="flex min-h-16 items-center justify-between gap-2 border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3 hover:border-[var(--milon-ink)]">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {text(row.ar, row.en)}
                  </p>
                  <bdi className="counter-num text-sm font-bold" dir="ltr">
                    {formatDinar(row.revenue)}
                  </bdi>
                </div>
                <span className="counter-status">{row.count}</span>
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
        {overview.itemBreakdown && (
          <p className="mt-2 text-xs text-muted-foreground">
            {text(
              "قد تظهر الفاتورة المختلطة في أكثر من صنف وتُحسب مرة واحدة في الإجمالي.",
              "Mixed invoices appear in multiple categories but count once in the total."
            )}
            {overview.itemBreakdown.totals.legacyCount > 0 &&
              text(
                " كلفة الإكسسوارات القديمة من سجل المخزون القديم.",
                " Legacy accessory costs use the legacy inventory record."
              )}
          </p>
        )}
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
            className={`min-w-[120px] flex-1 border p-3 text-center ${netProfit == null || netProfit >= 0 ? "border-[var(--milon-success)] bg-[var(--milon-header)]" : "border-[var(--milon-danger)] bg-[var(--milon-header)]"}`}
          >
            <p className="text-xs text-muted-foreground">
              {text("صافي الربح", "Net profit")}
            </p>
            <p className={`counter-num mt-1 text-sm font-bold ${profitColor}`}>
              <bdi dir="ltr">
                {netProfit == null ? unavailableProfit : formatDinar(netProfit)}
              </bdi>
            </p>
          </div>
        </div>
      </CounterPanel>
    </div>
  );
}
