import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useId, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  SALE_VOID_CUSTOM_REASON,
  SALE_VOID_REASON_PRESETS,
} from "@shared/saleVoidReasons";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 500;
// Labels only: the selected value and persisted reason remain the original Arabic preset.
const REASON_LABELS_EN: Record<string, string> = {
  "تم تسجيل الفاتورة بالخطأ": "Invoice recorded by mistake",
  "طلب الزبون إلغاء عملية الشراء": "Customer requested purchase cancellation",
  "تم تسجيل الفاتورة مرتين": "Invoice recorded twice",
  "طريقة الدفع أو المبلغ غير صحيح": "Incorrect payment method or amount",
  "الصنف أو الكمية المسجلة غير صحيحة": "Incorrect recorded item or quantity",
  "تعذر إتمام أو تسليم الطلب": "Unable to complete or deliver the order",
};
interface SaleVoidDialogProps {
  trigger: ReactNode;
  invoiceNumber?: string;
  invoiceCount?: number;
  onConfirm: (reason: string) => Promise<void>;
}
export function SaleVoidDialog({
  trigger,
  invoiceNumber,
  invoiceCount = 1,
  onConfirm,
}: SaleVoidDialogProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const [open, setOpen] = useState(false);
  const [selectedReason, setSelectedReason] = useState("");
  const [customReason, setCustomReason] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const reasonId = useId();
  const customReasonId = useId();
  const errorId = useId();
  const isBulk = invoiceCount > 1;
  const reset = () => {
    setSelectedReason("");
    setCustomReason("");
    setError("");
  };
  const handleOpenChange = (nextOpen: boolean) => {
    if (isSubmitting) return;
    setOpen(nextOpen);
    if (!nextOpen) reset();
  };
  const handleConfirm = async () => {
    const rawReason =
      selectedReason === SALE_VOID_CUSTOM_REASON
        ? customReason
        : selectedReason;
    const normalizedReason = rawReason.replace(/\s+/g, " ").trim();
    if (normalizedReason.length < MIN_REASON_LENGTH) {
      setError(
        text(
          "اكتب سبباً واضحاً لا يقل عن 3 أحرف.",
          "Enter a clear reason of at least 3 characters."
        )
      );
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      await onConfirm(normalizedReason);
      setOpen(false);
      reset();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : text(
              "تعذر إلغاء الفاتورة. حاول مرة أخرى.",
              "The invoice could not be cancelled. Try again."
            )
      );
    } finally {
      setIsSubmitting(false);
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent
        dir={isRtl ? "rtl" : "ltr"}
        className="milon-v8-panel flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md flex-col overflow-hidden rounded-2xl p-5 sm:p-6"
      >
        <AlertDialogHeader className="text-start sm:text-start">
          <div className="milon-v8-status--danger mb-1 flex h-11 w-11 items-center justify-center rounded-xl">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <AlertDialogTitle className="text-start text-xl font-bold">
            {isBulk
              ? text(
                  uiCopy`إلغاء ${invoiceCount} فواتير`,
                  `Void ${invoiceCount} invoices`
                )
              : text("إلغاء الفاتورة", "Void invoice")}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-start text-base leading-7">
            {isBulk
              ? text(
                  "ستُعكس آثار الفواتير المحددة في المخزون والقاصة والحسابات، مع الاحتفاظ بها في سجل التدقيق.",
                  "The selected invoices’ inventory, cash register and account effects will be reversed, while preserving them in the audit register."
                )
              : text(
                  uiCopy`ستُعكس آثار الفاتورة${invoiceNumber ? ` #${invoiceNumber}` : ""} في المخزون والقاصة والحسابات، مع الاحتفاظ بها في سجل التدقيق.`,
                  `Invoice${invoiceNumber ? ` #${invoiceNumber}` : ""} inventory, cash register and account effects will be reversed, while preserving it in the audit register.`
                )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div
          className="milon-v8-dialog-body min-h-0 space-y-3 overflow-y-auto py-2"
          aria-busy={isSubmitting}
        >
          <label htmlFor={reasonId} className="block text-base font-semibold">
            {text("سبب الإلغاء", "Cancellation reason")}{" "}
            <span className="milon-v8-status--danger" aria-hidden="true">
              *
            </span>
          </label>
          <select
            id={reasonId}
            value={selectedReason}
            onChange={event => {
              setSelectedReason(event.target.value);
              if (event.target.value !== SALE_VOID_CUSTOM_REASON)
                setCustomReason("");
              if (error) setError("");
            }}
            autoFocus
            disabled={isSubmitting}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className="h-12 w-full rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] px-3 text-base text-[var(--milon-ink)] focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)] disabled:opacity-60"
          >
            <option value="">
              {text("اختر سبباً جاهزاً", "Choose a preset reason")}
            </option>
            {SALE_VOID_REASON_PRESETS.map(preset => (
              <option key={preset} value={preset}>
                {language === "en"
                  ? REASON_LABELS_EN[preset] || preset
                  : preset}
              </option>
            ))}
            <option value={SALE_VOID_CUSTOM_REASON}>
              {text("سبب آخر — كتابة يدوية", "Other reason — enter manually")}
            </option>
          </select>
          {selectedReason === SALE_VOID_CUSTOM_REASON && (
            <div className="space-y-2">
              <label
                htmlFor={customReasonId}
                className="block text-base font-semibold"
              >
                {text("اكتب السبب المخصص", "Enter the custom reason")}
              </label>
              <Textarea
                id={customReasonId}
                value={customReason}
                dir="auto"
                onChange={event => {
                  setCustomReason(event.target.value);
                  if (error) setError("");
                }}
                maxLength={MAX_REASON_LENGTH}
                rows={4}
                autoFocus
                disabled={isSubmitting}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? errorId : undefined}
                placeholder={text(
                  "اكتب سبب الإلغاء بالتفصيل",
                  "Describe the cancellation reason"
                )}
                className="min-h-28 resize-none rounded-xl text-base leading-7"
              />
            </div>
          )}
          <div className="flex items-start justify-between gap-3 text-base">
            <span
              id={errorId}
              role={error ? "alert" : undefined}
              className="milon-v8-status--danger break-words font-medium"
            >
              {error}
            </span>
            {selectedReason === SALE_VOID_CUSTOM_REASON && (
              <span
                className="milon-v8-muted shrink-0"
                aria-label={text(
                  uiCopy`${customReason.length} من ${MAX_REASON_LENGTH} حرف`,
                  `${customReason.length} of ${MAX_REASON_LENGTH} characters`
                )}
              >
                <bdi dir="ltr">
                  {customReason.length}/{MAX_REASON_LENGTH}
                </bdi>
              </span>
            )}
          </div>
        </div>
        <AlertDialogFooter className="milon-v8-dialog-footer grid grid-cols-2 gap-3 sm:grid-cols-2 sm:space-x-0">
          <AlertDialogCancel
            disabled={isSubmitting}
            className="m-0 min-h-12 rounded-xl text-base font-semibold"
          >
            {text("رجوع", "Back")}
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={isSubmitting}
            onClick={handleConfirm}
            className="min-h-12 rounded-xl text-base font-semibold"
          >
            {isSubmitting && (
              <Spinner className="h-4 w-4" aria-hidden="true" />
            )}
            {isSubmitting
              ? text("جارٍ الإلغاء…", "Voiding…")
              : text("تأكيد الإلغاء", "Confirm void")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
