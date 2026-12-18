import { useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useRef } from "react";
import { formatAdminDateTime } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { AlertTriangle, ArchiveRestore, Clock3, DatabaseBackup, RefreshCw, ShieldCheck } from "lucide-react";


function formatBytes(bytes: number, isRtl: boolean) {
  const units = isRtl ? ["بايت", "ك.ب", "م.ب", "غ.ب"] : ["B", "KB", "MB", "GB"];
  if (!bytes) return `0 ${units[0]}`;
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, index)).toFixed(index ? 2 : 0)} ${units[index]}`;
}

function restoreLabel(status: string, text: (arabic: string, english: string) => string) {
  if (status === "passed") return text("تمت الاستعادة الاختبارية", "Test restore passed");
  if (status === "failed") return text("فشل التحقق", "Verification failed");
  if (status === "not_configured") return text("لا توجد قاعدة اختبار مستقلة", "No independent test database");
  if (status === "stale") return text("اختبار الاستعادة متقادم", "Restore drill is stale");
  if (status === "unknown") return text("تعذر تأكيد صلاحية الاختبار", "Drill validity could not be confirmed");
  return text("بانتظار التحقق", "Awaiting verification");
}

function restoreStatusClass(status: string | undefined) {
  return status === "passed" ? "milon-v8-status--success" : status === "failed" ? "milon-v8-status--danger" : status === "stale" ? "milon-v8-status--warning" : "milon-v8-status--neutral";
}

export default function SuperAdminBackups() {
  const displayLocale = useDisplayLocale();
  const { language, isRtl, text } = useWorkspaceLanguage();
  const locale = displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : isRtl ? "ar-IQ-u-nu-latn" : "en-US";
  const query = trpc.superAdmin.backupMonitoring.useQuery(undefined, { refetchOnWindowFocus: false });
  const latest = query.data?.lastSuccess;
  const lastAttempt = query.data?.lastAttempt;
  const lastRestoreDrill = query.data?.lastRestoreDrill;
  const drillTarget = useRef<HTMLDivElement>(null);
  const canShowRecords = !query.isLoading && !query.error && Boolean(query.data);
  useEffect(() => {
    if (!canShowRecords) return;
    const focusLinkedDrill = () => {
      if (window.location.hash === "#restore-drill") drillTarget.current?.focus();
    };
    focusLinkedDrill();
    window.addEventListener("hashchange", focusLinkedDrill);
    return () => window.removeEventListener("hashchange", focusLinkedDrill);
  }, [canShowRecords]);

  return (
    <CounterPage page="super-admin-backups" className="milon-v8-page">
      <div className="min-w-0 space-y-4" data-milon-page="SuperAdminBackups" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}>
        <CounterPageHeader
          className="milon-v8-title [&_.counter-header-actions]:max-w-full [&_.counter-header-actions]:min-w-0"
          eyebrow={text("إدارة النظام · استمرارية الخدمة", "System administration · Service continuity")}
          title={text("مراقبة النسخ الاحتياطية", "Backup monitoring")}
          subtitle={text("حالة التشفير، سلامة النسخة، مدة الاحتفاظ، والتحقق من قابلية الاستعادة.", "Encryption, backup integrity, retention period and restore verification.")}
          icon={DatabaseBackup}
          actions={(
            <Button
              variant="outline"
              className="counter-action-secondary min-h-12 max-w-full h-auto whitespace-normal break-words py-3"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
              aria-busy={query.isFetching}
            >
              <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
              {query.isFetching ? text("جارٍ تحديث الحالة…", "Refreshing status…") : text("تحديث الحالة", "Refresh status")}
            </Button>
          )}
        />

        <div className="milon-v8-muted text-sm leading-6" role="status" aria-live="polite" aria-atomic="true">
          {query.isFetching ? text("جارٍ قراءة حالة المراقبة؛ لم تكتمل القراءة الجديدة بعد.", "Reading monitoring status; the new reading is not complete yet.") : query.error ? text("تعذر تأكيد الحالة الحالية. خطأ القراءة لا يثبت فشل النسخة أو الاستعادة.", "Current status could not be confirmed. A read error does not establish backup or restore failure.") : null}
          {query.dataUpdatedAt > 0 && (
            <p>
              {text("آخر قراءة ناجحة للمراقبة: ", "Last successful monitoring read: ")}
              <bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(query.dataUpdatedAt)}</bdi>
              {text(" · يختلف هذا الوقت عن وقت إنشاء النسخة.", " · This is separate from the backup creation time.")}
            </p>
          )}
        </div>

        {query.isLoading ? (
          <div role="status" aria-busy="true" aria-label={text("جارٍ تحميل حالة النسخ الاحتياطية", "Loading backup status")}>
            <span className="sr-only">{text("جارٍ تحميل حالة النسخ الاحتياطية", "Loading backup status")}</span>
            <div className="grid gap-4 md:grid-cols-3" aria-hidden="true">
              {[0, 1, 2].map((item) => (
                <CounterPanel key={item} className="milon-v8-panel min-h-40">
                  <div className="h-5 w-2/5 animate-pulse bg-[var(--milon-line)] motion-reduce:animate-none" />
                  <div className="mt-5 h-8 w-4/5 animate-pulse bg-[var(--milon-line)] motion-reduce:animate-none" />
                  <div className="mt-4 h-4 w-3/5 animate-pulse bg-[var(--milon-line)] motion-reduce:animate-none" />
                </CounterPanel>
              ))}
            </div>
          </div>
        ) : query.error ? (
          <CounterPanel className="milon-v8-panel milon-v8-state milon-v8-status--danger">
            <div className="flex items-start gap-3" role="alert">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">{text("تعذر تحميل سجل النسخ", "Could not load the backup log")}</p>
                <p className="mt-1 text-base leading-7">{text("حاول التحديث أو راجع سجل الخادم.", "Try refreshing or review the server log.")}</p>
              </div>
            </div>
          </CounterPanel>
        ) : (
          <>
            <CounterToolbar className="milon-v8-toolbar" label={text("ملخص سياسة النسخ الاحتياطي", "Backup policy summary")}>
              <span className="text-base font-bold text-[var(--milon-ink)]">{text("سياسة الاحتفاظ", "Retention policy")}</span>
              <span className="counter-status milon-v8-status--neutral">
                <bdi className="counter-num milon-v8-number">{query.data?.policy.retentionDays}</bdi>
                {text("يوماً", "days")}
              </span>
              <span className="text-base text-[var(--milon-muted)]">{text("تظهر التفاصيل التشغيلية وأثر آخر دورة أدناه.", "Operational details and the latest run are shown below.")}</span>
            </CounterToolbar>

            <CounterPanel title={text("آخر محاولة نسخ", "Last backup attempt")} className="milon-v8-panel">
              <p className="text-lg font-semibold"><bdi dir="ltr">{formatAdminDateTime(lastAttempt?.createdAt)}</bdi></p>
              <p className="mt-2">{lastAttempt?.status === "failed" ? text("المحاولة الأخيرة فاشلة", "The last attempt failed") : lastAttempt?.status === "succeeded" ? text("المحاولة الأخيرة نجحت", "The last attempt succeeded") : lastAttempt?.status === "expired" ? text("نسخة المحاولة منتهية الاحتفاظ", "Attempt backup retention expired") : text("لم تُسجّل محاولة مؤكدة", "No confirmed attempt recorded")}</p>
              {lastAttempt?.failureSummary && <p className="mt-2 break-words" dir="auto">{lastAttempt.failureSummary}</p>}
              <p className="mt-2 text-sm">{text("هذه قراءة للسجلات فقط؛ لا يشغّل التحديث نسخاً أو استعادة.", "This reads records only; refresh does not run a backup or restore.")}</p>
            </CounterPanel>

            <div className="grid gap-4 md:grid-cols-3">
              <CounterPanel
                title={text("آخر نسخة ناجحة", "Last successful backup")}
                actions={latest ? <DatabaseBackup className="h-5 w-5 text-[var(--milon-muted)]" aria-hidden="true" /> : <AlertTriangle className="h-5 w-5 text-[var(--milon-warning)]" aria-hidden="true" />}
                className="milon-v8-panel min-w-0 min-h-full"
              >
                <p className="text-base font-semibold text-[var(--milon-muted)]">{text("وقت الإنشاء", "Creation time")}</p>
                <p className="mt-2 text-xl font-extrabold leading-8 text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(latest?.createdAt)}</bdi></p>
                <p className="mt-4 border-t border-[var(--milon-line)] pt-3 text-base text-[var(--milon-muted)]">
                  {latest ? <><bdi className="counter-num milon-v8-number">{latest.tableCount}</bdi> {text("جدول", "tables")} · <bdi className="counter-num milon-v8-number">{latest.totalRows.toLocaleString(locale)}</bdi> {text("سجل", "rows")}</> : text("لا يوجد سجل نسخ بعد", "No backup run recorded yet")}
                </p>
                {latest && <p className="mt-2 text-sm leading-6 text-[var(--milon-muted)]">{text("وجود نسخة لا يعني اكتمال فحص السلامة أو اجتياز الاستعادة الاختبارية.", "A backup record does not establish a completed integrity check or a passed test restore.")}</p>}
                <p className="mt-2 font-semibold">{query.data?.backup.status === "current" ? text("ضمن مهلة التقادم حسب الخادم", "Within the server staleness interval") : query.data?.backup.status === "stale" ? text("آخر نجاح متقادم حسب الخادم", "Last success is stale according to the server") : text("حداثة النجاح غير مؤكدة", "Success freshness is unconfirmed")}</p>
                <p className="mt-2 text-sm">{text("النجاح التاريخي ليس ضماناً حالياً لقابلية الاستعادة.", "Historical success is not a current guarantee of recoverability.")}</p>
              </CounterPanel>

              <CounterPanel
                title={text("فحص السلامة", "Integrity check")}
                actions={latest?.integrityCheckedAt ? <ShieldCheck className="h-5 w-5 text-[var(--milon-success)]" aria-hidden="true" /> : <Clock3 className="h-5 w-5 text-[var(--milon-muted)]" aria-hidden="true" />}
                className="milon-v8-panel min-w-0 min-h-full"
              >
                <span className={`counter-status ${latest?.integrityCheckedAt ? "milon-v8-status--success" : "milon-v8-status--neutral"}`}>
                  {latest?.integrityCheckedAt ? text("فحص مسجّل", "Check recorded") : latest ? text("لم يُسجّل فحص السلامة بعد", "No integrity check recorded yet") : text("بانتظار أول نسخة", "Awaiting the first backup")}
                </span>
                <p className="mt-4 text-base font-semibold text-[var(--milon-muted)]">{text("آخر تحقق مسجل", "Last recorded check")}</p>
                <p className="mt-2 text-lg font-extrabold leading-8 text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(latest?.integrityCheckedAt)}</bdi></p>
                <p className="mt-4 border-t border-[var(--milon-line)] pt-3 text-base text-[var(--milon-muted)]">{text("تشفير", "Encryption")} <bdi dir="ltr">AES-256-GCM</bdi></p>
              </CounterPanel>

              <CounterPanel
                title={text("انتهاء الاحتفاظ", "Retention expiry")}
                actions={<Clock3 className="h-5 w-5 text-[var(--milon-warning)]" aria-hidden="true" />}
                className="milon-v8-panel min-w-0 min-h-full"
              >
                <p className="text-base font-semibold text-[var(--milon-muted)]">{text("تاريخ الانتهاء", "Expiry date")}</p>
                <p className="mt-2 text-xl font-extrabold leading-8 text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(latest?.retentionUntil)}</bdi></p>
                <p className="mt-4 border-t border-[var(--milon-line)] pt-3 text-base leading-7 text-[var(--milon-muted)]">{text("تُزال إشارة الوصول عند انتهاء المدة مع بقاء سجل التدقيق.", "The access reference is removed when retention expires; the audit record remains.")}</p>
              </CounterPanel>
            </div>

            <div id="restore-drill" ref={drillTarget} tabIndex={-1} role="region" aria-label={text("حالة تمرين الاستعادة", "Restore drill status")} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            <CounterPanel
              className="milon-v8-panel"
              title={text("حالة تمرين الاستعادة", "Restore drill status")}
              actions={<ArchiveRestore className="h-5 w-5 text-[var(--milon-muted)]" aria-hidden="true" />}
            >
              <div className="grid gap-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-start">
                <span className={`counter-status w-fit ${restoreStatusClass(query.data?.restoreDrill.status)}`}>
                  {restoreLabel(query.data?.restoreDrill.status || "unknown", text)}
                </span>
                <div className="min-w-0">
                  <p className="text-base">{text("آخر اختبار استعادة مسجّل: ", "Last recorded restore drill: ")}<bdi dir="ltr">{formatAdminDateTime(lastRestoreDrill?.restoreDrillAt)}</bdi></p>
                  <p className="text-base font-semibold text-[var(--milon-ink)]">{text("ملخص آخر تحقق", "Latest verification summary")}</p>
                  <p className="mt-1 break-words text-base leading-7 text-[var(--milon-muted)] [overflow-wrap:anywhere]" dir="auto">{lastRestoreDrill?.restoreDrillSummary || text("لا توجد نتيجة اختبار استعادة مؤكدة. هذه الشاشة للمراقبة فقط ولا تنفّذ استعادة.", "No confirmed restore drill result. This screen monitors records only and never performs a restore.")}</p>
                </div>
              </div>
            </CounterPanel>
            </div>

            <CounterPanel
              className="milon-v8-panel min-w-0"
              title={text("سجل آخر النسخ", "Recent backup log")}
              actions={<span className="counter-status milon-v8-status--neutral"><bdi className="counter-num milon-v8-number">{query.data?.runs.length}</bdi> {text("عملية", "runs")}</span>}
            >
              <p id="backup-log-scroll-hint" className="mb-3 text-sm leading-6 text-[var(--milon-muted)]">{text("عند ضيق المساحة، مرّر السجل أفقياً لرؤية الأعمدة الستة. يمكن تركيزه واستخدام مفاتيح الأسهم.", "When space is limited, scroll the log horizontally to view all six columns. Focus it and use the arrow keys.")}</p>
              <div className="counter-table-wrap milon-v8-scroll" role="region" aria-label={text("سجل آخر النسخ", "Recent backup log")} aria-describedby="backup-log-scroll-hint" tabIndex={0}>
                <table className="w-full min-w-[780px] text-base">
                  <caption className="sr-only">{text("سجل آخر النسخ؛ حالة النسخة ونتيجة الاستعادة الاختبارية نتيجتان منفصلتان.", "Recent backup log; backup status and test restore outcome are separate results.")}</caption>
                  <thead className="bg-[var(--milon-header)] text-[var(--milon-ink)]">
                    <tr>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("الوقت", "Time")}</th>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("الحالة", "Status")}</th>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("الحجم", "Size")}</th>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("الجداول", "Tables")}</th>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("السجلات", "Rows")}</th>
                      <th scope="col" className="border-b border-[var(--milon-line)] px-4 py-3 text-start font-extrabold">{text("الاستعادة", "Restore")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {query.data?.runs.map((run) => (
                      <tr key={run.id} className="border-b border-[var(--milon-line)] last:border-b-0 hover:bg-[var(--milon-hover)]">
                        <td className="whitespace-nowrap px-4 py-4 text-start font-semibold"><bdi dir="ltr" className="counter-num milon-v8-number">{formatAdminDateTime(run.createdAt)}</bdi></td>
                        <td className="px-4 py-4">
                          <span className={`counter-status ${run.status === "succeeded" ? "milon-v8-status--success" : run.status === "expired" ? "milon-v8-status--warning" : "milon-v8-status--danger"}`}>
                            {run.status === "succeeded" ? text("ناجحة", "Succeeded") : run.status === "expired" ? text("منتهية", "Expired") : run.status === "failed" ? text("فاشلة", "Failed") : text("غير معروفة", "Unknown")}
                          </span>
                          {run.failureSummary && <p className="mt-2 text-sm" dir="auto">{run.failureSummary}</p>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 text-start font-semibold"><bdi className="counter-num milon-v8-number">{run.status === "failed" ? "—" : formatBytes(run.sizeBytes, isRtl)}</bdi></td>
                        <td className="px-4 py-4 text-start"><bdi className="counter-num milon-v8-number">{run.status === "failed" ? "—" : run.tableCount}</bdi></td>
                        <td className="px-4 py-4 text-start"><bdi className="counter-num milon-v8-number">{run.status === "failed" ? "—" : run.totalRows.toLocaleString(locale)}</bdi></td>
                        <td className="px-4 py-4"><span className={`counter-status ${restoreStatusClass(run.restoreDrillStatus)}`}>{restoreLabel(run.restoreDrillStatus, text)}</span></td>
                      </tr>
                    ))}
                    {!query.data?.runs.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-[var(--milon-muted)]">{text("سيظهر سجل النسخ هنا بعد أول تشغيل مجدول.", "The backup log will appear here after the first scheduled run.")}</td></tr>}
                  </tbody>
                </table>
              </div>
            </CounterPanel>
          </>
        )}
      </div>
    </CounterPage>
  );
}
