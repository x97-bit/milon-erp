import { businessDate } from "@shared/businessDate";
import { financialRange, validFinancialDate } from "@shared/financialRange";

/** Shared period filter for the /reports hub (Baghdad business calendar). */
export type ReportPeriod = "all" | "today" | "week" | "month" | "last30" | "previousMonth" | "year" | "custom";
export const REPORT_PERIODS: readonly ReportPeriod[] = ["all", "today", "week", "month", "last30", "previousMonth", "year", "custom"];
export type ReportRange = { startDate?: string; endDate?: string };

export function isReportPeriod(value: unknown): value is ReportPeriod {
  return typeof value === "string" && (REPORT_PERIODS as readonly string[]).includes(value);
}

/**
 * Resolves the selected period to the server input. `all` sends no range.
 * Custom ranges must be complete and ordered; otherwise an error key is returned
 * and the caller must not query (no silent fallback to another period).
 */
export function resolveReportRange(
  period: ReportPeriod,
  custom: { startDate: string; endDate: string },
  today: string = businessDate(),
): { range: ReportRange | undefined; error: null | "incomplete" | "order" } {
  switch (period) {
    case "all":
      return { range: undefined, error: null };
    case "today":
    case "week":
    case "month":
    case "last30":
    case "previousMonth":
    case "year":
      return { range: financialRange(period, today), error: null };
    case "custom": {
      const { startDate, endDate } = custom;
      if (!validFinancialDate(startDate) || !validFinancialDate(endDate)) return { range: undefined, error: "incomplete" };
      if (startDate > endDate) return { range: undefined, error: "order" };
      return { range: { startDate, endDate }, error: null };
    }
  }
}
