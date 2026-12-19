/**
 * `/stats` («الإحصائيات والأرباح») was retired when the Reports app was
 * introduced. Old bookmarks and deep links keep working: operational tabs go to
 * `/reports`, financial tabs go to Accounting → «التحليل المالي».
 */
import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { isFinancialAnalysisView } from "@/lib/financialAnalysisViews";
import { isReportPeriod } from "@/lib/reportsPeriod";

const OPERATIONAL_TAB_MAP: Record<string, "sales" | "purchases" | "returns" | "stock"> = {
  sales: "sales",
  sellers: "sales",
  turnover: "sales",
  purchases: "purchases",
  returns: "returns",
  inventory: "stock",
  stock: "stock",
};

export function resolveStatsRedirect(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const tab = params.get("tab") ?? "";
  const operational = OPERATIONAL_TAB_MAP[tab];
  if (operational) {
    const next = new URLSearchParams({ tab: operational });
    const period = params.get("period");
    if (period && isReportPeriod(period)) next.set("period", period);
    if (period === "custom") {
      // Preserve incomplete/reversed values too: Reports validates and blocks
      // the query instead of silently replacing the requested financial scope.
      next.set("from", params.get("from") ?? "");
      next.set("to", params.get("to") ?? "");
    }
    return `/reports?${next.toString()}`;
  }
  if (isFinancialAnalysisView(tab)) {
    const next = new URLSearchParams({ section: "analysis", tab });
    const period = params.get("period");
    if (isReportPeriod(period)) next.set("legacyPeriod", period);
    return `/accounting?${next.toString()}`;
  }
  return "/reports";
}

export default function StatsRedirect() {
  const search = useSearch();
  const [, navigate] = useLocation();
  useEffect(() => {
    navigate(resolveStatsRedirect(search), { replace: true });
  }, [navigate, search]);
  return null;
}
