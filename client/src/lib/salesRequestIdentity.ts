import "./browserUuid";
import { saleIntentFingerprint } from "@shared/saleCheckout";
import type { SalesFormData } from "@/types/sales";

// Older in-memory hook consumers may omit the identity. One form object is one
// operation, not one set of amounts: independent identical forms stay independent.
// Durable POS consumers still own and persist their explicit requestId.
const attempts = new WeakMap<SalesFormData, { fingerprint: string; requestId: string }>();
export function withSalesRequestIdentity(data: SalesFormData): SalesFormData {
  if (data.requestId) return data;
  const fingerprint = saleIntentFingerprint(data as unknown as Record<string, unknown>);
  let attempt = attempts.get(data);
  if (attempt && attempt.fingerprint !== fingerprint) {
    throw new Error("هناك محاولة بيع غير مؤكدة؛ صالح مرجعها قبل تغيير تفاصيلها");
  }
  if (!attempt) {
    attempt = { fingerprint, requestId: crypto.randomUUID() };
    attempts.set(data, attempt);
  }
  return { ...data, requestId: attempt.requestId };
}

// Only a confirmed server success closes the old caller's operation. A timeout,
// rejection or unrelated response must never create a fresh retry identity.
export function confirmSalesRequestIdentity(data: SalesFormData, requestId: string | undefined) {
  if (!data.requestId && attempts.get(data)?.requestId === requestId) attempts.delete(data);
}
