import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { businessDate, isCanonicalBusinessDate } from "@shared/businessDate";
import { toast } from "sonner";

type Payment = { id: string; paymentCurrency?: string | null; amountOriginal?: string | number | null; cashTransactionId?: string | null; reversal?: unknown };
export function SupplierPaymentReversal({ payment, onCommitted }: { payment: Payment; onCommitted: () => void }) {
  const { permissions } = usePermissions();
  const allowed = permissions.purchasesManage === true;
  const grant = useRef(allowed); grant.current = allowed;
  const { text, isRtl } = useWorkspaceLanguage();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(businessDate);
  const [error, setError] = useState("");
  const [unresolved, setUnresolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const submitted = useRef<{ id: string; reason: string; reversalDate: string; requestId: string } | null>(null);
  const mutation = trpc.supplierPayments.void.useMutation({ retry: false });
  const close = () => { if (!inFlight.current && !unresolved) { setOpen(false); setError(""); } };
  const submit = async () => {
    if (!grant.current || inFlight.current || payment.reversal) return;
    if (!submitted.current && (reason.trim().length < 3 || !isCanonicalBusinessDate(date))) return;
    submitted.current ??= { id: payment.id, reason: reason.trim(), reversalDate: date, requestId: crypto.randomUUID() };
    inFlight.current = true; setBusy(true); setError("");
    try {
      await mutation.mutateAsync(submitted.current);
    } catch (cause: any) {
      const definitive = ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED"].includes(cause?.data?.code || "");
      if (definitive) submitted.current = null;
      setUnresolved(!definitive);
      setError(cause instanceof Error ? cause.message : text("تعذر تأكيد العكس", "Reversal could not be confirmed"));
      return;
    } finally { inFlight.current = false; setBusy(false); }
    submitted.current = null; setUnresolved(false); setOpen(false); setReason("");
    toast.success(text("تم عكس دفعة المورد مع حفظ الأصل", "Supplier payment reversed; original preserved"));
    // A failed refresh must never turn a committed reversal into a failed write.
    onCommitted();
  };
  if (!allowed || payment.reversal) return null;
  return <>
    <Button type="button" variant="outline" onClick={() => setOpen(true)}>{text("عكس الدفعة", "Reverse payment")}</Button>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
      <DialogContent dir={isRtl ? "rtl" : "ltr"} onEscapeKeyDown={event => { if (busy || unresolved) event.preventDefault(); }} onPointerDownOutside={event => { if (busy || unresolved) event.preventDefault(); }}>
        <DialogHeader><DialogTitle>{text("عكس دفعة المورد", "Reverse supplier payment")}</DialogTitle>
          <DialogDescription>{text("تصحيح قيد خاطئ أو مبلغ أعيد فعلياً فقط. يزيد العكس ذمة المورد ويحفظ الدفعة الأصلية؛ لا تستخدمه لإلغاء شراء صحيح.", "Only correct an erroneous entry or money actually returned. Reversal increases supplier payable and preserves the original; do not use it to cancel a valid purchase.")}</DialogDescription>
        </DialogHeader>
        <p><bdi dir="ltr">{payment.id} — {Number(payment.amountOriginal || 0).toLocaleString("en-US")} {payment.paymentCurrency || "USD"}</bdi></p>
        <p>{payment.cashTransactionId
          ? text("سيثبت دخول نقدي إلى القاصة المفتوحة؛ تأكد من استلام المال أو تصحيح القيد الخاطئ.", "Records cash entering the open till; confirm returned money or correction of an erroneous entry.")
          : text("يعكس اليومية وذمة المورد دون حركة نقدية بالقاصة. لا يمثل كشف حساب بنك.", "Reverses journal and supplier payable without till cash. This is not a bank account statement.")}</p>
        <Label htmlFor={`supplier-reversal-date-${payment.id}`}>{text("تاريخ العكس في فترة مفتوحة", "Reversal date in an open period")}</Label>
        <Input id={`supplier-reversal-date-${payment.id}`} type="date" value={date} onChange={event => setDate(event.target.value)} disabled={busy || unresolved} />
        <Label htmlFor={`supplier-reversal-reason-${payment.id}`}>{text("سبب العكس", "Reversal reason")}</Label>
        <Input id={`supplier-reversal-reason-${payment.id}`} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} disabled={busy || unresolved} />
        {error && <p role="alert">{error}</p>}
        {unresolved && <p role="status">{text("النتيجة غير مؤكدة. التحقق يعيد الطلب نفسه بالمفتاح نفسه فقط ولا ينشئ عملية جديدة.", "Outcome unconfirmed. Confirm retries only the same request and key, never a new operation.")}</p>}
        <Button type="button" disabled={busy || !allowed || (!unresolved && (reason.trim().length < 3 || !isCanonicalBusinessDate(date)))} onClick={() => { void submit(); }}>{busy ? text("جارٍ التأكيد…", "Confirming…") : unresolved ? text("تأكيد نتيجة الطلب نفسه", "Confirm same request result") : text("تأكيد العكس", "Confirm reversal")}</Button>
        <Button type="button" variant="outline" disabled={busy || unresolved} onClick={close}>{text("إلغاء", "Cancel")}</Button>
      </DialogContent>
    </Dialog>
  </>;
}
