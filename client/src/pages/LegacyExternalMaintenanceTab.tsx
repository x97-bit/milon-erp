import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
/**
 * ExternalMaintenanceTab - Customer Device Reception (استلام أجهزة)
 * Repair services for external customers (Profit Center)
 */
import { ServiceAlertDialogContent as AlertDialogContent, validServiceRecordId } from "@/components/maintenance/ServiceNavigation";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import React, { useState, useMemo, useEffect, useRef } from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useMaintenanceLocalDraft } from "@/components/maintenance/MaintenanceLocalLeaveGuard";
import { ServiceUnsavedChangesDialog as UnsavedChangesDialog } from "@/components/maintenance/ServiceUnsavedChangesDialog";
import { Link } from "wouter";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { TableSkeleton } from "@/components/TableSkeleton";
import { SortableHeader, useTableSort } from "@/components/SortableHeader";
import { Button } from "@/components/ui/button";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  Wrench,
  Package,
  Search,
  CheckCircle,
  Clock,
  RotateCcw,
  Eye,
  Edit,
  Calendar,
  User,
  FileText,
  DollarSign,
  ChevronDown,
  ChevronUp,
  Smartphone,
  Hash,
  Building2,
  X,
  Save,
  AlertCircle,
  Plus,
  Truck,
  TrendingUp,
  Phone,
  Trash2,
  Printer,
  Receipt,
  LayoutGrid,
  LayoutList,
  CheckCheck,
  ExternalLink,
  Camera,
  ShieldCheck,
  MessageCircle,
  ClipboardCheck,
} from "lucide-react";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import {
  generateIntakeReceipt,
  generateGroupedIntakeReceipt,
  generateDeliveryReceipt,
  generateGroupedDeliveryReceipt,
  generateInternalInvoice,
} from "@/utils/maintenanceInvoiceTemplates";
import { DataPagination } from "@/components/DataPagination";
import { CustomerAutocomplete } from "@/components/CustomerAutocomplete";
import { getMaintenanceDeadlineState } from "@/lib/maintenanceDeadline";
import { MaintenanceWorkTimer } from "@/components/maintenance/MaintenanceWorkTimer";
import { usePermissions } from "@/hooks/usePermissions";
import { MaintenanceIntakeChecklist } from "@/components/maintenance/MaintenanceIntakeChecklist";
import { MaintenanceDiagnosisEstimatePanel, type MaintenanceDiagnosisIntake } from "@/components/maintenance/MaintenanceDiagnosisEstimatePanel";
import { maintenanceWorkflowCue, type WorkflowCueTone } from "@/lib/maintenanceDiagnosis";
import { MaintenancePartsQaPanel } from "@/components/maintenance/MaintenancePartsQaPanel";
import { MaintenanceEngagementPanel } from "@/components/maintenance/MaintenanceEngagementPanel";
import { MaintenanceCancellationParts, useCancellationPartConfirmation } from "@/components/maintenance/MaintenanceCancellationParts";
import { MaintenanceFinancialPanel } from "@/components/maintenance/MaintenanceFinancialPanel";
import { MaintenanceSlaPanel } from "@/components/maintenance/MaintenanceSlaPanel";
import { MaintenanceKpiCard, MaintenanceListState, MaintenanceQueueHeader, maintenanceHeaderActionClass, maintenanceHeaderBadgeClass } from "@/components/maintenance/MaintenanceWorkspaceUi";
import { businessDate } from "@shared/businessDate";
import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";

const parseIntakeAccessories = (value: string) => value.split(/[,،\n]/).map(item => item.trim()).filter(Boolean).slice(0, 20);

const readImageAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
  reader.onerror = () => reject(new Error("تعذر قراءة صورة الاستلام"));
  reader.readAsDataURL(file);
});

function InspectionValue({ label, value }: { label: string; value: string }) {
  return <div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-semibold text-foreground">{value}</p></div>;
}

function CheckSummary({ label, checked }: { label: string; checked: boolean }) {
  const uiCopy = useDisplayCopy();
  return <div className={`flex items-center justify-between rounded-xl border px-3 py-2 ${checked ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}><span>{label}</span><span className="font-semibold">{checked ? uiCopy("مؤكد") : uiCopy("غير مؤكد")}</span></div>;
}

/** What the diagnosis/estimate dialog needs from a queue row; the dialog refreshes live status itself. */
type WorkflowTarget = {
  id: string;
  deviceModel: string;
  status: string;
  customerName?: string | null;
  issueDescription?: string | null;
  intake: MaintenanceDiagnosisIntake;
};

function toWorkflowTarget(row: {
  id: string; deviceModel: string; status: string; customerName?: string | null; issueDescription?: string | null;
  intakeScreenCondition?: string | null; intakeBodyCondition?: string | null; intakePowersOn?: boolean | null; intakeLiquidDamage?: boolean | null;
}): WorkflowTarget {
  return {
    id: row.id,
    deviceModel: row.deviceModel,
    status: row.status,
    customerName: row.customerName,
    issueDescription: row.issueDescription,
    intake: { screenCondition: row.intakeScreenCondition, bodyCondition: row.intakeBodyCondition, powersOn: row.intakePowersOn, liquidDamage: row.intakeLiquidDamage },
  };
}

const WORKFLOW_CUE_TONES: Record<WorkflowCueTone, string> = {
  primary: "border-[#112b4f]/20 bg-[#112b4f]/[0.06] text-[#112b4f] hover:bg-[#112b4f]/[0.11] dark:border-white/15 dark:bg-white/[0.06] dark:text-foreground",
  attention: "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200",
  danger: "border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/30 dark:text-orange-200",
  neutral: "border-border bg-background text-foreground hover:bg-accent",
};

/** Labelled entry to the diagnosis/estimate dialog that names the next step for this device. */
function WorkflowCueButton({ status, estimate, compact, onOpen }: {
  status: string;
  estimate: { status: string; validUntil: string; version?: number } | null | undefined;
  compact?: boolean;
  onOpen: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const cue = maintenanceWorkflowCue(status, estimate);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-workflow-cue={cue.tone}
      className={`h-9 gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold ${compact ? "sm:h-8" : ""} ${WORKFLOW_CUE_TONES[cue.tone]}`}
      onClick={(event) => { event.stopPropagation(); onOpen(); }}
      title={uiCopy("التشخيص وعرض السعر")}
    >
      <ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">{cue.label}</span>
    </Button>
  );
}

export default function LegacyExternalMaintenanceTab({ initialSearch = "", initialRecordId = null }: { initialSearch?: string; initialRecordId?: string | null }) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const utils=trpc.useUtils();
  const editTriggerRef = useRef<HTMLElement | null>(null);
  const deliveryLock = useRef(false);
  const completionLock = useRef(false);
  const [deliveryError, setDeliveryError] = useState("");
  const [completionError, setCompletionError] = useState("");
  const { permissions, isAdmin } = usePermissions();
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"table" | "grouped">("grouped");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const extFormUnsaved = useUnsavedChanges();
  useWorkspaceLeaveGuard(extFormUnsaved.isDirty, text("لديك تغييرات غير محفوظة. مغادرة الصفحة؟", "You have unsaved changes. Leave this page?"));
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const cancellationParts = useCancellationPartConfirmation(deleteId);
  const cancellationKey = useRef({ fingerprint: "", requestId: "" });
  const [deliverAllConfirm, setDeliverAllConfirm] = useState<{ ids: string[]; count: number; totalAmount: number; customerName: string } | null>(null);
  const [deliverPaymentMethod, setDeliverPaymentMethod] = useState<"cash" | "card" | "credit">("cash");
  const [deliverSingleConfirm, setDeliverSingleConfirm] = useState<{ id: string; deviceModel: string; chargeAmount: number } | null>(null);
  const bankEnabled=useV5BankEnabled();
  const [deliveryBank,setDeliveryBank]=useState<BankDocumentSelection>();
  const deliveryIntent=useRef({fingerprint:"",requestId:""});
  const deliverySelection=(ids:string[])=>{
    const bank=bankEnabled && deliverPaymentMethod === "card" ? deliveryBank : undefined;
    if(bankEnabled) { const problem=bankSelectionProblem(deliverPaymentMethod,"IQD",bank,deliverPaymentMethod === "card"); if(problem) { setDeliveryError(problem); return null; } }
    const fingerprint=JSON.stringify({ids:ids.slice().sort(),method:deliverPaymentMethod,bank});
    if(deliveryIntent.current.fingerprint!==fingerprint) deliveryIntent.current={fingerprint,requestId:crypto.randomUUID()};
    return {...(bankEnabled?{requestId:deliveryIntent.current.requestId}:{}),...(bank?{bank}:{})};
  };
  const [statsMonth, setStatsMonth] = useState<string>(""); // "" = all time, "YYYY-MM" = specific month
  const [extPage, setExtPage] = useState(1);
  const [extPageLimit] = useState(50);
  const [approachingWindowDays, setApproachingWindowDays] = useState("2");
  const [intakePhotos, setIntakePhotos] = useState<File[]>([]);
  const [inspectionId, setInspectionId] = useState<string | null>(null);
  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null);
  const [workflowTarget, setWorkflowTarget] = useState<WorkflowTarget | null>(null);
  const [operationsTarget, setOperationsTarget] = useState<{ id: string; deviceModel: string; status: string; qaStatus?: string | null } | null>(null);
  const [engagementTarget, setEngagementTarget] = useState<{ id: string; deviceModel: string; status: string } | null>(null);

  const selectedPrevious = trpc.externalMaintenance.getById.useQuery(
    { id: initialRecordId || "" },
    { enabled: permissions.maintenanceView && validServiceRecordId(initialRecordId), retry: false }
  );
  useEffect(() => {
    if (initialRecordId && !selectedPrevious.isError && selectedPrevious.data?.id === initialRecordId && permissions.maintenanceView) {
      setWorkflowTarget(toWorkflowTarget(selectedPrevious.data));
    }
  }, [initialRecordId, selectedPrevious.data, selectedPrevious.isError, permissions.maintenanceView]);

  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    deviceModel: "",
    deviceColor: "",
    deviceImei: "",
    issueDescription: "",
    intakeScreenCondition: "unknown" as "good" | "scratched" | "cracked" | "unknown",
    intakeBodyCondition: "unknown" as "good" | "scratched" | "dented" | "damaged" | "unknown",
    intakePowersOn: true,
    intakeLiquidDamage: false,
    intakeAccessories: "",
    intakeNotes: "",
    privacyAcknowledged: false,
    backupConfirmed: false,
    simRemovedConfirmed: false,
    repairModeConfirmed: false,
    deviceLockRemovedConfirmed: false,
    receivedDate: businessDate(),
    expectedCompletionDate: "",
    technicianEmployeeId: "",
    priority: "normal" as "low" | "normal" | "high" | "urgent",
    notes: "",
  });

  // Multi-device support: list of devices to submit together
  const [multiDevices, setMultiDevices] = useState<Array<{
    deviceModel: string;
    deviceColor: string;
    deviceImei: string;
    issueDescription: string;
    notes: string;
    intakeScreenCondition: "good" | "scratched" | "cracked" | "unknown";
    intakeBodyCondition: "good" | "scratched" | "dented" | "damaged" | "unknown";
    intakePowersOn: boolean;
    intakeLiquidDamage: boolean;
    intakeAccessories: string;
    intakeNotes: string;
  }>>([]); 
  const [multiMode, setMultiMode] = useState(false);

  // Helper: print HTML content using a hidden iframe (matches sales invoice approach)
  const printViaIframe = (htmlContent: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '210mm';
    iframe.style.height = '350mm';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);

    iframe.contentDocument?.open();
    iframe.contentDocument?.write(htmlContent);
    iframe.contentDocument?.close();

    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 500);
    };
  };

  const [completeForm, setCompleteForm] = useState({
    laborCost: 0,
    chargeAmount: 0,
    completedDate: businessDate(),
    parts: [] as Array<{ inventoryId: string; quantity: number }>,
  });

  // Queries
  const { data: extData, isLoading: extLoading, isError: extError, error: extQueryError, refetch } = trpc.externalMaintenance.list.useQuery({
    page: extPage,
    limit: extPageLimit,
    search: searchQuery || undefined,
    status: statusFilter !== "all" ? statusFilter : undefined,
    workflow: "legacy",
  });
  const items = extData?.items || [];
  const extPagination = extData?.pagination;
  const queueSummary = trpc.externalMaintenance.queueSummary.useQuery();
  const { data: technicians = [] } = trpc.maintenance.technicians.useQuery();
  const { data: profitStats, isLoading: profitStatsLoading, isError: profitStatsError, refetch: refetchProfitStats } = trpc.externalMaintenance.profitStats.useQuery(statsMonth ? { month: statsMonth } : undefined);
  const { data: inspectionPhotos = [], isLoading: inspectionPhotosLoading } = trpc.externalMaintenance.photos.useQuery({ id: inspectionId || "" }, { enabled: Boolean(inspectionId) });
  const { data: previewPhoto } = trpc.externalMaintenance.photoUrl.useQuery({ photoId: previewPhotoId || "" }, { enabled: Boolean(previewPhotoId) });
  const { data: completionEstimates = [] } = trpc.externalMaintenance.estimateList.useQuery({ id: completeId || "" }, { enabled: Boolean(completeId) });
  const approvedCompletionEstimate = completionEstimates.find((estimate: any) => estimate.status === "approved");
  const approvedInventoryParts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of approvedCompletionEstimate?.items || []) {
      if (item.itemType === "part" && item.inventoryId) totals.set(item.inventoryId, (totals.get(item.inventoryId) || 0) + Number(item.quantity || 0));
    }
    return Array.from(totals, ([inventoryId, quantity]) => ({ inventoryId, quantity }));
  }, [approvedCompletionEstimate]);

  useEffect(() => {
    if (!completeId) return;
    setCompleteForm((current) => ({ ...current, chargeAmount: approvedCompletionEstimate?.totalAmount || 0, parts: approvedInventoryParts }));
  }, [completeId, approvedCompletionEstimate?.totalAmount, approvedInventoryParts]);

  // Mutations
  const createMutation = trpc.externalMaintenance.create.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const uploadIntakePhotoMutation = trpc.externalMaintenance.uploadIntakePhoto.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.externalMaintenance.update.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم تحديث طلب الصيانة بنجاح"));
      refetch();
      resetForm();
    },
    onError: (err) => toast.error(err.message),
  });

  const assignTechnicianMutation = trpc.externalMaintenance.assignTechnician.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const setPriorityMutation = trpc.externalMaintenance.setPriority.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const pauseWorkMutation = trpc.externalMaintenance.pauseWork.useMutation({
    onSuccess: () => refetch(),
    onError: (err) => toast.error(err.message),
  });

  const resumeWorkMutation = trpc.externalMaintenance.resumeWork.useMutation({
    onSuccess: () => refetch(),
    onError: (err) => toast.error(err.message),
  });

  const completeMutation = trpc.externalMaintenance.complete.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم إنهاء عمل الفني وإحالة الجهاز إلى QA"));
      refetch();
      refetchProfitStats();
      setCompleteId(null);
      setCompleteForm({ laborCost: 0, chargeAmount: 0, completedDate: businessDate(), parts: [] });
    },
    onError: (err) => { setCompletionError(err.message); toast.error(err.message); },
    onSettled: () => { completionLock.current = false; },
  });

  const deliverMutation = trpc.externalMaintenance.deliver.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم تسليم الجهاز للزبون"));
      refetch();
      refetchProfitStats();
      setDeliverSingleConfirm(null);
      setDeliverPaymentMethod("cash");
      setDeliveryError("");
      setDeliveryBank(undefined); deliveryIntent.current={fingerprint:"",requestId:""};
      if(bankEnabled) void utils.v2bank.invalidate();
    },
    onError: (err) => { setDeliveryError(err.message); toast.error(err.message); },
    onSettled: () => { deliveryLock.current = false; },
  });

  const deliverAllMutation = trpc.externalMaintenance.deliverAll.useMutation({
    onSuccess: (data) => {
      toast.success(uiCopy`تم تسليم جميع الأجهزة المكتملة للزبون (${data.count} جهاز)`);
      refetch();
      refetchProfitStats();
      setDeliverAllConfirm(null);
      setDeliverPaymentMethod("cash");
      setDeliveryError("");
      setDeliveryBank(undefined); deliveryIntent.current={fingerprint:"",requestId:""};
      if(bankEnabled) void utils.v2bank.invalidate();
    },
    onError: (err) => { setDeliveryError(err.message); toast.error(err.message); },
    onSettled: () => { deliveryLock.current = false; },
  });

  const deleteMutation = trpc.externalMaintenance.delete.useMutation({
    onSuccess: () => {
      toast.success(uiCopy("تم إلغاء طلب الصيانة مع حفظ السجل واستعادة القطع"));
      refetch();
      cancellationKey.current = { fingerprint: "", requestId: "" };
      setDeleteId(null);
      setCancellationReason("");
    },
    onError: (err) => toast.error(err.message),
  });

  useMaintenanceLocalDraft(extFormUnsaved.isDirty || Boolean(deleteId && cancellationReason.trim()),
    text("لديك تغييرات غير محفوظة. تبديل القسم يتجاهلها؟", "You have unsaved changes. Discard them and switch workspace?"),
    createMutation.isPending || uploadIntakePhotoMutation.isPending || updateMutation.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || pauseWorkMutation.isPending || resumeWorkMutation.isPending || completeMutation.isPending || deliverMutation.isPending || deliverAllMutation.isPending || deleteMutation.isPending);

  const resetForm = () => {
    setFormData({
      customerName: "",
      customerPhone: "",
      deviceModel: "",
      deviceColor: "",
      deviceImei: "",
      issueDescription: "",
      intakeScreenCondition: "unknown",
      intakeBodyCondition: "unknown",
      intakePowersOn: true,
      intakeLiquidDamage: false,
      intakeAccessories: "",
      intakeNotes: "",
      privacyAcknowledged: false,
      backupConfirmed: false,
      simRemovedConfirmed: false,
      repairModeConfirmed: false,
      deviceLockRemovedConfirmed: false,
      receivedDate: businessDate(),
      expectedCompletionDate: "",
      technicianEmployeeId: "",
      priority: "normal",
      notes: "",
    });
    setMultiDevices([]);
    setIntakePhotos([]);
    setMultiMode(false);
    setShowForm(false);
    setEditingId(null);
    extFormUnsaved.resetDirty();
  };

  // Add current device to multi-device list
  const addDeviceToList = () => {
    if (!formData.deviceModel) {
      toast.error(uiCopy("يرجى إدخال موديل الجهاز"));
      return;
    }
    setMultiDevices(prev => [...prev, {
      deviceModel: formData.deviceModel,
      deviceColor: formData.deviceColor,
      deviceImei: formData.deviceImei,
      issueDescription: formData.issueDescription,
      notes: formData.notes,
      intakeScreenCondition: formData.intakeScreenCondition,
      intakeBodyCondition: formData.intakeBodyCondition,
      intakePowersOn: formData.intakePowersOn,
      intakeLiquidDamage: formData.intakeLiquidDamage,
      intakeAccessories: formData.intakeAccessories,
      intakeNotes: formData.intakeNotes,
    }]);
    // Clear device fields but keep customer info
    setFormData(prev => ({
      ...prev,
      deviceModel: "",
      deviceColor: "",
      deviceImei: "",
      issueDescription: "",
      notes: "",
      intakeScreenCondition: "unknown",
      intakeBodyCondition: "unknown",
      intakePowersOn: true,
      intakeLiquidDamage: false,
      intakeAccessories: "",
      intakeNotes: "",
    }));
    toast.success(uiCopy("تم إضافة الجهاز للقائمة"));
  };

  // Remove device from multi-device list
  const removeDeviceFromList = (index: number) => {
    setMultiDevices(prev => prev.filter((_, i) => i !== index));
  };

  const intakePayload = (device: {
    intakeScreenCondition: "good" | "scratched" | "cracked" | "unknown";
    intakeBodyCondition: "good" | "scratched" | "dented" | "damaged" | "unknown";
    intakePowersOn: boolean;
    intakeLiquidDamage: boolean;
    intakeAccessories: string;
    intakeNotes: string;
  }) => ({
    intakeScreenCondition: device.intakeScreenCondition,
    intakeBodyCondition: device.intakeBodyCondition,
    intakePowersOn: device.intakePowersOn,
    intakeLiquidDamage: device.intakeLiquidDamage,
    intakeAccessories: parseIntakeAccessories(device.intakeAccessories),
    intakeNotes: device.intakeNotes || undefined,
    privacyAcknowledged: true as const,
    backupConfirmed: formData.backupConfirmed,
    simRemovedConfirmed: formData.simRemovedConfirmed,
    repairModeConfirmed: formData.repairModeConfirmed,
    deviceLockRemovedConfirmed: formData.deviceLockRemovedConfirmed,
  });

  const uploadSelectedIntakePhotos = async (maintenanceId: string) => {
    for (const file of intakePhotos) {
      if (file.size > 3 * 1024 * 1024) throw new Error(`الصورة ${file.name} تتجاوز 3MB`);
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error(`نوع الصورة ${file.name} غير مدعوم`);
      await uploadIntakePhotoMutation.mutateAsync({ id: maintenanceId, contentType: file.type as "image/jpeg" | "image/png" | "image/webp", base64: await readImageAsBase64(file) });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId && !formData.privacyAcknowledged) {
      toast.error(uiCopy("يجب توثيق موافقة الزبون على تعليمات الخصوصية قبل الاستلام"));
      return;
    }
    if (editingId) {
      // Edit mode - single device
      if (!formData.customerName || !formData.deviceModel) {
        toast.error(uiCopy("يرجى إدخال اسم الزبون وموديل الجهاز"));
        return;
      }
      await updateMutation.mutateAsync({ id: editingId, data: {
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        deviceModel: formData.deviceModel,
        deviceColor: formData.deviceColor,
        deviceImei: formData.deviceImei,
        issueDescription: formData.issueDescription,
        expectedCompletionDate: formData.expectedCompletionDate || null,
        notes: formData.notes,
      } });
      if (formData.technicianEmployeeId) {
        await assignTechnicianMutation.mutateAsync({ id: editingId, technicianEmployeeId: formData.technicianEmployeeId, reason: "تحديث تكليف الفني من شاشة الصيانة" });
      }
      await setPriorityMutation.mutateAsync({ id: editingId, priority: formData.priority, reason: "تحديث أولوية الطابور من شاشة الصيانة" });
      await refetch();
      resetForm();
    } else if (multiMode && multiDevices.length > 0) {
      // Multi-device mode - submit all devices in the list
      // If there's also a current device filled in, add it first
      const devicesToSubmit = [...multiDevices];
      if (formData.deviceModel) {
        devicesToSubmit.push({
          deviceModel: formData.deviceModel,
          deviceColor: formData.deviceColor,
          deviceImei: formData.deviceImei,
          issueDescription: formData.issueDescription,
          notes: formData.notes,
          intakeScreenCondition: formData.intakeScreenCondition,
          intakeBodyCondition: formData.intakeBodyCondition,
          intakePowersOn: formData.intakePowersOn,
          intakeLiquidDamage: formData.intakeLiquidDamage,
          intakeAccessories: formData.intakeAccessories,
          intakeNotes: formData.intakeNotes,
        });
      }
      if (intakePhotos.length) {
        toast.error(uiCopy("ارفع صور الاستلام عند تسجيل جهاز واحد كي ترتبط الصور بالجهاز الصحيح"));
        return;
      }
      // Submit each device with the same customer info
      for (const device of devicesToSubmit) {
        await createMutation.mutateAsync({
          customerName: formData.customerName,
          customerPhone: formData.customerPhone,
          receivedDate: formData.receivedDate,
          expectedCompletionDate: formData.expectedCompletionDate || undefined,
          technicianEmployeeId: formData.technicianEmployeeId || undefined,
          priority: formData.priority,
          deviceModel: device.deviceModel,
          deviceColor: device.deviceColor,
          deviceImei: device.deviceImei,
          issueDescription: device.issueDescription,
          notes: device.notes,
          ...intakePayload(device),
        });
      }
      toast.success(uiCopy`تم استلام ${devicesToSubmit.length} جهاز بنجاح`);
      // Print grouped receipt for all devices
      printGroupedReceipt({
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        receivedDate: formData.receivedDate,
        technicianName: technicians.find((employee) => employee.id === formData.technicianEmployeeId)?.name || "غير مكلّف",
        devices: devicesToSubmit,
      });
      resetForm();
    } else {
      // Single device mode
      if (!formData.customerName || !formData.deviceModel) {
        toast.error(uiCopy("يرجى إدخال اسم الزبون وموديل الجهاز"));
        return;
      }
      const created = await createMutation.mutateAsync({
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        deviceModel: formData.deviceModel,
        deviceColor: formData.deviceColor,
        deviceImei: formData.deviceImei,
        issueDescription: formData.issueDescription,
        receivedDate: formData.receivedDate,
        expectedCompletionDate: formData.expectedCompletionDate || undefined,
        technicianEmployeeId: formData.technicianEmployeeId || undefined,
        priority: formData.priority,
        notes: formData.notes,
        ...intakePayload(formData),
      });
      let uploadedPhotoCount = 0;
      try {
        await uploadSelectedIntakePhotos(created.id);
        uploadedPhotoCount = intakePhotos.length;
      } catch (error) {
        toast.warning(error instanceof Error ? uiCopy`تم حفظ الطلب، لكن ${error.message}` : uiCopy("تم حفظ الطلب وتعذر رفع صور الاستلام"));
      }
      toast.success(uploadedPhotoCount ? uiCopy`تم استلام الجهاز ورفع ${uploadedPhotoCount} صورة خاصة` : uiCopy("تم إضافة طلب الصيانة بنجاح"));
      await refetch();
      resetForm();
    }
  };

  const handleEdit = (item: any) => {
    editTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFormData({
      customerName: item.customerName,
      customerPhone: item.customerPhone || "",
      deviceModel: item.deviceModel,
      deviceColor: item.deviceColor || "",
      deviceImei: item.deviceImei || "",
      issueDescription: item.issueDescription || "",
      intakeScreenCondition: item.intakeScreenCondition || "unknown",
      intakeBodyCondition: item.intakeBodyCondition || "unknown",
      intakePowersOn: item.intakePowersOn ?? true,
      intakeLiquidDamage: item.intakeLiquidDamage ?? false,
      intakeAccessories: (() => { try { return JSON.parse(item.intakeAccessories || "[]").join("، "); } catch { return ""; } })(),
      intakeNotes: item.intakeNotes || "",
      privacyAcknowledged: item.privacyAcknowledged ?? false,
      backupConfirmed: item.backupConfirmed ?? false,
      simRemovedConfirmed: item.simRemovedConfirmed ?? false,
      repairModeConfirmed: item.repairModeConfirmed ?? false,
      deviceLockRemovedConfirmed: item.deviceLockRemovedConfirmed ?? false,
      receivedDate: item.receivedDate,
      expectedCompletionDate: item.expectedCompletionDate || "",
      technicianEmployeeId: item.assignedTechnicianEmployeeId || "",
      priority: item.priority || "normal",
      notes: item.notes || "",
    });
    setEditingId(item.id);
    setShowForm(true);
  };

  const handleComplete = () => {
    if (!completeId || completionLock.current || completeMutation.isPending) return;
    completionLock.current = true;
    setCompletionError("");
    completeMutation.mutate({
      id: completeId,
      ...completeForm,
    });
  };

  // Filter items
  const filteredItems = useMemo(() => {
    let result = items;
    
    if (statusFilter !== "all") {
      result = result.filter((item: any) => item.status === statusFilter);
    }
    
    if (searchQuery) {
      result = result.filter((item: any) =>
        item.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.deviceModel.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.customerPhone && item.customerPhone.includes(searchQuery))
      );
    }
    
    return result;
  }, [items, statusFilter, searchQuery]);

  const { sortField, sortDirection, handleSort, sortedData: sortedItems } = useTableSort(filteredItems, "receivedDate", "desc");

  // Group items by customer name + phone + receivedDate for grouped view
  const groupedItems = useMemo(() => {
    const groups: Record<string, { key: string; customerName: string; customerPhone: string; receivedDate: string; devices: any[] }> = {};
    filteredItems.forEach((item: any) => {
      const groupKey = `${item.customerName}_${item.customerPhone || ''}_${formatDate(item.receivedDate)}`;
      if (!groups[groupKey]) {
        groups[groupKey] = {
          key: groupKey,
          customerName: item.customerName,
          customerPhone: item.customerPhone || '',
          receivedDate: item.receivedDate,
          devices: [],
        };
      }
      groups[groupKey].devices.push(item);
    });
    // Sort groups by most recent date first
    return Object.values(groups).sort((a, b) => new Date(b.receivedDate).getTime() - new Date(a.receivedDate).getTime());
  }, [filteredItems]);

  const toggleGroup = (key: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const getGroupProgress = (devices: any[]) => {
    const delivered = devices.filter(d => d.status === 'delivered').length;
    const completed = devices.filter(d => d.status === 'completed').length;
    const inProgress = devices.filter(d => d.status === 'in_progress').length;
    const received = devices.filter(d => d.status === 'received').length;
    return { delivered, completed, inProgress, received, total: devices.length };
  };

  const { settings: businessSettings } = useBusinessSettings();

  const getPaymentMethodLabel = (method: string | null | undefined) => {
    switch (method) {
      case "cash": return "💵 نقدي";
      case "card": return "💳 بطاقة";
      case "credit": return "📋 آجل";
      default: return null;
    }
  };

  const getStatusBadge = (status: string, paymentMethod?: string | null) => {
    switch (status) {
      case "received":
        return <span className="px-2 py-1 text-xs rounded-full bg-primary/20 text-primary">{uiCopy("مستلم")}</span>;
      case "in_progress":
        return <span className="px-2 py-1 text-xs rounded-full bg-yellow-100 text-yellow-700">{uiCopy("قيد العمل")}</span>;
      case "waiting_for_parts":
        return <span className="px-2 py-1 text-xs rounded-full bg-orange-100 text-orange-700">{uiCopy("بانتظار القطع")}</span>;
      case "awaiting_approval":
        return <span className="px-2 py-1 text-xs rounded-full bg-violet-100 text-violet-700">{uiCopy("بانتظار موافقة الزبون")}</span>;
      case "qa_pending":
        return <span className="px-2 py-1 text-xs rounded-full bg-cyan-100 text-cyan-800">{uiCopy("بانتظار QA")}</span>;
      case "completed":
        return <span className="px-2 py-1 text-xs rounded-full bg-green-500/20 text-green-700">{uiCopy("مكتمل")}</span>;
      case "delivered":
        return (
          <span className="flex items-center gap-1">
            <span className="px-2 py-1 text-xs rounded-full bg-muted text-foreground">{uiCopy("تم التسليم")}</span>
            {paymentMethod && <span className="px-2 py-1 text-xs rounded-full bg-primary/10 text-primary">{getPaymentMethodLabel(paymentMethod)}</span>}
          </span>
        );
      case "cancelled":
        return <span className="px-2 py-1 text-xs rounded-full bg-red-100 text-red-700">{uiCopy("ملغي")}</span>;
      default:
        return <span className="px-2 py-1 text-xs rounded-full bg-muted text-foreground">{status}</span>;
    }
  };

  const getEstimateBadge = (estimate: any) => {
    if (!estimate) return <span className="text-[0.75rem] text-muted-foreground">{uiCopy("لم يُسعّر")}</span>;
    const labels: Record<string, string> = { draft: "عرض مسودة", sent: "عرض مرسل", approved: "عرض معتمد", rejected: "عرض مرفوض", superseded: "عرض سابق", expired: "عرض منتهي" };
    const tones: Record<string, string> = { draft: "bg-slate-100 text-slate-700", sent: "bg-amber-100 text-amber-800", approved: "bg-emerald-100 text-emerald-800", rejected: "bg-red-100 text-red-800", superseded: "bg-zinc-100 text-zinc-600", expired: "bg-orange-100 text-orange-800" };
    return <span className={`rounded-full px-2 py-1 text-[0.75rem] ${tones[estimate.status] || "bg-muted text-foreground"}`}>{labels[estimate.status] || estimate.status} #{estimate.version}</span>;
  };

  // Grouped receipt for multi-device intake
  const printGroupedReceipt = (data: {
    customerName: string;
    customerPhone: string;
    receivedDate: string;
    technicianName: string;
    devices: Array<{ deviceModel: string; deviceColor: string; deviceImei: string; issueDescription: string; notes: string }>;
  }) => {
    const htmlContent = generateGroupedIntakeReceipt(data, businessSettings);
    printViaIframe(htmlContent);
  };

  const printGroupedDeliveryReceipt = (group: { customerName: string; customerPhone: string; receivedDate: string; devices: any[] }) => {
    const completedDevices = group.devices.filter((d: any) => d.status === 'completed' || d.status === 'delivered');
    if (completedDevices.length === 0) {
      toast.error(uiCopy("لا توجد أجهزة مكتملة للتسليم"));
      return;
    }
    const htmlContent = generateGroupedDeliveryReceipt(group, businessSettings);
    printViaIframe(htmlContent);
  };

  const printReceipt = (item: any) => {
    const htmlContent = generateIntakeReceipt(item, businessSettings);
    printViaIframe(htmlContent);
  };

  const printDeliveryReceipt = (item: any) => {
    const htmlContent = generateDeliveryReceipt(item, businessSettings);
    printViaIframe(htmlContent);
  };

  // Internal detailed invoice (shows all costs and profit)
  const printInternalInvoice = (item: any) => {
    const htmlContent = generateInternalInvoice(item, businessSettings);
    printViaIframe(htmlContent);
  };

  if (extLoading) {
    return <div className="milon-v8-page milon-v8-state" data-milon-page="LegacyExternalMaintenanceTab" dir={isRtl ? "rtl" : "ltr"}><MaintenanceListState state="loading" title={text("جاري تحميل طلبات الصيانة السابقة", "Loading previous repair requests")} description={text("نحمّل الحالات والتكليفات وآخر عروض السعر من الخادم.", "Loading statuses, assignments and latest estimates from the server.")} /></div>;
  }
  if (extError) {
    return <div className="milon-v8-page milon-v8-state" data-milon-page="LegacyExternalMaintenanceTab" dir={isRtl ? "rtl" : "ltr"}><MaintenanceListState state="error" title={text("تعذر تحميل طلبات الصيانة السابقة", "Could not load previous repair requests")} description={extQueryError?.message || text("تعذر الاتصال بالخادم دون عرض بيانات ناقصة.", "Could not connect to the server. Incomplete data is not shown.")} onRetry={() => void refetch()} /></div>;
  }

  return (
    <div className="milon-v8-page min-w-0 space-y-4" data-milon-page="LegacyExternalMaintenanceTab" dir={isRtl ? "rtl" : "ltr"}>
      <MaintenanceQueueHeader
        eyebrow={text("سجلات الصيانة القديمة", "Legacy maintenance records")}
        title={text("طلبات الصيانة السابقة", "Previous repair requests")}
        description={text("ابحث عن طلب سابق وتابع الجهاز. الاستلام الجديد يبقى في شاشة الصيانة البسيطة.", "Find a previous request and follow up on its device. New intake remains in the simple maintenance screen.")}
        badges={<span className={maintenanceHeaderBadgeClass}>{text("إجمالي النتائج:", "Total results:")} {extPagination?.total ?? 0}</span>}
      />

      {initialRecordId && <section className="milon-v8-panel p-4" aria-label={text("الطلب السابق المحدد", "Selected previous request")}>
        <p><bdi>{initialRecordId}</bdi></p>
        {!permissions.maintenanceView || !validServiceRecordId(initialRecordId) ? <p role="alert">{text("الطلب غير متاح.", "Request unavailable.")}</p>
          : selectedPrevious.isLoading ? <p role="status">{text("جاري تحميل الطلب…", "Loading request…")}</p>
          : selectedPrevious.isError ? <div role="alert">{text("تعذر تحميل الطلب.", "Could not load request.")}<Button onClick={() => void selectedPrevious.refetch()}>{text("إعادة المحاولة", "Retry")}</Button></div>
          : !selectedPrevious.data || selectedPrevious.data.id !== initialRecordId ? <p role="status">{text("الطلب غير موجود.", "Request not found.")}</p>
          : <Button onClick={() => setWorkflowTarget(toWorkflowTarget(selectedPrevious.data))}>{text("فتح الطلب السابق المحدد", "Open selected previous request")}</Button>}
      </section>}
      <details className="milon-v8-panel rounded-xl border border-border bg-card p-4">
        <summary className="min-h-11 cursor-pointer font-semibold text-foreground">{text("أدوات الصيانة العامة والملخص المالي", "General maintenance tools and financial summary")}</summary>
        <p className="milon-v8-muted my-3 leading-7">{text("هذه الأدوات والعدادات من مصادر مستقلة؛ لا تتبع بحث الطلبات السابقة أو فلتر حالتها أدناه. فترة الملخص المالي تحدد داخله.", "These tools and counters use independent sources; they do not follow the previous-request search or status filter below. The financial period is selected within its summary.")}</p>
      <MaintenanceSlaPanel canManage={permissions.maintenanceManage} isAdmin={isAdmin} />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-6">
        <MaintenanceKpiCard icon={Clock} label={uiCopy("بانتظار التشخيص")} value={queueSummary.data?.received ?? "—"} tone="sky" />
        <MaintenanceKpiCard icon={Wrench} label={uiCopy("قيد العمل")} value={queueSummary.data?.inProgress ?? "—"} tone="amber" />
        <MaintenanceKpiCard icon={FileText} label={uiCopy("بانتظار الموافقة")} value={queueSummary.data?.awaitingApproval ?? "—"} tone="violet" />
        <MaintenanceKpiCard icon={Package} label={uiCopy("بانتظار القطع")} value={queueSummary.data?.waitingForParts ?? "—"} tone="rose" />
        <MaintenanceKpiCard icon={ShieldCheck} label={uiCopy("بانتظار QA")} value={queueSummary.data?.qaPending ?? "—"} tone="slate" />
        <MaintenanceKpiCard icon={CheckCircle} label={uiCopy("جاهز للتسليم")} value={queueSummary.data?.completed ?? "—"} tone="emerald" />
      </div>
      {queueSummary.isError ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{uiCopy("تعذر تحديث عدادات المراحل. قائمة الطلبات أدناه ما تزال من مصدرها المستقل.")}</div> : null}

      <section className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"><TrendingUp className="h-5 w-5" /></span><div><h3 className="font-black text-foreground">{uiCopy("الملخص المالي للصيانة")}</h3><p className="text-xs text-muted-foreground">{uiCopy("الإيراد والربح من السجلات المكتملة والمسلّمة")}</p></div></div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="maintenance-profit-month" className="text-xs font-semibold text-muted-foreground">{uiCopy("الفترة")}</label>
            <input id="maintenance-profit-month" name="maintenanceProfitMonth" type="month" value={statsMonth} onChange={(e) => setStatsMonth(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
            {statsMonth ? <Button variant="ghost" size="sm" onClick={() => setStatsMonth("")}>{uiCopy("كل الفترات")}</Button> : null}
            <Link href="/accounting?section=analysis&tab=maintenance" className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-xs font-bold text-primary hover:bg-primary/5">{uiCopy("التقرير الكامل ")}<ExternalLink className="h-3.5 w-3.5" /></Link>
          </div>
        </div>
        {Number(profitStats?.missingCostCount || 0) > 0 && <p role="status" className="mt-3 rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm text-foreground">{uiCopy("يوجد ")}{profitStats?.missingCostCount}{uiCopy(" طلب بكلفة قطعة غير مسجلة. مبلغ الزبون محفوظ، لكن الربح المعروض ليس نهائياً حتى توثيق الكلفة الفعلية.")}</p>}
        {profitStatsError ? <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{uiCopy("تعذر تحميل الملخص المالي. ")}<button className="font-bold underline" onClick={() => void refetchProfitStats()}>{uiCopy("إعادة المحاولة")}</button></div> : <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4"><div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{uiCopy("جاهز للتسليم")}</p><p className="mt-1 font-black tabular-nums">{profitStatsLoading ? "—" : uiCopy`${Number(profitStats?.completed?.revenue || 0).toLocaleString("en-US")} د.ع`}</p></div><div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{uiCopy("إيراد خدمات مسلّمة (يشمل الآجل)")}</p><p className="mt-1 font-black tabular-nums">{profitStatsLoading ? "—" : uiCopy`${Number(profitStats?.delivered?.revenue || 0).toLocaleString("en-US")} د.ع`}</p></div><div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{uiCopy("إجمالي الربح")}</p><p className="mt-1 font-black tabular-nums text-emerald-700 dark:text-emerald-300">{profitStatsLoading ? "—" : profitStats?.totalProfit === null ? uiCopy("غير مكتمل") : uiCopy`${Number(profitStats?.totalProfit || 0).toLocaleString("en-US")} د.ع`}</p></div><div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{uiCopy("طلبات مكتملة")}</p><p className="mt-1 font-black tabular-nums">{profitStatsLoading ? "—" : Number(profitStats?.completedCount || 0).toLocaleString("en-US")}</p></div></div>}
      </section>
      </details>

      {/* Filters */}
      <section className="milon-v8-toolbar flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-sm lg:flex-row lg:items-center" aria-label={text("بحث وفلاتر الطلبات السابقة", "Previous-request search and filters")}>
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Label htmlFor="legacy-maintenance-search" className="sr-only">{text("بحث باسم الزبون أو الموديل أو الهاتف", "Search customer name, model or phone")}</Label>
          <Input
            id="legacy-maintenance-search"
            placeholder={text("بحث باسم الزبون أو الموديل أو الهاتف...", "Search customer name, model or phone…")}
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setExtPage(1); }}
            name="externalMaintenanceSearch"
            className="h-12 rounded-xl bg-background ps-10 text-base"
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setExtPage(1); }}>
          <SelectTrigger id="external-maintenance-status-filter" aria-label={text("حالة الطلب", "Request status")} className="h-12 w-full rounded-xl bg-background lg:w-52">
            <SelectValue placeholder={text("الحالة", "Status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{text("الكل", "All")}</SelectItem>
            <SelectItem value="received">{text("مستلم", "Received")}</SelectItem>
            <SelectItem value="in_progress">{text("قيد العمل", "In progress")}</SelectItem>
            <SelectItem value="waiting_for_parts">{text("بانتظار القطع", "Waiting for parts")}</SelectItem>
            <SelectItem value="awaiting_approval">{text("بانتظار الموافقة", "Awaiting approval")}</SelectItem>
            <SelectItem value="qa_pending">{text("بانتظار QA", "Awaiting QA")}</SelectItem>
            <SelectItem value="completed">{text("مكتمل", "Completed")}</SelectItem>
            <SelectItem value="delivered">{text("تم التسليم", "Delivered")}</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex h-11 items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 text-xs text-muted-foreground lg:w-auto">
          <span id="legacy-maintenance-deadline-label" className="whitespace-nowrap">{text("الموعد القريب خلال", "Upcoming deadline within")}</span>
          <Select value={approachingWindowDays} onValueChange={setApproachingWindowDays}>
            <SelectTrigger id="maintenance-deadline-window" aria-labelledby="legacy-maintenance-deadline-label" className="min-h-11 w-[82px] border-0 bg-transparent shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="1">{text("يوم", "1 day")}</SelectItem><SelectItem value="2">{text("يومين", "2 days")}</SelectItem><SelectItem value="3">{text("3 أيام", "3 days")}</SelectItem><SelectItem value="5">{text("5 أيام", "5 days")}</SelectItem></SelectContent>
          </Select>
        </div>
        {/* View mode toggle */}
        <div className="hidden h-11 items-center overflow-hidden rounded-xl border border-border bg-background sm:flex">
          <Button
            variant="ghost"
            size="sm"
            className={`h-11 rounded-none px-4 ${viewMode === 'grouped' ? 'bg-[var(--milon-selected)] text-[var(--milon-ink)]' : 'text-muted-foreground'}`}
            onClick={() => setViewMode('grouped')}
            title={text("عرض مجمّع", "Grouped view")}
            aria-label={text("عرض مجمّع", "Grouped view")}
            aria-pressed={viewMode === 'grouped'}
          >
            <LayoutGrid className="w-5 h-5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={`h-11 rounded-none px-4 ${viewMode === 'table' ? 'bg-[var(--milon-selected)] text-[var(--milon-ink)]' : 'text-muted-foreground'}`}
            onClick={() => setViewMode('table')}
            title={text("عرض جدولي", "Table view")}
            aria-label={text("عرض جدولي", "Table view")}
            aria-pressed={viewMode === 'table'}
          >
            <LayoutList className="w-5 h-5" />
          </Button>
        </div>
      </section>

      {/* Grouped View */}
      <div className={`space-y-4 ${viewMode === 'table' ? 'sm:hidden' : ''}`} data-legacy-grouped-list>
          {groupedItems.length === 0 ? (
            <MaintenanceListState state="empty" title={text("لا توجد طلبات سابقة ضمن هذا العرض", "No previous requests in this view")} description={text("غيّر الفلتر أو امسح البحث. الاستلام الجديد متاح في شاشة الصيانة البسيطة.", "Change the filter or clear the search. New intake is available in the simple maintenance screen.")} />
          ) : (
            groupedItems.map((group) => {
              const progress = getGroupProgress(group.devices);
              const isExpanded = expandedGroups.has(group.key);
              const allDelivered = progress.delivered === progress.total;
              const allCompleted = progress.completed + progress.delivered === progress.total;
              const todayKey = businessDate();
              const deadlineStates = group.devices.map((device: any) => getMaintenanceDeadlineState(device.expectedCompletionDate, device.status, todayKey, Number(approachingWindowDays)));
              const overdueCount = deadlineStates.filter((state) => state === "overdue").length;
              const dueTodayCount = deadlineStates.filter((state) => state === "today").length;
              const approachingCount = deadlineStates.filter((state) => state === "approaching").length;
              return (
                <Card key={group.key} className={`bg-card border rounded-2xl overflow-hidden transition-all ${
                  allDelivered ? 'border-muted opacity-70' : allCompleted ? 'border-green-300 dark:border-green-800' : 'border-border'
                }`}>
                  {/* Group Header */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    aria-controls={`legacy-group-${group.devices[0].id}`}
                    aria-label={text(uiCopy`أجهزة الزبون ${group.customerName}`, `Devices for ${group.customerName}`)}
                    className="min-h-12 p-4 cursor-pointer hover:bg-[var(--milon-hover)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)] focus-visible:outline-offset-[-2px]"
                    onClick={() => toggleGroup(group.key)}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleGroup(group.key); } }}
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 dark:bg-teal-900/30 sm:h-12 sm:w-12">
                          <User className="w-6 h-6 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="break-words text-base font-black text-foreground sm:text-lg" dir="auto">{group.customerName}</h3>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:text-sm">
                            {group.customerPhone && (
                              <span className="flex items-center gap-1">
                                <Phone className="w-3.5 h-3.5" />
                                <bdi dir="ltr">{group.customerPhone}</bdi>
                              </span>
                            )}
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              {formatDate(group.receivedDate)}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                        {/* Progress indicator */}
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1 text-sm">
                            <span className="font-bold text-foreground">{progress.delivered + progress.completed}</span>
                            <span className="text-muted-foreground">/ {progress.total}</span>
                          </div>
                          <div className="w-24 h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[var(--milon-success)] rounded-full transition-all motion-reduce:transition-none"
                              style={{ width: `${((progress.delivered + progress.completed) / progress.total) * 100}%` }}
                            />
                          </div>
                        </div>
                        {/* Device count badge */}
                        <span className="px-3 py-1 text-xs font-semibold rounded-full bg-primary/10 text-primary dark:bg-teal-900/30 dark:text-teal-300">
                          {progress.total} {progress.total > 1 ? uiCopy('أجهزة') : uiCopy('جهاز')}
                        </span>
                        {overdueCount > 0 && <span className="rounded-full bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-700">{overdueCount}{uiCopy(" متأخر")}</span>}
                        {overdueCount === 0 && dueTodayCount > 0 && <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700">{dueTodayCount}{uiCopy(" اليوم")}</span>}
                        {overdueCount === 0 && dueTodayCount === 0 && approachingCount > 0 && <span className="rounded-full bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-700">{approachingCount}{uiCopy(" قريب")}</span>}
                        {/* Expand/collapse icon */}
                        <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </div>
                    </div>
                  </div>

                  {/* Expanded devices list */}
                  {isExpanded && (
                    <div id={`legacy-group-${group.devices[0].id}`} className="border-t border-border">
                      {/* Group-level action buttons */}
                      <div className="grid grid-cols-1 gap-2 border-b border-border bg-muted/30 p-3 sm:flex sm:flex-wrap sm:items-center">
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-primary border-teal-200 hover:bg-primary/5"
                          onClick={(e) => { e.stopPropagation(); printGroupedReceipt({
                            customerName: group.customerName,
                            customerPhone: group.customerPhone,
                            receivedDate: group.receivedDate,
                            technicianName: group.devices[0]?.technicianName || '',
                            devices: group.devices.map((d: any) => ({
                              deviceModel: d.deviceModel,
                              deviceColor: d.deviceColor,
                              deviceImei: d.deviceImei,
                              issueDescription: d.issueDescription,
                              notes: d.notes || ''
                            }))
                          }); }}
                          title={uiCopy("طباعة إيصال استلام جماعي")}
                        >
                          <Printer className="w-4 h-4 ml-1" />{uiCopy("إيصال استلام جماعي")}</Button>
                        {group.devices.some((d: any) => d.status === 'completed' || d.status === 'delivered') && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-green-600 border-green-200 hover:bg-green-50"
                            onClick={(e) => { e.stopPropagation(); printGroupedDeliveryReceipt(group); }}
                            title={uiCopy("طباعة فاتورة تسليم جماعية")}
                          >
                            <Receipt className="w-4 h-4 ml-1" />{uiCopy("فاتورة تسليم جماعية")}</Button>
                        )}
                        {permissions.maintenanceFinancialDelivery && group.devices.some((d: any) => d.status === 'completed') && (
                          <Button
                            size="sm"
                            variant="default"
                            className="bg-primary hover:bg-primary/90 text-white"
                            onClick={(e) => {
                              e.stopPropagation();
                              const completedDevices = group.devices.filter((d: any) => d.status === 'completed');
                              const completedIds = completedDevices.map((d: any) => d.id);
                              const totalAmount = completedDevices.reduce((sum: number, d: any) => sum + (d.chargeAmount || 0), 0);
                              setDeliverAllConfirm({
                                ids: completedIds,
                                count: completedIds.length,
                                totalAmount,
                                customerName: group.customerName,
                              });
                            }}
                            disabled={deliverAllMutation.isPending}
                            title={uiCopy("تسليم جميع الأجهزة المكتملة لهذا الزبون")}
                          >
                            <CheckCheck className="w-4 h-4 ml-1" />
                            {deliverAllMutation.isPending ? uiCopy('جاري التسليم...') : uiCopy('تسليم الكل')}
                          </Button>
                        )}
                      </div>
                      {group.devices.map((device: any, idx: number) => {
                        const totalCost = (device.partsCost || 0) + (device.laborCost || 0);
                        const profit = (device.chargeAmount || 0) - totalCost;
                        return (
                          <div
                            key={device.id}
                            className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 ${idx > 0 ? 'border-t border-border/50' : ''} hover:bg-background/30 transition-colors`}
                          >
                            {/* Device number */}
                            <div className="hidden h-8 w-8 items-center justify-center rounded-lg bg-muted text-sm font-bold text-muted-foreground sm:flex">
                              {idx + 1}
                            </div>

                            {/* Device info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <Smartphone className="w-4 h-4 text-muted-foreground" />
                                <span className="font-semibold text-foreground">{device.deviceModel}</span>
                                {device.deviceColor && (
                                  <span className="text-sm text-muted-foreground">({device.deviceColor})</span>
                                )}
                              </div>
                              {device.issueDescription && (
                                <p className="text-sm text-muted-foreground mt-1 break-words max-w-md" dir="auto">{device.issueDescription}</p>
                              )}
                              {device.deviceImei && (
                                <p className="text-sm text-muted-foreground mt-0.5"><bdi dir="ltr">IMEI: {device.deviceImei}</bdi></p>
                              )}
                              <div className="mt-2">
                                <MaintenanceWorkTimer
                                  status={device.status}
                                  startedAt={device.startedAt}
                                  pausedAt={device.pausedAt}
                                  totalPausedMinutes={device.totalPausedMinutes}
                                  laborMinutes={device.laborMinutes}
                                  canControl={permissions.maintenanceDiagnose}
                                  isPending={pauseWorkMutation.isPending || resumeWorkMutation.isPending}
                                  onPause={(reason) => pauseWorkMutation.mutateAsync({ id: device.id, reason })}
                                  onResume={() => resumeWorkMutation.mutateAsync({ id: device.id, reason: "استئناف العمل من شاشة صيانة الزبائن" })}
                                />
                              </div>
                              {device.status === "delivered" && (device.linkedDebtId || device.cashTransactionId || device.journalEntryId) && (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={uiCopy("آثار تسليم الصيانة المرتبطة")}>
                                  {device.linkedDebtId && (
                                    <Link href="/debts" className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[0.75rem] font-medium text-amber-800 hover:bg-amber-100">
                                      <DollarSign className="h-3 w-3" />{uiCopy(" دين مرتبط ")}<ExternalLink className="h-3 w-3" />
                                    </Link>
                                  )}
                                  {device.cashTransactionId && (
                                    <Link href="/cash-register" className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[0.75rem] font-medium text-emerald-800 hover:bg-emerald-100">
                                      <Receipt className="h-3 w-3" />{uiCopy(" قاصة مرتبطة ")}<ExternalLink className="h-3 w-3" />
                                    </Link>
                                  )}
                                  {device.journalEntryId && (
                                    <Link href="/accounting" className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[0.75rem] font-medium text-sky-800 hover:bg-sky-100">
                                      <FileText className="h-3 w-3" />{uiCopy(" قيد يومية ")}<ExternalLink className="h-3 w-3" />
                                    </Link>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Status badge */}
                            <div className="flex w-full flex-shrink-0 flex-row flex-wrap items-center gap-1 sm:w-auto sm:flex-col sm:items-end">
                              {getStatusBadge(device.status, device.paymentMethod)}
                              {getEstimateBadge(device.currentEstimate)}
                            </div>

                            {/* Cost info (only for completed/delivered) */}
                            {(device.status === 'completed' || device.status === 'delivered') && (
                              <div className="flex flex-col items-start sm:items-end text-base">
                                <span className="text-foreground font-medium">{text("المبلغ:", "Amount:")} <bdi dir="ltr" className="milon-v8-number">{device.chargeAmount?.toLocaleString("en-US") ?? 0} IQD</bdi></span>
                                <span className={`${profit > 0 ? 'text-[var(--milon-success)]' : profit < 0 ? 'text-[var(--milon-danger)]' : 'text-muted-foreground'}`}>
                                  {text("ربح:", "Profit:")} <bdi dir="ltr" className="milon-v8-number">{profit.toLocaleString("en-US")} IQD</bdi>
                                </span>
                              </div>
                            )}

                            {/* Actions */}
                            <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-border/60 pt-3 sm:w-auto sm:flex-shrink-0 sm:border-0 sm:pt-0">
                              <WorkflowCueButton status={device.status} estimate={device.currentEstimate} onOpen={() => setWorkflowTarget(toWorkflowTarget(device))} />
                              {device.status === 'received' && permissions.maintenanceDiagnose && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-9 px-3 sm:h-11 sm:w-11 sm:p-0"
                                    onClick={(e) => { e.stopPropagation(); handleEdit(device); }}
                                    title={text("تعديل", "Edit")} aria-label={text("تعديل", "Edit")}
                                  >
                                    <Edit className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("تعديل")}</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-9 px-3 text-yellow-600 sm:h-11 sm:w-11 sm:p-0"
                                    onClick={(e) => { e.stopPropagation(); updateMutation.mutate({ id: device.id, data: { status: 'in_progress' } }); }}
                                    title={text("بدء العمل", "Start work")} aria-label={text("بدء العمل", "Start work")}
                                  >
                                    <Wrench className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("بدء")}</span>
                                  </Button>
                                </>
                              )}
                              {device.status === 'in_progress' && permissions.maintenancePrice && permissions.maintenanceParts && permissions.maintenanceComplete && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-9 px-3 text-green-600 sm:h-11 sm:w-11 sm:p-0"
                                  onClick={(e) => { e.stopPropagation(); setCompleteId(device.id); }}
                                  title={text("إكمال الصيانة", "Complete repair")} aria-label={text("إكمال الصيانة", "Complete repair")}
                                >
                                  <CheckCircle className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("إلى QA")}</span>
                                </Button>
                              )}
                              {device.status === 'completed' && permissions.maintenanceFinancialDelivery && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-9 px-3 text-primary sm:h-11 sm:w-11 sm:p-0"
                                  onClick={(e) => { e.stopPropagation(); setDeliverSingleConfirm({ id: device.id, deviceModel: device.deviceModel, chargeAmount: device.chargeAmount || 0 }); }}
                                  title={text("تسليم للزبون", "Deliver to customer")} aria-label={text("تسليم للزبون", "Deliver to customer")}
                                >
                                  <Truck className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("تسليم")}</span>
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className={`h-9 px-3 sm:h-11 sm:w-11 sm:p-0 ${device.status === "qa_pending" ? "bg-cyan-50 text-cyan-700" : "text-emerald-700"}`}
                                onClick={(e) => { e.stopPropagation(); setOperationsTarget({ id: device.id, deviceModel: device.deviceModel, status: device.status, qaStatus: device.qaStatus }); }}
                                title={text("طلبات القطع وQA", "Parts and QA")} aria-label={text("طلبات القطع وQA", "Parts and QA")}
                              >
                                <ShieldCheck className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("القطع وQA")}</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-9 px-3 text-indigo-600 sm:h-11 sm:w-11 sm:p-0"
                                onClick={(e) => { e.stopPropagation(); setEngagementTarget({ id: device.id, deviceModel: device.deviceModel, status: device.status }); }}
                                title={text("التواصل وتتبع الزبون", "Customer communication and tracking")} aria-label={text("التواصل وتتبع الزبون", "Customer communication and tracking")}
                              >
                                <MessageCircle className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("التواصل")}</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-9 px-3 text-sky-600 sm:h-11 sm:w-11 sm:p-0"
                                onClick={(e) => { e.stopPropagation(); setInspectionId(device.id); setPreviewPhotoId(null); }}
                                title={text("فحص الاستلام والصور", "Intake inspection and photos")} aria-label={text("فحص الاستلام والصور", "Intake inspection and photos")}
                              >
                                <Eye className="h-4 w-4" /><span className="mr-1 text-xs sm:hidden">{uiCopy("الاستلام")}</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-11 w-11 p-0 text-primary"
                                onClick={(e) => { e.stopPropagation(); printReceipt(device); }}
                                title={text("طباعة إيصال", "Print receipt")} aria-label={text("طباعة إيصال", "Print receipt")}
                              >
                                <Printer className="w-4 h-4" />
                              </Button>
                              {(device.status === 'completed' || device.status === 'delivered') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-11 w-11 p-0 text-green-600"
                                  onClick={(e) => { e.stopPropagation(); printDeliveryReceipt(device); }}
                                  title={text("طباعة إيصال تسليم", "Print delivery receipt")} aria-label={text("طباعة إيصال تسليم", "Print delivery receipt")}
                                >
                                  <Receipt className="w-4 h-4" />
                                </Button>
                              )}
                              {(device.status === 'completed' || device.status === 'delivered') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-11 w-11 p-0 text-amber-600"
                                  onClick={(e) => { e.stopPropagation(); printInternalInvoice(device); }}
                                  title={text("فاتورة داخلية مفصلة", "Detailed internal invoice")} aria-label={text("فاتورة داخلية مفصلة", "Detailed internal invoice")}
                                >
                                  <FileText className="w-4 h-4" />
                                </Button>
                              )}
                              {permissions.maintenanceCancel && <Button
                                size="sm"
                                variant="ghost"
                                className="h-11 w-11 p-0 text-red-600"
                                onClick={(e) => { e.stopPropagation(); setDeleteId(device.id); }}
                                title={text("إلغاء مسبب", "Cancel with reason")} aria-label={text("إلغاء مسبب", "Cancel with reason")}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>

      {/* Table View */}
      {viewMode === 'table' && (
      <Card className="milon-v8-panel hidden overflow-hidden rounded-xl border border-border bg-card sm:block">
        <p className="milon-v8-muted p-3">{text("قائمة الطلبات السابقة — مرّر الجدول أفقياً لعرض الأعمدة الإضافية.", "Previous requests — scroll the table horizontally to see additional columns.")}</p>
        <Table>
          <caption className="sr-only">{text("طلبات الصيانة السابقة: الزبون والجهاز والتاريخ والكلفة والحالة والإجراءات", "Previous repair requests: customer, device, date, cost, status and actions")}</caption>
          <TableHeader>
            <TableRow className="bg-background">
              <TableHead className="text-right"><SortableHeader label={uiCopy("الزبون")} field="customerName" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="text-right"><SortableHeader label={uiCopy("الجهاز")} field="deviceModel" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden md:table-cell text-right font-semibold text-foreground">{uiCopy("المشكلة")}</TableHead>
              <TableHead className="hidden sm:table-cell text-right"><SortableHeader label={uiCopy("التاريخ")} field="receivedDate" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right"><SortableHeader label={uiCopy("التكلفة")} field="partsCost" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right"><SortableHeader label={uiCopy("السعر للزبون")} field="customerPrice" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden lg:table-cell text-right font-semibold text-foreground">{uiCopy("الربح")}</TableHead>
              <TableHead className="hidden sm:table-cell text-right"><SortableHeader label={uiCopy("الحالة")} field="status" currentSortField={sortField} currentSortDirection={sortDirection} onSort={handleSort} /></TableHead>
              <TableHead className="hidden xl:table-cell text-right font-semibold text-foreground">{uiCopy("الأثر")}</TableHead>
              <TableHead className="text-right font-semibold text-foreground">{uiCopy("الإجراءات")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="text-center py-12 text-muted-foreground">{uiCopy("لا توجد طلبات صيانة")}</TableCell>
              </TableRow>
            ) : (
              sortedItems.map((item: any) => {
                const totalCost = (item.partsCost || 0) + (item.laborCost || 0);
                const profit = (item.chargeAmount || 0) - totalCost;
                const todayKey = businessDate();
                const deadlineActive = item.expectedCompletionDate && !["completed", "delivered"].includes(item.status);
                const deadlineState = getMaintenanceDeadlineState(item.expectedCompletionDate, item.status, todayKey, Number(approachingWindowDays));
                const deadlineTone = deadlineState === "overdue" ? "text-red-600" : deadlineState === "today" ? "text-amber-600" : deadlineState === "approaching" ? "text-sky-600" : "text-muted-foreground";
                return (
                  <TableRow key={item.id} className="hover:bg-background/50">
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{item.customerName}</p>
                        {item.customerPhone && (
                          <p className="text-sm text-muted-foreground">{item.customerPhone}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{item.deviceModel}</p>
                        {item.deviceColor && (
                          <p className="text-sm text-muted-foreground">{item.deviceColor}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell max-w-xs truncate text-muted-foreground">
                      {item.issueDescription || "-"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-muted-foreground"><p>{uiCopy("استلام: ")}{formatDate(item.receivedDate)}</p>{item.expectedCompletionDate && <p className={`mt-1 text-xs font-medium ${deadlineTone}`}>{uiCopy("جاهزية: ")}{formatDate(item.expectedCompletionDate)}{deadlineState === "overdue" ? uiCopy(" · متأخر") : deadlineState === "today" ? uiCopy(" · اليوم") : deadlineState === "approaching" ? uiCopy(" · قريب") : ""}</p>}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {item.status === "completed" || item.status === "delivered" ? (
                        <div className="text-sm">
                          <p>{uiCopy("قطع: ")}{(item.partsCost || 0).toLocaleString("en-US")}</p>
                          <p>{uiCopy("عمل: ")}{(item.laborCost || 0).toLocaleString("en-US")}</p>
                        </div>
                      ) : "-"}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell font-medium">
                      <bdi dir="ltr" className="milon-v8-number">{item.chargeAmount != null ? `${item.chargeAmount.toLocaleString("en-US")} IQD` : "—"}</bdi>
                    </TableCell>
                    <TableCell className={`hidden lg:table-cell font-bold ${profit > 0 ? "text-green-600" : profit < 0 ? "text-red-600" : ""}`}>
                      {item.status === "completed" || item.status === "delivered" 
                        ? <bdi dir="ltr" className="milon-v8-number">{profit.toLocaleString("en-US")} IQD</bdi>
                        : "-"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell"><div className="flex flex-col items-start gap-1">{getStatusBadge(item.status, item.paymentMethod)}{getEstimateBadge(item.currentEstimate)}</div></TableCell>
                    <TableCell className="hidden xl:table-cell">
                      {item.status === "delivered" ? (
                        <div className="flex flex-wrap gap-1">
                          {item.linkedDebtId && <Link href="/debts" className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[0.75rem] text-amber-800 hover:bg-amber-100">{uiCopy("دين")}</Link>}
                          {item.cashTransactionId && <Link href="/cash-register" className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[0.75rem] text-emerald-800 hover:bg-emerald-100">{uiCopy("قاصة")}</Link>}
                          {item.journalEntryId && <Link href="/accounting" className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[0.75rem] text-sky-800 hover:bg-sky-100">{uiCopy("يومية")}</Link>}
                          {!item.linkedDebtId && !item.cashTransactionId && !item.journalEntryId && <span className="text-xs text-muted-foreground">{uiCopy("لا أثر مالي")}</span>}
                        </div>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <WorkflowCueButton compact status={item.status} estimate={item.currentEstimate} onOpen={() => setWorkflowTarget(toWorkflowTarget(item))} />
                        {item.status === "received" && permissions.maintenanceDiagnose && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-11 w-11 p-0"
                              onClick={() => handleEdit(item)}
                              aria-label={text(uiCopy`تعديل ${item.deviceModel}`, `Edit ${item.deviceModel}`)}
                            >
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-11 w-11 p-0 text-yellow-600"
                              onClick={() => updateMutation.mutate({ id: item.id, data: { status: "in_progress" } })}
                              aria-label={text(uiCopy`بدء العمل على ${item.deviceModel}`, `Start work on ${item.deviceModel}`)}
                            >
                              <Wrench className="w-4 h-4" />
                            </Button>
                          </>
                        )}
                        {item.status === "in_progress" && permissions.maintenancePrice && permissions.maintenanceParts && permissions.maintenanceComplete && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 w-11 p-0 text-green-600"
                            onClick={() => setCompleteId(item.id)}
                            aria-label={text(uiCopy`إكمال صيانة ${item.deviceModel}`, `Complete repair of ${item.deviceModel}`)}
                          >
                            <CheckCircle className="w-4 h-4" />
                          </Button>
                        )}
                        {item.status === "completed" && permissions.maintenanceFinancialDelivery && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 w-11 p-0 text-primary"
                            onClick={() => setDeliverSingleConfirm({ id: item.id, deviceModel: item.deviceModel, chargeAmount: item.chargeAmount || 0 })}
                            aria-label={text(uiCopy`تسليم ${item.deviceModel} للزبون`, `Deliver ${item.deviceModel} to customer`)}
                          >
                            <Truck className="w-4 h-4" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className={`h-11 w-11 p-0 ${item.status === "qa_pending" ? "bg-cyan-50 text-cyan-700" : "text-emerald-700"}`}
                          onClick={() => setOperationsTarget({ id: item.id, deviceModel: item.deviceModel, status: item.status, qaStatus: item.qaStatus })}
                          title={text("طلبات القطع وQA", "Parts and QA")} aria-label={text("طلبات القطع وQA", "Parts and QA")}
                        >
                          <ShieldCheck className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 w-11 p-0 text-indigo-600"
                          onClick={() => setEngagementTarget({ id: item.id, deviceModel: item.deviceModel, status: item.status })}
                          title={text("التواصل وتتبع الزبون", "Customer communication and tracking")} aria-label={text("التواصل وتتبع الزبون", "Customer communication and tracking")}
                        >
                          <MessageCircle className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 w-11 p-0 text-sky-600"
                          onClick={() => { setInspectionId(item.id); setPreviewPhotoId(null); }}
                          title={text("فحص الاستلام والصور", "Intake inspection and photos")} aria-label={text("فحص الاستلام والصور", "Intake inspection and photos")}
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 w-11 p-0 text-primary"
                          onClick={() => printReceipt(item)}
                          title={text("طباعة إيصال استلام", "Print intake receipt")} aria-label={text("طباعة إيصال استلام", "Print intake receipt")}
                        >
                          <Printer className="w-4 h-4" />
                        </Button>
                        {(item.status === "completed" || item.status === "delivered") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 w-11 p-0 text-green-600"
                            onClick={() => printDeliveryReceipt(item)}
                            title={text("طباعة إيصال تسليم", "Print delivery receipt")} aria-label={text("طباعة إيصال تسليم", "Print delivery receipt")}
                          >
                            <Receipt className="w-4 h-4" />
                          </Button>
                        )}
                        {(item.status === "completed" || item.status === "delivered") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 w-11 p-0 text-amber-600"
                            onClick={() => printInternalInvoice(item)}
                            title={text("فاتورة داخلية مفصلة", "Detailed internal invoice")} aria-label={text("فاتورة داخلية مفصلة", "Detailed internal invoice")}
                          >
                            <FileText className="w-4 h-4" />
                          </Button>
                        )}
                        {permissions.maintenanceCancel && <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 w-11 p-0 text-red-600"
                          onClick={() => setDeleteId(item.id)}
                          title={text("إلغاء مسبب", "Cancel with reason")} aria-label={text("إلغاء مسبب", "Cancel with reason")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
      )}

      {/* Pagination */}
      {extPagination && extPagination.totalPages > 1 && (
        <div className="mt-6 flex justify-center">
          <DataPagination
            pagination={extPagination}
            onPageChange={setExtPage}
          />
        </div>
      )}

      {/* Existing edit draft uses the shared dialog and the same dismissal guard. */}
      <Dialog open={showForm} onOpenChange={(open) => { if (!open && !(createMutation.isPending || updateMutation.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || uploadIntakePhotoMutation.isPending)) extFormUnsaved.confirmClose(resetForm); }}>
        <DialogContent
          showCloseButton={false}
          dir={isRtl ? "rtl" : "ltr"}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-lg"
          onCloseAutoFocus={(event) => { event.preventDefault(); editTriggerRef.current?.focus(); }}
        >
              <DialogHeader className="shrink-0 p-6 border-b border-border text-start">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <Wrench className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <DialogTitle className="text-lg font-semibold text-foreground">
                        {editingId ? text("تعديل طلب الصيانة", "Edit repair request") : text("استلام جهاز للصيانة", "Receive a device for repair")}
                      </DialogTitle>
                      <DialogDescription className="text-sm text-muted-foreground">{text("صيانة خارجية — تبقى المسودة حتى تأكيد الإغلاق", "External maintenance — draft retained until dismissal is confirmed")}</DialogDescription>
                    </div>
                  </div>
                  <Button aria-label={text("إغلاق التعديل", "Close edit")} disabled={createMutation.isPending || updateMutation.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || uploadIntakePhotoMutation.isPending} variant="ghost" size="icon" onClick={() => extFormUnsaved.confirmClose(resetForm)}>
                    <X className="w-5 h-5" />
                  </Button>
                </div>
              </DialogHeader>

              <form onSubmit={handleSubmit} onChange={() => extFormUnsaved.markDirty()} className="flex min-h-0 flex-1 flex-col">
                <div className="milon-v8-dialog-body min-h-0 overflow-y-auto p-6 space-y-4">
                {/* Customer Info Section */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <Label htmlFor="legacy-edit-customer">{text("اسم الزبون *", "Customer name *")}</Label>
                    <div className="mt-1">
                      <CustomerAutocomplete
                        id="legacy-edit-customer"
                        value={formData.customerName}
                        onChange={(name, phone) => {
                          setFormData((prev) => ({
                            ...prev,
                            customerName: name,
                            ...(phone && !prev.customerPhone ? { customerPhone: phone } : {}),
                          }));
                          extFormUnsaved.markDirty();
                        }}
                        placeholder={uiCopy("ابدأ بكتابة اسم الزبون...")}
                      />
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="legacy-edit-phone">{text("رقم الهاتف", "Phone number")}</Label>
                    <Input
                      id="legacy-edit-phone"
                      dir="ltr"
                      value={formData.customerPhone}
                      onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="07xxxxxxxxx"
                    />
                  </div>

                  <div>
                    <Label htmlFor="legacy-edit-received">{text("تاريخ الاستلام", "Received date")}</Label>
                    <Input
                      id="legacy-edit-received"
                      type="date"
                      value={formData.receivedDate}
                      onChange={(e) => setFormData({ ...formData, receivedDate: e.target.value })}
                      className="h-12 mt-1"
                    />
                  </div>

                  <div>
                    <Label htmlFor="external-maintenance-expected-completion">{text("الجاهزية المتوقعة", "Expected readiness")}</Label>
                    <Input
                      id="external-maintenance-expected-completion"
                      name="expectedCompletionDate"
                      type="date"
                      value={formData.expectedCompletionDate}
                      onChange={(e) => setFormData({ ...formData, expectedCompletionDate: e.target.value })}
                      className="h-12 mt-1"
                    />
                  </div>

                  <div>
                    <Label htmlFor="external-maintenance-technician">{text("الفني المكلّف", "Assigned technician")}</Label>
                    <Select value={formData.technicianEmployeeId || "unassigned"} onValueChange={(value) => { setFormData({ ...formData, technicianEmployeeId: value === "unassigned" ? "" : value }); extFormUnsaved.markDirty(); }}>
                      <SelectTrigger id="external-maintenance-technician" className="h-12 mt-1"><SelectValue placeholder={uiCopy("غير مكلّف")} /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">{uiCopy("غير مكلّف")}</SelectItem>
                        {technicians.map((employee) => (
                          <SelectItem key={employee.id} value={employee.id}>{employee.name}{employee.jobTitle ? ` — ${employee.jobTitle}` : ""}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="external-maintenance-priority">{text("أولوية الطابور", "Queue priority")}</Label>
                    <Select value={formData.priority} onValueChange={(value: "low" | "normal" | "high" | "urgent") => { setFormData({ ...formData, priority: value }); extFormUnsaved.markDirty(); }}>
                      <SelectTrigger id="external-maintenance-priority" className="h-12 mt-1"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low">{uiCopy("منخفضة")}</SelectItem>
                        <SelectItem value="normal">{uiCopy("اعتيادية")}</SelectItem>
                        <SelectItem value="high">{uiCopy("عالية")}</SelectItem>
                        <SelectItem value="urgent">{uiCopy("عاجلة")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Multi-device toggle */}
                  {!editingId && (
                    <div className="sm:col-span-2">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={multiMode}
                          onChange={(e) => setMultiMode(e.target.checked)}
                          className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-purple-500"
                        />
                        <span className="text-sm font-medium text-foreground">{uiCopy("استلام أكثر من جهاز لنفس الزبون")}</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Separator */}
                <div className="border-t border-border pt-4">
                  <p className="text-sm font-semibold text-foreground mb-3">{uiCopy("معلومات الجهاز")}</p>
                </div>

                {/* Multi-device list */}
                {multiMode && multiDevices.length > 0 && (
                  <div className="space-y-2 mb-4">
                    <p className="text-xs text-muted-foreground">{uiCopy("الأجهزة المضافة (")}{multiDevices.length}):</p>
                    {multiDevices.map((device, index) => (
                      <div key={index} className="flex items-center justify-between bg-primary/5 dark:bg-teal-900/20 rounded-lg px-3 py-2 border border-teal-200 dark:border-purple-800">
                        <div className="flex-1">
                          <span className="text-sm font-medium text-foreground">{device.deviceModel}</span>
                          {device.deviceColor && <span className="text-xs text-muted-foreground mr-2"> - {device.deviceColor}</span>}
                          {device.issueDescription && <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[250px]">{device.issueDescription}</p>}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50"
                          onClick={() => removeDeviceFromList(index)}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Device fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <Label htmlFor="legacy-edit-model">{text("موديل الجهاز", "Device model")} {!multiMode && '*'}</Label>
                    <Input
                      id="legacy-edit-model"
                      value={formData.deviceModel}
                      onChange={(e) => setFormData({ ...formData, deviceModel: e.target.value })}
                      className="h-12 mt-1"
                      placeholder="iPhone 15 Pro Max"
                      required={!multiMode || multiDevices.length === 0}
                    />
                  </div>

                  <div>
                    <Label htmlFor="legacy-edit-color">{text("اللون", "Color")}</Label>
                    <Input
                      id="legacy-edit-color"
                      value={formData.deviceColor}
                      onChange={(e) => setFormData({ ...formData, deviceColor: e.target.value })}
                      className="h-12 mt-1"
                      placeholder={uiCopy("أسود")}
                    />
                  </div>

                  <div>
                    <Label htmlFor="legacy-edit-imei">IMEI</Label>
                    <Input
                      id="legacy-edit-imei"
                      dir="ltr"
                      value={formData.deviceImei}
                      onChange={(e) => setFormData({ ...formData, deviceImei: e.target.value })}
                      className="h-12 mt-1 font-mono"
                      placeholder="123456789012345"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Label htmlFor="legacy-edit-issue">{text("وصف المشكلة", "Issue description")}</Label>
                    <Textarea
                      id="legacy-edit-issue"
                      dir="auto"
                      value={formData.issueDescription}
                      onChange={(e) => setFormData({ ...formData, issueDescription: e.target.value })}
                      className="mt-1"
                      placeholder={uiCopy("وصف المشكلة التي يعاني منها الجهاز...")}
                      rows={3}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Label htmlFor="legacy-edit-notes">{text("ملاحظات", "Notes")}</Label>
                    <Input
                      id="legacy-edit-notes"
                      dir="auto"
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      className="h-12 mt-1"
                      placeholder={uiCopy("ملاحظات إضافية...")}
                    />
                  </div>
                </div>

                {!editingId && <MaintenanceIntakeChecklist values={formData} multiMode={multiMode} selectedFiles={intakePhotos} onFilesChange={setIntakePhotos} onChange={(patch) => setFormData((current) => ({ ...current, ...patch }))} />}

                {/* Add device button (multi-mode only) */}
                {multiMode && !editingId && (
                  <div className="pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={addDeviceToList}
                      className="w-full h-10 rounded-xl border-dashed border-purple-300 text-primary hover:bg-primary/5 hover:text-primary"
                    >
                      <Plus className="w-4 h-4 ml-1.5" />{uiCopy("إضافة جهاز آخر")}</Button>
                  </div>
                )}

                </div>
                <DialogFooter className="milon-v8-dialog-footer shrink-0 border-t border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => extFormUnsaved.confirmClose(resetForm)}
                    disabled={createMutation.isPending || updateMutation.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || uploadIntakePhotoMutation.isPending}
                    className="flex-1 h-12 rounded-xl"
                  >
                    {text("إلغاء", "Cancel")}
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1 h-12 bg-primary hover:bg-primary/90 rounded-xl"
                    disabled={createMutation.isPending || updateMutation.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || uploadIntakePhotoMutation.isPending || (!editingId && !formData.privacyAcknowledged)}
                  >
                    {editingId ? uiCopy("تحديث") : multiMode && multiDevices.length > 0 ? uiCopy`استلام ${multiDevices.length + (formData.deviceModel ? 1 : 0)} جهاز` : uiCopy("استلام الجهاز")}
                  </Button>
                </DialogFooter>
              </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(inspectionId)} onOpenChange={(open) => { if (!open) { setInspectionId(null); setPreviewPhotoId(null); } }}>
        <DialogContent className="milon-v8-dialog-body max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-teal-600" />{uiCopy(" فحص الاستلام والصور الخاصة")}</DialogTitle>
            <DialogDescription>{uiCopy("سجل الحالة الذي اعتمده موظف الاستلام. الصور تفتح برابط تخزين موقّع ومؤقت.")}</DialogDescription>
          </DialogHeader>
          {(() => {
            const inspected = items.find((item: any) => item.id === inspectionId);
            if (!inspected) return <p className="py-8 text-center text-sm text-muted-foreground">{uiCopy("تعذر تحميل بيانات الفحص.")}</p>;
            let accessories: string[] = [];
            try { accessories = JSON.parse(inspected.intakeAccessories || "[]"); } catch { accessories = []; }
            const screenLabels: Record<string, string> = { good: "سليمة", scratched: "خدوش", cracked: "مكسورة", unknown: "غير مفحوصة" };
            const bodyLabels: Record<string, string> = { good: "سليم", scratched: "خدوش", dented: "انبعاج", damaged: "متضرر", unknown: "غير مفحوص" };
            return <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-2xl bg-muted/40 p-4 text-sm sm:grid-cols-4">
                <InspectionValue label={uiCopy("الشاشة")} value={screenLabels[inspected.intakeScreenCondition || "unknown"]} />
                <InspectionValue label={uiCopy("الهيكل")} value={bodyLabels[inspected.intakeBodyCondition || "unknown"]} />
                <InspectionValue label={uiCopy("التشغيل")} value={inspected.intakePowersOn ? "يعمل" : "لا يعمل"} />
                <InspectionValue label={uiCopy("آثار سوائل")} value={inspected.intakeLiquidDamage ? "نعم" : "لا"} />
              </div>
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <CheckSummary label={uiCopy("النسخة الاحتياطية")} checked={inspected.backupConfirmed} />
                <CheckSummary label={uiCopy("إزالة الشريحة")} checked={inspected.simRemovedConfirmed} />
                <CheckSummary label={uiCopy("وضع الصيانة")} checked={inspected.repairModeConfirmed} />
                <CheckSummary label={uiCopy("إزالة قفل الجهاز")} checked={inspected.deviceLockRemovedConfirmed} />
              </div>
              <div className="rounded-xl border p-3 text-sm"><span className="font-medium">{uiCopy("الملحقات:")}</span> {accessories.length ? accessories.join("، ") : uiCopy("لا توجد ملحقات مسجلة")}</div>
              {inspected.intakeNotes && <div className="rounded-xl border p-3 text-sm"><span className="font-medium">{uiCopy("ملاحظات الحالة:")}</span> {inspected.intakeNotes}</div>}
              <MaintenanceFinancialPanel id={inspected.id} status={inspected.status} record={inspected} onChanged={() => { void refetch(); }} />
              <div>
                <h4 className="mb-2 flex items-center gap-2 font-medium"><Camera className="h-4 w-4" />{uiCopy(" صور الاستلام")}</h4>
                {inspectionPhotosLoading ? <TableSkeleton rows={2} columns={2} /> : inspectionPhotos.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{inspectionPhotos.map((photo: any) => <Button key={photo.id} type="button" variant="outline" className="h-auto min-h-16 flex-col text-xs" onClick={() => setPreviewPhotoId(photo.id)}><Camera className="mb-1 h-5 w-5" />{Math.max(1, Math.round(photo.sizeBytes / 1024))} KB</Button>)}</div> : <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{uiCopy("لا توجد صور استلام لهذا الجهاز.")}</p>}
              </div>
              {previewPhoto?.url && <img src={previewPhoto.url} alt={uiCopy("صورة فحص استلام الجهاز")} className="max-h-[420px] w-full rounded-2xl border bg-black/5 object-contain" />}
            </div>;
          })()}
        </DialogContent>
      </Dialog>

      {/* Complete Maintenance Dialog */}
      <AlertDialog open={!!completeId} onOpenChange={(open) => { if (!open && !completionLock.current && !completeMutation.isPending) { setCompleteId(null); setCompletionError(""); } }}>
        <AlertDialogContent className="bg-card rounded-2xl" dir={isRtl ? "rtl" : "ltr"} aria-busy={completeMutation.isPending}>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" />{uiCopy("إكمال الصيانة")}</AlertDialogTitle>
            <AlertDialogDescription>{uiCopy("تُحسب كلفة القطع من المخزون، ويجب أن يطابق مبلغ الزبون آخر عرض سعر معتمد. لصيانة الضمان يبقى المبلغ صفراً.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="rounded-xl border border-border bg-muted/30 p-3 font-semibold" dir="auto">{items.find((item: any) => item.id === completeId)?.deviceModel || completeId}</p>
          <fieldset disabled={completeMutation.isPending} className="milon-v8-dialog-body py-4 space-y-4">
            <div>
              <Label htmlFor="legacy-complete-labor" className="text-sm font-medium text-muted-foreground">{text("تكلفة العمل/الصيانة (IQD)", "Labor / repair cost (IQD)")}</Label>
              <Input
                id="legacy-complete-labor"
                dir="ltr"
                type="number"
                value={completeForm.laborCost || ""}
                onChange={(e) => setCompleteForm({ ...completeForm, laborCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div>
              <Label htmlFor="legacy-complete-charge" className="text-sm font-medium text-muted-foreground">{text("السعر للزبون (IQD)", "Customer price (IQD)")}</Label>
              <Input
                id="legacy-complete-charge"
                dir="ltr"
                type="number"
                value={completeForm.chargeAmount || ""}
                readOnly={Boolean(approvedCompletionEstimate)}
                onChange={(e) => setCompleteForm({ ...completeForm, chargeAmount: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
              {approvedCompletionEstimate && <p className="mt-1 text-xs text-emerald-700">{uiCopy("مقفل على عرض السعر المعتمد رقم ")}{approvedCompletionEstimate.version}</p>}
            </div>
            {approvedCompletionEstimate && (
              <div className="rounded-xl border bg-muted/30 p-3">
                <p className="text-sm font-medium text-foreground">{uiCopy("نطاق القطع المعتمد")}</p>
                <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {(approvedCompletionEstimate.items || []).filter((item: any) => item.itemType === "part").length ? (approvedCompletionEstimate.items || []).filter((item: any) => item.itemType === "part").map((item: any) => <div key={item.id} className="flex justify-between gap-3"><span>{item.description}</span><span>{item.quantity} × {Number(item.unitPrice || 0).toLocaleString("en-US")}</span></div>) : <p>{uiCopy("لا توجد قطع ضمن العرض.")}</p>}
                </div>
                {approvedInventoryParts.length > 0 && <p className="mt-2 text-xs font-medium text-sky-700">{uiCopy("سيخصم الخادم ")}{approvedInventoryParts.length}{uiCopy(" صنف مرتبط من مخزون المتجر بعد التحقق من الكمية.")}</p>}
              </div>
            )}
            <div>
              <Label htmlFor="legacy-complete-date" className="text-sm font-medium text-muted-foreground">{text("تاريخ الإكمال", "Completion date")}</Label>
              <Input
                id="legacy-complete-date"
                type="date"
                value={completeForm.completedDate}
                onChange={(e) => setCompleteForm({ ...completeForm, completedDate: e.target.value })}
                className="mt-2 h-11 bg-background border-0 rounded-xl"
              />
            </div>
            <div className="p-3 bg-green-500/10 rounded-xl space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-green-700">{uiCopy("هامش قبل كلفة القطع:")}</span>
                <span className="text-lg font-bold text-green-800">
                  {(completeForm.chargeAmount - completeForm.laborCost).toLocaleString("en-US")} IQD
                </span>
              </div>
              <p className="text-xs text-green-700">{uiCopy("يعتمد الربح النهائي على كلفة القطع المستهلكة التي يحسبها الخادم.")}</p>
            </div>
          </fieldset>
          {completionError && <p role="alert" className="milon-v8-state milon-v8-status--danger break-words">{completionError}</p>}
          <AlertDialogFooter className="milon-v8-dialog-footer">
            <AlertDialogCancel disabled={completeMutation.isPending} className="rounded-xl">{text("إلغاء", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); handleComplete(); }}
              disabled={completeMutation.isPending}
              className="bg-primary hover:bg-primary/90 text-white rounded-xl"
            >
              <CheckCircle className="w-4 h-4 mr-2" />
              {completeMutation.isPending ? text("جارٍ الإكمال…", "Completing…") : text("إكمال الصيانة", "Complete repair")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reasoned cancellation dialog */}
      <AlertDialog open={!!deleteId} onOpenChange={(open) => { if (!open) { setDeleteId(null); setCancellationReason(""); } }}>
        <AlertDialogContent className="bg-card rounded-2xl" dir={isRtl ? "rtl" : "ltr"}>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="w-5 h-5" />{uiCopy("إلغاء طلب الصيانة")}</AlertDialogTitle>
            <AlertDialogDescription className="text-right">{text("سيبقى الطلب محفوظاً. لا تعاد قطعة للمخزون إلا بإثبات استرجاع فعلي. رد عهدة الجهاز إجراء مستقل، ولا تضاف رسوم تشخيص تلقائياً.", "The request remains archived. Parts return to stock only with physical return evidence. Custody release is separate and adds no automatic diagnosis fee.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="maintenance-cancellation-reason">{uiCopy("سبب الإلغاء")}</Label>
            <Textarea
              id="maintenance-cancellation-reason"
              name="maintenanceCancellationReason"
              value={cancellationReason}
              onChange={(event) => setCancellationReason(event.target.value)}
              placeholder={uiCopy("مثال: طلب الزبون إيقاف الإصلاح قبل التسليم")}
              className="min-h-24 resize-none"
              maxLength={500}
            />
            <p className="text-xs text-muted-foreground">{uiCopy("خمسة أحرف على الأقل — لا يمكن إلغاء طلب مسلّم.")}</p>
            <MaintenanceCancellationParts review={cancellationParts} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">{uiCopy("إلغاء")}</AlertDialogCancel>
            <Button
              onClick={() => {
                if (!deleteId || !cancellationParts.ready || deleteMutation.isPending) return;
                const payload = { id: deleteId, reason: cancellationReason.trim(), returnedParts: cancellationParts.returnedParts };
                const fingerprint = JSON.stringify(payload);
                if (cancellationKey.current.fingerprint !== fingerprint) cancellationKey.current = { fingerprint, requestId: crypto.randomUUID() };
                deleteMutation.mutate({ ...payload, requestId: cancellationKey.current.requestId });
              }}
              disabled={cancellationReason.trim().length < 5 || deleteMutation.isPending || !cancellationParts.ready}
              className="bg-red-600 hover:bg-red-700 text-white rounded-xl"
            >{uiCopy("تأكيد إلغاء الطلب")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Single Deliver Confirmation Dialog */}
      <AlertDialog open={!!deliverSingleConfirm} onOpenChange={(open) => { if (!open && !deliveryLock.current && !deliverMutation.isPending) { setDeliverSingleConfirm(null); setDeliveryError(""); } }}>
        <AlertDialogContent className="bg-card rounded-2xl" dir={isRtl ? "rtl" : "ltr"} aria-busy={deliverMutation.isPending}>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-primary">
              <Truck className="w-5 h-5" />{uiCopy("تسليم الجهاز")}</AlertDialogTitle>
            <AlertDialogDescription className="text-start space-y-3">
              <span className="block text-base">{uiCopy("هل تريد تسليم ")}<strong className="text-foreground">{deliverSingleConfirm?.deviceModel}</strong>{uiCopy(" للزبون؟")}</span>
              <span className="block p-3 bg-muted rounded-xl">
                <span className="flex items-center justify-between">
                  <span className="text-muted-foreground">{uiCopy("المبلغ:")}</span>
                  <span dir="ltr" className="milon-v8-number font-bold text-foreground text-lg">{deliverSingleConfirm?.chargeAmount?.toLocaleString("en-US")}{uiCopy(" د.ع")}</span>
                </span>
              </span>
              <span className="block mt-3">
                <span className="block text-sm text-muted-foreground mb-2">{uiCopy("طريقة الدفع:")}</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={deliverMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "cash"}
                    onClick={() => setDeliverPaymentMethod("cash")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "cash"
                        ? "bg-green-100 border-green-500 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("نقدي", "Cash")}
                  </button>
                  <button
                    type="button"
                    disabled={deliverMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "card"}
                    onClick={() => setDeliverPaymentMethod("card")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "card"
                        ? "bg-primary/10 border-primary text-primary dark:bg-emerald-900/30 dark:text-emerald-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("بطاقة", "Card")}
                  </button>
                  <button
                    type="button"
                    disabled={deliverMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "credit"}
                    onClick={() => setDeliverPaymentMethod("credit")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "credit"
                        ? "bg-amber-100 border-amber-500 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("آجل", "Credit")}
                  </button>
                </span>
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {bankEnabled && deliverPaymentMethod === "card" && <BankDocumentControl enabled={permissions.accountingManage} disabled={deliverMutation.isPending} currency="IQD" paymentMethod="card" value={deliveryBank} onChange={setDeliveryBank} required />}
          {deliveryError && <p role="alert" className="milon-v8-state milon-v8-status--danger break-words">{deliveryError}</p>}
          <AlertDialogFooter className="milon-v8-dialog-footer flex gap-2 sm:gap-2">
            <AlertDialogCancel disabled={deliverMutation.isPending} className="rounded-xl">{text("إلغاء", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deliverMutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (deliverSingleConfirm && !deliveryLock.current && !deliverMutation.isPending) {
                  const selection=deliverySelection([deliverSingleConfirm.id]); if(!selection) return;
                  deliveryLock.current = true;
                  setDeliveryError("");
                  deliverMutation.mutate({ id: deliverSingleConfirm.id, paymentMethod: deliverPaymentMethod, ...selection });
                }
              }}
              className="bg-primary hover:bg-primary/90 text-white rounded-xl"
            >
              <Truck className="w-4 h-4 ml-1" />
              {deliverMutation.isPending ? text("جارٍ التسليم…", "Delivering…") : text("تأكيد التسليم", "Confirm delivery")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Deliver All Confirmation Dialog */}
      <AlertDialog open={!!deliverAllConfirm} onOpenChange={(open) => { if (!open && !deliveryLock.current && !deliverAllMutation.isPending) { setDeliverAllConfirm(null); setDeliveryError(""); } }}>
        <AlertDialogContent className="bg-card rounded-2xl" dir={isRtl ? "rtl" : "ltr"} aria-busy={deliverAllMutation.isPending}>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-primary">
              <CheckCheck className="w-5 h-5" />{uiCopy("تأكيد تسليم جميع الأجهزة")}</AlertDialogTitle>
            <AlertDialogDescription className="text-start space-y-3">
              <span className="block text-base">{uiCopy("هل تريد تسليم جميع الأجهزة المكتملة للزبون ")}<strong className="text-foreground">{deliverAllConfirm?.customerName}</strong>؟</span>
              <span className="block mt-3 p-3 bg-muted rounded-xl space-y-2">
                <span className="flex items-center justify-between">
                  <span className="text-muted-foreground">{uiCopy("عدد الأجهزة:")}</span>
                  <span className="font-bold text-foreground text-lg">{deliverAllConfirm?.count}{uiCopy(" جهاز")}</span>
                </span>
                <span className="flex items-center justify-between border-t border-border pt-2">
                  <span className="text-muted-foreground">{uiCopy("المبلغ الإجمالي:")}</span>
                  <span dir="ltr" className="milon-v8-number font-bold text-foreground text-lg">{deliverAllConfirm?.totalAmount?.toLocaleString("en-US")}{uiCopy(" د.ع")}</span>
                </span>
              </span>
              <span className="block mt-3">
                <span className="block text-sm text-muted-foreground mb-2">{uiCopy("طريقة الدفع:")}</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={deliverAllMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "cash"}
                    onClick={() => setDeliverPaymentMethod("cash")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "cash"
                        ? "bg-green-100 border-green-500 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("نقدي", "Cash")}
                  </button>
                  <button
                    type="button"
                    disabled={deliverAllMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "card"}
                    onClick={() => setDeliverPaymentMethod("card")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "card"
                        ? "bg-primary/10 border-primary text-primary dark:bg-emerald-900/30 dark:text-emerald-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("بطاقة", "Card")}
                  </button>
                  <button
                    type="button"
                    disabled={deliverAllMutation.isPending}
                    aria-pressed={deliverPaymentMethod === "credit"}
                    onClick={() => setDeliverPaymentMethod("credit")}
                    className={`flex-1 min-h-12 py-2 px-3 rounded-lg text-sm font-medium border transition-all ${
                      deliverPaymentMethod === "credit"
                        ? "bg-amber-100 border-amber-500 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                        : "bg-card border-border text-muted-foreground hover:border-foreground/30"
                    }`}
                  >
                    {text("آجل", "Credit")}
                  </button>
                </span>
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {bankEnabled && deliverPaymentMethod === "card" && <BankDocumentControl enabled={permissions.accountingManage} disabled={deliverAllMutation.isPending} currency="IQD" paymentMethod="card" value={deliveryBank} onChange={setDeliveryBank} required />}
          {deliveryError && <p role="alert" className="milon-v8-state milon-v8-status--danger break-words">{deliveryError}</p>}
          <AlertDialogFooter className="milon-v8-dialog-footer flex gap-2 sm:gap-2">
            <AlertDialogCancel disabled={deliverAllMutation.isPending} className="rounded-xl">{text("إلغاء", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deliverAllMutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (deliverAllConfirm && !deliveryLock.current && !deliverAllMutation.isPending) {
                  const selection=deliverySelection(deliverAllConfirm.ids); if(!selection) return;
                  deliveryLock.current = true;
                  setDeliveryError("");
                  deliverAllMutation.mutate({ ids: deliverAllConfirm.ids, paymentMethod: deliverPaymentMethod, ...selection });
                }
              }}
              className="bg-primary hover:bg-primary/90 text-white rounded-xl"
            >
              <CheckCheck className="w-4 h-4 ml-1" />
              {deliverAllMutation.isPending ? text("جارٍ التسليم…", "Delivering…") : text("تأكيد التسليم", "Confirm delivery")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
            </AlertDialog>

      <MaintenanceDiagnosisEstimatePanel
        open={Boolean(workflowTarget)}
        onOpenChange={(open) => { if (!open) setWorkflowTarget(null); }}
        maintenanceId={workflowTarget?.id || null}
        deviceModel={workflowTarget?.deviceModel}
        maintenanceStatus={workflowTarget?.status}
        customerName={workflowTarget?.customerName}
        issueDescription={workflowTarget?.issueDescription}
        intake={workflowTarget?.intake}
        onUpdated={() => { refetch(); refetchProfitStats(); }}
      />

      <MaintenancePartsQaPanel
        target={operationsTarget}
        canManageParts={permissions.maintenanceParts}
        canQa={permissions.maintenanceQa}
        canFinancial={permissions.maintenanceFinancialDelivery}
        canViewSuppliers={permissions.suppliersView}
        businessSettings={businessSettings}
        printDocument={printViaIframe}
        onClose={() => setOperationsTarget(null)}
        onChanged={() => { refetch(); refetchProfitStats(); }}
      />

      <MaintenanceEngagementPanel
        open={Boolean(engagementTarget)}
        onOpenChange={(open) => { if (!open) setEngagementTarget(null); }}
        target={engagementTarget}
        canManage={permissions.maintenanceManage}
        onChanged={() => void refetch()}
      />

      <UnsavedChangesDialog
        open={extFormUnsaved.showDialog}
        onConfirm={extFormUnsaved.handleConfirmClose}
        onCancel={extFormUnsaved.handleCancelClose}
      />
    </div>
  );
}
// ==========================================
// MAIN MAINTENANCE PAGE WITH TABS
// ==========================================
