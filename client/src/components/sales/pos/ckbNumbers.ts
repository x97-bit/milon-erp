/** Presentation-only wording of the same whole-IQD display value used by the POS. */
const ONES = ["سفر", "یەک", "دوو", "سێ", "چوار", "پێنج", "شەش", "حەوت", "هەشت", "نۆ"];
const TEENS = ["دە", "یازدە", "دوازدە", "سیازدە", "چواردە", "پازدە", "شازدە", "حەڤدە", "هەژدە", "نۆزدە"];
const TENS = ["", "", "بیست", "سی", "چل", "پەنجا", "شەست", "حەفتا", "هەشتا", "نەوەد"];
const HUNDREDS = ["", "سەد", "دوو سەد", "سێ سەد", "چوار سەد", "پێنج سەد", "شەش سەد", "حەوت سەد", "هەشت سەد", "نۆ سەد"];

/** Accepts an already-rounded display integer, never a price calculation. */
export function spellSoraniInteger(value: string): string {
  const number = Number(value.replaceAll(",", ""));
  if (!Number.isSafeInteger(number) || number < 0) return value;
  const spell = (n: number): string => {
    if (n < 10) return ONES[n];
    if (n < 20) return TEENS[n - 10];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` و ${ONES[n % 10]}` : "");
    if (n < 1000) return HUNDREDS[Math.floor(n / 100)] + (n % 100 ? ` و ${spell(n % 100)}` : "");
    for (const [scale, label] of [[1_000_000_000_000, "تریلیۆن"], [1_000_000_000, "ملیار"], [1_000_000, "ملیۆن"], [1000, "هەزار"]] as const) {
      if (n >= scale) return `${spell(Math.floor(n / scale))} ${label}${n % scale ? ` و ${spell(n % scale)}` : ""}`;
    }
    return String(n);
  };
  return spell(number);
}

export function soraniAmountInWords(amount: number): string {
  // Match the existing Arabic wording's display-only rounding and absolute value.
  const display = Math.round(Math.abs(amount || 0)).toLocaleString("en-US");
  const words = spellSoraniInteger(display);
  return `${words} دیناری عێراقی${display === "0" ? "" : " تەنها"}`;
}

export const soraniLines = (n: number): string => `${n} جۆر`;
export const soraniUnits = (n: number): string => `${n} دانە`;
