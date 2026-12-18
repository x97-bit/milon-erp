import { addBusinessDays, businessDate, businessMonthStart } from './businessDate';

/** Inclusive business dates. Never compute financial periods with the browser's local clock. */
export const FINANCIAL_PRESETS = ['today', 'week', 'month', 'last30', 'previousMonth', 'year'] as const;
export type FinancialPreset = typeof FINANCIAL_PRESETS[number];
export type FinancialRange = { startDate: string; endDate: string };
export function isFinancialPreset(value: unknown): value is FinancialPreset {
  return typeof value === 'string' && (FINANCIAL_PRESETS as readonly string[]).includes(value);
}
export function validFinancialDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function financialRange(preset: FinancialPreset, today = businessDate()): FinancialRange {
  if (!validFinancialDate(today)) throw new RangeError('Invalid reporting day');
  const month = businessMonthStart(today);
  switch (preset) {
    case 'today': return { startDate: today, endDate: today };
    case 'week': return { startDate: addBusinessDays(today, -6), endDate: today };
    case 'month': return { startDate: month, endDate: today };
    case 'last30': return { startDate: addBusinessDays(today, -29), endDate: today };
    case 'previousMonth': {
      const endDate = addBusinessDays(month, -1);
      return { startDate: businessMonthStart(endDate), endDate };
    }
    case 'year': return { startDate: `${today.slice(0,4)}-01-01`, endDate: today };
  }
}
export function financialReportLink(tab: 'sales' | 'purchases' | 'returns', range?: FinancialRange): string {
  const params = new URLSearchParams({ tab });
  if (range && validFinancialDate(range.startDate) && validFinancialDate(range.endDate) && range.startDate <= range.endDate) {
    params.set('period', 'custom');
    params.set('from', range.startDate);
    params.set('to', range.endDate);
  }
  return `/reports?${params}`;
}
