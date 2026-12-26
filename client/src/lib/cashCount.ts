import { parseCashInput, cashNumber, assertCashCapacity, cashDifference, displayCashAmount } from "../../../shared/cashMoney";
export { normalizeCashInput, parseCashInput } from "../../../shared/cashMoney";

/**
 * Cash counting for opening and closing the daily till: banknote-by-banknote
 * for IQD (or a typed total), a typed total for USD, with a readable breakdown
 * stored in the session notes so every count can be audited later.
 */

export const IQD_DENOMINATIONS = [50_000, 25_000, 10_000, 5_000, 1_000, 500, 250] as const;

export type CashCount = {
  /** "notes" = count each IQD banknote; "total" = type the IQD total directly. */
  mode: "notes" | "total";
  notes: Record<string, string>;
  totalIQD: string;
  usd: string;
};

export function emptyCashCount(mode: CashCount["mode"] = "notes"): CashCount {
  return { mode, notes: {}, totalIQD: "", usd: "" };
}

export type CashCountResult = {
  iqd: number;
  usd: number;
  /** null when valid, otherwise an Arabic reason. */
  error: string | null;
  /** True once anything was entered (a count of zero still counts as entered). */
  touched: boolean;
  /** e.g. «50,000×4 + 1,000×12»; empty when typed as a total. */
  breakdown: string;
};

function parseWhole(value: string): number | null { return parseCashInput(value, "IQD"); }
function parseUsd(value: string): number | null { return parseCashInput(value, "USD"); }

export function formatIqd(value: number): string {
  return `${Math.round(value).toLocaleString("en-US")} IQD`;
}

export function formatUsd(value: number): string {
  return `${(Math.round(value * 100) / 100).toLocaleString("en-US")} USD`;
}

export function cashCountTotals(count: CashCount): CashCountResult {
  let iqd = 0;
  let breakdown = "";
  let touched = count.usd.trim() !== "";
  if (count.mode === "notes") {
    const parts: string[] = [];
    for (const denomination of IQD_DENOMINATIONS) {
      const raw = count.notes[String(denomination)] ?? "";
      if (raw.trim() !== "") touched = true;
      const pieces = parseWhole(raw);
      if (pieces === null) {
        return { iqd: 0, usd: 0, error: `عدد أوراق فئة ${denomination.toLocaleString("en-US")} يجب أن يكون رقماً صحيحاً`, touched: true, breakdown: "" };
      }
      if (pieces > 0) {
        try {
          iqd = cashNumber(assertCashCapacity(BigInt(iqd) + BigInt(denomination) * BigInt(pieces), "IQD"), "IQD");
        } catch {
          return { iqd: 0, usd: 0, error: "المبلغ المعدود أكبر من المسموح", touched: true, breakdown: "" };
        }
        parts.push(`${denomination.toLocaleString("en-US")}×${pieces}`);
      }
    }
    breakdown = parts.join(" + ");
  } else {
    if (count.totalIQD.trim() !== "") touched = true;
    const total = parseWhole(count.totalIQD);
    if (total === null) {
      return { iqd: 0, usd: 0, error: "المبلغ بالدينار يجب أن يكون رقماً صحيحاً بلا فواصل", touched: true, breakdown: "" };
    }
    iqd = total;
  }
  const usd = parseUsd(count.usd);
  if (usd === null) {
    return { iqd, usd: 0, error: "المبلغ بالدولار يجب أن يكون رقماً (حتى منزلتين عشريتين)", touched: true, breakdown };
  }
  if (!Number.isSafeInteger(iqd)) {
    return { iqd: 0, usd, error: "المبلغ المعدود أكبر من المسموح", touched: true, breakdown: "" };
  }
  return { iqd, usd, error: null, touched, breakdown };
}

/** Session note line recording how the cash was counted. */
export function cashCountNote(label: "فتح" | "إغلاق", result: CashCountResult, userNote: string): string | undefined {
  const lines: string[] = [];
  const note = userNote.trim();
  if (note) lines.push(note);
  if (result.breakdown) lines.push(`عدّ ${label}: ${result.breakdown} = ${formatIqd(result.iqd)}`);
  if (result.usd > 0) lines.push(`دولار ${label}: ${formatUsd(result.usd)}`);
  return lines.length ? lines.join("\n") : undefined;
}

export type CashDifference = { iqd: number; usd: number };

/** «متطابق», «عجز 5,000 IQD», «فائض 2 USD» … */
export function describeDifference(difference: CashDifference): string {
  difference = { iqd: displayCashAmount(difference.iqd, "IQD"), usd: displayCashAmount(difference.usd, "USD") };
  const parts: string[] = [];
  if (difference.iqd !== 0) parts.push(`${difference.iqd < 0 ? "عجز" : "فائض"} ${formatIqd(Math.abs(difference.iqd))}`);
  if (difference.usd !== 0) parts.push(`${difference.usd < 0 ? "عجز" : "فائض"} ${formatUsd(Math.abs(difference.usd))}`);
  return parts.length ? parts.join(" و") : "متطابق";
}

/**
 * Opening count vs the last closing count. Cash normally stays in the shop
 * overnight, so any change needs a written reason (owner took cash, etc.).
 */
export function openingGap(result: CashCountResult, lastClose: { iqd: number; usd: number } | null): CashDifference | null {
  if (!lastClose) return null;
  const gap = { iqd: cashDifference(result.iqd, lastClose.iqd, "IQD"), usd: cashDifference(result.usd, lastClose.usd, "USD") };
  return gap.iqd === 0 && gap.usd === 0 ? null : gap;
}

/** HH:MM in Baghdad time, or null for a missing/invalid timestamp. */
export function formatBaghdadTime(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Baghdad" });
}
