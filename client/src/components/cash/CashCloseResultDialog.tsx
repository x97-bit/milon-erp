import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeDifference } from "@/lib/cashCount";
import { ListChecks } from "lucide-react";
import type { useCashRegisterData } from "./useCashRegisterData";
import type { useCashRegisterWorkflow } from "./useCashRegisterWorkflow";

type Props = Pick<
  ReturnType<typeof useCashRegisterWorkflow>,
  "closeResult" | "setCloseResult"
> & {
  isRtl: boolean;
  text: (ar: string, en: string) => string;
  displayDifference: (value: string) => string;
  resultHidden: boolean;
  resultTone: "match" | "short" | "over";
};
export function CashCloseResultDialog({
  closeResult,
  setCloseResult,
  isRtl,
  text,
  displayDifference,
  resultHidden,
  resultTone,
}: Props) {
  const uiCopy = useDisplayCopy();
  return (
    <Dialog
        open={Boolean(closeResult)}
        onOpenChange={open => {
          if (!open) setCloseResult(null);
        }}
      >
        <DialogContent
          className="pearl-cash-dialog pearl-cash-result-dialog"
          dir={isRtl ? "rtl" : "ltr"}
          data-testid="cash-close-result"
        >
          <DialogHeader className="text-start">
            <DialogTitle className="flex items-center gap-2">
              <ListChecks className="h-5 w-5 text-[var(--pearl-cash-ink)]" aria-hidden="true" />
              {text("نتيجة إغلاق قاصة", "Till close result")} {closeResult ? formatDate(closeResult.sessionDate) : ""}
            </DialogTitle>
            <DialogDescription>
              {text("تم الإغلاق وحُفظ العدّ في السجل.", "The till is closed and the count is saved in the record.")}
            </DialogDescription>
          </DialogHeader>
          {closeResult ? (
            <div className="space-y-3">
              <div className="milon-v8-scroll overflow-x-auto border border-[var(--pearl-cash-line)]" role="region" tabIndex={0} aria-label={text("مراجعة نتيجة إغلاق القاصة بالعملتين", "Review till close result in both currencies")}>
              <div role="table" aria-label={text("نتيجة إغلاق القاصة", "Till close result")} className="min-w-[28rem]">
                <div role="row" className="grid grid-cols-3 bg-[var(--pearl-cash-ground)] px-3 py-2 text-xs font-extrabold text-[var(--pearl-cash-muted)]">
                  <span role="columnheader">{text("البند", "Item")}</span>
                  <span role="columnheader" className="text-center">IQD</span>
                  <span role="columnheader" className="text-center">USD</span>
                </div>
                {(() => {
                  const rows: Array<readonly [string, number, number]> = [
                    ["المعدود", closeResult.actualIQD, closeResult.actualUSD],
                  ];
                  if (!resultHidden) {
                    rows.push(["المتوقع", closeResult.expectedIQD ?? 0, closeResult.expectedUSD ?? 0]);
                    rows.push(["الفرق", closeResult.differenceIQD ?? 0, closeResult.differenceUSD ?? 0]);
                  }
                  return rows;
                })().map(([label, iqd, usd]) => (
                  <div
                    key={label}
                    role="row"
                    className="grid grid-cols-3 items-center border-t border-[var(--pearl-cash-line)] px-3 py-2 text-sm"
                  >
                    <span role="rowheader" className="font-bold">
                      {text(label, label === "المعدود" ? "Counted" : label === "المتوقع" ? "Expected" : "Difference")}
                    </span>
                    <span role="cell" className="counter-num break-words text-center">
                      {label === "الفرق" && iqd > 0 ? "+" : ""}
                      {Math.round(iqd).toLocaleString("en-US")}
                    </span>
                    <span role="cell" className="counter-num break-words text-center">
                      {label === "الفرق" && usd > 0 ? "+" : ""}
                      {(Math.round(usd * 100) / 100).toLocaleString("en-US")}
                    </span>
                  </div>
                ))}
              </div>
              </div>
              {resultHidden ? (
                <p
                  role="status"
                  data-testid="cash-close-result-hidden"
                  className="border border-[var(--pearl-cash-ink)] bg-[var(--pearl-cash-ground)] px-3 py-2 text-sm font-bold"
                >
                  {text(
                    "حُفظ عدّك. يراجع صاحب المتجر المطابقة، ويصله تنبيه تلقائي بأي عجز أو فائض.",
                    "Your count is saved. The store owner reviews reconciliation and receives automatic shortage or surplus alerts."
                  )}
                </p>
              ) : (
                <p
                  role="status"
                  className={`border px-3 py-2 text-sm font-bold ${resultTone === "match" ? "border-[var(--pearl-cash-success)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]" : resultTone === "over" ? "border-[var(--pearl-cash-ink)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-ink)]" : "border-[var(--pearl-cash-danger)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]"}`}
                >
                  {resultTone === "match"
                    ? text("متطابق: العدّ يساوي المتوقع.", "Matched: counted cash equals the expected amount.")
                    : text(
                        uiCopy`${describeDifference({ iqd: closeResult.differenceIQD ?? 0, usd: closeResult.differenceUSD ?? 0 })}. وصل تنبيه بالفرق إلى صاحب المتجر.`,
                        `${displayDifference(describeDifference({ iqd: closeResult.differenceIQD ?? 0, usd: closeResult.differenceUSD ?? 0 }))}. The store owner was notified of the difference.`
                      )}
                </p>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button className="counter-action-primary w-full" onClick={() => setCloseResult(null)}>
              {text("تم", "Done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}
