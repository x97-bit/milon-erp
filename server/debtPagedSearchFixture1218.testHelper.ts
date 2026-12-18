import { matchesDebtAgingFilters, summarizeDebtAging } from "../client/src/components/debts/DebtAgingModel";
import { businessDate } from "../shared/businessDate";
import { normalizeDebtDirection } from "../shared/debtDirection";
import { normalizeDebtSearchPhone } from "./debtPagedSearch";

/** Synthetic UI-transport fixture, not a production data source or query implementation. */
export function debtSearchFixturePage1218(source: any[], input: any = {}, today = businessDate()) {
  const search = String(input.search || "").trim().toLowerCase();
  const phone = normalizeDebtSearchPhone(search);
  const matched = source.filter(row => {
    if (input.direction && input.direction !== "all" && normalizeDebtDirection(row.direction) !== input.direction) return false;
    if (input.status && input.status !== "all" && row.status !== input.status) return false;
    if (input.currency && input.currency !== "all" && row.currency !== input.currency) return false;
    if (search && ![row.id, row.customerName, row.customerPhone, row.description].some(value => String(value || "").toLowerCase().includes(search))
      && !(/^[0-9]+$/.test(phone) && normalizeDebtSearchPhone(row.customerPhone || "").includes(phone))) return false;
    return matchesDebtAgingFilters(row, { aging: input.aging || "all", today, dateBasis: input.dateBasis || "created", from: input.dateFrom || "", to: input.dateTo || "" });
  });
  const sign = input.sortDirection === "asc" ? 1 : -1;
  const field = input.sortField || "createdAt";
  matched.sort((a, b) => {
    const aValue = field === "createdAt" ? new Date(a[field] || 0).getTime() : field === "customerName" ? a[field] : Number(a[field]);
    const bValue = field === "createdAt" ? new Date(b[field] || 0).getTime() : field === "customerName" ? b[field] : Number(b[field]);
    return sign * ((aValue < bValue ? -1 : aValue > bValue ? 1 : 0) || a.id.localeCompare(b.id));
  });
  const agingReport = summarizeDebtAging(matched, today);
  const pageSize = input.pageSize || 50;
  const pageCount = Math.max(1, Math.ceil(matched.length / pageSize));
  const page = Math.min(input.page || 1, pageCount);
  return {
    rows: matched.slice((page - 1) * pageSize, page * pageSize), totalCount: matched.length,
    page, pageCount, pageSize, today, agingReport,
    summary: { count: matched.length,
      receivable: { iqd: agingReport.total.receivable.remainingIQD, usd: agingReport.total.receivable.remainingUSD },
      payable: { iqd: agingReport.total.payable.remainingIQD, usd: agingReport.total.payable.remainingUSD },
    },
  };
}
