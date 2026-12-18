import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
/**
 * Warranties Page (الضمان)
 * Professional warranty management with tracking, claims, and search
 */
import { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  ShieldCheck,
  Search,
  Plus,
  AlertTriangle,
  Clock,
  CheckCircle2,
  XCircle,
  Eye,
  FileText,
  Phone,
  Smartphone,
  Calendar,
  User,
  Filter,
  ChevronLeft,
  Wrench,
  ArrowLeft,
  BarChart3,
  TrendingDown,
  Download,
  CalendarPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { WarrantyCard } from "@/components/WarrantyCard";
import { Link, useSearch } from "wouter";
import { RequiredServiceSelect, warrantyRepairHref } from "@/components/maintenance/ServiceNavigation";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from "recharts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WorkspaceMetric } from "@/components/WorkspaceMetric";
import { businessDate } from "@shared/businessDate";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { canRunWarrantyAction, type WarrantyAction } from "./warrantyPermissions";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import styles from "./Warranties.module.css";

// ============ TYPES ============
type WarrantyType = "comprehensive" | "screen" | "battery" | "software" | "custom";
type WarrantyStatus = "active" | "expired" | "voided" | "claimed";
type ClaimDecision = "pending" | "approved" | "rejected" | "partial";
type ClaimStatus = "open" | "in_progress" | "resolved" | "closed";
type ProblemCategory = "screen" | "battery" | "charging" | "software" | "speaker" | "microphone" | "camera" | "buttons" | "network" | "other";

// ============ CONSTANTS ============
const WARRANTY_TYPE_LABELS: Record<WarrantyType, string> = {
  comprehensive: "شاملة",
  screen: "شاشة فقط",
  battery: "بطارية فقط",
  software: "سوفتوير",
  custom: "مخصصة",
};

const WARRANTY_STATUS_LABELS: Record<WarrantyStatus, string> = {
  active: "سارية",
  expired: "منتهية",
  voided: "ملغاة",
  claimed: "مستخدمة",
};

const CLAIM_DECISION_LABELS: Record<ClaimDecision, string> = {
  pending: "قيد المراجعة",
  approved: "مقبولة",
  rejected: "مرفوضة",
  partial: "جزئية",
};

const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  open: "مفتوحة",
  in_progress: "قيد التنفيذ",
  resolved: "تم الحل",
  closed: "مغلقة",
};

const PROBLEM_CATEGORY_LABELS: Record<ProblemCategory, string> = {
  screen: "شاشة",
  battery: "بطارية",
  charging: "شحن",
  software: "سوفتوير",
  speaker: "سماعة",
  microphone: "مايكروفون",
  camera: "كاميرا",
  buttons: "أزرار",
  network: "شبكة",
  other: "أخرى",
};

const DURATION_OPTIONS = [
  { value: 7, label: "أسبوع" },
  { value: 14, label: "أسبوعين" },
  { value: 20, label: "20 يوم" },
  { value: 30, label: "شهر" },
  { value: 60, label: "شهرين" },
  { value: 90, label: "3 أشهر" },
  { value: 180, label: "6 أشهر" },
  { value: 365, label: "سنة" },
];


const WARRANTY_TYPE_EN: Record<WarrantyType, string> = { comprehensive: "Comprehensive", screen: "Screen only", battery: "Battery only", software: "Software", custom: "Custom" };
const PROBLEM_CATEGORY_EN: Record<ProblemCategory, string> = { screen: "Screen", battery: "Battery", charging: "Charging", software: "Software", speaker: "Speaker", microphone: "Microphone", camera: "Camera", buttons: "Buttons", network: "Network", other: "Other" };
const DURATION_EN = ["One week", "Two weeks", "20 days", "One month", "Two months", "3 months", "6 months", "One year"];

// ============ HELPER: Days remaining ============
function daysRemaining(endDate: string): number {
  const end = new Date(endDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

// ============ STAT CARD COMPONENT ============
function StatCard({ title, value, icon, tone }: { title: string; value: number | string; icon: any; tone: "neutral" | "green" | "orange" | "alert" }) {
  return <WorkspaceMetric icon={icon} label={title} value={value} tone={tone} />;
}
// ============ WARRANTY STATUS BADGE ============
function StatusBadge({ status }: { status: string }) {
  const { text } = useWorkspaceLanguage();
  const config: Record<string, { class: string; label: string }> = {
    active: { class: "milon-v8-status--success", label: text("سارية", "Active") },
    expired: { class: "milon-v8-status--danger", label: text("منتهية", "Expired") },
    voided: { class: "milon-v8-status--danger", label: text("ملغاة", "Voided") },
    claimed: { class: "milon-v8-status--neutral", label: text("مستخدمة", "Claimed") },
    open: { class: "milon-v8-status--neutral", label: text("مفتوحة", "Open") },
    in_progress: { class: "milon-v8-status--warning", label: text("قيد التنفيذ", "In progress") },
    resolved: { class: "milon-v8-status--success", label: text("تم الحل", "Resolved") },
    closed: { class: "milon-v8-status--neutral", label: text("مغلقة", "Closed") },
    pending: { class: "milon-v8-status--warning", label: text("قيد المراجعة", "Pending review") },
    approved: { class: "milon-v8-status--success", label: text("مقبولة", "Approved") },
    rejected: { class: "milon-v8-status--danger", label: text("مرفوضة", "Rejected") },
    partial: { class: "milon-v8-status--warning", label: text("جزئية", "Partial") },
  };
  const c = config[status] || { class: "milon-v8-status--neutral", label: status };
  return <Badge variant="outline" className={`counter-status ${c.class} border`}>{c.label}</Badge>;
}

function QueryState({ loading, error, onRetry }: { loading: boolean; error: boolean; onRetry: () => unknown }) {
  const { text } = useWorkspaceLanguage();
  return <div className="milon-v8-state space-y-3 py-12 text-center" role={error ? "alert" : "status"}>
    <p>{error ? text("تعذر تحميل البيانات. لم يُؤكد السجل الفارغ.", "Unable to load data. An empty record has not been confirmed.") : loading ? text("جارٍ تحميل البيانات...", "Loading data...") : text("لا توجد بيانات متاحة.", "No data available.")}</p>
    {error && <Button variant="outline" onClick={onRetry}>{text("إعادة المحاولة", "Retry")}</Button>}
  </div>;
}

type ClaimDecisionPayload = { id: string; decision: "approved" } | { id: string; decision: "rejected"; status: "closed"; decisionReason: "خارج نطاق الضمان" };

/** Local review only: preserves the existing approval/rejection payload and awaits the server. */
export function WarrantyClaimDecisionReview({ claim, decision, onSubmit, onClose }: {
  claim: any; decision: "approved" | "rejected"; onSubmit: (payload: ClaimDecisionPayload) => Promise<unknown>; onClose: () => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await onSubmit(decision === "approved" ? { id: claim.id, decision: "approved" } : { id: claim.id, decision: "rejected", status: "closed", decisionReason: "خارج نطاق الضمان" });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text("تعذر اعتماد القرار. بقيت المطالبة مفتوحة للمراجعة.", "The decision could not be confirmed. The claim remains available for review."));
    } finally {
      setPending(false);
    }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
    <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg milon-v8-dialog-body" aria-busy={pending}>
      <DialogHeader>
        <DialogTitle>{decision === "approved" ? text("مراجعة الموافقة على المطالبة", "Review claim approval") : text("مراجعة رفض المطالبة", "Review claim rejection")}</DialogTitle>
        <DialogDescription>{decision === "approved" ? text("الموافقة تنشئ طلب صيانة تلقائياً. راجع المشكلة قبل التأكيد.", "Approval automatically creates a maintenance request. Review the issue before confirming.") : text("الرفض يغلق المطالبة بسبب «خارج نطاق الضمان» وفق الإجراء الحالي.", "Rejection closes the claim with the existing reason: outside warranty coverage.")}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3 min-w-0">
        <p className="font-semibold"><bdi>{claim.claimNumber}</bdi></p>
        <p dir="auto" className="break-words">{claim.warranty?.customerName} · {claim.warranty?.deviceName}</p>
        <p dir="auto" className="whitespace-pre-wrap break-words text-base">{claim.problemDescription}</p>
        {error && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{error}</p>}
      </div>
      <div className="milon-v8-dialog-footer flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={onClose}>{text("تراجع", "Cancel")}</Button>
        <Button variant={decision === "rejected" ? "destructive" : "default"} disabled={pending} onClick={confirm}>
          {pending ? text("جارٍ اعتماد القرار...", "Confirming decision...") : text("تأكيد القرار", "Confirm decision")}
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}

// ============ MAIN COMPONENT ============
export default function Warranties({targetId, onDismiss}: {targetId?:string; onDismiss?:()=>void} = {}) {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { permissions } = usePermissions();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop ?? 0;
      page.style.setProperty("--xm-warranty-top", `${Math.max(0, page.getBoundingClientRect().top - viewportTop)}px`);
      page.style.setProperty("--xm-warranty-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
    };
    const requestMeasure = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    // Locale wrapping, dock layout changes and mobile keyboard resizing must
    // resize the scrollport, never leave the last action beneath navigation.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(requestMeasure);
    observer?.observe(page);
    const main = page.closest("main");
    if (main) observer?.observe(main);
    const column = main?.parentElement;
    if (column) for (const child of column.children) observer?.observe(child);
    measure();
    window.addEventListener("resize", requestMeasure, { passive: true });
    window.addEventListener("scroll", requestMeasure, { passive: true });
    window.visualViewport?.addEventListener("resize", requestMeasure, { passive: true });
    window.visualViewport?.addEventListener("scroll", requestMeasure, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", requestMeasure);
      window.removeEventListener("scroll", requestMeasure);
      window.visualViewport?.removeEventListener("resize", requestMeasure);
      window.visualViewport?.removeEventListener("scroll", requestMeasure);
    };
  }, []);
  const warrantyTypeLabels = language === "ar" ? WARRANTY_TYPE_LABELS : WARRANTY_TYPE_EN;
  const problemCategoryLabels = language === "ar" ? PROBLEM_CATEGORY_LABELS : PROBLEM_CATEGORY_EN;
  const durationOptions = DURATION_OPTIONS.map((option, index) => ({ ...option, label: text(option.label, DURATION_EN[index]) }));
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedWarranty, setSelectedWarranty] = useState<any>(null);
  const requested = trpc.warranties.getById?.useQuery?.(targetId ?? "", { enabled: !!targetId, retry: false });
  useEffect(() => {
    if (targetId) setSelectedWarranty(!requested?.isError && requested?.data?.id === targetId ? requested.data : null);
  }, [targetId, requested?.data, requested?.isError]);
  const [showCreateClaim, setShowCreateClaim] = useState(false);
  const [showCreateWarranty, setShowCreateWarranty] = useState(false);
  const [showVoidDialog, setShowVoidDialog] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const query = useSearch();
  const reducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(query).get("tab") === "claims" ? "claims" : "warranties");
  useEffect(() => { if (new URLSearchParams(query).get("tab") === "claims") setActiveTab("claims"); }, [query]);
  const [resolutionTarget, setResolutionTarget] = useState<any>(null);
  const [decisionTarget, setDecisionTarget] = useState<{ claim: any; decision: "approved" | "rejected" } | null>(null);
  const [resolutionForm, setResolutionForm] = useState({
    resolution: "replaced" as "replaced" | "refunded",
    inventoryId: "",
    refundAmount: 0,
    refundPaymentMethod: "cash" as "cash" | "electronic",
    refundReference: "",
    resolutionNotes: "",
    resolutionEvidence: "",
  });
  const canCreateWarranty = canRunWarrantyAction(permissions, "createWarranty");
  const canExtendWarranty = canRunWarrantyAction(permissions, "extendWarranty");
  const canVoidWarranty = canRunWarrantyAction(permissions, "voidWarranty");
  const canCreateClaim = canRunWarrantyAction(permissions, "createClaim");
  const canUpdateClaim = canRunWarrantyAction(permissions, "updateClaim");
  const canResolveClaim = canRunWarrantyAction(permissions, "resolveClaim");
  const canSyncMaintenanceStatus = canRunWarrantyAction(permissions, "syncMaintenanceStatus");

  const runAuthorizedWarrantyAction = (action: WarrantyAction, callback: () => void) => {
    if (!canRunWarrantyAction(permissions, action)) {
      toast.error(text("لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء.", "You don't have the required permission to perform this action."));
      return;
    }
    callback();
  };

  // ============ DATA FETCHING ============
  const { data: warranties = [], isLoading, isError: warrantiesError, isFetching: warrantiesFetching, refetch: refetchWarranties } = trpc.warranties.list.useQuery(undefined, {enabled: !targetId});
  const { data: stats, isLoading: statsLoading, isError: statsError, refetch: refetchStats } = trpc.warranties.stats.useQuery(undefined, {enabled: !targetId});
  const { data: expiringSoon = [], isLoading: expiringLoading, isError: expiringError, refetch: refetchExpiring } = trpc.warranties.expiringSoon.useQuery(undefined, {enabled: !targetId});
  const { data: claims = [], isLoading: claimsLoading, isError: claimsError, refetch: refetchClaims } = trpc.warranties.listClaims.useQuery(undefined, {enabled: !targetId});
  const { data: costReport, isLoading: costLoading, isError: costError, refetch: refetchCosts } = trpc.warranties.costReport.useQuery({ months: 12 }, {enabled: !targetId});
  const { data: problematicDevices = [], isLoading: devicesLoading, isError: devicesError, refetch: refetchDevices } = trpc.warranties.problematicDevices.useQuery(undefined, {enabled: !targetId});
  const { data: replacementInventory = [] } = trpc.warranties.replacementInventoryOptions.useQuery(undefined, { enabled: canResolveClaim && Boolean(resolutionTarget) });
  const utils = trpc.useUtils();

  // Extension state
  const [showExtendDialog, setShowExtendDialog] = useState(false);
  const [extendDays, setExtendDays] = useState(30);
  const [extendReason, setExtendReason] = useState("");
  useWorkspaceLeaveGuard(Boolean((showExtendDialog && extendReason.trim()) || (showVoidDialog && voidReason.trim()) || (resolutionTarget && (resolutionForm.resolutionNotes.trim() || resolutionForm.resolutionEvidence.trim()))), text("لديك تغييرات ضمان غير محفوظة. مغادرة الصفحة؟", "You have unsaved warranty changes. Leave this page?"));
  const extendMutation = trpc.warranties.extend.useMutation({
    onSuccess: (data) => {
      toast.success(text(uiCopy`تم تمديد الكفالة حتى ${data.newEndDate}`, `Warranty extended until ${data.newEndDate}`));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowExtendDialog(false);
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  // ============ MUTATIONS ============
  const createWarrantyMutation = trpc.warranties.create.useMutation({
    onSuccess: () => {
      toast.success(text("تم إنشاء الضمان بنجاح", "Warranty created successfully"));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowCreateWarranty(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const voidWarrantyMutation = trpc.warranties.void.useMutation({
    onSuccess: () => {
      toast.success(text("تم إلغاء الضمان", "Warranty voided"));
      refetchWarranties();
      utils.warranties.stats.invalidate();
      setShowVoidDialog(false);
      setVoidReason("");
      setSelectedWarranty(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const createClaimMutation = trpc.warranties.createClaim.useMutation({
    onSuccess: (data) => {
      toast.success(text(uiCopy`تم تسجيل المطالبة: ${data.claimNumber}`, `Claim registered: ${data.claimNumber}`));
      refetchClaims();
      refetchWarranties();
      setShowCreateClaim(false);
    },
    onError: (err) => toast.error(err.message),
  });

  const updateClaimMutation = trpc.warranties.updateClaim.useMutation({
    onSuccess: (data) => {
      if (data.maintenanceId) {
        toast.success(text("تم الموافقة وإنشاء طلب صيانة تلقائياً", "Claim approved and maintenance request created automatically"));
      } else {
        toast.success(text("تم تحديث المطالبة", "Claim updated"));
      }
      refetchClaims();
      refetchWarranties();
    },
    onError: (err) => toast.error(err.message),
  });

  const resolveClaimMutation = trpc.warranties.resolveClaim.useMutation({
    onSuccess: async (data) => {
      toast.success(data.resolution === "replaced" ? text("تم اعتماد الاستبدال وصرف الجهاز من المخزون", "Replacement confirmed and device issued from inventory") : text("تم اعتماد الاسترداد وربط أثره المالي", "Refund confirmed and financial impact linked"));
      setResolutionTarget(null);
      setResolutionForm({ resolution: "replaced", inventoryId: "", refundAmount: 0, refundPaymentMethod: "cash", refundReference: "", resolutionNotes: "", resolutionEvidence: "" });
      await Promise.all([refetchClaims(), refetchWarranties(), utils.warranties.costReport.invalidate(), utils.warranties.replacementInventoryOptions.invalidate()]);
    },
    onError: (err) => toast.error(err.message),
  });

  const syncMaintenanceMutation = trpc.warranties.syncMaintenanceStatus.useMutation({
    onSuccess: (data) => {
      if (data.synced) {
        toast.success(uiCopy`تم مزامنة الحالة: ${data.newStatus === "resolved" ? text("تم الإصلاح", "Repair completed") : text("قيد العمل", "Work in progress")}`);
        refetchClaims();
      } else {
        toast.info(text("لا يوجد تحديث جديد من الصيانة", "No new update from maintenance"));
      }
    },
    onError: (err) => toast.error(err.message),
  });

  // ============ FILTERED DATA ============
  const filteredWarranties = useMemo(() => {
    return warranties.filter((w: any) => {
      const matchesSearch = !searchQuery ||
        w.customerName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.deviceImei?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.customerPhone?.includes(searchQuery) ||
        w.warrantyNumber?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.deviceName?.toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesStatus = statusFilter === "all" || w.status === statusFilter;
      
      return matchesSearch && matchesStatus;
    });
  }, [warranties, searchQuery, statusFilter]);

  // ============ EXPORT FUNCTIONS ============
  const exportWarrantiesToCSV = () => {
    const headers = ["رقم الضمان", "العميل", "الهاتف", "الجهاز", "الموديل", "IMEI", "النوع", "تاريخ البدء", "تاريخ الانتهاء", "المدة (يوم)", "الحالة"];
    const rows = filteredWarranties.map((w: any) => [
      w.warrantyNumber,
      w.customerName,
      w.customerPhone || "",
      w.deviceName,
      w.deviceModel || "",
      w.deviceImei || "",
      WARRANTY_TYPE_LABELS[w.warrantyType as WarrantyType] || w.warrantyType,
      w.startDate,
      w.endDate,
      w.durationDays,
      WARRANTY_STATUS_LABELS[w.status as WarrantyStatus] || w.status,
    ]);
    const BOM = "\uFEFF";
    const csvContent = BOM + [headers, ...rows].map((row) => row.join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `warranties-${businessDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(text("تم تصدير الضمان ك CSV", "Displayed warranties exported as CSV"));
  };

  const exportWarrantiesToPDF = async () => {
    const { default: jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = new jsPDF({ orientation: "landscape" });

    // Header
    doc.setFontSize(18);
    doc.setTextColor(29, 29, 31);
    doc.text("Milon - Warranty Report", 14, 15);
    doc.setFontSize(10);
    doc.setTextColor(134, 134, 139);
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, 14, 22);
    doc.text(`Total: ${filteredWarranties.length} warranties`, 14, 28);

    // Table
    autoTable(doc, {
      startY: 34,
      head: [["Warranty #", "Customer", "Phone", "Device", "IMEI", "Type", "Start", "End", "Days", "Status"]],
      body: filteredWarranties.map((w: any) => [
        w.warrantyNumber,
        w.customerName,
        w.customerPhone || "",
        w.deviceName,
        w.deviceImei || "",
        WARRANTY_TYPE_LABELS[w.warrantyType as WarrantyType] || w.warrantyType,
        w.startDate,
        w.endDate,
        w.durationDays,
        WARRANTY_STATUS_LABELS[w.status as WarrantyStatus] || w.status,
      ]),
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [34, 197, 94], textColor: 255 },
      alternateRowStyles: { fillColor: [245, 245, 247] },
    });

    doc.save(`warranties-${businessDate()}.pdf`);
    toast.success(text("تم تصدير الضمان ك PDF", "Displayed warranties exported as PDF"));
  };

  // ============ RENDER ============
  return (
    <div ref={pageRef} data-milon-page="Warranties" data-warranty-scroll-region dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} className={`min-w-0 ${styles.page}`}>
    {targetId && !selectedWarranty && <p role="status">{requested?.isFetching ? text("جارٍ التحميل…", "Loading…") : text("الضمان غير متاح", "Warranty unavailable")}</p>}
    <CounterPage page="warranties" className="milon-v8-page space-y-4">
      {!targetId && <>
      <CounterPageHeader
        eyebrow={text("خدمة ما بعد البيع", "After-sales service")}
        title={text("الضمانات", "Warranties")}
        subtitle={text("متابعة ضمانات الأجهزة المباعة، المطالبات، وتكاليف ما بعد البيع.", "Track sold-device warranties, claims, and after-sales costs.")}
        icon={ShieldCheck}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="counter-action-secondary h-11 gap-2">
                <Download className="w-4 h-4" aria-hidden="true" />
                {text("تصدير", "Export displayed results")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl">
              <DropdownMenuItem onClick={exportWarrantiesToCSV} className="cursor-pointer gap-2">
                <FileText className="w-4 h-4 text-[#2b7a4b]" aria-hidden="true" />
                {text("تصدير CSV", "Export displayed CSV")}</DropdownMenuItem>
              <DropdownMenuItem onClick={exportWarrantiesToPDF} className="cursor-pointer gap-2">
                <FileText className="w-4 h-4 text-[#c2362b]" aria-hidden="true" />
                {text("تصدير PDF", "Export displayed PDF")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {/* ملخص تشغيلي */}
      {statsLoading || statsError || !stats ? <QueryState loading={statsLoading} error={statsError} onRetry={refetchStats} /> : (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard title={text("إجمالي الضمان", "Total warranties")} value={stats.total || 0} icon={ShieldCheck} tone="neutral" />
        <StatCard title={text("سارية", "Active")} value={stats.active || 0} icon={CheckCircle2} tone="green" />
        <StatCard title={text("تنتهي قريباً", "Expiring soon")} value={stats.expiringSoon || 0} icon={AlertTriangle} tone="orange" />
        <StatCard title={text("منتهية", "Expired")} value={stats.expired || 0} icon={Clock} tone="alert" />
        <StatCard title={text("مطالبات مفتوحة", "Open claims")} value={stats.openClaims || 0} icon={Wrench} tone="neutral" />
      </div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="counter-toolbar mb-4 flex h-auto w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger
            value="warranties"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <ShieldCheck className="w-4 h-4 me-2" />
            {text("الضمان", "Warranties")}</TabsTrigger>
          <TabsTrigger
            value="claims"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <Wrench className="w-4 h-4 me-2" />
            {text("المطالبات", "Claims")}</TabsTrigger>
          <TabsTrigger
            value="expiring"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <AlertTriangle className="w-4 h-4 me-2" />
            {text("تنتهي قريباً", "Expiring soon")}
          </TabsTrigger>
          <TabsTrigger
            value="costReport"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <BarChart3 className="w-4 h-4 me-2" />
            {text("التكاليف", "Costs")}</TabsTrigger>
          <TabsTrigger
            value="problematic"
            className="h-11 flex-none rounded-xl px-3.5 text-sm font-bold data-[state=active]:shadow-none"
          >
            <TrendingDown className="w-4 h-4 me-2" />
            {text("الأكثر مشاكل", "Recurring issues")}</TabsTrigger>
        </TabsList>

        {/* ==================== WARRANTIES TAB ==================== */}
        <TabsContent value="warranties" className="mt-0">
          <CounterPanel title={text("سجل الضمانات", "Warranty record")} className="overflow-hidden">
            {/* Search + Actions */}
            <CounterToolbar label={text("البحث وتصفية الضمانات", "Search and filter warranties")} className="mb-4 flex-col sm:flex-row">
            <div className="relative flex-1">
              <Search aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label={text("البحث في الضمانات", "Search warranties")}
                placeholder={text("بحث بالاسم، IMEI، رقم الهاتف، رقم الضمان...", "Search by name, IMEI, phone or warranty number...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="ps-10 h-12 rounded-xl bg-card border-border"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label={text("تصفية حسب حالة الضمان", "Filter by warranty status")} className="h-12 w-full rounded-xl bg-card border-border sm:w-[160px]">
                <SelectValue placeholder={text("الحالة", "Status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{text("الكل", "All")}</SelectItem>
                <SelectItem value="active">{text("سارية", "Active")}</SelectItem>
                <SelectItem value="expired">{text("منتهية", "Expired")}</SelectItem>
                <SelectItem value="voided">{text("ملغاة", "Voided")}</SelectItem>
                <SelectItem value="claimed">{text("مستخدمة", "Claimed")}</SelectItem>
              </SelectContent>
            </Select>
            {canCreateWarranty && (
              <Button
                onClick={() => runAuthorizedWarrantyAction("createWarranty", () => setShowCreateWarranty(true))}
                className="counter-action-primary min-h-12 gap-2"
              >
                <Plus className="w-4 h-4" />
                {text("ضمان جديد", "New warranty")}</Button>
            )}
            </CounterToolbar>

            {/* Warranties List */}
            {warrantiesFetching && !isLoading && !warrantiesError && <p role="status" className="milon-v8-muted mb-3">{text("جارٍ تحديث السجل؛ المعروض آخر قراءة ناجحة.", "Updating the record; showing the last successful reading.")}</p>}
            {!isLoading && !warrantiesError && <p role="status" className="milon-v8-muted mb-3">{text("النتائج المعروضة والتصدير", "Displayed results and export")}: {filteredWarranties.length} / {warranties.length}</p>}
            {isLoading || warrantiesError ? <QueryState loading={isLoading} error={warrantiesError} onRetry={refetchWarranties} /> : filteredWarranties.length === 0 ? (
            <div className="milon-v8-state text-center py-16 text-muted-foreground">
              <ShieldCheck className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>{searchQuery || statusFilter !== "all" ? text("لا توجد نتائج مطابقة للبحث والفلاتر.", "No warranties match the search and filters.") : text("لا توجد ضمانات", "No warranties")}</p>
              {(searchQuery || statusFilter !== "all") && <Button variant="outline" className="mt-3" onClick={() => { setSearchQuery(""); setStatusFilter("all"); }}>{text("مسح البحث والفلاتر", "Clear search and filters")}</Button>}
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {filteredWarranties.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                const isExpiringSoon = warranty.status === "active" && days <= 30 && days > 0;
                return (
                  <motion.div
                    key={warranty.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                    className={`border-0 border-s-4 p-4 transition-colors hover:bg-[var(--milon-hover)] ${
                      isExpiringSoon ? "border-s-[var(--milon-warning)]" : "border-s-transparent"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          warranty.status === "active" ? "bg-primary/10" : "bg-muted"
                        }`}>
                          <Smartphone className={`w-5 h-5 ${warranty.status === "active" ? "text-primary" : "text-muted-foreground"}`} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button type="button" onClick={() => setSelectedWarranty(warranty)} aria-label={text(uiCopy`عرض تفاصيل ضمان ${warranty.warrantyNumber} للجهاز ${warranty.deviceName}`, `View warranty ${warranty.warrantyNumber} details for ${warranty.deviceName}`)} className="min-h-11 rounded-lg text-start text-base font-semibold break-words hover:text-[var(--milon-action)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"><bdi>{warranty.deviceName}</bdi></button>
                            <StatusBadge status={warranty.status} />
                            {isExpiringSoon && (
                              <Badge variant="outline" className="milon-v8-status--warning text-sm">
                                {text(uiCopy`تنتهي خلال ${days} يوم`, `Expires in ${days} days`)}</Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 mt-1 text-sm text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3" />
                              <bdi>{warranty.customerName}</bdi>
                            </span>
                            {warranty.deviceImei && (
                              <bdi dir="ltr" className="font-mono break-all">{warranty.deviceImei}</bdi>
                            )}
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              <bdi dir="ltr">{warranty.startDate} → {warranty.endDate}</bdi>
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-start shrink-0">
                        <p className="text-sm text-muted-foreground"><bdi>{warranty.warrantyNumber}</bdi></p>
                        <p className="text-[0.75rem] text-muted-foreground mt-0.5">
                          {warrantyTypeLabels[warranty.warrantyType as WarrantyType] || warranty.warrantyType}
                        </p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== CLAIMS TAB ==================== */}
        <TabsContent value="claims" className="mt-0">
          <CounterPanel title={text("سجل المطالبات", "Claim record")} className="overflow-hidden">
            {claimsLoading || claimsError ? <QueryState loading={claimsLoading} error={claimsError} onRetry={refetchClaims} /> : claims.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Wrench className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد مطالبات", "No claims")}</p>
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {claims.map((claim: any) => (
                <motion.div
                  key={claim.id}
                  initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                  className="border-0 p-4 transition-colors hover:bg-[var(--milon-hover)]"
                >
                  <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <bdi className="font-semibold text-base">{claim.claimNumber}</bdi>
                        <StatusBadge status={claim.status} />
                        <StatusBadge status={claim.decision} />
                      </div>
                      <p dir="auto" className="text-base text-foreground mt-2 whitespace-pre-wrap break-words">{claim.problemDescription}</p>
                      <div className="flex flex-wrap items-center gap-3 mt-1.5 text-sm text-muted-foreground">
                        <bdi>{claim.warranty?.customerName || "—"}</bdi>
                        <bdi>{claim.warranty?.deviceName || "—"}</bdi>
                        <Badge variant="outline" className="text-[0.75rem]">
                          {problemCategoryLabels[claim.problemCategory as ProblemCategory] || claim.problemCategory}
                        </Badge>
                        <bdi dir="ltr">{claim.claimDate}</bdi>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 xl:max-w-md" aria-busy={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}>
                      {((updateClaimMutation.isPending && updateClaimMutation.variables?.id === claim.id) || (syncMaintenanceMutation.isPending && syncMaintenanceMutation.variables?.claimId === claim.id)) && <p role="status" className="w-full milon-v8-muted">{text("جارٍ تحديث المطالبة...", "Updating claim...")}</p>}
                      {claim.status === "open" && canUpdateClaim && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                          className="counter-action-secondary h-11 text-sm"
                          onClick={() => runAuthorizedWarrantyAction("updateClaim", () => {
                            updateClaimMutation.mutate({
                              id: claim.id,
                              status: "in_progress",
                            });
                          })}
                        >
                          {text("بدء العمل", "Start work")}</Button>
                      )}
                      {/* Show maintenance link if claim has linked maintenance */}
                      {claim.maintenanceId && permissions.maintenanceView && (
                        <Button asChild size="sm" variant="outline" className="counter-action-secondary h-11 text-sm">
                          <Link href={warrantyRepairHref(claim.maintenanceId, claim.id)}>
                            <Wrench className="w-3 h-3 me-1" />
                            {text("عرض الصيانة", "View maintenance")}
                          </Link>
                        </Button>
                      )}
                      {/* Sync button for claims with maintenance that aren't resolved yet */}
                      {claim.maintenanceId && claim.status !== "resolved" && claim.status !== "closed" && canSyncMaintenanceStatus && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                          className="counter-action-secondary h-11 text-sm"
                          onClick={() => runAuthorizedWarrantyAction("syncMaintenanceStatus", () => syncMaintenanceMutation.mutate({ claimId: claim.id }))}
                        >
                          {text("مزامنة الحالة", "Sync status")}</Button>
                      )}
                      {claim.decision === "approved" && claim.status === "in_progress" && canResolveClaim && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending || resolveClaimMutation.isPending}
                          className="h-11 rounded-xl border-[#e2c1aa] text-sm text-[#8e451c] hover:bg-[#fdf6f0]"
                          onClick={() => runAuthorizedWarrantyAction("resolveClaim", () => {
                            setResolutionTarget(claim);
                            setResolutionForm({ resolution: "replaced", inventoryId: "", refundAmount: 0, refundPaymentMethod: "cash", refundReference: "", resolutionNotes: "", resolutionEvidence: "" });
                          })}
                        >
                          {text("حل بالاستبدال/الاسترداد", "Resolve by replacement/refund")}</Button>
                      )}
                      {/* Approve/Reject buttons only for claims without maintenance link */}
                      {(claim.status === "open" || claim.status === "in_progress") && !claim.maintenanceId && canUpdateClaim && (
                        <>
                          <Button
                            size="sm"
                            disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                            className="counter-action-primary min-h-12 text-sm"
                            onClick={() => runAuthorizedWarrantyAction("updateClaim", () => setDecisionTarget({ claim, decision: "approved" }))}
                          >
                            <Wrench className="w-3 h-3 me-1" />
                            {text("موافقة → صيانة", "Approve → maintenance")}</Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={updateClaimMutation.isPending || syncMaintenanceMutation.isPending}
                            className="h-11 rounded-xl text-sm"
                            onClick={() => runAuthorizedWarrantyAction("updateClaim", () => setDecisionTarget({ claim, decision: "rejected" }))}
                          >
                            {text("رفض", "Reject")}</Button>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== EXPIRING SOON TAB ==================== */}
        <TabsContent value="expiring" className="mt-0">
          <CounterPanel title={text("ضمانات تحتاج متابعة", "Warranties to follow up")} className="overflow-hidden">
            {expiringLoading || expiringError ? <QueryState loading={expiringLoading} error={expiringError} onRetry={refetchExpiring} /> : expiringSoon.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد ضمانات تنتهي قريباً", "No warranties expiring soon")}</p>
            </div>
          ) : (
            <div className="counter-table-wrap divide-y divide-[var(--milon-line)]">
              {expiringSoon.map((warranty: any) => {
                const days = daysRemaining(warranty.endDate);
                return (
                  <motion.div
                    key={warranty.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.2 }}
                    className="border-0 border-s-4 border-s-[var(--milon-warning)] p-4 transition-colors hover:bg-[var(--milon-hover)]"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#f8ede4] flex items-center justify-center">
                          <AlertTriangle className="w-5 h-5 text-[#b65422]" />
                        </div>
                        <div className="min-w-0">
                          <button type="button" onClick={() => setSelectedWarranty(warranty)} aria-label={text(uiCopy`عرض تفاصيل ضمان ${warranty.warrantyNumber} للجهاز ${warranty.deviceName}`, `View warranty ${warranty.warrantyNumber} details for ${warranty.deviceName}`)} className="min-h-11 rounded-lg text-start text-base font-semibold break-words hover:text-[var(--milon-action)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--milon-focus)]"><bdi>{warranty.deviceName}</bdi></button>
                          <p className="text-sm text-muted-foreground break-words"><bdi>{warranty.customerName}</bdi> • <bdi dir="ltr">{warranty.customerPhone || "—"}</bdi></p>
                        </div>
                      </div>
                      <div className="text-start">
                        <p className="text-sm font-bold text-[var(--milon-warning)]">{days} {text("يوم", "days")}</p>
                        <p className="text-[0.75rem] text-muted-foreground">{text("تنتهي:", "Expires:")}{warranty.endDate}</p>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
            )}
          </CounterPanel>
        </TabsContent>
        {/* ==================== COST REPORT TAB ==================== */}
        <TabsContent value="costReport" className="mt-0">
          <CounterPanel title={text("تقرير تكاليف الضمان", "Warranty cost report")} className="overflow-hidden">
            {costLoading || costError || !costReport ? <QueryState loading={costLoading} error={costError} onRetry={refetchCosts} /> : (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("إجمالي التكاليف", "Total costs")}</p>
                  <p dir="ltr" className="counter-num text-xl font-bold text-foreground">{(costReport.totals.totalCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("قطع الغيار", "Parts")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.partsCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("العمالة", "Labor")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.laborCost || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
                <div className="counter-summary block p-4">
                  <p className="text-xs text-muted-foreground">{text("متوسط التكلفة/مطالبة", "Average cost per claim")}</p>
                  <p dir="ltr" className="counter-num milon-v8-number text-xl font-bold text-foreground">{(costReport.totals.avgCostPerClaim || 0).toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">IQD</span></p>
                </div>
              </div>

              {/* Monthly Chart */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("التكاليف الشهرية (12 شهر)", "Monthly costs (12 months)")}</h3>
                <div className="h-64">
                  {costReport.monthlyData.some((m: any) => m.totalCost > 0) ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={costReport.monthlyData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="month" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <Tooltip
                          contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", borderRadius: "3px", fontSize: "12px" }}
                          labelStyle={{ color: "var(--foreground)", fontWeight: 600 }}
                        />
                        <Bar dataKey="partsCost" name={text("قطع غيار", "Parts")} stackId="cost" fill="#112b4f" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="laborCost" name={text("عمالة", "Labor")} stackId="cost" fill="#b65422" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                      {text("لا توجد تكاليف مسجلة بعد", "No costs recorded yet")}</div>
                  )}
                </div>
              </div>

              {/* Category Breakdown */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("التكاليف حسب نوع المشكلة", "Costs by issue category")}</h3>
                {Object.keys(costReport.categoryBreakdown).length > 0 ? (
                  <div className="space-y-2">
                    {Object.entries(costReport.categoryBreakdown).sort((a: any, b: any) => b[1].totalCost - a[1].totalCost).map(([category, data]: [string, any]) => (
                      <div key={category} className="flex items-center justify-between border border-[var(--milon-line)] bg-[var(--milon-surface)] p-3 rounded-xl">
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-medium">{problemCategoryLabels[category as ProblemCategory] || category}</span>
                          <Badge variant="outline" className="text-[0.75rem]">{data.count} {text("مطالبة", "claims")}</Badge>
                        </div>
                        <span className="text-sm font-bold"><bdi dir="ltr">{data.totalCost.toLocaleString("en-US")} IQD</bdi></span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">{text("لا توجد بيانات", "No data")}</p>
                )}
              </div>

              {/* Monthly Table */}
              <div className="border border-border bg-card p-5 rounded-xl">
                <h3 className="text-[0.9375rem] font-semibold text-foreground mb-4">{text("تفاصيل شهرية", "Monthly details")}</h3>
                <div className="counter-table-wrap milon-v8-scroll" role="region" tabIndex={0} aria-label={text("تفاصيل شهرية؛ مرر أفقياً لمزيد من الأعمدة", "Monthly details; scroll horizontally for more columns")}>
                  <table className="w-full min-w-[640px] text-base">
                    <caption className="sr-only">{text("تفاصيل تكاليف الضمان الشهرية؛ جميع المبالغ IQD", "Monthly warranty costs; all amounts in IQD")}</caption>
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("الشهر", "Month")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("المطالبات", "Claims")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("مقبولة", "Approved")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("قطع غيار", "Parts")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("عمالة", "Labor")}</th>
                        <th scope="col" className="text-start py-2 px-3 text-muted-foreground font-medium">{text("الإجمالي", "Total")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {costReport.monthlyData.map((m: any, i: number) => (
                        <tr key={i} className="border-b border-[var(--milon-line)] hover:bg-[var(--milon-hover)]">
                          <td className="counter-num py-2.5 px-3 font-medium">{m.month} {m.year}</td>
                          <td className="counter-num py-2.5 px-3">{m.claimsCount}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.approvedCount}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.partsCost.toLocaleString("en-US")}</td>
                          <td className="counter-num py-2.5 px-3 text-foreground">{m.laborCost.toLocaleString("en-US")}</td>
                          <td className="counter-num py-2.5 px-3 font-bold">{m.totalCost.toLocaleString("en-US")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            )}
          </CounterPanel>
        </TabsContent>

        {/* ==================== PROBLEMATIC DEVICES TAB ==================== */}
        <TabsContent value="problematic" className="mt-0">
          <CounterPanel title={text("الأجهزة الأكثر تكراراً في المطالبات", "Devices with recurring claims")} className="overflow-hidden">
            {devicesLoading || devicesError ? <QueryState loading={devicesLoading} error={devicesError} onRetry={refetchDevices} /> : problematicDevices.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">{text("لا توجد أجهزة بمشاكل متكررة", "No devices with recurring issues")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground mb-4">{text("الأجهزة التي تعود بأكثر مطالبات ضمان - فكّر في تجنب شرائها مستقبلاً", "Devices with the most warranty claims — consider this record when making future purchases")}</p>
              {problematicDevices.map((device: any, idx: number) => (
                <motion.div
                  key={idx}
                  initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={reducedMotion ? { duration: 0 } : { delay: idx * 0.03 }}
                  className="counter-summary block p-4"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold ${
                        idx === 0 ? "bg-red-500/10 text-red-500" : idx === 1 ? "bg-[#f8ede4] text-[#b65422]" : idx === 2 ? "bg-[#f8ede4] text-[#b65422]" : "bg-muted text-muted-foreground"
                      }`}>
                        #{idx + 1}
                      </div>
                      <div>
                        <p className="font-semibold text-sm">{device.deviceName}</p>
                        <p className="text-xs text-muted-foreground">{device.deviceModel || "—"}</p>
                      </div>
                    </div>
                    <div className="text-start">
                      <p className="text-sm font-bold text-red-500">{device.claimsCount} {text("مطالبة", "claims")}</p>
                      <p className="text-[0.75rem] text-muted-foreground">{device.approvedCount} {text("مقبولة", "Approved")}</p>
                    </div>
                  </div>
                  {/* Problem categories */}
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(device.categories).sort((a: any, b: any) => b[1] - a[1]).map(([cat, count]: [string, any]) => (
                      <Badge key={cat} variant="outline" className="text-[0.75rem] bg-muted/50">
                        {problemCategoryLabels[cat as ProblemCategory] || cat}: {count}
                      </Badge>
                    ))}
                  </div>
                  {device.totalCost > 0 && (
                    <p className="text-xs text-muted-foreground mt-2">{text("إجمالي التكلفة:", "Total cost:")}<span className="font-medium text-foreground">{device.totalCost.toLocaleString("en-US")} IQD</span></p>
                  )}
                </motion.div>
              ))}
            </div>
            )}
          </CounterPanel>
        </TabsContent>
      </Tabs></>}

      {decisionTarget && <WarrantyClaimDecisionReview
        key={`${decisionTarget.claim.id}-${decisionTarget.decision}`}
        claim={decisionTarget.claim}
        decision={decisionTarget.decision}
        onClose={() => setDecisionTarget(null)}
        onSubmit={async (payload) => {
          if (!canRunWarrantyAction(permissions, "updateClaim")) throw new Error(text("لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء.", "You don't have the required permission to perform this action."));
          await updateClaimMutation.mutateAsync(payload);
        }}
      />}

      <Dialog open={Boolean(resolutionTarget)} onOpenChange={(open) => { if (!open && !resolveClaimMutation.isPending) setResolutionTarget(null); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="milon-v8-dialog-body max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#b65422]" />
              {text("حل مطالبة الضمان", "Resolve warranty claim")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5">
            <div className="rounded-xl border border-[#e2c1aa] bg-[#fdf6f0] p-3 text-sm text-[#6b3518]">
              {text("الاستبدال أو الاسترداد حل بديل لمسار الإصلاح. إذا كانت المطالبة مرتبطة بصيانة نشطة، ألغِ الصيانة أولاً بسبب موثق كي تُعاد الحجوزات والقطع بصورة صحيحة.", "Replacement or refund is an alternative to repair. If active maintenance is linked, cancel it first with a documented reason so reservations and parts are returned correctly.")}</div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" aria-pressed={resolutionForm.resolution === "replaced"} onClick={() => setResolutionForm((current) => ({ ...current, resolution: "replaced" }))} className={`rounded-xl border p-4 text-start transition-colors ${resolutionForm.resolution === "replaced" ? "border-primary bg-[var(--milon-selected)]" : "hover:bg-[var(--milon-hover)]"}`}>
                <Smartphone className="mb-2 h-5 w-5 text-primary" />
                <p className="font-semibold">{text("استبدال من المخزون", "Replacement from inventory")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{text("صرف جهاز أو ملحق فعلي وتثبيت كلفته المصدرية", "Issue an actual device or accessory and record its source cost")}</p>
              </button>
              <button type="button" aria-pressed={resolutionForm.resolution === "refunded"} onClick={() => setResolutionForm((current) => ({ ...current, resolution: "refunded" }))} className={`rounded-xl border p-4 text-start transition-colors ${resolutionForm.resolution === "refunded" ? "border-[#b65422] bg-[#fdf6f0]" : "hover:bg-[var(--milon-hover)]"}`}>
                <TrendingDown className="mb-2 h-5 w-5 text-[#8e451c]" />
                <p className="font-semibold">{text("استرداد مالي", "Financial refund")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{text("مصروف قاصة وقيد يومية ضمن سقف أصل البيع", "Cash-register expense and journal entry within the original sale limit")}</p>
              </button>
            </div>

            {resolutionForm.resolution === "replaced" ? (
              <div>
                <label htmlFor="warranty-resolution-inventory" className="mb-1.5 block text-sm font-medium">{text("صنف الاستبدال", "Replacement item")}</label>
                <Select value={resolutionForm.inventoryId || "none"} onValueChange={(value) => setResolutionForm((current) => ({ ...current, inventoryId: value === "none" ? "" : value }))}>
                  <SelectTrigger id="warranty-resolution-inventory" className="h-11"><SelectValue placeholder={text("اختر من مخزون المتجر", "Choose from store inventory")} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{text("اختر الصنف", "Choose an item")}</SelectItem>
                    {replacementInventory.map((item: any) => <SelectItem key={item.id} value={item.id}>{item.name}{item.model ? ` — ${item.model}` : ""}{item.imei ? ` · ${item.imei}` : ""} · {text("متاح", "Available")} {Number(item.availableQuantity || 0)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#e2c1aa] bg-[#fdf6f0] px-3 py-2 text-sm text-[#6b3518] sm:col-span-2">{text("الاسترداد المباشر مخصص للبيع النقدي أو الإلكتروني المحصل. البيع الآجل أو الأقساط أو التوصيل يُسوّى من مسار إرجاع البيع حتى لا يُصرف مبلغ غير محصل.", "Direct refunds apply to collected cash or electronic sales. Credit, installment or delivery sales are settled through the sale-return workflow to avoid refunding an uncollected amount.")}</div>
                <div><label htmlFor="warranty-refund-amount" className="mb-1.5 block text-sm font-medium">{text("مبلغ الاسترداد د.ع", "Refund amount (IQD)")}</label><Input id="warranty-refund-amount" name="warrantyRefundAmount" type="number" min={1} value={resolutionForm.refundAmount || ""} onChange={(event) => setResolutionForm((current) => ({ ...current, refundAmount: Number(event.target.value) || 0 }))} /></div>
                <div><label htmlFor="warranty-refund-method" className="mb-1.5 block text-sm font-medium">{text("طريقة الاسترداد", "Refund method")}</label><Select value={resolutionForm.refundPaymentMethod} onValueChange={(value: "cash" | "electronic") => setResolutionForm((current) => ({ ...current, refundPaymentMethod: value }))}><SelectTrigger id="warranty-refund-method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="cash">{text("نقدي من القاصة", "Cash from register")}</SelectItem><SelectItem value="electronic">{text("إلكتروني", "Electronic")}</SelectItem></SelectContent></Select></div>
                <div className="sm:col-span-2"><label htmlFor="warranty-refund-reference" className="mb-1.5 block text-sm font-medium">{text("المرجع", "Reference")}</label><Input id="warranty-refund-reference" name="warrantyRefundReference" value={resolutionForm.refundReference} onChange={(event) => setResolutionForm((current) => ({ ...current, refundReference: event.target.value }))} placeholder={resolutionForm.refundPaymentMethod === "electronic" ? text("مرجع التحويل مطلوب", "Transfer reference required") : text("مرجع سند الصرف اختياري", "Expense voucher reference (optional)")} /></div>
              </div>
            )}

            <div><label htmlFor="warranty-resolution-notes" className="mb-1.5 block text-sm font-medium">{text("تفاصيل الحل", "Resolution details")}</label><Textarea id="warranty-resolution-notes" name="warrantyResolutionNotes" className="min-h-24" value={resolutionForm.resolutionNotes} onChange={(event) => setResolutionForm((current) => ({ ...current, resolutionNotes: event.target.value }))} placeholder={text("لماذا اختير هذا الحل وما الذي سُلّم للزبون؟", "Why was this resolution chosen and what was handed to the customer?")} /></div>
            <div><label htmlFor="warranty-resolution-evidence" className="mb-1.5 block text-sm font-medium">{text("دليل موافقة/استلام الزبون", "Customer approval/receipt evidence")}</label><Textarea id="warranty-resolution-evidence" name="warrantyResolutionEvidence" className="min-h-20" value={resolutionForm.resolutionEvidence} onChange={(event) => setResolutionForm((current) => ({ ...current, resolutionEvidence: event.target.value }))} placeholder={text("رقم سند، رسالة موثقة، أو وصف الإقرار الموقع", "Voucher number, documented message or signed acknowledgment description")} /></div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setResolutionTarget(null)} disabled={resolveClaimMutation.isPending}>{text("تراجع", "Cancel")}</Button>
              <Button
                onClick={() => runAuthorizedWarrantyAction("resolveClaim", () => {
                  if (!resolutionTarget) return;
                  resolveClaimMutation.mutate({
                    id: resolutionTarget.id,
                    resolution: resolutionForm.resolution,
                    resolutionNotes: resolutionForm.resolutionNotes,
                    resolutionEvidence: resolutionForm.resolutionEvidence,
                    ...(resolutionForm.resolution === "replaced" ? { inventoryId: resolutionForm.inventoryId } : { refundAmount: resolutionForm.refundAmount, refundPaymentMethod: resolutionForm.refundPaymentMethod, refundReference: resolutionForm.refundReference || undefined }),
                  });
                })}
                disabled={resolveClaimMutation.isPending || resolutionForm.resolutionNotes.trim().length < 3 || resolutionForm.resolutionEvidence.trim().length < 3 || (resolutionForm.resolution === "replaced" ? !resolutionForm.inventoryId : resolutionForm.refundAmount < 1 || (resolutionForm.refundPaymentMethod === "electronic" && resolutionForm.refundReference.trim().length < 3))}
              >
                {resolveClaimMutation.isPending ? text("جاري الاعتماد...", "Confirming...") : resolutionForm.resolution === "replaced" ? text("اعتماد الاستبدال", "Confirm replacement") : text("اعتماد الاسترداد", "Confirm refund")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== EXTEND WARRANTY DIALOG ==================== */}
      <Dialog open={showExtendDialog} onOpenChange={setShowExtendDialog}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-sm milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarPlus className="w-5 h-5 text-primary" />
              {text("تمديد الضمان", "Extend warranty")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <label htmlFor="warranty-extend-days" className="text-sm font-medium text-foreground mb-1.5 block">{text("عدد الأيام الإضافية", "Additional days")}</label>
              <RequiredServiceSelect
                id="warranty-extend-days"
                label={text("عدد الأيام الإضافية", "Additional days")}
                className="min-h-12 text-base"
                options={durationOptions.map(opt => ({ value: String(opt.value), label: opt.label }))}
                value={String(extendDays)}
                onValueChange={(v) => setExtendDays(Number(v))}
              />
            </div>
            <div>
              <label htmlFor="warranty-extend-reason" className="text-sm font-medium text-foreground mb-1.5 block">{text("سبب التمديد", "Extension reason")}</label>
              <Input
                id="warranty-extend-reason"
                name="warrantyExtendReason"
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                placeholder={text("اكتب سبباً واضحاً لا يقل عن 5 أحرف", "Enter a clear reason of at least 5 characters")}
                className="h-12 rounded-xl"
              />
            </div>
            <Button
              onClick={() => runAuthorizedWarrantyAction("extendWarranty", () => {
                if (selectedWarranty && Number.isInteger(extendDays) && extendDays > 0 && extendReason.trim().length >= 5) {
                  extendMutation.mutate({
                    warrantyId: selectedWarranty.id,
                    additionalDays: extendDays,
                    reason: extendReason.trim(),
                  });
                }
              })}
              disabled={extendMutation.isPending || extendReason.trim().length < 5 || !Number.isInteger(extendDays) || extendDays < 1}
              className="counter-action-primary min-h-12 w-full"
            >
              {extendMutation.isPending ? text("جاري التمديد...", "Extending...") : text(uiCopy`تمديد +${extendDays} يوم`, `Extend +${extendDays} days`)}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== WARRANTY DETAIL DIALOG ==================== */}
      <Dialog open={!!selectedWarranty} onOpenChange={open => { if (!open) { setSelectedWarranty(null); onDismiss?.(); } }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg max-h-[85dvh] overflow-y-auto milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              {text("تفاصيل الضمان", "Warranty details")}</DialogTitle>
          </DialogHeader>
          {selectedWarranty && (
            <div className="space-y-4">
              {/* Warranty Info */}
              <div className="bg-muted/50 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-mono text-muted-foreground"><bdi>{selectedWarranty.warrantyNumber}</bdi></span>
                  <StatusBadge status={selectedWarranty.status} />
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الجهاز", "Device")}</p>
                    <p className="font-medium">{selectedWarranty.deviceName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الموديل", "Model")}</p>
                    <p className="font-medium">{selectedWarranty.deviceModel || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">IMEI</p>
                    <p className="font-mono text-xs"><bdi dir="ltr">{selectedWarranty.deviceImei || "—"}</bdi></p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("اللون", "Color")}</p>
                    <p className="font-medium">{selectedWarranty.deviceColor || "—"}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("العميل", "Customer")}</p>
                    <p className="font-medium">{selectedWarranty.customerName}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("الهاتف", "Phone")}</p>
                    <p className="font-medium"><bdi dir="ltr">{selectedWarranty.customerPhone || "—"}</bdi></p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("نوع الضمان", "Warranty type")}</p>
                    <p className="font-medium">{warrantyTypeLabels[selectedWarranty.warrantyType as WarrantyType]}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("المدة", "Duration")}</p>
                    <p className="font-medium">{selectedWarranty.durationDays} {text("يوم", "days")}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("تاريخ البدء", "Start date")}</p>
                    <p className="font-medium">{selectedWarranty.startDate}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">{text("تاريخ الانتهاء", "End date")}</p>
                    <p className="font-medium">{selectedWarranty.endDate}</p>
                  </div>
                </div>
                <p className="milon-v8-muted">{text("الشروط والاستثناءات القانونية متاحة بالعربية.", "Legal conditions and exclusions are available in Arabic.")}</p>
                {selectedWarranty.conditions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">{text("الشروط", "Conditions")}</p>
                    <p lang="ar" dir="rtl" className="text-sm whitespace-pre-wrap break-words">{selectedWarranty.conditions}</p>
                  </div>
                )}
                {selectedWarranty.exclusions && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">{text("الاستثناءات", "Exclusions")}</p>
                    <p lang="ar" dir="rtl" className="text-sm text-[var(--milon-danger)] whitespace-pre-wrap break-words">{selectedWarranty.exclusions}</p>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-2">
                <WarrantyCard warranty={selectedWarranty} />
              {selectedWarranty.status === "active" && (
                  <>
                    {canExtendWarranty && <Button
                      className="counter-action-primary min-h-12 gap-2 text-sm"
                      onClick={() => runAuthorizedWarrantyAction("extendWarranty", () => setShowExtendDialog(true))}
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      {text("تمديد", "Extend")}</Button>}
                    {canCreateClaim && <Button
                      className="counter-action-secondary min-h-11 text-sm gap-2"
                      onClick={() => runAuthorizedWarrantyAction("createClaim", () => setShowCreateClaim(true))}
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      {text("مطالبة", "claims")}</Button>}
                    {canVoidWarranty && <Button
                      variant="destructive"
                      className="h-11 rounded-xl gap-2 text-sm"
                      onClick={() => runAuthorizedWarrantyAction("voidWarranty", () => {
                        setVoidReason("");
                        setShowVoidDialog(true);
                      })}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {text("إلغاء", "Void")}</Button>}
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showVoidDialog} onOpenChange={setShowVoidDialog}>
        <DialogContent className="max-w-md milon-v8-dialog-body" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <XCircle className="h-5 w-5" />
              {text("إبطال الضمان", "Void warranty")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {text("سيبقى سجل الضمان محفوظاً للتدقيق، ولن يمكن فتح مطالبة جديدة عليه بعد الإبطال.", "The warranty record remains available for audit. No new claim can be opened after it is voided.")}</p>
            <div className="space-y-2">
              <label htmlFor="warranty-void-reason" className="text-sm font-medium">{text("سبب الإبطال", "Voiding reason")}</label>
              <Textarea
                id="warranty-void-reason"
                name="warrantyVoidReason"
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                placeholder={text("اكتب سبباً واضحاً لا يقل عن 5 أحرف", "Enter a clear reason of at least 5 characters")}
                className="min-h-24"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowVoidDialog(false)}>{text("تراجع", "Cancel")}</Button>
              <Button
                variant="destructive"
                disabled={!selectedWarranty || voidReason.trim().length < 5 || voidWarrantyMutation.isPending}
                onClick={() => runAuthorizedWarrantyAction("voidWarranty", () => {
                  if (selectedWarranty) voidWarrantyMutation.mutate({ id: selectedWarranty.id, reason: voidReason.trim() });
                })}
              >
                {voidWarrantyMutation.isPending ? text("جارٍ الإبطال...", "Voiding...") : text("تأكيد الإبطال", "Confirm voiding")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE CLAIM DIALOG ==================== */}
      <Dialog open={showCreateClaim} onOpenChange={(open) => { if (!createClaimMutation.isPending) setShowCreateClaim(open); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-md milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wrench className="w-5 h-5 text-primary" />
              {text("تسجيل مطالبة ضمان", "Register warranty claim")}</DialogTitle>
          </DialogHeader>
          <CreateClaimForm
            warrantyId={selectedWarranty?.id}
            onSubmit={(data) => runAuthorizedWarrantyAction("createClaim", () => createClaimMutation.mutate(data))}
            isLoading={createClaimMutation.isPending}
            errorMessage={createClaimMutation.error?.message}
          />
        </DialogContent>
      </Dialog>

      {/* ==================== CREATE WARRANTY DIALOG ==================== */}
      <Dialog open={showCreateWarranty} onOpenChange={(open) => { if (!createWarrantyMutation.isPending) setShowCreateWarranty(open); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg max-h-[85dvh] overflow-y-auto milon-v8-dialog-body">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              {text("إنشاء ضمان جديد", "Create warranty")}</DialogTitle>
          </DialogHeader>
          <CreateWarrantyForm
            onSubmit={(data) => runAuthorizedWarrantyAction("createWarranty", () => createWarrantyMutation.mutate(data))}
            isLoading={createWarrantyMutation.isPending}
            errorMessage={createWarrantyMutation.error?.message}
          />
        </DialogContent>
      </Dialog>
    </CounterPage>
    </div>
  );
}

// ============ CREATE CLAIM FORM ============
export function CreateClaimForm({ warrantyId, onSubmit, isLoading, errorMessage }: { warrantyId: string; onSubmit: (data: any) => void; isLoading: boolean; errorMessage?: string }) {
  const { text } = useWorkspaceLanguage();
  const { language } = useWorkspaceLanguage();
  const problemCategoryLabels = language === "ar" ? PROBLEM_CATEGORY_LABELS : PROBLEM_CATEGORY_EN;
  const [problemDescription, setProblemDescription] = useState("");
  const [problemCategory, setProblemCategory] = useState<ProblemCategory>("screen");
  const [technicianName, setTechnicianName] = useState("");
  useWorkspaceLeaveGuard(Boolean(problemDescription.trim() || technicianName.trim()), text("لديك مطالبة غير محفوظة. مغادرة الصفحة؟", "You have an unsaved claim. Leave this page?"));
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setSubmitted(true);
    if (!problemDescription.trim() || !(problemCategory in PROBLEM_CATEGORY_LABELS)) {
      toast.error(text("يرجى وصف المشكلة", "Please describe the issue"));
      return;
    }
    onSubmit({
      warrantyId,
      problemDescription,
      problemCategory,
      technicianName: technicianName || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isLoading}>
      <fieldset disabled={isLoading} className="space-y-4 min-w-0">
      <div>
        <label htmlFor="warranty-problem-category" className="text-sm font-medium text-foreground mb-1.5 block">{text("تصنيف المشكلة", "Issue category")}</label>
        <RequiredServiceSelect
                id="warranty-problem-category"
                label={text("تصنيف المشكلة", "Issue category")}
                className="min-h-12 text-base"
          options={Object.entries(problemCategoryLabels).map(([key, label]) => ({ value: key, label }))}
          value={problemCategory}
          onValueChange={(v) => setProblemCategory(v as ProblemCategory)}
        />
      </div>
      <div>
        <label htmlFor="warranty-claim-problem" className="text-sm font-medium text-foreground mb-1.5 block">{text("وصف المشكلة", "Issue description")}</label>
        <Textarea
          id="warranty-claim-problem"
          aria-invalid={submitted && !problemDescription.trim()}
          aria-describedby={submitted && !problemDescription.trim() ? "warranty-claim-problem-error" : undefined}
          value={problemDescription}
          onChange={(e) => setProblemDescription(e.target.value)}
          placeholder={text("اشرح المشكلة بالتفصيل...", "Describe the issue in detail...")}
          className="min-h-[100px] rounded-xl"
        />
        {submitted && !problemDescription.trim() && <p id="warranty-claim-problem-error" role="alert" className="text-sm text-[var(--milon-danger)] mt-2">{text("يرجى وصف المشكلة", "Please describe the issue")}</p>}
      </div>
      <div>
        <label htmlFor="warranty-claim-technician" className="text-sm font-medium text-foreground mb-1.5 block">{text("الفني المسؤول (اختياري)", "Assigned technician (optional)")}</label>
        <Input
          id="warranty-claim-technician"
          value={technicianName}
          onChange={(e) => setTechnicianName(e.target.value)}
          placeholder={text("اسم الفني", "Technician name")}
          className="h-12 rounded-xl"
        />
      </div>
      {errorMessage && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{errorMessage}</p>}
      <Button type="submit" disabled={isLoading || !(problemCategory in PROBLEM_CATEGORY_LABELS)} className="counter-action-primary min-h-12 w-full">
        {isLoading ? text("جاري التسجيل...", "Registering...") : text("تسجيل المطالبة", "Register claim")}
      </Button>
      </fieldset>
    </form>
  );
}

// ============ CREATE WARRANTY FORM ============
export function CreateWarrantyForm({ onSubmit, isLoading, errorMessage }: { onSubmit: (data: any) => void; isLoading: boolean; errorMessage?: string }) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { language } = useWorkspaceLanguage();
  const warrantyTypeLabels = language === "ar" ? WARRANTY_TYPE_LABELS : WARRANTY_TYPE_EN;
  const durationOptions = DURATION_OPTIONS.map((option, index) => ({ ...option, label: text(option.label, DURATION_EN[index]) }));
  const [saleId, setSaleId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [deviceModel, setDeviceModel] = useState("");
  const [deviceColor, setDeviceColor] = useState("");
  const [deviceImei, setDeviceImei] = useState("");
  const [deviceStorage, setDeviceStorage] = useState("");
  const [warrantyType, setWarrantyType] = useState<WarrantyType>("comprehensive");
  const [durationDays, setDurationDays] = useState(30);
  const [startDate, setStartDate] = useState(businessDate());
  const [conditions, setConditions] = useState("");
  const [exclusions, setExclusions] = useState("لا تشمل: السقوط، الماء، الكسر، فتح الجهاز من جهة غير معتمدة");
  const [submitted, setSubmitted] = useState(false);

  // Search recent sales to auto-fill
  useWorkspaceLeaveGuard(Boolean(customerName.trim() || deviceName.trim()), text("لديك ضمان غير محفوظ. مغادرة الصفحة؟", "You have an unsaved warranty. Leave this page?"));
  const [saleSearch, setSaleSearch] = useState("");
  const { data: salesListResponse } = trpc.sales.list.useQuery();
  const salesList: any[] = useMemo(() => {
    if (!salesListResponse) return [];
    if ('items' in salesListResponse) return (salesListResponse as any).items;
    return salesListResponse as any[];
  }, [salesListResponse]);

  const filteredSales = useMemo(() => {
    if (!saleSearch) return salesList.slice(0, 10);
    const q = saleSearch.toLowerCase();
    return salesList.filter((s: any) =>
      s.customerName?.toLowerCase().includes(q) ||
      s.invoiceNumber?.toLowerCase().includes(q) ||
      s.items?.some((item: any) => item.imei?.includes(q) || item.name?.toLowerCase().includes(q))
    ).slice(0, 10);
  }, [salesList, saleSearch]);

  const selectSale = (sale: any) => {
    setSaleId(sale.id);
    setCustomerName(sale.customerName || "");
    setCustomerPhone(sale.customerPhone || "");
    setStartDate(sale.saleDate || businessDate());
    // Auto-fill from first phone item
    const phoneItem = sale.items?.find((i: any) => i.productType === "phone") || sale.items?.[0];
    if (phoneItem) {
      setDeviceName(phoneItem.name || "");
      setDeviceModel(phoneItem.model || "");
      setDeviceColor(phoneItem.color || "");
      setDeviceImei(phoneItem.imei || "");
      setDeviceStorage(phoneItem.storage || "");
    }
    // Auto-fill warranty days from sale
    if (sale.warrantyDays && sale.warrantyDays > 0) {
      setDurationDays(sale.warrantyDays);
    }
    setSaleSearch("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setSubmitted(true);
    if (!customerName.trim() || !deviceName.trim() || !(warrantyType in WARRANTY_TYPE_LABELS) || !Number.isInteger(durationDays) || durationDays < 1) {
      toast.error(text("يرجى ملء الحقول المطلوبة", "Please fill in the required fields"));
      return;
    }
    onSubmit({
      saleId: saleId || `manual-${Date.now()}`,
      customerName,
      customerPhone: customerPhone || undefined,
      deviceName,
      deviceModel: deviceModel || undefined,
      deviceColor: deviceColor || undefined,
      deviceImei: deviceImei || undefined,
      deviceStorage: deviceStorage || undefined,
      warrantyType,
      startDate,
      durationDays,
      conditions: conditions || undefined,
      exclusions: exclusions || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isLoading}>
      <fieldset disabled={isLoading} className="space-y-4 min-w-0">
      {/* Sale Search */}
      <div>
        <label htmlFor="warranty-sale-search" className="text-sm font-medium text-foreground mb-1.5 block">{text("ربط بعملية بيع (اختياري)", "Link a sale (optional)")}</label>
        <Input id="warranty-sale-search"
          value={saleSearch}
          onChange={(e) => setSaleSearch(e.target.value)}
          placeholder={text("ابحث بالفاتورة، اسم العميل، أو IMEI...", "Search by invoice, customer name or IMEI...")}
          className="h-12 rounded-xl"
        />
        {saleSearch && filteredSales.length > 0 && (
          <div className="mt-1 bg-card border border-border rounded-xl max-h-[150px] overflow-y-auto">
            {filteredSales.map((sale: any) => (
              <button
                key={sale.id}
                type="button"
                className="block w-full border-b border-border p-2 text-start text-sm last:border-0 hover:bg-[var(--milon-hover)]"
                onClick={() => selectSale(sale)}
              >
                <span className="font-mono text-xs text-muted-foreground">{sale.invoiceNumber}</span>
                <span className="mx-2">•</span>
                <span>{sale.customerName}</span>
                <span className="mx-2">•</span>
                <span className="text-xs text-muted-foreground">{formatDate(sale.saleDate)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {saleId && <p className="milon-v8-muted">{text("مرجع البيع المختار", "Selected sale reference")}: <bdi>{salesList.find((sale: any) => sale.id === saleId)?.invoiceNumber || saleId}</bdi></p>}

      {/* Customer Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-customer-name" className="text-sm font-medium text-foreground mb-1.5 block">{text("اسم العميل *", "Customer name *")}</label>
          <Input id="warranty-customer-name" aria-invalid={submitted && !customerName.trim()} aria-describedby={submitted && !customerName.trim() ? "warranty-required-error" : undefined} value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="h-12 rounded-xl" required />
        </div>
        <div>
          <label htmlFor="warranty-customer-phone" className="text-sm font-medium text-foreground mb-1.5 block">{text("رقم الهاتف", "Phone number")}</label>
          <Input id="warranty-customer-phone" dir="ltr" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Device Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-device-name" className="text-sm font-medium text-foreground mb-1.5 block">{text("اسم الجهاز *", "Device name *")}</label>
          <Input id="warranty-device-name" aria-invalid={submitted && !deviceName.trim()} aria-describedby={submitted && !deviceName.trim() ? "warranty-required-error" : undefined} value={deviceName} onChange={(e) => setDeviceName(e.target.value)} className="h-12 rounded-xl" required />
        </div>
        <div>
          <label htmlFor="warranty-device-model" className="text-sm font-medium text-foreground mb-1.5 block">{text("الموديل", "Model")}</label>
          <Input id="warranty-device-model" value={deviceModel} onChange={(e) => setDeviceModel(e.target.value)} className="h-12 rounded-xl" />
        </div>
        <div>
          <label htmlFor="warranty-device-imei" className="text-sm font-medium text-foreground mb-1.5 block">IMEI</label>
          <Input id="warranty-device-imei" dir="ltr" value={deviceImei} onChange={(e) => setDeviceImei(e.target.value)} className="h-12 rounded-xl font-mono" />
        </div>
        <div>
          <label htmlFor="warranty-device-color" className="text-sm font-medium text-foreground mb-1.5 block">{text("اللون", "Color")}</label>
          <Input id="warranty-device-color" value={deviceColor} onChange={(e) => setDeviceColor(e.target.value)} className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Warranty Details */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-type" className="text-sm font-medium text-foreground mb-1.5 block">{text("نوع الضمان", "Warranty type")}</label>
          <RequiredServiceSelect
                id="warranty-type"
                label={text("نوع الضمان", "Warranty type")}
                className="min-h-12 text-base"
            options={Object.entries(warrantyTypeLabels).map(([key, label]) => ({ value: key, label }))}
            value={warrantyType}
            onValueChange={(v) => setWarrantyType(v as WarrantyType)}
          />
        </div>
        <div>
          <label htmlFor="warranty-duration" className="text-sm font-medium text-foreground mb-1.5 block">{text("مدة الضمان", "Warranty duration")}</label>
          <RequiredServiceSelect
                id="warranty-duration"
                label={text("مدة الضمان", "Warranty duration")}
                className="min-h-12 text-base"
            options={durationOptions.map(opt => ({ value: String(opt.value), label: opt.label }))}
            value={String(durationDays)}
            onValueChange={(v) => setDurationDays(Number(v))}
          />
        </div>
        <div>
          <label htmlFor="warranty-start-date" className="text-sm font-medium text-foreground mb-1.5 block">{text("تاريخ البدء", "Start date")}</label>
          <Input id="warranty-start-date" dir="ltr" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-12 rounded-xl" />
        </div>
        <div>
          <label htmlFor="warranty-device-storage" className="text-sm font-medium text-foreground mb-1.5 block">{text("التخزين", "Storage")}</label>
          <Input id="warranty-device-storage" dir="ltr" value={deviceStorage} onChange={(e) => setDeviceStorage(e.target.value)} placeholder="128GB" className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Conditions */}
      <div>
        <label htmlFor="warranty-conditions" className="text-sm font-medium text-foreground mb-1.5 block">{text("الشروط", "Conditions")}</label>
        <Textarea id="warranty-conditions" lang="ar" dir="rtl" value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder={uiCopy("ما تشمله الضمان...")} className="min-h-[60px] rounded-xl" />
      </div>
      <div>
        <label htmlFor="warranty-exclusions" className="text-sm font-medium text-foreground mb-1.5 block">{text("الاستثناءات", "Exclusions")}</label>
        <Textarea id="warranty-exclusions" lang="ar" dir="rtl" value={exclusions} onChange={(e) => setExclusions(e.target.value)} className="min-h-[60px] rounded-xl" />
      </div>

      <p className="milon-v8-muted">{text("الشروط والاستثناءات القانونية متاحة بالعربية.", "Legal conditions and exclusions are available in Arabic.")}</p>
      {submitted && (!customerName.trim() || !deviceName.trim()) && <p role="alert" id="warranty-required-error" className="text-sm text-[var(--milon-danger)]">{text("يرجى ملء الحقول المطلوبة", "Please fill in the required fields")}</p>}
      {errorMessage && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{errorMessage}</p>}
      <Button type="submit" disabled={isLoading || !(warrantyType in WARRANTY_TYPE_LABELS) || !Number.isInteger(durationDays) || durationDays < 1} className="counter-action-primary min-h-12 w-full">
        {isLoading ? text("جاري الإنشاء...", "Creating...") : text("إنشاء الضمان", "Create warranty")}
      </Button>
      </fieldset>
    </form>
  );
}
