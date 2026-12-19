import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Inventory Management Page - Unified for ALL product types
 * Supports: phone, accessory, spare_part, other
 */

import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { InventoryDeleteDialog } from "@/components/inventory/InventoryDeleteDialog";
import { StockDialog } from "@/components/inventory/StockDialog";
import { canOfferInventoryMaintenance } from "@/lib/stockNavigation";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import { trpc } from "@/lib/trpc";
import { motion, AnimatePresence } from "framer-motion";
import { ModalPortal } from "@/components/ModalPortal";
import { SortableHeader, useTableSort } from "@/components/UX14SortableHeader";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import { ImageUpload } from "@/components/ImageUpload";
import {
  Plus,
  Search,
  Eye,
  ShieldCheck,
  Pencil,
  Trash2,
  Smartphone,
  Package,
  X,
  Save,
  CheckCircle,
  Clock,
  ShoppingCart,
  Hash,
  Upload,
  Download,
  FileSpreadsheet,
  Wrench,
  Headphones,
  Cog,
  Box,
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  MoreHorizontal,
  BarChart3,
  PackagePlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { InventoryRowActions } from "@/components/inventory/InventoryRowActions";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { useInventoryStore } from "@/hooks/useInventoryStore";
import { useSuppliersStore } from "@/hooks/useSuppliersStore";
import { usePermissions } from "@/hooks/usePermissions";
import { InventoryItem, NewInventoryItem } from "@/types/inventory";
import { BarcodeScanInput } from "@/components/BarcodeScanInput";
import { Link } from "wouter";
import { playSuccessSound } from "@/lib/scanSounds";
import { toast } from "sonner";
import type { ProductType } from "@/types/sales";
import { IPHONE_MODELS, IPHONE_COLORS } from "@shared/iphone-models";
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { SupplierCombobox } from "@/components/SupplierCombobox";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import {
  addWorksheetFromRows,
  createExcelWorkbook,
  downloadExcelWorkbook,
  worksheetToObjectRows,
} from "@/utils/excelWorkbook";
import { businessDate } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { ExistingStockDialog } from "@/components/inventory/ExistingStockDialog";
import { EXISTING_STOCK_BADGE_LABEL, type ExistingStockReason } from "@shared/existingStock";
import "@/styles/pearl-04-inventory.css";

// Product type labels and icons
const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  phone: "هاتف",
  accessory: "إكسسوار",
  spare_part: "قطعة غيار",
  other: "أخرى",
};

const PRODUCT_TYPE_ICONS: Record<ProductType, any> = {
  phone: Smartphone,
  accessory: Headphones,
  spare_part: Cog,
  other: Box,
};

// Keep existing edit/count/delete controls for inventory managers without
// purchasesManage; the shared component has no maintenance-permission prop.
function InventoryMaintenanceRowActions({
  canSend,
  ...props
}: ComponentProps<typeof InventoryRowActions> & { canSend: boolean }) {
  const { text, isRtl } = useWorkspaceLanguage();
  if (canSend) return <InventoryRowActions {...props} />;
  const { item, onCount, onEdit, onDelete, onActionOpen } = props;
  const name = item.name || item.model || text("العنصر", "item");
  return (
    <div
      className="pearl-inventory-actions flex flex-wrap items-center justify-end gap-2"
      data-inventory-actions
    >
      <Button
        type="button"
        variant="outline"
        onFocus={event => onActionOpen?.(event.currentTarget)}
        onClick={onEdit}
        className="min-h-11 gap-1.5 rounded-xl px-3 text-sm"
        aria-label={`${text("تعديل", "Edit")} ${name}`}
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
        {text("تعديل", "Edit")}
      </Button>
      <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5 rounded-xl px-3 text-sm"
            onFocus={event => onActionOpen?.(event.currentTarget)}
            aria-label={`${text("إجراءات", "Actions")} ${name}`}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            {text("إجراءات", "Actions")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="pearl-inventory-menu max-w-[calc(100vw-2rem)] min-w-44 rounded-xl bg-[#FFFFFF] p-1.5 text-[#18283E]"
        >
          {item.status === "in_stock" && item.productType !== "phone" && !item.imei && (
            <DropdownMenuItem
              onSelect={onCount}
              className="min-h-11 gap-2 rounded-lg"
            >
              <Hash aria-hidden="true" />
              {text("جرد فعلي", "Physical count")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            onSelect={onDelete}
            className="min-h-11 gap-2 rounded-lg break-words"
          >
            <Trash2 aria-hidden="true" />
            {text("حذف", "Delete")} {name}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// Mounted only for a selected, purchase-linked phone. The native procedure owns
// store scoping, permission enforcement, and the atomic maintenance transition.
function InventoryMaintenanceDialog({
  purchaseId,
  canSend,
  onClose,
}: {
  purchaseId: string;
  canSend: boolean;
  onClose: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const sendToMaintenance =
    trpc.supplierPurchases.sendToMaintenance.useMutation();
  const maintenanceOpenerRef = useRef<HTMLElement | null>(null);
  const inFlight = useRef(false);
  const [isSending, setIsSending] = useState(false);
  const [maintenanceForm, setMaintenanceForm] = useState({
    description: "",
    technicianName: "",
  });
  const isBusy = isSending || sendToMaintenance.isPending;

  const handleSend = async () => {
    if (!canSend) {
      toast.error(
        uiCopy("يتطلب إرسال الجهاز للصيانة صلاحية إدارة المخزون وإدارة المشتريات")
      );
      return;
    }
    if (inFlight.current || isBusy) return;
    inFlight.current = true;
    setIsSending(true);
    try {
      // A free-text technician name is a note, never an employee assignment.
      const description = [
        maintenanceForm.description.trim(),
        maintenanceForm.technicianName.trim()
          ? `ملاحظة الفني: ${maintenanceForm.technicianName.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      const result = await sendToMaintenance.mutateAsync({
        purchaseId,
        maintenanceDate: businessDate(),
        description: description || undefined,
      });
      if (!result?.maintenanceId)
        throw new Error(
          "تعذر تأكيد إنشاء سجل الصيانة؛ حدّث القائمة قبل المحاولة مجدداً"
        );
      const refreshed = await Promise.allSettled([
        utils.maintenance.list.invalidate(),
        utils.inventory.invalidate(),
        utils.supplierPurchases.invalidate(),
      ]);
      toast.success(uiCopy("تم إرسال الجهاز للصيانة"));
      if (refreshed.some(result => result.status === "rejected")) {
        toast.error(
          uiCopy("تم إنشاء سجل الصيانة، لكن تعذر تحديث بعض القوائم؛ يرجى تحديث الصفحة")
        );
      }
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : uiCopy("تعذر إرسال الجهاز للصيانة")
      );
    } finally {
      inFlight.current = false;
      setIsSending(false);
    }
  };

  return (
    <AlertDialog
      open={canSend}
      onOpenChange={open => {
        if (!open && !inFlight.current) onClose();
      }}
    >
      <AlertDialogContent onOpenAutoFocus={() => { maintenanceOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }} onCloseAutoFocus={event => { if (maintenanceOpenerRef.current?.isConnected) { event.preventDefault(); maintenanceOpenerRef.current.focus(); } }} className="counter-system pearl-inventory-modal border border-[#DCE1E7] bg-white shadow-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[1.1875rem] font-extrabold text-[#18283E]">
            {text("إرسال للصيانة", "Send to maintenance")}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-[0.9375rem] text-[#5D6A7A]">
            {text(
              "سيتم إرسال هذا العنصر إلى قسم الصيانة",
              "This item will be sent to the maintenance workspace"
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4 py-4">
          <div>
            <Label
              htmlFor="inventory-maintenance-description"
              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
            >
              {text("وصف المشكلة", "Issue description")}
            </Label>
            <Input
              id="inventory-maintenance-description"
              value={maintenanceForm.description}
              disabled={isBusy}
              onChange={e =>
                setMaintenanceForm({
                  ...maintenanceForm,
                  description: e.target.value,
                })
              }
              placeholder={text(
                "وصف المشكلة أو الصيانة المطلوبة...",
                "Describe the issue or required maintenance…"
              )}
              className="h-12 border-[#DCE1E7] bg-white"
            />
          </div>
          <div>
            <Label
              htmlFor="inventory-maintenance-technician-note"
              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
            >
              {text("اسم الفني (ملاحظة فقط)", "Technician name (note only)")}
            </Label>
            <Input
              id="inventory-maintenance-technician-note"
              value={maintenanceForm.technicianName}
              disabled={isBusy}
              onChange={e =>
                setMaintenanceForm({
                  ...maintenanceForm,
                  technicianName: e.target.value,
                })
              }
              placeholder={text("اسم الفني المسؤول...", "Technician name…")}
              className="h-12 border-[#DCE1E7] bg-white"
            />
            <p className="mt-2 text-xs text-[#5D6A7A]">
              {text(
                "التكليف الرسمي للفني يتم من قسم الصيانة.",
                "Assign the technician officially in the maintenance workspace."
              )}
            </p>
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={isBusy}
            className="counter-action-secondary h-11 px-5 text-[0.9375rem]"
          >
            {text("إلغاء", "Cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={!canSend || isBusy}
            onClick={event => {
              event.preventDefault();
              void handleSend();
            }}
            className="h-11 border border-[#18283E] bg-[#18283E] px-5 text-[0.9375rem] font-bold text-white hover:bg-[#18283E]"
          >
            <Wrench className="me-2 h-4 w-4" aria-hidden="true" />
            {isBusy
              ? text("جاري الإرسال...", "Sending…")
              : text("إرسال للصيانة", "Send to maintenance")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default function Inventory() {
  const uiCopy = useDisplayCopy();
  const { text, locale, isRtl } = useWorkspaceLanguage();
  const inventoryCopy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : text(ar, en);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [headerToolsOpen, setHeaderToolsOpen] = useState(() =>
    typeof window !== "undefined" && window.innerWidth >= 768
  );
  useEffect(() => {
    // Keep a single set of controls (including the file input) mounted. Native
    // details owns keyboard/disclosure semantics; desktop keeps the tools open.
    const desktop = window.matchMedia?.("(min-width: 768px)");
    if (!desktop?.addEventListener) {
      const sync = () => setHeaderToolsOpen(window.innerWidth >= 768);
      window.addEventListener("resize", sync);
      return () => window.removeEventListener("resize", sync);
    }
    const syncHeaderTools = () => setHeaderToolsOpen(desktop.matches);
    syncHeaderTools();
    desktop.addEventListener("change", syncHeaderTools);
    return () => desktop.removeEventListener("change", syncHeaderTools);
  }, []);
  const inventoryFormReturnFocusRef = useRef<HTMLElement | null>(null);
  const inventoryFormContentRef = useRef<HTMLDivElement>(null);
  const inventoryFormDraftFocusRef = useRef<HTMLElement | null>(null);
  const inventoryDiscardWasOpenRef = useRef(false);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedItemId) detailHeadingRef.current?.focus();
  }, [selectedItemId]);
  // Pagination state
  const [page, setPage] = useState(1);
  const [pageLimit, setPageLimit] = useState(50);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setDebouncedSearchQuery(searchQuery),
      200
    );
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [hideZero, setHideZero] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const { permissions, isAdmin } = usePermissions();
  // «إضافة مخزون موجود» is manager-only; the server enforces it too.
  const [existingStockOpen, setExistingStockOpen] = useState<{ reason?: ExistingStockReason; imei?: string } | null>(null);
  // Stock and count history reports live in «التقارير»; the count action stays here.
  const canOpenStockReport =
    permissions.reportsView === true && permissions.inventoryView === true;
  // Mirrors the server's inventory.create/update/delete/stockCount requirement.
  const canManageInventory = permissions.inventoryManage;
  const canSendToMaintenance =
    canManageInventory && permissions.purchasesManage;

  const {
    inventory,
    isLoading,
    isSummaryLoading,
    isRefreshing,
    hasQueryError,
    retryQueries,
    pagination,
    summary,
    addItem,
    addItems,
    isCreating: isCreatingItems,
    isUpdating,
    updateItem,
    updateItemWithSync,
    deleteItem,
  } = useInventoryStore({
    page,
    limit: pageLimit,
    search: debouncedSearchQuery || undefined,
    productType: typeFilter !== "all" ? typeFilter : undefined,
    status: statusFilter !== "all" ? statusFilter : undefined,
    hideZero,
  });
  // Keep the page/search mounted; pending or failed results are not current balances.
  const isResultsPending =
    isLoading ||
    isSummaryLoading ||
    isRefreshing ||
    searchQuery !== debouncedSearchQuery;
  const canShowInventory = !isResultsPending && !hasQueryError;
  // One saving state for add and edit: the form buttons stay disabled until the server answers.
  const isCreating = isCreatingItems || isUpdating;
  const { suppliers } = useSuppliersStore();
  const utils = trpc.useUtils();

  // Low stock alerts
  const {
    data: lowStockCount = 0,
    isFetching: lowStockCountRefreshing,
    isError: lowStockCountError,
    refetch: retryLowStockCount,
  } = trpc.lowStockAlerts.count.useQuery(undefined);
  const {
    data: lowStockItems = [],
    isLoading: lowStockItemsLoading,
    isFetching: lowStockItemsRefreshing,
    isError: lowStockItemsError,
    refetch: retryLowStockItems,
  } = trpc.lowStockAlerts.list.useQuery(undefined, {
    enabled: lowStockCount > 0 && !lowStockCountError,
  });
  const [showLowStockPanel, setShowLowStockPanel] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const invFormUnsaved = useUnsavedChanges();
  useEffect(() => {
    const wasOpen = inventoryDiscardWasOpenRef.current;
    inventoryDiscardWasOpenRef.current = invFormUnsaved.showDialog;
    if (wasOpen && !invFormUnsaved.showDialog && showForm) {
      // The shared discard alert has no trigger. Resume focus in the retained
      // draft after its exit animation and Radix scope unmount, not on body.
      const alert = document.querySelector('[role="alertdialog"]');
      let timer: number | undefined;
      const restoreFocus = () => {
        observer.disconnect();
        timer = window.setTimeout(() => {
          const target = inventoryFormDraftFocusRef.current;
          (target?.isConnected
            ? target
            : inventoryFormContentRef.current
          )?.focus();
        }, 0);
      };
      const observer = new MutationObserver(() => {
        if (!alert?.isConnected) restoreFocus();
      });
      if (alert?.isConnected) {
        observer.observe(document.body, { childList: true, subtree: true });
      } else {
        restoreFocus();
      }
      return () => {
        observer.disconnect();
        window.clearTimeout(timer);
      };
    }
  }, [invFormUnsaved.showDialog, showForm]);
  useWorkspaceLeaveGuard(showForm && invFormUnsaved.isDirty, text("تجاهل مسودة المخزون؟", "Discard the inventory draft?"));
  const stockPopupOpenerRef = useRef<HTMLElement | null>(null);
  const deleteOpenerRef = useRef<HTMLElement | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importData, setImportData] = useState<any[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [sendToMaintenanceId, setSendToMaintenanceId] = useState<string | null>(
    null
  );
  const [maintenancePurchaseId, setMaintenancePurchaseId] = useState<
    string | null
  >(null);
  const [stockCountItem, setStockCountItem] = useState<InventoryItem | null>(
    null
  );
  const [physicalQuantity, setPhysicalQuantity] = useState("0");
  const [stockCountNotes, setStockCountNotes] = useState("");
  const [stockOperation, setStockOperation] = useState<"count" | "damage" | "loss">("count");
  const [countError, setCountError] = useState("");
  useWorkspaceLeaveGuard(Boolean(stockCountItem && (Number(physicalQuantity) !== (stockCountItem.quantity ?? 0) || stockCountNotes)) || showImportModal,
    text("تجاهل مسودة المخزون؟", "Discard the inventory draft?"));
  const stockCountMutation = trpc.inventory.stockCount.useMutation({
    onSuccess: result => {
      toast.success(`${inventoryCopy("تم تسجيل حركة الجرد. الفرق:", "Count movement recorded. Difference:", "جووڵەی ژماردن تۆمارکرا. جیاوازی:")} ${result.difference >= 0 ? "+" : ""}${result.difference}`);
      utils.inventory.list.invalidate();
      utils.inventory.summary.invalidate();
      utils.inventoryMovements.invalidate();
      utils.lowStockAlerts.invalidate();
      setStockCountItem(null);
      setStockCountNotes("");
      setStockOperation("count");
      setCountError("");
    },
    onError: error => { setCountError(error.message); toast.error(error.message); },
  });
  const openSendToMaintenance = (item: InventoryItem) => {
    if (!canSendToMaintenance) {
      toast.error(
        uiCopy("يتطلب إرسال الجهاز للصيانة صلاحية إدارة المخزون وإدارة المشتريات")
      );
      return;
    }
    if (!canShowInventory) {
      toast.error(uiCopy("حدّث نتائج المخزون قبل إرسال الجهاز للصيانة"));
      return;
    }
    // useInventoryStore intentionally projects display fields only. Read the
    // original store-scoped row from that SAME query, never infer by IMEI.
    const original = utils.inventory.list
      .getData({
        page,
        limit: pageLimit,
        search: debouncedSearchQuery || undefined,
        productType: typeFilter !== "all" ? typeFilter : undefined,
        status: statusFilter !== "all" ? statusFilter : undefined,
        hideZero,
      })
      ?.items.find(row => row.id === item.id);
    if (!original) {
      toast.error(uiCopy("تعذر التحقق من ارتباط الجهاز؛ حدّث المخزون ثم حاول مجدداً"));
      return;
    }
    if (
      !canOfferInventoryMaintenance(original)
    ) {
      toast.error(uiCopy("يمكن إرسال هاتف غير مباع وغير موجود في الصيانة فقط"));
      return;
    }
    if (!original.purchaseId?.trim()) {
      toast.error(
        uiCopy("هذا الجهاز غير مرتبط بعملية شراء؛ راجع عملية الشراء الأصلية في سجل المشتريات قبل إرساله للصيانة")
      );
      return;
    }
    setMaintenancePurchaseId(original.purchaseId);
    setSendToMaintenanceId(item.id);
  };

  // Form state - supports all product types
  const [formData, setFormData] = useState<
    NewInventoryItem & { quantity: number }
  >({
    name: "",
    productType: "phone",
    supplierId: "",
    supplierName: "",
    model: "",
    modelNumber: "",
    modelType: "",
    storage: "",
    color: "",
    imei: "",
    purchaseDate: businessDate(),
    imageUrl: "",
    quantity: 1,
    minQuantity: 0,
    salePriceDinar: 0,
  });

  // Multiple IMEI inputs for bulk add (phones only)
  const [imeiList, setImeiList] = useState<string[]>([""]);
  const [colorList, setColorList] = useState<string[]>([""]);

  // Filter inventory
  // Filtering is now done server-side via useInventoryStore options
  // Reset page when filters change
  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    setPage(1);
  };
  const handleStatusFilterChange = (val: string) => {
    setStatusFilter(val);
    setPage(1);
  };
  const handleTypeFilterChange = (val: string) => {
    setTypeFilter(val);
    setPage(1);
  };

  const filteredInventory = inventory;

  const {
    sortField,
    sortDirection,
    handleSort,
    sortedData: sortedInventory,
  } = useTableSort(filteredInventory);

  // The summary is a server aggregate over every matching store record, not this page.
  const typeStats = canShowInventory ? summary : null;
  // Read-only context always follows this exact page query; no stale snapshot or inferred availability.
  const selectedItem = canShowInventory
    ? inventory.find(item => item.id === selectedItemId)
    : undefined;
  const visibleInventoryIds = useMemo(() => sortedInventory.slice(0, 200).map(item => item.id), [sortedInventory]);
  const manualFlagsQuery = trpc.existingStock.manualFlags.useQuery(
    { inventoryIds: visibleInventoryIds },
    { enabled: visibleInventoryIds.length > 0, staleTime: 30_000, retry: false }
  );
  const manualFlags = manualFlagsQuery.data ?? {};
  const getManualBadge = (id: string) =>
    manualFlags[id] ? (
      <span className="counter-status bg-[#F5F6F8] text-[#18283E]" data-existing-stock-badge={manualFlags[id]}>
        {text(EXISTING_STOCK_BADGE_LABEL.ar, EXISTING_STOCK_BADGE_LABEL.en)}
      </span>
    ) : null;
  const hasActiveFilters = Boolean(
    searchQuery || typeFilter !== "all" || statusFilter !== "all"
  );

  const resetForm = () => {
    setFormData({
      name: "",
      productType: "phone",
      supplierId: "",
      supplierName: "",
      model: "",
      modelNumber: "",
      modelType: "",
      storage: "",
      color: "",
      imei: "",
      purchaseDate: businessDate(),
      quantity: 1,
      minQuantity: 0,
    });
    setImeiList([""]);
    setColorList([""]);
    setEditingItem(null);
    setShowForm(false);
    invFormUnsaved.resetDirty();
  };

  const requestCloseInventoryForm = () => {
    if (isCreating) return;
    const active = document.activeElement;
    inventoryFormDraftFocusRef.current =
      active instanceof HTMLElement &&
      inventoryFormContentRef.current?.contains(active)
        ? active
        : inventoryFormContentRef.current;
    invFormUnsaved.confirmClose(resetForm);
  };

  const handleSupplierChange = (supplierId: string) => {
    const supplier = suppliers.find(s => s.id === supplierId);
    if (supplierId !== formData.supplierId) invFormUnsaved.markDirty();
    setFormData({
      ...formData,
      supplierId,
      supplierName: supplier?.name || "",
    });
  };

  const handleQuantityChange = (quantity: number) => {
    const newQuantity = Math.max(1, Math.min(100, quantity));
    setFormData({ ...formData, quantity: newQuantity });

    if (formData.productType === "phone") {
      // Adjust IMEI list to match quantity
      const newImeiList = [...imeiList];
      while (newImeiList.length < newQuantity) {
        newImeiList.push("");
      }
      while (newImeiList.length > newQuantity) {
        newImeiList.pop();
      }
      setImeiList(newImeiList);

      // Adjust color list to match quantity
      const newColorList = [...colorList];
      while (newColorList.length < newQuantity) {
        newColorList.push(colorList[0] || "");
      }
      while (newColorList.length > newQuantity) {
        newColorList.pop();
      }
      setColorList(newColorList);
    }
  };

  const handleImeiChange = (index: number, value: string) => {
    const newImeiList = [...imeiList];
    newImeiList[index] = value;
    setImeiList(newImeiList);
  };

  const handleColorChange = (index: number, value: string) => {
    const newColorList = [...colorList];
    newColorList[index] = value;
    setColorList(newColorList);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageInventory) return;

    if (!formData.supplierId) {
      toast.error(uiCopy("يرجى اختيار المورد"));
      return;
    }

    try {
      if (formData.productType === "phone") {
        const combinedModel = formData.model || "";
        if (!combinedModel.trim()) {
          toast.error(uiCopy("يرجى اختيار الموديل"));
          return;
        }

        if (editingItem) {
          if (!(formData.imei || "").trim()) {
            toast.error(uiCopy("IMEI مطلوب"));
            return;
          }
          const updateData = {
            supplierId: formData.supplierId,
            supplierName: formData.supplierName,
            model: combinedModel,
            productType: formData.productType as ProductType,
            color: formData.color,
            imei: formData.imei,
            storage: formData.storage,
            imageUrl: formData.imageUrl,
            salePriceDinar: formData.salePriceDinar || 0,
          };
          if (editingItem.status === "sold") {
            await updateItemWithSync(editingItem.id, updateData);
            toast.success(uiCopy("تم تحديث الجهاز والفاتورة المرتبطة"));
          } else {
            await updateItem(editingItem.id, updateData);
            toast.success(uiCopy("تم تحديث العنصر"));
          }
          resetForm();
          return;
        }

        const validImeis = imeiList.filter(imei => imei.trim() !== "");
        if (validImeis.length === 0) {
          toast.error(uiCopy("يرجى إدخال IMEI واحد على الأقل"));
          return;
        }
        if (new Set(validImeis).size !== validImeis.length) {
          toast.error(uiCopy("يوجد IMEI مكرر في القائمة"));
          return;
        }

        // The page is only a convenience check; the transactional server batch is authoritative.
        await addItems(
          validImeis.map(imei => {
            const originalIndex = imeiList.findIndex(value => value === imei);
            return {
              name: combinedModel || "Phone",
              productType: "phone",
              supplierId: formData.supplierId,
              supplierName: formData.supplierName,
              model: combinedModel,
              storage: formData.storage,
              color: colorList[originalIndex] || formData.color || "",
              imei: imei.trim(),
              imageUrl: formData.imageUrl,
            };
          })
        );
        toast.success(uiCopy`تم إضافة ${validImeis.length} جهاز`);
      } else {
        if (!formData.name.trim()) {
          toast.error(uiCopy("يرجى إدخال اسم المنتج"));
          return;
        }
        if (!editingItem && formData.quantity <= 0) {
          toast.error(uiCopy("يرجى إدخال الكمية"));
          return;
        }

        if (editingItem) {
          // Quantity is read-only here; stock changes go through a stock count.
          await updateItem(editingItem.id, {
            name: formData.name,
            productType: formData.productType as ProductType,
            supplierId: formData.supplierId,
            color: formData.color,
            minQuantity: formData.minQuantity,
            imageUrl: formData.imageUrl,
            salePriceDinar: formData.salePriceDinar || 0,
          });
          toast.success(uiCopy("تم تحديث العنصر"));
          resetForm();
          return;
        }

        await addItem({
          name: formData.name,
          productType: formData.productType as ProductType,
          supplierId: formData.supplierId,
          supplierName: formData.supplierName,
          model: formData.name,
          color: formData.color,
          quantity: formData.quantity,
          minQuantity: formData.minQuantity,
          imageUrl: formData.imageUrl,
          salePriceDinar: formData.salePriceDinar || 0,
        });
        toast.success(uiCopy("تم إضافة العنصر"));
      }
      resetForm();
    } catch (error) {
      // Keep the modal and all user input intact so the operator can correct the server-reported issue.
      toast.error(
        error instanceof Error ? error.message : uiCopy("تعذر حفظ عنصر المخزون")
      );
    }
  };

  const handleEdit = (item: InventoryItem) => {
    if (!canManageInventory) return;
    setFormData({
      name: item.name || item.model || "",
      productType: item.productType || "phone",
      supplierId: item.supplierId || "",
      supplierName: "",
      model: item.model || "",
      modelNumber: "",
      modelType: "",
      storage: item.storage || "",
      color: item.color || "",
      imei: item.imei || "",
      purchaseDate: item.purchaseDate || "",
      quantity: item.quantity ?? 1,
      minQuantity: item.minQuantity || 0,
      imageUrl: item.imageUrl || "",
      salePriceDinar: item.salePriceDinar || 0,
    });
    setImeiList([item.imei || ""]);
    setColorList([item.color || ""]);
    setEditingItem(item);
    setShowForm(true);
  };

  const handleDelete = async (quantity: number) => {
    if (!canManageInventory || !deleteId) throw new Error(inventoryCopy("لا تتوفر صلاحية الحذف", "Delete permission is unavailable", "مۆڵەتی سڕینەوە بەردەست نییە"));
    const id = deleteId;
    const refreshed = await deleteItem(id, quantity);
    if (!refreshed) toast.warning(inventoryCopy("تم الحذف، لكن تعذّر تحديث القائمة. حدّث الصفحة.", "Deleted, but refresh failed. Reload the page.", "سڕایەوە، بەڵام پێڕست نوێ نەبووەوە. لاپەڕەکە نوێ بکەرەوە."));
    else
    toast.success(inventoryCopy("تم النقل إلى سلة المحذوفات لمدة 30 يوماً", "Moved to Trash for 30 days", "بۆ ٣٠ ڕۆژ گوێزرایەوە بۆ سەبەتە"));
    if (selectedItemId === id) setSelectedItemId(null);
  };

  // Excel Import/Export Functions
  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canManageInventory) return;
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError(null);
    setImportData([]);

    try {
      const workbook = await createExcelWorkbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const worksheet = workbook.worksheets[0];
      if (!worksheet) throw new Error("INVENTORY_IMPORT_SHEET_MISSING");
      const jsonData = worksheetToObjectRows(worksheet);

      const transformedData = jsonData.map((row, index) => {
        const model = row["Model"] || row["model"] || row["الموديل"] || "";
        const color = row["Color"] || row["color"] || row["اللون"] || "";
        const imei = String(
          row["IMEI"] || row["imei"] || row["الرقم التسلسلي"] || ""
        );
        const storage = row["Storage"] || row["storage"] || row["السعة"] || "";
        const supplierName =
          row["Supplier"] || row["supplier"] || row["المورد"] || "";
        const notes = row["Notes"] || row["notes"] || row["ملاحظات"] || "";

        return {
          rowNumber: index + 2,
          model,
          color,
          imei,
          storage,
          supplierName,
          notes,
          isValid: Boolean(model && color && imei),
          error: !model
            ? "Model required"
            : !color
              ? "Color required"
              : !imei
                ? "IMEI required"
                : null,
        };
      });

      setImportData(transformedData);
      setShowImportModal(true);
    } catch (err) {
      setImportError("Failed to parse Excel file. Please check the format.");
      toast.error(uiCopy("فشل في قراءة ملف Excel"));
    }

    e.target.value = "";
  };

  const handleConfirmImport = async () => {
    if (!canManageInventory) return;
    const validItems = importData.filter(item => item.isValid);
    if (validItems.length === 0) {
      toast.error(uiCopy("لا توجد عناصر صالحة للاستيراد"));
      return;
    }

    setIsImporting(true);
    setImportError(null);
    try {
      // One awaited, transactional server batch avoids silent partial imports.
      await addItems(
        validItems.map(item => {
          const supplier = item.supplierName
            ? suppliers.find(
                s => s.name.toLowerCase() === item.supplierName.toLowerCase()
              )
            : undefined;
          return {
            name: item.model || "Phone",
            productType: "phone" as const,
            model: item.model,
            color: item.color,
            imei: item.imei,
            storage: item.storage,
            supplierId: supplier?.id,
            supplierName: item.supplierName,
            notes: item.notes,
          };
        })
      );
      setShowImportModal(false);
      setImportData([]);
      toast.success(uiCopy`تم استيراد ${validItems.length} عنصر بنجاح`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "تعذر استيراد عناصر المخزون";
      setImportError(message);
      toast.error(message);
    } finally {
      setIsImporting(false);
    }
  };

  const downloadTemplate = async () => {
    const workbook = await createExcelWorkbook();
    addWorksheetFromRows(
      workbook,
      "Inventory",
      [
        ["Model", "Color", "IMEI", "Storage", "Supplier", "Notes"],
        [
          "iPhone 13 Pro Max 256GB",
          "Gold",
          "352396471872693",
          "256GB",
          "اسم المورد",
          "ملاحظات اختيارية",
        ],
      ],
      [28, 16, 22, 14, 22, 28]
    );
    await downloadExcelWorkbook(workbook, "inventory_template.xlsx");
    toast.success(uiCopy("تم تحميل القالب"));
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "in_stock":
        return (
          <span className="counter-status milon-v8-status--success">
            <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
            {text("متوفر", "In stock")}
          </span>
        );
      case "sold":
        return (
          <span className="counter-status milon-v8-status--neutral">
            <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
            {text("مباع", "Sold")}
          </span>
        );
      case "reserved":
        return (
          <span className="counter-status milon-v8-status--warning">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            {text("محجوز", "Reserved")}
          </span>
        );
      default:
        return null;
    }
  };

  const getProductTypeBadge = (productType: string | undefined) => {
    const type = (productType || "phone") as ProductType;
    const Icon = PRODUCT_TYPE_ICONS[type];
    const label = PRODUCT_TYPE_LABELS[type];
    const colors: Record<ProductType, string> = {
      phone: "bg-[#F5F6F8] text-[#18283E]",
      accessory: "bg-[#F5F6F8] text-[#18283E]",
      spare_part: "bg-[#F5F6F8] text-[#18283E]",
      other: "bg-[#F5F6F8] text-[#5D6A7A]",
    };
    return (
      <span className={`counter-status ${colors[type]}`}>
        <Icon className="w-3 h-3" aria-hidden="true" />
        {text(
          label,
          (
            {
              phone: "Phone",
              accessory: "Accessory",
              spare_part: "Spare part",
              other: "Other",
            } as Record<ProductType, string>
          )[type]
        )}
      </span>
    );
  };

  const getItemStatusBadge = (itemStatus: string | null | undefined) => {
    switch (itemStatus) {
      case "new":
        return (
          <span className="counter-status bg-[#F5F6F8] text-[#25634A]">
            {text("جديد", "New")}
          </span>
        );
      case "needs_maintenance":
        return (
          <span className="counter-status bg-[#F5F6F8] text-[#18283E]">
            {text("يحتاج صيانة", "Needs maintenance")}
          </span>
        );
      case "in_maintenance":
        return (
          <span className="counter-status bg-[#F5F6F8] text-[#18283E]">
            {text("في الصيانة", "In maintenance")}
          </span>
        );
      case "ready":
        return (
          <span className="counter-status bg-[#F5F6F8] text-[#18283E]">
            {text("جاهز", "Ready")}
          </span>
        );
      default:
        return null;
    }
  };

  // Helper to get supplier name from supplierId
  const getSupplierName = (supplierId: string | undefined) => {
    if (!supplierId) return "-";
    const supplier = suppliers.find(s => s.id === supplierId);
    return supplier?.name || "-";
  };

  return (
    <div data-milon-page="Inventory" data-launcher-page-pending={(!hasQueryError && (isLoading || isSummaryLoading)) || undefined}>
      <CounterPage page="inventory" className="pearl-inventory milon-v8-page">
        <CounterPageHeader
          icon={Package}
          eyebrow={text("إدارة المواد", "Materials management")}
          title={text("المخزون", "Inventory")}
          subtitle={text(
            "إدارة جميع المنتجات (هواتف، إكسسوارات، قطع غيار)",
            "Manage all products: phones, accessories and spare parts"
          )}
          actions={
            <>
              {(canManageInventory || isAdmin) && (
                <div className="inventory-focus-primary-actions">
                  {canManageInventory && (
                    <Button
                      onClick={() => {
                        if (canManageInventory) setShowForm(true);
                      }}
                      disabled={!canShowInventory}
                      data-inventory-add-item
                      className="counter-action-primary min-h-12 flex-shrink-0 gap-1.5 px-3"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      <span>{text("إضافة عنصر", "Add item")}</span>
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => { if (isAdmin && canShowInventory) setExistingStockOpen({}); }}
                      disabled={!canShowInventory}
                      data-existing-stock-open
                      className="counter-action-secondary min-h-12 flex-shrink-0 gap-1.5 px-3"
                    >
                      <PackagePlus className="w-4 h-4" aria-hidden="true" />
                      <span>{text("إضافة مخزون موجود", "Add existing stock")}</span>
                    </Button>
                  )}
                </div>
              )}
              <details
                className="inventory-focus-more-tools"
                open={headerToolsOpen}
                onToggle={event => setHeaderToolsOpen(event.currentTarget.open)}
              >
                <summary
                  className="inventory-focus-more-tools-trigger"
                  aria-controls="inventory-more-tools-content"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  <span>{inventoryCopy("أدوات إضافية", "More tools", "ئامرازی زیاتر")}</span>
                  <span className="inventory-focus-disclosure-mark" aria-hidden="true">⌄</span>
                </summary>
                <div id="inventory-more-tools-content" className="inventory-focus-tools-content">
                  <Button
                    onClick={downloadTemplate}
                    variant="outline"
                    size="sm"
                    className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5 px-3"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>{text("قالب", "Template")}</span>
                  </Button>
                  {canManageInventory && (
                    <label className="inventory-focus-import cursor-pointer rounded-sm focus-within:ring-2 focus-within:ring-[#18283E] focus-within:ring-offset-2">
                      <input
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleExcelImport}
                        className="sr-only"
                        disabled={!canShowInventory}
                        aria-label={text(
                          "استيراد ملف المخزون",
                          "Import inventory file"
                        )}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                        className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5 px-3"
                      >
                        <span>
                          <Upload className="w-4 h-4" aria-hidden="true" />
                          <span>{text("استيراد", "Import")}</span>
                        </span>
                      </Button>
                    </label>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    asChild
                    className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5 px-3"
                  >
                    <Link href="/inventory/movements">
                      <ArrowDownCircle className="w-4 h-4" aria-hidden="true" />
                      {text("سجل الحركات", "Movement history")}
                    </Link>
                  </Button>
                  {canOpenStockReport && (
                    <Button
                      variant="outline"
                      size="sm"
                      asChild
                      className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5 px-3"
                    >
                      <Link href="/reports?tab=stock" data-report-link="stock">
                        <BarChart3 className="w-4 h-4" aria-hidden="true" />
                        {text("عرض التقرير", "View report")}
                      </Link>
                    </Button>
                  )}
                </div>
              </details>
            </>
          }
        />

        {/* Main Content */}
        <div className="inventory-focus-content space-y-4">
          <div className="studio-stock-tools">
          <details className="studio-summary">
            <summary>
              <Package size={17} aria-hidden="true" />
              {text("ملخص المخزون", "Inventory summary")}
            </summary>
          <section
            className="counter-summary milon-v8-panel grid grid-cols-2 xl:grid-cols-4 gap-0 !p-0"
            aria-label={text("ملخص المخزون", "Inventory summary")}
            aria-busy={isResultsPending}
          >
            <div className="min-w-0 border-b border-s border-[#DCE1E7] bg-white px-4 py-3 xl:border-b-0">
              <div className="flex items-center gap-2 text-sm font-bold text-[#5D6A7A]">
                <Smartphone
                  className="h-4 w-4 text-[#18283E]"
                  aria-hidden="true"
                />
                {text("هواتف متوفرة", "Phones in stock")}
              </div>
              <p className="counter-num mt-1 text-2xl font-extrabold text-[#18283E]">
                {typeStats?.phones ?? "—"}
              </p>
            </div>
            <div className="min-w-0 border-b border-[#DCE1E7] bg-white px-4 py-3 xl:border-b-0 xl:border-s">
              <div className="flex items-center gap-2 text-sm font-bold text-[#5D6A7A]">
                <Headphones
                  className="h-4 w-4 text-[#18283E]"
                  aria-hidden="true"
                />
                {text("إكسسوارات", "Accessories")}
              </div>
              <p className="counter-num mt-1 text-2xl font-extrabold text-[#18283E]">
                {typeStats?.accessories ?? "—"}
              </p>
            </div>
            <div className="min-w-0 border-s border-[#DCE1E7] bg-white px-4 py-3 xl:border-s">
              <div className="flex items-center gap-2 text-sm font-bold text-[#5D6A7A]">
                <Cog className="h-4 w-4 text-[#18283E]" aria-hidden="true" />
                {text("قطع غيار", "Spare parts")}
              </div>
              <p className="counter-num mt-1 text-2xl font-extrabold text-[#18283E]">
                {typeStats?.spareParts ?? "—"}
              </p>
            </div>
            <div className="min-w-0 bg-white px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#5D6A7A]">
                <Package
                  className="h-4 w-4 text-[#18283E]"
                  aria-hidden="true"
                />
                {text("إجمالي العناصر", "Total items")}
              </div>
              <p className="counter-num mt-1 text-2xl font-extrabold text-[#18283E]">
                {typeStats?.totalItems ?? "—"}
              </p>
            </div>
          </section>
          <p className="pearl-inventory-summary-scope milon-v8-muted">
            {text(
              "الملخص لجميع العناصر المطابقة للمرشحات، وليس مجموع صفوف الصفحة الحالية.",
              "The summary covers all matching inventory records, not only the rows on this page."
            )}
          </p>
          </details>
          <details className="inventory-focus-values counter-panel milon-v8-panel text-sm text-[var(--milon-ink)]">
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-3 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18283E]">
              <Banknote className="h-4 w-4 text-[#18283E]" aria-hidden="true" />
              <span className="studio-stock-long">{text("قيم المخزون — الكلفة والبيع", "Inventory values — cost and sale")}</span>
              <span className="studio-stock-short">{text("الكلفة والبيع", "Cost and sale")}</span>
            </summary>
            <dl className="grid gap-3 border-t border-[#DCE1E7] px-4 py-3 sm:grid-cols-2">
              <div>
                <dt className="text-[#5D6A7A]">
                  {text("قيمة المخزون (كلفة)", "Inventory value (cost)")}
                </dt>
                <dd className="counter-num milon-v8-number mt-1 break-words font-extrabold text-[var(--milon-ink)]">
                  <bdi dir="ltr">
                    {typeStats?.totalCostDinar.toLocaleString("en-US") ?? "—"}{" "}
                    IQD
                  </bdi>
                </dd>
              </div>
              <div>
                <dt className="text-[#5D6A7A]">
                  {text("قيمة المخزون (بيع)", "Inventory value (sale)")}
                </dt>
                <dd className="counter-num milon-v8-number mt-1 break-words font-extrabold text-[var(--milon-ink)]">
                  <bdi dir="ltr">
                    {typeStats?.totalSaleValueDinar.toLocaleString("en-US") ??
                      "—"}{" "}
                    IQD
                  </bdi>
                </dd>
              </div>
            </dl>
          </details>
          </div>

          {lowStockCountError && (
            <div className="mb-4">
              <OperationalQueryState
                kind="error"
                compact
                title={text(
                  "تعذر التحقق من تنبيهات المخزون",
                  "Could not check stock alerts"
                )}
                description={text(
                  "لا يعني غياب التنبيه أن المخزون فوق الحد الأدنى.",
                  "An absent alert does not mean stock is above its minimum."
                )}
                onRetry={() => {
                  void retryLowStockCount();
                }}
              />
            </div>
          )}
          {!lowStockCountError && lowStockCountRefreshing && (
            <div className="mb-4">
              <OperationalQueryState
                kind="loading"
                compact
                title={text(
                  "جارٍ التحقق من تنبيهات المخزون",
                  "Checking stock alerts"
                )}
              />
            </div>
          )}

          {/* Low Stock Alert Banner */}
          {!lowStockCountError &&
            !lowStockCountRefreshing &&
            lowStockCount > 0 && (
              <button
                type="button"
                className="milon-v8-status--warning flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--milon-warning)] p-3 text-start transition-colors hover:bg-[var(--milon-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]"
                onClick={() => setShowLowStockPanel(!showLowStockPanel)}
                aria-expanded={showLowStockPanel}
                aria-controls="inventory-low-stock-details"
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className="w-5 h-5 text-[#18283E]"
                    aria-hidden="true"
                  />
                  <span className="font-bold text-sm text-[#18283E]">
                    {text(
                      uiCopy`تنبيه: ${lowStockCount} منتج وصل للحد الأدنى من المخزون`,
                      `Alert: ${lowStockCount} products reached their minimum stock threshold`
                    )}
                  </span>
                </div>
                <span className="shrink-0 text-sm font-extrabold text-[#18283E]">
                  {showLowStockPanel
                    ? text("إخفاء", "Hide")
                    : text("عرض التفاصيل", "View details")}
                </span>
              </button>
            )}

          {/* Low Stock Items Panel */}
          <div id="inventory-low-stock-details">
            {!lowStockCountError &&
              !lowStockCountRefreshing &&
              showLowStockPanel &&
              (lowStockItemsLoading || lowStockItemsRefreshing) && (
                <div className="mb-4">
                  <OperationalQueryState
                    kind="loading"
                    compact
                    title={text(
                      "جارٍ تحميل تفاصيل التنبيه",
                      "Loading alert details"
                    )}
                  />
                </div>
              )}
            <AnimatePresence>
              {!lowStockCountError &&
                !lowStockCountRefreshing &&
                showLowStockPanel &&
                !lowStockItemsError &&
                !lowStockItemsLoading &&
                !lowStockItemsRefreshing &&
                lowStockItems.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <CounterPanel
                      title={
                        <span className="flex items-center gap-2">
                          <AlertTriangle
                            className="h-4 w-4 text-[#18283E]"
                            aria-hidden="true"
                          />
                          {text(
                            "المنتجات منخفضة المخزون",
                            "Low-stock products"
                          )}
                        </span>
                      }
                      className="border-[#18283E]"
                    >
                      <div
                        className="counter-table-wrap milon-v8-scroll border-0"
                        role="region"
                        tabIndex={0}
                        aria-label={text(
                          "جدول تنبيهات المخزون، قابل للتمرير أفقياً",
                          "Stock alerts table, horizontally scrollable"
                        )}
                      >
                        <table className="w-full text-sm">
                          <caption className="sr-only">
                            {text(
                              "المنتجات التي بلغت حد التنبيه",
                              "Products at their stock alert threshold"
                            )}
                          </caption>
                          <thead className="bg-[#F5F6F8]">
                            <tr className="border-b border-[#DCE1E7]">
                              <th
                                scope="col"
                                className="px-3 py-3 text-start font-extrabold text-[#18283E]"
                              >
                                {text("المنتج", "Product")}
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-3 text-start font-extrabold text-[#18283E]"
                              >
                                {text("النوع", "Type")}
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-3 text-center font-extrabold text-[#18283E]"
                              >
                                {text("الكمية الحالية", "Current quantity")}
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-3 text-center font-extrabold text-[#18283E]"
                              >
                                {text("الحد الأدنى", "Minimum")}
                              </th>
                              <th
                                scope="col"
                                className="px-3 py-3 text-center font-extrabold text-[#18283E]"
                              >
                                {text("الحالة", "Status")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {lowStockItems.map((item: any) => (
                              <tr
                                key={item.id}
                                className="border-b border-[#DCE1E7] last:border-0 hover:bg-[#F5F6F8]"
                              >
                                <td className="px-3 py-3 font-bold text-[#18283E]">
                                  {item.name}
                                </td>
                                <td className="px-3 py-3 text-[#5D6A7A]">
                                  {item.productType === "phone"
                                    ? text("هاتف", "Phone")
                                    : item.productType === "accessory"
                                      ? text("إكسسوار", "Accessory")
                                      : item.productType === "spare_part"
                                        ? text("قطعة غيار", "Spare part")
                                        : text("أخرى", "Other")}
                                </td>
                                <td className="counter-num px-3 py-3 text-center">
                                  <span
                                    className={`font-extrabold ${item.quantity === 0 ? "text-[#9C3542]" : "text-[#18283E]"}`}
                                  >
                                    {item.quantity}
                                  </span>
                                </td>
                                <td className="counter-num px-3 py-3 text-center text-[#5D6A7A]">
                                  {item.minQuantity}
                                </td>
                                <td className="px-3 py-3 text-center">
                                  {item.quantity === 0 ? (
                                    <span className="counter-status milon-v8-status--danger">
                                      {text("نفذ", "Out of stock")}
                                    </span>
                                  ) : (
                                    <span className="counter-status milon-v8-status--warning">
                                      {text("منخفض", "Low")}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CounterPanel>
                  </motion.div>
                )}
            </AnimatePresence>
            {!lowStockCountError &&
              !lowStockCountRefreshing &&
              showLowStockPanel &&
              lowStockItemsError && (
                <div className="mb-4">
                  <OperationalQueryState
                    kind="error"
                    compact
                    title={text(
                      "تعذر تحميل تفاصيل التنبيه",
                      "Could not load alert details"
                    )}
                    onRetry={() => {
                      void retryLowStockItems();
                    }}
                  />
                </div>
              )}
            {!lowStockCountError &&
              !lowStockCountRefreshing &&
              showLowStockPanel &&
              !lowStockItemsError &&
              !lowStockItemsLoading &&
              !lowStockItemsRefreshing &&
              lowStockCount > 0 &&
              lowStockItems.length === 0 && (
                <div className="mb-4">
                  <OperationalQueryState
                    kind="error"
                    compact
                    title={text(
                      "تعذر مطابقة تفاصيل تنبيه المخزون",
                      "Could not reconcile stock alert details"
                    )}
                    description={text(
                      "تغيرت النتائج أثناء التحميل؛ حدّث العدد والتفاصيل قبل المراجعة.",
                      "Results changed while loading. Refresh the count and details before review."
                    )}
                    onRetry={() => {
                      void Promise.all([
                        retryLowStockCount(),
                        retryLowStockItems(),
                      ]);
                    }}
                  />
                </div>
              )}
          </div>

          <div
            className={`pearl-inventory-workspace${selectedItemId ? " has-detail" : ""}`}
          >
            <div className="pearl-inventory-registry">
              {/* This controlled input stays mounted during every query state. */}
              <CounterToolbar
                label={text(
                  "البحث وتصفية حالة المخزون",
                  "Search and inventory status filters"
                )}
                className="pearl-inventory-searchbar milon-v8-toolbar"
              >
                <div className="pearl-inventory-search">
                  <Label
                    htmlFor="pearl-inventory-search"
                    className="pearl-inventory-field-label"
                  >
                    {text("البحث في المخزون", "Search inventory")}
                  </Label>
                  <div className="pearl-inventory-search-field">
                    <Search
                      className="pearl-inventory-search-icon"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <Input
                      id="pearl-inventory-search"
                      ref={searchInputRef}
                      aria-label={text(
                        "بحث في المخزون بالاسم أو الموديل أو IMEI",
                        "Search inventory by name, model or IMEI"
                      )}
                      placeholder={text(
                        "بحث بالاسم، الموديل، اللون، IMEI...",
                        "Name, model, colour, IMEI…"
                      )}
                      value={searchQuery}
                      onChange={e => handleSearchChange(e.target.value)}
                      className="pearl-inventory-search-input"
                    />
                  </div>
                </div>
                <div className="pearl-inventory-status-filter">
                  <Label
                    className="pearl-inventory-field-label"
                    htmlFor="pearl-inventory-status"
                  >
                    {text("حالة السجل", "Record status")}
                  </Label>
                  <Select
                    value={statusFilter}
                    onValueChange={handleStatusFilterChange}
                  >
                    <SelectTrigger
                      id="pearl-inventory-status"
                      className="h-12 w-full"
                      aria-label={text("حالة السجل", "Record status")}
                    >
                      <SelectValue placeholder={text("الحالة", "Status")} />
                    </SelectTrigger>
                    <SelectContent className="pearl-inventory-menu">
                      <SelectItem value="all">{text("الكل", "All")}</SelectItem>
                      <SelectItem value="in_stock">
                        {text("متوفر", "In stock")}
                      </SelectItem>
                      <SelectItem value="sold">
                        {text("مباع", "Sold")}
                      </SelectItem>
                      <SelectItem value="reserved">
                        {text("محجوز", "Reserved")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {searchQuery && (
                  <Button
                    type="button"
                    variant="outline"
                    className="inventory-focus-clear-search counter-action-secondary"
                    onClick={() => {
                      handleSearchChange("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    {text("مسح البحث", "Clear search")}
                  </Button>
                )}
                <label className="inventory-focus-hide-zero flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={hideZero} onChange={event => { setHideZero(event.target.checked); setPage(1); }} />
                  {inventoryCopy("إخفاء الكمية صفر (لا يحذف السجل)", "Hide zero quantity (keeps records)", "شاردنەوەی بڕی سفر (تۆمارەکان دەپارێزێت)")}
                </label>
              </CounterToolbar>
              {/* Existing product scopes, not new availability definitions. */}
              <CounterToolbar
                label={text("تصفية حسب نوع المنتج", "Filter by product type")}
                className="pearl-inventory-type-tabs milon-v8-toolbar justify-start"
              >
                {[
                  { key: "all", label: uiCopy("الكل"), icon: Package },
                  { key: "phone", label: uiCopy("هواتف"), icon: Smartphone },
                  { key: "accessory", label: uiCopy("إكسسوارات"), icon: Headphones },
                  { key: "spare_part", label: uiCopy("قطع غيار"), icon: Cog },
                  { key: "other", label: uiCopy("أخرى"), icon: Box },
                ].map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={typeFilter === key}
                    onClick={() => handleTypeFilterChange(key)}
                    className={`flex min-h-11 shrink-0 items-center gap-2 border px-4 py-2 text-sm font-bold whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18283E] ${
                      typeFilter === key
                        ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] text-[var(--milon-ink)]"
                        : "border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)] hover:bg-[var(--milon-hover)] hover:text-[var(--milon-ink)]"
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    {text(
                      label,
                      (
                        {
                          all: "All",
                          phone: "Phones",
                          accessory: "Accessories",
                          spare_part: "Spare parts",
                          other: "Other",
                        } as Record<string, string>
                      )[key]
                    )}
                  </button>
                ))}
              </CounterToolbar>

              {/* Inventory List */}
              <CounterPanel
                title={text("سجل عناصر المخزون", "Inventory register")}
                actions={
                  <span className="text-sm font-semibold text-[#5D6A7A]">
                    {canShowInventory
                      ? pagination
                        ? text(
                            uiCopy`${pagination.total} عنصر`,
                            `${pagination.total} items`
                          )
                        : text(
                            uiCopy`${sortedInventory.length} عنصر`,
                            `${sortedInventory.length} items`
                          )
                      : hasQueryError
                        ? text("غير متاح", "Unavailable")
                        : text("جارٍ التحديث", "Updating")}
                  </span>
                }
                className="pearl-inventory-results milon-v8-panel overflow-hidden"
              >
                {hasQueryError ? (
                  <OperationalQueryState
                    kind="error"
                    title={text(
                      "تعذر تحميل المخزون",
                      "Could not load inventory"
                    )}
                    description={text(
                      "البيانات غير متاحة حالياً؛ لم نعرض أرصدة المخزون على أنها صفر. يمكنك إعادة المحاولة دون فقد الفلاتر.",
                      "Data is currently unavailable; stock balances are not shown as zero. Retry without losing filters."
                    )}
                    onRetry={() => {
                      void retryQueries();
                    }}
                  />
                ) : isResultsPending ? (
                  <OperationalQueryState
                    kind="loading"
                    compact
                    title={text(
                      "جارٍ تحديث نتائج المخزون",
                      "Updating inventory results"
                    )}
                    description={text(
                      "يمكنك متابعة الكتابة أثناء تحديث النتائج.",
                      "You can keep typing while results update."
                    )}
                  />
                ) : sortedInventory.length === 0 ? (
                  <div className="py-16 text-center">
                    <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center border border-[#DCE1E7] bg-[#F5F6F8]">
                      <Package
                        className="w-8 h-8 text-[#5D6A7A]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="mb-1 text-[1.0625rem] font-extrabold text-[#18283E]">
                      {hasActiveFilters
                        ? text(
                            "لا توجد عناصر مطابقة للفلاتر",
                            "No items match these filters"
                          )
                        : text("لا توجد عناصر", "No items registered")}
                    </p>
                    <p className="text-[0.9375rem] text-[#5D6A7A]">
                      {hasActiveFilters
                        ? text(
                            "غيّر البحث أو نوع المنتج أو الحالة لعرض بقية السجل.",
                            "Change the search, product type or status to see other records."
                          )
                        : canManageInventory
                          ? text(
                              'اضغط "إضافة عنصر" لإضافة أول عنصر',
                              "Select “Add item” to register the first item."
                            )
                          : text(
                              "ستظهر العناصر هنا بعد تسجيلها.",
                              "Items will appear here after registration."
                            )}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Mobile Card View */}
                    <div className="space-y-2 border-t border-[#DCE1E7] p-3 md:hidden">
                      {sortedInventory.map(item => {
                        const isPhone = item.productType === "phone";
                        const Icon =
                          PRODUCT_TYPE_ICONS[
                            (item.productType || "phone") as ProductType
                          ];
                        return (
                          <div
                            key={item.id}
                            className={`pearl-inventory-mobile-row border border-[#DCE1E7] bg-white p-3${selectedItemId === item.id ? " is-selected" : ""}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className="h-10 w-10 shrink-0 border border-[#DCE1E7] object-cover"
                                  />
                                ) : (
                                  <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[#DCE1E7] bg-[#F5F6F8]">
                                    <Icon
                                      className="w-5 h-5 text-[#5D6A7A]"
                                      aria-hidden="true"
                                    />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p
                                    className="break-words text-base font-bold text-[var(--milon-ink)]"
                                    dir="auto"
                                  >
                                    {item.name || item.model || "-"}
                                  </p>
                                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                    {getProductTypeBadge(item.productType)}
                                    {getManualBadge(item.id)}
                                    {item.status === "in_stock" &&
                                      !item.salePriceDinar && (
                                        <span className="counter-status milon-v8-status--danger">
                                          <AlertTriangle
                                            className="h-4 w-4"
                                            aria-hidden="true"
                                          />
                                          {text("بدون سعر", "No price")}
                                        </span>
                                      )}
                                    {item.color && (
                                      <span className="text-[0.75rem] text-[#5D6A7A]">
                                        {item.color}
                                      </span>
                                    )}
                                  </div>
                                  {isPhone && item.imei && (
                                    <p className="counter-num mt-1 break-all font-mono text-base text-[var(--milon-muted)]">
                                      <bdi dir="ltr">{item.imei}</bdi>
                                    </p>
                                  )}
                                  {!isPhone && (
                                    <dl className="pearl-inventory-mobile-quantities">
                                      <div>
                                        <dt>{text("المسجل", "Registered")}</dt>
                                        <dd className="counter-num">
                                          {item.quantity ?? "—"}
                                        </dd>
                                      </div>
                                      {item.reservedQuantity != null && (
                                        <div>
                                          <dt>
                                            {text(
                                              "محجوز للصيانة",
                                              "Reserved for maintenance"
                                            )}
                                          </dt>
                                          <dd className="counter-num">
                                            {item.reservedQuantity}
                                          </dd>
                                        </div>
                                      )}
                                    </dl>
                                  )}
                                </div>
                              </div>
                              <div className="shrink-0 text-end">
                                {getStatusBadge(item.status)}
                              </div>
                            </div>
                            {/* Actions row */}
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE1E7] pt-2">
                              <span
                                className="min-w-0 flex-1 basis-32 break-words text-base text-[var(--milon-muted)]"
                                dir="auto"
                              >
                                {getSupplierName(item.supplierId)}
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                className="pearl-inventory-detail-button"
                                aria-pressed={selectedItemId === item.id}
                                aria-controls="pearl-inventory-detail"
                                aria-label={`${text("تفاصيل", "Details")} ${item.name || item.model || ""}`}
                                onClick={() => setSelectedItemId(item.id)}
                              >
                                <Eye className="h-4 w-4" aria-hidden="true" />
                                {text("تفاصيل", "Details")}
                              </Button>
                              {canManageInventory && (
                                <InventoryMaintenanceRowActions
                                  onActionOpen={opener => { stockPopupOpenerRef.current = opener; deleteOpenerRef.current = opener; }}
                                  canSend={canSendToMaintenance}
                                  item={item}
                                  onCount={() => {
                                    if (!canManageInventory) return;
                                    setStockOperation("count"); setCountError(""); setStockCountNotes("");
                                    setStockCountItem(item);
                                    setPhysicalQuantity(
                                      String(item.quantity || 0)
                                    );
                                  }}
                                  onMaintenance={() =>
                                    openSendToMaintenance(item)
                                  }
                                  onEdit={() => handleEdit(item)}
                                  onDelete={() => {
                                    if (canManageInventory)
                                      setDeleteId(item.id);
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table View */}
                    <p
                      id="inventory-sort-scope"
                      className="milon-v8-muted hidden px-4 py-3 text-sm md:block"
                    >
                      {text(
                        "الترتيب لصفوف الصفحة الحالية فقط. مرّر الجدول أفقياً لعرض بقية الأعمدة عند الحاجة.",
                        "Sorting applies to the current page only. Scroll the table horizontally to see more columns when needed."
                      )}
                    </p>
                    <div
                      className="counter-table-wrap milon-v8-scroll hidden border-0 border-t border-[#DCE1E7] md:block"
                      role="region"
                      tabIndex={0}
                      aria-label={text(
                        "جدول سجل المخزون، قابل للتمرير أفقياً",
                        "Inventory register table, horizontally scrollable"
                      )}
                      aria-describedby="inventory-sort-scope"
                    >
                      <table className="w-full">
                        <caption className="sr-only">
                          {text(
                            "عناصر المخزون في الصفحة الحالية",
                            "Inventory items on the current page"
                          )}
                        </caption>
                        <thead className="bg-[#F5F6F8]">
                          <tr className="border-b border-[#DCE1E7]">
                            <th
                              scope="col"
                              aria-sort={
                                sortField === "productType"
                                  ? sortDirection === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                              className="hidden sm:table-cell text-start px-4 py-4"
                            >
                              <SortableHeader
                                label={text("النوع", "Type")}
                                field="productType"
                                currentSortField={sortField}
                                currentSortDirection={sortDirection}
                                onSort={handleSort}
                              />
                            </th>
                            <th
                              scope="col"
                              aria-sort={
                                sortField === "name"
                                  ? sortDirection === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                              className="text-start px-4 py-4"
                            >
                              <SortableHeader
                                label={text("المنتج", "Product")}
                                field="name"
                                currentSortField={sortField}
                                currentSortDirection={sortDirection}
                                onSort={handleSort}
                              />
                            </th>
                            <th
                              scope="col"
                              aria-sort={
                                sortField === "color"
                                  ? sortDirection === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                              className="hidden md:table-cell text-start px-4 py-4"
                            >
                              <SortableHeader
                                label={text("اللون", "Colour")}
                                field="color"
                                currentSortField={sortField}
                                currentSortDirection={sortDirection}
                                onSort={handleSort}
                              />
                            </th>
                            <th
                              scope="col"
                              className="text-start px-4 py-4 text-[0.75rem] font-extrabold text-[#5D6A7A]"
                            >
                              {text("IMEI / المسجل", "IMEI / registered")}
                            </th>
                            <th
                              scope="col"
                              className="text-start px-4 py-4 text-[0.75rem] font-extrabold text-[#5D6A7A]"
                            >
                              {text(
                                "محجوز للصيانة",
                                "Reserved for maintenance"
                              )}
                            </th>
                            <th
                              scope="col"
                              aria-sort={
                                sortField === "supplierName"
                                  ? sortDirection === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                              className="hidden xl:table-cell text-start px-4 py-4"
                            >
                              <SortableHeader
                                label={text("المورد", "Supplier")}
                                field="supplierName"
                                currentSortField={sortField}
                                currentSortDirection={sortDirection}
                                onSort={handleSort}
                              />
                            </th>
                            <th
                              scope="col"
                              aria-sort={
                                sortField === "status"
                                  ? sortDirection === "asc"
                                    ? "ascending"
                                    : "descending"
                                  : "none"
                              }
                              className="hidden sm:table-cell text-center px-4 py-4"
                            >
                              <SortableHeader
                                label={text("الحالة", "Status")}
                                field="status"
                                currentSortField={sortField}
                                currentSortDirection={sortDirection}
                                onSort={handleSort}
                                className="justify-center"
                              />
                            </th>
                            <th
                              scope="col"
                              className="text-center px-4 py-4 text-[0.75rem] font-extrabold text-[#5D6A7A] uppercase tracking-wider"
                            >
                              {text("الإجراءات", "Actions")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {sortedInventory.map((item, index) => {
                            const isPhone = item.productType === "phone";
                            return (
                              <tr
                                key={item.id}
                                className={`group border-b border-[#DCE1E7] last:border-0 hover:bg-[#F5F6F8] transition-colors${selectedItemId === item.id ? " is-selected" : ""}`}
                              >
                                <td className="hidden sm:table-cell px-4 py-3">
                                  {getProductTypeBadge(item.productType)}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-3">
                                    {item.imageUrl ? (
                                      <img
                                        src={item.imageUrl}
                                        alt={item.name}
                                        className="h-9 w-9 border border-[#DCE1E7] object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-9 w-9 items-center justify-center border border-[#DCE1E7] bg-[#F5F6F8]">
                                        {(() => {
                                          const Icon =
                                            PRODUCT_TYPE_ICONS[
                                              (item.productType ||
                                                "phone") as ProductType
                                            ];
                                          return (
                                            <Icon
                                              className="h-4 w-4 text-[#5D6A7A]"
                                              aria-hidden="true"
                                            />
                                          );
                                        })()}
                                      </div>
                                    )}
                                    <div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[0.875rem] font-bold text-[#18283E]">
                                          {item.name || item.model || "-"}
                                        </span>
                                        {getManualBadge(item.id)}
                                        {item.status === "in_stock" &&
                                          !item.salePriceDinar && (
                                            <span
                                              className="counter-status milon-v8-status--danger"
                                              title={text(
                                                "لم يتم تحديد سعر البيع",
                                                "Sale price has not been set"
                                              )}
                                            >
                                              <AlertTriangle
                                                className="w-3 h-3"
                                                aria-hidden="true"
                                              />
                                              {text("بدون سعر", "No price")}
                                            </span>
                                          )}
                                      </div>
                                      {isPhone && item.storage && (
                                        <span className="text-[0.75rem] text-[#5D6A7A]">
                                          {item.storage}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="hidden md:table-cell px-4 py-3">
                                  <span className="text-[0.875rem] text-[#18283E]">
                                    {item.color || "-"}
                                  </span>
                                </td>
                                <td className="px-4 py-3">
                                  {isPhone ? (
                                    <bdi
                                      dir="ltr"
                                      className="counter-num font-mono text-[0.8125rem] text-[#5D6A7A]"
                                    >
                                      {item.imei || "-"}
                                    </bdi>
                                  ) : (
                                    <div>
                                      <span className="counter-num text-[0.875rem] font-bold text-[#18283E]">
                                        {item.quantity ?? "—"}
                                      </span>
                                      <span className="pearl-inventory-cell-caption">
                                        {text(
                                          "الكمية المسجلة",
                                          "Registered quantity"
                                        )}
                                      </span>
                                    </div>
                                  )}
                                </td>
                                <td className="counter-num px-4 py-3">
                                  {!isPhone && item.reservedQuantity != null
                                    ? item.reservedQuantity
                                    : "—"}
                                </td>
                                <td className="hidden xl:table-cell px-4 py-3">
                                  <span className="text-[0.875rem] text-[#18283E]">
                                    {getSupplierName(item.supplierId)}
                                  </span>
                                </td>

                                <td className="hidden sm:table-cell px-4 py-3 text-center">
                                  {getStatusBadge(item.status)}
                                </td>
                                <td className="px-4 py-3">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    className="pearl-inventory-detail-button"
                                    aria-pressed={selectedItemId === item.id}
                                    aria-controls="pearl-inventory-detail"
                                    aria-label={`${text("تفاصيل", "Details")} ${item.name || item.model || ""}`}
                                    onClick={() => setSelectedItemId(item.id)}
                                  >
                                    <Eye
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                    {text("تفاصيل", "Details")}
                                  </Button>
                                  {canManageInventory && (
                                    <InventoryMaintenanceRowActions
                                  onActionOpen={opener => { stockPopupOpenerRef.current = opener; deleteOpenerRef.current = opener; }}
                                      canSend={canSendToMaintenance}
                                      item={item}
                                      onCount={() => {
                                        if (!canManageInventory) return;
                                        setStockOperation("count"); setCountError(""); setStockCountNotes("");
                                        setStockCountItem(item);
                                        setPhysicalQuantity(
                                          String(item.quantity || 0)
                                        );
                                      }}
                                      onMaintenance={() =>
                                        openSendToMaintenance(item)
                                      }
                                      onEdit={() => handleEdit(item)}
                                      onDelete={() => {
                                        if (canManageInventory)
                                          setDeleteId(item.id);
                                      }}
                                    />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                <p className="pearl-inventory-record-note">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  {text(
                    "الكمية كما هي مسجلة؛ حالة السجل ليست حساباً لكمية متاحة للبيع.",
                    "Quantity is shown as registered; record status is not a calculation of quantity available for sale."
                  )}
                </p>
              </CounterPanel>

              {/* Pagination */}
              {canShowInventory && pagination && pagination.totalPages > 1 && (
                <div className="counter-toolbar justify-between">
                  <p className="counter-num text-sm text-[#5D6A7A]">
                    {text(
                      uiCopy`عرض ${(page - 1) * pageLimit + 1} - ${Math.min(page * pageLimit, pagination.total)} من ${pagination.total} عنصر`,
                      `Showing ${(page - 1) * pageLimit + 1}–${Math.min(page * pageLimit, pagination.total)} of ${pagination.total} items`
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={page <= 1}
                      className="counter-action-secondary"
                    >
                      {text("السابق", "Previous")}
                    </Button>
                    <span className="counter-num px-3 text-sm font-extrabold text-[#18283E]">
                      {page} / {pagination.totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPage(p => Math.min(pagination.totalPages, p + 1))
                      }
                      disabled={page >= pagination.totalPages}
                      className="counter-action-secondary"
                    >
                      {text("التالي", "Next")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
            {selectedItemId && (
              <aside
                id="pearl-inventory-detail"
                className="pearl-inventory-detail milon-v8-panel"
                aria-labelledby="pearl-inventory-detail-title"
              >
                <div className="pearl-inventory-detail-heading">
                  <div>
                    <h2
                      id="pearl-inventory-detail-title"
                      ref={detailHeadingRef}
                      tabIndex={-1}
                    >
                      {text("تفاصيل العنصر", "Item details")}
                    </h2>
                    <p>{text("قراءة فقط", "Read only")}</p>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={text(
                      "إغلاق تفاصيل العنصر",
                      "Close item details"
                    )}
                    onClick={() => {
                      setSelectedItemId(null);
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </Button>
                </div>
                {hasQueryError ? (
                  <p role="status" className="pearl-inventory-detail-message">
                    {text(
                      "التفاصيل غير متاحة حتى استعادة نتائج المخزون. احتفظنا بالبحث والمرشحات.",
                      "Details are unavailable until inventory results recover. Search and filters are preserved."
                    )}
                  </p>
                ) : isResultsPending ? (
                  <p role="status" className="pearl-inventory-detail-message">
                    {text(
                      "جارٍ تحديث السياق من نتائج المخزون الحالية…",
                      "Updating context from the current inventory results…"
                    )}
                  </p>
                ) : !selectedItem ? (
                  <p className="pearl-inventory-detail-message">
                    {text(
                      "العنصر المختار غير ظاهر في الصفحة الحالية. اختر عنصراً من نتائج البحث لقراءة تفاصيله.",
                      "The selected item is not in the current page. Choose an item from the results to read its details."
                    )}
                  </p>
                ) : (
                  <>
                    <div className="pearl-inventory-detail-identity">
                      {selectedItem.imageUrl && (
                        <img
                          src={selectedItem.imageUrl}
                          alt={selectedItem.name || selectedItem.model || ""}
                        />
                      )}
                      <div>
                        {getProductTypeBadge(selectedItem.productType)}
                        {getManualBadge(selectedItem.id)}
                        <h3>
                          {selectedItem.name || selectedItem.model || "—"}
                        </h3>
                        {getStatusBadge(selectedItem.status)}
                      </div>
                    </div>
                    <dl className="pearl-inventory-detail-fields">
                      {selectedItem.productType !== "phone" && (
                        <>
                          <div>
                            <dt>
                              {text("الكمية المسجلة", "Registered quantity")}
                            </dt>
                            <dd
                              className="counter-num"
                              data-pearl-registered-quantity
                            >
                              {selectedItem.quantity ?? "—"}
                            </dd>
                          </div>
                          {selectedItem.reservedQuantity != null && (
                            <div>
                              <dt>
                                {text(
                                  "محجوز للصيانة",
                                  "Reserved for maintenance"
                                )}
                              </dt>
                              <dd
                                className="counter-num"
                                data-pearl-reserved-quantity
                              >
                                {selectedItem.reservedQuantity}
                              </dd>
                            </div>
                          )}
                        </>
                      )}
                      <div>
                        <dt>{text("المورد", "Supplier")}</dt>
                        <dd>{getSupplierName(selectedItem.supplierId)}</dd>
                      </div>
                      {selectedItem.model && (
                        <div>
                          <dt>{text("الموديل", "Model")}</dt>
                          <dd>{selectedItem.model}</dd>
                        </div>
                      )}
                      {selectedItem.storage && (
                        <div>
                          <dt>{text("السعة", "Storage")}</dt>
                          <dd>
                            <bdi dir="ltr">{selectedItem.storage}</bdi>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>{text("اللون", "Colour")}</dt>
                        <dd>{selectedItem.color || "—"}</dd>
                      </div>
                      {selectedItem.imei && (
                        <div className="pearl-inventory-detail-wide">
                          <dt>IMEI</dt>
                          <dd>
                            <bdi dir="ltr" className="counter-num">
                              {selectedItem.imei}
                            </bdi>
                          </dd>
                        </div>
                      )}
                      {selectedItem.barcode && (
                        <div className="pearl-inventory-detail-wide">
                          <dt>{text("الباركود", "Barcode")}</dt>
                          <dd>
                            <bdi dir="ltr">{selectedItem.barcode}</bdi>
                          </dd>
                        </div>
                      )}
                      <div className="pearl-inventory-detail-wide">
                        <dt>{text("سعر البيع", "Sale price")}</dt>
                        <dd>
                          <bdi dir="ltr" className="counter-num">
                            {selectedItem.salePriceDinar?.toLocaleString(
                              "en-US"
                            ) ?? "—"}{" "}
                            IQD
                          </bdi>
                        </dd>
                      </div>
                      {selectedItem.purchaseDate && (
                        <div className="pearl-inventory-detail-wide">
                          <dt>{text("تاريخ الشراء", "Purchase date")}</dt>
                          <dd>
                            <bdi dir="ltr">{selectedItem.purchaseDate}</bdi>
                          </dd>
                        </div>
                      )}
                      {selectedItem.notes && (
                        <div className="pearl-inventory-detail-wide">
                          <dt>{text("ملاحظات", "Notes")}</dt>
                          <dd>{selectedItem.notes}</dd>
                        </div>
                      )}
                    </dl>
                    <p className="pearl-inventory-record-note">
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      {text(
                        "لا تُشتق كمية «متاح للبيع» من العرض. لا تعديل للكمية من التفاصيل؛ تتغير بالجرد أو شراء موثق.",
                        "Do not derive “available for sale” quantity from this view. Details do not edit quantity; use a stock count or documented purchase."
                      )}
                    </p>
                    {canManageInventory && (
                      <div className="pearl-inventory-detail-actions">
                        <InventoryMaintenanceRowActions
                                  onActionOpen={opener => { stockPopupOpenerRef.current = opener; deleteOpenerRef.current = opener; }}
                          canSend={canSendToMaintenance}
                          item={selectedItem}
                          onCount={() => {
                            if (!canManageInventory) return;
                            setStockOperation("count"); setCountError(""); setStockCountNotes("");
                            setStockCountItem(selectedItem);
                            setPhysicalQuantity(
                              String(selectedItem.quantity || 0)
                            );
                          }}
                          onMaintenance={() =>
                            openSendToMaintenance(selectedItem)
                          }
                          onEdit={() => handleEdit(selectedItem)}
                          onDelete={() => {
                            if (canManageInventory)
                              setDeleteId(selectedItem.id);
                          }}
                        />
                        <p>
                          {text(
                            "الإجراءات حسب صلاحياتك الحالية. الجرد مسار مستقل، وليس تعديل كمية من هذه اللوحة.",
                            "Actions follow your current permissions. Stock count is a separate workflow, not a quantity edit in this panel."
                          )}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </aside>
            )}
          </div>
        </div>
      </CounterPage>
      <ModalPortal>
        <AnimatePresence>
          <StockDialog open={canManageInventory && Boolean(stockCountItem)} onClose={() => setStockCountItem(null)}
            restoreFocusTo={() => stockPopupOpenerRef.current} busy={stockCountMutation.isPending} titleId="stock-count-title" dir={isRtl ? "rtl" : "ltr"}
            className="counter-system pearl-inventory-modal pearl-inventory-dialog flex max-w-md flex-col gap-0 overflow-hidden p-0">
            {stockCountItem && (
              <form
                onClick={event => event.stopPropagation()}
                onSubmit={event => {
                  event.preventDefault();
                  if (!canManageInventory || !canShowInventory || stockCountMutation.isPending) return;
                  const quantity = Number(physicalQuantity);
                  if (!physicalQuantity.trim() || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000 || quantity < (stockCountItem.reservedQuantity ?? 0)
                    || (stockOperation !== "count" && (!stockCountNotes.trim() || quantity >= (stockCountItem.quantity ?? 0)))) {
                    setCountError(inventoryCopy("راجع الكمية الصحيحة والحجز، وأدخل سبب التلف أو الفقد.", "Review the whole-number quantity and reservations; supply a damage/loss reason.", "بڕی ژمارەی تەواو و حجز بپشکنە؛ هۆکاری تێکچوون یان ونبوون بنووسە.")); return;
                  }
                  setCountError("");
                  stockCountMutation.mutate({
                    id: stockCountItem.id,
                    physicalQuantity: quantity,
                    expectedQuantity: stockCountItem.quantity ?? 0,
                    operation: stockOperation,
                    countDate: businessDate(),
                    notes: stockCountNotes || undefined,
                  });
                }}
                className="pearl-inventory-dialog flex w-full max-w-md flex-col overflow-hidden border border-[var(--milon-line)] bg-[var(--milon-surface)] shadow-none"
              >
                <div className="border-b border-[#DCE1E7] bg-[#F5F6F8] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 id="stock-count-title" className="text-lg font-extrabold text-[#18283E]">
                        {stockOperation === "count" ? inventoryCopy("جرد فعلي", "Physical count", "ژماردنی ڕاستەقینە") : stockOperation === "damage" ? inventoryCopy("تسجيل تلف", "Record damage", "تۆمارکردنی تێکچوون") : inventoryCopy("تسجيل فقد", "Record loss", "تۆمارکردنی ونبوون")}
                      </h2>
                      <p className="mt-1 text-sm text-[#5D6A7A]">
                        {stockCountItem.name}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setStockCountItem(null)}
                      disabled={stockCountMutation.isPending}
                      aria-label={text(
                        "إغلاق جرد المخزون",
                        "Close stock count"
                      )}
                      className="text-[#5D6A7A] hover:bg-[#F5F6F8] hover:text-[#18283E]"
                    >
                      <X className="w-5 h-5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <div className="milon-v8-dialog-body min-h-0 space-y-4 overflow-y-auto p-5">
                  <Label htmlFor="stock-operation">{inventoryCopy("الإجراء", "Workflow", "ڕێکاری کار")}</Label>
                  <select id="stock-operation" value={stockOperation} disabled={stockCountMutation.isPending} className="h-11 w-full rounded-md border bg-card px-3" onChange={event => { setStockOperation(event.target.value as "count" | "damage" | "loss"); setCountError(""); }}>
                    <option value="count">{inventoryCopy("جرد فعلي", "Physical count", "ژماردنی ڕاستەقینە")}</option>
                    <option value="damage">{inventoryCopy("تلف — سبب مطلوب", "Damage — reason required", "تێکچوون — هۆکار پێویستە")}</option>
                    <option value="loss">{inventoryCopy("فقد — سبب مطلوب", "Loss — reason required", "ونبوون — هۆکار پێویستە")}</option>
                  </select>
                  <p className="text-sm">{(stockCountItem.quantity ?? 0) <= 1 ? inventoryCopy("صنف بقطعة واحدة: سجّل العدد الفعلي 0 أو 1 عند النقص. الأجهزة ذات IMEI تستخدم سجل الأجهزة.", "Single-unit stock: record 0 or 1 for a shortfall. IMEI devices use the device workflow.", "کاڵای یەک دانە: بۆ کەمبوون ٠ یان ١ تۆمار بکە. ئامێری IMEI ڕێکاری ئامێر بەکاردەهێنێت.") : inventoryCopy("صنف متعدد القطع: سجّل العدد الفعلي المتبقي، وليس عدد القطع التالفة أو المفقودة.", "Multi-unit stock: record the actual remaining quantity, not the damaged/lost quantity.", "کاڵای چەند دانە: بڕی ماوەی ڕاستەقینە تۆمار بکە، نەک بڕی تێکچوو یان ونبوو.")}</p>
                  <p className="text-sm">{inventoryCopy("محجوز:", "Reserved:", "حجزکراو:")} {stockCountItem.reservedQuantity ?? 0}</p>
                  {stockOperation !== "count" && <p className="text-sm">{inventoryCopy("الكمية التالفة أو المفقودة:", "Damaged/lost quantity:", "بڕی تێکچوو یان ونبوو:")} {(stockCountItem.quantity ?? 0) - Number(physicalQuantity || 0)}</p>}
                  {countError && <p role="alert" className="text-sm text-destructive">{countError}</p>}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="border border-[#DCE1E7] bg-[#F5F6F8] p-3">
                      <p className="text-xs text-[#5D6A7A]">
                        {text("المسجل بالنظام", "Registered in system")}
                      </p>
                      <p className="counter-num mt-1 text-xl font-extrabold text-[#18283E]">
                        {stockCountItem.quantity || 0}
                      </p>
                    </div>
                    <div className="border border-[#DCE1E7] bg-[#F5F6F8] p-3">
                      <p className="text-xs text-[#18283E]">
                        {text("الفرق المتوقع", "Expected difference")}
                      </p>
                      <p className="counter-num mt-1 text-xl font-extrabold text-[#18283E]">
                        {Math.max(
                          0,
                          Math.trunc(Number(physicalQuantity) || 0)
                        ) -
                          (stockCountItem.quantity || 0) >=
                        0
                          ? "+"
                          : ""}
                        {Math.max(
                          0,
                          Math.trunc(Number(physicalQuantity) || 0)
                        ) - (stockCountItem.quantity || 0)}
                      </p>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="physical-stock-count">
                      {text(
                        "الكمية المعدودة فعلياً",
                        "Physically counted quantity"
                      )}
                    </Label>
                    <Input
                      id="physical-stock-count"
                      name="physical-stock-count"
                      type="number"
                      min={stockCountItem.reservedQuantity ?? 0}
                      max={stockOperation === "count" ? 100000 : stockCountItem.quantity ?? 0}
                      step="1"
                      required
                      disabled={stockCountMutation.isPending}
                      value={physicalQuantity}
                      onChange={event =>
                        setPhysicalQuantity(event.target.value)
                      }
                      className="mt-2 h-11"
                      autoFocus
                    />
                  </div>
                  <div>
                    <Label htmlFor="stock-count-notes">
                      {stockOperation === "count" ? text("ملاحظة الجرد (اختياري)", "Stock count note (optional)") : inventoryCopy("سبب التلف أو الفقد (مطلوب)", "Damage or loss reason (required)", "هۆکاری تێکچوون یان ونبوون (پێویستە)")}
                    </Label>
                    <Input
                      id="stock-count-notes"
                      name="stock-count-notes"
                      required={stockOperation !== "count"}
                      maxLength={500}
                      disabled={stockCountMutation.isPending}
                      value={stockCountNotes}
                      onChange={event => setStockCountNotes(event.target.value)}
                      placeholder={text(
                        "سبب الفرق أو رقم محضر الجرد",
                        "Reason for difference or stock count reference"
                      )}
                      className="mt-2 h-11"
                    />
                  </div>
                  <p className="text-xs text-[#5D6A7A]">
                    {text(
                      "سيُسجل الفرق في سجل الحركات ولا يعدّل سعر التكلفة أو البيع.",
                      "The difference is recorded in movement history and does not change cost or sale price."
                    )}
                  </p>
                </div>
                <div className="milon-v8-dialog-footer flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--milon-line)] p-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStockCountItem(null)}
                    disabled={stockCountMutation.isPending}
                    className="counter-action-secondary"
                  >
                    {text("إلغاء", "Cancel")}
                  </Button>
                  {isAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        if (!isAdmin || !canShowInventory || stockCountMutation.isPending) return;
                        setStockCountItem(null);
                        setExistingStockOpen({ reason: "inventory_surplus" });
                      }}
                      disabled={stockCountMutation.isPending}
                      data-existing-stock-surplus
                      className="counter-action-secondary"
                    >
                      {text("تسجيل كزيادة جرد", "Record as count surplus")}
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={stockCountMutation.isPending}
                    className="counter-action-primary"
                  >
                    {stockCountMutation.isPending
                      ? text("جاري الاعتماد...", "Approving…")
                      : stockOperation === "count" ? text("اعتماد الجرد", "Approve count") : inventoryCopy("تسجيل حركة النقص", "Record reduction movement", "تۆمارکردنی جووڵەی کەمبوون")}
                  </Button>
                </div>
              </form>
            )}
          </StockDialog>
        </AnimatePresence>
        {/* Add/Edit Form Modal */}
        <Dialog
          open={canManageInventory && showForm}
          onOpenChange={open => {
            if (!open) requestCloseInventoryForm();
          }}
        >
          <DialogPortal>
            <DialogOverlay className="counter-system pearl-inventory-modal pearl-inventory-overlay" />
            {/* Use the primitive with our existing shell to avoid shared content layout overrides. */}
            <DialogPrimitive.Content
              asChild
              ref={inventoryFormContentRef}
              aria-modal="true"
              dir={isRtl ? "rtl" : "ltr"}
              onOpenAutoFocus={() => {
                inventoryFormReturnFocusRef.current =
                  document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null;
              }}
              onCloseAutoFocus={event => {
                event.preventDefault();
                const opener = inventoryFormReturnFocusRef.current;
                (opener?.isConnected
                  ? opener
                  : searchInputRef.current
                )?.focus();
              }}
              onEscapeKeyDown={event => {
                if (isCreating || event.isComposing) event.preventDefault();
              }}
              onPointerDownOutside={event => {
                if (isCreating) event.preventDefault();
              }}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                transition={{ ease: [0.25, 0.1, 0.25, 1] }}
                className="counter-system pearl-inventory-modal pearl-inventory-dialog fixed top-[50%] left-[50%] z-[150] max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl translate-x-[-50%] translate-y-[-50%] overflow-y-auto rounded-[16px] border border-[#DCE1E7] bg-white shadow-none"
              >
                <div className="sticky top-0 z-10 border-b border-[#DCE1E7] bg-[#F5F6F8] p-6">
                  <div className="flex items-center justify-between">
                    <DialogTitle asChild>
                      <h2 className="text-[1.1875rem] font-extrabold text-[#18283E]">
                        {editingItem
                          ? text("تعديل عنصر", "Edit item")
                          : text("إضافة للمخزون", "Add to inventory")}
                      </h2>
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      {text(
                        "أدخل بيانات عنصر المخزون ثم احفظها، أو ألغِ للعودة إلى المخزون.",
                        "Enter the inventory item details and save, or cancel to return to inventory."
                      )}
                    </DialogDescription>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={requestCloseInventoryForm}
                      disabled={isCreating}
                      aria-label={text(
                        "إغلاق نموذج المخزون",
                        "Close inventory form"
                      )}
                      className="min-h-11 min-w-11 text-[#5D6A7A] hover:bg-[#F5F6F8] hover:text-[#18283E]"
                    >
                      <X
                        className="w-5 h-5"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </Button>
                  </div>
                  {editingItem?.status === "sold" && (
                    <div className="mt-3 border border-[#DCE1E7] bg-[#F5F6F8] p-3">
                      <p className="text-[0.8125rem] font-bold text-[#18283E]">
                        {text(
                          "هذا العنصر مباع - التعديلات ستنعكس على الفاتورة المرتبطة تلقائياً",
                          "This item is sold. Changes automatically update its linked invoice."
                        )}
                      </p>
                    </div>
                  )}
                </div>

                <form
                  onSubmit={handleSubmit}
                  onChange={() => invFormUnsaved.markDirty()}
                  className="p-6 space-y-4"
                >
                  {/* Product Type Selection */}
                  <div>
                    <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                      {text("نوع المنتج *", "Product type *")}
                    </Label>
                    <div className="grid grid-cols-4 gap-2">
                      {(
                        [
                          "phone",
                          "accessory",
                          "spare_part",
                          "other",
                        ] as ProductType[]
                      ).map(type => {
                        const Icon = PRODUCT_TYPE_ICONS[type];
                        return (
                          <label
                            key={type}
                            className={`flex cursor-pointer flex-col items-center gap-1.5 border p-3 text-center transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${
                              formData.productType === type
                                ? "border-[#18283E] bg-[#F5F6F8]"
                                : "border-[#DCE1E7] bg-white hover:bg-[#F5F6F8]"
                            }`}
                          >
                            <input
                              type="radio"
                              name="productType"
                              value={type}
                              checked={formData.productType === type}
                              onChange={() =>
                                setFormData({
                                  ...formData,
                                  productType: type,
                                  quantity:
                                    type === "phone" ? 1 : formData.quantity,
                                })
                              }
                              className="sr-only peer"
                            />
                            <Icon
                              className={`w-5 h-5 ${formData.productType === type ? "text-[#18283E]" : "text-[#5D6A7A]"}`}
                              aria-hidden="true"
                            />
                            <span
                              className={`text-xs font-bold ${formData.productType === type ? "text-[#18283E]" : "text-[#5D6A7A]"}`}
                            >
                              {text(
                                PRODUCT_TYPE_LABELS[type],
                                (
                                  {
                                    phone: "Phone",
                                    accessory: "Accessory",
                                    spare_part: "Spare part",
                                    other: "Other",
                                  } as Record<ProductType, string>
                                )[type]
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Supplier */}
                    <div>
                      <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                        {text("المورد *", "Supplier *")}
                      </Label>
                      <SupplierCombobox
                        suppliers={suppliers}
                        value={formData.supplierId || ""}
                        onValueChange={handleSupplierChange}
                        placeholder={text("اختر المورد", "Choose a supplier")}
                      />
                    </div>

                    <div>
                      <Label
                        htmlFor="inventory-purchase-date"
                        className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                      >
                        {text("تاريخ الشراء", "Purchase date")}
                      </Label>
                      <Input
                        id="inventory-purchase-date"
                        type="date"
                        value={formData.purchaseDate}
                        readOnly
                        aria-describedby="inventory-purchase-date-hint"
                        className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                      />
                      <p
                        id="inventory-purchase-date-hint"
                        className="milon-v8-muted mt-2 text-sm"
                      >
                        {text(
                          "للقراءة فقط: هذا النموذج لا يرسل تاريخ الشراء ضمن الحفظ؛ يُعرض تاريخ السجل أو اليوم عند الإضافة.",
                          "Read only: this form does not send a purchase date when saving; it shows the record date or today for a new item."
                        )}
                      </p>
                    </div>

                    {/* ===== PHONE-SPECIFIC FIELDS ===== */}
                    {formData.productType === "phone" && (
                      <>
                        {/* Quantity for phones (bulk add) */}
                        {!editingItem && (
                          <div>
                            <Label
                              htmlFor="inventory-phone-quantity"
                              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                            >
                              <Hash className="w-3.5 h-3.5 inline me-1" />
                              {text("الكمية", "Quantity")}
                            </Label>
                            <Input
                              id="inventory-phone-quantity"
                              type="number"
                              min="1"
                              max="100"
                              value={formData.quantity}
                              onChange={e =>
                                handleQuantityChange(Number(e.target.value))
                              }
                              className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            />
                          </div>
                        )}

                        {/* Model Selection */}
                        <div className="md:col-span-2">
                          <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                            {text("الموديل *", "Model *")}
                          </Label>
                          <ModelCombobox
                            models={IPHONE_MODELS}
                            value={formData.model || ""}
                            onValueChange={value =>
                              setFormData({ ...formData, model: value })
                            }
                            placeholder={text(
                              "ابحث واختر الموديل...",
                              "Search and choose a model…"
                            )}
                          />
                        </div>

                        {/* Color for phones */}
                        <div>
                          <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                            {text("اللون", "Colour")}
                          </Label>
                          <ColorCombobox
                            colors={IPHONE_COLORS}
                            value={formData.color || ""}
                            onValueChange={value =>
                              setFormData({ ...formData, color: value })
                            }
                            placeholder={text(
                              "ابحث واختر اللون...",
                              "Search and choose a colour…"
                            )}
                          />
                        </div>

                        {/* Storage */}
                        <div>
                          <Label
                            htmlFor="inventory-storage"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {text("السعة", "Storage")}
                          </Label>
                          <Input
                            id="inventory-storage"
                            value={formData.storage}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                storage: e.target.value,
                              })
                            }
                            className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            placeholder="256GB"
                          />
                        </div>
                        {/* Sale Price for phones */}
                        {editingItem && (
                          <div>
                            <Label
                              htmlFor="inventory-phone-sale-price"
                              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                            >
                              {text("سعر البيع (IQD)", "Sale price (IQD)")}
                            </Label>
                            <Input
                              id="inventory-phone-sale-price"
                              type="number"
                              min="0"
                              value={formData.salePriceDinar || ""}
                              onChange={e =>
                                setFormData({
                                  ...formData,
                                  salePriceDinar: Number(e.target.value),
                                })
                              }
                              className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                              placeholder={text(
                                "سعر البيع بالدينار",
                                "Sale price in dinars"
                              )}
                            />
                          </div>
                        )}

                        {/* IMEI fields */}
                        {editingItem ? (
                          <div className="md:col-span-2">
                            <Label
                              htmlFor="inventory-edit-imei"
                              className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                            >
                              IMEI *
                            </Label>
                            <Input
                              id="inventory-edit-imei"
                              value={formData.imei}
                              onChange={e =>
                                setFormData({
                                  ...formData,
                                  imei: e.target.value,
                                })
                              }
                              placeholder={text("أدخل رقم IMEI", "Enter IMEI")}
                              dir="ltr"
                              className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E] font-mono"
                              required
                            />
                          </div>
                        ) : (
                          <div className="md:col-span-2">
                            <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                              {text(
                                uiCopy`الأجهزة (${imeiList.length} عنصر)`,
                                `Devices (${imeiList.length} items)`
                              )}
                            </Label>

                            {/* Barcode Scanner */}
                            <div className="mb-3 border border-[#DCE1E7] bg-[#F5F6F8] p-3">
                              <div className="flex items-center gap-2 mb-2">
                                <span className="text-[0.75rem] font-bold text-[#18283E]">
                                  {text("مسح سريع", "Quick scan")}
                                </span>
                                <span className="ms-auto flex items-center gap-1 text-[0.75rem] text-[#5D6A7A]">
                                  <span className="h-1.5 w-1.5 bg-[#25634A]" />
                                  {text(
                                    "وجّه المسدس للباركود",
                                    "Point the scanner at the barcode"
                                  )}
                                </span>
                              </div>
                              <BarcodeScanInput
                                placeholder={text(
                                  "امسح الباركود لإضافة IMEI تلقائياً...",
                                  "Scan a barcode to add IMEI automatically…"
                                )}
                                onScan={barcode => {
                                  const emptyIndex = imeiList.findIndex(
                                    v => !v.trim()
                                  );
                                  if (emptyIndex >= 0) {
                                    handleImeiChange(emptyIndex, barcode);
                                    playSuccessSound();
                                    toast.success(
                                      uiCopy`تم إضافة IMEI #${emptyIndex + 1}: ${barcode}`
                                    );
                                  } else {
                                    const newList = [...imeiList, barcode];
                                    setImeiList(newList);
                                    setColorList([...colorList, ""]);
                                    setFormData({
                                      ...formData,
                                      quantity: newList.length,
                                    });
                                    playSuccessSound();
                                    toast.success(
                                      uiCopy`تم إضافة IMEI #${newList.length}: ${barcode}`
                                    );
                                  }
                                }}
                              />
                            </div>

                            <div className="space-y-3 max-h-[300px] overflow-y-auto pe-2">
                              {imeiList.map((imei, index) => (
                                <div
                                  key={index}
                                  className="border border-[#DCE1E7] bg-[#F5F6F8] p-3"
                                >
                                  <div className="flex items-center gap-2 mb-2">
                                    <span className="counter-status bg-[#F5F6F8] text-[#18283E]">
                                      #{index + 1}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <Input
                                      aria-label={text(
                                        uiCopy`IMEI للجهاز ${index + 1}`,
                                        `IMEI for device ${index + 1}`
                                      )}
                                      value={imei}
                                      onChange={e =>
                                        handleImeiChange(index, e.target.value)
                                      }
                                      placeholder="IMEI"
                                      dir="ltr"
                                      className="h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-base text-[var(--milon-ink)] font-mono"
                                    />
                                    <Input
                                      aria-label={text(
                                        uiCopy`لون الجهاز ${index + 1}`,
                                        `Colour for device ${index + 1}`
                                      )}
                                      value={colorList[index] || ""}
                                      onChange={e =>
                                        handleColorChange(index, e.target.value)
                                      }
                                      placeholder={text("اللون", "Colour")}
                                      className="h-12 border-[var(--milon-line)] bg-[var(--milon-surface)] text-base text-[var(--milon-ink)]"
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {/* ===== NON-PHONE FIELDS ===== */}
                    {formData.productType !== "phone" && (
                      <>
                        {/* Product Name */}
                        <div className="md:col-span-2">
                          <Label
                            htmlFor="inventory-product-name"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {text("اسم المنتج *", "Product name *")}
                          </Label>
                          <Input
                            id="inventory-product-name"
                            value={formData.name}
                            onChange={e =>
                              setFormData({ ...formData, name: e.target.value })
                            }
                            className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            placeholder={
                              formData.productType === "accessory"
                                ? text(
                                    "مثال: كفر iPhone 15",
                                    "Example: iPhone 15 case"
                                  )
                                : formData.productType === "spare_part"
                                  ? text(
                                      "مثال: شاشة iPhone 14 Pro",
                                      "Example: iPhone 14 Pro screen"
                                    )
                                  : text("اسم المنتج", "Product name")
                            }
                            required
                          />
                        </div>

                        {/* Quantity */}
                        <div>
                          <Label
                            htmlFor="inventory-item-quantity"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {editingItem
                              ? text("الكمية الحالية", "Registered quantity")
                              : text("الكمية *", "Quantity *")}
                          </Label>
                          <Input
                            id="inventory-item-quantity"
                            type="number"
                            min="1"
                            value={formData.quantity}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                quantity: Number(e.target.value),
                              })
                            }
                            readOnly={!!editingItem}
                            aria-describedby={
                              editingItem
                                ? "inventory-item-quantity-hint"
                                : undefined
                            }
                            className={`h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]${editingItem ? " cursor-not-allowed opacity-70" : ""}`}
                            placeholder="1"
                          />
                          {editingItem && (
                            <p
                              id="inventory-item-quantity-hint"
                              className="mt-1.5 text-[0.8125rem] text-muted-foreground"
                            >
                              {text(
                                "تتغير الكمية بالجرد أو بشراء موثّق، وليس من التعديل.",
                                "Quantity changes through stock count or documented purchase, not this edit."
                              )}
                            </p>
                          )}
                        </div>

                        {/* Min Quantity (low stock alert) */}
                        <div>
                          <Label
                            htmlFor="inventory-min-quantity"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {text(
                              "حد التنبيه (مخزون منخفض)",
                              "Alert threshold (low stock)"
                            )}
                          </Label>
                          <Input
                            id="inventory-min-quantity"
                            type="number"
                            min="0"
                            value={formData.minQuantity || 0}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                minQuantity: Number(e.target.value),
                              })
                            }
                            className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            placeholder="5"
                          />
                        </div>
                        {/* Sale Price */}
                        <div>
                          <Label
                            htmlFor="inventory-product-sale-price"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {text("سعر البيع (IQD)", "Sale price (IQD)")}
                          </Label>
                          <Input
                            id="inventory-product-sale-price"
                            type="number"
                            min="0"
                            value={formData.salePriceDinar || ""}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                salePriceDinar: Number(e.target.value),
                              })
                            }
                            className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            placeholder={text(
                              "سعر البيع بالدينار",
                              "Sale price in dinars"
                            )}
                          />
                        </div>

                        {/* Color (optional for non-phone) */}
                        <div>
                          <Label
                            htmlFor="inventory-product-colour"
                            className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]"
                          >
                            {text("اللون (اختياري)", "Colour (optional)")}
                          </Label>
                          <Input
                            id="inventory-product-colour"
                            value={formData.color}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                color: e.target.value,
                              })
                            }
                            className="h-12 border-[#DCE1E7] bg-white text-[0.9375rem] text-[#18283E]"
                            placeholder={text(
                              "اللون إن وجد",
                              "Colour if present"
                            )}
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Product Image */}
                  <div className="pt-2">
                    <Label className="mb-2 block text-[0.8125rem] font-bold text-[#5D6A7A]">
                      {text("صورة المنتج", "Product image")}
                    </Label>
                    <ImageUpload
                      value={formData.imageUrl || null}
                      onChange={(url: string | null) =>
                        setFormData({ ...formData, imageUrl: url || "" })
                      }
                    />
                  </div>

                  <div className="milon-v8-dialog-footer flex flex-wrap gap-3 pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={requestCloseInventoryForm}
                      disabled={isCreating}
                      className="counter-action-secondary h-12 flex-1 text-[0.9375rem]"
                    >
                      {text("إلغاء", "Cancel")}
                    </Button>
                    <Button
                      type="submit"
                      disabled={isCreating}
                      className="counter-action-primary h-12 flex-1 text-[0.9375rem]"
                    >
                      <Save className="w-4 h-4 me-2" strokeWidth={2} />
                      {isCreating
                        ? text("جاري الحفظ...", "Saving…")
                        : editingItem
                          ? text("حفظ التغييرات", "Save changes")
                          : formData.productType === "phone"
                            ? text(
                                uiCopy`إضافة ${imeiList.filter(i => i.trim()).length || 1} جهاز`,
                                `Add ${imeiList.filter(i => i.trim()).length || 1} devices`
                              )
                            : text(
                                uiCopy`إضافة ${formData.quantity} عنصر`,
                                `Add ${formData.quantity} items`
                              )}
                    </Button>
                  </div>
                </form>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPortal>
        </Dialog>

        {/* Delete Confirmation */}
        {/* The server rechecks eligibility before the transactional delete. */}
        {canManageInventory && deleteId && <InventoryDeleteDialog key={deleteId} id={deleteId} onClose={() => setDeleteId(null)} onDelete={handleDelete}
          restoreFocusTo={() => deleteOpenerRef.current?.isConnected ? deleteOpenerRef.current : searchInputRef.current}
          canViewPurchases={permissions.purchasesView === true} />}

        {/* Import Modal */}
        <AnimatePresence>
          <StockDialog open={canManageInventory && showImportModal} onClose={() => setShowImportModal(false)}
            busy={isImporting} titleId="stock-import-title" dir={isRtl ? "rtl" : "ltr"}
            className="counter-system pearl-inventory-modal pearl-inventory-dialog flex max-w-3xl flex-col gap-0 overflow-hidden p-0">
              <div
                onClick={e => e.stopPropagation()}
                className="pearl-inventory-dialog flex w-full max-w-3xl flex-col overflow-hidden border border-[var(--milon-line)] bg-[var(--milon-surface)] shadow-none"
              >
                <div className="border-b border-[#DCE1E7] bg-[#F5F6F8] p-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center border border-[#DCE1E7] bg-white">
                        <FileSpreadsheet
                          className="h-5 w-5 text-[#18283E]"
                          aria-hidden="true"
                        />
                      </div>
                      <div>
                        <h2 id="stock-import-title" className="text-[1.1875rem] font-extrabold text-[#18283E]">
                          {text("استيراد من Excel", "Import from Excel")}
                        </h2>
                        <p className="text-[0.8125rem] text-[#5D6A7A]">
                          {text(
                            uiCopy`${importData.filter(i => i.isValid).length} عنصر صالح، ${importData.filter(i => !i.isValid).length} غير صالح`,
                            `${importData.filter(i => i.isValid).length} valid items, ${importData.filter(i => !i.isValid).length} invalid`
                          )}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => !isImporting && setShowImportModal(false)}
                      disabled={isImporting}
                      aria-label={text(
                        "إغلاق استيراد المخزون",
                        "Close inventory import"
                      )}
                      className="min-h-11 min-w-11 text-[#5D6A7A] hover:bg-[#F5F6F8] hover:text-[#18283E]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div className="milon-v8-dialog-body min-h-0 overflow-y-auto p-6">
                  {importError && (
                    <p
                      role="alert"
                      className="mb-4 border border-[#9C3542] bg-[#F5F6F8] px-3 py-2 text-sm font-bold text-[#9C3542]"
                    >
                      {importError}
                    </p>
                  )}
                  <div
                    className="counter-table-wrap milon-v8-scroll border-0"
                    role="region"
                    tabIndex={0}
                    aria-label={text(
                      "معاينة ملف المخزون المستورد، قابلة للتمرير أفقياً",
                      "Imported inventory preview, horizontally scrollable"
                    )}
                  >
                    <table className="w-full text-sm">
                      <caption className="sr-only">
                        {text(
                          "معاينة صفوف ملف Excel قبل الاستيراد",
                          "Excel rows preview before import"
                        )}
                      </caption>
                      <thead className="bg-[#F5F6F8]">
                        <tr className="border-b border-[#DCE1E7]">
                          <th
                            scope="col"
                            className="px-2 py-3 text-start font-extrabold text-[#5D6A7A]"
                          >
                            {text("صف", "Row")}
                          </th>
                          <th
                            scope="col"
                            className="px-2 py-3 text-start font-extrabold text-[#5D6A7A]"
                          >
                            {text("الموديل", "Model")}
                          </th>
                          <th
                            scope="col"
                            className="px-2 py-3 text-start font-extrabold text-[#5D6A7A]"
                          >
                            {text("اللون", "Colour")}
                          </th>
                          <th
                            scope="col"
                            className="px-2 py-3 text-start font-extrabold text-[#5D6A7A]"
                          >
                            IMEI
                          </th>

                          <th
                            scope="col"
                            className="px-2 py-3 text-start font-extrabold text-[#5D6A7A]"
                          >
                            {text("الحالة", "Status")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {importData.map((item, index) => (
                          <tr
                            key={index}
                            className={`border-b border-[#DCE1E7] last:border-0 ${!item.isValid ? "bg-[#F5F6F8]" : ""}`}
                          >
                            <td className="counter-num px-2 py-3 text-[#18283E]">
                              {item.rowNumber}
                            </td>
                            <td className="px-2 py-3 text-[#18283E]">
                              {item.model || "-"}
                            </td>
                            <td className="px-2 py-3 text-[#18283E]">
                              {item.color || "-"}
                            </td>
                            <td className="counter-num px-2 py-3 font-mono text-xs text-[#18283E]">
                              <bdi dir="ltr">{item.imei || "-"}</bdi>
                            </td>

                            <td className="px-2 py-3">
                              {item.isValid ? (
                                <span className="counter-status milon-v8-status--success">
                                  <CheckCircle
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />
                                  {text("صالح", "Valid")}
                                </span>
                              ) : (
                                <span className="counter-status milon-v8-status--danger">
                                  {item.error === "Model required"
                                    ? text("الموديل مطلوب", "Model required")
                                    : item.error === "Color required"
                                      ? text("اللون مطلوب", "Color required")
                                      : item.error === "IMEI required"
                                        ? text("IMEI مطلوب", "IMEI required")
                                        : item.error}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="milon-v8-dialog-footer flex shrink-0 flex-wrap gap-3 border-t border-[var(--milon-line)] p-6">
                  <Button
                    variant="outline"
                    onClick={() => setShowImportModal(false)}
                    disabled={isImporting}
                    className="counter-action-secondary h-11 flex-1 text-[0.9375rem]"
                  >
                    {text("إلغاء", "Cancel")}
                  </Button>
                  <Button
                    onClick={handleConfirmImport}
                    disabled={
                      isImporting ||
                      importData.filter(i => i.isValid).length === 0
                    }
                    className="counter-action-primary h-11 flex-1 text-[0.9375rem]"
                  >
                    {isImporting ? (
                      <span className="flex items-center gap-2">
                        <Spinner className="w-4 h-4" aria-hidden="true" />
                        {text("جاري الاستيراد...", "Importing…")}
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <Upload className="w-4 h-4" aria-hidden="true" />
                        {text(
                          uiCopy`استيراد ${importData.filter(i => i.isValid).length} عنصر`,
                          `Import ${importData.filter(i => i.isValid).length} items`
                        )}
                      </span>
                    )}
                  </Button>
                </div>
              </div>
          </StockDialog>
        </AnimatePresence>

        {/* Send to Maintenance Modal */}
        {sendToMaintenanceId && maintenancePurchaseId && (
          <InventoryMaintenanceDialog
            purchaseId={maintenancePurchaseId}
            canSend={canSendToMaintenance}
            onClose={() => {
              setSendToMaintenanceId(null);
              setMaintenancePurchaseId(null);
            }}
          />
        )}
      </ModalPortal>
      {isAdmin && existingStockOpen !== null && (
        <ExistingStockDialog
          open={true}
          onClose={() => setExistingStockOpen(null)}
          initialReason={existingStockOpen?.reason}
          initialImei={existingStockOpen?.imei}
          onDone={() => {
            utils.inventory.list.invalidate();
            utils.inventory.summary.invalidate();
            utils.existingStock.manualFlags.invalidate();
          }}
        />
      )}

      <UnsavedChangesDialog
        open={invFormUnsaved.showDialog}
        onConfirm={invFormUnsaved.handleConfirmClose}
        onCancel={invFormUnsaved.handleCancelClose}
      />
    </div>
  );
}
