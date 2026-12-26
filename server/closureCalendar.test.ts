import { describe, expect, it, vi } from 'vitest';
import {
  addBusinessDays,
  businessDate,
  businessDayEndUtcExclusive,
  businessDayStartUtc,
} from '../shared/businessDate';
import { cashDifference, exactCashBalances } from '../shared/cashMoney';
import { buildDailyMoneyReport, type DailyMoneyInput } from '../shared/dailyMoney';

// Only the unrelated SQL builder is isolated. The economic-position calculation
// below is the real exported app service, not a replacement implementation.
vi.mock('./v4partyStatement', () => ({
  partyStatementSQL: () => { throw new Error('SQL is outside this offline test'); },
}));
import { partyEconomicPosition, type PartyPositionTotal } from './v6ApartyStatement';

// Independent counted-cash fixtures, not a reimplementation of the cash service.
// Deliberate shortages/surpluses must carry the count, not the expected balance.
const days = [
  { date: '2026-01-29', openingIQD: 100000, openingUSD: 100.10,
    inIQD: 10000, outIQD: 2500, inUSD: '0.10', outUSD: '0.03',
    expectedIQD: 107500, expectedUSD: 100.17, countedIQD: 107500, countedUSD: 100.17,
    differenceIQD: 0, differenceUSD: 0 },
  { date: '2026-01-30', openingIQD: 107500, openingUSD: 100.17,
    inIQD: 20000, outIQD: 5000, inUSD: '20.25', outUSD: '5.10',
    expectedIQD: 122500, expectedUSD: 115.32, countedIQD: 120500, countedUSD: 115.31,
    differenceIQD: -2000, differenceUSD: -0.01 },
  { date: '2026-01-31', openingIQD: 120500, openingUSD: 115.31,
    inIQD: 3000, outIQD: 6000, inUSD: '0.01', outUSD: '0.02',
    expectedIQD: 117500, expectedUSD: 115.30, countedIQD: 117500, countedUSD: 115.30,
    differenceIQD: 0, differenceUSD: 0 },
  { date: '2026-02-01', openingIQD: 117500, openingUSD: 115.30,
    inIQD: 0, outIQD: 4000, inUSD: '0.00', outUSD: '10.25',
    expectedIQD: 113500, expectedUSD: 105.05, countedIQD: 114000, countedUSD: 105.07,
    differenceIQD: 500, differenceUSD: 0.02 },
  { date: '2026-02-02', openingIQD: 114000, openingUSD: 105.07,
    inIQD: 9000, outIQD: 1000, inUSD: '3.33', outUSD: '1.11',
    expectedIQD: 122000, expectedUSD: 107.29, countedIQD: 122000, countedUSD: 107.29,
    differenceIQD: 0, differenceUSD: 0 },
] as const;

describe('closure calendar: fresh synthetic evidence, not the historical V6 reference', () => {
  it.each(days)('assigns Baghdad midnight boundaries correctly on $date', ({ date }) => {
    const start = businessDayStartUtc(date);
    const end = businessDayEndUtcExclusive(date);
    expect(start.toISOString().slice(11)).toBe('21:00:00.000Z');
    expect(businessDate(start)).toBe(date);
    expect(businessDate(start.getTime() - 1)).toBe(addBusinessDays(date, -1));
    expect(businessDate(end.getTime() - 1)).toBe(date);
    expect(businessDate(end)).toBe(addBusinessDays(date, 1));
  });

  it('carries actual IQD/USD closes across five consecutive dates and reports both deviations', () => {
    let openingIQD: number = days[0].openingIQD;
    let openingUSD: number = days[0].openingUSD;
    for (const [index, day] of days.entries()) {
      expect(addBusinessDays(days[0].date, index)).toBe(day.date);
      expect({ openingIQD, openingUSD }).toEqual({
        openingIQD: day.openingIQD, openingUSD: day.openingUSD,
      });
      const balances = exactCashBalances(openingIQD, openingUSD, {
        totalInIQD: day.inIQD, totalOutIQD: day.outIQD,
        totalInUSD: day.inUSD, totalOutUSD: day.outUSD,
      });
      expect(balances).toMatchObject({ expectedIQD: day.expectedIQD, expectedUSD: day.expectedUSD });
      const differenceIQD = cashDifference(day.countedIQD, balances.expectedIQD, 'IQD');
      const differenceUSD = cashDifference(day.countedUSD, balances.expectedUSD, 'USD');
      expect([differenceIQD, differenceUSD]).toEqual([day.differenceIQD, day.differenceUSD]);
      const sessionId = `synthetic-session-${day.date}`;
      const input: DailyMoneyInput = {
        date: day.date, today: '2026-02-02', generatedAt: '2026-02-02T21:00:00.000Z',
        storeName: 'synthetic offline store',
        tillDay: [], journalDay: [], journalForTill: [], tillForJournal: [],
        sources: {}, names: {}, deferred: [], truncated: { till: false, journal: false },
        sessions: [{
          id: sessionId, sessionDate: day.date, status: 'closed',
          openedBy: 'synthetic cashier', closedBy: 'synthetic cashier',
          openedAt: businessDayStartUtc(day.date),
          closedAt: new Date(businessDayEndUtcExclusive(day.date).getTime() - 1),
          openingBalanceIQD: openingIQD, openingBalanceUSD: openingUSD,
          closingBalanceIQD: day.countedIQD, closingBalanceUSD: day.countedUSD,
          differenceIQD, differenceUSD,
        }],
        sessionTotals: [{ sessionId, inIQD: day.inIQD, outIQD: day.outIQD,
          inUSD: day.inUSD, outUSD: day.outUSD, count: 4 }],
      };
      const report = buildDailyMoneyReport(input);
      expect(report.cashReconciliation).toMatchObject({
        openingIQD: day.openingIQD, openingUSD: day.openingUSD,
        expectedIQD: day.expectedIQD, expectedUSD: day.expectedUSD,
        countedIQD: day.countedIQD, countedUSD: day.countedUSD,
        differenceIQD: day.differenceIQD, differenceUSD: day.differenceUSD,
        openingGapsIQD: 0, openingGapsUSD: 0, allClosed: true, sessionsCount: 1,
      });
      const deviations = report.checks.filter(check => check.code === 'session_difference');
      if (day.differenceIQD !== 0 || day.differenceUSD !== 0) {
        expect(deviations).toEqual([expect.objectContaining({
          severity: 'warning', amountIQD: day.differenceIQD, amountUSD: day.differenceUSD,
        })]);
      } else {
        expect(deviations).toEqual([]);
      }
      expect(report.cashReconciliation.countedIQD).not.toBeNull();
      expect(report.cashReconciliation.countedUSD).not.toBeNull();
      openingIQD = report.cashReconciliation.countedIQD!;
      openingUSD = report.cashReconciliation.countedUSD!;
    }
    expect([openingIQD, openingUSD]).toEqual([122000, 107.29]);
  });
});

// This service consumes SQL-aggregated totals. These are synthetic input rows,
// not evidence that SQL aggregation, posting or settlement has been executed.
// IQD receivable fixture: credit sale 60000 + repair remainder 13000
// (repair 20000, paid 7000); payable fixture: service-provider claim 100000.
const positionRows: PartyPositionTotal[] = [
  { currency: 'IQD', receivable: '73000', payable: '100000',
    unallocatedIn: '0', unallocatedOut: '0', incomplete: 0, count: 3 },
  { currency: 'USD', receivable: '60.01', payable: '100.00',
    unallocatedIn: '0', unallocatedOut: '0', incomplete: 0, count: 2 },
];
const completeContext = {
  role: 'all' as const, restricted: false, supplierLinked: true, incomplete: false,
  supplierFunds: { IQD: '0', USD: '0.00' }, requireSupplierReturnCredits: true,
};

describe('closure partyEconomicPosition: same party, separate roles, no automatic offset', () => {
  it('shows owed 100000, due 73000 and net 27000 in the party favour without mutating claims', () => {
    const before = structuredClone(positionRows);
    const result = partyEconomicPosition(positionRows, {
      ...completeContext, supplierReturnCredits: { IQD: '0', USD: '0.00' },
    });
    expect(result.positionComplete).toBe(true);
    expect(result.missingSources).toEqual([]);
    expect(result.totals[0]).toMatchObject({
      currency: 'IQD', receivable: '73000', payable: '100000',
      economicReceivable: '73000', economicPayable: '100000',
      claimNet: '-27000', economicNet: '-27000', supplierReturnCredit: '0',
    });
    expect(result.totals[1]).toMatchObject({ currency: 'USD', economicNet: '-39.99' });
    expect(positionRows).toEqual(before);
  });

  it('withholds final net for missing preturn without replacing unknown supplier credit by zero', () => {
    const result = partyEconomicPosition(positionRows, completeContext);
    expect(result.positionComplete).toBe(false);
    expect(result.supplierReturnCreditsAvailable).toBe(false);
    expect(result.missingSources).toEqual(['supplier_return_credits']);
    expect(result.totals[0]).toMatchObject({
      receivable: '73000', payable: '100000', claimNet: '-27000',
      observedEconomicNet: '-27000', economicNet: null,
      supplierReturnCredit: null, positionComplete: false,
    });
    expect(result.totals[1]).toMatchObject({
      observedEconomicNet: '-39.99', economicNet: null, supplierReturnCredit: null,
    });
  });

  it('restores final net with all preturn sources and includes nonzero credits once per currency', () => {
    const before = structuredClone(positionRows);
    const context = {
      ...completeContext, supplierReturnCredits: { IQD: '4000', USD: '1.23' },
    };
    const result = partyEconomicPosition(positionRows, context);
    expect(result.positionComplete).toBe(true);
    expect(result.supplierReturnCreditsAvailable).toBe(true);
    expect(result.missingSources).toEqual([]);
    expect(result.totals[0]).toMatchObject({
      receivable: '73000', payable: '100000', claimNet: '-27000',
      supplierReturnCredit: '4000', unallocatedOut: '4000',
      economicReceivable: '77000', economicPayable: '100000', economicNet: '-23000',
    });
    expect(result.totals[1]).toMatchObject({
      supplierReturnCredit: '1.23', unallocatedOut: '1.23', economicNet: '-38.76',
    });
    expect(partyEconomicPosition(positionRows, context)).toEqual(result);
    expect(positionRows).toEqual(before);
  });
});
