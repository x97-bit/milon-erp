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
import { describeDifference, formatIqd, formatUsd } from "@/lib/cashCount";
import type { useCashRegisterData } from "./useCashRegisterData";
import type { useCashRegisterWorkflow } from "./useCashRegisterWorkflow";

const OPENING_GAP_REASONS = [
  "سحب المالك جزءاً من النقد بعد الإغلاق",
  "إيداع نقد إضافي للفكّة",
  "تحويل النقد إلى البنك",
  "خطأ في عدّ الإغلاق السابق",
] as const;
const OPENING_GAP_REASONS_EN = [
  "Owner withdrew cash after close",
  "Additional cash deposited for change",
  "Cash transferred to the bank",
  "Previous closing count error",
] as const;

type Props = { openingSummary: string | null } & Pick<
  ReturnType<typeof useCashRegisterWorkflow>,
  | "showOpen"
  | "setShowOpen"
  | "openCount"
  | "setOpenCount"
  | "openNotes"
  | "setOpenNotes"
  | "openResult"
  | "gap"
  | "openNeedsReason"
  | "resetOpen"
  | "openMutation"
  | "submitOpen"
> &
  Pick<
    ReturnType<typeof useCashRegisterData>,
    "sessionRefreshing" | "sessionError" | "currentSession" | "today"
  > & {
    isRtl: boolean;
    text: (ar: string, en: string) => string;
    displayDifference: (value: string) => string;
  };
export function CashOpenDialog({
  showOpen,
  setShowOpen,
  openCount,
  setOpenCount,
  openNotes,
  setOpenNotes,
  openResult,
  gap,
  openNeedsReason,
  resetOpen,
  openMutation,
  submitOpen,
  sessionRefreshing,
  sessionError,
  currentSession,
  today,
  isRtl,
  text,
  displayDifference,
  openingSummary,
}: Props) {
  return (
    <Dialog
        open={showOpen}
        onOpenChange={open => {
          if (openMutation.isPending) return;
          setShowOpen(open);
          if (!open) resetOpen();
        }}
      >
        <DialogContent className="pearl-cash-dialog pearl-cash-count-dialog" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader className="pearl-cash-dialog-header">
            <DialogTitle>{text("فتح قاصة اليوم", "Open today's till")}</DialogTitle>
            <DialogDescription>
              {text(
                "عُدّ النقد الموجود في المحل الآن وأدخله. يبدأ البيع بعد الفتح مباشرة.",
                "Count and enter the cash physically present in the store. Sales start after opening."
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="pearl-cash-dialog-body milon-v8-dialog-body">
            {openingSummary ? (
              <p className="border border-[var(--pearl-cash-ink)] bg-[var(--pearl-cash-ground)] px-3 py-2 text-sm">
                {text("آخر إغلاق مسجّل:", "Last recorded closing count:")}{" "}
                <bdi dir="ltr" className="counter-num font-bold">
                  {openingSummary}
                </bdi>
              </p>
            ) : null}
            <CashCountFields
              idPrefix="open"
              count={openCount}
              onChange={setOpenCount}
              disabled={openMutation.isPending}
            />
            {gap ? (
              <div
                role="alert"
                className="border border-[var(--pearl-cash-warning)] bg-[var(--pearl-cash-ground)] p-3 text-sm text-[var(--pearl-cash-ink)]"
              >
                <p className="font-bold">
                  {text("العدّ يختلف عن آخر إغلاق:", "Count differs from previous close:")}{" "}
                  {displayDifference(describeDifference(gap))}
                </p>
                <p className="mt-1 text-xs text-[var(--pearl-cash-muted)]">
                  {text(
                    "النقد يبقى في المحل بين الإغلاق والفتح؛ اكتب سبب الاختلاف (إلزامي).",
                    "Cash remains in the store between close and open; record the reason for the discrepancy (required)."
                  )}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {OPENING_GAP_REASONS.map((reason, index) => (
                    <button
                      key={reason}
                      type="button"
                      disabled={openMutation.isPending}
                      onClick={() => setOpenNotes(reason)}
                      className="min-h-11 border border-[var(--pearl-cash-warning)] bg-[var(--milon-surface)] px-2.5 py-1 text-xs font-bold text-[var(--pearl-cash-ink)] hover:bg-[var(--pearl-cash-ground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pearl-cash-warning)]"
                    >
                      {text(reason, OPENING_GAP_REASONS_EN[index])}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div>
              <label htmlFor="open-notes" className="mb-1 block text-sm font-bold">
                {gap ? text("سبب الاختلاف *", "Discrepancy reason *") : text("ملاحظات", "Notes")}
              </label>
              <Textarea
                id="open-notes"
                name="open-notes"
                rows={2}
                value={openNotes}
                disabled={openMutation.isPending}
                aria-describedby={gap ? "open-reason-help" : undefined}
                aria-invalid={Boolean(gap && openNotes.length > 0 && openNeedsReason)}
                onChange={e => setOpenNotes(e.target.value)}
                placeholder={
                  gap
                    ? text(
                        "مثال: سحب المالك 100,000 بعد إغلاق الأمس",
                        "Example: the owner withdrew 100,000 after yesterday’s close"
                      )
                    : text("ملاحظات اختيارية", "Optional notes")
                }
                className="rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
              {gap ? <p id="open-reason-help" className="milon-v8-muted mt-2">{text("اكتب سبباً من 3 أحرف على الأقل.", "Enter a reason of at least 3 characters.")}</p> : null}
            </div>
            {openMutation.error ? <p role="alert" className="milon-v8-status--danger">{openMutation.error.message}</p> : null}
          </div>
          <DialogFooter className="pearl-cash-dialog-footer milon-v8-dialog-footer">
            <div className="w-full min-w-0" aria-label={text("العدّ المراد حفظه", "Count to be saved")}>
              <p className="milon-v8-muted">{text("العدّ المراد حفظه", "Count to be saved")}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <bdi dir="ltr" className="milon-v8-number font-bold">{formatIqd(openResult.iqd)}</bdi>
                <bdi dir="ltr" className="milon-v8-number font-bold">{formatUsd(openResult.usd)}</bdi>
              </div>
            </div>
            <Button
              className="counter-action-primary w-full"
              onClick={submitOpen}
              disabled={sessionRefreshing || sessionError || Boolean(currentSession) || openMutation.isPending || Boolean(openResult.error) || openNeedsReason}
            >
              {openMutation.isPending
                ? text("جارٍ الفتح...", "Opening...")
                : text("فتح القاصة بـ IQD / USD", "Open till with IQD / USD")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}
