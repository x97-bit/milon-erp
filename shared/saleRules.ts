import { businessDate } from "./businessDate";

/**
 * Sale recording rules shared by the server (enforcement) and the sales
 * screen (the same checks before submitting, so staff see the reason early).
 */

export const PAYMENT_REFERENCE_MIN_LENGTH = 3;
export const PAYMENT_REFERENCE_MAX_LENGTH = 100;

export type SalePaymentShape = {
  paymentMethod?: "cash" | "electronic" | null;
  saleType?: "cash" | "credit" | "installment" | "delivery" | "partial" | null;
  /** Instalment down payment received at the counter now. */
  downPayment?: number | null;
  /** Partial sale: amount received at the counter now. */
  paidNow?: number | null;
};

/**
 * Money received now by transfer/card must carry its transfer reference, so a
 * cash sale cannot be booked as "electronic" to keep it out of the till.
 * Credit and delivery sales receive nothing at the counter, so they need none.
 */
export function saleNeedsPaymentReference(sale: SalePaymentShape): boolean {
  if (sale.paymentMethod !== "electronic") return false;
  const saleType = sale.saleType || "cash";
  if (saleType === "cash") return true;
  if (saleType === "installment") return (sale.downPayment || 0) > 0;
  if (saleType === "partial") return (sale.paidNow || 0) > 0;
  return false;
}

/** Arabic error for a missing/short transfer reference, or null when valid. */
export function paymentReferenceError(sale: SalePaymentShape & { paymentReference?: string | null }): string | null {
  if (!saleNeedsPaymentReference(sale)) return null;
  const reference = (sale.paymentReference || "").trim();
  if (reference.length < PAYMENT_REFERENCE_MIN_LENGTH) {
    return "الدفع الإلكتروني يحتاج رقم الحوالة أو المرجع (3 أحرف على الأقل) لتمييزه عن النقد";
  }
  if (reference.length > PAYMENT_REFERENCE_MAX_LENGTH) {
    return "رقم الحوالة أطول من المسموح (100 حرف)";
  }
  return null;
}

/** Store owner / platform roles that may record a sale on an earlier date. */
export function canBackdateSale(role: string | null | undefined): boolean {
  return role === "store_admin" || role === "admin" || role === "root";
}

/**
 * Employees record sales on today's business date only; an earlier or later
 * date would move the sale out of the till session that received its money.
 */
export function employeeSaleDateError(role: string | null | undefined, saleDate: string, today: string): string | null {
  if (canBackdateSale(role)) return null;
  if (saleDate !== today) {
    return "يسجّل الموظف البيع بتاريخ اليوم فقط؛ تسجيل بيع بتاريخ آخر من صلاحية صاحب المتجر";
  }
  return null;
}

export type SalesTillState = {
  /** open = today's till is open; closed = no open till; stale = a till from an earlier day is still open. */
  state: "open" | "closed" | "stale";
  sessionDate: string | null;
  openedBy: string | null;
  openedAt: Date | null;
  today: string;
};

/** Today's till state for the sales screen (never includes balances). */
export function describeSalesTill(session: { sessionDate?: string | null; openedBy?: string | null; openedAt?: Date | null } | null, today: string = businessDate()): SalesTillState {
  if (!session) return { state: "closed", sessionDate: null, openedBy: null, openedAt: null, today };
  const sessionDate = session.sessionDate || null;
  return {
    state: sessionDate && sessionDate < today ? "stale" : "open",
    sessionDate,
    openedBy: session.openedBy || null,
    openedAt: session.openedAt || null,
    today,
  };
}
