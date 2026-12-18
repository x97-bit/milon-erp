import { useDisplayCopy } from "@/lib/displayCopy";
import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle, Camera, CheckCircle2, Copy, Fingerprint, Image as ImageIcon,
  Banknote, Clock, Link2, Loader2, MapPin, RefreshCw, Settings2, ShieldCheck, Smartphone, Trash2, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { trpc } from "@/lib/trpc";
import { StoreLocationPicker } from "@/components/attendance/StoreLocationPicker";
import { usePermissions } from "@/hooks/usePermissions";
import { AttendanceSetupGuide } from "./AttendanceSetupGuide";
import { SmartAttendanceActivity } from "./SmartAttendanceActivity";
import { HRShifts } from "./HRShifts";
import { SmartAttendanceSalary } from "./SmartAttendanceSalary";
import { bestLocation } from "@/lib/attendance/device";
import {
  attendanceClock, attendanceDistance, attendanceErrMsg, attendanceShortDate, attendanceTime,
} from "@/lib/attendance/format";
import {
  ATTENDANCE_ACCURACY_MAX_M, ATTENDANCE_ACCURACY_MIN_M, ATTENDANCE_RADIUS_MAX_M, ATTENDANCE_RADIUS_MIN_M,
} from "@shared/attendance/constants";
import { toast } from "sonner";

type Form = {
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

type Settings = {
  enabled: boolean; locationName: string | null; lat: number | null; lng: number | null; radiusM: number; maxAccuracyM: number;
  faceMatchEnabled: boolean; faceLiveness: boolean; faceMatchThreshold: number; graceMinutes: number;
  lateCountMode: "after_grace" | "from_start"; halfDayLateMinutes: number; earlyLeaveGraceMinutes: number;
  overtimeMinMinutes: number; missingOutAfterHours: number; weekendDays: number[]; trackingStartDate: string | null;
};

function formFrom(s: Settings): Form {
  return {
    enabled: s.enabled,
    locationName: s.locationName ?? "",
    lat: s.lat === null ? "" : String(s.lat),
    lng: s.lng === null ? "" : String(s.lng),
    radiusM: String(s.radiusM),
    maxAccuracyM: String(s.maxAccuracyM),
    faceMatchThreshold: String(s.faceMatchThreshold),
    graceMinutes: String(s.graceMinutes),
    lateCountMode: s.lateCountMode,
    halfDayLateMinutes: String(s.halfDayLateMinutes),
    earlyLeaveGraceMinutes: String(s.earlyLeaveGraceMinutes),
    overtimeMinMinutes: String(s.overtimeMinMinutes),
    missingOutAfterHours: String(s.missingOutAfterHours),
    weekendDays: [...s.weekendDays],
    trackingStartDate: s.trackingStartDate ?? "",
  };
}

/** Parse an integer field inside [min, max]; returns an Arabic error message on failure. */
function intField(value: string, label: string, min: number, max: number): number | string {
  const n = Number(value);
  if (value.trim() === "" || !Number.isInteger(n)) return `${label}: أدخل رقماً صحيحاً`;
  if (n < min || n > max) return `${label}: يجب أن يكون بين ${min} و ${max}`;
  return n;
}

export function HRSmartAttendance({ initialSchedule = false }: { initialSchedule?: boolean } = {}) {
  const uiCopy = useDisplayCopy();
  const WEEKDAYS = [
    { value: 6, label: uiCopy("السبت") },
    { value: 0, label: uiCopy("الأحد") },
    { value: 1, label: uiCopy("الاثنين") },
    { value: 2, label: uiCopy("الثلاثاء") },
    { value: 3, label: uiCopy("الأربعاء") },
    { value: 4, label: uiCopy("الخميس") },
    { value: 5, label: uiCopy("الجمعة") },
  ];
  const { canManage, canView } = usePermissions();
  const manage = canManage("hrAttendance");
  const showSchedule = canView("hrShifts");
  const showSalary = canView("hrEmployees");
  const utils = trpc.useUtils();
  const overview = trpc.attendance.admin.overview.useQuery(undefined, { refetchOnWindowFocus: true, refetchInterval: 60_000 });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const syncedAt = useRef(0);
  useEffect(() => {
    const at = overview.dataUpdatedAt;
    if (!at) return;
    if (syncedAt.current && at !== syncedAt.current) utils.hr.attendance.list.invalidate();
    syncedAt.current = at;
  }, [overview.dataUpdatedAt, utils]);
  const [form, setForm] = useState<Form | null>(null);
  const [view, setView] = useState<"activity" | "devices" | "schedule" | "salary" | "settings">(initialSchedule && showSchedule ? "schedule" : "activity");
  useEffect(() => {
    if (view === "salary" && !showSalary) setView("activity");
  }, [view, showSalary]);
  useEffect(() => {
    if (initialSchedule && showSchedule) setView("schedule");
  }, [initialSchedule, showSchedule]);
  const [scheduleVisited, setScheduleVisited] = useState(initialSchedule && showSchedule);
  useEffect(() => { if (view === "schedule") setScheduleVisited(true); }, [view]);
  const showSettings = view === "settings";
  const setShowSettings = (open: boolean) => setView(open ? "settings" : "activity");
  const [locating, setLocating] = useState(false);
  const [locateNote, setLocateNote] = useState("");
  const [link, setLink] = useState<{ url: string; qr: string; employeeName: string; expiresAt: number } | null>(null);
  const [revokeFor, setRevokeFor] = useState<{ id: string; name: string } | null>(null);
  const [deleteReferenceFor, setDeleteReferenceFor] = useState<{ id: string; name: string } | null>(null);
  const deletingReference = useRef(false);
  const [photo, setPhoto] = useState<{ title: string; kind: "punch" | "reference"; punchId?: string; which?: "selfie" | "challenge"; employeeId?: string } | null>(null);

  const settings = overview.data?.settings as Settings | undefined;
  const settingsStamp = overview.data ? `${overview.data.settings.updatedAt ?? 0}` : "";
  useEffect(() => {
    if (settings) setForm(formFrom(settings));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsStamp]);

  const saveSettings = trpc.attendance.admin.saveSettings.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم حفظ إعدادات البصمة"));
      utils.attendance.admin.overview.invalidate();
    },
    onError: (e) => toast.error(attendanceErrMsg(e)),
  });
  const createEnrollment = trpc.attendance.admin.createEnrollment.useMutation({
    onSuccess: async (res) => {
      const url = `${window.location.origin}${res.path}`;
      let qr = "";
      try {
        qr = await QRCode.toDataURL(url, { width: 280, margin: 1, errorCorrectionLevel: "M", color: { dark: "#112b4f", light: "#ffffff" } });
      } catch { qr = ""; }
      setLink({ url, qr, employeeName: res.employeeName, expiresAt: res.expiresAt });
      utils.attendance.admin.overview.invalidate();
    },
    onError: (e) => toast.error(attendanceErrMsg(e)),
  });
  const revokeDevice = trpc.attendance.admin.revokeDevice.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم إلغاء ربط الجهاز. يحتاج الموظف رابط تفعيل جديد"));
      setRevokeFor(null);
      utils.attendance.admin.overview.invalidate();
    },
    onError: (e) => toast.error(attendanceErrMsg(e)),
  });
  const deleteReference = trpc.attendance.admin.deleteReference.useMutation({
    onSuccess: async (_result, { employeeId }) => {
      await utils.attendance.admin.overview.invalidate();
      setDeleteReferenceFor(null);
      toast.success(uiCopy("تمت إزالة مرجع الوجه. أعد تسجيل الوجه عبر رابط تفعيل جديد."));
      if (overview.data?.employees.find(employee => employee.id === employeeId)?.hasAccount) {
        createEnrollment.mutate({ employeeId });
      } else {
        toast.info(uiCopy("اربط الموظف بحساب نشط، ثم أنشئ رابط التفعيل من بطاقة الموظف."));
      }
    },
    onError: (e) => toast.error(attendanceErrMsg(e, "تعذر إكمال العملية. حدّث صفحة البصمة للتحقق من الحالة ثم أعد المحاولة")),
  });

  const punchPhoto = trpc.attendance.admin.punchPhoto.useQuery(
    { punchId: photo?.punchId ?? "", which: photo?.which ?? "selfie" },
    { enabled: photo?.kind === "punch" && Boolean(photo.punchId), retry: false, staleTime: 60_000 },
  );
  const referencePhoto = trpc.attendance.admin.referencePhoto.useQuery(
    { employeeId: photo?.employeeId ?? "" },
    { enabled: photo?.kind === "reference" && Boolean(photo.employeeId), retry: false, staleTime: 60_000 },
  );
  const photoQuery = photo?.kind === "reference" ? referencePhoto : punchPhoto;

  const update = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  const confirmDeleteReference = async () => {
    if (!deleteReferenceFor || deleteReference.isPending || deletingReference.current) return;
    deletingReference.current = true;
    try {
      await deleteReference.mutateAsync({ employeeId: deleteReferenceFor.id });
    } catch {
      // The mutation displays its own safe error message and leaves the confirmation open.
    } finally {
      deletingReference.current = false;
    }
  };

  const useMyLocation = async () => {
    setLocating(true);
    setLocateNote("جاري تحديد موقعك... قف داخل المتجر");
    try {
      const fix = await bestLocation(20, 20000, (f) => setLocateNote(`الدقة الحالية ±${Math.round(f.accuracyM)} م`));
      setForm((f) => (f ? { ...f, lat: fix.lat.toFixed(6), lng: fix.lng.toFixed(6) } : f));
      setLocateNote(`تم التحديد بدقة ±${Math.round(fix.accuracyM)} م. تأكد أن الدبوس فوق المحل على الخريطة ثم اضغط «حفظ الإعدادات».`);
    } catch (e) {
      setLocateNote("");
      toast.error(attendanceErrMsg(e, "تعذر تحديد الموقع. اسمح للمتصفح باستخدام الموقع وأعد المحاولة"));
    } finally {
      setLocating(false);
    }
  };

  const submitSettings = () => {
    if (!form) return;
    const errors: string[] = [];
    const num = (v: number | string) => { if (typeof v === "string") { errors.push(v); return 0; } return v; };
    const latText = form.lat.trim();
    const lngText = form.lng.trim();
    let lat: number | null = null;
    let lng: number | null = null;
    if (latText || lngText) {
      lat = Number(latText); lng = Number(lngText);
      if (!latText || !lngText || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        errors.push("إحداثيات الموقع غير صالحة");
      }
    }
    const threshold = Number(form.faceMatchThreshold);
    if (!Number.isFinite(threshold) || threshold < 0.35 || threshold > 0.65) errors.push("حد تطابق الوجه يجب أن يكون بين 0.35 و 0.65");
    const payload = {
      enabled: form.enabled,
      locationName: form.locationName.trim() || null,
      lat: errors.length ? null : lat,
      lng: errors.length ? null : lng,
      radiusM: num(intField(form.radiusM, "نصف قطر السياج", ATTENDANCE_RADIUS_MIN_M, ATTENDANCE_RADIUS_MAX_M)),
      maxAccuracyM: num(intField(form.maxAccuracyM, "أقل دقة مقبولة للموقع", ATTENDANCE_ACCURACY_MIN_M, ATTENDANCE_ACCURACY_MAX_M)),
      faceMatchEnabled: true,
      faceLiveness: true,
      faceMatchThreshold: threshold,
      graceMinutes: num(intField(form.graceMinutes, "مهلة السماح", 0, 120)),
      lateCountMode: form.lateCountMode,
      halfDayLateMinutes: num(intField(form.halfDayLateMinutes, "تأخير يُحسب نصف يوم", 30, 600)),
      earlyLeaveGraceMinutes: num(intField(form.earlyLeaveGraceMinutes, "سماح الخروج المبكر", 0, 120)),
      overtimeMinMinutes: num(intField(form.overtimeMinMinutes, "أقل وقت إضافي", 0, 240)),
      missingOutAfterHours: num(intField(form.missingOutAfterHours, "بصمة خروج مفقودة بعد", 1, 12)),
      weekendDays: form.weekendDays,
      trackingStartDate: form.trackingStartDate || null,
    };
    if (form.enabled && (lat === null || lng === null)) errors.push("حدّد موقع المتجر قبل تفعيل البصمة الذكية");
    if (form.weekendDays.length > 6) errors.push("لا يمكن أن تكون كل أيام الأسبوع عطلة");
    if (errors.length) { toast.error(errors[0]); return; }
    saveSettings.mutate(payload);
  };

  const employees = overview.data?.employees ?? [];
  const punches = overview.data?.punches ?? [];
  const todayPunches = useMemo(() => punches.filter((p) => p.workDate === overview.data?.today), [punches, overview.data?.today]);
  const rejectedCount = punches.filter((p) => p.status === "rejected").length;

  if (overview.isLoading) {
    return (
      <div className="counter-panel flex items-center gap-2 rounded-[3px] p-5 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />{uiCopy(" جاري تحميل البصمة الذكية...")}</div>
    );
  }
  if (overview.error || !overview.data || !form) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-[3px] border border-[#ecc3bf] bg-[#f6ecea] p-4 text-sm text-[#c2362b]">
        <AlertTriangle className="h-4 w-4" />
        {overview.error ? attendanceErrMsg(overview.error, "تعذر تحميل البصمة الذكية") : uiCopy("تعذر تحميل البصمة الذكية")}
        <Button size="sm" variant="outline" onClick={() => overview.refetch()} className="mr-auto rounded-[3px]"><RefreshCw className="ml-1 h-4 w-4" />{uiCopy(" إعادة المحاولة")}</Button>
      </div>
    );
  }

  const s = overview.data.settings;
  const latNum = Number(form.lat);
  const lngNum = Number(form.lng);
  const formHasPoint = form.lat.trim() !== "" && form.lng.trim() !== "" && Number.isFinite(latNum) && Number.isFinite(lngNum);
  const radiusParsed = Number(form.radiusM);
  const radiusPreview = Number.isFinite(radiusParsed) && radiusParsed >= ATTENDANCE_RADIUS_MIN_M && radiusParsed <= ATTENDANCE_RADIUS_MAX_M ? radiusParsed : null;
  // Place search runs on the server (maps key stays there); the picker only shows the results.
  const searchPlace = async (query: string, near: { lat: number; lng: number } | null) => {
    const res = await utils.attendance.admin.searchPlace.fetch({ query, near: near ?? undefined }, { staleTime: 5 * 60_000, retry: false });
    return res.results;
  };
  const pickPoint = (p: { lat: number; lng: number }, how: "map" | "search" | "link") => {
    setForm((f) => (f ? { ...f, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) } : f));
    setLocateNote(how === "map" ? "تم تحديد الموقع من الخريطة. اضغط «حفظ الإعدادات» لاعتماده." : "تم وضع الدبوس. تأكد أنه فوق المحل ثم اضغط «حفظ الإعدادات».");
  };

  return (
    <section aria-labelledby="smart-attendance-title" className="space-y-4">
      {/* Status header */}
      <div className="counter-panel rounded-[3px] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h3 id="smart-attendance-title" className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
              <Fingerprint className="h-5 w-5 text-[#b65422]" />{uiCopy(" حالة البصمة الذكية")}{s.enabled
                ? <Badge className="border-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">{uiCopy("مفعّلة")}</Badge>
                : <Badge className="border-0 bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300">{uiCopy("متوقفة")}</Badge>}
            </h3>
            <p className="mt-1.5 max-w-3xl text-sm leading-6 text-gray-600 dark:text-gray-300">{uiCopy("منظومة حضور واحدة: وجه وحركة رأس، Passkey على هاتف الموظف، وموقع داخل المتجر. كل دخول أو خروج خارج السياج يُرفض، والأوقات تُعتمد من الخادم.")}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <Badge variant="outline" className="gap-1 rounded-[3px] px-2.5 py-1"><MapPin className="h-3.5 w-3.5" />
                {overview.data.locationConfigured ? uiCopy`${s.locationName || "موقع المتجر"} · نصف قطر ${s.radiusM} م` : uiCopy("لم يُحدد موقع المتجر")}
              </Badge>
              <Badge variant="outline" className="gap-1 rounded-[3px] px-2.5 py-1"><Camera className="h-3.5 w-3.5" />
                {s.faceMatchEnabled ? (s.faceLiveness ? uiCopy("مطابقة الوجه + حركة الرأس") : uiCopy("مطابقة الوجه")) : uiCopy("مطابقة الوجه متوقفة")}
              </Badge>
              <Badge variant="outline" className="rounded-[3px] px-2.5 py-1">
                {s.trackingStartDate ? uiCopy`احتساب الغياب من ${s.trackingStartDate}` : uiCopy("الغياب لا يُحتسب قبل التفعيل")}
              </Badge>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="outline" onClick={() => overview.refetch()} disabled={overview.isFetching} className="h-11 rounded-[3px]">
              <RefreshCw className={`ml-1.5 h-4 w-4 ${overview.isFetching ? "animate-spin" : ""}`} />{uiCopy(" تحديث")}</Button>
            {showSchedule && <Button id="smart-attendance-open-schedule" className="h-11 gap-2 rounded-[3px]" onClick={() => setView("schedule")} aria-controls="smart-attendance-schedule-panel"><Clock className="h-4 w-4 shrink-0" />{uiCopy(" تحديد الوردية والوقت")}</Button>}
            {showSalary && <Button id="smart-attendance-open-salary" variant="outline" className="h-11 gap-2 rounded-[3px]" onClick={() => setView("salary")} aria-controls="smart-attendance-salary-panel"><Banknote className="h-4 w-4 shrink-0" /> {canManage("hrEmployees") ? uiCopy("تعيين راتب الموظف") : uiCopy("عرض راتب الموظف")}</Button>}
            {manage && <Button variant="outline" className="h-11 rounded-[3px]" onClick={async () => {
              try { await navigator.clipboard.writeText(`${window.location.origin}/attendance`); toast.success(uiCopy("تم نسخ رابط البصمة للموظف")); }
              catch { toast.error(uiCopy("تعذر النسخ. رابط صفحة البصمة هو /attendance")); }
            }}><Copy className="ml-1.5 h-4 w-4" />{uiCopy(" رابط البصمة للموظف")}</Button>}
          </div>
        </div>
        <AttendanceSetupGuide
          locationConfigured={overview.data.locationConfigured}
          enabled={s.enabled}
          verified={s.faceMatchEnabled && s.faceLiveness}
          employees={employees}
          manage={manage}
          canEditEmployees={canView("hrEmployees") && canManage("hrEmployees")}
          canEditAccounts={canView("users") && canManage("users")}
          onOpenSettings={() => setShowSettings(true)}
          onOpenDevices={() => setView("devices")}
          canEditSchedule={showSchedule && canManage("hrShifts")}
          onOpenSchedule={() => setView("schedule")}
        />
      </div>

      <nav aria-label={uiCopy("أقسام البصمة الذكية")} className="counter-toolbar grid grid-cols-2 gap-2 p-2 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
        <Button id="smart-attendance-activity-tab" variant={view === "activity" ? "default" : "ghost"} aria-current={view === "activity" ? "page" : undefined} aria-controls="smart-attendance-activity-panel" onClick={() => setView("activity")} className="h-11 gap-2 rounded-[3px]"><Fingerprint className="h-4 w-4 shrink-0" />{uiCopy(" متابعة البصمة")}</Button>
        <Button id="smart-attendance-devices-tab" variant={view === "devices" ? "default" : "ghost"} aria-current={view === "devices" ? "page" : undefined} aria-controls="smart-attendance-devices-panel" onClick={() => setView("devices")} className="h-11 gap-2 rounded-[3px]"><Smartphone className="h-4 w-4 shrink-0" />{uiCopy(" الموظفون والأجهزة")}</Button>
        {showSchedule && <Button id="smart-attendance-schedule-tab" variant={view === "schedule" ? "default" : "ghost"} aria-current={view === "schedule" ? "page" : undefined} aria-controls="smart-attendance-schedule-panel" onClick={() => setView("schedule")} className="h-11 gap-2 rounded-[3px]"><Clock className="h-4 w-4 shrink-0" />{uiCopy(" الدوام والورديات")}</Button>}
        {showSalary && <Button id="smart-attendance-salary-tab" variant={view === "salary" ? "default" : "ghost"} aria-current={view === "salary" ? "page" : undefined} aria-controls="smart-attendance-salary-panel" onClick={() => setView("salary")} className="h-11 gap-2 rounded-[3px]"><Banknote className="h-4 w-4 shrink-0" />{uiCopy(" راتب الموظف")}</Button>}
        {manage && <Button id="smart-attendance-settings-toggle" variant={showSettings ? "default" : "ghost"} aria-current={showSettings ? "page" : undefined} aria-expanded={showSettings} aria-controls="smart-attendance-settings-panel" onClick={() => setShowSettings(!showSettings)} className={`${showSchedule ? "" : "col-span-2 sm:col-span-1"} h-11 gap-2 rounded-[3px]`}><Settings2 className="h-4 w-4 shrink-0" />{uiCopy(" إعدادات البصمة")}</Button>}
      </nav>

      {employees.some(e => !e.shift) && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
        <p className="min-w-0 flex-1 leading-6">{employees.filter(e => !e.shift).length === 1 ? employees.find(e => !e.shift)?.name : uiCopy`${employees.filter(e => !e.shift).length} من الموظفين`}{uiCopy(": لم تُحدد الوردية بعد. حدّد وقت البداية والانصراف وأيام العمل ثم اربط الموظف بالوردية لحساب التأخير والغياب بدقة.")}</p>
        {showSchedule && <Button variant="outline" className="h-11 shrink-0 rounded-[3px]" onClick={() => setView("schedule")}>{uiCopy("إعداد الدوام")}</Button>}
      </div>}

      <div id="smart-attendance-schedule-panel" aria-labelledby="smart-attendance-schedule-tab" hidden={view !== "schedule"}>
        {showSchedule && (view === "schedule" || scheduleVisited) && <HRShifts
          engineRules={{ lateCountMode: s.lateCountMode, earlyLeaveGraceMinutes: s.earlyLeaveGraceMinutes, overtimeMinMinutes: s.overtimeMinMinutes }}
          onOpenAttendanceSettings={manage ? () => setShowSettings(true) : undefined}
        />}
      </div>

      {showSalary && view === "salary" && <div id="smart-attendance-salary-panel" aria-labelledby="smart-attendance-salary-tab"><SmartAttendanceSalary onOpenSchedule={showSchedule ? () => setView("schedule") : undefined} /></div>}

      {view === "activity" && <div id="smart-attendance-activity-panel" aria-labelledby="smart-attendance-activity-tab" className="counter-panel overflow-hidden rounded-[3px]">
        <SmartAttendanceActivity today={overview.data.today} selectedDate={selectedDate} onSelectDate={setSelectedDate} employees={employees} onRefresh={() => overview.refetch()} />
        <details className="group border-t border-border" data-smart-punch-audit>
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-4 text-sm font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#b65422]" />{uiCopy(" تفاصيل البصمات والمحاولات")}</span>
            <span className="text-xs font-normal text-muted-foreground">{uiCopy("آخر 7 أيام · ")}{punches.length}{uiCopy(" عملية")}</span>
          </summary>
          <p className="px-4 pb-3 text-sm leading-6 text-muted-foreground">{uiCopy("أدلة نفس البصمة: المقبولة تُحتسب، والمحاولات المرفوضة للتدقيق فقط ولا تُنشئ حضوراً.")}</p>
          <div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4 dark:border-white/5">
          <h4 className="font-semibold text-gray-900 dark:text-white">{uiCopy("تفاصيل التحقق")}</h4>
          <div className="flex gap-2 text-xs">
            <Badge variant="outline">{uiCopy("اليوم: ")}{todayPunches.filter((p) => p.status === "accepted").length}{uiCopy(" مقبولة")}</Badge>
            {rejectedCount > 0 && <Badge className="border-0 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300">{rejectedCount}{uiCopy(" محاولة مرفوضة")}</Badge>}
          </div>
        </div>
        {punches.length === 0 ? (
          <p className="p-6 text-center text-sm text-gray-500">{uiCopy("لا توجد بصمات بعد.")}</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-white/5">
            {punches.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                <div className="flex min-w-[220px] items-center gap-3">
                  {p.status === "accepted"
                    ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label={uiCopy("مقبولة")} />
                    : <XCircle className="h-5 w-5 shrink-0 text-red-600" aria-label={uiCopy("مرفوضة")} />}
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">{p.employeeName} · {p.kind === "in" ? uiCopy("دخول") : uiCopy("خروج")}</p>
                    <p className="text-xs text-gray-500" dir="rtl">{attendanceTime(p.serverTime)} · {p.workDate}</p>
                  </div>
                </div>
                <div className="flex flex-1 flex-wrap gap-2 text-xs text-gray-600 dark:text-gray-300">
                  {p.status === "rejected" && <span className="font-medium text-red-700 dark:text-red-300">{uiCopy("مرفوضة: ")}{p.rejectLabel}</span>}
                  {p.distanceM !== null && <span>{uiCopy("المسافة ")}{attendanceDistance(p.distanceM)}</span>}
                  {p.accuracyM !== null && <span>{uiCopy("الدقة ±")}{p.accuracyM}{uiCopy(" م")}</span>}
                  {p.faceLabel && <span>{uiCopy("الوجه: ")}{p.faceLabel}</span>}
                </div>
                {p.hasSelfie && (
                  <Button variant="outline" size="sm" className="h-9 self-start rounded-[3px]" onClick={() => setPhoto({ title: uiCopy`صورة البصمة: ${p.employeeName}`, kind: "punch", punchId: p.id, which: "selfie" })}>
                    <Camera className="ml-1 h-4 w-4" />{uiCopy(" الصورة")}</Button>
                )}
              </li>
            ))}
          </ul>
        )}
          </div>
        </details>

      </div>}

      {view === "devices" && <div id="smart-attendance-devices-panel" aria-labelledby="smart-attendance-devices-tab">
      {/* Employees & devices */}
      <div className="counter-panel overflow-hidden rounded-[3px]">
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 p-4 dark:border-white/5">
          <h4 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><Smartphone className="h-4 w-4 text-[#112b4f] dark:text-blue-200" />{uiCopy(" أجهزة البصمة للموظفين")}</h4>
        </div>
        {employees.length === 0 ? (
          <p className="p-6 text-center text-sm text-gray-500">{uiCopy("لا يوجد موظفون نشطون.")}</p>
        ) : employees.map((e) => {
          const canDeleteFaceReference = Boolean(e.faceEnrolled || e.hasReferencePhoto);
          return (
          <div key={e.id} className="flex flex-col gap-3 border-b border-gray-100 p-4 last:border-0 lg:flex-row lg:items-center dark:border-white/5">
            <div className="min-w-[200px]">
              <p className="font-semibold text-gray-900 dark:text-white">{e.name}</p>
              <p className="mt-0.5 text-xs text-gray-500">
                {e.shift ? uiCopy`دوام ${e.shift.name}: ${attendanceClock(e.shift.startTime)} - ${attendanceClock(e.shift.endTime)}` : uiCopy("بدون دوام محدد")}
              </p>
            </div>
            <div className="flex flex-1 flex-wrap gap-2 text-xs">
              {e.hasAccount
                ? <Badge className="border-0 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">{uiCopy("حساب دخول مرتبط")}</Badge>
                : <Badge className="border-0 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300">{uiCopy("لا يوجد حساب دخول مرتبط")}</Badge>}
              {e.device
                ? <Badge className="border-0 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">{uiCopy("جهاز: ")}{e.device.label || uiCopy("هاتف")}{uiCopy(" · منذ ")}{attendanceShortDate(e.device.createdAt)}</Badge>
                : <Badge className="border-0 bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">{uiCopy("لم يُفعّل جهاز بعد")}</Badge>}
              {e.faceEnrolled
                ? <Badge className="border-0 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300">{uiCopy("بصمة وجه مسجلة")}</Badge>
                : <Badge className="border-0 bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300">{uiCopy("بدون بصمة وجه")}</Badge>}
              {e.pendingLinkExpiresAt && <Badge variant="outline">{uiCopy("رابط تفعيل صالح حتى ")}{attendanceTime(e.pendingLinkExpiresAt)}</Badge>}
              {!e.shift && <span className="text-amber-700 dark:text-amber-300">{uiCopy("بدون وردية لا يُحسب تأخير أو غياب. حدّد الأوقات واربط الموظف من قسم «الدوام والورديات» قبل اعتماد حساب الراتب.")}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              {showSchedule && <Button variant="outline" size="sm" className="h-11 gap-1.5 rounded-[3px]" onClick={() => setView("schedule")}><Clock className="h-4 w-4" /> {e.shift ? uiCopy("عرض الوردية والأوقات") : uiCopy("تحديد الوردية")}</Button>}
              {e.hasReferencePhoto && manage && (
                <Button variant="outline" size="sm" className="h-10 rounded-[3px]" onClick={() => setPhoto({ title: uiCopy`الصورة المرجعية: ${e.name}`, kind: "reference", employeeId: e.id })}>
                  <ImageIcon className="ml-1 h-4 w-4" />{uiCopy(" الصورة المرجعية")}</Button>
              )}
              {canDeleteFaceReference && manage && (
                <Button variant="outline" size="sm" data-reference-delete-employee={e.id} className="h-11 rounded-[3px] border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/40 dark:text-red-300" disabled={deleteReference.isPending}
                  onClick={() => setDeleteReferenceFor({ id: e.id, name: e.name })}>
                  {deleteReference.isPending ? <Loader2 className="ml-1 h-4 w-4 animate-spin" /> : <Trash2 className="ml-1 h-4 w-4" />}{uiCopy(" حذف الصورة المرجعية")}</Button>
              )}
              {manage && (
                <Button size="sm" className="h-10 rounded-[3px] bg-[#112b4f] text-white hover:bg-[#0c213d]" disabled={!e.hasAccount || createEnrollment.isPending} title={e.hasAccount ? undefined : uiCopy("أنشئ حساب دخول للموظف أولاً من حسابات الموظفين")}
                  onClick={() => createEnrollment.mutate({ employeeId: e.id })}>
                  <Link2 className="ml-1 h-4 w-4" /> {e.device && e.faceEnrolled ? uiCopy("رابط جهاز جديد") : uiCopy("رابط التفعيل")}
                </Button>
              )}
              {manage && e.device && (
                <Button variant="outline" size="sm" className="h-10 rounded-[3px] border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/40 dark:text-red-300" onClick={() => setRevokeFor({ id: e.id, name: e.name })}>
                  <Trash2 className="ml-1 h-4 w-4" />{uiCopy(" إلغاء الجهاز")}</Button>
              )}
            </div>
          </div>
          );
        })}
      </div>

      </div>}

      {/* Settings */}
      {manage && showSettings && (
        <div id="smart-attendance-settings-panel" aria-labelledby="smart-attendance-settings-toggle" className="counter-panel space-y-5 rounded-[3px] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] bg-gray-50 p-4 dark:bg-white/5">
            <div>
              <Label htmlFor="sa-enabled" className="text-base font-semibold">{uiCopy("تفعيل البصمة الذكية")}</Label>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{uiCopy("التفعيل يشغّل نفس منظومة البصمة. نتائج الدوام والرواتب تُحسب تلقائياً من البصمات المقبولة، ولا توجد طريقة تسجيل بديلة.")}</p>
            </div>
            <Switch id="sa-enabled" checked={form.enabled} onCheckedChange={(v) => update("enabled", v)} aria-label={uiCopy("تفعيل البصمة الذكية")} />
          </div>

          <fieldset className="space-y-3">
            <legend className="mb-2 flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><MapPin className="h-4 w-4 text-[#b65422]" />{uiCopy(" موقع المتجر (سياج واحد)")}</legend>
            <p className="text-sm leading-6 text-gray-600 dark:text-gray-300">{uiCopy("اختر مكان المحل من الخريطة: ابحث عن المنطقة، ثم اضغط على باب المحل أو اسحب الدبوس. الدائرة البرتقالية هي المساحة التي تُقبل فيها البصمة.")}</p>
            <StoreLocationPicker
              point={formHasPoint ? { lat: latNum, lng: lngNum } : null}
              radiusM={radiusPreview}
              onChange={pickPoint}
              onUseMyLocation={useMyLocation}
              locating={locating}
              onSearch={searchPlace}
            />
            {locateNote && <p role="status" className="text-xs text-gray-600 dark:text-gray-300">{locateNote}</p>}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="md:col-span-2">
                <Label htmlFor="sa-location-name">{uiCopy("اسم الموقع")}</Label>
                <Input id="sa-location-name" value={form.locationName} onChange={(e) => update("locationName", e.target.value)} placeholder={uiCopy("مثال: ميلون ستور - الفرع الرئيسي")} className="mt-1 h-11" maxLength={160} />
              </div>
              <div>
                <Label htmlFor="sa-lat">{uiCopy("خط العرض")}</Label>
                <Input id="sa-lat" dir="ltr" inputMode="decimal" value={form.lat} onChange={(e) => update("lat", e.target.value)} placeholder="33.3152" className="mt-1 h-11 text-left" />
              </div>
              <div>
                <Label htmlFor="sa-lng">{uiCopy("خط الطول")}</Label>
                <Input id="sa-lng" dir="ltr" inputMode="decimal" value={form.lng} onChange={(e) => update("lng", e.target.value)} placeholder="44.3661" className="mt-1 h-11 text-left" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="sa-radius">{uiCopy("نصف قطر السياج (متر)")}</Label>
                <Input id="sa-radius" type="number" min={ATTENDANCE_RADIUS_MIN_M} max={ATTENDANCE_RADIUS_MAX_M} value={form.radiusM} onChange={(e) => update("radiusM", e.target.value)} className="mt-1 h-11" />
                <p className="mt-1 text-xs text-gray-500">{uiCopy("المسافة المسموحة من نقطة المتجر. لمحل واحد يكفي 50 إلى 100 م.")}</p>
              </div>
              <div>
                <Label htmlFor="sa-accuracy">{uiCopy("أسوأ دقة موقع مقبولة (متر)")}</Label>
                <Input id="sa-accuracy" type="number" min={ATTENDANCE_ACCURACY_MIN_M} max={ATTENDANCE_ACCURACY_MAX_M} value={form.maxAccuracyM} onChange={(e) => update("maxAccuracyM", e.target.value)} className="mt-1 h-11" />
                <p className="mt-1 text-xs text-gray-500">{uiCopy("إذا كانت دقة GPS في الهاتف أسوأ من هذا تُرفض البصمة.")}</p>
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 flex items-center gap-2 font-semibold text-gray-900 dark:text-white"><ShieldCheck className="h-4 w-4 text-[#b65422]" />{uiCopy(" التحقق من الوجه")}</legend>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline" className="h-10 gap-2 px-3"><Camera className="h-4 w-4" />{uiCopy(" مطابقة الوجه إلزامية")}</Badge>
              <Badge variant="outline" className="h-10 gap-2 px-3"><ShieldCheck className="h-4 w-4" />{uiCopy(" حركة الرأس إلزامية")}</Badge>
              <Badge variant="outline" className="h-10 gap-2 px-3"><Fingerprint className="h-4 w-4" />{uiCopy(" Passkey إلزامي")}</Badge>
            </div>
            <p className="text-sm leading-6 text-muted-foreground">{uiCopy("لا يمكن استبدال البصمة بتسجيل يدوي أو إيقاف التحقق من الوجه. الموقع داخل السياج شرط لكل بصمة.")}</p>
            <div className="max-w-sm">
              <Label htmlFor="sa-threshold">{uiCopy("حد التطابق (أقل = أشد)")}</Label>
              <Input id="sa-threshold" dir="ltr" type="number" step={0.01} min={0.35} max={0.65} value={form.faceMatchThreshold} onChange={(e) => update("faceMatchThreshold", e.target.value)} className="mt-1 h-11 text-left" />
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 font-semibold text-gray-900 dark:text-white">{uiCopy("قواعد احتساب اليوم")}</legend>
            <p className="text-sm leading-6 text-muted-foreground">{uiCopy("وقت البداية والانصراف وأيام العمل تُحدد في «الدوام والورديات». هذه قواعد احتساب البصمة العامة فقط؛ مهلة التأخير وأيام الوردية لها الأولوية إن كانت محددة.")}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <Label htmlFor="sa-grace">{uiCopy("مهلة السماح للتأخير (دقيقة)")}</Label>
                <Input id="sa-grace" type="number" min={0} max={120} value={form.graceMinutes} onChange={(e) => update("graceMinutes", e.target.value)} className="mt-1 h-11" />
                <p className="mt-1 text-xs text-gray-500">{uiCopy("تُستخدم مهلة الدوام نفسه إن كانت محددة فيه.")}</p>
              </div>
              <div>
                <Label htmlFor="sa-late-mode">{uiCopy("طريقة حساب التأخير")}</Label>
                <select id="sa-late-mode" value={form.lateCountMode} onChange={(e) => update("lateCountMode", e.target.value as Form["lateCountMode"])} className="mt-1 h-11 w-full rounded-md border border-input bg-transparent px-3 text-sm dark:bg-[#1e1e3f]">
                  <option value="after_grace">{uiCopy("الدقائق بعد مهلة السماح فقط")}</option>
                  <option value="from_start">{uiCopy("من بداية الدوام إذا تجاوز المهلة")}</option>
                </select>
              </div>
              <div>
                <Label htmlFor="sa-halfday">{uiCopy("تأخير يُحسب نصف يوم (دقيقة)")}</Label>
                <Input id="sa-halfday" type="number" min={30} max={600} value={form.halfDayLateMinutes} onChange={(e) => update("halfDayLateMinutes", e.target.value)} className="mt-1 h-11" />
              </div>
              <div>
                <Label htmlFor="sa-early">{uiCopy("سماح الخروج المبكر (دقيقة)")}</Label>
                <Input id="sa-early" type="number" min={0} max={120} value={form.earlyLeaveGraceMinutes} onChange={(e) => update("earlyLeaveGraceMinutes", e.target.value)} className="mt-1 h-11" />
              </div>
              <div>
                <Label htmlFor="sa-ot">{uiCopy("أقل وقت إضافي يُحتسب (دقيقة)")}</Label>
                <Input id="sa-ot" type="number" min={0} max={240} value={form.overtimeMinMinutes} onChange={(e) => update("overtimeMinMinutes", e.target.value)} className="mt-1 h-11" />
              </div>
              <div>
                <Label htmlFor="sa-missing">{uiCopy("بصمة خروج مفقودة بعد (ساعات من نهاية الدوام)")}</Label>
                <Input id="sa-missing" type="number" min={1} max={12} value={form.missingOutAfterHours} onChange={(e) => update("missingOutAfterHours", e.target.value)} className="mt-1 h-11" />
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-200">{uiCopy("أيام العطلة الأسبوعية ")}<span className="text-xs font-normal text-gray-500">{uiCopy("(إن لم يحدد الدوام أيام عمله)")}</span></p>
              <div className="flex flex-wrap gap-2" role="group" aria-label={uiCopy("أيام العطلة الأسبوعية")}>
                {WEEKDAYS.map((d) => {
                  const checked = form.weekendDays.includes(d.value);
                  return (
                    <label key={d.value} htmlFor={`sa-weekend-${d.value}`} className={`flex h-10 cursor-pointer items-center gap-2 rounded-[3px] border px-3 text-sm ${checked ? "border-[#b65422] bg-[#b65422]/10 text-[#8a3e17] dark:text-orange-200" : "border-gray-200 dark:border-white/10"}`}>
                      <Checkbox id={`sa-weekend-${d.value}`} checked={checked} onCheckedChange={(v) => update("weekendDays", v ? [...form.weekendDays, d.value] : form.weekendDays.filter((x) => x !== d.value))} />
                      {d.label}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="max-w-xs">
              <Label htmlFor="sa-start">{uiCopy("بداية احتساب الغياب")}</Label>
              <Input id="sa-start" type="date" value={form.trackingStartDate} onChange={(e) => update("trackingStartDate", e.target.value)} className="mt-1 h-11" />
              <p className="mt-1 text-xs text-gray-500">{uiCopy("لا يُسجّل غياب قبل هذا التاريخ. يُضبط تلقائياً على يوم التفعيل.")}</p>
            </div>
          </fieldset>

          <div className="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4 dark:border-white/10">
            <Button variant="outline" onClick={() => { setForm(formFrom(s as Settings)); setShowSettings(false); }} className="h-11 rounded-[3px]">{uiCopy("إلغاء")}</Button>
            <Button id="smart-attendance-save" onClick={submitSettings} disabled={saveSettings.isPending} className="h-11 rounded-[3px] bg-[#b65422] px-6 text-white hover:bg-[#9c4519]">
              {saveSettings.isPending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="ml-1.5 h-4 w-4" />}{uiCopy(" حفظ إعدادات البصمة")}</Button>
          </div>
        </div>
      )}

      {/* Enrollment link dialog */}
      <Dialog open={Boolean(link)} onOpenChange={(open) => { if (!open) setLink(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{uiCopy("رابط تفعيل البصمة: ")}{link?.employeeName}</DialogTitle>
            <DialogDescription>{uiCopy("يفتحه الموظف من هاتفه الشخصي (Safari أو Chrome). الرابط لمرة واحدة وصالح حتى ")}{link ? attendanceTime(link.expiresAt) : ""}.</DialogDescription>
          </DialogHeader>
          {link?.qr && <img src={link.qr} alt={uiCopy("رمز QR لرابط تفعيل البصمة")} width={280} height={280} className="mx-auto rounded-[3px] border border-gray-100" />}
          <Input readOnly dir="ltr" value={link?.url ?? ""} aria-label={uiCopy("رابط التفعيل")} className="h-11 text-left text-xs" onFocus={(e) => e.currentTarget.select()} />
          <p className="text-xs leading-6 text-muted-foreground">{uiCopy("إنشاء رابط جديد لا يلغي الجهاز الحالي حتى يكمل الموظف التفعيل على الجهاز الجديد. بعد التفعيل يفتح الموظف «بصمة الحضور» من حسابه لتسجيل الدخول والخروج.")}</p>
          <Button variant="outline" className="h-11 rounded-[3px]" onClick={async () => {
            try { await navigator.clipboard.writeText(`${window.location.origin}/attendance`); toast.success(uiCopy("تم نسخ رابط صفحة البصمة للموظف")); }
            catch { toast.error(uiCopy("تعذر النسخ. رابط صفحة البصمة هو /attendance")); }
          }}>{uiCopy("نسخ رابط صفحة البصمة اليومية")}</Button>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setLink(null)} className="rounded-[3px]">{uiCopy("إغلاق")}</Button>
            <Button className="rounded-[3px] bg-[#112b4f] text-white hover:bg-[#0c213d]" onClick={async () => {
              if (!link) return;
              try { await navigator.clipboard.writeText(link.url); toast.success(uiCopy("تم نسخ الرابط")); }
              catch { toast.error(uiCopy("تعذر النسخ. انسخ الرابط يدوياً")); }
            }}>
              <Copy className="ml-1 h-4 w-4" />{uiCopy(" نسخ الرابط")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Photo dialog */}
      <Dialog open={Boolean(photo)} onOpenChange={(open) => { if (!open) setPhoto(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{photo?.title}</DialogTitle>
            <DialogDescription>{uiCopy("صورة خاصة لا تظهر إلا لمن لديه صلاحية الحضور. الرابط مؤقت.")}</DialogDescription>
          </DialogHeader>
          {photoQuery.isLoading && <div className="flex h-60 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>}
          {photoQuery.error && <p className="text-sm text-red-600">{attendanceErrMsg(photoQuery.error, "تعذر تحميل الصورة")}</p>}
          {photoQuery.data?.url && <img src={photoQuery.data.url} alt={photo?.title ?? uiCopy("صورة")} className="mx-auto max-h-[60vh] rounded-[3px] object-contain" />}
        </DialogContent>
      </Dialog>

      {/* Revoke confirm */}
      <AlertDialog open={Boolean(revokeFor)} onOpenChange={(open) => { if (!open) setRevokeFor(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uiCopy("إلغاء جهاز البصمة لـ ")}{revokeFor?.name}؟</AlertDialogTitle>
            <AlertDialogDescription>{uiCopy("لن يتمكن الموظف من البصم من هذا الهاتف. سيحتاج رابط تفعيل جديد. البصمات السابقة تبقى محفوظة.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{uiCopy("تراجع")}</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 text-white hover:bg-red-700" disabled={revokeDevice.isPending}
              onClick={(ev) => { ev.preventDefault(); if (revokeFor) revokeDevice.mutate({ employeeId: revokeFor.id }); }}>{uiCopy("إلغاء الجهاز")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Face reference deletion confirmation */}
      <AlertDialog open={Boolean(deleteReferenceFor)} onOpenChange={(open) => { if (!open && !deleteReference.isPending) setDeleteReferenceFor(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{uiCopy("حذف الصورة المرجعية لـ ")}{deleteReferenceFor?.name}؟</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">{uiCopy("سيؤدي هذا إلى إزالة مرجع الوجه المسجل وقالب الوجه من ملف التحقق.")}</span>
              <span className="block">{uiCopy("لن تُحذف سجلات الحضور أو الرواتب أو الوردية أو الحساب أو Passkey.")}</span>
              <span className="block">{uiCopy("لن يتمكن الموظف من تسجيل بصمة جديدة حتى يعيد تسجيل وجهه عبر رابط التفعيل الجديد.")}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11" disabled={deleteReference.isPending}>{uiCopy("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction className="h-11 bg-red-600 text-white hover:bg-red-700" disabled={deleteReference.isPending}
              onClick={(ev) => { ev.preventDefault(); void confirmDeleteReference(); }}>
              {deleteReference.isPending && <Loader2 className="ml-1 h-4 w-4 animate-spin" />}{uiCopy(" حذف الصورة المرجعية")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
