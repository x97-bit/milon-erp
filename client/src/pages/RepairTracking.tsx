import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import "@/styles/public-secondary.css";
import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, FileCheck2, ShieldCheck, Smartphone, Wrench, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { toast } from "sonner";

const SESSION_KEY = "milon-maintenance-tracking-token";

function formatDate(value: string | Date | number | null | undefined, language: "ar" | "en" | "ckb") {
  if (!value) return "—";
  return new Date(value).toLocaleString(language === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? undefined : "short" });
}

function normalizePhoneDigits(value: string) {
  return value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 0x06f0 : 0x0660))).replace(/\D/g, "").slice(0, 4);
}

function RepairTrackingContent() {
  const uiCopy = useDisplayCopy();
  const { language, locale, isRtl, setLanguage, text } = usePublicLocale();
  const [repairId, setRepairId] = useState("");
  const [phoneSuffix, setPhoneSuffix] = useState("");
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_KEY) || "");
  const [rejectionReason, setRejectionReason] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);

  const view = trpc.maintenancePortal.view.useQuery({ token }, { enabled: token.length >= 32, retry: false });
  useEffect(() => {
    if (view.error?.data?.code === "UNAUTHORIZED") {
      sessionStorage.removeItem(SESSION_KEY);
      setToken("");
      setSessionExpired(true);
    }
  }, [view.error]);

  const verify = trpc.maintenancePortal.verify.useMutation({
    onSuccess: (result) => {
      sessionStorage.setItem(SESSION_KEY, result.token);
      setToken(result.token);
      setSessionExpired(false);
      setRejectionReason("");
      decide.reset();
      toast.success(text("تم التحقق. الجلسة صالحة لمدة 15 دقيقة", "Verified. This session is valid for 15 minutes"));
    },
    onError: (error) => toast.error(error.message),
  });

  const decide = trpc.maintenancePortal.decideEstimate.useMutation({
    onSuccess: async (_, variables) => {
      setRejectionReason("");
      await view.refetch();
      toast.success(text(
        variables.decision === "approved" ? "تمت الموافقة على عرض السعر" : "تم تسجيل رفض عرض السعر",
        variables.decision === "approved" ? "The estimate was approved" : "The estimate rejection was recorded",
      ));
    },
    onError: (error) => toast.error(error.message),
  });

  const resetSession = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setToken("");
    setRepairId("");
    setPhoneSuffix("");
    setRejectionReason("");
    setSessionExpired(false);
    verify.reset();
    decide.reset();
    requestAnimationFrame(() => document.getElementById("repair-tracking-id")?.focus());
  };

  // These labels describe the server status; they never infer a local decision.
  const estimateStatus = view.data?.estimate?.status;
  const estimateStatusText = estimateStatus === "sent" ? text("بانتظار قرارك", "Awaiting your decision")
    : estimateStatus === "approved" ? text("تمت الموافقة على العرض", "Estimate approved")
    : estimateStatus === "rejected" ? text("تم رفض العرض", "Estimate rejected")
    : estimateStatus === "expired" ? text("انتهت صلاحية العرض", "Estimate expired")
    : estimateStatus === "superseded" ? text("تم استبدال العرض", "Estimate superseded")
    : estimateStatus === "draft" ? text("مسودة عرض السعر", "Draft estimate") : estimateStatus;
  const estimateStatusClass = estimateStatus === "approved" ? "milon-v8-status--success"
    : estimateStatus === "rejected" ? "milon-v8-status--danger"
    : estimateStatus === "sent" || estimateStatus === "expired" ? "milon-v8-status--warning" : "milon-v8-status--neutral";
  const EstimateStatusIcon = estimateStatus === "approved" ? CheckCircle2 : estimateStatus === "rejected" ? XCircle : Clock3;

  return (
    <main data-milon-page="RepairTracking" lang={locale} dir={isRtl ? "rtl" : "ltr"} className="milon-v8-page min-h-dvh bg-[var(--milon-ground)] px-3 py-4 text-[var(--milon-ink)] sm:px-6 sm:py-8" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))", paddingInlineStart: "max(0.75rem, env(safe-area-inset-left))", paddingInlineEnd: "max(0.75rem, env(safe-area-inset-right))" }}>
      <div className="mx-auto w-full min-w-0 max-w-4xl">
        <CounterPage page="repair-tracking">
          <CounterPageHeader
            eyebrow="MILON CARE"
            title={text("متابعة صيانة جهازك", "Track your device repair")}
            subtitle={text("حالة مختصرة وآمنة، من الاستلام إلى فحص الجودة والتسليم.", "A concise, secure status from intake to quality checks and delivery.")}
            icon={Wrench}
            actions={<LanguageChoice locale={locale} onChange={setLanguage} className="counter-action-secondary min-h-11 rounded-md border border-input bg-background px-3 text-sm font-medium" label={text("لغة الموقع", "Site language")} />}
          />

          {!token ? (
            <CounterPanel className="milon-v8-panel"
              title={<span className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[var(--milon-action)]" aria-hidden="true" /> {text("تحقق آمن", "Secure verification")}</span>}
            >
              <div className="counter-summary mb-4 items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--milon-success)]" aria-hidden="true" />
                <div className="min-w-0">
                  {language === "en" && <p className="m-0 text-base leading-7 text-[var(--milon-muted)]">Enter your repair request number and the last four digits of the intake phone number. Privacy information is available below in Arabic.</p>}
                  <p id="repair-tracking-help" lang="ar" dir="rtl" className="m-0 text-base leading-7 text-[var(--milon-muted)]">{uiCopy("أدخل رقم طلب الصيانة وآخر أربعة أرقام من هاتف الاستلام. لا نعرض رقم الهاتف أو IMEI أو الملاحظات الداخلية.")}</p>
                  <p lang={locale} dir={isRtl ? "rtl" : "ltr"} className="m-0 mt-2 text-base leading-7 text-[var(--milon-muted)]">{locale === "ckb" ? "کۆدی تەواوی بەدواداچوون لە پسووڵەی وەرگرتن بنووسە، نەک ژمارەی کورتی پسووڵە. کۆدەکە بە خۆی بەس نییە؛ دوا 4 ژمارەی تەلەفۆنی کاتی وەرگرتن پێویستە." : text("أدخل رمز التتبع الكامل المطبوع في إيصال الاستلام، وليس رقم الإيصال المختصر. الرمز وحده لا يكفي؛ يلزم آخر 4 أرقام من هاتف الاستلام.", "Enter the full tracking ID printed on your intake receipt, not the shortened receipt number. The ID alone is not enough; the last 4 intake phone digits are required.")}</p>
                </div>
              </div>
              {sessionExpired && <p className="milon-v8-state milon-v8-status--warning mb-4" role="status">{text("انتهت جلسة التتبع، أعد التحقق", "Your tracking session expired. Verify again.")}</p>}
              <form className="grid gap-5" aria-busy={verify.isPending} aria-describedby={verify.error ? "repair-verification-error" : "repair-tracking-help"} onSubmit={(event) => { event.preventDefault(); if (verify.isPending) return; verify.mutate({ repairId: repairId.trim(), phoneSuffix }); }}>
                <div className="grid gap-2">
                  <Label htmlFor="repair-tracking-id" className="font-bold text-[var(--milon-ink)]">{locale === "ckb" ? "کۆدی تەواوی بەدواداچوون" : text("رمز التتبع الكامل", "Full tracking ID")}</Label>
                  <Input id="repair-tracking-id" name="repairId" dir="ltr" autoComplete="off" value={repairId} onChange={(event) => setRepairId(event.target.value)} placeholder={locale === "ckb" ? "کۆدی تەواوی چاپکراو لە پسووڵەی وەرگرتن" : text("الرمز الكامل المطبوع في إيصال الاستلام", "Full ID printed on your intake receipt")} required minLength={8} maxLength={64} readOnly={verify.isPending} aria-describedby="repair-tracking-help" className="min-h-12 min-w-0 bg-[var(--milon-surface)] text-base" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="repair-tracking-phone-suffix" className="font-bold text-[var(--milon-ink)]">{text("آخر 4 أرقام من الهاتف", "Last 4 phone digits")}</Label>
                  <Input id="repair-tracking-phone-suffix" name="phoneSuffix" dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={phoneSuffix} onChange={(event) => setPhoneSuffix(normalizePhoneDigits(event.target.value))} placeholder="4567" required pattern="[0-9]{4}" readOnly={verify.isPending} aria-describedby="repair-tracking-help" className="min-h-12 min-w-0 bg-[var(--milon-surface)] text-base" />
                </div>
                {verify.error && <p id="repair-verification-error" role="alert" className="milon-v8-state milon-v8-status--danger m-0 break-words text-base leading-7">{verify.error.message}</p>}
                <Button type="submit" size="lg" disabled={verify.isPending || repairId.trim().length < 8 || phoneSuffix.length !== 4} className="counter-action-primary h-12 w-full sm:w-auto sm:min-w-52">
                  {verify.isPending ? <Spinner className="me-2 h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="me-2 h-4 w-4" aria-hidden="true" />} {verify.isPending ? text("جارٍ التحقق…", "Verifying…") : text("عرض الحالة", "View status")}
                </Button>
              </form>
            </CounterPanel>
          ) : view.isLoading ? (
            <CounterPanel className="milon-v8-panel">
              <div className="milon-v8-state grid min-h-40 place-items-center text-center" role="status" aria-live="polite" aria-busy="true">
                <div>
                  <Spinner className="mx-auto h-7 w-7" aria-hidden="true" />
                  <p className="mt-3 text-base text-[var(--milon-muted)]">{text("جاري تحميل حالة الطلب…", "Loading your request status…")}</p>
                </div>
              </div>
            </CounterPanel>
          ) : view.error || !view.data ? (
            <CounterPanel className="milon-v8-panel" title={text("تعذر تحميل حالة الطلب", "Unable to load request status")}>
              <div className="grid gap-4" role="alert">
                <p className="milon-v8-state milon-v8-status--danger m-0 break-words border-s-2 border-[var(--milon-danger)] bg-[var(--milon-surface)] px-3 py-3 text-base leading-7">{view.error?.message || text("تعذر تحميل حالة الطلب", "Unable to load request status")}</p>
                <div>
                  <Button variant="outline" onClick={resetSession} className="counter-action-secondary min-h-11">{text("إعادة التحقق", "Verify again")}</Button>
                </div>
              </div>
            </CounterPanel>
          ) : (
            <div className="space-y-4">
              <CounterPanel className="milon-v8-panel"
                title={text("حالة الطلب", "Request status")}
                actions={<span className="counter-status milon-v8-status--neutral"><Clock3 className="h-4 w-4" aria-hidden="true" /> {text("الحالة الحالية", "Current status")}</span>}
              >
                <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="min-w-0">
                    <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2 text-base text-[var(--milon-muted)]"><Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" /><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{view.data.deviceModel}</bdi><span aria-hidden="true">•</span><bdi dir="ltr" className="counter-num min-w-0 [overflow-wrap:anywhere]">{view.data.repairReference}</bdi></div>
                    {language === "en" && <p className="m-0 mb-1 text-base text-[var(--milon-muted)]">Repair status provided in Arabic:</p>}
                    <p lang="ar" dir="auto" className="m-0 break-words text-2xl font-black text-[var(--milon-ink)]">{view.data.statusLabel}</p>
                    {view.data.expectedCompletionDate && <p className="mt-2 text-base text-[var(--milon-muted)]">{text("الموعد المتوقع:", "Expected completion:")} <strong className="counter-num text-[var(--milon-ink)]"><bdi>{formatDate(view.data.expectedCompletionDate, locale)}</bdi></strong></p>}
                    {view.dataUpdatedAt > 0 && <p className="mt-2 text-base text-[var(--milon-muted)]">{text("آخر قراءة:", "Last retrieved:")} <bdi className="counter-num">{formatDate(view.dataUpdatedAt, locale)}</bdi></p>}
                  </div>
                  <div className="grid h-16 w-16 place-items-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] text-[var(--milon-muted)]"><Clock3 className="h-7 w-7" aria-hidden="true" /></div>
                </div>
              </CounterPanel>

              {view.data.estimate && (
                <CounterPanel className="milon-v8-panel"
                  title={<span className="flex flex-wrap items-center gap-2"><FileCheck2 className="h-5 w-5 text-[var(--milon-action)]" aria-hidden="true" /> {text("عرض السعر رقم", "Estimate version")} <bdi className="counter-num">{view.data.estimate.version}</bdi></span>}
                >
                  <div className="space-y-4">
                    <p className={`counter-status ${estimateStatusClass}`}><EstimateStatusIcon className="h-5 w-5 shrink-0" aria-hidden="true" /><span dir="auto">{estimateStatusText}</span></p>
                    <p dir="auto" className="m-0 break-words leading-7 text-[var(--milon-ink)]">{view.data.estimate.scopeSummary}</p>
                    <dl className="grid rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-base sm:grid-cols-3">
                      <div className="grid min-w-0 gap-1 border-b border-[var(--milon-line)] p-4 sm:border-b-0 sm:border-e">
                        <dt className="text-[var(--milon-muted)]">{text("الإجمالي", "Total")}</dt>
                        <dd className="counter-num milon-v8-number m-0 flex flex-wrap items-baseline gap-x-2 text-xl font-black text-[var(--milon-ink)]"><bdi dir="ltr">{view.data.estimate.totalAmount.toLocaleString("en-US")}</bdi><span>{text("د.ع", "IQD")}</span></dd>
                      </div>
                      <div className="grid min-w-0 gap-1 border-b border-[var(--milon-line)] p-4 sm:border-b-0 sm:border-e">
                        <dt className="text-[var(--milon-muted)]">{text("الصلاحية", "Valid until")}</dt>
                        <dd className="counter-num m-0 font-bold text-[var(--milon-ink)]"><bdi>{formatDate(view.data.estimate.validUntil, locale)}</bdi></dd>
                      </div>
                      <div className="grid min-w-0 gap-1 p-4">
                        <dt className="text-[var(--milon-muted)]">{text("المدة المتوقعة", "Expected duration")}</dt>
                        <dd className="counter-num m-0 font-bold text-[var(--milon-ink)]"><bdi>{view.data.estimate.expectedDurationDays}</bdi> {text("يوم", "days")}</dd>
                      </div>
                    </dl>
                    {view.data.estimate.status === "sent" && (
                      <CounterToolbar label={text("اتخاذ قرار بشأن عرض السعر", "Decide on this estimate")} className="milon-v8-toolbar grid items-stretch gap-3">
                        <div className="grid gap-2" aria-busy={decide.isPending}>
                          <Label htmlFor="repair-estimate-rejection-reason" className="font-bold text-[var(--milon-ink)]">{text("سبب الرفض عند عدم الموافقة", "Reason if rejecting the estimate")}</Label>
                          <Textarea id="repair-estimate-rejection-reason" name="rejectionReason" value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} placeholder={text("سبب الرفض (مطلوب عند الرفض)", "Rejection reason (required to reject)")} maxLength={1000} readOnly={decide.isPending} aria-describedby={decide.error ? "repair-rejection-help repair-decision-error" : "repair-rejection-help"} className="min-h-24 bg-[var(--milon-surface)] text-base" />
                          <p id="repair-rejection-help" className="m-0 text-base leading-7 text-[var(--milon-muted)]">{text("للرفض، أدخل سببًا من 3 محارف على الأقل بعد إزالة المسافات الطرفية.", "To reject, enter at least 3 characters excluding leading and trailing spaces.")}</p>
                        </div>
                        {decide.error && <p id="repair-decision-error" role="alert" className="milon-v8-state milon-v8-status--danger m-0 break-words text-base leading-7">{decide.error.message}</p>}
                        {decide.isPending && <p role="status" className="milon-v8-state m-0 text-base text-[var(--milon-muted)]">{text("جارٍ تسجيل القرار وتحديث الحالة…", "Recording your decision and updating the status…")}</p>}
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Button disabled={decide.isPending} onClick={() => decide.mutate({ token, estimateId: view.data.estimate!.id, decision: "approved" })} className="counter-action-primary min-h-12 h-auto py-3"><CheckCircle2 className="me-2 h-5 w-5 shrink-0" aria-hidden="true" /> {text("الموافقة على العرض", "Approve estimate")}</Button>
                          <Button disabled={decide.isPending || rejectionReason.trim().length < 3} variant="outline" onClick={() => decide.mutate({ token, estimateId: view.data.estimate!.id, decision: "rejected", rejectionReason: rejectionReason.trim() })} className="min-h-12 h-auto border-[var(--milon-danger)] bg-[var(--milon-surface)] py-3 text-[var(--milon-danger)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-danger)]"><XCircle className="me-2 h-5 w-5 shrink-0" aria-hidden="true" /> {text("رفض العرض", "Reject estimate")}</Button>
                        </div>
                      </CounterToolbar>
                    )}
                  </div>
                </CounterPanel>
              )}

              <CounterPanel className="milon-v8-panel" title={text("سجل التقدم", "Progress history")}>
                {view.data.timeline.length === 0 ? <p className="m-0 text-base text-[var(--milon-muted)]">{text("ستظهر تحديثات الطلب هنا عند تقدم العمل.", "Request updates will appear here as work progresses.")}</p> : (
                  <ol className="m-0 space-y-0 p-0">
                    {view.data.timeline.map((item, index) => <li key={`${item.label}-${String(item.occurredAt)}`} className="relative flex min-w-0 gap-4 pb-6 last:pb-0"><span aria-hidden="true" className="relative z-10 mt-1 h-3 w-3 shrink-0 rounded-full border border-[var(--milon-action)] bg-[var(--milon-selected)]" />{index < view.data.timeline.length - 1 && <span aria-hidden="true" className="absolute start-[5px] top-4 h-full w-px bg-[var(--milon-line)]" />}<div className="min-w-0"><p lang="ar" dir="auto" className="m-0 break-words font-bold text-[var(--milon-ink)]">{item.label}</p><p className="counter-num mt-1 text-base text-[var(--milon-muted)]"><bdi>{formatDate(item.occurredAt, locale)}</bdi></p></div></li>)}
                  </ol>
                )}
              </CounterPanel>
              <CounterToolbar label={text("خيارات المتابعة", "Tracking options")} className="milon-v8-toolbar justify-center sm:justify-end">
                <Button variant="ghost" onClick={resetSession} disabled={decide.isPending} className="counter-action-secondary min-h-11">{text("متابعة طلب آخر", "Track another request")}</Button>
              </CounterToolbar>
            </div>
          )}
        </CounterPage>
      </div>
    </main>
  );
}

export default function RepairTracking() {
  return <PublicLocaleProvider><RepairTrackingContent /></PublicLocaleProvider>;
}
