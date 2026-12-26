import { useEffect, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { generateCustomerPurchaseReceipt, printCustomerPurchaseReceipt } from "@/utils/customerPurchaseReceipt";
import { toast } from "sonner";

/** Mounted for one receipt only. Cached rows must finish a fresh read before printing. */
export function useFrontPurchaseReceipt({ purchaseId, onDone }: { purchaseId: string; onDone: () => void }) {
  const { text } = useWorkspaceLanguage();
  const business = useBusinessSettings();
  const query = trpc.customerPurchases.get.useQuery({ purchaseId }, { retry: false, staleTime: 0, refetchOnMount: "always" });
  const finished = useRef(false);
  const scope = useRef(sessionChangeStamp());
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => subscribeToSessionChanges(() => {
    finished.current = true;
    onDoneRef.current();
  }), []);
  useEffect(() => {
    if (finished.current) return;
    if (scope.current !== sessionChangeStamp()) {
      finished.current = true;
      onDoneRef.current();
      return;
    }
    const fail = (message: string) => {
      finished.current = true;
      toast.error(message);
      onDoneRef.current();
    };
    if (query.isError || business.isError) {
      fail(query.error?.message || text("تعذر تحميل إيصال الشراء أو إعدادات المتجر", "Unable to load the purchase receipt or store settings"));
      return;
    }
    if (query.isFetching || query.isPlaceholderData || !query.isSuccess || business.isFetching || !business.isLoaded) return;
    const row = query.data;
    if (!row || row.purchase?.id !== purchaseId || row.purchaseId !== purchaseId) {
      fail(text("إيصال الشراء لا يطابق العملية المختارة", "Purchase receipt does not match the selected purchase"));
      return;
    }
    // The settings hook commits its projection in an effect. Defer one turn so
    // that a completed settings read can publish its new projection first.
    const timer = window.setTimeout(() => {
      if (finished.current || scope.current !== sessionChangeStamp()) return;
      finished.current = true;
      const purchase = row.purchase;
      try {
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
        }, business.settings));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : text("تعذرت طباعة إيصال الشراء", "Unable to print the purchase receipt"));
      } finally { onDoneRef.current(); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [purchaseId, query.data, query.isSuccess, query.isFetching, query.isPlaceholderData, query.isError, query.error, business.settings, business.isLoaded, business.isError, business.isFetching, text]);
}
