export type ConsolidatedAccountingExport = {
  generatedAt: string;
  store: { id: string; name: string };
  period: { startDate: string; endDate: string };
  report: {
    itemBreakdown?: import("./accountingItemCategories").AccountingItemBreakdown;
    revenue: { phoneSales: number; phoneSalesUSD: number; accessories: number; externalMaintenance: number; returns: number; total: number };
    costs: { phonePurchase: number; accessories: number; externalMaintenance: number; expenses: number; payroll?: number; payrollUSD?: number; warrantyRefunds?: number; warrantyReplacements?: number; total: number };
    profit: { gross: number | null; net: number | null; margin: string | null; knownNet?: number; knownGross?: number };
    counts: { phoneSales: number; accessories: number; externalMaintenance: number; returns: number };
    expensesByCategory: Array<{ category: string; totalDinar: string | number | null; count: number }>;
    dailySales: Array<{ date: string; revenue: number; count: number }>;
  };
  cashFlow: {
    inflows: Array<{ type: string | null; total: number; count: number }>;
    outflows: Array<{ type: string | null; total: number; count: number }>;
    totalIn: number;
    totalOut: number;
    netFlow: number;
    source: "journal" | "direct";
  };
  receivables: {
    /** IQD totals. USD balances are kept apart in the *USD fields and never summed with IQD. */
    debts: { items: Array<Record<string, unknown>>; total: number; totalUSD?: number };
    installments: { items: Array<Record<string, unknown>>; total: number; totalUSD?: number };
    delivery: { items: Array<Record<string, unknown>>; total: number };
    aging: Record<string, number>;
    agingUSD?: Record<string, number>;
    collectionPriority: Array<Record<string, unknown>>;
    grandTotal: number;
    grandTotalUSD?: number;
  };
  reconciliation: {
    status: "closed" | "partially_closed" | "open";
    periods: Array<{ id: string; status: "open" | "closed"; periodStart: string; periodEnd: string; closingNotes: string | null; closedAt: string | null; reopenedAt: string | null }>;
  };
};

type ConsolidatedAccountingPeriodRow = {
  id: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  closingNotes: string | null;
  closedAt: Date | null;
  reopenedAt: Date | null;
};

export function assembleConsolidatedAccountingExport(input: {
  generatedAt: string;
  store: { id: string; name: string };
  startDate: string;
  endDate: string;
  report: ConsolidatedAccountingExport["report"];
  cashFlowReport: ConsolidatedAccountingExport["cashFlow"];
  receivablesReport: ConsolidatedAccountingExport["receivables"];
  accountingPeriods: ConsolidatedAccountingPeriodRow[];
}): ConsolidatedAccountingExport {
  const overlappingPeriods = input.accountingPeriods.filter((period) => period.periodStart <= input.endDate && period.periodEnd >= input.startDate);
  // Date-only bounds are inclusive calendar days; UTC avoids local DST shifts.
  const dayMs = 86_400_000;
  const rangeStart = Date.parse(`${input.startDate}T00:00:00.000Z`);
  const rangeEnd = Date.parse(`${input.endDate}T00:00:00.000Z`);
  const closedIntervals = overlappingPeriods
    .filter((period) => period.status === "closed")
    .map((period) => ({
      start: Math.max(rangeStart, Date.parse(`${period.periodStart}T00:00:00.000Z`)),
      end: Math.min(rangeEnd, Date.parse(`${period.periodEnd}T00:00:00.000Z`)),
    }))
    .sort((a, b) => a.start - b.start);

  let coveredThrough = rangeStart - dayMs;
  for (const interval of closedIntervals) {
    // Merge overlaps and next-day adjacency, but never skip an uncovered day.
    if (interval.start > coveredThrough + dayMs) break;
    coveredThrough = Math.max(coveredThrough, interval.end);
    if (coveredThrough >= rangeEnd) break;
  }
  const fullyClosed = coveredThrough >= rangeEnd;
  const partlyClosed = !fullyClosed && overlappingPeriods.some((period) => period.status === "closed");

  return {
    generatedAt: input.generatedAt,
    store: input.store,
    period: { startDate: input.startDate, endDate: input.endDate },
    report: input.report,
    cashFlow: input.cashFlowReport,
    receivables: input.receivablesReport,
    reconciliation: {
      status: fullyClosed ? "closed" : partlyClosed ? "partially_closed" : "open",
      periods: overlappingPeriods.map((period) => ({
        id: period.id,
        status: period.status === "closed" ? "closed" : "open",
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        closingNotes: period.closingNotes,
        closedAt: period.closedAt?.toISOString() || null,
        reopenedAt: period.reopenedAt?.toISOString() || null,
      })),
    },
  };
}
