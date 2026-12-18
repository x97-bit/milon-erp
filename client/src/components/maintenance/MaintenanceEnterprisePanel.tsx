import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import {
  AlertCircle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  Route,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { businessDate } from "@shared/businessDate";

const enterpriseLabels: Record<string, string> = {
  محجوز: "Scheduled",
  مؤكد: "Confirmed",
  حضر: "Checked in",
  "تحول لصيانة": "Converted to repair",
  ملغي: "Cancelled",
  "لم يحضر": "No show",
  مسودة: "Draft",
  فعال: "Active",
  سابق: "Retired",
  "جاهز للنقل": "Ready for transfer",
  أُرسل: "Dispatched",
  مستلم: "Acknowledged",
  منخفض: "Low",
  اعتيادي: "Normal",
  عالٍ: "High",
  عاجل: "Urgent",
  "تم تحديث الموعد": "Appointment updated",
  "تم إنشاء حساب الشركة": "Business account created",
  "أصبحت الاتفاقية فعالة": "Agreement activated",
  "تم تفعيل قالب الإجراء": "Workflow template activated",
  "تم إنشاء حزمة نقل محكمة": "Transfer package created",
  "تم تحديث عهدة النقل": "Transfer custody updated",
  "جارٍ تجهيز مركز العمليات المؤسسية…": "Preparing enterprise operations…",
  "خدمة المؤسسات": "Enterprise services",
  "المواعيد والعقود والقوالب وعهدة الفروع":
    "Appointments, agreements, templates and branch custody",
  "طبقة تشغيل منظمة فوق دورة الصيانة الحالية؛ لا تستبدل مصادر المخزون أو الحسابات ولا تفتح وصولاً بين المتاجر.":
    "An operational layer over the existing repair cycle; it does not replace inventory or accounting sources or provide access between stores.",
  اليوم: "Today",
  "شركة نشطة": "Active businesses",
  "بعهدة النقل": "In transfer custody",
  المواعيد: "Appointments",
  "عملاء الشركات": "Business customers",
  "قوالب الإجراءات": "Workflow templates",
  "جاهزية النقل": "Transfer readiness",
  "تقويم الاستلام": "Intake calendar",
  "الموعد لا يصبح صيانة أو يؤثر في المخزون إلا بعد فحص الاستلام والتحويل.":
    "An appointment becomes a repair or affects inventory only after intake inspection and conversion.",
  "موعد جديد": "New appointment",
  "حجز موعد صيانة": "Book a maintenance appointment",
  "الوقت يُخزن UTC ويُعرض حسب توقيت الجهاز. يمنع تداخل الفني أو تجاوز سعة غير المسند.":
    "Times are stored in UTC and displayed in the device time zone. Technician overlaps and unassigned capacity limits are enforced.",
  "اسم الزبون": "Customer name",
  الهاتف: "Phone",
  الجهاز: "Device",
  الموعد: "Appointment time",
  المدة: "Duration",
  دقيقة: "minutes",
  الفني: "Technician",
  "غير مسند": "Unassigned",
  "حساب الشركة": "Business account",
  "زبون فردي": "Individual customer",
  "اتفاقية الخدمة": "Service agreement",
  "بدون اتفاقية": "No agreement",
  "قالب الإجراء": "Workflow template",
  "بدون قالب": "No template",
  "ملخص العطل": "Issue summary",
  "حفظ الموعد": "Save appointment",
  "موعد حضر وينتظر الاستلام": "Checked-in appointment awaiting intake",
  "اختر الموعد": "Choose appointment",
  "فتح فحص الاستلام": "Open intake inspection",
  "تحويل الموعد إلى طلب صيانة": "Convert appointment to repair",
  "حالة الشاشة": "Screen condition",
  جيدة: "Good",
  مخدوشة: "Scratched",
  مكسورة: "Cracked",
  "غير معروف": "Unknown",
  "حالة الهيكل": "Body condition",
  جيد: "Good",
  مخدوش: "Scratched",
  منبعج: "Dented",
  متضرر: "Damaged",
  "لون الجهاز": "Device color",
  "IMEI اختياري": "IMEI (optional)",
  "ملاحظات الاستلام": "Intake notes",
  "إنشاء طلب الصيانة": "Create repair request",
  "لا توجد مواعيد خلال الستين يوماً القادمة":
    "No appointments in the next 60 days",
  "سبب إلغاء الموعد أو عدم الحضور": "Reason for cancellation or no-show",
  "السبب عند الإلغاء أو عدم الحضور": "Reason for cancellation or no-show",
  تأكيد: "Confirm",
  "تسجيل حضور": "Check in",
  إلغاء: "Cancel",
  "إدارة حسابات الشركات واتفاقياتها مخصصة لمدير المتجر":
    "Business accounts and agreements are managed by the store administrator",
  "حسابات الشركات واتفاقيات الخدمة": "Business accounts and service agreements",
  "الاتفاقية الفعالة تُنسخ إلى طلب الصيانة لحفظ شروطه التاريخية.":
    "The active agreement is copied to the repair request to preserve its historical terms.",
  شركة: "Business",
  "حساب شركة": "Business account",
  "رمز الحساب": "Account code",
  "الاسم القانوني": "Legal name",
  "اسم العرض": "Display name",
  "جهة الاتصال": "Contact name",
  البريد: "Email",
  "الرقم الضريبي": "Tax number",
  "حد الائتمان د.ع": "Credit limit (IQD)",
  "دورة الفوترة": "Billing cycle",
  "لكل إصلاح": "Per repair",
  أسبوعية: "Weekly",
  شهرية: "Monthly",
  "عنوان الفوترة": "Billing address",
  "حفظ حساب الشركة": "Save business account",
  اتفاقية: "Agreement",
  "إصدار اتفاقية خدمة": "Service agreement version",
  "الاعتماد يحيل الإصدار الفعال السابق إلى سجل تاريخي.":
    "Activation moves the previous active version to the historical record.",
  الشركة: "Business",
  العنوان: "Title",
  "بداية النفاذ": "Effective from",
  "نهاية النفاذ": "Effective until",
  "الاستجابة/ساعة": "Response / hours",
  "التشخيص/ساعة": "Diagnosis / hours",
  "الإصلاح/ساعة": "Repair / hours",
  "الاستلام/ساعة": "Pickup / hours",
  "خصم العمل %": "Labor discount %",
  "خصم القطع %": "Parts discount %",
  "أجل السداد/يوم": "Payment terms / days",
  "الأولوية الافتراضية": "Default priority",
  "شروط الاتفاقية": "Agreement terms",
  "حفظ المسودة": "Save draft",
  الحسابات: "Accounts",
  "لا توجد حسابات شركات.": "No business accounts.",
  "· حد": "· Limit",
  "د.ع": "IQD",
  "إصدارات الاتفاقيات": "Agreement versions",
  "لا توجد اتفاقيات.": "No agreements.",
  تشخيص: "Diagnosis",
  "س · إصلاح": "h · Repair",
  "س · سداد": "h · Payment terms",
  يوم: "days",
  "اعتماد الإصدار": "Activate version",
  "إدارة قوالب الإجراءات مخصصة لمدير المتجر":
    "Workflow templates are managed by the store administrator",
  "قوالب الإجراءات ذات الإصدارات": "Versioned workflow templates",
  "القالب النشط يُثبت كلقطة على التذكرة ولا يتغير تاريخياً.":
    "The active template is captured on the repair ticket and does not change historically.",
  "إصدار قالب": "Template version",
  "قالب جهاز أو عطل": "Device or fault template",
  "اسم القالب": "Template name",
  "سلسلة إصدار سابقة": "Previous version series",
  "قالب جديد": "New template",
  "فئة الجهاز": "Device category",
  "فئة العطل": "Fault category",
  "زمن العمل المتوقع بالدقائق": "Expected labor time in minutes",
  "فحص الاستلام": "Intake checklist",
  "فحص التشخيص": "Diagnosis checklist",
  "خطوات الإصلاح": "Repair steps",
  "فحص QA": "QA checklist",
  "لا توجد قوالب إجراءات بعد": "No workflow templates yet",
  "دقيقة عمل": "labor minutes",
  "تفعيل الإصدار": "Activate version",
  "حزم عهدة نقل الفروع مخصصة لمدير المتجر":
    "Branch transfer packages are managed by the store administrator",
  "جاهزية نقل الفرع": "Branch transfer readiness",
  "تنشئ حزمة عهدة من مصدر المتجر فقط؛ لا تكتب أي بيانات في الفرع الآخر.":
    "Creates a custody package from this store only; no data is written to the other branch.",
  "فحص الجاهزية": "Check readiness",
  "حزمة عهدة فرع": "Branch custody package",
  "يجب اكتمال الخصوصية والاستلام والتشخيص والعرض أو الضمان وعدم وجود قطعة خاصة معلقة.":
    "Privacy, intake, diagnosis, estimate or warranty must be complete, with no pending special part.",
  "طلب الصيانة": "Repair request",
  "اختر الطلب": "Choose repair",
  "الفرع الوجهة": "Destination branch",
  "اختر الفرع": "Choose branch",
  "جارٍ فحص الجاهزية…": "Checking readiness…",
  "الحزمة جاهزة": "Package ready",
  "توجد موانع": "Readiness blockers",
  "صور:": "Photos:",
  "· حجوزات:": "· Reservations:",
  "· صافي وديعة:": "· Net deposit:",
  "إنشاء حزمة العهدة": "Create custody package",
  "لا توجد حزم نقل مسجلة": "No recorded transfer packages",
  "مرجع العهدة": "Custody reference",
  "مرجع التسليم للناقل": "Carrier handover reference",
  "مرجع استلام الوجهة": "Destination receipt reference",
  "تثبيت الإرسال": "Confirm dispatch",
  "تثبيت الاستلام": "Confirm receipt",
};

const statusLabels: Record<string, string> = {
  scheduled: "محجوز",
  confirmed: "مؤكد",
  checked_in: "حضر",
  converted: "تحول لصيانة",
  cancelled: "ملغي",
  no_show: "لم يحضر",
  draft: "مسودة",
  active: "فعال",
  retired: "سابق",
  ready: "جاهز للنقل",
  dispatched: "أُرسل",
  acknowledged: "مستلم",
  low: "منخفض",
  normal: "اعتيادي",
  high: "عالٍ",
  urgent: "عاجل",
};
const inputClass =
  "min-h-12 rounded-xl border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] text-base";

function StateMessage({
  type,
  text,
  retry,
}: {
  type: "loading" | "error" | "empty";
  text: string;
  retry?: () => void;
}) {
  const { text: localText } = useWorkspaceLanguage();
  const Icon =
    type === "loading"
      ? Loader2
      : type === "error"
        ? AlertCircle
        : ClipboardCheck;
  return (
    <div
      role={type === "error" ? "alert" : "status"}
      className="milon-v8-state flex min-h-36 flex-col items-center justify-center gap-3 border border-dashed border-[var(--counter-line)] bg-[var(--counter-bar)] p-6 text-center"
    >
      <Icon
        className={`h-7 w-7 ${type === "loading" ? "animate-spin motion-reduce:animate-none text-[var(--milon-muted)]" : type === "error" ? "text-[var(--milon-danger)]" : "text-[var(--counter-muted)]"}`}
      />
      <p className="text-sm font-bold text-[var(--counter-text)]">{text}</p>
      {retry && (
        <Button
          variant="outline"
          size="sm"
          className="counter-action-secondary"
          onClick={retry}
        >
          <RefreshCw className="me-2 h-4 w-4" aria-hidden="true" />
          {localText("إعادة المحاولة", "Try again")}
        </Button>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  const generatedId = useId();
  const { text } = useWorkspaceLanguage();
  const control = isValidElement<{ id?: string; children?: ReactNode }>(
    children
  )
    ? children
    : null;
  const id = control?.props.id || `maintenance-enterprise-${generatedId}`;
  const labelId = `${id}-label`;
  const localizedLabel = enterpriseLabels[label]
    ? text(label, enterpriseLabels[label])
    : label;
  const linkedControl =
    control?.type === Select
      ? cloneElement(control, {
          children: Children.map(control.props.children, child =>
            isValidElement(child) && child.type === SelectTrigger
              ? cloneElement(
                  child as ReactElement<{
                    id?: string;
                    "aria-labelledby"?: string;
                  }>,
                  { id, "aria-labelledby": labelId }
                )
              : child
          ),
        })
      : control
        ? cloneElement(control, { id })
        : children;
  return (
    <div className="min-w-0 space-y-2">
      <Label
        id={labelId}
        htmlFor={id}
        className="text-sm font-bold text-[var(--milon-ink)]"
      >
        {localizedLabel}
      </Label>
      {linkedControl}
    </div>
  );
}

export function MaintenanceEnterprisePanel() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const ui = (arabic: string) =>
    enterpriseLabels[arabic] ? text(arabic, enterpriseLabels[arabic]) : arabic;
  const { permissions, isAdmin } = usePermissions();
  const utils = trpc.useUtils();
  const overview = trpc.maintenanceEnterprise.overview.useQuery();
  const adminOverview = trpc.maintenanceEnterprise.adminOverview.useQuery(
    undefined,
    { enabled: isAdmin }
  );
  const employees = trpc.hr.employees.list.useQuery(
    { status: "active" },
    { enabled: permissions.maintenanceReceive }
  );
  const branches = trpc.maintenanceEnterprise.branchCandidates.useQuery(
    undefined,
    { enabled: isAdmin }
  );
  const repairs = trpc.externalMaintenance.list.useQuery(
    { page: 1, limit: 200 },
    { enabled: isAdmin }
  );
  const [tab, setTab] = useState("appointments");
  const [appointmentOpen, setAppointmentOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [businessOpen, setBusinessOpen] = useState(false);
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [selectedBusiness, setSelectedBusiness] = useState("");
  const [convertAppointmentId, setConvertAppointmentId] = useState("");
  const [selectedRepair, setSelectedRepair] = useState("");
  const [selectedDestination, setSelectedDestination] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [appointment, setAppointment] = useState({
    customerName: "",
    customerPhone: "",
    deviceModel: "",
    issueSummary: "",
    scheduledStartAt: "",
    durationMinutes: "30",
    assignedTechnicianEmployeeId: "none",
    businessAccountId: "none",
    serviceAgreementId: "none",
    workflowTemplateId: "none",
    notes: "",
  });
  const [business, setBusiness] = useState({
    accountCode: "",
    legalName: "",
    displayName: "",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    billingAddress: "",
    taxNumber: "",
    billingCycle: "per_repair",
    creditLimitDinar: "0",
  });
  const [agreement, setAgreement] = useState({
    title: "",
    effectiveFrom: businessDate(),
    effectiveUntil: "",
    responseHours: "4",
    diagnosisHours: "12",
    repairHours: "48",
    pickupHours: "72",
    defaultPriority: "high",
    laborDiscountPercent: "0",
    partsDiscountPercent: "0",
    billingTermsDays: "30",
    terms: "",
  });
  const [workflow, setWorkflow] = useState({
    seriesId: "",
    name: "",
    deviceCategory: "any",
    faultCategory: "any",
    intakeChecklist: "فحص الشاشة\nفحص الهيكل\nالتشغيل",
    diagnosisChecklist: "تأكيد العطل\nتحديد السبب",
    repairChecklist: "توثيق القطعة\nتنفيذ الإصلاح",
    qaChecklist: "التشغيل\nالشاشة واللمس\nالشبكة والشحن",
    expectedLaborMinutes: "60",
  });
  const [intake, setIntake] = useState({
    deviceColor: "",
    deviceImei: "",
    intakeScreenCondition: "unknown",
    intakeBodyCondition: "unknown",
    intakePowersOn: false,
    intakeLiquidDamage: false,
    privacyAcknowledged: false,
    backupConfirmed: false,
    simRemovedConfirmed: false,
    repairModeConfirmed: false,
    deviceLockRemovedConfirmed: false,
    intakeNotes: "",
  });

  const activeBusinesses = overview.data?.businessOptions || [];
  const activeAgreements = (overview.data?.agreementOptions || []).filter(
    (item: any) =>
      !appointment.businessAccountId ||
      appointment.businessAccountId === "none" ||
      item.businessAccountId === appointment.businessAccountId
  );
  const activeTemplates = overview.data?.templateOptions || [];
  const checkedInAppointments = (overview.data?.appointments || []).filter(
    (item: any) => item.status === "checked_in"
  );
  const openRepairs = ((repairs.data as any)?.records || []).filter(
    (item: any) => !["delivered", "cancelled"].includes(item.status)
  );
  const todayAppointments = useMemo(
    () =>
      (overview.data?.appointments || []).filter(
        (item: any) =>
          new Date(item.scheduledStartAt).toDateString() ===
          new Date().toDateString()
      ),
    [overview.data?.appointments]
  );

  const invalidate = async () => {
    await Promise.all([
      utils.maintenanceEnterprise.overview.invalidate(),
      utils.maintenanceEnterprise.adminOverview.invalidate(),
    ]);
  };
  const createAppointment =
    trpc.maintenanceEnterprise.createAppointment.useMutation({
      onSuccess: async result => {
        toast.success(
          text(
            uiCopy`تم حجز الموعد ${result.appointmentNumber}`,
            `Appointment ${result.appointmentNumber} booked`
          )
        );
        setAppointmentOpen(false);
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const transitionAppointment =
    trpc.maintenanceEnterprise.transitionAppointment.useMutation({
      onSuccess: async () => {
        toast.success(ui("تم تحديث الموعد"));
        setActionReason("");
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const convertAppointment =
    trpc.maintenanceEnterprise.convertAppointment.useMutation({
      onSuccess: async result => {
        toast.success(
          text(
            uiCopy`تم إنشاء طلب الصيانة من الموعد ${result.appointmentNumber}`,
            `Repair created from appointment ${result.appointmentNumber}`
          )
        );
        setConvertOpen(false);
        setConvertAppointmentId("");
        await Promise.all([
          invalidate(),
          utils.externalMaintenance.list.invalidate(),
        ]);
      },
      onError: error => toast.error(error.message),
    });
  const createBusiness =
    trpc.maintenanceEnterprise.createBusinessAccount.useMutation({
      onSuccess: async () => {
        toast.success(ui("تم إنشاء حساب الشركة"));
        setBusinessOpen(false);
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const createAgreement =
    trpc.maintenanceEnterprise.createAgreementVersion.useMutation({
      onSuccess: async result => {
        toast.success(
          text(
            uiCopy`تم إنشاء مسودة الاتفاقية v${result.version}`,
            `Agreement draft v${result.version} created`
          )
        );
        setAgreementOpen(false);
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const activateAgreement =
    trpc.maintenanceEnterprise.activateAgreement.useMutation({
      onSuccess: async () => {
        toast.success(ui("أصبحت الاتفاقية فعالة"));
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const createWorkflow =
    trpc.maintenanceEnterprise.createWorkflowVersion.useMutation({
      onSuccess: async result => {
        toast.success(
          text(
            uiCopy`تم إنشاء إصدار القالب v${result.version}`,
            `Template version v${result.version} created`
          )
        );
        setWorkflowOpen(false);
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const activateWorkflow =
    trpc.maintenanceEnterprise.activateWorkflow.useMutation({
      onSuccess: async () => {
        toast.success(ui("تم تفعيل قالب الإجراء"));
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const transferPreview = trpc.maintenanceEnterprise.previewTransfer.useQuery(
    {
      maintenanceId: selectedRepair || "_",
      destinationStoreId: selectedDestination || "_",
    },
    { enabled: transferOpen && !!selectedRepair && !!selectedDestination }
  );
  const createTransfer =
    trpc.maintenanceEnterprise.createTransferPackage.useMutation({
      onSuccess: async () => {
        toast.success(ui("تم إنشاء حزمة نقل محكمة"));
        setTransferOpen(false);
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const transitionTransfer =
    trpc.maintenanceEnterprise.transitionTransfer.useMutation({
      onSuccess: async () => {
        toast.success(ui("تم تحديث عهدة النقل"));
        setTransferReference("");
        setActionReason("");
        await invalidate();
      },
      onError: error => toast.error(error.message),
    });
  const busy =
    createAppointment.isPending ||
    transitionAppointment.isPending ||
    convertAppointment.isPending ||
    createBusiness.isPending ||
    createAgreement.isPending ||
    activateAgreement.isPending ||
    createWorkflow.isPending ||
    activateWorkflow.isPending ||
    createTransfer.isPending ||
    transitionTransfer.isPending;

  if (overview.isLoading)
    return (
      <StateMessage
        type="loading"
        text={ui("جارٍ تجهيز مركز العمليات المؤسسية…")}
      />
    );
  if (overview.error)
    return (
      <StateMessage
        type="error"
        text={overview.error.message}
        retry={() => overview.refetch()}
      />
    );

  return (
    <div
      className="min-w-0 space-y-5"
      lang={displayLocale ?? language}
      dir={isRtl ? "rtl" : "ltr"}
    >
      <section className="counter-panel milon-v8-panel min-w-0 rounded-xl p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--milon-muted)]">
              <Building2 className="h-4 w-4" />
              {ui("خدمة المؤسسات")}
            </div>
            <h2 className="mt-3 text-2xl font-black text-[var(--counter-text)] sm:text-3xl">
              {ui("المواعيد والعقود والقوالب وعهدة الفروع")}
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--counter-muted)]">
              {ui(
                "طبقة تشغيل منظمة فوق دورة الصيانة الحالية؛ لا تستبدل مصادر المخزون أو الحسابات ولا تفتح وصولاً بين المتاجر."
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 text-center text-sm min-[360px]:grid-cols-3">
            <div className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
              <strong className="counter-num block text-xl">
                {todayAppointments.length}
              </strong>
              {ui("اليوم")}
            </div>
            <div className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
              <strong className="counter-num block text-xl">
                {activeBusinesses.length}
              </strong>
              {ui("شركة نشطة")}
            </div>
            <div className="border border-[var(--counter-grid)] bg-[var(--counter-bar)] p-3">
              <strong className="counter-num block text-xl">
                {!isAdmin || adminOverview.isLoading || adminOverview.error
                  ? "—"
                  : (adminOverview.data?.transfers || []).filter(
                      (x: any) => x.status === "dispatched"
                    ).length}
              </strong>
              {ui("بعهدة النقل")}
            </div>
          </div>
        </div>
      </section>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid h-auto w-full grid-cols-1 gap-2 min-[360px]:grid-cols-2 rounded-xl border border-[var(--counter-line)] bg-[var(--counter-bar)] p-2 lg:grid-cols-4">
          <TabsTrigger value="appointments" className="min-h-12 rounded-xl">
            <CalendarClock className="me-2 h-4 w-4" />
            {text("المواعيد", "Appointments")}
          </TabsTrigger>
          <TabsTrigger value="business" className="min-h-12 rounded-xl">
            <Building2 className="me-2 h-4 w-4" />
            {ui("عملاء الشركات")}
          </TabsTrigger>
          <TabsTrigger value="templates" className="min-h-12 rounded-xl">
            <ClipboardCheck className="me-2 h-4 w-4" />
            {ui("قوالب الإجراءات")}
          </TabsTrigger>
          <TabsTrigger value="transfers" className="min-h-12 rounded-xl">
            <Route className="me-2 h-4 w-4" />
            {ui("جاهزية النقل")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="appointments" className="mt-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-xl font-black">{ui("تقويم الاستلام")}</h3>
              <p className="text-sm text-muted-foreground">
                {ui(
                  "الموعد لا يصبح صيانة أو يؤثر في المخزون إلا بعد فحص الاستلام والتحويل."
                )}
              </p>
            </div>
            {permissions.maintenanceReceive && (
              <Dialog open={appointmentOpen} onOpenChange={setAppointmentOpen}>
                <DialogTrigger asChild>
                  <Button className="rounded-xl">
                    <Plus className="me-2 h-4 w-4" />
                    {ui("موعد جديد")}
                  </Button>
                </DialogTrigger>
                <DialogContent
                  className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto"
                  dir={isRtl ? "rtl" : "ltr"}
                >
                  <DialogHeader>
                    <DialogTitle>{ui("حجز موعد صيانة")}</DialogTitle>
                    <DialogDescription>
                      {ui(
                        "الوقت يُخزن UTC ويُعرض حسب توقيت الجهاز. يمنع تداخل الفني أو تجاوز سعة غير المسند."
                      )}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="milon-v8-dialog-body grid gap-4 sm:grid-cols-2">
                    <Field label={uiCopy("اسم الزبون")}>
                      <Input
                        id="appointment-customer"
                        name="customerName"
                        className={inputClass}
                        value={appointment.customerName}
                        onChange={e =>
                          setAppointment({
                            ...appointment,
                            customerName: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label={uiCopy("الهاتف")}>
                      <Input
                        id="appointment-phone"
                        name="customerPhone"
                        dir="ltr"
                        className={inputClass}
                        value={appointment.customerPhone}
                        onChange={e =>
                          setAppointment({
                            ...appointment,
                            customerPhone: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label={uiCopy("الجهاز")}>
                      <Input
                        id="appointment-device"
                        name="deviceModel"
                        className={inputClass}
                        value={appointment.deviceModel}
                        onChange={e =>
                          setAppointment({
                            ...appointment,
                            deviceModel: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label={uiCopy("الموعد")}>
                      <Input
                        id="appointment-start"
                        name="scheduledStartAt"
                        dir="ltr"
                        type="datetime-local"
                        className={inputClass}
                        value={appointment.scheduledStartAt}
                        onChange={e =>
                          setAppointment({
                            ...appointment,
                            scheduledStartAt: e.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label={uiCopy("المدة")}>
                      <Select
                        value={appointment.durationMinutes}
                        onValueChange={value =>
                          setAppointment({
                            ...appointment,
                            durationMinutes: value,
                          })
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[30, 45, 60, 90, 120].map(x => (
                            <SelectItem key={x} value={String(x)}>
                              {x} {ui("دقيقة")}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={uiCopy("الفني")}>
                      <Select
                        value={appointment.assignedTechnicianEmployeeId}
                        onValueChange={value =>
                          setAppointment({
                            ...appointment,
                            assignedTechnicianEmployeeId: value,
                          })
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{ui("غير مسند")}</SelectItem>
                          {(employees.data || []).map((x: any) => (
                            <SelectItem key={x.id} value={x.id}>
                              {x.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={uiCopy("حساب الشركة")}>
                      <Select
                        value={appointment.businessAccountId}
                        onValueChange={value =>
                          setAppointment({
                            ...appointment,
                            businessAccountId: value,
                            serviceAgreementId: "none",
                          })
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {ui("زبون فردي")}
                          </SelectItem>
                          {activeBusinesses.map((x: any) => (
                            <SelectItem key={x.id} value={x.id}>
                              {x.displayName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={uiCopy("اتفاقية الخدمة")}>
                      <Select
                        value={appointment.serviceAgreementId}
                        onValueChange={value =>
                          setAppointment({
                            ...appointment,
                            serviceAgreementId: value,
                          })
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {ui("بدون اتفاقية")}
                          </SelectItem>
                          {activeAgreements.map((x: any) => (
                            <SelectItem key={x.id} value={x.id}>
                              {x.title} · v{x.version}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={uiCopy("قالب الإجراء")}>
                      <Select
                        value={appointment.workflowTemplateId}
                        onValueChange={value =>
                          setAppointment({
                            ...appointment,
                            workflowTemplateId: value,
                          })
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {ui("بدون قالب")}
                          </SelectItem>
                          {activeTemplates.map((x: any) => (
                            <SelectItem key={x.id} value={x.id}>
                              {x.name} · v{x.version}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label={uiCopy("ملخص العطل")}>
                        <Textarea
                          id="appointment-issue"
                          name="issueSummary"
                          value={appointment.issueSummary}
                          onChange={e =>
                            setAppointment({
                              ...appointment,
                              issueSummary: e.target.value,
                            })
                          }
                        />
                      </Field>
                    </div>
                  </div>
                  <DialogFooter className="milon-v8-dialog-footer">
                    <Button
                      disabled={
                        busy ||
                        !appointment.scheduledStartAt ||
                        !appointment.customerName ||
                        !appointment.customerPhone ||
                        !appointment.deviceModel ||
                        !appointment.issueSummary
                      }
                      onClick={() =>
                        createAppointment.mutate({
                          customerName: appointment.customerName,
                          customerPhone: appointment.customerPhone,
                          deviceModel: appointment.deviceModel,
                          issueSummary: appointment.issueSummary,
                          scheduledStartAt: new Date(
                            appointment.scheduledStartAt
                          ),
                          durationMinutes: Number(appointment.durationMinutes),
                          assignedTechnicianEmployeeId:
                            appointment.assignedTechnicianEmployeeId === "none"
                              ? undefined
                              : appointment.assignedTechnicianEmployeeId,
                          businessAccountId:
                            appointment.businessAccountId === "none"
                              ? undefined
                              : appointment.businessAccountId,
                          serviceAgreementId:
                            appointment.serviceAgreementId === "none"
                              ? undefined
                              : appointment.serviceAgreementId,
                          workflowTemplateId:
                            appointment.workflowTemplateId === "none"
                              ? undefined
                              : appointment.workflowTemplateId,
                          notes: appointment.notes || undefined,
                        })
                      }
                    >
                      {createAppointment.isPending && (
                        <Loader2 className="me-2 h-4 w-4 animate-spin" />
                      )}
                      {ui("حفظ الموعد")}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
          </div>
          {permissions.maintenanceReceive &&
            checkedInAppointments.length > 0 && (
              <Card className="rounded-xl border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/20">
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <Field label={uiCopy("موعد حضر وينتظر الاستلام")}>
                      <Select
                        value={convertAppointmentId}
                        onValueChange={setConvertAppointmentId}
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue placeholder={ui("اختر الموعد")} />
                        </SelectTrigger>
                        <SelectContent>
                          {checkedInAppointments.map((x: any) => (
                            <SelectItem key={x.id} value={x.id}>
                              {x.appointmentNumber} · {x.customerName} ·{" "}
                              {x.deviceModel}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  <Button
                    disabled={!convertAppointmentId}
                    onClick={() => setConvertOpen(true)}
                  >
                    <UserCheck className="me-2 h-4 w-4" />
                    {ui("فتح فحص الاستلام")}
                  </Button>
                </CardContent>
              </Card>
            )}
          <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
            <DialogContent
              className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto"
              dir={isRtl ? "rtl" : "ltr"}
            >
              <DialogHeader>
                <DialogTitle>{ui("تحويل الموعد إلى طلب صيانة")}</DialogTitle>
                <DialogDescription lang="ar" dir="rtl">{uiCopy("لن يتم التحويل قبل تثبيت حالة الجهاز وإقرار الخصوصية. لا تُدخل رمز قفل أو كلمة مرور.")}</DialogDescription>
              </DialogHeader>
              <div className="milon-v8-dialog-body grid gap-4 sm:grid-cols-2">
                <Field label={uiCopy("حالة الشاشة")}>
                  <Select
                    value={intake.intakeScreenCondition}
                    onValueChange={value =>
                      setIntake({ ...intake, intakeScreenCondition: value })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="good">{ui("جيدة")}</SelectItem>
                      <SelectItem value="scratched">{ui("مخدوشة")}</SelectItem>
                      <SelectItem value="cracked">{ui("مكسورة")}</SelectItem>
                      <SelectItem value="unknown">{ui("غير معروف")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={uiCopy("حالة الهيكل")}>
                  <Select
                    value={intake.intakeBodyCondition}
                    onValueChange={value =>
                      setIntake({ ...intake, intakeBodyCondition: value })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="good">{ui("جيد")}</SelectItem>
                      <SelectItem value="scratched">{ui("مخدوش")}</SelectItem>
                      <SelectItem value="dented">{ui("منبعج")}</SelectItem>
                      <SelectItem value="damaged">{ui("متضرر")}</SelectItem>
                      <SelectItem value="unknown">{ui("غير معروف")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={uiCopy("لون الجهاز")}>
                  <Input
                    id="convert-color"
                    name="deviceColor"
                    className={inputClass}
                    value={intake.deviceColor}
                    onChange={e =>
                      setIntake({ ...intake, deviceColor: e.target.value })
                    }
                  />
                </Field>
                <Field label={uiCopy("IMEI اختياري")}>
                  <Input
                    id="convert-imei"
                    name="deviceImei"
                    dir="ltr"
                    className={inputClass}
                    value={intake.deviceImei}
                    onChange={e =>
                      setIntake({ ...intake, deviceImei: e.target.value })
                    }
                  />
                </Field>
              </div>
              <p className="text-sm text-[var(--milon-muted)]">
                {text(
                  "إقرارات الاستلام والخصوصية أدناه باللغة العربية.",
                  "The intake and privacy acknowledgements below are available in Arabic."
                )}
              </p>
              <div
                lang="ar"
                dir="rtl"
                className="grid gap-2 rounded-xl border p-4 sm:grid-cols-2"
              >
                {(
                  [
                    ["intakePowersOn", "الجهاز يعمل عند الاستلام"],
                    ["intakeLiquidDamage", "يوجد أثر سوائل"],
                    ["backupConfirmed", "تم تنبيه الزبون للنسخة الاحتياطية"],
                    ["simRemovedConfirmed", "أزيلت الشريحة"],
                    ["repairModeConfirmed", "فُعّل وضع الصيانة إن توفر"],
                    ["deviceLockRemovedConfirmed", "أزيل القفل عند الحاجة"],
                    ["privacyAcknowledged", "أقر الزبون بشروط الخصوصية"],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex min-h-11 items-center gap-2 text-sm"
                  >
                    <input
                      id={`convert-${key}`}
                      name={key}
                      type="checkbox"
                      className="h-4 w-4"
                      checked={intake[key]}
                      onChange={e =>
                        setIntake({ ...intake, [key]: e.target.checked })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
              <Field label={uiCopy("ملاحظات الاستلام")}>
                <Textarea
                  id="convert-notes"
                  name="intakeNotes"
                  value={intake.intakeNotes}
                  onChange={e =>
                    setIntake({ ...intake, intakeNotes: e.target.value })
                  }
                />
              </Field>
              <DialogFooter className="milon-v8-dialog-footer">
                <Button
                  disabled={
                    busy || !convertAppointmentId || !intake.privacyAcknowledged
                  }
                  onClick={() =>
                    convertAppointment.mutate({
                      appointmentId: convertAppointmentId,
                      deviceColor: intake.deviceColor || undefined,
                      deviceImei: intake.deviceImei || undefined,
                      intakeScreenCondition:
                        intake.intakeScreenCondition as any,
                      intakeBodyCondition: intake.intakeBodyCondition as any,
                      intakePowersOn: intake.intakePowersOn,
                      intakeLiquidDamage: intake.intakeLiquidDamage,
                      intakeAccessories: [],
                      intakeNotes: intake.intakeNotes || undefined,
                      privacyAcknowledged: true,
                      backupConfirmed: intake.backupConfirmed,
                      simRemovedConfirmed: intake.simRemovedConfirmed,
                      repairModeConfirmed: intake.repairModeConfirmed,
                      deviceLockRemovedConfirmed:
                        intake.deviceLockRemovedConfirmed,
                    })
                  }
                >
                  {convertAppointment.isPending && (
                    <Loader2 className="me-2 h-4 w-4 animate-spin" />
                  )}
                  {ui("إنشاء طلب الصيانة")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          {(overview.data?.appointments || []).length === 0 ? (
            <StateMessage
              type="empty"
              text={ui("لا توجد مواعيد خلال الستين يوماً القادمة")}
            />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {(overview.data?.appointments || []).map((item: any) => (
                <Card key={item.id} className="rounded-xl">
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="min-w-0 break-words font-black">
                          {item.customerName} · {item.deviceModel}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {new Date(item.scheduledStartAt).toLocaleString(
                            language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                          )}{" "}
                          · {item.durationMinutes} {ui("دقيقة")}
                        </p>
                        <p className="mt-2 text-sm">{item.issueSummary}</p>
                      </div>
                      <Badge variant="outline">
                        {ui(statusLabels[item.status] || item.status)}
                      </Badge>
                    </div>
                    {permissions.maintenanceReceive &&
                      ["scheduled", "confirmed"].includes(item.status) && (
                        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                          <Input
                            aria-label={ui("سبب إلغاء الموعد أو عدم الحضور")}
                            className="min-h-11 text-base"
                            placeholder={ui("السبب عند الإلغاء أو عدم الحضور")}
                            value={actionReason}
                            onChange={e => setActionReason(e.target.value)}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              transitionAppointment.mutate({
                                id: item.id,
                                action:
                                  item.status === "scheduled"
                                    ? "confirm"
                                    : "check_in",
                              })
                            }
                          >
                            {item.status === "scheduled" ? (
                              <>
                                <CheckCircle2 className="me-1 h-4 w-4" />
                                {ui("تأكيد")}
                              </>
                            ) : (
                              <>
                                <UserCheck className="me-1 h-4 w-4" />
                                {ui("تسجيل حضور")}
                              </>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-[var(--milon-danger)]"
                            disabled={busy || actionReason.trim().length < 3}
                            onClick={() =>
                              transitionAppointment.mutate({
                                id: item.id,
                                action: "cancel",
                                reason: actionReason,
                              })
                            }
                          >
                            <XCircle className="me-1 h-4 w-4" />
                            {ui("إلغاء")}
                          </Button>
                        </div>
                      )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="business" className="mt-5 space-y-5">
          {!isAdmin ? (
            <StateMessage
              type="empty"
              text={ui("إدارة حسابات الشركات واتفاقياتها مخصصة لمدير المتجر")}
            />
          ) : adminOverview.isLoading ? (
            <StateMessage
              type="loading"
              text={text(
                "جارٍ تحميل بيانات الإدارة…",
                "Loading administration data…"
              )}
            />
          ) : adminOverview.error ? (
            <StateMessage
              type="error"
              text={adminOverview.error.message}
              retry={() => adminOverview.refetch()}
            />
          ) : (
            <>
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h3 className="text-xl font-black">
                    {ui("حسابات الشركات واتفاقيات الخدمة")}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {ui(
                      "الاتفاقية الفعالة تُنسخ إلى طلب الصيانة لحفظ شروطه التاريخية."
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Dialog open={businessOpen} onOpenChange={setBusinessOpen}>
                    <DialogTrigger asChild>
                      <Button variant="outline">
                        <Plus className="me-2 h-4 w-4" />
                        {ui("شركة")}
                      </Button>
                    </DialogTrigger>
                    <DialogContent dir={isRtl ? "rtl" : "ltr"}>
                      <DialogHeader>
                        <DialogTitle>{ui("حساب شركة")}</DialogTitle>
                      </DialogHeader>
                      <div className="milon-v8-dialog-body grid gap-3 sm:grid-cols-2">
                        {(
                          [
                            ["accountCode", ui("رمز الحساب")],
                            ["legalName", ui("الاسم القانوني")],
                            ["displayName", ui("اسم العرض")],
                            ["contactName", ui("جهة الاتصال")],
                            ["contactPhone", ui("الهاتف")],
                            ["contactEmail", ui("البريد")],
                            ["taxNumber", ui("الرقم الضريبي")],
                            ["creditLimitDinar", ui("حد الائتمان د.ع")],
                          ] as const
                        ).map(([key, label]) => (
                          <Field key={key} label={label}>
                            <Input
                              id={`business-${key}`}
                              name={key}
                              className={inputClass}
                              type={
                                key === "creditLimitDinar"
                                  ? "number"
                                  : key === "contactEmail"
                                    ? "email"
                                    : "text"
                              }
                              value={business[key]}
                              onChange={e =>
                                setBusiness({
                                  ...business,
                                  [key]: e.target.value,
                                })
                              }
                            />
                          </Field>
                        ))}
                        <Field label={ui("دورة الفوترة")}>
                          <Select
                            value={business.billingCycle}
                            onValueChange={value =>
                              setBusiness({ ...business, billingCycle: value })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="per_repair">
                                {ui("لكل إصلاح")}
                              </SelectItem>
                              <SelectItem value="weekly">
                                {ui("أسبوعية")}
                              </SelectItem>
                              <SelectItem value="monthly">
                                {ui("شهرية")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label={ui("عنوان الفوترة")}>
                          <Input
                            id="business-billingAddress"
                            name="billingAddress"
                            className={inputClass}
                            value={business.billingAddress}
                            onChange={e =>
                              setBusiness({
                                ...business,
                                billingAddress: e.target.value,
                              })
                            }
                          />
                        </Field>
                      </div>
                      <DialogFooter className="milon-v8-dialog-footer">
                        <Button
                          disabled={busy}
                          onClick={() =>
                            createBusiness.mutate({
                              ...business,
                              billingCycle: business.billingCycle as any,
                              creditLimitDinar: Number(
                                business.creditLimitDinar
                              ),
                              contactEmail: business.contactEmail || undefined,
                              billingAddress:
                                business.billingAddress || undefined,
                              taxNumber: business.taxNumber || undefined,
                            })
                          }
                        >
                          {ui("حفظ حساب الشركة")}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                  <Dialog open={agreementOpen} onOpenChange={setAgreementOpen}>
                    <DialogTrigger asChild>
                      <Button
                        disabled={!activeBusinesses.length}
                        onClick={() =>
                          setSelectedBusiness(activeBusinesses[0]?.id || "")
                        }
                      >
                        <Plus className="me-2 h-4 w-4" />
                        {ui("اتفاقية")}
                      </Button>
                    </DialogTrigger>
                    <DialogContent
                      className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto"
                      dir={isRtl ? "rtl" : "ltr"}
                    >
                      <DialogHeader>
                        <DialogTitle>{ui("إصدار اتفاقية خدمة")}</DialogTitle>
                        <DialogDescription>
                          {ui(
                            "الاعتماد يحيل الإصدار الفعال السابق إلى سجل تاريخي."
                          )}
                        </DialogDescription>
                      </DialogHeader>
                      <div className="milon-v8-dialog-body grid gap-3 sm:grid-cols-2">
                        <Field label={ui("الشركة")}>
                          <Select
                            value={selectedBusiness}
                            onValueChange={setSelectedBusiness}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {activeBusinesses.map((x: any) => (
                                <SelectItem key={x.id} value={x.id}>
                                  {x.displayName}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label={ui("العنوان")}>
                          <Input
                            id="agreement-title"
                            name="agreementTitle"
                            className={inputClass}
                            value={agreement.title}
                            onChange={e =>
                              setAgreement({
                                ...agreement,
                                title: e.target.value,
                              })
                            }
                          />
                        </Field>
                        {(
                          [
                            ["effectiveFrom", ui("بداية النفاذ")],
                            ["effectiveUntil", ui("نهاية النفاذ")],
                          ] as const
                        ).map(([key, label]) => (
                          <Field key={key} label={label}>
                            <Input
                              id={`agreement-${key}`}
                              name={key}
                              type="date"
                              className={inputClass}
                              value={agreement[key]}
                              onChange={e =>
                                setAgreement({
                                  ...agreement,
                                  [key]: e.target.value,
                                })
                              }
                            />
                          </Field>
                        ))}
                        {(
                          [
                            ["responseHours", ui("الاستجابة/ساعة")],
                            ["diagnosisHours", ui("التشخيص/ساعة")],
                            ["repairHours", ui("الإصلاح/ساعة")],
                            ["pickupHours", ui("الاستلام/ساعة")],
                            ["laborDiscountPercent", ui("خصم العمل %")],
                            ["partsDiscountPercent", ui("خصم القطع %")],
                            ["billingTermsDays", ui("أجل السداد/يوم")],
                          ] as const
                        ).map(([key, label]) => (
                          <Field key={key} label={label}>
                            <Input
                              id={`agreement-${key}`}
                              name={key}
                              type="number"
                              className={inputClass}
                              value={agreement[key]}
                              onChange={e =>
                                setAgreement({
                                  ...agreement,
                                  [key]: e.target.value,
                                })
                              }
                            />
                          </Field>
                        ))}
                        <Field label={ui("الأولوية الافتراضية")}>
                          <Select
                            value={agreement.defaultPriority}
                            onValueChange={value =>
                              setAgreement({
                                ...agreement,
                                defaultPriority: value,
                              })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="normal">
                                {ui("اعتيادي")}
                              </SelectItem>
                              <SelectItem value="high">{ui("عالٍ")}</SelectItem>
                              <SelectItem value="urgent">
                                {ui("عاجل")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        <div className="sm:col-span-2">
                          <p className="text-sm text-[var(--milon-muted)]">
                            {text(
                              "نص شروط الاتفاقية يبقى باللغة العربية.",
                              "Agreement terms remain in Arabic."
                            )}
                          </p>
                          <Field label={ui("شروط الاتفاقية")}>
                            <Textarea
                              id="agreement-terms"
                              name="terms"
                              lang="ar"
                              dir="rtl"
                              value={agreement.terms}
                              onChange={e =>
                                setAgreement({
                                  ...agreement,
                                  terms: e.target.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                      </div>
                      <DialogFooter className="milon-v8-dialog-footer">
                        <Button
                          disabled={
                            busy || !selectedBusiness || !agreement.title
                          }
                          onClick={() =>
                            createAgreement.mutate({
                              businessAccountId: selectedBusiness,
                              title: agreement.title,
                              effectiveFrom: agreement.effectiveFrom,
                              effectiveUntil:
                                agreement.effectiveUntil || undefined,
                              responseHours: Number(agreement.responseHours),
                              diagnosisHours: Number(agreement.diagnosisHours),
                              repairHours: Number(agreement.repairHours),
                              pickupHours: Number(agreement.pickupHours),
                              defaultPriority: agreement.defaultPriority as any,
                              laborDiscountBps: Math.round(
                                Number(agreement.laborDiscountPercent) * 100
                              ),
                              partsDiscountBps: Math.round(
                                Number(agreement.partsDiscountPercent) * 100
                              ),
                              billingTermsDays: Number(
                                agreement.billingTermsDays
                              ),
                              terms: agreement.terms || undefined,
                            })
                          }
                        >
                          {ui("حفظ المسودة")}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              </div>
              <div className="grid gap-4 xl:grid-cols-2">
                <Card className="rounded-xl">
                  <CardHeader>
                    <CardTitle className="text-base">
                      {ui("الحسابات")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {(adminOverview.data?.businesses || []).length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {ui("لا توجد حسابات شركات.")}
                      </p>
                    ) : (
                      (adminOverview.data?.businesses || []).map((x: any) => (
                        <div key={x.id} className="rounded-xl border p-3">
                          <div className="flex flex-wrap justify-between gap-2">
                            <strong>{x.displayName}</strong>
                            <Badge variant="outline">{x.accountCode}</Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {x.contactName} · {x.contactPhone} {ui("· حد")}
                            {Number(x.creditLimitDinar).toLocaleString(
                              language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                            )}{" "}
                            {ui("د.ع")}
                          </p>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
                <Card className="rounded-xl">
                  <CardHeader>
                    <CardTitle className="text-base">
                      {ui("إصدارات الاتفاقيات")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {(adminOverview.data?.agreements || []).length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {ui("لا توجد اتفاقيات.")}
                      </p>
                    ) : (
                      (adminOverview.data?.agreements || []).map((x: any) => (
                        <div key={x.id} className="rounded-xl border p-3">
                          <div className="flex flex-wrap justify-between gap-2">
                            <strong>
                              {x.title} · v{x.version}
                            </strong>
                            <Badge>
                              {ui(statusLabels[x.status] || x.status)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {ui("تشخيص")}
                            {x.diagnosisHours}
                            {ui("س · إصلاح")}
                            {x.repairHours}
                            {ui("س · سداد")}
                            {x.billingTermsDays} {ui("يوم")}
                          </p>
                          {x.status === "draft" && (
                            <Button
                              className="mt-3"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                activateAgreement.mutate({ id: x.id })
                              }
                            >
                              <ShieldCheck className="me-1 h-4 w-4" />
                              {ui("اعتماد الإصدار")}
                            </Button>
                          )}
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="templates" className="mt-5 space-y-4">
          {!isAdmin ? (
            <StateMessage
              type="empty"
              text={ui("إدارة قوالب الإجراءات مخصصة لمدير المتجر")}
            />
          ) : adminOverview.isLoading ? (
            <StateMessage
              type="loading"
              text={text(
                "جارٍ تحميل بيانات الإدارة…",
                "Loading administration data…"
              )}
            />
          ) : adminOverview.error ? (
            <StateMessage
              type="error"
              text={adminOverview.error.message}
              retry={() => adminOverview.refetch()}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xl font-black">
                    {ui("قوالب الإجراءات ذات الإصدارات")}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {ui(
                      "القالب النشط يُثبت كلقطة على التذكرة ولا يتغير تاريخياً."
                    )}
                  </p>
                </div>
                <Dialog open={workflowOpen} onOpenChange={setWorkflowOpen}>
                  <DialogTrigger asChild>
                    <Button>
                      <Plus className="me-2 h-4 w-4" />
                      {ui("إصدار قالب")}
                    </Button>
                  </DialogTrigger>
                  <DialogContent
                    className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto"
                    dir={isRtl ? "rtl" : "ltr"}
                  >
                    <DialogHeader>
                      <DialogTitle>{ui("قالب جهاز أو عطل")}</DialogTitle>
                    </DialogHeader>
                    <div className="milon-v8-dialog-body grid gap-3 sm:grid-cols-2">
                      <Field label={ui("اسم القالب")}>
                        <Input
                          id="workflow-name"
                          name="workflowName"
                          className={inputClass}
                          value={workflow.name}
                          onChange={e =>
                            setWorkflow({ ...workflow, name: e.target.value })
                          }
                        />
                      </Field>
                      <Field label={ui("سلسلة إصدار سابقة")}>
                        <Select
                          value={workflow.seriesId || "new"}
                          onValueChange={value =>
                            setWorkflow({
                              ...workflow,
                              seriesId: value === "new" ? "" : value,
                            })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="new">
                              {ui("قالب جديد")}
                            </SelectItem>
                            {Array.from(
                              new Map(
                                (adminOverview.data?.templates || []).map(
                                  (x: any) => [x.seriesId, x]
                                )
                              ).values()
                            ).map((x: any) => (
                              <SelectItem key={x.seriesId} value={x.seriesId}>
                                {x.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label={ui("فئة الجهاز")}>
                        <Input
                          id="workflow-device"
                          name="deviceCategory"
                          className={inputClass}
                          value={workflow.deviceCategory}
                          onChange={e =>
                            setWorkflow({
                              ...workflow,
                              deviceCategory: e.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field label={ui("فئة العطل")}>
                        <Input
                          id="workflow-fault"
                          name="faultCategory"
                          className={inputClass}
                          value={workflow.faultCategory}
                          onChange={e =>
                            setWorkflow({
                              ...workflow,
                              faultCategory: e.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field label={ui("زمن العمل المتوقع بالدقائق")}>
                        <Input
                          id="workflow-labor-minutes"
                          name="expectedLaborMinutes"
                          type="number"
                          min={15}
                          max={10080}
                          className={inputClass}
                          value={workflow.expectedLaborMinutes}
                          onChange={e =>
                            setWorkflow({
                              ...workflow,
                              expectedLaborMinutes: e.target.value,
                            })
                          }
                        />
                      </Field>
                      {(
                        [
                          ["intakeChecklist", ui("فحص الاستلام")],
                          ["diagnosisChecklist", ui("فحص التشخيص")],
                          ["repairChecklist", ui("خطوات الإصلاح")],
                          ["qaChecklist", ui("فحص QA")],
                        ] as const
                      ).map(([key, label]) => (
                        <div key={key} className="sm:col-span-2">
                          <Field
                            label={`${ui(label)} · ${text("بند بكل سطر", "one item per line")}`}
                          >
                            <Textarea
                              id={`workflow-${key}`}
                              name={key}
                              value={workflow[key]}
                              onChange={e =>
                                setWorkflow({
                                  ...workflow,
                                  [key]: e.target.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                      ))}
                    </div>
                    <DialogFooter className="milon-v8-dialog-footer">
                      <Button
                        disabled={busy || !workflow.name}
                        onClick={() =>
                          createWorkflow.mutate({
                            seriesId: workflow.seriesId || undefined,
                            name: workflow.name,
                            deviceCategory: workflow.deviceCategory,
                            faultCategory: workflow.faultCategory,
                            intakeChecklist:
                              workflow.intakeChecklist.split("\n"),
                            diagnosisChecklist:
                              workflow.diagnosisChecklist.split("\n"),
                            repairChecklist:
                              workflow.repairChecklist.split("\n"),
                            qaChecklist: workflow.qaChecklist.split("\n"),
                            expectedLaborMinutes: Number(
                              workflow.expectedLaborMinutes
                            ),
                          })
                        }
                      >
                        {ui("حفظ المسودة")}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {(adminOverview.data?.templates || []).length === 0 ? (
                  <StateMessage
                    type="empty"
                    text={ui("لا توجد قوالب إجراءات بعد")}
                  />
                ) : (
                  (adminOverview.data?.templates || []).map((x: any) => (
                    <Card key={x.id} className="rounded-xl">
                      <CardContent className="p-4">
                        <div className="flex flex-wrap justify-between gap-2">
                          <div>
                            <strong>
                              {x.name} · v{x.version}
                            </strong>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {x.deviceCategory} · {x.faultCategory} ·{" "}
                              {x.expectedLaborMinutes} {ui("دقيقة عمل")}
                            </p>
                          </div>
                          <Badge>
                            {ui(statusLabels[x.status] || x.status)}
                          </Badge>
                        </div>
                        {x.status === "draft" && (
                          <Button
                            className="mt-3"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              activateWorkflow.mutate({ id: x.id })
                            }
                          >
                            {ui("تفعيل الإصدار")}
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="transfers" className="mt-5 space-y-4">
          {!isAdmin ? (
            <StateMessage
              type="empty"
              text={ui("حزم عهدة نقل الفروع مخصصة لمدير المتجر")}
            />
          ) : adminOverview.isLoading ? (
            <StateMessage
              type="loading"
              text={text(
                "جارٍ تحميل بيانات الإدارة…",
                "Loading administration data…"
              )}
            />
          ) : adminOverview.error ? (
            <StateMessage
              type="error"
              text={adminOverview.error.message}
              retry={() => adminOverview.refetch()}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xl font-black">
                    {ui("جاهزية نقل الفرع")}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {ui(
                      "تنشئ حزمة عهدة من مصدر المتجر فقط؛ لا تكتب أي بيانات في الفرع الآخر."
                    )}
                  </p>
                </div>
                <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
                  <DialogTrigger asChild>
                    <Button
                      aria-describedby="maintenance-transfer-availability"
                      disabled={!branches.data?.length || !openRepairs.length}
                    >
                      <PackageCheck className="me-2 h-4 w-4" />
                      {ui("فحص الجاهزية")}
                    </Button>
                  </DialogTrigger>
                  <DialogContent dir={isRtl ? "rtl" : "ltr"}>
                    <DialogHeader>
                      <DialogTitle>{ui("حزمة عهدة فرع")}</DialogTitle>
                      <DialogDescription>
                        {ui(
                          "يجب اكتمال الخصوصية والاستلام والتشخيص والعرض أو الضمان وعدم وجود قطعة خاصة معلقة."
                        )}
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                      <Field label={ui("طلب الصيانة")}>
                        <Select
                          value={selectedRepair}
                          onValueChange={setSelectedRepair}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder={ui("اختر الطلب")} />
                          </SelectTrigger>
                          <SelectContent>
                            {openRepairs.map((x: any) => (
                              <SelectItem key={x.id} value={x.id}>
                                {x.customerName} · {x.deviceModel}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label={ui("الفرع الوجهة")}>
                        <Select
                          value={selectedDestination}
                          onValueChange={setSelectedDestination}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder={ui("اختر الفرع")} />
                          </SelectTrigger>
                          <SelectContent>
                            {(branches.data || []).map((x: any) => (
                              <SelectItem key={x.id} value={x.id}>
                                {x.name}
                                {x.city ? ` · ${x.city}` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      {transferPreview.isFetching && (
                        <p className="text-sm text-muted-foreground">
                          {ui("جارٍ فحص الجاهزية…")}
                        </p>
                      )}
                      {transferPreview.error && (
                        <StateMessage
                          type="error"
                          text={text(
                            "تعذر فحص جاهزية النقل. أعد المحاولة قبل الاعتماد على النتيجة.",
                            "Could not check transfer readiness. Retry before relying on the result."
                          )}
                          retry={() => transferPreview.refetch()}
                        />
                      )}
                      {!transferPreview.error && transferPreview.data && (
                        <div
                          className={`rounded-xl border p-4 ${transferPreview.data.ready ? "milon-v8-status--success" : "milon-v8-status--warning"}`}
                        >
                          <p className="min-w-0 break-words font-black">
                            {transferPreview.data.ready
                              ? ui("الحزمة جاهزة")
                              : ui("توجد موانع")}
                          </p>
                          {!transferPreview.data.ready && (
                            <ul className="mt-2 list-inside list-disc text-sm">
                              {transferPreview.data.blockers.map(
                                (x: string) => (
                                  <li key={x}>{x}</li>
                                )
                              )}
                            </ul>
                          )}
                          <p className="mt-2 text-xs">
                            {ui("صور:")}
                            {transferPreview.data.evidence.photoCount}{" "}
                            {ui("· حجوزات:")}
                            {
                              transferPreview.data.evidence.reservedPartCount
                            }{" "}
                            {ui("· صافي وديعة:")}
                            <bdi className="milon-v8-number">
                              {transferPreview.data.evidence.netDepositAmount.toLocaleString(
                                language === "ar" ? "ar-IQ-u-nu-latn" : "en-GB"
                              )}{" "}
                              {ui("د.ع")}
                            </bdi>
                          </p>
                        </div>
                      )}
                    </div>
                    <p
                      id="maintenance-transfer-readiness"
                      className="text-sm text-[var(--milon-muted)]"
                      role="status"
                    >
                      {busy
                        ? text(
                            "جارٍ تنفيذ العملية الحالية…",
                            "The current operation is pending…"
                          )
                        : !selectedRepair || !selectedDestination
                          ? text(
                              "اختر طلب الصيانة والفرع لعرض فحص الجاهزية.",
                              "Choose a repair and destination branch to check readiness."
                            )
                          : transferPreview.isFetching
                            ? text(
                                "انتظر اكتمال فحص الجاهزية.",
                                "Wait for the readiness check to finish."
                              )
                            : !transferPreview.data?.ready
                              ? text(
                                  "لا يمكن إنشاء الحزمة قبل نتيجة جاهزية ناجحة من الخادم.",
                                  "A successful server readiness result is required before creating the package."
                                )
                              : null}
                    </p>
                    <DialogFooter className="milon-v8-dialog-footer">
                      <Button
                        aria-describedby="maintenance-transfer-readiness"
                        disabled={busy || !transferPreview.data?.ready}
                        onClick={() =>
                          createTransfer.mutate({
                            maintenanceId: selectedRepair,
                            destinationStoreId: selectedDestination,
                          })
                        }
                      >
                        {ui("إنشاء حزمة العهدة")}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
              <div
                id="maintenance-transfer-availability"
                className="text-sm text-[var(--milon-muted)]"
              >
                {branches.isLoading || repairs.isLoading ? (
                  <p role="status">
                    {text(
                      "جارٍ تحميل الفروع وطلبات الصيانة المتاحة…",
                      "Loading available branches and repairs…"
                    )}
                  </p>
                ) : branches.error ? (
                  <StateMessage
                    type="error"
                    text={text(
                      "تعذر تحميل الفروع المتاحة.",
                      "Could not load available branches."
                    )}
                    retry={() => branches.refetch()}
                  />
                ) : repairs.error ? (
                  <StateMessage
                    type="error"
                    text={text(
                      "تعذر تحميل طلبات الصيانة المتاحة.",
                      "Could not load available repairs."
                    )}
                    retry={() => repairs.refetch()}
                  />
                ) : !branches.data?.length ? (
                  <p>
                    {text(
                      "لا توجد فروع متاحة للنقل.",
                      "No branches are available for transfer."
                    )}
                  </p>
                ) : !openRepairs.length ? (
                  <p>
                    {text(
                      "لا توجد طلبات صيانة مفتوحة متاحة لفحص النقل.",
                      "No open repairs are available for a transfer check."
                    )}
                  </p>
                ) : null}
              </div>
              <div className="space-y-3">
                {(adminOverview.data?.transfers || []).length === 0 ? (
                  <StateMessage
                    type="empty"
                    text={ui("لا توجد حزم نقل مسجلة")}
                  />
                ) : (
                  (adminOverview.data?.transfers || []).map((x: any) => (
                    <Card key={x.id} className="rounded-xl">
                      <CardContent className="p-4">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          <div>
                            <div className="flex items-center gap-2">
                              <strong>{x.destinationStoreNameSnapshot}</strong>
                              <Badge variant="outline">
                                {ui(statusLabels[x.status] || x.status)}
                              </Badge>
                            </div>
                            <p className="mt-1 break-all font-mono text-[0.75rem] text-muted-foreground">
                              {x.manifestHash}
                            </p>
                          </div>
                          {["ready", "dispatched"].includes(x.status) && (
                            <div className="flex flex-col gap-2 sm:flex-row">
                              <Input
                                aria-label={ui("مرجع العهدة")}
                                className="min-h-11 min-w-0 text-base sm:min-w-48"
                                placeholder={
                                  x.status === "ready"
                                    ? ui("مرجع التسليم للناقل")
                                    : ui("مرجع استلام الوجهة")
                                }
                                value={transferReference}
                                onChange={e =>
                                  setTransferReference(e.target.value)
                                }
                              />
                              <Button
                                size="sm"
                                disabled={
                                  busy || transferReference.trim().length < 3
                                }
                                onClick={() =>
                                  transitionTransfer.mutate({
                                    id: x.id,
                                    action:
                                      x.status === "ready"
                                        ? "dispatch"
                                        : "acknowledge",
                                    reference: transferReference,
                                  })
                                }
                              >
                                {x.status === "ready"
                                  ? ui("تثبيت الإرسال")
                                  : ui("تثبيت الاستلام")}
                              </Button>
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
