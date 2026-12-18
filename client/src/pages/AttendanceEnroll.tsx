import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Public employee device enrollment (single-use link from the store owner).
 * Flow ported from Dawam client/src/pages/Enroll.tsx (x97-bit/dawam @082ab22):
 * intro + consent -> reference face (frontal + random head turn, checked by the server
 * BEFORE any passkey exists) -> Face ID / fingerprint passkey on this phone -> done.
 */
import "@/styles/public-secondary.css";
import { useEffect, useRef, useState } from "react";
import { useParams } from "wouter";
import { DirectionProvider } from "@radix-ui/react-direction";
import { AlertTriangle, CheckCircle2, ExternalLink, Fingerprint, Loader2, MapPin, ScanFace, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { FaceCapture, type FaceFrames } from "@/components/attendance/FaceCapture";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { biometricName, biometricSupport, deviceLabel, doRegistration, isInIframe, webOrigin } from "@/lib/attendance/device";
import { attendanceErrMsg } from "@/lib/attendance/format";
import { trpc } from "@/lib/trpc";
import type { LivenessAction } from "@shared/attendance/engine/face";

type Step = "intro" | "photo" | "biometric" | "done";

const STATE_TEXT: Record<string, { title: [string, string]; body: [string, string] }> = {
  used: { title: ["تم استخدام الرابط", "Link already used"], body: ["هذا الرابط استُخدم لتسجيل جهاز مسبقاً. إذا غيّرت جوالك اطلب رابطاً جديداً من صاحب المتجر.", "This link has already registered a device. If you changed your phone, ask the store owner for a new link."] },
  expired: { title: ["انتهت صلاحية الرابط", "Link expired"], body: ["روابط التسجيل صالحة 24 ساعة فقط. اطلب رابطاً جديداً من صاحب المتجر.", "Enrollment links are valid for 24 hours. Ask the store owner for a new link."] },
  revoked: { title: ["أُلغي هذا الرابط", "Link revoked"], body: ["صاحب المتجر أنشأ رابطاً أحدث أو ألغى التسجيل. اطلب الرابط الجديد.", "The store owner created a newer link or cancelled enrollment. Ask for the new link."] },
  invalid: { title: ["الرابط غير صالح", "Invalid link"], body: ["تأكد أنك فتحت الرابط كاملاً كما وصلك، أو اطلب رابطاً جديداً.", "Open the complete link as it was sent to you, or ask for a new one."] },
};

function Shell({ children }: { children: React.ReactNode }) {
  const { locale, isRtl, setLanguage, text } = usePublicLocale();
  const direction = isRtl ? "rtl" : "ltr";
  return (
    <DirectionProvider dir={direction}>
      <div data-milon-page="AttendanceEnroll" className="milon-v8-page min-h-dvh bg-[var(--milon-ground)] text-[var(--milon-ink)]" dir={direction} lang={locale}>
        <main className="mx-auto min-h-dvh w-full max-w-md px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5 sm:pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <CounterPage page="attendance-enroll" className="flex min-h-[calc(100dvh-2rem)] flex-col sm:min-h-[calc(100dvh-3rem)]">
            <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] px-3 py-2.5 sm:px-4" aria-label={text("رأس تسجيل جهاز البصمة", "Attendance device enrollment header")}>
              <MilonBrand compact />
              <div className="flex flex-wrap items-center gap-2">
                <span className="counter-status border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)]">{text("تفعيل البصمة", "Device enrollment")}</span>
                <LanguageChoice locale={locale} onChange={setLanguage} className="counter-action-secondary min-h-11 rounded-md px-3 text-sm font-medium" label={text("لغة الموقع", "Site language")} />
              </div>
            </header>
            {children}
          </CounterPage>
        </main>
      </div>
    </DirectionProvider>
  );
}

function Notice({ tone = "warn", children }: { tone?: "warn" | "error" | "ok"; children: React.ReactNode }) {
  const cls = tone === "error" ? "milon-v8-status--danger" : tone === "ok" ? "milon-v8-status--success" : "milon-v8-status--warning";
  return <div role={tone === "error" ? "alert" : "status"} className={`milon-v8-state rounded-xl border p-4 text-base font-semibold leading-relaxed ${cls}`}>{children}</div>;
}

export default function AttendanceEnroll() {
  return <PublicLocaleProvider><AttendanceEnrollContent /></PublicLocaleProvider>;
}

function AttendanceEnrollContent() {
  const uiCopy = useDisplayCopy();
  const { language, text } = usePublicLocale();
  const { token = "" } = useParams<{ token: string }>();
  const validToken = /^[A-Za-z0-9_-]{20,128}$/.test(token);
  const info = trpc.attendance.enroll.info.useQuery({ token }, { retry: false, enabled: validToken, refetchOnWindowFocus: false });
  const begin = trpc.attendance.enroll.begin.useMutation();
  const finish = trpc.attendance.enroll.finish.useMutation();
  const faceChallenge = trpc.attendance.enroll.faceChallenge.useMutation();
  const checkFace = trpc.attendance.enroll.checkFace.useMutation();

  const [step, setStep] = useState<Step>("intro");
  const [frames, setFrames] = useState<FaceFrames | null>(null);
  const [liveness, setLiveness] = useState<{ token: string; action: LivenessAction } | null>(null);
  const [faceError, setFaceError] = useState<string | null>(null);
  const [captureKey, setCaptureKey] = useState(0);
  const [prepared, setPrepared] = useState<{ challengeId: string; options: unknown; at: number } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const preparingRef = useRef(false);
  const stageTitleRef = useRef<HTMLSpanElement>(null);
  const previousStepRef = useRef<Step>("intro");
  const [needsNewTap, setNeedsNewTap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [support, setSupport] = useState<{ supported: boolean; platform: boolean } | null>(null);
  const [result, setResult] = useState<{ employeeName: string; face: boolean } | null>(null);
  const iframe = isInIframe();
  const data = info.data && info.data.state === "valid" ? info.data : null;
  const faceRequired = Boolean(data?.faceRequired);
  const needLiveness = Boolean(data?.liveness);
  const photo = frames?.frontal ?? null;
  const rawBiometricName = biometricName();
  const biometricLabel = rawBiometricName === "بصمة الوجه أو الإصبع" ? text(rawBiometricName, "face or fingerprint verification") : rawBiometricName === "التحقق الحيوي" ? text(rawBiometricName, "biometric verification") : rawBiometricName;

  useEffect(() => {
    void biometricSupport().then(setSupport);
  }, []);

  useEffect(() => {
    if (previousStepRef.current !== step) stageTitleRef.current?.focus({ preventScroll: true });
    previousStepRef.current = step;
  }, [step]);

  // A fresh head-turn challenge every time the camera step (re)starts.
  useEffect(() => {
    if (step !== "photo" || !needLiveness || frames) return;
    let cancelled = false;
    setLiveness(null);
    faceChallenge.mutateAsync({ token })
      .then(c => { if (!cancelled) setLiveness({ token: c.token, action: c.action }); })
      .catch(e => { if (!cancelled) setFaceError(attendanceErrMsg(e)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, captureKey, needLiveness]);

  // Registration options are fetched before the tap so the passkey prompt runs inside the user gesture.
  const prepare = async (keepError = false) => {
    if (preparingRef.current) return false;
    preparingRef.current = true;
    setPreparing(true);
    if (!keepError) setError(null);
    try {
      const b = await begin.mutateAsync({ token, origin: webOrigin() });
      setPrepared({ challengeId: b.challengeId, options: b.options, at: Date.now() });
      return true;
    } catch (e) {
      setError(attendanceErrMsg(e));
      return false;
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
  };

  useEffect(() => {
    if (step === "biometric" && !prepared) void prepare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const retake = () => {
    checkFace.reset();
    setFrames(null);
    setFaceError(null);
    setCaptureKey(k => k + 1);
  };

  const returnToConsent = () => {
    checkFace.reset();
    setFrames(null);
    setLiveness(null);
    setFaceError(null);
    setPrepared(null);
    setNeedsNewTap(false);
    setError(null);
    setConsent(false);
    setCaptureKey(k => k + 1);
    setStep("intro");
  };

  const onCaptured = async (f: FaceFrames) => {
    setFrames(f);
    setFaceError(null);
    if (!faceRequired) return;
    try {
      await checkFace.mutateAsync({ token, photo: f.frontal, turned: f.challenge, livenessToken: liveness?.token ?? null });
    } catch (e) {
      setFaceError(attendanceErrMsg(e));
    }
  };

  const activate = async () => {
    if (!prepared) return;
    if (Date.now() - prepared.at > 100_000) {
      setPrepared(null);
      if (await prepare()) setNeedsNewTap(true);
      return;
    }
    setBusy(true);
    setNeedsNewTap(false);
    setError(null);
    try {
      const { challengeId, response } = await doRegistration(prepared);
      const r = await finish.mutateAsync({
        token,
        challengeId,
        response: response as never,
        biometricConsent: consent,
        photo: faceRequired ? photo : null,
        turned: faceRequired ? frames?.challenge ?? null : null,
        livenessToken: liveness?.token ?? null,
        label: deviceLabel(),
      });
      setResult({ employeeName: r.employeeName, face: r.face });
      setStep("done");
    } catch (e) {
      setError(attendanceErrMsg(e));
      setPrepared(null);
      void prepare(true); // new single-use challenge for the retry; keep the reason visible
    } finally {
      setBusy(false);
    }
  };

  if (!validToken) {
    return (
      <Shell>
        <CounterPanel className="milon-v8-panel milon-v8-state mt-8 text-center">
          <AlertTriangle className="mx-auto size-11 text-[var(--milon-warning)]" aria-hidden="true" />
          <h1 className="milon-v8-title mt-4 text-2xl font-extrabold">{text(...STATE_TEXT.invalid.title)}</h1>
          <p className="milon-v8-muted mt-2 text-base font-medium leading-relaxed">{text(...STATE_TEXT.invalid.body)}</p>
        </CounterPanel>
      </Shell>
    );
  }

  if (info.isLoading) {
    return (
      <Shell>
        <CounterPanel className="milon-v8-panel milon-v8-state mt-8">
          <div className="flex flex-1 items-center justify-center gap-3 py-16" role="status" aria-live="polite" aria-busy="true">
            <Loader2 className="size-7 animate-spin text-[var(--milon-action)] motion-reduce:animate-none" aria-hidden="true" />
            <span className="text-base font-semibold">{text("جارٍ التحقق من الرابط", "Checking enrollment link")}</span>
          </div>
        </CounterPanel>
      </Shell>
    );
  }

  if (info.error || !info.data || info.data.state !== "valid") {
    const s = info.data && info.data.state !== "valid" ? STATE_TEXT[info.data.state] ?? STATE_TEXT.invalid : null;
    return (
      <Shell>
        <CounterPanel className="milon-v8-panel milon-v8-state mt-8 text-center">
          <AlertTriangle className="mx-auto size-11 text-[var(--milon-warning)]" aria-hidden="true" />
          <h1 className="milon-v8-title mt-4 text-2xl font-extrabold">{s ? text(...s.title) : text("تعذّر فتح الرابط", "Unable to open link")}</h1>
          <p className="milon-v8-muted mt-2 break-words text-base font-medium leading-relaxed">{s ? text(...s.body) : <span lang="ar" dir="auto">{attendanceErrMsg(info.error)}</span>}</p>
          {!s ? <Button variant="outline" className="counter-action-secondary mt-6 min-h-12" disabled={info.isFetching} onClick={() => void info.refetch()}>{info.isFetching ? text("جارٍ إعادة المحاولة…", "Retrying…") : text("إعادة المحاولة", "Retry")}</Button> : null}
        </CounterPanel>
      </Shell>
    );
  }

  if (step === "done" && result) {
    return (
      <Shell>
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("اكتمل التسجيل", "Enrollment complete")}
          title={<span ref={stageTitleRef} tabIndex={-1}>{text("تم ربط جوالك", "Your phone is linked")}</span>}
          subtitle={<>{text("أهلاً", "Welcome")} <bdi className="break-words">{result.employeeName}</bdi>. {text("من الآن تسجّل حضورك وانصرافك من هذا الجوال فقط باستخدام", "You can now check in and out using this phone only with")} <bdi>{biometricLabel}</bdi>{result.face ? text(" مع صورة الوجه", " and a face photo") : ""}{text("، وأنت داخل المتجر.", ", while inside the store.")}</>}
          icon={CheckCircle2}
        />
        <CounterPanel className="milon-v8-panel" title={text("الخطوات التالية", "Next steps")}>
          <ol className="space-y-3 text-start text-base font-semibold leading-relaxed text-[var(--milon-ink)]">
            <li className="border-b border-[var(--milon-line)] pb-3"><span className="counter-num milon-v8-number me-2 font-extrabold">1.</span>{text("سجّل الدخول إلى ميلون بحسابك من هذا الجوال.", "Sign in to Milon with your account on this phone.")}</li>
            <li className="border-b border-[var(--milon-line)] pb-3"><span className="counter-num milon-v8-number me-2 font-extrabold">2.</span>{text("افتح «بصمة الحضور» واضغط زر الحضور عند وصولك والانصراف عند خروجك.", "Open Attendance and check in when you arrive, then check out when you leave.")}</li>
            <li><span className="counter-num milon-v8-number me-2 font-extrabold">3.</span>{text("للوصول السريع: أضف الصفحة إلى الشاشة الرئيسية من قائمة المشاركة في المتصفح.", "For quick access, add the page to your home screen from the browser share menu.")}</li>
          </ol>
          <Button className="counter-action-primary mt-5 min-h-12 w-full text-base" onClick={() => window.location.assign("/login?next=%2Fattendance")}>
            {text("فتح بصمة الحضور", "Open attendance")}
          </Button>
        </CounterPanel>
      </Shell>
    );
  }

  const visibleSteps: Step[] = faceRequired ? ["intro", "photo", "biometric"] : ["intro", "biometric"];
  const activeIndex = visibleSteps.indexOf(step);
  const stageTitle = (arabic: string, english: string) => <span ref={stageTitleRef} tabIndex={-1} className="milon-v8-section-title">{text(arabic, english)}</span>;

  return (
    <Shell>
      <CounterPageHeader
        className="milon-v8-title"
        eyebrow={<bdi className="break-words">{data?.storeName}</bdi>}
        title={<bdi className="break-words">{data?.employeeName}</bdi>}
        subtitle={text("تسجيل جهاز البصمة الشخصي للحضور والانصراف", "Register your personal device for attendance")}
        icon={Fingerprint}
        actions={<span className="counter-status border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)]">{text(uiCopy`المرحلة ${activeIndex + 1} من ${visibleSteps.length}`, `Step ${activeIndex + 1} of ${visibleSteps.length}`)}</span>}
      />

      <CounterToolbar className="milon-v8-toolbar" label={text("خطوات تسجيل جهاز البصمة", "Attendance device enrollment steps")}>
        <ol className={`grid w-full rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] ${faceRequired ? "grid-cols-3" : "grid-cols-2"}`} aria-label={text("خطوات التسجيل", "Enrollment steps")}>
          {visibleSteps.map((s, i) => {
            const active = activeIndex === i;
            const doneStep = activeIndex > i;
            const label = s === "intro" ? text("الموافقة", "Consent") : s === "photo" ? text("الوجه", "Face") : text("التحقق الحيوي", "Biometrics");
            return (
              <li
                key={s}
                aria-current={active ? "step" : undefined}
                className={`min-w-0 break-words px-2 py-3 text-center text-sm font-extrabold ${i > 0 ? "border-s border-[var(--milon-line)]" : ""} ${active ? "bg-[var(--milon-selected)] text-[var(--milon-ink)]" : doneStep ? "milon-v8-status--success" : "text-[var(--milon-muted)]"}`}
              >
                <span className="counter-num milon-v8-number me-1">{i + 1}</span>{label}
              </li>
            );
          })}
        </ol>
      </CounterToolbar>

      {iframe ? (
        <Notice>
          <span className="flex items-center gap-2 font-extrabold"><ExternalLink className="size-5 shrink-0" aria-hidden="true" />{text("افتح الرابط مباشرة", "Open the link directly")}</span>
          <span className="mt-1 block">{text("التحقق الحيوي لا يعمل داخل نافذة مضمّنة. افتح هذا الرابط في Safari على iPhone أو Chrome على Android.", "Biometric verification does not work in an embedded window. Open this link in Safari on iPhone or Chrome on Android.")}</span>
        </Notice>
      ) : !support ? (
        <p className="milon-v8-muted flex items-center gap-2 text-base" role="status"><Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{text("جارٍ فحص دعم التحقق الحيوي…", "Checking biometric support…")}</p>
      ) : !support.platform ? (
        <Notice>{text("هذا الجهاز أو المتصفح لا يدعم", "This device or browser does not support")} <bdi>{biometricLabel}</bdi>{text(" للمواقع. استخدم Safari على iPhone أو Chrome على Android وتأكد أن قفل الشاشة مفعّل.", " for websites. Use Safari on iPhone or Chrome on Android and make sure screen lock is enabled.")}</Notice>
      ) : null}

      {step === "intro" ? (
        <CounterPanel className="milon-v8-panel" title={stageTitle("الموافقة والخصوصية", "Consent and privacy")}>
          {language === "en" ? <p className="milon-v8-muted mb-4 text-base">Privacy information and the consent statement below are available in Arabic.</p> : null}
          <div className="divide-y divide-[var(--milon-line)]" lang="ar" dir="rtl">
            {[
              { icon: <Fingerprint className="size-5" aria-hidden="true" />, t: `يُطلب منك ${biometricName()} عند كل بصمة`, d: "البصمة لا تغادر جوالك. الخادم يستلم توقيعاً رقمياً فقط يثبت أنك صاحب الجهاز." },
              { icon: <ShieldCheck className="size-5" aria-hidden="true" />, t: "جوال واحد لكل موظف", d: "هذا الجوال يصبح جهازك الوحيد المعتمد. تسجيل جوال جديد يلغي القديم تلقائياً." },
              { icon: <MapPin className="size-5" aria-hidden="true" />, t: "الموقع لحظة البصمة فقط", d: "لا يوجد تتبع. يُقرأ موقعك عند الضغط على الزر فقط، والبصمة خارج المتجر تُرفض." },
            ].map(x => (
              <div key={x.t} className="flex gap-3 py-4 first:pt-0 last:pb-0">
                <span className="mt-0.5 shrink-0 text-[var(--milon-muted)]">{x.icon}</span>
                <div className="min-w-0">
                  <div className="font-extrabold text-[var(--milon-ink)]">{x.t}</div>
                  <div className="milon-v8-muted mt-1 text-base font-medium leading-relaxed">{x.d}</div>
                </div>
              </div>
            ))}
          </div>
          {faceRequired ? (
            <label htmlFor="att-consent" lang="ar" dir="rtl" className={`mt-5 flex cursor-pointer gap-3 rounded-xl border p-4 text-base leading-relaxed ${consent ? "border-[var(--milon-action)] bg-[var(--milon-selected)]" : "border-[var(--milon-line)] bg-[var(--milon-surface)]"}`}>
              <Checkbox id="att-consent" checked={consent} onCheckedChange={v => setConsent(v === true)} aria-describedby="att-consent-description" className="mt-0.5" />
              <span className="min-w-0">
                <span className="font-extrabold text-[var(--milon-ink)]">{uiCopy("أوافق على التقاط صورة مرجعية لوجهي")}</span>
                <span id="att-consent-description" className="milon-v8-muted mt-1 block font-medium">{uiCopy("وحفظ بصمة رقمية مشفّرة منها، تُستخدم فقط للتحقق من هويتي عند الحضور والانصراف، ويطّلع عليها صاحب المتجر فقط.")}</span>
              </span>
            </label>
          ) : null}
          <div className="mt-5 border-t border-[var(--milon-line)] pt-4">
            {faceRequired && !consent && !iframe ? <p id="att-start-reason" className="milon-v8-muted mb-3 text-base">{text("للمتابعة، وافق على النص أعلاه.", "To continue, accept the statement above.")}</p> : null}
            <Button
              className="counter-action-primary min-h-12 w-full text-base"
              disabled={iframe || (faceRequired && !consent)}
              aria-describedby={faceRequired && !consent && !iframe ? "att-start-reason" : undefined}
              onClick={() => setStep(faceRequired ? "photo" : "biometric")}
            >
              {text("ابدأ", "Start")}
            </Button>
          </div>
        </CounterPanel>
      ) : step === "photo" ? (
        <CounterPanel className="milon-v8-panel" title={stageTitle("بصمة الوجه", "Face verification")}>
          <p className="milon-v8-muted mb-5 text-base font-medium leading-relaxed">
            {text(uiCopy`انظر للكاميرا مباشرة في إضاءة جيدة، بدون نظارة شمسية أو كمامة${needLiveness ? uiCopy("، ثم أدر رأسك بالاتجاه المطلوب") : ""}.`, `Look directly at the camera in good lighting, without sunglasses or a mask${needLiveness ? ", then turn your head in the requested direction" : ""}.`)}
          </p>
          {photo ? (
            <div className="flex flex-col items-center">
              <img
                src={photo}
                alt={text("الصورة المرجعية لوجهك", "Your reference face photo")}
                className={`h-64 w-full max-w-xs rounded-xl border-2 object-cover ${faceError ? "border-[var(--milon-danger)]" : checkFace.isSuccess ? "border-[var(--milon-success)]" : "border-[var(--milon-warning)]"}`}
              />
              <div className="mt-4 w-full">
                {checkFace.isPending ? (
                  <p role="status" className="milon-v8-muted flex items-center justify-center gap-2 text-base font-semibold"><Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{text("جارٍ التحقق من الوجه…", "Verifying face…")}</p>
                ) : faceError ? (
                  <Notice tone="error"><span lang="ar" dir="auto">{faceError}</span></Notice>
                ) : checkFace.isSuccess ? (
                  <p role="status" className="flex items-center justify-center gap-2 text-base font-extrabold text-[var(--milon-success)]"><ScanFace className="size-5 shrink-0" aria-hidden="true" />{text(uiCopy`تم التحقق من الوجه${needLiveness ? uiCopy(" واختبار الحركة") : ""}`, `Face${needLiveness ? " and movement" : ""} verified`)}</p>
                ) : null}
              </div>
              <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                <Button variant="outline" className="counter-action-secondary min-h-12 whitespace-normal py-2 font-extrabold" onClick={retake} disabled={checkFace.isPending}>{text("إعادة الالتقاط", "Retake photo")}</Button>
                <Button
                  className="counter-action-primary min-h-12 whitespace-normal py-2 font-extrabold"
                  disabled={!checkFace.isSuccess || Boolean(faceError)}
                  onClick={() => setStep("biometric")}
                >
                  {text("متابعة", "Continue")}
                </Button>
              </div>
            </div>
          ) : needLiveness && !liveness ? (
            faceError ? (
              <div className="text-center">
                <Notice tone="error"><span lang="ar" dir="auto">{faceError}</span></Notice>
                <Button variant="outline" className="counter-action-secondary mt-4 min-h-11" onClick={retake}>{text("إعادة المحاولة", "Retry")}</Button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 py-16" role="status"><Loader2 className="size-6 animate-spin text-[var(--milon-action)] motion-reduce:animate-none" aria-hidden="true" /><span>{text("جارٍ التحضير", "Preparing face verification")}</span></div>
            )
          ) : (
            <div lang="ar" dir="rtl">
              {language === "en" ? <p lang="en" dir="ltr" className="milon-v8-muted mb-3 text-base">Live camera instructions are currently available in Arabic.</p> : null}
              <FaceCapture key={captureKey} liveness={needLiveness ? liveness?.action ?? null : null} onCaptured={f => void onCaptured(f)} />
            </div>
          )}
          <Button type="button" variant="outline" className="counter-action-secondary mt-4 min-h-11 w-full" disabled={checkFace.isPending} onClick={returnToConsent}>
            {text("العودة إلى الموافقة", "Back to consent")}
          </Button>
        </CounterPanel>
      ) : (
        <CounterPanel className="milon-v8-panel" title={stageTitle(`تفعيل ${biometricLabel}`, `Activate ${biometricLabel}`)}>
          <div className="text-center" aria-busy={preparing || busy}>
            <div className="mx-auto flex size-16 items-center justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-action)]">
              <Fingerprint className="size-8" aria-hidden="true" />
            </div>
            <p className="milon-v8-muted mt-4 text-base font-medium leading-relaxed">{text("اضغط الزر وأكّد بوجهك أو إصبعك. إذا سألك الجوال عن حفظ «مفتاح المرور» اختر «متابعة».", "Tap the button and confirm with your face or fingerprint. If your phone asks to save a passkey, choose Continue.")}</p>
            {error ? <div id="att-activation-error" className="mt-4 break-words text-start"><Notice tone="error"><span lang="ar" dir="auto">{error}</span></Notice></div> : null}
            <p id="att-activation-state" className="milon-v8-muted mt-4 text-base font-semibold" role="status" aria-live="polite">
              {busy ? text("جارٍ تفعيل جهاز البصمة…", "Activating your attendance device…") : preparing ? text("جارٍ تجهيز التحقق…", "Preparing verification…") : !prepared ? text("تعذّر تجهيز التحقق. أعد التجهيز للمتابعة.", "Verification could not be prepared. Retry preparation to continue.") : needsNewTap ? text("تم تجديد التحقق. اضغط «تفعيل الآن» مرة أخرى لفتح التحقق على جوالك.", "Verification has been refreshed. Tap Activate now again to open verification on your phone.") : text("التحقق جاهز. اضغط «تفعيل الآن» للمتابعة.", "Verification is ready. Tap Activate now to continue.")}
            </p>
            {!prepared && !preparing && !busy ? (
              <Button variant="outline" className="counter-action-secondary mt-4 min-h-12 w-full whitespace-normal py-2 text-base" disabled={iframe} onClick={() => void prepare()}>{text("إعادة تجهيز التحقق", "Retry verification preparation")}</Button>
            ) : null}
            <Button
              className="counter-action-primary mt-6 min-h-12 w-full gap-2 text-base"
              disabled={!prepared || preparing || busy || iframe}
              aria-describedby={`att-activation-state${error ? " att-activation-error" : ""}`}
              onClick={() => void activate()}
            >
              {busy || preparing ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Fingerprint className="size-5" aria-hidden="true" />}{busy ? text("جارٍ التفعيل…", "Activating…") : preparing ? text("جارٍ التجهيز…", "Preparing…") : text("تفعيل الآن", "Activate now")}
            </Button>
            {faceRequired ? (
              <Button variant="ghost" className="counter-action-secondary mt-2 min-h-11 w-full whitespace-normal py-2 font-extrabold" disabled={busy || preparing} onClick={() => { setStep("photo"); retake(); }}>
                {text("العودة لصورة الوجه", "Back to face photo")}
              </Button>
            ) : null}
          </div>
        </CounterPanel>
      )}
    </Shell>
  );
}
