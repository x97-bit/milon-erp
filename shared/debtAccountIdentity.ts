export type DebtAccountIdentity = {
  customerName: string | null | undefined;
  customerPhone?: string | null | undefined;
  customerProfileId?: string | null | undefined;
};

/** Normalizes spacing/case only; names must still be an explicit match. */
export function normalizeDebtCustomerName(
  value: string | null | undefined
): string {
  return (value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ar");
}

/**
 * Compares phone numbers by their digits, including Arabic/Persian numerals.
 * This is deliberately not a fuzzy number matcher: a present target phone must
 * match a present account phone, and cannot fall back to a matching name.
 */
export function normalizeDebtCustomerPhone(
  value: string | null | undefined
): string {
  return (value || "")
    .trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, "");
}

/**
 * Local guard only; the server remains authoritative for debt ownership and
 * linkage. A name can match only when neither side supplied a phone number.
 */
export function debtAccountMatchesIdentity(
  account: DebtAccountIdentity,
  target: DebtAccountIdentity
): boolean {
  const accountProfile = account.customerProfileId || null;
  const targetProfile = target.customerProfileId || null;
  if (accountProfile || targetProfile) return accountProfile === targetProfile;
  const targetPhone = normalizeDebtCustomerPhone(target.customerPhone);
  const accountPhone = normalizeDebtCustomerPhone(account.customerPhone);

  if (targetPhone) return Boolean(accountPhone) && accountPhone === targetPhone;
  if (accountPhone) return false;

  const targetName = normalizeDebtCustomerName(target.customerName);
  const accountName = normalizeDebtCustomerName(account.customerName);
  return Boolean(targetName) && targetName === accountName;
}
