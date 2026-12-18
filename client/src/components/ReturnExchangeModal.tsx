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
  const [mode, setMode] = useState<"return" | "exchange">("return");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(businessDate());
  const [refundDinar, setRefundDinar] = useState(0);
  const [refundUSD, setRefundUSD] = useState(0);
  const [selectedInventoryId, setSelectedInventoryId] = useState<string>("");
  const [priceDiffDinar, setPriceDiffDinar] = useState(0);
  const [priceDiffUSD, setPriceDiffUSD] = useState(0);
  const [returnQuantity, setReturnQuantity] = useState(1);

  // Reset form when item changes
  useEffect(() => {
    if (item) {
      setRefundDinar(0); // RET-01: 0 = automatic; the server refunds the net (post-discount) charge
      setRefundUSD(0); // RET-02: USD refunds are not supported; the server rejects non-zero USD
      setReturnQuantity(1);
      setReason("");
      setNotes("");
      setDate(businessDate());
      setSelectedInventoryId("");
      setPriceDiffDinar(0);
      setPriceDiffUSD(0);
      setMode("return");
    }
  }, [item]);

  const utils = trpc.useUtils();

  const { data: inventoryData } = trpc.inventory.list.useQuery(undefined, { enabled: isOpen });
  const availableInventory: any[] =
    inventoryData && "items" in inventoryData
      ? (inventoryData as any).items
      : ((inventoryData || []) as any[]);
  const availableItems = availableInventory.filter(
    (inv: any) => inv.status === "in_stock"
  );

  const createReturn = trpc.returns.create.useMutation({
    onSuccess: () => {
      submittingRef.current = false;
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
      utils.inventory.list.invalidate();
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
      onSuccess?.();
      onClose();
    },
    onError: error => {
      submittingRef.current = false;
      toast.error(
        text("فشل في تسجيل التبديل: ", "Failed to record exchange: ") +
          error.message
      );
    },
  });

  const handleSubmit = () => {
    if (!sale || !item || submittingRef.current || createReturn.isPending || createExchange.isPending) return;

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
      createReturn.mutate({
        saleId: sale.id,
        saleItemId: saleItemId,
        returnDate: date,
        reason,
        refundAmountDinar: refundDinar,
        refundAmountUSD: refundUSD,
        quantity: returnQuantity,
        notes,
        status: "completed",
      });
    } else {
      if (!reason.trim()) {
        toast.error(text("يرجى إدخال سبب التبديل", "Enter an exchange reason"));
        return;
      }
      if (!selectedInventoryId || selectedInventoryId === "none") {
        toast.error(
          text(
            "اختر الصنف البديل من مخزون المتجر أولاً",
            "Choose the replacement item from store inventory first"
          )
        );
        return;
      }

      submittingRef.current = true;
      createExchange.mutate({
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

  const isQuantityBased = (item.quantity || 1) > 1;
  const maxQuantity = item.quantity || 1;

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
              placeholder={text("تلقائي: صافي المبلغ المدفوع", "Automatic: net amount paid")}
              aria-describedby={!refundDinar ? "sale-refund-rule" : undefined}
              onChange={e => setRefundDinar(Number(e.target.value))}
              className="h-12 text-base"
            />
            {!refundDinar && <p id="sale-refund-rule" className="text-sm text-muted-foreground">
              {text("تلقائي: صافي المبلغ المدفوع", "Automatic: net amount paid")} · <bdi dir="ltr">IQD</bdi>
            </p>}
          </div>
        ) : (
          <p className="text-base">
            {text("فرق السعر (موجب = العميل يدفع، سالب = نرجع للعميل)", "Price difference (positive = customer pays, negative = refund to customer)")}
            {" "}<bdi dir="ltr">{priceDiffDinar.toLocaleString("en-US")} IQD</bdi>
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
              disabled={isLoading || !reason.trim()}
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
                      <bdi dir="ltr">{maxQuantity}</bdi>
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
                  value={returnQuantity}
                  onChange={e => {
                    const val = Math.min(
                      Math.max(1, Number(e.target.value)),
                      maxQuantity
                    );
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
                <Select
                  value={selectedInventoryId}
                  onValueChange={setSelectedInventoryId}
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
                    {availableItems.map((inv: any) => (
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
