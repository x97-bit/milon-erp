import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Employee smart punch (/attendance) — flow ported from Dawam client/src/pages/app/Home.tsx (x97-bit/dawam @082ab22).
 * Order: tap -> passkey options prepared + head-turn challenge -> best GPS fix (inside the store only)
 * -> live face capture (frontal + random head turn) -> Face ID / fingerprint from a tap -> server decides.
 * The server re-checks everything (passkey, server time, accuracy, fence, liveness, face match);
 * the client checks only exist to give the employee an early, clear answer.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle, CalendarDays, CheckCircle2, Clock3, Fingerprint, Loader2, LogIn, LogOut, MapPin, RefreshCw, ScanFace, ShieldCheck, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { FaceCapture, type FaceFrames } from "@/components/attendance/FaceCapture";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { bestLocation, biometricName, doAuthentication, haversine, isInIframe, webOrigin, type Fix } from "@/lib/attendance/device";
import { loadFaceDetector } from "@/lib/attendance/faceDetect";
import {
  attendanceClock, attendanceDayLabel, attendanceDistance, attendanceDuration, attendanceErrMsg, attendanceTime,
} from "@/lib/attendance/format";
import { trpc } from "@/lib/trpc";
import type { LivenessAction } from "@shared/attendance/engine/face";

type Phase = "locating" | "outside" | "face" | "confirm" | "submitting" | "result" | "error";
type Prepared = { challengeId: string; options: unknown; at: number };
type PunchResult = { kind: "in" | "out"; serverTime: number; distanceM: number; faceResult: string | null; syncPending: boolean };

const STATUS_TONE: Record<string, string> = {
  present: "milon-v8-status--success border-[var(--counter-success)] bg-[var(--counter-success)]/10 text-[var(--counter-success)]",
  in_progress: "milon-v8-status--success border-[var(--counter-success)] bg-[var(--counter-success)]/10 text-[var(--counter-success)]",
  absent: "milon-v8-status--danger border-[var(--counter-danger)] bg-[var(--counter-danger)]/10 text-[var(--counter-danger)]",
  missing_out: "milon-v8-status--warning border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]",
  upcoming: "milon-v8-status--neutral border-[var(--counter-line)] bg-[var(--counter-selected)] text-[var(--counter-navy)]",
};
const FALLBACK_STATUS_TONE = "milon-v8-status--neutral border-[var(--counter-line)] bg-[var(--counter-selected)] text-[var(--counter-navy)]";
// Display labels only: status codes and the server's Arabic labels remain unchanged.
const STATUS_EN: Record<string, string> = {
  present: "Present", absent: "Absent", leave: "Leave", holiday: "Public holiday", weekend: "Weekly day off",
  missing_out: "Missing check-out", in_progress: "On duty", upcoming: "Not started", no_shift: "No shift",
  not_employed: "Outside employment period", untracked: "Before tracking began",
};

function AttendancePage({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  // CounterPage has no DOM-props API; metadata belongs on this presentation-only wrapper.
  return (
    <div data-milon-page="AttendancePunch" className={`milon-v8-page mx-auto min-w-0 ${narrow ? "max-w-3xl" : "max-w-5xl"}`}>
      <CounterPage page="attendance-punch">{children}</CounterPage>
    </div>
  );
}

function currentMonth(serverNow: number | undefined) {
  const d = new Date(serverNow ?? Date.now());
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit" }).formatToParts(d);
  return `${parts.find(p => p.type === "year")?.value}-${parts.find(p => p.type === "month")?.value}`;
}

/** Ticks a clock from the server time so the screen never shows the phone's own time. */
function useServerClock(serverNow: number | undefined, fetchedAt: number) {
  const [now, setNow] = useState(() => serverNow ?? Date.now());
  useEffect(() => {
    if (!serverNow) return;
    const offset = serverNow - fetchedAt;
    setNow(Date.now() + offset);
    const id = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(id);
  }, [serverNow, fetchedAt]);
  return now;
}

export default function AttendancePunch() {
  const uiCopy = useDisplayCopy();
  const { language, text } = useWorkspaceLanguage();
  const englishTime = useMemo(() => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit", hour12: true }), []);
  const englishDay = useMemo(() => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baghdad", weekday: "long", day: "numeric", month: "long" }), []);
  const timeLabel = (ms: number | null | undefined) => language === "ar" || ms === null || ms === undefined || !Number.isFinite(ms)
    ? attendanceTime(ms) : englishTime.format(new Date(ms));
  const dayLabel = (date: string) => {
    if (language === "ar") return attendanceDayLabel(date);
    const [y, m, d] = date.split("-").map(Number);
    return y && m && d ? englishDay.format(new Date(Date.UTC(y, m - 1, d, 9))) : date;
  };
  // Reuse the established helpers' numbers/rounding; translate only their display units.
  const clockLabel = (clock: string | null | undefined) => language === "ar" ? attendanceClock(clock) : attendanceClock(clock).replace(/ ص$/, " AM").replace(/ م$/, " PM");
  const durationLabel = (minutes: number | null | undefined) => language === "ar" ? attendanceDuration(minutes) : attendanceDuration(minutes).replace(/ س/g, " h").replace(/ د/g, " min");
  const distanceLabel = (meters: number | null | undefined) => language === "ar" ? attendanceDistance(meters) : attendanceDistance(meters).replace(/ كم$/, " km").replace(/ م$/, " m");
  const statusLabel = (status: string, arabic: string) => language === "ar" ? arabic : STATUS_EN[status] ?? arabic;
  const biometric = biometricName();
  const biometricLabel = biometric === "بصمة الوجه أو الإصبع" ? text(biometric, "Face or fingerprint") : biometric === "التحقق الحيوي" ? text(biometric, "Biometric verification") : biometric;
  const utils = trpc.useUtils();
  const me = trpc.attendance.me.useQuery(undefined, { refetchInterval: 60_000, refetchOnWindowFocus: true });
  const month = currentMonth(me.data?.serverNow);
  const linked = me.data?.linked === true;
  const monthQ = trpc.attendance.myMonth.useQuery({ month }, { enabled: linked });
  const begin = trpc.attendance.punchBegin.useMutation();
  const faceChallenge = trpc.attendance.faceChallenge.useMutation();
  const punch = trpc.attendance.punch.useMutation();
  const fetchedAt = useMemo(() => Date.now(), [me.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useServerClock(me.data?.serverNow, fetchedAt);

  const [phase, setPhase] = useState<Phase | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [progress, setProgress] = useState<Fix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PunchResult | null>(null);
  const [frames, setFrames] = useState<FaceFrames | null>(null);
  const [liveness, setLiveness] = useState<{ token: string; action: LivenessAction } | null>(null);
  const prepared = useRef<Prepared | null>(null);
  const attempt = useRef(0);
  const flowTitleRef = useRef<HTMLSpanElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const previousPhase = useRef<Phase | null>(null);
  const iframe = isInIframe();
  const data = me.data;
  const faceOn = Boolean(data?.faceMatchEnabled);
  const livenessOn = faceOn && Boolean(data?.faceLiveness);

  useEffect(() => () => { attempt.current += 1; }, []);
  useEffect(() => {
    // Never trigger biometrics from an effect, or move focus during the native prompt.
    if (phase !== null && phase !== "submitting") flowTitleRef.current?.focus();
    else if (phase === null && previousPhase.current !== null) startButtonRef.current?.focus();
    previousPhase.current = phase;
  }, [phase]);

  // Load the in-browser guidance models while the employee reads the screen, so the camera starts instantly.
  useEffect(() => {
    if (!faceOn || !linked) return;
    const id = setTimeout(() => void loadFaceDetector().catch(() => undefined), 1200);
    return () => clearTimeout(id);
  }, [faceOn, linked]);

  const distance = useMemo(() => {
    if (!fix || !data?.location) return null;
    return haversine(fix, data.location);
  }, [fix, data?.location]);

  const prepare = (attemptId: number) =>
    begin.mutateAsync({ origin: webOrigin() })
      .then(b => {
        if (attempt.current !== attemptId) return null;
        return (prepared.current = { challengeId: b.challengeId, options: b.options, at: Date.now() });
      })
      .catch(e => {
        if (attempt.current !== attemptId) return null;
        // A failed preparation must not be overwritten by a later GPS result.
        attempt.current += 1;
        setError(attendanceErrMsg(e));
        setPhase("error");
        return null;
      });

  const start = async () => {
    if (!data?.location) return;
    const attemptId = ++attempt.current;
    const isCurrent = () => attempt.current === attemptId;
    setError(null);
    setResult(null);
    setFix(null);
    setProgress(null);
    setFrames(null);
    setLiveness(null);
    prepared.current = null;
    setPhase("locating");
    void prepare(attemptId);
    if (faceOn) void loadFaceDetector().catch(() => undefined);
    // Handle rejection immediately even if GPS fails first; retain the same challenge and requirements.
    const challenge = livenessOn
      ? faceChallenge.mutateAsync().then(c => {
          if (isCurrent()) setLiveness({ token: c.token, action: c.action });
          return { error: null };
        }, e => ({ error: e as unknown }))
      : Promise.resolve({ error: null });
    try {
      const f = await bestLocation(data.maxAccuracyM, 15000, p => { if (isCurrent()) setProgress(p); });
      if (!isCurrent()) return;
      setFix(f);
      if (f.accuracyM > data.maxAccuracyM) {
        setError(text(
          uiCopy`دقة الموقع ضعيفة (±${Math.round(f.accuracyM)} م). فعّل «الموقع الدقيق» وانتقل قرب باب المتجر ثم أعد المحاولة.`,
          `Location accuracy is low (±${Math.round(f.accuracyM)} m). Enable precise location, move near the store entrance, then try again.`,
        ));
        setPhase("error");
        return;
      }
      const d = haversine(f, data.location);
      if (d > data.location.radiusM) {
        setPhase("outside");
        return;
      }
      const challengeResult = await challenge;
      if (!isCurrent()) return;
      if (challengeResult.error) throw challengeResult.error;
      setPhase(faceOn ? "face" : "confirm");
    } catch (e) {
      if (!isCurrent()) return;
      setError(attendanceErrMsg(e));
      setPhase("error");
    }
  };

  /** Called directly from a tap so Face ID / fingerprint keeps the user gesture. */
  const authenticateAndSubmit = () => {
    const p = prepared.current;
    if (!p || !fix) {
      setError(text("جارٍ تجهيز التحقق… أعد المحاولة بعد ثانية", "Preparing verification… try again in a second"));
      return;
    }
    if (Date.now() - p.at > 100_000) {
      prepared.current = null;
      void prepare(attempt.current);
      setError(text("انتهت مهلة التحقق. اضغط مرة أخرى", "Verification expired. Tap again"));
      return;
    }
    setError(null);
    const attemptId = attempt.current;
    const auth = doAuthentication(p);
    setPhase("submitting");
    auth
      .then(({ challengeId, response }) => punch.mutateAsync({
        challengeId,
        response: response as never,
        lat: fix.lat,
        lng: fix.lng,
        accuracyM: fix.accuracyM,
        selfie: frames?.frontal ?? null,
        challengeFrame: frames?.challenge ?? null,
        livenessToken: liveness?.token ?? null,
      }))
      .then(r => {
        if (attempt.current !== attemptId) return;
        setResult({ kind: r.kind, serverTime: r.serverTime, distanceM: r.distanceM, faceResult: r.faceResult ?? null, syncPending: r.syncPending });
        setPhase("result");
        if ("vibrate" in navigator) navigator.vibrate?.(60);
      })
      .catch(e => {
        if (attempt.current !== attemptId) return;
        setError(attendanceErrMsg(e));
        setPhase("error");
      })
      .finally(() => {
        void utils.attendance.me.invalidate();
        void utils.attendance.myMonth.invalidate();
      });
  };

  const close = () => {
    // Ignore late location/passkey/challenge completions; the protected GPS helper retains its own timeout.
    attempt.current += 1;
    prepared.current = null;
    setPhase(null);
    setError(null);
  };

  const pageHeader = (
    <CounterPageHeader
      className="milon-v8-title"
      eyebrow={text("الموارد البشرية / الحضور الذكي", "Human resources / Smart attendance")}
      title={text("بصمة الحضور", "Attendance punch")}
      subtitle={text("حضور وانصراف من جوالك المسجّل، داخل المتجر فقط، بتوقيت الخادم.", "Check in and out from your registered phone, inside the store only, using server time.")}
      icon={Fingerprint}
    />
  );

  if (me.isLoading) {
    return (
      <AttendancePage>
        {pageHeader}
        <OperationalQueryState kind="loading" title={text("جارٍ تحميل بصمة الحضور", "Loading attendance punch")} description={text("نقرأ حالة دوامك لليوم من الخادم.", "Reading today's attendance status from the server.")} />
      </AttendancePage>
    );
  }
  if (me.error || !data) {
    return (
      <AttendancePage>
        {pageHeader}
        <OperationalQueryState kind="error" title={text("تعذّر تحميل بصمة الحضور", "Unable to load attendance punch")} description={attendanceErrMsg(me.error)} onRetry={() => void me.refetch()} />
      </AttendancePage>
    );
  }

  if (!data.linked) {
    return (
      <AttendancePage narrow>
        {pageHeader}
        <CounterPanel title={text("حالة الربط", "Account link status")} className="milon-v8-panel text-center">
          <div className="milon-v8-state mx-auto flex max-w-xl flex-col items-center py-3" role="status">
            <span className="flex size-12 items-center justify-center rounded-xl border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]">
              <AlertTriangle className="size-6" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-extrabold text-[var(--counter-text)]">{text("حسابك غير مربوط بملف موظف", "Your account is not linked to an employee profile")}</h2>
            <p className="mt-2 max-w-lg text-base leading-7 text-[var(--counter-muted)]">{text("بصمة الحضور تعمل لحسابات الموظفين المربوطة بملف في «الموظفين». اطلب من صاحب المتجر ربط حسابك بملفك.", "Attendance punch is available for accounts linked to an employee profile in Employees. Ask the store owner to link your account.")}</p>
          </div>
        </CounterPanel>
      </AttendancePage>
    );
  }

  const day = data.day;
  const next = data.nextKind;
  const blocker = !data.enabled
    ? (data.locationConfigured ? text("البصمة الذكية متوقفة حالياً في هذا المتجر. راجع صاحب المتجر.", "Smart attendance is currently disabled for this store. Contact the store owner.") : text("لم يحدّد صاحب المتجر موقع المتجر بعد. البصمة غير متاحة حالياً.", "The store owner has not set the store location yet. Attendance punch is currently unavailable."))
    : !data.hasDevice
      ? text("لا يوجد جوال مسجّل لك. اطلب من صاحب المتجر «رابط تسجيل الجهاز» وافتحه من جوالك.", "You have no registered phone. Ask the store owner for a device registration link and open it on your phone.")
      : faceOn && !data.faceEnrolled
        ? text("لا توجد صورة مرجعية لوجهك. اطلب رابط تسجيل جديد من صاحب المتجر.", "No reference face photo is registered. Ask the store owner for a new registration link.")
        : iframe
          ? text("افتح ميلون مباشرة في Safari أو Chrome. التحقق الحيوي لا يعمل داخل نافذة مضمّنة.", "Open Milon directly in Safari or Chrome. Biometric verification does not work in an embedded window.")
          : null;
  const tone = day ? STATUS_TONE[day.status] ?? FALLBACK_STATUS_TONE : FALLBACK_STATUS_TONE;
  const storeName = data.location?.name || text("المتجر", "the store");
  const renderedAttempt = attempt.current;

  return (
    <AttendancePage>
      {pageHeader}

      <CounterPanel
        className="milon-v8-panel"
        title={<span id="att-today">{dayLabel(data.workDate)}</span>}
        actions={day ? <span dir="auto" className={`counter-status border ${tone}`}>{statusLabel(day.status, day.statusLabel)}</span> : null}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-stretch">
          <div className="flex min-w-0 flex-col justify-between">
            <div>
              <p className="text-sm font-bold text-[var(--counter-muted)]">{text("الموظف", "Employee")}</p>
              <p dir="auto" className="mt-1 break-words text-xl font-extrabold text-[var(--counter-text)]">{data.employee.name}</p>
            </div>
            <dl className="mt-4 grid min-w-0 grid-cols-2 gap-px rounded-xl border border-[var(--milon-line)] bg-[var(--milon-line)] sm:grid-cols-4">
              <div className="min-w-0 rounded-ss-xl bg-[var(--milon-surface)] p-3">
                <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("الوردية", "Shift")}</dt>
                <dd className="milon-v8-number mt-1 break-words text-base font-extrabold text-[var(--counter-text)]">{data.shift ? <bdi>{clockLabel(data.shift.startTime)} – {clockLabel(data.shift.endTime)}</bdi> : text("بلا وردية", "No shift")}</dd>
              </div>
              <div className="min-w-0 rounded-se-xl bg-[var(--milon-surface)] p-3 sm:rounded-none">
                <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("الحضور", "Check-in")}</dt>
                <dd className="counter-num milon-v8-number mt-1 text-base font-extrabold text-[var(--counter-text)]">{timeLabel(day?.firstIn)}</dd>
              </div>
              <div className="min-w-0 rounded-es-xl bg-[var(--milon-surface)] p-3 sm:rounded-none">
                <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("الانصراف", "Check-out")}</dt>
                <dd className="counter-num milon-v8-number mt-1 text-base font-extrabold text-[var(--counter-text)]">{timeLabel(day?.lastOut)}</dd>
              </div>
              <div className="min-w-0 rounded-ee-xl bg-[var(--milon-surface)] p-3 sm:rounded-e-xl">
                <dt className="text-sm font-bold text-[var(--counter-muted)]">{text("مدة العمل", "Worked time")}</dt>
                <dd className="counter-num milon-v8-number mt-1 text-base font-extrabold text-[var(--counter-text)]">{durationLabel(day?.workedMinutes)}</dd>
              </div>
            </dl>
            {day && (day.lateMinutes > 0 || day.earlyLeaveMinutes > 0 || day.overtimeMinutes > 0) ? (
              <div className="mt-3 flex flex-wrap gap-2 text-base font-bold">
                {day.lateMinutes > 0 ? <span className="counter-status milon-v8-status--warning border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]">{text("تأخير", "Late")} <bdi>{durationLabel(day.lateMinutes)}</bdi></span> : null}
                {day.earlyLeaveMinutes > 0 ? <span className="counter-status milon-v8-status--warning border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]">{text("خروج مبكر", "Early departure")} <bdi>{durationLabel(day.earlyLeaveMinutes)}</bdi></span> : null}
                {day.overtimeMinutes > 0 ? <span className="counter-status milon-v8-status--success border border-[var(--counter-success)] bg-[var(--counter-success)]/10 text-[var(--counter-success)]">{text("إضافي", "Overtime")} <bdi>{durationLabel(day.overtimeMinutes)}</bdi></span> : null}
              </div>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col justify-center rounded-xl border border-[var(--milon-line)] bg-[var(--milon-header)] p-4 text-center">
            <p className="text-sm font-extrabold text-[var(--counter-muted)]">{text("التوقيت الحالي", "Current time")}</p>
            <div className="counter-num milon-v8-number mt-2 font-mono text-4xl font-black tracking-tight text-[var(--counter-navy)]" aria-live="off">{timeLabel(now)}</div>
            <p className="mt-1 text-sm text-[var(--counter-muted)]">{text("بتوقيت بغداد من الخادم", "Baghdad time from the server")}</p>
          </div>
        </div>

        {blocker ? (
          <div role="status" className="milon-v8-status--warning mt-4 rounded-xl border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 p-4 text-base font-bold leading-7 text-[var(--counter-orange)]">{blocker}</div>
        ) : phase === null ? (
          <Button
            ref={startButtonRef}
            onClick={() => void start()}
            className="counter-action-primary mt-4 h-12 w-full gap-3 text-base font-extrabold"
          >
            {next === "in" ? <LogIn className="size-5" aria-hidden="true" /> : <LogOut className="size-5" aria-hidden="true" />}
            {next === "in" ? text("تسجيل حضور", "Check in") : text("تسجيل انصراف", "Check out")}
          </Button>
        ) : null}
        {!blocker && phase === null ? (
          <CounterToolbar className="milon-v8-toolbar mt-3 flex-wrap justify-center text-center text-base font-bold text-[var(--counter-muted)]" label={text("متطلبات البصمة", "Attendance requirements")}>
            <ShieldCheck className="size-5 shrink-0 text-[var(--counter-success)]" aria-hidden="true" />
            <bdi className="break-words">{storeName}</bdi>
            <span aria-hidden="true">•</span>
            <span>{text("نطاق", "Radius")} <bdi>{distanceLabel(data.location?.radiusM)}</bdi></span>
            <span aria-hidden="true">•</span>
            <span>{biometricLabel}{faceOn ? text(" + الوجه", " + face") : ""}</span>
          </CounterToolbar>
        ) : null}
      </CounterPanel>

      {phase !== null ? (
        <CounterPanel className="milon-v8-panel" title={<span ref={flowTitleRef} tabIndex={-1} className="rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)]" id="att-flow-title">{(phase === "result" && result ? result.kind : next) === "in" ? text("تسجيل حضور", "Check in") : text("تسجيل انصراف", "Check out")}</span>}>
          <div className="milon-v8-state text-center" aria-live="polite" aria-labelledby="att-flow-title" aria-busy={phase === "locating" || phase === "submitting"}>
            {phase === "locating" ? (
              <div className="flex flex-col items-center py-5">
                <span className="flex size-14 items-center justify-center rounded-xl border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]">
                  <MapPin className="size-7 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                </span>
                <p className="mt-4 text-lg font-extrabold">{text("جارٍ تحديد موقعك…", "Locating you…")}</p>
                <p className="mt-1 text-base text-[var(--counter-muted)]">{progress ? text(uiCopy`الدقة الحالية ±${Math.round(progress.accuracyM)} م (المطلوب ${data.maxAccuracyM} م أو أفضل)`, `Current accuracy ±${Math.round(progress.accuracyM)} m (required ${data.maxAccuracyM} m or better)`) : text("اسمح بالوصول إلى الموقع الدقيق عند السؤال", "Allow precise location access when prompted")}</p>
                <Button variant="outline" className="counter-action-secondary mt-5 h-11 min-w-36" onClick={close}>{text("إلغاء", "Cancel")}</Button>
              </div>
            ) : phase === "outside" ? (
              <div className="flex flex-col items-center py-2">
                <XCircle className="size-14 text-[var(--counter-danger)]" aria-hidden="true" />
                <p className="mt-3 text-lg font-extrabold">{text("أنت خارج موقع المتجر", "You are outside the store location")}</p>
                <p className="mt-1 max-w-2xl text-base leading-7 text-[var(--counter-muted)]">
                  {text(uiCopy`تبعد حوالي ${distanceLabel(distance)} عن ${storeName}، والنطاق المسموح ${distanceLabel(data.location?.radiusM)}. البصمة تُقبل داخل المتجر فقط.`, `You are about ${distanceLabel(distance)} from ${storeName}. The allowed radius is ${distanceLabel(data.location?.radiusM)}. Attendance punch is accepted inside the store only.`)}
                </p>
                <div className="mt-5 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                  <Button variant="outline" className="counter-action-secondary h-12" onClick={close}>{text("إغلاق", "Close")}</Button>
                  <Button className="counter-action-primary h-12 gap-2" onClick={() => void start()}><RefreshCw className="size-5" aria-hidden="true" /> {text("إعادة تحديد الموقع", "Locate again")}</Button>
                </div>
              </div>
            ) : phase === "face" ? (
              <div>
                <p className="counter-status milon-v8-status--success mx-auto mb-4 flex-wrap border border-[var(--counter-success)] bg-[var(--counter-success)]/10 text-[var(--counter-success)]"><MapPin className="size-4" aria-hidden="true" /> {text("داخل", "Inside")} <bdi>{storeName}</bdi> (<bdi>{distanceLabel(distance)}</bdi>)</p>
                {livenessOn && !liveness ? (
                  <div className="flex justify-center py-12" role="status"><Loader2 className="size-6 animate-spin motion-reduce:animate-none text-[var(--counter-orange)]" aria-hidden="true" /><span className="sr-only">{text("جارٍ التحضير", "Preparing")}</span></div>
                ) : (
                  <FaceCapture liveness={livenessOn ? liveness?.action ?? null : null} onCaptured={f => {
                    if (attempt.current !== renderedAttempt) return;
                    setFrames(f);
                    setPhase("confirm");
                  }} />
                )}
                <Button variant="outline" className="counter-action-secondary mt-4 h-11 w-full" onClick={close}>{text("إلغاء", "Cancel")}</Button>
              </div>
            ) : phase === "confirm" ? (
              <div className="flex flex-col items-center">
                {frames ? (
                  <div className="relative">
                    <img src={frames.frontal} alt={text("صورة وجهك الملتقطة", "Your captured face photo")} className="size-32 rounded-full border-4 border-[var(--counter-success)] object-cover" />
                    <span className="counter-status milon-v8-status--success absolute -bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap border border-[var(--counter-success)] bg-[var(--counter-success)]/10 text-[var(--counter-success)]"><ScanFace className="size-4" aria-hidden="true" /> {text("تم التقاط الوجه", "Face captured")}</span>
                  </div>
                ) : (
                  <div className="flex size-28 items-center justify-center rounded-xl border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 text-[var(--counter-orange)]"><Fingerprint className="size-14" aria-hidden="true" /></div>
                )}
                <p className="mt-6 text-lg font-extrabold">{text("أكّد هويتك", "Confirm your identity")}</p>
                <p className="mt-1 text-base text-[var(--counter-muted)]">{text("داخل", "Inside")} <bdi>{storeName}</bdi> • <bdi>{distanceLabel(distance)}</bdi></p>
                {error ? <p role="alert" dir="auto" className="milon-v8-status--danger mt-3 w-full rounded-xl border border-[var(--counter-danger)] bg-[var(--counter-danger)]/10 p-3 text-base font-bold text-[var(--counter-danger)]">{error}</p> : null}
                <Button className="counter-action-primary mt-5 h-12 w-full gap-2 text-base font-extrabold" onClick={authenticateAndSubmit}>
                  <Fingerprint className="size-5" aria-hidden="true" /> {text("تأكيد بـ", "Confirm with")} {biometricLabel}
                </Button>
                <Button variant="outline" className="counter-action-secondary mt-2 h-11 w-full" onClick={close}>{text("إلغاء", "Cancel")}</Button>
              </div>
            ) : phase === "submitting" ? (
              <div className="flex flex-col items-center py-7">
                <Loader2 className="size-12 animate-spin motion-reduce:animate-none text-[var(--counter-orange)]" aria-hidden="true" />
                <p className="mt-4 text-lg font-extrabold">{text("جارٍ التسجيل…", "Recording attendance…")}</p>
                {frames ? <p className="mt-1 text-base text-[var(--counter-muted)]">{text("نطابق وجهك مع صورتك المرجعية", "Matching your face against your reference photo")}</p> : null}
              </div>
            ) : phase === "result" && result ? (
              <div className="flex flex-col items-center">
                <CheckCircle2 className="size-16 text-[var(--counter-success)]" aria-hidden="true" />
                <p className="mt-3 text-2xl font-black">{result.kind === "in" ? text("تم تسجيل حضورك", "Your check-in was recorded") : text("تم تسجيل انصرافك", "Your check-out was recorded")}</p>
                <p className="counter-num milon-v8-number mt-2 font-mono text-4xl font-black text-[var(--counter-navy)]">{timeLabel(result.serverTime)}</p>
                <p className="mt-2 text-base text-[var(--counter-muted)]">{text("داخل", "Inside")} <bdi>{storeName}</bdi> • <bdi>{distanceLabel(result.distanceM)}</bdi>{result.faceResult === "match" ? text(" • الوجه مطابق", " • Face matched") : ""}</p>
                {result.syncPending && <p role="status" className="milon-v8-status--warning mt-3 rounded-xl border border-[var(--counter-orange)] bg-[var(--counter-orange)]/10 px-3 py-2 text-base leading-7 text-[var(--counter-orange)]">{text("بصمتك محفوظة. تحديث سجل الاحتساب قيد المزامنة؛ لا تحتاج إعادة البصمة.", "Your punch is saved. The attendance calculation record is still syncing; you do not need to punch again.")}</p>}
                <Button className="counter-action-secondary mt-5 h-12 w-full" variant="outline" onClick={close}>{text("تم", "Done")}</Button>
              </div>
            ) : (
              <div className="flex flex-col items-center py-2">
                <AlertTriangle className="size-12 text-[var(--counter-orange)]" aria-hidden="true" />
                <p className="mt-3 text-lg font-extrabold">{text("لم تُسجّل البصمة", "Attendance punch was not recorded")}</p>
                <p role="alert" dir="auto" className="mt-2 max-w-2xl break-words text-base leading-7 text-[var(--counter-muted)]">{error ?? text("حدث خطأ غير متوقع", "An unexpected error occurred")}</p>
                <div className="mt-5 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                  <Button variant="outline" className="counter-action-secondary h-12" onClick={close}>{text("إغلاق", "Close")}</Button>
                  <Button className="counter-action-primary h-12 gap-2" onClick={() => void start()}><RefreshCw className="size-5" aria-hidden="true" /> {text("إعادة المحاولة", "Retry")}</Button>
                </div>
              </div>
            )}
          </div>
        </CounterPanel>
      ) : null}

      {data.punches.length ? (
        <CounterPanel className="milon-v8-panel" title={<span id="att-punches" className="inline-flex items-center gap-2"><Clock3 className="size-5 text-[var(--counter-navy)]" aria-hidden="true" /> {text("بصمات اليوم", "Today's punches")}</span>}>
          <ul className="divide-y divide-[var(--counter-grid)] border-y border-[var(--counter-grid)]">
            {data.punches.map(p => (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-3 text-base">
                <span className="flex min-w-0 flex-1 flex-wrap items-start gap-2 font-extrabold text-[var(--counter-text)]">
                  {p.status === "accepted" ? <CheckCircle2 className="mt-1 size-5 shrink-0 text-[var(--counter-success)]" aria-hidden="true" /> : <XCircle className="mt-1 size-5 shrink-0 text-[var(--counter-danger)]" aria-hidden="true" />}
                  <span>{p.kind === "in" ? text("حضور", "Check-in") : text("انصراف", "Check-out")}</span>
                  {p.status === "rejected" ? <span className="basis-full break-words font-bold text-[var(--counter-danger)]">{text("مرفوضة:", "Rejected:")} <bdi>{p.rejectLabel}</bdi></span> : null}
                </span>
                <span className="counter-num milon-v8-number shrink-0 font-mono text-[var(--counter-muted)]">{timeLabel(p.serverTime)}</span>
              </li>
            ))}
          </ul>
        </CounterPanel>
      ) : null}

      <CounterPanel className="milon-v8-panel" title={<span id="att-month" className="inline-flex items-center gap-2"><CalendarDays className="size-5 text-[var(--counter-navy)]" aria-hidden="true" /> {text("سجل هذا الشهر", "This month's record")}</span>}>
        {monthQ.isLoading ? (
          <OperationalQueryState compact kind="loading" title={text("جارٍ تحميل سجل الشهر", "Loading the monthly record")} />
        ) : monthQ.error ? (
          <OperationalQueryState compact kind="error" title={text("تعذّر تحميل سجل الشهر", "Unable to load the monthly record")} description={attendanceErrMsg(monthQ.error)} onRetry={() => void monthQ.refetch()} />
        ) : !monthQ.data?.days.length ? (
          <p role="status" className="milon-v8-state py-3 text-base text-[var(--counter-muted)]">{text("لا توجد أيام مسجّلة بعد هذا الشهر.", "No days have been recorded this month yet.")}</p>
        ) : (
          <>
            <p id="att-month-scroll" className="mb-3 text-sm text-[var(--counter-muted)]">{text("مرّر الجدول أفقياً عند الحاجة لعرض جميع الأعمدة.", "Scroll the table horizontally when needed to view all columns.")}</p>
            <div className="counter-table-wrap milon-v8-scroll focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" role="region" aria-labelledby="att-month" aria-describedby="att-month-scroll" tabIndex={0}>
              <table className="w-full min-w-[39rem] text-start" aria-labelledby="att-month">
                <thead>
                  <tr className="border-b border-[var(--counter-line)] bg-[var(--counter-bar)] text-sm font-extrabold text-[var(--counter-text)]">
                    <th scope="col" className="px-4 py-3">{text("اليوم", "Day")}</th>
                    <th scope="col" className="px-4 py-3">{text("الحالة", "Status")}</th>
                    <th scope="col" className="px-4 py-3">{text("الحضور والانصراف", "Check-in and check-out")}</th>
                    <th scope="col" className="px-4 py-3">{text("ملاحظة", "Note")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--counter-grid)] text-base">
                  {monthQ.data.days.map(d => (
                    <tr key={d.date} className="text-[var(--counter-text)]">
                      <td className="px-4 py-3 font-extrabold">{dayLabel(d.date)}</td>
                      <td className="px-4 py-3"><span dir="auto" className={`counter-status border ${STATUS_TONE[d.status] ?? FALLBACK_STATUS_TONE}`}>{d.halfDayAbsence ? text("نصف يوم", "Half day") : statusLabel(d.status, d.statusLabel)}</span></td>
                      <td className="counter-num milon-v8-number px-4 py-3 font-mono text-[var(--counter-muted)]">{d.firstIn ? <span>{timeLabel(d.firstIn)} – {timeLabel(d.lastOut)}</span> : "—"}</td>
                      <td className="px-4 py-3 font-bold text-[var(--counter-orange)]">{d.lateMinutes > 0 ? <>{text("تأخير", "Late")} <bdi>{durationLabel(d.lateMinutes)}</bdi></> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CounterPanel>
    </AttendancePage>
  );
}
