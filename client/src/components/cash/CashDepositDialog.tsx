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
  | "txnIQD"
  | "setTxnIQD"
  | "txnUSD"
  | "setTxnUSD"
  | "txnDesc"
  | "setTxnDesc"
  | "showDeposit"
  | "setShowDeposit"
  | "depositMutation"
  | "txnAmountIQD"
  | "txnAmountUSD"
  | "txnValid"
> &
  Pick<ReturnType<typeof useCashRegisterData>, "isStale" | "canPostCash"> & {
    canPostCash: boolean;
    isStale: boolean;
    isRtl: boolean;
    text: (ar: string, en: string) => string;
  };
export function CashDepositDialog({
  txnIQD,
  setTxnIQD,
  txnUSD,
  setTxnUSD,
  txnDesc,
  setTxnDesc,
  showDeposit,
  setShowDeposit,
  depositMutation,
  txnAmountIQD,
  txnAmountUSD,
  txnValid,
  isStale,
  canPostCash,
  isRtl,
  text,
  staleNextStep,
}: Props) {
  return (
    <Dialog open={showDeposit} onOpenChange={open => { if (!depositMutation.isPending) setShowDeposit(open); }}>
        <DialogContent className="pearl-cash-dialog" dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader className="text-start">
            <DialogTitle>{text("إيداع نقد في القاصة", "Deposit cash in till")}</DialogTitle>
            <DialogDescription>
              {text(
                "أي نقد يدخل المحل خارج البيع (فكّة، إيداع من المالك…).",
                "Cash entering the store outside sales (change, owner deposit…)."
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            {isStale ? <p role="alert" className="milon-v8-status--danger">{staleNextStep}</p> : null}
            <div>
              <label htmlFor="dep-iqd" className="mb-1 block text-sm font-bold">
                {text("المبلغ (IQD)", "Amount (IQD)")}
              </label>
              <Input
                inputMode="numeric"
                value={txnIQD}
                disabled={depositMutation.isPending}
                aria-describedby="dep-help"
                aria-invalid={!Number.isFinite(txnAmountIQD)}
                onChange={e => setTxnIQD(normalizeCashInput(e.target.value))}
                placeholder="0"
                id="dep-iqd"
                name="dep-iqd"
                dir="ltr"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <div>
              <label htmlFor="dep-usd" className="mb-1 block text-sm font-bold">
                {text("المبلغ (USD)", "Amount (USD)")}
              </label>
              <Input
                inputMode="decimal"
                value={txnUSD}
                disabled={depositMutation.isPending}
                aria-describedby="dep-help"
                aria-invalid={!Number.isFinite(txnAmountUSD)}
                onChange={e => setTxnUSD(normalizeCashInput(e.target.value))}
                placeholder="0"
                id="dep-usd"
                name="dep-usd"
                dir="ltr"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <div>
              <label htmlFor="dep-desc" className="mb-1 block text-sm font-bold">
                {text("السبب *", "Reason *")}
              </label>
              <Input
                value={txnDesc}
                disabled={depositMutation.isPending}
                aria-describedby="dep-help"
                aria-invalid={txnDesc.length > 0 && txnDesc.trim().length < 3}
                onChange={e => setTxnDesc(e.target.value)}
                placeholder={text("سبب الإيداع", "Deposit reason")}
                id="dep-desc"
                name="dep-desc"
                className="h-11 rounded-lg border-[var(--pearl-cash-line)] text-base"
              />
            </div>
            <p id="dep-help" className="milon-v8-muted">{text("أدخل مبلغاً موجباً في إحدى العملتين وسبباً من 3 أحرف على الأقل. IQD عدد صحيح، وUSD حتى منزلتين.", "Enter a positive amount in either currency and a reason of at least 3 characters. IQD is a whole number; USD allows up to two decimal places.")}</p>
            {depositMutation.error ? <p role="alert" className="milon-v8-status--danger">{depositMutation.error.message}</p> : null}
            <Button
              className="counter-action-primary w-full"
              onClick={() =>
                depositMutation.mutate({
                  amountIQD: txnAmountIQD || 0,
                  amountUSD: txnAmountUSD || 0,
                  description: txnDesc.trim(),
                })
              }
              disabled={!canPostCash || depositMutation.isPending || !txnValid}
            >
              {depositMutation.isPending
                ? text("جارٍ الإيداع...", "Depositing...")
                : text("تأكيد الإيداع", "Confirm deposit")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
  );
}
