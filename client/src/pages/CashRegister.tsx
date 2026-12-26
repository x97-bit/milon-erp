import DevelopmentPanels from "@/components/v2/DevelopmentPanels";
import { CashWithdrawDialog } from "@/components/cash/CashWithdrawDialog";
import { CashDepositDialog } from "@/components/cash/CashDepositDialog";
import { CashCloseResultDialog } from "@/components/cash/CashCloseResultDialog";
import { CashCloseDialog } from "@/components/cash/CashCloseDialog";
import { CashOpenDialog } from "@/components/cash/CashOpenDialog";
import { useCashRegisterData } from "@/components/cash/useCashRegisterData";
import { useCashRegisterWorkflow } from "@/components/cash/useCashRegisterWorkflow";
import { useDisplayCopy } from "@/lib/displayCopy";
import { formatDate } from "@/lib/formatDate";
import { useMemo } from "react";


import { Button } from "@/components/ui/button";



import { OperationalQueryState } from "@/components/OperationalQueryState";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";

import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-07-cash.css";
import { describeDifference, formatBaghdadTime, formatIqd, formatUsd } from "@/lib/cashCount";

import { Wallet, DollarSign, ArrowDownCircle, ArrowUpCircle, Lock, Unlock, Clock, TrendingUp, TrendingDown, History, AlertTriangle, CheckCircle2, ShieldCheck, ListChecks } from "lucide-react";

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
  const { isAdmin, permissions } = usePermissions();
  // Deposits/withdrawals and balances need accounting permissions. Opening and
  // closing by count is also open to an employee the owner allowed to operate
  // the till (cashRegisterOperate): that operator sees no balances, movements
  // or history, and closes blind (the server hides expected/difference).
  const canManageCash = isAdmin || Boolean(permissions.accountingManage);
  const canViewBalances = isAdmin || Boolean(permissions.accountingView);
  const canOperate = canManageCash || permissions.cashRegisterOperate === true;
  const operatorOnly = !canViewBalances;
  const { fullSessionQuery, tillStatusQuery, sessionQuery, sessionLoading, sessionRefreshing, sessionError, retrySession, session, operatorSession, currentSession, transactions, transactionsLoading, transactionsRefreshing, transactionsError, retryTransactions, history, historyLoading, historyRefreshing, historyError, retryHistory, closedHistory, lastClosed, operatorLastClose, lastClose, today, isStale, canPostCash } = useCashRegisterData({canViewBalances, canManageCash, operatorOnly});
  const staleNextStep = locale === "ckb"
    ? "پارەی نەقد بژمێرە و قاسەی پێشوو دابخە، پاشان قاسەی ئەمڕۆ بکەرەوە. تا ئەو کاتە هیچ وەرگرتن یان پێدانی پارەی نەقد تۆمار ناکرێت؛ بینین و ژماردن و داخستن بەردەستن."
    : text(
        "عُدّ النقد وأغلق القاصة السابقة، ثم افتح قاصة اليوم. لا قبض أو صرف نقدي جديد قبل ذلك؛ العرض والعدّ والإغلاق متاحة.",
        "Count cash and close the previous till, then open today's till. No new cash receipts or payouts until then; viewing, counting and closing remain available."
      );

  const { showOpen, setShowOpen, openCount, setOpenCount, openNotes, setOpenNotes, openResult, gap, openNeedsReason, showClose, setShowClose, closeCount, setCloseCount, closeNotes, setCloseNotes, closeConfirmed, setCloseConfirmed, closeResult, setCloseResult, closeTotals, txnIQD, setTxnIQD, txnUSD, setTxnUSD, txnDesc, setTxnDesc, withdrawIQD, setWithdrawIQD, withdrawUSD, setWithdrawUSD, withdrawDesc, setWithdrawDesc, showDeposit, setShowDeposit, showWithdraw, setShowWithdraw, resetOpen, resetClose, openMutation, closeMutation, depositMutation, withdrawMutation, submitOpen, submitClose, txnAmountIQD, txnAmountUSD, txnValid, withdrawAmountIQD, withdrawAmountUSD, withdrawValid } = useCashRegisterWorkflow({lastClose, sessionRefreshing, sessionError, currentSession, canOperate, text});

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
        {import.meta.env.MODE === 'development' && <DevelopmentPanels section="cash" />}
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
                    {transactions.length >= 50 && (
                      <p role="note" className="mb-3 text-sm text-[var(--pearl-cash-muted)]">
                        {locale === "ckb"
                          ? "لیستەکە گەیشتووەتە سنووری داواکاری (50 جووڵە)؛ ڕەنگە هەموو جووڵەکانی ئەم قاسەیە نەگرێتەوە."
                          : text(
                              "بلغت القائمة حد الطلب (50 حركة)؛ قد لا تشمل جميع حركات هذه القاصة.",
                              "The list reached the request limit (50 movements); it may not include every movement in this till."
                            )}
                      </p>
                    )}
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
      <CashOpenDialog {...{ openingSummary, showOpen, setShowOpen, openCount, setOpenCount, openNotes, setOpenNotes, openResult, gap, openNeedsReason, resetOpen, openMutation, submitOpen, sessionRefreshing, sessionError, currentSession, today, isRtl, text, displayDifference }} />

      <CashCloseDialog {...{ operatorOnly, showClose, setShowClose, closeCount, setCloseCount, closeNotes, setCloseNotes, closeConfirmed, setCloseConfirmed, closeTotals, resetClose, closeMutation, submitClose, sessionRefreshing, sessionError, currentSession, isStale, isRtl, text }} />

      <CashCloseResultDialog {...{ closeResult, setCloseResult, isRtl, text, displayDifference, resultHidden, resultTone }} />

      <CashDepositDialog {...{ staleNextStep, txnIQD, setTxnIQD, txnUSD, setTxnUSD, txnDesc, setTxnDesc, showDeposit, setShowDeposit, depositMutation, txnAmountIQD, txnAmountUSD, txnValid, isStale, canPostCash, isRtl, text }} />

      <CashWithdrawDialog {...{ staleNextStep, withdrawIQD, setWithdrawIQD, withdrawUSD, setWithdrawUSD, withdrawDesc, setWithdrawDesc, showWithdraw, setShowWithdraw, withdrawMutation, withdrawAmountIQD, withdrawAmountUSD, withdrawValid, isStale, canPostCash, isRtl, text }} />
    </CounterPage>
    </div>
  );
}
