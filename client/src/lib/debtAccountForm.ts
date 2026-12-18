const MAX_MINOR = 99_999_999_999_999n; // decimal(14,2)

/** Full-value parser, never parseFloat: commas/signs/exponents are not silently accepted. */
export function parseDebtAccountAmount(raw: string): number | null {
  const value = raw
    .trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, ".");
  const match = value.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const minor =
    BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0") || "0");
  return minor > 0n && minor <= MAX_MINOR ? Number(minor) / 100 : null;
}
