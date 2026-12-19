export type SaleCheckoutIdentity = {
  saleType?: string;
  customerName: string;
  customerProfileId?: string | null;
  guest?: boolean;
};

/** Guest is a deliberate transaction state, never an inferred customer identity. */
export function saleCheckoutIdentityError(input: SaleCheckoutIdentity, workflow: boolean): "profile" | "identity" | "recipient" | "conflict" | null {
  if (!workflow) return null;
  if (input.guest && input.customerProfileId) return "conflict";
  if (["credit", "partial", "installment"].includes(input.saleType || "cash") && (!input.customerProfileId || input.guest)) return "profile";
  if (!input.customerProfileId && input.guest !== true) return "identity";
  if (input.saleType === "delivery" && !input.customerName.trim()) return "recipient";
  return null;
}

/** Opaque balance revisions may change during a retry; the posted invoice intent may not. */
export function saleIntentFingerprint(input: Record<string, unknown>): string {
  const { requestId: _requestId, customerBalanceVersion: _version, ...intent } = input;
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value;
  return JSON.stringify(canonical(intent));
}
