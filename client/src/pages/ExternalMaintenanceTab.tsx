import { useDisplayCopy } from "@/lib/displayCopy";
import React, {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  Plus,
  Printer,
  Search,
  Smartphone,
  Trash2,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MaintenanceFinancialPanel } from "@/components/maintenance/MaintenanceFinancialPanel";
import { MaintenanceCancellationParts, useCancellationPartConfirmation } from "@/components/maintenance/MaintenanceCancellationParts";
import { SimpleMaintenanceForm } from "@/components/maintenance/SimpleMaintenanceForm";
import {
  MaintenanceCustomerIdentity,
  MaintenanceIntakeIdentity,
} from "@/components/maintenance/MaintenanceIntakeIdentity";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { MaintenanceCreditIdentity } from "@/components/maintenance/MaintenanceCreditIdentity";
import {
  MaintenanceCustomerAccountWorkspace,
  type MaintenanceCustomerInvoiceRequest,
} from "@/components/maintenance/MaintenanceCustomerAccountWorkspace";
import { MaintenanceListState } from "@/components/maintenance/MaintenanceWorkspaceUi";
import { ExistingDebtAccountPicker } from "@/components/debts/ExistingDebtAccountPicker";
import { DataPagination } from "@/components/DataPagination";
import { ServiceUnsavedChangesDialog as UnsavedChangesDialog } from "@/components/maintenance/ServiceUnsavedChangesDialog";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { usePermissions } from "@/hooks/usePermissions";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { formatDate } from "@/lib/formatDate";
import { trpc } from "@/lib/trpc";
import {
  buildSimpleRepairPricing,
  emptySimpleRepairForm,
  simpleRepairFormFromRecord,
  repairStockSelectionError,
  type SimpleRepairForm,
} from "@/lib/simpleMaintenanceForm";
import { readSimpleMaintenanceSnapshot } from "@shared/simpleMaintenance";
import { generateSimpleMaintenanceReceipt } from "@/utils/maintenanceInvoiceTemplates";
import {
  collectMaintenanceCustomerInvoicePages,
  exportMaintenanceCustomerInvoicePdf,
  printMaintenanceCustomerInvoice,
} from "@/utils/maintenanceCustomerInvoiceExports";
import type { MaintenanceCustomerAccountKey } from "@shared/maintenanceCustomerAccount";
import { Link } from "wouter";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import {
  ServiceAlertDialogContent as AlertDialogContent,
  serviceRepairStatus,
  validServiceRecordId,
  warrantyClaimsHref,
} from "@/components/maintenance/ServiceNavigation";
import {
  useMaintenanceLocalDraft,
  useMaintenanceLocalLeave,
} from "@/components/maintenance/MaintenanceLocalLeaveGuard";
import { toast } from "sonner";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-06-maintenance.css";
import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";

const LegacyExternalMaintenanceTab = lazy(
  () => import("./LegacyExternalMaintenanceTab"),
);
type Repair = inferRouterOutputs<AppRouter>["externalMaintenance"]["getById"];
type ActionTarget = { kind: "complete" | "deliver" | "cancel"; record: Repair };
const paymentLabels: Record<string, string> = {
  cash: "نقدي",
  card: "بطاقة",
  credit: "آجل / دين لنا",
};
const paymentEnglishLabels: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  credit: "Credit / receivable",
};

function RepairStockSummary({
  record,
  confirmation = false,
}: {
  record: Repair;
  confirmation?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  const pricing = readSimpleMaintenanceSnapshot(
    record.workflowTemplateSnapshot,
  )?.pricing;
  if (pricing?.partSource !== "inventory") return null;
  return (
    <div
      className="rounded-xl border border-border bg-muted/30 p-4 text-sm"
      data-maintenance-stock-summary
    >
      <p className="font-bold">
        {text("قطعة من المخزون: ", "Inventory part: ")}
        <bdi>
          {pricing.partDescription ||
            text("قطعة غيار مرتبطة", "Linked spare part")}
        </bdi>
      </p>
      <p className="mt-2">
        {confirmation
          ? text("الكمية التي ستُسحب", "Quantity to issue")
          : text("الكمية المرتبطة بالطلب", "Linked quantity")}
        :{" "}
        <bdi dir="ltr" className="milon-v8-number font-bold">
          {pricing.quantity}
        </bdi>
      </p>
      <p className="mt-2 leading-7 text-muted-foreground">
        {confirmation
          ? text(
              "تأكيد الجاهزية يسحب هذه الكمية مرة واحدة، بعد التحقق من المتاح. تُحفظ حركة المخزون مرتبطة بالموظف المنفّذ ورقم هذا الطلب.",
              "Confirming readiness issues this quantity once, after availability is checked. The stock movement records the employee and this request number.",
            )
          : ["completed", "delivered"].includes(record.status)
            ? text(
                "سُجّل استخدام القطعة عند إكمال الصيانة. حركة المخزون محفوظة برقم الطلب والموظف المنفّذ.",
                "Part use was recorded on repair completion. The stock movement records the request number and employee.",
              )
            : record.status === "cancelled"
              ? text(
                  "الطلب ملغي. يمكن مراجعة الصرف والاستعادة من سجل حركات المخزون برقم الطلب.",
                  "This request is cancelled. Review issue and return movements using the request number in the stock movement register.",
                )
              : text(
                  "قطعة مختارة فقط؛ لم تُسحب أو تُحجز بعد. الاستخدام يتسجل عند جاهز للتسليم.",
                  "The part is selected only; it has not been issued or reserved. Use is recorded at Ready for delivery.",
                )}
      </p>
    </div>
  );
}

export default function ExternalMaintenanceTab({
  repairId = null,
  fromClaim = false,
  claimId = null,
}: {
  repairId?: string | null;
  fromClaim?: boolean;
  claimId?: string | null;
}) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, locale } = useWorkspaceLanguage();
  const identityCopy = (arabic: string, english: string, sorani: string) =>
    locale === "ckb" ? sorani : text(arabic, english);
  const money = (value: number) =>
    `${value.toLocaleString("en-US")} ${text("د.ع", "IQD")}`;
  const { permissions, canView } = usePermissions();
  const { settings } = useBusinessSettings();
  const utils = trpc.useUtils();
  // The grouped route is supplied by the customer-account backend owner. This
  // compatibility bridge keeps the established isolated simple-form mock usable
  // while the deployed route renders only server-grouped customer accounts.
  const customerAccounts = (
    trpc.externalMaintenance as unknown as {
      customerAccounts?: unknown;
    }
  ).customerAccounts;
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<SimpleRepairForm>(emptySimpleRepairForm);
  const [formOpen, setFormOpen] = useState(
    () => !customerAccounts && repairId === null,
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [selectedProfile, setSelectedProfile] =
    useState<PosCustomerProfile | null>(null);
  const [lockedCustomerProfileId, setLockedCustomerProfileId] = useState<
    string | null
  >(null);
  const [customerPanelOpen, setCustomerPanelOpen] = useState(false);
  const identityGeneration = useRef(0);
  const [target, setTarget] = useState<ActionTarget | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "card" | "credit"
  >("cash");
  const [partialDelivery, setPartialDelivery] = useState(false);
  const [deliveryCash, setDeliveryCash] = useState("");
  const [deliveryCard, setDeliveryCard] = useState("");
  const [deliveryCardReference, setDeliveryCardReference] = useState("");
  const [deliveryAllocationRequestId, setDeliveryAllocationRequestId] = useState(() => crypto.randomUUID());
  const bankEnabled = useV5BankEnabled();
  const [deliveryBank,setDeliveryBank] = useState<BankDocumentSelection>();
  const [deliveryProfile, setDeliveryProfile] =
    useState<PosCustomerProfile | null>(null);
  const [deliveryPanelOpen, setDeliveryPanelOpen] = useState(false);
  const deliveryIdentityGeneration = useRef(0);
  const creditLinkContext =
    target?.kind === "deliver" &&
    !target.record.customerProfileId &&
    paymentMethod === "credit";
  const canLinkDelivery = Boolean(
    creditLinkContext &&
    permissions.maintenanceReceive &&
    permissions.maintenanceFinancialDelivery,
  );
  const clearDeliveryIdentity = () => {
    deliveryIdentityGeneration.current++;
    setDeliveryProfile(null);
    setDeliveryPanelOpen(false);
  };
  const canLinkCustomer =
    permissions.maintenanceReceive &&
    (!editingId || permissions.maintenanceDiagnose);
  const customerWorkflow =
    trpc.customerDirectory?.workflowAvailability?.useQuery(
      { scope: "maintenance" },
      {
        enabled:
          (formOpen && canLinkCustomer && !lockedCustomerProfileId) ||
          canLinkDelivery,
        staleTime: 0,
        refetchOnWindowFocus: true,
      },
    );
  const customerDirectoryReady = Boolean(
    customerWorkflow?.data?.enabled &&
    !customerWorkflow.isError &&
    !customerWorkflow.isLoading &&
    !customerWorkflow.isFetching,
  );
  const [partSearch, setPartSearch] = useState("");
  const [debouncedPartSearch, setDebouncedPartSearch] = useState("");
  const [legacyRecordId, setLegacyRecordId] = useState<string | null>(null);
  const [legacySearch, setLegacySearch] = useState<string | null>(null);
  const [details, setDetails] = useState<Repair | null>(null);
  const [existingDebtId, setExistingDebtId] = useState("");
  const [existingDebtSelectionValid, setExistingDebtSelectionValid] =
    useState(true);
  const [reason, setReason] = useState("");
  const cancellationParts = useCancellationPartConfirmation(target?.kind === "cancel" ? target.record.id : null);
  const cancellationKey = useRef({ fingerprint: "", requestId: "" });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadingDeviceId, setLoadingDeviceId] = useState<string | null>(null);
  const actionLock = useRef(false);
  const submitLock = useRef(false);
  const unsaved = useUnsavedChanges();
  const dailyReturnRef = useRef<HTMLDivElement>(null);
  const returningFromLegacy = useRef(false);
  useWorkspaceLeaveGuard(
    unsaved.isDirty,
    text(
      "لديك تغييرات صيانة غير محفوظة. مغادرة الصفحة؟",
      "You have unsaved maintenance changes. Leave this page?",
    ),
  );
  const requestedRepair = trpc.externalMaintenance.getById.useQuery(
    { id: repairId || "" },
    {
      enabled: permissions.maintenanceView && validServiceRecordId(repairId),
      retry: false,
    },
  );
  useEffect(() => {
    setDetails(null);
    setLegacySearch(null);
    setLegacyRecordId(null);
    clearDeliveryIdentity();
    setTarget(null);
    if (repairId !== null) {
      identityGeneration.current++;
      setSelectedProfile(null);
      setLockedCustomerProfileId(null);
      setCustomerPanelOpen(false);
      setFormOpen(false);
    }
  }, [repairId]);
  useEffect(() => {
    if (repairId === null) return;
    setDetails(
      permissions.maintenanceView &&
        !requestedRepair.isError &&
        requestedRepair.data?.id === repairId
        ? requestedRepair.data
        : null,
    );
  }, [
    repairId,
    permissions.maintenanceView,
    requestedRepair.data,
    requestedRepair.isError,
  ]);
  useEffect(() => {
    if (legacySearch === null && returningFromLegacy.current) {
      returningFromLegacy.current = false;
      dailyReturnRef.current?.focus();
    }
  }, [legacySearch]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedPartSearch(partSearch.trim()),
      250,
    );
    return () => clearTimeout(timer);
  }, [partSearch]);
  const list = trpc.externalMaintenance.list.useQuery(
    {
      page,
      limit: 50,
      search: debouncedSearch || undefined,
      status: statusFilter === "all" ? undefined : statusFilter,
    },
    { enabled: permissions.maintenanceView && !customerAccounts },
  );
  const parts = trpc.externalMaintenance.partInventoryOptions.useQuery(
    {
      search: debouncedPartSearch || undefined,
      selectedId:
        form.partSource === "inventory" && form.inventoryId
          ? form.inventoryId
          : undefined,
    },
    {
      enabled:
        permissions.maintenanceParts &&
        permissions.maintenancePrice &&
        formOpen &&
        form.partSource === "inventory",
      staleTime: 0,
    },
  );
  const spareParts = useMemo(
    () =>
      (parts.data || []).filter((part) => part.productType === "spare_part"),
    [parts.data],
  );
  const receive = trpc.externalMaintenance.simpleReceive.useMutation();
  const update = trpc.externalMaintenance.simpleUpdate.useMutation();
  const start = trpc.externalMaintenance.simpleStart.useMutation();
  const complete = trpc.externalMaintenance.simpleComplete.useMutation();
  const cancel = trpc.externalMaintenance.simpleCancel.useMutation();
  const deliver = trpc.externalMaintenance.deliver.useMutation();
  const formPending = receive.isPending || update.isPending;
  const localLeave = useMaintenanceLocalLeave();
  useMaintenanceLocalDraft(
    unsaved.isDirty,
    text(
      "لديك تغييرات صيانة غير محفوظة. تبديل القسم يتجاهلها؟",
      "You have unsaved maintenance changes. Discard them and switch workspace?",
    ),
    formPending || Boolean(busyId),
  );
  const clearForm = () => {
    identityGeneration.current++;
    setSelectedProfile(null);
    setLockedCustomerProfileId(null);
    setCustomerPanelOpen(false);
    setForm(emptySimpleRepairForm());
    setEditingId(null);
    setRequestId(crypto.randomUUID());
    setPartSearch("");
    setDebouncedPartSearch("");
    unsaved.resetDirty();
  };
  const refresh = async (includeDebts = false) => {
    try {
      await Promise.all([
        utils.externalMaintenance.invalidate(),
        utils.inventory.invalidate(),
        utils.customerView?.invalidate?.(),
        utils.accounting?.statements?.invalidate?.(),
      ]);
      if (includeDebts && canView("debts")) await utils.debts.invalidate();
    } catch {
      toast.warning(
        text(
          "تم حفظ العملية، لكن تعذر تحديث العرض. حدّث الصفحة لعرض النتيجة.",
          "The operation was saved, but the view could not refresh. Refresh the page to see the result.",
        ),
      );
    }
  };
  const invalidateCustomerAccountEffects = async () => {
    const typedUtils = utils as any;
    try {
      await Promise.all(
        [
          typedUtils.externalMaintenance.customerAccounts?.invalidate?.(),
          typedUtils.externalMaintenance.invalidate(),
          typedUtils.debts?.invalidate?.(),
          typedUtils.customerView?.invalidate?.(),
          typedUtils.accounting?.statements?.invalidate?.(),
          typedUtils.cashRegister?.invalidate?.(),
          typedUtils.accounting?.overview?.invalidate?.(),
          typedUtils.accounting?.reports?.invalidate?.(),
          typedUtils.accounting?.receivables?.invalidate?.(),
        ].filter(Boolean),
      );
    } catch {
      toast.warning(
        text(
          "تم حفظ الإيصال، لكن تعذر تحديث بعض العروض. حدّث الصفحة قبل عملية جديدة.",
          "The receipt was saved, but some views could not refresh. Refresh the page before a new operation.",
        ),
      );
    }
  };
  const fetchCustomerInvoice = async (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => {
    const invoice = (utils as any).externalMaintenance.customerAccounts
      ?.invoice;
    if (!invoice?.fetch)
      throw new Error(
        text(
          "خدمة الفاتورة المجمعة غير متاحة حالياً.",
          "The grouped invoice service is currently unavailable.",
        ),
      );
    return collectMaintenanceCustomerInvoicePages(invoice.fetch, {
      customerKey,
      ...(request?.maintenanceIds
        ? { maintenanceIds: request.maintenanceIds }
        : {}),
      ...(request?.receiptId ? { receiptId: request.receiptId } : {}),
      lineLimit: 100,
    });
  };
  const exportCustomerInvoice = async (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => {
    const invoice = await fetchCustomerInvoice(customerKey, request);
    await exportMaintenanceCustomerInvoicePdf(invoice, settings);
  };
  const printCustomerInvoice = async (
    customerKey: MaintenanceCustomerAccountKey,
    request?: MaintenanceCustomerInvoiceRequest,
  ) => {
    const invoice = await fetchCustomerInvoice(customerKey, request);
    await printMaintenanceCustomerInvoice(invoice, settings);
  };
  const openCustomerDevice = async (id: string) => {
    if (loadingDeviceId || !permissions.maintenanceView) return;
    setLoadingDeviceId(id);
    try {
      const record = await utils.externalMaintenance.getById.fetch({ id });
      if (!record || record.id !== id)
        throw new Error(
          text("طلب الصيانة غير موجود.", "Repair request not found."),
        );
      setDetails(record);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : text("تعذر تحميل تفاصيل الجهاز.", "Could not load device details."),
      );
    } finally {
      setLoadingDeviceId(null);
    }
  };
  const onChange = (patch: Partial<SimpleRepairForm>) => {
    // An existing linked identity and its historical snapshots cannot be edited.
    const nextPatch = { ...patch };
    if (lockedCustomerProfileId) {
      delete nextPatch.customerName;
      delete nextPatch.customerPhone;
    } else if (
      (patch.customerName !== undefined &&
        patch.customerName !== form.customerName) ||
      (patch.customerPhone !== undefined &&
        patch.customerPhone !== form.customerPhone)
    ) {
      identityGeneration.current++;
      setSelectedProfile(null);
      setCustomerPanelOpen(false);
    }
    setForm((previous) => ({ ...previous, ...nextPatch }));
    unsaved.markDirty();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      submitLock.current ||
      formPending ||
      (editingId
        ? !permissions.maintenanceDiagnose
        : !permissions.maintenanceReceive)
    )
      return;
    if (
      customerPanelOpen ||
      (selectedProfile &&
        (!canLinkCustomer ||
          !customerDirectoryReady ||
          selectedProfile.name !== form.customerName ||
          (selectedProfile.phone || "") !== form.customerPhone))
    ) {
      toast.error(
        identityCopy(
          "أكمل اختيار ملف الزبون أو تابع بدون ملف باختيار صريح؛ لم يتم الحفظ.",
          "Finish selecting a customer profile or explicitly continue without a profile; nothing was saved.",
          "هەڵبژاردنی پەڕگەی کڕیار تەواو بکە یان بە هەڵبژاردنی ڕوون بێ پەڕگە بەردەوام بە؛ هیچ پاشەکەوت نەکراوە.",
        ),
      );
      return;
    }
    if (
      !form.customerName.trim() ||
      !form.deviceModel.trim() ||
      !form.issueDescription.trim()
    ) {
      toast.error(
        text(
          "أدخل اسم الزبون والجهاز والعطل المحتمل.",
          "Enter the customer name, device and reported issue.",
        ),
      );
      return;
    }
    if (!editingId && !form.privacyAcknowledged) {
      toast.error(
        uiCopy("وثّق إقرار الزبون على تعليمات النسخ والخصوصية قبل الاستلام."),
      );
      return;
    }
    if (permissions.maintenancePrice) {
      const stockError = repairStockSelectionError(form, {
        canParts: permissions.maintenanceParts,
        busy:
          parts.isLoading ||
          parts.isFetching ||
          partSearch.trim() !== debouncedPartSearch,
        error: parts.isError,
        options: spareParts,
      });
      if (stockError) {
        toast.error(stockError);
        return;
      }
    }
    submitLock.current = true;
    try {
      const fields = {
        customerName: form.customerName.trim(),
        customerPhone: form.customerPhone.trim(),
        deviceModel: form.deviceModel.trim(),
        deviceColor: form.deviceColor.trim(),
        deviceImei: form.deviceImei.trim(),
        issueDescription: form.issueDescription.trim(),
        notes: form.notes.trim(),
      };
      if (editingId)
        await update.mutateAsync({
          id: editingId,
          ...fields,
          ...(selectedProfile ? { customerProfileId: selectedProfile.id } : {}),
          expectedCompletionDate: form.expectedCompletionDate || null,
          ...(permissions.maintenancePrice
            ? { pricing: buildSimpleRepairPricing(form) }
            : {}),
        });
      else
        await receive.mutateAsync({
          clientRequestId: requestId,
          ...fields,
          ...(selectedProfile ? { customerProfileId: selectedProfile.id } : {}),
          expectedCompletionDate: form.expectedCompletionDate || undefined,
          privacyAcknowledged: true,
          pricing: permissions.maintenancePrice
            ? buildSimpleRepairPricing(form)
            : {
                partSource: "none",
                quantity: 1,
                partCharge: 0,
                laborCharge: 0,
                actualPartCost: null,
                actualLaborCost: 0,
              },
        });
      toast.success(
        editingId
          ? text("تم حفظ التعديل.", "Changes saved.")
          : text(
              "تم استلام الجهاز وحفظ المبلغ، دون تسجيل أي تحصيل.",
              "Device received and charge saved, without recording a collection.",
            ),
      );
      clearForm();
      setFormOpen(!editingId);
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : text(
              "تعذر الحفظ. بيانات النموذج محفوظة، أعد المحاولة.",
              "Could not save. Your draft is preserved; please retry.",
            ),
      );
    } finally {
      submitLock.current = false;
    }
  };
  const edit = (record: Repair) =>
    unsaved.confirmClose(() => {
      identityGeneration.current++;
      setSelectedProfile(null);
      setLockedCustomerProfileId(record.customerProfileId || null);
      setCustomerPanelOpen(false);
      setRequestId(crypto.randomUUID());
      setForm(simpleRepairFormFromRecord(record));
      setDetails(null);
      setEditingId(record.id);
      setFormOpen(true);
      setPartSearch("");
      setDebouncedPartSearch("");
      unsaved.resetDirty();
    });
  const runStart = async (record: Repair) => {
    if (actionLock.current || !permissions.maintenanceDiagnose) return;
    actionLock.current = true;
    setBusyId(record.id);
    try {
      await start.mutateAsync({ id: record.id });
      setDetails((previous) => (previous?.id === record.id ? null : previous));
      toast.success(
        text("الجهاز قيد العمل الآن.", "The device is now in progress."),
      );
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : text("تعذر بدء العمل.", "Could not start work."),
      );
    } finally {
      actionLock.current = false;
      setBusyId(null);
    }
  };
  const runConfirmed = async () => {
    if (!target || actionLock.current) return;
    if (
      target.kind === "complete" &&
      !(permissions.maintenanceComplete && permissions.maintenancePrice)
    )
      return;
    if (target.kind === "deliver" && !permissions.maintenanceFinancialDelivery)
      return;
    if (target.kind === "cancel" && !permissions.maintenanceCancel) return;
    if (
      target.kind === "deliver" &&
      (deliveryPanelOpen ||
        (deliveryProfile &&
          (!canLinkDelivery || !customerDirectoryReady || existingDebtId)))
    ) {
      toast.error(
        identityCopy(
          "أكمل اختيار الملف أو امسح الاختيار صراحةً قبل التسليم؛ لم يتم الحفظ.",
          "Finish selecting the profile or explicitly clear it before delivery; nothing was saved.",
          "هەڵبژاردنی پەڕگە تەواو بکە یان پێش ڕادەستکردن بە ڕوونی بیسڕەوە؛ هیچ پاشەکەوت نەکراوە.",
        ),
      );
      return;
    }
    if (
      target.kind === "deliver" &&
      paymentMethod === "credit" &&
      !target.record.customerProfileId &&
      !deliveryProfile &&
      existingDebtId &&
      !existingDebtSelectionValid
    ) {
      toast.error(
        text(
          "تعذر التحقق من حساب الدين القديم المختار؛ اختر حساباً جديداً أو أعد البحث قبل التسليم.",
          "Could not verify the selected existing debt account. Choose a new account or search again before delivery.",
        ),
      );
      return;
    }
    if (target.kind === "deliver" && bankEnabled) {
      if (partialDelivery && Number(deliveryCard)>0) { toast.error(text("اقبض العربون الإلكتروني أولاً ثم سلّم نقدياً أو آجلاً؛ دليل التسليم المختلط غير متاح بعد.","Receive the electronic deposit first, then deliver using cash or credit; mixed delivery evidence is not yet available.")); return; }
      const problem=bankSelectionProblem(paymentMethod,"IQD",paymentMethod === "card" ? deliveryBank : undefined,paymentMethod === "card");
      if(problem) { toast.error(problem); return; }
    }
    actionLock.current = true;
    setBusyId(target.record.id);
    try {
      if (target.kind === "complete")
        await complete.mutateAsync({ id: target.record.id });
      else if (target.kind === "deliver")
        await deliver.mutateAsync({
          id: target.record.id,
          paymentMethod,
          ...(bankEnabled ? {requestId:deliveryAllocationRequestId,...(paymentMethod === "card" && deliveryBank ? {bank:deliveryBank} : {})} : {}),
          ...(partialDelivery ? { requestId: deliveryAllocationRequestId, allocations: [
            ...(Number(deliveryCash) > 0 ? [{ paymentMethod: "cash" as const, amountIqd: Number(deliveryCash) }] : []),
            ...(Number(deliveryCard) > 0 ? [{ paymentMethod: "card" as const, amountIqd: Number(deliveryCard), paymentReference: deliveryCardReference }] : []),
          ] } : {}),
          ...(!target.record.customerProfileId &&
          paymentMethod === "credit" &&
          !deliveryProfile &&
          existingDebtId
            ? { existingDebtId }
            : {}),
          ...(creditLinkContext && deliveryProfile
            ? { customerProfileId: deliveryProfile.id }
            : {}),
        });
      else {
        if (!cancellationParts.ready) throw new Error(text("تحقق من استرجاع القطع قبل الإلغاء.", "Confirm physical part returns before cancellation."));
        const payload = { id: target.record.id, reason: reason.trim(), returnedParts: cancellationParts.returnedParts };
        const fingerprint = JSON.stringify(payload);
        if (cancellationKey.current.fingerprint !== fingerprint) cancellationKey.current = { fingerprint, requestId: crypto.randomUUID() };
        await cancel.mutateAsync({
          ...payload,
          requestId: cancellationKey.current.requestId,
        });
        cancellationKey.current = { fingerprint: "", requestId: "" };
      }
      setDetails((previous) =>
        previous?.id === target.record.id ? null : previous,
      );
      toast.success(
        target.kind === "complete"
          ? text(
              "الجهاز جاهز للتسليم. التحصيل لم يسجّل بعد.",
              "The device is ready for delivery. Collection has not been recorded yet.",
            )
          : target.kind === "deliver"
            ? paymentMethod === "credit"
              ? text(
                  "تم التسليم وإضافة المبلغ إلى الديون لنا.",
                  "Device delivered and charge added to receivables.",
                )
              : text(
                  "تم التسليم وتسجيل التحصيل بنجاح.",
                  "Device delivered and collection recorded successfully.",
                )
            : text(
                "تم إلغاء الطلب وحفظ الأثر واستعادة قطعة المخزون إن وجدت.",
                "Request cancelled, its effect recorded and any issued inventory part returned.",
              ),
      );
      setTarget(null);
      clearDeliveryIdentity();
      setReason("");
      setExistingDebtId("");
      setExistingDebtSelectionValid(true);
      await refresh(target.kind === "deliver" && paymentMethod === "credit");
      if(bankEnabled) { setDeliveryBank(undefined); setDeliveryAllocationRequestId(crypto.randomUUID()); await utils.v2bank.invalidate(); }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : text(
              "تعذرت العملية. لم يُغلق التأكيد؛ أعد المحاولة.",
              "The operation failed. Confirmation remains open; please retry.",
            ),
      );
    } finally {
      actionLock.current = false;
      setBusyId(null);
    }
  };
  const print = (record: Repair, delivered = false) => {
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.left = "-9999px";
    frame.style.width = "210mm";
    frame.title = "طباعة إيصال الصيانة";
    const cleanup = () => frame.remove();
    frame.onload = () => {
      setTimeout(() => {
        if (!frame.contentWindow) return cleanup();
        frame.contentWindow.addEventListener("afterprint", cleanup, {
          once: true,
        });
        frame.contentWindow.print();
        setTimeout(cleanup, 60_000);
      }, 350);
    };
    frame.srcdoc = generateSimpleMaintenanceReceipt(
      record,
      settings,
      delivered,
    );
    document.body.appendChild(frame);
  };
  const renderIdentityGeneration = identityGeneration.current;
  const renderDeliveryIdentityGeneration = deliveryIdentityGeneration.current;
  const intakeForm = (
    <div className="space-y-3">
      <MaintenanceIntakeIdentity
        key={`${editingId || "new"}:${requestId}:${renderIdentityGeneration}`}
        selected={selectedProfile}
        lockedCustomerProfileId={lockedCustomerProfileId}
        editing={Boolean(editingId)}
        canLink={canLinkCustomer}
        available={customerDirectoryReady}
        loading={
          Boolean(
            customerWorkflow &&
            (customerWorkflow.isLoading ||
              customerWorkflow.isFetching ||
              !customerWorkflow.data),
          ) && !customerWorkflow?.isError
        }
        error={Boolean(customerWorkflow?.isError)}
        disabled={formPending}
        onRetry={() => void customerWorkflow?.refetch()}
        onOpenChange={setCustomerPanelOpen}
        onDirtyChange={(dirty) => {
          if (dirty) unsaved.markDirty();
        }}
        onSelect={(profile) => {
          if (
            identityGeneration.current !== renderIdentityGeneration ||
            formPending ||
            !canLinkCustomer ||
            !customerDirectoryReady ||
            lockedCustomerProfileId
          )
            return;
          setSelectedProfile(profile);
          setCustomerPanelOpen(false);
          setForm((previous) => ({
            ...previous,
            customerName: profile.name,
            customerPhone: profile.phone || "",
          }));
          unsaved.markDirty();
        }}
        onClear={() => {
          if (
            identityGeneration.current !== renderIdentityGeneration ||
            formPending ||
            lockedCustomerProfileId
          )
            return;
          identityGeneration.current++;
          setSelectedProfile(null);
          setCustomerPanelOpen(false);
          unsaved.markDirty();
        }}
      />
      <SimpleMaintenanceForm
        form={form}
        customerIdentityLocked={Boolean(lockedCustomerProfileId)}
        editing={Boolean(editingId)}
        canPrice={permissions.maintenancePrice}
        canParts={permissions.maintenanceParts}
        pending={formPending}
        partOptions={spareParts}
        partsError={parts.isError}
        partsLoading={parts.isLoading}
        partsRefreshing={
          parts.isFetching || partSearch.trim() !== debouncedPartSearch
        }
        partSearch={partSearch}
        onPartSearch={setPartSearch}
        onPartsRetry={() => void parts.refetch()}
        onChange={onChange}
        onSubmit={submit}
        onClose={() =>
          unsaved.confirmClose(() => {
            clearForm();
            setFormOpen(false);
          })
        }
      />
    </div>
  );
  if (legacySearch !== null)
    return (
      <section
        className="milon-v8-page space-y-4"
        data-milon-page="ExternalMaintenanceTab"
        dir={isRtl ? "rtl" : "ltr"}
      >
        {fromClaim && (
          <Button asChild variant="outline">
            <Link href={warrantyClaimsHref(claimId)}>
              {text("العودة إلى مطالبات الضمان", "Back to warranty claims")}
            </Link>
          </Button>
        )}
        <Button
          variant="outline"
          className="min-h-12"
          onClick={() => {
            if (localLeave && !localLeave.confirm()) return;
            returningFromLegacy.current = true;
            setDetails(null);
            setLegacyRecordId(null);
            setLegacySearch(null);
          }}
        >
          <ArrowRight className="pearl-icon-gap h-4 w-4" />
          {text("العودة إلى الصيانة البسيطة", "Back to daily maintenance")}
        </Button>
        <p className="text-sm text-muted-foreground">
          {text(
            "طلبات سابقة محفوظة بمراحلها الأصلية. الاستلام الجديد يتم من الشاشة البسيطة فقط.",
            "Previous requests retain their original stages. Receive new devices using the daily maintenance screen only.",
          )}
        </p>
        <Suspense
          fallback={
            <p className="milon-v8-state" role="status">
              {text("جاري تحميل السجل السابق…", "Loading previous requests…")}
            </p>
          }
        >
          <LegacyExternalMaintenanceTab
            initialSearch={legacySearch}
            initialRecordId={legacyRecordId}
          />
        </Suspense>
      </section>
    );
  return (
    <div
      ref={dailyReturnRef}
      tabIndex={-1}
      aria-label={text("الصيانة اليومية", "Daily maintenance")}
      className="pearl-maintenance-external milon-v8-page space-y-6"
      data-milon-page="ExternalMaintenanceTab"
      dir={isRtl ? "rtl" : "ltr"}
    >
      {repairId !== null && (
        <section
          aria-label={text("طلب الصيانة المرتبط", "Linked repair request")}
          className="milon-v8-panel space-y-3 p-4"
        >
          {fromClaim && (
            <Button asChild variant="outline">
              <Link href={warrantyClaimsHref(claimId)}>
                {text("العودة إلى مطالبات الضمان", "Back to warranty claims")}
              </Link>
            </Button>
          )}
          {!permissions.maintenanceView ? (
            <p role="alert">
              {text(
                "لا تملك صلاحية عرض الصيانة.",
                "You do not have permission to view maintenance.",
              )}
            </p>
          ) : !validServiceRecordId(repairId) ? (
            <p role="alert">
              {text(
                "معرّف طلب الصيانة غير صالح.",
                "Invalid repair request identifier.",
              )}
            </p>
          ) : requestedRepair.isError ? (
            <div role="alert">
              <p>
                {text(
                  "تعذر تحميل طلب الصيانة المرتبط.",
                  "Could not load the linked repair request.",
                )}
              </p>
              <Button
                variant="outline"
                onClick={() => void requestedRepair.refetch()}
              >
                {text("إعادة المحاولة", "Retry")}
              </Button>
            </div>
          ) : requestedRepair.isLoading ? (
            <p role="status">
              {text(
                "جاري تحميل طلب الصيانة المرتبط…",
                "Loading linked repair request…",
              )}
            </p>
          ) : !requestedRepair.data || requestedRepair.data.id !== repairId ? (
            <p role="status">
              {text(
                "طلب الصيانة غير موجود أو غير متاح.",
                "Repair request not found or unavailable.",
              )}
            </p>
          ) : (
            <Button
              variant="outline"
              onClick={() => setDetails(requestedRepair.data)}
            >
              {text("فتح تفاصيل الطلب المرتبط", "Open linked repair details")} ·{" "}
              <bdi>{repairId}</bdi>
            </Button>
          )}
        </section>
      )}
      {formOpen &&
      (editingId
        ? permissions.maintenanceDiagnose
        : permissions.maintenanceReceive) ? (
        customerAccounts ? (
          <Dialog
            open={formOpen}
            onOpenChange={(open) => {
              if (!open && !formPending && !submitLock.current)
                unsaved.confirmClose(() => {
                  clearForm();
                  setFormOpen(false);
                });
            }}
          >
            <DialogContent
              className="pearl-maintenance-dialog pearl-intake-dialog sm:max-w-5xl"
              data-milon-page="ExternalMaintenanceTab"
              showCloseButton={false}
              dir={isRtl ? "rtl" : "ltr"}
            >
              <DialogHeader className="sr-only">
                <DialogTitle>
                  {text(
                    "استلام جهاز جديد أو تعديل طلب",
                    "Receive a device or edit a repair",
                  )}
                </DialogTitle>
                <DialogDescription>
                  {text(
                    "بيانات العميل والجهاز والتسعير. الاستلام لا يسجل تحصيلاً.",
                    "Customer, device and pricing details. Reception does not record a collection.",
                  )}
                </DialogDescription>
              </DialogHeader>
              {intakeForm}
            </DialogContent>
          </Dialog>
        ) : (
          intakeForm
        )
      ) : permissions.maintenanceReceive ? (
        <div className="flex justify-end">
          <Button
            className="h-12 rounded-xl px-5 text-base"
            onClick={() => {
              clearForm();
              setFormOpen(true);
            }}
          >
            <Plus className="pearl-icon-gap h-4 w-4" />
            {text("استلام جهاز جديد", "Receive a device")}
          </Button>
        </div>
      ) : null}
      {customerAccounts ? (
        <MaintenanceCustomerAccountWorkspace
          api={customerAccounts as any}
          canView={permissions.maintenanceView}
          canSettle={permissions.maintenanceFinancialDelivery}
          canCollectDebt={
            permissions.maintenanceFinancialDelivery && permissions.debtsManage
          }
          loadingDeviceId={loadingDeviceId}
          onOpenDevice={(id) => void openCustomerDevice(id)}
          onInvalidateFinancialEffects={invalidateCustomerAccountEffects}
          onExportInvoice={exportCustomerInvoice}
          onPrintInvoice={printCustomerInvoice}
        />
      ) : (
        <section
          aria-labelledby="simple-repair-register-title"
          className="counter-panel milon-v8-panel space-y-4 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="simple-repair-register-title"
              className="milon-v8-section-title text-xl font-extrabold text-foreground"
            >
              {text("سجل الصيانة", "Maintenance register")}
            </h2>
            <span className="text-sm text-muted-foreground">
              {list.data
                ? text(
                    uiCopy`${list.data.pagination.total} طلب ضمن العرض`,
                    `${list.data.pagination.total} requests in this view`,
                  )
                : ""}
            </span>
          </div>
          <div className="counter-toolbar milon-v8-toolbar flex-col justify-between lg:flex-row lg:items-center">
            <div className="xm-torino-control-group flex flex-wrap gap-2">
              {(
                [
                  ["active", "النشطة"],
                  ["completed", "جاهزة للتسليم"],
                  ["delivered", "تم التسليم"],
                  ["all", "الكل"],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  variant={statusFilter === value ? "default" : "outline"}
                  aria-pressed={statusFilter === value}
                  className="min-h-11 rounded-xl px-4"
                  onClick={() => {
                    setStatusFilter(value);
                    setPage(1);
                  }}
                >
                  {text(
                    label,
                    {
                      active: "Active",
                      completed: "Ready for delivery",
                      delivered: "Delivered",
                      all: "All",
                    }[value],
                  )}
                </Button>
              ))}
            </div>
            <div className="relative lg:w-80">
              <Search
                className="pearl-search-icon pointer-events-none absolute h-5 w-5 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                name="externalMaintenanceSearch"
                aria-label={text(
                  "بحث في طلبات الصيانة",
                  "Search repair requests",
                )}
                placeholder={text(
                  "بحث باسم الزبون أو الجهاز أو الهاتف…",
                  "Search customer, device or phone\u2026",
                )}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pearl-search-input h-12 rounded-xl bg-card"
              />
            </div>
          </div>
          {list.isError ? (
            <MaintenanceListState
              state="error"
              title={text(
                "تعذر تحميل سجل الصيانة",
                "Could not load maintenance register",
              )}
              description={
                list.error?.message ||
                text(
                  "أعد المحاولة دون عرض بيانات ناقصة.",
                  "Retry without displaying incomplete data.",
                )
              }
              onRetry={() => void list.refetch()}
            />
          ) : list.isLoading ? (
            <MaintenanceListState
              state="loading"
              title={text(
                "جاري تحميل سجل الصيانة",
                "Loading maintenance register",
              )}
              description={text(
                "نحمّل الطلبات ومبالغها من المتجر.",
                "Loading requests and their charges from the store.",
              )}
            />
          ) : !list.data?.items.length ? (
            <MaintenanceListState
              state="empty"
              title={text(
                "لا توجد طلبات ضمن هذا العرض",
                "No requests in this view",
              )}
              description={text(
                "غيّر الفلتر أو امسح البحث. استلام جهاز جديد يتم من النموذج أعلاه.",
                "Change the filter or clear search. Receive a new device using the form above.",
              )}
            />
          ) : (
            <>
              <div
                className="counter-table-wrap milon-v8-scroll hidden md:block"
                role="region"
                tabIndex={0}
                aria-label={text(
                  "جدول سجل الصيانة — مرّر لعرض كل الأعمدة",
                  "Maintenance register table — scroll to view all columns",
                )}
              >
                <table className="pearl-maintenance-table w-full text-base">
                  <caption className="sr-only">
                    {text(
                      "طلبات الصيانة ومبالغها وحالاتها ضمن العرض الحالي",
                      "Repair requests, charges and statuses in the current view",
                    )}
                  </caption>
                  <thead className="bg-muted/60 text-sm text-muted-foreground">
                    <tr>
                      {[
                        "الزبون / الجهاز",
                        "العطل المحتمل",
                        "سعر القطعة",
                        "أجرة العمل",
                        "الإجمالي",
                        "الحالة / الإجراء",
                      ].map((title) => (
                        <th
                          key={title}
                          scope="col"
                          className="whitespace-nowrap px-4 py-4 font-bold"
                        >
                          {text(
                            title,
                            {
                              "الزبون / الجهاز": "Customer / device",
                              "العطل المحتمل": "Reported issue",
                              "سعر القطعة": "Part charge",
                              "أجرة العمل": "Labor charge",
                              الإجمالي: "Total",
                              "الحالة / الإجراء": "Status / action",
                            }[title] || title,
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((record) => {
                      const pricing = readSimpleMaintenanceSnapshot(
                        record.workflowTemplateSnapshot,
                      )?.pricing;
                      return (
                        <tr
                          key={record.id}
                          className="border-t border-border align-top"
                        >
                          <td className="min-w-48 px-4 py-5">
                            <p className="font-bold text-foreground">
                              {record.customerName}
                            </p>
                            <MaintenanceCustomerIdentity
                              customerProfileId={record.customerProfileId}
                            />
                            <p className="mt-1 text-sm text-foreground">
                              {record.deviceModel}
                            </p>
                            <p className="mt-1 text-sm text-muted-foreground">
                              {record.customerPhone ||
                                formatDate(record.receivedDate)}
                            </p>
                          </td>
                          <td className="max-w-64 px-4 py-5">
                            <p className="break-words">
                              {record.issueDescription || "—"}
                            </p>
                            {pricing?.partDescription ? (
                              <p className="mt-1 text-sm text-muted-foreground">
                                {uiCopy("القطعة: ")}
                                {pricing.partDescription}
                              </p>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-5 tabular-nums">
                            {pricing
                              ? money(pricing.partCharge)
                              : text("غير مفصّل", "Not itemized")}
                          </td>
                          <td className="whitespace-nowrap px-4 py-5 tabular-nums">
                            {pricing
                              ? money(pricing.laborCharge)
                              : text("غير مفصّل", "Not itemized")}
                          </td>
                          <td className="whitespace-nowrap px-4 py-5 font-extrabold tabular-nums">
                            {money(Number(record.chargeAmount || 0))}
                          </td>
                          <td className="min-w-56 px-4 py-4">
                            {renderStatus(record)}
                            <div className="mt-3">{renderActions(record)}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="space-y-3 md:hidden">
                {list.data.items.map((record) => {
                  const pricing = readSimpleMaintenanceSnapshot(
                    record.workflowTemplateSnapshot,
                  )?.pricing;
                  return (
                    <article
                      key={record.id}
                      className="pearl-maintenance-register-row p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="break-words text-lg font-extrabold">
                            {record.customerName}
                          </h3>
                          <MaintenanceCustomerIdentity
                            customerProfileId={record.customerProfileId}
                          />
                          <p className="mt-1 flex items-center gap-2 text-sm">
                            <Smartphone className="h-4 w-4 shrink-0" />
                            {record.deviceModel}
                          </p>
                        </div>
                        {renderStatus(record)}
                      </div>
                      <p className="mt-4 break-words text-base">
                        {record.issueDescription || "—"}
                      </p>
                      {pricing?.partDescription ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {uiCopy("القطعة: ")}
                          {pricing.partDescription}
                        </p>
                      ) : null}
                      <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-muted/50 p-3 text-sm">
                        <div>
                          <p className="text-muted-foreground">
                            {uiCopy("سعر القطعة")}
                          </p>
                          <strong>
                            {pricing
                              ? money(pricing.partCharge)
                              : text("غير مفصّل", "Not itemized")}
                          </strong>
                        </div>
                        <div>
                          <p className="text-muted-foreground">
                            {uiCopy("أجرة العمل")}
                          </p>
                          <strong>
                            {pricing
                              ? money(pricing.laborCharge)
                              : text("غير مفصّل", "Not itemized")}
                          </strong>
                        </div>
                        <div className="col-span-2 mt-2 flex justify-between border-t border-border pt-2">
                          <span>{uiCopy("الإجمالي المطلوب")}</span>
                          <strong className="text-lg">
                            {money(Number(record.chargeAmount || 0))}
                          </strong>
                        </div>
                      </div>
                      <div className="mt-3">{renderActions(record)}</div>
                    </article>
                  );
                })}
              </div>
              <DataPagination
                pagination={list.data.pagination}
                onPageChange={setPage}
                showLimitSelector={false}
              />
            </>
          )}
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-muted-foreground underline underline-offset-4"
            onClick={() =>
              unsaved.confirmClose(() => {
                setDetails(null);
                setLegacyRecordId(null);
                setLegacySearch("");
              })
            }
          >
            {text(
              "عرض وإدارة الطلبات السابقة",
              "View and manage previous requests",
            )}
          </button>
        </section>
      )}
      <AlertDialog
        open={Boolean(target)}
        onOpenChange={(open) => {
          if (!open && !actionLock.current && !deliveryPanelOpen) {
            setTarget(null);
            clearDeliveryIdentity();
            setReason("");
            setExistingDebtId("");
            setExistingDebtSelectionValid(true);
          }
        }}
      >
        <AlertDialogContent
          className="pearl-maintenance-dialog pearl-maintenance-confirmation"
          data-milon-page="ExternalMaintenanceTab"
          aria-busy={Boolean(busyId)}
          dir={isRtl ? "rtl" : "ltr"}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target?.kind === "complete"
                ? text(
                    "الجهاز جاهز للتسليم؟",
                    "Is the device ready for delivery?",
                  )
                : target?.kind === "deliver"
                  ? text(
                      "تسليم الجهاز وتسجيل المبلغ",
                      "Deliver device and record payment",
                    )
                  : text("إلغاء طلب الصيانة", "Cancel repair request")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target?.record.deviceModel} — {target?.record.customerName}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {target?.kind === "cancel" ? (
            <div>
              <Label htmlFor="simple-repair-cancel-reason">
                {text("سبب الإلغاء", "Cancellation reason")}
              </Label>
              <Input
                id="simple-repair-cancel-reason"
                disabled={Boolean(busyId)}
                className="mt-2 h-12"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder={text(
                  "مثلاً: الزبون لا يرغب بالإصلاح",
                  "For example: customer declined the repair",
                )}
                aria-invalid={reason.length > 0 && reason.trim().length < 5}
                aria-describedby="simple-repair-cancel-help simple-repair-cancel-effect"
              />
              <p
                id="simple-repair-cancel-help"
                className="mt-2 text-sm text-muted-foreground"
              >
                {text(
                  "اكتب سبباً من خمسة محارف على الأقل بعد إزالة المسافات الطرفية (الحد الأقصى 500).",
                  "Enter at least five characters after trimming surrounding spaces (maximum 500).",
                )}
              </p>
              <p
                id="simple-repair-cancel-effect"
                className="mt-2 text-sm text-muted-foreground"
              >
                {text(
                  "الطلب يبقى مؤرشفاً كملغي؛ لا تستعاد قطعة إلا بعد إثبات إرجاعها فعلياً. رد الجهاز إجراء عهدة مستقل. الجهاز المسلّم لا يمكن إلغاؤه هنا.",
                  "The request remains archived as cancelled; a part is restored only after its physical return is confirmed. Device release is a separate custody operation. Delivered devices cannot be cancelled here.",
                )}
              </p>
              <MaintenanceCancellationParts review={cancellationParts} />
            </div>
          ) : (
            <>
              <div className="rounded-xl bg-muted p-4">
                <p className="text-sm text-muted-foreground">
                  {text("المبلغ المطلوب من الزبون", "Customer charge")}
                </p>
                <p
                  className="milon-v8-number mt-1 overflow-x-auto whitespace-nowrap text-2xl font-extrabold"
                  dir="ltr"
                >
                  {money(Number(target?.record.chargeAmount || 0))}
                </p>
              </div>
              {target?.kind === "complete" ? (
                <RepairStockSummary record={target.record} confirmation />
              ) : null}
              {target?.kind === "deliver" ? (
                <div>
                  <Label htmlFor="simple-repair-payment">
                    {text("طريقة الدفع", "Payment method")}
                  </Label>
                  <Select
                    value={paymentMethod}
                    disabled={Boolean(busyId) || partialDelivery}
                    onValueChange={(value) => {
                      if (actionLock.current) return;
                      clearDeliveryIdentity();
                      setPaymentMethod(value as typeof paymentMethod);
                      setExistingDebtId("");
                      setExistingDebtSelectionValid(true);
                    }}
                  >
                    <SelectTrigger
                      id="simple-repair-payment"
                      className="mt-2 h-12"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(paymentLabels).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {text(label, paymentEnglishLabels[value] || value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {bankEnabled && paymentMethod === "card" && !partialDelivery && <BankDocumentControl enabled={permissions.accountingManage} disabled={Boolean(busyId)} currency="IQD" paymentMethod="card" value={deliveryBank} onChange={value=>{setDeliveryBank(value);setDeliveryAllocationRequestId(crypto.randomUUID());}} required />}
                  <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={partialDelivery} disabled={Boolean(busyId)} onChange={e => { setPartialDelivery(e.target.checked); setDeliveryAllocationRequestId(crypto.randomUUID()); if (e.target.checked) setPaymentMethod("credit"); }} />{text("قبض جزئي / مختلط وترحيل الباقي إلى ذمة", "Partial / mixed collection; remaining amount becomes credit")}</label>
                  {partialDelivery && <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div><Label htmlFor="repair-delivery-cash">{text("القبض النقدي الآن IQD", "Cash collected now IQD")}</Label><Input id="repair-delivery-cash" type="number" min="0" step="1" value={deliveryCash} onChange={e => { setDeliveryCash(e.target.value); setDeliveryAllocationRequestId(crypto.randomUUID()); }} /></div>
                    <div><Label htmlFor="repair-delivery-card">{text("القبض الإلكتروني الآن IQD", "Electronic collected now IQD")}</Label><Input id="repair-delivery-card" type="number" min="0" step="1" value={deliveryCard} onChange={e => { setDeliveryCard(e.target.value); setDeliveryAllocationRequestId(crypto.randomUUID()); }} /></div>
                    {Number(deliveryCard) > 0 && <div><Label htmlFor="repair-delivery-card-ref">{text("مرجع الدفع الإلكتروني", "Electronic payment reference")}</Label><Input id="repair-delivery-card-ref" value={deliveryCardReference} onChange={e => { setDeliveryCardReference(e.target.value); setDeliveryAllocationRequestId(crypto.randomUUID()); }} /></div>}
                    <p className="text-sm text-muted-foreground">{text("تُخصم الودائع الموثقة أولاً؛ يُرحّل المتبقي فقط إلى الذمة. اترك القناتين صفراً للتسليم الآجل الكامل.", "Documented deposits apply first; only the remainder becomes debt. Leave both channels at zero for full credit delivery.")}</p>
                  </div>}
                  <p className="mt-3 text-sm leading-7 text-muted-foreground">
                    {paymentMethod === "credit"
                      ? text(
                          "سيُضاف المبلغ إلى الديون لنا على الزبون، دون تحصيل نقدي الآن.",
                          "The amount will be added to customer receivables; no cash is collected now.",
                        )
                      : text(
                          "سيُسجل التحصيل مرة واحدة في حسابات المتجر. يلزم فتح القاصة للمبلغ النقدي أو البطاقة.",
                          "Collection is recorded once in store accounts. An open cash register is required for cash or card.",
                        )}
                  </p>
                  {paymentMethod === "credit" &&
                  target?.record.customerProfileId ? (
                    <div className="mt-3">
                      <MaintenanceCustomerIdentity
                        customerProfileId={target.record.customerProfileId}
                      />
                      <p className="text-sm text-muted-foreground">
                        {identityCopy(
                          "يُضاف الدين إلى حساب هذا الملف فقط بواسطة الخادم؛ لا نختار حساباً بالاسم أو الهاتف.",
                          "The server adds the debt only to this profile's account; no account is chosen by name or phone.",
                          "ڕاژەکار قەرزەکە تەنها بۆ هەژماری ئەم پەڕگەیە زیاد دەکات؛ بە ناو یان ژمارە هەژمار هەڵنابژێرین.",
                        )}
                      </p>
                    </div>
                  ) : paymentMethod === "credit" && target ? (
                    <>
                      {(canLinkDelivery && customerDirectoryReady) ||
                      deliveryProfile ? (
                        <MaintenanceCreditIdentity
                          key={`${target.record.id}:${renderDeliveryIdentityGeneration}`}
                          selected={deliveryProfile}
                          available={canLinkDelivery && customerDirectoryReady}
                          disabled={Boolean(busyId)}
                          onOpenChange={setDeliveryPanelOpen}
                          onDirtyChange={() => {}}
                          onSelect={(profile) => {
                            if (
                              deliveryIdentityGeneration.current !==
                                renderDeliveryIdentityGeneration ||
                              actionLock.current ||
                              !canLinkDelivery ||
                              !customerDirectoryReady
                            )
                              return;
                            setDeliveryProfile(profile);
                            setDeliveryPanelOpen(false);
                            setExistingDebtId("");
                            setExistingDebtSelectionValid(true);
                          }}
                          onClear={() => {
                            if (
                              deliveryIdentityGeneration.current !==
                                renderDeliveryIdentityGeneration ||
                              actionLock.current
                            )
                              return;
                            clearDeliveryIdentity();
                            setExistingDebtId("");
                            setExistingDebtSelectionValid(true);
                          }}
                        />
                      ) : null}
                      {!deliveryProfile && !deliveryPanelOpen && (
                        <ExistingDebtAccountPicker
                          value={existingDebtId}
                          direction="receivable"
                          currency="IQD"
                          customerName={target.record.customerName}
                          customerPhone={target.record.customerPhone || ""}
                          disabled={Boolean(busyId)}
                          onValidityChange={setExistingDebtSelectionValid}
                          onChange={(id) => {
                            if (actionLock.current) return;
                            clearDeliveryIdentity();
                            setExistingDebtId(id);
                            setExistingDebtSelectionValid(true);
                          }}
                        />
                      )}
                    </>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm leading-7 text-muted-foreground">
                  {target &&
                  readSimpleMaintenanceSnapshot(
                    target.record.workflowTemplateSnapshot,
                  )?.pricing.partSource === "manual" &&
                  readSimpleMaintenanceSnapshot(
                    target.record.workflowTemplateSnapshot,
                  )?.costRecorded === false
                    ? text(
                        "تنبيه: كلفة القطعة الفعلية غير مسجلة، فالربح يبقى تقديرياً. يمكنك الرجوع وتسجيلها قبل تثبيت الجاهزية. ",
                        "Warning: the actual part cost is not recorded, so profit remains estimated. You may go back and record it before confirming readiness. ",
                      )
                    : ""}
                  {text(
                    "تعتمد المبالغ المحفوظة وتُخصم قطعة المخزون إن كانت مرتبطة. هذا الإجراء لا يسجّل تحصيلاً؛ التسليم خطوة مستقلة.",
                    "Saved charges are applied and any linked inventory part is issued. This action does not record collection; delivery is a separate step.",
                  )}
                </p>
              )}
            </>
          )}
          <AlertDialogFooter className="milon-v8-dialog-footer">
            <AlertDialogCancel disabled={Boolean(busyId) || deliveryPanelOpen}>
              {text("رجوع", "Back")}
            </AlertDialogCancel>
            <Button
              onClick={() => void runConfirmed()}
              disabled={
                Boolean(busyId) ||
                deliveryPanelOpen ||
                Boolean(
                  deliveryProfile &&
                  (!canLinkDelivery || !customerDirectoryReady),
                ) ||
                (target?.kind === "cancel" && (reason.trim().length < 5 || !cancellationParts.ready)) ||
                (target?.kind === "deliver" &&
                  paymentMethod === "credit" &&
                  !target.record.customerProfileId &&
                  !deliveryProfile &&
                  Boolean(existingDebtId) &&
                  !existingDebtSelectionValid)
              }
              className={`min-h-12 ${target?.kind === "cancel" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : ""}`}
            >
              {busyId
                ? text("جاري التنفيذ…", "Applying…")
                : target?.kind === "complete"
                  ? text("نعم، جاهز للتسليم", "Yes, ready for delivery")
                  : target?.kind === "deliver"
                    ? text("تأكيد التسليم", "Confirm delivery")
                    : text("تأكيد الإلغاء", "Confirm cancellation")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={Boolean(details)}
        onOpenChange={(open) => !open && setDetails(null)}
      >
        <DialogContent
          className="pearl-maintenance-dialog pearl-device-dialog sm:max-w-xl"
          data-milon-page="ExternalMaintenanceTab"
          dir={isRtl ? "rtl" : "ltr"}
        >
          <DialogHeader>
            <DialogTitle>
              {text("تفاصيل طلب الصيانة", "Repair request details")}
            </DialogTitle>
            <DialogDescription>
              {details?.customerName} — {details?.deviceModel}
            </DialogDescription>
          </DialogHeader>
          {repairId !== null && fromClaim && (
            <Button asChild variant="outline">
              <Link href={warrantyClaimsHref(claimId)}>
                {text("العودة إلى مطالبات الضمان", "Back to warranty claims")}
              </Link>
            </Button>
          )}
          {details ? (
            <div className="pearl-device-detail milon-v8-dialog-body space-y-4 text-base">
              <MaintenanceCustomerIdentity
                customerProfileId={details.customerProfileId}
              />
              <div className="pearl-device-detail-state">
                <span>{text("حالة الإصلاح", "Repair status")}</span>
                {renderStatus(details)}
              </div>
              <p>
                <span className="text-muted-foreground">
                  {text("رقم الطلب: ", "Request number: ")}
                </span>
                <span dir="ltr" className="font-mono text-sm">
                  {details.id}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">
                  {text("العطل المحتمل: ", "Reported issue: ")}
                </span>
                {details.issueDescription || "—"}
              </p>
              <p>
                <span className="text-muted-foreground">
                  {text("تاريخ الاستلام: ", "Received on: ")}
                </span>
                {formatDate(details.receivedDate)}
              </p>
              <p>
                <span className="text-muted-foreground">
                  {text("موعد التسليم المتوقع:", "Expected delivery:")}{" "}
                </span>
                {details.expectedCompletionDate
                  ? formatDate(details.expectedCompletionDate)
                  : text("غير محدد", "Not specified")}
              </p>
              <p>
                <span className="text-muted-foreground">
                  {text("الهاتف / IMEI: ", "Phone / IMEI: ")}
                </span>
                <bdi dir="ltr">{details.customerPhone || "—"}</bdi> /{" "}
                <bdi dir="ltr">{details.deviceImei || "—"}</bdi>
              </p>
              {details.notes ? (
                <p className="break-words whitespace-pre-wrap">
                  {details.notes}
                </p>
              ) : null}
              {details.cancellationReason ? (
                <p className="text-destructive">
                  {text("سبب الإلغاء: ", "Cancellation reason: ")}
                  <bdi>{details.cancellationReason}</bdi>
                </p>
              ) : null}
              <RepairStockSummary record={details} />
              <MaintenanceFinancialPanel id={details.id} status={details.status} record={details} onChanged={() => { void refresh(); }} />
              <p className="rounded-xl bg-muted p-4 text-xl font-extrabold">
                {text("الإجمالي: ", "Total: ")}
                <bdi
                  dir="ltr"
                  className="milon-v8-number inline-block max-w-full overflow-x-auto whitespace-nowrap align-bottom"
                >
                  {money(Number(details.chargeAmount || 0))}
                </bdi>
              </p>
              <p className="text-sm text-muted-foreground">
                {details.status === "delivered" ? (
                  <>
                    {text("تم التسليم — ", "Delivered — ")}
                    {text(
                      paymentLabels[details.paymentMethod || ""] ||
                        "طريقة دفع محفوظة",
                      paymentEnglishLabels[details.paymentMethod || ""] ||
                        "Recorded payment method",
                    )}
                  </>
                ) : (
                  text(
                    "هذا مبلغ الطلب، وليس تحصيلاً قبل التسليم.",
                    "This is the repair charge, not a collection before delivery.",
                  )
                )}
              </p>
              <Button
                variant="outline"
                className="min-h-12 w-full"
                onClick={() => print(details, details.status === "delivered")}
              >
                <Printer className="pearl-icon-gap h-4 w-4" />
                {details.status === "delivered"
                  ? text("طباعة إيصال التسليم", "Print delivery receipt")
                  : text("طباعة إيصال الاستلام", "Print reception receipt")}
              </Button>
              <div className="border-t border-border pt-4">
                <p className="mb-2 text-sm font-semibold text-muted-foreground">
                  {text("إجراءات هذا الجهاز", "Device actions")}
                </p>
                {renderActions(details)}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <UnsavedChangesDialog
        open={unsaved.showDialog}
        onConfirm={unsaved.handleConfirmClose}
        onCancel={unsaved.handleCancelClose}
      />
    </div>
  );
  function renderStatus(record: Repair) {
    const simple = Boolean(
      readSimpleMaintenanceSnapshot(record.workflowTemplateSnapshot),
    );
    const [label, english] = serviceRepairStatus(record.status);
    return (
      <div className="space-y-1">
        <span
          data-status={record.status}
          className={`pearl-maintenance-status inline-flex rounded-lg px-2 py-1 text-sm font-semibold ${record.status === "completed" ? "bg-primary/10 text-primary" : record.status === "cancelled" ? "bg-destructive/10 text-destructive" : "bg-muted text-foreground"}`}
        >
          {text(label, english)}
        </span>
        {!simple ? (
          <p className="text-sm text-muted-foreground">
            {text("طلب سابق", "Previous request")}
          </p>
        ) : null}
      </div>
    );
  }
  function renderActions(record: Repair) {
    const snapshot = readSimpleMaintenanceSnapshot(
      record.workflowTemplateSnapshot,
    );
    const active = ["received", "in_progress"].includes(record.status);
    const canComplete =
      permissions.maintenanceComplete &&
      permissions.maintenancePrice &&
      (snapshot?.pricing.partSource !== "inventory" ||
        permissions.maintenanceParts);
    return (
      <div className="flex flex-wrap gap-2">
        {snapshot &&
        record.status === "received" &&
        permissions.maintenanceDiagnose ? (
          <Button
            disabled={Boolean(busyId)}
            onClick={() => void runStart(record)}
            className="min-h-11 rounded-xl"
          >
            <Wrench className="pearl-icon-gap h-4 w-4" />
            {text("بدء العمل", "Start work")}
          </Button>
        ) : null}
        {snapshot && record.status === "in_progress" && canComplete ? (
          <Button
            disabled={Boolean(busyId)}
            onClick={() => setTarget({ kind: "complete", record })}
            className="min-h-11 rounded-xl"
          >
            <CheckCircle2 className="pearl-icon-gap h-4 w-4" />
            {text("جاهز للتسليم", "Ready for delivery")}
          </Button>
        ) : null}
        {record.status === "completed" &&
        permissions.maintenanceFinancialDelivery ? (
          <Button
            disabled={Boolean(busyId)}
            onClick={() => {
              clearDeliveryIdentity();
              setPaymentMethod("cash");
              setExistingDebtId("");
              setExistingDebtSelectionValid(true);
              setPartialDelivery(false); setDeliveryCash(""); setDeliveryCard(""); setDeliveryCardReference(""); setDeliveryAllocationRequestId(crypto.randomUUID());
              setTarget({ kind: "deliver", record });
            }}
            className="min-h-11 rounded-xl"
          >
            <Check className="pearl-icon-gap h-4 w-4" />
            {text("تسليم وتحصيل", "Deliver & settle")}
          </Button>
        ) : null}
        {!snapshot &&
        !["completed", "delivered", "cancelled"].includes(record.status) ? (
          <Button
            variant="outline"
            className="min-h-11 rounded-xl"
            onClick={() =>
              unsaved.confirmClose(() => {
                setDetails(null);
                setLegacyRecordId(record.id);
                setLegacySearch("");
              })
            }
          >
            {text("متابعة الطلب السابق", "Continue previous request")}
          </Button>
        ) : null}
        {snapshot && active && permissions.maintenanceDiagnose ? (
          <Button
            variant="outline"
            onClick={() => edit(record)}
            className="min-h-11 rounded-xl"
            disabled={formPending}
          >
            <Edit3 className="pearl-icon-gap h-4 w-4" />
            {text("تعديل", "Edit")}
          </Button>
        ) : null}
        <Button
          variant="outline"
          onClick={() => setDetails(record)}
          className="min-h-11 rounded-xl"
        >
          <Eye className="pearl-icon-gap h-4 w-4" />
          {text("التفاصيل / الإيصال", "Details / receipt")}
        </Button>
        {snapshot &&
        !["delivered", "cancelled"].includes(record.status) &&
        permissions.maintenanceCancel ? (
          <Button
            variant="ghost"
            className="h-11 w-11 text-destructive"
            aria-label={text(
              uiCopy`إلغاء صيانة ${record.deviceModel}`,
              `Cancel repair for ${record.deviceModel}`,
            )}
            disabled={Boolean(busyId)}
            onClick={() => {
              setReason("");
              setTarget({ kind: "cancel", record });
            }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
    );
  }
}
