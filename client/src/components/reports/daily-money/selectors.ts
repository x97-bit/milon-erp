import type {
  DailyMoneyMovement,
  DailyMoneyReport,
  MoneyCategory,
} from "@shared/dailyMoney";

/**
 * Pure selectors for the daily money report. They only filter, count and
 * group figures the server already calculated; no amount is recomputed here.
 */

export type LedgerFilter = "all" | "in" | "out" | "cash" | "non_cash" | "owner";

export const LEDGER_FILTERS: ReadonlyArray<{ value: LedgerFilter; label: string }> = [
  { value: "all", label: "كل الحركات" },
  { value: "in", label: "الداخل" },
  { value: "out", label: "الخارج" },
  { value: "cash", label: "القاصة (نقد)" },
  { value: "non_cash", label: "غير نقدي" },
  { value: "owner", label: "السحب والإيداع" },
];

function matchesFilter(m: DailyMoneyMovement, filter: LedgerFilter) {
  switch (filter) {
    case "in":
      return m.direction === "in";
    case "out":
      return m.direction === "out";
    case "cash":
      return m.channel === "cash";
    case "non_cash":
      return m.channel !== "cash";
    case "owner":
      return m.category === "owner";
    default:
      return true;
  }
}

function searchText(m: DailyMoneyMovement) {
  return [m.typeLabel, m.categoryLabel, m.description, m.party, m.reference, m.actor, m.methodLabel, m.journalNumber ? `#${m.journalNumber}` : ""]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Ledger filter: direction/channel chip, free-text search and one category. */
export function filterDailyMovements(
  movements: DailyMoneyMovement[],
  filter: LedgerFilter,
  query: string,
  category: MoneyCategory | null,
) {
  const q = query.trim().toLowerCase();
  return movements.filter((m) => {
    if (!matchesFilter(m, filter)) return false;
    if (category && m.category !== category) return false;
    return q ? searchText(m).includes(q) : true;
  });
}

/** How many movements each filter chip would show (before search/category). */
export function ledgerFilterCounts(movements: DailyMoneyMovement[]): Record<LedgerFilter, number> {
  const counts: Record<LedgerFilter, number> = { all: 0, in: 0, out: 0, cash: 0, non_cash: 0, owner: 0 };
  for (const m of movements) {
    for (const option of LEDGER_FILTERS) {
      if (matchesFilter(m, option.value)) counts[option.value] += 1;
    }
  }
  return counts;
}

export interface MovementSums {
  inIQD: number;
  outIQD: number;
  inUSD: number;
  outUSD: number;
}

const roundUsd = (value: number) => Math.round(value * 100) / 100;

/** In/out sums of a filtered list (USD rounded to cents to avoid float noise). */
export function sumMovements(rows: DailyMoneyMovement[]): MovementSums {
  const sums = rows.reduce<MovementSums>((acc, m) => {
    if (m.direction === "in") {
      acc.inIQD += m.amountIQD;
      acc.inUSD += m.amountUSD;
    } else {
      acc.outIQD += m.amountIQD;
      acc.outUSD += m.amountUSD;
    }
    return acc;
  }, { inIQD: 0, outIQD: 0, inUSD: 0, outUSD: 0 });
  return { ...sums, inUSD: roundUsd(sums.inUSD), outUSD: roundUsd(sums.outUSD) };
}

export type TillState = "none" | "open" | "closed";

export interface TillStatus {
  state: TillState;
  label: string;
  /** The day's figures can still change (till open or day not finished). */
  provisional: boolean;
}

/** Till status for the report day (sessions carried over from other days are ignored). */
export function tillStatus(report: Pick<DailyMoneyReport, "date" | "sessions" | "isToday">): TillStatus {
  const own = report.sessions.filter((s) => s.sessionDate === report.date);
  if (own.length === 0) {
    return { state: "none", label: "لم تُفتح القاصة", provisional: report.isToday };
  }
  if (own.every((s) => s.status === "closed")) {
    return { state: "closed", label: "القاصة مغلقة بالعدّ", provisional: false };
  }
  return { state: "open", label: "القاصة مفتوحة", provisional: true };
}

export interface MethodSummaryRow {
  method: string;
  label: string;
  inIQD: number;
  outIQD: number;
  inUSD: number;
  outUSD: number;
  count: number;
}

/** Non-cash payment methods merged per method (one row with in and out). */
export function nonCashMethodRows(report: Pick<DailyMoneyReport, "byMethod">): MethodSummaryRow[] {
  const map = new Map<string, MethodSummaryRow>();
  for (const row of report.byMethod) {
    if (row.channel !== "non_cash") continue;
    const current = map.get(row.method) || { method: row.method, label: row.label, inIQD: 0, outIQD: 0, inUSD: 0, outUSD: 0, count: 0 };
    if (row.direction === "in") {
      current.inIQD += row.amountIQD;
      current.inUSD += row.amountUSD;
    } else {
      current.outIQD += row.amountIQD;
      current.outUSD += row.amountUSD;
    }
    current.count += row.count;
    map.set(row.method, current);
  }
  return Array.from(map.values())
    .map((row) => ({ ...row, inUSD: roundUsd(row.inUSD), outUSD: roundUsd(row.outUSD) }))
    .sort((a, b) => b.inIQD + b.outIQD - (a.inIQD + a.outIQD));
}

export const isNonZero = (iqd: number | null | undefined, usd?: number | null) => (iqd ?? 0) !== 0 || (usd ?? 0) !== 0;
