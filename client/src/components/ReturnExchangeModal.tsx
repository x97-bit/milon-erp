import { RefundDistribution, allocationPayload, allocationInvalid, type RefundDraft } from "@/components/v2/RefundDistribution";
import { useState, useEffect, useRef } from "react";
import {
  RotateCcw,
  RefreshCw,
  Calendar,
  FileText,
  DollarSign,
  Clock,
  CheckCircle,
  AlertTriangle,
  Package,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { businessDate } from "@shared/businessDate";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { FinancialFormLayout } from "@/components/financial-forms/FinancialFormLayout";
import { availableReturnQuantity, clampReturnQuantity } from "@/lib/saleReturnQuantity";
import { useV5BankEnabled } from "@/hooks/useV5BankEnabled";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import type { BankDocumentSelection } from "@shared/v4bankSelection";
import { usePermissions } from "@/hooks/usePermissions";

interface ReturnExchangeModalProps {
  isOpen: boolean;
  onClose: () => void;
  sale: SalesEntry | null;
  item: SaleItem | null;
  itemIndex: number;
  onSuccess?: () => void;
  onBackToItems?: () => void;
}

export function ReturnExchangeModal({
  isOpen,
  onClose,
  sale,
  item,
  itemIndex,
  onSuccess,
  onBackToItems,
}: ReturnExchangeModalProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const submittingRef = useRef(false);
  // The shared operationLink durably reserves this key before sending and
  // blocks a new intent until an uncertain result has been reconciled.
  const operationRef = useRef<{ intent: string; requestId: string } | null>(null);
  const [mode, setMode] = useState<"return" | "exchange">("return");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(businessDate());
  const [refundDinar, setRefundDinar] = useState(0);
  const [refundUSD, setRefundUSD] = useState(0);
  const [selectedInventoryId, setSelectedInventoryId] = useState<string>("");
  const [inventorySearch, setInventorySearch] = useState("");
  const [inventoryPage, setInventoryPage] = useState(1);
  const [priceDiffDinar, setPriceDiffDinar] = useState(0);
  const [priceDiffUSD, setPriceDiffUSD] = useState(0);
  const [returnQuantity, setReturnQuantity] = useState(1);
  const bankEnabled = useV5BankEnabled();
  const {permissions}=usePermissions();
  const [parts,setParts]=useState<RefundDraft>([]);
  const [refundBank,setRefundBank] = useState<BankDocumentSelection>();
  const maxQuantity = availableReturnQuantity(item);
  const isEligible = sale?.status !== "voided" && maxQuantity > 0;
  const isReturnQuantityValid = Number.isSafeInteger(returnQuantity) && returnQuantity >= 1 && returnQuantity <= maxQuantity;

  // A refreshed line can consume more units while this dialog remains open.
  useEffect(() => {
    setReturnQuantity(quantity => clampReturnQuantity(quantity, maxQuantity));
  }, [maxQuantity]);

  // Reset form when item changes
  useEffect(() => {
    if (item) {
      setRefundDinar(0); // RET-01: 0 = automatic; the server refunds the net (post-discount) charge
      setRefundUSD(0); // RET-02: USD refunds are not supported; the server rejects non-zero USD
      setReturnQuantity(clampReturnQuantity(1, availableReturnQuantity(item)));
      setReason("");
      setNotes("");
      setDate(businessDate());
      setSelectedInventoryId("");
      setInventorySearch("");
      setInventoryPage(1);
      setPriceDiffDinar(0);
      setPriceDiffUSD(0);
      setMode("return");
      setRefundBank(undefined); setParts([]);
    }
  }, [item]);

  const utils = trpc.useUtils();

  const refundQuote = trpc.returns.refundQuote.useQuery(
    { saleId: sale?.id || "", saleItemId: item?.id || "", quantity: mode === "return" ? returnQuantity : 1 },
    { enabled: isOpen && !!sale?.id && !!item?.id && isEligible && (mode !== "return" || isReturnQuantityValid), staleTime: 0, retry: false }
  );
  const refundMaximum = refundQuote.data?.maximumRefund;
  const quote=refundQuote.data;
  const splitEnabled=bankEnabled && mode==='return' && permissions.accountingManage && quote?.bankRefundEligible && quote.canSplitReceipts;
  const released=splitEnabled && quote.debtLimit!==undefined && quote.uncollected!==undefined
    ? Math.max(0,Math.min(refundDinar || quote.maximumRefund,quote.debtLimit)-quote.uncollected) : undefined;
  useEffect(()=>{setParts([]);setRefundBank(undefined);},[returnQuantity,refundDinar,mode,isOpen,bankEnabled,quote?.bankRefundEligible,quote?.debtLimit,quote?.uncollected]);
  const refundInvalid = (mode==='return' && parts.length>0 && (!splitEnabled || allocationInvalid(parts,released))) || refundMaximum === undefined || refundQuote.isError || refundQuote.isFetching ||
    (mode === "return" ? !Number.isSafeInteger(refundDinar) || refundDinar < 0 || refundDinar > refundMaximum : !Number.isSafeInteger(priceDiffDinar) || priceDiffDinar < -refundMaximum);

  const replacementQuery = trpc.inventory.listReplacements.useQuery(
    { page: inventoryPage, limit: 25, search: inventorySearch.trim() || undefined },
    { enabled: isOpen && mode === "exchange" }
  );
  const availableItems = replacementQuery.data?.items || [];
  const inventoryPagination = replacementQuery.data?.pagination;

  const createReturn = trpc.returns.create.useMutation({
    onSuccess: () => {
      submittingRef.current = false;
      operationRef.current = null;
      toast.success(
        text("تم تسجيل المرتجع بنجاح", "Return recorded successfully")
      );
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.returns.list.invalidate();
      void utils.v2bank?.invalidate?.();
      utils.inventory.list.invalidate();
      void utils.inventory.listReplacements.invalidate();
      onSuccess?.();
      onClose();
    },
    onError: error => {
      submittingRef.current = false;
      toast.error(
        text("فشل في تسجيل المرتجع: ", "Failed to record return: ") +
          error.message
      );
    },
  });

  const createExchange = trpc.exchanges.create.useMutation({
    onSuccess: () => {
      submittingRef.current = false;
      operationRef.current = null;
      toast.success(
        text("تم تسجيل التبديل بنجاح", "Exchange recorded successfully")
      );
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.exchanges.list.invalidate();
      utils.inventory.list.invalidate();
      void utils.inventory.listReplacements.invalidate();
      onSuccess?.();
      onClose();
    },
    onError: error => {
      submittingRef.current = false;
      void utils.inventory.listReplacements.invalidate();
      toast.error(
        text("فشل في تسجيل التبديل: ", "Failed to record exchange: ") +
          error.message
      );
    },
  });

  const handleSubmit = () => {
    if (!sale || !item || !isEligible || submittingRef.current || createReturn.isPending || createExchange.isPending) return;
    if (refundInvalid) return;
    if (mode === "return" && !isReturnQuantityValid) return;

    const intent = JSON.stringify({ mode, saleId: sale.id, itemId: item.id, date, reason, notes, refundDinar, refundUSD, returnQuantity, selectedInventoryId, priceDiffDinar, priceDiffUSD, refundBank, refundAllocations:allocationPayload(parts) });

    // CRITICAL: Use the actual database ID from the item
    const saleItemId = item.id;

    if (!saleItemId) {
      toast.error(
        text(
          "خطأ: لا يمكن العثور على معرف المنتج. حاول مرة أخرى.",
          "The item identifier could not be found. Try again."
        )
      );
      return;
    }

    if (mode === "return") {
      if (!reason.trim()) {
        toast.error(text("يرجى إدخال سبب الإرجاع", "Enter a return reason"));
        return;
      }

      submittingRef.current = true;
      if (!operationRef.current || operationRef.current.intent !== intent) operationRef.current = { intent, requestId: crypto.randomUUID() };
      createReturn.mutate({
        requestId: operationRef.current.requestId,
        saleId: sale.id,
        saleItemId: saleItemId,
        returnDate: date,
        reason,
        refundAmountDinar: refundDinar,
        refundAmountUSD: refundUSD,
        quantity: returnQuantity,
        notes,
        status: "completed",
        ...(splitEnabled && parts.length ? {refundAllocations:allocationPayload(parts)} : {}),
        ...(bankEnabled && refundBank ? {bank:refundBank} : {}),
      });
    } else {
      if (!reason.trim()) {
        toast.error(text("يرجى إدخال سبب التبديل", "Enter an exchange reason"));
        return;
      }
      if (replacementQuery.isError || replacementQuery.isFetching || !availableItems.some(inv => inv.id === selectedInventoryId)) {
        toast.error(
          text(
            "اختر الصنف البديل من مخزون المتجر أولاً",
            "Choose the replacement item from store inventory first"
          )
        );
        return;
      }

      submittingRef.current = true;
      if (!operationRef.current || operationRef.current.intent !== intent) operationRef.current = { intent, requestId: crypto.randomUUID() };
      createExchange.mutate({
        requestId: operationRef.current.requestId,
        saleId: sale.id,
        originalItemId: saleItemId,
        newInventoryId: selectedInventoryId,
        exchangeDate: date,
        reason,
        priceDifferenceDinar: priceDiffDinar,
        priceDifferenceUSD: priceDiffUSD,
        notes,
        status: "completed",
      });
    }
  };

  const isLoading = createReturn.isPending || createExchange.isPending;

  if (!sale || !item) return null;

  const isQuantityBased = (item.quantity ?? 1) > 1;

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open && !isLoading && !submittingRef.current) (onBackToItems || onClose)(); }}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        showCloseButton={!isLoading}
        onEscapeKeyDown={event => { if (isLoading || submittingRef.current) event.preventDefault(); }}
        onPointerDownOutside={event => { if (isLoading || submittingRef.current) event.preventDefault(); }}
        className="xm-financial-dialog milon-v8-panel max-w-lg rounded-2xl"
      >
        <FinancialFormLayout header={
        <DialogHeader>
          <DialogTitle tabIndex={-1} className="flex items-center gap-2 text-lg">
            {mode === "return" ? (
              <>
                <div className="p-1.5 rounded-lg milon-v8-status--danger">
                  <RotateCcw className="h-4 w-4" />
                </div>
                {text("إرجاع منتج", "Return product")}
              </>
            ) : (
              <>
                <div className="p-1.5 rounded-lg milon-v8-status--warning">
                  <RefreshCw className="h-4 w-4" />
                </div>
                {text("تبديل منتج", "Exchange product")}
              </>
            )}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground text-sm">
            {text("فاتورة رقم:", "Invoice number:")}{" "}
            <bdi dir="ltr">{sale.invoiceNumber || "—"}</bdi>
          </DialogDescription>
        </DialogHeader>
        } summary={mode === "return" ? (
          <div>
            <Label htmlFor="sale-refund-iqd" className="text-base font-medium">
              {text("المبلغ المسترد", "Refund amount")} · <bdi dir="ltr">IQD</bdi>
            </Label>
            <Input
              type="number"
              id="sale-refund-iqd"
              dir="ltr"
              value={refundDinar || ""}
              min={0}
              max={refundMaximum}
              step={1}
              placeholder={text("تلقائي: صافي المبلغ المدفوع", "Automatic: net amount paid")}
              aria-describedby="sale-refund-rule"
              onChange={e => setRefundDinar(Number(e.target.value))}
              className="h-12 text-base"
            />
            <p id="sale-refund-rule" className="text-sm text-muted-foreground">
              {text("الحد الأقصى للتسوية بعد الخصم والعمليات السابقة", "Maximum adjustment after discounts and prior events")}: <bdi dir="ltr">{refundMaximum?.toLocaleString("en-US") ?? "—"} IQD</bdi>
            </p>
            <p className="text-sm text-muted-foreground" role="status">
              {refundQuote.isError ? text("تعذر التحقق من المبلغ؛ أعد فتح النافذة", "Unable to verify eligibility; reopen this dialog") : text("الحد الأقصى للمبلغ المدفوع المسترد", "Maximum payout from collected funds")}: <bdi dir="ltr">{refundQuote.data?.maximumPayout.toLocaleString("en-US") ?? "—"} IQD</bdi>
            </p>
          </div>
        ) : (
          <p className="text-base">
            {text("فرق السعر (موجب = العميل يدفع، سالب = نرجع للعميل)", "Price difference (positive = customer pays, negative = refund to customer)")}
            {" "}<bdi dir="ltr">{priceDiffDinar.toLocaleString("en-US")} IQD</bdi>
            <span className="block text-sm text-muted-foreground" role="status">
              {refundQuote.isError ? text("تعذر التحقق من المبلغ؛ أعد فتح النافذة", "Unable to verify eligibility; reopen this dialog") : text("الحد الأقصى لتخفيض الاستبدال", "Maximum exchange reduction")}: <bdi dir="ltr">{refundMaximum?.toLocaleString("en-US") ?? "—"} IQD</bdi>
              {" · "}{text("الحد الأقصى للمبلغ المدفوع المسترد", "Maximum payout from collected funds")}: <bdi dir="ltr">{refundQuote.data?.maximumPayout.toLocaleString("en-US") ?? "—"} IQD</bdi>
            </span>
          </p>
        )} actions={
          <>
            <Button
              variant="outline"
              onClick={() => { if (!isLoading && !submittingRef.current) (onBackToItems || onClose)(); }}
              disabled={isLoading}
            >
              {onBackToItems ? text("رجوع لاختيار بند", "Back to item selection") : text("إلغاء", "Cancel")}
            </Button>
            <Button
              variant={mode === "return" ? "destructive" : "default"}
              className="font-medium"
              onClick={handleSubmit}
              disabled={isLoading || refundInvalid || !reason.trim() || !isEligible || (mode === "return" && !isReturnQuantityValid) || (mode === "exchange" && (replacementQuery.isError || replacementQuery.isFetching || !availableItems.some(inv => inv.id === selectedInventoryId)))}
            >
              {isLoading ? text("جارٍ الحفظ…", "Saving…") : mode === "return" ? (
                <><RotateCcw className="h-4 w-4 me-2" />{text("تأكيد الإرجاع", "Confirm return")}</>
              ) : (
                <><RefreshCw className="h-4 w-4 me-2" />{text("تأكيد التبديل", "Confirm exchange")}</>
              )}
            </Button>
          </>
        }>
          {/* Mode Selection */}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={mode === "return" ? "default" : "outline"}
              className="min-h-12"
              aria-pressed={mode === "return"}
              onClick={() => setMode("return")}
            >
              <RotateCcw className="h-4 w-4 me-2" />
              {text("إرجاع", "Return")}
            </Button>
            <Button
              variant={mode === "exchange" ? "default" : "outline"}
              className="min-h-12"
              aria-pressed={mode === "exchange"}
              onClick={() => setMode("exchange")}
            >
              <RefreshCw className="h-4 w-4 me-2" />
              {text("تبديل", "Exchange")}
            </Button>
          </div>

          {bankEnabled && mode === "return" && refundQuote.data?.bankRefundEligible && <div><p className="text-sm">لردّ من حساب واحد اختر حساب القبض الأصلي. عند التوزيع اترك هذا الحقل فارغاً إلا إذا وجب ردّ دفعة البيع الأولى إلكترونياً؛ الرد النقدي لا يحتاج حساباً. الأصول التاريخية بلا ربط موثق تبقى للمراجعة.</p><BankDocumentControl enabled={permissions.accountingManage} currency="IQD" paymentMethod="electronic" value={refundBank} onChange={setRefundBank} disabled={isLoading} required /><Button type="button" variant="ghost" disabled={isLoading} onClick={()=>setRefundBank(undefined)}>مسح الحساب المنفرد</Button></div>}
          {splitEnabled && <RefundDistribution value={parts} onChange={setParts} disabled={isLoading} expected={released}/>}
          {/* Selected Item Info Card */}
          <div className="p-4 bg-muted/50 border border-border rounded-xl">
            <div className="flex items-start justify-between">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-background border border-border">
                  <Package className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-semibold text-foreground text-sm">
                    {item.name || item.model || "—"}
                  </p>
                  <div className="flex flex-wrap gap-2 mt-1">
                    {item.color && (
                      <span className="text-xs text-muted-foreground">
                        {text("اللون:", "Color:")} <bdi>{item.color}</bdi>
                      </span>
                    )}
                    {item.imei && (
                      <span className="text-xs text-muted-foreground">
                        IMEI: <bdi dir="ltr">{item.imei}</bdi>
                      </span>
                    )}
                    {item.storage && (
                      <span className="text-xs text-muted-foreground">
                        {item.storage}
                      </span>
                    )}
                  </div>
                  {isQuantityBased && (
                    <span className="text-xs text-muted-foreground mt-1 block">
                      {text("الكمية المباعة:", "Sold quantity:")}{" "}
                      <bdi dir="ltr">{item.quantity}</bdi>
                    </span>
                  )}
                </div>
              </div>
              <div className="text-left">
                {item.priceDinar > 0 && (
                  <p
                    className="text-base font-semibold text-foreground"
                    dir="ltr"
                  >
                    {item.priceDinar.toLocaleString("en-US")} IQD
                  </p>
                )}
                {item.priceUSD > 0 && (
                  <p className="text-base text-muted-foreground" dir="ltr">
                    ${item.priceUSD.toLocaleString("en-US")}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Quantity selector for quantity-based items */}
          {isQuantityBased && mode === "return" && (
            <div className="space-y-2">
              <Label
                htmlFor="sale-return-quantity"
                className="text-base font-medium"
              >
                {text("الكمية المراد إرجاعها", "Quantity to return")}
              </Label>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  id="sale-return-quantity"
                  dir="ltr"
                  min={1}
                  max={maxQuantity}
                  step={1}
                  disabled={!isEligible || isLoading}
                  value={returnQuantity}
                  onChange={e => {
                    const val = clampReturnQuantity(Number(e.target.value), maxQuantity);
                    setReturnQuantity(val);
                    // Sale-item pricing is stored per unit, so the safe default follows the selected quantity.
                    setRefundDinar(0);
                    setRefundUSD(0);
                  }}
                  className="h-12 w-24 text-base"
                />
                <span className="text-sm text-muted-foreground">
                  {text("من أصل", "out of")} <bdi dir="ltr">{maxQuantity}</bdi>
                </span>
              </div>
            </div>
          )}

          {/* Date */}
          <div className="space-y-2">
            <Label
              htmlFor="sale-return-date"
              className="flex items-center gap-2 text-base font-medium"
            >
              <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
              {mode === "return"
                ? text("تاريخ الإرجاع", "Return date")
                : text("تاريخ التبديل", "Exchange date")}
            </Label>
            <Input
              id="sale-return-date"
              dir="ltr"
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="h-12 text-base"
            />
          </div>

          {/* Reason - Required */}
          <div className="space-y-2">
            <Label
              htmlFor="sale-return-reason"
              className="flex items-center gap-2 text-base font-medium"
            >
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              {text("السبب", "Reason")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="sale-return-reason"
              dir="auto"
              placeholder={
                mode === "return"
                  ? text(
                      "سبب إرجاع المنتج…",
                      "Reason for returning the product…"
                    )
                  : text("سبب التبديل…", "Reason for exchange…")
              }
              value={reason}
              onChange={e => setReason(e.target.value)}
              rows={2}
              className="resize-none"
            />
          </div>

          {mode === "return" ? (
            <>
              {/* Return info */}
              <div className="milon-v8-status--success p-3 border border-[var(--milon-line)] rounded-xl">
                <div className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div className="text-base">
                    <p className="font-medium">
                      {text(
                        "عند تأكيد الإرجاع:",
                        "When the return is confirmed:"
                      )}
                    </p>
                    <ul className="mt-1 space-y-1 text-base list-disc list-inside">
                      <li>
                        {text(
                          "سيتم إرجاع المنتج للمخزون تلقائياً",
                          "The product will be returned to inventory automatically"
                        )}
                      </li>
                      <li>
                        {text(
                          "سيتم تحديث إجمالي الفاتورة",
                          "The invoice total will be updated"
                        )}
                      </li>
                      <li>
                        {text(
                          "سيظهر المنتج كـ «مرتجع» في الفاتورة",
                          "The product will appear as ‘returned’ on the invoice"
                        )}
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Invoice number change notice */}
              <div className="milon-v8-status--warning p-3 border border-[var(--milon-line)] rounded-xl">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <p className="text-base">
                    {text(
                      "عند التبديل، سيتغير رقم الفاتورة من",
                      "On exchange, the invoice prefix changes from"
                    )}{" "}
                    <strong>SN</strong> {text("إلى", "to")} <strong>SE</strong>
                  </p>
                </div>
              </div>

              {/* Exchange Item Selection */}
              <div className="space-y-2">
                <Label
                  htmlFor="sale-exchange-inventory"
                  className="text-base font-medium"
                >
                  {text(
                    "الجهاز البديل من المخزون",
                    "Replacement device from inventory"
                  )}
                </Label>
                <Label htmlFor="sale-exchange-search">{text("بحث", "Search")} · IMEI / {text("الباركود", "Barcode")}</Label>
                <Input
                  id="sale-exchange-search"
                  dir="auto"
                  value={inventorySearch}
                  placeholder={text("الاسم أو الموديل أو IMEI أو الباركود", "Name, model, IMEI or barcode")}
                  maxLength={200}
                  onChange={event => {
                    setInventorySearch(event.target.value);
                    setInventoryPage(1);
                    setSelectedInventoryId("");
                  }}
                  className="h-12"
                />
                {replacementQuery.isError ? (
                  <div role="alert" className="text-sm text-destructive">
                    {text("تعذر تحميل المخزون", "Could not load inventory")}
                    <Button type="button" variant="outline" onClick={() => void replacementQuery.refetch()}>
                      {text("إعادة المحاولة", "Retry")}
                    </Button>
                  </div>
                ) : replacementQuery.isFetching ? (
                  <p role="status" className="text-sm text-muted-foreground">{text("جارٍ التحميل…", "Loading…")}</p>
                ) : availableItems.length === 0 ? (
                  <p role="status" className="text-sm text-muted-foreground">{text("لا توجد نتائج", "No results")}</p>
                ) : null}
                <Select
                  value={selectedInventoryId}
                  onValueChange={value => {
                    if (value === "none") {
                      // Use the existing return flow, including its net-refund and quantity safeguards.
                      setSelectedInventoryId("");
                      setPriceDiffDinar(0);
                      setPriceDiffUSD(0);
                      setMode("return");
                    } else setSelectedInventoryId(value);
                  }}
                >
                  <SelectTrigger id="sale-exchange-inventory" className="h-12">
                    <SelectValue
                      placeholder={text(
                        "اختر جهاز من المخزون…",
                        "Choose a device from inventory…"
                      )}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {text(
                        "بدون جهاز بديل (إرجاع فقط)",
                        "No replacement device (return only)"
                      )}
                    </SelectItem>
                    {!replacementQuery.isError && !replacementQuery.isFetching && availableItems.map(inv => (
                      <SelectItem key={inv.id} value={inv.id}>
                        <div className="flex items-center gap-2">
                          <span>{inv.model || inv.name}</span>
                          {inv.color && (
                            <span className="text-muted-foreground">
                              - {inv.color}
                            </span>
                          )}
                          {inv.imei && (
                            <span className="text-muted-foreground text-xs">
                              ({inv.imei})
                            </span>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex items-center justify-between gap-2">
                  <Button type="button" variant="outline" disabled={!inventoryPagination?.hasPrev || replacementQuery.isFetching}
                    onClick={() => { setInventoryPage(page => Math.max(1, page - 1)); setSelectedInventoryId(""); }}>
                    {text("السابق", "Previous")}
                  </Button>
                  <span className="text-sm" aria-live="polite">
                    {text("الصفحة", "Page")} <bdi dir="ltr">{inventoryPage}</bdi>
                    {inventoryPagination && <> / <bdi dir="ltr">{Math.max(1, inventoryPagination.totalPages)}</bdi></>}
                  </span>
                  <Button type="button" variant="outline" disabled={!inventoryPagination?.hasNext || replacementQuery.isFetching || replacementQuery.isError}
                    onClick={() => { setInventoryPage(page => page + 1); setSelectedInventoryId(""); }}>
                    {text("التالي", "Next")}
                  </Button>
                </div>
              </div>

              {/* Price Difference */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                  {text(
                    "فرق السعر (موجب = العميل يدفع، سالب = نرجع للعميل)",
                    "Price difference (positive = customer pays, negative = refund to customer)"
                  )}
                </Label>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label
                      htmlFor="sale-difference-iqd"
                      className="text-base text-muted-foreground"
                    >
                      {text("دينار عراقي", "Iraqi dinar")}
                    </Label>
                    <Input
                      type="number"
                      id="sale-difference-iqd"
                      dir="ltr"
                      value={priceDiffDinar}
                      onChange={e => setPriceDiffDinar(Number(e.target.value))}
                      placeholder="0"
                      className="h-12 text-base"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor="sale-difference-usd"
                      className="text-base text-muted-foreground"
                    >
                      {text("دولار أمريكي", "US dollar")}
                    </Label>
                    <Input
                      type="number"
                      id="sale-difference-usd"
                      dir="ltr"
                      value={priceDiffUSD}
                      disabled
                      onChange={e => setPriceDiffUSD(Number(e.target.value))}
                      placeholder="0"
                      className="h-12 text-base"
                    />
                  </div>
                </div>
              </div>

              {/* Exchange info */}
              <div className="milon-v8-status--neutral p-3 border border-[var(--milon-line)] rounded-xl">
                <div className="flex items-start gap-2">
                  <ArrowRight className="h-4 w-4 mt-0.5 shrink-0" />
                  <div className="text-base">
                    <p className="font-medium">
                      {text(
                        "عند تأكيد التبديل:",
                        "When the exchange is confirmed:"
                      )}
                    </p>
                    <ul className="mt-1 space-y-1 text-base list-disc list-inside">
                      <li>
                        {text(
                          "سيتم إرجاع المنتج الأصلي للمخزون",
                          "The original product will be returned to inventory"
                        )}
                      </li>
                      <li>
                        {text(
                          "سيتم بيع الجهاز البديل من المخزون",
                          "The replacement device will be sold from inventory"
                        )}
                      </li>
                      <li>
                        {text(
                          "سيتم تحديث الفاتورة بالجهاز الجديد",
                          "The invoice will be updated with the new device"
                        )}
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Notes */}
          <div className="space-y-2">
            <Label
              htmlFor="sale-return-notes"
              className="text-base font-medium"
            >
              {text("ملاحظات إضافية", "Additional notes")}
            </Label>
            <Textarea
              id="sale-return-notes"
              dir="auto"
              placeholder={text("ملاحظات اختيارية…", "Optional notes…")}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={2}
              className="resize-none"
            />
          </div>
        </FinancialFormLayout>
      </DialogContent>
    </Dialog>
  );
}
