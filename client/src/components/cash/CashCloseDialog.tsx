import { useDisplayCopy } from "@/lib/displayCopy";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CashCountFields } from "@/components/cash/CashCountFields";
import { formatIqd, formatUsd } from "@/lib/cashCount";
import type { useCashRegisterData } from "./useCashRegisterData";
import type { useCashRegisterWorkflow } from "./useCashRegisterWorkflow";

type Props = { operatorOnly: boolean } & Pick<
  ReturnType<typeof useCashRegisterWorkflow>,
  | "showClose"
  | "setShowClose"
  | "closeCount"
  | "setCloseCount"
  | "closeNotes"
  | "setCloseNotes"
  | "closeConfirmed"
  | "setCloseConfirmed"
  | "closeTotals"
  | "resetClose"
  | "closeMutation"
  | "submitClose"
> &
  Pick<
    ReturnType<typeof useCashRegisterData>,
    "sessionRefreshing" | "sessionError" | "currentSession" | "isStale"
  > & {
    isStale: boolean;
    isRtl: boolean;
    text: (ar: string, en: string) => string;
  };
export function CashCloseDialog({
  showClose,
  setShowClose,
  closeCount,
  setCloseCount,
  closeNotes,
  setCloseNotes,
  closeConfirmed,
  setCloseConfirmed,
  closeTotals,
  resetClose,
  closeMutation,
  submitClose,
  sessionRefreshing,
  sessionError,
  currentSession,
  isStale,
  isRtl,
  text,
  operatorOnly,
}: Props) {
  const uiCopy = useDisplayCopy();
  return (
    <Dialog
        open={showClose}
        onOpenChange={open => {
          if (closeMutation.isPending) return;
          setShowClose(open);
          if (!open) resetClose();
        }}
      >
        <DialogContent className="pearl-cash-dialog pearl-cash-count-dialog" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader className="pearl-cash-dialog-header">
            <DialogTitle>
              {isStale
                ? text(
                    uiCopy`إغلاق قاصة يوم ${currentSession?.sessionDate ?? uiCopy("سابق")}`,
                    `Close till for ${currentSession?.sessionDate ?? "earlier day"}`
                  )
                : text("إغلاق القاصة", "Close till")}
            </DialogTitle>
            <DialogDescription>
              {operatorOnly
                ? text(
                    "عُدّ النقد الموجود الآن وأدخله كما هو. يُحفظ عدّك ويراجع صاحب المتجر المطابقة.",
                    "Count the cash physically present and enter it as it is. Your count is saved and the store owner reviews reconciliation."
                  )
                : text(
                    "عُدّ النقد الموجود الآن قبل أي شيء. يظهر الرصيد المتوقع والفرق بعد تأكيد العدّ.",
                    "Count the cash physically present first. Expected balance and difference appear only after confirming the count."
                  )}
            </DialogDescription>
          </DialogHeader>
          <div className="pearl-cash-dialog-body milon-v8-dialog-body">
            <CashCountFields
              idPrefix="close"
              count={closeCount}
              onChange={setCloseCount}
              disabled={closeMutation.isPending}
            />
            <div>
              <label htmlFor="close-notes" className="mb-1 block text-sm font-bold">
                {text("ملاحظات", "Notes")}
              </label>
              <Textarea
                id="close-notes"
                name="close-notes"
                rows={2}
                value={closeNotes}
                disabled={closeMutation.isPending}
                onChange={e => setCloseNotes(e.target.value)}
                placeholder={text(
                  "اختيارية؛ اكتب هنا سبب أي فرق تعرفه",
                  "Optional; record any known reason for a discrepancy"
                )}
                className="rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <label className="pearl-cash-count-confirm">
              <input
                type="checkbox"
                className="pearl-cash-confirm-checkbox"
                checked={closeConfirmed}
                disabled={closeMutation.isPending}
                onChange={e => setCloseConfirmed(e.target.checked)}
              />
              <span>
                {text(
                  "عددتُ النقد ورقةً ورقة، والمبلغ المدخل هو الموجود فعلاً.",
                  "I counted the cash note by note, and the entered amount is physically present."
                )}
              </span>
            </label>
            {closeMutation.error ? <p role="alert" className="milon-v8-status--danger">{closeMutation.error.message}</p> : null}
          </div>
          <DialogFooter className="pearl-cash-dialog-footer milon-v8-dialog-footer">
            <div className="w-full min-w-0" aria-label={text("العدّ المراد حفظه", "Count to be saved")}>
              <p className="milon-v8-muted">{text("العدّ المراد حفظه", "Count to be saved")}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <bdi dir="ltr" className="milon-v8-number font-bold">{formatIqd(closeTotals.iqd)}</bdi>
                <bdi dir="ltr" className="milon-v8-number font-bold">{formatUsd(closeTotals.usd)}</bdi>
              </div>
            </div>
            <Button
              className="w-full !border-[var(--pearl-cash-danger)] !bg-[var(--pearl-cash-danger)] !text-white hover:!bg-[var(--pearl-cash-danger)]"
              variant="destructive"
              onClick={submitClose}
              disabled={sessionRefreshing || sessionError || !currentSession || closeMutation.isPending || Boolean(closeTotals.error) || !closeConfirmed}
            >
              {closeMutation.isPending
                ? text("جارٍ الإغلاق...", "Closing...")
                : text("تأكيد العدّ وإغلاق القاصة", "Confirm count and close till")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}
