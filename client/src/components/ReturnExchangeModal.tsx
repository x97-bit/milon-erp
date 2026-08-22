import { useState, useEffect } from "react";
import { RotateCcw, RefreshCw, Calendar, FileText, DollarSign, Clock, CheckCircle, AlertTriangle, Package, ArrowRight } from "lucide-react";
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

interface ReturnExchangeModalProps {
  isOpen: boolean;
  onClose: () => void;
  sale: SalesEntry | null;
  item: SaleItem | null;
  itemIndex: number;
  onSuccess?: () => void;
}

export function ReturnExchangeModal({
  isOpen,
  onClose,
  sale,
  item,
  itemIndex,
  onSuccess,
}: ReturnExchangeModalProps) {
  const [mode, setMode] = useState<"return" | "exchange">("return");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [refundDinar, setRefundDinar] = useState(0);
  const [refundUSD, setRefundUSD] = useState(0);
  const [selectedInventoryId, setSelectedInventoryId] = useState<string>("");
  const [priceDiffDinar, setPriceDiffDinar] = useState(0);
  const [priceDiffUSD, setPriceDiffUSD] = useState(0);
  const [returnQuantity, setReturnQuantity] = useState(1);

  // Reset form when item changes
  useEffect(() => {
    if (item) {
      setRefundDinar(item.priceDinar);
      setRefundUSD(item.priceUSD);
      setReturnQuantity(1);
      setReason("");
      setNotes("");
      setDate(new Date().toISOString().split("T")[0]);
      setSelectedInventoryId("");
      setPriceDiffDinar(0);
      setPriceDiffUSD(0);
      setMode("return");
    }
  }, [item]);

  const utils = trpc.useUtils();
  
  const { data: inventoryData } = trpc.inventory.list.useQuery();
  const availableInventory: any[] = inventoryData && 'items' in inventoryData ? (inventoryData as any).items : (inventoryData || []) as any[];
  const availableItems = availableInventory.filter((inv: any) => inv.status === "in_stock");

  const createReturn = trpc.returns.create.useMutation({
    onSuccess: () => {
      toast.success("تم تسجيل المرتجع بنجاح ✓");
      utils.sales.list.invalidate();
      utils.returns.list.invalidate();
      utils.inventory.list.invalidate();
      onSuccess?.();
      onClose();
    },
    onError: (error) => {
      toast.error("فشل في تسجيل المرتجع: " + error.message);
    },
  });

  const createExchange = trpc.exchanges.create.useMutation({
    onSuccess: () => {
      toast.success("تم تسجيل التبديل بنجاح ✓");
      utils.sales.list.invalidate();
      utils.exchanges.list.invalidate();
      utils.inventory.list.invalidate();
      onSuccess?.();
      onClose();
    },
    onError: (error) => {
      toast.error("فشل في تسجيل التبديل: " + error.message);
    },
  });

  const handleSubmit = () => {
    if (!sale || !item) return;
    
    // CRITICAL: Use the actual database ID from the item
    const saleItemId = item.id;
    
    if (!saleItemId) {
      toast.error("خطأ: لا يمكن العثور على معرف المنتج. حاول مرة أخرى.");
      return;
    }
    
    if (mode === "return") {
      if (!reason.trim()) {
        toast.error("يرجى إدخال سبب الإرجاع");
        return;
      }
      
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
        toast.error("يرجى إدخال سبب التبديل");
        return;
      }
      
      createExchange.mutate({
        saleId: sale.id,
        originalItemId: saleItemId,
        newInventoryId: selectedInventoryId && selectedInventoryId !== "none" ? selectedInventoryId : undefined,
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
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            {mode === "return" ? (
              <>
                <div className="p-1.5 rounded-lg bg-red-100 dark:bg-red-900/30">
                  <RotateCcw className="h-4 w-4 text-red-600 dark:text-red-400" />
                </div>
                إرجاع منتج
              </>
            ) : (
              <>
                <div className="p-1.5 rounded-lg bg-amber-100 dark:bg-amber-900/30">
                  <RefreshCw className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                </div>
                تبديل منتج
              </>
            )}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground text-sm">
            فاتورة رقم: {sale.invoiceNumber || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 pt-2">
          {/* Mode Selection */}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={mode === "return" ? "default" : "outline"}
              className={`h-10 ${mode === "return" ? "bg-red-600 hover:bg-red-700 text-white" : ""}`}
              onClick={() => setMode("return")}
            >
              <RotateCcw className="h-4 w-4 mr-2" />
              إرجاع
            </Button>
            <Button
              variant={mode === "exchange" ? "default" : "outline"}
              className={`h-10 ${mode === "exchange" ? "bg-amber-600 hover:bg-amber-700 text-white" : ""}`}
              onClick={() => setMode("exchange")}
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              تبديل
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
                        اللون: {item.color}
                      </span>
                    )}
                    {item.imei && (
                      <span className="text-xs text-muted-foreground">
                        IMEI: {item.imei}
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
                      الكمية المباعة: {maxQuantity}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-left">
                {item.priceDinar > 0 && (
                  <p className="text-sm font-semibold text-foreground">
                    {item.priceDinar.toLocaleString()} IQD
                  </p>
                )}
                {item.priceUSD > 0 && (
                  <p className="text-xs text-muted-foreground">
                    ${item.priceUSD.toLocaleString()}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Quantity selector for quantity-based items */}
          {isQuantityBased && mode === "return" && (
            <div className="space-y-2">
              <Label className="text-sm font-medium">الكمية المراد إرجاعها</Label>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  min={1}
                  max={maxQuantity}
                  value={returnQuantity}
                  onChange={(e) => {
                    const val = Math.min(Math.max(1, Number(e.target.value)), maxQuantity);
                    setReturnQuantity(val);
                    // Auto-adjust refund based on quantity ratio
                    const unitPriceDinar = item.priceDinar / maxQuantity;
                    const unitPriceUSD = item.priceUSD / maxQuantity;
                    setRefundDinar(Math.round(unitPriceDinar * val));
                    setRefundUSD(Math.round(unitPriceUSD * val));
                  }}
                  className="w-24"
                />
                <span className="text-sm text-muted-foreground">
                  من أصل {maxQuantity}
                </span>
              </div>
            </div>
          )}

          {/* Date */}
          <div className="space-y-2">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
              تاريخ {mode === "return" ? "الإرجاع" : "التبديل"}
            </Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9"
            />
          </div>

          {/* Reason - Required */}
          <div className="space-y-2">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              السبب <span className="text-red-500">*</span>
            </Label>
            <Textarea
              placeholder={mode === "return" ? "سبب إرجاع المنتج..." : "سبب التبديل..."}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              className="resize-none"
            />
          </div>

          {mode === "return" ? (
            <>
              {/* Refund Amount */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                  المبلغ المسترد
                </Label>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">دينار عراقي</span>
                    <Input
                      type="number"
                      value={refundDinar}
                      onChange={(e) => setRefundDinar(Number(e.target.value))}
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">دولار أمريكي</span>
                    <Input
                      type="number"
                      value={refundUSD}
                      onChange={(e) => setRefundUSD(Number(e.target.value))}
                      className="h-9"
                    />
                  </div>
                </div>
              </div>

              {/* Return info */}
              <div className="p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg">
                <div className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 shrink-0" />
                  <div className="text-sm text-green-700 dark:text-green-300">
                    <p className="font-medium">عند تأكيد الإرجاع:</p>
                    <ul className="mt-1 space-y-0.5 text-xs list-disc list-inside">
                      <li>سيتم إرجاع المنتج للمخزون تلقائياً</li>
                      <li>سيتم تحديث إجمالي الفاتورة</li>
                      <li>سيظهر المنتج كـ "مرتجع" في الفاتورة</li>
                    </ul>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Invoice number change notice */}
              <div className="p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                  <p className="text-sm text-amber-700 dark:text-amber-300">
                    عند التبديل، سيتغير رقم الفاتورة من <strong>SN</strong> إلى <strong>SE</strong>
                  </p>
                </div>
              </div>

              {/* Exchange Item Selection */}
              <div className="space-y-2">
                <Label className="text-sm font-medium">الجهاز البديل من المخزون</Label>
                <Select value={selectedInventoryId} onValueChange={setSelectedInventoryId}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="اختر جهاز من المخزون..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">بدون جهاز بديل (إرجاع فقط)</SelectItem>
                    {availableItems.map((inv: any) => (
                      <SelectItem key={inv.id} value={inv.id}>
                        <div className="flex items-center gap-2">
                          <span>{inv.model || inv.name}</span>
                          {inv.color && <span className="text-muted-foreground">- {inv.color}</span>}
                          {inv.imei && <span className="text-muted-foreground text-xs">({inv.imei})</span>}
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
                  فرق السعر (موجب = العميل يدفع، سالب = نرجع للعميل)
                </Label>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">دينار عراقي</span>
                    <Input
                      type="number"
                      value={priceDiffDinar}
                      onChange={(e) => setPriceDiffDinar(Number(e.target.value))}
                      placeholder="0"
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">دولار أمريكي</span>
                    <Input
                      type="number"
                      value={priceDiffUSD}
                      onChange={(e) => setPriceDiffUSD(Number(e.target.value))}
                      placeholder="0"
                      className="h-9"
                    />
                  </div>
                </div>
              </div>

              {/* Exchange info */}
              <div className="p-3 bg-blue-50 dark:bg-emerald-900/20 border border-primary/20 dark:border-blue-800 rounded-lg">
                <div className="flex items-start gap-2">
                  <ArrowRight className="h-4 w-4 text-blue-600 dark:text-primary mt-0.5 shrink-0" />
                  <div className="text-sm text-primary dark:text-emerald-300">
                    <p className="font-medium">عند تأكيد التبديل:</p>
                    <ul className="mt-1 space-y-0.5 text-xs list-disc list-inside">
                      <li>سيتم إرجاع المنتج الأصلي للمخزون</li>
                      <li>سيتم بيع الجهاز البديل من المخزون</li>
                      <li>سيتم تحديث الفاتورة بالجهاز الجديد</li>
                    </ul>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Notes */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">ملاحظات إضافية</Label>
            <Textarea
              placeholder="ملاحظات اختيارية..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="resize-none"
            />
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-3 border-t border-border">
            <Button
              variant="outline"
              className="flex-1 h-10"
              onClick={onClose}
              disabled={isLoading}
            >
              إلغاء
            </Button>
            <Button
              className={`flex-1 h-10 font-medium ${
                mode === "return"
                  ? "bg-red-600 hover:bg-red-700 text-white"
                  : "bg-amber-600 hover:bg-amber-700 text-white"
              }`}
              onClick={handleSubmit}
              disabled={isLoading || !reason.trim()}
            >
              {isLoading ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  جاري الحفظ...
                </span>
              ) : mode === "return" ? (
                <>
                  <RotateCcw className="h-4 w-4 mr-2" />
                  تأكيد الإرجاع
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4 mr-2" />
                  تأكيد التبديل
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
