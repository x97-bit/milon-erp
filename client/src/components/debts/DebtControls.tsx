import React, { useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { parseDebtAccountAmount } from "@/lib/debtAccountForm";
import { debtReceiptDisplay } from "@shared/debtReceiptDisplay";
import { isCustomerPurchaseNote } from "@shared/customerPurchase";

type Action = "cancel" | "waive" | "void" | "replace";
const minor = (value: string | number) => {
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value));
  return m
    ? (m[1] ? -1 : 1) *
        (Number(m[2]) * 100 + Number((m[3] || "").padEnd(2, "0")))
    : NaN;
};
export function DebtControls({
  id,
  close,
  refresh,
}: {
  id: string;
  close: () => void;
  refresh: () => void;
}) {
  const { locale, isRtl } = useWorkspaceLanguage();
  const t = (ar: string, en: string, ku: string) =>
    locale === "en" ? en : locale === "ckb" ? ku : ar;
  const query = trpc.debts.getById.useQuery(id, {
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const correct = trpc.debts.correctPayment.useMutation({ retry: false });
  const relieve = trpc.debts.relieve.useMutation({ retry: false });
  const [choice, choose] = useState<Action>();
  const [receiptId, selectReceipt] = useState("");
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const d = query.data;
  const busy = correct.isPending || relieve.isPending;
  const total = minor(d?.totalAmount ?? ""),
    paid = minor(d?.paidAmount ?? ""),
    remaining = minor(d?.remainingAmount ?? "");
  const usd = d?.currency === "USD";
  const payable = d?.direction === "payable";
  const format = (v: number) =>
    (v / 100).toLocaleString("en-US", {
      minimumFractionDigits: usd ? 2 : 0,
      maximumFractionDigits: 2,
    }) +
    " " +
    d?.currency;
  const good =
    d?.id === id &&
    total >= 0 &&
    paid >= 0 &&
    total - paid === remaining &&
    remaining >= 0 &&
    (payable || d.direction === "receivable") &&
    (usd || (d.currency === "IQD" && !(total % 100 || paid % 100)));
  const linked =
    isCustomerPurchaseNote(d?.notes) ||
    d?.transactions.some(
      (row) =>
        row.saleId ||
        row.externalMaintenanceId ||
        isCustomerPurchaseNote(row.notes),
    );
  const reversed = new Set(
    d?.payments.map((p) => debtReceiptDisplay(p).original),
  );
  const receipts =
    d?.payments.filter(
      (p) =>
        !reversed.has(p.id) &&
        /^dpay-(?:[A-Za-z0-9_-]{10}|replacement-[a-f0-9]{40})$/.test(p.id) &&
        minor(p.amount) > 0 &&
        minor(p.amount) <= paid &&
        ["cash", "transfer", "card"].includes(p.paymentMethod || "cash"),
    ) || [];
  const labels: Record<Action, string> = {
    cancel: t(
      "إلغاء دين خاطئ",
      "Cancel mistaken debt",
      "هەڵوەشاندنەوەی قەرزی هەڵە",
    ),
    waive: t("إعفاء من الرصيد", "Waive balance", "لێخۆشبوونی قەرز"),
    void: t("عكس دفعة", "Reverse payment", "گەڕاندنەوەی پارەدان"),
    replace: t(
      "تصحيح مبلغ دفعة",
      "Correct payment",
      "ڕاستکردنەوەی بڕی پارەدان",
    ),
  };
  const actions: Action[] = [];
  if (receipts.length && !d?.transactions.some(row => row.externalMaintenanceId)) actions.push("replace", "void");
  if (!linked && remaining > 0 && !payable) actions.push("waive");
  if (!linked && remaining > 0 && paid === 0 && !d?.payments.length)
    actions.push("cancel");
  const action = choice && actions.includes(choice) ? choice : actions[0];
  const payment = action === "void" || action === "replace";
  const receipt = payment
    ? (receipts.find((p) => p.id === receiptId) ?? receipts[0])
    : undefined;
  const original = receipt ? minor(receipt.amount) : 0;
  const amount =
    action === "cancel"
      ? total
      : action === "void"
        ? 0
        : minor(parseDebtAccountAmount(raw) ?? "");
  const nextTotal = total - (payment ? 0 : amount),
    nextPaid = paid + (payment ? amount - original : 0);
  const cashDelta =
    receipt && (receipt.paymentMethod || "cash") === "cash"
      ? (nextPaid - paid) * (payable ? -1 : 1)
      : 0;
  const valid =
    !!action &&
    good &&
    amount >= 0 &&
    (usd || amount % 100 === 0) &&
    nextPaid >= 0 &&
    nextPaid <= nextTotal &&
    (!payment || (!!receipt && amount !== original));
  const common = {
    debtId: id,
    customerProfileId: d?.customerProfileId ?? null,
    reason: reason.trim(),
    expectedTotalAmount: d?.totalAmount ?? "",
    expectedPaidAmount: d?.paidAmount ?? "",
  };
  const signature = JSON.stringify([
    common,
    action,
    receipt?.id,
    original,
    amount,
    d?.currency,
    d?.direction,
    cashDelta,
  ]);
  const reviewing = review === signature;
  const canSubmit =
    valid &&
    reason.trim().length >= 3 &&
    !query.isFetching &&
    !query.isError &&
    !busy;
  const reset = () => {
    setReview("");
    setError("");
  };
  const submit = async () => {
    if (lock.current || !canSubmit || !reviewing) return;
    lock.current = true;
    setError("");
    try {
      const requestId = attempts.current.get(signature) ?? crypto.randomUUID();
      attempts.current.set(signature, requestId);
      if (action === "cancel" || action === "waive")
        await relieve.mutateAsync({
          ...common,
          requestId,
          action,
          amount: amount / 100,
        });
      else if (receipt)
        await correct.mutateAsync({
          ...common,
          requestId,
          paymentId: receipt.id,
          ...(action === "replace" ? { replacementAmount: amount / 100 } : {}),
        });
      else
        throw Error(t("اختر الدفعة", "Choose a payment", "پارەدان هەڵبژێرە"));
    } catch (e) {
      lock.current = false;
      setError(
        e instanceof Error
          ? e.message
          : t(
              "تعذر التأكيد. راجع السجل.",
              "Could not confirm. Check history.",
              "پشتڕاست نەکرایەوە، مێژوو بپشکنە.",
            ),
      );
      return;
    }
    close();
    toast.success(
      t(
        "تم حفظ التصحيح في سجل الحساب",
        "Correction recorded",
        "ڕاستکردنەوەکە تۆمار کرا",
      ),
    );
    refresh();
  };
  const field = "flex min-w-0 flex-col gap-2 text-sm font-medium";
  const method = (m: string | null) =>
    m === "transfer"
      ? t("حوالة", "Transfer", "گواستنەوە")
      : m === "card"
        ? t("بطاقة", "Card", "کارت")
        : t("نقدي", "Cash", "نەقد");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !lock.current) close();
      }}
    >
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>
            {reviewing
              ? t(
                  "مراجعة التصحيح",
                  "Review correction",
                  "پێداچوونەوەی ڕاستکردنەوە",
                )
              : t("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار")}
          </DialogTitle>
          <DialogDescription className="break-words">
            <bdi>{d?.customerName}</bdi> ·{" "}
            <bdi dir="ltr" className="break-all">
              {id}
            </bdi>
          </DialogDescription>
        </DialogHeader>
        {query.isFetching ? (
          <p role="status">
            {t("جارٍ تدقيق الرصيد…", "Checking balance…", "پشکنینی باڵانس…")}
          </p>
        ) : query.isError || !d || !good ? (
          <div role="alert">
            {t(
              "تعذر التحقق من الحساب.",
              "Cannot verify this account.",
              "هەژمارەکە پشتڕاست نەکرایەوە.",
            )}{" "}
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t("تحديث", "Reload", "نوێکردنەوە")}
            </Button>
          </div>
        ) : (
          <>
            {actions.length > 0 && (
              <label className={field}>
                {t("الإجراء", "Action", "کردار")}
                <select
                  className="h-11 w-full rounded-md border bg-background px-3"
                  disabled={reviewing}
                  value={action}
                  onChange={(e) => {
                    choose(e.target.value as Action);
                    setRaw("");
                    reset();
                  }}
                >
                  {actions.map((a) => (
                    <option value={a} key={a}>
                      {labels[a]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {payment && (
              <label className={field}>
                {t("الدفعة الأصلية", "Original payment", "پارەدانی سەرەکی")}
                <select
                  className="h-11 w-full rounded-md border bg-background px-2"
                  disabled={reviewing}
                  value={receipt?.id}
                  onChange={(e) => {
                    selectReceipt(e.target.value);
                    setRaw("");
                    reset();
                  }}
                >
                  {receipts.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.paymentDate} · {format(minor(p.amount))} ·{" "}
                      {method(p.paymentMethod)} · {p.id.slice(-8)}
                    </option>
                  ))}
                </select>
                <bdi
                  className="break-all text-xs text-muted-foreground"
                  dir="ltr"
                >
                  {receipt?.id}
                </bdi>
              </label>
            )}
            {!reviewing && (action === "replace" || action === "waive") && (
              <label className={field}>
                {action === "replace"
                  ? t(
                      "المبلغ الصحيح للدفعة",
                      "Correct payment amount",
                      "بڕی ڕاستی پارەدان",
                    )
                  : t("مبلغ الإعفاء", "Waiver amount", "بڕی لێخۆشبوون")}
                <Input
                  className="h-11"
                  dir="ltr"
                  inputMode={usd ? "decimal" : "numeric"}
                  maxLength={16}
                  value={raw}
                  onChange={(e) => {
                    setRaw(e.target.value);
                    reset();
                  }}
                  placeholder={usd ? "0.00" : "0"}
                />
                {raw && !valid && (
                  <span role="alert" className="text-destructive">
                    {t(
                      "أدخل مبلغاً مختلفاً ضمن الرصيد وبالدقة المسموحة للعملة.",
                      "Enter a different amount within the balance and currency precision.",
                      "بڕێکی جیاواز و گونجاو بەپێی جۆری دراو بنووسە.",
                    )}
                  </span>
                )}
              </label>
            )}
            <section
              className="rounded-xl border bg-muted/30 p-3 text-sm tabular-nums"
              aria-live="polite"
            >
              <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-end [overflow-wrap:anywhere]">
                <strong className="text-start">
                  {payable
                    ? t("علينا", "Payable", "لەسەرمانە")
                    : t("لنا", "Receivable", "بۆمانە")}
                </strong>
                <span>{t("قبل", "Before", "پێش")}</span>
                <span>{t("بعد", "After", "دوای")}</span>
                {[
                  [t("الإجمالي", "Total", "کۆی گشتی"), total, nextTotal],
                  [t("المسدّد", "Paid", "دراو"), paid, nextPaid],
                  [
                    t("المتبقي", "Due", "ماوە"),
                    remaining,
                    nextTotal - nextPaid,
                  ],
                ].map(([name, before, after]) => (
                  <React.Fragment key={name}>
                    <span className="text-start">{name}</span>
                    <bdi dir="ltr">{format(+before)}</bdi>
                    <strong>
                      <bdi dir="ltr">{valid ? format(+after) : "—"}</bdi>
                    </strong>
                  </React.Fragment>
                ))}
              </div>
              {valid && (
                <div className="mt-3 flex flex-wrap justify-between gap-2 border-t pt-3 font-semibold">
                  <span>
                    {t(
                      "التغيّر في قاصة اليوم",
                      "Today’s till change",
                      "گۆڕان لە سندوقی ئەمڕۆ",
                    )}
                  </span>
                  <bdi dir="ltr">
                    {cashDelta > 0 ? "+" : ""}
                    {format(cashDelta)}
                  </bdi>
                </div>
              )}
            </section>
            <p className="text-sm text-muted-foreground">
              {!actions.length
                ? t(
                    "لا توجد عملية مستقلة قابلة للتصحيح. راجع سجل الحركات والمستند الأصلي.",
                    "No eligible standalone entry. Check history and the original document.",
                    "تۆماری گونجاو نییە. بەڵگەنامەی سەرەکی بپشکنە.",
                  )
                : payment
                  ? t(
                      "يبقى السند الأصلي. يُسجّل العكس اليوم وبنفس وسيلة الدفع. لا يتم تحويل أموال عبر البنك.",
                      "The original stays on file. Reversal uses today’s date and the same method. No bank transfer is sent.",
                      "بەڵگەی یەکەم دەمێنێت. گەڕاندنەوە ئەمڕۆ بە هەمان ڕێگایە. هیچ پارەیەک لە بانک ناگوازرێتەوە.",
                    )
                  : t(
                      "ينخفض أصل الدين دون تسجيل قبض أو مسح السجل.",
                      "Principal falls without a collection or deletion.",
                      "قەرزەکە کەم دەبێتەوە بەبێ وەرگرتنی پارە یان سڕینەوەی مێژوو.",
                    )}
            </p>
            {linked && (
              <p className="text-sm">
                {t(
                  "لتعديل أصل الدين المرتبط، راجع الفاتورة أو أمر الصيانة.",
                  "Change linked principal on its invoice or repair order.",
                  "قەرزی بەستراو لە پسووڵە یان فەرمانی چاککردنەوە بگۆڕە.",
                )}
              </p>
            )}
            {actions.length > 0 && (
              <>
                {reviewing ? (
                  <div className="break-words text-sm">
                    <strong>
                      {labels[action]} ·{" "}
                      <bdi dir="ltr">
                        {format(action === "void" ? original : amount)}
                      </bdi>
                    </strong>
                    <p dir="auto">{reason.trim()}</p>
                  </div>
                ) : (
                  <label className={field}>
                    {t(
                      "سبب التصحيح (3 أحرف على الأقل)",
                      "Reason (at least 3 characters)",
                      "هۆکار (لانی کەم ٣ پیت)",
                    )}
                    <textarea
                      required
                      className="min-h-20 rounded-md border bg-background p-3"
                      value={reason}
                      maxLength={500}
                      onChange={(e) => {
                        setReason(e.target.value);
                        reset();
                      }}
                    />
                  </label>
                )}
                {error && (
                  <div
                    role="alert"
                    className="break-words text-sm text-destructive"
                  >
                    {error}{" "}
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        reset();
                        void query.refetch();
                      }}
                    >
                      {t(
                        "تحديث الرصيد",
                        "Refresh balance",
                        "نوێکردنەوەی باڵانس",
                      )}
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => (reviewing ? reset() : close())}
                  >
                    {reviewing
                      ? t("رجوع", "Back", "گەڕانەوە")
                      : t("إغلاق", "Close", "داخستن")}
                  </Button>
                  {reviewing ? (
                    <Button
                      key="confirm"
                      className="min-h-11"
                      disabled={!canSubmit}
                      onClick={submit}
                    >
                      {busy
                        ? t("جارٍ الحفظ…", "Saving…", "تۆمارکردن…")
                        : t(
                            "تأكيد التصحيح",
                            "Confirm correction",
                            "پشتڕاستکردنەوە",
                          )}
                    </Button>
                  ) : (
                    <Button
                      key="review"
                      className="min-h-11"
                      disabled={!canSubmit}
                      onClick={() => setReview(signature)}
                    >
                      {t("مراجعة الأثر", "Review changes", "پێداچوونەوە")}
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
