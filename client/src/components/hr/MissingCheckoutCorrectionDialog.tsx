import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REASON = 1000;

export type MissingCheckoutCorrectionTarget = {
  employeeId: string;
  employeeName: string;
  date: string;
  checkInTime: string | null;
};

type Props = {
  target: MissingCheckoutCorrectionTarget | null;
  onClose: () => void;
  /** Called after a successful audited overlay; the parent owns all view invalidations. */
  onCorrected: () => Promise<void> | void;
};

function nextCalendarDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * This dialog requests an auditable checkout overlay. It never creates or labels
 * a manual IN/OUT biometric punch and does not change raw attendance history.
 */
export function MissingCheckoutCorrectionDialog({ target, onClose, onCorrected }: Props) {
  const uiCopy = useDisplayCopy();
  const locale = useDisplayLocale();
  const statusCopy = (ar: string, en: string, ckb: string) => locale === "en" ? en : locale === "ckb" ? ckb : ar;
  const [checkoutDate, setCheckoutDate] = useState("");
  const [checkOutTime, setCheckOutTime] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedTargetKey, setSavedTargetKey] = useState<string | null>(null);
  const submitting = useRef(false);
  const currentTargetKey = target ? `${target.employeeId}:${target.date}` : "";
  const currentTargetKeyRef = useRef(currentTargetKey);
  currentTargetKeyRef.current = currentTargetKey;
  const utils = trpc.useUtils();

  useEffect(() => {
    if (!target) return;
    setCheckoutDate(target.date);
    setCheckOutTime("");
    setReason("");
    setBusy(false);
    setSavedTargetKey(null);
    submitting.current = false;
    // A replacement object for the same employee/day must not unlock a saved write.
  }, [currentTargetKey]);

  const correction = trpc.attendance.admin.correctMissingCheckout.useMutation({
    onError: (error) => toast.error(error.message || uiCopy("تعذر حفظ تصحيح الانصراف")),
  });

  const open = Boolean(target);
  const saved = savedTargetKey === currentTargetKey;
  const locked = correction.isPending || busy || saved;
  const submit = async () => {
    if (!target || locked || submitting.current) return;
    const submittedTargetKey = `${target.employeeId}:${target.date}`;
    const safeReason = reason.trim();
    if (!DATE.test(target.date) || !DATE.test(checkoutDate) || (checkoutDate !== target.date && checkoutDate !== nextCalendarDate(target.date))) {
      toast.error(uiCopy("تاريخ الانصراف يجب أن يكون نفس يوم العمل أو اليوم التالي فقط"));
      return;
    }
    if (!TIME.test(checkOutTime)) {
      toast.error(uiCopy("أدخل وقت الانصراف بصيغة 24 ساعة HH:MM"));
      return;
    }
    if (!safeReason || safeReason.length > MAX_REASON) {
      toast.error(safeReason ? uiCopy("سبب التصحيح طويل جداً") : uiCopy("اكتب سبب اعتماد الانصراف"));
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      const result = await correction.mutateAsync({
        employeeId: target.employeeId,
        date: target.date,
        checkoutDate,
        checkOutTime,
        reason: safeReason,
      });
      // Persistence is confirmed by the mutation, not by the secondary refresh.
      // An old response must never announce success or close a newer target.
      if (currentTargetKeyRef.current !== submittedTargetKey) return;
      setSavedTargetKey(submittedTargetKey);
      if (result.syncPending) {
        toast.warning(statusCopy(
          "تصحيح الانصراف محفوظ كسجل إداري منفصل. تحديث سجل الاحتساب قيد المزامنة؛ لا تعِد اعتماد التصحيح.",
          "Checkout correction saved as a separate administrative record. The attendance calculation record is still syncing; do not submit the correction again.",
          "ڕاستکردنەوەی دەرچوون وەک تۆمارێکی کارگێڕیی جیاواز پاشەکەوت کرا. نوێکردنەوەی تۆماری ژماردنی ئامادەبوون هێشتا لە هاوکاتکردندایە؛ ڕاستکردنەوەکە دووبارە مەکەرەوە.",
        ));
      } else {
        toast.success(statusCopy(
          "تم اعتماد تصحيح الانصراف كسجل إداري منفصل",
          "Checkout correction saved as a separate administrative record",
          "ڕاستکردنەوەی دەرچوون وەک تۆمارێکی کارگێڕیی جیاواز پاشەکەوت کرا",
        ));
      }
      // Attempt every read refresh, including when an invalidation throws synchronously.
      const refreshes = await Promise.allSettled([
        Promise.resolve().then(() => utils.hr.attendance.invalidate(undefined, undefined, { throwOnError: true })),
        Promise.resolve().then(() => utils.hr.payroll.invalidate(undefined, undefined, { throwOnError: true })),
        Promise.resolve().then(() => utils.attendance.admin.overview.invalidate(undefined, undefined, { throwOnError: true })),
      ]);
      if (currentTargetKeyRef.current !== submittedTargetKey) return;
      let refreshFailed = refreshes.some((refresh) => refresh.status === "rejected");
      try {
        await onCorrected();
      } catch {
        refreshFailed = true;
      }
      if (currentTargetKeyRef.current !== submittedTargetKey) return;
      if (refreshFailed) {
        toast.warning(statusCopy(
          "تصحيح الانصراف محفوظ، لكن تعذر تحديث العرض. حدّث النتائج لاحقاً؛ لا تعِد اعتماد التصحيح.",
          "Checkout correction saved, but the view could not refresh. Refresh the results later; do not submit the correction again.",
          "ڕاستکردنەوەی دەرچوون پاشەکەوت کرا، بەڵام پیشاندانەکە نوێ نەکرایەوە. دواتر ئەنجامەکان نوێ بکەرەوە؛ ڕاستکردنەوەکە دووبارە مەکەرەوە.",
        ));
      }
      onClose();
    } catch {
      // Only mutation failure leaves an unsaved form; its onError owns the error toast.
    } finally {
      if (currentTargetKeyRef.current === submittedTargetKey) {
        submitting.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value && !correction.isPending && !busy) onClose(); }}>
      <DialogContent className="max-w-lg" dir="rtl" aria-describedby="missing-checkout-description">
        <DialogHeader>
          <DialogTitle>{uiCopy("اعتماد انصراف مفقود")}</DialogTitle>
          <DialogDescription id="missing-checkout-description" className="leading-6">
            {target ? <>{uiCopy("للموظف ")}<strong>{target.employeeName}</strong>{uiCopy(" في ")}<bdi dir="ltr">{target.date}</bdi>.</> : null}
            {" "}{uiCopy("هذا تصحيح إداري مدقق للانصراف فقط، وليس بصمة خروج متحققة ولا يغيّر أي بصمة خام.")}</DialogDescription>
        </DialogHeader>
        <div role="alert" className="flex gap-2 rounded-[3px] border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{uiCopy("سيحتفظ النظام ببصمة الدخول الخام (")}{target?.checkInTime ?? uiCopy("غير معروضة")}{uiCopy(") ويضيف طبقة تصحيح قابلة للتدقيق. لا يمكن التصحيح أثناء اليوم الجاري أو لكشف راتب مقفل أو مدفوع.")}</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="missing-checkout-date">{uiCopy("تاريخ الانصراف")}</Label>
            <Input id="missing-checkout-date" type="date" min={target?.date} max={target ? nextCalendarDate(target.date) : undefined} value={checkoutDate} onChange={(event) => setCheckoutDate(event.target.value)} disabled={locked} />
            <p className="text-xs text-muted-foreground">{uiCopy("نفس يوم العمل أو اليوم التالي للورديات الليلية.")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="missing-checkout-time">{uiCopy("وقت الانصراف (بغداد)")}</Label>
            <Input id="missing-checkout-time" type="time" value={checkOutTime} onChange={(event) => setCheckOutTime(event.target.value)} disabled={locked} required />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="missing-checkout-reason">{uiCopy("سبب الاعتماد")}</Label>
          <Textarea id="missing-checkout-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={MAX_REASON} disabled={locked} placeholder={uiCopy("مثال: تعذر تسجيل بصمة الخروج بسبب عطل موثق في الجهاز")} className="min-h-24" />
          <p className="text-left text-xs text-muted-foreground"><bdi dir="ltr">{reason.trim().length}/{MAX_REASON}</bdi></p>
        </div>
        <DialogFooter className="gap-2 sm:justify-start">
          <Button type="button" variant="outline" onClick={onClose} disabled={correction.isPending || busy}>{uiCopy("إلغاء")}</Button>
          <Button type="button" onClick={submit} disabled={locked || !target} aria-busy={correction.isPending || busy} data-missing-checkout-submit>
            {correction.isPending || busy ? <Spinner className="ml-1.5 h-4 w-4" /> : null}
            {saved ? statusCopy("التصحيح محفوظ", "Correction saved", "ڕاستکردنەوەکە پاشەکەوت کرا") : correction.isPending || busy ? uiCopy("جارٍ الاعتماد...") : uiCopy("اعتماد التصحيح")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
