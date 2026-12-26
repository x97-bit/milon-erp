import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { useV5containerPurchaseSubmission } from "@/hooks/v5containerPurchaseSubmission";
import { filterPurchases, purchaseStats, getPriceDisplay, isStockRoutingPurchase, getInventoryAvailability, type InventoryAvailabilityState } from "@/hooks/v5containerPurchaseModel";
import { useFrontSubmissionLock } from "@/hooks/useFrontSubmissionLock";
import { useFrontPurchaseReceipt } from "@/hooks/useFrontPurchaseReceipt";
import { subscribeToSessionChanges } from "@/lib/sessionEvents";
import { usePurchaseDocumentOperations } from "@/components/purchases/PurchaseDocumentOperations";
import DevelopmentPanels from "@/components/v2/DevelopmentPanels";
import { SupplierPaymentReversal } from "@/components/purchases/SupplierPaymentReversal";
import { CombinedPurchaseInvoice } from "@/components/purchases/CombinedPurchaseInvoice";
import { SupplierAdvanceSummary, SupplierAdvanceSummaryProvider } from "@/components/purchases/SupplierAdvanceSummary";
import { supplierPaymentTotals } from "@/lib/supplierPaymentHistory";
import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
/**
 * Supplier Purchases - Add items from suppliers (supports USD and IQD)
 * Supports all product types: phone, accessory, spare_part, other
 * Workflow: Supplier → Maintenance/Inventory → Sales
 */

import { useState, useMemo, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import "@/styles/workspace-v7.css";
import { StockDialog } from "@/components/inventory/StockDialog";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import {
  playPageFlipOpenSound,
  playPageFlipCloseSound,
} from "@/lib/scanSounds";
import { ModalPortal } from "@/components/ModalPortal";
import { PurchasePagination } from "@/components/purchases/PurchasePagination";
import { SortableHeader, useTableSort } from "@/components/UX14SortableHeader";
import { selectSupplierForPurchase } from "@/lib/supplierPurchaseSelection";
import { PageSkeleton } from "@/components/TableSkeleton";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { PurchaseRowActions } from "@/components/purchases/PurchaseRowActions";
import {
  CustomerPurchaseDialog,
  CustomerPurchaseVoidDialog,
  PurchaseSourceToggle,
} from "@/components/purchases/CustomerPurchaseDialog";
import { ImageUpload } from "@/components/ImageUpload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IPHONE_MODELS, IPHONE_COLORS } from "@shared/iphone-models";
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
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { SupplierCombobox } from "@/components/SupplierCombobox";
import { SupplierStatementReview } from "@/components/purchases/SupplierStatementReview";
import { GlobalPartySelector } from '@/components/statements/GlobalPartySelector';
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { Link, useSearch } from "wouter";
import {
  Plus,
  Package,
  DollarSign,
  Truck,
  Search,
  Trash2,
  Wrench,
  X,
  Building2,
  Edit,
  UserPlus,
  CreditCard,
  History,
  Banknote,
  Smartphone,
  Headphones,
  Cog,
  Box,
  FileText,
  BarChart3,
} from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { businessDate } from "@shared/businessDate";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-05-purchases.css";
import { PURCHASE_PAYMENT_STATUS_LABELS } from "@shared/purchasePayment";
import { PurchasePaymentSection, buildPaymentPayload, validatePurchasePayment, emptyPurchasePayment, type PurchasePaymentValue } from "@/components/purchases/PurchasePaymentSection";
import { FinancialFormLayout } from "@/components/financial-forms/FinancialFormLayout";

type ProductType = "phone" | "accessory" | "spare_part" | "other";

const PRODUCT_TYPE_ICONS: Record<ProductType, any> = {
  phone: Smartphone,
  accessory: Headphones,
  spare_part: Cog,
  other: Box,
};

function CurrentPurchaseReceiptPrinter(props: { purchaseId: string; onDone: () => void }) {
  useFrontPurchaseReceipt(props);
  return null;
}

export default function SupplierPurchases() {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const routeSearch = useSearch();
  const linkedPurchaseId = new URLSearchParams(routeSearch).get("purchaseId")?.trim() || "";
  const linkedSupplierId = new URLSearchParams(routeSearch).get("supplierId")?.trim() || "";
  const returnSearch = new URLSearchParams(routeSearch).get("returnSearch") || "";
  const previousLinkedPurchaseId = useRef(linkedPurchaseId);
  // Purchase reports and exports live in «التقارير»; this page only links there.
  const { permissions: reportPermissions } = usePermissions();
  const documents = usePurchaseDocumentOperations();
  const canManagePurchases = reportPermissions.purchasesManage === true;
  const canManageSuppliers = reportPermissions.suppliersManage === true;
  const stockGrantRef = useRef({ purchases: canManagePurchases, suppliers: canManageSuppliers });
  stockGrantRef.current = { purchases: canManagePurchases, suppliers: canManageSuppliers };
  const canReadPayments = reportPermissions.purchasesView === true;
  const stockPopupOpenerRef = useRef<HTMLElement | null>(null);
  const deleteOpenerRef = useRef<HTMLElement | null>(null);
  const canOpenPurchasesReport = reportPermissions?.reportsView === true && reportPermissions?.purchasesView === true;
  // «شراء من زبون»: its dialog and queries mount only while open.
  const canUseCustomerPayable = reportPermissions?.debtsManage === true;
  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [customerVoidTarget, setCustomerVoidTarget] = useState<{ id: string; name: string } | null>(null);
  const [customerReceiptId, setCustomerReceiptId] = useState<string | null>(null);
  const receiptInFlight = useRef(false);
  const finishCustomerReceipt = () => { receiptInFlight.current = false; setCustomerReceiptId(null); };
  useEffect(() => subscribeToSessionChanges(finishCustomerReceipt), []);
  useEffect(() => { if (!canReadPayments) finishCustomerReceipt(); }, [canReadPayments]);
  const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
    phone: text("هاتف", "Phone"),
    accessory: text("إكسسوار", "Accessory"),
    spare_part: text("قطعة غيار", "Spare part"),
    other: text("أخرى", "Other"),
  };
  const [supplierDirectorySearch, setSupplierDirectorySearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [statementReviewId, setStatementReviewId] = useState<string | null>(null);
  useEffect(() => { if (!canReadPayments) setStatementReviewId(null); }, [canReadPayments]);
  const [searchQuery, setSearchQuery] = useState(() => linkedPurchaseId);
  const [statusFilter, setStatusFilter] = useState("all");
  const supplierSelectionVersion = useRef(0);
  const supplierCreationSelection = useRef<{ selectionVersion: number; selectForPurchase: boolean } | null>(null);
  const purchaseCurrencyExplicitlyChosen = useRef(false);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [purchasePage, setPurchasePage] = useState(1);
  const [purchasePageLimit] = useState(50);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteInFlight = useRef(false);
  useEffect(() => {
    // Apply navigation to another reference, but never reapply a cleared search.
    if (previousLinkedPurchaseId.current === linkedPurchaseId) return;
    previousLinkedPurchaseId.current = linkedPurchaseId;
    setSearchQuery(linkedPurchaseId);
    setPurchasePage(1);
    setStatusFilter("all");
    setTypeFilter("all");
  }, [linkedPurchaseId]);
  const [sendToMaintenanceId, setSendToMaintenanceId] = useState<string | null>(
    null
  );
  const [maintenanceForm, setMaintenanceForm] = useState({
    maintenanceDate: businessDate(),
    description: "",
    technicianEmployeeId: "",
    priority: "normal" as "low" | "normal" | "high" | "urgent",
  });

  // Unsaved changes protection for add product form
  const addFormUnsaved = useUnsavedChanges();

  // Supplier management
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<any>(null);

  const supplierSave = useFrontSubmissionLock();
  const maintenanceSave = useFrontSubmissionLock();

  // Payment management
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentSupplierId, setPaymentSupplierId] = useState<string | null>(
    null
  );
  const [showPaymentHistory, setShowPaymentHistory] = useState<string | null>(
    null
  );
  const bankEnabled = useV5BankEnabled();
  const [supplierPaymentBank,setSupplierPaymentBank] = useState<BankDocumentSelection>();
  const [paymentFormData, setPaymentFormData] = useState({
    amountOriginal: 0,
    paymentCurrency: "USD" as "USD" | "IQD",
    paymentDate: businessDate(),
    paymentMethod: "cash" as "cash" | "bank_transfer",
    reference: "",
    notes: "",
  });

  const [supplierFormData, setSupplierFormData] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
    preferredCurrency: "USD" as "USD" | "IQD",
  });

  const supplierInitial = editingSupplier ? {
    name: editingSupplier.name, phone: editingSupplier.phone || "", email: editingSupplier.email || "",
    address: editingSupplier.address || "", notes: editingSupplier.notes || "", preferredCurrency: editingSupplier.preferredCurrency || "USD",
  } : { name: "", phone: "", email: "", address: "", notes: "", preferredCurrency: "USD" };
  const supplierDirty = showSupplierForm && Object.entries(supplierInitial).some(([key, value]) => supplierFormData[key as keyof typeof supplierFormData] !== value);
  const supplierLeaveMessage = text("تجاهل بيانات المورد غير المحفوظة؟", "Discard unsaved supplier details?");
  useWorkspaceLeaveGuard(supplierDirty || addFormUnsaved.isDirty, supplierDirty ? supplierLeaveMessage : text("تجاهل مسودة الشراء؟", "Discard the purchase draft?"));

  const [formData, setFormData] = useState({
    supplierId: "",
    purchaseDate: businessDate(),
    productType: "phone" as ProductType,
    name: "", // generic product name
    model: "", // phone model
    color: "",
    imei: "",
    storage: "",
    quantity: 1,
    purchaseCurrency: "USD" as "USD" | "IQD",
    priceOriginal: 0, // price per unit
    salePriceDinar: 0, // preset sale price in IQD
    imageUrl: "" as string,
    notes: "",
    destination: "inventory" as "inventory" | "maintenance",
  });

  // نقد / آجل / جزئي — kept outside formData so editing it never touches the product fields.
  const [paymentTerms, setPaymentTerms] = useState<PurchasePaymentValue>(emptyPurchasePayment);
  // Enhanced bulk mode for phones (multiple IMEI/color)
  const [enhancedBulkMode, setEnhancedBulkMode] = useState(false);
  const [bulkItems, setBulkItems] = useState<
    Array<{ id: string; color: string; imei: string }>
  >([]);

  const addBulkItem = () => {
    addFormUnsaved.markDirty();
    setBulkItems([
      ...bulkItems,
      { id: Date.now().toString(), color: "", imei: "" },
    ]);
  };

  const removeBulkItem = (id: string) => {
    addFormUnsaved.markDirty();
    setBulkItems(bulkItems.filter(item => item.id !== id));
  };

  const updateBulkItem = (id: string, field: string, value: string) => {
    addFormUnsaved.markDirty();
    setBulkItems(
      bulkItems.map(item =>
        item.id === id ? { ...item, [field]: value } : item
      )
    );
  };

  // Get current user

  // Queries
  const {
    data: purchasesData,
    isLoading: loadingPurchases,
    isFetching: refreshingPurchases,
    isError: purchasesError,
    refetch: refetchPurchases,
  } = trpc.supplierPurchases.list.useQuery({
    page: purchasePage,
    limit: purchasePageLimit,
    search: searchQuery || undefined,
    ...(linkedSupplierId ? { supplierId: linkedSupplierId } : {}),
    ...(linkedPurchaseId && searchQuery === linkedPurchaseId && linkedPurchaseId.length <= 64 ? { purchaseId: linkedPurchaseId } : {}),
  });
  const purchases = purchasesData?.items || [];
  const purchasePagination = purchasesData?.pagination;
  const {
    data: suppliers = [],
    isLoading: loadingSuppliers,
    isFetching: refreshingSuppliers,
    isError: suppliersError,
    refetch: refetchSuppliers,
  } = trpc.suppliers.list.useQuery();
  const advanceSupplierIds = useMemo(() => [...new Set([
    formData.supplierId,
    paymentSupplierId || '',
    showPaymentHistory || '',
    ...suppliers.map((supplier: any) => supplier.id),
  ].filter((id: string) => !!id && !id.startsWith('__')))].slice(0, 200), [suppliers, formData.supplierId, paymentSupplierId, showPaymentHistory]);
  const advanceSummary = (supplierId: string) => documents.advancesEnabled
    ? <SupplierAdvanceSummary supplierId={supplierId} /> : null;
  const {
    data: payments = [],
    isLoading: loadingPayments,
    isFetching: refreshingPayments,
    isError: paymentsError,
    refetch: refetchPayments,
  } = trpc.supplierPayments.list.useQuery();
  const {
    data: technicians = [],
    isLoading: loadingTechnicians,
    isFetching: refreshingTechnicians,
    isError: techniciansError,
    refetch: refetchTechnicians,
  } = trpc.maintenance.technicians.useQuery();
  const isLoading =
    loadingPurchases ||
    loadingSuppliers ||
    refreshingPurchases ||
    refreshingSuppliers;
  const hasPrimaryError = purchasesError || suppliersError;
  const hasLoadedPrimary = useRef(false);
  const bulkInFlight = useRef(false);
  const purchaseReturnFocus = useRef<HTMLElement | null>(null);
  const supplierReturnFocus = useRef<HTMLElement | null>(null);
  const [bulkPending, setBulkPending] = useState(false);
  const [purchaseSaveError, setPurchaseSaveError] = useState("");
  const [bulkReviewRequired, setBulkReviewRequired] = useState(false);
  const [bulkDraftDiscardOpen, setBulkDraftDiscardOpen] = useState(false);
  useEffect(() => {
    if (purchasesData && !loadingPurchases && !loadingSuppliers && !hasPrimaryError)
      hasLoadedPrimary.current = true;
  }, [purchasesData, loadingPurchases, loadingSuppliers, hasPrimaryError]);

  // Supplier mutations
  const createSupplier = trpc.suppliers.create.useMutation({
    onMutate: () => {
      const selection = {
        selectionVersion: ++supplierSelectionVersion.current,
        selectForPurchase: supplierSelectionState.current.inlineAllowed,
      };
      supplierCreationSelection.current = selection;
      return selection;
    },
    onSuccess: (newSupplier, submittedSupplier, context) => {
      toast.success(
        text("تم إضافة المورد بنجاح", "Supplier added successfully")
      );
      refetchSuppliers();
      // Use the submitted preference, not a reset form or a stale directory row.
      if (context?.selectionVersion !== supplierSelectionVersion.current) return;
      if (context.selectForPurchase && supplierSelectionState.current.inlineAllowed && !bulkInFlight.current && newSupplier?.id) {
        applySupplierSelection({ id: newSupplier.id, preferredCurrency: submittedSupplier.preferredCurrency }, context.selectionVersion);
      }
      resetSupplierForm();
    },
    onError: err => toast.error(err.message),
    onSettled: () => { supplierCreationSelection.current = null; supplierSave.finish(); },
  });

  const updateSupplier = trpc.suppliers.update.useMutation({
    onSuccess: () => {
      toast.success(text("تم تحديث المورد", "Supplier updated"));
      refetchSuppliers();
      resetSupplierForm();
    },
    onError: err => toast.error(err.message),
    onSettled: () => supplierSave.finish(),
  });

  const supplierBusy = supplierSave.busy || createSupplier.isPending || updateSupplier.isPending;
  const deleteSupplier = trpc.suppliers.delete.useMutation({
    onSuccess: () => {
      toast.success(text("تم حذف المورد", "Supplier deleted"));
      refetchSuppliers();
    },
    onError: err => toast.error(err.message),
  });

  // Payment mutations
  const paymentOperationKey = useRef<string | null>(null);
  const paymentInFlight = useRef(false);
  const [paymentUnresolved, setPaymentUnresolved] = useState(false);
  const selectedPaymentSupplier = suppliers.find((s: any) => s.id === paymentSupplierId);
  const outstanding = selectedPaymentSupplier
    ? Number((paymentFormData.paymentCurrency === "IQD" ? selectedPaymentSupplier.balanceIQD : selectedPaymentSupplier.balanceUSD) ?? 0)
    : 0;
  const paymentAmountValid = Number.isFinite(paymentFormData.amountOriginal) &&
    paymentFormData.amountOriginal > 0 &&
    (paymentFormData.paymentCurrency === "IQD"
      ? Number.isInteger(paymentFormData.amountOriginal)
      : Number(paymentFormData.amountOriginal.toFixed(2)) === paymentFormData.amountOriginal) &&
    paymentFormData.amountOriginal <= (paymentFormData.paymentCurrency === "IQD" ? 9_999_999_999.99 : 99_999_999.99);
  const createPayment = trpc.supplierPayments.create.useMutation({
    retry: false,
    onSuccess: () => {
      paymentInFlight.current = false;
      paymentOperationKey.current = null;
      setPaymentUnresolved(false);
      toast.success(
        text("تم تسجيل الدفعة بنجاح", "Payment recorded successfully")
      );
      refetchPayments();
      refetchSuppliers();
      resetPaymentForm();
    },
    onError: err => {
      paymentInFlight.current = false;
      // Keyed server receipts are atomic; durable cross-session recovery is owned by the shared client link.
      const rejected = ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "PRECONDITION_FAILED"].includes(err.data?.code || "");
      if (rejected) paymentOperationKey.current = null;
      setPaymentUnresolved(!rejected);
      toast.error(err.message);
    },
  });

  const requestPaymentClose = () => {
    if (createPayment.isPending || paymentInFlight.current) return;
    if (paymentUnresolved) { setShowPaymentForm(false); return; }
    resetPaymentForm();
  };
  const resetPaymentForm = () => {
    if (paymentUnresolved || paymentInFlight.current) return;
    paymentOperationKey.current = null;
    setPaymentFormData({
      amountOriginal: 0,
      paymentCurrency: "USD",
      paymentDate: businessDate(),
      paymentMethod: "cash",
      reference: "",
      notes: "",
    });
    setPaymentSupplierId(null);
    setShowPaymentForm(false);
  };

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockGrantRef.current.purchases || isLoading || hasPrimaryError || createPayment.isPending || paymentInFlight.current || paymentUnresolved) return;
    if (paymentsError || loadingPayments || refreshingPayments) {
      toast.error(
        text(
          "تعذر التحقق من سجل دفعات المورد؛ حدّثه قبل التسجيل",
          "Unable to verify supplier payments; refresh before recording"
        )
      );
      return;
    }
    if (!paymentSupplierId || !paymentAmountValid) {
      toast.error(text("يرجى إدخال مبلغ صحيح", "Please enter a valid amount"));
      return;
    }

    const supplier = suppliers.find((s: any) => s.id === paymentSupplierId);
    if (!supplier) {
      toast.error(
        text("يرجى اختيار المورد أولاً", "Please select a supplier first")
      );
      return;
    }
    const currency = paymentFormData.paymentCurrency;
    if (!Number.isFinite(outstanding) || paymentFormData.amountOriginal > outstanding) {
      toast.error(
        text(
          "مبلغ الدفعة أكبر من الرصيد المستحق للمورد",
          "Payment exceeds the outstanding supplier balance"
        )
      );
      return;
    }
    if (
      paymentFormData.paymentMethod === "bank_transfer" &&
      paymentFormData.reference.trim().length < 3
    ) {
      toast.error(
        text("أدخل مرجع التحويل البنكي", "Enter the bank transfer reference")
      );
      return;
    }

    if(bankEnabled) { const problem=bankSelectionProblem(paymentFormData.paymentMethod,currency as "IQD"|"USD",supplierPaymentBank,paymentFormData.paymentMethod==="bank_transfer"); if(problem) { toast.error(problem); return; } }
    paymentOperationKey.current ??= crypto.randomUUID();
    paymentInFlight.current = true;
    createPayment.mutate({
      requestId: paymentOperationKey.current,
      ...(bankEnabled && paymentFormData.paymentMethod === "bank_transfer" && supplierPaymentBank ? {bank:supplierPaymentBank} : {}),
      supplierId: paymentSupplierId,
      amountOriginal: paymentFormData.amountOriginal,
      paymentCurrency: currency as "USD" | "IQD",
      paymentDate: paymentFormData.paymentDate,
      paymentMethod: paymentFormData.paymentMethod,
      reference:
        paymentFormData.paymentMethod === "bank_transfer"
          ? paymentFormData.reference.trim()
          : undefined,
      notes: paymentFormData.notes,
    });
  };

  const getSupplierPayments = (supplierId: string) => {
    return payments.filter((p: any) => p.supplierId === supplierId);
  };

  const getSupplierTotalPaid = (supplierId: string) => {
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    const currency = supplier?.preferredCurrency || "USD";
    return getSupplierPayments(supplierId).reduce((sum: number, p: any) => {
      if ((p.paymentCurrency || "USD") === currency) {
        return sum + (p.reversal ? 0 : Number(p.amountOriginal || p.amountUsd || 0));
      }
      return sum;
    }, 0);
  };

  // Edit purchase state
  const [editingPurchase, setEditingPurchase] = useState<any>(null);
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionDate, setCorrectionDate] = useState(businessDate);
  const correctionOperationKey = useRef<string | null>(null);
  const correctionPayload = useRef<any>(null);
  const correctionInFlight = useRef(false);
  const [correctionUnconfirmed, setCorrectionUnconfirmed] = useState(false);
  const [editPriceForm, setEditPriceForm] = useState({
    priceOriginal: 0,
    purchaseCurrency: "USD" as "USD" | "IQD",
    salePriceDinar: 0,
  });

  const manualDraftDirty = Boolean(
    correctionUnconfirmed || correctionReason.trim() ||
    (editingPurchase && (editPriceForm.priceOriginal !== Number(editingPurchase.priceOriginal || editingPurchase.priceUSD || 0) ||
      editPriceForm.purchaseCurrency !== (editingPurchase.purchaseCurrency || "USD") ||
      editPriceForm.salePriceDinar !== Number(editingPurchase.salePriceDinar || 0))) ||
    (sendToMaintenanceId && (maintenanceForm.description || maintenanceForm.technicianEmployeeId || maintenanceForm.priority !== "normal")) ||
    paymentUnresolved ||
    (showPaymentForm && (paymentFormData.amountOriginal || paymentFormData.reference || paymentFormData.notes || paymentFormData.paymentMethod !== "cash"))
  );
  useWorkspaceLeaveGuard(manualDraftDirty, text("تجاهل البيانات غير المحفوظة؟", "Discard unsaved data?"));

  // Mutations
  const updatePurchase = trpc.supplierPurchases.update.useMutation({
    retry: false,
    onSuccess: () => {
      toast.success(text("تم تحديث السعر بنجاح", "Price updated successfully"));
      void refetchPurchases(); void refetchSuppliers();
      correctionOperationKey.current = null; correctionPayload.current = null;
      correctionInFlight.current = false; setCorrectionUnconfirmed(false); setCorrectionReason("");
      setEditingPurchase(null);
    },
    onError: err => {
      correctionInFlight.current = false;
      if (["BAD_REQUEST", "NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED", "CONFLICT", "PRECONDITION_FAILED"].includes(err.data?.code || "")) {
        correctionOperationKey.current = null; correctionPayload.current = null;
        setCorrectionUnconfirmed(false);
      } else setCorrectionUnconfirmed(true);
      toast.error(err.message);
    },
  });

  const purchaseInFlight = useRef(false);
  const purchaseOperationKey = useRef<string | null>(null);
  const createPurchase = trpc.supplierPurchases.create.useMutation({
    retry: false,
    onSuccess: () => {
      if (bulkInFlight.current) return;
      purchaseInFlight.current = false; purchaseOperationKey.current = null;
      toast.success(text("تم إضافة المنتج بنجاح", "Product added successfully"));
      refetchPurchases();
      refetchSuppliers();
      resetForm();
    },
    onError: err => {
      purchaseInFlight.current = false;
      const rejected = ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED"].includes(err.data?.code || "");
      if (!rejected) setBulkReviewRequired(true);
      else purchaseOperationKey.current = null;
      setPurchaseSaveError(err.message);
      toast.error(err.message);
    },
  });
  const purchaseBusy = createPurchase.isPending || bulkPending;
  const supplierSelectionState = useRef({ allowed: false, commitAllowed: false, inlineAllowed: false });
  const purchaseSelectionAllowed = showForm && canManagePurchases &&
    !purchaseBusy && !bulkReviewRequired && !isLoading && !hasPrimaryError;
  supplierSelectionState.current.allowed = purchaseSelectionAllowed && !showSupplierForm;
  // A verified lookup may finish before React Query publishes its idle state.
  // Keep session/grant/save and purchase-read guards, but trust the lookup result
  // rather than the supplier-fetch flags for this commit only.
  supplierSelectionState.current.commitAllowed = showForm && canManagePurchases &&
    !showSupplierForm && !purchaseBusy && !bulkReviewRequired &&
    !loadingPurchases && !refreshingPurchases && !purchasesError;
  supplierSelectionState.current.inlineAllowed = purchaseSelectionAllowed && showSupplierForm && canManageSuppliers;
  useEffect(() => {
    // Invalidate lookups across dialog sessions, permission changes and saves.
    supplierSelectionVersion.current += 1;
    return () => { supplierSelectionVersion.current += 1; };
  }, [showForm, showSupplierForm, canManagePurchases, canManageSuppliers, purchaseBusy, bulkReviewRequired]);
  const requestPurchaseClose = () => {
    if (purchaseBusy || bulkInFlight.current || purchaseInFlight.current) return;
    addFormUnsaved.confirmClose(() => {
      supplierSelectionVersion.current += 1;
      setShowForm(false);
      addFormUnsaved.resetDirty();
      playPageFlipCloseSound();
    });
  };
  // An inline save from an invalidated purchase selection must not trap a
  // reopened draft behind its supplier dialog. Keep the save lock until settled.
  const supplierCloseBlocked = (supplierBusy || supplierSave.inFlight.current) &&
    !(supplierCreationSelection.current?.selectForPurchase &&
      supplierCreationSelection.current.selectionVersion !== supplierSelectionVersion.current);
  const requestSupplierClose = () => {
    if (supplierCloseBlocked) return;
    if (supplierDirty && !window.confirm(supplierLeaveMessage)) return;
    resetSupplierForm();
  };

  const deletePurchase = trpc.supplierPurchases.delete.useMutation({
    onSuccess: () => {
      deleteInFlight.current = false;
      setDeleteBusy(false);
      toast.success(text("تم حذف المنتج", "Product deleted"));
      setDeleteId(null);
      void refetchPurchases();
      void refetchSuppliers();
      void utils.inventory.invalidate();
      void utils.trash.invalidate();
      void utils.inventoryMovements.invalidate();
      void utils.supplierPurchases.invalidate(undefined, { refetchType: "none" });
      void utils.supplierPayments.accountStatement.invalidate();
      void utils.accounting.invalidate();
      void utils.reports.invalidate();
    },
    onError: err => {
      deleteInFlight.current = false;
      setDeleteBusy(false);
      setDeleteError(err.message);
      toast.error(err.message);
    },
  });
  const expectedQuantity = Number(deleteTarget?.quantity);
  const expectedUnitPrice = String(deleteTarget?.priceOriginal ?? deleteTarget?.priceUSD ?? "");
  const expectedCurrency = deleteTarget?.purchaseCurrency ?? "USD";
  const expectedSupplierId = deleteTarget?.supplierId;
  const hasDeleteSnapshot = Boolean(deleteTarget && deleteTarget.id === deleteId &&
    Number.isSafeInteger(expectedQuantity) && expectedQuantity > 0 &&
    expectedUnitPrice.trim() && Number.isFinite(Number(expectedUnitPrice)) && Number(expectedUnitPrice) >= 0 &&
    (expectedCurrency === "IQD" || expectedCurrency === "USD") &&
    typeof expectedSupplierId === "string" && expectedSupplierId.trim());
  const confirmPurchaseDelete = () => {
    if (!stockGrantRef.current.purchases || isLoading || hasPrimaryError || deleteInFlight.current ||
      deletePurchase.isPending || !deleteId || !hasDeleteSnapshot ||
      deleteReason.trim().length < 3 || deleteReason.trim().length > 300) return;
    deleteInFlight.current = true;
    setDeleteBusy(true);
    setDeleteError("");
    deletePurchase.mutate({ id: deleteId, expectedQuantity, expectedUnitPrice,
      expectedCurrency, expectedSupplierId, reason: deleteReason.trim() });
  };

  const sendToMaintenance =
    trpc.supplierPurchases.sendToMaintenance.useMutation({
      onSuccess: () => {
        toast.success(
          text("تم إرسال القطعة للصيانة", "Item sent to maintenance")
        );
        refetchPurchases();
        setSendToMaintenanceId(null);
      },
      onError: err => toast.error(err.message),
      onSettled: () => maintenanceSave.finish(),
    });
  const maintenanceBusy = sendToMaintenance.isPending || maintenanceSave.busy;
  const requestMaintenanceClose = () => {
    if (!maintenanceBusy && !maintenanceSave.inFlight.current) setSendToMaintenanceId(null);
  };

  const resetForm = () => {
    supplierSelectionVersion.current += 1;
    purchaseCurrencyExplicitlyChosen.current = false;
    setFormData({
      supplierId: "",
      purchaseDate: businessDate(),
      productType: "phone",
      name: "",
      model: "",
      color: "",
      imei: "",
      storage: "",
      quantity: 1,
      purchaseCurrency: "USD",
      priceOriginal: 0,
      salePriceDinar: 0,
      imageUrl: "",
      notes: "",
      destination: "inventory",
    });
    setPaymentTerms(emptyPurchasePayment());
    setShowForm(false);
    setEnhancedBulkMode(false);
    setBulkItems([]);
    setPurchaseSaveError("");
    setBulkReviewRequired(false);
    setBulkDraftDiscardOpen(false);
    addFormUnsaved.resetDirty();
  };

  const reviewUnconfirmedPurchases = () => {
    if (purchaseBusy || bulkInFlight.current) return;
    // Review the register without discarding or resending the uncertain draft.
    supplierSelectionVersion.current += 1;
    setShowForm(false);
    void refetchPurchases();
    void refetchSuppliers();
    playPageFlipCloseSound();
  };

  const resetSupplierForm = () => {
    supplierSelectionVersion.current += 1;
    setSupplierFormData({
      name: "",
      phone: "",
      email: "",
      address: "",
      notes: "",
      preferredCurrency: "USD",
    });
    setEditingSupplier(null);
    setShowSupplierForm(false);
  };

  const handleSupplierSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockGrantRef.current.suppliers || isLoading || hasPrimaryError || supplierBusy || supplierSave.inFlight.current) return;
    if (!supplierFormData.name.trim()) {
      toast.error(
        text("يرجى إدخال اسم المورد", "Please enter the supplier name")
      );
      return;
    }
    if (!supplierSave.begin()) return;
    if (editingSupplier) {
      updateSupplier.mutate({ id: editingSupplier.id, data: supplierFormData });
    } else {
      createSupplier.mutate(supplierFormData);
    }
  };

  const handleEditSupplier = (supplier: any) => {
    if (!stockGrantRef.current.suppliers || isLoading || hasPrimaryError) return;
    setSupplierFormData({
      name: supplier.name,
      phone: supplier.phone || "",
      email: supplier.email || "",
      address: supplier.address || "",
      notes: supplier.notes || "",
      preferredCurrency: supplier.preferredCurrency || "USD",
    });
    setEditingSupplier(supplier);
    setShowSupplierForm(true);
    playPageFlipOpenSound();
  };

  const { handleSubmit } = useV5containerPurchaseSubmission({ bankEnabled, stockGrantRef, purchaseBusy, purchaseInFlight, bulkInFlight, bulkReviewRequired, isLoading, hasPrimaryError, purchaseOperationKey, formData, paymentTerms, enhancedBulkMode, bulkItems, language, text, createPurchase, setPurchaseSaveError, setBulkPending, setBulkReviewRequired, setBulkItems, resetForm, refetchPurchases, refetchSuppliers, buildPaymentPayload, validatePurchasePayment });

  const handleSendToMaintenance = () => {
    if (!stockGrantRef.current.purchases || isLoading || hasPrimaryError || maintenanceBusy || maintenanceSave.inFlight.current || !sendToMaintenanceId) return;
    if (!purchases.some((purchase: any) => purchase.id === sendToMaintenanceId && purchase.status === "pending_maintenance")) {
      toast.error(text("تغير الشراء؛ أعد فتحه من النتائج الحالية قبل إرساله للصيانة", "Purchase changed; reopen it from current results before sending to maintenance"));
      return;
    }
    if (techniciansError || loadingTechnicians || refreshingTechnicians) {
      toast.error(
        text(
          "تحقق من قائمة الفنيين قبل تحويل الشراء للصيانة",
          "Verify the technician list before sending a purchase to maintenance"
        )
      );
      return;
    }
    if (!maintenanceSave.begin()) return;
    sendToMaintenance.mutate({
      purchaseId: sendToMaintenanceId,
      maintenanceDate: maintenanceForm.maintenanceDate,
      description: maintenanceForm.description,
      technicianEmployeeId: maintenanceForm.technicianEmployeeId || undefined,
      priority: maintenanceForm.priority,
    });
  };

  // All selection paths initialize the same draft, without reinterpreting a price.
  const applySupplierSelection = (supplier: { id: string; preferredCurrency?: string | null }, version: number) => {
    if (version !== supplierSelectionVersion.current) return;
    addFormUnsaved.markDirty();
    setFormData(current => selectSupplierForPurchase(current, supplier, purchaseCurrencyExplicitlyChosen.current));
  };

  const handleSupplierChange = (supplierId: string) => {
    if (!supplierSelectionState.current.allowed || bulkInFlight.current) return;
    const version = ++supplierSelectionVersion.current;
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    if (supplier) applySupplierSelection(supplier, version);
  };

  const handleUnifiedSupplierSelect = async (profileId: string) => {
    if (!supplierSelectionState.current.allowed || isLoading || hasPrimaryError) return;
    const version = ++supplierSelectionVersion.current;
    const isCurrent = () => version === supplierSelectionVersion.current &&
      supplierSelectionState.current.commitAllowed && !bulkInFlight.current;
    try {
      // The selector supplies the operational supplier ID, never the party ID.
      // Refresh the existing typed API so newly linked supplier profiles resolve too.
      const result = await refetchSuppliers();
      if (!isCurrent()) return;
      const supplier = result.isSuccess ? result.data?.find(item => item.id === profileId) : undefined;
      if (!supplier) {
        toast.error(text("تعذر التحقق من المورد؛ حدّث القائمة وأعد الاختيار", "Unable to verify the supplier; refresh and select again"));
        return;
      }
      applySupplierSelection(supplier, version);
    } catch {
      if (isCurrent()) toast.error(text("تعذر التحقق من المورد؛ حدّث القائمة وأعد الاختيار", "Unable to verify the supplier; refresh and select again"));
    }
  };

  // Pure projections retain the same page-scoped filtering policy.
  const filteredPurchases = useMemo(() => filterPurchases(purchases, { searchQuery, statusFilter, typeFilter, linkedPurchaseId, linkedSupplierId }), [purchases, searchQuery, statusFilter, typeFilter, linkedPurchaseId, linkedSupplierId]);

  const {
    sortField,
    sortDirection,
    handleSort,
    sortedData: sortedPurchases,
  } = useTableSort(filteredPurchases, "purchaseDate", "desc");
  const hasPurchaseFilters = Boolean(
    searchQuery || typeFilter !== "all" || statusFilter !== "all"
  );
  const resetPurchaseFilters = () => {
    setSearchQuery("");
    setTypeFilter("all");
    setStatusFilter("all");
    setPurchasePage(1);
  };

  const stats = useMemo(() => purchaseStats(purchases), [purchases]);

  // Supplier debt helpers
  const getSupplierDebt = (supplier: any) => {
    const currency = supplier.preferredCurrency || "USD";
    if (currency === "USD") {
      return { amount: Number(supplier.balanceUSD || 0), currency: "USD" };
    } else {
      return { amount: Number(supplier.balanceIQD || 0), currency: "IQD" };
    }
  };

  const getStatusBadge = (status: string) => {
    const statusClasses: Record<string, string> = {
      pending_maintenance: "milon-v8-status--warning",
      in_maintenance: "milon-v8-status--neutral",
      in_inventory: "milon-v8-status--success",
      in_stock: "milon-v8-status--success",
      sold: "milon-v8-status--neutral",
      voided: "milon-v8-status--danger",
    };
    const labels: Record<string, string> = {
      pending_maintenance: text("بانتظار الصيانة", "Awaiting maintenance"),
      in_maintenance: text("في الصيانة", "In maintenance"),
      in_inventory: text("في المخزون", "In inventory"),
      in_stock: text("في المخزون", "In inventory"),
      sold: text("مباع", "Sold"),
      voided: text("ملغى", "Voided"),
    };
    return (
      <span
        className={`counter-status whitespace-nowrap ${statusClasses[status] || "milon-v8-status--neutral"}`}
      >
        {labels[status] || status}
      </span>
    );
  };

  const getPurchaseStatusBadge = (purchase: any) => {
    if (!isStockRoutingPurchase(purchase))
      return getStatusBadge(purchase.status);

    const availability = getInventoryAvailability(purchase);
    const availabilityClasses: Record<InventoryAvailabilityState, string> = {
      available: "milon-v8-status--success",
      depleted: "milon-v8-status--danger",
      unavailable: "milon-v8-status--warning",
      unlinked: "milon-v8-status--neutral",
      review: "milon-v8-status--warning",
    };
    const labels: Record<InventoryAvailabilityState, string> = {
      available: `${text("متوفر بالمخزون", "Available in inventory")} (${availability.availableQuantity?.toLocaleString("en-US")})`,
      depleted: text("نفد من المخزون", "Out of stock"),
      unavailable: text("محجوز أو غير متاح", "Reserved or unavailable"),
      unlinked: text("لا يوجد رصيد مخزن مرتبط", "No linked inventory balance"),
      review: text("الرصيد يحتاج مراجعة", "Balance needs review"),
    };
    return (
      <span
        data-availability-state={availability.state}
        aria-describedby="pearl05-stock-note"
        className={`counter-status pearl05-availability whitespace-nowrap ${availabilityClasses[availability.state]}`}
      >
        {labels[availability.state]}
      </span>
    );
  };

  const getProductTypeBadge = (type: string) => {
    const Icon = PRODUCT_TYPE_ICONS[type as ProductType] || Box;
    const label = PRODUCT_TYPE_LABELS[type as ProductType] || type;
    return (
      <span
        className="counter-status milon-v8-status--neutral whitespace-nowrap"
      >
        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
        {label}
      </span>
    );
  };

  const getSupplierName = (supplierId: string) => {
    const supplier = suppliers.find((s: any) => s.id === supplierId);
    return supplier?.name || text("غير معروف", "Unknown");
  };
  /** Payment status AT PURCHASE TIME (initial snapshot). Later general settlements live in the supplier statement and are not allocated to purchases, so no "overdue" claim is made here. Legacy purchases show nothing. */
  const getPaymentBadge = (purchase: any) => {
    const terms = purchase?.paymentTerms;
    if (!terms) return null;
    const status = terms.status as "paid" | "partial" | "credit";
    const tone = status === "paid" ? "milon-v8-status--success" : status === "partial" ? "milon-v8-status--warning" : "milon-v8-status--danger";
    const label = PURCHASE_PAYMENT_STATUS_LABELS[status]?.[language === "en" ? "en" : "ar"] ?? status;
    const currency = terms.currency === "IQD" ? "IQD" : "USD";
    const fmt = (n: number) => `${Number(n).toLocaleString("en-US", { maximumFractionDigits: currency === "IQD" ? 0 : 2 })} ${currency}`;
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5" data-purchase-payment-status={status} title={text("حالة الدفع عند الشراء؛ التسديدات اللاحقة تظهر في كشف المورد", "Payment status at purchase; later settlements appear in the supplier statement")}>
        <span className={`counter-status ${tone} whitespace-nowrap`}>{label}</span>
        {status !== "paid" && (
          <bdi dir="ltr" className="whitespace-nowrap text-xs text-muted-foreground">
            {text("آجل عند الشراء", "Credit at purchase")} {fmt(terms.remaining)}
          </bdi>
        )}
        {status !== "paid" && terms.dueDate && (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {text("الاستحقاق ", "Due ")}
            <bdi dir="ltr">{terms.dueDate}</bdi>
          </span>
        )}
      </span>
    );
  };
  /** Supplier name, or the seller with a «من زبون» badge for customer purchases. */
  const getPurchaseSourceLabel = (purchase: any) => {
    if (!purchase?.customerPurchase) return <bdi dir="auto">{getSupplierName(purchase.supplierId)}</bdi>;
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5" data-purchase-source="customer">
        <span className="counter-status milon-v8-status--warning whitespace-nowrap">{text("من زبون", "From customer")}</span>
        <bdi dir="auto" className="break-words">{purchase.customerPurchase.sellerName}</bdi>
      </span>
    );
  };

  const purchaseActions = (purchase: any) => {
    const customer = purchase.customerPurchase;
    const rowName = purchase.name || purchase.model || text("منتج", "Product");
    return (
    <PurchaseRowActions
      documentActions={documents.actions(purchase, purchases)}
      name={rowName}
      onActionOpen={opener => { stockPopupOpenerRef.current = opener; deleteOpenerRef.current = opener; }}
      canManage={canManagePurchases}
      canSendToMaintenance={canManagePurchases && purchase.status === "pending_maintenance"}
      canDelete={canManagePurchases && purchase.status !== "sold"}
      isCustomerPurchase={Boolean(customer)}
      onPrintReceipt={customer ? () => {
        if (!canReadPayments || isLoading || hasPrimaryError || receiptInFlight.current) return;
        receiptInFlight.current = true;
        setCustomerReceiptId(purchase.id);
      } : undefined}
      onVoid={canManagePurchases && customer && customer.status === "active" && purchase.status !== "sold" && purchase.status !== "voided"
        ? () => { if (!stockGrantRef.current.purchases) return; playPageFlipOpenSound(); setCustomerVoidTarget({ id: purchase.id, name: rowName }); }
        : undefined}
      onMaintenance={() => {
        if (!stockGrantRef.current.purchases || isLoading || hasPrimaryError || maintenanceSave.inFlight.current || purchase.status !== "pending_maintenance") return;
        setMaintenanceForm({ maintenanceDate: businessDate(), description: "", technicianEmployeeId: "", priority: "normal" });
        setSendToMaintenanceId(purchase.id);
      }}
      onEdit={() => {
        if (!stockGrantRef.current.purchases) return;
        playPageFlipOpenSound();
        setCorrectionReason(""); setCorrectionDate(businessDate());
        correctionOperationKey.current = null; correctionPayload.current = null;
        correctionInFlight.current = false; setCorrectionUnconfirmed(false);
        setEditingPurchase(purchase);
        setEditPriceForm({
          priceOriginal: Number(
            purchase.priceOriginal || purchase.priceUSD || 0
          ),
          purchaseCurrency: purchase.purchaseCurrency || "USD",
          salePriceDinar: Number(purchase.salePriceDinar || 0),
        });
      }}
      onDelete={() => {
        if (!stockGrantRef.current.purchases || deleteInFlight.current || deletePurchase.isPending) return;
        playPageFlipOpenSound();
        setDeleteTarget({ ...purchase });
        setDeleteReason("");
        setDeleteError("");
        setDeleteId(purchase.id);
      }}
    />
    );
  };

  if (hasPrimaryError) {
    return (
      <div data-milon-page="SupplierPurchases" className="milon-v8-page milon-v8-state min-w-0" dir={isRtl ? "rtl" : "ltr"}>
      <OperationalQueryState
        kind="error"
        title={text(
          "تعذر تحميل المشتريات أو الموردين",
          "Unable to load purchases or suppliers"
        )}
        description={text(
          "لم نعرض فواتير شراء أو أرصدة موردين مخزنة مؤقتاً كأنها نتائج حديثة.",
          "Cached purchase invoices or supplier balances are not presented as current results."
        )}
        onRetry={() => {
          void Promise.all([refetchPurchases(), refetchSuppliers()]);
        }}
      />
      </div>
    );
  }

  if (isLoading && !hasLoadedPrimary.current) {
    return (
      <div data-launcher-page-pending data-milon-page="SupplierPurchases" className="milon-v8-page milon-v8-state min-w-0" dir={isRtl ? "rtl" : "ltr"} aria-busy="true" aria-label={text("جارٍ تحميل المشتريات", "Loading purchases")}>
        <PageSkeleton stats={3} rows={8} columns={6} />
      </div>
    );
  }

  return (
    <SupplierAdvanceSummaryProvider enabled={documents.advancesEnabled} supplierIds={advanceSupplierIds}>
    <div data-milon-page="SupplierPurchases" className="min-w-0" dir={isRtl ? "rtl" : "ltr"}>
      <CounterPage page="supplier-purchases" className="pearl05 workspace-v7 milon-v8-page">
        <CounterPageHeader
          icon={Truck}
          eyebrow={text("سجل توريد وتشغيل", "Supply and operations register")}
          title={text("مشتريات الموردين", "Supplier purchases")}
          subtitle={text(
            "إدخال المنتجات من الموردين ومراجعة حالتها وقيمتها دون خلط العملات.",
            "Record supplier products and review their status and value without combining currencies."
          )}
          actions={
            <>
              <Button
                variant="outline"
                asChild
                className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5"
              >
                <Link href={`/purchases/account-statement?returnTo=purchases${linkedSupplierId ? `&supplierId=${encodeURIComponent(linkedSupplierId)}&returnSearch=${encodeURIComponent(returnSearch)}` : ""}`}>
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  {text("كشف حساب", "Account statement")}
                </Link>
              </Button>
              {canOpenPurchasesReport && (
                <Button
                  variant="outline"
                  asChild
                  className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5"
                >
                  <Link href="/reports?tab=purchases" data-report-link="purchases">
                    <BarChart3 className="w-4 h-4" aria-hidden="true" />
                    {text("عرض التقرير", "View report")}
                  </Link>
                </Button>
              )}
              <CombinedPurchaseInvoice blocked={isLoading || hasPrimaryError || purchaseBusy || bulkReviewRequired} />
              {canManagePurchases && (<>
              <Button
                variant="outline"
                disabled={
                  isLoading || paymentsError || loadingPayments || refreshingPayments
                }
                onClick={event => {
                  if (!stockGrantRef.current.purchases) return;
                  stockPopupOpenerRef.current = event.currentTarget;
                  if (!paymentUnresolved) setPaymentSupplierId(null);
                  setShowPaymentForm(true);
                  playPageFlipOpenSound();
                }}
                className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5"
              >
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                {text("تسديد مورد", "Settle supplier")}
              </Button>
              <Button
                disabled={isLoading}
                onClick={() => {
                  if (!stockGrantRef.current.purchases) return;
                  setShowForm(true);
                  playPageFlipOpenSound();
                }}
                className="counter-action-primary min-h-11 flex-shrink-0 gap-1.5"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {text("إضافة منتج", "Add product")}
              </Button>
              <Button
                variant="outline"
                disabled={isLoading}
                onClick={() => {
                  if (!stockGrantRef.current.purchases) return;
                  setShowCustomerForm(true);
                  playPageFlipOpenSound();
                }}
                className="counter-action-secondary min-h-11 flex-shrink-0 gap-1.5"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                {text("شراء من زبون", "Buy from customer")}
              </Button>
              </>)}
            </>
          }
        />
        {documents.panel}
        {import.meta.env.MODE === 'development' && <DevelopmentPanels section="purchases" />}

        {paymentsError && (
          <div>
            <OperationalQueryState
              kind="error"
              compact
              title={text(
                "تعذر التحقق من سجل دفعات الموردين",
                "Unable to verify supplier payment history"
              )}
              description={text(
                "لا تسجل دفعة قبل استعادة سجلها الحالي. بقيت قائمة المشتريات متاحة للقراءة.",
                "Do not record a payment until current history is restored. Purchases remain available to read."
              )}
              onRetry={() => {
                void refetchPayments();
              }}
            />
          </div>
        )}

        {isLoading && <p className="workspace-v7-refresh" role="status">{text("جارٍ تحديث المشتريات. البحث والفلاتر محفوظان؛ المبالغ والأفعال متاحة بعد اكتمال القراءة.", "Updating purchases. Search and filters are preserved; amounts and actions become available when the read completes.")}</p>}
        {!isLoading && <section
          className="pearl05-page-summary"
          aria-labelledby="pearl05-page-summary-title"
        >
          <div className="pearl05-summary-heading">
            <h2 id="pearl05-page-summary-title">
              {text("ملخص الصفحة الحالية", "Current page summary")}
            </h2>
            <p>
              {text(
                "المؤشرات تخص صفحة المشتريات الحالية فقط؛ راجع الدولار والدينار بصورة مستقلة.",
                "Figures cover the current purchase page only; review USD and IQD independently."
              )}
            </p>
          </div>
          <div
            className="pearl05-summary-metrics"
            aria-label={text(
              "مؤشرات صفحة المشتريات الحالية",
              "Current purchase page metrics"
            )}
          >
            <div className="bg-[var(--counter-panel)] p-4">
              <div className="mb-3 flex items-center gap-3">
                <Package
                  className="h-5 w-5 text-[var(--counter-navy)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold">
                  {text("بانتظار الصيانة", "Awaiting maintenance")}
                </p>
              </div>
              <p className="counter-num text-2xl font-extrabold">
                {stats.pending}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <div className="mb-3 flex items-center gap-3">
                <Wrench
                  className="h-5 w-5 text-[var(--counter-navy)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold">
                  {text("في الصيانة", "In maintenance")}
                </p>
              </div>
              <p className="counter-num text-2xl font-extrabold">
                {stats.inMaintenance}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <div className="mb-3 flex items-center gap-3">
                <Package
                  className="h-5 w-5 text-[var(--counter-success)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold">
                  {text("أصناف متوفرة", "Available items")}
                </p>
              </div>
              <p className="counter-num text-2xl font-extrabold">
                {stats.inStock}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <div className="mb-3 flex items-center gap-3">
                <DollarSign
                  className="h-5 w-5 text-[var(--counter-navy)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold">
                  {text("القيمة (USD)", "Purchase value (USD)")}
                </p>
              </div>
              <p className="counter-num break-words text-xl font-extrabold">
                ${stats.totalUSD.toLocaleString("en-US")}
              </p>
            </div>
            <div className="bg-[var(--counter-panel)] p-4">
              <div className="mb-3 flex items-center gap-3">
                <Banknote
                  className="h-5 w-5 text-[var(--counter-navy)]"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold">
                  {text("القيمة (IQD)", "Purchase value (IQD)")}
                </p>
              </div>
              <p className="counter-num break-words text-xl font-extrabold">
                {Math.round(stats.totalIQD).toLocaleString("en-US")}
              </p>
            </div>
          </div>
        </section>}

        <div className="pearl05-purchase-workspace">
          <section
            className="pearl05-purchase-registry"
            aria-label={text("سجل المشتريات", "Purchase register")}
            aria-busy={isLoading}
          >
            {/* Search and Filters */}
            <CounterToolbar
              label={text(
                "بحث وتصفية المشتريات",
                "Search and filter purchases"
              )}
              className="milon-v8-toolbar mb-0"
            >
              <div className="pearl05-search min-w-0 flex-1">
                <Search className="h-5 w-5" aria-hidden="true" />
                <Input
                  placeholder={text(
                    "بحث بالاسم، الموديل، IMEI...",
                    "Search name, model, IMEI…"
                  )}
                  value={searchQuery}
                  onChange={e => {
                    setSearchQuery(e.target.value);
                    setPurchasePage(1);
                  }}
                  className="h-11 ps-10"
                  aria-label={text("بحث في المشتريات", "Search purchases")}
                  aria-describedby="milon-v8-purchase-filter-scope"
                />
              </div>
              <Select
                value={typeFilter}
                onValueChange={v => {
                  setTypeFilter(v);
                  setPurchasePage(1);
                }}
              >
                <SelectTrigger
                  className="min-h-11 w-full sm:w-[160px]"
                  aria-label={text("نوع المنتج", "Product type")}
                  aria-describedby="milon-v8-purchase-filter-scope"
                >
                  <SelectValue placeholder={text("النوع", "Type")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {text("جميع الأنواع", "All types")}
                  </SelectItem>
                  <SelectItem value="phone">
                    {text("هواتف", "Phones")}
                  </SelectItem>
                  <SelectItem value="accessory">
                    {text("إكسسوارات", "Accessories")}
                  </SelectItem>
                  <SelectItem value="spare_part">
                    {text("قطع غيار", "Spare parts")}
                  </SelectItem>
                  <SelectItem value="other">{text("أخرى", "Other")}</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={statusFilter}
                onValueChange={v => {
                  setStatusFilter(v);
                  setPurchasePage(1);
                }}
              >
                <SelectTrigger
                  className="min-h-11 w-full sm:w-[170px]"
                  aria-label={text("حالة المنتج", "Product status")}
                  aria-describedby="milon-v8-purchase-filter-scope"
                >
                  <SelectValue placeholder={text("الحالة", "Status")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {text("جميع الحالات", "All statuses")}
                  </SelectItem>
                  <SelectItem value="pending_maintenance">
                    {text("بانتظار الصيانة", "Awaiting maintenance")}
                  </SelectItem>
                  <SelectItem value="in_maintenance">
                    {text("في الصيانة", "In maintenance")}
                  </SelectItem>
                  <SelectItem value="in_inventory">
                    {text("متوفر بالمخزون", "Available in inventory")}
                  </SelectItem>
                  <SelectItem value="depleted">
                    {text("نفد من المخزون", "Out of stock")}
                  </SelectItem>
                  <SelectItem value="unavailable">
                    {text("محجوز أو غير متاح", "Reserved or unavailable")}
                  </SelectItem>
                  <SelectItem value="unlinked">
                    {text(
                      "لا يوجد رصيد مخزن مرتبط",
                      "No linked inventory balance"
                    )}
                  </SelectItem>
                  <SelectItem value="review">
                    {text("الرصيد يحتاج مراجعة", "Balance needs review")}
                  </SelectItem>
                  <SelectItem value="sold">{text("مباع", "Sold")}</SelectItem>
                </SelectContent>
              </Select>
            </CounterToolbar>
            <p id="milon-v8-purchase-filter-scope" className="milon-v8-muted mb-4 text-base leading-7">
              {text(
                "النوع والحالة والترتيب ضمن الصفحة الحالية فقط. البحث يُرسل مع طلب السجل؛ الترقيم يعتمد إجمالي نتائج الطلب.",
                "Type, status and sorting apply only to the current page. Search is sent with the register request; pagination uses the request's total results."
              )}
            </p>

            {/* Purchases Table */}
            <CounterPanel
              title={text("سجل المشتريات", "Purchase register")}
              actions={
                <span className="milon-v8-muted text-base font-bold" role="status" aria-atomic="true">
                  {isLoading ? text("جارٍ التحقق من السجلات", "Verifying records") : <><bdi className="counter-num milon-v8-number" dir="ltr">{sortedPurchases.length}</bdi> {text("سجلات ظاهرة", "visible records")}</>}
                </span>
              }
              className="pearl05-registry-panel milon-v8-panel [&_.counter-panel-body]:p-0"
            >
              <p id="pearl05-stock-note" className="pearl05-register-note">
                {text(
                  "المشترى سجل تاريخي، وليس رصيداً حالياً. التوفر من رصيد المخزون المرتبط فقط؛ عدم الربط والمراجعة لا يثبتان التوفر.",
                  "Purchases are historical records, not current stock. Availability comes only from linked inventory; unlinked or review states do not confirm stock."
                )}
              </p>
              {isLoading ? <PageSkeleton stats={0} rows={5} columns={6} /> : <>
              {/* Mobile Card View */}
              <div className="md:hidden p-3 space-y-2.5">
                {sortedPurchases.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground">
                    <p>
                      {hasPurchaseFilters
                        ? text(
                            "لا توجد نتائج مطابقة في هذه الصفحة",
                            "No matching results on this page"
                          )
                        : text(
                            "لا توجد مشتريات مسجلة في هذه الصفحة",
                            "No purchases recorded on this page"
                          )}
                    </p>
                    {hasPurchaseFilters && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={resetPurchaseFilters}
                        className="counter-action-secondary mt-4 min-h-11"
                      >
                        {text("مسح الفلاتر", "Clear filters")}
                      </Button>
                    )}
                  </div>
                ) : (
                  sortedPurchases.map((purchase: any) => {
                    const priceDisplay = getPriceDisplay(purchase);
                    const isPhone = purchase.productType === "phone";
                    return (
                      <div
                        key={purchase.id}
                        className="pearl05-purchase-card border border-[var(--counter-grid)] bg-[var(--counter-panel)] p-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-base font-medium text-foreground">
                              <bdi dir="auto">{purchase.name || purchase.model || "-"}</bdi>
                              {isPhone && purchase.storage && (
                                <span className="text-[0.75rem] text-muted-foreground ms-1">
                                  ({purchase.storage})
                                </span>
                              )}
                            </p>
                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                              {getProductTypeBadge(
                                purchase.productType || "phone"
                              )}
                              {purchase.color && (
                                <span className="text-[0.75rem] text-muted-foreground">
                                  {purchase.color}
                                </span>
                              )}
                              {getPurchaseStatusBadge(purchase)}
                            </div>
                            {isPhone && purchase.imei && (
                              <p
                                className="mt-1 break-all font-mono text-base text-muted-foreground"
                                dir="ltr"
                              >
                                {purchase.imei}
                              </p>
                            )}
                            {!isPhone && (
                              <p className="pearl05-purchased-quantity">
                                {text("كمية الشراء", "Purchased quantity")}:{" "}
                                <bdi className="counter-num" dir="ltr">
                                  {purchase.quantity || 1}
                                </bdi>
                              </p>
                            )}
                          </div>
                          <div className="w-full min-w-0 text-start sm:w-auto sm:text-end">
                            <p
                              className={`milon-v8-number break-words text-base font-semibold ${priceDisplay.primaryColor}`}
                              dir="ltr"
                            >
                              {priceDisplay.primary}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/30 pt-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <bdi dir="ltr">{purchase.purchaseDate}</bdi>
                            <span aria-hidden="true">•</span>
                            {getPurchaseSourceLabel(purchase)}
                            {getPaymentBadge(purchase)}
                          </div>
                          {purchaseActions(purchase)}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Desktop Table View */}
              <p id="milon-v8-purchase-scroll-note" className="milon-v8-muted hidden px-4 py-2 text-base md:block">
                {text("يمكن تمرير الجدول أفقياً لقراءة جميع الأعمدة.", "Scroll the table horizontally to read all columns.")}
              </p>
              <div className="counter-table-wrap milon-v8-scroll hidden rounded-none border-0 md:block focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]" role="region" tabIndex={0} aria-label={text("جدول المشتريات القابل للتمرير", "Scrollable purchase table")} aria-describedby="milon-v8-purchase-scroll-note">
                <table
                  className="pearl05-purchase-table w-full"
                  aria-describedby="pearl05-stock-note milon-v8-purchase-filter-scope"
                >
                  <caption className="sr-only">{text("سجلات المشتريات الظاهرة في الصفحة الحالية، مع المورد والسعر والتوفر والإجراءات.", "Visible purchases on the current page, with supplier, price, availability and actions.")}</caption>
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" aria-sort={sortField === "purchaseDate" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("التاريخ", "Date")}
                          field="purchaseDate"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" aria-sort={sortField === "productType" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("النوع", "Type")}
                          field="productType"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" aria-sort={sortField === "supplierName" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("المورد", "Supplier")}
                          field="supplierName"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" aria-sort={sortField === "name" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("المنتج", "Product")}
                          field="name"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" aria-sort={sortField === "color" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("اللون", "Color")}
                          field="color"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" className="text-start px-4 py-4 font-semibold">
                        {text(
                          "IMEI / كمية الشراء",
                          "IMEI / purchased quantity"
                        )}
                      </th>
                      <th scope="col" aria-sort={sortField === "priceOriginal" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-start px-4 py-4">
                        <SortableHeader
                          label={text("السعر", "Price")}
                          field="priceOriginal"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th scope="col" aria-sort={sortField === "status" && sortDirection ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="text-center px-4 py-4">
                        <SortableHeader
                          label={text(
                            "الحالة / التوفر الحالي",
                            "Status / current availability"
                          )}
                          field="status"
                          currentSortField={sortField}
                          currentSortDirection={sortDirection}
                          onSort={handleSort}
                          className="justify-center"
                        />
                      </th>
                      <th scope="col" className="text-center px-4 py-4 text-[0.75rem] font-semibold text-muted-foreground uppercase tracking-wider">
                        {text("الإجراءات", "Actions")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedPurchases.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="text-center py-12 text-muted-foreground"
                        >
                          {hasPurchaseFilters
                            ? text(
                                "لا توجد نتائج مطابقة في هذه الصفحة",
                                "No matching results on this page"
                              )
                            : text(
                                "لا توجد مشتريات مسجلة في هذه الصفحة",
                                "No purchases recorded on this page"
                              )}
                          {hasPurchaseFilters && (
                            <div>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={resetPurchaseFilters}
                                className="counter-action-secondary mt-4 min-h-11"
                              >
                                {text("مسح الفلاتر", "Clear filters")}
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ) : (
                      sortedPurchases.map((purchase: any) => {
                        const priceDisplay = getPriceDisplay(purchase);
                        const isPhone = purchase.productType === "phone";
                        return (
                          <tr
                            key={purchase.id}
                            className="border-b border-[var(--counter-grid)] last:border-0 hover:bg-[var(--counter-hover)]"
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-start text-[0.875rem] tabular-nums text-foreground">
                              <bdi dir="ltr">{purchase.purchaseDate}</bdi>
                            </td>
                            <td className="px-4 py-3">
                              {getProductTypeBadge(
                                purchase.productType || "phone"
                              )}
                            </td>
                            <td className="px-4 py-3 text-[0.875rem] text-foreground">
                              <div className="flex min-w-0 flex-col items-start gap-1">
                                {getPurchaseSourceLabel(purchase)}
                                {getPaymentBadge(purchase)}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="text-[0.875rem] font-medium text-foreground">
                                <bdi dir="auto">{purchase.name || purchase.model || "-"}</bdi>
                              </span>
                              {isPhone && purchase.storage && (
                                <span className="text-[0.75rem] text-muted-foreground ms-1">
                                  {" "}
                                  ({purchase.storage})
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-[0.875rem] text-foreground">
                              {purchase.color || "-"}
                            </td>
                            <td className="px-4 py-3">
                              {isPhone ? (
                                <span
                                  className="text-[0.8125rem] font-mono text-muted-foreground"
                                  dir="ltr"
                                >
                                  {purchase.imei || "-"}
                                </span>
                              ) : (
                                <span className="text-[0.875rem] font-medium text-foreground">
                                  ×{purchase.quantity || 1}
                                </span>
                              )}
                            </td>
                            <td
                              className={`px-4 py-3 text-start text-[0.875rem] font-medium ${priceDisplay.primaryColor}`}
                            >
                              <bdi dir="ltr">{priceDisplay.primary}</bdi>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {getPurchaseStatusBadge(purchase)}
                            </td>
                            <td className="px-4 py-3">
                              {purchaseActions(purchase)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              </>}
            </CounterPanel>

            {/* Pagination */}
            {!isLoading && purchasePagination && purchasePagination.totalPages > 1 && (
              <div className="mt-6 flex justify-center">
                <PurchasePagination
                  pagination={purchasePagination}
                  onPageChange={setPurchasePage}
                />
              </div>
            )}
          </section>
          <aside
            className="pearl05-supplier-context"
            aria-label={text("دليل الموردين", "Supplier directory")}
          >
            <CounterPanel
              title={text("دليل الموردين", "Supplier directory")}
              className="milon-v8-panel"
              actions={
                <span className="pearl05-muted">
                  <bdi className="counter-num">{suppliers.length}</bdi>{" "}
                  {text("مورد", "suppliers")}
                </span>
              }
            >
              <div className="pearl05-search">
                <Search className="size-5" aria-hidden="true" />
                <Input
                  value={supplierDirectorySearch}
                  onChange={e => setSupplierDirectorySearch(e.target.value)}
                  aria-label={text(
                    "البحث في دليل الموردين",
                    "Search supplier directory"
                  )}
                  placeholder={text(
                    "اسم المورد أو الاتصال...",
                    "Supplier name or contact…"
                  )}
                />
              </div>
              <div className="pearl05-context-list">
                {suppliers
                  .filter((supplier: any) => {
                    const query = supplierDirectorySearch.trim().toLowerCase();
                    return (
                      !query ||
                      [
                        supplier.name,
                        supplier.phone,
                        supplier.email,
                        supplier.address,
                      ].some(value =>
                        String(value || "")
                          .toLowerCase()
                          .includes(query)
                      )
                    );
                  })
                  .map((supplier: any) => (
                    <div key={supplier.id} className="pearl05-context-supplier">
                      <div>
                        <strong><bdi dir="auto">{supplier.name}</bdi></strong>
                        <p className="pearl05-muted">
                          {text("عملة المورد", "Supplier currency")}: {" "}
                          <bdi dir="ltr">
                            {supplier.preferredCurrency || "USD"}
                          </bdi>
                        </p>
                        {advanceSummary(supplier.id)}
                        {documents.supplierAction(supplier) && <Button type="button" variant="ghost"
                          onClick={() => documents.supplierAction(supplier)?.onSelect()}>
                          {text("سلفة المورد وكشفها", "Supplier advance and statement")}
                        </Button>}
                      </div>
                      {canReadPayments && <Button type="button" variant="ghost" size="icon"
                        className="counter-action-secondary size-11"
                        aria-label={`${text("سجل الدفعات", "Payment history")} ${supplier.name}`}
                        onClick={event => { if (canReadPayments) { stockPopupOpenerRef.current = event.currentTarget; setShowPaymentHistory(supplier.id); } }}>
                        <History className="size-4" aria-hidden="true" />
                      </Button>}
                      {canManageSuppliers && (                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="counter-action-secondary size-11"
                        onClick={() => handleEditSupplier(supplier)}
                        aria-label={`${text("تعديل المورد", "Edit supplier")} ${supplier.name}`}
                      >
                        <Edit className="size-4" aria-hidden="true" />
                      </Button>)}
                    </div>
                  ))}
                {(suppliers.length === 0 ||
                  (supplierDirectorySearch.trim() &&
                    !suppliers.some((supplier: any) =>
                      [
                        supplier.name,
                        supplier.phone,
                        supplier.email,
                        supplier.address,
                      ].some(value =>
                        String(value || "")
                          .toLowerCase()
                          .includes(
                            supplierDirectorySearch.trim().toLowerCase()
                          )
                      )
                    ))) && (
                  <p className="pearl05-context-empty">
                    {text("لا توجد نتائج للموردين", "No matching suppliers")}
                  </p>
                )}
              </div>
              <p className="pearl05-register-note">
                {text(
                  "دفعة المورد إجراء مستقل بالعملة التي تختارها؛ لا تجمع IQD وUSD.",
                  "Supplier settlement is a separate action in the currency you select; IQD and USD are never combined."
                )}
              </p>
            </CounterPanel>
          </aside>
        </div>

        {/* Delete Purchase Confirmation */}
        <AlertDialog open={canManagePurchases && !!deleteId} onOpenChange={open => {
          if (!open && !deleteInFlight.current && !deletePurchase.isPending) setDeleteId(null);
        }}>
          <AlertDialogContent
            onEscapeKeyDown={event => { if (deleteInFlight.current || deletePurchase.isPending) event.preventDefault(); }}
            onCloseAutoFocus={event => { event.preventDefault(); deleteOpenerRef.current?.focus(); }}
            className="pearl05 pearl05-modal max-h-[90dvh] overflow-y-auto"
            dir={isRtl ? "rtl" : "ltr"}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {text("حذف المنتج", "Delete product")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {text(
                  "هل أنت متأكد من حذف هذا المنتج؟ استخدم الحذف لإدخال خاطئ فقط، وليس لإرجاع شراء صحيح أو إنقاص جزء من المخزون. يتحقق الخادم من الروابط قبل تعديل رصيد المورد.",
                  "Are you sure you want to delete this product? Delete only an incorrect entry, not a valid purchase return or a partial stock reduction. The server checks protected links before adjusting the supplier balance."
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteTarget && <div className="break-words rounded-lg border p-3 text-sm">
              <strong><bdi dir="auto">{deleteTarget.name || deleteTarget.model || text("منتج", "Product")}</bdi></strong>
              <p>{text("الكمية بالكامل:", "Entire quantity:")} <bdi>{deleteTarget.quantity}</bdi></p>
              {hasDeleteSnapshot && <p>{text("الإجمالي بعملة الشراء:", "Total in purchase currency:")} <bdi dir="ltr">{(Number(expectedUnitPrice) * expectedQuantity).toLocaleString("en-US", { maximumFractionDigits: 2 })} {expectedCurrency}</bdi></p>}
              <p><bdi dir="ltr" className="break-all">{deleteId}</bdi></p>
            </div>}
            <p className="text-sm text-muted-foreground">{text(
              "إذا كانت للشراء دفعة مسجلة، راجع سجل الدفعات أولاً. اعكس الدفعة فقط إذا كانت خاطئة فعلاً؛ لا تعكس دفعة صحيحة لمجرد حذف الشراء. لا ينفّذ هذا الحوار أي عكس للدفعات.",
              "If this purchase has a recorded payment, review payment history first. Reverse a payment only if it is actually wrong; do not reverse a valid payment just to delete the purchase. This dialog does not reverse payments."
            )}</p>
            <div>
              <Label htmlFor="supplier-purchase-delete-reason">{text("سبب الحذف *", "Deletion reason *")}</Label>
              <Input id="supplier-purchase-delete-reason" value={deleteReason} maxLength={300}
                disabled={deleteBusy || deletePurchase.isPending} onChange={event => setDeleteReason(event.target.value)}
                aria-describedby="supplier-purchase-delete-reason-help" />
              <p id="supplier-purchase-delete-reason-help" className="text-xs text-muted-foreground">{text("أدخل سبباً من 3 إلى 300 حرف.", "Enter a reason of 3–300 characters.")}</p>
            </div>
            {!hasDeleteSnapshot && <p role="alert" className="text-sm text-destructive">{text("تعذر التحقق من تفاصيل الشراء؛ ألغِ الحوار وحدّث السجل قبل الحذف.", "Unable to verify purchase details; cancel and refresh the register before deleting.")}</p>}
            {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy || deletePurchase.isPending}>{text("إلغاء", "Cancel")}</AlertDialogCancel>
              <Button type="button"
                disabled={deleteBusy || deletePurchase.isPending || isLoading || hasPrimaryError || !hasDeleteSnapshot || deleteReason.trim().length < 3 || deleteReason.trim().length > 300}
                onClick={confirmPurchaseDelete}
                className="bg-[#9C3542] hover:bg-[#9C3542]"
              >
                {deleteBusy || deletePurchase.isPending ? text("جارٍ الحذف…", "Deleting…") : text("حذف", "Delete")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CounterPage>
      <ModalPortal>
        {/* Edit Price Modal */}
        <StockDialog open={canManagePurchases && Boolean(editingPurchase)} onClose={() => { if (!correctionUnconfirmed) { setEditingPurchase(null); setCorrectionReason(""); } }}
          restoreFocusTo={() => stockPopupOpenerRef.current} busy={updatePurchase.isPending || correctionUnconfirmed} titleId="pearl05-edit-price-title" dir={isRtl ? "rtl" : "ltr"}
          className="pearl05 pearl05-modal workspace-v7 counter-system bg-[var(--counter-panel)] rounded-xl shadow-none w-full max-w-xl max-h-[85vh] overflow-y-auto border border-[var(--counter-line)]">
          {editingPurchase && (<>
                <div className="p-5 border-b border-border">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--counter-selected)] flex items-center justify-center">
                        <Edit className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <div>
                        <h3
                          id="pearl05-edit-price-title"
                          className="text-lg font-bold text-foreground"
                        >
                          {text("تعديل الأسعار", "Edit prices")}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {editingPurchase.name || editingPurchase.model}{" "}
                          {editingPurchase.color &&
                            `- ${editingPurchase.color}`}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-xl"
                      aria-label={text(
                        "إغلاق تعديل الأسعار",
                        "Close price editor"
                      )}
                      onClick={() => {
                        if (!updatePurchase.isPending && !correctionUnconfirmed) { setEditingPurchase(null); setCorrectionReason(""); }
                        playPageFlipCloseSound();
                      }}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>
                <form
                  className="p-6 space-y-5"
                  onSubmit={e => {
                    e.preventDefault();
                    if (!stockGrantRef.current.purchases || isLoading || hasPrimaryError || updatePurchase.isPending || correctionInFlight.current) return;
                    correctionInFlight.current = true;
                    correctionOperationKey.current ??= crypto.randomUUID();
                    correctionPayload.current ??= {
                      id: editingPurchase.id,
                      requestId: correctionOperationKey.current,
                      expectedCorrectionCount: editingPurchase.correctionCount || 0,
                      correctionReason: correctionReason.trim() || undefined,
                      correctionDate,
                      data: {
                        priceOriginal: editPriceForm.priceOriginal,
                        purchaseCurrency: editPriceForm.purchaseCurrency,
                        salePriceDinar: editPriceForm.salePriceDinar,
                      },
                    };
                    updatePurchase.mutate(correctionPayload.current);
                  }}
                >
                  <div>
                    {correctionUnconfirmed && <p role="alert">{text("نتيجة التصحيح غير مؤكدة. أكّد نفس الطلب فقط؛ لا تغيّر قيمه ولا تسجّل تصحيحاً جديداً.", "Correction outcome is unconfirmed. Confirm the same request only; do not change its values or create another correction.")}</p>}
                    <p className="text-sm text-muted-foreground">{text("يحفظ أصل الشراء. فرق السعر يظهر بتاريخ التصحيح ولا يعيد حساب ربح المبيعات السابقة. تحويل العملة غير مدعوم هنا.", "The original purchase is preserved. The dated price difference does not recalculate historical sales profit. Currency conversion is not supported here.")}</p>
                    <Label htmlFor="supplier-correction-reason">{text("سبب تصحيح السعر أو العملة", "Price or currency correction reason")}</Label>
                    <Input id="supplier-correction-reason" disabled={correctionUnconfirmed || updatePurchase.isPending} value={correctionReason} maxLength={500} onChange={event => setCorrectionReason(event.target.value)} />
                    <Label htmlFor="supplier-correction-date">{text("تاريخ التصحيح", "Correction date")}</Label>
                    <Input id="supplier-correction-date" disabled={correctionUnconfirmed || updatePurchase.isPending} type="date" value={correctionDate} onChange={event => setCorrectionDate(event.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="milon-v8-edit-purchase-currency" className="text-[0.8125rem] font-medium text-muted-foreground mb-2 block">
                      {text("عملة الشراء", "Purchase currency")}
                    </Label>
                    <Select
                      disabled
                      value={editPriceForm.purchaseCurrency}
                      onValueChange={v =>
                        setEditPriceForm({
                          ...editPriceForm,
                          purchaseCurrency: v as "USD" | "IQD",
                        })
                      }
                    >
                      <SelectTrigger id="milon-v8-edit-purchase-currency" className="h-12 bg-background border-0 rounded-xl">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="USD">
                          {text("دولار (USD)", "US dollar (USD)")}
                        </SelectItem>
                        <SelectItem value="IQD">
                          {text("دينار (IQD)", "Iraqi dinar (IQD)")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="milon-v8-edit-purchase-price" className="text-[0.8125rem] font-medium text-muted-foreground mb-2 block">
                      {text("سعر الشراء للوحدة (", "Unit purchase price (")}
                      {editPriceForm.purchaseCurrency === "USD" ? "$" : "IQD"})
                    </Label>
                    <Input
                      id="milon-v8-edit-purchase-price"
                      disabled={Boolean(editingPurchase.customerPurchase) || correctionUnconfirmed || updatePurchase.isPending}
                      type="number"
                      min="0"
                      step="any"
                      value={editPriceForm.priceOriginal || ""}
                      onChange={e =>
                        setEditPriceForm({
                          ...editPriceForm,
                          priceOriginal: Number(e.target.value),
                        })
                      }
                      className="h-12 bg-background border-0 rounded-xl text-[0.9375rem] font-mono"
                      placeholder="0"
                    />
                  </div>
                  {editingPurchase.customerPurchase && (
                    <p className="text-xs text-muted-foreground" role="note">
                      {text("ثمن جهاز الزبون مدفوع أو مسجل ديناً؛ لتغييره ألغِ الشراء وسجّله من جديد. يمكنك تعديل سعر البيع فقط.", "The customer device price was paid or recorded as payable; void and re-record to change it. Only the sale price can be edited.")}
                    </p>
                  )}
                  <div>
                    <Label htmlFor="milon-v8-edit-sale-price" className="text-[0.8125rem] font-medium text-muted-foreground mb-2 block">
                      {text("سعر البيع (دينار)", "Sale price (IQD)")}
                    </Label>
                    <Input
                      id="milon-v8-edit-sale-price"
                      disabled={correctionUnconfirmed || updatePurchase.isPending}
                      type="number"
                      min="0"
                      step="any"
                      value={editPriceForm.salePriceDinar || ""}
                      onChange={e =>
                        setEditPriceForm({
                          ...editPriceForm,
                          salePriceDinar: Number(e.target.value),
                        })
                      }
                      className="h-12 bg-background border-0 rounded-xl text-[0.9375rem] font-mono"
                      placeholder="0"
                    />
                  </div>
                  <div className="flex gap-3 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={correctionUnconfirmed || updatePurchase.isPending}
                      onClick={() => {
                        if (!updatePurchase.isPending && !correctionUnconfirmed) { setEditingPurchase(null); setCorrectionReason(""); }
                        playPageFlipCloseSound();
                      }}
                      className="counter-action-secondary flex-1 h-12"
                    >
                      {text("إلغاء", "Cancel")}
                    </Button>
                    <Button
                      type="submit"
                      className="flex-1 h-12 counter-action-primary rounded-xl"
                      disabled={updatePurchase.isPending}
                    >
                      {updatePurchase.isPending
                        ? text("جاري التحديث...", "Updating…")
                        : correctionUnconfirmed ? text("تأكيد نتيجة نفس التصحيح", "Confirm same correction result") : text("حفظ التعديل", "Save changes")}
                    </Button>
                  </div>
                </form>
          </>)}
        </StockDialog>

        {/* Send to Maintenance Modal */}
        <StockDialog open={canManagePurchases && Boolean(sendToMaintenanceId)} onClose={requestMaintenanceClose}
          restoreFocusTo={() => stockPopupOpenerRef.current} busy={maintenanceBusy} titleId="pearl05-maintenance-title" dir={isRtl ? "rtl" : "ltr"}
          className="pearl05 pearl05-modal workspace-v7 counter-system bg-[var(--counter-panel)] rounded-xl shadow-none w-full max-w-xl max-h-[85vh] overflow-y-auto border border-[var(--counter-line)]">
          {sendToMaintenanceId && (<>
                <div className="p-6 border-b border-border">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--counter-selected)] flex items-center justify-center">
                        <Wrench className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <h2
                        id="pearl05-maintenance-title"
                        className="text-lg font-semibold text-foreground"
                      >
                        {text("إرسال للصيانة", "Send to maintenance")}
                      </h2>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={text(
                        "إغلاق نافذة الإرسال للصيانة",
                        "Close maintenance dialog"
                      )}
                      onClick={requestMaintenanceClose}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>

                <div className="p-6 space-y-4">
                  <div>
                    <Label htmlFor="pearl05-maintenance-date">
                      {text("تاريخ الصيانة", "Maintenance date")}
                    </Label>
                    <Input
                      id="pearl05-maintenance-date"
                      type="date"
                      value={maintenanceForm.maintenanceDate}
                      onChange={e =>
                        setMaintenanceForm({
                          ...maintenanceForm,
                          maintenanceDate: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="pearl05-maintenance-description">
                      {text("وصف المشكلة", "Issue description")}
                    </Label>
                    <Input
                      id="pearl05-maintenance-description"
                      value={maintenanceForm.description}
                      onChange={e =>
                        setMaintenanceForm({
                          ...maintenanceForm,
                          description: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      placeholder={text(
                        "وصف المشكلة أو الصيانة المطلوبة...",
                        "Describe the issue or required maintenance…"
                      )}
                    />
                  </div>
                  <div>
                    <Label htmlFor="purchase-maintenance-technician">
                      {text("الفني المكلّف", "Assigned technician")}
                    </Label>
                    {techniciansError && (
                      <OperationalQueryState
                        kind="error"
                        compact
                        title={text(
                          "تعذر تحميل قائمة الفنيين",
                          "Unable to load technicians"
                        )}
                        onRetry={() => {
                          void refetchTechnicians();
                        }}
                      />
                    )}
                    <Select
                      value={
                        maintenanceForm.technicianEmployeeId || "unassigned"
                      }
                      onValueChange={value =>
                        setMaintenanceForm({
                          ...maintenanceForm,
                          technicianEmployeeId:
                            value === "unassigned" ? "" : value,
                        })
                      }
                    >
                      <SelectTrigger
                        id="purchase-maintenance-technician"
                        disabled={
                          techniciansError ||
                          loadingTechnicians ||
                          refreshingTechnicians
                        }
                        className="h-12 mt-1"
                      >
                        <SelectValue
                          placeholder={text("غير مكلّف", "Unassigned")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">
                          {text("غير مكلّف", "Unassigned")}
                        </SelectItem>
                        {technicians.map(employee => (
                          <SelectItem key={employee.id} value={employee.id}>
                            {employee.name}
                            {employee.jobTitle ? ` — ${employee.jobTitle}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="purchase-maintenance-priority">
                      {text("أولوية الطابور", "Queue priority")}
                    </Label>
                    <Select
                      value={maintenanceForm.priority}
                      onValueChange={(
                        value: "low" | "normal" | "high" | "urgent"
                      ) =>
                        setMaintenanceForm({
                          ...maintenanceForm,
                          priority: value,
                        })
                      }
                    >
                      <SelectTrigger
                        id="purchase-maintenance-priority"
                        className="h-12 mt-1"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="low">
                          {text("منخفضة", "Low")}
                        </SelectItem>
                        <SelectItem value="normal">
                          {text("اعتيادية", "Normal")}
                        </SelectItem>
                        <SelectItem value="high">
                          {text("عالية", "High")}
                        </SelectItem>
                        <SelectItem value="urgent">
                          {text("عاجلة", "Urgent")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-3 pt-4">
                    <Button
                      variant="outline"
                      onClick={requestMaintenanceClose}
                      className="counter-action-secondary flex-1 h-12"
                    >
                      {text("إلغاء", "Cancel")}
                    </Button>
                    <Button
                      onClick={handleSendToMaintenance}
                      className="flex-1 h-12 counter-action-primary rounded-xl"
                      disabled={
                        maintenanceBusy || isLoading || hasPrimaryError ||
                        techniciansError ||
                        loadingTechnicians ||
                        refreshingTechnicians
                      }
                    >
                      {text("إرسال للصيانة", "Send to maintenance")}
                    </Button>
                  </div>
                </div>
          </>)}
        </StockDialog>

        {/* Add/Edit Supplier Form Modal */}
        <Dialog open={canManageSuppliers && showSupplierForm} onOpenChange={open => { if (!open) requestSupplierClose(); }}>
          <DialogContent data-milon-page="SupplierPurchases" className="pearl05 pearl05-modal milon-v8-panel workspace-v7 workspace-v7-dialog workspace-v7-supplier-dialog counter-system" showCloseButton={false}
            aria-labelledby="pearl05-inline-supplier-title" aria-describedby="v7-supplier-description" dir={isRtl ? "rtl" : "ltr"}
            onOpenAutoFocus={() => { supplierReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
            onCloseAutoFocus={event => { if (supplierReturnFocus.current?.isConnected) { event.preventDefault(); supplierReturnFocus.current.focus({ preventScroll: true }); } }}
            onEscapeKeyDown={event => { if (supplierCloseBlocked) event.preventDefault(); }}
            onPointerDownOutside={event => event.preventDefault()}>
                <div className="p-5 border-b border-border">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--counter-selected)] flex items-center justify-center">
                        <Building2 className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <div>
                        <DialogTitle
                          id="pearl05-inline-supplier-title"
                          className="text-lg font-bold text-foreground"
                        >
                          {editingSupplier
                            ? text("تعديل المورد", "Edit supplier")
                            : text("إضافة مورد جديد", "Add new supplier")}
                        </DialogTitle>
                        <DialogDescription id="v7-supplier-description" className="text-muted-foreground">
                          {text("بيانات المورد الأساسية", "Supplier details")}
                        </DialogDescription>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-xl"
                      disabled={supplierCloseBlocked}
                      aria-label={text(
                        "إغلاق نموذج المورد",
                        "Close supplier form"
                      )}
                      onClick={requestSupplierClose}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>

                <form onSubmit={handleSupplierSubmit} className="workspace-v7-dialog-form">
                  <fieldset disabled={supplierBusy} className="workspace-v7-dialog-body milon-v8-dialog-body space-y-4">
                  <div>
                    <Label htmlFor="v7-supplier-1">{text("اسم المورد *", "Supplier name *")}</Label>
                    <Input id="v7-supplier-1"
                      value={supplierFormData.name}
                      onChange={e =>
                        setSupplierFormData({
                          ...supplierFormData,
                          name: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      placeholder={text("اسم المورد", "Supplier name")}
                      required
                    />
                  </div>

                  <div>
                    <Label id="milon-v8-supplier-currency-label">
                      {text("عملة التعامل *", "Supplier currency *")}
                    </Label>
                    <div className="flex flex-wrap gap-3 mt-2" role="radiogroup" aria-labelledby="milon-v8-supplier-currency-label">
                      <label
                        className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                          supplierFormData.preferredCurrency === "USD"
                            ? "border-[var(--milon-focus)] bg-[var(--milon-selected)]"
                            : "border-[var(--counter-line)] hover:border-[var(--milon-muted)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="preferredCurrency"
                          value="USD"
                          checked={supplierFormData.preferredCurrency === "USD"}
                          onChange={() =>
                            setSupplierFormData({
                              ...supplierFormData,
                              preferredCurrency: "USD",
                            })
                          }
                          className="sr-only"
                        />
                        <DollarSign
                          className={`w-5 h-5 ${supplierFormData.preferredCurrency === "USD" ? "text-[var(--counter-navy)]" : "text-muted-foreground"}`}
                        />
                        <span
                          className={`font-medium ${supplierFormData.preferredCurrency === "USD" ? "text-[var(--counter-navy)]" : "text-foreground/80"}`}
                        >
                          {text("دولار (USD)", "US dollar (USD)")}
                        </span>
                      </label>
                      <label
                        className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                          supplierFormData.preferredCurrency === "IQD"
                            ? "border-[var(--milon-focus)] bg-[var(--milon-selected)]"
                            : "border-[var(--counter-line)] hover:border-[var(--milon-muted)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="preferredCurrency"
                          value="IQD"
                          checked={supplierFormData.preferredCurrency === "IQD"}
                          onChange={() =>
                            setSupplierFormData({
                              ...supplierFormData,
                              preferredCurrency: "IQD",
                            })
                          }
                          className="sr-only"
                        />
                        <Banknote
                          className={`w-5 h-5 ${supplierFormData.preferredCurrency === "IQD" ? "text-[#18283E]" : "text-muted-foreground"}`}
                        />
                        <span
                          className={`font-medium ${supplierFormData.preferredCurrency === "IQD" ? "text-[var(--counter-navy)]" : "text-foreground/80"}`}
                        >
                          {text("دينار (IQD)", "Iraqi dinar (IQD)")}
                        </span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="v7-supplier-2">{text("رقم الهاتف", "Phone number")}</Label>
                    <Input id="v7-supplier-2"
                      value={supplierFormData.phone}
                      onChange={e =>
                        setSupplierFormData({
                          ...supplierFormData,
                          phone: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      dir="ltr"
                      placeholder="07xxxxxxxxx"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v7-supplier-email">{text("البريد الإلكتروني", "Email")}</Label>
                    <Input id="v7-supplier-email" type="email" value={supplierFormData.email} onChange={event => setSupplierFormData({ ...supplierFormData, email: event.target.value })} dir="ltr" />
                  </div>
                  <div>
                    <Label htmlFor="v7-supplier-3">{text("العنوان", "Address")}</Label>
                    <Input id="v7-supplier-3"
                      value={supplierFormData.address}
                      onChange={e =>
                        setSupplierFormData({
                          ...supplierFormData,
                          address: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      placeholder={text("العنوان", "Address")}
                    />
                  </div>
                  <div>
                    <Label htmlFor="v7-supplier-4">{text("ملاحظات", "Notes")}</Label>
                    <Input id="v7-supplier-4"
                      value={supplierFormData.notes}
                      onChange={e =>
                        setSupplierFormData({
                          ...supplierFormData,
                          notes: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      placeholder={text(
                        "ملاحظات إضافية...",
                        "Additional notes…"
                      )}
                    />
                  </div>

                  </fieldset>
                  <div className="workspace-v7-dialog-footer milon-v8-dialog-footer flex gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={requestSupplierClose}
                      className="counter-action-secondary flex-1 h-12"
                    >
                      {text("إلغاء", "Cancel")}
                    </Button>
                    <Button
                      type="submit"
                      className="flex-1 h-12 counter-action-primary rounded-xl"
                      disabled={
                        supplierBusy
                      }
                    >
                      {editingSupplier
                        ? text("تحديث", "Update")
                        : text("إضافة", "Add")}
                    </Button>
                  </div>
                </form>
          </DialogContent>
        </Dialog>

        {/* Payment Form Modal */}
        <StockDialog open={canManagePurchases && Boolean(showPaymentForm)} onClose={requestPaymentClose}
          restoreFocusTo={() => stockPopupOpenerRef.current} busy={createPayment.isPending} titleId="pearl05-payment-title" dir={isRtl ? "rtl" : "ltr"}
          className="xm-financial-dialog pearl05 pearl05-modal workspace-v7 counter-system bg-[var(--counter-panel)] rounded-xl shadow-none w-full max-w-xl border border-[var(--counter-line)]">
          {showPaymentForm && (
            <form onSubmit={handlePaymentSubmit} className="xm-financial-form">
              <FinancialFormLayout header={
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[#F5F6F8] flex items-center justify-center">
                        <CreditCard className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <div>
                        <h2
                          id="pearl05-payment-title"
                          tabIndex={-1}
                          className="text-lg font-semibold text-foreground"
                        >
                          {text("تسجيل دفعة", "Record payment")}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          {suppliers.find(
                            (s: any) => s.id === paymentSupplierId
                          )?.name ||
                            text(
                              "اختر المورد ثم سجل الدفعة",
                              "Select a supplier, then record payment"
                            )}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={text(
                        "إغلاق نموذج الدفعة",
                        "Close payment form"
                      )}
                      type="button"
                      onClick={requestPaymentClose}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>
              } summary={
                <div>
                  <Label htmlFor="supplier-payment-amount">
                    {text("المبلغ", "Amount")} · <bdi dir="ltr">{paymentFormData.paymentCurrency}</bdi> *
                  </Label>
                  <Input
                    id="supplier-payment-amount"
                    name="amountOriginal"
                    type="number"
                    dir="ltr"
                    disabled={createPayment.isPending || paymentUnresolved}
                    step={paymentFormData.paymentCurrency === "IQD" ? "1" : "0.01"}
                    min={paymentFormData.paymentCurrency === "IQD" ? "1" : "0.01"}
                    value={paymentFormData.amountOriginal || ""}
                    onChange={e => setPaymentFormData({ ...paymentFormData, amountOriginal: Number(e.target.value) })}
                    className="h-12 text-base"
                    placeholder={paymentFormData.paymentCurrency === "IQD" ? "0" : "0.00"}
                    max={selectedPaymentSupplier && Number.isFinite(outstanding)
                      ? Math.max(0, Math.min(outstanding, paymentFormData.paymentCurrency === "IQD" ? 9_999_999_999.99 : 99_999_999.99))
                      : undefined}
                  />
                </div>
              } actions={
                <>
                  <Button type="button" variant="outline" onClick={requestPaymentClose} className="counter-action-secondary">
                    {text("إلغاء", "Cancel")}
                  </Button>
                  <Button type="submit" className="rounded-xl counter-action-primary"
                    disabled={
                      createPayment.isPending || paymentsError || loadingPayments || refreshingPayments || !paymentSupplierId || paymentFormData.amountOriginal <= 0 ||
                      paymentUnresolved || isLoading || hasPrimaryError ||
                      !selectedPaymentSupplier || !paymentAmountValid || !Number.isFinite(outstanding) || paymentFormData.amountOriginal > outstanding ||
                      (paymentFormData.paymentMethod === "bank_transfer" && paymentFormData.reference.trim().length < 3)
                    }
                  >
                    {createPayment.isPending ? text("جاري الحفظ...", "Saving…") : text("تسجيل الدفعة", "Record payment")}
                  </Button>
                </>
              }>
                  {paymentUnresolved && (
                    <div role="alert" className="rounded-xl border border-border p-4 space-y-2">
                      <p>{text("نتيجة السداد غير معروفة. لا تكرر الدفع؛ راجع سجل الدفعات وكشف المورد قبل أي سداد جديد.", "Payment outcome is unknown. Do not repeat payment; review payment history and the supplier statement before any new settlement.")}</p>
                      <p>{text("مفتاح العملية:", "Operation key:")} <bdi dir="ltr" data-supplier-payment-operation-key>{paymentOperationKey.current}</bdi></p>
                      <Button type="button" variant="outline" onClick={() => { void refetchPayments(); void refetchSuppliers(); }}>
                        {text("تحديث السجل والأرصدة", "Refresh history and balances")}
                      </Button>
                    </div>
                  )}
                  <fieldset disabled={createPayment.isPending || paymentUnresolved} className="min-w-0 space-y-4">
                  {(() => {
                    const supplier = suppliers.find(
                      (s: any) => s.id === paymentSupplierId
                    );

                    return supplier ? (
                      <div className="bg-[var(--counter-bar)] p-4 rounded-xl space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">
                            {text("عملة السداد:", "Payment currency:")}
                          </span>
                          <bdi dir="ltr" className="font-bold">{paymentFormData.paymentCurrency}</bdi>
                        </div>
                        {(["IQD", "USD"] as const).map(currency => (
                          <div key={currency} className="flex justify-between text-sm border-t pt-2" data-supplier-payment-balance={currency}>
                            <span className="text-muted-foreground">{text("الرصيد المستحق:", "Outstanding balance:")} <bdi dir="ltr">{currency}</bdi></span>
                            <bdi dir="ltr" className="font-bold text-[#9C3542]">{Number((currency === "IQD" ? supplier.balanceIQD : supplier.balanceUSD) ?? 0).toLocaleString("en-US", { maximumFractionDigits: currency === "IQD" ? 0 : 2 })} {currency}</bdi>
                          </div>
                        ))}
                        {advanceSummary(supplier.id)}
                        <p className="text-xs text-muted-foreground">{text("كل عملة تُسدد من رصيدها فقط، دون تحويل أو تغيير تفضيل المورد.", "Each currency settles only its own balance, without conversion or changing the supplier preference.")}</p>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                        {text(
                          "اختر مورداً لعرض رصيده المستحق قبل التسديد.",
                          "Select a supplier to review the outstanding balance before settlement."
                        )}
                      </div>
                    );
                  })()}

                  <div>
                    <Label htmlFor="supplier-payment-supplier">
                      {text("المورد *", "Supplier *")}
                    </Label>
                    <Select
                      disabled={createPayment.isPending || paymentUnresolved}
                      value={paymentSupplierId || undefined}
                      onValueChange={supplierId => {
                        if (paymentUnresolved || paymentInFlight.current) return;
                        const supplier = suppliers.find(
                          (item: any) => item.id === supplierId
                        );
                        setPaymentSupplierId(supplierId);
                        setPaymentFormData(current => ({
                          ...current,
                          paymentCurrency:
                            supplier?.preferredCurrency === "IQD"
                              ? "IQD"
                              : "USD",
                          amountOriginal: 0,
                        }));
                      }}
                    >
                      <SelectTrigger
                        id="supplier-payment-supplier"
                        name="supplierId"
                        className="h-12 mt-1"
                      >
                        <SelectValue
                          placeholder={text("اختر المورد", "Select supplier")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {suppliers.map((supplier: any) => (
                          <SelectItem key={supplier.id} value={supplier.id}>
                            {supplier.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="supplier-payment-currency">{text("عملة السداد *", "Payment currency *")}</Label>
                    <Select disabled={createPayment.isPending || paymentUnresolved} value={paymentFormData.paymentCurrency} onValueChange={(paymentCurrency: "IQD" | "USD") => {
                      if (paymentUnresolved || paymentInFlight.current) return;
                      setPaymentFormData(current => ({ ...current, paymentCurrency, amountOriginal: 0 }));
                    }}>
                      <SelectTrigger id="supplier-payment-currency" name="paymentCurrency" className="h-12 mt-1"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="IQD">{text("دينار (IQD)", "Iraqi dinar (IQD)")}</SelectItem>
                        <SelectItem value="USD">{text("دولار (USD)", "US dollar (USD)")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="supplier-payment-date">
                      {text("تاريخ الدفع", "Payment date")}
                    </Label>
                    <Input
                      id="supplier-payment-date"
                      name="paymentDate"
                      type="date"
                      value={paymentFormData.paymentDate}
                      onChange={e =>
                        setPaymentFormData({
                          ...paymentFormData,
                          paymentDate: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                    />
                  </div>

                  <div>
                    <Label htmlFor="supplier-payment-method">
                      {text("طريقة الدفع *", "Payment method *")}
                    </Label>
                    <Select
                      disabled={createPayment.isPending || paymentUnresolved}
                      value={paymentFormData.paymentMethod}
                      onValueChange={(
                        paymentMethod: "cash" | "bank_transfer"
                      ) =>
                        setPaymentFormData({
                          ...paymentFormData,
                          paymentMethod,
                          reference:
                            paymentMethod === "cash"
                              ? ""
                              : paymentFormData.reference,
                        })
                      }
                    >
                      <SelectTrigger
                        id="supplier-payment-method"
                        name="paymentMethod"
                        className="h-12 mt-1"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cash">
                          {text("نقد من القاصة", "Cash from safe")}
                        </SelectItem>
                        <SelectItem value="bank_transfer">
                          {text("تحويل بنكي", "Bank transfer")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {paymentFormData.paymentMethod === "bank_transfer" && <p role="note">{text("يوثق هذا المسار مرجع التحويل وذمة المورد فقط، ولا يدير رصيد حساب بنكي محدد. القاصة النقدية لا تتأثر.", "This workflow records the transfer reference and supplier payable only, not a specific bank account balance. Physical till cash is unaffected.")}</p>}
                  {paymentFormData.paymentMethod === "bank_transfer" && (
                    <div>
                      <Label htmlFor="supplier-payment-reference">
                        {text(
                          "مرجع التحويل البنكي *",
                          "Bank transfer reference *"
                        )}
                      </Label>
                      <Input
                        id="supplier-payment-reference"
                        name="reference"
                        value={paymentFormData.reference}
                        onChange={e =>
                          setPaymentFormData({
                            ...paymentFormData,
                            reference: e.target.value,
                          })
                        }
                        className="h-12 mt-1"
                        placeholder={text(
                          "رقم الحوالة أو العملية",
                          "Transfer or transaction reference"
                        )}
                      />
                    </div>
                  )}

                  <div>
                  {bankEnabled && <BankDocumentControl enabled disabled={createPayment.isPending} currency={paymentFormData.paymentCurrency} paymentMethod={paymentFormData.paymentMethod} value={supplierPaymentBank} onChange={setSupplierPaymentBank} required />}
                    <Label htmlFor="supplier-payment-notes">
                      {text("ملاحظات", "Notes")}
                    </Label>
                    <Input
                      id="supplier-payment-notes"
                      name="notes"
                      value={paymentFormData.notes}
                      onChange={e =>
                        setPaymentFormData({
                          ...paymentFormData,
                          notes: e.target.value,
                        })
                      }
                      className="h-12 mt-1"
                      placeholder={text(
                        "ملاحظات اختيارية...",
                        "Optional notes…"
                      )}
                    />
                  </div>

                  </fieldset>
              </FinancialFormLayout>
            </form>
          )}
        </StockDialog>

        {/* Payment History Modal */}
        <StockDialog open={canReadPayments && Boolean(showPaymentHistory)} onClose={() => setShowPaymentHistory(null)}
          restoreFocusTo={() => stockPopupOpenerRef.current} busy={false} titleId="pearl05-history-title" dir={isRtl ? "rtl" : "ltr"}
          className="pearl05 pearl05-modal workspace-v7 counter-system bg-[var(--counter-panel)] rounded-xl shadow-none w-full max-w-xl max-h-[80vh] overflow-hidden border border-[var(--counter-line)]">
          {showPaymentHistory && (<>
                <div className="p-6 border-b border-border">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--counter-selected)] flex items-center justify-center">
                        <History className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <div>
                        <h2
                          id="pearl05-history-title"
                          className="text-lg font-semibold text-foreground"
                        >
                          {text("سجل الدفعات", "Payment history")}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          {
                            suppliers.find(
                              (s: any) => s.id === showPaymentHistory
                            )?.name
                          }
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={text(
                        "إغلاق سجل الدفعات",
                        "Close payment history"
                      )}
                      onClick={() => setShowPaymentHistory(null)}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>

                <div className="p-6 overflow-y-auto max-h-[60vh]">
                  {advanceSummary(showPaymentHistory)}
                  {documents.advancesEnabled && <p className="text-sm text-muted-foreground">{text("هذه قائمة دفعات الشراء؛ أصول السلف وردودها مستقلة في إجراء سلفة المورد، ولا تُحسب صرفاً جديداً عند التخصيص.", "This list contains purchase payments. Advance sources and refunds have a separate supplier-advance history; allocation is not new cash.")}</p>}
                  {paymentsError ? (
                    <OperationalQueryState
                      kind="error"
                      compact
                      title={text(
                        "تعذر تحميل دفعات المورد",
                        "Unable to load supplier payments"
                      )}
                      onRetry={() => {
                        void refetchPayments();
                      }}
                    />
                  ) : loadingPayments || refreshingPayments ? (
                    <OperationalQueryState
                      kind="loading"
                      compact
                      title={text(
                        "جارٍ التحقق من دفعات المورد",
                        "Verifying supplier payments"
                      )}
                    />
                  ) : getSupplierPayments(showPaymentHistory).length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground">
                      <CreditCard className="w-12 h-12 mx-auto mb-4 opacity-50" />
                      <p>
                        {text("لا توجد دفعات مسجلة", "No payments recorded")}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {getSupplierPayments(showPaymentHistory).map(
                        (payment: any) => {
                          const currency = payment.paymentCurrency || "USD";
                          const amount = Number(
                            payment.amountOriginal || payment.amountUsd || 0
                          );
                          return (
                            <div
                              key={payment.id}
                              className="bg-[var(--counter-bar)] p-4 rounded-xl"
                            >
                              <div className="flex justify-between items-start">
                                <div>
                                  <p
                                    className={`font-bold text-lg ${currency === "USD" ? "text-[var(--counter-navy)]" : "text-[#18283E]"}`}
                                  >
                                    {currency === "USD" ? "$" : ""}
                                    {amount.toLocaleString("en-US")}
                                    {currency === "IQD" ? " IQD" : ""}
                                  </p>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                  {formatDate(payment.paymentDate)}
                                </p>
                              </div>
                              <p className="text-sm">{payment.reversal ? text("معكوسة", "Reversed") : text("فعّالة", "Active")}</p>
                              {payment.reversal && <p><bdi dir="ltr">{payment.reversal.id} — {formatDate(payment.reversal.reversalDate)}</bdi> — {payment.reversal.reason}</p>}
                              <SupplierPaymentReversal payment={payment} onCommitted={() => {
                                void refetchPayments(); void refetchSuppliers(); void refetchPurchases();
                                void utils.supplierPayments.accountStatement.invalidate();
                              }} />
                              {payment.notes && (
                                <p className="text-sm text-muted-foreground mt-2 border-t pt-2">
                                  {payment.notes}
                                </p>
                              )}
                            </div>
                          );
                        }
                      )}
                      <div className="bg-[#F5F6F8] p-4 rounded-xl border border-[#DCE1E7]">
                        {(["USD", "IQD"] as const).map(currency => {
                          const total = supplierPaymentTotals(getSupplierPayments(showPaymentHistory))[currency];
                          return <p key={currency}><bdi dir="ltr">{currency}</bdi> — {text("أصل الدفعات", "Original payments")}: {total.original.toLocaleString("en-US")} — {text("المعكوس", "Reversed")}: {total.reversed.toLocaleString("en-US")} — {text("الصافي", "Net")}: {total.net.toLocaleString("en-US")}</p>;
                        })}
                        <Link href={`/purchases/account-statement?supplierId=${encodeURIComponent(showPaymentHistory)}`}>{text("كشف المورد", "Supplier statement")}</Link>
                      </div>
                    </div>
                  )}
                </div>
          </>)}
        </StockDialog>

        {/* Add Purchase Form Modal - Professional Full-Width Layout */}
        <Dialog open={canManagePurchases && showForm && !statementReviewId} onOpenChange={open => { if (!open) requestPurchaseClose(); }}>
          <DialogContent data-milon-page="SupplierPurchases" className="pearl05 pearl05-modal milon-v8-panel workspace-v7 workspace-v7-dialog workspace-v7-purchase-dialog counter-system" showCloseButton={false}
            aria-labelledby="pearl05-add-purchase-title" aria-describedby="v7-purchase-description" dir={isRtl ? "rtl" : "ltr"}
            onOpenAutoFocus={() => { purchaseReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
            onCloseAutoFocus={event => { if (purchaseReturnFocus.current?.isConnected) { event.preventDefault(); purchaseReturnFocus.current.focus({ preventScroll: true }); } }}
            onEscapeKeyDown={event => { if (purchaseBusy) event.preventDefault(); }}
            onPointerDownOutside={event => event.preventDefault()}>
                {/* Sticky Header */}
                <div className="p-5 border-b border-border bg-card shrink-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[var(--counter-selected)] flex items-center justify-center">
                        <Truck className="w-5 h-5 text-[var(--counter-navy)]" />
                      </div>
                      <div>
                        <DialogTitle
                          id="pearl05-add-purchase-title"
                          className="text-lg font-bold text-foreground"
                        >
                          {text("إضافة منتج جديد", "Add new product")}
                        </DialogTitle>
                        <DialogDescription id="v7-purchase-description" className="text-muted-foreground">
                          {text(
                            "تسجيل مشتريات من المورد",
                            "Record a supplier purchase"
                          )}
                        </DialogDescription>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-xl"
                      aria-label={text(
                        "إغلاق نموذج إضافة المنتج",
                        "Close purchase form"
                      )}
                      disabled={purchaseBusy}
                      onClick={requestPurchaseClose}
                    >
                      <X className="w-5 h-5" />
                    </Button>
                  </div>
                </div>

                {/* Scrollable Form Content */}
                <form
                  onSubmit={handleSubmit}
                  onChange={() => addFormUnsaved.markDirty()}
                  className="workspace-v7-dialog-form"
                >
                  <fieldset disabled={purchaseBusy || bulkReviewRequired} className="workspace-v7-dialog-body milon-v8-dialog-body space-y-6">
                  <PurchaseSourceToggle
                    value="supplier"
                    onChange={() => {
                      if (!stockGrantRef.current.purchases || purchaseBusy || bulkInFlight.current) return;
                      addFormUnsaved.confirmClose(() => {
                        supplierSelectionVersion.current += 1;
                        setShowForm(false);
                        addFormUnsaved.resetDirty();
                        if (!stockGrantRef.current.purchases) return;
                        setShowCustomerForm(true);
                      });
                    }}
                  />
                  {/* Section 1: Product Type */}
                  <div>
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <Package className="w-4 h-4" />
                      {text("نوع المنتج", "Product type")}
                    </h3>
                    <div className="pearl05-product-types grid grid-cols-4 gap-3">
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
                            className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 cursor-pointer transition-all text-center ${
                              formData.productType === type
                                ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] shadow-none"
                                : "border-[var(--counter-line)] hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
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
                              className="sr-only"
                            />
                            <Icon
                              className={`w-6 h-6 ${formData.productType === type ? "text-[var(--counter-navy)]" : "text-muted-foreground"}`}
                            />
                            <span
                              className={`text-xs font-semibold ${formData.productType === type ? "text-[var(--counter-navy)]" : "text-muted-foreground"}`}
                            >
                              {PRODUCT_TYPE_LABELS[type]}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Section 2: Supplier & Date */}
                  <div className="pearl05-form-section">
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <Building2 className="w-4 h-4" />
                      {text("المورد والتاريخ", "Supplier and date")}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Supplier - takes 2 cols */}
                      <div className="md:col-span-2">
                        <Label className="text-[0.8125rem] font-medium text-foreground/80">
                          {text("المورد *", "Supplier *")}
                        </Label>
                        <div className="flex gap-2 mt-1.5">
                          <div className="flex-1">
                            <SupplierCombobox
                              suppliers={suppliers}
                              value={formData.supplierId}
                              onValueChange={handleSupplierChange}
                              onAddNew={canManageSuppliers ? () => {
                                if (!stockGrantRef.current.suppliers) return;
                                setShowSupplierForm(true);
                                playPageFlipOpenSound();
                              } : undefined}
                              placeholder={text(
                                "ابحث واختر المورد...",
                                "Search and select supplier…"
                              )}
                            />
                            <GlobalPartySelector
                              role="supplier"
                              disabled={purchaseBusy || bulkReviewRequired || isLoading || hasPrimaryError}
                              onSelect={handleUnifiedSupplierSelect}
                            />
                          </div>
                          {canManageSuppliers && formData.supplierId && (
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="counter-action-secondary h-11 w-11 shrink-0"
                              title={text("تعديل المورد", "Edit supplier")}
                              aria-label={text("تعديل المورد", "Edit supplier")}
                              onClick={() => {
                                const supplier = suppliers.find(
                                  (s: any) => s.id === formData.supplierId
                                );
                                if (supplier) handleEditSupplier(supplier);
                              }}
                            >
                              <Edit className="w-4 h-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                        {canReadPayments && formData.supplierId && <Button
                          id="purchase-review-statement" type="button" variant="outline" className="min-h-11 mt-2"
                          disabled={purchaseBusy || bulkReviewRequired || isLoading || hasPrimaryError}
                          onClick={() => { if (canReadPayments && !purchaseBusy && !bulkReviewRequired && suppliers.some(s => s.id === formData.supplierId)) setStatementReviewId(formData.supplierId); }}>
                          {text("مراجعة الكشف مع إبقاء المسودة", "Review statement and keep draft")}
                        </Button>}
                      </div>

                      {/* Date */}
                      <div>
                        <Label htmlFor="v7-purchase-1" className="text-[0.8125rem] font-medium text-foreground/80">
                          {text("تاريخ الشراء", "Purchase date")}
                        </Label>
                        <Input id="v7-purchase-1"
                          type="date"
                          value={formData.purchaseDate}
                          onChange={e =>
                            setFormData({
                              ...formData,
                              purchaseDate: e.target.value,
                            })
                          }
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Section 3: Pricing */}
                  <div className="pearl05-form-section">
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <DollarSign className="w-4 h-4" />
                      {text("التسعير", "Pricing")}
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      {/* Currency */}
                      <div>
                        <Label htmlFor="milon-v8-purchase-currency" className="text-[0.8125rem] font-medium text-foreground/80">
                          {text("العملة *", "Currency *")}
                        </Label>
                        <Select
                          value={formData.purchaseCurrency}
                          onValueChange={(v: "USD" | "IQD") => {
                            purchaseCurrencyExplicitlyChosen.current = true;
                            addFormUnsaved.markDirty();
                            setFormData(current => ({ ...current, purchaseCurrency: v }));
                          }}
                        >
                          <SelectTrigger id="milon-v8-purchase-currency" className="h-11 mt-1.5 bg-background border-border/60 rounded-xl">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="USD">
                              <span className="flex items-center gap-2">
                                <DollarSign className="w-3.5 h-3.5 text-[var(--counter-navy)]" />
                                <span>USD</span>
                              </span>
                            </SelectItem>
                            <SelectItem value="IQD">
                              <span className="flex items-center gap-2">
                                <Banknote className="w-3.5 h-3.5 text-[#18283E]" />
                                <span>IQD</span>
                              </span>
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Purchase Price */}
                      <div>
                        <Label htmlFor="v7-purchase-2" className="text-[0.8125rem] font-medium text-foreground/80">
                          {text("سعر الشراء للوحدة *", "Unit purchase price *")}
                        </Label>
                        <Input id="v7-purchase-2"
                          type="number"
                          step="0.01"
                          value={formData.priceOriginal || ""}
                          onChange={e =>
                            setFormData({
                              ...formData,
                              priceOriginal: Number(e.target.value),
                            })
                          }
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                          placeholder="0.00"
                        />
                      </div>

                      {/* Sale Price */}
                      <div>
                        <Label htmlFor="v7-purchase-3" className="text-[0.8125rem] font-medium text-foreground/80">
                          {text("سعر البيع (IQD)", "Sale price (IQD)")}
                        </Label>
                        <Input id="v7-purchase-3"
                          type="number"
                          step="0.01"
                          value={formData.salePriceDinar || ""}
                          onChange={e =>
                            setFormData({
                              ...formData,
                              salePriceDinar: Number(e.target.value),
                            })
                          }
                          className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                          placeholder={text("اختياري", "Optional")}
                        />
                      </div>

                      {/* Quantity - only for non-phone */}
                      {formData.productType !== "phone" ? (
                        <div>
                          <Label htmlFor="v7-purchase-4" className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("الكمية *", "Quantity *")}
                          </Label>
                          <Input id="v7-purchase-4"
                            type="number"
                            min="1"
                            value={formData.quantity}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                quantity: Number(e.target.value),
                              })
                            }
                            className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                            placeholder="1"
                          />
                        </div>
                      ) : (
                        <div />
                      )}
                    </div>
                  </div>

                  {/* Section 3b: Payment method — نقد / آجل / جزئي */}
                  <div className="pearl05-form-section" data-purchase-payment-section>
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <Banknote className="w-4 h-4" />
                      {text("طريقة الدفع", "Payment")}
                    </h3>
                    <PurchasePaymentSection
                      idPrefix="sp-pay"
                      bankSelectionEnabled={bankEnabled}
                      value={paymentTerms}
                      onChange={next => { addFormUnsaved.markDirty(); setPaymentTerms(next); }}
                      total={(() => {
                        const units = formData.productType === "phone"
                          ? (enhancedBulkMode ? Math.max(1, bulkItems.filter(i => i.color && i.imei).length) : 1)
                          : Math.max(0, Number(formData.quantity) || 0);
                        return formData.priceOriginal > 0 ? formData.priceOriginal * units : 0;
                      })()}
                      currency={formData.purchaseCurrency}
                      purchaseDate={formData.purchaseDate}
                      allowBankTransfer
                      disabledMethods={formData.productType === "phone" && enhancedBulkMode && bulkItems.length > 0 ? ["partial"] : []}
                      disabledHint={formData.productType === "phone" && enhancedBulkMode && bulkItems.length > 0 ? text("الجزئي غير متاح مع الإضافة المتعددة.", "Partial is unavailable for multi-unit entry.") : undefined}
                      supplierBalance={(() => {
                        const picked = suppliers.find((sup: any) => sup.id === formData.supplierId);
                        if (!picked) return undefined;
                        return formData.purchaseCurrency === "USD" ? Number(picked.balanceUSD || 0) : Number(picked.balanceIQD || 0);
                      })()}
                      partyLabel={(suppliers.find((sup: any) => sup.id === formData.supplierId) as any)?.name}
                    />
                    {formData.supplierId && advanceSummary(formData.supplierId)}
                    {documents.advancesEnabled && <p className="text-sm text-muted-foreground">{text(
                      "المدفوع عند الشراء نقد جديد فقط. خصّص السلفة صراحة بعد حفظ فاتورة الشراء من إجراء سلفة المورد؛ لا يُعاد صرفها ولا تُخصم تلقائياً.",
                      "Paid at purchase is new money only. After saving, explicitly allocate an existing advance from the supplier advance action; it is never paid twice or automatically deducted."
                    )}</p>}
                  </div>
                  {/* Section 4: Product Details */}
                  <div className="pearl05-form-section">
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <FileText className="w-4 h-4" />
                      {text("تفاصيل المنتج", "Product details")}
                    </h3>

                    {formData.productType === "phone" ? (
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                        {/* Model */}
                        <div className="md:col-span-2">
                          <Label className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("الموديل *", "Model *")}
                          </Label>
                          <div className="mt-1.5">
                            <ModelCombobox
                              models={IPHONE_MODELS}
                              value={formData.model}
                              onValueChange={value => {
                                addFormUnsaved.markDirty();
                                setFormData({ ...formData, model: value });
                              }}
                              placeholder={text(
                                "ابحث واختر الموديل...",
                                "Search and select model…"
                              )}
                            />
                          </div>
                        </div>

                        {/* Storage */}
                        <div>
                          <Label htmlFor="v7-purchase-5" className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("السعة", "Storage")}
                          </Label>
                          <Input id="v7-purchase-5"
                            value={formData.storage}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                storage: e.target.value,
                              })
                            }
                            className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                            placeholder="256GB"
                          />
                        </div>

                        {/* Color */}
                        <div>
                          <Label className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("اللون", "Color")}
                          </Label>
                          <div className="mt-1.5">
                            <ColorCombobox
                              colors={IPHONE_COLORS}
                              value={formData.color}
                              onValueChange={value => {
                                addFormUnsaved.markDirty();
                                setFormData({ ...formData, color: value });
                              }}
                              placeholder={text(
                                "ابحث واختر اللون...",
                                "Search and select color…"
                              )}
                            />
                          </div>
                        </div>

                        {/* IMEI */}
                        <div className="md:col-span-2">
                          <Label htmlFor="v7-purchase-6" className="text-[0.8125rem] font-medium text-foreground/80">
                            IMEI *
                          </Label>
                          <Input id="v7-purchase-6"
                            value={formData.imei}
                            onChange={e =>
                              setFormData({ ...formData, imei: e.target.value })
                            }
                            dir="ltr"
                            className="h-11 mt-1.5 bg-background border-border/60 rounded-xl font-mono"
                            placeholder="123456789012345"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Product Name */}
                        <div className="md:col-span-2">
                          <Label htmlFor="v7-purchase-7" className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("اسم المنتج *", "Product name *")}
                          </Label>
                          <Input id="v7-purchase-7"
                            value={formData.name}
                            onChange={e =>
                              setFormData({ ...formData, name: e.target.value })
                            }
                            className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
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
                        {/* Color */}
                        <div className="md:col-span-2">
                          <Label htmlFor="v7-purchase-8" className="text-[0.8125rem] font-medium text-foreground/80">
                            {text("اللون (اختياري)", "Color (optional)")}
                          </Label>
                          <Input id="v7-purchase-8"
                            value={formData.color}
                            onChange={e =>
                              setFormData({
                                ...formData,
                                color: e.target.value,
                              })
                            }
                            className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                            placeholder={text("اللون إن وجد", "Color, if any")}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Section 5: Destination */}
                  <div>
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                      <Truck className="w-4 h-4" />
                      {text("الوجهة", "Destination")}
                    </h3>
                    <div className="grid grid-cols-2 gap-3">
                      <label
                        className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                          formData.destination === "inventory"
                            ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] shadow-none"
                            : "border-[var(--counter-line)] hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="destination"
                          value="inventory"
                          checked={formData.destination === "inventory"}
                          onChange={() =>
                            setFormData({
                              ...formData,
                              destination: "inventory",
                            })
                          }
                          className="sr-only"
                        />
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            formData.destination === "inventory"
                              ? "bg-[#25634A]"
                              : "bg-secondary"
                          }`}
                        >
                          <Package
                            className={`w-5 h-5 ${formData.destination === "inventory" ? "text-white" : "text-muted-foreground"}`}
                          />
                        </div>
                        <div>
                          <p
                            className={`font-semibold text-sm ${formData.destination === "inventory" ? "text-[var(--counter-navy)]" : "text-foreground"}`}
                          >
                            {text("المخزون مباشرة", "Direct to inventory")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {text("جاهز للبيع", "Ready for sale")}
                          </p>
                        </div>
                      </label>
                      <label
                        className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                          formData.destination === "maintenance"
                            ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] shadow-none"
                            : "border-[var(--counter-line)] hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="destination"
                          value="maintenance"
                          checked={formData.destination === "maintenance"}
                          onChange={() =>
                            setFormData({
                              ...formData,
                              destination: "maintenance",
                            })
                          }
                          className="sr-only"
                        />
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            formData.destination === "maintenance"
                              ? "bg-primary"
                              : "bg-secondary"
                          }`}
                        >
                          <Wrench
                            className={`w-5 h-5 ${formData.destination === "maintenance" ? "text-white" : "text-muted-foreground"}`}
                          />
                        </div>
                        <div>
                          <p
                            className={`font-semibold text-sm ${formData.destination === "maintenance" ? "text-[var(--counter-navy)]" : "text-foreground"}`}
                          >
                            {text("الصيانة أولاً", "Maintenance first")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {text("يحتاج إصلاح", "Needs repair")}
                          </p>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Section 6: Extras (Image, Notes, Bulk) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Product Image */}
                    <div>
                      <Label className="text-[0.8125rem] font-medium text-foreground/80">
                        {text("صورة المنتج", "Product image")}
                      </Label>
                      <div className="mt-1.5">
                        <ImageUpload
                          value={formData.imageUrl || null}
                          onChange={(url: string | null) => {
                            addFormUnsaved.markDirty();
                            setFormData({ ...formData, imageUrl: url || "" });
                          }}
                        />
                      </div>
                    </div>

                    {/* Notes */}
                    <div>
                      <Label htmlFor="v7-purchase-9" className="text-[0.8125rem] font-medium text-foreground/80">
                        {text("ملاحظات", "Notes")}
                      </Label>
                      <Input id="v7-purchase-9"
                        value={formData.notes}
                        onChange={e =>
                          setFormData({ ...formData, notes: e.target.value })
                        }
                        className="h-11 mt-1.5 bg-background border-border/60 rounded-xl"
                        placeholder={text(
                          "ملاحظات إضافية...",
                          "Additional notes…"
                        )}
                      />
                    </div>
                  </div>

                  {/* Bulk mode for phones */}
                  {formData.productType === "phone" && (
                    <div className="border-t border-border/50 pt-4">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enhancedBulkMode}
                          onChange={e => {
                            setEnhancedBulkMode(e.target.checked);
                            if (e.target.checked && bulkItems.length === 0) {
                              addBulkItem();
                            }
                            if (!e.target.checked) {
                              setBulkItems([]);
                            }
                          }}
                          className="w-4 h-4 rounded"
                        />
                        <span className="text-sm font-semibold text-foreground">
                          {text(
                            "إضافة عدة قطع (اللون و IMEI مختلفة)",
                            "Add multiple items (different colors and IMEIs)"
                          )}
                        </span>
                      </label>

                      {enhancedBulkMode && (
                        <div className="mt-3 bg-[var(--counter-selected)] rounded-xl p-4 border border-[var(--counter-line)]">
                          <div className="flex items-center justify-between mb-3">
                            <h4 className="font-semibold text-[var(--counter-text)] text-sm">
                              {text("قائمة القطع (", "Item list (")}
                              {
                                bulkItems.filter(i => i.color && i.imei).length
                              }{" "}
                              {text("جاهزة)", "ready)")}
                            </h4>
                            <Button
                              type="button"
                              size="sm"
                              onClick={addBulkItem}
                              className="counter-action-primary text-white h-11"
                            >
                              <Plus className="w-3.5 h-3.5 me-1" />
                              {text("إضافة", "Add")}
                            </Button>
                          </div>

                          <div className="space-y-2 max-h-48 overflow-y-auto">
                            {bulkItems.map((item, idx) => (
                              <div
                                key={item.id}
                                className="pearl05-bulk-item flex gap-2 items-center bg-[var(--counter-panel)] rounded-xl p-2"
                              >
                                <span className="text-xs text-[var(--counter-navy)] font-bold w-6 shrink-0">
                                  #{idx + 1}
                                </span>
                                <div className="flex-1">
                                  <ColorCombobox
                                    colors={IPHONE_COLORS}
                                    value={item.color}
                                    onValueChange={value =>
                                      updateBulkItem(item.id, "color", value)
                                    }
                                    placeholder={text("اللون", "Color")}
                                    className="h-9"
                                  />
                                </div>
                                <div className="flex-1">
                                  <Input
                                    aria-label={text(uiCopy`IMEI للقطعة ${idx + 1}`, `IMEI for item ${idx + 1}`)}
                                    value={item.imei}
                                    onChange={e =>
                                      updateBulkItem(
                                        item.id,
                                        "imei",
                                        e.target.value
                                      )
                                    }
                                    placeholder="IMEI"
                                    dir="ltr"
                                    className="h-11 font-mono"
                                  />
                                </div>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-11 w-11 text-[#9C3542] hover:text-[#9C3542] hover:bg-[#F5F6F8] shrink-0"
                                  aria-label={`${text("حذف القطعة", "Remove item")} ${idx + 1}`}
                                  onClick={() => removeBulkItem(item.id)}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  </fieldset>
                  {purchaseSaveError && <p className="workspace-v7-inline-error mx-4" role="alert">{purchaseSaveError}</p>}
                  {bulkReviewRequired && (
                    <div className="mx-4 mt-3 flex flex-wrap gap-3">
                      <Button type="button" variant="outline" onClick={reviewUnconfirmedPurchases} disabled={purchaseBusy}>
                        {text("مراجعة السجل مع إبقاء المسودة", "Review register and keep draft")}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setBulkDraftDiscardOpen(true)} disabled={purchaseBusy}>
                        {text("ترك المسودة وبدء شراء جديد", "Discard draft and start a new purchase")}
                      </Button>
                    </div>
                  )}
                  {/* Sticky Footer with Actions */}
                  <div className="pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer">
                    <div className="flex gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={requestPurchaseClose}
                        disabled={purchaseBusy}
                        className="counter-action-secondary flex-1 h-11"
                      >
                        {text("إلغاء", "Cancel")}
                      </Button>
                      <Button
                        type="submit"
                        className="flex-[2] h-11 counter-action-primary rounded-xl font-semibold"
                        disabled={
                          purchaseBusy || bulkReviewRequired || isLoading ||
                          (enhancedBulkMode &&
                            bulkItems.filter(i => i.color && i.imei).length ===
                              0)
                        }
                      >
                        {purchaseBusy ? (
                          <span className="flex items-center gap-2">
                            <Spinner className="w-4 h-4" aria-hidden="true" />
                            {text("جاري الإضافة...", "Adding…")}
                          </span>
                        ) : enhancedBulkMode ? (
                          text(
                            uiCopy`إضافة ${bulkItems.filter(i => i.color && i.imei).length} قطعة`,
                            `Add ${bulkItems.filter(i => i.color && i.imei).length} items`
                          )
                        ) : (
                          text("إضافة المنتج", "Add product")
                        )}
                      </Button>
                    </div>
                  </div>
                </form>
          </DialogContent>
        </Dialog>
      </ModalPortal>

      {canManagePurchases && showCustomerForm && (
        <CustomerPurchaseDialog
          open
          canUsePayable={canUseCustomerPayable}
          onClose={() => { setShowCustomerForm(false); playPageFlipCloseSound(); }}
          onCreated={() => { refetchPurchases(); }}
          onSwitchToSupplier={() => { if (!stockGrantRef.current.purchases) return; setShowCustomerForm(false); setShowForm(true); }}
        />
      )}
      {canManagePurchases && customerVoidTarget && (
        <CustomerPurchaseVoidDialog
          purchaseId={customerVoidTarget.id}
          name={customerVoidTarget.name}
          onClose={() => setCustomerVoidTarget(null)}
          onVoided={() => { refetchPurchases(); }}
        />
      )}
      {canReadPayments && customerReceiptId && (
        <CurrentPurchaseReceiptPrinter key={customerReceiptId} purchaseId={customerReceiptId} onDone={finishCustomerReceipt} />
      )}
      {/* Unsaved Changes Confirmation Dialog */}
      <UnsavedChangesDialog
        open={addFormUnsaved.showDialog}
        onConfirm={addFormUnsaved.handleConfirmClose}
        onCancel={addFormUnsaved.handleCancelClose}
      />
      <AlertDialog open={bulkDraftDiscardOpen} onOpenChange={setBulkDraftDiscardOpen}>
        <AlertDialogContent className="workspace-v7 counter-system sm:max-w-xl" dir={isRtl ? "rtl" : "ltr"}>
          <AlertDialogHeader>
            <AlertDialogTitle>{text("راجع النتيجة قبل ترك المسودة", "Review the result before discarding the draft")}</AlertDialogTitle>
            <AlertDialogDescription>
              {text(
                "راجع سجل المشتريات وأرقام IMEI أولاً؛ قد تكون العملية غير المؤكدة محفوظة بالفعل. التأكيد يمسح مسودة الواجهة فقط ولا يحذف أي مشتريات محفوظة ولا يعيد إرسال أي بند. أدخل في المسودة الجديدة فقط ما تأكدت أنه لم يُحفظ.",
                "Check the purchase register and IMEIs first; the unconfirmed request may already have been saved. Confirming clears only the UI draft, does not delete saved purchases, and does not resend any item. Enter only items you have verified were not saved in the new draft."
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{text("العودة للمسودة", "Return to draft")}</AlertDialogCancel>
            <AlertDialogAction disabled={purchaseBusy} onClick={() => {
              if (purchaseBusy || bulkInFlight.current) return;
              resetForm();
              setShowForm(true);
            }}>{text("راجعت السجل — ابدأ مسودة جديدة", "Register reviewed — start a new draft")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SupplierStatementReview supplierId={statementReviewId} onClose={() => {
        setStatementReviewId(null);
        setTimeout(() => document.getElementById("purchase-review-statement")?.focus({ preventScroll: true }), 0);
      }} />
    </div>
    </SupplierAdvanceSummaryProvider>
  );
}
