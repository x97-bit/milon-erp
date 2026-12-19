import { describe, expect, it } from 'vitest';
import { businessDate } from '../shared/businessDate';
import { financialRange, financialReportLink, FINANCIAL_PRESETS, validFinancialDate } from '../shared/financialRange';
import { resolveReportRange } from '../client/src/lib/reportsPeriod';

describe('Baghdad accounting date parity', () => {
  it('counts inclusive days and uses calendar month and year', () => {
    const day = '2026-12-18';
    expect(FINANCIAL_PRESETS.map(p => financialRange(p, day).startDate)).toEqual([
      day, '2026-12-12', '2026-12-01', '2026-11-19', '2026-11-01', '2026-01-01',
    ]);
    expect(financialRange('previousMonth', '2024-03-31')).toEqual({startDate: '2024-02-01', endDate: '2024-02-29'});
    expect(financialRange('previousMonth', '2027-01-01')).toEqual({startDate: '2026-12-01', endDate: '2026-12-31'});
  });
  it('rolls exactly at Baghdad midnight', () => {
    expect(businessDate(new Date('2026-12-31T20:59:59Z'))).toBe('2026-12-31');
    expect(businessDate(new Date('2026-12-31T21:00:00Z'))).toBe('2027-01-01');
  });
  it.each(FINANCIAL_PRESETS)('opens the exact %s dates even after midnight', p => {
    const range = financialRange(p, '2026-12-31');
    const q = new URL(financialReportLink('sales', range), 'https://test.invalid').searchParams;
    expect(q.get('tab')).toBe('sales'); expect(q.get('period')).toBe('custom');
    expect(resolveReportRange('custom', {startDate: q.get('from')!, endDate: q.get('to')!}, '2027-01-01')).toEqual({range, error: null});
  });
  it('rejects invalid calendar dates and inverted ranges', () => {
    expect(validFinancialDate('2026-02-29')).toBe(false);
    expect(validFinancialDate('2026-01-01T00:00:00Z')).toBe(false);
    expect(resolveReportRange('custom', { startDate: '2026-12-01', endDate: '2026-11-01' }).error).toBe('order');
  });
});
