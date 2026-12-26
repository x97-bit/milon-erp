import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import { useV4containerSaleForm } from "@/hooks/v4containerSaleForm";
import { useV4containerSaleSubmission } from "@/hooks/v4containerSaleSubmission";
import { posDraftKey, readPosDraft, writePosDraft, recoverablePosDrafts, posTabId, type PendingSale, type PosDraft } from "@/hooks/v4containerPosDraft";
export { posDraftKey, readPosDraft, writePosDraft, recoverablePosDrafts } from "@/hooks/v4containerPosDraft";
import { useSyncExternalStore } from "react";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Milon Counter — cashier-style "new sale" screen (/new-sale).
 *
 * Layout inspired by desktop POS software: invoice header fields, a dense items
 * table, a keypad with price/quantity/discount actions, a large net total with
 * the amount in words, and function keys (F9 pay, F2 new, F4 find, Del, Esc).
 *
 * Sale rules are unchanged: today's till must be open, live stock is checked
 * (reserved units excluded), employees sell on today's date only, transfers
 * need a reference, below-cost lines need confirmation, and the cart is kept
 * when the server refuses the sale.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as React from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import type { SaleItem, SalesEntry, SalesFormData, WarrantyPeriod } from "@/types/sales";
import { businessDate } from "@shared/businessDate";
import { employeeSaleDateError, paymentReferenceError, saleNeedsPaymentReference, PAYMENT_REFERENCE_MAX_LENGTH } from "@shared/saleRules";
import { SalesTillBar, useSalesTillGate } from "@/components/sales/SalesTillBar";
import { SaleStockBalance, calculateSaleStockBalance } from "@/components/sales/SaleStockBalance";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePosPresentation } from "@/components/sales/pos/PosPresentation";
import { playErrorSound, playInfoSound, playSuccessSound } from "@/lib/scanSounds";
import { brandLogoSrc } from "@/components/branding/BrandLogo";
import { PosDialog } from "@/components/sales/pos/PosDialog";
import { PosIcon } from "@/components/sales/pos/posIcons";
import { PosLineEditor, type PosLineDraft } from "@/components/sales/pos/PosLineEditor";
import { PosProductPicker } from "@/components/sales/pos/PosProductPicker";
import { PosThumb } from "@/components/sales/pos/PosThumb";
import { PosCustomerPicker, PosCustomerProfileLabel } from "@/components/sales/pos/PosCustomerPicker";
import { useCustomerDirectoryAvailability, type PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { PosDebtAccountPicker as ExistingDebtAccountPicker, formatRemaining as formatDebtAccountRemaining, type ExistingDebtAccount } from "@/components/sales/pos/PosDebtAccountPicker";
import {
  applyKeypadKey,
  cashChange,
  computeSaleTotals,
  KEYPAD_MAX_DIGITS,
  digitsOnly,
  displayName,
  findByExactCode,
  formatIQD,
  installmentMonthly,
  maxSellable,
  MAX_UNIT_PRICE_IQD,
  unitCost,
  type PosDiscountType,
  type PosPaymentMethod,
  type PosSaleType,
} from "@/components/sales/pos/posLogic";
import "@/styles/pearl-03-pos.css";
import "./SalesForm.customer.css";
import { CustomerCard } from "./sales/pos/CustomerCard";
import { saleIntentFingerprint } from "@shared/saleCheckout";
import { saleCustomerDisplayName } from "@/hooks/useSalesStore";

const InvoiceModal = lazy(() => import("@/components/InvoiceModal").then((module) => ({ default: module.InvoiceModal })));

/** What the page returns after saving: false/null keeps the cart; the created sale shows its invoice number. */
export type SaleSubmitResult = void | boolean | null | { id: string; invoiceNumber?: string | null; loyaltyPointsEarned?: number | null; totalPriceDinar?: number | null; paidNowDinar?: number | null; remainingDinar?: number | null; linkedDebtId?: string | null };

interface SalesFormProps {
  /** Return (or resolve) false when the sale was not recorded, so the cart is kept. */
  onSubmit: (data: SalesFormData, inventoryIds: string[]) => SaleSubmitResult | Promise<SaleSubmitResult>;
  isOpen: boolean;
  onClose: () => void;
  /** Read-only store identity from the page's existing business-settings adapter. */
  storeNumber?: string;
  /** Verified server user/store scope; never a display name or cached role. */
  draftScope?: string;
}

type Tone = "ok" | "warn" | "err" | undefined;
type FieldKey = "seller" | "customer" | "warDays" | "ref" | "dco" | "months" | "down" | "disc" | "recv" | "paidNow";
type SuccessSummary = {
  invoiceNumber: string | null;
  customerName: string;
  saleType: string;
  saleTypeKey: PosSaleType;
  paymentMethodKey: PosPaymentMethod;
  lines: number;
  units: number;
  net: number;
  change: number | null;
  loyaltyPoints: number;
  entry: SalesEntry;
};
type PosPrompt =
  | { kind: "review"; lossConfirmed: boolean }
  | { kind: "loss" }
  | { kind: "clear" }
  | { kind: "new" }
  | { kind: "leave"; to: string | null }
  | { kind: "success"; summary: SuccessSummary };

const MAX_LINES = 200;
const getTodayDate = () => businessDate();


function sessionDisplayName(): string {
  try {
    return sessionStorage.getItem("authDisplayName") || localStorage.getItem("authDisplayName") || "";
  } catch {
    return "";
  }
}

function useBaghdadClock(): string {
  const read = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [now, setNow] = useState(read);
  useEffect(() => {
    const id = window.setInterval(() => setNow(read()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const isTypingTarget = (target: EventTarget | null) => {
  const node = target as HTMLElement | null;
  return Boolean(node && (node.tagName === "INPUT" || node.tagName === "SELECT" || node.tagName === "TEXTAREA" || node.isContentEditable));
};

export function SalesForm(props: SalesFormProps) {
  const sessionKey = useSyncExternalStore(subscribeToSessionChanges, sessionChangeStamp, sessionChangeStamp);
  return <CashierSession key={`${sessionKey}:${props.draftScope || ""}`} {...props} />;
}
function CashierSession({ onSubmit, isOpen, onClose, storeNumber, draftScope }: SalesFormProps) {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const utils = trpc.useUtils?.();
  const [storageKey] = useState(() => draftScope ? posDraftKey(draftScope, posTabId(draftScope)) : null);
  const [restored] = useState(() => storageKey ? readPosDraft(storageKey) : null);
  const [pendingSale, setPendingSale] = useState<PendingSale | null>(() => restored?.pending || null);
  const pendingRef = useRef(pendingSale);
  const [draftStorageError, setDraftStorageError] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryConflict, setRecoveryConflict] = useState(false);
  const [restartDrafts, setRestartDrafts] = useState<Array<{ key: string; draft: PosDraft }>>([]);
  const mountedStamp = useRef(sessionChangeStamp());
  const liveSession = () => mountedStamp.current === sessionChangeStamp();

  const tillGate = useSalesTillGate();
  const { isAdmin: canChooseSaleDate, canView, permissions, isLoading: permissionsLoading } = usePermissions();
  const { text: workspaceText, isRtl, language } = useWorkspaceLanguage();
  const messagePairs = useRef(new Map<string, readonly [string, string]>());
  const text = useCallback((arabic: string, english: string) => {
    messagePairs.current.set(arabic, [arabic, english]);
    messagePairs.current.set(english, [arabic, english]);
    return workspaceText(arabic, english);
  }, [workspaceText]);
  const { lineCount, unitCount, saleTypeLabel, detail, words, queryFailure, searchRows } = usePosPresentation();
  const canAddSale = canChooseSaleDate || (!permissionsLoading && permissions.salesAdd);
  const [, setLocation] = useLocation();
  const clock = useBaghdadClock();
  const directoryAvailability = useCustomerDirectoryAvailability();
  const directoryEnabled = directoryAvailability.enabled;
  const workflow = directoryAvailability.workflow;

  // ── Invoice state ──────────────────────────────────────────────────────
  const { selectedItems, setSelectedItems, selIndex, setSelIndex, entry, setEntry, sellerName, setSellerName, guestMode, setGuestMode, customerSearchDirty, setCustomerSearchDirty, customerOverlayOpen, setCustomerOverlayOpen, refreshingCheckout, setRefreshingCheckout, checkoutRefreshRef, receiptAttempt, reviewBalance, customerName, setCustomerName, customerPhone, setCustomerPhone, customerCountAnchor, setCustomerCountAnchor, customerProfile, setCustomerProfile, customerDraftGeneration, setCustomerDraftGeneration, previousDirectoryEnabled, trustedCustomerProfile, saleDate, setSaleDate, warrantyPeriod, setWarrantyPeriod, warrantyDays, setWarrantyDays, discountType, setDiscountType, discountValue, setDiscountValue, received, setReceived, paymentMethod, setPaymentMethod, saleType, setSaleType, paidNow, setPaidNow, existingDebtId, setExistingDebtId, existingDebtSelectionValid, setExistingDebtSelectionValid, existingDebtSummary, setExistingDebtSummary, installmentMonths, setInstallmentMonths, installmentDownPayment, setInstallmentDownPayment, deliveryCompanyId, setDeliveryCompanyId, deliveryFee, setDeliveryFee, paymentReference, setPaymentReference, showQuickAddCompany, setShowQuickAddCompany, quickCompanyName, setQuickCompanyName } = useV4containerSaleForm({ restored, directoryEnabled, workflow, sessionDisplayName, getTodayDate });
  const bankEnabled = useV5BankEnabled();
  const [bank, setBank] = useState<BankDocumentSelection>();

  // ── Screen state ───────────────────────────────────────────────────────
  const [query, setQuery] = useState("");
  const [resultsOpen, setResultsOpen] = useState(false);
  const [activeResult, setActiveResult] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The mounted transport cannot change within a cashier session. Embedded legacy
  // adapters without server search keep the existing, locally paged picker.
  const paged = typeof utils?.client?.inventory?.findAvailableExact?.query === 'function' && !!trpc.inventory.searchAvailable;
  const [filters,setFilters]=useState({query:'',productType:'all'});
  const [cursors,setCursors]=useState<Array<{id:string;rank:number}>>([]);
  useEffect(()=>{
    if(pickerOpen)return;
    const timer=setTimeout(()=>{setFilters({query:query.trim(),productType:'all'});setCursors([]);},180);
    return ()=>clearTimeout(timer);
  },[query,pickerOpen]);
  const selectedIds=selectedItems.map(i=>i.inventoryId);
  const stockPage=paged ? trpc.inventory.searchAvailable.useQuery({query:filters.query,productType:filters.productType==='all'?undefined:filters.productType as 'phone'|'spare_part'|'accessory'|'other',cursor:cursors.at(-1)},{staleTime:0,gcTime:30000}) : null;
  const cartQuery=paged ? trpc.inventory.availableByIds.useQuery({ids:selectedIds},{enabled:!!selectedIds.length,staleTime:0,gcTime:15000}) : null;
  const legacyStock=paged ? null : trpc.inventory.listAvailable.useQuery();
  const stockQuery=stockPage??legacyStock!;
  type StockRow = NonNullable<NonNullable<typeof legacyStock>['data']>[number] | NonNullable<NonNullable<typeof stockPage>['data']>['rows'][number];
  const inStockItems: StockRow[] = stockPage?.data?.rows ?? legacyStock?.data ?? [];
  const nextCursor=stockPage?.data?.nextCursor;
  const scanSequence=useRef(0);
  const heldRows=useRef(new Map<string,(typeof inStockItems)[number]>());
  useEffect(()=>{for(const id of heldRows.current.keys())if(!selectedItems.some(item=>item.inventoryId===id))heldRows.current.delete(id);},[selectedItems]);

  const [editKey, setEditKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<PosPrompt | null>(null);
  const [invoiceEntry, setInvoiceEntry] = useState<SalesEntry | null>(null);
  const [lastSale, setLastSale] = useState<SuccessSummary | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [approvedLeave, setApprovedLeave] = useState<{ to: string | null } | null>(null);
  const [invalidField, setInvalidField] = useState<FieldKey | null>(null);
  const [fieldError, setFieldError] = useState<{ field: FieldKey; text: string } | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: Tone }>({ text: text("جاهز · امسح الباركود أو ابحث عن صنف", "Ready \u00b7 Scan a barcode or search for an item"), tone: undefined });

  const searchRef = useRef<HTMLInputElement>(null);
  const safeButtonRef = useRef<HTMLButtonElement>(null);
  const newSaleButtonRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = {
    seller: useRef<HTMLInputElement>(null),
    customer: useRef<HTMLInputElement>(null),
    warDays: useRef<HTMLInputElement>(null),
    ref: useRef<HTMLInputElement>(null),
    dco: useRef<HTMLSelectElement>(null),
    months: useRef<HTMLInputElement>(null),
    down: useRef<HTMLInputElement>(null),
    disc: useRef<HTMLInputElement>(null),
    recv: useRef<HTMLInputElement>(null),
    paidNow: useRef<HTMLInputElement>(null),
  } satisfies Record<FieldKey, React.RefObject<HTMLElement | null>>;
  const scanRef = useRef({ code: "", last: 0, entryBefore: "" });

  const { data: deliveryCompanies = [], refetch: refetchCompanies } = trpc.delivery.listCompanies.useQuery(undefined, { enabled: saleType === "delivery" });
  const createCompanyMutation = trpc.delivery.createCompany.useMutation({
    onSuccess: (data) => {
      void refetchCompanies();
      setDeliveryCompanyId(data.id);
      setShowQuickAddCompany(false);
      setQuickCompanyName("");
      say(text("أُضيفت شركة التوصيل واختيرت للفاتورة", "Delivery company added and selected for this invoice"), "ok");
    },
    onError: (error) => say(text(uiCopy`تعذرت إضافة الشركة: ${error.message}`, queryFailure(error, "Could not add the delivery company. Review the error and retry.")), "err"),
  });

  const say = useCallback((text: string, tone?: Tone) => setStatus({ text, tone }), []);
  const draftFields = { selectedItems, sellerName, guestMode, customerName, customerPhone, customerProfile, saleDate, warrantyPeriod, warrantyDays, discountType, discountValue, received, paymentMethod, saleType, paidNow, existingDebtId, installmentMonths, installmentDownPayment, deliveryCompanyId, deliveryFee, paymentReference, customerSearchDirty };
  const snapshotRef = useRef(draftFields);
  snapshotRef.current = draftFields;
  const persistDraft = (pending: PendingSale | null = pendingRef.current) => {
    if (!storageKey || !liveSession()) return !storageKey;
    const ok = writePosDraft(storageKey, { version: 1, savedAt: Date.now(), fields: snapshotRef.current, attempt: receiptAttempt.current, pending });
    setDraftStorageError(!ok);
    return ok;
  };
  const restoreFields = (fields: Record<string, unknown>) => {
    setSelectedItems(fields.selectedItems as SaleItem[]);
    setSellerName(String(fields.sellerName ?? sessionDisplayName())); setGuestMode(fields.guestMode !== false);
    setCustomerName(String(fields.customerName ?? "")); setCustomerPhone(String(fields.customerPhone ?? ""));
    setCustomerProfile((fields.customerProfile as PosCustomerProfile) || null);
    setCustomerSearchDirty(Boolean(fields.customerSearchDirty));
    setSaleDate(String(fields.saleDate || getTodayDate()));
    setWarrantyPeriod((fields.warrantyPeriod as WarrantyPeriod) || "none"); setWarrantyDays(String(fields.warrantyDays ?? ""));
    setDiscountType((fields.discountType as PosDiscountType) || "fixed"); setDiscountValue(String(fields.discountValue ?? "")); setReceived(String(fields.received ?? ""));
    setPaymentMethod((fields.paymentMethod as PosPaymentMethod) || "cash"); setSaleType((fields.saleType as PosSaleType) || "cash");
    setPaidNow(String(fields.paidNow ?? "")); setExistingDebtId(String(fields.existingDebtId ?? ""));
    setInstallmentMonths(String(fields.installmentMonths ?? "3")); setInstallmentDownPayment(String(fields.installmentDownPayment ?? ""));
    setDeliveryCompanyId(String(fields.deliveryCompanyId ?? "")); setDeliveryFee(String(fields.deliveryFee ?? "")); setPaymentReference(String(fields.paymentReference ?? ""));
  };
  const [draftReady, setDraftReady] = useState(!restored);
  useEffect(() => {
    if (restored) restoreFields(restored.fields);
    setDraftReady(true);
  }, []);
  const draftSignature = JSON.stringify(draftFields);
  useEffect(() => {
    // The mount pass must not overwrite the loaded snapshot with empty state.
    if (draftReady) persistDraft();
  }, [draftSignature, draftReady]);
  useEffect(() => {
    const save = () => { if (liveSession()) persistDraft(); };
    window.addEventListener("pagehide", save);
    window.addEventListener("beforeunload", save);
    return () => { window.removeEventListener("pagehide", save); window.removeEventListener("beforeunload", save); };
  }, []);
  useEffect(() => {
    if (!storageKey || !draftScope) return;
    const heartbeat = () => {
      if (!liveSession()) return;
      try { localStorage.setItem(`xm:pos-lease:${storageKey}`, String(Date.now())); } catch { /* Persistence guard blocks submission. */ }
      setRestartDrafts(recoverablePosDrafts(draftScope, storageKey));
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, 15_000);
    const release = () => { try { localStorage.removeItem(`xm:pos-lease:${storageKey}`); } catch { /* Lease expires. */ } };
    window.addEventListener("pagehide", release);
    return () => { window.clearInterval(timer); release(); window.removeEventListener("pagehide", release); };
  }, [storageKey, draftScope]);
  useEffect(() => {
    setStatus((current) => {
      const pair = messagePairs.current.get(current.text);
      return pair ? { ...current, text: workspaceText(pair[0], pair[1]) } : current;
    });
  }, [language, workspaceText]);

  // ── Stock helpers ──────────────────────────────────────────────────────
  const stockById = useMemo(()=>{
    const map=new Map<string,(typeof inStockItems)[number]>(heldRows.current);
    for(const row of inStockItems)map.set(row.id,row);
    if(cartQuery?.data || cartQuery?.isError){
      for(const line of selectedItems)map.delete(line.inventoryId);
      if(!cartQuery?.isError)for(const row of cartQuery?.data??[])map.set(row.id,row);
    }
    return map;
  },[inStockItems,cartQuery?.data,cartQuery?.isError,selectedItems]);

  /** Units of this product that may be sold now (reserved units for maintenance excluded). */
  const availableFor = useCallback((inventoryId: string) => {
    const inventoryItem = stockById.get(inventoryId);
    if (!inventoryItem) return 0;
    if ((inventoryItem.productType || "phone") === "phone") return maxSellable(inventoryItem);
    return Math.max(0, (inventoryItem?.quantity ?? 0) - (inventoryItem?.reservedQuantity ?? 0));
  }, [stockById]);

  const selectedQuantitiesByInventoryId = useMemo(
    () => new Map(selectedItems.map((item) => [item.inventoryId, item.quantity || 1])),
    [selectedItems],
  );

  const stockConflictItem = useMemo(() => selectedItems.find((item) => {
    const inventoryItem = stockById.get(item.inventoryId);
    if (!inventoryItem) return true;
    return calculateSaleStockBalance({
      productType: inventoryItem.productType,
      quantity: inventoryItem.quantity,
      reservedQuantity: inventoryItem.reservedQuantity,
      selectedQuantity: item.quantity || 1,
    }).exceedsAvailable;
  }), [stockById, selectedItems]);
  const conflictStock = stockConflictItem ? stockById.get(stockConflictItem.inventoryId) : undefined;

  // ── Money ──────────────────────────────────────────────────────────────
  const discountNumber = Number(discountValue) || 0;
  const totals = useMemo(() => computeSaleTotals(selectedItems, discountType, discountNumber), [selectedItems, discountType, discountNumber]);
  const isCashCounter = saleType === "cash" && paymentMethod === "cash";
  const receivedNumber = received === "" ? null : Number(received);
  const change = isCashCounter ? cashChange(totals.net, receivedNumber) : { kind: "none" as const };
  const downPaymentNumber = saleType === "installment" ? Number(installmentDownPayment) || 0 : 0;
  const paidNowNumber = saleType === "partial" ? Number(paidNow) || 0 : 0;
  const partialPaymentValid = Number.isSafeInteger(paidNowNumber) && paidNowNumber > 0 && paidNowNumber < totals.net;
  const financedBalance = saleType === "partial" ? Math.max(0, totals.net - paidNowNumber) : 0;
  const usesDebtAccount = saleType === "credit" || saleType === "partial";
  const monthsNumber = Number(installmentMonths) || 0;
  const monthly = saleType === "installment" ? installmentMonthly(totals.net, downPaymentNumber, monthsNumber) : null;
  const needsReference = saleNeedsPaymentReference({ paymentMethod, saleType, downPayment: downPaymentNumber, paidNow: paidNowNumber });

  const lossWarnings = useMemo(() => selectedItems.flatMap((item) => {
    const inventoryItem = stockById.get(item.inventoryId);
    if (!inventoryItem) return [];
    const cost = unitCost(inventoryItem);
    if (!(cost > 0) || item.priceDinar >= cost) return [];
    const quantity = item.quantity || 1;
    return [{ inventoryId: item.inventoryId, name: displayName(item), lossAmount: (cost - item.priceDinar) * quantity }];
  }), [selectedItems, stockById]);
  const totalLoss = lossWarnings.reduce((sum, warning) => sum + warning.lossAmount, 0);
  const lossIds = useMemo(() => new Set(lossWarnings.map((warning) => warning.inventoryId)), [lossWarnings]);

  const selectedLine = selIndex >= 0 ? selectedItems[selIndex] : undefined;
  const anyDialogOpen = pickerOpen || editKey !== null || prompt !== null || invoiceEntry !== null || customerOverlayOpen;
  const requiresProfile = workflow && (usesDebtAccount || saleType === "installment");
  const customerBalance = trpc.customerView?.balance?.useQuery({ id: trustedCustomerProfile?.id || "" }, { enabled: workflow && !!trustedCustomerProfile && usesDebtAccount });
  const draftDirty = selectedItems.length > 0 || customerSearchDirty || !!customerName || !!customerPhone || !!customerProfile || saleType !== "cash" || paymentMethod !== "cash" || !!paymentReference || !!paidNow || !!received || !!discountValue || !!deliveryCompanyId || !!deliveryFee || warrantyPeriod !== "none" || saleDate !== getTodayDate() || sellerName !== sessionDisplayName();
  const changeCustomer = () => { setCustomerProfile(null); setCustomerName(""); setCustomerPhone(""); setGuestMode(false); reviewBalance.current = null; };
  const chooseGuest = () => { changeCustomer(); setGuestMode(true); setCustomerSearchDirty(false); setCustomerDraftGeneration(value => value + 1); };
  useEffect(() => {
    const returned = () => {
      if (!isOpen) return;
      void stockQuery.refetch();
      void customerBalance?.refetch();
      reviewBalance.current = null;
      say(text("حدّثت حالة المخزون والحساب؛ راجع الأسعار قبل الحفظ.", "Stock and account state refreshed; review prices before saving."), "warn");
      searchRef.current?.focus();
    };
    window.addEventListener("xm:customer-return", returned);
    return () => window.removeEventListener("xm:customer-return", returned);
  }, [isOpen, stockQuery.refetch, customerBalance?.refetch, text]);

  const markInvalid = (field: FieldKey, text: string) => {
    setInvalidField(field);
    setFieldError({ field, text });
    say(text, "err");
    playErrorSound();
    fieldRefs[field].current?.focus();
    // Keep the invalid control below the sticky checkout dock, including on phones.
    fieldRefs[field].current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  };
  const clearInvalid = (field: FieldKey) => { if (invalidField === field) setInvalidField(null); };
  const renderFieldError = (field: FieldKey) => {
    if (invalidField !== field || fieldError?.field !== field) return null;
    const pair = messagePairs.current.get(fieldError.text);
    return <p id={`pos-error-${field}`} className="t-red col-span-full w-full text-base">{pair ? workspaceText(pair[0], pair[1]) : fieldError.text}</p>;
  };

  // ── Cart operations ────────────────────────────────────────────────────
  const addToCart = useCallback((row: (typeof inStockItems)[number]): boolean => {
    const name = displayName(row);
    const available = maxSellable(row);
    const index = selectedItems.findIndex((item) => item.inventoryId === row.id);
    if (index >= 0) {
      const current = selectedItems[index].quantity || 1;
      setSelIndex(index);
      if (current + 1 > available) {
        say((row.productType || "phone") === "phone" ? text(uiCopy`«${name}» في الفاتورة؛ الهاتف قطعة واحدة بـ IMEI خاص`, `“${name}” is already in the invoice; a phone is one IMEI unit`) : text(uiCopy`لا توجد كمية إضافية من «${name}»: المتاح للبيع ${available}`, `No additional stock for “${name}”: ${available} available`), "err");
        playErrorSound();
        return false;
      }
      setSelectedItems((prev) => prev.map((item) => item.inventoryId === row.id ? { ...item, quantity: current + 1 } : item));
      say(text(uiCopy`«${name}» الكمية ${current + 1} · يبقى في المخزون بعد البيع ${available - current - 1}`, `“${name}” quantity ${current + 1} · ${available - current - 1} remaining after sale`), "ok");
      playSuccessSound();
      return true;
    }
    if (available < 1) {
      say(text(uiCopy`«${name}» غير متاح للبيع الآن (نفد أو محجوز للصيانة)`, `“${name}” is unavailable (out of stock or reserved for maintenance)`), "err");
      playErrorSound();
      return false;
    }
    if (selectedItems.length >= MAX_LINES) {
      say(text(uiCopy`الفاتورة تتسع لـ ${MAX_LINES} صنف كحد أعلى`, `An invoice can contain at most ${MAX_LINES} items`), "err");
      playErrorSound();
      return false;
    }
    if(paged)heldRows.current.set(row.id,row);
    setSelectedItems((prev) => [...prev, {
      inventoryId: row.id,
      name: row.name || row.model || "",
      productType: (row.productType || "phone") as SaleItem["productType"],
      model: row.model || undefined,
      color: row.color || undefined,
      imei: row.imei || undefined,
      storage: row.storage || undefined,
      quantity: 1,
      expectedCatalogPriceDinar: row.salePriceDinar || 0,
      priceDinar: row.salePriceDinar || 0,
      priceUSD: 0,
    }]);
    setSelIndex(selectedItems.length);
    say(text(uiCopy`أُضيف «${name}» · يبقى في المخزون بعد البيع ${available - 1}`, `Added “${name}” · ${available - 1} remaining after sale`), "ok");
    playSuccessSound();
    return true;
  }, [availableFor, paged, say, selectedItems, text]);

  const updateLine = (inventoryId: string, patch: Partial<SaleItem>) => {
    setSelectedItems((prev) => prev.map((item) => item.inventoryId === inventoryId ? { ...item, ...patch } : item));
  };

  const removeLine = (index: number) => {
    const line = selectedItems[index];
    if (!line) { say(text("اختر سطراً من الجدول أولاً", "Select an invoice line first"), "warn"); return; }
    setSelectedItems((prev) => prev.filter((_, i) => i !== index));
    const nextIndex = selectedItems.length > 1 ? Math.min(index, selectedItems.length - 2) : -1;
    setSelIndex(nextIndex);
    // Run after removal and dialog focus restoration; never return to a detached opener.
    window.setTimeout(() => {
      const next = document.querySelector<HTMLButtonElement>(`[data-pos-row="${nextIndex}"] .nmbtn`);
      (next || searchRef.current)?.focus({ preventScroll: true });
    }, 0);
    say(text(uiCopy`حُذف «${displayName(line)}» من الفاتورة`, `Removed “${displayName(line)}” from the invoice`));
    playInfoSound();
  };

  const changeQuantity = (delta: number, targetIndex = selIndex) => {
    const line = selectedItems[targetIndex];
    if (!line) { say(text("اختر سطراً من الجدول أولاً", "Select an invoice line first"), "warn"); return; }
    const next = (line.quantity || 1) + delta;
    const available = availableFor(line.inventoryId);
    if (next < 1) { say(text("أقل كمية 1؛ استخدم «حذف السطر» لإزالة الصنف", "Minimum quantity is 1; use Remove line to remove the item"), "warn"); return; }
    if (next > available) {
      say(line.productType === "phone" ? text("الهاتف قطعة واحدة بـ IMEI خاص", "A phone is one unit with its own IMEI") : text(uiCopy`لا توجد كمية إضافية: المتاح للبيع ${available}`, `No additional quantity: ${available} available`), "warn");
      playErrorSound();
      return;
    }
    updateLine(line.inventoryId, { quantity: next });
    say(text(uiCopy`الكمية ${next} · يبقى بعد البيع ${available - next}`, `Quantity ${next} · ${available - next} remaining after sale`));
  };

  const applyEntryAs = (what: "price" | "qty" | "discount") => {
    if (what !== "discount" && !selectedLine) { say(text("اختر سطراً من الجدول أولاً", "Select an invoice line first"), "warn"); return; }
    if (!entry) {
      say(text(uiCopy`اكتب ${what === "price" ? uiCopy("السعر الجديد") : what === "qty" ? uiCopy("الكمية") : uiCopy("الخصم")} بلوحة الأرقام أولاً، ثم اضغط الزر`, `Enter ${what === "price" ? "the new price" : what === "qty" ? "the quantity" : "the discount"} on the keypad first, then apply it`), "warn");
      return;
    }
    const value = Number(entry);
    if (what === "price" && selectedLine) {
      if (value > MAX_UNIT_PRICE_IQD) { say(text("السعر أكبر من الحد المسموح", "Price exceeds the permitted limit"), "err"); return; }
      updateLine(selectedLine.inventoryId, { priceDinar: value });
      const cost = unitCost(stockById.get(selectedLine.inventoryId));
      if (value < cost) say(text(uiCopy`سعر «${displayName(selectedLine)}» صار أقل من التكلفة؛ سيُطلب تأكيد عند إتمام البيع`, `“${displayName(selectedLine)}” is below cost; confirmation is required before saving`), "warn");
      else say(text(uiCopy`تغيّر سعر «${displayName(selectedLine)}» إلى ${formatIQD(value)} د.ع`, `“${displayName(selectedLine)}” price changed to ${formatIQD(value)} IQD`), "ok");
    } else if (what === "qty" && selectedLine) {
      const available = availableFor(selectedLine.inventoryId);
      if (value < 1) { say(text("أقل كمية 1", "Minimum quantity is 1"), "err"); return; }
      if (value > available) {
        say(selectedLine.productType === "phone" ? text("الهاتف قطعة واحدة بـ IMEI خاص", "A phone is one unit with its own IMEI") : text(uiCopy`الكمية أكبر من المتاح للبيع (${available})`, `Quantity exceeds available stock (${available})`), "err");
        playErrorSound();
        return;
      }
      updateLine(selectedLine.inventoryId, { quantity: value });
      say(text(uiCopy`الكمية ${value} · يبقى بعد البيع ${available - value}`, `Quantity ${value} · ${available - value} remaining after sale`), "ok");
    } else {
      if (!selectedItems.length) { say(text("أضف صنفاً قبل الخصم", "Add an item before applying a discount"), "warn"); return; }
      if (discountType === "percentage" && value > 100) { say(text("نسبة الخصم لا تتجاوز 100%", "Discount cannot exceed 100%"), "err"); return; }
      if (discountType === "fixed" && value > totals.subtotal) { say(text("الخصم أكبر من إجمالي البيع", "Discount exceeds the subtotal"), "err"); return; }
      setDiscountValue(String(value));
      clearInvalid("disc");
      say(text(uiCopy`طُبِّق خصم ${discountType === "percentage" ? `${value}%` : `${formatIQD(value)} د.ع`}`, `Applied discount ${discountType === "percentage" ? `${value}%` : `${formatIQD(value)} IQD`}`), "ok");
    }
    setEntry("");
  };

  const pressKey = (key: string) => {
    if (key === "plus") return changeQuantity(1);
    if (key === "minus") return changeQuantity(-1);
    if (key === "price" || key === "qty" || key === "discount") return applyEntryAs(key);
    setEntry((value) => applyKeypadKey(value, key));
  };

  // ── Search ─────────────────────────────────────────────────────────────
  const results = useMemo(() => (query.trim() ? searchRows(inStockItems, query, 8) : []), [inStockItems, query, language]);
  const showResults = resultsOpen && query.trim().length > 0;

  const commitCode = async (raw: string) => {
    const code = raw.trim();
    if (!code) { say(text("اكتب اسم الصنف أو امسح الباركود", "Enter an item name or scan its barcode"), "warn"); searchRef.current?.focus(); return; }
    if (stockQuery.isLoading) { say(text("جارٍ تحميل المخزون… أعد المحاولة بعد لحظة", "Loading stock\u2026 try again in a moment"), "warn"); return; }
    if(stockQuery.isError){say(text('تعذر التحقق من المخزون','Unable to verify stock'),'err');return;}
    const attempt=++scanSequence.current;
    let exact:(typeof inStockItems)[number]|undefined|null;
    try{
      exact=paged? await utils.client.inventory.findAvailableExact.query({code}):findByExactCode(inStockItems,code);
      if(paged && (!liveSession()||attempt!==scanSequence.current))return;
      if(paged&&!exact&&(filters.query!==code||stockPage?.isFetching)){
        setQuery(code);setResultsOpen(true);return;
      }
    }catch{say(text('تعذر تحديد صنف واحد بالرمز، تحقق من القائمة','Could not identify one item. Check the list.'),'err');return;}

    const pick = exact || (query.trim() === code ? results[activeResult] : searchRows(inStockItems, code, 1)[0]);
    if (!pick) {
      say(text(uiCopy`لا يوجد صنف متاح بهذا الاسم أو الرمز: ${code}`, `No available item matches this name or code: ${code}`), "err");
      playErrorSound();
      return;
    }
    if (addToCart(pick)) {
      setQuery("");
      setResultsOpen(false);
    }
    searchRef.current?.focus();
  };

  // ── Reset / leave ──────────────────────────────────────────────────────
  const resetInvoice = (message?: string) => {
    pendingRef.current = null; setPendingSale(null);
    setRecoveryConflict(false);
    if (storageKey) { try { localStorage.removeItem(storageKey); } catch { /* Next save reports unavailable storage. */ } }
    setSelectedItems([]);
    setGuestMode(true); setCustomerSearchDirty(false); setCustomerOverlayOpen(false);
    receiptAttempt.current = null; reviewBalance.current = null;
    setSelIndex(-1);
    setEntry("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerProfile(null);
    setCustomerDraftGeneration(previous => previous + 1);
    setSaleDate(getTodayDate());
    setWarrantyPeriod("none");
    setWarrantyDays("");
    setDiscountValue("");
    setReceived("");
    setPaymentMethod("cash");
    setSaleType("cash");
    setPaidNow("");
    setExistingDebtId("");
    setExistingDebtSelectionValid(true);
    setExistingDebtSummary(null);
    setInstallmentMonths("3");
    setInstallmentDownPayment("");
    setDeliveryCompanyId("");
    setDeliveryFee("");
    setPaymentReference("");
    setShowQuickAddCompany(false);
    setInvalidField(null);
    setFieldError(null);
    setQuery("");
    say(message || text("فاتورة جديدة · امسح الباركود أو ابحث عن صنف", "New invoice \u00b7 Scan a barcode or search for an item"));
  };

  const requestNew = () => {
    if (pendingRef.current) return;
    if (draftDirty) setPrompt({ kind: "new" });
    else { resetInvoice(); searchRef.current?.focus(); }
  };
  const requestLeave = (to: string | null) => {
    if (submittingRef.current || pendingRef.current) return;
    if (draftDirty) { setPrompt({ kind: "leave", to }); return; }
    if (to) setLocation(to);
    else onClose();
  };

  const { dispatchSale, reconcilePending } = useV4containerSaleSubmission({ onSubmit, liveSession, canAddSale, pendingRef, submittingRef, setPendingSale, persistDraft, setIsSubmitting, recoveryConflict, setReconciling, setRecoveryMessage, setRecoveryConflict, resetInvoice, setPrompt, utils, stockQuery, tillGate, text });

  // ── Checkout (same rules as before) ────────────────────────────────────
  const submitSale = async (lossConfirmed: boolean, reviewConfirmed = false) => {
    if (!liveSession() || pendingRef.current || submittingRef.current || checkoutRefreshRef.current || customerOverlayOpen) return;
    if (navigator.onLine === false) {
      persistDraft();
      say(text("البيع النهائي غير متاح دون اتصال. المسودة محفوظة؛ أعد التحقق من الخادم قبل الإرسال.", "Final sales are unavailable offline. Your draft is saved; verify the server before submitting."), "err");
      return;
    }
    if (!canAddSale) {
      say(text("لا تملك صلاحية تسجيل بيع جديد.", "You do not have permission to record a new sale."), "err");
      playErrorSound();
      return;
    }
    if (!tillGate.canSell) {
      say(tillGate.message || text("القاصة مغلقة: لا يُسجَّل أي بيع قبل فتح قاصة اليوم", "Till closed: open today\u2019s till before recording a sale"), "err");
      playErrorSound();
      tillGate.refetch();
      return;
    }
    if (selectedItems.length === 0) { say(text("يجب اختيار عنصر واحد على الأقل", "Add at least one item"), "err"); playErrorSound(); searchRef.current?.focus(); return; }
    if (!sellerName.trim()) return markInvalid("seller", text("اكتب اسم البائع", "Enter the seller\u2019s name"));
    if ((!workflow || saleType === "delivery") && !customerName.trim()) return markInvalid("customer", text("اكتب اسم الزبون", "Enter the customer\u2019s name"));
    if ((usesDebtAccount || (workflow && saleType === "installment")) && (directoryAvailability.state === "loading" || directoryAvailability.state === "error")) {
      say(text("تعذر التأكد من توفر دليل الزبائن؛ أعد المحاولة قبل تسجيل بيع بالأجل أو جزئي.", "Customer-directory availability is unknown. Retry before recording a credit or partial sale."), "err");
      void directoryAvailability.retry();
      playErrorSound();
      return;
    }
    if (workflow && !trustedCustomerProfile && (requiresProfile || !guestMode || customerSearchDirty)) return markInvalid("customer", text("اختر الزبون المحفوظ أو اختر وضع الضيف صراحةً؛ البحث وحده ليس اختياراً.", "Select a saved customer or deliberately choose Walk-in guest; typed search is not a selection."));
    if (directoryEnabled && usesDebtAccount && !trustedCustomerProfile) return markInvalid("customer", text("اختر ملف زبون محفوظاً أو أنشئه صراحةً قبل البيع بالأجل أو الجزئي؛ الاسم والهاتف وحدهما لا يكفيان.", "Explicitly select or create a saved customer profile before a credit or partial sale; name and phone alone are not enough."));
    if (!directoryEnabled && usesDebtAccount && existingDebtId && !existingDebtSelectionValid) {
      say(text("تعذر التحقق من حساب الدين القديم المختار؛ اختر إنشاء حساب جديد أو أعد البحث قبل الحفظ.", "The selected debt account could not be verified. Clear the selection or search again before saving."), "err");
      playErrorSound();
      return;
    }
    if (workflow && (stockQuery.isError || stockQuery.isLoading)) { say(text("تعذر التحقق من المخزون؛ أعد التحديث قبل الحفظ.", "Stock could not be verified; refresh before saving."), "err"); void stockQuery.refetch(); return; }
    if (stockConflictItem) {
      say(text(uiCopy`الكمية المطلوبة للصنف ${stockConflictItem.name || stockConflictItem.model || uiCopy("المحدد")} لم تعد متوفرة؛ حدّث السلة`, `Requested stock for ${displayName(stockConflictItem)} is no longer available; update the cart`), "err");
      playErrorSound();
      return;
    }
    // Employees always sell on today's date (the date of the open till).
    const effectiveSaleDate = canChooseSaleDate ? saleDate : businessDate();
    const dateError = employeeSaleDateError(canChooseSaleDate ? "store_admin" : "user", effectiveSaleDate, businessDate());
    if (dateError) { say(text(dateError, "Staff can record sales only on today’s business date; another date requires the store owner."), "err"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveSaleDate)) { say(text("اختر تاريخ البيع", "Choose the sale date"), "err"); return; }
    const warrantyDayCount = Number(warrantyDays) || 0;
    if (warrantyPeriod === "custom" && warrantyDayCount < 1) return markInvalid("warDays", text("اكتب عدد أيام الضمان", "Enter the warranty duration in days"));
    if (saleType === "partial" && !partialPaymentValid) return markInvalid("paidNow", text("المدفوع الآن يجب أن يكون ديناراً صحيحاً أكبر من صفر وأقل من صافي الفاتورة؛ استخدم نقدي للدفع الكامل أو بالأجل دون دفعة.", "Paid now must be a whole IQD amount greater than zero and less than the invoice net. Use Cash for full payment or Credit for no upfront payment."));
    const referenceError = paymentReferenceError({ paymentMethod, saleType, downPayment: downPaymentNumber, paidNow: paidNowNumber, paymentReference });
    if (referenceError) return markInvalid("ref", text(referenceError, paymentReference.trim().length > PAYMENT_REFERENCE_MAX_LENGTH ? "Payment reference exceeds 100 characters." : "Electronic payment needs a transfer reference of at least 3 characters to distinguish it from cash."));
    if (saleType === "delivery" && !deliveryCompanyId) return markInvalid("dco", text("اختر شركة التوصيل حتى يُتابَع المبلغ عندها حتى التسوية", "Choose the delivery company so its outstanding amount can be tracked until settlement"));
    if (saleType === "installment") {
      if (monthsNumber < 1) return markInvalid("months", text("عدد أشهر التقسيط يجب أن يكون 1 أو أكثر", "Installment duration must be at least 1 month"));
      if (downPaymentNumber >= totals.net) return markInvalid("down", text("الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي؛ استخدم البيع النقدي للدفع الكامل", "The down payment must be less than the total amount; use a cash sale for full payment"));
    }
    if (discountType === "percentage" && discountNumber > 100) return markInvalid("disc", text("نسبة الخصم لا تتجاوز 100%", "Discount cannot exceed 100%"));
    if (discountType === "fixed" && discountNumber > totals.subtotal) return markInvalid("disc", text("الخصم أكبر من إجمالي البيع", "Discount exceeds the subtotal"));
    if (change.kind === "short") return markInvalid("recv", text(uiCopy`المستلم أقل من الصافي بـ ${formatIQD(change.amount)} د.ع`, `Received amount is ${formatIQD(change.amount)} IQD short of the net total`));
    if (lossWarnings.length && !lossConfirmed) { setPrompt({ kind: "loss" }); return; }
    if (workflow && trustedCustomerProfile && usesDebtAccount) {
      checkoutRefreshRef.current = true; setRefreshingCheckout(true);
      let fresh: Awaited<ReturnType<NonNullable<typeof customerBalance>["refetch"]>> | undefined;
      try { fresh = await customerBalance?.refetch(); }
      catch { fresh = undefined; }
      finally { checkoutRefreshRef.current = false; setRefreshingCheckout(false); }
      if (!fresh?.data || fresh.isError) { say(text("تعذر تحديث رصيد العميل؛ أعد المحاولة.", "Could not refresh the customer balance; retry."), "err"); return; }
      const changed = reviewConfirmed && reviewBalance.current !== fresh.data.version;
      reviewBalance.current = fresh.data.version;
      if (changed) { say(text("تغير الرصيد؛ راجع القيم المحدثة ثم أكد مجدداً.", "Balance changed; review the updated amounts and confirm again."), "err"); return; }
    }
    if (!reviewConfirmed) { setPrompt({ kind: "review", lossConfirmed }); return; }

    if(bankEnabled && ["cash","partial"].includes(saleType)) { const problem=bankSelectionProblem(paymentMethod,"IQD",bank,paymentMethod==="electronic"); if(problem) { say(problem,"err"); return; } }
    // Keep original item prices - discount is stored separately
    const discountAmount = totals.discount;
    const formData: SalesFormData = {
      sellerName: sellerName.trim(),
      customerName: customerName.trim(),
      guest: workflow ? !trustedCustomerProfile && guestMode : undefined,
      customerBalanceVersion: workflow && usesDebtAccount ? reviewBalance.current || undefined : undefined,
      customerPhone: customerPhone.trim() || undefined,
      customerProfileId: trustedCustomerProfile?.id,
      item: selectedItems.length === 1 ? (selectedItems[0].name || selectedItems[0].model || "") : `${selectedItems.length} عنصر`,
      color: selectedItems.length === 1 ? (selectedItems[0].color || "") : "",
      imei: selectedItems.length === 1 ? (selectedItems[0].imei || "") : "",
      priceDinar: totals.net,
      priceUSD: 0,
      items: selectedItems,
      saleDate: effectiveSaleDate,
      warrantyPeriod,
      warrantyDays: warrantyPeriod === "custom" ? warrantyDayCount : 0,
      warrantyNotes: undefined,
      subtotalDinar: discountAmount > 0 ? totals.subtotal : undefined,
      discountType: discountAmount > 0 ? discountType : undefined,
      discountValue: discountAmount > 0 ? discountNumber : undefined,
      discountAmount: discountAmount > 0 ? discountAmount : undefined,
      ...(bankEnabled && paymentMethod === "electronic" && ["cash","partial"].includes(saleType) && bank ? {bank} : {}),
      paymentMethod,
      saleType,
      paidNow: saleType === "partial" ? paidNowNumber : undefined,
      existingDebtId: directoryAvailability.state === "disabled" && !customerProfile && usesDebtAccount && existingDebtId ? existingDebtId : undefined,
      installmentMonths: saleType === "installment" ? monthsNumber : undefined,
      installmentDownPayment: saleType === "installment" ? downPaymentNumber : undefined,
      deliveryCompanyId: saleType === "delivery" ? deliveryCompanyId : undefined,
      deliveryFee: saleType === "delivery" ? Number(deliveryFee) || 0 : undefined,
      paymentReference: paymentMethod === "electronic" ? paymentReference.trim() || undefined : undefined,
    };

    {
      const { priceDinar: _total, priceUSD: _usd, item: _item, color: _color, imei: _imei, ...receiptIntent } = formData;
      const fingerprint = saleIntentFingerprint(receiptIntent as unknown as Record<string, unknown>);
      if (receiptAttempt.current?.fingerprint !== fingerprint) receiptAttempt.current = { fingerprint, requestId: crypto.randomUUID() };
      formData.requestId = receiptAttempt.current.requestId;
    }
    const inventoryIds = selectedItems.map((item) => item.inventoryId).filter((id): id is string => !!id);
    const pending = { data: formData, inventoryIds };
    // Persist exact intent before any request can commit on the server.
    if (!persistDraft(pending)) {
      say(text("تعذر حفظ محاولة البيع محلياً. فعّل التخزين قبل الإرسال.", "Could not save the sale attempt locally. Enable storage before submitting."), "err");
      return;
    }
    pendingRef.current = pending; setPendingSale(pending);
    submittingRef.current = true;
    setIsSubmitting(true);
    say(text("جارٍ تسجيل البيع…", "Recording sale\u2026"));
    const result = await dispatchSale(formData, inventoryIds);
    if (!liveSession()) return;
    // The server refused the sale (closed till, stock, reference…): keep the
    // cart so the seller fixes the reason instead of re-entering everything.
    if (!result || typeof result !== "object" || !result.id) {
      if (pendingRef.current) setPrompt(null);
      tillGate.refetch();
      void stockQuery.refetch();
      say(text("لم يتأكد تسجيل البيع؛ راجع رسالة الخطأ وسجل المبيعات قبل إعادة المحاولة عند انقطاع الاتصال. السلة محفوظة كما هي.", "Sale recording was not confirmed. Check the error and sales register before retrying after a connection failure; your cart is preserved."), "err");
      return;
    }

    const created = typeof result === "object" ? result : null;
    const invoiceNumber = created?.invoiceNumber || null;
    const serverTotal = typeof created?.totalPriceDinar === "number" ? created.totalPriceDinar : totals.net;
    const summary: SuccessSummary = {
      invoiceNumber,
      customerName: saleCustomerDisplayName(formData, displayLocale ?? language),
      saleType: saleType === "cash" && paymentMethod === "electronic" ? text("نقدي · دفع إلكتروني", "Cash sale \u00b7 Electronic payment") : saleTypeLabel(saleType),
      saleTypeKey: saleType,
      paymentMethodKey: paymentMethod,
      lines: selectedItems.length,
      units: totals.units,
      net: serverTotal,
      change: change.kind === "change" ? change.amount : null,
      loyaltyPoints: created?.loyaltyPointsEarned || 0,
      entry: {
        id: created?.id || "",
        invoiceNumber: invoiceNumber || undefined,
        sellerName: formData.sellerName,
        customerName: formData.customerName,
        customerPhone: formData.customerPhone,
        customerProfileId: formData.customerProfileId,
        guest: formData.guest,
        saleDate: formData.saleDate,
        item: selectedItems[0]?.name || "",
        color: selectedItems[0]?.color || "",
        imei: selectedItems[0]?.imei || "",
        priceDinar: serverTotal,
        priceUSD: 0,
        warrantyPeriod: formData.warrantyPeriod,
        warrantyDays: formData.warrantyDays,
        items: selectedItems,
        subtotalDinar: formData.subtotalDinar,
        discountType: formData.discountType,
        discountValue: formData.discountValue,
        discountAmount: formData.discountAmount,
        saleType: formData.saleType,
        paymentMethod: formData.paymentMethod,
        paymentReference: formData.paymentReference,
        linkedDebtId: created?.linkedDebtId || formData.existingDebtId,
        paidNowDinar: created?.paidNowDinar ?? (saleType === "partial" ? paidNowNumber : undefined),
        remainingDinar: created?.remainingDinar ?? (saleType === "partial" ? Math.max(0, serverTotal - paidNowNumber) : undefined),
        createdAt: new Date(),
      },
    };
    setLastSale(summary);
    resetInvoice(invoiceNumber ? text(uiCopy`تم تسجيل الفاتورة ${invoiceNumber} · فاتورة جديدة جاهزة`, `Invoice ${invoiceNumber} recorded · A new invoice is ready`) : text("تم تسجيل البيع · فاتورة جديدة جاهزة", "Sale recorded \u00b7 A new invoice is ready"));
    setPrompt({ kind: "success", summary });
    playSuccessSound();
    tillGate.refetch();
    void stockQuery.refetch();
  };


  const recoverRestartDraft = (candidate: { key: string; draft: PosDraft }) => {
    if (!storageKey || !liveSession() || draftDirty || pendingRef.current) return;
    // Deliberate recovery copies the SAME pending identity. Retaining the source
    // until this write succeeds prevents losing a draft on quota/permission errors.
    if (!writePosDraft(storageKey, candidate.draft)) { setDraftStorageError(true); return; }
    restoreFields(candidate.draft.fields);
    receiptAttempt.current = candidate.draft.attempt;
    pendingRef.current = candidate.draft.pending; setPendingSale(candidate.draft.pending);
    try { localStorage.removeItem(candidate.key); } catch { /* Same identity still prevents duplicate posting. */ }
    setRestartDrafts([]);
  };

  // ── Keyboard: function keys, keypad digits and barcode bursts ─────────
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (event: KeyboardEvent) => {
    if (pendingRef.current || !isOpen || anyDialogOpen || isSubmitting || refreshingCheckout || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    // A dialog (invoice preview, picker…) already handled this key, e.g. Esc that closed it.
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
    const key = event.key;
    if (workflow && directoryEnabled && (key === "F3" || key === "F6" || key === "F7")) {
      if (key === "F7" && !trustedCustomerProfile) return;
      event.preventDefault();
      if (key === "F7") window.dispatchEvent(new CustomEvent("xm:customer-profile"));
      else { changeCustomer(); window.setTimeout(() => { fieldRefs.customer.current?.focus(); window.dispatchEvent(new CustomEvent(key === "F3" ? "xm:customer-search" : "xm:customer-create")); }, 0); }
      return;
    }
    if (key === "F9") { event.preventDefault(); void submitSale(false); return; }
    if (key === "F2") { event.preventDefault(); requestNew(); return; }
    if (key === "F4") { event.preventDefault(); setPickerOpen(true); return; }
    if (key === "Escape") {
      if (showResults) { setResultsOpen(false); return; }
      if (!isTypingTarget(event.target)) requestLeave(null);
      return;
    }
    if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    const now = performance.now();
    const scan = scanRef.current;
    if (key === "Enter") {
      if (scan.code.length >= 5 && now - scan.last < 120) {
        event.preventDefault();
        const code = scan.code;
        setEntry(scan.entryBefore);
        scan.code = "";
        commitCode(code);
      }
      return;
    }
    if (key.length === 1 && /[0-9A-Za-z\-_.]/.test(key)) {
      if (now - scan.last > 60) { scan.code = ""; scan.entryBefore = entry; }
      scan.code += key;
      scan.last = now;
    }
    if (/^\d$/.test(key)) { event.preventDefault(); pressKey(key); return; }
    if (key.length === 1 && /[^\s+\-]/.test(key)) {
      // Letters start a product search.
      event.preventDefault();
      setQuery((value) => value + key);
      setResultsOpen(true);
      searchRef.current?.focus();
      return;
    }
    const rowTarget = event.target instanceof Element ? event.target.closest("[data-pos-row]") : null;
    // A pointer selection can change without moving keyboard focus. Resolve the actual
    // row identity at dispatch, not the last highlighted index. Keypad controls still use selection.
    const commandIndex = rowTarget ? selectedItems.findIndex(line => line.inventoryId === rowTarget.getAttribute("data-pos-line")) : selIndex;
    if (rowTarget && commandIndex < 0) return;
    const lineCommandTarget = rowTarget || (event.target instanceof Element && event.target.closest(".pos-ctrl, .bb-del"));
    if (key === "Backspace") { event.preventDefault(); pressKey("back"); }
    else if (key === "Delete" && lineCommandTarget) { event.preventDefault(); removeLine(commandIndex); }
    else if (key === "+" && lineCommandTarget) { event.preventDefault(); setSelIndex(commandIndex); changeQuantity(1, commandIndex); }
    else if (key === "-" && lineCommandTarget) { event.preventDefault(); setSelIndex(commandIndex); changeQuantity(-1, commandIndex); }
    else if (key === "ArrowDown" || key === "ArrowUp") {
      if (!rowTarget || !selectedItems.length) return;
      event.preventDefault();
      const next = Math.max(0, Math.min(selectedItems.length - 1, commandIndex + (key === "ArrowDown" ? 1 : -1)));
      setSelIndex(next);
      document.querySelector<HTMLButtonElement>(`[data-pos-row="${next}"] .nmbtn`)?.focus({ preventScroll: true });
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // Warn before a reload or tab close drops an unsaved invoice.

  useWorkspaceLeaveGuard(isOpen && draftDirty, text("الفاتورة غير محفوظة. هل تريد الخروج وإلغاء المسودة؟", "This invoice is not saved. Leave and discard the draft?"), isOpen && (isSubmitting || refreshingCheckout));
  // Local confirmation already approved disposal. Clear dirty state before routing
  // so the workspace guard does not ask for the same decision a second time.
  useEffect(() => {
    if (!approvedLeave || draftDirty) return;
    if (approvedLeave.to) setLocation(approvedLeave.to);
    else onClose();
    setApprovedLeave(null);
  }, [approvedLeave, draftDirty, setLocation, onClose]);

  useEffect(() => { if (isOpen) searchRef.current?.focus({preventScroll:true}); }, [isOpen]);
  useEffect(() => { setActiveResult(0); }, [query]);
  useEffect(() => {
    if (selIndex < 0) return;
    const row = document.querySelector<HTMLElement>(`[data-pos-row="${selIndex}"]`);
    if (row && typeof row.scrollIntoView === "function") row.parentElement?.parentElement?.parentElement?.scrollTo?.({ top: Math.max(0, row.offsetTop - row.clientHeight) });
  }, [selIndex, selectedItems.length]);

  if (!isOpen) return null;

  // `/new-sale` remains reachable through the existing sales-view route guard.
  // Hide the POS itself unless the same salesAdd key required by sales.create is
  // granted; submitSale above remains the execution guard for keyboard paths.
  if (!canAddSale) {
    return (
      <section data-milon-page="NewSale" className="milon-pos milon-v8-page flex min-h-screen items-center justify-center p-6" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language}>
        <div className="milon-v8-panel milon-v8-state w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-sm" role="alert">
          <h1 className="milon-v8-title text-xl font-bold text-foreground">{text("تسجيل بيع جديد غير متاح", "New sale is unavailable")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{text("تحتاج إلى صلاحية إضافة المبيعات للمتابعة.", "You need the sales-add permission to continue.")}</p>
          <button type="button" className="btn mt-5" onClick={() => setLocation("/sales")}>
            {text("العودة إلى سجل المبيعات", "Back to sales register")}
          </button>
        </div>
      </section>
    );
  }

  // ── Derived view values ────────────────────────────────────────────────
  const editLine = editKey ? selectedItems.find((item) => item.inventoryId === editKey) : undefined;
  const editStock = editKey ? stockById.get(editKey) : undefined;
  const editDraft: PosLineDraft | null = editLine ? {
    key: editLine.inventoryId,
    name: displayName(editLine),
    detail: editStock ? detail(editStock) : "",
    isPhone: (editLine.productType || "phone") === "phone",
    productType: editLine.productType || editStock?.productType || "phone",
    imageUrl: editStock?.imageUrl ?? null,
    quantity: editLine.quantity || 1,
    priceDinar: editLine.priceDinar,
    maxQuantity: Math.max(1, availableFor(editLine.inventoryId)),
    unitCost: unitCost(editStock),
  } : null;
  const tillOpenOrLoading = tillGate.state === "open" || tillGate.state === "loading";
  const changeLabel = isCashCounter ? text("الباقي للزبون", "Customer change")
    : saleType === "cash" ? text("دفع إلكتروني", "Electronic payment")
      : saleType === "credit" ? text("يُسجَّل ديناً", "Recorded as debt")
        : saleType === "partial" ? text("المتبقي المضاف للحساب", "Financed balance")
        : saleType === "installment" ? text("يُقسَّط", "Payable in installments") : text("عند التسوية", "At settlement");
  const lossCount = lossWarnings.length;
  const quickLinks = [
    { to: "/sales", label: text("سجل المبيعات", "Sales register"), icon: "salesLog" as const, allowed: canView("sales") },
    { to: "/inventory", label: text("المخزون", "Inventory"), icon: "stock" as const, allowed: canView("inventory") },
    { to: "/cash-register", label: text("القاصة", "Till"), icon: "till" as const, allowed: canView("cashRegister") },
    { to: "/debts", label: text("الديون", "Debts"), icon: "debts" as const, allowed: canView("debts") },
  ].filter((link) => link.allowed);
  const stockEmpty = !stockQuery.isLoading && !stockQuery.isError && inStockItems.length === 0;
  const checkoutDisabled = !tillGate.canSell || isSubmitting || refreshingCheckout || customerOverlayOpen || selectedItems.length === 0 || Boolean(stockConflictItem);
  const checkoutReason = !tillGate.canSell ? tillGate.message
    : isSubmitting || refreshingCheckout ? text("انتظر تأكيد الخادم؛ لا تعِد الإرسال أو تغادر.", "Wait for server confirmation; do not resubmit or leave.")
      : stockConflictItem ? text("صحّح تعارض المخزون قبل المراجعة.", "Resolve the stock conflict before review.")
        : !selectedItems.length ? text("أضف صنفاً للمتابعة.", "Add an item to continue.")
          : text("راجع المبالغ والربط قبل التأكيد. الرفض يحفظ السلة.", "Review amounts and account links before confirming. Rejection keeps your cart.");

  const directoryUnverified = directoryAvailability.state === "loading" || directoryAvailability.state === "error";
  const customerDirectoryNotice = directoryUnverified ? (
    <div className="pos-customer-availability" data-testid="pos-customer-availability">
      <p id="pos-customer-availability-help" className="hint" role="status">
        {directoryAvailability.state === "loading"
          ? text("جارٍ التحقق من دليل الزبائن…", "Checking customer-directory availability…")
          : text("دليل الزبائن غير متاح.", "Customer directory unavailable.")}{" "}
        {workflow
          ? text("يمكنك البيع نقداً لضيف دون ملف محفوظ. يلزم التحقق واختيار ملف محفوظ قبل الآجل أو الجزئي أو الأقساط.", "You can make a cash sale to a guest without a saved profile. Credit, partial and installment sales require verification and a saved profile.")
          : text("يمكنك البيع نقداً دون ملف زبون محفوظ؛ يبقى اسم الزبون في الفاتورة مطلوباً. يلزم التحقق قبل الآجل أو الجزئي.", "You can make a cash sale without a saved customer profile; the invoice customer name is still required. Credit and partial sales must wait for verification.")}
      </p>
      <button type="button" className="btn" onClick={() => void directoryAvailability.retry()}>{text("إعادة التحقق من الدليل", "Retry directory availability")}</button>
    </div>
  ) : null;

  return (
    <>
      {!draftDirty && !pendingSale && restartDrafts.length ? <section role="status" data-testid="pos-restart-drafts">
        <p>{text("توجد مسودات محفوظة من تبويبات مغلقة. اختر الاستعادة صراحةً؛ لن تُرسل تلقائياً.", "Saved drafts from closed tabs are available. Choose recovery explicitly; nothing will be submitted automatically.")}</p>
        {restartDrafts.map(candidate => <button key={candidate.key} type="button" onClick={() => recoverRestartDraft(candidate)}>{text("استعادة مسودة", "Recover draft")} · {new Date(candidate.draft.savedAt).toLocaleString(displayLocale ?? language)} · {candidate.draft.pending ? text("محاولة معلقة", "Pending attempt") : text("غير مرسلة", "Unsent")}</button>)}
      </section> : null}
      {pendingSale && !isSubmitting ? <section role="status" data-testid="pos-pending-recovery" dir={isRtl ? "rtl" : "ltr"}>
        <p>{text("محاولة بيع معلّقة محفوظة. لا تغيّر الفاتورة ولا تعِد بناءها قبل التحقق من اعتمادها.", "A pending sale attempt is saved. Do not change or rebuild the invoice before reconciling its receipt.")}</p>
        <button type="button" disabled={reconciling} onClick={() => void reconcilePending(false)}>{text("التحقق من اعتماد البيع", "Check sale receipt")}</button>
        <button type="button" disabled={reconciling || recoveryConflict} onClick={() => void reconcilePending(true)}>{text("إعادة نفس المحاولة المحفوظة", "Retry the saved attempt")}</button>
      </section> : null}
      {draftStorageError ? <p role="alert">{text("تعذر حفظ المسودة محلياً؛ لا تغلق الشاشة قبل استعادة التخزين.", "The draft could not be saved locally; keep this screen open until storage is available.")}</p> : null}
      {recoveryMessage ? <p role="status" data-testid="pos-recovery-result">{recoveryMessage}</p> : null}
      <div inert={pendingSale !== null}>
    <div className="milon-pos milon-v8-page" data-milon-page="NewSale" dir={isRtl ? "rtl" : "ltr"} lang={displayLocale ?? language} data-testid="pos-screen" data-till-state={tillGate.state}>
      {/* Title bar */}
      <header className="pos-titlebar">
        <img className="pos-mark on-light" src={brandLogoSrc("mark", "light")} alt="" width={28} height={28} />
        <img className="pos-mark on-dark" src={brandLogoSrc("mark", "dark")} alt="" width={28} height={28} />
        <h1 className="pos-title milon-v8-title">{text("بيع جديد ", "New sale ")}<span>{text("· نقطة البيع", "\u00b7 POS")}</span></h1>
        {tillOpenOrLoading ? <SalesTillBar gate={tillGate} className="pos-till" /> : null}
        <div className="pos-meta">
          {sessionDisplayName() ? <span className="user">{text("المستخدم: ", "User: ")}<b>{sessionDisplayName()}</b></span> : null}
          {storeNumber ? <span data-testid="pos-store-number">{text("رقم المحل: ", "Store number: ")}<bdi className="num">{storeNumber}</bdi></span> : null}
          <span className="clock">{text("بغداد ", "Baghdad ")}<b className="num">{clock}</b></span>
        </div>
      </header>
      {!tillOpenOrLoading ? <div className="pos-alert"><SalesTillBar gate={tillGate} /></div> : null}

      {/* One checkout control in normal flow: sticky, never cloned or portalled. */}
      <section className="pos-checkout-dock" data-testid="pos-checkout-dock" aria-label={text("مراجعة قبل الحفظ", "Review before saving")} inert={anyDialogOpen}>
        <div className="pos-checkout-summary">
          <div className="netrow">
            <div className="netlabel">
              <strong>{text("المبلغ الصافي", "Net total")}</strong>
              <span>{totals.discount ? text(uiCopy`بعد خصم ${formatIQD(totals.discount)} د.ع`, `After ${formatIQD(totals.discount)} IQD discount`) : text("لا يوجد خصم", "No discount")}</span>
            </div>
            <div className="netbox" role="status" aria-live="polite" aria-label={text(uiCopy`المبلغ الصافي ${formatIQD(totals.net)} دينار`, `Net total ${formatIQD(totals.net)} Iraqi dinars`)}>
              <span className="v" data-testid="pos-net">{formatIQD(totals.net)}</span>
              <span className="cur">{text("د.ع", "IQD")}</span>
            </div>
          </div>
          <p className="pos-checkout-context" id="pos-checkout-context">
            {lineCount(selectedItems.length)} · {unitCount(totals.units)} · {saleTypeLabel(saleType)}
            {paymentMethod === "electronic" ? <> · {text("دفع إلكتروني", "Electronic payment")}</> : null}
            {customerName.trim() ? <> · <bdi dir="auto">{customerName.trim()}</bdi></> : null}
          </p>
        </div>
        <button
          type="button"
          className="btn bb bb-pay"
          data-testid="pos-pay"
          aria-describedby="pos-checkout-context pos-checkout-reason"
          aria-keyshortcuts="F9"
          disabled={checkoutDisabled}
          onClick={() => void submitSale(false)}
        >
          <PosIcon name="done" />{isSubmitting ? text("جارٍ التسجيل…", "Recording\u2026") : text("إتمام البيع", "Review before saving")} <span className="kbd">F9</span>
        </button>
        <p className="pos-checkout-reason" id="pos-checkout-reason">{checkoutReason}</p>
      </section>

      <div className="pos-main" inert={isSubmitting}>
        <div className="pos-workspace">
      {/* Invoice + customer fields */}
      <section className={cn("pos-header milon-v8-panel", workflow && "pos-customer-workflow")} aria-label={text("بيانات الفاتورة", "Invoice & customer")}>
        <h2 className="pos-section-title milon-v8-section-title">{text("١ · بيانات الفاتورة", "1 · Invoice & customer")}</h2>
        <div className="frow pos-secondary-row">
          <div className="f">
            <label htmlFor="pos-inv">{text("رقم الفاتورة", "Invoice number")}</label>
            <input id="pos-inv" className="w-inv" value={text("تلقائي", "Auto")} disabled title={text("يُعطى رقم الفاتورة عند الحفظ", "Invoice number is assigned on save")} />
          </div>
          <div className="f">
            <label htmlFor="pos-date">{text("التاريخ", "Business date")}</label>
            <input
              id="pos-date"
              type="date"
              className="w-date num"
              value={canChooseSaleDate ? saleDate : businessDate()}
              max={canChooseSaleDate ? undefined : businessDate()}
              onChange={(event) => setSaleDate(event.target.value)}
              disabled={!canChooseSaleDate}
              title={canChooseSaleDate ? text("تاريخ البيع", "Sale date") : text("يسجّل الموظف البيع بتاريخ اليوم فقط", "Staff record sales on today\u2019s business date only")}
            />
          </div>
          <div className="f">
            <label htmlFor="pos-seller">{text("البائع", "Seller")}<span className="req" aria-hidden="true">*</span></label>
            <input
              id="pos-seller" dir="auto"
              ref={fieldRefs.seller}
              className="w-seller"
              autoComplete="off"
              maxLength={120}
              required
              value={sellerName}
              aria-invalid={invalidField === "seller" || undefined}
              aria-describedby={invalidField === "seller" ? "pos-error-seller" : undefined}
              onChange={(event) => { setSellerName(event.target.value); clearInvalid("seller"); }}
            />
            {renderFieldError("seller")}
          </div>
          <div className="f pair">
            <label htmlFor="pos-war">{text("الضمان", "Warranty")}</label>
            <select
              id="pos-war"
              className="w-war"
              value={warrantyPeriod}
              onChange={(event) => {
                const value = event.target.value as WarrantyPeriod;
                setWarrantyPeriod(value);
                if (value === "none") setWarrantyDays("");
                clearInvalid("warDays");
              }}
            >
              <option value="none">{text("بدون ضمان", "No warranty")}</option>
              <option value="custom">{text("بضمان", "With warranty")}</option>
            </select>
            <input
              ref={fieldRefs.warDays}
              className="w-days num"
              inputMode="numeric"
              placeholder={text("أيام", "Days")}
              aria-label={text("عدد أيام الضمان", "Warranty duration in days")}
              disabled={warrantyPeriod !== "custom"}
              value={warrantyDays}
              aria-invalid={invalidField === "warDays" || undefined}
              aria-describedby={invalidField === "warDays" ? "pos-error-warDays" : undefined}
              onChange={(event) => { setWarrantyDays(digitsOnly(event.target.value, 4, warrantyDays)); clearInvalid("warDays"); }}
            />
            {renderFieldError("warDays")}
          </div>
        </div>
        <div className={cn("frow",workflow && "pos-primary-row")}>
          {workflow ? <div className="f pos-customer-control">
            {!directoryEnabled && <p className="pos-customer-label">{saleType === "cash" ? text("الزبون — اختياري للبيع النقدي", "Customer — optional for cash sales") : text("الزبون", "Customer")}{requiresProfile && <span className="req" aria-hidden="true">*</span>}</p>}
            {customerDirectoryNotice}
            {/* One identity search; profile verification and explicit choices belong to the picker. */}
            {trustedCustomerProfile ? <CustomerCard profile={trustedCustomerProfile} disabled={isSubmitting || refreshingCheckout} onChange={changeCustomer} onSaved={profile => { setCustomerProfile(profile); setCustomerName(profile.name); setCustomerPhone(profile.phone || ""); reviewBalance.current = null; }} onOpenChange={setCustomerOverlayOpen} /> : directoryEnabled ? <PosCustomerPicker key={customerDraftGeneration} name={guestMode && saleType === "delivery" ? "" : customerName} phone={guestMode && saleType === "delivery" ? "" : customerPhone} selected={null} inputRef={fieldRefs.customer} scope="sale" optionalForCash={saleType === "cash"} disabled={!canAddSale || isSubmitting || refreshingCheckout} required={requiresProfile} onOpenChange={setCustomerOverlayOpen} onDirtyChange={setCustomerSearchDirty} onClear={changeCustomer} onSelect={profile => { setCustomerProfile(profile); setCustomerName(profile.name); setCustomerPhone(profile.phone || ""); setGuestMode(false); setCustomerSearchDirty(false); setExistingDebtId(""); clearInvalid("customer"); reviewBalance.current = null; }} /> : !directoryUnverified ? <p role="status">{text("دليل الزبائن غير متاح؛ أعد التحقق.", "Customer directory unavailable; retry verification.")}</p> : null}
            {!trustedCustomerProfile && !requiresProfile && (!guestMode || customerSearchDirty) ? <button type="button" className="btn pos-guest-button" aria-pressed={guestMode && !customerSearchDirty} disabled={requiresProfile || isSubmitting} onClick={chooseGuest}>{text("ضيف بدون ملف", "Walk-in guest")}</button> : null}
            {renderFieldError("customer")}
          </div> : <>          <div className="f pos-invoice-customer">
            <label htmlFor="pos-cust">{text("اسم الزبون في الفاتورة", "Invoice customer name")}<span className="req" aria-hidden="true">*</span></label>
            {customerDirectoryNotice}
            <input
              id="pos-cust" dir="auto"
              ref={fieldRefs.customer}
              className="w-cust"
              placeholder={text("اسم الزبون", "Customer name")}
              autoComplete="off"
              maxLength={120}
              required
              value={customerName}
              aria-invalid={invalidField === "customer" || undefined}
              aria-describedby={[directoryUnverified ? "pos-customer-availability-help" : "", invalidField === "customer" ? "pos-error-customer" : "", directoryEnabled ? "pos-customer-count-live" : ""].filter(Boolean).join(" ") || undefined}
              onKeyDown={event => {
                if (directoryEnabled && event.key === "ArrowDown") {
                  const first = document.querySelector<HTMLButtonElement>('[data-testid="pos-customer-result"]');
                  if (first) { event.preventDefault(); first.focus(); }
                }
              }}
              onChange={(event) => {
                setCustomerName(event.target.value);
                setCustomerProfile(null);
                if (existingDebtId) setExistingDebtId("");
                setExistingDebtSummary(null);
                setExistingDebtSelectionValid(true);
                clearInvalid("customer");
              }}
            />
            {renderFieldError("customer")}
            {directoryEnabled && <div ref={setCustomerCountAnchor} data-testid="pos-customer-name-feedback" className="space-y-1" />}
          </div>
          <div className="f">
            <label htmlFor="pos-phone">{text("الهاتف", "Phone")}</label>
            <input
              id="pos-phone"
              className="w-phone num"
              inputMode="tel"
              autoComplete="off"
              maxLength={20}
              placeholder="07XX XXX XXXX"
              value={customerPhone}
              onChange={(event) => {
                setCustomerPhone(event.target.value);
                setCustomerProfile(null);
                if (existingDebtId) setExistingDebtId("");
                setExistingDebtSummary(null);
                setExistingDebtSelectionValid(true);
              }}
            />
          </div>
</>}
          <div className="f">
            <label htmlFor="pos-stype">{text("نوع البيع", "Sale type")}</label>
            <select id="pos-stype" className="w-type" value={saleType} onChange={(event) => {
              setSaleType(event.target.value as PosSaleType);
              setPaidNow(""); setReceived(""); setPaymentReference(""); setInstallmentDownPayment(""); setDeliveryCompanyId(""); setDeliveryFee(""); reviewBalance.current = null;
              setExistingDebtId("");
              setExistingDebtSummary(null);
              setExistingDebtSelectionValid(true);
              setInvalidField(null);
            }}>
              <option value="cash">{text("نقدي", "Cash sale")}</option>
              <option value="credit">{text("بالأجل (دين)", "Credit (debt)")}</option>
              <option value="partial">{text("جزئي", "Partial")}</option>
              <option value="installment">{text("أقساط", "Installment")}</option>
              <option value="delivery">{text("توصيل", "Delivery")}</option>
            </select>
          </div>
          <div className="f">
            <label htmlFor="pos-pay">{text("الدفع", "Payment method")}</label>
            <select id="pos-pay" className="w-pay" value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value as PosPaymentMethod); clearInvalid("ref"); }}>
              <option value="cash">{text("نقد", "Cash")}</option>
              <option value="electronic">{text("إلكتروني", "Electronic")}</option>
            </select>
          </div>
          {bankEnabled && ["cash","partial"].includes(saleType) && <BankDocumentControl enabled disabled={isSubmitting} currency="IQD" paymentMethod={paymentMethod} value={bank} onChange={setBank} required />}
          {(!workflow || needsReference) ? <div className="f">
            <label htmlFor="pos-ref">{text("رقم الحوالة", "Payment reference")}{needsReference ? <span className="req" aria-hidden="true">*</span> : null}</label>
            <input
              id="pos-ref"
              ref={fieldRefs.ref}
              className="w-ref num"
              autoComplete="off"
              maxLength={PAYMENT_REFERENCE_MAX_LENGTH}
              placeholder={paymentMethod === "electronic" ? text("رقم الحوالة أو المرجع", "Transfer number or reference") : text("للدفع الإلكتروني", "For electronic payment")}
              disabled={paymentMethod !== "electronic"}
              value={paymentMethod === "electronic" ? paymentReference : ""}
              aria-invalid={invalidField === "ref" || undefined}
              aria-describedby={invalidField === "ref" ? "pos-error-ref" : undefined}
              onChange={(event) => { setPaymentReference(event.target.value); clearInvalid("ref"); }}
            />
            {renderFieldError("ref")}
          </div> : null}
        </div>
        {saleType === "partial" ? (
          <div className="frow extra">
            <div className="f">
              <label htmlFor="pos-paid-now">{text("المدفوع الآن", "Paid now")} <span className="req" aria-hidden="true">*</span> <small>IQD</small></label>
              <input
                id="pos-paid-now"
                ref={fieldRefs.paidNow}
                className="w-sm num"
                inputMode="numeric"
                autoComplete="off"
                required
                placeholder="0"
                value={paidNow}
                aria-invalid={invalidField === "paidNow" || undefined}
                aria-describedby={invalidField === "paidNow" ? "pos-error-paidNow pos-partial-note" : "pos-partial-note"}
                onChange={(event) => { setPaidNow(digitsOnly(event.target.value, 15, paidNow)); clearInvalid("paidNow"); clearInvalid("ref"); }}
              />
              {renderFieldError("paidNow")}
            </div>
            <div className="f">
              <label htmlFor="pos-financed-balance">{text("المتبقي المضاف للحساب", "Financed balance")}</label>
              <output id="pos-financed-balance" className="num" aria-live="polite" data-testid="pos-financed-balance">{formatIQD(financedBalance)} {text("د.ع", "IQD")}</output>
            </div>
            <p id="pos-partial-note" className="hint">{text("دفعة الآن والباقي على حساب دين مستحق لنا. أدخل مبلغاً أكبر من صفر وأقل من الصافي. هذا المتبقي هو المبلغ المضاف للحساب، وليس رصيد الحساب الحالي بعد التحصيل.", "Pay part now and finance the remainder on a receivable account. Enter more than zero and less than the net total. This is the amount added to the account, not its current balance after collections.")}</p>
          </div>
        ) : null}
        {!workflow && directoryEnabled ? <div className="frow extra">
          <PosCustomerPicker
            key={customerDraftGeneration}
            legacy={true}
            countAnchor={customerCountAnchor}
            name={customerName}
            phone={customerPhone}
            selected={trustedCustomerProfile}
            disabled={isSubmitting}
            required={usesDebtAccount}
            onClear={() => { setCustomerProfile(null); setExistingDebtId(""); setExistingDebtSummary(null); }}
            onSelect={profile => {
              setCustomerProfile(profile);
              setCustomerName(profile.name);
              setCustomerPhone(profile.phone || "");
              setExistingDebtId("");
              setExistingDebtSummary(null);
              setExistingDebtSelectionValid(true);
              clearInvalid("customer");
            }}
          />
        </div> : null}
        {!workflow && !directoryEnabled && directoryAvailability.state === "disabled" && !customerProfile && usesDebtAccount ? (
          <div className="frow extra">
            <ExistingDebtAccountPicker
              value={existingDebtId}
              direction="receivable"
              currency="IQD"
              customerName={customerName}
              customerPhone={customerPhone}
              disabled={isSubmitting}
              onValidityChange={setExistingDebtSelectionValid}
              onChange={(id, account) => {
                setExistingDebtId(id);
                setExistingDebtSelectionValid(true);
                setExistingDebtSummary(account ?? null);
                if (!account) return;
                // This is the one intentional identity copy: it happens only
                // after an explicit account selection, never from a search.
                setCustomerName(account.customerName);
                setCustomerPhone(account.customerPhone || "");
                clearInvalid("customer");
              }}
            />
          </div>
        ) : null}
        {saleType === "installment" ? (
          <div className="frow extra">
            <div className="f">
              <label htmlFor="pos-months">{text("عدد الأشهر", "Months")}</label>
              <input
                id="pos-months"
                ref={fieldRefs.months}
                className="w-sm num"
                inputMode="numeric"
                value={installmentMonths}
                aria-invalid={invalidField === "months" || undefined}
                aria-describedby={invalidField === "months" ? "pos-error-months" : undefined}
                onChange={(event) => { setInstallmentMonths(digitsOnly(event.target.value, 3, installmentMonths)); clearInvalid("months"); }}
              />
              {renderFieldError("months")}
            </div>
            <div className="f">
              <label htmlFor="pos-down">{text("الدفعة الأولى", "Down payment")}</label>
              <input
                id="pos-down"
                ref={fieldRefs.down}
                className="w-sm num"
                inputMode="numeric"
                placeholder="0"
                value={installmentDownPayment}
                aria-invalid={invalidField === "down" || undefined}
                aria-describedby={invalidField === "down" ? "pos-error-down" : undefined}
                onChange={(event) => { setInstallmentDownPayment(digitsOnly(event.target.value, KEYPAD_MAX_DIGITS, installmentDownPayment)); clearInvalid("down"); }}
              />
              {renderFieldError("down")}
            </div>
            <span className="hint">
              {monthly !== null && totals.net > 0 ? <>{text("القسط الشهري ", "Monthly installment ")}<b className="num">{formatIQD(monthly)}</b> {text("د.ع", "IQD")} · </> : null}
              {text("الباقي يُقسَّط على الأشهر ويظهر في الأقساط.", "The remainder is spread over the selected months and appears in installments.")}
            </span>
          </div>
        ) : null}
        {workflow && saleType === "delivery" && !trustedCustomerProfile ? <div className="frow extra">
          <div className="f"><label htmlFor="pos-recipient">{text("اسم مستلم التوصيل", "Delivery recipient")} *</label><input id="pos-recipient" dir="auto" value={customerName} required onChange={event => setCustomerName(event.target.value)} /></div>
          <div className="f"><label htmlFor="pos-recipient-phone">{text("هاتف المستلم", "Recipient phone")}</label><input id="pos-recipient-phone" dir="ltr" inputMode="tel" maxLength={20} value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} /></div>
        </div> : null}
        {saleType === "delivery" ? (
          <div className="frow extra">
            <div className="f pair">
              <label htmlFor="pos-dco">{text("شركة التوصيل", "Delivery company")}<span className="req" aria-hidden="true">*</span></label>
              <select
                id="pos-dco"
                ref={fieldRefs.dco}
                className="w-co"
                value={deliveryCompanyId}
                aria-invalid={invalidField === "dco" || undefined}
                aria-describedby={invalidField === "dco" ? "pos-error-dco" : undefined}
                onChange={(event) => { setDeliveryCompanyId(event.target.value); clearInvalid("dco"); }}
              >
                <option value="">{text("اختر الشركة", "Select company")}</option>
                {deliveryCompanies.map((company: { id: string; name: string }) => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              <button type="button" className="btn mini-btn" aria-expanded={showQuickAddCompany} onClick={() => setShowQuickAddCompany((value) => !value)}>{text("+ جديدة", "+ New")}</button>
              {renderFieldError("dco")}
            </div>
            {showQuickAddCompany ? (
              <div className="f">
                <label htmlFor="pos-new-co">{text("اسم الشركة", "Company name")}</label>
                <input id="pos-new-co" dir="auto" className="w-co" value={quickCompanyName} maxLength={120} onChange={(event) => setQuickCompanyName(event.target.value)} />
                <button
                  type="button"
                  className="btn mini-btn t-green"
                  disabled={!quickCompanyName.trim() || createCompanyMutation.isPending}
                  onClick={() => createCompanyMutation.mutate({ name: quickCompanyName.trim() })}
                >
                  {createCompanyMutation.isPending ? text("جارٍ الإضافة…", "Adding\u2026") : text("إضافة", "Add")}
                </button>
              </div>
            ) : null}
            <div className="f">
              <label htmlFor="pos-dfee">{text("رسوم التوصيل", "Delivery fee")}</label>
              <input id="pos-dfee" className="w-sm num" inputMode="numeric" placeholder="0" value={deliveryFee} onChange={(event) => setDeliveryFee(digitsOnly(event.target.value, KEYPAD_MAX_DIGITS, deliveryFee))} />
            </div>
            <span className="hint">{text("المبلغ يبقى عند شركة التوصيل حتى التسوية، ولا يدخل القاصة الآن.", "The amount stays with the delivery company until settlement; it does not enter the till now.")}</span>
          </div>
        ) : null}
      </section>

        {/* Items */}
        <section className="pos-items milon-v8-panel" aria-label={text("أصناف الفاتورة", "Invoice items")}>
          <h2 className="pos-section-title milon-v8-section-title">{text("٢ · الأصناف", "2 · Items")}</h2>
          <div className="searchrow">
            <div className="search">
              <PosIcon name="search" size={26} className="ico" />
              <label htmlFor="pos-q" className="sr">{text("بحث أو باركود", "Search or barcode")}</label>
              <input
                id="pos-q" dir="auto"
                ref={searchRef}
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={text("امسح الباركود أو اكتب الاسم / الموديل / IMEI", "Scan barcode or search name / model / IMEI")}
                role="combobox"
                aria-expanded={showResults}
                aria-controls="pos-results"
                aria-autocomplete="list"
                aria-activedescendant={showResults && results[activeResult] ? `pos-opt-${activeResult}` : undefined}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setResultsOpen(true); }}
                onFocus={() => setResultsOpen(true)}
                onBlur={() => window.setTimeout(() => setResultsOpen(false), 120)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" && results.length) { event.preventDefault(); setActiveResult((value) => (value + 1) % results.length); }
                  else if (event.key === "ArrowUp" && results.length) { event.preventDefault(); setActiveResult((value) => (value - 1 + results.length) % results.length); }
                  else if (event.key === "Enter") { event.preventDefault(); commitCode(query); }
                  else if (event.key === "Escape" && query) { event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); setQuery(""); setResultsOpen(false); }
                }}
              />
              {showResults ? (
                <ul className="results" id="pos-results" role="listbox" aria-label={text("نتائج البحث", "Search results")}>
                  {results.length ? results.map((row, index) => {
                    const left = availableFor(row.id) - (selectedQuantitiesByInventoryId.get(row.id) || 0);
                    return (
                      <li
                        key={row.id}
                        id={`pos-opt-${index}`}
                        role="option"
                        aria-selected={index === activeResult}
                        className={left <= 0 ? "out" : undefined}
                        onMouseDown={(event) => { event.preventDefault(); if (addToCart(row)) { setQuery(""); setResultsOpen(false); } }}
                      >
                        <PosThumb imageUrl={row.imageUrl} productType={row.productType} />
                        <span className="txt"><span className="nm" dir="auto">{displayName(row)}</span><span className="sub">{detail(row)}</span></span>
                        <span className="stk">{left > 0 ? text(uiCopy`المتاح ${left}`, `${left} available`) : text("غير متاح", "Unavailable")}</span>
                        <span className="pr num">{formatIQD(row.salePriceDinar || 0)}</span>
                      </li>
                    );
                  }) : <li className="empty">{text("لا يوجد صنف متاح بهذا الاسم أو الرمز", "No available item matches this name or code")}</li>}
                </ul>
              ) : null}
            </div>
            <button type="button" className="btn t-green" onClick={() => commitCode(query)}><PosIcon name="add" />{text("إضافة ", "Add ")}<span className="kbd">Enter</span></button>
            <button type="button" className="btn btn-find" onClick={() => setPickerOpen(true)}><PosIcon name="search" />{text("بحث مادة ", "Find item ")}<span className="kbd">F4</span></button>
          </div>

          {Boolean(stockConflictItem) && conflictStock ? (
            <div className="pos-conflict" role="alert" data-testid="pos-stock-conflict">
              <PosIcon name="warning" size={28} />
              <span>{text(uiCopy`كمية «${displayName(stockConflictItem)}» في الفاتورة أكبر من المتاح الآن؛ صحّح الكمية قبل إتمام البيع.`, `Invoice quantity for “${displayName(stockConflictItem)}” exceeds current stock. Correct it before saving.`)}</span>
              <SaleStockBalance
                compact
                productType={conflictStock.productType}
                quantity={conflictStock.quantity}
                reservedQuantity={conflictStock.reservedQuantity}
                selectedQuantity={stockConflictItem?.quantity || 1}
              />
            </div>
          ) : null}
          {Boolean(stockConflictItem) && !conflictStock && stockConflictItem ? (
            <div className="pos-conflict" role="alert" data-testid="pos-stock-conflict">
              <PosIcon name="warning" size={28} />
              <span>{text(uiCopy`«${displayName(stockConflictItem)}» لم يعد في المخزون المتاح؛ احذفه من الفاتورة.`, `“${displayName(stockConflictItem)}” is no longer available. Remove it from the invoice.`)}</span>
              <button type="button" className="btn t-red" onClick={() => removeLine(selectedItems.indexOf(stockConflictItem))}>{text("حذف السطر", "Remove line")}</button>
            </div>
          ) : null}

          <div className="panel gridwrap milon-v8-scroll" role="region" aria-label={text("جدول أصناف الفاتورة؛ مرّر لعرض بقية الأعمدة", "Invoice items table; scroll to view more columns")} tabIndex={0}>
            <table className="cart" aria-label={text("أصناف الفاتورة", "Invoice items")}>
              <colgroup><col className="c-num" /><col /><col className="c-rem" /><col className="c-qty" /><col className="c-price" /><col className="c-total" /><col className="c-del" /></colgroup>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{text("الصنف", "Item")}</th>
                  <th scope="col" title={text("يبقى في المخزون بعد هذا البيع", "Stock remaining after this sale")}>{text("المتبقي", "Remaining")}</th>
                  <th scope="col">{text("الكمية", "Qty")}</th>
                  <th scope="col">{text("السعر", "Unit price")}</th>
                  <th scope="col">{text("المجموع", "Line total")}</th>
                  <th scope="col">{text("حذف", "Remove")}</th>
                </tr>
              </thead>
              <tbody>
                {selectedItems.length === 0 ? (
                  <tr className="empty-row">
                    <td colSpan={7}>
                      <PosIcon name="cart" size={44} />
                      {stockQuery.isLoading ? <b>{text("جارٍ تحميل المخزون المتاح للبيع…", "Loading available stock\u2026")}</b>
                        : stockQuery.isError ? (
                          <>
                            <b>{queryFailure(stockQuery.error, text("تعذر تحميل المخزون.", "Could not load stock."))}</b>
                            <br />
                            <button type="button" className="btn" onClick={() => void stockQuery.refetch()}><PosIcon name="refresh" />{text("إعادة المحاولة", "Retry")}</button>
                          </>
                        ) : stockEmpty ? (
                          <>
                            <b>{text("لا توجد أصناف متاحة للبيع في المخزون.", "No stock is currently available for sale.")}</b>
                            {canView("inventory") ? <><br /><button type="button" className="btn" onClick={() => setLocation("/inventory")}><PosIcon name="stock" />{text("فتح المخزون", "Open inventory")}</button></> : null}
                          </>
                        ) : (
                          <>
                            <b>{text("السلة فارغة", "Your cart is empty")}</b>
                            <br />{text("امسح الباركود أو اكتب اسم الصنف، أو اضغط «بحث مادة» ", "Scan a barcode, enter an item name, or choose Find item ")}<span className="kbd">F4</span>
                          </>
                        )}
                    </td>
                  </tr>
                ) : selectedItems.map((item, index) => {
                  const quantity = item.quantity || 1;
                  const left = availableFor(item.inventoryId) - quantity;
                  const stock = stockById.get(item.inventoryId);
                  const isLoss = lossIds.has(item.inventoryId);
                  const lossPerUnit = isLoss ? unitCost(stock) - item.priceDinar : 0;
                  const sub = isLoss ? text(uiCopy`أقل من التكلفة بـ ${formatIQD(lossPerUnit)} د.ع للقطعة`, `Below cost by ${formatIQD(lossPerUnit)} IQD per unit`) : stock ? detail(stock) : "";
                  return (
                    <tr
                      key={item.inventoryId}
                      data-pos-row={index}
                      data-pos-line={item.inventoryId}
                      className={cn(index === selIndex && "sel", isLoss && "loss")}
                      aria-selected={index === selIndex}
                      onClick={() => setSelIndex(index)}
                      onFocusCapture={() => setSelIndex(index)}
                      onDoubleClick={() => setEditKey(item.inventoryId)}
                    >
                      <td className="num">{index + 1}</td>
                      <td className="name">
                        <button type="button" className="nmbtn" title={text("تعديل الكمية أو السعر", "Edit quantity or unit price")} onClick={(event) => { event.stopPropagation(); setSelIndex(index); setEditKey(item.inventoryId); }}>
                          <PosThumb imageUrl={stock?.imageUrl} productType={item.productType || stock?.productType} />
                          <span className="txt">
                            <span className="nm" dir="auto">{displayName(item)}</span>
                            {sub ? <span className="sub">{sub}</span> : null}
                          </span>
                        </button>
                      </td>
                      <td className={cn("rem num", left <= 0 && "zero")} title={text(uiCopy`المتاح للبيع ${availableFor(item.inventoryId)} · بعد البيع ${Math.max(0, left)}`, `${availableFor(item.inventoryId)} available · ${Math.max(0, left)} after sale`)}>{Math.max(0, left)}</td>
                      <td className="qty num">{quantity}</td>
                      <td className="price num before:!content-none" aria-label={text(uiCopy`سعر الوحدة ${formatIQD(item.priceDinar)} د.ع`, `Unit price ${formatIQD(item.priceDinar)} IQD`)}>
                        <span className="block text-sm font-normal text-[var(--milon-muted)] min-[601px]:sr-only" dir={isRtl ? "rtl" : "ltr"}>{text("سعر الوحدة", "Unit price")}</span>
                        <bdi dir="ltr">{formatIQD(item.priceDinar)} <span className="text-sm font-normal">{text("د.ع", "IQD")}</span></bdi>
                      </td>
                      <td className="total num" aria-label={text(uiCopy`مجموع السطر ${formatIQD(item.priceDinar * quantity)} د.ع`, `Line total ${formatIQD(item.priceDinar * quantity)} IQD`)}>
                        <span className="block text-sm font-normal text-[var(--milon-muted)] min-[601px]:sr-only" dir={isRtl ? "rtl" : "ltr"}>{text("مجموع السطر", "Line total")}</span>
                        <bdi dir="ltr">{formatIQD(item.priceDinar * quantity)} <span className="text-sm font-normal">{text("د.ع", "IQD")}</span></bdi>
                      </td>
                      <td className="del">
                        <button type="button" aria-label={text(uiCopy`حذف ${displayName(item)}`, `Remove ${displayName(item)}`)} onClick={(event) => { event.stopPropagation(); removeLine(index); }}>
                          <PosIcon name="close" size={22} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="lab">{text("المجموع", "Subtotal")} · {selectedItems.length ? lineCount(selectedItems.length) : text("لا أصناف", "No items")}</td>
                  <td><span className="cell-box num">{formatIQD(totals.units)}</span></td>
                  <td className="ph" />
                  <td><span className="cell-box num">{formatIQD(totals.subtotal)}</span></td>
                  <td className="ph" />
                </tr>
              </tfoot>
            </table>
          </div>

        </section>

        </div>
        {/* Keypad + totals */}
        <aside className="pos-ctrl milon-v8-panel" aria-label={text("لوحة الأرقام والمبالغ", "Payment & numeric entry")}>
          <h2 className="pos-section-title milon-v8-section-title">{text("٣ · الدفع والإدخال الرقمي", "3 · Payment & numeric entry")} <small>IQD</small></h2>
          <div className="wordsrow">
            <div className="words" aria-label={text("المبلغ بالحروف", "Amount in words")}>{words(totals.net)}</div>
            <div className="change">
              <span className="lbl">{change.kind === "short" ? text("ناقص", "Shortfall") : changeLabel}</span>
              <output className={cn("num", change.kind === "short" && "short", change.kind === "change" && change.amount > 0 && "give")} data-testid="pos-change">
                {saleType === "partial" ? formatIQD(financedBalance) : change.kind === "none" ? "—" : formatIQD(change.amount)}
              </output>
            </div>
          </div>
          <div className="entrywrap">
            <div className="entry">
              <span className="lab">
                <span className="cap">{text("الإدخال", "Numeric entry")}</span>
                <span className="target" title={selectedLine ? text(uiCopy`السطر ${selIndex + 1} · ${displayName(selectedLine)}`, `Line ${selIndex + 1} · ${displayName(selectedLine)}`) : undefined}>
                  {selectedLine ? <>{text("للسطر ", "For line ")}<b>{selIndex + 1} · {displayName(selectedLine)}</b></> : text("اختر سطراً من الجدول", "Select an invoice line")}
                </span>
              </span>
              <span className={cn("v", !entry && "ph")} aria-live="polite" data-testid="pos-entry">{entry ? formatIQD(Number(entry)) : "0"}</span>
            </div>
            <button type="button" className="btn key sm" aria-label={text("مسح رقم", "Delete last digit")} onClick={() => pressKey("back")}><PosIcon name="backspace" /></button>
          </div>
          <div className="keypad" role="group" aria-label={text("لوحة الأرقام", "Numeric keypad")}>
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
              <button key={digit} type="button" className="btn key" onClick={() => pressKey(digit)}>{digit}</button>
            ))}
            <button type="button" className="btn key t-red" aria-label={text("مسح الإدخال", "Clear numeric entry")} onClick={() => pressKey("clear")}>C</button>
            <button type="button" className="btn key" onClick={() => pressKey("0")}>0</button>
            <button type="button" className="btn key sm" onClick={() => pressKey("000")}>000</button>
            <button type="button" className="btn key t-red" aria-label={text("إنقاص الكمية", "Decrease quantity")} disabled={!selectedLine} onClick={() => pressKey("minus")}>−</button>
            <button type="button" className="btn key sm t-navy" aria-label={text("تطبيق الكمية", "Apply quantity")} disabled={!selectedLine} onClick={() => pressKey("qty")}>×</button>
            <button type="button" className="btn key t-green" aria-label={text("زيادة الكمية", "Increase quantity")} disabled={!selectedLine} onClick={() => pressKey("plus")}>+</button>
          </div>
          <div className="actions">
            <button type="button" className="btn t-red" disabled={!selectedLine} onClick={() => pressKey("price")}>{text("تغيير السعر", "Change price")}</button>
            <button type="button" className="btn t-navy" disabled={!selectedLine} onClick={() => pressKey("qty")}>{text("تغيير الكمية", "Change quantity")}</button>
            <button type="button" className="btn t-navy" disabled={!selectedItems.length} onClick={() => pressKey("discount")}>{text("خصم", "Discount")}</button>
          </div>
          <div className="panel totals">
            <label className="lbl" htmlFor="pos-sub">{text("إجمالي البيع", "Subtotal")}</label>
            <input id="pos-sub" className="num" value={formatIQD(totals.subtotal)} disabled />
            <span className="hint">{unitCount(totals.units || 0)}</span>
            <label className="lbl" htmlFor="pos-disc">{text("الخصم", "Discount")}</label>
            <input
              id="pos-disc"
              ref={fieldRefs.disc}
              className="num"
              inputMode="numeric"
              placeholder="0"
              value={discountValue}
              aria-invalid={invalidField === "disc" || undefined}
              aria-describedby={invalidField === "disc" ? "pos-error-disc" : undefined}
              onChange={(event) => { setDiscountValue(digitsOnly(event.target.value, discountType === "percentage" ? 3 : 10, discountValue)); clearInvalid("disc"); }}
            />
            <span className="seg" role="group" aria-label={text("نوع الخصم", "Discount type")}>
              <button type="button" aria-pressed={discountType === "fixed"} onClick={() => setDiscountType("fixed")}>{text("د.ع", "IQD")}</button>
              <button type="button" aria-pressed={discountType === "percentage"} onClick={() => { setDiscountType("percentage"); if (Number(discountValue) > 100) setDiscountValue("100"); }}>%</button>
            </span>
            {renderFieldError("disc")}
            <label className="lbl" htmlFor="pos-recv">{text("المستلم", "Received")}</label>
            <input
              id="pos-recv"
              ref={fieldRefs.recv}
              className="num"
              inputMode="numeric"
              placeholder={isCashCounter ? "0" : "—"}
              disabled={!isCashCounter}
              value={isCashCounter ? received : ""}
              aria-invalid={invalidField === "recv" || undefined}
              aria-describedby={invalidField === "recv" ? "pos-error-recv" : undefined}
              onChange={(event) => { setReceived(digitsOnly(event.target.value, KEYPAD_MAX_DIGITS, received)); clearInvalid("recv"); }}
            />
            <button type="button" className="btn exact" disabled={!isCashCounter || !selectedItems.length} title={text("المستلم = الصافي", "Received equals net total")} onClick={() => { setReceived(String(totals.net)); clearInvalid("recv"); }}>{text("= الصافي", "Exact amount")}</button>
            {renderFieldError("recv")}
          </div>
          {quickLinks.length ? (
            <nav className="links" aria-label={text("انتقال سريع", "Quick navigation")}>
              {quickLinks.map((link) => (
                <button key={link.to} type="button" className="btn" onClick={() => requestLeave(link.to)}>
                  <PosIcon name={link.icon} size={24} />{link.label}
                </button>
              ))}
            </nav>
          ) : null}
        </aside>
      </div>

      <nav className="bottombar" aria-label={text("أوامر الفاتورة", "Invoice actions")}>
        <button type="button" className="btn bb bb-new" disabled={isSubmitting} onClick={requestNew}><PosIcon name="add" />{text("جديد ", "New ")}<span className="kbd">F2</span></button>
        <button type="button" className="btn bb bb-find" disabled={isSubmitting} onClick={() => setPickerOpen(true)}><PosIcon name="search" />{text("بحث مادة ", "Find item ")}<span className="kbd">F4</span></button>
        <button type="button" className="btn bb bb-del" disabled={isSubmitting || !selectedLine} onClick={() => removeLine(selIndex)}><PosIcon name="close" />{text("حذف السطر", "Remove line")} <span className="kbd">Del</span></button>
        <button type="button" className="btn bb bb-clear" disabled={isSubmitting || !selectedItems.length} onClick={() => setPrompt({ kind: "clear" })}><PosIcon name="trash" /><span className="lbl-long">{text("تفريغ السلة", "Clear cart")}</span><span className="lbl-short" aria-hidden="true">{text("تفريغ", "Clear")}</span></button>
        <button type="button" className="btn bb bb-last" disabled={isSubmitting || !lastSale?.entry.id} onClick={() => lastSale && setInvoiceEntry(lastSale.entry)}><PosIcon name="print" />{text("آخر فاتورة", "Last invoice")}</button>
        <button type="button" className="btn bb bb-exit" disabled={isSubmitting} onClick={() => requestLeave(null)}><PosIcon name="exit" />{text("خروج ", "Exit ")}<span className="kbd">Esc</span></button>
      </nav>

      <footer className="statusbar">
        <span className={cn("msg", status.tone)} role="status" aria-live="polite" data-testid="pos-status">{status.text}</span>
        <span>
          {lineCount(selectedItems.length || 0)} · {unitCount(totals.units || 0)}
          {lossCount ? text(` · ${lossCount === 1 ? "سطر بخسارة" : lossCount === 2 ? "سطران بخسارة" : `${lossCount} أسطر بخسارة`}`, ` · ${lossCount} below-cost ${lossCount === 1 ? "line" : "lines"}`) : ""}
        </span>
        {lastSale?.invoiceNumber ? <span>{text("آخر فاتورة", "Last invoice")} <b className="num">{lastSale.invoiceNumber}</b></span> : null}
      </footer>

      {/* ── Dialogs ── */}
      <PosProductPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        rows={inStockItems}
        serverSearch={paged ? {...filters,page:cursors.length,hasPrevious:cursors.length>0,hasNext:!!nextCursor,
          onChange:(query,productType)=>{setFilters({query,productType});setCursors([]);},
          onNext:()=>{if(nextCursor)setCursors(v=>[...v,nextCursor]);},onPrevious:()=>setCursors(v=>v.slice(0,-1))}:undefined}
        selectedQuantities={selectedQuantitiesByInventoryId}
        isLoading={stockQuery.isLoading}
        isRefreshing={stockQuery.isFetching && !stockQuery.isLoading}
        isError={stockQuery.isError}
        errorMessage={stockQuery.isError ? queryFailure(stockQuery.error, text("تعذر تحميل المخزون.", "Could not load stock.")) : undefined}
        onRetry={() => void stockQuery.refetch()}
        onAdd={addToCart}
        returnFocusRef={searchRef}
        renderStock={(row, selectedQuantity) => (
          <SaleStockBalance
            compact
            productType={row.productType}
            quantity={row.quantity}
            reservedQuantity={row.reservedQuantity}
            selectedQuantity={selectedQuantity}
          />
        )}
      />

      <PosLineEditor
        line={editDraft}
        returnFocusRef={searchRef}
        onClose={() => setEditKey(null)}
        onRemove={() => {
          const index = selectedItems.findIndex((item) => item.inventoryId === editKey);
          setEditKey(null);
          removeLine(index);
        }}
        onSave={({ quantity, priceDinar }) => {
          if (!editDraft) return;
          updateLine(editDraft.key, { quantity, priceDinar });
          setEditKey(null);
          if (priceDinar < editDraft.unitCost) say(text(uiCopy`سعر «${editDraft.name}» أقل من التكلفة؛ سيُطلب تأكيد عند إتمام البيع`, `“${editDraft.name}” is below cost; confirmation is required before saving`), "warn");
          else say(text(uiCopy`عُدّل «${editDraft.name}»: الكمية ${quantity} × ${formatIQD(priceDinar)} د.ع`, `Updated “${editDraft.name}”: quantity ${quantity} × ${formatIQD(priceDinar)} IQD`), "ok");
        }}
        renderStock={(quantity) => editStock ? (
          <SaleStockBalance
            compact
            productType={editStock.productType}
            quantity={editStock.quantity}
            reservedQuantity={editStock.reservedQuantity}
            selectedQuantity={quantity}
          />
        ) : null}
      />

      <PosDialog
        open={prompt?.kind === "review"}
        onOpenChange={(open) => { if (!open && !isSubmitting) setPrompt(null); }}
        title={text("مراجعة قبل الحفظ", "Review before saving")}
        initialFocusRef={safeButtonRef}
        returnFocusRef={searchRef}
        testId="pos-review-dialog"
        footer={(
          <>
            <button ref={safeButtonRef} type="button" className="btn" disabled={isSubmitting} onClick={() => setPrompt(null)}>{text("رجوع للتعديل", "Return to edit")}</button>
            <button type="button" className="btn pearl-primary" disabled={isSubmitting || refreshingCheckout || !tillGate.canSell || Boolean(stockConflictItem)} onClick={() => {
              if (prompt?.kind !== "review") return;
              void submitSale(prompt.lossConfirmed, true);
            }}><PosIcon name="done" />{isSubmitting ? text("جارٍ التسجيل…", "Recording…") : text("تأكيد وحفظ البيع", "Confirm and save sale")}</button>
          </>
        )}
      >
        {status.tone === "err" ? <p role="alert" className="t-red">{status.text}</p> : null}
        <p className="hint">{text("راجع مبالغ البيع والزبون والحساب المرتبط. لا يُسجّل البيع حتى يقبل الخادم؛ الرفض يبقي السلة.", "Review the sale amounts, customer and linked account. No sale is recorded until server acceptance; rejection preserves your cart.")}</p>
        {workflow && trustedCustomerProfile && usesDebtAccount ? <div className="pos-balance-preview" aria-live="polite" data-testid="pos-customer-balance-preview">
          <p>{text("الرصيد السابق المستحق لنا", "Previous receivable")} <bdi>{customerBalance?.data?.remaining == null || customerBalance?.isError ? text("غير متاح", "Unavailable") : `${formatIQD(customerBalance.data.remaining)} IQD`}</bdi></p>
          <p>{text("المضاف لهذه الفاتورة", "Added by this invoice")} <bdi>{formatIQD(saleType === "partial" ? financedBalance : totals.net)} IQD</bdi></p>
          <p>{text("الرصيد المتوقع", "Projected receivable")} <bdi>{customerBalance?.data?.remaining == null || customerBalance?.isError ? text("غير متاح", "Unavailable") : `${formatIQD(customerBalance.data.remaining + (saleType === "partial" ? financedBalance : totals.net))} IQD`}</bdi></p>
        </div> : null}
        <dl className="kv">
          <dt>{text("الزبون", "Customer")}</dt><dd dir="auto">{customerName || (workflow && guestMode ? text("ضيف بدون ملف", "Walk-in guest") : "")}</dd>
          {trustedCustomerProfile ? <><dt>{text("ملف الزبون", "Customer profile")}</dt><dd data-testid="pos-review-customer-profile"><PosCustomerProfileLabel profile={trustedCustomerProfile} /></dd></> : null}
          <dt>{text("نوع البيع", "Sale type")}</dt><dd>{saleTypeLabel(saleType)}</dd>
          <dt>{text("طريقة الدفع", "Payment method")}</dt><dd>{paymentMethod === "cash" ? text("نقد", "Cash") : text("إلكتروني", "Electronic")}</dd>
          <dt>{text("الأصناف", "Items")}</dt><dd>{lineCount(selectedItems.length)} · {unitCount(totals.units)}</dd>
          <dt>{text("إجمالي الأصناف", "Subtotal")}</dt><dd className="num">{formatIQD(totals.subtotal)} {text("د.ع", "IQD")}</dd>
          <dt>{text("الخصم المنفصل", "Separate discount")}</dt><dd className="num">{formatIQD(totals.discount)} {text("د.ع", "IQD")}</dd>
          <dt>{text("الصافي", "Net total")}</dt><dd className="num">{formatIQD(totals.net)} {text("د.ع", "IQD")}</dd>
          {saleType === "partial" ? <><dt>{text("المدفوع الآن", "Paid now")}</dt><dd className="num" data-testid="pos-review-paid-now">{formatIQD(paidNowNumber)} {text("د.ع", "IQD")}</dd><dt>{text("المتبقي المضاف للحساب", "Financed balance")}</dt><dd className="num" data-testid="pos-review-financed-balance">{formatIQD(financedBalance)} {text("د.ع", "IQD")}</dd></> : null}
          {isCashCounter ? <><dt>{text("المستلم", "Received")}</dt><dd className="num">{receivedNumber === null ? "—" : formatIQD(receivedNumber)} {text("د.ع", "IQD")}</dd><dt>{change.kind === "short" ? text("ناقص", "Shortfall") : text("الباقي", "Change")}</dt><dd className="num">{change.kind === "none" ? "—" : formatIQD(change.amount)} {text("د.ع", "IQD")}</dd></> : null}
          {needsReference ? <><dt>{text("مرجع الدفع", "Payment reference")}</dt><dd className="num">{paymentReference}</dd></> : null}
          {usesDebtAccount ? <><dt>{text("حساب الأجل", "Credit account")}</dt><dd data-testid="pos-review-debt-account">
            {directoryEnabled ? trustedCustomerProfile ? <>
              <PosCustomerProfileLabel profile={trustedCustomerProfile} />
              <span className="block hint">{text("دين لنا · IQD · يحدد الخادم الحساب المملوك لهذا الملف فقط. لا يظهر رصيد من بحث الاسم أو الهاتف.", "Owed to us · IQD · The server resolves only this profile’s owned account. No balance is shown from a name or phone search.")}</span>
            </> : text("لا يوجد ملف زبون محفوظ مختار", "No saved customer profile selected") : existingDebtId ? <>
              {canView("debts") && existingDebtSelectionValid && existingDebtSummary?.id === existingDebtId ? <>
                <span className="block" dir="auto">{existingDebtSummary.customerName}</span>
                {existingDebtSummary.customerPhone ? <bdi className="block" dir="ltr">{existingDebtSummary.customerPhone}</bdi> : null}
                <span className="block text-base font-normal">{text("الرصيد عند الاختيار:", "Balance at selection:")} <bdi dir="ltr">{formatDebtAccountRemaining(existingDebtSummary)} {existingDebtSummary.currency}</bdi></span>
              </> : <span className="block t-red">{text("الحساب المختار غير متحقق حالياً", "Selected account is not currently verified")}</span>}
              <span className="block text-sm font-normal">{text("معرّف الحساب:", "Account ID:")} <bdi dir="ltr">{existingDebtId}</bdi></span>
            </> : text("يُحدد حسب الهاتف؛ وإلا حساب جديد", "Resolved by phone; otherwise a new account")}
          </dd></> : null}
          {saleType === "installment" ? <><dt>{text("عدد الأشهر", "Months")}</dt><dd className="num">{monthsNumber}</dd><dt>{text("الدفعة الأولى", "Down payment")}</dt><dd className="num">{formatIQD(downPaymentNumber)} {text("د.ع", "IQD")}</dd><dt>{text("القسط الشهري", "Monthly installment")}</dt><dd className="num">{monthly === null ? "—" : formatIQD(monthly)} {text("د.ع", "IQD")}</dd></> : null}
          {saleType === "delivery" ? <><dt>{text("شركة التوصيل", "Delivery company")}</dt><dd dir="auto">{deliveryCompanies.find((company) => company.id === deliveryCompanyId)?.name || deliveryCompanyId}</dd><dt>{text("رسوم التوصيل", "Delivery fee")}</dt><dd className="num">{formatIQD(Number(deliveryFee) || 0)} {text("د.ع", "IQD")}</dd></> : null}
        </dl>
        {saleType !== "cash" ? <p className="hint pearl-settlement-note">{saleType === "delivery" ? text("المبلغ يبقى عند شركة التوصيل حتى التسوية ولا يدخل القاصة الآن.", "The amount stays with the delivery company until settlement and does not enter the till now.") : saleType === "credit" ? text("المبلغ يُسجّل أجلاً على الحساب؛ ليس نقداً مستلماً الآن.", "The amount is booked as account debt; it is not cash received now.") : saleType === "partial" ? text("يُحصّل المدفوع الآن فقط بالطريقة المختارة، ويُضاف الباقي لحساب الدين. التحصيل اللاحق على الحساب لا يغيّر قيمة الدفعة الأصلية أو المتبقي المضاف لهذه الفاتورة.", "Only Paid now is collected using the selected method; the rest is added to the debt account. Later account collections do not change this invoice’s original upfront payment or financed balance.") : text("تُسجّل الدفعة الأولى وحدها كدفعة حالية؛ الباقي أقساط.", "Only the down payment is received now; the remaining amount is payable in installments.")}</p> : null}
      </PosDialog>

      <PosDialog
        open={prompt?.kind === "loss"}
        onOpenChange={(open) => { if (!open) setPrompt(null); }}
        title={text("تنبيه: بيع بأقل من التكلفة", "Warning: below-cost sale")}
        initialFocusRef={safeButtonRef}
        testId="pos-loss-dialog"
        footer={(
          <>
            <button ref={safeButtonRef} type="button" className="btn" onClick={() => setPrompt(null)}>{text("رجوع للتعديل ", "Return to edit ")}<span className="kbd">Esc</span></button>
            <button type="button" className="btn t-red" disabled={isSubmitting || refreshingCheckout || !tillGate.canSell} onClick={() => { setPrompt(null); void submitSale(true); }}>{text("بيع بخسارة", "Sell at a loss")}</button>
          </>
        )}
      >
        <div className="dlg-msg">
          <PosIcon name="warning" size={40} />
          <div>
            <p>{text(lossWarnings.length === 1 ? "هذا الصنف سيُباع بأقل من سعر تكلفته:" : "هذه الأصناف ستُباع بأقل من سعر تكلفتها:", "The following items will be sold below their unit cost:")}</p>
            <ul className="dlg-list">
              {lossWarnings.map((warning) => (
                <li key={warning.inventoryId}><span>{warning.name}</span><b className="num t-red">−{formatIQD(warning.lossAmount)}</b></li>
              ))}
            </ul>
            <p style={{ marginTop: 10 }}>{text("مجموع الخسارة:", "Total loss:")} <b className="num t-red">{formatIQD(totalLoss)} {text("د.ع", "IQD")}</b>. {text("هل تريد متابعة البيع؟", "Continue with this sale?")}</p>
          </div>
        </div>
      </PosDialog>

      <PosDialog
        open={prompt?.kind === "clear" || prompt?.kind === "new" || prompt?.kind === "leave"}
        onOpenChange={(open) => { if (!open) setPrompt(null); }}
        title={prompt?.kind === "clear" ? text("تفريغ السلة", "Clear cart") : prompt?.kind === "new" ? text("فاتورة جديدة", "New invoice") : text("الخروج من نقطة البيع", "Leave POS")}
        initialFocusRef={safeButtonRef}
        returnFocusRef={searchRef}
        testId="pos-confirm-dialog"
        footer={(
          <>
            <button ref={safeButtonRef} type="button" className="btn" onClick={() => setPrompt(null)}>{text("لا", "No")} <span className="kbd">Esc</span></button>
            <button
              type="button"
              className="btn t-red"
              onClick={() => {
                const current = prompt;
                setPrompt(null);
                if (current?.kind === "clear") { setSelectedItems([]); setSelIndex(-1); say(text("أُفرغت السلة", "Cart cleared")); }
                else if (current?.kind === "new") resetInvoice();
                else if (current?.kind === "leave") { resetInvoice(); setSellerName(sessionDisplayName()); setApprovedLeave({ to: current.to }); }
              }}
            >
              {prompt?.kind === "clear" ? text("نعم، تفريغ", "Yes, clear cart") : prompt?.kind === "new" ? text("نعم، فاتورة جديدة", "Yes, new invoice") : text("نعم، خروج", "Yes, leave")}
            </button>
          </>
        )}
      >
        <div className="dlg-msg">
          <PosIcon name={prompt?.kind === "clear" ? "trash" : "warning"} size={40} />
          <p>
            {prompt?.kind === "clear" ? text(uiCopy`حذف كل الأصناف (${lineCount(selectedItems.length)}) من هذه الفاتورة؟`, `Remove all items (${lineCount(selectedItems.length)}) from this invoice?`)
              : prompt?.kind === "new" ? text(uiCopy`بدء فاتورة جديدة سيُفرغ الفاتورة الحالية (${lineCount(selectedItems.length)}). هل تريد المتابعة؟`, `Starting a new invoice clears the current invoice (${lineCount(selectedItems.length)}). Continue?`)
                : text(uiCopy`الفاتورة الحالية (${lineCount(selectedItems.length)}) غير مسجّلة بعد وستُلغى عند الخروج. هل تريد الخروج؟`, `The current invoice (${lineCount(selectedItems.length)}) is not saved and will be discarded on exit. Leave?`)}
          </p>
        </div>
      </PosDialog>

      <PosDialog
        open={prompt?.kind === "success"}
        onOpenChange={(open) => { if (!open) setPrompt(null); }}
        title={text("تم تسجيل البيع", "Sale recorded")}
        initialFocusRef={newSaleButtonRef}
        returnFocusRef={searchRef}
        testId="pos-success-dialog"
        footer={prompt?.kind === "success" ? (
          <>
            <button ref={newSaleButtonRef} type="button" className="btn t-green" onClick={() => setPrompt(null)}><PosIcon name="add" size={24} />{text("بيع جديد ", "New sale ")}<span className="kbd">Enter</span></button>
            <button type="button" className="btn" disabled={!prompt.summary.entry.id} onClick={() => { const sale = prompt.summary.entry; setPrompt(null); setInvoiceEntry(sale); }}>
              <PosIcon name="print" size={24} />{text("طباعة الفاتورة", "Print invoice")}
            </button>
          </>
        ) : null}
      >
        {prompt?.kind === "success" ? (
          <div className="dlg-msg">
            <PosIcon name="done" size={40} />
            <div>
              <p><b>{prompt.summary.invoiceNumber ? <>{text("تم تسجيل الفاتورة", "Invoice recorded")} <span className="num">{prompt.summary.invoiceNumber}</span> {text("بنجاح.", "successfully.")}</> : text("تم تسجيل البيع بنجاح.", "Sale recorded successfully.")}</b></p>
              <dl className="kv">
                <dt>{text("الزبون", "Customer")}</dt><dd dir="auto">{prompt.summary.customerName}</dd>
                <dt>{text("نوع البيع", "Sale type")}</dt><dd>{prompt.summary.saleTypeKey === "cash" && prompt.summary.paymentMethodKey === "electronic" ? text("نقدي · دفع إلكتروني", "Cash sale · Electronic payment") : saleTypeLabel(prompt.summary.saleTypeKey)}</dd>
                <dt>{text("الأصناف", "Items")}</dt><dd>{lineCount(prompt.summary.lines)} · {unitCount(prompt.summary.units)}</dd>
                <dt>{text("الصافي", "Net total")}</dt><dd className="num">{formatIQD(prompt.summary.net)} {text("د.ع", "IQD")}</dd>
                {prompt.summary.saleTypeKey === "partial" ? <>
                  <dt>{text("المدفوع عند البيع", "Original upfront payment")}</dt><dd className="num" data-testid="pos-success-paid-now">{formatIQD(prompt.summary.entry.paidNowDinar ?? 0)} {text("د.ع", "IQD")}</dd>
                  <dt>{text("المتبقي المضاف للحساب", "Financed balance")}</dt><dd className="num" data-testid="pos-success-financed-balance">{formatIQD(prompt.summary.entry.remainingDinar ?? 0)} {text("د.ع", "IQD")}</dd>
                  <dt>{text("طريقة الدفع", "Payment method")}</dt><dd>{prompt.summary.paymentMethodKey === "cash" ? text("نقد", "Cash") : text("إلكتروني", "Electronic")}</dd>
                </> : null}
                {prompt.summary.change !== null ? <><dt>{text("الباقي للزبون", "Customer change")}</dt><dd className="num t-green">{formatIQD(prompt.summary.change)} {text("د.ع", "IQD")}</dd></> : null}
                {prompt.summary.loyaltyPoints > 0 ? <><dt>{text("نقاط الولاء", "Loyalty points")}</dt><dd className="num">+{prompt.summary.loyaltyPoints}</dd></> : null}
              </dl>
              {prompt.summary.saleTypeKey === "partial" ? <p className="hint">{text("المتبقي المضاف للحساب هو مبلغ التمويل الأصلي لهذه الفاتورة، لا رصيد الحساب الحالي. تابع التحصيل من حساب الدين.", "Financed balance is this invoice’s original amount added to the account, not its current unpaid balance. Track later collections on the debt account.")}</p> : null}
            </div>
          </div>
        ) : null}
      </PosDialog>

      {invoiceEntry ? (
        <Suspense fallback={null}>
          <InvoiceModal entry={invoiceEntry} isOpen onClose={() => { setInvoiceEntry(null); window.setTimeout(() => searchRef.current?.focus(), 0); }} />
        </Suspense>
      ) : null}
    </div>
      </div>
    </>
  );
}
