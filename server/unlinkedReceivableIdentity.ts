import { TRPCError } from "@trpc/server";
import { customerNameKey, customerPhoneKey } from "../shared/customerDirectory";
import { normalizeDebtCustomerName, normalizeDebtCustomerPhone, type DebtAccountIdentity } from "../shared/debtAccountIdentity";

// Both individual and grouped repairs must serialize on the same identity.
// This is a lock discriminator only; a shared key is not approval to post.
export function unlinkedLockIdentity(phone: string | null | undefined, name: string): string {
  return customerPhoneKey(phone ?? "") ?? customerNameKey(name);
}

function review(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "تعذر تحديد حساب الدين بأمان. راجع الاسم والهاتف واختر الحساب الصحيح عند التسليم الفردي، أو صحح بيانات الزبون أولاً.",
  });
}

// Only locked, eligible IQD receivables in the current store may be passed here.
// A loose name key can warn but must never establish ownership of a balance.
export function resolveUnlinkedReceivable<T extends DebtAccountIdentity>(
  source: DebtAccountIdentity,
  candidates: readonly T[],
): T | null {
  const name = customerNameKey(source.customerName ?? "");
  const phone = customerPhoneKey(source.customerPhone ?? "");
  if (!name || source.customerProfileId || (!phone && source.customerPhone?.trim())) return review();
  let match: T | null = null;
  for (const debt of candidates) {
    if (debt.customerProfileId) continue;
    const other = customerPhoneKey(debt.customerPhone ?? "");
    if (!phone || !other) {
      // Even malformed historical contact text must not mask a possible collision.
      const digits = normalizeDebtCustomerPhone(debt.customerPhone);
      if (customerNameKey(debt.customerName ?? "") === name ||
          (phone && digits && customerPhoneKey(digits) === phone)) return review();
      continue;
    }
    if (other !== phone) continue;
    if (match || normalizeDebtCustomerName(debt.customerName) !== normalizeDebtCustomerName(source.customerName)) return review();
    match = debt;
  }
  return match;
}

/** One grouped credit receipt must never charge several people sharing a phone. */
export function requireConsistentCreditRepairs(rows: readonly DebtAccountIdentity[]) {
  const first = rows[0];
  if (!first || !customerNameKey(first.customerName ?? "")) return review();
  const phone = customerPhoneKey(first.customerPhone ?? "");
  if (rows.length > 1 && !phone) return review();
  if (rows.some(row => customerPhoneKey(row.customerPhone ?? "") !== phone ||
      normalizeDebtCustomerName(row.customerName) !== normalizeDebtCustomerName(first.customerName))) return review();
}
