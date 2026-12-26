import type { MutableRefObject } from "react";
import type { SalesFormData } from "@/types/sales";
import type { SaleSubmitResult } from "@/components/SalesForm";
import type { trpc } from "@/lib/trpc";
import type { PendingSale } from "./v4containerPosDraft";
import { buildSalesCreatePayload } from "@/hooks/useSalesStore";

type Input = {
  onSubmit: (data: SalesFormData, ids: string[]) => SaleSubmitResult | Promise<SaleSubmitResult>;
  liveSession: () => boolean;
  canAddSale: boolean;
  pendingRef: MutableRefObject<PendingSale | null>;
  submittingRef: MutableRefObject<boolean>;
  setPendingSale: (value: PendingSale | null) => void;
  persistDraft: (pending?: PendingSale | null) => boolean;
  setIsSubmitting: (value: boolean) => void;
  recoveryConflict: boolean;
  setReconciling: (value: boolean) => void;
  setRecoveryMessage: (value: string) => void;
  setRecoveryConflict: (value: boolean) => void;
  resetInvoice: () => void;
  setPrompt: (value: null) => void;
  utils: ReturnType<typeof trpc.useUtils> | undefined;
  stockQuery: { refetch: () => unknown };
  tillGate: { refetch: () => unknown };
  text: (ar: string, en: string) => string;
};
/** Transport errors are not evidence of rollback. Retry only the durable original intent. */
export function useV4containerSaleSubmission({ onSubmit, liveSession, canAddSale, pendingRef, submittingRef, setPendingSale, persistDraft, setIsSubmitting, recoveryConflict, setReconciling, setRecoveryMessage, setRecoveryConflict, resetInvoice, setPrompt, utils, stockQuery, tillGate, text }: Input) {
  const dispatchSale = async (formData: SalesFormData, inventoryIds: string[]) => {
    let result: SaleSubmitResult = undefined;
    try {
      result = await onSubmit(formData, inventoryIds);
    } catch (error) {
      const code = (error as { data?: { code?: string } })?.data?.code;
      if (liveSession() && ["BAD_REQUEST", "CONFLICT", "NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED", "PRECONDITION_FAILED"].includes(code || "")) {
        pendingRef.current = null; setPendingSale(null); persistDraft(null);
      }
      result = false;
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
    return result;
  };

  const reconcilePending = async (retry: boolean) => {
    const saved = pendingRef.current;
    if (!saved || !liveSession() || !canAddSale || submittingRef.current) return;
    if (navigator.onLine === false || (retry && recoveryConflict)) {
      setRecoveryMessage(text("لا يمكن إرسال المحاولة الآن. تحقق من الاتصال أو راجع تعارض الإيصال دون إنشاء بيع جديد.", "The attempt cannot be sent now. Check connection or resolve the receipt conflict without creating a new sale."));
      return;
    }
    submittingRef.current = true; setReconciling(true);
    try {
      if (!utils?.client?.sales?.receiptStatus) throw new Error("تعذر التحقق من الإيصال، لا تُعد الإرسال");
      const receipt = await utils.client.sales.receiptStatus.query(buildSalesCreatePayload(saved.data));
      if (!liveSession()) return;
      if (receipt.state === "committed") {
        if (!receipt.result?.id) throw new Error("Missing confirmed receipt");
        resetInvoice();
        setPrompt(null);
        setRecoveryMessage(text(`تأكد اعتماد الفاتورة ${receipt.result.invoiceNumber}. لم تُسجّل فاتورة أخرى.`, `Invoice ${receipt.result.invoiceNumber} is confirmed. No second invoice was recorded.`));
        void stockQuery.refetch(); void tillGate.refetch();
        return;
      }
      if (!retry) {
        setRecoveryMessage(text("لا يوجد اعتماد ظاهر بعد؛ قد يظل الطلب قيد التنفيذ. أعد التحقق أو أعد نفس المحاولة فقط.", "No committed receipt is visible yet; the request may still be running. Check again or retry only the same attempt."));
        return;
      }
      // Explicit retry only; do not pass through changed date/stock/till gates
      // that could prevent acknowledgement of a previously committed receipt.
      const result = await onSubmit(saved.data, saved.inventoryIds);
      if (!liveSession()) return;
      if (!result || typeof result !== "object" || !result.id) {
        setRecoveryMessage(text("النتيجة غير مؤكدة؛ احتُفظ بالمحاولة الأصلية.", "Result is unconfirmed; the original attempt is retained."));
        return;
      }
      resetInvoice(); setPrompt(null);
      setRecoveryMessage(text(`تأكد اعتماد الفاتورة ${result.invoiceNumber || result.id}.`, `Invoice ${result.invoiceNumber || result.id} is confirmed.`));
      void stockQuery.refetch(); void tillGate.refetch();
    } catch (error) {
      if (liveSession()) {
        const conflict = (error as { data?: { code?: string } })?.data?.code === "CONFLICT";
        setRecoveryConflict(conflict);
        setRecoveryMessage(conflict
          ? text("تعارض في إيصال المحاولة أو صاحبها. احتُفظ بالمسودة والمرجع؛ راجع الإيصال مع مسؤول مخوّل ولا تُنشئ بيعاً بمرجع آخر.", "Receipt intent or owner conflict. The draft and reference are retained; ask an authorized administrator to reconcile it. Do not create a sale with another reference.")
          : text("تعذرت المصالحة. لم تُنشأ محاولة جديدة؛ تحقق من الاتصال والجلسة.", "Reconciliation failed. No new attempt was created; check connection and session."));
      }
    } finally { submittingRef.current = false; setReconciling(false); }
  };
  return { dispatchSale, reconcilePending };
}
