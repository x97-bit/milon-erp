/** Cash/journal monetary boundary. Pure: importing it never opens a connection. */
export type CashCurrency = "IQD" | "USD";
export const CASH_IQD_MAX = 2_147_483_647n;
export const CASH_IQD_MIN = -2_147_483_648n;
export const CASH_USD_MAX_MINOR = 999_999_999_999n; // DECIMAL(12,2)
const SAFE_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

/** Equivalent glyphs only: never strip a sign, separator or invalid character. */
export function normalizeCashInput(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  }).replace(/٫/g, ".").replace(/٬/g, ",");
}

/** Exact units from a canonical database/API amount (no rounding of input). */
export function cashMinor(value: string | number | null | undefined, currency: CashCurrency): bigint {
  if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError("المبلغ يجب أن يكون محدوداً");
  const raw = String(value ?? 0);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) throw new RangeError("صيغة المبلغ غير صالحة");
  const fraction = match[3] ?? "";
  const scale = currency === "USD" ? 2 : 0;
  if (fraction.slice(scale).replace(/0/g, "")) throw new RangeError(currency === "USD" ? "الدولار يقبل منزلتين عشريتين فقط" : "الدينار يقبل أعداداً صحيحة فقط");
  const units = BigInt(match[2]) * (currency === "USD" ? 100n : 1n) + BigInt(fraction.slice(0, scale).padEnd(scale, "0") || "0");
  return match[1] ? -units : units;
}

export function cashDecimal(minor: bigint, currency: CashCurrency): string {
  if (currency === "IQD") return minor.toString();
  const absolute = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

/** Only JSON-safe numbers with exactly representable integer minor units. */
export function cashNumber(minor: bigint, currency: CashCurrency): number {
  if (minor > SAFE_MINOR || minor < -SAFE_MINOR) throw new RangeError("إجمالي النقد أكبر من حد الدقة الآمن");
  const amount = Number(cashDecimal(minor, currency));
  if (cashMinor(amount, currency) !== minor) throw new RangeError("إجمالي النقد لا يمكن عرضه دون فقد الدقة");
  return amount;
}

export function assertCashCapacity(minor: bigint, currency: CashCurrency, signed = false): bigint {
  const maximum = currency === "IQD" ? CASH_IQD_MAX : CASH_USD_MAX_MINOR;
  const minimum = signed ? (currency === "IQD" ? CASH_IQD_MIN : -maximum) : 0n;
  if (minor < minimum || minor > maximum) throw new RangeError("المبلغ أكبر من سعة التخزين المسموحة أو سالب");
  return minor;
}

export function cashWriteAmount(value: number | undefined, currency: CashCurrency): number {
  return cashNumber(assertCashCapacity(cashMinor(value, currency), currency), currency);
}

/** User input allows only ungrouped digits or correctly grouped thousands. */
export function parseCashInput(value: string, currency: CashCurrency): number | null {
  const raw = normalizeCashInput(value).trim();
  if (!raw) return 0;
  const pattern = currency === "USD"
    ? /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/
    : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
  if (!pattern.test(raw)) return null;
  try {
    return cashNumber(assertCashCapacity(cashMinor(raw.replace(/,/g, ""), currency), currency), currency);
  } catch {
    return null;
  }
}

export function cashDifference(actual: string | number, expected: string | number, currency: CashCurrency): number {
  return cashNumber(cashMinor(actual, currency) - cashMinor(expected, currency), currency);
}

/** Display only: canonicalize legacy binary noise, never use to validate writes. */
export function displayCashAmount(value: number, currency: CashCurrency): number {
  if (!Number.isFinite(value)) throw new RangeError("المبلغ يجب أن يكون محدوداً");
  return cashNumber(cashMinor(value.toFixed(currency === "USD" ? 2 : 0), currency), currency);
}

export type CashBalanceTotals = {
  totalInIQD?: string | number | null;
  totalOutIQD?: string | number | null;
  totalInUSD?: string | number | null;
  totalOutUSD?: string | number | null;
};

export function exactCashBalances(openingIQD: string | number, openingUSD: string | number, totals: CashBalanceTotals = {}) {
  const inIQD = cashMinor(totals.totalInIQD, "IQD"), outIQD = cashMinor(totals.totalOutIQD, "IQD");
  const inUSD = cashMinor(totals.totalInUSD, "USD"), outUSD = cashMinor(totals.totalOutUSD, "USD");
  return {
    expectedIQD: cashNumber(cashMinor(openingIQD, "IQD") + inIQD - outIQD, "IQD"),
    expectedUSD: cashNumber(cashMinor(openingUSD, "USD") + inUSD - outUSD, "USD"),
    totalInIQD: cashNumber(inIQD, "IQD"), totalOutIQD: cashNumber(outIQD, "IQD"),
    totalInUSD: cashNumber(inUSD, "USD"), totalOutUSD: cashNumber(outUSD, "USD"),
  };
}
