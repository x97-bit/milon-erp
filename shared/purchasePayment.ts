/**
 * Payment terms of a purchase: cash (نقد), credit (آجل) or partial (جزئي).
 *
 * One pure module shared by the server (authoritative validation, posting) and
 * the client (live paid / remaining preview) so both can never disagree.
 * Currencies are never mixed: every figure is in the purchase currency.
 */
export const PURCHASE_PAYMENT_METHODS = ["cash", "credit", "partial"] as const;
export type PurchasePaymentMethod = (typeof PURCHASE_PAYMENT_METHODS)[number];

export const PURCHASE_PAYMENT_CHANNELS = ["cash", "bank_transfer"] as const;
export type PurchasePaymentChannel = (typeof PURCHASE_PAYMENT_CHANNELS)[number];

export type PurchasePaymentStatus = "paid" | "partial" | "credit";

export const PURCHASE_PAYMENT_METHOD_LABELS: Record<PurchasePaymentMethod, { ar: string; en: string }> = {
  cash: { ar: "نقد", en: "Cash" },
  credit: { ar: "آجل", en: "Credit" },
  partial: { ar: "جزئي", en: "Partial" },
};

export const PURCHASE_PAYMENT_STATUS_LABELS: Record<PurchasePaymentStatus, { ar: string; en: string }> = {
  paid: { ar: "مدفوع", en: "Paid" },
  partial: { ar: "جزئي", en: "Partial" },
  credit: { ar: "آجل", en: "On credit" },
};

export const PURCHASE_PAYMENT_CHANNEL_LABELS: Record<PurchasePaymentChannel, { ar: string; en: string }> = {
  cash: { ar: "من القاصة", en: "From the till" },
  bank_transfer: { ar: "تحويل بنكي", en: "Bank transfer" },
};

export type PurchaseCurrency = "IQD" | "USD";

/** IQD has no fractional unit in this system; USD keeps cents. */
export function roundMoney(value: number, currency: PurchaseCurrency): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return currency === "IQD" ? Math.round(n) : Math.round(n * 100 + (n >= 0 ? 1e-9 : -1e-9)) / 100;
}

export type PaymentSplitInput = {
  total: number;
  currency: PurchaseCurrency;
  method: PurchasePaymentMethod;
  /** Required for «partial»; ignored for cash (= total) and credit (= 0). */
  paidAmount?: number | null;
};

export type PaymentSplit =
  | { ok: true; paid: number; remaining: number; status: PurchasePaymentStatus }
  | { ok: false; error: "invalid_total" | "paid_required" | "paid_not_positive" | "paid_not_below_total" | "invalid_precision" };

export const PAYMENT_SPLIT_ERRORS_AR: Record<Extract<PaymentSplit, { ok: false }>["error"], string> = {
  invalid_total: "إجمالي الشراء غير صالح",
  paid_required: "اكتب المبلغ المدفوع الآن",
  paid_not_positive: "المبلغ المدفوع الآن يجب أن يكون أكبر من صفر",
  paid_not_below_total: "المبلغ المدفوع يجب أن يكون أقل من إجمالي الشراء؛ اختر «نقد» للدفع الكامل",
  invalid_precision: "المبلغ يجب ألا يزيد عن منزلتين عشريتين (والدينار بلا كسور)",
};
export const PAYMENT_SPLIT_ERRORS_EN: Record<Extract<PaymentSplit, { ok: false }>["error"], string> = {
  invalid_total: "The purchase total is invalid",
  paid_required: "Enter the amount paid now",
  paid_not_positive: "The amount paid now must be greater than zero",
  paid_not_below_total: "The amount paid must be below the total; choose Cash to pay in full",
  invalid_precision: "Amount allows up to 2 decimals (IQD has none)",
};

function hasValidPrecision(value: number, currency: PurchaseCurrency): boolean {
  const scaled = currency === "IQD" ? value : value * 100;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** Splits a purchase total into «paid now» and «remaining debt» for the chosen method. */
export function computePaymentSplit(input: PaymentSplitInput): PaymentSplit {
  const { currency, method } = input;
  const total = Number(input.total);
  if (!Number.isFinite(total) || total <= 0) return { ok: false, error: "invalid_total" };
  if (!hasValidPrecision(total, currency)) return { ok: false, error: "invalid_precision" };
  if (method === "cash") return { ok: true, paid: roundMoney(total, currency), remaining: 0, status: "paid" };
  if (method === "credit") return { ok: true, paid: 0, remaining: roundMoney(total, currency), status: "credit" };
  if (input.paidAmount === undefined || input.paidAmount === null || (typeof input.paidAmount === "number" && Number.isNaN(input.paidAmount))) {
    return { ok: false, error: "paid_required" };
  }
  const paid = Number(input.paidAmount);
  if (!Number.isFinite(paid)) return { ok: false, error: "paid_required" };
  if (!hasValidPrecision(paid, currency)) return { ok: false, error: "invalid_precision" };
  if (paid <= 0) return { ok: false, error: "paid_not_positive" };
  const roundedPaid = roundMoney(paid, currency);
  const roundedTotal = roundMoney(total, currency);
  if (roundedPaid >= roundedTotal) return { ok: false, error: "paid_not_below_total" };
  return { ok: true, paid: roundedPaid, remaining: roundMoney(roundedTotal - roundedPaid, currency), status: "partial" };
}

/** Status of the payment made AT PURCHASE TIME (initial snapshot, minus a reversed purchase payment). It is not the current debt: later general supplier settlements are not allocated to individual purchases. */
export function derivePaymentStatus(total: number, effectivePaid: number, currency: PurchaseCurrency = "IQD"): PurchasePaymentStatus {
  const t = roundMoney(total, currency);
  const p = Math.max(0, roundMoney(effectivePaid, currency));
  if (t > 0 && p >= t) return "paid";
  if (p > 0) return "partial";
  return "credit";
}

/** YYYY-MM-DD that is a real calendar date. */
export function isValidDueDate(value: string | null | undefined): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A due date is meaningful only while something is still owed, and never before the purchase date. */
export function dueDateProblem(dueDate: string | null | undefined, purchaseDate: string, remaining: number): "none" | "not_needed" | "invalid" | "before_purchase" {
  if (!dueDate) return "none";
  if (remaining <= 0) return "not_needed";
  if (!isValidDueDate(dueDate)) return "invalid";
  if (dueDate < purchaseDate) return "before_purchase";
  return "none";
}

export const DUE_DATE_ERRORS_AR = {
  not_needed: "تاريخ الاستحقاق لا يخص الشراء النقدي",
  invalid: "تاريخ الاستحقاق غير صالح",
  before_purchase: "تاريخ الاستحقاق لا يسبق تاريخ الشراء",
} as const;
export const DUE_DATE_ERRORS_EN = {
  not_needed: "A due date does not apply to a cash purchase",
  invalid: "The due date is invalid",
  before_purchase: "The due date cannot be before the purchase date",
} as const;

export function isOverdue(dueDate: string | null | undefined, today: string, remaining: number): boolean {
  return Boolean(dueDate) && remaining > 0 && String(dueDate) < today;
}

export type PurchasePaymentSummary = {
  method: PurchasePaymentMethod;
  status: PurchasePaymentStatus;
  currency: PurchaseCurrency;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string | null;
  channel: PurchasePaymentChannel | null;
  /** The payment recorded at purchase time was later reversed. */
  paymentReversed: boolean;
};
