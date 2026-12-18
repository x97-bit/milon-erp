import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Super Admin - Audit Log. Shared server category/period facets and state-gated actions.
 * Baghdad dates, inclusive end day, query input and unknown event codes stay unchanged.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { DirectionProvider } from "@radix-ui/react-direction";
import { formatAdminDate, formatAdminDateTime } from "@/lib/adminDateFormat";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  Ban,
  Bot,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  KeyRound,
  LogOut,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserRound,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  parseUserAgent,

  type DeviceInfo,
  type RescanVerdict,
  type Severity,
} from "@shared/securityEventInsight";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";

type AuditCategory = "all" | "security" | "threats" | "attacks" | "user_rejected" | "false_positives" | "signin_failures" | "security_admin";
type Text = (arabic: string, english: string) => string;
type Tone = "security" | "auth" | "admin" | "data" | "neutral";
const EVENT_LABELS: Record<
  string,
  { label: string; english: string; tone: Tone }
> = {
  login_success: { label: "تسجيل دخول", english: "Sign-in", tone: "auth" },
  login: { label: "تسجيل دخول", english: "Sign-in", tone: "auth" },
  agent_login_success: {
    label: "دخول وكيل",
    english: "Agent sign-in",
    tone: "auth",
  },
  login_failed: {
    label: "محاولة دخول فاشلة",
    english: "Failed sign-in attempt",
    tone: "security",
  },
  login_rate_limited: {
    label: "تجاوز حد محاولات الدخول",
    english: "Sign-in rate limit exceeded",
    tone: "security",
  },
  logout: { label: "تسجيل خروج", english: "Sign-out", tone: "neutral" },
  password_change: {
    label: "تغيير كلمة المرور",
    english: "Password changed",
    tone: "admin",
  },
  password_reset: {
    label: "إعادة تعيين كلمة المرور",
    english: "Password reset",
    tone: "admin",
  },
  password_migrated: {
    label: "ترقية تشفير كلمة المرور",
    english: "Password encryption upgraded",
    tone: "neutral",
  },
  super_admin_credential_reset: {
    label: "إعادة تعيين بيانات السوبر أدمن",
    english: "Super admin credentials reset",
    tone: "admin",
  },
  trial_registered: {
    label: "تسجيل تجربة مجانية",
    english: "Free trial registered",
    tone: "auth",
  },
  user_registered: {
    label: "تسجيل مستخدم",
    english: "User registered",
    tone: "auth",
  },
  possible_exfiltration: {
    label: "اشتباه سحب بيانات",
    english: "Suspected data exfiltration",
    tone: "security",
  },
  security_blocked: {
    label: "طلب محظور أمنياً",
    english: "Request blocked for security",
    tone: "security",
  },
  scanner_blocked: {
    label: "حظر أداة فحص",
    english: "Scanner blocked",
    tone: "security",
  },
  ddos_blocked: {
    label: "حظر إغراق طلبات",
    english: "Request flood blocked",
    tone: "security",
  },
  ip_auto_blocked: {
    label: "حظر عنوان تلقائياً",
    english: "IP automatically blocked",
    tone: "security",
  },
  ip_manual_blocked: {
    label: "حظر عنوان يدوياً",
    english: "IP manually blocked",
    tone: "security",
  },
  ip_unblocked: {
    label: "رفع حظر عنوان",
    english: "IP unblocked",
    tone: "admin",
  },
  sessions_revoked: {
    label: "إنهاء جلسات مستخدم",
    english: "User sessions revoked",
    tone: "admin",
  },
  file_upload: { label: "رفع ملف", english: "File uploaded", tone: "data" },
  export: { label: "تصدير بيانات", english: "Data exported", tone: "data" },
  import: { label: "استيراد بيانات", english: "Data imported", tone: "data" },
  "sales.create": {
    label: "إنشاء فاتورة بيع",
    english: "Sale invoice created",
    tone: "data",
  },
  "sales.delete": {
    label: "إلغاء فاتورة بيع",
    english: "Sale invoice cancelled",
    tone: "data",
  },
  "sales.bulk_delete": {
    label: "إلغاء فواتير متعددة",
    english: "Multiple invoices cancelled",
    tone: "data",
  },
  "inventory.create": {
    label: "إضافة صنف للمخزون",
    english: "Inventory item added",
    tone: "data",
  },
  "inventory.update": {
    label: "تعديل صنف في المخزون",
    english: "Inventory item updated",
    tone: "data",
  },
  "inventory.delete": {
    label: "حذف صنف من المخزون",
    english: "Inventory item deleted",
    tone: "data",
  },
  inventory_status_reconciled: {
    label: "تصحيح حالة المخزون",
    english: "Inventory status corrected",
    tone: "admin",
  },
  "supplierPurchases.create": {
    label: "إضافة مشتريات",
    english: "Purchase added",
    tone: "data",
  },
  "supplierPurchases.update": {
    label: "تعديل مشتريات",
    english: "Purchase updated",
    tone: "data",
  },
  "supplierPurchases.delete": {
    label: "حذف مشتريات",
    english: "Purchase deleted",
    tone: "data",
  },
  store_created: {
    label: "إنشاء متجر",
    english: "Store created",
    tone: "admin",
  },
  store_updated: {
    label: "تعديل متجر",
    english: "Store updated",
    tone: "admin",
  },
  store_enabled: {
    label: "تفعيل متجر",
    english: "Store enabled",
    tone: "admin",
  },
  store_disabled: {
    label: "تعطيل متجر",
    english: "Store disabled",
    tone: "admin",
  },
  store_permanently_deleted: {
    label: "حذف متجر نهائياً",
    english: "Store permanently deleted",
    tone: "admin",
  },
  stores_bulk_permanently_deleted: {
    label: "حذف متاجر نهائياً",
    english: "Stores permanently deleted",
    tone: "admin",
  },
  user_created: {
    label: "إنشاء مستخدم",
    english: "User created",
    tone: "admin",
  },
  user_updated: {
    label: "تعديل مستخدم",
    english: "User updated",
    tone: "admin",
  },
  user_role_changed: {
    label: "تغيير دور مستخدم",
    english: "User role changed",
    tone: "admin",
  },
  user_activated: {
    label: "تفعيل مستخدم",
    english: "User activated",
    tone: "admin",
  },
  user_deactivated: {
    label: "تعطيل مستخدم",
    english: "User deactivated",
    tone: "admin",
  },
  user_deleted: { label: "حذف مستخدم", english: "User deleted", tone: "admin" },
  user_permanently_deleted: {
    label: "حذف مستخدم نهائياً",
    english: "User permanently deleted",
    tone: "admin",
  },
  permission_change: {
    label: "تغيير صلاحيات",
    english: "Permissions changed",
    tone: "admin",
  },
  settings_change: {
    label: "تغيير إعدادات",
    english: "Settings changed",
    tone: "admin",
  },
  subscription_created: {
    label: "إنشاء اشتراك",
    english: "Subscription created",
    tone: "admin",
  },
  subscription_updated: {
    label: "تعديل اشتراك",
    english: "Subscription updated",
    tone: "admin",
  },
  subscription_frozen: {
    label: "تجميد اشتراك",
    english: "Subscription frozen",
    tone: "admin",
  },
  subscription_unfrozen: {
    label: "إلغاء تجميد اشتراك",
    english: "Subscription unfrozen",
    tone: "admin",
  },
  subscription_deleted: {
    label: "حذف اشتراك",
    english: "Subscription deleted",
    tone: "admin",
  },
  subscription_end_date_set: {
    label: "تعديل تاريخ انتهاء اشتراك",
    english: "Subscription end date changed",
    tone: "admin",
  },
  subscription_plan_proposed: {
    label: "اقتراح خطة اشتراك",
    english: "Subscription plan proposed",
    tone: "admin",
  },
  subscription_plan_approved: {
    label: "اعتماد خطة اشتراك",
    english: "Subscription plan approved",
    tone: "admin",
  },
  subscription_plan_retired: {
    label: "إيقاف خطة اشتراك",
    english: "Subscription plan retired",
    tone: "admin",
  },
  maintenance_appointment_created: {
    label: "حجز موعد صيانة",
    english: "Maintenance appointment booked",
    tone: "data",
  },
  data_access: {
    label: "وصول للبيانات",
    english: "Data accessed",
    tone: "neutral",
  },
  data_modify: {
    label: "تعديل بيانات",
    english: "Data modified",
    tone: "data",
  },
};
const RESOURCE_LABELS: Record<string, [string, string]> = {
  auth: ["الدخول", "Authentication"],
  image: ["الصور", "Images"],
  inventory: ["المخزون", "Inventory"],
  sales: ["المبيعات", "Sales"],
  supplierPurchases: ["المشتريات", "Purchases"],
  users: ["المستخدمون", "Users"],
  stores: ["المتاجر", "Stores"],
  subscriptions: ["الاشتراكات", "Subscriptions"],
};
const DETAIL_KEY_LABELS: Record<string, [string, string]> = {
  message: ["الرسالة", "Message"],
  ip: ["العنوان", "IP address"],
  endpoint: ["المسار", "Endpoint"],
  url: ["الرابط", "URL"],
  threat: ["نوع التهديد", "Threat type"],
  reason: ["السبب", "Reason"],
  count: ["العدد", "Count"],
  changedBy: ["بواسطة", "Changed by"],
  createdBy: ["بواسطة", "Created by"],
  deletedBy: ["بواسطة", "Deleted by"],
  resetBy: ["بواسطة", "Reset by"],
  changes: ["الحقول المعدلة", "Changed fields"],
  plan: ["الخطة", "Plan"],
  trialDays: ["أيام التجربة", "Trial days"],
  filename: ["اسم الملف", "Filename"],
  action: ["العملية", "Action"],
  totalItems: ["عدد الأصناف", "Item count"],
  responseSize: ["حجم الاستجابة", "Response size"],
  hardDelete: ["حذف نهائي", "Permanent deletion"],
  location: ["موضع المحتوى", "Location in request"],
  signedIn: ["مسجّل دخول", "Signed in"],
  hours: ["المدة (ساعات)", "Duration (hours)"],
  source: ["المصدر", "Source"],
  target: ["الحساب المستهدف", "Target account"],
  removed: ["تم الرفع", "Removed"],
  method: ["الطريقة", "Method"],
  role: ["الدور", "Role"],
};
const SEVERITY_INFO: Record<
  Severity,
  { label: [string, string]; className: string } | null
> = {
  attack: {
    label: ["هجوم / فحص خارجي", "Attack / external probe"],
    className: "milon-v8-status--danger",
  },
  user_rejected: {
    label: ["طلب مرفوض لمستخدم مسجّل", "Signed-in user request rejected"],
    className: "milon-v8-status--warning",
  },
  false_positive: {
    label: ["إنذار كاذب (قاعدة قديمة)", "False alarm (old rule)"],
    className: "milon-v8-status--success",
  },
  signin_failure: {
    label: ["فشل دخول", "Sign-in failure"],
    className: "milon-v8-status--warning",
  },
  admin: {
    label: ["إجراء إداري", "Admin action"],
    className: "milon-v8-status--neutral",
  },
  normal: null,
};
const CATEGORY_OPTIONS: Array<{ value: AuditCategory; label: [string, string] }> = [
  { value: "all", label: ["كل الأحداث", "All events"] },
  { value: "security", label: ["كل الأحداث الأمنية", "All security events"] },
  { value: "threats", label: ["طلبات محظورة وهجمات", "Blocked requests and attacks"] },
  { value: "attacks", label: ["هجمات وفحص خارجي", "Attacks and external probes"] },
  { value: "user_rejected", label: ["رفض طلبات مستخدمين مسجّلين", "Rejected signed-in requests"] },
  { value: "false_positives", label: ["إنذارات كاذبة سابقة", "Earlier false alarms"] },
  { value: "signin_failures", label: ["محاولات دخول فاشلة", "Failed sign-ins"] },
  { value: "security_admin", label: ["إجراءات الحظر والجلسات", "Block and session actions"] },
];
const IP_PATTERN = /^[0-9A-Fa-f:.]{2,45}$/;
/** Delay before a typed IP / username is sent, so typing never refetches per key. */
const TYPING_DELAY_MS = 450;
// Categories are not a success/failure verdict. Only explicitly security-related
// events use the danger treatment; all remaining categories are neutral.
const TONE_CLASSES: Record<Tone, string> = {
  security: "milon-v8-status--danger",
  auth: "milon-v8-status--neutral",
  admin: "milon-v8-status--neutral",
  data: "milon-v8-status--neutral",
  neutral: "milon-v8-status--neutral",
};
const PAGE_SIZE = 50;
function focusAuditElement(element: HTMLElement | null) {
  if (!element?.isConnected) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
}

function formatIp(ip: string | null | undefined): string {
  if (!ip) return "—";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}
function eventInfo(action: string, text: Text) {
  const info = EVENT_LABELS[action];
  return info
    ? { label: text(info.label, info.english), tone: info.tone }
    : { label: action, tone: "neutral" as Tone };
}
function resourceLabel(resource: string | null, text: Text) {
  return resource
    ? RESOURCE_LABELS[resource]
      ? text(...RESOURCE_LABELS[resource])
      : resource
    : "—";
}
function parseDetails(
  raw: string | null | undefined,
  text: Text
): Array<[string, string]> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.entries(parsed).map(([key, value]) => [
        DETAIL_KEY_LABELS[key] ? text(...DETAIL_KEY_LABELS[key]) : key,
        Array.isArray(value)
          ? value.join("، ")
          : typeof value === "object" && value !== null
            ? JSON.stringify(value)
            : String(value),
      ]);
    }
    return [[text("التفاصيل", "Details"), String(parsed)]];
  } catch {
    return [[text("التفاصيل", "Details"), raw]];
  }
}
type AuditRow = {
  id: string;
  action: string;
  storeId: string | null;
  userId: string | null;
  resource: string | null;
  resourceId: string | null;
  details: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date | string;
  userName: string | null;
  userRole: string | null;
  storeName: string | null;
  // Added by the server since SEC-F2; optional so older payloads still render.
  signedIn?: boolean;
  identityState?: "authenticated" | "unknown";
  severity?: Severity;
  rescan?: RescanVerdict | null;
  device?: DeviceInfo;
};
type Scope = {
  action: string;
  startDate: string;
  endDate: string;
  page: number;
  ip: string;
  user: string;
  userId: string;
  category: AuditCategory;
};
type DisplayedResult = { rows: AuditRow[]; total: number; scope: Scope; summary?: SecuritySummary | null };
type SecuritySummary = {
  startDate: string;
  endDate: string | null;
  defaultedStart: boolean;
  attacks: number;
  userRejected: number;
  falsePositives: number;
  signinFailures: number;
  signinSuccesses: number;
  adminActions: number;
  rescanPartial: boolean;
};
function deviceOf(row: AuditRow): DeviceInfo {
  return row.device ?? parseUserAgent(row.userAgent);
}
function SeverityBadge({ row, text }: { row: AuditRow; text: Text }) {
  const info = row.severity ? SEVERITY_INFO[row.severity] : null;
  if (!info) return null;
  return (
    <span
      data-severity={row.severity}
      className={`counter-status mt-1.5 max-w-full whitespace-normal text-xs [overflow-wrap:anywhere] ring-1 ring-inset ${info.className}`}
    >
      {text(...info.label)}
    </span>
  );
}
function DeviceLine({ row, text }: { row: AuditRow; text: Text }) {
  const device = deviceOf(row);
  if (device.label === "—") return null;
  const Icon =
    device.kind === "bot"
      ? Bot
      : device.kind === "mobile" || device.kind === "tablet"
        ? Smartphone
        : Monitor;
  return (
    <span className="milon-v8-muted mt-1 flex min-w-0 items-center gap-1.5 text-sm">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">{text("الجهاز:", "Device:")}</span>
      <bdi dir="ltr" className="min-w-0 [overflow-wrap:anywhere]">
        {device.label}
      </bdi>
    </span>
  );
}
function EventBadge({ action, text }: { action: string; text: Text }) {
  const info = eventInfo(action, text);
  return (
    <span
      className={`counter-status max-w-full whitespace-normal [overflow-wrap:anywhere] ring-1 ring-inset ${TONE_CLASSES[info.tone]}`}
    >
      <bdi dir="auto">{info.label}</bdi>
    </span>
  );
}
function Actor({ row, text }: { row: AuditRow; text: Text }) {
  if (!row.userId)
    return (
      <span className="milon-v8-muted">
        {text("زائر / هوية غير معروفة", "Visitor / unknown identity")}
      </span>
    );
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      <span className="flex min-w-0 items-center gap-1.5">
        <UserRound className="h-3.5 w-3.5 shrink-0 text-[var(--milon-muted)]" aria-hidden="true" />
        <bdi dir="auto" className="block font-medium text-[var(--milon-ink)]">
          {row.userName || text("هوية محفوظة — الاسم غير متاح", "Recorded identity — name unavailable")}
        </bdi>
      </span>
      {row.storeName && (
        <bdi dir="auto" className="milon-v8-muted block text-sm">
          {row.storeName}
        </bdi>
      )}
    </span>
  );
}
function detailsSummary(row: AuditRow, text: Text) {
  const parts = parseDetails(row.details, text);
  return parts.length ? parts.map(([k, v]) => `${k}: ${v}`).join(" · ") : "—";
}

type PendingAction =
  | { kind: "block"; ip: string; hours: 1 | 24 | 168 }
  | { kind: "unblock"; ip: string }
  | { kind: "revoke"; userId: string; name: string };

/**
 * Follow-up actions for one event. Every action asks for an explicit second
 * click, is enforced and audited on the server (super admin only), and never
 * offers to block the admin's own address or revoke root.
 */
export function SecurityActions({
  row,
  text,
  onFocusIp,
  onFocusUser,
}: {
  row: AuditRow;
  text: Text;
  onFocusIp: (ip: string) => void;
  onFocusUser: (row: AuditRow) => void;
}) {
  const uiCopy = useDisplayCopy();
  const ip = row.ipAddress ? formatIp(row.ipAddress) : "";
  const [pending, setPending] = useState<PendingAction | null>(null);
  const actionOpener = useRef<HTMLButtonElement | null>(null);
  const confirmationCancel = useRef<HTMLButtonElement>(null);
  const utils = trpc.useUtils();
  const eligibility = trpc.superAdmin.auditActionState.useQuery({ ip: ip || undefined, userId: row.userId || undefined }, {
    enabled: Boolean(ip || row.userId),
    staleTime: 0,
    retry: false,
  });
  const verified = !eligibility.isFetching && !eligibility.error && eligibility.data;
  const canBlock = Boolean(verified && eligibility.data?.canBlock);
  const canUnblock = Boolean(verified && eligibility.data?.canUnblock);
  const canRevoke = Boolean(verified && eligibility.data?.canRevoke);
  const onDone = (message: string) => {
    toast.success(message);
    setPending(null);
    void utils.superAdmin.listBlockedIps.invalidate();
    void utils.superAdmin.auditActionState.invalidate();
    void utils.superAdmin.getAuditLog.invalidate();
  };
  const onFail = (error: { message: string }) => {
    toast.error(error.message);
    setPending(null);
  };
  const blockMutation = trpc.superAdmin.blockIpAddress.useMutation({
    onSuccess: () => onDone(text("تم حظر العنوان", "Address blocked")),
    onError: onFail,
  });
  const unblockMutation = trpc.superAdmin.unblockIpAddress.useMutation({
    onSuccess: () => onDone(text("تم رفع الحظر", "Block removed")),
    onError: onFail,
  });
  const revokeMutation = trpc.superAdmin.revokeUserSessions.useMutation({
    onSuccess: () =>
      onDone(
        text(
          "تم إنهاء كل جلسات المستخدم — سيُطلب منه تسجيل الدخول من جديد",
          "All of the user's sessions were ended — they must sign in again"
        )
      ),
    onError: onFail,
  });

  const busy = Boolean(
    blockMutation.isPending ||
      unblockMutation.isPending ||
      revokeMutation.isPending
  );
  useWorkspaceLeaveGuard(busy, text("إجراء أمني قيد التنفيذ. هل تريد المغادرة؟", "A security action is in progress. Leave this page?"), busy);
  const confirmText = (action: PendingAction) => {
    if (action.kind === "block")
      return text(
        uiCopy`حظر ${action.ip} لمدة ${action.hours === 168 ? uiCopy("7 أيام") : action.hours === 24 ? uiCopy("24 ساعة") : uiCopy("ساعة")}؟ الحظر يشمل كل من يستخدم هذا العنوان، ومنهم مستخدمو المتاجر على نفس شبكة الإنترنت.`,
        `Block ${action.ip} for ${action.hours === 168 ? "7 days" : action.hours === 24 ? "24 hours" : "1 hour"}? It applies to everyone on this address, including store users on the same ISP network.`
      );
    if (action.kind === "unblock")
      return text(uiCopy`رفع الحظر عن ${action.ip}؟`, `Remove the block on ${action.ip}?`);
    return text(
      uiCopy`إنهاء كل جلسات «${action.name}» على كل الأجهزة؟ لن تتغير كلمة المرور.`,
      `End every session of "${action.name}" on all devices? The password is not changed.`
    );
  };
  const runPending = () => {
    if (busy || !pending || (pending.kind === "block" && !canBlock) || (pending.kind === "unblock" && !canUnblock) || (pending.kind === "revoke" && !canRevoke)) return;
    if (pending.kind === "block")
      blockMutation.mutate({ ip: pending.ip, hours: pending.hours });
    else if (pending.kind === "unblock")
      unblockMutation.mutate({ ip: pending.ip });
    else revokeMutation.mutate({ userId: pending.userId });
  };
  if (!ip && !row.userId) return null;
  return (
    <section
      aria-label={text("إجراءات المتابعة", "Follow-up actions")}
      className="mt-4 space-y-3 border-t border-[var(--milon-line)] pt-4"
    >
      <h3 className="text-base font-extrabold">
        {text("المتابعة", "Follow up")}
      </h3>
      <div className="flex flex-wrap gap-2">
        {ip && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onFocusIp(ip)}
            className="counter-action-secondary min-h-11 px-3"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            {text("كل أحداث هذا العنوان", "All events from this IP")}
          </Button>
        )}
        {row.userId && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onFocusUser(row)}
            className="counter-action-secondary min-h-11 px-3"
          >
            <UserRound className="h-4 w-4" aria-hidden="true" />
            {text("كل أحداث هذا المستخدم", "All events of this user")}
          </Button>
        )}
      </div>
      <p role="status" className="milon-v8-muted text-sm">
        {!verified ? text("حالة الحظر أو أهلية الإجراء غير معروفة — لا إجراء قبل التحقق", "Block state or action eligibility unknown — verify before acting")
          : text(uiCopy`حالة الحظر: ${eligibility.data?.blockState === "blocked" ? uiCopy("محظور") : eligibility.data?.blockState === "unblocked" ? uiCopy("غير محظور") : uiCopy("غير معروفة")} — في عملية الخادم الحالية فقط`, `Block state: ${eligibility.data?.blockState ?? "unknown"} — current server process only`)}
      </p>
      {!verified && <Button type="button" variant="outline" disabled={eligibility.isFetching} onClick={() => eligibility.refetch()} className="counter-action-secondary min-h-11">{text("تحقق من الحالة", "Verify state")}</Button>}
      {(ip || row.userId) && (
        <div className="flex flex-wrap gap-2">
          {ip && canBlock && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={event => { actionOpener.current = event.currentTarget; setPending({ kind: "block", ip, hours: 24 }); }}
                className="counter-action-secondary milon-v8-status--danger min-h-11 px-3"
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                {text("حظر العنوان 24 ساعة", "Block IP for 24 hours")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={event => { actionOpener.current = event.currentTarget; setPending({ kind: "block", ip, hours: 168 }); }}
                className="counter-action-secondary min-h-11 px-3"
              >
                {text("حظر 7 أيام", "Block for 7 days")}
              </Button>
            </>
          )}
          {ip && canUnblock && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={event => { actionOpener.current = event.currentTarget; setPending({ kind: "unblock", ip }); }}
              className="counter-action-secondary min-h-11 px-3"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {text("العنوان محظور — رفع الحظر", "IP is blocked — unblock")}
            </Button>
          )}
          {row.userId && canRevoke && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={event => {
                actionOpener.current = event.currentTarget;
                setPending({
                  kind: "revoke",
                  userId: row.userId!,
                  name: row.userName || row.userId!,
                });
              }}
              className="counter-action-secondary min-h-11 px-3"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {text("إنهاء كل جلسات المستخدم", "End all user sessions")}
            </Button>
          )}
        </div>
      )}
      <AlertDialog open={!!pending} onOpenChange={open => { if (!open && !busy) setPending(null); }}>
        <AlertDialogContent onOpenAutoFocus={event => { event.preventDefault(); focusAuditElement(confirmationCancel.current); }} onFocusCapture={event => { if (event.target instanceof HTMLElement) event.target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" }); }} onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onCloseAutoFocus={event => { event.preventDefault(); focusAuditElement(actionOpener.current?.isConnected && !actionOpener.current.disabled ? actionOpener.current : document.getElementById("audit-event-details-title")); }} className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <AlertDialogTitle tabIndex={-1} className="focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-primary">{text("تأكيد إجراء أمني", "Confirm security action")}</AlertDialogTitle>
          <AlertDialogDescription>{pending && confirmText(pending)}</AlertDialogDescription>
          <div className="flex flex-wrap gap-2">
            <AlertDialogCancel ref={confirmationCancel} disabled={busy}>{text("تراجع", "Cancel")}</AlertDialogCancel>
            <Button type="button" disabled={busy || !verified} onClick={runPending} className="counter-action-primary min-h-11 px-4">
              {busy ? text("جارٍ التنفيذ…", "Working…") : text("تأكيد", "Confirm")}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export default function SuperAdminAuditLog() {
  const displayLocale = useDisplayLocale();
  const { text, language, isRtl } = useWorkspaceLanguage();
  const direction = isRtl ? "rtl" : "ltr";
  const [actionFilter, setActionFilter] = useState<string>("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<AuditCategory>("all");
  // Typed filters are drafts; only a settled, valid value is sent.
  const [ipDraft, setIpDraft] = useState("");
  const [userDraft, setUserDraft] = useState("");
  const [ipFilter, setIpFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  // Exact account chosen from an event ("all events of this user").
  const [userIdFilter, setUserIdFilter] = useState<{ id: string; name: string } | null>(null);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const detailsTitleRef = useRef<HTMLHeadingElement>(null);
  const detailsReturnTarget = useRef<"ip" | "user" | null>(null);
  const [acceptedResult, setAcceptedResult] = useState<DisplayedResult | null>(
    null
  );

  const ipDraftTrimmed = ipDraft.trim();
  const ipInvalid = Boolean(ipDraftTrimmed && !IP_PATTERN.test(ipDraftTrimmed));
  useEffect(() => {
    const next = ipInvalid ? ipFilter : ipDraftTrimmed;
    if (next === ipFilter) return;
    const timer = setTimeout(() => {
      setIpFilter(next);
      setPage(1);
    }, TYPING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ipDraftTrimmed, ipInvalid, ipFilter]);
  useEffect(() => {
    const next = userDraft.trim();
    if (next === userFilter) return;
    const timer = setTimeout(() => {
      setUserFilter(next);
      setPage(1);
    }, TYPING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [userDraft, userFilter]);
  const rangeInvalid = Boolean(startDate && endDate && startDate > endDate);
  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } =
    trpc.superAdmin.getAuditLog.useQuery(
      {
        action: actionFilter || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        page,
        limit: PAGE_SIZE,
        ip: ipFilter || undefined,
        user: userFilter || undefined,
        userId: userIdFilter?.id || undefined,
        category: category === "all" ? undefined : category,
      },
      { enabled: !rangeInvalid, placeholderData: previous => previous }
    );
  const currentScope: Scope = {
    action: actionFilter,
    startDate,
    endDate,
    page,
    ip: ipFilter,
    user: userFilter,
    userId: userIdFilter?.name ?? "",
    category,
  };
  // Keep the scope alongside its accepted read, never alongside a new filter draft.
  // No query input, cached payload or server result is modified here.
  useEffect(() => {
    if (data && !isPlaceholderData && !rangeInvalid && !error) {
      setAcceptedResult({
        rows: data.logs as AuditRow[],
        total: Number(data.total),
        scope: { ...currentScope, startDate: data.filterScope?.startDate ?? startDate, endDate: data.filterScope?.endDate ?? endDate },
        summary: data.summary,
      });
    }
    // currentScope is derived from the listed values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data,
    isPlaceholderData,
    rangeInvalid,
    error,
    actionFilter,
    startDate,
    endDate,
    page,
    ipFilter,
    userFilter,
    userIdFilter,
    category,
  ]);
  const previousScope = Boolean(isPlaceholderData || rangeInvalid);
  const displayed: DisplayedResult | null = previousScope
    ? acceptedResult
    : data
      ? {
          rows: data.logs as AuditRow[],
          total: Number(data.total),
          scope: { ...currentScope, startDate: data.filterScope?.startDate ?? startDate, endDate: data.filterScope?.endDate ?? endDate },
          summary: data.summary,
        }
      : null;
  const summary = displayed?.summary;
  const rows = displayed?.rows ?? [];
  const total = displayed?.total ?? 0;
  const shownScope = displayed?.scope;
  const shownPage = shownScope?.page ?? page;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(
    actionFilter ||
      startDate ||
      endDate ||
      ipDraft ||
      userDraft ||
      userIdFilter ||
      category !== "all"
  );
  const displayedHasFilters = Boolean(
    shownScope?.action ||
      shownScope?.startDate ||
      shownScope?.endDate ||
      shownScope?.ip ||
      shownScope?.user ||
      shownScope?.userId ||
      (shownScope && shownScope.category !== "all")
  );
  const actionOptions = useMemo(() => {
    const codes = new Set<string>(data?.actions ?? []);
    if (actionFilter) codes.add(actionFilter);
    return Array.from(codes)
      .map(code => ({ code, label: eventInfo(code, text).label }))
      .sort((a, b) => a.label.localeCompare(b.label, language));
  }, [data?.actions, actionFilter, text, language]);
  const resetFilters = () => {
    setActionFilter("");
    setStartDate("");
    setEndDate("");
    setCategory("all");
    setIpDraft("");
    setIpFilter("");
    setUserDraft("");
    setUserFilter("");
    setUserIdFilter(null);
    setPage(1);
  };
  const focusOnIp = (ip: string) => {
    detailsReturnTarget.current = "ip";
    setIpDraft(ip);
    setIpFilter(ip);
    setActionFilter("");
    setCategory("all");
    setPage(1);
    setSelected(null);
  };
  const focusOnUser = (row: AuditRow) => {
    if (!row.userId) return;
    detailsReturnTarget.current = "user";
    setUserIdFilter({ id: row.userId, name: row.userName || row.userId });
    setUserDraft("");
    setUserFilter("");
    setActionFilter("");
    setCategory("all");
    setPage(1);
    setSelected(null);
  };
  const showCategory = (next: AuditCategory) => {
    setCategory(next);
    // Freeze the facet period so its count and target page use the identical scope.
    if (summary) { setStartDate(summary.startDate); setEndDate(summary.endDate ?? ""); }
    setPage(1);
  };
  const openDetails = (row: AuditRow, launcher: HTMLButtonElement) => {
    launcherRef.current = launcher;
    detailsReturnTarget.current = null;
    setSelected(row);
  };
  const emptyText = displayedHasFilters
    ? text("لا توجد أحداث تطابق الفلاتر", "No events match the filters")
    : text("لا توجد أحداث مسجلة", "No events recorded");
  const scopeText = shownScope ? (
    <>
      {text("النطاق المعروض:", "Displayed scope:")}{" "}
      {shownScope.action
        ? eventInfo(shownScope.action, text).label
        : text("كل الأحداث", "All events")}
      {shownScope.action && (
        <>
          {" "}
          ·{" "}
          <bdi dir="ltr" className="font-mono [overflow-wrap:anywhere]">
            {shownScope.action}
          </bdi>
        </>
      )}
      {shownScope.category !== "all" && (
        <>
          {" · "}
          {text(
            ...(CATEGORY_OPTIONS.find(o => o.value === shownScope.category)
              ?.label ?? ["", ""])
          )}
        </>
      )}
      {shownScope.ip && (
        <>
          {" · "}
          {text("العنوان", "IP")}{" "}
          <bdi dir="ltr" className="font-mono [overflow-wrap:anywhere]">
            {shownScope.ip}
          </bdi>
        </>
      )}
      {(shownScope.userId || shownScope.user) && (
        <>
          {" · "}
          {text("المستخدم", "User")}{" "}
          <bdi dir="auto" className="[overflow-wrap:anywhere]">
            {shownScope.userId || `${shownScope.user}…`}
          </bdi>
        </>
      )}
      {" · "}
      {text("من", "From")}{" "}
      <bdi dir="ltr">
        {shownScope.startDate || text("البداية", "the beginning")}
      </bdi>
      {" · "}
      {text("إلى (شامل)", "Through (inclusive)")}{" "}
      <bdi dir="ltr">
        {shownScope.endDate || text("كل التواريخ", "all dates")}
      </bdi>
      {" · "}
      {text("صفحة", "Page")}{" "}
      <bdi dir="ltr" className="milon-v8-number">
        {shownPage}
      </bdi>
    </>
  ) : null;

  return (
    <DirectionProvider dir={direction}>
      <CounterPage page="super-admin-audit-log" className="milon-v8-page">
        <div
          data-milon-page="SuperAdminAuditLog"
          dir={direction}
          lang={displayLocale ?? language}
          className="min-w-0 space-y-4"
        >
          <CounterPageHeader
            eyebrow={text(
              "إدارة النظام / الرقابة الأمنية",
              "System administration / security oversight"
            )}
            title={text("سجل أمان النظام", "System security log")}
            subtitle={
              isLoading ? (
                text("جاري تحميل الأحداث المسجلة…", "Loading recorded events…")
              ) : displayed ? (
                <>
                  <bdi dir="ltr" className="counter-num">
                    {total.toLocaleString("en-US")}
                  </bdi>{" "}
                  {text("حدث مسجل", "recorded events")}
                  {displayedHasFilters
                    ? text(" ضمن الفلاتر المعروضة", " in the displayed filters")
                    : ""}{" "}
                  ·{" "}
                  {text("التوقيت بتوقيت بغداد", "Times shown in Baghdad time")}
                </>
              ) : (
                text("التوقيت بتوقيت بغداد", "Times shown in Baghdad time")
              )
            }
            icon={Shield}
            actions={
              <Button
                type="button"
                variant="outline"
                onClick={() => refetch()}
                disabled={isFetching || rangeInvalid}
                className="counter-action-secondary min-h-12 px-4"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isFetching ? "animate-spin motion-reduce:animate-none" : ""}`}
                  aria-hidden="true"
                />
                {text("تحديث", "Refresh")}
              </Button>
            }
          />
          {summary && (
            <section
              aria-labelledby="audit-summary-title"
              className="min-w-0 space-y-2"
            >
              <h2
                id="audit-summary-title"
                className="text-base font-extrabold text-[var(--milon-ink)]"
              >
                {text("الصورة الأمنية", "Security picture")}{" "}
                <span className="milon-v8-muted text-sm font-semibold">
                  ·{" "}
                  {summary.defaultedStart
                    ? text("آخر 7 أيام", "Last 7 days")
                    : text("الفترة المختارة", "Selected range")}{" "}
                  (
                  <bdi dir="ltr">
                    {formatAdminDate(summary.startDate)}
                    {" → "}
                    {summary.endDate ? formatAdminDate(summary.endDate) : text("اليوم", "today")}
                  </bdi>
                  )
                </span>
              </h2>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {(
                  [
                    {
                      key: "attacks" as AuditCategory,
                      icon: ShieldAlert,
                      tone: summary.attacks > 0 ? "alert" : "green",
                      label: text("هجمات وفحص خارجي", "Attacks and external probes"),
                      value: summary.attacks,
                      helper: text(
                        "طلبات زوار غير مسجّلين ما زالت القواعد الحالية ترفضها",
                        "Anonymous requests the current rules still reject"
                      ),
                    },
                    {
                      key: "user_rejected" as AuditCategory,
                      icon: UserRound,
                      tone: summary.userRejected > 0 ? "orange" : "neutral",
                      label: text("رفض طلبات مستخدمين مسجّلين", "Rejected signed-in requests"),
                      value: summary.userRejected,
                      helper: text(
                        "غالباً إدخال غير معتاد وليس مهاجماً — راجع المستخدم والمتجر",
                        "Usually unusual input, not an attacker — check the user and store"
                      ),
                    },
                    {
                      key: "false_positives" as AuditCategory,
                      icon: ShieldCheck,
                      tone: "green",
                      label: text("إنذارات كاذبة سابقة", "Earlier false alarms"),
                      value: summary.falsePositives,
                      helper: summary.rescanPartial
                        ? text(
                            "أُعيد فحص أحدث 2000 حدث فقط بالقواعد الحالية",
                            "Only the newest 2,000 events were re-checked"
                          )
                        : text(
                            "سجّلتها قاعدة قديمة والفلتر الحالي يقبل نفس الطلب",
                            "Logged by an old rule; today's filter accepts the same request"
                          ),
                    },
                    {
                      key: "signin_failures" as AuditCategory,
                      icon: KeyRound,
                      tone: summary.signinFailures > 0 ? "orange" : "neutral",
                      label: text("محاولات دخول فاشلة", "Failed sign-ins"),
                      value: summary.signinFailures,
                      helper: (
                        <>
                          {text("دخول ناجح:", "Successful sign-ins:")}{" "}
                          <bdi dir="ltr" className="counter-num">
                            {summary.signinSuccesses.toLocaleString("en-US")}
                          </bdi>
                        </>
                      ),
                    },
                  ] as const
                ).map(card => (
                  <button
                    key={card.label}
                    type="button"
                    onClick={() => showCategory(card.key)}
                    disabled={isFetching || Boolean(error) || rangeInvalid || previousScope}
                    data-audit-category={card.key}
                    aria-label={`${card.label}: ${card.value.toLocaleString("en-US")} — ${text("عرض الأحداث", "show events")}`}
                    className="min-w-0 rounded-[3px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"
                  >
                    <WorkspaceMetric
                      icon={card.icon}
                      tone={card.tone}
                      label={card.label}
                      value={
                        <bdi dir="ltr" className="counter-num">
                          {card.value.toLocaleString("en-US")}
                        </bdi>
                      }
                      helper={card.helper}
                      className="h-full transition-colors hover:bg-[var(--milon-hover)] motion-reduce:transition-none"
                    />
                  </button>
                ))}
              </div>
            </section>
          )}
          <section aria-label={text("فلاتر السجل", "Log filters")}>
            <CounterToolbar
              label={text("فلاتر سجل الأمان", "Security log filters")}
              className="milon-v8-toolbar"
            >
              <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-category"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("التصنيف", "Category")}
                  </Label>
                  <Select
                    value={category}
                    onValueChange={v => showCategory(v as AuditCategory)}
                  >
                    <SelectTrigger
                      id="audit-category"
                      dir={direction}
                      className="min-h-12 w-full bg-[var(--milon-surface)] text-base"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent
                      dir={direction}
                      className="border-[var(--milon-line)]"
                    >
                      {CATEGORY_OPTIONS.map(option => (
                        <SelectItem key={option.value} value={option.value}>
                          {text(...option.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-ip"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("العنوان (IP)", "IP address")}
                  </Label>
                  <Input
                    id="audit-ip"
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="169.224.13.229"
                    value={ipDraft}
                    maxLength={45}
                    onChange={e => setIpDraft(e.target.value)}
                    aria-invalid={ipInvalid}
                    aria-describedby={ipInvalid ? "audit-ip-error" : undefined}
                    className="min-h-12 bg-[var(--milon-surface)] font-mono text-base"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-user"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("اسم المستخدم", "Username")}
                  </Label>
                  {userIdFilter ? (
                    <div className="flex min-h-12 min-w-0 items-center justify-between gap-2 rounded-md border border-[var(--milon-line)] bg-[var(--milon-surface)] px-3">
                      <bdi dir="auto" className="min-w-0 truncate font-semibold">
                        {userIdFilter.name}
                      </bdi>
                      <Button
                        id="audit-user-scope"
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setUserIdFilter(null);
                          setPage(1);
                        }}
                        aria-label={text("إلغاء فلتر المستخدم", "Remove user filter")}
                        className="h-11 w-11 shrink-0"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ) : (
                    <Input
                      id="audit-user"
                      dir="auto"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={text("أول حروف الاسم", "Start of the name")}
                      value={userDraft}
                      maxLength={100}
                      onChange={e => setUserDraft(e.target.value)}
                      className="min-h-12 bg-[var(--milon-surface)] text-base"
                    />
                  )}
                </div>
                <div className="hidden lg:block" aria-hidden="true" />
                {ipInvalid && (
                  <p
                    id="audit-ip-error"
                    role="alert"
                    className="milon-v8-state milon-v8-status--danger px-3 py-2 text-base font-semibold sm:col-span-2 lg:col-span-4"
                  >
                    {text(
                      "اكتب عنوان IP كاملاً بالأرقام والنقاط (أو IPv6) — لم يُطبّق هذا الفلتر.",
                      "Enter a full IP address (digits and dots, or IPv6). This filter is not applied."
                    )}
                  </p>
                )}
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-action"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("نوع الحدث", "Event type")}
                  </Label>
                  <Select
                    value={actionFilter || "all_actions"}
                    onValueChange={v => {
                      setActionFilter(v === "all_actions" ? "" : v);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger
                      id="audit-action"
                      dir={direction}
                      className="min-h-12 w-full bg-[var(--milon-surface)] text-base"
                    >
                      <SelectValue
                        placeholder={text("كل الأحداث", "All events")}
                      />
                    </SelectTrigger>
                    <SelectContent
                      dir={direction}
                      className="max-h-72 border-[var(--milon-line)]"
                    >
                      <SelectItem value="all_actions">
                        {text("كل الأحداث", "All events")}
                      </SelectItem>
                      {actionOptions.map(a => (
                        <SelectItem key={a.code} value={a.code}>
                          <span className="block [overflow-wrap:anywhere]">
                            {a.label}
                          </span>
                          <bdi
                            dir="ltr"
                            className="milon-v8-muted block font-mono text-sm [overflow-wrap:anywhere]"
                          >
                            {a.code}
                          </bdi>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-from"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("من تاريخ", "From date")}
                  </Label>
                  <Input
                    id="audit-from"
                    type="date"
                    dir="ltr"
                    value={startDate}
                    max={endDate || undefined}
                    onChange={e => {
                      setStartDate(e.target.value);
                      setPage(1);
                    }}
                    aria-invalid={rangeInvalid}
                    aria-describedby={
                      rangeInvalid ? "audit-range-error" : undefined
                    }
                    className="min-h-12 bg-[var(--milon-surface)] text-base"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="audit-to"
                    className="text-base font-bold text-[var(--milon-ink)]"
                  >
                    {text("إلى تاريخ (شامل)", "Through date (inclusive)")}
                  </Label>
                  <Input
                    id="audit-to"
                    type="date"
                    dir="ltr"
                    value={endDate}
                    min={startDate || undefined}
                    onChange={e => {
                      setEndDate(e.target.value);
                      setPage(1);
                    }}
                    aria-invalid={rangeInvalid}
                    aria-describedby={
                      rangeInvalid ? "audit-range-error" : undefined
                    }
                    className="min-h-12 bg-[var(--milon-surface)] text-base"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={resetFilters}
                  disabled={!hasFilters}
                  className="counter-action-secondary min-h-12 px-4"
                >
                  {text("مسح الفلاتر", "Clear filters")}
                </Button>
                {rangeInvalid && (
                  <p
                    id="audit-range-error"
                    role="alert"
                    className="milon-v8-state milon-v8-status--danger px-3 py-2 text-base font-semibold sm:col-span-2 lg:col-span-4"
                  >
                    {text(
                      "تاريخ البداية بعد تاريخ النهاية — عدّل الفترة لعرض النتائج. النتائج السابقة لا تمثل هذه الفترة.",
                      "The start date is after the end date. Correct the range to load results. Previous results do not represent this range."
                    )}
                  </p>
                )}
              </div>
            </CounterToolbar>
          </section>
          {error ? (
            <CounterPanel className="milon-v8-panel">
              <div
                role="alert"
                className="milon-v8-state flex flex-col items-center justify-center px-4 py-14 text-center"
              >
                <span className="milon-v8-status--danger mb-4 flex h-12 w-12 items-center justify-center rounded-xl border">
                  <AlertTriangle className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="text-lg font-extrabold text-[var(--milon-ink)]">
                  {text(
                    "تعذر تحميل سجل الأمان",
                    "Unable to load the security log"
                  )}
                </p>
                <bdi
                  dir="auto"
                  className="milon-v8-muted mt-1 max-w-md text-base [overflow-wrap:anywhere]"
                >
                  {error.message}
                </bdi>
                <Button
                  type="button"
                  onClick={() => refetch()}
                  disabled={isFetching || rangeInvalid}
                  className="counter-action-primary mt-5 min-h-12 px-5"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {text("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            </CounterPanel>
          ) : (
            <CounterPanel
              title={text("الأحداث المسجلة", "Recorded events")}
              className="milon-v8-panel min-w-0"
              actions={
                <span
                  className="counter-status milon-v8-status--neutral"
                  aria-live="polite"
                >
                  {isFetching ? (
                    text("جاري التحديث…", "Refreshing…")
                  ) : displayed ? (
                    <>
                      <bdi dir="ltr" className="counter-num">
                        {total.toLocaleString("en-US")}
                      </bdi>{" "}
                      {text("حدث", "events")}
                    </>
                  ) : (
                    "—"
                  )}
                </span>
              }
            >
              <div
                id="audit-results-scope"
                role="status"
                aria-live="polite"
                className={`mb-4 space-y-1 text-base [overflow-wrap:anywhere] ${previousScope ? "milon-v8-state milon-v8-status--warning p-3" : "milon-v8-muted"}`}
              >
                {previousScope && (
                  <p className="font-semibold">
                    {rangeInvalid
                      ? text(
                          "عرض آخر نتائج صحيحة — تحميل الفترة غير الصالحة متوقف.",
                          "Showing the last valid results — the invalid range is not being loaded."
                        )
                      : text(
                          "النتائج السابقة — جارٍ تحميل النطاق الجديد.",
                          "Previous results — loading the new scope."
                        )}
                  </p>
                )}
                {shownScope && <p>{scopeText}</p>}
              </div>
              <div
                className="counter-table-wrap min-w-0"
                aria-busy={isFetching}
                aria-describedby="audit-results-scope"
              >
                <p
                  id="audit-scroll-hint"
                  className="milon-v8-muted mb-2 hidden text-sm md:block"
                >
                  {text(
                    "إذا لم تظهر جميع الأعمدة، مرّر السجل أفقياً لقراءة التفاصيل.",
                    "If not all columns are visible, scroll the log horizontally to read the details."
                  )}
                </p>
                <div
                  role="region"
                  aria-label={text(
                    "جدول أحداث الأمان",
                    "Security events table"
                  )}
                  aria-describedby="audit-scroll-hint audit-results-scope"
                  tabIndex={0}
                  className="milon-v8-scroll relative hidden max-w-full overflow-x-auto rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)] md:block"
                >
                  <table className="w-full min-w-[56rem] text-base">
                    <caption className="sr-only">
                      {text(
                        "الأحداث المسجلة وفق النطاق المعروض، بتوقيت بغداد",
                        "Recorded events in the displayed scope, in Baghdad time"
                      )}
                    </caption>
                    <thead>
                      <tr className="border-b border-[var(--milon-line)] bg-[var(--milon-header)]">
                        {[
                          text("التاريخ والوقت", "Date and time"),
                          text("الحدث", "Event"),
                          text("المستخدم", "User"),
                          text("القسم", "Resource"),
                          text("التفاصيل", "Details"),
                          text("العنوان (IP)", "IP address"),
                        ].map(label => (
                          <th
                            key={label}
                            scope="col"
                            className="px-4 py-3 text-start text-sm font-extrabold text-[var(--milon-ink)]"
                          >
                            {label}
                          </th>
                        ))}
                        <th scope="col" className="relative px-4 py-3">
                          <span className="sr-only">{text("عرض", "View")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {isLoading ? (
                        Array.from({ length: 8 }).map((_, i) => (
                          <tr
                            key={i}
                            className="border-b border-[var(--milon-line)]"
                          >
                            <td colSpan={7} className="px-4 py-3">
                              <div className="h-5 animate-pulse rounded bg-[var(--milon-hover)] motion-reduce:animate-none" />
                            </td>
                          </tr>
                        ))
                      ) : rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="milon-v8-muted py-14 text-center"
                          >
                            <Shield
                              className="mx-auto mb-3 h-8 w-8"
                              aria-hidden="true"
                            />
                            {rangeInvalid && !displayed
                              ? text(
                                  "عدّل الفترة لعرض النتائج",
                                  "Correct the range to load results"
                                )
                              : emptyText}
                          </td>
                        </tr>
                      ) : (
                        rows.map(row => (
                          <tr
                            key={row.id}
                            className="border-b border-[var(--milon-line)] align-top transition-colors hover:bg-[var(--milon-hover)] motion-reduce:transition-none"
                          >
                            <td className="counter-num milon-v8-muted whitespace-nowrap px-4 py-3">
                              <bdi dir="ltr">
                                {formatAdminDateTime(row.createdAt)}
                              </bdi>
                            </td>
                            <td className="px-4 py-3">
                              <EventBadge action={row.action} text={text} />
                              <div>
                                <SeverityBadge row={row} text={text} />
                              </div>
                            </td>
                            <td className="max-w-[14rem] px-4 py-3">
                              <Actor row={row} text={text} />
                              <DeviceLine row={row} text={text} />
                            </td>
                            <td className="milon-v8-muted px-4 py-3">
                              <bdi dir="auto">
                                {resourceLabel(row.resource, text)}
                              </bdi>
                            </td>
                            <td className="milon-v8-muted max-w-[20rem] px-4 py-3">
                              <bdi
                                dir="auto"
                                className="line-clamp-2 [overflow-wrap:anywhere]"
                              >
                                {detailsSummary(row, text)}
                              </bdi>
                            </td>
                            <td className="counter-num milon-v8-muted max-w-[14rem] px-4 py-3 font-mono [overflow-wrap:anywhere]">
                              <bdi dir="ltr">{formatIp(row.ipAddress)}</bdi>
                            </td>
                            <td className="px-2 py-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={e => openDetails(row, e.currentTarget)}
                                aria-label={`${text("عرض تفاصيل:", "View details:")} ${eventInfo(row.action, text).label}`}
                                className="counter-action-secondary h-11 w-11 p-0"
                              >
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <ul
                  className="divide-y divide-[var(--milon-line)] md:hidden"
                  aria-label={text("الأحداث", "Events")}
                >
                  {isLoading ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <li key={i} className="p-4">
                        <div className="h-16 animate-pulse rounded bg-[var(--milon-hover)] motion-reduce:animate-none" />
                      </li>
                    ))
                  ) : rows.length === 0 ? (
                    <li className="milon-v8-muted py-12 text-center">
                      <Shield
                        className="mx-auto mb-3 h-8 w-8"
                        aria-hidden="true"
                      />
                      {rangeInvalid && !displayed
                        ? text(
                            "عدّل الفترة لعرض النتائج",
                            "Correct the range to load results"
                          )
                        : emptyText}
                    </li>
                  ) : (
                    rows.map(row => (
                      <li key={row.id}>
                        <button
                          type="button"
                          onClick={e => openDetails(row, e.currentTarget)}
                          aria-label={`${text("عرض تفاصيل:", "View details:")} ${eventInfo(row.action, text).label} · ${formatAdminDateTime(row.createdAt)}`}
                          className="block w-full min-w-0 space-y-2 p-4 text-start transition-colors hover:bg-[var(--milon-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--milon-focus)] motion-reduce:transition-none"
                        >
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <EventBadge action={row.action} text={text} />
                              <SeverityBadge row={row} text={text} />
                            </span>
                            <bdi
                              dir="ltr"
                              className="counter-num milon-v8-muted text-sm"
                            >
                              {formatAdminDateTime(row.createdAt)}
                            </bdi>
                          </span>
                          <span className="block min-w-0 text-base">
                            <Actor row={row} text={text} />
                            <DeviceLine row={row} text={text} />
                          </span>
                          <span className="milon-v8-muted block min-w-0 text-sm">
                            {text("العنوان (IP):", "IP address:")}{" "}
                            <bdi
                              dir="ltr"
                              className="counter-num font-mono [overflow-wrap:anywhere]"
                            >
                              {formatIp(row.ipAddress)}
                            </bdi>
                          </span>
                          <bdi
                            dir="auto"
                            className="milon-v8-muted line-clamp-2 block text-base [overflow-wrap:anywhere]"
                          >
                            {detailsSummary(row, text)}
                          </bdi>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </div>
              {total > PAGE_SIZE && (
                <nav
                  aria-label={text("صفحات السجل", "Log pages")}
                  className="counter-summary mt-4 flex-wrap gap-3 border-[var(--milon-line)]"
                >
                  <p className="milon-v8-muted text-base">
                    {text("عرض", "Showing")}{" "}
                    <bdi dir="ltr" className="counter-num">
                      {((shownPage - 1) * PAGE_SIZE + 1).toLocaleString(
                        "en-US"
                      )}
                      –
                      {Math.min(shownPage * PAGE_SIZE, total).toLocaleString(
                        "en-US"
                      )}
                    </bdi>{" "}
                    {text("من", "of")}{" "}
                    <bdi dir="ltr" className="counter-num">
                      {total.toLocaleString("en-US")}
                    </bdi>
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={
                        page === 1 ||
                        isFetching ||
                        rangeInvalid ||
                        previousScope
                      }
                      className="counter-action-secondary min-h-12 px-3"
                    >
                      {isRtl ? (
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      )}
                      {text("السابق", "Previous")}
                    </Button>
                    <span className="milon-v8-muted text-base font-semibold">
                      {text("صفحة", "Page")}{" "}
                      <bdi dir="ltr" className="counter-num">
                        {shownPage}
                      </bdi>{" "}
                      {text("من", "of")}{" "}
                      <bdi dir="ltr" className="counter-num">
                        {totalPages}
                      </bdi>
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      disabled={
                        page >= totalPages ||
                        isFetching ||
                        rangeInvalid ||
                        previousScope
                      }
                      className="counter-action-secondary min-h-12 px-3"
                    >
                      {text("التالي", "Next")}
                      {isRtl ? (
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </nav>
              )}
            </CounterPanel>
          )}
          <Dialog
            open={Boolean(selected)}
            onOpenChange={open => {
              if (!open) setSelected(null);
            }}
          >
            <DialogContent
              data-milon-page="SuperAdminAuditLog"
              dir={direction}
              lang={displayLocale ?? language}
              aria-labelledby="audit-event-details-title"
              showCloseButton={false}
              onOpenAutoFocus={event => {
                event.preventDefault();
                focusAuditElement(detailsTitleRef.current);
              }}
              onFocusCapture={event => {
                if (event.target instanceof HTMLElement) event.target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
              }}
              onCloseAutoFocus={e => {
                e.preventDefault();
                const followUp = detailsReturnTarget.current;
                detailsReturnTarget.current = null;
                const destination = followUp === "ip" ? document.getElementById("audit-ip")
                  : followUp === "user" ? document.getElementById("audit-user-scope") : null;
                focusAuditElement(destination || (launcherRef.current?.isConnected && !launcherRef.current.disabled ? launcherRef.current : document.getElementById("audit-category")));
              }}
              className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] sm:max-w-lg"
            >
              {selected && (
                <>
                  <DialogHeader className="shrink-0 border-b border-[var(--milon-line)] pb-4 text-start">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <DialogTitle ref={detailsTitleRef} id="audit-event-details-title" tabIndex={-1} className="min-w-0 text-xl font-extrabold [overflow-wrap:anywhere] focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-[var(--milon-focus)]">
                        {text("تفاصيل الحدث", "Event details")}
                      </DialogTitle>
                      <DialogClose asChild>
                        <Button type="button" variant="outline" className="counter-action-secondary min-h-11 shrink-0 px-4">
                          {text("إغلاق", "Close")}
                        </Button>
                      </DialogClose>
                    </div>
                    <DialogDescription className="milon-v8-muted">
                      {eventInfo(selected.action, text).label}{" · "}
                      <bdi dir="ltr" className="counter-num">
                        {formatAdminDateTime(selected.createdAt)}
                      </bdi>{" "}
                      · {text("بتوقيت بغداد", "Baghdad time")}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="milon-v8-dialog-body min-h-0 overflow-y-auto overscroll-contain">
                    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-base sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-y-3 [&_dt]:font-semibold [&_dt]:text-[var(--milon-muted)] [&_dd]:min-w-0 [&_dd]:[overflow-wrap:anywhere]">
                      <dt>{text("رمز الحدث", "Event code")}</dt>
                      <dd className="font-mono">
                        <bdi dir="ltr">{selected.action}</bdi>
                      </dd>
                      {selected.severity && SEVERITY_INFO[selected.severity] && (
                        <>
                          <dt>{text("التقييم", "Assessment")}</dt>
                          <dd>
                            <SeverityBadge row={selected} text={text} />
                            {selected.rescan === "now_allowed" && (
                              <p className="milon-v8-muted mt-1 text-sm">
                                {text(
                                  "أُعيد فحص نفس الطلب بالقواعد الحالية فقُبل — ليس هجوماً.",
                                  "The same request was re-checked with the current rules and is accepted — not an attack."
                                )}
                              </p>
                            )}
                          </dd>
                        </>
                      )}
                      <dt>{text("المستخدم", "User")}</dt>
                      <dd>
                        <bdi dir="auto">
                          {selected.userId
                            ? selected.userName || text("هوية محفوظة — الاسم غير متاح", "Recorded identity — name unavailable")
                            : text("زائر / هوية غير معروفة", "Visitor / unknown identity")}
                        </bdi>
                        {selected.userRole && (
                          <span className="milon-v8-muted text-sm">
                            {" "}
                            · <bdi dir="ltr">{selected.userRole}</bdi>
                          </span>
                        )}
                      </dd>
                      <dt>{text("المتجر", "Store")}</dt>
                      <dd>
                        {selected.storeName ? (
                          <bdi dir="auto">{selected.storeName}</bdi>
                        ) : selected.storeId ? (
                          <bdi dir="ltr" className="font-mono">
                            {selected.storeId}
                          </bdi>
                        ) : (
                          "—"
                        )}
                      </dd>
                      <dt>{text("القسم", "Resource")}</dt>
                      <dd>
                        <bdi dir="auto">
                          {resourceLabel(selected.resource, text)}
                        </bdi>
                        {selected.resourceId && (
                          <>
                            {" "}
                            ·{" "}
                            <bdi dir="ltr" className="font-mono text-sm">
                              {selected.resourceId}
                            </bdi>
                          </>
                        )}
                      </dd>
                      <dt>{text("العنوان (IP)", "IP address")}</dt>
                      <dd className="counter-num font-mono">
                        <bdi dir="ltr">{formatIp(selected.ipAddress)}</bdi>
                        {selected.ipAddress && (
                          <a
                            href={`https://search.arin.net/rdap/?query=${encodeURIComponent(formatIp(selected.ipAddress))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ms-2 inline-flex items-center gap-1 font-sans text-sm font-semibold text-[var(--milon-accent,#1557c0)] underline-offset-2 hover:underline"
                          >
                            {text("مزوّد الخدمة", "Network owner")}
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                        <p className="milon-v8-muted mt-1 font-sans text-sm">
                          {text(
                            "عنوان شبكة قد يكون مشتركاً؛ ليس إثبات هوية ولا عنوان متجر أو موقع جهاز.",
                            "A possibly shared network address; not proof of identity, a shop address or a device location."
                          )}
                        </p>
                      </dd>
                      {(() => {
                        const device = deviceOf(selected);
                        if (device.label === "—") return null;
                        const kindLabel: Record<DeviceInfo["kind"], [string, string]> = {
                          desktop: ["حاسوب", "Computer"],
                          mobile: ["هاتف", "Phone"],
                          tablet: ["جهاز لوحي", "Tablet"],
                          bot: ["أداة آلية / سكربت", "Automated tool / script"],
                          unknown: ["غير معروف", "Unknown"],
                        };
                        return (
                          <>
                            <dt>{text("الجهاز", "Device")}</dt>
                            <dd>
                              <span className="font-semibold">
                                {text(...kindLabel[device.kind])}
                              </span>
                              {" · "}
                              <bdi dir="ltr">{device.label}</bdi>
                            </dd>
                          </>
                        );
                      })()}
                      {parseDetails(selected.details, text).map(([k, v], i) => (
                        <div key={`${k}-${i}`} className="contents">
                          <dt>
                            <bdi dir="auto">{k}</bdi>
                          </dt>
                          <dd>
                            <bdi dir="auto">{v}</bdi>
                          </dd>
                        </div>
                      ))}
                      {selected.userAgent && (
                        <>
                          <dt>{text("بصمة المتصفح الخام", "Raw user agent")}</dt>
                          <dd className="milon-v8-muted font-mono text-sm">
                            <bdi dir="ltr">{selected.userAgent}</bdi>
                          </dd>
                        </>
                      )}
                    </dl>
                    <SecurityActions
                      row={selected}
                      text={text}
                      onFocusIp={focusOnIp}
                      onFocusUser={focusOnUser}
                    />
                  </div>
                </>
              )}
            </DialogContent>
          </Dialog>
        </div>
      </CounterPage>
    </DirectionProvider>
  );
}
