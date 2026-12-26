import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { normalizeCashInput } from "@/lib/cashCount";
import type { useCashRegisterData } from "./useCashRegisterData";
import type { useCashRegisterWorkflow } from "./useCashRegisterWorkflow";

type Props = { staleNextStep: string } & Pick<
  ReturnType<typeof useCashRegisterWorkflow>,
  | "withdrawIQD"
  | "setWithdrawIQD"
  | "withdrawUSD"
  | "setWithdrawUSD"
  | "withdrawDesc"
  | "setWithdrawDesc"
  | "showWithdraw"
  | "setShowWithdraw"
  | "withdrawMutation"
  | "withdrawAmountIQD"
  | "withdrawAmountUSD"
  | "withdrawValid"
> &
  Pick<ReturnType<typeof useCashRegisterData>, "isStale" | "canPostCash"> & {
    canPostCash: boolean;
    isStale: boolean;
    isRtl: boolean;
    text: (ar: string, en: string) => string;
  };
export function CashWithdrawDialog({
  withdrawIQD,
  setWithdrawIQD,
  withdrawUSD,
  setWithdrawUSD,
  withdrawDesc,
  setWithdrawDesc,
  showWithdraw,
  setShowWithdraw,
  withdrawMutation,
  withdrawAmountIQD,
  withdrawAmountUSD,
  withdrawValid,
  isStale,
  canPostCash,
  isRtl,
  text,
  staleNextStep,
}: Props) {
  return (
    <Dialog open={showWithdraw} onOpenChange={open => { if (!withdrawMutation.isPending) setShowWithdraw(open); }}>
        <DialogContent className="pearl-cash-dialog" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader className="text-start">
            <DialogTitle>{text("سحب نقد من القاصة", "Withdraw cash from till")}</DialogTitle>
            <DialogDescription>
              {text(
                "أي نقد يخرج من المحل خارج البيع والمصروفات المسجّلة (سحب المالك، إيداع بنكي…).",
                "Cash leaving the store outside sales and recorded expenses (owner withdrawal, bank deposit…)."
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            {isStale ? <p role="alert" className="milon-v8-status--danger">{staleNextStep}</p> : null}
            <div>
              <label htmlFor="wd-iqd" className="mb-1 block text-sm font-bold">
                {text("المبلغ (IQD)", "Amount (IQD)")}
              </label>
              <Input
                inputMode="numeric"
                value={withdrawIQD}
                disabled={withdrawMutation.isPending}
                aria-describedby="wd-help"
                aria-invalid={!Number.isFinite(withdrawAmountIQD)}
                onChange={e => setWithdrawIQD(normalizeCashInput(e.target.value))}
                placeholder="0"
                id="wd-iqd"
                name="wd-iqd"
                dir="ltr"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <div>
              <label htmlFor="wd-usd" className="mb-1 block text-sm font-bold">
                {text("المبلغ (USD)", "Amount (USD)")}
              </label>
              <Input
                inputMode="decimal"
                value={withdrawUSD}
                disabled={withdrawMutation.isPending}
                aria-describedby="wd-help"
                aria-invalid={!Number.isFinite(withdrawAmountUSD)}
                onChange={e => setWithdrawUSD(normalizeCashInput(e.target.value))}
                placeholder="0"
                id="wd-usd"
                name="wd-usd"
                dir="ltr"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <div>
              <label htmlFor="wd-desc" className="mb-1 block text-sm font-bold">
                {text("السبب *", "Reason *")}
              </label>
              <Input
                value={withdrawDesc}
                disabled={withdrawMutation.isPending}
                aria-describedby="wd-help"
                aria-invalid={withdrawDesc.length > 0 && withdrawDesc.trim().length < 3}
                onChange={e => setWithdrawDesc(e.target.value)}
                placeholder={text("سبب السحب", "Withdrawal reason")}
                id="wd-desc"
                name="wd-desc"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <p id="wd-help" className="milon-v8-muted">{text("أدخل مبلغاً موجباً في إحدى العملتين وسبباً من 3 أحرف على الأقل. IQD عدد صحيح، وUSD حتى منزلتين.", "Enter a positive amount in either currency and a reason of at least 3 characters. IQD is a whole number; USD allows up to two decimal places.")}</p>
            {withdrawMutation.error ? <p role="alert" className="milon-v8-status--danger">{withdrawMutation.error.message}</p> : null}
            <Button
              className="w-full !border-[var(--pearl-cash-danger)] !bg-[var(--pearl-cash-danger)] !text-white hover:!bg-[var(--pearl-cash-danger)]"
              onClick={() =>
                withdrawMutation.mutate({
                  amountIQD: withdrawAmountIQD || 0,
                  amountUSD: withdrawAmountUSD || 0,
                  description: withdrawDesc.trim(),
                })
              }
              disabled={!canPostCash || withdrawMutation.isPending || !withdrawValid}
            >
              {withdrawMutation.isPending
                ? text("جارٍ السحب...", "Withdrawing...")
                : text("تأكيد السحب", "Confirm withdrawal")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
  );
}
