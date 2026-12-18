import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * System Monitoring Dashboard - Super Admin
 * Polled process metrics from /api/system/metrics: requests, errors, cache, memory, endpoints.
 */
import { formatAdminTime, formatAdminDateTime } from "@/lib/adminDateFormat";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  Activity,
  Database,
  Cpu,
  HardDrive,
  Zap,
  RefreshCw,
  Server,
  Clock,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  BarChart3,
  Pause,
  Play,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { notifyAdminSessionFailure, sessionChangeStamp } from "@/lib/sessionEvents";
import { requestMonitoringReading, monitoringEndpointRows, MonitoringRequestError } from "@/lib/monitoringRequest";
import type { SystemMonitoringReading } from "@shared/systemMonitoring";

const REFRESH_MS = 5000;

const num = (value: number | undefined | null, digits = 0) =>
  Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: digits });

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(i >= 2 ? 1 : 0))} ${sizes[i]}`;
}

/** Preserve the original Arabic output by default; units follow the existing UI locale. */
export function formatUptime(totalSeconds: number, language: "ar" | "en" = "ar"): string {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const units = language === "ar" ? ["ي", "س", "د", "ث"] : ["d", "h", "m", "s"];
  if (days > 0) return `${days} ${units[0]} ${hours} ${units[1]}`;
  if (hours > 0) return `${hours} ${units[1]} ${minutes} ${units[2]}`;
  if (minutes > 0) return `${minutes} ${units[2]}`;
  return `${s} ${units[3]}`;
}

function ProgressBar({ value, max, label, color }: { value: number; max: number; label: string; color: string }) {
  const percentage = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 text-base">
        <span className="milon-v8-muted text-muted-foreground">{label}</span>
        <bdi dir="ltr" className="counter-num milon-v8-number font-bold text-foreground">{percentage.toFixed(1)}%</bdi>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-md bg-[var(--milon-line)]"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percentage)}
      >
        <div
          className="h-full rounded-md transition-[width] duration-200 motion-reduce:transition-none"
          style={{ width: `${percentage}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}

function StatTile({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "good" | "bad" | "warn" }) {
  const toneColor = {
    neutral: "var(--milon-ink)",
    good: "var(--milon-success)",
    bad: "var(--milon-danger)",
    warn: "var(--milon-warning)",
  }[tone];

  return (
    <div className="min-w-0 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] px-3 py-3 text-start">
      <p className="milon-v8-muted text-base font-semibold leading-6 text-muted-foreground">{label}</p>
      <p className="counter-num milon-v8-number mt-1 text-lg font-extrabold leading-tight [overflow-wrap:anywhere]" style={{ color: toneColor }}><bdi dir="ltr">{value}</bdi></p>
    </div>
  );
}

function Panel({ icon: Icon, title, children, className = "" }: { icon: typeof Server; title: string; children: React.ReactNode; className?: string }) {
  return (
    <CounterPanel
      className={`milon-v8-panel ${className}`}
      title={(
        <span className="milon-v8-section-title flex items-center gap-2">
          <Icon className="h-5 w-5 text-[var(--milon-muted)]" aria-hidden="true" />
          {title}
        </span>
      )}
    >
      {children}
    </CounterPanel>
  );
}

export default function SuperAdminMonitoring() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const [metrics, setMetrics] = useState<SystemMonitoringReading | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  // Keep error presentation locale-independent, so changing language does not refetch.
  const [error, setError] = useState<number | "connection" | "timeout" | "invalid" | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const inFlight = useRef(false);
  const metricsRequest = useRef<AbortController | null>(null);

  const fetchMetrics = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setFetching(true);
    const controller = new AbortController();
    metricsRequest.current = controller;
    const stamp = sessionChangeStamp();
    const isCurrent = () => metricsRequest.current === controller && stamp === sessionChangeStamp();
    try {
      const data = await requestMonitoringReading(controller);
      if (!isCurrent() || controller.signal.aborted) return;
      setMetrics(data);
      setUpdatedAt(new Date());
      setError(null);
    } catch (failure) {
      if (!isCurrent()) return;
      const status = failure instanceof MonitoringRequestError ? failure.status : undefined;
      if (status && [401, 403, 404].includes(status)) {
        setMetrics(null);
        setUpdatedAt(null);
        // A hidden 404 never establishes either expiry or forbidden access.
        notifyAdminSessionFailure(status === 401 ? "unauthenticated" : status === 403 ? "restricted" : "unavailable");
      }
      setError(status ?? (failure instanceof MonitoringRequestError ? failure.kind as "timeout" | "invalid" : "connection"));
    } finally {
      if (metricsRequest.current === controller) {
        inFlight.current = false;
        if (stamp === sessionChangeStamp()) {
          setFetching(false);
          setLoading(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    void fetchMetrics();
    return () => {
      metricsRequest.current?.abort();
      metricsRequest.current = null;
      inFlight.current = false;
    };
  }, [fetchMetrics]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void fetchMetrics();
    }, REFRESH_MS);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchMetrics]);

  const health = !metrics
    ? { status: text("غير معروف", "Unknown"), tone: "neutral", ok: false }
    : metrics.system.errorRate > 5
      ? { status: text("حرج", "Critical"), tone: "danger", ok: false }
      : metrics.system.errorRate > 1
        ? { status: text("تحذير", "Warning"), tone: "warning", ok: false }
        : { status: text("منخفض", "Low"), tone: "success", ok: true };

  const refreshDescription = fetching
    ? text("جارٍ تحديث القراءة…", "Updating the reading…")
    : error !== null
      ? metrics
        ? text("تعذر التحديث؛ المعروض آخر قراءة ناجحة، وليست قراءة حالية.", "Refresh failed; showing the last successful reading, not a current reading.")
        : text("لم تصل قراءة ناجحة؛ تعذر الاتصال أو تحميل المؤشرات.", "No successful reading; connection or metrics request failed.")
      : !autoRefresh
        ? text("التحديث التلقائي متوقف؛ القراءة لا تتجدد حتى التحديث اليدوي أو تشغيله.", "Auto-refresh is paused; use manual refresh or resume it for a new reading.")
        : text("تُطلب قراءة كل 5 ثوانٍ عندما تكون الصفحة مرئية؛ ليست بثاً لحظياً.", "A reading is requested every 5 seconds while this page is visible; this is not a live stream.");
  const errorMessage = error === "connection"
    ? text("تعذر الاتصال بالخادم لتحميل مؤشرات النظام.", "Could not connect to the server to load system metrics.")
    : error === "timeout"
      ? text("انتهت مهلة القراءة بعد 8 ثوانٍ. يمكنك إعادة المحاولة.", "The reading timed out after 8 seconds. You can retry.")
    : error === "invalid"
      ? text("استجابة المؤشرات غير صالحة؛ تعذر التحقق من قراءة جديدة.", "Invalid metrics response; a new reading could not be verified.")
    : error === 404
      ? text("تعذر التحقق من جلسة المدير أو إتاحة المؤشرات.", "Could not verify the admin session or metrics availability.")
      : text(uiCopy`تعذر تحميل مؤشرات النظام (رمز ${error}).`, `Could not load system metrics (status ${error}).`);

  const sortedEndpoints = monitoringEndpointRows(metrics);

  const cacheSize = metrics?.cache.localSize ?? 0;
  const cacheMax = metrics?.cache.maxLocalSize ?? 0;
  const cacheMode = metrics?.cache.mode === "redis+local"
    ? text("Redis + ذاكرة محلية", "Redis + local memory")
    : text("ذاكرة محلية فقط", "Local memory only");

  return (
    <div data-milon-page="SuperAdminMonitoring" className="milon-v8-page min-w-0" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"}>
    <CounterPage page="super-admin-monitoring" className="space-y-4">
      <CounterPageHeader
        icon={Activity}
        className="milon-v8-title"
        eyebrow={text("إشراف المنصة", "Platform oversight")}
        title={text("مراقبة النظام", "System monitoring")}
        subtitle={(
          <>
            {text("مؤشرات مقاسة لنسخة الخادم الحالية", "Measured metrics for the current server instance")}
            {updatedAt && (
              <>
                {text(" · آخر قراءة ناجحة ", " · Last successful reading ")}
                <bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminTime(updatedAt, true)}</bdi>
              </>
            )}
          </>
        )}
        actions={(
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <div className={`counter-status milon-v8-status--${health.tone} border`} role="status">
              {health.ok ? <CheckCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
              <span>{text("معدل الأخطاء في آخر قراءة: ", "Error rate in the last reading: ")}{health.status}</span>
            </div>
            <Button
              variant="outline"
              onClick={() => setAutoRefresh((value) => !value)}
              aria-pressed={autoRefresh}
              aria-describedby="monitoring-refresh-description"
              className="counter-action-secondary h-auto min-h-12 min-w-0 max-w-full gap-2 whitespace-normal py-3"
            >
              {autoRefresh ? <Pause className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Play className="h-4 w-4 shrink-0" aria-hidden="true" />}
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{autoRefresh ? text("إيقاف التحديث التلقائي", "Pause auto-refresh") : text("تشغيل التحديث التلقائي", "Resume auto-refresh")}</span>
            </Button>
            <Button variant="outline" onClick={() => void fetchMetrics()} disabled={fetching} className="counter-action-primary h-auto min-h-12 min-w-0 max-w-full gap-2 whitespace-normal py-3">
              <RefreshCw className={`h-4 w-4 shrink-0 ${fetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{fetching ? text("جارٍ التحديث…", "Refreshing…") : text("تحديث الآن", "Refresh now")}</span>
            </Button>
          </div>
        )}
      />

      <div className="milon-v8-state space-y-1 text-base leading-6">
        <p id="monitoring-refresh-description" className="milon-v8-muted text-muted-foreground" role="status">{refreshDescription}</p>
        <p className="milon-v8-muted text-muted-foreground">{text("تصنيف معدل الأخطاء فقط: منخفض حتى 1%، تحذير فوق 1%، حرج فوق 5%. ليس فحصاً شاملاً لصحة النظام.", "Error-rate classification only: low up to 1%, warning above 1%, critical above 5%. This is not a comprehensive system health check.")}</p>
      </div>

      {error !== null && (
        <div role="alert" className="milon-v8-state milon-v8-status--danger flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <p className="text-base font-semibold text-[var(--milon-danger)]">
            {errorMessage}
            {metrics ? text(" الأرقام المعروضة من آخر تحديث ناجح.", " The displayed figures are from the last successful update.") : ""}
          </p>
          <Button variant="outline" onClick={() => void fetchMetrics()} disabled={fetching} className="counter-action-secondary h-auto min-h-12 min-w-0 max-w-full whitespace-normal py-3">{text("إعادة المحاولة", "Retry")}</Button>
        </div>
      )}

      {loading && !metrics ? (
        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6" aria-busy="true" aria-label={text("جارٍ تحميل المؤشرات", "Loading metrics")}>
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] motion-reduce:animate-none" />
          ))}
        </div>
      ) : metrics ? (
        <>
          <section aria-label={text("ملخص مؤشرات النظام", "System metrics summary")} className="space-y-3">
            <CounterToolbar label={text("ملخص مؤشرات النظام", "System metrics summary")} className="milon-v8-toolbar justify-between">
              <span className="flex items-center gap-2 text-base font-bold text-foreground">
                <Activity className="h-4 w-4 text-[var(--milon-muted)]" aria-hidden="true" />
                {text("ملخص القراءة المقاسة", "Measured reading summary")}
              </span>
              <span className="milon-v8-muted text-base text-muted-foreground">{text("النطاق: نسخة الخادم الحالية منذ تشغيلها", "Scope: current server instance since startup")} · <bdi dir="ltr">{formatAdminDateTime(metrics.system.startTime)}</bdi>{text(" إلى ", " to ")}<bdi dir="ltr">{formatAdminDateTime(metrics.reading.collectedAt)}</bdi>{text(" (بغداد)", " (Baghdad)")}</span>
            </CounterToolbar>
            <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
              <WorkspaceMetric
                icon={Activity}
                label={text("طلبات العملية منذ التشغيل", "Process requests since startup")}
                value={num(metrics.system.totalRequests)}
                valueDir="ltr"
                helper={<>{text("متوسط ", "Average ")}<bdi dir="ltr">{num(metrics.system.avgRequestsPerMinute, 1)}</bdi>{text(" طلب/دقيقة", " requests/minute")}</>}
              />
              <WorkspaceMetric
                icon={AlertTriangle}
                label={text("الأخطاء", "Errors")}
                value={num(metrics.system.totalErrors)}
                valueDir="ltr"
                tone={metrics.system.errorRate > 1 ? "alert" : "green"}
                helper={<>{text("معدل الخطأ ", "Error rate ")}<bdi dir="ltr">{num(metrics.system.errorRate, 2)}%</bdi></>}
              />
              <WorkspaceMetric
                icon={Clock}
                label={text("وقت التشغيل", "Uptime")}
                value={formatUptime(metrics.uptime, language)}
                valueDir={isRtl ? "rtl" : "ltr"}
                helper={text("منذ آخر إعادة تشغيل للخادم", "Since the last server restart")}
              />
              <WorkspaceMetric
                icon={Zap}
                label={text("نسبة إصابة الذاكرة المؤقتة", "Cache hit rate")}
                value={`${num(metrics.cache.hitRate, 1)}%`}
                valueDir="ltr"
                tone={metrics.cache.hitRate >= 50 ? "green" : "orange"}
                helper={<><bdi dir="ltr">{num(metrics.cache.hits)}</bdi>{text(" إصابة · ", " hits · ")}<bdi dir="ltr">{num(metrics.cache.misses)}</bdi>{text(" إخفاق", " misses")}</>}
              />
              <WorkspaceMetric
                icon={Database}
                label={text("عناصر الذاكرة المؤقتة", "Cached items")}
                value={num(cacheSize)}
                valueDir="ltr"
                helper={<>{text("من حد أقصى ", "Maximum ")}<bdi dir="ltr">{num(cacheMax)}</bdi> · {cacheMode}</>}
              />
              <WorkspaceMetric
                icon={HardDrive}
                label={text("ذاكرة التطبيق", "Application memory")}
                value={formatBytes(metrics.memory.heapUsed)}
                valueDir="ltr"
                tone="orange"
                helper={<>{text("من ", "Of ")}<bdi dir="ltr">{formatBytes(metrics.memory.heapTotal)}</bdi>{text(" محجوزة", " reserved")}</>}
              />
            </div>
          </section>

          <Panel icon={BarChart3} title={text("عينات طلبات واجهات الخادم", "Server endpoint request samples")}>
            <p className="milon-v8-muted mb-3 text-base leading-6 text-muted-foreground">{text("آخر 100 طلب مكتمل كحد أقصى لكل واجهة، وليست إجمالي الاستخدام أو فترة زمنية موحدة. تظهر حدود وقت كل عينة في صفها. تُحذف الواجهة بعد ساعة بلا طلب مكتمل، وقد تُزال الأقدم عند حد 250 واجهة. لا يتوفر عداد كامل للفترة لترتيب الأكثر استخداماً.", "At most the last 100 completed requests per endpoint, not total usage or a shared time period. Each row shows its sample time bounds. Series expire after one hour without a completed request; oldest series may be evicted at the 250-endpoint limit. Full period counters for most-used ranking are unavailable.")}</p>
            {sortedEndpoints.length > 0 ? (
              <>
                <CounterToolbar label={text("معلومات ترتيب واجهات الخادم", "Server endpoint ordering information")} className="milon-v8-toolbar mb-3 justify-between text-base">
                  <span className="milon-v8-muted text-muted-foreground">{text("مرتبة باسم الواجهة؛ دون ترتيب استخدام", "Sorted by endpoint name; no usage ranking")}</span>
                  <span className="counter-num milon-v8-number font-bold text-foreground"><bdi dir="ltr">{num(sortedEndpoints.length)}</bdi>{text(" واجهة معروضة", " endpoints shown")}</span>
                </CounterToolbar>
                <p id="monitoring-table-hint" className="milon-v8-muted mb-3 text-base leading-6 text-muted-foreground">{text("يمكن تمرير الجدول أفقياً لقراءة جميع الأعمدة. تصنيف الزمن يعتمد على المتوسط: متابعة فوق 200 ms، وبطيء فوق 500 ms.", "Scroll horizontally to read all columns. Timing status uses the average: watch above 200 ms, slow above 500 ms.")}</p>
                <div className="counter-table-wrap milon-v8-scroll max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" role="region" tabIndex={0} aria-label={text("جدول عينات واجهات الخادم", "Server endpoint samples table")} aria-describedby="monitoring-table-hint">
                  <table className="w-full min-w-[34rem] text-base">
                    <caption className="sr-only">{text("عينات الطلبات المكتملة حسب اسم الواجهة في آخر قراءة ناجحة", "Completed request samples by endpoint name in the last successful reading")}</caption>
                    <thead className="bg-[var(--milon-header)]">
                      <tr className="border-b border-[var(--milon-line)] text-muted-foreground">
                        <th scope="col" className="px-3 py-3 text-start font-extrabold">{text("الواجهة", "Endpoint")}</th>
                        <th scope="col" className="px-3 py-3 text-center font-extrabold">{text("طلبات العينة", "Sample requests")}</th>
                        <th scope="col" className="px-3 py-3 text-center font-extrabold">{text("حدود وقت العينة", "Sample time bounds")}</th>
                        <th scope="col" className="px-3 py-3 text-center font-extrabold">{text("متوسط الزمن", "Average duration")}</th>
                        <th scope="col" className="px-3 py-3 text-center font-extrabold">{text("أقصى زمن", "Maximum duration")}</th>
                        <th scope="col" className="px-3 py-3 text-center font-extrabold">{text("الحالة", "Status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedEndpoints.map(([endpoint, data]) => {
                        const slow = data.avgDuration > 500;
                        const watch = !slow && data.avgDuration > 200;
                        const endpointTone = slow ? "danger" : watch ? "warning" : "success";
                        return (
                          <tr key={endpoint} className="border-b border-[var(--milon-line)] last:border-0 hover:bg-[var(--milon-hover)]">
                            <td className="max-w-[18rem] px-3 py-4 text-start">
                              <bdi dir="ltr" className="block whitespace-normal font-mono text-base font-semibold text-foreground [overflow-wrap:anywhere]">{endpoint}</bdi>
                            </td>
                            <td className="counter-num milon-v8-number px-3 py-4 text-center font-extrabold"><bdi dir="ltr">{num(data.sampleCount)}</bdi></td>
                            <td className="px-3 py-4 text-center"><bdi dir="ltr" className="block">{formatAdminDateTime(data.sampleStartedAt)}:{formatAdminTime(data.sampleStartedAt, true).split(":")[2]}</bdi><span>{text("إلى", "to")}</span><bdi dir="ltr" className="block">{formatAdminDateTime(data.sampleEndedAt)}:{formatAdminTime(data.sampleEndedAt, true).split(":")[2]}</bdi><span>{text("بغداد", "Baghdad")}</span></td>
                            <td className="px-3 py-4 text-center">
                              <span className={`counter-status milon-v8-status--${endpointTone}`}>
                                <bdi dir="ltr" className="counter-num milon-v8-number">{num(data.avgDuration)} ms</bdi>
                              </span>
                            </td>
                            <td className="counter-num milon-v8-number px-3 py-4 text-center text-muted-foreground"><bdi dir="ltr">{num(data.maxDuration)} ms</bdi></td>
                            <td className="px-3 py-4 text-center">
                              <span className={`milon-v8-status--${endpointTone} inline-flex items-center gap-1.5 text-base font-bold`}>
                                {slow ? (
                                  <><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{text("بطيء", "Slow")}</span></>
                                ) : watch ? (
                                  <><TrendingUp className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{text("يحتاج متابعة", "Watch")}</span></>
                                ) : (
                                  <><CheckCircle className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{text("سريع", "Fast")}</span></>
                                )}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="milon-v8-state rounded-xl border border-dashed border-[var(--milon-line)] bg-[var(--milon-surface)] px-4 py-8 text-center text-muted-foreground">
                <Server className="mx-auto mb-3 h-10 w-10 text-[var(--milon-muted)] opacity-60" aria-hidden="true" />
                <p className="text-base font-semibold">{text("لا توجد بيانات بعد — تظهر بعد وصول أول الطلبات إلى الخادم.", "No endpoint data yet — it appears after the first requests reach the server.")}</p>
              </div>
            )}
          </Panel>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel icon={Cpu} title={text("استخدام الذاكرة", "Memory usage")}>
              <div className="space-y-4">
                <ProgressBar value={metrics.memory.heapUsed} max={metrics.memory.heapTotal} label={text("ذاكرة التطبيق المستخدمة (Heap)", "Application memory used (Heap)")} color="var(--milon-action)" />
                <ProgressBar value={cacheSize} max={cacheMax} label={text("امتلاء الذاكرة المؤقتة", "Cache capacity used")} color="var(--milon-success)" />
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--milon-line)] pt-4 sm:grid-cols-3">
                  <StatTile label={text("الذاكرة الكلية (RSS)", "Total memory (RSS)")} value={formatBytes(metrics.memory.rss)} />
                  <StatTile label={text("خارجية", "External")} value={formatBytes(metrics.memory.external)} />
                  <StatTile label={text("مخازن البيانات", "Array buffers")} value={formatBytes(metrics.memory.arrayBuffers)} />
                </div>
              </div>
            </Panel>

            <Panel icon={Zap} title={text("أداء الذاكرة المؤقتة", "Cache performance")}>
              <div className="space-y-4">
                <ProgressBar value={metrics.cache.hits} max={metrics.cache.hits + metrics.cache.misses} label={text("نسبة الإصابة", "Hit rate")} color="var(--milon-success)" />
                <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                  <StatTile label={text("إصابات", "Hits")} value={num(metrics.cache.hits)} tone="good" />
                  <StatTile label={text("إخفاقات", "Misses")} value={num(metrics.cache.misses)} tone="bad" />
                  <StatTile label={text("عمليات حفظ", "Sets")} value={num(metrics.cache.sets)} />
                  <StatTile label={text("حذف لامتلاء الحد", "Capacity evictions")} value={num(metrics.cache.evictions)} tone={metrics.cache.evictions > 0 ? "warn" : "neutral"} />
                </div>
                <div className="flex flex-wrap justify-between gap-2 border-t border-[var(--milon-line)] pt-3 text-base text-muted-foreground">
                  <span>{text("إبطال بعد التعديل: ", "Invalidations after changes: ")}<bdi dir="ltr" className="counter-num milon-v8-number font-bold text-foreground">{num(metrics.cache.invalidations)}</bdi></span>
                  {metrics.cache.mode === "redis+local" && (
                    <span>{text("أخطاء Redis: ", "Redis errors: ")}<bdi dir="ltr" className="counter-num milon-v8-number font-bold text-foreground">{num(metrics.cache.redisErrors)}</bdi></span>
                  )}
                </div>
              </div>
            </Panel>
          </div>

          <Panel icon={Server} title={text("معلومات الخادم المقاسة", "Measured server information")}>
            <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
              <StatTile label={text("مدة تشغيل العملية", "Process uptime")} value={formatUptime(metrics.uptime, language)} />
              <StatTile label={text("طلبات الدقيقة الحالية", "Current-minute requests")} value={num(metrics.system.currentMinuteRequests)} />
            </div>
            <p className="milon-v8-muted mt-3 border-t border-[var(--milon-line)] pt-3 text-base leading-6 text-muted-foreground">
              {text("الأرقام خاصة بنسخة الخادم الحالية، وتبدأ من الصفر بعد كل إعادة تشغيل أو نشر.", "Figures are specific to the current server instance and reset after each restart or deployment.")}
            </p>
            <h3 className="milon-v8-section-title mt-4 text-lg font-bold">{text("حدود مرجعية ثابتة", "Fixed reference limits")}</h3>
            <p className="milon-v8-muted mb-3 text-base leading-6 text-muted-foreground">{text("القيم التالية ثابتة في هذه الواجهة ولا تأتي من قراءة المؤشرات؛ ليست تأكيداً للإعدادات الفعلية حالياً.", "The following values are fixed in this interface, not returned by metrics; they do not confirm current runtime settings.")}</p>
            <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
              <StatTile label={text("حد اتصالات قاعدة البيانات (مرجعي)", "Database connection limit (reference)")} value="150" />
              <StatTile label={text("مدة صلاحية الذاكرة المؤقتة (مرجعية)", "Cache TTL (reference)")} value="10–60 s" />
            </div>
          </Panel>
        </>
      ) : null}
    </CounterPage>
    </div>
  );
}
