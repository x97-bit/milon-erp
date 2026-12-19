import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, FileSearch, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import {
  hrPayrollAttendanceReportSchema,
  type HRPayrollAttendanceDay,
  type HRPayrollAttendanceReport,
} from "@shared/hrPayrollAttendanceReport";

function money(value: number | null | undefined, currency: string | null | undefined): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || (currency !== "IQD" && currency !== "USD")) return "غير موثق";
  return `${value.toLocaleString("en-US", currency === "USD" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })} ${currency === "IQD" ? "د.ع" : "USD"}`;
}
function minutes(value: number | null | undefined): string {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? `${value} دقيقة` : "غير متاح";
}
function hasHistoricalVerifiedEvidence(day: HRPayrollAttendanceDay): boolean {
  const deduction = day.deduction;
  return deduction?.historical === true
    && deduction.verification === "verified_snapshot"
    && deduction.policyVersion === "legacy_missing_out_half_day_v1";
}
function needsCurrentMissingCheckoutReview(day: HRPayrollAttendanceDay): boolean {
  const deduction = day.deduction;
  return day.missingCheckout
    && deduction?.historical !== true
    && deduction?.policyVersion === "missing_out_review_v2"
    && deduction.review.required === true;
}
function verification(day: HRPayrollAttendanceDay): string {
  if (hasHistoricalVerifiedEvidence(day)) return "دليل مالي تاريخي محفوظ — سياسة سابقة (v1)";
  if (needsCurrentMissingCheckoutReview(day)) return "انصراف غير مسجل — يحتاج معالجة";
  if (day.deduction?.verification === "verified_snapshot") return "خصم محفوظ موثق";
  if (day.deduction?.verification === "current_rules_estimate") return "تقدير بالقواعد الحالية";
  return "المبلغ اليومي غير موثق";
}
function missingCheckoutLateAmount(day: HRPayrollAttendanceDay): string {
  const late = day.deduction?.components.late;
  const currency = day.deduction?.currency;
  if (typeof late !== "number" || !Number.isSafeInteger(late) || late < 0 || (currency !== "IQD" && currency !== "USD")) {
    return "مبلغ تأخير الدخول غير متاح؛ لا يُفترض صفراً.";
  }
  const source = day.deduction?.verification === "current_rules_estimate" ? "تقدير" : "قيمة محفوظة";
  return `${source} لتأخير الدخول فقط: ${money(late, currency)}؛ ليس مبلغ تسوية نهائياً.`;
}
function notable(day: HRPayrollAttendanceDay): boolean {
  return !!day.administrativeInitialGrace || (day.lateMinutes ?? 0) > 0 || (day.rawLateMinutes ?? 0) > 0 || (day.earlyLeaveMinutes ?? 0) > 0 || day.missingCheckout || !!day.correction || (day.deduction?.totalAmount ?? 0) > 0 || ["absent", "half_day", "غائب", "نصف يوم بسبب التأخير"].includes(day.status);
}

/** Read-only, on-demand report. All monetary components come from the server. */
export default function HRDailyDeductionReport({ month, year, employeeId }: { month: number; year: number; employeeId?: string }) {
  const uiCopy = useDisplayCopy();
  const utils = trpc.useUtils();
  const sequence = useRef(0);
  const [report, setReport] = useState<HRPayrollAttendanceReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyExceptions, setOnlyExceptions] = useState(true);

  useEffect(() => {
    sequence.current += 1;
    setReport(null);
    setError(null);
    setBusy(false);
    return () => { sequence.current += 1; };
  }, [month, year, employeeId]);

  const load = async () => {
    if (busy) return;
    const token = ++sequence.current;
    setBusy(true);
    setReport(null);
    setError(null);
    try {
      const received = await utils.hr.payroll.attendanceReport.fetch({ month, year, employeeId }, { staleTime: 0, retry: false });
      if (token !== sequence.current) return;
      const validated = hrPayrollAttendanceReportSchema.parse(received);
      if (validated.period.month !== month || validated.period.year !== year || (employeeId && (validated.employees.length !== 1 || validated.employees[0]?.id !== employeeId))) throw new Error("استجابة التقرير لا تطابق الفترة أو الموظف المطلوب.");
      setReport(validated);
    } catch (failure) {
      if (token === sequence.current) setError(failure instanceof Error && failure.name !== "ZodError" ? failure.message : "تعذر التحقق من اكتمال بيانات الخصم. أعد طلب التقرير الحديث أو راجع الإدارة.");
    } finally {
      if (token === sequence.current) setBusy(false);
    }
  };

  return (
    <section className="counter-panel rounded-[8px]" aria-labelledby="hr-daily-deduction-title" data-hr-daily-deductions>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--counter-grid)] p-4">
        <div>
          <h3 id="hr-daily-deduction-title" className="text-base font-semibold text-foreground">{uiCopy("تفاصيل الخصم حسب اليوم")}</h3>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiCopy("تاريخ اليوم، دقائق التأخير المحتسبة، قيمة الخصم وسببه. القراءة لا تعيد حساب كشف مقفل ولا تصرف راتباً.")}</p>
        </div>
        <Button type="button" variant="outline" className="h-11 rounded-[8px]" onClick={() => void load()} disabled={busy} aria-busy={busy} data-load-daily-deductions>
          {busy ? <Spinner className="ms-1.5 h-4 w-4" /> : report ? <RefreshCw className="ms-1.5 h-4 w-4" /> : <FileSearch className="ms-1.5 h-4 w-4" />}
          {busy ? uiCopy("جارٍ طلب التفاصيل...") : report ? uiCopy("تحديث تفاصيل الخصم") : uiCopy("عرض تفاصيل الخصم")}
        </Button>
      </div>
      <div className="space-y-4 p-4">
        <p className="rounded-[8px] border border-[var(--pearl-hr-line)] bg-[var(--pearl-hr-warning-soft)] p-3 text-sm leading-7 text-[var(--pearl-hr-warning)]">
          <AlertTriangle className="ms-1 inline h-4 w-4" aria-hidden="true" />{uiCopy("مبلغ «تقدير بالقواعد الحالية» ليس إثباتاً لما خُصم قديماً. يظهر «خصم محفوظ موثق» فقط عندما يحفظ الكشف دليل اليوم. إجمالي الخصومات في الراتب قد يشمل جزاءات أو تعديلاً يدوياً، وليس التأخير وحده.")}</p>
        {error ? <div role="alert" className="rounded-[8px] border border-[var(--pearl-hr-danger)]/40 bg-[var(--pearl-hr-danger-soft)] p-3 text-sm text-[var(--pearl-hr-danger)]">{error}{uiCopy(" لم تُعرض بيانات محفوظة قديمة بدلاً من الاستجابة المتعثرة.")}</div> : null}
        {busy ? <div className="h-24 animate-pulse rounded-[8px] bg-[var(--counter-bar)]" role="status" aria-label={uiCopy("جارٍ تحميل تفاصيل الخصم")} /> : null}
        {!report && !busy && !error ? <p className="text-sm text-muted-foreground">{uiCopy("اضغط «عرض تفاصيل الخصم» لقراءة الفترة المحددة الآن. لن تُطلب أي حركة يومية قبل ذلك.")}</p> : null}
        {report ? <>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground">{uiCopy("الفترة ")}<bdi dir="ltr">{report.period.from} — {report.period.throughDate}</bdi>{uiCopy(" · إصدار حديث ")}<bdi dir="ltr">{new Date(report.generatedAt).toLocaleString("en-GB", { timeZone: "Asia/Baghdad", hour12: false })}</bdi></p>
            <Button type="button" variant="ghost" className="h-11 rounded-[8px]" aria-pressed={!onlyExceptions} onClick={() => setOnlyExceptions((current) => !current)}>{onlyExceptions ? uiCopy("عرض كل أيام الفترة") : uiCopy("التأخير والخصومات فقط")}</Button>
          </div>
          {report.employees.some((employee) => employee.attendance.days.some((day) => day.missingCheckout)) ? <p className="rounded-[8px] border border-[var(--pearl-hr-danger)]/40 bg-[var(--pearl-hr-danger-soft)] p-3 text-sm leading-7 text-[var(--pearl-hr-danger)]" data-missing-checkout-review-notice><strong>{uiCopy("انصراف غير مسجل — يحتاج معالجة.")}</strong>{uiCopy(" لا يُعامل كغياب أو نصف يوم تلقائياً، ولا يُفترض منه انصراف مبكر أو عمل إضافي. اتبع المسار القائم: ")}<strong>{uiCopy("مساحة الحضور ← تصحيح انصراف إداري")}</strong>{uiCopy(". هذه القراءة لا تثبت جاهزية الاعتماد أو الصرف؛ لا تعتمد إلا نتيجة الخادم عند الطلب.")}</p> : null}
          {report.employees.length === 0 ? <p className="text-sm text-muted-foreground">{uiCopy("لا يوجد تقرير موظف متاح لهذه الفترة.")}</p> : null}
          {report.employees.map((employee) => {
            const days = onlyExceptions ? employee.attendance.days.filter(notable) : employee.attendance.days;
            return <section key={employee.id} className="space-y-3" aria-label={uiCopy`تفاصيل خصم ${employee.name}`}>
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[var(--counter-grid)] pb-2">
                <h4 className="font-semibold text-foreground">{employee.name}</h4>
                <p className="text-sm text-muted-foreground">{uiCopy("إجمالي خصومات الكشف المحفوظ: ")}<strong className="counter-num text-foreground"><bdi dir="ltr">{money(employee.payroll?.deductions, employee.currency)}</bdi></strong> {employee.payroll?.locked ? uiCopy("· الكشف مقفل") : employee.payroll ? uiCopy("· مسودة") : uiCopy("· لا يوجد كشف محفوظ")}</p>
              </div>
              {employee.payroll ? <p className="text-xs text-muted-foreground">{uiCopy("آخر تحديث للكشف المحفوظ: ")}<bdi dir="ltr">{new Date(employee.payroll.updatedAt).toLocaleString("en-GB", { timeZone: "Asia/Baghdad", hour12: false })}</bdi>{uiCopy(". إصدار تقرير جديد لا يغيّر هذا الحساب.")}</p> : null}
              {employee.payroll && employee.storeOvertimePayPolicy?.enabled === false ? <p className="text-xs text-muted-foreground" data-stored-overtime-policy>{uiCopy("ساعات الإضافي مسجلة دون أجر اعتباراً من ")}<bdi dir="ltr">{employee.storeOvertimePayPolicy.effectiveFrom}</bdi>{uiCopy(" — دليل سياسة محفوظ في الكشف؛ أجر الإضافي المخزن: ")}{money(employee.payroll.overtime, employee.currency)}.</p> : null}
              {(employee.attendance.summary.administrativelyExcusedDays ?? 0) > 0 ? <p className="text-xs text-muted-foreground">{uiCopy("أيام معفاة إدارياً دون بصمة حضور: ")}{employee.attendance.summary.administrativelyExcusedDays}{uiCopy("؛ لا تدخل في عدد أيام الحضور الفعلي.")}</p> : null}
              {days.length === 0 ? <p className="text-sm text-muted-foreground">{uiCopy("لا توجد أيام تأخير أو خصم أو تصحيح ضمن العرض المحدد.")}</p> : <div className="overflow-x-auto rounded-[8px] border border-[var(--counter-grid)]" style={{ contain: "paint" }} tabIndex={0} role="region" aria-label={uiCopy`جدول خصم الأيام للموظف ${employee.name}`}>
                <table className="w-full min-w-[900px] text-sm" data-slot="table">
                  <thead><tr className="bg-[var(--counter-bar)] text-start text-xs text-muted-foreground"><th scope="col" className="p-3">{uiCopy("اليوم والوردية")}</th><th scope="col" className="p-3">{uiCopy("الدخول والخروج")}</th><th scope="col" className="p-3">{uiCopy("التأخير والسماح")}</th><th scope="col" className="p-3">{uiCopy("مبلغ اليوم أو حالة المراجعة")}</th><th scope="col" className="p-3">{uiCopy("السبب ومصدر المبلغ")}</th></tr></thead>
                  <tbody>{days.map((day) => {
                    const deduction = day.deduction;
                    const historicalEvidence = hasHistoricalVerifiedEvidence(day);
                    const currentMissingCheckoutReview = needsCurrentMissingCheckoutReview(day);
                    return <tr key={day.date} className="border-b border-[var(--counter-grid)] align-top last:border-0">
                      <td className="p-3"><strong><bdi dir="ltr">{day.date}</bdi></strong><p className="mt-1 text-xs text-muted-foreground"><bdi dir="ltr">{deduction?.scheduled.start ?? day.scheduledStartTime ?? "—"} — {deduction?.scheduled.end ?? day.scheduledEndTime ?? "—"}</bdi></p>{day.administrativeInitialGrace ? <p className="mt-1 text-xs font-semibold text-[var(--pearl-hr-warning)]">{day.status}</p> : null}</td>
                      <td className="p-3"><bdi dir="ltr">{day.checkInTime ?? "—"} — {day.checkOutTime ?? "—"}</bdi>{day.missingCheckout ? <p className="mt-1 text-xs font-semibold text-[var(--pearl-hr-danger)]">{uiCopy("انصراف غير مسجل — يحتاج معالجة")}</p> : null}{day.correction ? <p className="mt-1 text-xs text-[var(--pearl-hr-warning)]">{uiCopy("انصراف مصحح إدارياً، ليس بصمة أصلية")}</p> : null}</td>
                      <td className="p-3"><p>{uiCopy("خام: ")}<bdi>{minutes(deduction?.late.rawMinutes ?? day.rawLateMinutes)}</bdi></p><p>{uiCopy("السماح: ")}<bdi>{minutes(deduction?.late.graceMinutes)}</bdi></p><p className="font-semibold">{uiCopy("لخصم التأخير: ")}<bdi>{minutes(deduction?.late.chargeableMinutes)}</bdi></p>{deduction?.late.engineChargeableMinutes !== deduction?.late.chargeableMinutes ? <p className="mt-1 text-xs text-muted-foreground">{uiCopy("دقائق المحرك: ")}{minutes(deduction?.late.engineChargeableMinutes)}{uiCopy("؛ يفسر السبب استبعادها من خصم الدقائق.")}</p> : null}</td>
                      <td className="p-3">{currentMissingCheckoutReview ? <><strong className="text-[var(--pearl-hr-danger)]">{uiCopy("لا مبلغ تسوية نهائي")}</strong><p className="mt-2 text-xs leading-6 text-muted-foreground">{missingCheckoutLateAmount(day)}</p></> : <><strong className="counter-num"><bdi dir="ltr">{money(deduction?.totalAmount, deduction?.currency)}</bdi></strong>{historicalEvidence ? <p className="mt-1 text-xs font-semibold text-[var(--pearl-hr-success)]">{uiCopy("مبلغ تاريخي محفوظ وفق سياسة سابقة")}</p> : null}<div className="mt-2 space-y-1 text-xs text-muted-foreground"><p>{uiCopy("تأخير: ")}<bdi dir="ltr">{money(deduction?.components.late, deduction?.currency)}</bdi></p><p>{uiCopy("غياب/نصف يوم: ")}<bdi dir="ltr">{money(deduction?.components.absence, deduction?.currency)}</bdi></p><p>{uiCopy("خروج مبكر: ")}<bdi dir="ltr">{money(deduction?.components.earlyLeave, deduction?.currency)}</bdi></p></div></>}</td>
                      <td className="max-w-[260px] p-3"><span className={currentMissingCheckoutReview ? "font-semibold text-[var(--pearl-hr-danger)]" : deduction?.verification === "verified_snapshot" ? "font-semibold text-[var(--pearl-hr-success)]" : "font-semibold text-[var(--pearl-hr-warning)]"}>{verification(day)}</span>{currentMissingCheckoutReview ? <><p className="mt-1 break-words text-xs leading-6 text-muted-foreground">{uiCopy("لا يُستخدم الانصراف غير المسجل لتصنيف اليوم كغياب أو نصف يوم تلقائياً. راجع واعتمد تصحيح الانصراف الإداري من مساحة الحضور.")}</p><p className="mt-1 break-words text-xs leading-6 text-muted-foreground">{uiCopy("لا يُعرض أو يُفترض خصم خروج مبكر أو عمل إضافي لهذه الحالة.")}</p></> : <><p className="mt-1 break-words text-xs leading-6 text-muted-foreground">{deduction?.reason || uiCopy("الكشف القديم لا يحفظ سبباً ومبلغاً يومياً؛ لا يمكن إثباتهما من الإجمالي وحده.")}</p>{day.missingCheckout ? <p className="mt-1 break-words text-xs leading-6 text-[var(--pearl-hr-danger)]">{uiCopy("الحالة الحالية للحضور تحتاج معالجة؛ لا يغيّر ذلك الدليل المالي التاريخي المحفوظ.")}</p> : null}</>}{day.correction?.reason ? <p className="mt-1 break-words text-xs leading-6">{uiCopy("سبب التصحيح: ")}{day.correction.reason}</p> : null}</td>
                    </tr>;
                  })}</tbody>
                </table>
                {days.filter(day => !!day.administrativeInitialGrace).map(day => <p key={`grace-${day.date}`} className="p-3 text-xs leading-6 text-muted-foreground" data-initial-grace-reason><bdi dir="ltr">{day.date}</bdi> — {day.administrativeInitialGrace?.reason}. {day.deduction?.reason}</p>)}
              </div>}
            </section>;
          })}
          <p className="text-xs leading-6 text-muted-foreground">{uiCopy("تُقرَّب مكونات الرواتب على مستوى الفترة ثم تُوزَّع حصص الأيام على الخادم. قد يظهر فرق التقريب في إحدى حصص الأيام؛ لا يعاد جمع أو احتساب الأجور في هذا العرض.")}</p>
        </> : null}
      </div>
    </section>
  );
}
