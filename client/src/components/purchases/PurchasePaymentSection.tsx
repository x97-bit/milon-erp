import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * «طريقة الدفع» — one shared control for supplier purchases and «شراء من زبون»:
 * نقد / آجل / جزئي, the amount paid now (partial), the payment channel and
 * reference (supplier only), and the due date as its own field. The split is
 * computed by the same shared function the server uses, so the live summary
 * never disagrees with what is saved.
 */
import { AlertTriangle, Banknote, CalendarClock, Landmark, Scale, Wallet } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { BankDocumentControl } from "@/components/v2/bankDocument";
import { bankSelectionProblem, type BankDocumentSelection } from "@shared/v4bankSelection";
import {
  PAYMENT_SPLIT_ERRORS_AR,
  PAYMENT_SPLIT_ERRORS_EN,
  DUE_DATE_ERRORS_AR,
  DUE_DATE_ERRORS_EN,
  PURCHASE_PAYMENT_CHANNEL_LABELS,
  PURCHASE_PAYMENT_METHOD_LABELS,
  computePaymentSplit,
  dueDateProblem,
  type PaymentSplit,
  type PurchaseCurrency,
  type PurchasePaymentChannel,
  type PurchasePaymentMethod,
} from "@shared/purchasePayment";

export interface PurchasePaymentValue {
  method: PurchasePaymentMethod;
  paidAmount: string;
  dueDate: string;
  channel: PurchasePaymentChannel;
  reference: string;
  bank?: BankDocumentSelection;
}

export const emptyPurchasePayment = (): PurchasePaymentValue => ({
  method: "credit",
  paidAmount: "",
  dueDate: "",
  channel: "cash",
  reference: "",
});

const fmt = (amount: number, currency: PurchaseCurrency) =>
  currency === "IQD"
    ? `${Math.round(amount).toLocaleString("en-US")} IQD`
    : `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Same rules as the server; returns a user-facing message or null. */
export function validatePurchasePayment(args: {
  value: PurchasePaymentValue;
  total: number;
  currency: PurchaseCurrency;
  purchaseDate: string;
  allowBankTransfer: boolean;
  lang: "ar" | "en";
  bankSelectionEnabled?: boolean;
}): string | null {
  const { value, total, currency, purchaseDate, allowBankTransfer, lang } = args;
  const split = computePaymentSplit({ total, currency, method: value.method, paidAmount: value.paidAmount === "" ? undefined : Number(value.paidAmount) });
  if (!split.ok) return (lang === "ar" ? PAYMENT_SPLIT_ERRORS_AR : PAYMENT_SPLIT_ERRORS_EN)[split.error];
  const dueProblem = dueDateProblem(value.dueDate || undefined, purchaseDate, split.remaining);
  if (dueProblem !== "none") return (lang === "ar" ? DUE_DATE_ERRORS_AR : DUE_DATE_ERRORS_EN)[dueProblem];
  if (split.paid > 0 && value.channel === "bank_transfer") {
    if (!allowBankTransfer) return lang === "ar" ? "التحويل البنكي غير متاح لهذا الشراء" : "Bank transfer is not available for this purchase";
    if (value.reference.trim().length < 3) return lang === "ar" ? "اكتب مرجع التحويل (3 أحرف على الأقل)" : "Enter the transfer reference (3+ characters)";
  }
  if (args.bankSelectionEnabled) {
    const problem = bankSelectionProblem(split.paid > 0 ? value.channel : "credit", currency, value.bank, split.paid > 0 && value.channel === "bank_transfer");
    if (problem) return lang === "ar" ? problem : "Select and confirm an account in the document currency";
  }
  return null;
}

/** Payload for `payment` (supplier) — customer purchases map the same fields onto settlement/paidAmount/dueDate. */
export function buildPaymentPayload(value: PurchasePaymentValue, split: Extract<PaymentSplit, { ok: true }>, allowBankTransfer: boolean, bankSelectionEnabled = false) {
  return {
    method: value.method,
    paidAmount: value.method === "partial" ? split.paid : undefined,
    channel: allowBankTransfer && split.paid > 0 ? value.channel : undefined,
    reference: allowBankTransfer && split.paid > 0 && value.channel === "bank_transfer" ? value.reference.trim() : undefined,
    dueDate: split.remaining > 0 && value.dueDate ? value.dueDate : undefined,
    ...(bankSelectionEnabled && allowBankTransfer && split.paid > 0 && value.channel === "bank_transfer" && value.bank ? { bank: value.bank } : {}),
  };
}

const METHOD_ICON = { cash: Banknote, credit: CalendarClock, partial: Scale } as const;

export function PurchasePaymentSection({
  value,
  onChange,
  total,
  currency,
  purchaseDate,
  idPrefix,
  allowBankTransfer = false,
  disabledMethods = [],
  disabledHint,
  creditLabel,
  supplierBalance,
  partyLabel,
  disabled,
  bankSelectionEnabled = false,
}: {
  value: PurchasePaymentValue;
  onChange: (next: PurchasePaymentValue) => void;
  /** Purchase total (price × quantity) in `currency`. 0 while the price is empty. */
  total: number;
  currency: PurchaseCurrency;
  purchaseDate: string;
  idPrefix: string;
  allowBankTransfer?: boolean;
  disabledMethods?: PurchasePaymentMethod[];
  disabledHint?: string;
  /** Overrides the «آجل» wording (customer: «دين علينا»). */
  creditLabel?: { ar: string; en: string };
  /** Supplier balance in this currency before the purchase; enables the «new balance» line. */
  supplierBalance?: number;
  /** Who is owed the remainder, for the summary (supplier or seller name). */
  partyLabel?: string;
  disabled?: boolean;
  /** Set only after the parent mounts atomic bank posting in the original purchase transaction. */
  bankSelectionEnabled?: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const { text, language } = useWorkspaceLanguage();
  const lang: "ar" | "en" = language === "en" ? "en" : "ar";
  const set = (patch: Partial<PurchasePaymentValue>) => onChange({ ...value, ...patch });
  const split = total > 0
    ? computePaymentSplit({ total, currency, method: value.method, paidAmount: value.paidAmount === "" ? undefined : Number(value.paidAmount) })
    : null;
  const ok = split && split.ok ? split : null;
  const paid = ok ? ok.paid : 0;
  const remaining = ok ? ok.remaining : value.method === "credit" ? total : 0;
  const methods: PurchasePaymentMethod[] = ["cash", "credit", "partial"];
  const label = (method: PurchasePaymentMethod) => (method === "credit" && creditLabel ? creditLabel[lang] : PURCHASE_PAYMENT_METHOD_LABELS[method][lang]);
  const showChannel = allowBankTransfer && paid > 0;
  const partialError = value.method === "partial" && value.paidAmount !== "" && split && !split.ok
    ? (lang === "ar" ? PAYMENT_SPLIT_ERRORS_AR : PAYMENT_SPLIT_ERRORS_EN)[split.error]
    : null;
  const today = purchaseDate;
  return (
    <div className="ppay-section space-y-4" data-payment-method={value.method}>
      <div>
        <div role="radiogroup" aria-label={text("طريقة الدفع", "Payment method")} className="cpur-segmented grid grid-cols-3 gap-2">
          {methods.map(method => {
            const active = method === value.method;
            const blocked = disabledMethods.includes(method) || Boolean(disabled);
            const Icon = METHOD_ICON[method];
            return (
              <label
                key={method}
                title={blocked && disabledHint ? disabledHint : undefined}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-center text-[0.8125rem] font-semibold transition-colors ${
                  blocked
                    ? "cursor-not-allowed border-[var(--counter-line)] opacity-50"
                    : active
                      ? "cursor-pointer border-[var(--milon-focus)] bg-[var(--milon-selected)] text-[var(--counter-navy)]"
                      : "cursor-pointer border-[var(--counter-line)] text-muted-foreground hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
                }`}
              >
                <input
                  type="radio"
                  name={`${idPrefix}-method`}
                  value={method}
                  checked={active}
                  disabled={blocked}
                  onChange={() => set({ method, paidAmount: method === "partial" ? value.paidAmount : "", dueDate: method === "cash" ? "" : value.dueDate, bank: undefined })}
                  className="sr-only"
                />
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{label(method)}</span>
              </label>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {value.method === "cash" && text("يُدفع كامل المبلغ الآن ولا يتغير رصيد الدين.", "The full amount is paid now; no debt is created.")}
          {value.method === "credit" && text("لا يُدفع شيء الآن؛ يُسجَّل كامل المبلغ ديناً.", "Nothing is paid now; the whole amount becomes debt.")}
          {value.method === "partial" && text("تدفع جزءاً الآن ويُسجَّل الباقي ديناً.", "Pay part now; the remainder becomes debt.")}
          {disabledMethods.length > 0 && disabledHint ? <> {disabledHint}</> : null}
        </p>
      </div>

      {value.method === "partial" && (
        <div>
          <Label htmlFor={`${idPrefix}-paid`} className="text-[0.8125rem] font-medium text-foreground/80">{text("المبلغ المدفوع الآن *", "Paid now *")} ({currency})</Label>
          <Input
            id={`${idPrefix}-paid`}
            className="mt-1.5 h-11 font-mono"
            dir="ltr"
            inputMode="decimal"
            disabled={disabled}
            value={value.paidAmount}
            onChange={e => set({ paidAmount: e.target.value.replace(/[^0-9.]/g, "") })}
            placeholder="0"
            aria-invalid={partialError ? true : undefined}
            aria-describedby={partialError ? `${idPrefix}-paid-err` : undefined}
          />
          {partialError && <p id={`${idPrefix}-paid-err`} className="mt-1.5 flex items-start gap-1.5 text-xs text-destructive" role="alert"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{partialError}</p>}
        </div>
      )}

      {showChannel && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label className="text-[0.8125rem] font-medium text-foreground/80">{text("الدفع من", "Pay from")}</Label>
            <div role="radiogroup" aria-label={text("قناة الدفع", "Payment channel")} className="cpur-segmented mt-1.5 grid grid-cols-2 gap-2">
              {(["cash", "bank_transfer"] as const).map(channel => {
                const active = channel === value.channel;
                const Icon = channel === "cash" ? Wallet : Landmark;
                return (
                  <label
                    key={channel}
                    className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-center text-[0.8125rem] font-semibold transition-colors ${
                      active ? "border-[var(--milon-focus)] bg-[var(--milon-selected)] text-[var(--counter-navy)]" : "border-[var(--counter-line)] text-muted-foreground hover:border-[var(--milon-focus)] hover:bg-[var(--milon-hover)]"
                    }`}
                  >
                    <input type="radio" name={`${idPrefix}-channel`} value={channel} checked={active} disabled={disabled} onChange={() => set({ channel, bank: undefined })} className="sr-only" />
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words">{PURCHASE_PAYMENT_CHANNEL_LABELS[channel][lang]}</span>
                  </label>
                );
              })}
            </div>
          </div>
          {value.channel === "bank_transfer" && (
            <div>
              <Label htmlFor={`${idPrefix}-ref`} className="text-[0.8125rem] font-medium text-foreground/80">{text("مرجع التحويل *", "Transfer reference *")}</Label>
              <Input id={`${idPrefix}-ref`} className="mt-1.5 h-11" dir="ltr" maxLength={100} value={value.reference} onChange={e => set({ reference: e.target.value })} placeholder="TRX-0001" />
            </div>
          )}
        </div>
      )}

      {showChannel && value.channel === "bank_transfer" && bankSelectionEnabled && <BankDocumentControl enabled currency={currency} paymentMethod={value.channel} value={value.bank} onChange={bank => set({ bank })} disabled={disabled} required />}

      {value.method !== "cash" && (
        <div>
          <Label htmlFor={`${idPrefix}-due`} className="text-[0.8125rem] font-medium text-foreground/80">{text("تاريخ الاستحقاق (اختياري)", "Due date (optional)")}</Label>
          <Input id={`${idPrefix}-due`} type="date" className="mt-1.5 h-11" dir="ltr" min={today} disabled={disabled} value={value.dueDate} onChange={e => set({ dueDate: e.target.value })} />
          <p className="mt-1.5 text-xs text-muted-foreground">{text("موعد تسديد المتبقي؛ يظهر في القائمة والتقارير ويُنبَّه عند تجاوزه.", "When the remainder is due; shown in the list and reports and flagged when overdue.")}</p>
        </div>
      )}

      {total > 0 && (
        <dl className="ppay-summary grid grid-cols-1 gap-2 rounded-2xl border border-[var(--counter-line)] bg-[var(--milon-hover,#f8fafc)] p-3 text-sm sm:grid-cols-3" aria-live="polite">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{text("الإجمالي", "Total")}</dt>
            <dd className="font-semibold tabular-nums" dir="ltr">{fmt(total, currency)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{text("يُدفع الآن", "Paid now")}</dt>
            <dd className="font-semibold tabular-nums text-emerald-700" dir="ltr">{fmt(paid, currency)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{text("يبقى دين", "Remaining debt")}</dt>
            <dd className={`font-semibold tabular-nums ${remaining > 0 ? "text-amber-700" : "text-muted-foreground"}`} dir="ltr">{fmt(remaining, currency)}</dd>
          </div>
          {supplierBalance !== undefined && (
            <div className="min-w-0 sm:col-span-3 border-t border-[var(--counter-line)] pt-2">
              <dt className="text-xs text-muted-foreground">{partyLabel ? text(uiCopy`رصيد ${partyLabel} بعد الشراء`, `${partyLabel} balance after purchase`) : text("الرصيد بعد الشراء", "Balance after purchase")}</dt>
              <dd className="font-semibold tabular-nums" dir="ltr">{fmt(supplierBalance + remaining, currency)}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
