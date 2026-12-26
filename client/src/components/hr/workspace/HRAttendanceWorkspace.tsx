import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Clock3,
  Fingerprint,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePermissions } from "@/hooks/usePermissions";
import { canOpenHRDestination } from "@/lib/hrWorkspaceNavigation";
import { trpc } from "@/lib/trpc";
import { addBusinessDays, businessDate } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  MissingCheckoutCorrectionDialog,
  type MissingCheckoutCorrectionTarget,
} from "../MissingCheckoutCorrectionDialog";

type AttendanceRow = {
  id: string;
  employeeId: string;
  /** The current server procedure does not join the employee directory. */
  employeeName?: string | null;
  date: string;
  status: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  workingHours: string | number | null;
  overtimeHours: string | number | null;
  notes: string | null;
  source: string | null;
  lateMinutes: number | null;
  earlyLeaveMinutes: number | null;
  correction?: {
    source: "admin_correction";
    correctedAt?: string | null;
    correctedByName?: string | null;
    reason?: string | null;
  } | null;
};

type RawPunch = {
  id: string;
  employeeId: string;
  employeeName: string;
  kind: "in" | "out";
  status: "accepted" | "rejected";
  rejectLabel: string | null;
  serverTime: number | string;
  workDate: string;
  distanceM: number | null;
  accuracyM: number | null;
  faceLabel: string | null;
};

type MetricValue = { text: string; unit?: string };

type StatusMeta = {
  label: string;
  className: string;
};

const STATUS_META: Record<string, StatusMeta> = {
  present: {
    label: "حاضر",
    className: "border-[var(--counter-success)] text-[var(--counter-success)]",
  },
  late: {
    label: "متأخر",
    className: "border-[var(--pearl-hr-warning)] text-[var(--pearl-hr-warning)]",
  },
  half_day: {
    label: "نصف يوم",
    className: "border-[var(--counter-navy)] text-[var(--counter-navy)]",
  },
  absent: {
    label: "غياب محسوب",
    className: "border-[var(--counter-danger)] text-[var(--counter-danger)]",
  },
  holiday: {
    label: "عطلة",
    className: "border-[var(--counter-navy)] text-[var(--counter-navy)]",
  },
  day_off: {
    label: "إجازة معتمدة",
    className: "border-[var(--counter-line)] text-[var(--counter-muted)]",
  },
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function hoursValue(value: string | number | null | undefined): MetricValue {
  if (value === null || value === undefined || value === "") return { text: "—" };
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? { text: numberValue.toFixed(1), unit: "ساعة" } : { text: "—" };
}

function minutesValue(value: number | null | undefined): MetricValue {
  if (value === null || value === undefined) return { text: "—" };
  if (value <= 0) return { text: "لا يوجد" };
  return { text: String(value), unit: "دقيقة" };
}

function Metric({ label, value }: { label: string; value: MetricValue }) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className="hr-attendance-metric min-w-0 rounded-[8px] border border-[var(--counter-grid)] bg-[var(--counter-bar)] px-3 py-2">
      <dt className="text-xs text-[var(--counter-muted)]">{label}</dt>
      <dd className="mt-0.5 text-sm font-bold text-[var(--counter-text)]">
        <bdi dir="ltr" className="counter-num">{value.text === "لا يوجد" ? text(value.text, "None") : value.text}</bdi>
        {value.unit ? <span className="ms-1 text-xs font-medium text-[var(--counter-muted)]">{text(value.unit, value.unit === "ساعة" ? "h" : "min")}</span> : null}
      </dd>
    </div>
  );
}

function employeeLabel(row: AttendanceRow): string {
  return row.employeeName?.trim() || `معرّف الموظف: ${row.employeeId}`;
}

function rawTime(value: number | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "وقت غير متاح";
  return new Intl.DateTimeFormat("ar-IQ-u-nu-latn", {
    timeZone: "Asia/Baghdad",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/**
 * Manager follow-up only. Daily results come from the existing punch-derived
 * projection, while raw attempts stay behind a genuinely lazy disclosure.
 * `initialTask` is accepted for the root workspace contract; attendance has no
 * persistent subtask in this approved information architecture.
 */
export default function HRAttendanceWorkspace({ initialTask: _initialTask }: { initialTask?: string | null }) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { canView, canManage } = usePermissions();
  const today = businessDate();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [correctionTarget, setCorrectionTarget] = useState<MissingCheckoutCorrectionTarget | null>(null);
  const date = selectedDate && selectedDate <= today ? selectedDate : today;
  const attendanceManager = canManage("hrAttendance");

  // The existing HR procedure is the one daily owner. It rebuilds the disposable
  // projection from accepted raw punches under its current server-side controls.
  const results = trpc.hr.attendance.list.useQuery(
    { date },
    { refetchOnWindowFocus: false },
  );

  // Do not ask for raw attempts, names, devices, settings, shifts, or payroll
  // when follow-up opens. The explicit disclosure starts this audit request.
  const rawAudit = trpc.attendance.admin.punches.useQuery(
    { from: date, to: date },
    { enabled: auditOpen, refetchOnWindowFocus: false, retry: false },
  );

  const rows = useMemo(
    () => ((results.data ?? []) as unknown as AttendanceRow[]).filter((row) => row.source === "punch"),
    [results.data],
  );

  const counts = useMemo(() => {
    const summary = { present: 0, late: 0, halfDay: 0, absent: 0, dayOff: 0, other: 0 };
    for (const row of rows) {
      if (row.status === "present") summary.present += 1;
      else if (row.status === "late") summary.late += 1;
      else if (row.status === "half_day") summary.halfDay += 1;
      else if (row.status === "absent") summary.absent += 1;
      else if (row.status === "day_off") summary.dayOff += 1;
      else summary.other += 1;
    }
    return summary;
  }, [rows]);

  const rawPunches = (rawAudit.data ?? []) as unknown as RawPunch[];
  const acceptedPunches = rawPunches.filter((punch) => punch.status === "accepted").length;
  const rejectedPunches = rawPunches.filter((punch) => punch.status === "rejected").length;
  const isToday = date === today;

  const chooseDate = (next: string) => {
    if (!ISO_DATE.test(next) || next > today) return;
    setSelectedDate(next === today ? null : next);
  };

  const refreshResults = async () => {
    await Promise.all([
      results.refetch(),
      auditOpen ? rawAudit.refetch() : Promise.resolve(),
    ]);
  };

  const refreshAfterCorrection = async () => {
    await Promise.all([
      results.refetch(),
      auditOpen ? rawAudit.refetch() : Promise.resolve(),
    ]);
  };

  return (
    <section className="hr-attendance-workspace space-y-4" aria-labelledby="hr-attendance-results-title">
      <div className="hr-attendance-toolbar counter-toolbar justify-between gap-3" role="group" aria-label={text("أفعال متابعة الحضور", "Attendance follow-up actions")}>
        <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={text("اختيار تاريخ النتائج", "Results date")}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-11 w-11 shrink-0 rounded-[8px]"
            aria-label={text("اليوم السابق", "Previous day")}
            onClick={() => chooseDate(addBusinessDays(date, -1))}
          >
            {isRtl ? <ChevronRight aria-hidden="true" /> : <ChevronLeft aria-hidden="true" />}
          </Button>
          <Input
            id="hr-attendance-results-date"
            name="hr-attendance-results-date"
            type="date"
            value={date}
            max={today}
            onChange={(event) => chooseDate(event.target.value)}
            aria-label={text("تاريخ نتائج الحضور", "Attendance results date")}
            className="h-11 w-[11.25rem] text-center"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-11 w-11 shrink-0 rounded-[8px]"
            aria-label={text("اليوم التالي", "Next day")}
            disabled={date >= today}
            onClick={() => chooseDate(addBusinessDays(date, 1))}
          >
            {isRtl ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          </Button>
          {!isToday ? (
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => setSelectedDate(null)}>
              {text("اليوم", "Today")}
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-[8px]"
            onClick={() => { void refreshResults(); }}
            disabled={results.isFetching}
            aria-busy={results.isFetching}
          >
            {results.isFetching ? <Spinner className="ms-1.5" /> : <RefreshCw className="ms-1.5" />}
            {text("تحديث النتائج", "Refresh results")}
          </Button>
          <Button type="button" variant="outline" className="h-11 rounded-[8px]" asChild>
            <Link href="/attendance">{text("رابط صفحة البصمة اليومية — لهاتف مفعّل", "Daily punch page — activated phone")}</Link>
          </Button>
          {canOpenHRDestination("schedule", canView, canManage) && <Button type="button" variant="outline" className="h-11 rounded-[8px]" asChild>
            <Link href="/hr?tab=schedule">{text("الدوام والسياسات", "Shifts & policies")}</Link>
          </Button>}
        </div>
      </div>

      <div className="hr-attendance-results counter-panel overflow-hidden rounded-[8px]">
        <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-4 py-3 sm:px-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 id="hr-attendance-results-title" className="flex items-center gap-2 text-lg font-extrabold text-[var(--counter-text)]">
                <Fingerprint className="h-5 w-5 text-[var(--pearl-hr-warning)]" aria-hidden="true" />
                {text(isToday ? "نتائج اليوم" : "نتائج الحضور", isToday ? "Today’s results" : "Attendance results")}
              </h2>
              <p className="mt-1 text-sm leading-6 text-[var(--counter-muted)]">
                {text("النتائج مشتقة من البصمات المقبولة فقط. لا يوجد إدخال حضور يدوي في هذه المتابعة.", "Results are derived only from accepted punches. This follow-up has no manual attendance entry.")}
              </p>
            </div>
            {isToday ? <Badge className="hr-attendance-today border-0 bg-[var(--counter-navy)] text-white">{text("اليوم", "Today")}</Badge> : null}
          </div>
          {!results.isPending && !results.isError ? (
            <div className="mt-3 flex flex-wrap gap-2" aria-label={text("ملخص النتائج", "Results summary")}>
              <Badge variant="outline" className="hr-attendance-status hr-attendance-status--present border-[var(--counter-success)] text-[var(--counter-success)]">{text("حاضر:", "Present:")} {counts.present}</Badge>
              <Badge variant="outline" className="hr-attendance-status hr-attendance-status--late border-[var(--pearl-hr-warning)] text-[var(--pearl-hr-warning)]">{text("متأخر:", "Late:")} {counts.late}</Badge>
              <Badge variant="outline" className="hr-attendance-status hr-attendance-status--half-day border-[var(--counter-navy)] text-[var(--counter-navy)]">{text("نصف يوم:", "Half day:")} {counts.halfDay}</Badge>
              <Badge variant="outline" className="hr-attendance-status hr-attendance-status--absent border-[var(--counter-danger)] text-[var(--counter-danger)]">{text("غائب:", "Absent:")} {counts.absent}</Badge>
              {counts.dayOff > 0 ? <Badge variant="outline" className="hr-attendance-status hr-attendance-status--day-off">{text("إجازة معتمدة:", "Approved leave:")} {counts.dayOff}</Badge> : null}
              {counts.other > 0 ? <Badge variant="outline" className="hr-attendance-status">{text("حالات أخرى:", "Other statuses:")} {counts.other}</Badge> : null}
            </div>
          ) : null}
        </div>

        {results.isPending ? (
          <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-[var(--counter-muted)]" role="status">
            <Spinner /> {text("جارٍ تحميل نتائج الحضور…", "Loading attendance results…")}
          </div>
        ) : results.isError ? (
          <div className="m-4 flex flex-col items-center gap-3 rounded-[8px] border border-[var(--counter-danger)] p-5 text-center text-sm text-[var(--counter-danger)]" role="alert">
            <p>{text("تعذر تحميل نتائج الحضور:", "Unable to load attendance results:")} {results.error.message}</p>
            <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => { void refreshResults(); }}>
              {text("إعادة المحاولة", "Retry")}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-12 text-center sm:px-5">
            <CalendarCheck className="mx-auto mb-3 h-10 w-10 text-[var(--counter-muted)]" aria-hidden="true" />
            <p className="text-sm font-semibold text-[var(--counter-text)]">{text("لا توجد نتائج حضور مشتقة لهذا التاريخ", "No derived attendance results for this date")}</p>
            <p className="mt-1 text-sm leading-6 text-[var(--counter-muted)]">{text("تحديث النتائج يجلب السجلات فقط؛ لا ينشئ بصمات أو حضوراً يدوياً.", "Refresh reads records only; it creates neither punches nor manual attendance.")}</p>
          </div>
        ) : (
          <ul className="hr-attendance-result-list divide-y divide-[var(--counter-grid)]">
            {rows.map((row) => {
              const status = STATUS_META[row.status] ?? {
                label: row.status,
                className: "border-[var(--counter-line)] text-[var(--counter-muted)]",
              };
              const canCorrect = attendanceManager
                && date < today
                && Boolean(row.checkInTime)
                && !row.checkOutTime
                && !row.correction;

              return (
                <li key={row.id} className="hr-attendance-result-row p-4 sm:p-5" data-hr-attendance-result={row.id}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="break-words font-bold text-[var(--counter-text)]">{employeeLabel(row)}</p>
                      <p className="mt-1 text-xs text-[var(--counter-muted)]">
                        {text("نتيجة مشتقة من المصدر الحالي للبصمة الذكية", "Derived from the current smart-punch source")}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className={`hr-attendance-status ${status.className}`}>{text(status.label, ({ present: "Present", late: "Late", half_day: "Half day", absent: "Calculated absence", holiday: "Holiday", day_off: "Approved leave" } as Record<string, string>)[row.status] ?? row.status)}</Badge>
                      {row.correction ? (
                        <Badge variant="outline" className="hr-attendance-correction-badge gap-1 border-[var(--pearl-hr-warning)] text-[var(--pearl-hr-warning)]">
                          <AlertTriangle className="h-3.5 w-3.5" /> {text("تصحيح إداري — ليس بصمة متحققة", "Administrative correction — not a verified punch")}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="hr-attendance-derived-badge gap-1 border-[var(--counter-grid)] text-[var(--counter-muted)]">
                          <Fingerprint className="h-3.5 w-3.5" /> {text("نتيجة تلقائية", "Derived result")}
                        </Badge>
                      )}
                      {row.checkInTime && !row.checkOutTime && !row.correction ? <Badge variant="outline" className="hr-attendance-missing-checkout gap-1 border-[var(--pearl-hr-warning)] text-[var(--pearl-hr-warning)]"><AlertTriangle className="h-4 w-4" aria-hidden="true" />{text("انصراف غير مسجل — يحتاج معالجة", "Missing checkout — review required")}</Badge> : null}
                    </div>
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                    <Metric label={text("أول بصمة دخول", "First accepted check-in")} value={{ text: row.checkInTime ?? "—" }} />
                    <Metric label={text("آخر بصمة خروج", "Last accepted checkout")} value={{ text: row.checkOutTime ?? "—" }} />
                    <Metric label={text("ساعات العمل", "Working hours")} value={hoursValue(row.workingHours)} />
                    <Metric label={text("التأخير", "Lateness")} value={minutesValue(row.lateMinutes)} />
                    <Metric label={text("الانصراف المبكر", "Early departure")} value={minutesValue(row.earlyLeaveMinutes)} />
                    <Metric label={text("العمل الإضافي", "Overtime hours")} value={hoursValue(row.overtimeHours)} />
                  </dl>

                  {row.checkInTime && !row.checkOutTime && !row.correction ? <p className="mt-3 text-sm leading-6 text-[var(--counter-muted)]">{text("لا يُعامل الخروج المفقود كغياب أو نصف يوم تلقائياً؛ لا تسوية مالية مفترضة.", "A missing checkout is not automatic absence or half day. No financial settlement is assumed.")}</p> : null}
                  {row.correction ? (
                    <p className="hr-attendance-correction-note mt-3 rounded-[8px] border border-[var(--pearl-hr-warning)] bg-[var(--counter-bar)] px-3 py-2 text-sm leading-6 text-[var(--counter-text)]">
                      <strong>{text("تصحيح إداري للانصراف — لا يغيّر البصمة الأصلية.", "Administrative checkout correction — original punches are unchanged.")}</strong>
                      {row.correction.correctedAt ? <> {text("تم اعتماده في", "Confirmed at")} <bdi dir="ltr" className="counter-num">{row.correction.correctedAt}</bdi>.</> : null}
                      {row.correction.correctedByName ? <> {text("بواسطة", "By")} {row.correction.correctedByName}.</> : null}
                      {row.correction.reason ? <> {text("السبب:", "Reason:")} {row.correction.reason}</> : null}
                    </p>
                  ) : null}
                  {row.notes ? <p className="mt-3 text-sm leading-6 text-[var(--counter-muted)]">{row.notes}</p> : null}

                  {canCorrect ? (
                    <div className="hr-attendance-correction-action mt-4 flex flex-col items-start gap-2 border-t border-[var(--counter-grid)] pt-3 sm:flex-row sm:items-center">
                      <p className="text-sm leading-6 text-[var(--counter-muted)]">{text("تصحيح انصراف إداري — لا يغيّر البصمة الأصلية.", "Administrative checkout correction — original punches are unchanged.")}</p>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 shrink-0 rounded-[8px] border-[var(--pearl-hr-warning)] text-[var(--pearl-hr-warning)]"
                        data-correct-missing-checkout={row.id}
                        onClick={() => setCorrectionTarget({
                          employeeId: row.employeeId,
                          employeeName: employeeLabel(row),
                          date: row.date,
                          checkInTime: row.checkInTime,
                        })}
                      >
                        {text("اعتماد انصراف مفقود", "Confirm missing checkout correction")}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <details
        className="hr-attendance-raw-audit counter-panel rounded-[8px]"
        data-hr-attendance-raw-audit
        onToggle={(event) => setAuditOpen(event.currentTarget.open)}
      >
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm font-bold text-[var(--counter-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pearl-hr-warning)] sm:px-5">
          <span className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[var(--pearl-hr-warning)]" aria-hidden="true" /> {text("تدقيق البصمات والمحاولات", "Audit raw punches & attempts")}</span>
          <span className="text-xs font-medium text-[var(--counter-muted)]">{text("يُحمّل عند الفتح فقط", "Loaded only when opened")}</span>
        </summary>
        <div className="border-t border-[var(--counter-grid)] px-4 py-4 sm:px-5">
          <p className="max-w-4xl text-sm leading-6 text-[var(--counter-muted)]">
            {text("البصمات المقبولة فقط تنشئ نتيجة حضور. المحاولات المرفوضة محفوظة للتدقيق ولا تنشئ حضوراً.", "Only accepted punches create attendance results. Rejected attempts remain audit evidence and do not create attendance.")}
          </p>
          {rawAudit.isPending ? (
            <div className="mt-4 flex items-center gap-2 text-sm text-[var(--counter-muted)]" role="status"><Spinner /> {text("جارٍ تحميل التدقيق…", "Loading audit…")}</div>
          ) : rawAudit.isError ? (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--counter-danger)] p-3 text-sm text-[var(--counter-danger)]" role="alert">
              <span>{text("تعذر تحميل تدقيق البصمات:", "Unable to load punch audit:")} {rawAudit.error.message}</span>
              <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => { void rawAudit.refetch(); }}>{text("إعادة المحاولة", "Retry")}</Button>
            </div>
          ) : rawAudit.data ? (
            <>
              <div className="mt-4 flex flex-wrap gap-2" aria-label={text("ملخص تدقيق البصمات", "Punch audit summary")}>
                <Badge variant="outline" className="border-[var(--counter-success)] text-[var(--counter-success)]">{acceptedPunches} {text("بصمة مقبولة", "accepted punches")}</Badge>
                <Badge variant="outline" className="border-[var(--counter-danger)] text-[var(--counter-danger)]">{rejectedPunches} {text("محاولة مرفوضة", "rejected attempts")}</Badge>
              </div>
              {rawPunches.length === 0 ? (
                <p className="mt-4 text-sm text-[var(--counter-muted)]">{text("لا توجد بصمات أو محاولات مسجلة لهذا التاريخ.", "No punches or attempts recorded for this date.")}</p>
              ) : (
                <ul className="hr-attendance-raw-list mt-4 divide-y divide-[var(--counter-grid)] border-y border-[var(--counter-grid)]">
                  {rawPunches.map((punch) => (
                    <li key={punch.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-start gap-2">
                        {punch.status === "accepted"
                          ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--counter-success)]" aria-label={text("مقبولة", "Accepted")} />
                          : <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-[var(--counter-danger)]" aria-label={text("مرفوضة", "Rejected")} />}
                        <div className="min-w-0">
                          <p className="break-words text-sm font-bold text-[var(--counter-text)]">{punch.employeeName} · {punch.kind === "in" ? text("دخول", "Check-in") : text("خروج", "Checkout")}</p>
                          <p className="mt-0.5 text-xs text-[var(--counter-muted)]"><Clock3 className="ms-1 inline h-3.5 w-3.5" aria-hidden="true" /><bdi dir="ltr" className="counter-num">{rawTime(punch.serverTime)}</bdi></p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs leading-5 text-[var(--counter-muted)]">
                        {punch.status === "rejected" ? <span className="font-bold text-[var(--counter-danger)]">{text("مرفوضة:", "Rejected:")} {punch.rejectLabel ?? uiCopy("سبب غير متاح")}</span> : null}
                        {punch.distanceM !== null ? <span>{text("المسافة", "Distance")} <bdi dir="ltr" className="counter-num">{punch.distanceM} {text("م", "m")}</bdi></span> : null}
                        {punch.accuracyM !== null ? <span>{text("الدقة", "Accuracy")} ±<bdi dir="ltr" className="counter-num">{punch.accuracyM} {text("م", "m")}</bdi></span> : null}
                        {punch.faceLabel ? <span>{text("الوجه:", "Face:")} {punch.faceLabel}</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>
      </details>

      {correctionTarget ? (
        <MissingCheckoutCorrectionDialog
          target={correctionTarget}
          onClose={() => setCorrectionTarget(null)}
          onCorrected={refreshAfterCorrection}
        />
      ) : null}
    </section>
  );
}
