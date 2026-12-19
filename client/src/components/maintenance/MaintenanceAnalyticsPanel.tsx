import { useDisplayLocale } from "@/lib/displayCopy";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Banknote,
  CalendarRange,
  CheckCircle2,
  Clock3,
  Gauge,
  RefreshCcw,
  RotateCcw,
  TrendingUp,
  UsersRound,
  Wrench,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { businessDate } from "@shared/businessDate";

type PeriodMode = "7d" | "30d" | "90d" | "custom";
type LocalText = (arabic: string, english: string) => string;
const stageLabels: Record<string, [string, string]> = {
  received: ["بانتظار التشخيص", "Awaiting diagnosis"],
  awaiting_approval: ["بانتظار الموافقة", "Awaiting approval"],
  waiting_for_parts: ["بانتظار القطعة", "Awaiting parts"],
  in_progress: ["قيد الإصلاح", "Repair in progress"],
  qa_pending: ["بانتظار QA", "Awaiting QA"],
  completed: ["بانتظار الاستلام", "Awaiting pickup"],
  diagnosis: ["التشخيص", "Diagnosis"],
  approval: ["موافقة الزبون", "Customer approval"],
  parts: ["توفير القطع", "Parts supply"],
  repair: ["الإصلاح", "Repair"],
  qa: ["فحص QA", "QA inspection"],
  pickup: ["استلام الزبون", "Customer pickup"],
};

function shiftDate(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function formatMoney(value: number, text: LocalText): string {
  const normalized = Object.is(value, -0) ? 0 : Math.round(value);
  return `${normalized.toLocaleString("en-US")} ${text("د.ع", "IQD")}`;
}
function formatHours(value: number | null, text: LocalText): string {
  if (value === null) return text("لا توجد عينة", "No sample");
  if (value < 24)
    return `${value.toLocaleString("ar-IQ-u-nu-latn", { maximumFractionDigits: 1 })} ${text("ساعة", "hours")}`;
  return `${(value / 24).toLocaleString("ar-IQ-u-nu-latn", { maximumFractionDigits: 1 })} ${text("يوم", "days")}`;
}
function formatRate(value: number | null, text: LocalText): string {
  return value === null
    ? text("لا توجد عينة", "No sample")
    : `${value.toLocaleString("ar-IQ-u-nu-latn", { maximumFractionDigits: 1 })}%`;
}

export function MaintenanceAnalyticsPanel() {
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const [today] = useState(() => businessDate());
  const [mode, setMode] = useState<PeriodMode>("30d");
  const [customStart, setCustomStart] = useState(() =>
    shiftDate(businessDate(), -29)
  );
  const [customEnd, setCustomEnd] = useState(() => businessDate());
  const range = useMemo(() => {
    if (mode === "custom")
      return { startDate: customStart, endDate: customEnd };
    const days = mode === "7d" ? 7 : mode === "90d" ? 90 : 30;
    return { startDate: shiftDate(today, -(days - 1)), endDate: today };
  }, [customEnd, customStart, mode, today]);
  const rangeError =
    !range.startDate || !range.endDate
      ? text("حدد تاريخ البداية والنهاية", "Choose a start and end date")
      : range.startDate > range.endDate
        ? text(
            "تاريخ النهاية يجب أن يساوي البداية أو يأتي بعدها",
            "The end date must be on or after the start date"
          )
        : null;
  const query = trpc.maintenanceAnalytics.dashboard.useQuery(range, {
    enabled: !rangeError,
    staleTime: 60_000,
  });
  const data = query.data;
  const stageLabel = (stage: string) =>
    stageLabels[stage] ? text(...stageLabels[stage]) : stage;
  const money = (value: number) => formatMoney(value, text);
  const hours = (value: number | null) => formatHours(value, text);
  const rate = (value: number | null) => formatRate(value, text);
  const hasPeriodActivity = Boolean(
    data &&
    (data.counts.received ||
      data.counts.completed ||
      data.counts.delivered ||
      data.service.decidedEstimates ||
      data.service.qaInspectedRepairs)
  );
  const rateCards = data
    ? [
        {
          label: text("الإنجاز في الموعد", "On-time completion"),
          value: rate(data.service.onTimeRate),
          detail: `${data.service.onTimeCompleted}/${data.service.completedWithTarget} ${text("بطلب له موعد", "repairs with a target date")}`,
          icon: CheckCircle2,
        },
        {
          label: text("قبول العروض", "Estimate acceptance"),
          value: rate(data.service.estimateAcceptanceRate),
          detail: `${data.service.acceptedEstimates}/${data.service.decidedEstimates} ${text("قرار", "decisions")}`,
          icon: TrendingUp,
        },
        {
          label: text("إعادة العمل بعد QA", "QA rework"),
          value: rate(data.service.qaReworkRate),
          detail: `${data.service.qaReworkRepairs}/${data.service.qaInspectedRepairs} ${text("جهاز", "devices")}`,
          icon: RotateCcw,
        },
        {
          label: text("العودة ضمن الضمان", "Warranty returns"),
          value: rate(data.service.warrantyComebackRate),
          detail: `${data.service.warrantyComebacks}/${data.service.deliveredRepairs} ${text("تسليم", "deliveries")}`,
          icon: Wrench,
        },
      ]
    : [];

  return (
    <div
      className="min-w-0 space-y-5"
      dir={isRtl ? "rtl" : "ltr"}
      lang={displayLocale ?? language}
    >
      <section className="counter-panel milon-v8-panel p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--milon-muted)]">
              <Gauge className="h-4 w-4" aria-hidden="true" />
              {text("تحليلات تشغيلية", "Operational analytics")}
            </div>
            <h2 className="milon-v8-section-title mt-2 text-2xl font-black">
              {text("لوحة قرار الصيانة", "Maintenance decision dashboard")}
            </h2>
            <p className="mt-1 text-sm leading-6 text-[var(--milon-muted)]">
              {text(
                "الأداء للفترة المحددة، مع لقطة حية للطابور الحالي والذمم القائمة.",
                "Performance for the selected period, with a current snapshot of the queue and outstanding receivables."
              )}
            </p>
          </div>
          <div
            className="milon-v8-toolbar flex flex-wrap gap-2"
            role="group"
            aria-label={text("فترة التقرير", "Report period")}
          >
            {(["7d", "30d", "90d", "custom"] as PeriodMode[]).map(item => (
              <Button
                key={item}
                size="sm"
                aria-pressed={mode === item}
                variant={mode === item ? "default" : "outline"}
                className={`min-h-11 ${mode === item ? "counter-action-primary" : "counter-action-secondary"}`}
                onClick={() => setMode(item)}
              >
                {item === "7d"
                  ? text("7 أيام", "7 days")
                  : item === "30d"
                    ? text("30 يوماً", "30 days")
                    : item === "90d"
                      ? text("90 يوماً", "90 days")
                      : text("نطاق مخصص", "Custom range")}
              </Button>
            ))}
          </div>
        </div>
        {mode === "custom" && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label
              htmlFor="maintenance-analytics-start"
              className="min-w-0 space-y-1 text-sm font-bold"
            >
              <span>{text("من", "From")}</span>
              <Input
                id="maintenance-analytics-start"
                type="date"
                name="maintenanceAnalyticsStart"
                dir="ltr"
                value={customStart}
                max={customEnd || today}
                aria-invalid={!!rangeError}
                aria-describedby={
                  rangeError ? "maintenance-analytics-range-error" : undefined
                }
                onChange={event => setCustomStart(event.target.value)}
              />
            </label>
            <label
              htmlFor="maintenance-analytics-end"
              className="min-w-0 space-y-1 text-sm font-bold"
            >
              <span>{text("إلى", "To")}</span>
              <Input
                id="maintenance-analytics-end"
                type="date"
                name="maintenanceAnalyticsEnd"
                dir="ltr"
                value={customEnd}
                min={customStart}
                max={today}
                aria-invalid={!!rangeError}
                aria-describedby={
                  rangeError ? "maintenance-analytics-range-error" : undefined
                }
                onChange={event => setCustomEnd(event.target.value)}
              />
            </label>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-[var(--milon-muted)]">
          <CalendarRange className="h-4 w-4" aria-hidden="true" />
          <bdi dir="ltr">
            {range.startDate} — {range.endDate}
          </bdi>
          {data?.asOf && (
            <span>
              · {text("آخر احتساب", "Last calculation")}{" "}
              <bdi>
                {new Date(data.asOf).toLocaleString(
                  language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                )}
              </bdi>
            </span>
          )}
        </div>
        {rangeError && (
          <p
            id="maintenance-analytics-range-error"
            role="alert"
            className="mt-2 text-sm font-bold text-[var(--milon-danger)]"
          >
            {rangeError}
          </p>
        )}
      </section>

      <div className="space-y-5" aria-busy={query.isFetching && !rangeError}>
        {rangeError ? null : query.isLoading ? (
          <div className="milon-v8-state space-y-4" role="status">
            <p>
              {text("جارٍ تحميل نتائج التقرير…", "Loading report results…")}
            </p>
            <div
              aria-hidden="true"
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              {Array.from({ length: 8 }).map((_, index) => (
                <Skeleton key={index} className="h-28 rounded-xl" />
              ))}
            </div>
            <Skeleton aria-hidden="true" className="h-80 rounded-xl" />
          </div>
        ) : query.error ? (
          <Card className="milon-v8-state milon-v8-status--danger">
            <CardContent className="flex flex-col items-start gap-3 p-6">
              <AlertCircle className="h-7 w-7" aria-hidden="true" />
              <div role="alert">
                <p className="font-bold">
                  {text(
                    "تعذر تحميل تحليلات الصيانة",
                    "Could not load maintenance analytics"
                  )}
                </p>
                <p className="mt-1 break-words text-sm" dir="auto">
                  {query.error.message}
                </p>
              </div>
              <Button
                variant="outline"
                className="counter-action-secondary"
                onClick={() => query.refetch()}
              >
                <RefreshCcw className="me-2 h-4 w-4" aria-hidden="true" />
                {text("إعادة المحاولة", "Try again")}
              </Button>
            </CardContent>
          </Card>
        ) : data ? (
          <>
            {query.isFetching && (
              <p className="milon-v8-state text-sm" role="status">
                {text(
                  "جارٍ تحديث النتائج؛ الأرقام المعروضة من آخر قراءة ناجحة.",
                  "Updating results; displayed figures are from the last successful reading."
                )}
              </p>
            )}
            <section className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Card className="counter-panel milon-v8-panel">
                <CardContent className="min-w-0 p-4">
                  <Activity
                    className="h-5 w-5 text-[var(--milon-muted)]"
                    aria-hidden="true"
                  />
                  <p className="milon-v8-number mt-4 text-3xl font-black">
                    <bdi>{data.counts.active}</bdi>
                  </p>
                  <p className="mt-1 text-sm text-[var(--milon-muted)]">
                    {text("طلب في الطابور الآن", "Repairs in the queue now")}
                  </p>
                </CardContent>
              </Card>
              {rateCards.map(card => (
                <Card key={card.label} className="counter-panel milon-v8-panel">
                  <CardContent className="min-w-0 p-4">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--milon-header)] text-[var(--milon-muted)]">
                      <card.icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <p className="milon-v8-number mt-4 break-words text-xl font-black">
                      <bdi>{card.value}</bdi>
                    </p>
                    <p className="mt-1 text-sm font-bold">{card.label}</p>
                    <p className="mt-1 text-sm text-[var(--milon-muted)]">
                      {card.detail}
                    </p>
                  </CardContent>
                </Card>
              ))}
              <Card className="counter-panel milon-v8-panel">
                <CardContent className="min-w-0 p-4">
                  <Banknote
                    className="h-5 w-5 text-[var(--milon-muted)]"
                    aria-hidden="true"
                  />
                  <p className="milon-v8-number mt-4 break-words text-xl font-black">
                    <bdi>{data.profitability.operatingProfit === null ? "—" : money(data.profitability.operatingProfit)}</bdi>
                  </p>
                  <p className="mt-1 text-sm font-bold">
                    {text(
                      "ربح تشغيلي للفترة",
                      "Operating profit for the period"
                    )}
                  </p>
                  <p className="mt-1 text-sm text-[var(--milon-muted)]">
                    {text(
                      "بعد القطع والعمل وحلول الضمان البديلة",
                      "After parts, labor and alternative warranty remedies"
                    )}
                  </p>
                </CardContent>
              </Card>
              <Card className="counter-panel milon-v8-panel">
                <CardContent className="min-w-0 p-4">
                  <Clock3
                    className="h-5 w-5 text-[var(--milon-muted)]"
                    aria-hidden="true"
                  />
                  <p className="milon-v8-number mt-4 break-words text-xl font-black">
                    <bdi>
                      {money(data.profitability.currentOutstandingCollections)}
                    </bdi>
                  </p>
                  <p className="mt-1 text-sm font-bold">
                    {text(
                      "تحصيل معلّق حالياً",
                      "Currently outstanding collections"
                    )}
                  </p>
                  <p className="mt-1 text-sm text-[var(--milon-muted)]">
                    {text(
                      "جاهز غير مسلّم + ذمم صيانة مرتبطة",
                      "Ready but not delivered + linked maintenance receivables"
                    )}
                  </p>
                </CardContent>
              </Card>
            </section>
            {!hasPeriodActivity && data.counts.active === 0 ? (
              <Card className="milon-v8-state border-dashed">
                <CardContent className="flex min-h-56 flex-col items-center justify-center text-center">
                  <Gauge
                    className="h-10 w-10 text-[var(--milon-muted)]"
                    aria-hidden="true"
                  />
                  <h3 className="mt-4 text-lg font-black">
                    {text(
                      "لا توجد حركة صيانة في هذه الفترة",
                      "No maintenance activity in this period"
                    )}
                  </h3>
                  <p className="mt-2 max-w-md text-sm text-[var(--milon-muted)]">
                    {text(
                      "غيّر النطاق الزمني أو ابدأ باستلام طلب صيانة. لن تعرض اللوحة نسباً صفرية من دون عينة.",
                      "Change the date range or receive a repair request. Rates are not shown as zero when there is no sample."
                    )}
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-5 xl:grid-cols-[1.05fr_.95fr]">
                <Card className="milon-v8-panel min-w-0">
                  <CardHeader>
                    <CardTitle className="text-lg">
                      {text(
                        "عنق الزجاجة ومدة كل مرحلة",
                        "Bottlenecks and stage duration"
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {data.stageDurations.map(stage => {
                      const maxHours = Math.max(
                        1,
                        ...data.stageDurations.map(
                          item => item.averageHours || 0
                        )
                      );
                      return (
                        <div key={stage.stage}>
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                            <span className="font-bold">
                              {stageLabel(stage.stage)}
                            </span>
                            <span className="text-sm text-[var(--milon-muted)]">
                              {hours(stage.averageHours)} ·{" "}
                              {text("عينة", "Sample")}{" "}
                              <bdi>{stage.sampleSize}</bdi>
                            </span>
                          </div>
                          <Progress
                            aria-label={stageLabel(stage.stage)}
                            value={
                              stage.averageHours === null
                                ? 0
                                : Math.min(
                                    100,
                                    (stage.averageHours / maxHours) * 100
                                  )
                            }
                            className="h-2"
                          />
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
                <Card className="milon-v8-panel min-w-0">
                  <CardHeader>
                    <CardTitle className="text-lg">
                      {text(
                        "الطابور الحالي حسب المرحلة",
                        "Current queue by stage"
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {data.queue.byStage.map(stage => (
                      <div
                        key={stage.stage}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--milon-header)] p-3"
                      >
                        <div className="min-w-0">
                          <p className="font-bold">{stageLabel(stage.stage)}</p>
                          <p className="text-sm text-[var(--milon-muted)]">
                            {text("متوسط العمر:", "Average age:")}{" "}
                            {hours(stage.averageAgeHours)}
                          </p>
                        </div>
                        <Badge variant={stage.count ? "default" : "secondary"}>
                          <bdi>{stage.count}</bdi>
                        </Badge>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            )}
            <div className="grid gap-5 xl:grid-cols-2">
              <Card className="milon-v8-panel min-w-0">
                <CardHeader>
                  <CardTitle className="text-lg">
                    {text("جسر الربحية", "Profitability bridge")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {[
                    [
                      text("قيمة العروض المعتمدة", "Approved estimates"),
                      data.profitability.estimatedRevenue,
                    ],
                    [
                      text("الإيراد المكتسب", "Earned revenue"),
                      data.profitability.earnedRevenue,
                    ],
                    [
                      text(
                        "فرق الإيراد عن التقدير",
                        "Revenue variance from estimate"
                      ),
                      data.profitability.estimateVariance,
                    ],
                    [
                      text("هامش بنود القطع", "Parts item margin"),
                      data.profitability.partsMargin,
                    ],
                    [
                      text("هامش بنود العمل", "Labor item margin"),
                      data.profitability.laborMargin,
                    ],
                    [
                      text(
                        "كلفة حلول الضمان البديلة",
                        "Alternative warranty remedy cost"
                      ),
                      -data.profitability.warrantyAlternativeCost,
                    ],
                    [
                      text("الربح التشغيلي", "Operating profit"),
                      data.profitability.operatingProfit,
                    ],
                    [
                      text("تحصيل ودائع الفترة", "Period deposit collections"),
                      data.profitability.depositCollectionsInPeriod,
                    ],
                    [
                      text(
                        "تحصيل التسليم في الفترة",
                        "Period delivery collections"
                      ),
                      data.profitability.deliveryCollectionsInPeriod,
                    ],
                    [
                      text(
                        "إجمالي التحصيل في الفترة",
                        "Total period collections"
                      ),
                      data.profitability.totalCollectionsInPeriod,
                    ],
                    [
                      text(
                        "صافي الودائع المفتوحة حالياً",
                        "Current net open deposits"
                      ),
                      data.profitability.currentNetDeposits,
                    ],
                    [
                      text(
                        "التحصيل المعلّق حالياً",
                        "Currently outstanding collections"
                      ),
                      data.profitability.currentOutstandingCollections,
                    ],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="flex min-w-0 flex-col gap-2 border-b border-[var(--milon-line)] py-2 last:border-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                    >
                      <span className="text-sm text-[var(--milon-muted)]">
                        {label}
                      </span>
                      <bdi
                        className={`milon-v8-number break-words font-black ${value !== null && Number(value) < 0 ? "text-[var(--milon-danger)]" : ""}`}
                      >
                        {value === null ? "—" : money(Number(value))}
                      </bdi>
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card className="milon-v8-panel min-w-0">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <UsersRound className="h-5 w-5" aria-hidden="true" />
                    {text("إنتاجية الفنيين", "Technician productivity")}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {data.technicians.length === 0 ? (
                    <p className="py-12 text-center text-sm text-[var(--milon-muted)]">
                      {text(
                        "لا توجد طلبات مكتملة لفنيين في الفترة.",
                        "No technician-completed repairs in this period."
                      )}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {data.technicians.map(technician => (
                        <div
                          key={technician.employeeId || technician.name}
                          className="min-w-0 rounded-xl border border-[var(--milon-line)] p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="break-words font-black" dir="auto">
                                {technician.name}
                              </p>
                              <p className="mt-1 text-sm text-[var(--milon-muted)]">
                                <bdi>{technician.completed}</bdi>{" "}
                                {text(
                                  "مكتمل · متوسط عمل",
                                  "completed · average labor"
                                )}{" "}
                                <bdi>
                                  {technician.averageLaborMinutes.toLocaleString(
                                    "ar-IQ-u-nu-latn"
                                  )}
                                </bdi>{" "}
                                {text("دقيقة", "minutes")}
                              </p>
                            </div>
                            <Badge variant="outline">
                              {text("QA أول مرة", "First-pass QA")}{" "}
                              {rate(technician.firstPassQaRate)}
                            </Badge>
                          </div>
                          <p className="mt-3 text-sm text-[var(--milon-muted)]">
                            {text("الالتزام بالموعد:", "On-time completion:")}{" "}
                            {rate(technician.onTimeRate)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
            <Card className="milon-v8-panel min-w-0">
              <CardHeader>
                <CardTitle className="text-lg">
                  {text("أقدم الطلبات المفتوحة", "Oldest open repairs")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.queue.oldest.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[var(--milon-muted)]">
                    {text(
                      "لا توجد طلبات مفتوحة حالياً.",
                      "There are no open repairs currently."
                    )}
                  </p>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {data.queue.oldest.map(repair => (
                      <div
                        key={repair.repairId}
                        className="min-w-0 rounded-xl bg-[var(--milon-header)] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p
                            className="min-w-0 break-words font-black"
                            dir="auto"
                          >
                            {repair.deviceModel}
                          </p>
                          <Badge variant="secondary">
                            {stageLabel(repair.stage)}
                          </Badge>
                        </div>
                        <p className="mt-2 break-words text-sm text-[var(--milon-muted)]">
                          <bdi>{repair.customerName}</bdi> ·{" "}
                          <bdi>{repair.technicianName}</bdi>
                        </p>
                        <p className="mt-2 text-sm font-bold text-[var(--milon-warning)]">
                          {hours(repair.ageHours)}{" "}
                          {text("في المرحلة", "in stage")}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
            <details className="milon-v8-panel rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-black">
                {text(
                  "تعريف المؤشرات ومصدر الأرقام",
                  "Metric definitions and sources"
                )}
              </summary>
              {language === "en" && (
                <p className="mt-2 text-[var(--milon-muted)]">
                  Server-provided definitions are available in Arabic.
                </p>
              )}
              <div
                className="mt-3 space-y-2 text-[var(--milon-muted)]"
                lang="ar"
                dir="rtl"
              >
                <p>{data.definitions.periodCohort}</p>
                <p>{data.definitions.queue}</p>
                <p>{data.definitions.profitability}</p>
                <p>{data.definitions.collections}</p>
                <p>{data.definitions.comeback}</p>
              </div>
            </details>
          </>
        ) : null}
      </div>
    </div>
  );
}
