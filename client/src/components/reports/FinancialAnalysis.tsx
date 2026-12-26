import { useDisplayCopy } from "@/lib/displayCopy";
import { useState, type ReactNode } from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  TrendingUp,
  DollarSign,
  Package,
  Calendar,
  Wrench,
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Users,
  CreditCard,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { Progress } from "@/components/ui/progress";
import { Link } from "wouter";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { DailyMoneyReportPanel } from "@/components/reports/DailyMoneyReport";
import { AccountingReportDiagnostics, AccountingReportFailure } from "@/components/accounting/AccountingReportStatus";
import { DailyProfitSummary, type DailyProfitData } from "@/components/reports/daily-money/DailyProfitSummary";
import { businessDate } from "@shared/businessDate";
import { allowedFinancialAnalysisViews, type FinancialAnalysisView } from "@/lib/financialAnalysisViews";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from "recharts";

/**
 * «التحليل المالي» inside Accounting (approved option أ).
 *
 * The financial analyses that used to live on the retired /stats page move
 * here unchanged: profit and loss, cash flow, expenses, the daily report,
 * receivables, debts, installments and the monthly maintenance report.
 * Operational sales/purchases/returns/stock reports live in /reports.
 * Exactly one sub-view is mounted, so only its own query runs; each sub-view
 * is offered only when the account holds that domain's view permission (the
 * server enforces the same grants).
 */

const COLORS = ["#112b4f", "#2b7a4b", "#b65422", "#6e675d", "#c2362b", "#516274"];

/** Compact Latin axis ticks (1.2M, 450K) so chart axes never show raw 2200000. */
const compactAxisFormatter = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const formatAxisTick = (value: number | string) =>
  typeof value === "number" ? compactAxisFormatter.format(value) : String(value);

const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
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
function ReportTableRegion({ label, children }: { label: string; children: ReactNode }) {
  const { text } = useWorkspaceLanguage();
  return <div className="min-w-0">
    <p className="milon-v8-muted mb-2 text-base">{text("يمكن تمرير الجدول أفقيًا لقراءة جميع الأعمدة؛ المبالغ والعملات منفصلة.", "Scroll horizontally to read all columns; amounts and currencies remain separate.")}</p>
    <div className="counter-table-wrap milon-v8-scroll max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]" role="region" aria-label={label} tabIndex={0}>{children}</div>
  </div>;
}
function ExpensesSummarySection({ data }: { data: any[] }) {
  const uiCopy = useDisplayCopy();
  const totalExpenses = data.reduce((sum, e) => sum + e.value, 0);

  return (
    <div className="space-y-4">
      {/* Total Expenses Card */}
      <Card className="counter-panel border-red-500/30 bg-red-500/5">
        <CardContent className="p-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="p-4 bg-red-500/20 rounded-sm">
              <Receipt className="h-8 w-8 text-red-600" />
            </div>
            <div>
              <p className="text-lg text-muted-foreground font-medium">{uiCopy("إجمالي المصاريف للفترة")}</p>
              <p className="counter-num text-2xl font-bold text-red-600">{totalExpenses.toLocaleString("en-US")} IQD</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {data.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Expenses Bar Chart */}
          <Card className="counter-panel">
            <CardHeader>
              <CardTitle className="text-lg">{uiCopy("المصاريف حسب الفئة")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      dataKey="name"
                      type="category"
                      tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      width={100}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip
                      content={({ active, payload, label }: any) => {
                        if (active && payload && payload.length) {
                          return (
                            <div className="bg-popover rounded-sm shadow-none p-3 border border-border">
                              <p className="text-[0.8125rem] font-semibold text-foreground">{label}</p>
                              <p className="text-[0.75rem] text-muted-foreground">{uiCopy("المبلغ: ")}{payload[0].value.toLocaleString("en-US")} IQD
                              </p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar dataKey="value" name="المبلغ (IQD)" fill="#c2362b" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Expenses Table */}
          <Card className="counter-panel">
            <CardHeader>
              <CardTitle className="text-lg">{uiCopy("تفاصيل المصاريف")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {data.map((expense, index) => (
                  <div key={index} className="flex items-center justify-between p-3 bg-muted/30 rounded-sm">
                    <div className="flex items-center gap-3">
                      <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                      <span className="font-medium text-sm">{expense.name}</span>
                    </div>
                    <div className="text-end">
                      <p className="counter-num font-bold text-sm">{expense.value.toLocaleString("en-US")} IQD</p>
                      <p className="text-xs text-muted-foreground">{expense.count}{uiCopy(" عملية")}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="counter-panel">
          <CardContent className="p-8 text-center">
            <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground">{uiCopy("لا توجد مصاريف مسجلة للفترة المحددة")}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Installments Summary Sub-component */
function InstallmentsSummarySection({ stats }: { stats: any }) {
  const uiCopy = useDisplayCopy();
  if (!stats) {
    return (
      <div className="space-y-3 py-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-8 bg-muted/50 rounded-sm animate-pulse" />
        ))}
      </div>
    );
  }

  const collectionRate = stats.totalCollected + stats.totalRemaining > 0
    ? (stats.totalCollected / (stats.totalCollected + stats.totalRemaining)) * 100
    : 0;

  return (
    <div className="space-y-4">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <CreditCard className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-primary">{stats.totalContracts}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("إجمالي العقود")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <Clock className="h-5 w-5 text-sky-600 mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-sky-600">{stats.activeContracts}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("عقود نشطة")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <CheckCircle2 className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-primary">{stats.completedContracts}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("مكتملة")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <AlertTriangle className="h-5 w-5 text-red-600 mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-red-600">{stats.overdueContracts}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("متأخرة")}</p>
          </CardContent>
        </Card>
      </div>

      {/* Collection Progress */}
      <Card className="counter-panel">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" />{uiCopy("نسبة التحصيل")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{uiCopy("المحصّل")}</span>
              <span className="font-medium"><bdi dir="ltr" className="milon-v8-number">{stats.totalCollected.toLocaleString("en-US")} IQD</bdi></span>
            </div>
            <Progress value={collectionRate} className="h-3" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span><bdi dir="ltr" className="milon-v8-number">{uiCopy("المتبقي: ")}{stats.totalRemaining.toLocaleString("en-US")} IQD</bdi></span>
              <span>{uiCopy("نسبة التحصيل: ")}{collectionRate.toFixed(1)}%</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary */}
      {stats.totalRemaining > 0 && (
        <Card className="counter-panel border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center gap-4">
              <div className="p-4 bg-amber-500/20 rounded-sm">
                <AlertTriangle className="h-8 w-8 text-amber-600" />
              </div>
              <div>
                <p className="text-lg text-muted-foreground font-medium">{uiCopy("إجمالي المبالغ المتبقية")}</p>
                <p className="counter-num text-2xl font-bold text-amber-600">{stats.totalRemaining.toLocaleString("en-US")} IQD</p>
                <Button asChild variant="ghost" size="sm" className="text-xs mt-2">
                  <Link href="/installments">{uiCopy("عرض تفاصيل الأقساط")}</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Credit Ledger (دفتر الديون) Summary Sub-component */
function DebtInstallmentSummary() {
  const uiCopy = useDisplayCopy();
  const { data: debtStats, isLoading: debtLoading } = trpc.debts.stats.useQuery();

  if (debtLoading) {
    return (
      <div className="space-y-3 py-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-8 bg-muted/50 rounded-sm animate-pulse" />
        ))}
      </div>
    );
  }

  const debtCollectionRateIQD = debtStats && debtStats.totalIQD > 0
    ? (debtStats.paidIQD / debtStats.totalIQD) * 100
    : 0;
  const debtCollectionRateUSD = debtStats && debtStats.totalUSD > 0
    ? (debtStats.paidUSD / debtStats.totalUSD) * 100
    : 0;

  return (
    <div className="space-y-4">
      {/* Summary Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <BookOpen className="h-5 w-5 text-sky-600 mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-sky-600">{debtStats?.totalDebts || 0}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("إجمالي السجلات")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <Clock className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-primary">{debtStats?.activeDebts || 0}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("نشطة")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <AlertTriangle className="h-5 w-5 text-amber-600 mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-amber-600">{debtStats?.overdueDebts || 0}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("متأخرة السداد")}</p>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardContent className="p-4 text-center">
            <CheckCircle2 className="h-5 w-5 text-primary mx-auto mb-2" />
            <p className="counter-num text-2xl font-bold text-primary">{debtStats?.paidDebts || 0}</p>
            <p className="text-xs text-muted-foreground">{uiCopy("مكتملة السداد")}</p>
          </CardContent>
        </Card>
      </div>

      {/* Debts Detail */}
      <Card className="counter-panel">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-sky-600" />{uiCopy("دفتر الديون")}</CardTitle>
            <Button asChild variant="ghost" size="sm" className="text-xs">
              <Link href="/debts">{uiCopy("عرض الكل")}</Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* IQD amounts */}
          {(debtStats?.totalIQD || 0) > 0 && (
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{uiCopy("دينار عراقي")}</span>
                <span className="font-medium"><bdi dir="ltr" className="milon-v8-number">{debtStats?.paidIQD.toLocaleString("en-US")} / {debtStats?.totalIQD.toLocaleString("en-US")} IQD</bdi></span>
              </div>
              <Progress value={debtCollectionRateIQD} className="h-2" />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span><bdi dir="ltr" className="milon-v8-number">{uiCopy("المتبقي: ")}{debtStats?.remainingIQD.toLocaleString("en-US")} IQD</bdi></span>
                <span>{uiCopy("نسبة التحصيل: ")}{debtCollectionRateIQD.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {/* USD amounts */}
          {(debtStats?.totalUSD || 0) > 0 && (
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{uiCopy("دولار أمريكي")}</span>
                <span className="font-medium"><bdi dir="ltr" className="milon-v8-number">${debtStats?.paidUSD.toLocaleString("en-US")} / ${debtStats?.totalUSD.toLocaleString("en-US")}</bdi></span>
              </div>
              <Progress value={debtCollectionRateUSD} className="h-2" />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span><bdi dir="ltr" className="milon-v8-number">{uiCopy("المتبقي: $")}{debtStats?.remainingUSD.toLocaleString("en-US")}</bdi></span>
                <span>{uiCopy("نسبة التحصيل: ")}{debtCollectionRateUSD.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {(debtStats?.totalIQD || 0) === 0 && (debtStats?.totalUSD || 0) === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">{uiCopy("لا توجد سجلات ديون")}</p>
          )}
        </CardContent>
      </Card>

      {/* Total Outstanding Summary */}
      {((debtStats?.remainingIQD || 0) > 0 || (debtStats?.remainingUSD || 0) > 0) && (
        <Card className="counter-panel border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-6">
            <h4 className="font-semibold text-amber-700 mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />{uiCopy("إجمالي المبالغ المستحقة (غير المسددة)")}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(debtStats?.remainingIQD || 0) > 0 && (
                <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-card rounded-sm border">
                  <span className="text-sm text-muted-foreground">{uiCopy("دينار عراقي")}</span>
                  <span className="font-bold text-amber-700"><bdi dir="ltr" className="milon-v8-number">
                    {(debtStats?.remainingIQD || 0).toLocaleString("en-US")} IQD
                  </bdi></span>
                </div>
              )}
              {(debtStats?.remainingUSD || 0) > 0 && (
                <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-card rounded-sm border">
                  <span className="text-sm text-muted-foreground">{uiCopy("دولار أمريكي")}</span>
                  <span className="font-bold text-amber-700"><bdi dir="ltr" className="milon-v8-number">
                    ${(debtStats?.remainingUSD || 0).toLocaleString("en-US")}
                  </bdi></span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Monthly Maintenance Profit Report with Technician Breakdown */
function MaintenanceMonthlyReport() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const { data: monthlyReport, isLoading, isFetching, isError, refetch } = trpc.externalMaintenance.monthlyProfitReport.useQuery({ month: selectedMonth || undefined });

  return (
    <div className="space-y-4">
      {/* Month Selector */}
      <Card className="counter-panel">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-muted-foreground" />
              <Label htmlFor="profit-maintenance-month" className="text-base">{text("شهر الصيانة", "Maintenance month")}</Label>
            </div>
            <select
              id="profit-maintenance-month"
              aria-describedby="profit-maintenance-scope"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="min-h-12 w-full px-3 py-2 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base sm:w-auto sm:min-w-[160px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]"
            >
              <option value="">{text("الكل", "All months")}</option>
              {monthlyReport?.availableMonths?.map((m: string) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            {selectedMonth && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedMonth("")} className="min-h-11 text-base">
                {text("عرض الكل", "Show all")}
              </Button>
            )}
          </div>
          <p id="profit-maintenance-scope" className="milon-v8-muted mt-3 text-base">{text("هذا الاختيار يخص تفاصيل الصيانة أدناه فقط، وهو مستقل عن الفترة العامة وعن ملف تصدير الصيانة.", "This selection applies only to maintenance details below, independently of the general period and maintenance export file.")}</p>
        </CardContent>
      </Card>

      {isError ? (
        <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل تقرير الصيانة الشهري")} description={uiCopy("لم تُحتسب نتائج قديمة على أنها بيانات الشهر المحدد.")} onRetry={() => { void refetch(); }} />
      ) : isLoading || isFetching ? (
        <div className="space-y-3 py-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-8 bg-muted/50 rounded-sm animate-pulse" />
          ))}
        </div>
      ) : monthlyReport ? (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <Card className="counter-panel">
              <CardContent className="p-4 text-center">
                <Wrench className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="counter-num text-2xl font-bold text-primary">{monthlyReport.totalDevices}</p>
                <p className="text-xs text-muted-foreground">{uiCopy("عدد الأجهزة")}</p>
              </CardContent>
            </Card>
            <Card className="counter-panel">
              <CardContent className="p-4 text-center">
                <DollarSign className="h-5 w-5 text-sky-600 mx-auto mb-2" />
                <p className="counter-num text-xl font-bold text-sky-600">{monthlyReport.totalRevenue.toLocaleString("en-US")}</p>
                <p className="text-xs text-muted-foreground">{uiCopy("الإيرادات (IQD)")}</p>
              </CardContent>
            </Card>
            <Card className="counter-panel">
              <CardContent className="p-4 text-center">
                <Package className="h-5 w-5 text-red-600 mx-auto mb-2" />
                <p className="counter-num text-xl font-bold text-red-600">{monthlyReport.totalPartsCost.toLocaleString("en-US")}</p>
                <p className="text-xs text-muted-foreground">{uiCopy("تكلفة القطع (IQD)")}</p>
              </CardContent>
            </Card>
            <Card className="counter-panel">
              <CardContent className="p-4 text-center">
                <Wrench className="h-5 w-5 text-amber-600 mx-auto mb-2" />
                <p className="counter-num text-xl font-bold text-amber-600">{monthlyReport.totalLaborCost.toLocaleString("en-US")}</p>
                <p className="text-xs text-muted-foreground">{uiCopy("أجرة العمل (IQD)")}</p>
              </CardContent>
            </Card>
            <Card className="counter-panel border-primary/30 bg-primary/5">
              <CardContent className="p-4 text-center">
                <TrendingUp className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="counter-num text-xl font-bold text-primary">{monthlyReport.totalProfit === null ? "—" : monthlyReport.totalProfit.toLocaleString("en-US")}</p>
                <p className="text-xs text-muted-foreground">{monthlyReport.totalProfit === null ? uiCopy`صافي الربح غير محسوب: كلفة ${monthlyReport.missingCostCount} جهاز غير مسجلة` : uiCopy("صافي الربح (IQD)")}</p>
              </CardContent>
            </Card>
            <Card className="counter-panel">
              <CardContent className="p-4 text-center">
                <TrendingUp className="h-5 w-5 text-primary mx-auto mb-2" />
                <p className="counter-num text-2xl font-bold text-primary">{monthlyReport.profitMargin === null ? "—" : `${monthlyReport.profitMargin}%`}</p>
                <p className="text-xs text-muted-foreground">{uiCopy("هامش الربح")}</p>
              </CardContent>
            </Card>
          </div>

          {/* Profit Summary */}
          <Card className="counter-panel">
            <CardHeader>
              <CardTitle className="text-lg">{uiCopy("ملخص الأرباح ")}{selectedMonth ? `- ${selectedMonth}` : uiCopy('- الكل')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-primary/10 rounded-sm">
                <span className="text-muted-foreground">{uiCopy("إيرادات الصيانة")}</span>
                <span className="font-bold text-primary"><bdi dir="ltr" className="milon-v8-number">+{monthlyReport.totalRevenue.toLocaleString("en-US")} IQD</bdi></span>
              </div>
              <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-red-500/10 rounded-sm">
                <span className="text-muted-foreground">{uiCopy("تكلفة قطع الغيار")}</span>
                <span className="font-bold text-red-600"><bdi dir="ltr" className="milon-v8-number">-{monthlyReport.totalPartsCost.toLocaleString("en-US")} IQD</bdi></span>
              </div>
              <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-amber-500/10 rounded-sm">
                <span className="text-muted-foreground">{uiCopy("أجرة العمل")}</span>
                <span className="font-bold text-amber-600"><bdi dir="ltr" className="milon-v8-number">-{monthlyReport.totalLaborCost.toLocaleString("en-US")} IQD</bdi></span>
              </div>
              <div className="border-t pt-4">
                <div className="flex flex-wrap justify-between items-center gap-3 p-3 bg-primary/15 rounded-sm">
                  <span className="font-medium">{uiCopy("صافي ربح الصيانة")}</span>
                  <span className="font-bold text-lg text-green-600"><bdi dir="ltr" className="milon-v8-number">
                    {monthlyReport.totalProfit === null ? uiCopy("غير محسوب (كلفة قطعة غير مسجلة)") : `${monthlyReport.totalProfit.toLocaleString("en-US")} IQD`}
                  </bdi></span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Technician Breakdown */}
          {monthlyReport.byTechnician.length > 0 && (
            <Card className="counter-panel">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" />{uiCopy("تفصيل حسب الفني")}</CardTitle>
              </CardHeader>
              <CardContent>
                <ReportTableRegion label={text("جدول أرباح الصيانة حسب الفني", "Maintenance profit by technician table")}>
                  <table data-slot="table" className="w-full text-base border-collapse min-w-[700px]">
                      <caption className="sr-only">{text("أرباح الصيانة حسب الفني؛ العملة بحسب رؤوس الأعمدة.", "Maintenance profit by technician; currency is indicated in column headers.")}</caption>
                    <thead>
                      <tr className="border-b bg-muted/30">
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">#</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("الفني")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("عدد الأجهزة")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("الإيرادات")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("تكلفة القطع")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("أجرة العمل")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("صافي الربح")}</th>
                        <th scope="col" className="text-start py-3 px-4 font-medium text-muted-foreground whitespace-nowrap">{uiCopy("النسبة")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monthlyReport.byTechnician.map((tech: any, index: number) => (
                        <tr key={tech.name} className="border-b last:border-0 hover:bg-muted/50">
                          <td className="text-start py-3 px-4 font-medium"><bdi dir="ltr" className="milon-v8-number">{index + 1}</bdi></td>
                          <td className="text-start py-3 px-4 font-medium"><bdi dir="auto">{tech.name}</bdi></td>
                          <td className="text-start py-3 px-4"><bdi dir="ltr" className="milon-v8-number">{tech.count}</bdi></td>
                          <td className="text-start py-3 px-4 text-primary"><bdi dir="ltr" className="milon-v8-number">{tech.revenue.toLocaleString("en-US")} IQD</bdi></td>
                          <td className="text-start py-3 px-4 text-red-600"><bdi dir="ltr" className="milon-v8-number">{tech.partsCost.toLocaleString("en-US")} IQD</bdi></td>
                          <td className="text-start py-3 px-4 text-amber-600"><bdi dir="ltr" className="milon-v8-number">{tech.laborCost.toLocaleString("en-US")} IQD</bdi></td>
                          <td className={`text-start py-3 px-4 font-bold ${tech.profit !== null && tech.profit < 0 ? 'text-red-600' : 'text-primary'}`}>
                            <bdi dir="ltr" className="milon-v8-number">{tech.profit === null ? uiCopy("غير محسوب") : `${tech.profit.toLocaleString("en-US")} IQD`}</bdi>
                          </td>
                          <td className="text-start py-3 px-4">
                            <div className="flex items-center gap-2">
                              <Progress value={monthlyReport.totalProfit !== null && tech.profit !== null && monthlyReport.totalProfit > 0 ? (tech.profit / monthlyReport.totalProfit) * 100 : 0} className="h-2 w-16" />
                              <span className="text-xs text-muted-foreground">
                                {monthlyReport.totalProfit !== null && tech.profit !== null && monthlyReport.totalProfit > 0 ? ((tech.profit / monthlyReport.totalProfit) * 100).toFixed(0) + "%" : "—"}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 bg-muted/50 font-bold">
                        <td className="text-start py-3 px-4" colSpan={2}>{uiCopy("المجموع")}</td>
                        <td className="text-start py-3 px-4"><bdi dir="ltr" className="milon-v8-number">{monthlyReport.totalDevices}</bdi></td>
                        <td className="text-start py-3 px-4 text-primary"><bdi dir="ltr" className="milon-v8-number">{monthlyReport.totalRevenue.toLocaleString("en-US")} IQD</bdi></td>
                        <td className="text-start py-3 px-4 text-red-600"><bdi dir="ltr" className="milon-v8-number">{monthlyReport.totalPartsCost.toLocaleString("en-US")} IQD</bdi></td>
                        <td className="text-start py-3 px-4 text-amber-600"><bdi dir="ltr" className="milon-v8-number">{monthlyReport.totalLaborCost.toLocaleString("en-US")} IQD</bdi></td>
                        <td className="text-start py-3 px-4 text-primary"><bdi dir="ltr" className="milon-v8-number">{monthlyReport.totalProfit === null ? uiCopy("غير محسوب") : `${monthlyReport.totalProfit.toLocaleString("en-US")} IQD`}</bdi></td>
                        <td className="text-start py-3 px-4">{monthlyReport.totalProfit === null ? "—" : "100%"}</td>
                      </tr>
                    </tfoot>
                  </table>
                </ReportTableRegion>
              </CardContent>
            </Card>
          )}

          {monthlyReport.byTechnician.length === 0 && (
            <Card className="counter-panel">
              <CardContent className="p-8 text-center">
                <Users className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
                <p className="text-muted-foreground">{uiCopy("لا توجد بيانات صيانة مكتملة ")}{selectedMonth ? uiCopy`في ${selectedMonth}` : ''}</p>
              </CardContent>
            </Card>
          )}
        </>
      ) : <OperationalQueryState kind="error" title={uiCopy("تقرير الصيانة الشهري غير متاح")} onRetry={() => { void refetch(); }} />}
    </div>
  );
}

type MerchandiseCategory = {
  revenue: number; returns: number; netRevenue: number; cost: number; returnedCost: number; netCost: number;
  quantity: number; returnedQuantity: number; lineCount: number;
};
type MerchandiseBreakdown = {
  categories: Record<"phones" | "accessories" | "spareParts" | "other" | "unknown" | "invoiceAdjustments", MerchandiseCategory>;
  totals: { grossRevenue: number; refunds: number; netRevenue: number; cost: number; returnedCost: number; netCost: number; legacyCount: number; invoiceRevenueUSD: number };
  diagnostics: { invoicesWithoutItems: number; missingReturnItems: number; excludedLegacyRows: number; legacyMissingCosts: number };
};
/** Merchandise only: maintenance and operating costs are displayed separately. */
function MerchandiseCategoryTable({ data }: { data: MerchandiseBreakdown }) {
  const { locale } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : locale === "en" ? en : ar;
  const labels = {
    phones: copy("الهواتف", "Phones", "مۆبایلەکان"),
    accessories: copy("الإكسسوارات", "Accessories", "ئەکسسوارات"),
    spareParts: copy("قطع الغيار", "Spare parts", "پارچەی یەدەگ"),
    other: copy("منتجات أخرى", "Other products", "بەرهەمەکانی تر"),
    unknown: copy("غير مصنف", "Unclassified", "پۆلێن نەکراو"),
    invoiceAdjustments: copy("تسويات فواتير غير موزعة", "Unallocated invoice adjustments", "ڕێکخستنی دابەشنەکراوی پسووڵە"),
  };
  const keys = (Object.keys(labels) as Array<keyof typeof labels>).filter(key => {
    const row = data.categories[key];
    return row.lineCount > 0 || row.returnedQuantity > 0 || row.revenue !== 0 || row.returns !== 0 || row.netCost !== 0;
  });
  const money = (value: number) => <bdi dir="ltr" className="milon-v8-number whitespace-nowrap">{value.toLocaleString("en-US")} IQD</bdi>;
  return <Card className="counter-panel" data-item-category-breakdown>
    <CardHeader><CardTitle className="text-base">{copy("تفصيل إيرادات وتكلفة المنتجات", "Merchandise revenue and cost", "وردەکاری داهات و تێچووی بەرهەمەکان")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">{copy("الإيراد بعد خصم الفاتورة؛ الصافي بعد المرتجعات. تكلفة الصنف صافية من تكلفة الوحدات المرتجعة مرة واحدة. الصيانة والمصروفات منفصلة.", "Revenue is after invoice discounts; net values include returns once. Maintenance and operating expenses are separate.", "داهات دوای داشکاندنی پسووڵەیە؛ بەها پاکەکان گەڕاندنەوە تەنها جارێک لەخۆدەگرن. چاککردنەوە و خەرجییەکان جیاوازن.")}</p>
      <ReportTableRegion label={copy("تفصيل المنتجات المحاسبي", "Accounting merchandise breakdown", "وردەکاری ژمێریاری بەرهەمەکان")}>
        <table className="w-full text-sm">
          <thead><tr>{[
            copy("الصنف", "Category", "پۆل"), copy("الكمية المباعة", "Sold units", "دانەی فرۆشراو"), copy("الإيراد", "Revenue", "داهات"),
            copy("المرتجعات", "Refunds", "گەڕاندنەوە"), copy("صافي الإيراد", "Net revenue", "داهاتی پاک"),
            copy("التكلفة", "Gross cost", "تێچوو"), copy("تكلفة المرتجع", "Returned cost", "تێچووی گەڕاوە"), copy("صافي التكلفة", "Net cost", "تێچووی پاک"),
          ].map(label => <th key={label} scope="col" className="p-2 text-start whitespace-nowrap">{label}</th>)}</tr></thead>
          <tbody>{keys.map(key => { const row = data.categories[key]; return <tr key={key} data-item-category={key} className="border-t border-border">
            <th scope="row" className="p-2 text-start font-medium">{labels[key]}</th><td className="p-2"><bdi dir="ltr">{row.quantity.toLocaleString("en-US")}</bdi></td>
            {[row.revenue, row.returns, row.netRevenue, row.cost, row.returnedCost, row.netCost].map((value, index) => <td key={index} className="p-2">{money(value)}</td>)}
          </tr>; })}</tbody>
          <tfoot><tr className="border-t border-border bg-muted/30 font-bold"><th scope="row" className="p-2 text-start">{copy("إجمالي المنتجات", "Merchandise total", "کۆی بەرهەمەکان")}</th><td />
            {[data.totals.grossRevenue, data.totals.refunds, data.totals.netRevenue, data.totals.cost, data.totals.returnedCost, data.totals.netCost].map((value, index) => <td key={index} className="p-2">{money(value)}</td>)}
          </tr></tfoot>
        </table>
      </ReportTableRegion>
      {keys.length === 0 && <p className="text-sm text-muted-foreground">{copy("لا توجد حركة منتجات للفترة", "No merchandise movements in this period", "لەو ماوەیەدا جووڵەی بەرهەم نییە")}</p>}
      {(data.diagnostics.invoicesWithoutItems > 0 || data.diagnostics.missingReturnItems > 0) && <p role="note" className="text-sm text-muted-foreground">{copy("السجلات التي لا تملك تفاصيل أصناف موثقة تظهر كتسوية أو غير مصنف؛ لم تُفترض تكلفة شراء لها.", "Records without documented lines appear as adjustments or unclassified; no purchase cost is guessed.", "تۆمارە بێ وردەکارییەکان وەک ڕێکخستن یان پۆلێن نەکراو پیشان دەدرێن؛ تێچووی کڕین پێشبینی نەکراوە.")}</p>}
      {data.totals.legacyCount > 0 && <p role="note" className="text-sm text-muted-foreground">{copy("تشمل إكسسوارات قديمة مستقلة؛ تكلفتها من سعر الشراء المخزن في المخزون القديم، وليست لقطة تكلفة تاريخية.", "Includes standalone legacy accessories; their cost uses the stored legacy inventory purchase price, not an immutable historical snapshot.", "ئەکسسواراتی کۆنی سەربەخۆ لەخۆدەگرێت؛ تێچوو بە نرخی کڕینی تۆمارکراوی کۆگا کۆنەکەیە، نەک بەهای مێژوویی جێگیر.")}</p>}
      {data.diagnostics.legacyMissingCosts > 0 && <p role="note" className="text-sm text-muted-foreground">{copy("بعض سجلات الإكسسوارات القديمة لا تملك تكلفة شراء موثقة؛ الإجمالي لا يفترض تكلفة بديلة.", "Some legacy accessories have no documented purchase cost; no replacement cost is inferred.", "هەندێک ئەکسسواراتی کۆن تێچووی کڕینی تۆمارکراویان نییە؛ تێچووی جێگرەوە پێشبینی نەکراوە.")}</p>}
      {data.totals.invoiceRevenueUSD !== 0 && <p className="text-sm text-muted-foreground">{copy("إجمالي الفواتير بالدولار (منفصل؛ بلا تحويل): ", "Stored invoice USD total (separate; no conversion): ", "کۆی پسووڵە بە دۆلار (جیاواز؛ بێ گۆڕینی دراو): ")}<bdi dir="ltr">{data.totals.invoiceRevenueUSD.toLocaleString("en-US")} USD</bdi></p>}
    </CardContent>
  </Card>;
}

// ===== P&L SECTION =====
export function ProfitAndLossSection({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const uiCopy = useDisplayCopy();
  const { data, error, isLoading, isFetching, isError, refetch } = trpc.accounting.profitAndLoss.useQuery(
    dateFrom && dateTo ? { dateFrom, dateTo } : undefined
  );
  const catLabels: Record<string, string> = { rent: "إيجار", electricity: "كهرباء", internet: "إنترنت", salaries: "رواتب", supplies: "مستلزمات", marketing: "تسويق", maintenance_shop: "صيانة المحل", transport: "نقل", taxes: "ضرائب", other: "أخرى" };

  if (isError) return <AccountingReportFailure path="accounting.profitAndLoss" startDate={dateFrom} endDate={dateTo} error={error} retrying={isFetching} onRetry={() => { void refetch(); }} />;
  if (isLoading || isFetching) return <OperationalQueryState kind="loading" title={uiCopy("جارٍ التحقق من تقرير الأرباح والخسائر")} />;
  if (!data) return <AccountingReportFailure path="accounting.profitAndLoss" startDate={dateFrom} endDate={dateTo} onRetry={() => { void refetch(); }} />;

  return (
    <div className="space-y-4">
      <AccountingReportDiagnostics report={data} />
      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("الإيرادات")}</p><p className="counter-num text-xl font-bold text-primary">{data.revenue.total.toLocaleString("en-US")}</p></CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("تكلفة المبيعات")}</p><p className="counter-num text-xl font-bold text-red-600">{data.cost.total.toLocaleString("en-US")}</p></CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("الربح الإجمالي")}</p><p className="counter-num text-xl font-bold">{data.grossProfit == null ? uiCopy("غير محسوب") : data.grossProfit.toLocaleString("en-US")}</p></CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("المصروفات والتكاليف التشغيلية")}</p><p className="counter-num text-xl font-bold text-orange-600">{(data.expenses.total + (data.operatingCosts?.total || 0)).toLocaleString("en-US")}</p></CardContent></Card>
        <Card className={`counter-panel ${data.netProfit == null || data.netProfit >= 0 ? "border-primary/20 bg-primary/5" : "border-red-200 bg-red-50"}`}><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("صافي الربح")}</p><p className={`counter-num text-xl font-bold ${data.netProfit == null || data.netProfit >= 0 ? "text-primary" : "text-red-700"}`}>{data.netProfit == null ? uiCopy("غير محسوب") : `${data.netProfit.toLocaleString("en-US")} IQD`}</p></CardContent></Card>
      </div>

      <MerchandiseCategoryTable data={data.itemBreakdown} />
      <Card className="counter-panel">
        <CardHeader><CardTitle className="text-base">{uiCopy("الصيانة والإجماليات")}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {[
            [uiCopy("إيراد الصيانة الخارجية"), data.revenue.maintenance],
            [uiCopy("تكلفة الصيانة"), data.cost.maintenance],
            [uiCopy("إجمالي الإيرادات"), data.revenue.total],
            [uiCopy("إجمالي التكاليف"), data.cost.total],
          ].map(([label, amount]) => <div key={String(label)} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-muted/30 rounded"><span>{label}</span><span className="font-semibold"><bdi dir="ltr" className="milon-v8-number">{Number(amount).toLocaleString("en-US")} IQD</bdi></span></div>)}
        </CardContent>
      </Card>

      {/* Expenses Breakdown */}
      <Card className="counter-panel">
        <CardHeader><CardTitle className="text-base">{uiCopy("تفصيل المصروفات")}</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2">
            {data.expenses.byCategory.map((e) => (
              <div key={e.category} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-muted/30 rounded">
                <span>{catLabels[e.category] || e.category}</span>
                <span className="font-semibold"><bdi dir="ltr" className="milon-v8-number">{e.total.toLocaleString("en-US")} IQD</bdi></span>
              </div>
            ))}
            {(data.operatingCosts?.payroll || 0) > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-amber-50 rounded"><span>{uiCopy("الرواتب المصروفة من الموارد البشرية (")}{data.operatingCosts.payrollCount})</span><span className="font-semibold"><bdi dir="ltr" className="milon-v8-number">{data.operatingCosts.payroll.toLocaleString("en-US")} IQD</bdi></span></div>
            )}
            {(data.operatingCosts?.payrollUSD || 0) > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-amber-50 rounded"><span>{uiCopy("رواتب مصروفة بالدولار (لا تُخصم من الدينار)")}</span><span className="font-semibold" dir="ltr"><bdi dir="ltr" className="milon-v8-number">${data.operatingCosts.payrollUSD.toLocaleString("en-US", { maximumFractionDigits: 2 })}</bdi></span></div>
            )}
            {(data.operatingCosts?.warrantyRefunds || 0) > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-amber-50 rounded"><span>{uiCopy("استردادات الضمان")}</span><span className="font-semibold"><bdi dir="ltr" className="milon-v8-number">{data.operatingCosts.warrantyRefunds.toLocaleString("en-US")} IQD</bdi></span></div>
            )}
            {(data.operatingCosts?.warrantyReplacements || 0) > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-amber-50 rounded"><span>{uiCopy("كلفة أجهزة استبدال الضمان")}</span><span className="font-semibold"><bdi dir="ltr" className="milon-v8-number">{data.operatingCosts.warrantyReplacements.toLocaleString("en-US")} IQD</bdi></span></div>
            )}
            {data.expenses.byCategory.length === 0 && !(data.operatingCosts?.total > 0) && <p className="text-center text-muted-foreground py-4">{uiCopy("لا توجد مصروفات")}</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ===== CASH FLOW SECTION =====
export function CashFlowSection({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const uiCopy = useDisplayCopy();
  const { data, isLoading, isFetching, isError, refetch } = trpc.accounting.cashFlow.useQuery(
    dateFrom && dateTo ? { dateFrom, dateTo } : undefined
  );
  const typeLabels: Record<string, string> = { sale: "مبيعات", sale_down_payment: "دفعة مقدمة لفاتورة جزئية", accessories_sale: "مبيعات إكسسوارات", maintenance: "صيانة خارجية", expense: "مصروفات", supplier_payment: "دفعات موردين", debt_collection: "تحصيل ديون", debt_repayment: "سداد ديون علينا", installment_collection: "تحصيل أقساط", delivery_settlement: "تسويات توصيل", return_refund: "مرتجعات", deposit: "إيداع", withdrawal: "سحب", cash_register_open: "فتح قاصة", cash_register_close: "إغلاق قاصة" };

  if (isError) return <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل التدفق النقدي")} description={uiCopy("لم تُعرض مبالغ مخزنة مؤقتاً عند تعذر قراءة التقرير.")} onRetry={() => { void refetch(); }} />;
  if (isLoading || isFetching) return <OperationalQueryState kind="loading" title={uiCopy("جارٍ التحقق من التدفق النقدي")} />;
  if (!data) return <OperationalQueryState kind="error" title={uiCopy("التدفق النقدي غير متاح")} onRetry={() => { void refetch(); }} />;

  const formatUSD = (value: number | undefined) => (value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("إجمالي الداخل")}</p><p className="counter-num text-xl font-bold text-primary">{data.totalIn.toLocaleString("en-US")} IQD</p><p className="counter-num text-sm font-semibold text-primary" dir="ltr">{formatUSD(data.totalInUSD)} USD</p></CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("إجمالي الخارج")}</p><p className="counter-num text-xl font-bold text-red-600">{data.totalOut.toLocaleString("en-US")} IQD</p><p className="counter-num text-sm font-semibold text-red-600" dir="ltr">{formatUSD(data.totalOutUSD)} USD</p></CardContent></Card>
        <Card className={`counter-panel ${data.netFlow >= 0 ? "border-primary/20 bg-primary/5" : "border-red-200 bg-red-50"}`}><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("صافي التدفق")}</p><p className={`counter-num text-xl font-bold ${data.netFlow >= 0 ? "text-primary" : "text-red-700"}`}>{data.netFlow.toLocaleString("en-US")} IQD</p><p className={`counter-num text-sm font-semibold ${(data.netFlowUSD ?? 0) >= 0 ? "text-primary" : "text-red-700"}`} dir="ltr">{formatUSD(data.netFlowUSD)} USD</p></CardContent></Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="counter-panel">
          <CardHeader><CardTitle className="text-base text-primary">{uiCopy("التدفقات الداخلة")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.inflows.map((i) => (
                <div key={i.type} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-primary/5 rounded">
                  <span>{uiCopy(typeLabels[i.type] || i.type)} ({i.count})</span>
                  <span className="font-semibold text-primary text-end"><bdi dir="ltr" className="milon-v8-number block">{i.total.toLocaleString("en-US")} IQD</bdi><bdi dir="ltr" className="milon-v8-number block">{formatUSD(i.totalUSD)} USD</bdi></span>
                </div>
              ))}
              {data.inflows.length === 0 && <p className="text-center text-muted-foreground py-4">{uiCopy("لا توجد تدفقات داخلة")}</p>}
            </div>
          </CardContent>
        </Card>
        <Card className="counter-panel">
          <CardHeader><CardTitle className="text-base text-red-700">{uiCopy("التدفقات الخارجة")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.outflows.map((o) => (
                <div key={o.type} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-red-50 rounded">
                  <span>{uiCopy(typeLabels[o.type] || o.type)} ({o.count})</span>
                  <span className="font-semibold text-red-700 text-end"><bdi dir="ltr" className="milon-v8-number block">{o.total.toLocaleString("en-US")} IQD</bdi><bdi dir="ltr" className="milon-v8-number block">{formatUSD(o.totalUSD)} USD</bdi></span>
                </div>
              ))}
              {data.outflows.length === 0 && <p className="text-center text-muted-foreground py-4">{uiCopy("لا توجد تدفقات خارجة")}</p>}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ===== RECEIVABLES SECTION =====
export function ReceivablesSection() {
  const uiCopy = useDisplayCopy();
  const { data, isLoading, isFetching, isError, refetch } = trpc.accounting.receivables.useQuery();

  if (isError) return <OperationalQueryState kind="error" title={uiCopy("تعذر تحميل الذمم المدينة")} description={uiCopy("عدم ظهور الديون أو الأقساط الآن لا يعني انعدامها.")} onRetry={() => { void refetch(); }} />;
  if (isLoading || isFetching) return <OperationalQueryState kind="loading" title={uiCopy("جارٍ التحقق من الذمم المدينة")} />;
  if (!data) return <OperationalQueryState kind="error" title={uiCopy("الذمم المدينة غير متاحة")} onRetry={() => { void refetch(); }} />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("ديون العملاء")}</p><p className="counter-num text-xl font-bold text-red-600">{data.debts.total.toLocaleString("en-US")} IQD</p>{(data.debts.totalUSD || 0) > 0 && <p className="text-sm font-semibold text-emerald-700 mt-0.5" dir="ltr">+ ${(data.debts.totalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</p>}</CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("أقساط متبقية")}</p><p className="counter-num text-xl font-bold text-orange-600">{data.installments.total.toLocaleString("en-US")} IQD</p>{(data.installments.totalUSD || 0) > 0 && <p className="text-sm font-semibold text-emerald-700 mt-0.5" dir="ltr">+ ${(data.installments.totalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</p>}</CardContent></Card>
        <Card className="counter-panel"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("رصيد التوصيل")}</p><p className="counter-num text-xl font-bold text-blue-600">{data.delivery.total.toLocaleString("en-US")} IQD</p></CardContent></Card>
        <Card className="counter-panel border-amber-200 bg-amber-50"><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">{uiCopy("إجمالي المستحقات")}</p><p className="counter-num text-xl font-bold text-amber-700">{data.grandTotal.toLocaleString("en-US")} IQD</p>{(data.grandTotalUSD || 0) > 0 && <p className="text-sm font-semibold text-emerald-700 mt-0.5" dir="ltr">+ ${(data.grandTotalUSD || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}</p>}</CardContent></Card>
      </div>

      {/* Debts */}
      {data.debts.items.length > 0 && (
        <Card className="counter-panel">
          <CardHeader><CardTitle className="text-base">{uiCopy("ديون العملاء")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.debts.items.map((d) => (
                <div key={d.id} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-muted/30 rounded">
                  <div><bdi dir="auto" className="font-medium break-words">{d.customer}</bdi> <span className="text-xs text-muted-foreground">({d.currency})</span></div>
                  <div className="text-end"><p className="font-semibold text-red-600" dir="ltr">{(d.currency || "IQD").toUpperCase() === "USD" ? `$${d.remaining.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `${d.remaining.toLocaleString("en-US")} IQD`}</p>{d.dueDate && <p className="text-xs text-muted-foreground">{uiCopy("استحقاق: ")}{d.dueDate}</p>}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Installments */}
      {data.installments.items.length > 0 && (
        <Card className="counter-panel">
          <CardHeader><CardTitle className="text-base">{uiCopy("أقساط نشطة")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.installments.items.map((i) => (
                <div key={i.id} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-muted/30 rounded">
                  <div><bdi dir="auto" className="font-medium break-words">{i.customer}</bdi> <span className="text-xs text-muted-foreground">({i.paidMonths}/{i.totalMonths}{uiCopy(" شهر)")}</span></div>
                  <div className="text-end"><p className="font-semibold text-orange-600" dir="ltr">{(i.currency || "IQD").toUpperCase() === "USD" ? `$${i.remaining.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `${i.remaining.toLocaleString("en-US")} IQD`}</p>{i.nextPayment && <p className="text-xs text-muted-foreground">{uiCopy("القادم: ")}{i.nextPayment}</p>}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Delivery */}
      {data.delivery.items.length > 0 && (
        <Card className="counter-panel">
          <CardHeader><CardTitle className="text-base">{uiCopy("أرصدة شركات التوصيل")}</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.delivery.items.map((d) => (
                <div key={d.id} className="flex flex-col gap-2 sm:flex-row sm:justify-between p-2 bg-muted/30 rounded">
                  <bdi dir="auto" className="font-medium break-words">{d.name}</bdi>
                  <span className="font-semibold text-blue-600"><bdi dir="ltr" className="milon-v8-number">{d.pending.toLocaleString("en-US")} IQD</bdi></span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {data.grandTotal === 0 && !(data.grandTotalUSD > 0) && (
        <Card className="counter-panel"><CardContent className="p-8 text-center text-muted-foreground">{uiCopy("لا توجد ذمم مدينة حالياً")}</CardContent></Card>
      )}
    </div>
  );
}

/** Expenses by category for the Accounting display range. */
function ExpensesAnalysis({ startDate, endDate }: { startDate: string; endDate: string }) {
  const { text } = useWorkspaceLanguage();
  const query = trpc.accounting.expenses.summary.useQuery({ startDate, endDate });
  if (query.isError) return <OperationalQueryState kind="error" title={text("تعذر تحميل ملخص المصاريف", "Could not load the expenses summary")} onRetry={() => { void query.refetch(); }} />;
  if (query.isLoading || query.isFetching || !query.data) return <OperationalQueryState kind="loading" title={text("جارٍ تحميل المصاريف", "Loading expenses")} />;
  const data = query.data.map((e: any) => ({
    name: EXPENSE_CATEGORY_LABELS[e.category] || e.category,
    value: Number(e.totalDinar) || 0,
    count: Number(e.count) || 0,
  })).filter((e: any) => e.value > 0);
  return <ExpensesSummarySection data={data} />;
}

function InstallmentsAnalysis() {
  const { text } = useWorkspaceLanguage();
  const query = trpc.installments.stats.useQuery();
  if (query.isError) return <OperationalQueryState kind="error" title={text("تعذر تحميل ملخص الأقساط", "Could not load the installments summary")} onRetry={() => { void query.refetch(); }} />;
  return <InstallmentsSummarySection stats={query.isFetching ? undefined : query.data} />;
}

function DailyAnalysis() {
  const uiCopy = useDisplayCopy();
  const [date, setDate] = useState(() => businessDate());
  const daily = trpc.accounting.reports.daily.useQuery({ date });
  return (
    <DailyMoneyReportPanel date={date} onDateChange={setDate} childrenNav={[{ id: "dm-profit", label: uiCopy("الربح اليومي") }]}>
      <DailyProfitSummary
        date={date}
        report={daily.data as DailyProfitData | undefined}
        isLoading={daily.isLoading || daily.isFetching}
        isError={Boolean(daily.error)}
        onRetry={() => { void daily.refetch(); }}
      />
      {daily.data?.itemBreakdown && !daily.isLoading && !daily.isFetching && !daily.error && <MerchandiseCategoryTable data={daily.data.itemBreakdown} />}
    </DailyMoneyReportPanel>
  );
}

export function FinancialAnalysis({
  view,
  onViewChange,
  canView,
  startDate,
  endDate,
}: {
  view: FinancialAnalysisView | null;
  onViewChange: (view: FinancialAnalysisView) => void;
  canView: (page: string) => boolean;
  startDate: string;
  endDate: string;
}) {
  const { text } = useWorkspaceLanguage();
  const allowed = allowedFinancialAnalysisViews(canView);
  const active = allowed.find((entry) => entry.id === view) ?? allowed[0];
  if (!active) {
    return <OperationalQueryState kind="error" title={text("لا يوجد تحليل مالي متاح لحسابك", "No financial analysis is available for your account")} compact />;
  }
  return (
    <section className="financial-analysis space-y-4" data-financial-analysis={active.id} aria-label={text("التحليل المالي", "Financial analysis")}>
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={text("أقسام التحليل المالي", "Financial analysis sections")}>
        {allowed.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={active.id === entry.id}
            data-analysis-view={entry.id}
            onClick={() => onViewChange(entry.id)}
            className={`flex min-h-11 min-w-max items-center gap-2 border px-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)] ${
              active.id === entry.id
                ? "border-[var(--milon-ink)] bg-[var(--milon-surface)] text-[var(--milon-ink)]"
                : "border-[var(--counter-line)] bg-transparent text-[var(--counter-muted)] hover:bg-[var(--counter-hover)] hover:text-[var(--milon-ink)]"
            }`}
          >
            <entry.icon className="h-4 w-4" aria-hidden="true" />
            {text(entry.ar, entry.en)}
          </button>
        ))}
      </div>
      {active.id === "pnl" || active.id === "cashflow" || active.id === "expenses" ? (
        <p className="milon-v8-muted text-sm">
          {text("الفترة: ", "Period: ")}<bdi dir="ltr">{startDate} — {endDate}</bdi>
        </p>
      ) : null}
      {active.id === "pnl" && <ProfitAndLossSection dateFrom={startDate} dateTo={endDate} />}
      {active.id === "cashflow" && <CashFlowSection dateFrom={startDate} dateTo={endDate} />}
      {active.id === "expenses" && <ExpensesAnalysis startDate={startDate} endDate={endDate} />}
      {active.id === "daily" && <DailyAnalysis />}
      {active.id === "receivables" && <ReceivablesSection />}
      {active.id === "debts" && <DebtInstallmentSummary />}
      {active.id === "installments" && <InstallmentsAnalysis />}
      {active.id === "maintenance" && <MaintenanceMonthlyReport />}
    </section>
  );
}
