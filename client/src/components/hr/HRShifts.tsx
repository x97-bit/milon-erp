import { useDisplayCopy } from "@/lib/displayCopy";
import { useHRWorkspaceLeaveGuard } from "./workspace/useHRWorkspaceLeaveGuard";
import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { WeeklyShiftEditor } from "./WeeklyShiftEditor";
import { WEEK_DAY_NAMES, type ShiftDayDraft } from "@/lib/attendance/shiftWeek";
import {
  ShiftDeductionFields,
  ShiftDeductionSummary,
  ShiftEngineRulesNotice,
  validateShiftDeductions,
  type AttendanceEngineRules,
} from "./ShiftDeductionRules";
import {
  AlertTriangle,
  Banknote,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";

const DAY_NAMES = WEEK_DAY_NAMES;

type ShiftDay = ShiftDayDraft;

type ShiftFormData = {
  name: string;
  startTime: string;
  endTime: string;
  allowedDelayMinutes: number;
  overtimeStartAfterMinutes: number;
  overtimePricePerHour: number;
  lateDeductionPerMinute: number;
  earlyLeaveDeductionPerMinute: number;
  absentDeductionDays: number;
  officialHours: number;
  breakDurationMinutes: number;
  notes: string;
  days: ShiftDay[];
};

type RosterEmployee = {
  id: string;
  name: string;
  jobTitle: string | null;
  shiftId: string | null;
};
type ShiftSummary = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  officialHours?: string | number | null;
  breakDurationMinutes?: number | null;
  allowedDelayMinutes?: number | null;
  lateDeductionPerMinute?: number | null;
  earlyLeaveDeductionPerMinute?: number | null;
  absentDeductionDays?: number | string | null;
  overtimePricePerHour?: number | null;
  notes?: string | null;
  days?: Array<
    Omit<ShiftDay, "customOfficialHours" | "hasCustomTime"> & {
      customOfficialHours?: string | number | null;
    }
  >;
  assignedCount?: number;
};

function blankDay(dayOfWeek: number): ShiftDay {
  return { dayOfWeek, isWorkDay: false, hasCustomTime: false };
}

function createDefaultForm(): ShiftFormData {
  return {
    name: "",
    // Empty on purpose: a shift must be given real business hours, never an assumed example timetable.
    startTime: "",
    endTime: "",
    allowedDelayMinutes: 15,
    overtimeStartAfterMinutes: 30,
    overtimePricePerHour: 0,
    lateDeductionPerMinute: 0,
    earlyLeaveDeductionPerMinute: 0,
    absentDeductionDays: 1,
    officialHours: 8,
    breakDurationMinutes: 60,
    notes: "",
    days: DAY_NAMES.map((_, dayOfWeek) => blankDay(dayOfWeek)),
  };
}

function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isOvernight(startTime: string, endTime: string): boolean {
  return isClockTime(startTime) && isClockTime(endTime) && startTime > endTime;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normaliseShiftForEditor(shift: any): ShiftFormData {
  // Preserve the server's actual day records. Missing legacy days remain missing until the manager edits them.
  const days = Array.isArray(shift.days)
    ? shift.days.map((day: any) => ({
        dayOfWeek: Number(day.dayOfWeek),
        isWorkDay: Boolean(day.isWorkDay),
        customStartTime: day.customStartTime ?? undefined,
        customEndTime: day.customEndTime ?? undefined,
        customOfficialHours:
          day.customOfficialHours === null ||
          day.customOfficialHours === undefined
            ? undefined
            : numberOr(day.customOfficialHours, 0),
        hasCustomTime: Boolean(day.customStartTime || day.customEndTime),
      }))
    : [];

  return {
    name: shift.name ?? "",
    startTime: shift.startTime ?? "",
    endTime: shift.endTime ?? "",
    allowedDelayMinutes: numberOr(shift.allowedDelayMinutes, 0),
    overtimeStartAfterMinutes: numberOr(shift.overtimeStartAfterMinutes, 0),
    overtimePricePerHour: numberOr(shift.overtimePricePerHour, 0),
    lateDeductionPerMinute: numberOr(shift.lateDeductionPerMinute, 0),
    earlyLeaveDeductionPerMinute: numberOr(
      shift.earlyLeaveDeductionPerMinute,
      0
    ),
    // `??` is deliberate: zero is a valid absence deduction and must survive edits.
    absentDeductionDays:
      shift.absentDeductionDays === null ||
      shift.absentDeductionDays === undefined
        ? 1
        : numberOr(shift.absentDeductionDays, 1),
    officialHours: numberOr(shift.officialHours, 8),
    breakDurationMinutes: numberOr(shift.breakDurationMinutes, 0),
    notes: shift.notes ?? "",
    days,
  };
}

function workDayLabels(
  days: Array<Pick<ShiftDay, "dayOfWeek" | "isWorkDay">> | undefined,
  uiCopy: ReturnType<typeof useDisplayCopy>
): string {
  const labels = (days ?? [])
    .filter(day => day.isWorkDay)
    .map(day => {
      const label = DAY_NAMES[day.dayOfWeek];
      return label ? uiCopy(label) : label;
    });
  if (labels.length === 0) return uiCopy("لم تُحدد أيام عمل");
  if (labels.length === 7) return uiCopy("كل أيام الأسبوع");
  return labels.join("، ");
}

function validateForm(form: ShiftFormData, isEditing: boolean): string | null {
  if (!form.name.trim()) return "أدخل اسم الوردية.";
  if (!isClockTime(form.startTime) || !isClockTime(form.endTime))
    return "أدخل وقت بداية ووقت انصراف صالحين.";
  if (form.startTime === form.endTime)
    return "لا يمكن أن يكون وقت الانصراف مساوياً لوقت البداية.";
  if (
    !Number.isFinite(form.officialHours) ||
    form.officialHours < 1 ||
    form.officialHours > 24
  )
    return "الساعات الرسمية يجب أن تكون بين 1 و24 ساعة.";
  if (
    !Number.isFinite(form.breakDurationMinutes) ||
    form.breakDurationMinutes < 0 ||
    form.breakDurationMinutes > 120
  )
    return "مدة الاستراحة يجب أن تكون بين 0 و120 دقيقة.";
  if (
    !Number.isFinite(form.allowedDelayMinutes) ||
    form.allowedDelayMinutes < 0 ||
    form.allowedDelayMinutes > 120
  )
    return "مهلة التأخير يجب أن تكون بين 0 و120 دقيقة.";
  const deductionIssue = validateShiftDeductions(form);
  if (deductionIssue) return deductionIssue;
  if (!isEditing && !form.days.some(day => day.isWorkDay))
    return "حدّد يوم عمل واحداً على الأقل لهذه الوردية.";

  for (const day of form.days) {
    if (!day.hasCustomTime) continue;
    if (
      !isClockTime(day.customStartTime ?? "") ||
      !isClockTime(day.customEndTime ?? "")
    ) {
      return `أدخل وقتَي اليوم المخصصين ليوم ${DAY_NAMES[day.dayOfWeek]}.`;
    }
    if (day.customStartTime === day.customEndTime)
      return `لا يمكن أن يتساوى وقتا يوم ${DAY_NAMES[day.dayOfWeek]}.`;
    if (
      day.customOfficialHours !== undefined &&
      (!Number.isFinite(day.customOfficialHours) ||
        day.customOfficialHours < 1 ||
        day.customOfficialHours > 24)
    ) {
      return `الساعات الرسمية المخصصة ليوم ${DAY_NAMES[day.dayOfWeek]} يجب أن تكون بين 1 و24.`;
    }
  }

  return null;
}

function serializeDays(days: ShiftDay[]) {
  return days.map(({ hasCustomTime: _hasCustomTime, ...day }) => ({
    ...day,
    customStartTime: day.customStartTime || undefined,
    customEndTime: day.customEndTime || undefined,
    customOfficialHours: day.customOfficialHours,
  }));
}

function formSignature(form: ShiftFormData): string {
  return JSON.stringify(form);
}

type HRShiftsProps = {
  engineRules?: AttendanceEngineRules;
  onOpenAttendanceSettings?: () => void;
  /** The workspace owns the contextual heading, so the legacy heading is omitted. */
  embedded?: boolean;
  labelledBy?: string;
  /** Reports an unsaved shift draft; the workspace/root owns actual navigation confirmation. */
  onDirtyChange?: (dirty: boolean) => void;
  /** A monotonic trigger used by the workspace action bar to open the existing create dialog. */
  createRequest?: number;
};

export function HRShifts({
  engineRules,
  onOpenAttendanceSettings,
  embedded = false,
  labelledBy,
  onDirtyChange,
  createRequest = 0,
}: HRShiftsProps = {}) {
  const uiCopy = useDisplayCopy();
  const { isRtl } = useWorkspaceLanguage();
  const { canManage, canView } = usePermissions();
  const canViewShifts = canView("hrShifts");
  const canManageShifts = canViewShifts && canManage("hrShifts");
  const utils = trpc.useUtils();

  const shiftsQuery = trpc.hr.shifts.list.useQuery(undefined, {
    enabled: canViewShifts,
  });
  const rosterQuery = trpc.hr.shifts.roster.useQuery(undefined, {
    enabled: canViewShifts,
  });
  const shifts = (shiftsQuery.data ?? []) as ShiftSummary[];
  const roster = (rosterQuery.data ?? []) as RosterEmployee[];

  const [showForm, setShowForm] = useState(false);
  const [rulesOnly, setRulesOnly] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ShiftFormData>(() => createDefaultForm());
  const [formBaseline, setFormBaseline] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [showAssign, setShowAssign] = useState(false);
  const [assignShiftId, setAssignShiftId] = useState<string | null>(null);
  const [initialEmployeeIds, setInitialEmployeeIds] = useState<string[]>([]);
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ShiftSummary | null>(null);
  const formSubmitLock = useRef(false);
  const assignmentSaveLock = useRef(false);
  const deleteLock = useRef(false);

  const invalidateSchedule = async () => {
    await Promise.all([
      utils.hr.shifts.list.invalidate(),
      utils.hr.shifts.roster.invalidate(),
      utils.hr.shifts.getById.invalidate(),
      utils.hr.payroll.invalidate(),
      utils.attendance.admin.overview.invalidate(),
      utils.hr.attendance.list.invalidate(),
      utils.hr.attendance.dashboardOverview.invalidate(),
      utils.hr.attendance.monthlySummary.invalidate(),
    ]);
  };

  const createMutation = trpc.hr.shifts.create.useMutation();
  const updateMutation = trpc.hr.shifts.update.useMutation();
  const deleteMutation = trpc.hr.shifts.delete.useMutation();
  const bulkAssignMutation = trpc.hr.shifts.bulkAssign.useMutation();
  const assignToEmployeeMutation =
    trpc.hr.shifts.assignToEmployee.useMutation();

  const formPending = createMutation.isPending || updateMutation.isPending;
  const assignmentPending =
    bulkAssignMutation.isPending || assignToEmployeeMutation.isPending;
  const formDirty = Boolean(
    showForm &&
    canManageShifts &&
    formBaseline &&
    formSignature(form) !== formBaseline
  );
  // The schedule parent owns embedded dirty prompts; this child still owns
  // pending shift writes and assignments, which cannot be discarded.
  useHRWorkspaceLeaveGuard(!embedded && formDirty, "توجد تعديلات وردية غير محفوظة. هل تريد تجاهلها والمغادرة؟", formPending || assignmentPending || deleteMutation.isPending);
  const handledCreateRequest = useRef(createRequest);

  const selectedShift = useMemo(
    () => shifts.find(shift => shift.id === assignShiftId) ?? null,
    [assignShiftId, shifts]
  );

  useEffect(() => {
    onDirtyChange?.(formDirty);
  }, [formDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const closeForm = () => {
    if (formPending || formSubmitLock.current) return;
    if (formDirty && !window.confirm(uiCopy("توجد تعديلات وردية غير محفوظة. هل تريد تجاهلها؟"))) return;
    setShowForm(false);
    setFormBaseline(null);
    setFormError(null);
  };

  const openCreate = () => {
    if (!canManageShifts) return;
    setEditingId(null);
    setRulesOnly(false);
    const nextForm = createDefaultForm();
    setForm(nextForm);
    setFormBaseline(formSignature(nextForm));
    setFormError(null);
    setShowForm(true);
  };

  const openEdit = async (shift: ShiftSummary, financialOnly = false) => {
    if (!canManageShifts || loadingEditId || formSubmitLock.current) return;
    setLoadingEditId(shift.id);
    setFormError(null);
    try {
      const fullShift = await utils.hr.shifts.getById.fetch({ id: shift.id });
      const nextForm = normaliseShiftForEditor(fullShift);
      setForm(nextForm);
      setFormBaseline(formSignature(nextForm));
      setRulesOnly(financialOnly);
      setEditingId(shift.id);
      setShowForm(true);
    } catch (error) {
      // Never open with a default day schedule: doing so could overwrite custom saved days.
      const message = errorMessage(error, "تعذر تحميل تفاصيل الوردية.");
      setFormError(message);
      toast.error(
        financialOnly
          ? uiCopy("تعذر فتح إعدادات الخصم. لم تتغير القواعد المحفوظة.")
          : uiCopy("تعذر فتح تعديل الأوقات. لم تُغيّر أيام الوردية المحفوظة.")
      );
    } finally {
      setLoadingEditId(null);
    }
  };

  useEffect(() => {
    if (
      !embedded ||
      !canManageShifts ||
      createRequest <= handledCreateRequest.current
    )
      return;
    handledCreateRequest.current = createRequest;
    openCreate();
    // `createRequest` is an explicit monotonic signal; reopening from it must not react to form edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageShifts, createRequest, embedded]);

  const submitForm = async () => {
    if (!canManageShifts || formPending || formSubmitLock.current) return;
    const issue = rulesOnly
      ? validateShiftDeductions(form)
      : validateForm(form, Boolean(editingId));
    if (issue) {
      setFormError(issue);
      return;
    }

    setFormError(null);
    formSubmitLock.current = true;
    const payload = {
      ...form,
      name: form.name.trim(),
      notes: form.notes.trim(),
      days: serializeDays(form.days),
    };
    try {
      if (editingId) {
        // A financial-only save must not rewrite clocks, weekday rows, assignments or legacy OT thresholds.
        await updateMutation.mutateAsync(
          rulesOnly
            ? {
                id: editingId,
                allowedDelayMinutes: form.allowedDelayMinutes,
                lateDeductionPerMinute: form.lateDeductionPerMinute,
                earlyLeaveDeductionPerMinute: form.earlyLeaveDeductionPerMinute,
                absentDeductionDays: form.absentDeductionDays,
                overtimePricePerHour: form.overtimePricePerHour,
              }
            : { id: editingId, ...payload }
        );
        toast.success(
          rulesOnly
            ? uiCopy("تم حفظ قواعد الخصم. تُستخدم عند إصدار كشف جديد.")
            : uiCopy("تم تحديث أوقات الوردية وقواعد الخصم.")
        );
      } else {
        await createMutation.mutateAsync(payload);
        toast.success(uiCopy("تم إنشاء الوردية. اربط الموظفين عند جاهزية جدولهم."));
      }
    } catch (error) {
      setFormError(
        errorMessage(error, "تعذر حفظ الوردية. راجع البيانات وحاول مرة أخرى.")
      );
      formSubmitLock.current = false;
      return;
    }
    setShowForm(false);
    setEditingId(null);
    setForm(createDefaultForm());
    setFormBaseline(null);
    try {
      await invalidateSchedule();
    } catch {
      // A cache-refresh failure is not a rejected save and must not invite a duplicate write.
      toast.warning(
        uiCopy("تم الحفظ، لكن تعذر تحديث العرض. حدّث الصفحة للتحقق من القواعد المحفوظة.")
      );
    } finally {
      formSubmitLock.current = false;
    }
  };

  const openAssign = (shiftId: string) => {
    if (!canManageShifts) return;
    const assigned = roster
      .filter(employee => employee.shiftId === shiftId)
      .map(employee => employee.id);
    setAssignShiftId(shiftId);
    setInitialEmployeeIds(assigned);
    setSelectedEmployees(assigned);
    setAssignError(null);
    setShowAssign(true);
  };

  const toggleEmployee = (employeeId: string, checked: boolean) => {
    setSelectedEmployees(selected =>
      checked
        ? [...new Set([...selected, employeeId])]
        : selected.filter(id => id !== employeeId)
    );
  };

  const closeAssign = () => {
    if (assignmentPending || assignmentSaveLock.current) return;
    setShowAssign(false);
    setAssignError(null);
  };

  const saveAssignments = async () => {
    if (!assignShiftId || assignmentPending || assignmentSaveLock.current)
      return;
    setAssignError(null);
    const newlySelected = selectedEmployees.filter(
      id => !initialEmployeeIds.includes(id)
    );
    const removed = initialEmployeeIds.filter(
      id => !selectedEmployees.includes(id)
    );
    if (newlySelected.length === 0 && removed.length === 0) {
      setShowAssign(false);
      return;
    }

    assignmentSaveLock.current = true;
    let bound = 0;
    let unbound = 0;
    const failures: string[] = [];

    if (newlySelected.length > 0) {
      try {
        await bulkAssignMutation.mutateAsync({
          employeeIds: newlySelected,
          shiftId: assignShiftId,
        });
        bound = newlySelected.length;
      } catch (error) {
        failures.push(errorMessage(error, "تعذر ربط الموظفين الجدد."));
      }
    }

    // Disconnect one by one so a later failure does not hide earlier successful unlinks.
    for (const employeeId of removed) {
      try {
        await assignToEmployeeMutation.mutateAsync({
          employeeId,
          shiftId: null,
        });
        unbound += 1;
      } catch (error) {
        failures.push(errorMessage(error, "تعذر فك ربط أحد الموظفين."));
      }
    }

    if (bound || unbound) await invalidateSchedule();

    if (failures.length > 0) {
      const summary = `${bound ? `تم ربط ${bound} موظف${bound === 1 ? "" : "ين"}` : ""}${bound && unbound ? " و" : ""}${unbound ? `تم فك ربط ${unbound} موظف${unbound === 1 ? "" : "ين"}` : ""}`;
      setAssignError(`${summary ? `${summary}. ` : ""}${failures[0]}`);
      toast.error(
        summary ? uiCopy`${summary}. تعذر إكمال بعض التغييرات.` : failures[0]
      );
      assignmentSaveLock.current = false;
      return;
    }

    toast.success(
      `${bound ? `تم ربط ${bound} موظف${bound === 1 ? "" : "ين"}` : ""}${bound && unbound ? " و" : ""}${unbound ? `تم فك ربط ${unbound} موظف${unbound === 1 ? "" : "ين"}` : ""}.`
    );
    setShowAssign(false);
    setInitialEmployeeIds([]);
    setSelectedEmployees([]);
    assignmentSaveLock.current = false;
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteMutation.isPending || deleteLock.current) return;
    deleteLock.current = true;
    try {
      await deleteMutation.mutateAsync({ id: deleteTarget.id });
      await invalidateSchedule();
      toast.success(uiCopy("تم حذف الوردية وفك ربط موظفيها."));
      setDeleteTarget(null);
    } catch (error) {
      toast.error(errorMessage(error, "تعذر حذف الوردية."));
    } finally {
      deleteLock.current = false;
    }
  };

  if (!canViewShifts) {
    return (
      <section
        className="counter-panel rounded-[3px] p-5 text-sm text-muted-foreground"
        aria-label={uiCopy("الدوام والورديات")}
      >{uiCopy("ليس لديك صلاحية عرض الدوام والورديات.")}</section>
    );
  }

  if (shiftsQuery.isLoading || rosterQuery.isLoading) {
    return (
      <section
        className="counter-panel flex items-center gap-2 rounded-[3px] p-5 text-sm text-muted-foreground"
        aria-busy="true"
      >
        <Loader2 className="h-4 w-4 animate-spin text-[#b65422]" />{uiCopy(" جاري تحميل الدوام والورديات...")}</section>
    );
  }

  if (shiftsQuery.error || rosterQuery.error) {
    return (
      <section
        className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-200"
        role="alert"
      >
        <span className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" />{" "}
          {errorMessage(
            shiftsQuery.error ?? rosterQuery.error,
            "تعذر تحميل الدوام والورديات."
          )}
        </span>
        <Button
          variant="outline"
          className="h-11 rounded-[3px]"
          onClick={() => {
            void shiftsQuery.refetch();
            void rosterQuery.refetch();
          }}
        >
          <RefreshCw className="ml-1.5 h-4 w-4" />{uiCopy(" إعادة المحاولة")}</Button>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={
        embedded
          ? (labelledBy ?? "hr-schedule-shifts-title")
          : "hr-shifts-title"
      }
      className="space-y-4"
      dir={isRtl ? "rtl" : "ltr"}
    >
      {!embedded && (
        <header className="counter-panel rounded-[3px] bg-[var(--counter-bar)] p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid h-10 w-10 place-items-center rounded-[3px] bg-[#112b4f] text-white shadow-none dark:bg-[#314064]">
                  <Clock3 className="h-5 w-5" />
                </span>
                <div>
                  <h2
                    id="hr-shifts-title"
                    className="text-lg font-bold tracking-tight text-[#112b4f] dark:text-white"
                  >{uiCopy("الدوام والورديات")}</h2>
                  <p
                    className="mt-0.5 text-xs font-medium uppercase tracking-[0.08em] text-[#b65422]"
                    dir="ltr"
                  >
                    Work hours & shifts
                  </p>
                </div>
              </div>
              <p
                className="mt-4 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300"
                style={{ textWrap: "pretty" }}
              >{uiCopy("هذه المواعيد مرجع للبصمة المقبولة والرواتب، ولا تسجّل حضوراً. حدّد أوقات الوردية وأيامها أولاً، ثم اربط الموظف عندما يصبح جدوله مؤكداً.")}</p>
            </div>
            {canManageShifts && (
              <Button
                onClick={openCreate}
                className="counter-action-primary h-11 shrink-0 px-4"
              >
                <Plus className="ml-1.5 h-4 w-4" />{uiCopy(" وردية جديدة")}</Button>
            )}
          </div>
        </header>
      )}

      <ShiftEngineRulesNotice
        rules={engineRules}
        onOpenSettings={
          canManage("hrAttendance") ? onOpenAttendanceSettings : undefined
        }
      />

      {formError && !showForm && (
        <p
          role="alert"
          className="rounded-[3px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-200"
        >
          {formError}
        </p>
      )}

      {shifts.length === 0 ? (
        <Card className="counter-panel border-dashed border-[#112b4f]/20 bg-card">
          <CardContent className="flex flex-col items-center justify-center px-5 py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-[3px] bg-[#f7ecdf] text-[#b65422] dark:bg-[#b65422]/15 dark:text-orange-200">
              <CalendarDays className="h-6 w-6" />
            </span>
            <h3 className="mt-4 font-semibold text-foreground">{uiCopy("لا توجد ورديات بعد")}</h3>
            <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">{uiCopy("لا نفترض جدولاً جاهزاً أو وقتاً لأي موظف. أنشئ وردية عندما تتأكد من وقتها وأيام عملها.")}</p>
            {canManageShifts && (
              <Button
                variant="outline"
                onClick={openCreate}
                className="mt-5 h-11 rounded-[3px]"
              >
                <Plus className="ml-1.5 h-4 w-4" />{uiCopy(" إضافة وردية")}</Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {shifts.map(shift => {
            const overnight = isOvernight(shift.startTime, shift.endTime);
            const assignedCount = Number(shift.assignedCount ?? 0);
            return (
              <article
                key={shift.id}
                className="counter-panel overflow-hidden rounded-[3px] transition-colors hover:border-[#b65422]"
              >
                <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-5 py-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold text-[#112b4f] dark:text-white">
                        {shift.name}
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                        <span
                          className="inline-flex items-center gap-1.5 font-semibold"
                          dir="ltr"
                        >
                          <Clock3 className="h-4 w-4 text-[#b65422]" />{" "}
                          {shift.startTime} — {shift.endTime}
                        </span>
                        {overnight && (
                          <span className="rounded-md bg-[#f7ecdf] px-2 py-0.5 text-xs font-medium text-[#8a3e17] dark:bg-[#b65422]/20 dark:text-orange-100">{uiCopy("الانصراف في اليوم التالي")}</span>
                        )}
                      </div>
                    </div>
                    <span className="inline-flex w-fit items-center gap-1.5 rounded-[3px] bg-[#112b4f]/[0.06] px-2.5 py-1 text-xs font-semibold text-[#112b4f] dark:bg-white/10 dark:text-slate-100">
                      <UsersRound className="h-3.5 w-3.5 text-[#b65422]" />{" "}
                      {assignedCount}{uiCopy(" موظف")}{assignedCount === 1 ? "" : uiCopy("ين")}
                    </span>
                  </div>
                </div>
                <div className="space-y-4 px-5 py-4">
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                    <div className="rounded-[3px] bg-muted/60 p-3">
                      <dt className="text-xs text-muted-foreground">{uiCopy("الساعات الرسمية")}</dt>
                      <dd className="mt-1 font-semibold text-foreground">
                        {numberOr(shift.officialHours, 8)}{uiCopy(" ساعة")}</dd>
                    </div>
                    <div className="rounded-[3px] bg-muted/60 p-3">
                      <dt className="text-xs text-muted-foreground">{uiCopy("الاستراحة")}</dt>
                      <dd className="mt-1 font-semibold text-foreground">
                        {numberOr(shift.breakDurationMinutes, 0)}{uiCopy(" دقيقة")}</dd>
                    </div>
                    <div className="rounded-[3px] bg-muted/60 p-3">
                      <dt className="text-xs text-muted-foreground">{uiCopy("مهلة التأخير")}</dt>
                      <dd className="mt-1 font-semibold text-foreground">
                        {numberOr(shift.allowedDelayMinutes, 0)}{uiCopy(" دقيقة")}</dd>
                    </div>
                  </dl>
                  <ShiftDeductionSummary rules={shift} />
                  <div className="rounded-[3px] border border-[#112b4f]/10 px-3 py-2.5 text-sm dark:border-white/10">
                    <span className="font-medium text-[#112b4f] dark:text-slate-100">{uiCopy("أيام العمل:")}{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {workDayLabels(shift.days, uiCopy)}
                    </span>
                  </div>
                  {Boolean(shift.days?.length) && (
                    <dl
                      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                      aria-label={uiCopy("جدول الأسبوع المحفوظ")}
                    >
                      {DAY_NAMES.map((name, dayOfWeek) => {
                        const day = shift.days?.find(
                          row => row.dayOfWeek === dayOfWeek
                        );
                        const start = day?.customStartTime || shift.startTime;
                        const end = day?.customEndTime || shift.endTime;
                        return (
                          <div
                            key={dayOfWeek}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] bg-muted/40 px-3 py-2.5 text-sm"
                          >
                            <dt className="font-medium">{uiCopy(name)}</dt>
                            <dd className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                              {!day ? (
                                uiCopy("غير محدد")
                              ) : !day.isWorkDay ? (
                                uiCopy("راحة")
                              ) : (
                                <>
                                  <span
                                    dir="ltr"
                                    className="font-medium tabular-nums text-foreground"
                                  >
                                    {start} — {end}
                                  </span>
                                  {Boolean(
                                    day.customStartTime || day.customEndTime
                                  ) && (
                                    <span className="text-xs text-[#b65422] dark:text-orange-200">{uiCopy("وقت خاص")}</span>
                                  )}
                                  {isOvernight(start, end) && (
                                    <span className="text-xs">{uiCopy("اليوم التالي")}</span>
                                  )}
                                </>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                  {shift.notes && (
                    <p
                      className="text-sm leading-6 text-muted-foreground"
                      style={{ textWrap: "pretty" }}
                    >
                      {shift.notes}
                    </p>
                  )}
                  {canManageShifts && (
                    <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                      <Button
                        variant="outline"
                        className="h-11 gap-2 rounded-[3px] border-[#b65422]/40 text-[#8a3e17] dark:text-orange-200"
                        onClick={() => void openEdit(shift, true)}
                        disabled={Boolean(loadingEditId)}
                        aria-label={uiCopy`إعدادات الخصم — ${shift.name}`}
                      >
                        <Banknote className="h-4 w-4" strokeWidth={1.8} />{" "}{uiCopy("إعدادات الخصم")}</Button>
                      <Button
                        variant="outline"
                        className="h-11 rounded-[3px]"
                        onClick={() => void openEdit(shift)}
                        disabled={loadingEditId === shift.id}
                      >
                        {loadingEditId === shift.id ? (
                          <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />
                        ) : (
                          <Edit3 className="ml-1.5 h-4 w-4" />
                        )}{" "}{uiCopy("تعديل الأوقات")}</Button>
                      <Button
                        variant="outline"
                        className="h-11 rounded-[3px]"
                        onClick={() => openAssign(shift.id)}
                        disabled={rosterQuery.isFetching}
                      >
                        <UsersRound className="ml-1.5 h-4 w-4" />{uiCopy(" ربط الموظفين")}</Button>
                      <Button
                        variant="ghost"
                        className="mr-auto h-11 rounded-[3px] text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
                        onClick={() => setDeleteTarget(shift)}
                      >
                        <Trash2 className="ml-1.5 h-4 w-4" />{uiCopy(" حذف")}</Button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog
        open={showForm && canManageShifts}
        onOpenChange={open => {
          if (!open) closeForm();
        }}
      >
        <DialogContent
          dir={isRtl ? "rtl" : "ltr"}
          className="max-h-[92vh] sm:max-w-4xl overflow-y-auto p-0"
          showCloseButton={!formPending}
          onEscapeKeyDown={event => {
            if (formPending || formSubmitLock.current) event.preventDefault();
          }}
          onPointerDownOutside={event => {
            if (formPending || formSubmitLock.current) event.preventDefault();
          }}
        >
          <div className="border-b border-border bg-[#fffdf7] px-5 py-5 dark:bg-[#202847] sm:px-6">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-[#112b4f] dark:text-white">
                <Banknote
                  className="h-5 w-5 text-[#b65422]"
                  strokeWidth={1.8}
                />{" "}
                {rulesOnly
                  ? uiCopy`إعدادات الخصم — ${form.name}`
                  : editingId
                    ? uiCopy("تعديل أوقات الوردية وقواعد الخصم")
                    : uiCopy("وردية جديدة")}
              </DialogTitle>
              <DialogDescription className="leading-6">
                {rulesOnly
                  ? uiCopy("تعديل مبالغ الخصم ومهلة التأخير فقط؛ أوقات الدوام وأيام الأسبوع وربط الموظفين تبقى كما هي.")
                  : uiCopy("الأوقات والقواعد هنا مرجع للبصمة المقبولة وحساب الراتب. لن تُسجّل حضوراً ولن تُربط بموظف تلقائياً.")}
              </DialogDescription>
            </DialogHeader>
          </div>
          <div className="space-y-6 px-5 py-5 sm:px-6">
            {formError && (
              <p
                role="alert"
                className="rounded-[3px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-200"
              >
                {formError}
              </p>
            )}
            {!rulesOnly && (
              <fieldset className="space-y-4">
                <legend className="text-sm font-bold text-[#112b4f] dark:text-white">{uiCopy("أساس الوردية")}{" "}
                  <span className="font-normal text-muted-foreground" dir="ltr">
                    Shift basics
                  </span>
                </legend>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <Label htmlFor="shift-name">{uiCopy("اسم الوردية ")}<span className="text-red-600">*</span>
                    </Label>
                    <Input
                      id="shift-name"
                      value={form.name}
                      onChange={event =>
                        setForm(current => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                      placeholder={uiCopy("مثال: وردية المبيعات")}
                      maxLength={100}
                      className="mt-1 h-11"
                      disabled={formPending}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="shift-start-time">{uiCopy("وقت البداية ")}<span className="text-red-600">*</span>
                      </Label>
                      <Input
                        id="shift-start-time"
                        type="time"
                        dir="ltr"
                        value={form.startTime}
                        onChange={event =>
                          setForm(current => ({
                            ...current,
                            startTime: event.target.value,
                          }))
                        }
                        className="mt-1 h-11 text-left"
                        disabled={formPending}
                      />
                    </div>
                    <div>
                      <Label htmlFor="shift-end-time">{uiCopy("وقت الانصراف ")}<span className="text-red-600">*</span>
                      </Label>
                      <Input
                        id="shift-end-time"
                        type="time"
                        dir="ltr"
                        value={form.endTime}
                        onChange={event =>
                          setForm(current => ({
                            ...current,
                            endTime: event.target.value,
                          }))
                        }
                        className="mt-1 h-11 text-left"
                        disabled={formPending}
                      />
                    </div>
                  </div>
                </div>
                {isOvernight(form.startTime, form.endTime) && (
                  <p className="flex items-center gap-2 rounded-[3px] bg-[#f7ecdf] px-3 py-2.5 text-sm text-[#8a3e17] dark:bg-[#b65422]/20 dark:text-orange-100">
                    <Clock3 className="h-4 w-4" />{uiCopy(" الانصراف في اليوم التالي")}</p>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <Label htmlFor="shift-official-hours">{uiCopy("الساعات الرسمية")}</Label>
                    <Input
                      id="shift-official-hours"
                      type="number"
                      min={1}
                      max={24}
                      value={form.officialHours}
                      onChange={event =>
                        setForm(current => ({
                          ...current,
                          officialHours:
                            event.target.value === ""
                              ? 0
                              : Number(event.target.value),
                        }))
                      }
                      className="mt-1 h-11"
                      disabled={formPending}
                    />
                  </div>
                  <div>
                    <Label htmlFor="shift-break-minutes">{uiCopy("مدة الاستراحة (دقيقة)")}</Label>
                    <Input
                      id="shift-break-minutes"
                      type="number"
                      min={0}
                      max={120}
                      value={form.breakDurationMinutes}
                      onChange={event =>
                        setForm(current => ({
                          ...current,
                          breakDurationMinutes:
                            event.target.value === ""
                              ? 0
                              : Number(event.target.value),
                        }))
                      }
                      className="mt-1 h-11"
                      disabled={formPending}
                    />
                  </div>
                </div>
              </fieldset>
            )}

            <ShiftDeductionFields
              value={form}
              disabled={formPending}
              onChange={patch => setForm(current => ({ ...current, ...patch }))}
            />

            {!rulesOnly && (
              <WeeklyShiftEditor
                days={form.days}
                startTime={form.startTime}
                endTime={form.endTime}
                disabled={formPending}
                onChange={days => setForm(current => ({ ...current, days }))}
              />
            )}

            {!rulesOnly && (
              <div>
                <Label htmlFor="shift-notes">{uiCopy("ملاحظات (اختياري)")}</Label>
                <Textarea
                  id="shift-notes"
                  value={form.notes}
                  onChange={event =>
                    setForm(current => ({
                      ...current,
                      notes: event.target.value,
                    }))
                  }
                  placeholder={uiCopy("أضف تعليمات الوردية إن لزم")}
                  maxLength={500}
                  className="mt-1 min-h-20 resize-y"
                  disabled={formPending}
                />
              </div>
            )}
          </div>
          <DialogFooter className="sticky bottom-0 border-t border-border bg-card px-5 py-4 sm:px-6">
            <Button
              variant="outline"
              onClick={closeForm}
              disabled={formPending}
              className="h-11 rounded-[3px]"
            >{uiCopy("إلغاء")}</Button>
            <Button
              onClick={() => void submitForm()}
              disabled={formPending}
              className="h-11 rounded-[3px] bg-[#112b4f] px-5 text-white hover:bg-[#0c213d] dark:bg-[#d9824b] dark:text-[#1b2038] dark:hover:bg-[#ee9a64]"
            >
              {formPending ? (
                <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="ml-1.5 h-4 w-4" />
              )}{" "}
              {rulesOnly
                ? uiCopy("حفظ قواعد الخصم")
                : editingId
                  ? uiCopy("حفظ الأوقات والقواعد")
                  : uiCopy("إنشاء الوردية")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showAssign}
        onOpenChange={open => {
          if (!open) closeAssign();
        }}
      >
        <DialogContent
          className="max-h-[88vh] max-w-xl overflow-y-auto"
          showCloseButton={!assignmentPending}
          onEscapeKeyDown={event => {
            if (assignmentPending) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UsersRound className="h-5 w-5 text-[#b65422]" />{uiCopy(" ربط الموظفين")}</DialogTitle>
            <DialogDescription>{uiCopy("اختر الموظفين لهذه الوردية. إزالة العلامة تفك الربط؛ لا يُعطى أي موظف وقتاً افتراضياً.")}</DialogDescription>
          </DialogHeader>
          {assignError && (
            <p
              role="alert"
              className="rounded-[3px] border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-200"
            >
              {assignError}
            </p>
          )}
          <div className="rounded-[3px] border border-[#112b4f]/10 bg-[#fffdf7] px-3 py-2 text-sm dark:border-white/10 dark:bg-[#202847]">
            <span className="font-semibold text-[#112b4f] dark:text-white">
              {selectedShift?.name ?? uiCopy("الوردية")}
            </span>
            <span className="text-muted-foreground">
              {" "}{uiCopy("· اختر من الموظفين النشطين فقط")}</span>
          </div>
          {roster.length === 0 ? (
            <div className="rounded-[3px] border border-dashed p-6 text-center text-sm text-muted-foreground">{uiCopy("لا يوجد موظفون نشطون لربطهم بهذه الوردية.")}</div>
          ) : (
            <div
              className="max-h-[48vh] space-y-2 overflow-y-auto pr-1"
              role="group"
              aria-label={uiCopy("الموظفون النشطون")}
            >
              {roster.map(employee => {
                const checked = selectedEmployees.includes(employee.id);
                return (
                  <label
                    key={employee.id}
                    htmlFor={`shift-employee-${employee.id}`}
                    className={`flex cursor-pointer items-center gap-3 rounded-[3px] border p-3 transition-colors ${checked ? "border-[#b65422]/40 bg-[#fff9f2] dark:border-[#d9824b]/40 dark:bg-[#b65422]/10" : "border-border hover:bg-muted/50"}`}
                  >
                    <Checkbox
                      id={`shift-employee-${employee.id}`}
                      checked={checked}
                      onCheckedChange={value =>
                        toggleEmployee(employee.id, value === true)
                      }
                      disabled={assignmentPending}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">
                        {employee.name}
                      </span>
                      {employee.jobTitle && (
                        <span className="block text-xs text-muted-foreground">
                          {employee.jobTitle}
                        </span>
                      )}
                    </span>
                    {!employee.shiftId && (
                      <span className="text-xs text-amber-700 dark:text-amber-300">{uiCopy("لم يُعطَ وقتاً بعد")}</span>
                    )}
                    {employee.shiftId && employee.shiftId !== assignShiftId && (
                      <span className="text-xs text-muted-foreground">{uiCopy("مرتبط بورديّة أخرى")}</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={closeAssign}
              disabled={assignmentPending}
              className="h-11 rounded-[3px]"
            >{uiCopy("إلغاء")}</Button>
            <Button
              onClick={() => void saveAssignments()}
              disabled={assignmentPending}
              className="h-11 rounded-[3px] bg-[#112b4f] text-white hover:bg-[#0c213d] dark:bg-[#d9824b] dark:text-[#1b2038] dark:hover:bg-[#ee9a64]"
            >
              {assignmentPending && (
                <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />
              )}{" "}{uiCopy("حفظ الربط (")}{selectedEmployees.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => {
          if (!open && !deleteMutation.isPending && !deleteLock.current)
            setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-600" />{uiCopy(" حذف الوردية؟")}</AlertDialogTitle>
            <AlertDialogDescription className="leading-6">{uiCopy("سيُحذف «")}{deleteTarget?.name}»
              {Number(deleteTarget?.assignedCount ?? 0) > 0
                ? uiCopy` وسيُفك ربط ${deleteTarget?.assignedCount} موظف${Number(deleteTarget?.assignedCount) === 1 ? "" : uiCopy("ين")} منها.`
                : "."}{" "}{uiCopy("لن تُحذف سجلات البصمة السابقة.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={deleteMutation.isPending}
              className="h-11 rounded-[3px]"
            >{uiCopy("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={event => {
                event.preventDefault();
                void confirmDelete();
              }}
              className="h-11 rounded-[3px] bg-red-600 text-white hover:bg-red-700"
            >
              {deleteMutation.isPending && (
                <Loader2 className="ml-1.5 h-4 w-4 animate-spin" />
              )}{" "}{uiCopy("حذف الوردية")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
