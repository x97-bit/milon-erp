import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * InternalMaintenanceTab - Track items sent from inventory for maintenance
 */
import { ServiceAlertDialogContent as AlertDialogContent } from "@/components/maintenance/ServiceNavigation";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import React, { useState, useMemo, useEffect, useRef } from "react";
import { useMaintenanceLocalDraft } from "@/components/maintenance/MaintenanceLocalLeaveGuard";
import "@/styles/internal-maintenance-completion.css";
import { Link } from "wouter";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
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
} from "lucide-react";
import { playPageFlipOpenSound, playPageFlipCloseSound } from "@/lib/scanSounds";
import { SearchableSelect } from "@/components/SearchableSelect";
import { MaintenanceWorkTimer } from "@/components/maintenance/MaintenanceWorkTimer";
import { usePermissions } from "@/hooks/usePermissions";
import { MaintenanceKpiCard, MaintenanceListState, MaintenanceQueueHeader, maintenanceHeaderActionClass, maintenanceHeaderBadgeClass } from "@/components/maintenance/MaintenanceWorkspaceUi";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

export default function InternalMaintenanceTab() {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, locale: dateLanguage } = useWorkspaceLanguage();
  const reducedMotion = useReducedMotion();
  const { permissions } = usePermissions();
  const utils = trpc.useUtils();
  const completionInFlight = useRef(false);
  const startInFlight = useRef(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("in_maintenance");
  const [returnId, setReturnId] = useState<string | null>(null);
  const [returnForm, setReturnForm] = useState({
    laborCost: 0,
  });
  
  // Spare parts state
  const [showPartsModal, setShowPartsModal] = useState<string | null>(null);
  const [partQuantity, setPartQuantity] = useState(1);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);

  // Details view state
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [showDetails, setShowDetails] = useState(false);
  
  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const editInFlight = useRef(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [editForm, setEditForm] = useState<{
    description: string;
    technicianEmployeeId: string;
    priority: "low" | "normal" | "high" | "urgent";
    costDinar: number;
    notes: string;
    status: "pending" | "in_progress" | "completed";
  }>({
    description: "",
    technicianEmployeeId: "",
    priority: "normal",
    costDinar: 0,
    notes: "",
    status: "pending",
  });
  
  // Expanded rows for inline details
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  // Radix owns Escape for the topmost layer; document listeners must not close parents.
  const editBaseline = useRef<typeof editForm | null>(null);
  useWorkspaceLeaveGuard(showDetails && editMode && Boolean(editBaseline.current) && JSON.stringify(editForm) !== JSON.stringify(editBaseline.current), text("لديك تغييرات غير محفوظة. مغادرة الصفحة؟", "You have unsaved changes. Leave this page?"));

  // Queries
  const { data: maintenanceItems = [], isLoading, isError, error: listError, refetch: refetchMaintenance } = trpc.maintenance.list.useQuery();
  const { data: technicians = [], isLoading: techniciansLoading, isError: techniciansError, refetch: refetchTechnicians } = trpc.maintenance.technicians.useQuery();
  const { data: suppliers = [], isLoading: suppliersLoading, isError: suppliersError } = trpc.suppliers.list.useQuery();
  const { data: spareParts = [], isLoading: partsLoading, isError: partsError, refetch: refetchParts } = trpc.inventory.listAvailable.useQuery({ productType: 'spare_part' }, {
    select: (data: any[]) => data.filter((i: any) => i.productType === 'spare_part' && (i.quantity || 0) > 0),
  });

  // Mutations
  const completeMaintenance = trpc.maintenance.complete.useMutation({
    onSuccess: () => {
      // Refresh authoritative read projections only after the server commits.
      void utils.inventory.list.invalidate();
      void utils.inventory.listAvailable.invalidate();
      void utils.inventory.summary.invalidate();
      void utils.supplierPurchases.list.invalidate();
      void utils.supplierPurchases.listBySupplier.invalidate();
      toast.success(text("تم إكمال الصيانة وإرسال الجهاز للمخزون", "Maintenance completed and device returned to inventory"));
      refetchMaintenance();
      setReturnId(null);
      setReturnForm({ laborCost: 0 });
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => { completionInFlight.current = false; },
  });
  
  const startMaintenance = trpc.maintenance.update.useMutation({
    onSuccess: async () => {
      toast.success(text("تم بدء الصيانة بنجاح", "Maintenance started successfully"));
      // Do not offer completion from an optimistic status or mutation response.
      // Keep the start lock until the authoritative list refresh finishes.
      await refetchMaintenance();
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => { startInFlight.current = false; },
  });

  const updateMaintenance = trpc.maintenance.update.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const assignTechnicianMutation = trpc.maintenance.assignTechnician.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const setPriorityMutation = trpc.maintenance.setPriority.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const pauseWorkMutation = trpc.maintenance.pauseWork.useMutation({
    onSuccess: () => refetchMaintenance(),
    onError: (err) => toast.error(err.message),
  });

  const resumeWorkMutation = trpc.maintenance.resumeWork.useMutation({
    onSuccess: () => refetchMaintenance(),
    onError: (err) => toast.error(err.message),
  });

  const addPartMutation = trpc.maintenance.addPart.useMutation({
    onSuccess: () => {
      toast.success(text("تم إضافة قطعة الغيار بنجاح", "Spare part added successfully"));
      refetchMaintenance();
      setShowPartsModal(null);
      setSelectedPartId(null);
      setPartQuantity(1);
    },
    onError: (err) => toast.error(err.message),
  });

  const removePartMutation = trpc.maintenance.removePart.useMutation({
    onSuccess: () => {
      toast.success(text("تم إزالة قطعة الغيار وإعادة الكمية للمخزون", "Spare part removed and quantity returned to inventory"));
      refetchMaintenance();
    },
    onError: (err) => toast.error(err.message),
  });

  useMaintenanceLocalDraft(
    (showDetails && editMode && Boolean(editBaseline.current) && JSON.stringify(editForm) !== JSON.stringify(editBaseline.current)) ||
      Boolean(returnId && returnForm.laborCost) || Boolean(showPartsModal && selectedPartId),
    text("لديك تغييرات صيانة غير محفوظة. تبديل القسم يتجاهلها؟", "You have unsaved maintenance changes. Discard them and switch workspace?"),
    editSaving || completeMaintenance.isPending || startMaintenance.isPending || updateMaintenance.isPending || assignTechnicianMutation.isPending || setPriorityMutation.isPending || pauseWorkMutation.isPending || resumeWorkMutation.isPending || addPartMutation.isPending || removePartMutation.isPending
  );

  const getSupplierName = (supplierId: string | null) => {
    if (!supplierId) return text("غير معروف", "Unknown");
    if (suppliersLoading) return text("جارٍ تحميل اسم المورد", "Loading supplier name");
    if (suppliersError) return text("تعذر تحميل اسم المورد", "Could not load supplier name");
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    return supplier?.name || text("غير معروف", "Unknown");
  };

  // Filter maintenance items based on status
  const filteredItems = useMemo(() => {
    let items = maintenanceItems.filter((item: any) => {
      if (statusFilter === "in_maintenance") {
        return item.status === "pending" || item.status === "in_progress";
      } else if (statusFilter === "completed") {
        return item.status === "completed";
      } else if (statusFilter === "all") {
        return true;
      }
      return item.status === "pending" || item.status === "in_progress";
    });

    if (searchQuery) {
      items = items.filter((item: any) =>
        item.model?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.imei?.toLowerCase().includes(searchQuery.toLowerCase())
      );
    }

    return items;
  }, [maintenanceItems, searchQuery, statusFilter]);

  // Stats
  const stats = useMemo(() => {
    const inMaintenance = maintenanceItems.filter((i: any) => i.status === "pending" || i.status === "in_progress").length;
    const pending = maintenanceItems.filter((i: any) => i.status === "pending").length;
    const ready = maintenanceItems.filter((i: any) => i.status === "completed").length;
    const totalCost = maintenanceItems.reduce((sum: number, i: any) => sum + (i.totalMaintenanceCostDinar || 0), 0);
    return { inMaintenance, pending, ready, totalCost };
  }, [maintenanceItems]);

  const getStatusBadge = (status: string | null) => {
    switch (status) {
      case "pending":
        return <span className="milon-v8-status--warning px-3 py-1.5 text-sm font-medium rounded-full flex items-center gap-1"><Clock className="w-3 h-3" aria-hidden="true" /> {text("قيد الانتظار", "Pending")}</span>;
      case "in_progress":
        return <span className="milon-v8-status--warning px-3 py-1.5 text-sm font-medium rounded-full flex items-center gap-1"><Wrench className="w-3 h-3" aria-hidden="true" /> {text("في الصيانة", "In maintenance")}</span>;
      case "completed":
        return <span className="milon-v8-status--success px-3 py-1.5 text-sm font-medium rounded-full flex items-center gap-1"><CheckCircle className="w-3 h-3" aria-hidden="true" /> {text("مكتمل", "Completed")}</span>;
      case "cancelled":
        return <span className="milon-v8-status--neutral px-3 py-1.5 text-sm font-medium rounded-full flex items-center gap-1"><X className="w-3 h-3" aria-hidden="true" /> {text("ملغى", "Cancelled")}</span>;
      default:
        return <span className="milon-v8-status--neutral px-3 py-1.5 text-sm font-medium rounded-full flex items-center gap-1"><Clock className="w-3 h-3" aria-hidden="true" /> {text("قيد الانتظار", "Pending")}</span>;
    }
  };

  const getPriorityName = (priority: string) => priority === "urgent" ? text("عاجلة", "Urgent") : priority === "high" ? text("عالية", "High") : priority === "low" ? text("منخفضة", "Low") : text("اعتيادية", "Normal");
  const getTechnicianName = (item: any) => item.technicianName || (item.assignedTechnicianEmployeeId && techniciansLoading ? text("جارٍ تحميل اسم الفني", "Loading technician name") : item.assignedTechnicianEmployeeId && techniciansError ? text("تعذر تحميل اسم الفني", "Could not load technician name") : text("غير مكلّف", "Unassigned"));

  const handleStart = (id: string) => {
    const item = maintenanceItems.find((item: any) => item.id === id);
    if (item?.status !== "pending" || !permissions.maintenanceDiagnose || startMaintenance.isPending || startInFlight.current) return;
    // Serialize same-tick clicks across mobile, table, and expanded actions.
    startInFlight.current = true;
    startMaintenance.mutate({ id, data: { status: "in_progress" } });
  };

  const handleOpenCompletion = (id: string) => {
    const item = maintenanceItems.find((item: any) => item.id === id);
    if (item?.status !== "in_progress" || !permissions.maintenanceComplete || startInFlight.current) return;
    setReturnId(id);
  };

  const completionItem = returnId ? maintenanceItems.find((item: any) => item.id === returnId) : null;
  const canComplete = completionItem?.status === "in_progress" && permissions.maintenanceComplete;

  const handleComplete = () => {
    const currentItem = maintenanceItems.find((item: any) => item.id === returnId);
    if (!returnId || currentItem?.status !== "in_progress" || !permissions.maintenanceComplete || startInFlight.current || completeMaintenance.isPending || completionInFlight.current) return;
    // Protect same-tick clicks before the mutation's pending state rerenders.
    completionInFlight.current = true;
    completeMaintenance.mutate({
      maintenanceId: returnId,
      laborCostDinar: returnForm.laborCost,
    });
  };

  const completionPartsCost = Number(completionItem?.partsCostTotal || 0);
  const partsItem = showPartsModal ? maintenanceItems.find((item: any) => item.id === showPartsModal) : null;
  
  const handleViewDetails = (item: any) => {
    if (editInFlight.current) return;
    setEditError("");
    setSelectedItem(item);
    setEditForm({
      description: item.description || "",
      technicianEmployeeId: item.assignedTechnicianEmployeeId || "",
      priority: item.priority || "normal",
      costDinar: item.costDinar || 0,
      notes: item.notes || "",
      status: item.status || "pending",
    });
    setShowDetails(true);
    setEditMode(false);
  };
  
  const handleSaveEdit = async () => {
    if (!selectedItem || editInFlight.current) return;
    editInFlight.current = true;
    setEditSaving(true);
    setEditError("");
    let phase = "details";
    try {
      await updateMaintenance.mutateAsync({
        id: selectedItem.id,
        data: {
          description: editForm.description,
          costDinar: editForm.costDinar,
          notes: editForm.notes,
          ...(selectedItem.status === "pending" && editForm.status === "in_progress" ? { status: "in_progress" as const } : {}),
        },
      });
      if (editForm.technicianEmployeeId) {
        phase = "technician";
        await assignTechnicianMutation.mutateAsync({ id: selectedItem.id, technicianEmployeeId: editForm.technicianEmployeeId, reason: "تحديث تكليف الفني من شاشة الصيانة الداخلية" });
      }
      phase = "priority";
      await setPriorityMutation.mutateAsync({ id: selectedItem.id, priority: editForm.priority, reason: "تحديث أولوية الطابور من شاشة الصيانة الداخلية" });
      phase = "refresh";
      const refreshed = await refetchMaintenance();
      if (refreshed.error) throw refreshed.error;
      const updated = refreshed.data?.find((item: any) => item.id === selectedItem.id);
      if (updated) setSelectedItem(updated);
      toast.success(text("اكتملت خطوات حفظ تغييرات الصيانة", "Maintenance changes saved"));
      setEditMode(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : text("تعذر إتمام الطلب", "Could not complete the request");
      const context = phase === "details"
        ? text("تعذر تأكيد حفظ التفاصيل. بقيت المسودة دون إعادة إرسال تلقائية.", "Details could not be confirmed. Your draft is retained without automatic resubmission.")
        : phase === "technician"
          ? text("حُفظت التفاصيل، لكن تعذر تأكيد تكليف الفني؛ لم تُرسل خطوة الأولوية. راجع الطابور قبل إعادة الحفظ.", "Details were saved, but technician assignment could not be confirmed; priority was not submitted. Review the queue before saving again.")
          : phase === "priority"
            ? text("اكتملت الخطوات السابقة، لكن تعذر تأكيد الأولوية. راجع الطابور قبل إعادة الحفظ.", "Earlier steps completed, but priority could not be confirmed. Review the queue before saving again.")
            : text("حُفظت التغييرات، لكن تعذر تحديث قراءة الطابور. بقيت المسودة للمراجعة؛ لا تُعد الإرسال تلقائياً.", "Changes were saved, but the queue could not be refreshed. The draft remains for review; do not resubmit automatically.");
      setEditError(`${context} ${message}`);
    } finally {
      editInFlight.current = false;
      setEditSaving(false);
    }
  };
  
  const toggleRowExpand = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };
  
  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return "-";
    try {
      return new Date(dateStr).toLocaleDateString(dateLanguage === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : isRtl ? "ar-IQ-u-nu-latn" : "en-GB", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  const emptyTitle = searchQuery || statusFilter !== "all" ? text("لا توجد أجهزة ضمن هذا الفلتر", "No devices match this filter") : text("لا توجد أجهزة في الصيانة", "No devices in maintenance");
  const emptyDescription = searchQuery || statusFilter !== "all" ? text("غيّر حالة الطابور أو امسح عبارة البحث، أو أرسل جهازاً من المشتريات للصيانة.", "Change the queue status or clear the search, or send a device from purchases for maintenance.") : text("الأجهزة المرسلة للصيانة ستظهر هنا", "Devices sent for maintenance will appear here");

  if (isLoading) {
    return <div data-milon-page="InternalMaintenanceTab" className="milon-v8-page milon-v8-state" dir={isRtl ? "rtl" : "ltr"}><MaintenanceListState state="loading" title={text("جاري تجهيز طابور صيانة المخزون", "Preparing inventory maintenance queue")} description={text("نحمّل أجهزة صيانة المخزون من الخادم.", "Loading inventory maintenance devices from the server.")} /></div>;
  }
  if (isError && maintenanceItems.length === 0 && !showDetails && !showPartsModal && !returnId) {
    return <div data-milon-page="InternalMaintenanceTab" className="milon-v8-page milon-v8-state" dir={isRtl ? "rtl" : "ltr"}><MaintenanceListState state="error" title={text("تعذر تحميل صيانة المخزون", "Could not load inventory maintenance")} description={listError?.message || text("تعذر الاتصال بالخادم دون عرض بيانات ناقصة.", "Could not connect to the server; incomplete data is not displayed.")} onRetry={() => void refetchMaintenance()} /></div>;
  }

  return (
    <>
      <div data-milon-page="InternalMaintenanceTab" className="milon-v8-page space-y-4" dir={isRtl ? "rtl" : "ltr"}>
      {isError && <div role="alert" className="milon-v8-state milon-v8-status--danger"><p>{text("تعذر تحديث الطابور. المعروض آخر قراءة متاحة، وليس تأكيداً للتحديث. بقي سياق الحوار للمراجعة.", "Could not refresh the queue. Displayed data is the last available reading, not confirmation of a refresh. Dialog context remains for review.")}</p><Button variant="outline" onClick={() => void refetchMaintenance()}>{text("إعادة قراءة الطابور", "Refresh queue reading")}</Button></div>}
      <MaintenanceQueueHeader
        eyebrow={text("طابور صيانة المخزون", "Inventory maintenance queue")}
        title={text("صيانة أجهزة مخزون المتجر", "Store inventory device maintenance")}
        description={text("تابع الأجهزة المحولة من المشتريات، الفني المسؤول، قطع الغيار وكلفة تجهيز الجهاز قبل إعادته للمخزون.", "Track devices transferred from purchases, their technician, spare parts and preparation cost before returning them to inventory.")}
        badges={<><span className={maintenanceHeaderBadgeClass}>{text("نشط:", "Active:")} {stats.inMaintenance}</span><span className={maintenanceHeaderBadgeClass}>{techniciansLoading ? text("جارٍ تحميل الفنيين", "Loading technicians") : techniciansError ? text("تعذر تحميل الفنيين", "Could not load technicians") : <>{text("فنيون متاحون:", "Available technicians:")} {technicians.length}</>}</span></>}
        action={permissions.purchasesView ? <Link href="/purchases" className={maintenanceHeaderActionClass}><Package className="h-4 w-4" aria-hidden="true" />{text("إرسال جهاز من المشتريات", "Send a device from purchases")}</Link> : undefined}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MaintenanceKpiCard icon={Wrench} label={text("إجمالي الطابور النشط", "Total active queue")} value={stats.inMaintenance} tone="amber" helper={text("من القائمة كاملة، وليس نتائج البحث", "Full list, not search results")} />
        <MaintenanceKpiCard icon={Clock} label={text("بانتظار بدء العمل", "Awaiting work")} value={stats.pending} tone="sky" />
        <MaintenanceKpiCard icon={CheckCircle} label={text("أُعيد إلى المخزون", "Returned to inventory")} value={stats.ready} tone="emerald" />
        <MaintenanceKpiCard icon={DollarSign} label={text("كلفة الصيانة المسجلة", "Recorded maintenance cost")} value={`${stats.totalCost.toLocaleString("en-US")} ${text("د.ع", "IQD")}`} tone="slate" />
      </div>

      {/* Filters */}
      <section className="counter-toolbar milon-v8-toolbar flex-col sm:flex-row" aria-label={text("بحث وفلترة الطابور", "Queue search and filters")}>
        <div className="w-full flex-1 max-w-md">
          <Label htmlFor="internal-maintenance-search">{text("بحث بالموديل أو IMEI", "Search by model or IMEI")}</Label>
          <div className="relative mt-2">
          <Search className={`absolute ${isRtl ? "right-3" : "left-3"} top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground`} aria-hidden="true" />
          <Input
            id="internal-maintenance-search"
            placeholder={text("بحث بالموديل أو IMEI...", "Search by model or IMEI…")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            name="internalMaintenanceSearch"
            className={`min-h-12 rounded-xl bg-[var(--milon-surface)] text-base ${isRtl ? "pr-10" : "pl-10"}`}
          />
          </div>
        </div>
        <div className="w-full sm:w-[190px]">
        <Label htmlFor="internal-maintenance-status-filter" id="internal-maintenance-status-filter-label">{text("حالة الطابور", "Queue status")}</Label>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger id="internal-maintenance-status-filter" aria-labelledby="internal-maintenance-status-filter-label" className="mt-2 min-h-12 w-full rounded-xl bg-[var(--milon-surface)] text-base">
            <SelectValue placeholder={text("فلترة حسب الحالة", "Filter by status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{text("الكل", "All")}</SelectItem>
            <SelectItem value="in_maintenance">{text("في الصيانة", "In maintenance")}</SelectItem>
            <SelectItem value="completed">{text("مكتمل", "Completed")}</SelectItem>
          </SelectContent>
        </Select>
        </div>
      </section>
      <p className="milon-v8-muted" role="status">{text("النتائج المعروضة:", "Displayed results:")} {filteredItems.length}</p>

      {/* Mobile technician queue */}
      <div className="space-y-3 md:hidden">
        {filteredItems.length === 0 ? (
          <MaintenanceListState state="empty" title={emptyTitle} description={emptyDescription} />
        ) : filteredItems.map((item: any) => (
          <article key={item.id} className="counter-panel milon-v8-panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2"><span className="flex h-9 w-9 shrink-0 items-center justify-center bg-[var(--counter-selected)] text-[var(--counter-navy)]"><Smartphone className="h-4 w-4" aria-hidden="true" /></span><div className="min-w-0"><h3 className="break-words font-bold text-foreground" dir="auto">{item.model}</h3><p className="break-all font-mono text-sm text-muted-foreground"><bdi>{item.imei || text("بدون IMEI", "No IMEI")}</bdi></p></div></div>
              </div>
              {getStatusBadge(item.status)}
            </div>
            <div className="counter-summary mt-4 grid grid-cols-1 min-[390px]:grid-cols-2 gap-3 rounded-xl p-3 text-base">
              <div><p className="text-muted-foreground">{text("الفني", "Technician")}</p><p className="mt-1 break-words font-bold text-foreground" dir="auto">{getTechnicianName(item)}</p></div>
              <div><p className="text-muted-foreground">{text("الأولوية", "Priority")}</p><p className="mt-1 font-bold text-foreground">{getPriorityName(item.priority)}</p></div>
              <div><p className="text-muted-foreground">{text("كلفة الصيانة", "Maintenance cost")}</p><p className="mt-1 font-bold milon-v8-number text-foreground"><bdi>{Number(item.totalMaintenanceCostDinar || 0).toLocaleString("en-US")} {text("د.ع", "IQD")}</bdi></p></div>
              <div><p className="text-muted-foreground">{text("تاريخ الإرسال", "Date sent")}</p><p className="mt-1 font-bold text-foreground">{formatDate(item.maintenanceDate)}</p></div>
            </div>
            <div className="mt-3"><MaintenanceWorkTimer status={item.status} startedAt={item.startedAt} pausedAt={item.pausedAt} totalPausedMinutes={item.totalPausedMinutes} laborMinutes={item.laborMinutes} canControl={permissions.maintenanceDiagnose} isPending={pauseWorkMutation.isPending || resumeWorkMutation.isPending} onPause={(reason) => pauseWorkMutation.mutateAsync({ id: item.id, reason })} onResume={() => resumeWorkMutation.mutateAsync({ id: item.id, reason: "استئناف العمل من طابور الصيانة الداخلية" })} /></div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="outline" className="counter-action-secondary h-10" onClick={() => handleViewDetails(item)}><Eye className="me-2 h-4 w-4" />{text("التفاصيل", "Details")}</Button>
              {(item.status === "pending" || item.status === "in_progress") && permissions.maintenanceParts ? <Button variant="outline" className="counter-action-secondary h-10" onClick={() => { setShowPartsModal(item.id); playPageFlipOpenSound(); }}><Package className="me-2 h-4 w-4" />{text("القطع", "Parts")}</Button> : null}
              {item.status === "pending" ? permissions.maintenanceDiagnose ? <Button className="counter-action-primary col-span-2 h-10" disabled={startMaintenance.isPending} onClick={() => handleStart(item.id)}><Wrench className="me-2 h-4 w-4" />{text("بدء الصيانة", "Start maintenance")}</Button> : <p className="col-span-2 text-xs text-muted-foreground">{text("بانتظار بدء الصيانة بواسطة موظف مخوّل", "Waiting for authorized staff to start maintenance")}</p> : null}
              {item.status === "in_progress" && permissions.maintenanceComplete ? <Button className="counter-action-primary col-span-2 h-10" onClick={() => handleOpenCompletion(item.id)}><CheckCircle className="me-2 h-4 w-4" />{text("إكمال وإعادة الجهاز للمخزون", "Complete and return device to inventory")}</Button> : null}
            </div>
          </article>
        ))}
      </div>

      {/* Items Table with Expandable Rows */}
      <div className="counter-table-wrap milon-v8-scroll hidden p-0 md:block" role="region" tabIndex={0} aria-label={text("سجل الصيانة الداخلية؛ مرّر أفقياً لقراءة الأعمدة", "Internal maintenance records; scroll horizontally to read columns")}>
        <Table>
          <TableHeader>
            <TableRow className="bg-[var(--counter-bar)]">
              <TableHead scope="col" className="w-12"><span className="sr-only">{text("تفاصيل الجهاز", "Device details")}</span></TableHead>
              <TableHead scope="col">{text("الموديل والفني والأولوية", "Model, technician and priority")}</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">{text("اللون", "Color")}</TableHead>
              <TableHead scope="col" className="hidden lg:table-cell">IMEI</TableHead>
              <TableHead scope="col" className="hidden lg:table-cell">{text("المورد", "Supplier")}</TableHead>
              <TableHead scope="col" className="hidden sm:table-cell">{text("تاريخ الصيانة", "Maintenance date")}</TableHead>
              <TableHead scope="col" className="hidden md:table-cell text-end">{text("سعر الشراء", "Purchase cost")}</TableHead>
              <TableHead scope="col" className="text-end">{text("تكلفة الصيانة", "Maintenance cost")}</TableHead>
              <TableHead scope="col" className="hidden sm:table-cell">{text("الحالة", "Status")}</TableHead>
              <TableHead scope="col" className="text-center">{text("الإجراءات", "Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="text-center py-16">
                  <div className="flex flex-col items-center gap-3">
                    <div className="p-4 bg-secondary rounded-full">
                      <Wrench className="w-8 h-8 text-muted-foreground" />
                    </div>
                    <p className="text-muted-foreground text-lg">{emptyTitle}</p>
                    <p className="milon-v8-muted">{emptyDescription}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              filteredItems.map((item: any) => (
                <React.Fragment key={item.id}>
                  <TableRow 
                    className={`cursor-pointer hover:bg-[var(--counter-hover)] transition-colors ${expandedRows.has(item.id) ? 'bg-[var(--counter-selected)]' : ''}`}
                    onClick={() => toggleRowExpand(item.id)}
                  >
                    <TableCell>
                      <Button variant="ghost" size="sm" className="min-h-11 min-w-11 p-1" aria-label={text(uiCopy`${expandedRows.has(item.id) ? uiCopy("طي") : uiCopy("فتح")} تفاصيل ${item.model}`, `${expandedRows.has(item.id) ? "Collapse" : "Expand"} details for ${item.model}`)} aria-expanded={expandedRows.has(item.id)} aria-controls={`internal-maintenance-row-${item.id}`}>
                        {expandedRows.has(item.id) ? (
                          <ChevronUp className="w-4 h-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-muted-foreground" />
                        )}
                      </Button>
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="flex items-start gap-2 min-w-[180px]">
                        <Smartphone className="w-4 h-4 shrink-0 mt-1 text-muted-foreground" aria-hidden="true" />
                        <div className="space-y-1">
                          <p className="break-words" dir="auto">{item.model}</p>
                          <p className="milon-v8-muted text-sm break-words">{text("الفني:", "Technician:")} <bdi>{getTechnicianName(item)}</bdi></p>
                          <p className="text-sm">{text("الأولوية:", "Priority:")} {getPriorityName(item.priority)}{item.pausedAt ? <span className="milon-v8-status--warning ms-2">{text("متوقف مؤقتاً", "Paused")}</span> : null}</p>
                          <p className="lg:hidden break-all font-mono text-sm"><bdi>{item.imei || text("بدون IMEI", "No IMEI")}</bdi></p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{item.color || "-"}</TableCell>
                    <TableCell className="hidden lg:table-cell font-mono text-sm"><bdi>{item.imei}</bdi></TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-muted-foreground" />
                        {getSupplierName(item.supplierId)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <div className="flex items-center gap-1 text-sm">
                        <Calendar className="w-3 h-3 text-muted-foreground" />
                        {formatDate(item.maintenanceDate)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-end font-medium milon-v8-number text-[var(--milon-ink)] whitespace-nowrap">
                      <bdi>{Number(item.purchaseCostDinar || 0).toLocaleString("en-US")} IQD</bdi>
                    </TableCell>
                    <TableCell className="text-end font-medium milon-v8-number text-[var(--milon-ink)] whitespace-nowrap">
                      <bdi>{Number(item.totalMaintenanceCostDinar || 0).toLocaleString("en-US")} IQD</bdi>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{getStatusBadge(item.status)}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap items-center justify-center gap-2 min-w-[180px]">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={text(uiCopy`عرض تفاصيل ${item.model}`, `View details for ${item.model}`)}
                          onClick={() => handleViewDetails(item)}
                          className="min-h-11 min-w-11 text-primary hover:text-primary hover:bg-primary/5"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        {(item.status === "pending" || item.status === "in_progress") && permissions.maintenanceParts && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => { setShowPartsModal(item.id); playPageFlipOpenSound(); }}
                              className="text-primary border-[var(--milon-line)] hover:bg-primary/5"
                            >
                              <Package className="w-4 h-4 ms-1" />
                              {text("قطع غيار", "Spare parts")}
                            </Button>
                        )}
                        {item.status === "pending" ? permissions.maintenanceDiagnose ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={startMaintenance.isPending}
                            onClick={() => handleStart(item.id)}
                            className="text-primary border-primary/20 hover:bg-primary/5"
                          >
                            <Wrench className="w-4 h-4 ms-1" />
                            {text("بدء الصيانة", "Start maintenance")}
                          </Button>
                        ) : <span className="text-xs text-muted-foreground">{text("بانتظار بدء الصيانة بواسطة موظف مخوّل", "Waiting for authorized staff to start maintenance")}</span> : null}
                        {item.status === "in_progress" && permissions.maintenanceComplete && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenCompletion(item.id)}
                              className="counter-action-primary min-h-12"
                            >
                              <CheckCircle className="w-4 h-4 ms-1" />
                              {text("إكمال", "Complete")}
                            </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  
                  {/* Expanded Row Details */}
                  <AnimatePresence>
                    {expandedRows.has(item.id) && (
                      <TableRow>
                        <TableCell colSpan={10} className="p-0 border-0">
                          <motion.div
                            id={`internal-maintenance-row-${item.id}`}
                            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
                            transition={{ duration: reducedMotion ? 0 : 0.2 }}
                            className="overflow-hidden"
                          >
                            <div className="bg-[var(--counter-bar)] p-6 border-y border-[var(--counter-grid)]">
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                {/* Device Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <Smartphone className="w-4 h-4 text-primary" />
                                    {text("معلومات الجهاز", "Device information")}
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("الموديل:", "Model:")}</span>
                                      <span className="font-medium">{item.model}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("اللون:", "Color:")}</span>
                                      <span className="font-medium">{item.color || "-"}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("التخزين:", "Storage:")}</span>
                                      <span className="font-medium">{item.storage || "-"}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">IMEI:</span>
                                      <bdi className="font-mono text-sm break-all">{item.imei}</bdi>
                                    </div>
                                  </div>
                                </div>
                                
                                {/* Maintenance Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <Wrench className="w-4 h-4 text-amber-500" />
                                    {text("تفاصيل الصيانة", "Maintenance details")}
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("تاريخ الصيانة:", "Maintenance date:")}</span>
                                      <span className="font-medium">{formatDate(item.maintenanceDate)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("الفني:", "Technician:")}</span>
                                      <span className="font-medium">{getTechnicianName(item)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("الحالة:", "Status:")}</span>
                                      {getStatusBadge(item.status)}
                                    </div>
                                    {item.completedAt && (
                                      <div className="flex justify-between">
                                        <span className="text-muted-foreground">{text("تاريخ الإكمال:", "Completion date:")}</span>
                                        <span className="font-medium">{formatDate(item.completedAt)}</span>
                                      </div>
                                    )}
                                  </div>
                                </div>
                                
                                {/* Cost Info */}
                                <div className="space-y-3">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2">
                                    <DollarSign className="w-4 h-4 text-green-500" />
                                    {text("التكاليف", "Costs")}
                                  </h4>
                                  <div className="space-y-2 text-sm">
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("سعر الشراء:", "Purchase cost:")}</span>
                                      <span className="font-medium milon-v8-number text-[var(--milon-ink)]"><bdi>{Number(item.purchaseCostDinar || 0).toLocaleString("en-US")} IQD</bdi></span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("قطع الغيار:", "Spare parts:")}</span>
                                      <span className="font-medium milon-v8-number text-[var(--milon-ink)]"><bdi>{Number(item.partsCostTotal || 0).toLocaleString("en-US")} IQD</bdi></span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-muted-foreground">{text("أجور العمل:", "Labor cost:")}</span>
                                      <span className="font-medium milon-v8-number text-[var(--milon-ink)]"><bdi>{Number(item.laborCostDinar || 0).toLocaleString("en-US")} IQD</bdi></span>
                                    </div>
                                    <div className="pt-2 mt-2 border-t border-[var(--milon-line)]">
                                      <div className="flex justify-between">
                                        <span className="text-foreground font-medium">{text("تكلفة الجهاز المتراكمة:", "Accumulated device cost:")}</span>
                                        <span className="font-bold milon-v8-number text-[var(--milon-ink)]">
                                          {Number(item.totalDeviceCostDinar || 0).toLocaleString("en-US")} IQD
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                              
                              {/* Description */}
                              {item.description && (
                                <div className="mt-4 border border-[var(--counter-grid)] bg-[var(--milon-surface)] p-4">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2 mb-2">
                                    <FileText className="w-4 h-4 text-primary" />
                                    {text("وصف المشكلة", "Issue description")}
                                  </h4>
                                  <p className="text-sm text-foreground/80">{item.description}</p>
                                </div>
                              )}
                              
                              {/* Notes */}
                              {item.notes && (
                                <div className="mt-4 border border-amber-200 bg-amber-50/50 p-4">
                                  <h4 className="font-semibold text-foreground flex items-center gap-2 mb-2">
                                    <AlertCircle className="w-4 h-4 text-yellow-500" />
                                    {text("ملاحظات", "Notes")}
                                  </h4>
                                  <p className="text-sm text-foreground/80">{item.notes}</p>
                                </div>
                              )}
                              
                              {/* Actions */}
                              <div className="mt-4 flex flex-wrap gap-2 justify-end">
                                {permissions.maintenanceDiagnose ? <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleViewDetails(item)}
                                  className="text-primary border-primary/20 hover:bg-primary/5"
                                >
                                  <Edit className="w-4 h-4 ms-1" />
                                  {text("تعديل التفاصيل", "Edit details")}
                                </Button> : null}
                                {item.status === "pending" ? permissions.maintenanceDiagnose ? (
                                  <Button
                                    size="sm"
                                    disabled={startMaintenance.isPending}
                                    onClick={() => handleStart(item.id)}
                                    className="bg-primary hover:bg-primary/90 text-white"
                                  >
                                    <Wrench className="w-4 h-4 ms-1" />
                                    {text("بدء الصيانة", "Start maintenance")}
                                  </Button>
                                ) : <span className="text-xs text-muted-foreground">{text("بانتظار بدء الصيانة بواسطة موظف مخوّل", "Waiting for authorized staff to start maintenance")}</span> : null}
                                {item.status === "in_progress" && permissions.maintenanceComplete && (
                                  <Button
                                    size="sm"
                                    onClick={() => handleOpenCompletion(item.id)}
                                    className="counter-action-primary min-h-12"
                                  >
                                    <CheckCircle className="w-4 h-4 ms-1" />
                                    {text("إكمال الصيانة", "Complete maintenance")}
                                  </Button>
                                )}
                              </div>
                            </div>
                          </motion.div>
                        </TableCell>
                      </TableRow>
                    )}
                  </AnimatePresence>
                </React.Fragment>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Details/Edit Dialog */}
      <Dialog open={showDetails} onOpenChange={(open) => { if (!editInFlight.current) setShowDetails(open); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="sm:max-w-2xl flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden bg-[var(--milon-surface)] rounded-2xl" onEscapeKeyDown={(event) => { if (editInFlight.current) event.preventDefault(); }} onPointerDownOutside={(event) => { if (editInFlight.current) event.preventDefault(); }}>
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 break-words">
                <Wrench className="w-5 h-5 text-amber-600" />
                {text("سجل الصيانة", "Maintenance record")} — <bdi>{selectedItem?.model}</bdi>
              </div>
              {!editMode && permissions.maintenanceDiagnose && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { editBaseline.current = { ...editForm }; setEditMode(true); }}
                  className="text-primary border-primary/20 hover:bg-primary/5"
                >
                  <Edit className="w-4 h-4 ms-1" />
                  {text("تعديل", "Edit")}
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              {text("عرض وتعديل تفاصيل الصيانة الكاملة", "View and edit full maintenance details")}
            </DialogDescription>
          </DialogHeader>
          
          {selectedItem && (
            <div className="milon-v8-dialog-body py-4 space-y-6 min-h-0 overflow-y-auto" aria-busy={editSaving}>
              {/* Device Info Card */}
              <Card className="bg-secondary/50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-foreground/80 flex items-center gap-2">
                    <Smartphone className="w-4 h-4" />
                    {text("معلومات الجهاز", "Device information")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-base break-words">
                  <div>
                    <span className="text-muted-foreground">{text("الموديل:", "Model:")}</span>
                    <span className="font-medium ms-2">{selectedItem.model}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">{text("اللون:", "Color:")}</span>
                    <span className="font-medium ms-2">{selectedItem.color || "-"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">IMEI:</span>
                    <bdi className="font-mono text-sm ms-2 break-all">{selectedItem.imei}</bdi>
                  </div>
                  <div>
                    <span className="text-muted-foreground">{text("المورد:", "Supplier:")}</span>
                    <span className="font-medium ms-2">{getSupplierName(selectedItem.supplierId)}</span>
                  </div>
                </CardContent>
              </Card>
              
              {/* Maintenance Details */}
              <div className="space-y-4">
                <h4 className="font-semibold text-foreground flex items-center gap-2">
                  <FileText className="w-4 h-4 text-primary" />
                  {text("تفاصيل الصيانة", "Maintenance details")}
                </h4>
                
                {editMode ? (
                  <fieldset className="space-y-4 min-w-0" disabled={editSaving} aria-describedby={editError ? "internal-maintenance-edit-error" : undefined}>
                    <legend className="sr-only">{text("تعديل تفاصيل الصيانة", "Edit maintenance details")}</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="internal-maintenance-edit-status" id="internal-maintenance-edit-status-label" className="text-base font-medium text-foreground/80">{text("الحالة", "Status")}</Label>
                        <Select value={editForm.status} onValueChange={(v) => setEditForm({ ...editForm, status: v as "pending" | "in_progress" | "completed" })} disabled={selectedItem?.status !== "pending" || editSaving}>
                          <SelectTrigger id="internal-maintenance-edit-status" aria-labelledby="internal-maintenance-edit-status-label" aria-describedby={selectedItem?.status !== "pending" ? "internal-maintenance-status-lock" : undefined} className="mt-1 min-h-12 text-base bg-secondary border-border rounded-xl">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending">{text("قيد الانتظار", "Pending")}</SelectItem>
                            <SelectItem value="in_progress">{text("في الصيانة", "In maintenance")}</SelectItem>
                          </SelectContent>
                        </Select>
                        {selectedItem?.status !== "pending" && <p id="internal-maintenance-status-lock" className="mt-2 milon-v8-muted">{text("الحالة مقفلة هنا؛ الإكمال متاح من إجراء إكمال الصيانة للمخوّل.", "Status is locked here; authorized staff can use the completion action.")}</p>}
                      </div>
                      <div>
                        <Label htmlFor="internal-maintenance-technician" id="internal-maintenance-technician-label" className="text-base font-medium text-foreground/80">{text("الفني المكلّف", "Assigned technician")}</Label>
                        <Select value={editForm.technicianEmployeeId || "unassigned"} disabled={editSaving} onValueChange={(value) => setEditForm({ ...editForm, technicianEmployeeId: value === "unassigned" ? "" : value })}>
                          <SelectTrigger id="internal-maintenance-technician" aria-labelledby="internal-maintenance-technician-label" className="mt-1 min-h-12 text-base bg-secondary border-border rounded-xl"><SelectValue placeholder={text("غير مكلّف", "Unassigned")} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">{text("غير مكلّف", "Unassigned")}</SelectItem>
                            {technicians.map((employee) => <SelectItem key={employee.id} value={employee.id}>{employee.name}{employee.jobTitle ? ` — ${employee.jobTitle}` : ""}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        {(techniciansLoading || techniciansError) && <p role={techniciansError ? "alert" : "status"} className="mt-2 milon-v8-muted">{techniciansLoading ? text("جارٍ تحميل الفنيين", "Loading technicians") : text("تعذر تحميل الفنيين؛ القائمة ليست فارغة مؤكدة.", "Could not load technicians; this is not a confirmed empty list.")}{techniciansError && <Button type="button" variant="outline" onClick={() => void refetchTechnicians()}>{text("إعادة المحاولة", "Retry")}</Button>}</p>}
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="internal-maintenance-priority" id="internal-maintenance-priority-label" className="text-base font-medium text-foreground/80">{text("أولوية الطابور", "Queue priority")}</Label>
                      <Select value={editForm.priority} disabled={editSaving} onValueChange={(value: "low" | "normal" | "high" | "urgent") => setEditForm({ ...editForm, priority: value })}>
                        <SelectTrigger id="internal-maintenance-priority" aria-labelledby="internal-maintenance-priority-label" className="mt-1 min-h-12 text-base bg-secondary border-border rounded-xl"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="low">{text("منخفضة", "Low")}</SelectItem>
                          <SelectItem value="normal">{text("اعتيادية", "Normal")}</SelectItem>
                          <SelectItem value="high">{text("عالية", "High")}</SelectItem>
                          <SelectItem value="urgent">{text("عاجلة", "Urgent")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    
                    <div>
                      <Label htmlFor="internal-maintenance-description" className="text-base font-medium text-foreground/80">{text("وصف المشكلة", "Issue description")}</Label>
                      <Textarea
                        id="internal-maintenance-description"
                        value={editForm.description}
                        onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                        placeholder={text("وصف المشكلة والإصلاحات المطلوبة...", "Describe the issue and required repairs…")}
                        className="mt-1 text-base bg-secondary border-border rounded-xl min-h-[80px]"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="internal-maintenance-edit-labor" className="text-base font-medium text-foreground/80">{text("أجور العمل (IQD)", "Labor cost (IQD)")}</Label>
                      <Input
                        id="internal-maintenance-edit-labor"
                        type="number"
                        value={editForm.costDinar || ""}
                        onChange={(e) => setEditForm({ ...editForm, costDinar: Number(e.target.value) })}
                        placeholder="0"
                        className="mt-1 min-h-12 text-base bg-secondary border-border rounded-xl"
                      />
                    </div>
                    
                    <div>
                      <Label htmlFor="internal-maintenance-notes" className="text-base font-medium text-foreground/80">{text("ملاحظات إضافية", "Additional notes")}</Label>
                      <Textarea
                        id="internal-maintenance-notes"
                        value={editForm.notes}
                        onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                        placeholder={text("أي ملاحظات إضافية...", "Additional notes…")}
                        className="mt-1 text-base bg-secondary border-border rounded-xl min-h-[60px]"
                      />
                    </div>
                  </fieldset>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-base">
                      <div className="p-3 bg-secondary/50 rounded-xl">
                        <span className="text-muted-foreground block mb-1">{text("تاريخ الصيانة", "Maintenance date")}</span>
                        <span className="font-medium flex items-center gap-1">
                          <Calendar className="w-4 h-4 text-muted-foreground" />
                          {formatDate(selectedItem.maintenanceDate)}
                        </span>
                      </div>
                      <div className="p-3 bg-secondary/50 rounded-xl">
                        <span className="text-muted-foreground block mb-1">{text("الفني", "Technician")}</span>
                        <span className="font-medium flex items-center gap-1">
                          <User className="w-4 h-4 text-muted-foreground" />
                          {getTechnicianName(selectedItem)}
                        </span>
                      </div>
                    </div>
                    
                    <div className="p-3 bg-secondary/50 rounded-xl">
                      <span className="text-muted-foreground block mb-1">{text("الحالة", "Status")}</span>
                      {getStatusBadge(selectedItem.status)}
                    </div>

                    <MaintenanceWorkTimer
                      status={selectedItem.status}
                      startedAt={selectedItem.startedAt}
                      pausedAt={selectedItem.pausedAt}
                      totalPausedMinutes={selectedItem.totalPausedMinutes}
                      laborMinutes={selectedItem.laborMinutes}
                      canControl={permissions.maintenanceDiagnose}
                      isPending={pauseWorkMutation.isPending || resumeWorkMutation.isPending}
                      onPause={(reason) => pauseWorkMutation.mutateAsync({ id: selectedItem.id, reason })}
                      onResume={() => resumeWorkMutation.mutateAsync({ id: selectedItem.id, reason: "استئناف العمل من شاشة الصيانة الداخلية" })}
                    />
                    
                    {selectedItem.description && (
                      <div className="p-3 bg-primary/5 rounded-xl">
                        <span className="text-primary block mb-1 font-medium">{text("وصف المشكلة", "Issue description")}</span>
                        <p className="text-sm text-foreground">{selectedItem.description}</p>
                      </div>
                    )}
                    
                    <div className="p-3 bg-[var(--milon-header)] border border-[var(--milon-line)] rounded-xl">
                      <span className="text-[var(--milon-ink)] block mb-1 font-medium">{text("تكلفة الصيانة", "Maintenance cost")}</span>
                      <span className="text-base text-[var(--milon-ink)]">{text("قطع:", "Parts:")} <bdi>{Number(selectedItem.partsCostTotal || 0).toLocaleString("en-US")} IQD</bdi> · {text("عمل:", "Labor:")} <bdi>{Number(selectedItem.laborCostDinar || 0).toLocaleString("en-US")} IQD</bdi></span>
                      <span className="mt-1 block text-2xl font-bold milon-v8-number text-[var(--milon-ink)]"><bdi>{Number(selectedItem.totalMaintenanceCostDinar || 0).toLocaleString("en-US")} IQD</bdi></span>
                    </div>
                    
                    {selectedItem.notes && (
                      <div className="p-3 bg-yellow-50 rounded-xl">
                        <span className="text-yellow-600 block mb-1 font-medium">{text("ملاحظات", "Notes")}</span>
                        <p className="text-sm text-foreground">{selectedItem.notes}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          
          {editError && <p id="internal-maintenance-edit-error" role="alert" className="milon-v8-status--danger text-base break-words">{editError}</p>}
          <DialogFooter className="milon-v8-dialog-footer shrink-0">
            {editMode ? (
              <>
                <Button variant="outline" disabled={editSaving} onClick={() => setEditMode(false)} className="rounded-xl">
                  <X className="w-4 h-4 ms-1" />
                  {text("إلغاء", "Cancel")}
                </Button>
                <Button disabled={editSaving} onClick={handleSaveEdit} className="counter-action-primary min-h-12 rounded-xl" aria-busy={editSaving}>
                  <Save className="w-4 h-4 ms-1" />
                  {editSaving ? text("جارٍ حفظ التغييرات", "Saving changes…") : text("حفظ التغييرات", "Save changes")}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setShowDetails(false)} className="rounded-xl">
                {text("إغلاق", "Close")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complete Maintenance Dialog */}
      <AlertDialog open={!!returnId} onOpenChange={(open) => { if (!open && !completionInFlight.current) setReturnId(null); }}>
        <AlertDialogContent dir={isRtl ? "rtl" : "ltr"} className="milon-internal-completion bg-[var(--milon-surface)] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-600" />
              {text("إكمال الصيانة وإرسال للمخزون", "Complete maintenance and return to inventory")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {text("أدخل أجور العمل فقط. تُحسب قطع الغيار المسجلة تلقائياً من المخزون دون إدخالها مرة أخرى.", "Enter labor cost only. Recorded spare parts are calculated automatically from inventory; do not enter them again.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="milon-internal-completion-body py-4 space-y-4">
            {completionItem && <div className="milon-v8-panel p-3 space-y-1"><p className="font-semibold break-words" dir="auto">{completionItem.model}</p><p className="font-mono break-all"><bdi>{completionItem.imei || text("بدون IMEI", "No IMEI")}</bdi></p>{getStatusBadge(completionItem.status)}</div>}
            {completionItem?.status !== "in_progress" && <p role="status" className="milon-v8-status--warning text-base">{text("يجب أن تكون الصيانة قيد التنفيذ قبل إكمالها. حدّث الطابور وتأكد من بدء الصيانة بواسطة موظف مخوّل.", "Maintenance must be in progress before completion. Refresh the queue and verify that authorized staff started maintenance.")}</p>}
            <div className="milon-v8-panel p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-medium text-[var(--milon-ink)]">{text("قطع الغيار المسجلة", "Recorded spare parts")}</span>
                <span className="font-bold milon-v8-number text-[var(--milon-ink)]"><bdi>{completionPartsCost.toLocaleString("en-US")} IQD</bdi></span>
              </div>
              <p className="mt-1 text-base text-[var(--milon-muted)]">{text("محسوبة خادمياً من القطع المصروفة لهذه الصيانة.", "Calculated by the server from parts issued for this maintenance.")}</p>
            </div>
            <div>
              <Label htmlFor="maintenance-labor-cost" className="text-sm font-medium text-muted-foreground">{text("أجور العمل (IQD)", "Labor cost (IQD)")}</Label>
              <Input
                id="maintenance-labor-cost"
                name="laborCostDinar"
                type="number"
                min="0"
                value={returnForm.laborCost || ""}
                disabled={completeMaintenance.isPending}
                onChange={(e) => setReturnForm({ ...returnForm, laborCost: Number(e.target.value) })}
                placeholder="0"
                className="mt-2 min-h-12 text-base bg-background border-0 rounded-xl"
              />
            </div>
            <div className="counter-summary milon-v8-panel p-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <span className="text-base font-medium text-[var(--milon-ink)]">{text("إجمالي تكلفة الصيانة:", "Total maintenance cost:")}</span>
                <span className="text-2xl font-bold milon-v8-number text-[var(--milon-ink)]"><bdi>{(completionPartsCost + returnForm.laborCost).toLocaleString("en-US")} IQD</bdi></span>
              </div>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={completeMaintenance.isPending} className="rounded-xl">{text("إلغاء", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); handleComplete(); }}
              disabled={completeMaintenance.isPending || startMaintenance.isPending || !canComplete}
              className="counter-action-primary min-h-12 rounded-xl"
            >
              <CheckCircle className="w-4 h-4 ms-2" />
              {text("إكمال وإرسال للمخزون", "Complete and return to inventory")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Spare Parts Modal */}
      <Dialog open={!!showPartsModal} onOpenChange={() => { setShowPartsModal(null); setSelectedPartId(null); setPartQuantity(1); }}>
        <DialogContent dir={isRtl ? "rtl" : "ltr"} className="max-w-lg flex flex-col max-h-[calc(100dvh-2rem)] overflow-hidden bg-[var(--milon-surface)] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="w-5 h-5 text-primary" />
              {text("إضافة قطع غيار", "Add spare parts")}
            </DialogTitle>
            <DialogDescription>
              {text("اختر قطعة غيار من المخزون لاستخدامها في هذه الصيانة", "Choose an inventory spare part for this maintenance")}
            </DialogDescription>
          </DialogHeader>
          
          <div className="milon-v8-dialog-body min-h-0 overflow-y-auto py-4 space-y-4">
            {partsItem && <div className="milon-v8-panel p-3 space-y-1"><p className="font-semibold break-words" dir="auto">{partsItem.model}</p><p className="font-mono break-all"><bdi>{partsItem.imei || text("بدون IMEI", "No IMEI")}</bdi></p>{getStatusBadge(partsItem.status)}</div>}
            {/* Used parts list */}
            {showPartsModal && (() => {
              const currentItem = maintenanceItems.find((i: any) => i.id === showPartsModal);
              const usedParts = currentItem?.parts || [];
              if (usedParts.length === 0) return null;
              return (
                <div className="mb-4">
                  <Label className="text-sm font-medium text-foreground/80 mb-2 block">{text("القطع المستخدمة حالياً:", "Currently used parts:")}</Label>
                  <div className="space-y-2">
                    {usedParts.map((part: any) => (
                      <div key={part.id} className="flex items-center justify-between gap-3 p-3 bg-primary/5 rounded-xl">
                        <div className="min-w-0 break-words">
                          <span className="text-sm font-medium">{part.partName}</span>
                          <span className="text-xs text-muted-foreground ms-2">×{part.quantity}</span>
                          <span className="text-base milon-v8-number text-[var(--milon-ink)] ms-2"><bdi>{(part.costDinar * part.quantity).toLocaleString("en-US")} IQD</bdi></span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={text(uiCopy`إزالة قطعة ${part.partName} وإعادة كميتها للمخزون`, `Remove ${part.partName} and return its quantity to inventory`)}
                          onClick={() => removePartMutation.mutate({ partId: part.id })}
                          className="milon-v8-status--danger min-h-11 min-w-11 p-0"
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Select spare part */}
            <div>
              <Label className="text-sm font-medium text-foreground/80 mb-2 block">{text("اختر قطعة الغيار", "Choose a spare part")}</Label>
              {partsLoading ? <p role="status" className="milon-v8-state">{text("جارٍ تحميل قطع الغيار المتاحة", "Loading available spare parts")}</p> : partsError ? <div role="alert" className="milon-v8-state milon-v8-status--danger"><p>{text("تعذر تحميل قطع الغيار؛ هذا ليس مخزوناً فارغاً مؤكداً.", "Could not load spare parts; this is not a confirmed empty inventory.")}</p><Button variant="outline" onClick={() => void refetchParts()}>{text("إعادة المحاولة", "Retry")}</Button></div> : spareParts.length === 0 ? (
                <div className="p-4 text-center bg-secondary/50 rounded-xl">
                  <Package className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">{text("لا توجد قطع غيار متوفرة في المخزون", "No spare parts available in inventory")}</p>
                </div>
              ) : (
                <SearchableSelect
                  options={spareParts.map((part: any) => ({
                    value: part.id,
                    label: `${part.name} (${part.quantity} ${text("متوفر", "available")}) - ${(part.purchasePriceDinar || 0).toLocaleString("en-US")} IQD`
                  }))}
                  value={selectedPartId || ""}
                  onValueChange={setSelectedPartId}
                  placeholder={text("اختر قطعة غيار...", "Choose a spare part…")}
                  searchPlaceholder={text("بحث عن قطعة غيار...", "Search spare parts…")}
                  emptyMessage={text("لا توجد نتائج", "No results")}
                />
              )}
            </div>

            {/* Quantity */}
            {selectedPartId && (
              <div>
                <Label htmlFor="internal-maintenance-part-quantity" className="text-base font-medium text-foreground/80 mb-2 block">{text("الكمية", "Quantity")}</Label>
                <Input
                  id="internal-maintenance-part-quantity"
                  aria-describedby="internal-maintenance-part-available"
                  type="number"
                  min="1"
                  max={spareParts.find((p: any) => p.id === selectedPartId)?.quantity || 1}
                  value={partQuantity}
                  onChange={(e) => setPartQuantity(Math.max(1, Number(e.target.value)))}
                  className="min-h-12 text-base bg-secondary border-border rounded-xl w-32"
                />
                <p id="internal-maintenance-part-available" className="text-base text-muted-foreground mt-1">
                  {text("متوفر:", "Available:")} {spareParts.find((p: any) => p.id === selectedPartId)?.quantity || 0}
                </p>
              </div>
            )}
          </div>
          
          <DialogFooter className="milon-v8-dialog-footer shrink-0">
            <Button variant="outline" onClick={() => { setShowPartsModal(null); setSelectedPartId(null); setPartQuantity(1); }} className="rounded-xl">
              {text("إغلاق", "Close")}
            </Button>
            <Button
              onClick={() => {
                if (showPartsModal && selectedPartId) {
                  addPartMutation.mutate({
                    maintenanceId: showPartsModal,
                    inventoryId: selectedPartId,
                    quantity: partQuantity,
                  });
                }
              }}
              disabled={!selectedPartId || addPartMutation.isPending}
              className="counter-action-primary min-h-12 rounded-xl"
            >
              <Package className="w-4 h-4 ms-2" />
              {text("إضافة القطعة", "Add part")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </>
  );
}

// ==========================================
// EXTERNAL MAINTENANCE (CUSTOMER DEVICES) TAB COMPONENT
// ==========================================
