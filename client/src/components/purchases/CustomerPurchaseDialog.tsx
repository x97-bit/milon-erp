import { PosCustomerPicker } from '../sales/pos/PosCustomerPicker';
import type { PosCustomerProfile } from '../sales/pos/customerDirectoryContract';
import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * «شراء من زبون» — buying a (usually used) device from a walk-in customer.
 *
 * Rendered only while open so its tRPC hooks never run on the purchases page
 * by default. The purchase is stored by customerPurchases.create, which writes
 * the supplier_purchases row, the stock or maintenance row and the cash /
 * payable settlement in one transaction.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Banknote,
  Box,
  CheckCircle2,
  Headphones,
  History,
  IdCard,
  Printer,
  Smartphone,
  UserRound,
  Warehouse,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { StockDiscardDialog } from "@/components/inventory/StockDiscardDialog";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ModelCombobox } from "@/components/ModelCombobox";
import { ColorCombobox } from "@/components/ColorCombobox";
import { IPHONE_COLORS, IPHONE_MODELS } from "@shared/iphone-models";
import { businessDate } from "@shared/businessDate";
import {
  CUSTOMER_DEVICE_CONDITION_LABELS,
  CUSTOMER_PURCHASE_SETTLEMENT_LABELS,
  isPlausibleImei,
  normalizeImei,
  type CustomerDeviceCondition,
  type CustomerPurchaseSettlement,
} from "@shared/customerPurchase";
import { computePaymentSplit, type PurchasePaymentMethod } from "@shared/purchasePayment";
import { PurchasePaymentSection, emptyPurchasePayment, validatePurchasePayment, type PurchasePaymentValue } from "@/components/purchases/PurchasePaymentSection";
import { trpc } from "@/lib/trpc";
import { CustomerPurchaseSubmission, isDefinitePurchaseRejection, refreshCommittedCustomerPurchase, type CustomerPurchaseSubmissionState } from "./customerPurchaseSubmission";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { blobToBase64 } from "@/lib/uploadImage";
import {
  generateCustomerPurchaseReceipt,
  printCustomerPurchaseReceipt,
  type CustomerPurchaseReceiptData,
} from "@/utils/customerPurchaseReceipt";

type DeviceType = "phone" | "accessory" | "other";
type Currency = "IQD" | "USD";
type Destination = "inventory" | "maintenance";
const ID_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type IdPhotoType = (typeof ID_PHOTO_TYPES)[number];
export const CUSTOMER_ID_PHOTO_MAX_BYTES = 3 * 1024 * 1024;

interface CustomerPurchaseFormState {
  purchaseDate: string;
  sellerName: string;
  sellerPhone: string;
  sellerIdNumber: string;
  productType: DeviceType;
  model: string;
  name: string;
  color: string;
  storage: string;
  imei: string;
  grade: CustomerDeviceCondition;
  batteryHealth: string;
  conditionNotes: string;
  currency: Currency;
  price: string;
  payment: PurchasePaymentValue;
  destination: Destination;
  salePriceDinar: string;
}

const emptyForm = (): CustomerPurchaseFormState => ({
  purchaseDate: businessDate(),
  sellerName: "",
  sellerPhone: "",
  sellerIdNumber: "",
  productType: "phone",
  model: "",
  name: "",
  color: "",
  storage: "",
  imei: "",
  grade: "good",
  batteryHealth: "",
  conditionNotes: "",
  currency: "IQD",
  price: "",
  payment: { ...emptyPurchasePayment(), method: "cash" },
  destination: "inventory",
  salePriceDinar: "",
});
/** نقد / آجل / جزئي → the stored customer settlement (آجل = دين علينا للزبون). */
const SETTLEMENT_FROM_METHOD: Record<PurchasePaymentMethod, CustomerPurchaseSettlement> = { cash: "cash", credit: "payable", partial: "partial" };

function useDebounced<T>(value: T, delay = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Segmented choice built from radio inputs so it stays keyboard- and screen-reader friendly. */
function Segmented<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
}: {
  name: string;
  legend: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: React.ComponentType<{ className?: string }>; disabled?: boolean; hint?: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={legend} className="cpur-segmented grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(option => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <label
            key={option.value}
            title={option.hint}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-center text-[0.8125rem] font-semibold transition-colors ${
              option.disabled
                ? "cursor-not-allowed border-[var(--counter-line)] opacity-50"
                : active
                  ? "cursor-pointer border-[var(--milon-focus)] bg-[var(--milon-selected)] text-[var(--counter-navy)]"
                  : "cursor-pointer border-[var(--counter-line)] text-muted-foreground hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
            }`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={active}
              disabled={option.disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {Icon && <Icon className="h-4 w-4 shrink-0" />}
            <span className="min-w-0 break-words">{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
      <Icon className="h-4 w-4" />
      {children}
    </h3>
  );
}

/** «مورّد / زبون» switch shown at the top of both purchase dialogs. */
export function PurchaseSourceToggle({
  value,
  onChange,
  disabled,
}: {
  value: "supplier" | "customer";
  onChange: (value: "supplier" | "customer") => void;
  disabled?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className="cpur-source-toggle" data-purchase-source={value}>
      <p className="mb-2 text-sm font-semibold text-muted-foreground">{text("مصدر الشراء", "Purchase source")}</p>
      <div role="radiogroup" aria-label={text("مصدر الشراء", "Purchase source")} className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--milon-hover,#f1f5f9)] p-1">
        {(["supplier", "customer"] as const).map(option => {
          const active = option === value;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => { if (!active) onChange(option); }}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors ${
                active ? "bg-[var(--milon-surface,#fff)] text-[var(--counter-navy)] shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {option === "supplier" ? <Warehouse className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}
              {option === "supplier" ? text("مورّد", "Supplier") : text("زبون", "Customer")}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ImeiHistoryPanel({ imei }: { imei: string }) {
  const { text } = useWorkspaceLanguage();
  const query = trpc.customerPurchases.imeiCheck.useQuery({ imei }, { staleTime: 15_000, retry: false });
  if (query.isLoading) {
    return <p className="mt-2 text-xs text-muted-foreground" role="status">{text("جارِ فحص IMEI في سجلات المتجر…", "Checking IMEI in store records…")}</p>;
  }
  if (query.isError) {
    return <p className="mt-2 text-xs text-[var(--milon-danger,#b42318)]" role="alert">{text("تعذر فحص IMEI الآن؛ سيُعاد الفحص عند الحفظ.", "IMEI check failed; it will be re-checked on save.")}</p>;
  }
  const data = query.data;
  if (!data) return null;
  if (data.blocking) {
    return (
      <div className="mt-2 flex gap-2 rounded-xl border border-[#f4c7c3] bg-[#fdf1f0] p-3 text-[0.8125rem] text-[#8a1c12]" role="alert" data-imei-state="blocked">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {text("هذا IMEI موجود حالياً في متجرك", "This IMEI is already active in your store")}
          {data.blocking.name ? <> — <bdi dir="auto">{data.blocking.name}</bdi></> : null}
          {". "}
          {text("لا يمكن شراؤه مرة ثانية قبل بيعه أو إخراجه.", "It cannot be bought again until it is sold or removed.")}
        </span>
      </div>
    );
  }
  if (!data.sales.length && !data.purchases.length) {
    return (
      <p className="mt-2 flex items-center gap-1.5 text-xs text-[#166534]" data-imei-state="clear">
        <CheckCircle2 className="h-3.5 w-3.5" />
        {text("لا توجد حركة سابقة لهذا IMEI في متجرك.", "No earlier records of this IMEI in your store.")}
      </p>
    );
  }
  return (
    <div className="mt-2 rounded-xl border border-[#f3d9a4] bg-[#fff8eb] p-3 text-[0.8125rem] text-[#7a4b00]" data-imei-state="history">
      <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
        <History className="h-4 w-4" />
        {text("سجل سابق لهذا الجهاز في متجرك", "Earlier records of this device in your store")}
      </p>
      <ul className="space-y-1">
        {data.sales.slice(0, 5).map((sale, index) => (
          <li key={`s-${index}`} className="break-words">
            {text("بيع", "Sold")} <bdi dir="ltr">{sale.saleDate}</bdi>
            {sale.invoiceNumber ? <> · <bdi dir="ltr">{sale.invoiceNumber}</bdi></> : null}
            {sale.customerName ? <> · {text("إلى", "to")} <bdi dir="auto">{sale.customerName}</bdi></> : null}
            {sale.priceDinar ? <> · <bdi dir="ltr">{Number(sale.priceDinar).toLocaleString("en-US")} IQD</bdi></> : null}
          </li>
        ))}
        {data.purchases.slice(0, 5).map((purchase, index) => (
          <li key={`p-${index}`} className="break-words">
            {text("شراء", "Bought")} <bdi dir="ltr">{purchase.purchaseDate}</bdi> · {purchase.source === "customer" ? text("من زبون", "from a customer") : text("من مورد", "from a supplier")}
            {purchase.status === "voided" ? <> · {text("ملغى", "voided")}</> : null}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs opacity-80">{text("تأكد من هوية البائع قبل الشراء.", "Verify the seller's identity before buying.")}</p>
    </div>
  );
}

export interface CustomerPurchaseDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void | Promise<unknown>;
  onSwitchToSupplier: () => void;
  canUsePayable: boolean;
}

export function CustomerPurchaseDialog({ open, onClose, onCreated, onSwitchToSupplier, canUsePayable }: CustomerPurchaseDialogProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const lang: "ar" | "en" = language === "en" ? "en" : "ar";
  const { settings } = useBusinessSettings();
  const { permissions } = usePermissions();
  const [form, setForm] = useState<CustomerPurchaseFormState>(emptyForm);
  const [seller, setSeller] = useState<PosCustomerProfile|null>(null);
  const onCredit = canUsePayable && form.payment.method !== 'cash';
  const directory = trpc.customerDirectory?.workflowAvailability?.useQuery({scope:'debt'}, {enabled:open && onCredit && permissions.purchasesManage, retry:false});
  const [idPhoto, setIdPhoto] = useState<{ file: File; preview: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const discardActionRef = useRef<() => void>(onClose);
  const [created, setCreated] = useState<{ receipt: CustomerPurchaseReceiptData; destination: Destination; priorSalesCount: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const update = <K extends keyof CustomerPurchaseFormState>(key: K, value: CustomerPurchaseFormState[K]) => {
    setDirty(true);
    setError(null);
    setForm(current => ({ ...current, [key]: value }));
  };

  useEffect(() => () => { if (idPhoto) URL.revokeObjectURL(idPhoto.preview); }, [idPhoto]);

  const normalizedImei = normalizeImei(form.imei);
  const debouncedImei = useDebounced(normalizedImei);
  const imeiReady = debouncedImei.length > 0 && isPlausibleImei(debouncedImei) && debouncedImei === normalizedImei;
  const isPhone = form.productType === "phone";
  const deviceName = isPhone ? form.model.trim() : form.name.trim();

  const [submission, setSubmission] = useState<CustomerPurchaseSubmissionState>({ phase: "editing" });
  const submissionRef = useRef<CustomerPurchaseSubmission | null>(null);
  if (!submissionRef.current) submissionRef.current = new CustomerPurchaseSubmission(setSubmission);
  const lifecycle = submissionRef.current;
  const create = trpc.customerPurchases.create.useMutation({ retry: false });
  const busy = create.isPending || submission.phase === "submitting";
  const uncertain = submission.phase === "uncertain";

  const selectSeller = (next: PosCustomerProfile|null) => {
    if (busy || uncertain) return;
    setSeller(next); setDirty(true); setError(null);
    if (next?.id!==seller?.id) {setIdPhoto(null); if(fileInput.current) fileInput.current.value='';}
    setForm(old=>({...old,sellerName:next?.name??'',sellerPhone:next?.phone??'',sellerIdNumber:next?.id===seller?.id?old.sellerIdNumber:''}));
  };
  const validationError = useMemo(() => {
    if (onCredit && directory && (directory.isError || !directory.data || ((seller || directory.data.required) && !directory.data.enabled))) return text('تعذّر تأكيد دليل البائعين. تحقّق من الصلاحية والاتصال.', 'Cannot verify seller directory. Check access and connectivity.');
    if (onCredit && directory?.data?.required && !seller) return text('اختر ملف البائع من دليل الزبائن.', 'Select the seller from the customer directory.');
    if (form.sellerName.trim().length < 2) return text("اكتب اسم البائع", "Enter the seller's name");
    if (!/^[0-9+\-\s]{7,20}$/.test(form.sellerPhone.trim())) return text("رقم هاتف البائع غير صالح", "Seller phone number is invalid");
    if (!deviceName) return isPhone ? text("اختر موديل الجهاز", "Select the device model") : text("اكتب اسم الجهاز", "Enter the device name");
    if (isPhone && !normalizedImei) return text("IMEI مطلوب لشراء هاتف من زبون", "IMEI is required for a phone");
    if (normalizedImei && !isPlausibleImei(normalizedImei)) return text("IMEI غير صالح", "IMEI is invalid");
    const battery = form.batteryHealth.trim();
    if (battery && (!/^\d{1,3}$/.test(battery) || Number(battery) > 100)) return text("نسبة البطارية بين 0 و100", "Battery health must be 0–100");
    const price = Number(form.price);
    if (!Number.isFinite(price) || price <= 0) return text("اكتب سعر الشراء", "Enter the purchase price");
    if (form.currency === "IQD" && !Number.isInteger(price)) return text("سعر الدينار بلا كسور", "IQD price must be a whole number");
    if (form.payment.method !== "cash" && !canUsePayable) return text("الدفع الآجل أو الجزئي يحتاج صلاحية إدارة الديون", "Credit or partial payment needs the debts permission");
    return validatePurchasePayment({ value: form.payment, total: price, currency: form.currency, purchaseDate: form.purchaseDate, allowBankTransfer: false, lang });
  }, [form, deviceName, isPhone, normalizedImei, canUsePayable, text, lang, directory, seller, onCredit]);

  useWorkspaceLeaveGuard(open && dirty && !created, text("تجاهل البيانات غير المحفوظة؟", "Discard unsaved data?"));

  const requestClose = () => {
    if (busy) return;
    if (dirty && !created) { discardActionRef.current = onClose; setConfirmDiscard(true); return; }
    onClose();
  };

  const pickPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!ID_PHOTO_TYPES.includes(file.type as IdPhotoType)) {
      toast.error(text("صيغة الصورة يجب أن تكون JPG أو PNG أو WEBP", "Photo must be JPG, PNG or WEBP"));
      return;
    }
    if (file.size > CUSTOMER_ID_PHOTO_MAX_BYTES) {
      toast.error(text("حجم صورة الهوية أكبر من 3MB", "ID photo is larger than 3MB"));
      return;
    }
    setDirty(true);
    setIdPhoto({ file, preview: URL.createObjectURL(file) });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!permissions.purchasesManage || busy || uncertain || created) return;
    if (validationError) { setError(validationError); return; }
    if (!lifecycle.send({ type: "submit" })) return;
    setError(null);
    let requestSent = false;
    try {
      const photo = idPhoto ? { contentType: idPhoto.file.type as IdPhotoType, base64: await blobToBase64(idPhoto.file) } : undefined;
      const battery = form.batteryHealth.trim() ? Number(form.batteryHealth) : undefined;
      const salePrice = form.salePriceDinar.trim() ? Math.round(Number(form.salePriceDinar)) : undefined;
      const price = Number(form.price);
      const split = computePaymentSplit({ total: price, currency: form.currency, method: form.payment.method, paidAmount: form.payment.paidAmount === "" ? undefined : Number(form.payment.paidAmount) });
      if (!split.ok) { lifecycle.send({ type: "rejected" }); setError(validationError); return; }
      const settlement = SETTLEMENT_FROM_METHOD[form.payment.method];
      requestSent = true;
      const result = await create.mutateAsync({
        purchaseDate: form.purchaseDate,
        seller: { ...(onCredit && seller ? {customerProfileId:seller.id} : {}), name: form.sellerName.trim(), phone: form.sellerPhone.trim(), idNumber: form.sellerIdNumber.trim() || undefined },
        device: {
          productType: form.productType,
          name: deviceName,
          model: isPhone ? deviceName : undefined,
          color: form.color.trim() || undefined,
          storage: form.storage.trim() || undefined,
          imei: normalizedImei || undefined,
        },
        condition: { grade: form.grade, batteryHealth: battery, notes: form.conditionNotes.trim() || undefined },
        currency: form.currency,
        price,
        settlement,
        paidAmount: settlement === "partial" ? split.paid : undefined,
        dueDate: split.remaining > 0 && form.payment.dueDate ? form.payment.dueDate : undefined,
        destination: isPhone ? form.destination : "inventory",
        salePriceDinar: salePrice && salePrice > 0 ? salePrice : undefined,
        idPhoto: photo,
      });
      lifecycle.send({ type: "committed" });
      setCreated({
        destination: result.destination,
        priorSalesCount: result.priorSalesCount,
        receipt: {
          receiptNumber: result.customerPurchaseId,
          purchaseDate: form.purchaseDate,
          createdAt: new Date(),
          sellerName: form.sellerName.trim(),
          sellerPhone: form.sellerPhone.trim(),
          sellerIdNumber: form.sellerIdNumber.trim() || null,
          hasIdPhoto: Boolean(photo),
          deviceName,
          model: isPhone ? deviceName : null,
          color: form.color.trim() || null,
          storage: form.storage.trim() || null,
          imei: normalizedImei || null,
          condition: form.grade,
          batteryHealth: battery ?? null,
          conditionNotes: form.conditionNotes.trim() || null,
          currency: form.currency,
          amount: price,
          settlement,
          paidAmount: split.paid,
          remaining: split.remaining,
          dueDate: split.remaining > 0 && form.payment.dueDate ? form.payment.dueDate : null,
          status: "active",
        },
      });
      setDirty(false);
      toast.success(text("تم تسجيل الشراء من الزبون", "Customer purchase recorded"));
      const refreshed = await refreshCommittedCustomerPurchase(onCreated);
      lifecycle.send({ type: "refresh", ok: refreshed });
    } catch (cause) {
      // A failure after the confirmed response is never a failed purchase.
      if (lifecycle.state.phase === "committed") {
        lifecycle.send({ type: "refresh", ok: false });
        return;
      }
      lifecycle.send({ type: !requestSent || isDefinitePurchaseRejection(cause) ? "rejected" : "unknown" });
      const message = cause instanceof Error ? cause.message : text("تعذر حفظ الشراء", "Unable to save the purchase");
      setError(message);
      toast.error(message);
    }
  };

  const startAnother = () => {
    if (!lifecycle.send({ type: "another" })) return;
    setCreated(null);
    setSeller(null);
    setForm(emptyForm());
    if (idPhoto) URL.revokeObjectURL(idPhoto.preview);
    setIdPhoto(null);
    setDirty(false);
    setError(null);
  };

  const conditionOptions = (Object.keys(CUSTOMER_DEVICE_CONDITION_LABELS) as CustomerDeviceCondition[]).map(value => ({
    value,
    label: CUSTOMER_DEVICE_CONDITION_LABELS[value][lang],
  }));

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) requestClose(); }}>
      <DialogContent
        data-milon-page="SupplierPurchases"
        data-purchase-source="customer"
        className="pearl05 pearl05-modal milon-v8-panel workspace-v7 workspace-v7-dialog workspace-v7-purchase-dialog counter-system"
        showCloseButton={false}
        aria-labelledby="cpur-dialog-title"
        aria-describedby="cpur-dialog-description"
        dir={isRtl ? "rtl" : "ltr"}
        onEscapeKeyDown={event => { if (busy || confirmDiscard) event.preventDefault(); }}
        onPointerDownOutside={event => event.preventDefault()}
      >
        <div className="shrink-0 border-b border-border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--counter-selected)]">
                <UserRound className="h-5 w-5 text-[var(--counter-navy)]" />
              </div>
              <div className="min-w-0">
                <DialogTitle id="cpur-dialog-title" className="text-lg font-bold text-foreground">
                  {text("شراء جهاز من زبون", "Buy a device from a customer")}
                </DialogTitle>
                <DialogDescription id="cpur-dialog-description" className="text-muted-foreground">
                  {text("جهاز مستعمل يدخل المخزن أولاً مع إيصال يوقّعه البائع", "A used device goes to stock first, with a receipt the seller signs")}
                </DialogDescription>
              </div>
            </div>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-xl" aria-label={text("إغلاق نموذج الشراء من زبون", "Close customer purchase form")} disabled={busy} onClick={requestClose}>
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {created ? (
          <div className="workspace-v7-dialog-form">
            <div className="workspace-v7-dialog-body milon-v8-dialog-body space-y-4" data-cpur-state="created">
              {submission.phase === "committed" && submission.refresh === "failed" && <p role="status">{text("الشراء مثبت؛ تعذر تحديث العرض. حدّث البيانات ولا تكرر تسجيل الشراء.", "Purchase committed; refresh failed. Refresh the view, do not record the purchase again.")}</p>}
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#bbf7d0] bg-[#f0fdf4] p-6 text-center">
                <CheckCircle2 className="h-10 w-10 text-[#16a34a]" />
                <p className="text-base font-bold text-foreground">{text("تم تسجيل الشراء", "Purchase recorded")}</p>
                <p className="text-sm text-muted-foreground">
                  <bdi dir="auto">{created.receipt.deviceName}</bdi> · <bdi dir="ltr">{created.receipt.amount.toLocaleString("en-US")} {created.receipt.currency}</bdi>
                </p>
                <p className="text-sm text-muted-foreground">
                  {created.destination === "maintenance" ? text("أُرسل الجهاز إلى الصيانة الداخلية", "The device was sent to internal maintenance") : text("أُضيف الجهاز إلى المخزن", "The device was added to stock")}
                  {" · "}
                  {CUSTOMER_PURCHASE_SETTLEMENT_LABELS[created.receipt.settlement as CustomerPurchaseSettlement]?.[lang]}
                </p>
                {Number(created.receipt.remaining || 0) > 0 && (
                  <p className="text-sm text-muted-foreground" data-cpur-created-split>
                    {text("دُفع", "Paid")} <bdi dir="ltr">{Number(created.receipt.paidAmount || 0).toLocaleString("en-US")} {created.receipt.currency}</bdi>
                    {" · "}{text("المتبقي دين علينا", "Owed")} <bdi dir="ltr">{Number(created.receipt.remaining).toLocaleString("en-US")} {created.receipt.currency}</bdi>
                    {created.receipt.dueDate ? <>{" · "}{text("يستحق", "Due")} <bdi dir="ltr">{created.receipt.dueDate}</bdi></> : null}
                  </p>
                )}
                {created.priorSalesCount > 0 && (
                  <p className="text-xs text-[#7a4b00]">{text(uiCopy`لهذا الجهاز ${created.priorSalesCount} عملية بيع سابقة في متجرك`, `This device has ${created.priorSalesCount} earlier sale(s) in your store`)}</p>
                )}
              </div>
              <p className="text-center text-xs text-muted-foreground">{text("اطبع الإيصال واطلب توقيع البائع وبصمته لإثبات الملكية.", "Print the receipt and have the seller sign it to confirm ownership.")}</p>
            </div>
            <div className="pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer">
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="outline" className="counter-action-secondary h-11 flex-1" onClick={startAnother}>{text("شراء آخر", "Another purchase")}</Button>
                <Button type="button" variant="outline" className="counter-action-secondary h-11 flex-1" onClick={onClose}>{text("إغلاق", "Close")}</Button>
                <Button type="button" className="counter-action-primary h-11 flex-[2] gap-2 rounded-xl font-semibold" onClick={() => printCustomerPurchaseReceipt(generateCustomerPurchaseReceipt(created.receipt, settings))}>
                  <Printer className="h-4 w-4" />
                  {text("طباعة الإيصال", "Print receipt")}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="workspace-v7-dialog-form" noValidate>
            <fieldset disabled={busy || uncertain} className="workspace-v7-dialog-body milon-v8-dialog-body space-y-6">
              <PurchaseSourceToggle value="customer" onChange={() => {
                if (busy || !permissions.purchasesManage) return;
                if (dirty && !created) { discardActionRef.current = onSwitchToSupplier; setConfirmDiscard(true); }
                else onSwitchToSupplier();
              }} />

              <div className="pearl05-form-section">
                <SectionTitle icon={IdCard}>{text("البائع", "Seller")}</SectionTitle>
                {onCredit && directory?.data?.enabled && <PosCustomerPicker scope="debt" required name={form.sellerName} phone={form.sellerPhone} selected={seller} onSelect={selectSeller} onClear={()=>selectSeller(null)} disabled={busy||uncertain} />}
                {seller && !onCredit && <p>{text('الدفع نقداً لا ينشئ ديناً على الملف.', 'Cash does not create a profile debt.')} <button type="button" onClick={()=>selectSeller(null)}>{text('مسح بيانات البائع','Clear seller')}</button></p>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="cpur-seller-name" className="text-[0.8125rem] font-medium text-foreground/80">{text("اسم البائع *", "Seller name *")}</Label>
                    <Input readOnly={!!seller} id="cpur-seller-name" className="mt-1.5 h-11" autoComplete="off" maxLength={255} value={form.sellerName} onChange={e => update("sellerName", e.target.value)} placeholder={text("الاسم الثلاثي", "Full name")} />
                  </div>
                  <div>
                    <Label htmlFor="cpur-seller-phone" className="text-[0.8125rem] font-medium text-foreground/80">{text("رقم الهاتف *", "Phone *")}</Label>
                    <Input readOnly={!!seller?.phone} id="cpur-seller-phone" className="mt-1.5 h-11" dir="ltr" inputMode="tel" autoComplete="off" maxLength={20} value={form.sellerPhone} onChange={e => update("sellerPhone", e.target.value)} placeholder="07xx xxx xxxx" />
                  </div>
                  <div>
                    <Label htmlFor="cpur-seller-id" className="text-[0.8125rem] font-medium text-foreground/80">{text("رقم الهوية (اختياري)", "ID number (optional)")}</Label>
                    <Input id="cpur-seller-id" className="mt-1.5 h-11" dir="ltr" autoComplete="off" maxLength={100} value={form.sellerIdNumber} onChange={e => update("sellerIdNumber", e.target.value)} />
                  </div>
                  <div>
                    <Label className="text-[0.8125rem] font-medium text-foreground/80">{text("صورة الهوية (اختياري)", "ID photo (optional)")}</Label>
                    <input ref={fileInput} type="file" accept={ID_PHOTO_TYPES.join(",")} className="sr-only" aria-label={text("اختيار صورة الهوية", "Choose ID photo")} onChange={e => { pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
                    {idPhoto ? (
                      <div className="mt-1.5 flex items-center gap-3 rounded-xl border border-[var(--counter-line)] p-2">
                        <img src={idPhoto.preview} alt={text("معاينة صورة الهوية", "ID photo preview")} className="h-10 w-14 rounded-md object-cover" />
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="ltr">{idPhoto.file.name}</span>
                        <Button type="button" variant="ghost" size="sm" onClick={() => { URL.revokeObjectURL(idPhoto.preview); setIdPhoto(null); }}>{text("إزالة", "Remove")}</Button>
                      </div>
                    ) : (
                      <Button type="button" variant="outline" className="counter-action-secondary mt-1.5 h-11 w-full gap-2" onClick={() => fileInput.current?.click()}>
                        <IdCard className="h-4 w-4" />
                        {text("إرفاق صورة الهوية", "Attach ID photo")}
                      </Button>
                    )}
                    <p className="mt-1 text-[0.6875rem] text-muted-foreground">{text("تُحفظ بشكل خاص ولا تظهر في الإيصال.", "Stored privately; never printed on the receipt.")}</p>
                  </div>
                </div>
              </div>

              <div className="pearl05-form-section">
                <SectionTitle icon={Smartphone}>{text("الجهاز", "Device")}</SectionTitle>
                <Segmented<DeviceType>
                  name="cpur-device-type"
                  legend={text("نوع الجهاز", "Device type")}
                  value={form.productType}
                  onChange={value => update("productType", value)}
                  options={[
                    { value: "phone", label: text("هاتف", "Phone"), icon: Smartphone },
                    { value: "accessory", label: text("إكسسوار", "Accessory"), icon: Headphones },
                    { value: "other", label: text("أخرى", "Other"), icon: Box },
                  ]}
                />
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {isPhone ? (
                    <div>
                      <Label className="text-[0.8125rem] font-medium text-foreground/80">{text("الموديل *", "Model *")}</Label>
                      <div className="mt-1.5">
                        <ModelCombobox models={IPHONE_MODELS} value={form.model} onValueChange={value => update("model", value)} placeholder={text("ابحث واختر الموديل...", "Search and select model…")} />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <Label htmlFor="cpur-device-name" className="text-[0.8125rem] font-medium text-foreground/80">{text("اسم الجهاز *", "Device name *")}</Label>
                      <Input id="cpur-device-name" className="mt-1.5 h-11" maxLength={255} value={form.name} onChange={e => update("name", e.target.value)} />
                    </div>
                  )}
                  <div>
                    <Label className="text-[0.8125rem] font-medium text-foreground/80">{text("اللون", "Color")}</Label>
                    <div className="mt-1.5">
                      {isPhone ? (
                        <ColorCombobox colors={IPHONE_COLORS} value={form.color} onValueChange={value => update("color", value)} placeholder={text("ابحث واختر اللون...", "Search and select color…")} />
                      ) : (
                        <Input aria-label={text("اللون", "Color")} className="h-11" maxLength={100} value={form.color} onChange={e => update("color", e.target.value)} />
                      )}
                    </div>
                  </div>
                  {isPhone && (
                    <div>
                      <Label htmlFor="cpur-storage" className="text-[0.8125rem] font-medium text-foreground/80">{text("السعة", "Storage")}</Label>
                      <Input id="cpur-storage" className="mt-1.5 h-11" dir="ltr" maxLength={50} value={form.storage} onChange={e => update("storage", e.target.value)} placeholder="256GB" />
                    </div>
                  )}
                  <div className={isPhone ? "" : "sm:col-span-2"}>
                    <Label htmlFor="cpur-imei" className="text-[0.8125rem] font-medium text-foreground/80">{isPhone ? text("IMEI *", "IMEI *") : text("الرقم التسلسلي (اختياري)", "Serial (optional)")}</Label>
                    <Input id="cpur-imei" className="mt-1.5 h-11 font-mono" dir="ltr" inputMode="numeric" autoComplete="off" maxLength={40} value={form.imei} onChange={e => update("imei", e.target.value)} placeholder="35xxxxxxxxxxxxx" />
                    {imeiReady && <ImeiHistoryPanel imei={debouncedImei} />}
                  </div>
                </div>
              </div>

              <div className="pearl05-form-section">
                <SectionTitle icon={Wrench}>{text("حالة الجهاز", "Condition")}</SectionTitle>
                <Segmented<CustomerDeviceCondition> name="cpur-grade" legend={text("حالة الجهاز", "Condition")} value={form.grade} onChange={value => update("grade", value)} options={conditionOptions} />
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="cpur-battery" className="text-[0.8125rem] font-medium text-foreground/80">{text("صحة البطارية %", "Battery health %")}</Label>
                    <Input id="cpur-battery" className="mt-1.5 h-11" dir="ltr" inputMode="numeric" maxLength={3} value={form.batteryHealth} onChange={e => update("batteryHealth", e.target.value.replace(/[^0-9]/g, ""))} placeholder="85" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="cpur-condition-notes" className="text-[0.8125rem] font-medium text-foreground/80">{text("ملاحظات الحالة", "Condition notes")}</Label>
                    <Textarea id="cpur-condition-notes" className="mt-1.5 min-h-11" rows={2} maxLength={1000} value={form.conditionNotes} onChange={e => update("conditionNotes", e.target.value)} placeholder={text("خدوش، شاشة مبدلة، بدون علبة…", "Scratches, replaced screen, no box…")} />
                  </div>
                </div>
              </div>

              <div className="pearl05-form-section">
                <SectionTitle icon={Banknote}>{text("السعر والدفع", "Price and payment")}</SectionTitle>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="text-[0.8125rem] font-medium text-foreground/80">{text("العملة", "Currency")}</Label>
                    <div className="mt-1.5">
                      <Segmented<Currency> name="cpur-currency" legend={text("العملة", "Currency")} value={form.currency} onChange={value => update("currency", value)} options={[{ value: "IQD", label: text("دينار IQD", "Dinar IQD") }, { value: "USD", label: text("دولار USD", "Dollar USD") }]} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="cpur-price" className="text-[0.8125rem] font-medium text-foreground/80">{text("سعر الشراء *", "Purchase price *")} ({form.currency})</Label>
                    <Input id="cpur-price" className="mt-1.5 h-11 font-mono" dir="ltr" inputMode="decimal" value={form.price} onChange={e => update("price", e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" />
                  </div>
                  <div className="sm:col-span-2">
                    <PurchasePaymentSection
                      idPrefix="cpur-pay"
                      value={form.payment}
                      onChange={payment => { setDirty(true); setError(null); setForm(current => ({ ...current, payment })); }}
                      total={Number(form.price) > 0 ? Number(form.price) : 0}
                      currency={form.currency}
                      purchaseDate={form.purchaseDate}
                      allowBankTransfer={false}
                      disabledMethods={canUsePayable ? [] : ["credit", "partial"]}
                      disabledHint={canUsePayable ? undefined : text("الآجل والجزئي يحتاجان صلاحية إدارة الديون.", "Credit and partial need the debts permission.")}
                      creditLabel={{ ar: "آجل (دين علينا)", en: "Credit (we owe)" }}
                      partyLabel={form.sellerName.trim() || undefined}
                    />
                  </div>
                </div>
              </div>
              <div className="pearl05-form-section">
                <SectionTitle icon={Warehouse}>{text("الوجهة والتاريخ", "Destination and date")}</SectionTitle>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Segmented<Destination>
                      name="cpur-destination"
                      legend={text("وجهة الجهاز", "Device destination")}
                      value={isPhone ? form.destination : "inventory"}
                      onChange={value => update("destination", value)}
                      options={[
                        { value: "inventory", label: text("المخزن", "Stock"), icon: Warehouse },
                        { value: "maintenance", label: text("الصيانة أولاً", "Maintenance first"), icon: Wrench, disabled: !isPhone },
                      ]}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cpur-date" className="text-[0.8125rem] font-medium text-foreground/80">{text("تاريخ الشراء", "Purchase date")}</Label>
                    <Input id="cpur-date" type="date" className="mt-1.5 h-11" dir="ltr" value={form.purchaseDate} max={businessDate()} onChange={e => update("purchaseDate", e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="cpur-sale-price" className="text-[0.8125rem] font-medium text-foreground/80">{text("سعر البيع المقترح (دينار، اختياري)", "Suggested sale price (IQD, optional)")}</Label>
                    <Input id="cpur-sale-price" className="mt-1.5 h-11 font-mono" dir="ltr" inputMode="numeric" value={form.salePriceDinar} onChange={e => update("salePriceDinar", e.target.value.replace(/[^0-9]/g, ""))} placeholder="0" />
                  </div>
                </div>
              </div>
            </fieldset>
            {uncertain && <p className="workspace-v7-inline-error mx-4" role="alert">{text("نتيجة الشراء غير مؤكدة. احتفظ بالمسودة وتحقّق من سجل الشراء أو إيصال العملية؛ لا تكرر الشراء أو الدفع.", "Purchase outcome unknown. Keep the draft and verify the purchase history or operation receipt; do not repeat the purchase or payment.")}</p>}
            {!uncertain && error && <p className="workspace-v7-inline-error mx-4" role="alert">{error}</p>}
            <div className="pearl05-form-footer workspace-v7-dialog-footer milon-v8-dialog-footer">
              <div className="flex gap-3">
                <Button type="button" variant="outline" onClick={requestClose} disabled={busy} className="counter-action-secondary h-11 flex-1">{text("إلغاء", "Cancel")}</Button>
                <Button type="submit" disabled={busy || uncertain} className="counter-action-primary h-11 flex-[2] rounded-xl font-semibold">
                  {busy ? text("جارِ الحفظ…", "Saving…") : text("تسجيل الشراء", "Record purchase")}
                </Button>
              </div>
            </div>
          </form>
        )}

        <StockDiscardDialog open={confirmDiscard} onKeep={() => setConfirmDiscard(false)}
          description={text("لم يُحفظ هذا الشراء بعد.", "This purchase has not been saved yet.")}
          onDiscard={() => { setConfirmDiscard(false); setDirty(false); discardActionRef.current(); }} />
      </DialogContent>
    </Dialog>
  );
}

/** Documented void with a reason; replaces delete for customer purchases. */
export function CustomerPurchaseVoidDialog({ purchaseId, name, onClose, onVoided }: { purchaseId: string; name: string; onClose: () => void; onVoided: () => void | Promise<unknown> }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const { permissions } = usePermissions();
  const [reason, setReason] = useState("");
  useWorkspaceLeaveGuard(reason.trim().length > 0, text("تجاهل سبب إلغاء الشراء؟", "Discard the purchase void reason?"));
  const [error, setError] = useState<string | null>(null);
  const [committed, setCommitted] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const voidPurchase = trpc.customerPurchases.void.useMutation({
    retry: false,
    onSuccess: async () => {
      setCommitted(true);
      toast.success(text("تم إلغاء الشراء وعكس أثره المالي", "Purchase voided and its money effect reversed"));
      const refreshed = await refreshCommittedCustomerPurchase(onVoided);
      if (refreshed) await refreshCommittedCustomerPurchase(onClose);
      else setRefreshFailed(true);
    },
    onError: err => setError(err.message),
  });
  const busy = voidPurchase.isPending;
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="workspace-v7 workspace-v7-dialog counter-system sm:max-w-md" dir={isRtl ? "rtl" : "ltr"} aria-describedby="cpur-void-description">
        <div className="space-y-4 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#fdf1f0]"><Ban className="h-5 w-5 text-[#b42318]" /></div>
            <div className="min-w-0">
              <DialogTitle className="text-lg font-bold">{text("إلغاء الشراء من الزبون", "Void customer purchase")}</DialogTitle>
              <DialogDescription id="cpur-void-description" className="text-sm text-muted-foreground break-words">
                <bdi dir="auto">{name}</bdi> — {text("يُعاد المبلغ للقاصة أو يُلغى الدين، ويخرج الجهاز من المخزن، ويبقى السجل محفوظاً.", "Cash returns to the till or the payable is cancelled, the device leaves stock, and the record is kept.")}
              </DialogDescription>
            </div>
          </div>
          <div>
            <Label htmlFor="cpur-void-reason" className="text-[0.8125rem] font-medium">{text("سبب الإلغاء *", "Reason *")}</Label>
            <Textarea id="cpur-void-reason" className="mt-1.5" rows={3} maxLength={500} value={reason} disabled={busy} onChange={e => { setReason(e.target.value); setError(null); }} />
          </div>
          {error && <p className="workspace-v7-inline-error" role="alert">{error}</p>}
          {committed && refreshFailed && <p role="status">{text("الإلغاء مثبت؛ تعذر تحديث العرض. لا تكرر الإلغاء.", "Void committed; refresh failed. Do not void again.")}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-11 flex-1" disabled={busy} onClick={onClose}>{text("رجوع", "Back")}</Button>
            <Button
              type="button"
              variant="destructive"
              className="h-11 flex-1"
              disabled={busy || committed || reason.trim().length < 3}
              onClick={() => { if (!permissions.purchasesManage || busy || committed || reason.trim().length < 3) return; voidPurchase.mutate({ id: purchaseId, reason: reason.trim() }); }}
            >
              {busy ? text("جارِ الإلغاء…", "Voiding…") : text("تأكيد الإلغاء", "Confirm void")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Fetches a saved customer purchase and prints its receipt once, then reports done. */
export function CustomerPurchaseReceiptPrinter({ purchaseId, onDone }: { purchaseId: string; onDone: () => void }) {
  const { text } = useWorkspaceLanguage();
  const { settings, isLoaded } = useBusinessSettings();
  const query = trpc.customerPurchases.get.useQuery({ purchaseId }, { retry: false, staleTime: 0 });
  const printed = useRef(false);
  useEffect(() => {
    if (printed.current) return;
    if (query.isError) {
      printed.current = true;
      toast.error(query.error?.message || text("تعذر تحميل إيصال الشراء", "Unable to load the purchase receipt"));
      onDone();
      return;
    }
    const row = query.data;
    if (!row || !isLoaded) return;
    printed.current = true;
    const purchase = row.purchase as Record<string, any>;
    printCustomerPurchaseReceipt(generateCustomerPurchaseReceipt({
      receiptNumber: row.id,
      purchaseDate: purchase.purchaseDate,
      createdAt: row.createdAt,
      sellerName: row.sellerName,
      sellerPhone: row.sellerPhone,
      sellerIdNumber: row.sellerIdNumber,
      hasIdPhoto: row.hasIdPhoto,
      deviceName: purchase.name || purchase.model || "",
      model: purchase.model,
      color: purchase.color,
      storage: purchase.storage,
      imei: purchase.imei,
      condition: row.deviceCondition,
      batteryHealth: row.batteryHealth,
      conditionNotes: row.conditionNotes,
      currency: row.currency,
      amount: Number(row.amount),
      settlement: row.settlement,
      paidAmount: row.paymentTerms ? row.paymentTerms.paid : undefined,
      remaining: row.paymentTerms ? row.paymentTerms.remaining : undefined,
      dueDate: row.paymentTerms?.dueDate ?? null,
      status: row.status,
      voidReason: row.voidReason,
    }, settings));
    onDone();
  }, [query.data, query.isError, query.error, isLoaded, settings, onDone, text]);
  return null;
}
