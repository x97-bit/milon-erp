type InstallmentMoney = string | number | null | undefined;

type InstallmentPaymentSuggestionInput = {
  monthlyPayment: InstallmentMoney;
  remainingAmount: InstallmentMoney;
  currency: string | null | undefined;
};

function minorUnits(value: InstallmentMoney, decimals: number): number | null {
  // DECIMAL columns arrive as strings. Parse before converting to numbers so
  // USD cents and whole IQD never depend on floating-point multiplication.
  const match = String(value ?? "").trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (/[1-9]/.test(fraction.slice(decimals))) return null;
  const minor = BigInt(match[1]) * (decimals === 2 ? 100n : 1n)
    + BigInt(fraction.slice(0, decimals).padEnd(decimals, "0") || "0");
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

/** A payment-form default only; the server must revalidate the live balance. */
export function suggestedInstallmentPayment(installment: InstallmentPaymentSuggestionInput): string {
  if (installment.currency !== "IQD" && installment.currency !== "USD") return "";
  const decimals = installment.currency === "USD" ? 2 : 0;
  const monthly = minorUnits(installment.monthlyPayment, decimals);
  const remaining = minorUnits(installment.remainingAmount, decimals);
  // Do not invent a payable amount from missing, corrupt, or settled records.
  if (monthly === null || remaining === null || monthly <= 0 || remaining <= 0) return "";
  const suggested = Math.min(monthly, remaining);
  if (decimals === 0) return String(suggested);
  return `${Math.floor(suggested / 100)}.${String(suggested % 100).padStart(2, "0")}`;
}
