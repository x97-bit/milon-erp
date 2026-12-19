import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useMemo, useState } from "react";
import { AlertTriangle, CalendarCheck, ChevronLeft, ChevronRight, Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { addBusinessDays } from "@shared/businessDate";
import { MissingCheckoutCorrectionDialog, type MissingCheckoutCorrectionTarget } from "./MissingCheckoutCorrectionDialog";

/**
 * Read-only results inside the single smart attendance workspace; never a second attendance system.
 * Attendance comes only from accepted punches (face + passkey + store location); there is
 * no manual entry. hr_attendance rows are rebuilt by the punch engine and shown here as is.
 */

type AttendanceRow = {
  id: string;
  employeeId: string;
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

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type MetricValue = { text: string; unit?: string };

function minutesValue(value: number | null | undefined): MetricValue {
  if (value === null || value === undefined) return { text: "—" };
  if (value <= 0) return { text: "لا يوجد" };
  return { text: String(value), unit: "دقيقة" };
}

function hoursValue(value: string | number | null | undefined): MetricValue {
  if (value === null || value === undefined || value === "") return { text: "—" };
  const n = Number(value);
  return Number.isFinite(n) ? { text: n.toFixed(1), unit: "ساعة" } : { text: "—" };
}

function Metric({ label, value }: { label: string; value: MetricValue }) {
  return (
    <div className="min-w-0 rounded-[3px] bg-[var(--counter-bar)] px-3 py-2">
      <dt className="text-[0.75rem] text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-gray-900 dark:text-white">
        <bdi dir="ltr">{value.text}</bdi>{value.unit ? <span className="mr-1 text-xs font-medium text-gray-500 dark:text-gray-400">{value.unit}</span> : null}
      </dd>
    </div>
  );
}

type Props = {
  today: string;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  employees: Array<{ id: string; name: string; shift: { startTime: string; endTime: string } | null }>;
  onRefresh: () => unknown;
};

/** The workspace owns one overview request and one refresh flow; this is only its result view. */
export function SmartAttendanceActivity({ today, selectedDate, onSelectDate, employees, onRefresh }: Props) {
  const uiCopy = useDisplayCopy();
  const STATUS_META: Record<string, { label: string; className: string }> = {
    present: { label: uiCopy("حاضر"), className: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" },
    late: { label: uiCopy("متأخر"), className: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" },
    half_day: { label: uiCopy("نصف يوم"), className: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300" },
    absent: { label: uiCopy("غياب محسوب"), className: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300" },
    holiday: { label: uiCopy("عطلة"), className: "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" },
    day_off: { label: uiCopy("إجازة معتمدة"), className: "bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-300" },
  };
  const date = selectedDate && selectedDate <= today ? selectedDate : today;
  const { canManage } = usePermissions();
  const [correctionTarget, setCorrectionTarget] = useState<MissingCheckoutCorrectionTarget | null>(null);
  const log = trpc.hr.attendance.list.useQuery({ date }, { refetchOnWindowFocus: false });

  const rows = ((log.data ?? []) as unknown as AttendanceRow[]).filter(row => row.source === "punch");

  const entries = useMemo(() => {
    const byEmployee = new Map(rows.map((r) => [r.employeeId, r]));
    const list: Array<{ id: string; name: string; shift: string | null; row: AttendanceRow | null }> = employees.map((e) => ({
      id: e.id,
      name: e.name,
      shift: e.shift ? `${e.shift.startTime}–${e.shift.endTime}` : null,
      row: byEmployee.get(e.id) ?? null,
    }));
    // Rows of employees who are no longer active still belong to that day's record.
    for (const r of rows) {
      if (!employees.some((e) => e.id === r.employeeId)) list.push({ id: r.employeeId, name: "موظف غير نشط حالياً", shift: null, row: r });
    }
    return list;
  }, [rows, employees]);

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, half_day: 0, absent: 0, none: 0 };
    for (const e of entries) {
      const s = e.row?.status;
      if (!s) c.none++;
      else if (s === "present") c.present++;
      else if (s === "late") c.late++;
      else if (s === "half_day") c.half_day++;
      else if (s === "absent") c.absent++;
    }
    return c;
  }, [entries]);

  const goTo = (next: string) => {
    if (!ISO_DATE.test(next)) return;
    onSelectDate(next >= today ? null : next);
  };
  const isToday = date === today;
  const loading = log.isPending;
  const failure = log.isError ? log.error.message : null;
  const attendanceManager = canManage("hrAttendance");

  return (
    <div className="space-y-4">
      <section aria-labelledby="attendance-log-title" className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h3 id="attendance-log-title" className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
              <Fingerprint className="h-5 w-5 text-[#b65422]" />{uiCopy(" متابعة البصمة")}</h3>
            <p className="mt-1.5 max-w-3xl text-sm leading-6 text-gray-600 dark:text-gray-300">{uiCopy("هذه نتائج البصمة الذكية، وليست طريقة حضور أخرى. تُحسب الأوقات والحالات من البصمات المقبولة فقط وتُربط بالرواتب تلقائياً.")}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2" role="group" aria-label={uiCopy("اختيار اليوم")}>
            <Button variant="outline" size="icon" onClick={() => goTo(addBusinessDays(date, -1))} className="h-10 w-10 rounded-[3px]" aria-label={uiCopy("اليوم السابق")}>
              <ChevronRight className="h-5 w-5" />
            </Button>
            <Input
              id="attendance-log-date"
              name="attendance-log-date"
              type="date"
              value={date}
              max={today}
              onChange={(e) => goTo(e.target.value)}
              aria-label={uiCopy("تاريخ السجل")}
              className="h-10 w-[11rem] text-center"
            />
            <Button variant="outline" size="icon" onClick={() => goTo(addBusinessDays(date, 1))} disabled={date >= today} className="h-10 w-10 rounded-[3px]" aria-label={uiCopy("اليوم التالي")}>
              <ChevronLeft className="h-5 w-5" />
            </Button>
            {!isToday && (
              <Button variant="ghost" onClick={() => onSelectDate(null)} className="h-10 rounded-[3px]">{uiCopy("اليوم")}</Button>
            )}
          </div>
        </div>

        {!loading && !failure && <div className="flex flex-wrap gap-2 text-xs" aria-label={uiCopy("ملخص اليوم")}>
          {isToday && <Badge className="border-0 bg-[#112b4f] text-white">{uiCopy("اليوم")}</Badge>}
          <Badge className={`border-0 ${STATUS_META.present.className}`}>{uiCopy("حاضر: ")}{counts.present}</Badge>
          <Badge className={`border-0 ${STATUS_META.late.className}`}>{uiCopy("متأخر: ")}{counts.late}</Badge>
          <Badge className={`border-0 ${STATUS_META.half_day.className}`}>{uiCopy("نصف يوم: ")}{counts.half_day}</Badge>
          <Badge className={`border-0 ${STATUS_META.absent.className}`}>{uiCopy("غائب: ")}{counts.absent}</Badge>
          <Badge variant="outline" className="text-gray-600 dark:text-gray-300">{uiCopy("لم يبصم بعد: ")}{counts.none}</Badge>
        </div>}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-gray-500" role="status">
            <Spinner className="h-4 w-4" />{uiCopy(" جارٍ تحميل السجل…")}</div>
        ) : failure ? (
          <div className="flex flex-col items-center gap-3 rounded-[3px] border border-red-100 bg-red-50 p-6 text-center text-sm text-red-700 dark:border-red-900/40 dark:bg-red-900/20 dark:text-red-300" role="alert">{uiCopy("تعذر تحميل نتائج البصمة: ")}{failure}
            <Button variant="outline" size="sm" onClick={() => { onRefresh(); log.refetch(); }} className="rounded-[3px]">{uiCopy("إعادة المحاولة")}</Button>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-12 text-center">
            <CalendarCheck className="mx-auto mb-3 h-12 w-12 text-gray-300 dark:text-gray-600" />
            <p className="text-gray-500 dark:text-gray-400">{uiCopy("لا يوجد موظفون نشطون")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--counter-grid)] overflow-hidden rounded-[3px] border border-[var(--counter-line)]">
            {entries.map((e) => {
              const r = e.row;
              const meta = r ? STATUS_META[r.status] ?? { label: r.status, className: "bg-gray-100 text-gray-700" } : null;
              return (
                <li key={e.id} className="p-4" data-attendance-employee={e.id}>
                  <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3 sm:flex sm:flex-wrap">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-[#112b4f] text-sm font-bold text-white" aria-hidden="true">
                      {e.name.charAt(0)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold text-gray-900 dark:text-white">{e.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {e.shift ? <>{uiCopy("الوردية ")}<bdi dir="ltr" className="whitespace-nowrap">{e.shift}</bdi></> : uiCopy("بلا وردية محددة")}
                      </p>
                    </div>
                    <div className="col-span-2 flex flex-wrap gap-2">
                    {meta ? (
                      <Badge className={`border-0 text-[0.8rem] ${meta.className}`}>{meta.label}</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[0.8rem] text-gray-600 dark:text-gray-300">{uiCopy("لا توجد بصمة مقبولة")}</Badge>
                    )}
                    {r && (r.correction ? (
                      <Badge variant="outline" className="gap-1 border-amber-300 text-[0.75rem] text-amber-800 dark:border-amber-800 dark:text-amber-200"><AlertTriangle className="h-3.5 w-3.5" />{uiCopy(" تصحيح إداري — ليس بصمة متحققة")}</Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1 text-[0.75rem] text-gray-600 dark:text-gray-300"><Fingerprint className="h-3.5 w-3.5" />{uiCopy(" نتيجة تلقائية من البصمات")}</Badge>
                    ))}
                    </div>
                  </div>
                  {r ? (
                    <>
                      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                        <Metric label={uiCopy("أول بصمة دخول")} value={{ text: r.checkInTime ?? "—" }} />
                        <Metric label={uiCopy("آخر بصمة خروج")} value={{ text: r.checkOutTime ?? "—" }} />
                        <Metric label={uiCopy("ساعات العمل")} value={hoursValue(r.workingHours)} />
                        <Metric label={uiCopy("التأخير")} value={minutesValue(r.lateMinutes)} />
                        <Metric label={uiCopy("الانصراف المبكر")} value={minutesValue(r.earlyLeaveMinutes)} />
                        <Metric label={uiCopy("العمل الإضافي")} value={hoursValue(r.overtimeHours)} />
                      </dl>
                      {r.correction && <p className="mt-2 rounded-[3px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-100">
                        <strong>{uiCopy("تصحيح إداري للانصراف — غير بصمة متحققة.")}</strong>{r.correction.correctedAt ? <>{uiCopy(" تم اعتماده في ")}<bdi dir="ltr">{r.correction.correctedAt}</bdi>.</> : null}{r.correction.correctedByName ? <>{uiCopy(" بواسطة ")}{r.correction.correctedByName}.</> : null}{r.correction.reason ? <>{uiCopy(" السبب: ")}{r.correction.reason}</> : null}
                      </p>}
                      {r.notes && <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">{r.notes}</p>}
                      {attendanceManager && date < today && Boolean(r.checkInTime) && !r.checkOutTime && !r.correction && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Badge className="border-0 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-200">{uiCopy("خروج مفقود")}</Badge>
                          <Button type="button" variant="outline" size="sm" className="h-9 rounded-[3px] border-amber-300 text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-100" data-correct-missing-checkout={r.id}
                            onClick={() => setCorrectionTarget({ employeeId: e.id, employeeName: e.name, date: r.date, checkInTime: r.checkInTime })}>{uiCopy("اعتماد انصراف مفقود")}</Button>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
                      {isToday
                        ? uiCopy("لم يبصم الموظف حضوره اليوم بعد.")
                        : uiCopy("لا توجد نتيجة للبصمة في هذا اليوم؛ قد يكون عطلة أو قبل بدء تفعيل الموظف.")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {correctionTarget && <MissingCheckoutCorrectionDialog
        target={correctionTarget}
        onClose={() => setCorrectionTarget(null)}
        onCorrected={async () => { await Promise.all([Promise.resolve(onRefresh()), log.refetch()]); }}
      />}
    </div>
  );
}
