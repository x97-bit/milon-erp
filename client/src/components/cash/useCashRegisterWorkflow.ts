import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  emptyCashCount,
  cashCountTotals,
  openingGap,
  cashCountNote,
  parseCashInput,
  type CashCount,
} from "@/lib/cashCount";
import type { useCashRegisterData } from "./useCashRegisterData";

type CloseResult = {
  sessionDate: string;
  actualIQD: number;
  actualUSD: number;
  // null when the server hides balances from a till operator (blind close).
  expectedIQD: number | null;
  expectedUSD: number | null;
  differenceIQD: number | null;
  differenceUSD: number | null;
};

type Props = Pick<
  ReturnType<typeof useCashRegisterData>,
  "lastClose" | "sessionRefreshing" | "sessionError" | "currentSession"
> & { canOperate: boolean; text: (ar: string, en: string) => string };
/** Each draft resets only on its own server success. Dismiss and rejection retain it. */
export function useCashRegisterWorkflow({
  lastClose,
  sessionRefreshing,
  sessionError,
  currentSession,
  canOperate,
  text,
}: Props) {
  const utils = trpc.useUtils();
  // Open
  const [showOpen, setShowOpen] = useState(false);
  const [openCount, setOpenCount] = useState<CashCount>(() => emptyCashCount());
  const [openNotes, setOpenNotes] = useState("");
  const openResult = cashCountTotals(openCount);
  const gap =
    openResult.touched && !openResult.error
      ? openingGap(openResult, lastClose)
      : null;
  const openNeedsReason = Boolean(gap) && openNotes.trim().length < 3;

  // Close (count first, result after)
  const [showClose, setShowClose] = useState(false);
  const [closeCount, setCloseCount] = useState<CashCount>(() =>
    emptyCashCount()
  );
  const [closeNotes, setCloseNotes] = useState("");
  const [closeConfirmed, setCloseConfirmed] = useState(false);
  const [closeResult, setCloseResult] = useState<CloseResult | null>(null);
  const closeTotals = cashCountTotals(closeCount);

  // Keep each cash operation's draft independent when its dialog is dismissed.
  const [txnIQD, setTxnIQD] = useState("");
  const [txnUSD, setTxnUSD] = useState("");
  const [txnDesc, setTxnDesc] = useState("");
  const [withdrawIQD, setWithdrawIQD] = useState("");
  const [withdrawUSD, setWithdrawUSD] = useState("");
  const [withdrawDesc, setWithdrawDesc] = useState("");
  const [showDeposit, setShowDeposit] = useState(false);
  const [showWithdraw, setShowWithdraw] = useState(false);

  const resetOpen = () => {
    setOpenCount(emptyCashCount());
    setOpenNotes("");
  };
  const resetClose = () => {
    setCloseCount(emptyCashCount());
    setCloseNotes("");
    setCloseConfirmed(false);
  };

  const openMutation = trpc.cashRegister.openSession.useMutation({
    onSuccess: () => {
      toast.success(
        text(
          "تم فتح قاصة اليوم؛ يمكن الآن تسجيل المبيعات",
          "Today's till is open; sales can now be recorded"
        )
      );
      utils.cashRegister.invalidate();
      setShowOpen(false);
      resetOpen();
    },
    onError: e => toast.error(e.message),
  });

  const closeMutation = trpc.cashRegister.closeSession.useMutation({
    onSuccess: result => {
      utils.cashRegister.invalidate();
      setShowClose(false);
      resetClose();
      setCloseResult({
        sessionDate: result.sessionDate,
        expectedIQD: result.expectedIQD,
        expectedUSD: result.expectedUSD,
        actualIQD: result.actualIQD,
        actualUSD: result.actualUSD,
        differenceIQD: result.differenceIQD,
        differenceUSD: result.differenceUSD,
      });
    },
    onError: e => toast.error(e.message),
  });

  const depositMutation = trpc.cashRegister.deposit.useMutation({
    onSuccess: () => {
      toast.success(text("تم تسجيل الإيداع", "Deposit recorded"));
      utils.cashRegister.invalidate();
      setShowDeposit(false);
      setTxnIQD("");
      setTxnUSD("");
      setTxnDesc("");
    },
    onError: e => toast.error(e.message),
  });

  const withdrawMutation = trpc.cashRegister.withdraw.useMutation({
    onSuccess: () => {
      toast.success(text("تم تسجيل السحب", "Withdrawal recorded"));
      utils.cashRegister.invalidate();
      setShowWithdraw(false);
      setWithdrawIQD("");
      setWithdrawUSD("");
      setWithdrawDesc("");
    },
    onError: e => toast.error(e.message),
  });

  const submitOpen = () => {
    if (
      sessionRefreshing ||
      sessionError ||
      !canOperate ||
      currentSession ||
      openMutation.isPending
    )
      return;
    if (openResult.error) {
      toast.error(openResult.error);
      return;
    }
    if (!openResult.touched) {
      toast.error(
        text(
          "عُدّ النقد الموجود وأدخله، حتى لو كان صفراً",
          "Count and enter the cash present, even if it is zero"
        )
      );
      return;
    }
    if (openNeedsReason) {
      toast.error(
        text(
          "الرصيد الافتتاحي يختلف عن آخر إغلاق؛ اكتب السبب",
          "Opening cash differs from the previous close; enter a reason"
        )
      );
      return;
    }
    openMutation.mutate({
      openingBalanceIQD: openResult.iqd,
      openingBalanceUSD: openResult.usd,
      notes: cashCountNote("فتح", openResult, openNotes),
    });
  };

  const submitClose = () => {
    if (
      sessionRefreshing ||
      sessionError ||
      !canOperate ||
      !currentSession ||
      closeMutation.isPending
    )
      return;
    if (closeTotals.error) {
      toast.error(closeTotals.error);
      return;
    }
    if (!closeTotals.touched) {
      toast.error(
        text(
          "عُدّ النقد الموجود وأدخله قبل الإغلاق",
          "Count and enter the cash present before closing"
        )
      );
      return;
    }
    if (!closeConfirmed) {
      toast.error(
        text(
          "أكّد أن العدّ تم ورقةً ورقة",
          "Confirm that cash was counted note by note"
        )
      );
      return;
    }
    closeMutation.mutate({
      closingBalanceIQD: closeTotals.iqd,
      closingBalanceUSD: closeTotals.usd,
      notes: cashCountNote("إغلاق", closeTotals, closeNotes),
    });
  };

  const txnAmountIQD = parseCashInput(txnIQD, "IQD") ?? NaN;
  const txnAmountUSD = parseCashInput(txnUSD, "USD") ?? NaN;
  const txnValid =
    Number.isFinite(txnAmountIQD) &&
    Number.isFinite(txnAmountUSD) &&
    (txnAmountIQD > 0 || txnAmountUSD > 0) &&
    txnDesc.trim().length >= 3;

  const withdrawAmountIQD = parseCashInput(withdrawIQD, "IQD") ?? NaN;
  const withdrawAmountUSD = parseCashInput(withdrawUSD, "USD") ?? NaN;
  const withdrawValid =
    Number.isFinite(withdrawAmountIQD) &&
    Number.isFinite(withdrawAmountUSD) &&
    (withdrawAmountIQD > 0 || withdrawAmountUSD > 0) &&
    withdrawDesc.trim().length >= 3;

  return {
    showOpen,
    setShowOpen,
    openCount,
    setOpenCount,
    openNotes,
    setOpenNotes,
    openResult,
    gap,
    openNeedsReason,
    showClose,
    setShowClose,
    closeCount,
    setCloseCount,
    closeNotes,
    setCloseNotes,
    closeConfirmed,
    setCloseConfirmed,
    closeResult,
    setCloseResult,
    closeTotals,
    txnIQD,
    setTxnIQD,
    txnUSD,
    setTxnUSD,
    txnDesc,
    setTxnDesc,
    withdrawIQD,
    setWithdrawIQD,
    withdrawUSD,
    setWithdrawUSD,
    withdrawDesc,
    setWithdrawDesc,
    showDeposit,
    setShowDeposit,
    showWithdraw,
    setShowWithdraw,
    resetOpen,
    resetClose,
    openMutation,
    closeMutation,
    depositMutation,
    withdrawMutation,
    submitOpen,
    submitClose,
    txnAmountIQD,
    txnAmountUSD,
    txnValid,
    withdrawAmountIQD,
    withdrawAmountUSD,
    withdrawValid,
  };
}
