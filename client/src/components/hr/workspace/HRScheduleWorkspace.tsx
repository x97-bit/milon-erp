import { useDisplayCopy } from "@/lib/displayCopy";
import { useHRWorkspaceLeaveGuard } from "./useHRWorkspaceLeaveGuard";
import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock3,
  Copy,
  Fingerprint,
  Image as ImageIcon,
  Link2,
  Loader2,
  MapPin,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { Link } from "wouter";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { StoreLocationPicker } from "@/components/attendance/StoreLocationPicker";
import { AttendanceSetupGuide } from "../AttendanceSetupGuide";
import { HRShifts } from "../HRShifts";
import { usePermissions } from "@/hooks/usePermissions";
import { trpc } from "@/lib/trpc";
import { bestLocation } from "@/lib/attendance/device";
import {
  attendanceErrMsg,
  attendanceShortDate,
  attendanceTime,
} from "@/lib/attendance/format";
import {
  ATTENDANCE_ACCURACY_MAX_M,
  ATTENDANCE_ACCURACY_MIN_M,
  ATTENDANCE_RADIUS_MAX_M,
  ATTENDANCE_RADIUS_MIN_M,
} from "@shared/attendance/constants";
import { toast } from "sonner";

type ScheduleTask = "shifts" | "setup" | "devices" | "weekly-defaults";

type Settings = {
  enabled: boolean;
  locationName: string | null;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  maxAccuracyM: number;
  faceMatchEnabled: boolean;
  faceLiveness: boolean;
  faceMatchThreshold: number;
  graceMinutes: number;
  lateCountMode: "after_grace" | "from_start";
  halfDayLateMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeMinMinutes: number;
  missingOutAfterHours: number;
  weekendDays: number[];
  trackingStartDate: string | null;
  updatedAt?: number | string | null;
};

type SettingsDraft = {
  enabled: boolean;
  locationName: string;
  lat: string;
  lng: string;
  radiusM: string;
  maxAccuracyM: string;
  faceMatchThreshold: string;
  graceMinutes: string;
  lateCountMode: "after_grace" | "from_start";
  halfDayLateMinutes: string;
  earlyLeaveGraceMinutes: string;
  overtimeMinMinutes: string;
  missingOutAfterHours: string;
  weekendDays: number[];
  trackingStartDate: string;
};

type AttendanceEmployee = {
  id: string;
  name: string;
  hasAccount: boolean;
  shift: { name: string; startTime: string; endTime: string } | null;
  device: {
    label: string | null;
    createdAt: number | null;
    lastUsedAt?: number | null;
  } | null;
  faceEnrolled: boolean;
  hasReferencePhoto: boolean;
  pendingLinkExpiresAt: number | null;
};

type AttendanceOverview = {
  settings: Settings;
  locationConfigured: boolean;
  employees: AttendanceEmployee[];
};

type EnrollmentLink = {
  url: string;
  qr: string;
  employeeName: string;
  expiresAt: number;
};

type ReferencePhotoTarget = { id: string; name: string };

type PendingTaskExit = { from: ScheduleTask; to: ScheduleTask };

function taskFrom(
  requested: string | null | undefined,
  canViewShifts: boolean,
  canManageAttendance: boolean
): ScheduleTask {
  if (requested === "devices" && canManageAttendance) return "devices";
  if (requested === "weekly-defaults" && canManageAttendance)
    return "weekly-defaults";
  if (requested === "setup" && canManageAttendance) return "setup";
  if (requested === "shifts" && canViewShifts) return "shifts";
  return canViewShifts ? "shifts" : "setup";
}

function draftFrom(settings: Settings): SettingsDraft {
  return {
    enabled: settings.enabled,
    locationName: settings.locationName ?? "",
    lat: settings.lat === null ? "" : String(settings.lat),
    lng: settings.lng === null ? "" : String(settings.lng),
    radiusM: String(settings.radiusM),
    maxAccuracyM: String(settings.maxAccuracyM),
    faceMatchThreshold: String(settings.faceMatchThreshold),
    graceMinutes: String(settings.graceMinutes),
    lateCountMode: settings.lateCountMode,
    halfDayLateMinutes: String(settings.halfDayLateMinutes),
    earlyLeaveGraceMinutes: String(settings.earlyLeaveGraceMinutes),
    overtimeMinMinutes: String(settings.overtimeMinMinutes),
    missingOutAfterHours: String(settings.missingOutAfterHours),
    weekendDays: [...settings.weekendDays].sort(
      (first, second) => first - second
    ),
    trackingStartDate: settings.trackingStartDate ?? "",
  };
}

function draftSignature(draft: SettingsDraft): string {
  return JSON.stringify({
    ...draft,
    weekendDays: [...draft.weekendDays].sort((first, second) => first - second),
  });
}

function settingsStamp(settings: Settings | undefined): string {
  if (!settings) return "";
  return String(settings.updatedAt ?? draftSignature(draftFrom(settings)));
}

/** Parse an integer field inside [min, max] and retain the existing Arabic validation contract. */
function intField(
  value: string,
  label: string,
  min: number,
  max: number
): number | string {
  const numberValue = Number(value);
  if (value.trim() === "" || !Number.isInteger(numberValue))
    return `${label}: أدخل رقماً صحيحاً`;
  if (numberValue < min || numberValue > max)
    return `${label}: يجب أن يكون بين ${min} و ${max}`;
  return numberValue;
}

function taskCopy(task: ScheduleTask, uiCopy: ReturnType<typeof useDisplayCopy>) {
  if (task === "setup")
    return {
      title: uiCopy("تجهيز البصمة"),
      description:
        uiCopy("الموقع وقواعد محرك البصمة في مسودة محلية. الحفظ فقط يطبق الإعدادات القائمة، ولا يوجد حضور يدوي."),
      icon: Settings2,
    };
  if (task === "devices")
    return {
      title: uiCopy("الأجهزة والتفعيل"),
      description:
        uiCopy("أنشئ رابط تفعيل أحادي الاستخدام لكل موظف مخوّل، أو راجع الهاتف ومرجع الوجه. صفحة البصمة اليومية مستقلة."),
      icon: Smartphone,
    };
  if (task === "weekly-defaults")
    return {
      title: uiCopy("القواعد الافتراضية للأسبوع"),
      description:
        uiCopy("تُستخدم أيام العطلة الافتراضية عند غياب خطة أيام الوردية. خطة الوردية أولاً، والعطلة الرسمية مستقلة وأعلى من التزام اليوم."),
      icon: CalendarDays,
    };
  return {
    title: uiCopy("الورديات وأوقات العمل"),
    description:
      uiCopy("الوردية تحدد التوقع وأيام العمل وقواعد الخصم؛ الحضور الفعلي تثبته البصمة المقبولة وحدها."),
    icon: Clock3,
  };
}

function TaskHeading({
  task,
  actions,
}: {
  task: ScheduleTask;
  actions?: React.ReactNode;
}) {
  const uiCopy = useDisplayCopy();
  const copy = taskCopy(task, uiCopy);
  const Icon = copy.icon;
  return (
    <header className="hr-workspace-task-header hr-schedule-task-header">
      <div className="min-w-0">
        <h2
          id={`hr-schedule-${task}-title`}
          className="flex items-center gap-2 text-xl font-bold text-foreground"
        >
          <Icon
            className="h-5 w-5 shrink-0 text-[var(--counter-navy)]"
            aria-hidden="true"
          />
          {copy.title}
        </h2>
        <p className="hr-workspace-help">{copy.description}</p>
      </div>
      {actions ? (
        <div className="hr-workspace-actions hr-schedule-task-actions">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

function QueryState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error?: string | null;
  onRetry?: () => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <section
      className={`hr-schedule-query-state rounded-[8px] border p-5 text-sm ${error ? "border-[var(--counter-danger)] text-[var(--counter-danger)]" : "border-[var(--counter-grid)] text-[var(--counter-muted)]"}`}
      role={error ? "alert" : "status"}
    >
      <div className="flex flex-wrap items-center gap-3">
        {error ? (
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        ) : (
          <Loader2
            className="h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        <span>{error ? `${title}: ${error}` : title}</span>
        {error && onRetry ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-[8px]"
            onClick={onRetry}
          >
            <RefreshCw className="ms-1.5 h-4 w-4" />{uiCopy("إعادة المحاولة")}</Button>
        ) : null}
      </div>
    </section>
  );
}

function TaskExitDialog({
  pending,
  onStay,
  onDiscard,
}: {
  pending: PendingTaskExit | null;
  onStay: () => void;
  onDiscard: () => void;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <AlertDialog open={Boolean(pending)} onOpenChange={open => !open && onStay()}>
      <AlertDialogContent className="pearl-hr-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{uiCopy("توجد تعديلات غير محفوظة")}</AlertDialogTitle>
          <AlertDialogDescription>{uiCopy("الانتقال من «")}{pending ? taskCopy(pending.from, uiCopy).title : uiCopy("هذه المهمة")}{uiCopy("» يتجاهل المسودة المحلية ولا يحفظها تلقائياً أو يغير أي سجل. هل تريد البقاء أم تجاهل المسودة والانتقال؟")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">{uiCopy("البقاء في المهمة")}</AlertDialogCancel>
          <AlertDialogAction
            className="h-11"
            onClick={event => {
              event.preventDefault();
              onDiscard();
            }}
          >{uiCopy("تجاهل المسودة والانتقال")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * One schedule destination only. The root owns page navigation and its single
 * confirmation dialog; this component owns the contextual shift/setup/device
 * tasks and starts sensitive attendance queries only for the task that needs them.
 */
export default function HRScheduleWorkspace({
  initialTask: requestedInitialTask = null,
}: {
  initialTask?: string | null;
}) {
  const uiCopy = useDisplayCopy();
  const WEEKDAYS = [
    { value: 6, label: uiCopy("السبت") },
    { value: 0, label: uiCopy("الأحد") },
    { value: 1, label: uiCopy("الاثنين") },
    { value: 2, label: uiCopy("الثلاثاء") },
    { value: 3, label: uiCopy("الأربعاء") },
    { value: 4, label: uiCopy("الخميس") },
    { value: 5, label: uiCopy("الجمعة") },
  ] as const;
  const { canManage, canView } = usePermissions();
  const canViewShifts = canView("hrShifts");
  const canManageShifts = canViewShifts && canManage("hrShifts");
  const canManageAttendance =
    canView("hrAttendance") && canManage("hrAttendance");
  const canOpenSchedule = canViewShifts || canManageAttendance;
  const initialTaskRef = useRef(requestedInitialTask);
  const [task, setTask] = useState<ScheduleTask>(() =>
    taskFrom(requestedInitialTask, canViewShifts, canManageAttendance)
  );
  const [shiftDirty, setShiftDirty] = useState(false);
  const [createRequest, setCreateRequest] = useState(0);
  const [form, setForm] = useState<SettingsDraft | null>(null);
  const [formBaseline, setFormBaseline] = useState<string | null>(null);
  const [lastSettingsStamp, setLastSettingsStamp] = useState("");
  const [newerSettingsAvailable, setNewerSettingsAvailable] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateNote, setLocateNote] = useState("");
  const [link, setLink] = useState<EnrollmentLink | null>(null);
  const [revokeFor, setRevokeFor] = useState<ReferencePhotoTarget | null>(null);
  const [deleteReferenceFor, setDeleteReferenceFor] =
    useState<ReferencePhotoTarget | null>(null);
  const [referencePhotoFor, setReferencePhotoFor] =
    useState<ReferencePhotoTarget | null>(null);
  const [pendingTaskExit, setPendingTaskExit] = useState<PendingTaskExit | null>(
    null
  );
  const deletionLock = useRef(false);
  const utils = trpc.useUtils();

  const attendanceTask =
    canManageAttendance &&
    (task === "setup" || task === "devices" || task === "weekly-defaults");
  // This is deliberately disabled for the default shifts task: the existing overview
  // is comprehensive and must not be used as an implicit schedule/settings poll.
  const overview = trpc.attendance.admin.overview.useQuery(undefined, {
    enabled: attendanceTask,
    refetchOnWindowFocus: false,
    refetchInterval: false,
  });
  const referencePhoto = trpc.attendance.admin.referencePhoto.useQuery(
    { employeeId: referencePhotoFor?.id ?? "" },
    {
      enabled:
        task === "devices" && canManageAttendance && Boolean(referencePhotoFor),
      retry: false,
      staleTime: 60_000,
    }
  );
  const saveSettings = trpc.attendance.admin.saveSettings.useMutation();
  const createEnrollment = trpc.attendance.admin.createEnrollment.useMutation();
  const revokeDevice = trpc.attendance.admin.revokeDevice.useMutation();
  const deleteReference = trpc.attendance.admin.deleteReference.useMutation();

  const overviewData = overview.data as AttendanceOverview | undefined;
  const settings = overviewData?.settings;
  const employees = overviewData?.employees ?? [];
  const currentSettingsStamp = settingsStamp(settings);
  const formDirty = Boolean(
    form && formBaseline && draftSignature(form) !== formBaseline
  );
  const isDirty = shiftDirty || (task !== "shifts" && formDirty);

  const hydrateForm = useCallback((source: Settings) => {
    const next = draftFrom(source);
    setForm(next);
    setFormBaseline(draftSignature(next));
    setLastSettingsStamp(settingsStamp(source));
    setNewerSettingsAvailable(false);
    setLocateNote("");
  }, []);

  useEffect(() => {
    if (!settings) return;
    if (!form) {
      hydrateForm(settings);
      return;
    }
    if (currentSettingsStamp === lastSettingsStamp) return;
    if (formDirty) {
      setNewerSettingsAvailable(true);
      return;
    }
    hydrateForm(settings);
  }, [
    currentSettingsStamp,
    form,
    formDirty,
    hydrateForm,
    lastSettingsStamp,
    settings,
  ]);

  // A legacy intent is only an entry intent. It must not become a persistent
  // second URL state or repeatedly overwrite an active contextual task.
  useEffect(() => {
    if (
      !requestedInitialTask ||
      initialTaskRef.current === requestedInitialTask
    )
      return;
    initialTaskRef.current = requestedInitialTask;
    setTask(taskFrom(requestedInitialTask, canViewShifts, canManageAttendance));
  }, [canManageAttendance, canViewShifts, requestedInitialTask]);

  useHRWorkspaceLeaveGuard(isDirty, "توجد تعديلات دوام غير محفوظة. هل تريد تجاهلها والمغادرة؟", saveSettings.isPending);

  const changeTask = (next: ScheduleTask) => {
    if (next === task) return;
    if (next === "shifts" && !canViewShifts) return;
    if (next !== "shifts" && !canManageAttendance) return;
    if (isDirty) {
      setPendingTaskExit({ from: task, to: next });
      return;
    }
    setTask(next);
    setReferencePhotoFor(null);
  };

  const discardDraftAndChangeTask = () => {
    const next = pendingTaskExit?.to;
    if (!next) return;
    // A settings draft is local-only until explicit save. A shift draft is owned
    // by the embedded editor and is discarded when that task unmounts.
    if (task !== "shifts" && settings) hydrateForm(settings);
    setShiftDirty(false);
    setReferencePhotoFor(null);
    setPendingTaskExit(null);
    setTask(next);
  };

  const taskExitDialog = (
    <TaskExitDialog
      pending={pendingTaskExit}
      onStay={() => setPendingTaskExit(null)}
      onDiscard={discardDraftAndChangeTask}
    />
  );

  const updateForm = <Key extends keyof SettingsDraft>(
    key: Key,
    value: SettingsDraft[Key]
  ) => {
    setForm(current => (current ? { ...current, [key]: value } : current));
  };

  const useMyLocation = async () => {
    setLocating(true);
    setLocateNote("جارٍ تحديد موقعك... قف داخل المتجر");
    try {
      const fix = await bestLocation(20, 20_000, location =>
        setLocateNote(`الدقة الحالية ±${Math.round(location.accuracyM)} م`)
      );
      setForm(current =>
        current
          ? { ...current, lat: fix.lat.toFixed(6), lng: fix.lng.toFixed(6) }
          : current
      );
      setLocateNote(
        `تم التحديد بدقة ±${Math.round(fix.accuracyM)} م. تأكد أن الدبوس فوق المحل على الخريطة ثم اضغط «حفظ الإعدادات».`
      );
    } catch (error) {
      setLocateNote("");
      toast.error(
        attendanceErrMsg(
          error,
          "تعذر تحديد الموقع. اسمح للمتصفح باستخدام الموقع وأعد المحاولة"
        )
      );
    } finally {
      setLocating(false);
    }
  };

  const saveCurrentSettings = async () => {
    if (!canManageAttendance || !form || saveSettings.isPending) return;
    const errors: string[] = [];
    const numberOrError = (value: number | string) => {
      if (typeof value === "string") {
        errors.push(value);
        return 0;
      }
      return value;
    };
    const latText = form.lat.trim();
    const lngText = form.lng.trim();
    let lat: number | null = null;
    let lng: number | null = null;
    if (latText || lngText) {
      lat = Number(latText);
      lng = Number(lngText);
      if (
        !latText ||
        !lngText ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      ) {
        errors.push("إحداثيات الموقع غير صالحة");
      }
    }
    const threshold = Number(form.faceMatchThreshold);
    if (!Number.isFinite(threshold) || threshold < 0.35 || threshold > 0.65)
      errors.push("حد تطابق الوجه يجب أن يكون بين 0.35 و 0.65");
    const payload = {
      enabled: form.enabled,
      locationName: form.locationName.trim() || null,
      lat: errors.length ? null : lat,
      lng: errors.length ? null : lng,
      radiusM: numberOrError(
        intField(
          form.radiusM,
          "نصف قطر السياج",
          ATTENDANCE_RADIUS_MIN_M,
          ATTENDANCE_RADIUS_MAX_M
        )
      ),
      maxAccuracyM: numberOrError(
        intField(
          form.maxAccuracyM,
          "أقل دقة مقبولة للموقع",
          ATTENDANCE_ACCURACY_MIN_M,
          ATTENDANCE_ACCURACY_MAX_M
        )
      ),
      faceMatchEnabled: true,
      faceLiveness: true,
      faceMatchThreshold: threshold,
      graceMinutes: numberOrError(
        intField(form.graceMinutes, "مهلة السماح", 0, 120)
      ),
      lateCountMode: form.lateCountMode,
      halfDayLateMinutes: numberOrError(
        intField(form.halfDayLateMinutes, "تأخير يُحسب نصف يوم", 30, 600)
      ),
      earlyLeaveGraceMinutes: numberOrError(
        intField(form.earlyLeaveGraceMinutes, "سماح الخروج المبكر", 0, 120)
      ),
      overtimeMinMinutes: numberOrError(
        intField(form.overtimeMinMinutes, "أقل وقت إضافي", 0, 240)
      ),
      missingOutAfterHours: numberOrError(
        intField(form.missingOutAfterHours, "بصمة خروج مفقودة بعد", 1, 12)
      ),
      weekendDays: [...new Set(form.weekendDays)].sort(
        (first, second) => first - second
      ),
      trackingStartDate: form.trackingStartDate || null,
    };
    if (form.enabled && (lat === null || lng === null))
      errors.push("حدّد موقع المتجر قبل تفعيل البصمة الذكية");
    if (form.weekendDays.length > 6)
      errors.push("لا يمكن أن تكون كل أيام الأسبوع عطلة");
    if (errors.length) {
      toast.error(errors[0]);
      return;
    }
    try {
      const saved = await saveSettings.mutateAsync(payload);
      toast.success(uiCopy("تم حفظ إعدادات البصمة"));
      hydrateForm(saved as Settings);
      await utils.attendance.admin.overview.invalidate();
    } catch (error) {
      toast.error(attendanceErrMsg(error));
    }
  };

  const searchPlace = async (
    query: string,
    near: { lat: number; lng: number } | null
  ) => {
    const result = await utils.attendance.admin.searchPlace.fetch(
      { query, near: near ?? undefined },
      { staleTime: 5 * 60_000, retry: false }
    );
    return result.results;
  };

  const pickPoint = (
    point: { lat: number; lng: number },
    how: "map" | "search" | "link"
  ) => {
    setForm(current =>
      current
        ? { ...current, lat: point.lat.toFixed(6), lng: point.lng.toFixed(6) }
        : current
    );
    setLocateNote(
      how === "map"
        ? "تم تحديد الموقع من الخريطة. اضغط «حفظ الإعدادات» لاعتماده."
        : "تم وضع الدبوس. تأكد أنه فوق المحل ثم اضغط «حفظ الإعدادات»."
    );
  };

  const openEnrollment = async (employee: AttendanceEmployee) => {
    if (
      !canManageAttendance ||
      !employee.hasAccount ||
      createEnrollment.isPending
    )
      return;
    try {
      const response = await createEnrollment.mutateAsync({
        employeeId: employee.id,
      });
      const url = `${window.location.origin}${response.path}`;
      let qr = "";
      try {
        qr = await QRCode.toDataURL(url, {
          width: 280,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#112b4f", light: "#ffffff" },
        });
      } catch {
        // The activation link remains usable if the optional QR rendering fails.
      }
      setLink({
        url,
        qr,
        employeeName: response.employeeName,
        expiresAt: response.expiresAt,
      });
      await utils.attendance.admin.overview.invalidate();
    } catch (error) {
      toast.error(attendanceErrMsg(error));
    }
  };

  const confirmRevokeDevice = async () => {
    if (!revokeFor || revokeDevice.isPending) return;
    try {
      await revokeDevice.mutateAsync({ employeeId: revokeFor.id });
      setRevokeFor(null);
      toast.success(uiCopy("تم إلغاء ربط الجهاز. يحتاج الموظف رابط تفعيل جديد"));
      await utils.attendance.admin.overview.invalidate();
    } catch (error) {
      toast.error(attendanceErrMsg(error));
    }
  };

  const confirmDeleteReference = async () => {
    if (
      !deleteReferenceFor ||
      deleteReference.isPending ||
      deletionLock.current
    )
      return;
    deletionLock.current = true;
    const target = deleteReferenceFor;
    try {
      await deleteReference.mutateAsync({ employeeId: target.id });
      setDeleteReferenceFor(null);
      setReferencePhotoFor(null);
      toast.success(
        uiCopy("تمت إزالة مرجع الوجه. أعد تسجيل الوجه عبر رابط تفعيل جديد.")
      );
      await utils.attendance.admin.overview.invalidate();
      const employee = employees.find(row => row.id === target.id);
      if (employee?.hasAccount) await openEnrollment(employee);
      else
        toast.info(
          uiCopy("اربط الموظف بحساب نشط، ثم أنشئ رابط التفعيل من بطاقة الموظف.")
        );
    } catch (error) {
      toast.error(
        attendanceErrMsg(
          error,
          "تعذر إكمال العملية. حدّث صفحة البصمة للتحقق من الحالة ثم أعد المحاولة"
        )
      );
    } finally {
      deletionLock.current = false;
    }
  };

  const cancelSettingsDraft = () => {
    if (settings) hydrateForm(settings);
  };

  const renderSettingsLoading = () => {
    if (overview.isLoading || (overview.isFetching && !overviewData))
      return <QueryState title={uiCopy("جارٍ تحميل إعدادات البصمة")} />;
    if (overview.error || !overviewData || !form)
      return (
        <QueryState
          title={uiCopy("تعذر تحميل إعدادات البصمة")}
          error={attendanceErrMsg(overview.error, "الإعدادات غير متاحة الآن")}
          onRetry={() => {
            void overview.refetch();
          }}
        />
      );
    return null;
  };

  if (!canOpenSchedule) {
    return (
      <section
        className="hr-schedule-workspace hr-workspace-unavailable"
        aria-labelledby="hr-schedule-unavailable-title"
      >
        <h2 id="hr-schedule-unavailable-title">{uiCopy("وجهة الدوام والسياسات غير متاحة")}</h2>
        <p>{uiCopy("لا يمنح هذا السطح بديلاً لصلاحية عرض الورديات أو لإدارة البصمة المعتمدة.")}</p>
      </section>
    );
  }

  if (task === "shifts") {
    return (
      <section
        className="hr-schedule-workspace hr-workspace-task space-y-5"
        aria-labelledby="hr-schedule-shifts-title"
      >
        <TaskHeading
          task="shifts"
          actions={
            <>
              {canManageShifts ? (
                <Button
                  type="button"
                  className="counter-action-primary hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => setCreateRequest(value => value + 1)}
                >
                  <Clock3 className="h-4 w-4" aria-hidden="true" />{uiCopy("وردية جديدة")}</Button>
              ) : null}
              {canManageAttendance ? (
                <Button
                  type="button"
                  variant="outline"
                  className="hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => changeTask("weekly-defaults")}
                >
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />{uiCopy("القواعد الافتراضية للأسبوع")}</Button>
              ) : null}
              {canManageAttendance ? (
                <Button
                  type="button"
                  variant="outline"
                  className="hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => changeTask("setup")}
                >
                  <Settings2 className="h-4 w-4" aria-hidden="true" />{uiCopy("تجهيز البصمة")}</Button>
              ) : null}
              {canManageAttendance ? (
                <Button
                  type="button"
                  variant="outline"
                  className="hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => changeTask("devices")}
                >
                  <Smartphone className="h-4 w-4" aria-hidden="true" />{uiCopy("الأجهزة والتفعيل")}</Button>
              ) : null}
            </>
          }
        />
        <HRShifts
          embedded
          labelledBy="hr-schedule-shifts-title"
          createRequest={createRequest}
          onDirtyChange={setShiftDirty}
          onOpenAttendanceSettings={
            canManageAttendance ? () => changeTask("setup") : undefined
          }
        />
        {taskExitDialog}
      </section>
    );
  }

  if (task === "devices") {
    const loadingState = renderSettingsLoading();
    return (
      <section
        className="hr-schedule-workspace hr-workspace-task space-y-5"
        aria-labelledby="hr-schedule-devices-title"
      >
        <TaskHeading
          task="devices"
          actions={
            <>
              {canViewShifts ? (
                <Button
                  type="button"
                  variant="outline"
                  className="hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => changeTask("shifts")}
                >
                  <Clock3 className="h-4 w-4" aria-hidden="true" />{uiCopy("الورديات")}</Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="hr-schedule-task-action h-11 rounded-[8px]"
                onClick={() => changeTask("setup")}
              >
                <Settings2 className="h-4 w-4" aria-hidden="true" />{uiCopy("إعداد البصمة")}</Button>
            </>
          }
        />
        {loadingState ?? (
          <>
            <AttendanceSetupGuide
              locationConfigured={overviewData!.locationConfigured}
              enabled={settings!.enabled}
              verified={settings!.faceMatchEnabled && settings!.faceLiveness}
              employees={employees}
              manage={canManageAttendance}
              canEditEmployees={
                canView("hrEmployees") && canManage("hrEmployees")
              }
              canEditAccounts={canView("users") && canManage("users")}
              canEditSchedule={canManageShifts}
              onOpenSettings={() => changeTask("setup")}
              onOpenSchedule={
                canViewShifts ? () => changeTask("shifts") : undefined
              }
            />
            <section
              id="smart-attendance-devices-panel"
              className="hr-schedule-devices overflow-hidden rounded-[8px] border border-[var(--counter-grid)]"
              aria-labelledby="hr-schedule-devices-list-title"
            >
              <div className="border-b border-[var(--counter-grid)] bg-[var(--counter-bar)] px-4 py-3 sm:px-5">
                <h3
                  id="hr-schedule-devices-list-title"
                  className="flex items-center gap-2 font-bold text-foreground"
                >
                  <Smartphone
                    className="h-5 w-5 text-[var(--pearl-hr-warning)]"
                    aria-hidden="true"
                  />{uiCopy("موظفون وأجهزة البصمة")}</h3>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiCopy("رابط التفعيل لا يساوي رابط صفحة البصمة اليومية. لا يصدر إلا للموظف ذي حساب نشط.")}</p>
              </div>
              {employees.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-muted-foreground">{uiCopy("لا يوجد موظفون نشطون للتجهيز.")}</p>
              ) : (
                <ul className="divide-y divide-[var(--counter-grid)]">
                  {employees.map(employee => {
                    const canDeleteFaceReference = Boolean(
                      employee.faceEnrolled || employee.hasReferencePhoto
                    );
                    return (
                      <li
                        key={employee.id}
                        className="hr-schedule-device-row flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="break-words font-bold text-foreground">
                            {employee.name}
                          </p>
                          <p className="mt-1 text-xs leading-5 text-muted-foreground">
                            {employee.shift
                              ? uiCopy`الوردية: ${employee.shift.name} · ${employee.shift.startTime} — ${employee.shift.endTime}`
                              : uiCopy("لا توجد وردية مرتبطة؛ أنشئ أو اربط وردية من مهمة الدوام.")}
                          </p>
                        </div>
                        <div className="flex min-w-0 flex-1 flex-wrap gap-2 text-xs">
                          <Badge
                            className={`rounded-[8px] border-0 ${employee.hasAccount ? "bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]" : "bg-[var(--pearl-hr-danger-soft)] text-[var(--pearl-hr-danger)]"}`}
                          >
                            {employee.hasAccount
                              ? uiCopy("حساب دخول مرتبط")
                              : uiCopy("لا يوجد حساب دخول مرتبط")}
                          </Badge>
                          <Badge
                            className={`rounded-[8px] border-0 ${employee.device ? "bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]" : "bg-[var(--pearl-hr-warning-soft)] text-[var(--pearl-hr-warning)]"}`}
                          >
                            {employee.device
                              ? uiCopy`جهاز: ${employee.device.label || uiCopy("هاتف")} · منذ ${attendanceShortDate(employee.device.createdAt)}`
                              : uiCopy("لم يُفعّل جهاز بعد")}
                          </Badge>
                          <Badge
                            className={`rounded-[8px] border-0 ${employee.faceEnrolled ? "bg-[var(--pearl-hr-success-soft)] text-[var(--pearl-hr-success)]" : "bg-muted text-muted-foreground"}`}
                          >
                            {employee.faceEnrolled
                              ? uiCopy("بصمة وجه مسجلة")
                              : uiCopy("بدون بصمة وجه")}
                          </Badge>
                          {employee.pendingLinkExpiresAt ? (
                            <Badge variant="outline" className="rounded-[8px]">{uiCopy("رابط تفعيل صالح حتى")}{" "}
                              {attendanceTime(employee.pendingLinkExpiresAt)}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {employee.hasReferencePhoto ? (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11 rounded-[8px]"
                              onClick={() =>
                                setReferencePhotoFor({
                                  id: employee.id,
                                  name: employee.name,
                                })
                              }
                            >
                              <ImageIcon className="ms-1.5 h-4 w-4" />{uiCopy("الصورة المرجعية")}</Button>
                          ) : null}
                          {canDeleteFaceReference ? (
                            <Button
                              type="button"
                              variant="outline"
                              data-reference-delete-employee={employee.id}
                              className="h-11 rounded-[8px] border-[var(--pearl-hr-line)] text-[var(--pearl-hr-danger)]"
                              disabled={deleteReference.isPending}
                              onClick={() =>
                                setDeleteReferenceFor({
                                  id: employee.id,
                                  name: employee.name,
                                })
                              }
                            >
                              <Trash2 className="ms-1.5 h-4 w-4" />{uiCopy("حذف الصورة المرجعية")}</Button>
                          ) : null}
                          <Button
                            type="button"
                            className="counter-action-primary h-11 rounded-[8px]"
                            disabled={
                              !employee.hasAccount || createEnrollment.isPending
                            }
                            title={
                              employee.hasAccount
                                ? undefined
                                : uiCopy("أنشئ حساب دخول للموظف أولاً من حسابات الموظفين")
                            }
                            onClick={() => {
                              void openEnrollment(employee);
                            }}
                          >
                            <Link2 className="ms-1.5 h-4 w-4" />
                            {employee.device && employee.faceEnrolled
                              ? uiCopy("رابط جهاز جديد")
                              : uiCopy("رابط التفعيل")}
                          </Button>
                          {employee.device ? (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11 rounded-[8px] border-[var(--pearl-hr-line)] text-[var(--pearl-hr-danger)]"
                              onClick={() =>
                                setRevokeFor({
                                  id: employee.id,
                                  name: employee.name,
                                })
                              }
                            >
                              <Trash2 className="ms-1.5 h-4 w-4" />{uiCopy("إلغاء الجهاز")}</Button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
        <EnrollmentDialog link={link} onClose={() => setLink(null)} />
        <Dialog
          open={Boolean(referencePhotoFor)}
          onOpenChange={open => {
            if (!open) setReferencePhotoFor(null);
          }}
        >
          <DialogContent className="pearl-hr-dialog rounded-[8px] sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {referencePhotoFor
                  ? uiCopy`الصورة المرجعية: ${referencePhotoFor.name}`
                  : uiCopy("الصورة المرجعية")}
              </DialogTitle>
              <DialogDescription>{uiCopy("صورة خاصة لا تظهر إلا لمن لديه صلاحية إدارة البصمة. الرابط مؤقت.")}</DialogDescription>
            </DialogHeader>
            {referencePhoto.isLoading ? (
              <div className="flex h-60 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" />
              </div>
            ) : referencePhoto.error ? (
              <p className="text-sm text-[var(--counter-danger)]">
                {attendanceErrMsg(referencePhoto.error, "تعذر تحميل الصورة")}
              </p>
            ) : referencePhoto.data?.url ? (
              <img
                src={referencePhoto.data.url}
                alt={referencePhotoFor?.name ?? uiCopy("الصورة المرجعية")}
                className="mx-auto max-h-[60vh] rounded-[8px] object-contain"
              />
            ) : null}
          </DialogContent>
        </Dialog>
        <AlertDialog
          open={Boolean(revokeFor)}
          onOpenChange={open => {
            if (!open && !revokeDevice.isPending) setRevokeFor(null);
          }}
        >
          <AlertDialogContent className="pearl-hr-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>{uiCopy("إلغاء جهاز البصمة لـ ")}{revokeFor?.name}؟
              </AlertDialogTitle>
              <AlertDialogDescription>{uiCopy("لن يتمكن الموظف من البصم من هذا الهاتف. سيحتاج رابط تفعيل جديد. البصمات السابقة تبقى محفوظة.")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="h-11">{uiCopy("تراجع")}</AlertDialogCancel>
              <AlertDialogAction
                className="h-11 bg-[var(--counter-danger)] text-white hover:bg-[var(--counter-danger)]/90"
                disabled={revokeDevice.isPending}
                onClick={event => {
                  event.preventDefault();
                  void confirmRevokeDevice();
                }}
              >
                {revokeDevice.isPending
                  ? uiCopy("جارٍ إلغاء الجهاز...")
                  : uiCopy("إلغاء الجهاز")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={Boolean(deleteReferenceFor)}
          onOpenChange={open => {
            if (!open && !deleteReference.isPending)
              setDeleteReferenceFor(null);
          }}
        >
          <AlertDialogContent className="pearl-hr-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>{uiCopy("حذف الصورة المرجعية لـ ")}{deleteReferenceFor?.name}؟
              </AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <span className="block">{uiCopy("سيؤدي هذا إلى إزالة مرجع الوجه المسجل وقالب الوجه من ملف التحقق.")}</span>
                <span className="block">{uiCopy("لن تُحذف سجلات الحضور أو الرواتب أو الوردية أو الحساب أو Passkey.")}</span>
                <span className="block">{uiCopy("لن يتمكن الموظف من تسجيل بصمة جديدة حتى يعيد تسجيل وجهه عبر رابط التفعيل الجديد.")}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                className="h-11"
                disabled={deleteReference.isPending}
              >{uiCopy("إلغاء")}</AlertDialogCancel>
              <AlertDialogAction
                className="h-11 bg-[var(--counter-danger)] text-white hover:bg-[var(--counter-danger)]/90"
                disabled={deleteReference.isPending}
                onClick={event => {
                  event.preventDefault();
                  void confirmDeleteReference();
                }}
              >
                {deleteReference.isPending ? (
                  <Loader2 className="ms-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : null}{uiCopy("حذف الصورة المرجعية")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {taskExitDialog}
      </section>
    );
  }

  const loadingState = renderSettingsLoading();
  const latNumber = Number(form?.lat);
  const lngNumber = Number(form?.lng);
  const hasPoint = Boolean(
    form &&
    form.lat.trim() &&
    form.lng.trim() &&
    Number.isFinite(latNumber) &&
    Number.isFinite(lngNumber)
  );
  const radiusNumber = Number(form?.radiusM);
  const radiusPreview =
    Number.isFinite(radiusNumber) &&
    radiusNumber >= ATTENDANCE_RADIUS_MIN_M &&
    radiusNumber <= ATTENDANCE_RADIUS_MAX_M
      ? radiusNumber
      : null;

  if (task === "weekly-defaults") {
    return (
      <section
        className="hr-schedule-workspace hr-workspace-task space-y-5"
        aria-labelledby="hr-schedule-weekly-defaults-title"
      >
        <TaskHeading
          task="weekly-defaults"
          actions={
            <>
              {canViewShifts ? (
                <Button
                  type="button"
                  variant="outline"
                  className="hr-schedule-task-action h-11 rounded-[8px]"
                  onClick={() => changeTask("shifts")}
                >
                  <Clock3 className="h-4 w-4" aria-hidden="true" />{uiCopy("الورديات")}</Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="hr-schedule-task-action h-11 rounded-[8px]"
                onClick={() => changeTask("setup")}
              >
                <Settings2 className="h-4 w-4" aria-hidden="true" />{uiCopy("إعداد البصمة")}</Button>
            </>
          }
        />
        {loadingState ?? (
          <>
            <SettingsUpdateNotice
              show={newerSettingsAvailable}
              onReload={() => settings && hydrateForm(settings)}
            />
            <section className="hr-schedule-weekly-defaults rounded-[8px] border border-[var(--counter-grid)] bg-card p-4 sm:p-5">
              <h3 className="font-bold text-foreground">{uiCopy("أيام العطلة الأسبوعية الاحتياطية")}</h3>
              <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiCopy("خطة الوردية وأوقاتها الخاصة أولاً؛ إن لم توجد خطة أيام للوردية يستخدم المحرك هذا الإعداد الافتراضي. العطلات الرسمية المتكررة مستقلة وأعلى من التزام اليوم.")}</p>
              <div
                className="mt-4 flex flex-wrap gap-2"
                role="group"
                aria-label={uiCopy("أيام العطلة الأسبوعية")}
              >
                {WEEKDAYS.map(day => {
                  const checked = form!.weekendDays.includes(day.value);
                  return (
                    <label
                      key={day.value}
                      htmlFor={`sa-weekend-${day.value}`}
                      className={`flex h-11 cursor-pointer items-center gap-2 rounded-[8px] border px-3 text-sm ${checked ? "border-[var(--pearl-hr-warning)] bg-[var(--counter-bar)] text-[var(--counter-text)]" : "border-[var(--counter-grid)] bg-card text-foreground"}`}
                    >
                      <Checkbox
                        id={`sa-weekend-${day.value}`}
                        checked={checked}
                        onCheckedChange={value =>
                          updateForm(
                            "weekendDays",
                            value === true
                              ? [...form!.weekendDays, day.value]
                              : form!.weekendDays.filter(
                                  candidate => candidate !== day.value
                                )
                          )
                        }
                      />
                      {day.label}
                    </label>
                  );
                })}
              </div>
              <div className="mt-5 max-w-sm border-t border-[var(--counter-grid)] pt-4">
                <Label htmlFor="sa-start">{uiCopy("بداية احتساب الغياب")}</Label>
                <Input
                  id="sa-start"
                  type="date"
                  value={form!.trackingStartDate}
                  onChange={event =>
                    updateForm("trackingStartDate", event.target.value)
                  }
                  className="mt-1 h-11 rounded-[8px]"
                />
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiCopy("لا يُسجّل غياب قبل هذا التاريخ. يُضبط تلقائياً على يوم التفعيل وفق المحرك الحالي.")}</p>
              </div>
            </section>
            <SettingsDraftFooter
              dirty={formDirty}
              disabled={saveSettings.isPending}
              onCancel={cancelSettingsDraft}
              onSave={saveCurrentSettings}
              label={uiCopy("حفظ قواعد الأسبوع")}
            />
          </>
        )}
        {taskExitDialog}
      </section>
    );
  }

  return (
    <section
      className="hr-schedule-workspace hr-workspace-task space-y-5"
      aria-labelledby="hr-schedule-setup-title"
    >
      <TaskHeading
        task="setup"
        actions={
          <>
            {canViewShifts ? (
              <Button
                type="button"
                variant="outline"
                className="hr-schedule-task-action h-11 rounded-[8px]"
                onClick={() => changeTask("shifts")}
              >
                <Clock3 className="h-4 w-4" aria-hidden="true" />{uiCopy("الورديات")}</Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="hr-schedule-task-action h-11 rounded-[8px]"
              onClick={() => changeTask("weekly-defaults")}
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />{uiCopy("قواعد الأسبوع")}</Button>
            <Button
              type="button"
              variant="outline"
              className="hr-schedule-task-action h-11 rounded-[8px]"
              onClick={() => changeTask("devices")}
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />{uiCopy("الأجهزة والتفعيل")}</Button>
          </>
        }
      />
      {loadingState ?? (
        <>
          <SettingsUpdateNotice
            show={newerSettingsAvailable}
            onReload={() => settings && hydrateForm(settings)}
          />
          <AttendanceSetupGuide
            locationConfigured={overviewData!.locationConfigured}
            enabled={settings!.enabled}
            verified={settings!.faceMatchEnabled && settings!.faceLiveness}
            employees={employees}
            manage={canManageAttendance}
            canEditEmployees={
              canView("hrEmployees") && canManage("hrEmployees")
            }
            canEditAccounts={canView("users") && canManage("users")}
            canEditSchedule={canManageShifts}
            onOpenDevices={() => changeTask("devices")}
            onOpenSchedule={
              canViewShifts ? () => changeTask("shifts") : undefined
            }
          />
          <section
            id="smart-attendance-settings-panel"
            className="hr-schedule-settings space-y-6 rounded-[8px] border border-[var(--counter-grid)] bg-card p-4 sm:p-5"
          >
            <div className="flex flex-col gap-4 rounded-[8px] bg-[var(--counter-bar)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <Label
                  htmlFor="sa-enabled"
                  className="text-base font-bold text-foreground"
                >{uiCopy("تفعيل البصمة الذكية")}</Label>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiCopy("التفعيل يشغّل منظومة البصمة نفسها. نتائج الدوام والرواتب تُشتق من البصمات المقبولة فقط، ولا توجد طريقة تسجيل بديلة.")}</p>
              </div>
              <Switch
                id="sa-enabled"
                checked={form!.enabled}
                onCheckedChange={value => updateForm("enabled", value)}
                aria-label={uiCopy("تفعيل البصمة الذكية")}
              />
            </div>
            <fieldset className="space-y-4">
              <legend className="flex items-center gap-2 font-bold text-foreground">
                <MapPin
                  className="h-5 w-5 text-[var(--pearl-hr-warning)]"
                  aria-hidden="true"
                />{uiCopy("موقع المتجر والسياج")}</legend>
              <p className="text-sm leading-6 text-muted-foreground">{uiCopy("اختر مكان المحل من الخريطة أو البحث أو رابط موقع. الدائرة البرتقالية هي المساحة التي تُقبل داخلها البصمة.")}</p>
              <StoreLocationPicker
                point={hasPoint ? { lat: latNumber, lng: lngNumber } : null}
                radiusM={radiusPreview}
                onChange={pickPoint}
                onUseMyLocation={useMyLocation}
                locating={locating}
                onSearch={searchPlace}
              />
              {locateNote ? (
                <p
                  role="status"
                  className="text-xs leading-5 text-muted-foreground"
                >
                  {locateNote}
                </p>
              ) : null}
              <div className="hr-workspace-fields">
                <div>
                  <Label htmlFor="sa-location-name">{uiCopy("اسم الموقع")}</Label>
                  <Input
                    id="sa-location-name"
                    value={form!.locationName}
                    onChange={event =>
                      updateForm("locationName", event.target.value)
                    }
                    placeholder={uiCopy("مثال: ميلون ستور - الفرع الرئيسي")}
                    className="mt-1 h-11 rounded-[8px]"
                    maxLength={160}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="sa-lat">{uiCopy("خط العرض")}</Label>
                    <Input
                      id="sa-lat"
                      dir="ltr"
                      inputMode="decimal"
                      value={form!.lat}
                      onChange={event => updateForm("lat", event.target.value)}
                      placeholder="33.3152"
                      className="mt-1 h-11 rounded-[8px] text-start"
                    />
                  </div>
                  <div>
                    <Label htmlFor="sa-lng">{uiCopy("خط الطول")}</Label>
                    <Input
                      id="sa-lng"
                      dir="ltr"
                      inputMode="decimal"
                      value={form!.lng}
                      onChange={event => updateForm("lng", event.target.value)}
                      placeholder="44.3661"
                      className="mt-1 h-11 rounded-[8px] text-start"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="sa-radius">{uiCopy("نصف قطر السياج (متر)")}</Label>
                  <Input
                    id="sa-radius"
                    type="number"
                    min={ATTENDANCE_RADIUS_MIN_M}
                    max={ATTENDANCE_RADIUS_MAX_M}
                    value={form!.radiusM}
                    onChange={event =>
                      updateForm("radiusM", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiCopy("المسافة المسموحة من نقطة المتجر.")}</p>
                </div>
                <div>
                  <Label htmlFor="sa-accuracy">{uiCopy("أسوأ دقة موقع مقبولة (متر)")}</Label>
                  <Input
                    id="sa-accuracy"
                    type="number"
                    min={ATTENDANCE_ACCURACY_MIN_M}
                    max={ATTENDANCE_ACCURACY_MAX_M}
                    value={form!.maxAccuracyM}
                    onChange={event =>
                      updateForm("maxAccuracyM", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiCopy("إذا كانت دقة GPS في الهاتف أسوأ من هذا تُرفض البصمة.")}</p>
                </div>
              </div>
            </fieldset>
            <fieldset className="space-y-4 border-t border-[var(--counter-grid)] pt-5">
              <legend className="flex items-center gap-2 font-bold text-foreground">
                <ShieldCheck
                  className="h-5 w-5 text-[var(--pearl-hr-warning)]"
                  aria-hidden="true"
                />{uiCopy("التحقق من الوجه والهاتف")}</legend>
              <div className="flex flex-wrap gap-2">
                <Badge
                  variant="outline"
                  className="h-10 gap-2 rounded-[8px] px-3"
                >
                  <Camera className="h-4 w-4" />{uiCopy("مطابقة الوجه إلزامية")}</Badge>
                <Badge
                  variant="outline"
                  className="h-10 gap-2 rounded-[8px] px-3"
                >
                  <ShieldCheck className="h-4 w-4" />{uiCopy("حركة الرأس إلزامية")}</Badge>
                <Badge
                  variant="outline"
                  className="h-10 gap-2 rounded-[8px] px-3"
                >
                  <Fingerprint className="h-4 w-4" />{uiCopy("Passkey إلزامي")}</Badge>
              </div>
              <p className="text-sm leading-6 text-muted-foreground">{uiCopy("لا يمكن استبدال البصمة بتسجيل يدوي أو إيقاف التحقق من الوجه. الموقع داخل السياج شرط لكل بصمة.")}</p>
              <div className="max-w-sm">
                <Label htmlFor="sa-threshold">{uiCopy("حد التطابق (أقل = أشد)")}</Label>
                <Input
                  id="sa-threshold"
                  dir="ltr"
                  type="number"
                  step={0.01}
                  min={0.35}
                  max={0.65}
                  value={form!.faceMatchThreshold}
                  onChange={event =>
                    updateForm("faceMatchThreshold", event.target.value)
                  }
                  className="mt-1 h-11 rounded-[8px] text-start"
                />
              </div>
            </fieldset>
            <fieldset className="space-y-4 border-t border-[var(--counter-grid)] pt-5">
              <legend className="font-bold text-foreground">{uiCopy("قواعد احتساب اليوم")}</legend>
              <p className="text-sm leading-6 text-muted-foreground">{uiCopy("وقت البداية والانصراف وأيام العمل في مهمة الورديات. هذه قواعد عامة للمحرك؛ مهلة الوردية وأيامها لها الأولوية إن كانت محددة.")}</p>
              <div className="hr-workspace-fields">
                <div>
                  <Label htmlFor="sa-grace">{uiCopy("مهلة السماح للتأخير (دقيقة)")}</Label>
                  <Input
                    id="sa-grace"
                    type="number"
                    min={0}
                    max={120}
                    value={form!.graceMinutes}
                    onChange={event =>
                      updateForm("graceMinutes", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-late-mode">{uiCopy("طريقة حساب التأخير")}</Label>
                  <select
                    id="sa-late-mode"
                    value={form!.lateCountMode}
                    onChange={event =>
                      updateForm(
                        "lateCountMode",
                        event.target.value as SettingsDraft["lateCountMode"]
                      )
                    }
                    className="mt-1 h-11 w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground"
                  >
                    <option value="after_grace">{uiCopy("الدقائق بعد مهلة السماح فقط")}</option>
                    <option value="from_start">{uiCopy("من بداية الدوام إذا تجاوز المهلة")}</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="sa-halfday">{uiCopy("تأخير يُحسب نصف يوم (دقيقة)")}</Label>
                  <Input
                    id="sa-halfday"
                    type="number"
                    min={30}
                    max={600}
                    value={form!.halfDayLateMinutes}
                    onChange={event =>
                      updateForm("halfDayLateMinutes", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-early">{uiCopy("سماح الخروج المبكر (دقيقة)")}</Label>
                  <Input
                    id="sa-early"
                    type="number"
                    min={0}
                    max={120}
                    value={form!.earlyLeaveGraceMinutes}
                    onChange={event =>
                      updateForm("earlyLeaveGraceMinutes", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-ot">{uiCopy("أقل وقت إضافي يُحتسب (دقيقة)")}</Label>
                  <Input
                    id="sa-ot"
                    type="number"
                    min={0}
                    max={240}
                    value={form!.overtimeMinMinutes}
                    onChange={event =>
                      updateForm("overtimeMinMinutes", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-missing">{uiCopy("بصمة خروج مفقودة بعد (ساعات من نهاية الدوام)")}</Label>
                  <Input
                    id="sa-missing"
                    type="number"
                    min={1}
                    max={12}
                    value={form!.missingOutAfterHours}
                    onChange={event =>
                      updateForm("missingOutAfterHours", event.target.value)
                    }
                    className="mt-1 h-11 rounded-[8px]"
                  />
                </div>
              </div>
            </fieldset>
          </section>
          <SettingsDraftFooter
            dirty={formDirty}
            disabled={saveSettings.isPending}
            onCancel={cancelSettingsDraft}
            onSave={saveCurrentSettings}
            label={uiCopy("حفظ إعدادات البصمة")}
          />
        </>
      )}
      {taskExitDialog}
    </section>
  );
}

function SettingsUpdateNotice({
  show,
  onReload,
}: {
  show: boolean;
  onReload: () => void;
}) {
  const uiCopy = useDisplayCopy();
  if (!show) return null;
  return (
    <div
      className="hr-schedule-settings-update flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--pearl-hr-warning)] bg-[var(--counter-bar)] p-3 text-sm"
      role="status"
    >
      <p className="min-w-0 text-[var(--counter-text)]">{uiCopy("تتوفر إعدادات أحدث من الخادم. مسودتك الحالية لم تُستبدل.")}</p>
      <Button
        type="button"
        variant="outline"
        className="h-11 rounded-[8px]"
        onClick={onReload}
      >
        <RefreshCw className="ms-1.5 h-4 w-4" />{uiCopy("إعادة تحميل الإعدادات")}</Button>
    </div>
  );
}

function SettingsDraftFooter({
  dirty,
  disabled,
  onCancel,
  onSave,
  label,
}: {
  dirty: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSave: () => void;
  label: string;
}) {
  const uiCopy = useDisplayCopy();
  return (
    <footer className="hr-schedule-settings-footer flex flex-wrap items-center justify-between gap-3 border-t border-[var(--counter-grid)] pt-4">
      <p className="text-sm text-muted-foreground">
        {dirty
          ? uiCopy("لديك تغييرات غير محفوظة. لن تحفظ تلقائياً عند الانتقال أو تحديث القراءة.")
          : uiCopy("الحفظ يطبق الإعدادات الحالية فقط؛ لا ينشئ حضوراً ولا يغيّر بصمات أو كشوفاً محفوظة.")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-[8px]"
          onClick={onCancel}
          disabled={disabled}
        >{uiCopy("إلغاء التغييرات")}</Button>
        <Button
          id="smart-attendance-save"
          type="button"
          className="counter-action-primary h-11 rounded-[8px]"
          onClick={() => {
            void onSave();
          }}
          disabled={disabled}
        >
          {disabled ? (
            <Loader2 className="ms-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <CheckCircle2 className="ms-1.5 h-4 w-4" aria-hidden="true" />
          )}
          {disabled ? uiCopy("جارٍ الحفظ...") : label}
        </Button>
      </div>
    </footer>
  );
}

function EnrollmentDialog({
  link,
  onClose,
}: {
  link: EnrollmentLink | null;
  onClose: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const copy = async (value: string, success: string, failure: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(success);
    } catch {
      toast.error(failure);
    }
  };
  return (
    <Dialog
      open={Boolean(link)}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="pearl-hr-dialog rounded-[8px] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{uiCopy("رابط تفعيل البصمة: ")}{link?.employeeName}</DialogTitle>
          <DialogDescription>{uiCopy("يفتحه الموظف من هاتفه الشخصي (Safari أو Chrome). الرابط لمرة واحدة وصالح حتى ")}{link ? attendanceTime(link.expiresAt) : ""}.
          </DialogDescription>
        </DialogHeader>
        {link?.qr ? (
          <img
            src={link.qr}
            alt={uiCopy("رمز QR لرابط تفعيل البصمة")}
            width={280}
            height={280}
            className="mx-auto rounded-[8px] border border-[var(--counter-grid)]"
          />
        ) : null}
        <Input
          readOnly
          dir="ltr"
          value={link?.url ?? ""}
          aria-label={uiCopy("رابط التفعيل")}
          className="h-11 rounded-[8px] text-start text-xs"
          onFocus={event => event.currentTarget.select()}
        />
        <p className="text-xs leading-6 text-muted-foreground">{uiCopy("إنشاء رابط جديد لا يلغي الجهاز الحالي حتى يكمل الموظف التفعيل على الجهاز الجديد. بعد التفعيل يفتح الموظف «بصمة الحضور» من حسابه لتسجيل الدخول والخروج.")}</p>
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-[8px]"
          asChild
        >
          <Link href="/attendance">{uiCopy("رابط صفحة البصمة اليومية — لهاتف مفعّل")}</Link>
        </Button>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-[8px]"
            onClick={onClose}
          >{uiCopy("إغلاق")}</Button>
          <Button
            type="button"
            className="counter-action-primary h-11 rounded-[8px]"
            onClick={() =>
              link &&
              void copy(
                link.url,
                "تم نسخ رابط التفعيل",
                "تعذر النسخ. انسخ الرابط يدوياً"
              )
            }
          >
            <Copy className="ms-1.5 h-4 w-4" />{uiCopy("نسخ رابط التفعيل")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
