import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { businessDate } from "@shared/businessDate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { CashCountFields } from "@/components/cash/CashCountFields";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-07-cash.css";
import {
  cashCountNote,
  cashCountTotals,
  describeDifference,
  emptyCashCount,
  formatBaghdadTime,
  formatIqd,
  formatUsd,
  openingGap,
  type CashCount,
} from "@/lib/cashCount";
import { toast } from "sonner";
import {
  Wallet,
  DollarSign,
  ArrowDownCircle,
  ArrowUpCircle,
  Lock,
  Unlock,
  Clock,
  TrendingUp,
  TrendingDown,
  History,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  ListChecks,
} from "lucide-react";

const TXN_TYPE_LABELS: Record<string, string> = {
  sale: "مبيعات",
  sale_down_payment: "دفعة مقدمة لفاتورة جزئية",
  sale_void: "إلغاء بيع",
  sale_refund: "رد غير نقدي لعميل",
  void: "إلغاء",
  return: "مرتجع",
  return_refund: "استرداد مرتجع",
  exchange_adjustment: "فرق استبدال",
  expense: "مصروف",
  supplier_payment: "دفعة مورد",
  supplier_payment_reversal: "عكس دفعة مورد",
  debt_collection: "تحصيل دين",
  debt_collection_reversal: "عكس تحصيل دين",
  debt_repayment: "سداد دين علينا",
  debt_repayment_reversal: "عكس سداد دين علينا",
  installment_collection: "تحصيل قسط",
  delivery_settlement: "تسوية توصيل",
  delivery_settlement_reversal: "عكس تسوية توصيل",
  settlement: "تسوية",
  maintenance_collection: "تحصيل صيانة",
  maintenance_part_deposit: "عربون قطعة صيانة",
  maintenance_part_deposit_refund: "استرداد عربون قطعة",
  payroll_payment: "صرف راتب",
  advance_repayment: "سداد قسط سلفة",
  payroll_payment_reversal: "عكس صرف راتب",
  warranty_refund: "استرداد ضمان",
  deposit: "إيداع",
  deposit_reversal: "عكس إيداع",
  withdrawal: "سحب",
  adjustment: "تسوية",
};

const OPENING_GAP_REASONS = [
  "سحب المالك جزءاً من النقد بعد الإغلاق",
  "إيداع نقد إضافي للفكّة",
  "تحويل النقد إلى البنك",
  "خطأ في عدّ الإغلاق السابق",
] as const;

const STAFF_RULES = [
  "لا بيع قبل فتح قاصة اليوم؛ النظام يمنع أي بيع والقاصة مغلقة أو مفتوحة من يوم سابق.",
  "عند الفتح والإغلاق: عُدّ النقد ورقةً ورقة وأدخل العدد كما هو، دون تقريب.",
  "عند الإغلاق تُدخل العدّ أولاً؛ الرصيد المتوقع يظهر بعد التأكيد حتى يكون العدّ مستقلاً.",
  "أي مبلغ يدخل أو يخرج من النقد خارج البيع يُسجَّل فوراً كإيداع أو سحب مع السبب.",
  "الدفع الإلكتروني يحتاج رقم الحوالة أو المرجع، ولا يُسجَّل نقد كدفع إلكتروني.",
  "أي عجز أو فائض يُكتب سببه، ويصل تنبيه به إلى صاحب المتجر تلقائياً.",
  "تُغلق القاصة في نهاية كل يوم عمل؛ لا تُترك مفتوحة لليوم التالي.",
] as const;

// A till operator never sees balances, so its rules speak only about counting.
const OPERATOR_STAFF_RULES = [
  STAFF_RULES[0],
  STAFF_RULES[1],
  "عند الإغلاق تُدخل العدّ كما هو؛ يراجع صاحب المتجر المطابقة بعد الإغلاق.",
  "أي مبلغ يدخل أو يخرج من النقد خارج البيع يبلَّغ به صاحب المتجر ليسجّله كإيداع أو سحب.",
  STAFF_RULES[4],
  "اكتب في ملاحظات الإغلاق سبب أي اختلاف تعرفه؛ يصل تنبيه بأي عجز أو فائض إلى صاحب المتجر تلقائياً.",
  STAFF_RULES[6],
] as const;

const TXN_TYPE_LABELS_EN: Record<string, string> = {
  sale: "Sale",
  sale_down_payment: "Partial-sale down payment",
  sale_void: "Sale void",
  sale_refund: "Non-cash customer refund",
  void: "Void",
  return: "Return",
  return_refund: "Return refund",
  exchange_adjustment: "Exchange difference",
  expense: "Expense",
  supplier_payment: "Supplier payment",
  supplier_payment_reversal: "Supplier payment reversal",
  debt_collection: "Debt collection",
  debt_collection_reversal: "Debt collection reversal",
  debt_repayment: "Debt repayment",
  debt_repayment_reversal: "Debt repayment reversal",
  installment_collection: "Installment collection",
  delivery_settlement: "Delivery settlement",
  delivery_settlement_reversal: "Delivery settlement reversal",
  settlement: "Settlement",
  maintenance_collection: "Maintenance collection",
  maintenance_part_deposit: "Maintenance part deposit",
  maintenance_part_deposit_refund: "Part deposit refund",
  payroll_payment: "Payroll payment",
  advance_repayment: "Advance installment repayment",
  payroll_payment_reversal: "Payroll payment reversal",
  warranty_refund: "Warranty refund",
  deposit: "Deposit",
  deposit_reversal: "Deposit reversal",
  withdrawal: "Withdrawal",
  adjustment: "Adjustment",
};
const OPENING_GAP_REASONS_EN = [
  "Owner withdrew cash after close",
  "Additional cash deposited for change",
  "Cash transferred to the bank",
  "Previous closing count error",
] as const;
const STAFF_RULES_EN = [
  "No sales before today's till is open; sales are blocked when the till is closed or from an earlier day.",
  "At opening and closing, count cash note by note and enter the exact quantity without rounding.",
  "Enter the closing count first; the expected balance appears after confirmation so the count stays independent.",
  "Record cash entering or leaving outside sales immediately as a deposit or withdrawal with a reason.",
  "Electronic payments need a transfer number or reference; do not record cash as an electronic payment.",
  "Record the reason for any shortage or surplus; the store owner is notified automatically.",
  "Close the till at the end of each working day; do not leave it open overnight.",
] as const;
const OPERATOR_STAFF_RULES_EN = [
  STAFF_RULES_EN[0],
  STAFF_RULES_EN[1],
  "Enter the closing count as it is; the store owner reviews reconciliation after close.",
  "Report cash entering or leaving outside sales to the store owner to record as a deposit or withdrawal.",
  STAFF_RULES_EN[4],
  "Record any known discrepancy reason in closing notes; shortages or surpluses automatically notify the store owner.",
  STAFF_RULES_EN[6],
] as const;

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

function differenceTone(iqd: number, usd: number) {
  if (iqd === 0 && usd === 0) return "match" as const;
  if (iqd < 0 || usd < 0) return "short" as const;
  return "over" as const;
}

export default function CashRegister() {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, locale } = useWorkspaceLanguage();
  const displayDifference = (value: string) =>
    text(
      value,
      value
        .replace(/عجز/g, "Shortage")
        .replace(/فائض/g, "Surplus")
        .replace(/متطابق/g, "Matched")
        .replace(/ و/g, " and ")
    );
  const utils = trpc.useUtils();
  const { isAdmin, permissions } = usePermissions();
  // Deposits/withdrawals and balances need accounting permissions. Opening and
  // closing by count is also open to an employee the owner allowed to operate
  // the till (cashRegisterOperate): that operator sees no balances, movements
  // or history, and closes blind (the server hides expected/difference).
  const canManageCash = isAdmin || Boolean(permissions.accountingManage);
  const canViewBalances = isAdmin || Boolean(permissions.accountingView);
  const canOperate = canManageCash || permissions.cashRegisterOperate === true;
  const operatorOnly = !canViewBalances;
  const fullSessionQuery = trpc.cashRegister.activeSession.useQuery(undefined, {
    enabled: canViewBalances,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const tillStatusQuery = trpc.cashRegister.tillStatus.useQuery(undefined, {
    enabled: operatorOnly,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const sessionQuery = canViewBalances ? fullSessionQuery : tillStatusQuery;
  const { isLoading: sessionLoading, isFetching: sessionRefreshing, isError: sessionError } = sessionQuery;
  const retrySession = () => sessionQuery.refetch();
  const session = canViewBalances ? fullSessionQuery.data : undefined;
  const operatorSession = operatorOnly ? (tillStatusQuery.data?.session ?? null) : null;
  const currentSession = canViewBalances ? (session ?? null) : operatorSession;
  const {
    data: transactions,
    isLoading: transactionsLoading,
    isFetching: transactionsRefreshing,
    isError: transactionsError,
    refetch: retryTransactions,
  } = trpc.cashRegister.transactions.useQuery(undefined, {
    enabled: canViewBalances && !!session && !sessionError,
  });
  const {
    data: history,
    isLoading: historyLoading,
    isFetching: historyRefreshing,
    isError: historyError,
    refetch: retryHistory,
  } = trpc.cashRegister.history.useQuery(undefined, {
    enabled: canViewBalances,
  });
  const closedHistory = history?.filter(entry => entry.status === "closed");
  const lastClosed = closedHistory?.[0] ?? null;
  const operatorLastClose = tillStatusQuery.data?.lastClose ?? null;
  const lastClose = canViewBalances
    ? lastClosed && lastClosed.closingBalanceIQD != null
      ? {
          iqd: Number(lastClosed.closingBalanceIQD) || 0,
          usd: Number(lastClosed.closingBalanceUSD) || 0,
        }
      : null
    : operatorLastClose
      ? { iqd: operatorLastClose.iqd, usd: operatorLastClose.usd }
    : null;

  const today = businessDate();
  const isStale = Boolean(currentSession && currentSession.sessionDate !== today);
  const canPostCash = canManageCash && Boolean(currentSession) && !isStale && !sessionRefreshing && !sessionError;
  const staleNextStep = locale === "ckb"
    ? "پارەی نەقد بژمێرە و قاسەی پێشوو دابخە، پاشان قاسەی ئەمڕۆ بکەرەوە. تا ئەو کاتە هیچ وەرگرتن یان پێدانی پارەی نەقد تۆمار ناکرێت؛ بینین و ژماردن و داخستن بەردەستن."
    : text(
        "عُدّ النقد وأغلق القاصة السابقة، ثم افتح قاصة اليوم. لا قبض أو صرف نقدي جديد قبل ذلك؛ العرض والعدّ والإغلاق متاحة.",
        "Count cash and close the previous till, then open today's till. No new cash receipts or payouts until then; viewing, counting and closing remain available."
      );

  // Open
  const [showOpen, setShowOpen] = useState(false);
  const [openCount, setOpenCount] = useState<CashCount>(() => emptyCashCount());
  const [openNotes, setOpenNotes] = useState("");
  const openResult = cashCountTotals(openCount);
  const gap = openResult.touched && !openResult.error ? openingGap(openResult, lastClose) : null;
  const openNeedsReason = Boolean(gap) && openNotes.trim().length < 3;

  // Close (count first, result after)
  const [showClose, setShowClose] = useState(false);
  const [closeCount, setCloseCount] = useState<CashCount>(() => emptyCashCount());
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
        text("تم فتح قاصة اليوم؛ يمكن الآن تسجيل المبيعات", "Today's till is open; sales can now be recorded")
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
    if (sessionRefreshing || sessionError || !canOperate || currentSession || openMutation.isPending) return;
    if (openResult.error) {
      toast.error(openResult.error);
      return;
    }
    if (!openResult.touched) {
      toast.error(
        text("عُدّ النقد الموجود وأدخله، حتى لو كان صفراً", "Count and enter the cash present, even if it is zero")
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
    if (sessionRefreshing || sessionError || !canOperate || !currentSession || closeMutation.isPending) return;
    if (closeTotals.error) {
      toast.error(closeTotals.error);
      return;
    }
    if (!closeTotals.touched) {
      toast.error(text("عُدّ النقد الموجود وأدخله قبل الإغلاق", "Count and enter the cash present before closing"));
      return;
    }
    if (!closeConfirmed) {
      toast.error(text("أكّد أن العدّ تم ورقةً ورقة", "Confirm that cash was counted note by note"));
      return;
    }
    closeMutation.mutate({
      closingBalanceIQD: closeTotals.iqd,
      closingBalanceUSD: closeTotals.usd,
      notes: cashCountNote("إغلاق", closeTotals, closeNotes),
    });
  };

  const txnAmountIQD = /^\d*$/.test(txnIQD.trim()) ? Number(txnIQD.trim() || 0) : NaN;
  const txnAmountUSD = /^\d*(\.\d{1,2})?$/.test(txnUSD.trim()) ? Number(txnUSD.trim() || 0) : NaN;
  const txnValid =
    Number.isFinite(txnAmountIQD) &&
    Number.isFinite(txnAmountUSD) &&
    (txnAmountIQD > 0 || txnAmountUSD > 0) &&
    txnDesc.trim().length >= 3;

  const withdrawAmountIQD = /^\d*$/.test(withdrawIQD.trim()) ? Number(withdrawIQD.trim() || 0) : NaN;
  const withdrawAmountUSD = /^\d*(\.\d{1,2})?$/.test(withdrawUSD.trim()) ? Number(withdrawUSD.trim() || 0) : NaN;
  const withdrawValid =
    Number.isFinite(withdrawAmountIQD) &&
    Number.isFinite(withdrawAmountUSD) &&
    (withdrawAmountIQD > 0 || withdrawAmountUSD > 0) &&
    withdrawDesc.trim().length >= 3;

  const openingSummary = useMemo(() => {
    if (!lastClose) return null;
    return `${formatIqd(lastClose.iqd)}${lastClose.usd > 0 ? text(uiCopy` و ${formatUsd(lastClose.usd)}`, ` and ${formatUsd(lastClose.usd)}`) : ""}`;
  }, [lastClose, text]);

  const hasOperationDialog = showOpen || showClose || showDeposit || showWithdraw || Boolean(closeResult);
  if (sessionError && !hasOperationDialog)
    return (
      <div data-milon-page="CashRegister" className="min-w-0">
      <CounterPage page="cash-register" className="pearl-cash-workspace milon-v8-page">
        <CounterPageHeader
          eyebrow={text("تشغيل النقد اليومي", "Daily cash operations")}
          icon={Wallet}
          title={text("القاصة", "Cash register")}
          subtitle={text("جلسة النقد اليومية وحالة تشغيل البيع.", "Daily cash session and sales availability.")}
        />
        <CounterPanel title={text("حالة الاتصال بالقاصة", "Till connection status")}>
          <OperationalQueryState
            kind="error"
            title={text("تعذر التحقق من حالة القاصة", "Unable to verify till status")}
            description={text(
              "لم نتمكن من قراءة جلسة القاصة من الخادم. لم تُعرض حالة مغلقة أو رصيد غير مؤكّد.",
              "The till session could not be read from the server. No closed state or unverified balance is shown."
            )}
            onRetry={() => {
              void retrySession();
            }}
          />
        </CounterPanel>
      </CounterPage>
      </div>
    );
  if ((sessionLoading || (sessionRefreshing && sessionQuery.data === undefined)) && !hasOperationDialog)
    return (
      <div data-milon-page="CashRegister" className="min-w-0">
      <CounterPage page="cash-register" className="pearl-cash-workspace milon-v8-page">
        <CounterPageHeader
          eyebrow={text("تشغيل النقد اليومي", "Daily cash operations")}
          icon={Wallet}
          title={text("القاصة", "Cash register")}
          subtitle={text("جلسة النقد اليومية وحالة تشغيل البيع.", "Daily cash session and sales availability.")}
        />
        <CounterPanel title={text("حالة القاصة", "Till status")}>
          <OperationalQueryState
            kind="loading"
            title={text("جارٍ التحقق من جلسة القاصة", "Verifying till session")}
            description={text(
              "ستظهر حالة القاصة الفعلية بعد تأكيد الخادم.",
              "The actual till status will appear after server confirmation."
            )}
          />
        </CounterPanel>
      </CounterPage>
      </div>
    );

  const resultHidden =
    !canViewBalances ||
    Boolean(
      closeResult &&
      (closeResult.differenceIQD == null ||
        closeResult.differenceUSD == null ||
        closeResult.expectedIQD == null ||
        closeResult.expectedUSD == null)
    );
  const resultTone =
    closeResult && !resultHidden
      ? differenceTone(closeResult.differenceIQD ?? 0, closeResult.differenceUSD ?? 0)
      : "match";

  return (
    <div data-milon-page="CashRegister" className="min-w-0">
    <CounterPage page="cash-register" className="pearl-cash-workspace milon-v8-page">
      <CounterPageHeader
        eyebrow={text("تشغيل النقد اليومي", "Daily cash operations")}
        icon={Wallet}
        title={text("القاصة", "Cash register")}
        subtitle={text(
          "قاصة واحدة لكل يوم عمل: تُفتح بعدّ النقد، وتُغلق بعدّ النقد، ولا بيع بينهما والقاصة مغلقة.",
          "One till per working day: open and close by cash count. Sales are blocked while the till is closed."
        )}
        actions={
          canOperate && !sessionRefreshing && !sessionError ? (
            <div className="flex flex-wrap gap-2">
              {!currentSession ? (
                <Button
                  aria-label={text("فتح القاصة", "Open till")}
                  className="counter-action-primary min-w-[11rem]"
                  onClick={() => setShowOpen(true)}
                >
                  <Unlock className="h-4 w-4" aria-hidden="true" />
                  {text("فتح قاصة اليوم", "Open today’s till")}
                </Button>
              ) : (
                <>
                  {canManageCash ? (
                    <>
                      <Button
                        variant="outline"
                        className="counter-action-secondary min-w-[6.75rem]"
                        disabled={!canPostCash}
                        onClick={() => setShowDeposit(true)}
                      >
                        <ArrowDownCircle className="h-4 w-4" aria-hidden="true" />
                        {text("إيداع", "Deposit")}
                      </Button>
                      <Button
                        variant="outline"
                        className="counter-action-secondary min-w-[6.75rem] !border-[var(--pearl-cash-danger)] !text-[var(--pearl-cash-danger)] hover:!bg-[var(--pearl-cash-ground)]"
                        disabled={!canPostCash}
                        onClick={() => setShowWithdraw(true)}
                      >
                        <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
                        {text("سحب", "Withdrawal")}
                      </Button>
                    </>
                  ) : null}
                  <Button
                    variant="destructive"
                    className="min-w-[11rem] !border-[var(--pearl-cash-danger)] !bg-[var(--pearl-cash-danger)] !text-white hover:!bg-[var(--pearl-cash-danger)]"
                    onClick={() => setShowClose(true)}
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    {isStale
                      ? text("إغلاق قاصة يوم سابق", "Close earlier day's till")
                      : text("إغلاق القاصة", "Close till")}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className="counter-summary px-3 py-2 text-[var(--pearl-cash-muted)]">
              <Lock className="h-4 w-4 text-[var(--pearl-cash-muted)]" aria-hidden="true" />
              <span>
                {text(
                  "فتح القاصة وإغلاقها من صلاحية المسؤول فقط.",
                  "Only an authorized manager can open or close the till."
                )}
              </span>
            </div>
          )
        }
      />

      {(sessionRefreshing || sessionError) && <OperationalQueryState kind={sessionError ? "error" : "loading"} title={sessionError ? text("تعذر التحقق من حالة القاصة", "Unable to verify till status") : text("جارٍ التحقق من جلسة القاصة", "Verifying till session")} description={text("العد محفوظ؛ التأكيد متوقف حتى التحقق من الجلسة.", "Your count is preserved; confirmation is paused until the session is verified.")} onRetry={sessionError ? () => void retrySession() : undefined} />}
      <div hidden={sessionRefreshing || sessionError}>
      <div className="pearl-cash-scope-note">
        <Clock className="h-4 w-4" aria-hidden="true" />
        <span>
          {text(
            "إغلاق القاصة اليومية ليس إقفال الفترة المحاسبية. إذا بقيت قاصة يوم سابق مفتوحة، تُغلق أولاً قبل فتح قاصة اليوم.",
            "Closing the daily till is not an accounting-period close. Close an earlier day's open till before opening today's till."
          )}
        </span>
      </div>

      {currentSession && isStale ? (
        <div role="alert" data-testid="cash-stale-banner" className="pearl-cash-stale-banner">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--pearl-cash-danger)]" aria-hidden="true" />
          <div>
            <p className="font-bold">
              {locale === "ckb"
                ? `قاسەی ${currentSession.sessionDate || "ڕۆژێکی پێشوو"} هێشتا کراوەیە؛ ئەمە قاسەی ئەمڕۆی بەغدا (${today}) نییە.`
                : text(
                    `قاصة ${currentSession.sessionDate || "بتاريخ غير محدد"} ما زالت مفتوحة؛ ليست قاصة يوم بغداد الحالي (${today}).`,
                    `The till for ${currentSession.sessionDate || "an unknown date"} is still open; it is not today's Baghdad till (${today}).`
                  )}
            </p>
            <p className="mt-1 text-[var(--pearl-cash-muted)]">
              {staleNextStep}
            </p>
          </div>
        </div>
      ) : null}

      <div className="pearl-cash-session-workspace">
        <div className="pearl-cash-session-main">
          {!currentSession ? (
            <CounterPanel
              className="pearl-cash-closed-panel"
              title={text(text("حالة القاصة", "Till status"), "Till status")}
            >
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center border border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-ink)]">
                  <Wallet className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-extrabold text-[var(--pearl-cash-ink)]">
                  {text("القاصة مغلقة", "Till closed")}
                </h2>
                <p className="mt-1 max-w-xl text-sm leading-7 text-[var(--pearl-cash-muted)]">
                  {text(
                    "البيع متوقف حتى تُفتح قاصة اليوم بعد عدّ النقد الموجود.",
                    "Sales are blocked until today's till is opened after counting the cash present."
                  )}
                </p>
                {openingSummary ? (
                  <p className="counter-summary mt-4 px-3 py-2 text-sm text-[var(--pearl-cash-muted)]">
                    {text("آخر إغلاق:", "Last counted close:")}{" "}
                    <bdi dir="ltr" className="counter-num font-bold text-[var(--pearl-cash-ink)]">
                      {openingSummary}
                    </bdi>
                  </p>
                ) : null}
              </div>
            </CounterPanel>
          ) : !session ? (
            <div data-testid="cash-operator-status">
              <CounterPanel
                title={
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[var(--pearl-cash-ink)]" aria-hidden="true" />
                    {isStale ? text("معلومات الجلسة", "Session information") : text("قاصة اليوم", "Today's till")}
                  </span>
                }
                actions={
                  <span
                    className={`counter-status border ${isStale ? "border-[var(--pearl-cash-danger)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]" : "border-[var(--pearl-cash-success)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]"}`}
                  >
                    {isStale ? text("مفتوحة من يوم سابق", "Open from an earlier day") : text("مفتوحة", "Open")}
                  </span>
                }
                className="border-[var(--pearl-cash-line)]"
              >
                <CounterToolbar
                  label={text("معلومات جلسة القاصة", "Till session information")}
                  className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2"
                >
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("التاريخ:", "Date:")}</span>{" "}
                    <strong className="ms-1">{formatDate(currentSession.sessionDate)}</strong>
                  </div>
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("فتحها:", "Opened by:")}</span>{" "}
                    <strong className="ms-1">{currentSession.openedBy}</strong>
                    {formatBaghdadTime(currentSession.openedAt) ? (
                      <span className="text-[var(--pearl-cash-muted)]">
                        {" "}
                        ·{" "}
                        <bdi dir="ltr" className="counter-num">
                          {formatBaghdadTime(currentSession.openedAt)}
                        </bdi>
                      </span>
                    ) : null}
                  </div>
                </CounterToolbar>
                <p className="mt-3 border border-[var(--pearl-cash-warning)] bg-[var(--pearl-cash-ground)] px-3 py-3 text-sm leading-7 text-[var(--pearl-cash-muted)]">
                  {text(
                    "صلاحيتك فتح القاصة وإغلاقها بعدّ النقد فقط. الأرصدة والحركات والفرق تظهر لصاحب المتجر، ويصله تنبيه بأي عجز أو فائض عند الإغلاق.",
                    "Your grant allows opening and closing by cash count only. Balances, movements and differences are visible to the store owner, who receives shortage or surplus alerts after close."
                  )}
                </p>
              </CounterPanel>
            </div>
          ) : (
            <>
              <CounterPanel
                title={
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[var(--pearl-cash-ink)]" aria-hidden="true" />
                    {text("معلومات الجلسة", "Session information")}
                  </span>
                }
                actions={
                  <span
                    className={`counter-status border ${isStale ? "border-[var(--pearl-cash-danger)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]" : "border-[var(--pearl-cash-success)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]"}`}
                  >
                    {isStale ? text("مفتوحة من يوم سابق", "Open from an earlier day") : text("مفتوحة", "Open")}
                  </span>
                }
              >
                <CounterToolbar
                  label={text("تفاصيل جلسة القاصة", "Till session details")}
                  className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4"
                >
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("التاريخ:", "Date:")}</span>{" "}
                    <strong className="ms-1">{formatDate(session.sessionDate)}</strong>
                  </div>
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("فتحها:", "Opened by:")}</span>{" "}
                    <strong className="ms-1">{session.openedBy}</strong>
                    {formatBaghdadTime(session.openedAt) ? (
                      <span className="text-[var(--pearl-cash-muted)]">
                        {" "}
                        ·{" "}
                        <bdi dir="ltr" className="counter-num">
                          {formatBaghdadTime(session.openedAt)}
                        </bdi>
                      </span>
                    ) : null}
                  </div>
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("رصيد افتتاحي IQD:", "Opening IQD:")}</span>{" "}
                    <strong className="counter-num ms-1">
                      {Number(session.openingBalanceIQD || 0).toLocaleString("en-US")}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[var(--pearl-cash-muted)]">{text("رصيد افتتاحي USD:", "Opening USD:")}</span>{" "}
                    <strong className="counter-num ms-1">
                      ${Number(session.openingBalanceUSD || 0).toLocaleString("en-US")}
                    </strong>
                  </div>
                </CounterToolbar>
              </CounterPanel>

              <div className="pearl-cash-metrics">
                <CounterPanel className="pearl-cash-metric">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[var(--pearl-cash-muted)]">
                        {text("الرصيد المتوقع (IQD)", "Expected balance (IQD)")}
                      </p>
                      <p className="counter-num mt-2 text-2xl font-extrabold text-[var(--pearl-cash-ink)]">
                        {(session.expectedIQD ?? 0).toLocaleString("en-US")}
                      </p>
                    </div>
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-ink)]">
                      <DollarSign className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                </CounterPanel>
                <CounterPanel className="pearl-cash-metric">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[var(--pearl-cash-muted)]">
                        {text("الرصيد المتوقع (USD)", "Expected balance (USD)")}
                      </p>
                      <p className="counter-num mt-2 text-2xl font-extrabold text-[var(--pearl-cash-ink)]">
                        ${(session.expectedUSD ?? 0).toLocaleString("en-US")}
                      </p>
                    </div>
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-ink)]">
                      <DollarSign className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                </CounterPanel>
                <CounterPanel className="pearl-cash-metric pearl-cash-metric-flow">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[var(--pearl-cash-muted)]">
                        {text("إجمالي الداخل (IQD)", "Total cash in (IQD)")}
                      </p>
                      <p className="counter-num mt-2 text-2xl font-extrabold text-[var(--pearl-cash-success)]">
                        {(session.totalInIQD ?? 0).toLocaleString("en-US")}
                      </p>
                    </div>
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]">
                      <TrendingUp className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                </CounterPanel>
                <CounterPanel className="pearl-cash-metric pearl-cash-metric-flow">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[var(--pearl-cash-muted)]">
                        {text("إجمالي الخارج (IQD)", "Total cash out (IQD)")}
                      </p>
                      <p className="counter-num mt-2 text-2xl font-extrabold text-[var(--pearl-cash-danger)]">
                        {(session.totalOutIQD ?? 0).toLocaleString("en-US")}
                      </p>
                    </div>
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]">
                      <TrendingDown className="h-5 w-5" aria-hidden="true" />
                    </div>
                  </div>
                </CounterPanel>
              </div>

              <CounterPanel title={text("حركات النقد في هذه القاصة", "Cash movements in this till")}>
                {transactionsError ? (
                  <OperationalQueryState
                    kind="error"
                    compact
                    title={text("تعذر تحميل حركات اليوم", "Unable to load today's movements")}
                    description={text(
                      "لا يمكن اعتبار الحركات فارغة قبل نجاح الطلب.",
                      "Movements cannot be treated as empty before the request succeeds."
                    )}
                    onRetry={() => {
                      void retryTransactions();
                    }}
                  />
                ) : transactionsLoading || transactionsRefreshing ? (
                  <OperationalQueryState
                    kind="loading"
                    compact
                    title={text("جارٍ تحميل حركات اليوم", "Loading today's movements")}
                  />
                ) : !transactions || transactions.length === 0 ? (
                  <p className="border border-dashed border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] py-8 text-center text-sm text-[var(--pearl-cash-muted)]">
                    {text("لا توجد حركات بعد", "No movements yet")}
                  </p>
                ) : (
                  <div className="counter-table-wrap">
                    <div
                      className="pearl-cash-ledger"
                      role="table"
                      aria-label={text("حركات النقد في هذه القاصة", "Cash movements in this till")}
                    >
                      <div role="row" className="pearl-cash-ledger-row pearl-cash-ledger-heading">
                        <span role="columnheader">{text("الحركة", "Movement")}</span>
                        <span role="columnheader">{text("الوصف", "Description")}</span>
                        <span role="columnheader" className="text-end">
                          {text("المبلغ", "Amount")}
                        </span>
                      </div>
                      {transactions.map(txn => (
                        <div key={txn.id} role="row" className="pearl-cash-ledger-row">
                          <div role="cell" className="flex min-w-0 items-center gap-3">
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center border ${txn.direction === "in" ? "border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]" : "border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]"}`}
                            >
                              {txn.direction === "in" ? (
                                <ArrowDownCircle className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-[var(--pearl-cash-ink)]">
                                <span className="pearl-cash-direction">
                                  {txn.direction === "in" ? text("داخل", "In") : text("خارج", "Out")} ·{" "}
                                </span>
                                {text(
                                  TXN_TYPE_LABELS[txn.transactionType] || txn.transactionType,
                                  TXN_TYPE_LABELS_EN[txn.transactionType] || txn.transactionType
                                )}
                                {formatBaghdadTime(txn.createdAt) ? (
                                  <span className="ms-1 text-xs font-normal text-[var(--pearl-cash-muted)]">
                                    ·{" "}
                                    <bdi dir="ltr" className="counter-num">
                                      {formatBaghdadTime(txn.createdAt)}
                                    </bdi>
                                  </span>
                                ) : null}
                              </p>
                            </div>
                          </div>
                          <p role="cell" className="pearl-cash-description text-[var(--pearl-cash-muted)]">
                            {txn.description || "—"}
                          </p>
                          <div role="cell" className="shrink-0 text-end pearl-cash-amount">
                            {txn.amountIQD > 0 && (
                              <p
                                className={`counter-num text-sm font-extrabold ${txn.direction === "in" ? "text-[var(--pearl-cash-success)]" : "text-[var(--pearl-cash-danger)]"}`}
                              >
                                {txn.direction === "in" ? "+" : "-"}
                                {txn.amountIQD.toLocaleString("en-US")} IQD
                              </p>
                            )}
                            {Number(txn.amountUSD) > 0 && (
                              <p
                                className={`counter-num text-xs font-bold ${txn.direction === "in" ? "text-[var(--pearl-cash-success)]" : "text-[var(--pearl-cash-danger)]"}`}
                              >
                                {txn.direction === "in" ? "+" : "-"}${Number(txn.amountUSD).toLocaleString("en-US")} USD
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CounterPanel>
            </>
          )}
        </div>
        <CounterPanel
          className="pearl-cash-blind-context"
          title={
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              {text("عدّ مستقل للنقد", "Independent cash count")}
            </span>
          }
        >
          <p className="pearl-cash-context-lead">
            {text(
              "أدخل النقد الموجود فعلياً. العدّ منفصل عن سجل الحركات، وكل عملة تبقى مستقلة.",
              "Enter the cash physically present. Counting is independent of the movement ledger, and each currency stays separate."
            )}
          </p>
          <ol className="pearl-cash-count-steps">
            <li>
              <span className="pearl-cash-step-number">1</span>
              {text(
                "عُدّ أوراق IQD أو أدخل مجموعها، ثم أدخل USD.",
                "Count IQD banknotes or enter their total, then enter USD."
              )}
            </li>
            <li>
              <span className="pearl-cash-step-number">2</span>
              {text(
                "أضف الملاحظات وأكّد أن المبلغ هو الموجود فعلاً.",
                "Add notes and confirm that the amount is physically present."
              )}
            </li>
            <li>
              <span className="pearl-cash-step-number">3</span>
              {text(
                "يُحفظ العدّ بعد قبول الخادم، لا بمجرد إدخاله.",
                "The count is saved after server acceptance, not merely after entry."
              )}
            </li>
          </ol>
          {canOperate ? (
            <Button
              className="counter-action-primary pearl-cash-count-launch"
              onClick={() => (currentSession ? setShowClose(true) : setShowOpen(true))}
            >
              <ListChecks className="h-4 w-4" aria-hidden="true" />
              {currentSession
                ? text("بدء عدّ الإغلاق", "Start closing count")
                : text("بدء عدّ الافتتاح", "Start opening count")}
            </Button>
          ) : null}
          <p className="pearl-cash-count-help">
            {!canOperate
              ? text(
                  "العدّ والفتح والإغلاق يتطلبان صلاحية تشغيل القاصة؛ لا تتيح هذه المساحة إجراءً خارج صلاحيتك.",
                  "Counting, opening and closing require a till-operation grant; this workspace does not enable actions outside your permissions."
                )
              : operatorOnly
                ? text(
                    "صلاحيتك للعدّ فقط؛ لا أرصدة أو حركات أو مطابقة في هذه المساحة.",
                    "Your grant is for counting only; no balances, movements or reconciliation appear in this workspace."
                  )
                : text(
                    "لا يُعرض رصيد الجلسة داخل نموذج عدّ الإغلاق. المطابقة لاحقة للمصرّح له فقط.",
                    "No session balance appears in the closing-count form. Reconciliation follows only for an authorized viewer."
                  )}
          </p>
        </CounterPanel>
      </div>

      <div data-testid="cash-staff-rules" className="pearl-cash-staff-rules">
        <CounterPanel
          title={
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--pearl-cash-ink)]" aria-hidden="true" />
              {text("قواعد القاصة للموظفين", "Cash register rules for staff")}
            </span>
          }
        >
          <ol className="pearl-cash-rules-list">
            {(operatorOnly ? OPERATOR_STAFF_RULES : STAFF_RULES).map((rule, index) => (
              <li key={rule} className="pearl-cash-rule">
                <span className="pearl-cash-step-number counter-num">{index + 1}</span>
                <span>{text(rule, (operatorOnly ? OPERATOR_STAFF_RULES_EN : STAFF_RULES_EN)[index])}</span>
              </li>
            ))}
          </ol>
        </CounterPanel>
      </div>

      {canViewBalances ? (
        <CounterPanel
          title={
            <span className="flex items-center gap-2">
              <History className="h-4 w-4 text-[var(--pearl-cash-ink)]" aria-hidden="true" />
              {text("سجل القاصات السابقة", "Previous till sessions")}
            </span>
          }
        >
          {historyError ? (
            <OperationalQueryState
              kind="error"
              compact
              title={text("تعذر تحميل سجل القاصات", "Unable to load till history")}
              description={text(
                "يمكنك إعادة المحاولة دون تغيير جلسة اليوم.",
                "Retry without changing today's session."
              )}
              onRetry={() => {
                void retryHistory();
              }}
            />
          ) : historyLoading || historyRefreshing ? (
            <OperationalQueryState
              kind="loading"
              compact
              title={text("جارٍ تحميل سجل القاصات", "Loading till history")}
            />
          ) : !closedHistory || closedHistory.length === 0 ? (
            <p className="border border-dashed border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] py-7 text-center text-sm text-[var(--pearl-cash-muted)]">
              {text("لا يوجد سجل سابق", "No previous sessions")}
            </p>
          ) : (
            <div className="counter-table-wrap milon-v8-scroll" role="region" tabIndex={0} aria-label={text("سجل القاصات السابقة", "Previous till sessions")}>
              <div className="pearl-cash-history" role="table" aria-label={text("القاصات المغلقة المحمّلة", "Loaded closed till sessions")}>
                <div className="pearl-cash-history-row pearl-cash-history-heading" role="row">
                  <span role="columnheader">{text("الجلسة", "Session")}</span>
                  <span role="columnheader">{text("المطابقة", "Reconciliation")}</span>
                  <span role="columnheader" className="text-end">{text("المعدود / المتوقع", "Counted / expected")}</span>
                </div>
                {closedHistory.map(s => {
                  const diffIQD = s.differenceIQD || 0;
                  const diffUSD = Number(s.differenceUSD) || 0;
                  const tone = differenceTone(diffIQD, diffUSD);
                  const toneClass =
                    tone === "match"
                      ? "border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-success)]"
                      : tone === "over"
                        ? "border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-ink)]"
                        : "border-[var(--pearl-cash-line)] bg-[var(--pearl-cash-ground)] text-[var(--pearl-cash-danger)]";
                  return (
                    <div key={s.id} className="pearl-cash-history-row" role="row">
                      <div role="cell" className="flex min-w-0 items-center gap-3">
                        <div className={`flex h-8 w-8 shrink-0 items-center justify-center border ${toneClass}`}>
                          {tone === "match" ? (
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          ) : tone === "over" ? (
                            <TrendingUp className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <span className="sm:hidden milon-v8-muted">{text("الجلسة", "Session")}: </span>
                          <p className="text-sm font-bold text-[var(--pearl-cash-ink)]">{formatDate(s.sessionDate)}</p>
                          <p className="pearl-cash-description text-[var(--pearl-cash-muted)]">
                            {text("فتحها:", "Opened by:")} {s.openedBy} | {text("أغلقها:", "Closed by:")}{" "}
                            {s.closedBy || "—"}
                          </p>
                        </div>
                      </div>
                      <p
                        role="cell"
                        className={`text-sm font-bold ${tone === "match" ? "text-[var(--pearl-cash-success)]" : tone === "over" ? "text-[var(--pearl-cash-ink)]" : "text-[var(--pearl-cash-danger)]"}`}
                      >
                        <span className="sm:hidden milon-v8-muted">{text("المطابقة", "Reconciliation")}: </span>
                        {displayDifference(describeDifference({ iqd: diffIQD, usd: diffUSD }))}
                      </p>
                      <div role="cell" className="min-w-0 space-y-2 text-sm text-[var(--pearl-cash-ink)]">
                        <dl className="space-y-1">
                          <dt className="milon-v8-muted">{text("المعدود", "Counted")} · IQD</dt>
                          <dd><bdi dir="ltr" className="counter-num milon-v8-number">{(s.closingBalanceIQD || 0).toLocaleString("en-US")} IQD</bdi></dd>
                          <dt className="milon-v8-muted">{text("المتوقع", "Expected")} · IQD</dt>
                          <dd><bdi dir="ltr" className="counter-num milon-v8-number">{(s.expectedBalanceIQD || 0).toLocaleString("en-US")} IQD</bdi></dd>
                        </dl>
                        <dl className="space-y-1">
                          <dt className="milon-v8-muted">{text("المعدود", "Counted")} · USD</dt>
                          <dd><bdi dir="ltr" className="counter-num milon-v8-number">{Number(s.closingBalanceUSD || 0).toLocaleString("en-US")} USD</bdi></dd>
                          <dt className="milon-v8-muted">{text("المتوقع", "Expected")} · USD</dt>
                          <dd><bdi dir="ltr" className="counter-num milon-v8-number">{Number(s.expectedBalanceUSD || 0).toLocaleString("en-US")} USD</bdi></dd>
                        </dl>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CounterPanel>
      ) : null}

      </div>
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
                onChange={e => setTxnIQD(e.target.value.replace(/[^\d]/g, ""))}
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
                onChange={e => setTxnUSD(e.target.value.replace(/[^\d.]/g, ""))}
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
                onChange={e => setWithdrawIQD(e.target.value.replace(/[^\d]/g, ""))}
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
                onChange={e => setWithdrawUSD(e.target.value.replace(/[^\d.]/g, ""))}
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
    </CounterPage>
    </div>
  );
}
