import { useEffect, useState } from "react";
import { businessDate, businessDayStartUtc } from "@shared/businessDate";
import { normalizeDebtDirection, type DebtDirection } from "@shared/debtDirection";

export const DEBT_AGING_BUCKETS = ["no_due", "not_due", "today", "1_7", "8_30", "31_60", "61_90", "over_90", "paid"] as const;
export type DebtAgingBucket = typeof DEBT_AGING_BUCKETS[number];
export type DebtAgingFilter = "all" | DebtAgingBucket;
export type DebtDateBasis = "created" | "due";
export interface DebtAgingRow {
  dueDate?: unknown;
  createdAt?: unknown;
  status?: string | null;
  direction?: string | null;
  currency?: string | null;
  remainingAmount?: string | number | null;
  paidAmount?: string | number | null;
}

/** Due dates are calendar values, not instants; reject impossible dates. */
export function debtDueDay(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : "";
}

export function debtCreatedDay(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return debtDueDay(value);
  if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") return "";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? businessDate(parsed) : "";
}

export function debtAgingBucket(row: DebtAgingRow, today: string): DebtAgingBucket {
  if (row.status === "paid") return "paid";
  const due = debtDueDay(row.dueDate);
  if (!due) return "no_due";
  const days = Math.round((businessDayStartUtc(today).getTime() - businessDayStartUtc(due).getTime()) / 86_400_000);
  if (days < 0) return "not_due";
  if (days === 0) return "today";
  if (days <= 7) return "1_7";
  if (days <= 30) return "8_30";
  if (days <= 60) return "31_60";
  if (days <= 90) return "61_90";
  return "over_90";
}

export function matchesDebtAgingFilters(row: DebtAgingRow, filters: {
  aging: DebtAgingFilter; today: string; dateBasis: DebtDateBasis; from: string; to: string;
}): boolean {
  if (filters.aging !== "all" && debtAgingBucket(row, filters.today) !== filters.aging) return false;
  if (!filters.from && !filters.to) return true;
  const date = filters.dateBasis === "due" ? debtDueDay(row.dueDate) : debtCreatedDay(row.createdAt);
  return !!date && (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to);
}

export interface DebtAgingTotals { remainingIQD: number; remainingUSD: number; paidIQD: number; paidUSD: number }
export type DebtAgingGroup = Record<DebtDirection, DebtAgingTotals> & { count: number };
const blank = (): DebtAgingGroup => ({ count: 0, receivable: { remainingIQD: 0, remainingUSD: 0, paidIQD: 0, paidUSD: 0 }, payable: { remainingIQD: 0, remainingUSD: 0, paidIQD: 0, paidUSD: 0 } });
const minor = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? Math.round(n * 100) : 0; };

/** Recorded account aggregates only. Never infer payment dates or transactions. */
export function summarizeDebtAging(rows: DebtAgingRow[], today: string) {
  const total = blank();
  const buckets = Object.fromEntries(DEBT_AGING_BUCKETS.map(key => [key, blank()])) as Record<DebtAgingBucket, DebtAgingGroup>;
  let unsupportedCurrencies = 0;
  for (const row of rows) {
    const group = buckets[debtAgingBucket(row, today)];
    total.count++; group.count++;
    if (row.currency !== "IQD" && row.currency !== "USD") { unsupportedCurrencies++; continue; }
    const direction = normalizeDebtDirection(row.direction);
    const remainingKey = row.currency === "USD" ? "remainingUSD" : "remainingIQD";
    const paidKey = row.currency === "USD" ? "paidUSD" : "paidIQD";
    for (const target of [total, group]) {
      target[direction][remainingKey] += minor(row.remainingAmount);
      target[direction][paidKey] += minor(row.paidAmount);
    }
  }
  for (const group of [total, ...Object.values(buckets)]) {
    for (const direction of ["receivable", "payable"] as const) {
      for (const key of ["remainingIQD", "remainingUSD", "paidIQD", "paidUSD"] as const) group[direction][key] /= 100;
    }
  }
  return { total, buckets, unsupportedCurrencies };
}

/** Recompute aging on the next Baghdad midnight, including long-lived tabs. */
export function useDebtBusinessDay(): string {
  const [today, setToday] = useState(() => businessDate());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const now = Date.now();
      const current = businessDate(now);
      setToday(current);
      const next = businessDayStartUtc(current).getTime() + 86_400_000;
      clearTimeout(timer);
      timer = setTimeout(refresh, Math.max(100, next - now + 50));
    };
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  return today;
}
