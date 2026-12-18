/**
 * «شراء من زبون» — the store buys a (usually used) device from a walk-in
 * customer. The purchase still lives in supplier_purchases so stock, cost,
 * maintenance and profit flows stay unchanged; the seller, condition and
 * settlement evidence live in customer_purchases.
 *
 * supplier_purchases.supplier_id is NOT NULL and has no foreign key, so a
 * customer purchase carries this reserved marker instead of a real supplier.
 * It never matches a suppliers row and never changes a supplier balance.
 */
export const CUSTOMER_PURCHASE_SUPPLIER_ID = "__customer__";

export const CUSTOMER_DEVICE_CONDITIONS = ["excellent", "good", "needs_maintenance"] as const;
export type CustomerDeviceCondition = (typeof CUSTOMER_DEVICE_CONDITIONS)[number];

export const CUSTOMER_PURCHASE_SETTLEMENTS = ["cash", "payable", "partial"] as const;
export type CustomerPurchaseSettlement = (typeof CUSTOMER_PURCHASE_SETTLEMENTS)[number];

export const CUSTOMER_DEVICE_CONDITION_LABELS: Record<CustomerDeviceCondition, { ar: string; en: string }> = {
  excellent: { ar: "ممتاز", en: "Excellent" },
  good: { ar: "جيد", en: "Good" },
  needs_maintenance: { ar: "يحتاج صيانة", en: "Needs repair" },
};

export const CUSTOMER_PURCHASE_SETTLEMENT_LABELS: Record<CustomerPurchaseSettlement, { ar: string; en: string }> = {
  cash: { ar: "نقداً من القاصة", en: "Cash from till" },
  payable: { ar: "دين علينا للزبون", en: "Payable to customer" },
  partial: { ar: "جزئي: جزء نقداً والباقي دين", en: "Partial: part cash, rest owed" },
};

/** Maps the customer settlement onto the shared نقد / آجل / جزئي vocabulary. */
export const CUSTOMER_SETTLEMENT_TO_PAYMENT_METHOD = { cash: "cash", payable: "credit", partial: "partial" } as const;

/** Private storage prefix; the public storage proxy refuses it. */
export const CUSTOMER_PURCHASE_PRIVATE_PREFIX = "customer-purchase-private/";

export function isCustomerPurchaseSupplierId(value: string | null | undefined): boolean {
  return value === CUSTOMER_PURCHASE_SUPPLIER_ID;
}

/** Normalizes an IMEI the same way for checks and writes: trimmed, inner spaces removed. */
export function normalizeImei(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, "").trim();
}

/** IMEI / serial: 8–20 letters or digits (IMEI is 15 digits; serials vary). */
export function isPlausibleImei(value: string): boolean {
  return /^[0-9A-Za-z-]{8,20}$/.test(value);
}

/** Debt / debt-transaction note that links a payable back to its customer purchase. */
export const CUSTOMER_PURCHASE_DEBT_NOTE_PREFIX = "شراء من زبون ";
export function customerPurchaseDebtNote(customerPurchaseId: string) {
  return `${CUSTOMER_PURCHASE_DEBT_NOTE_PREFIX}${customerPurchaseId}`;
}
export function isCustomerPurchaseNote(note: string | null | undefined) {
  return typeof note === "string" && note.startsWith(`${CUSTOMER_PURCHASE_DEBT_NOTE_PREFIX}cpur-`);
}
