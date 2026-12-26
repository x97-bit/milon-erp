import { describe, expect, it } from 'vitest';
import { calculateFreight, freightComponent, type CostComponent } from './v2freightCost';
import { buildFreightStatement, type FreightStatementDocument, type FreightStatementEntry } from './v2freightStatement';

const line = (id = 'p', quantity = 1, value = 200000n) => ({purchaseId: id, inventoryId: 'i-' + id, quantity, productUnits: value});
const component = (overrides: Record<string, unknown> = {}) => freightComponent.parse({id: 'shipping', kind: 'shipping', amount: '100', treatment: 'capitalize', payeeKind: 'third-party', partyId: 'carrier', partyName: 'ناقل موثق', evidenceRef: 'invoice-carrier', basis: 'value', ...overrides});
const calculate = (components: CostComponent[], currency: 'IQD'|'USD' = 'IQD') => calculateFreight('supplier', 'A', currency, [line()], components, 'invoice-001');
function fixture(components = [component()], currency: 'IQD'|'USD' = 'IQD') {
  const result = calculate(components, currency);
  const document: FreightStatementDocument = {id: 'd', storeId: 'A', currency, effectiveDate: '2026-12-24', sourceRef: result.sourceRef, kind: 'post', payload: JSON.stringify(result)};
  const entries: FreightStatementEntry[] = result.liabilities.map((p, i) => ({id: 'e' + i, storeId: 'A', documentId: 'd', partyId: p.partyId, partyName: p.partyName, partyKind: p.partyKind, currency, effectiveDate: document.effectiveDate, amountUnits: p.amountUnits, evidenceRef: p.evidenceRefs.join(' | ').slice(0, 160)}));
  return {result, document, entries};
}
function withReversal(f = fixture()) {
  const reversal: FreightStatementDocument = {...f.document, id: 'r', effectiveDate: '2027-01-10', kind: 'reverse', reversesId: f.document.id, sourceRef: 'reversal:d', payload: JSON.stringify({originalId: 'd', ...f.result})};
  const entries = [...f.entries, ...f.entries.map(e => ({...e, id: 'r-' + e.id, documentId: 'r', effectiveDate: reversal.effectiveDate, amountUnits: String(-BigInt(e.amountUnits))}))];
  return {...f, reversal, entries, documents: [f.document, reversal]};
}
const statement = (f: ReturnType<typeof fixture>, documents = [f.document]) => buildFreightStatement('A', 'IQD', f.entries, documents);

describe('XM-07-07 cost source boundary', () => {
  it('reconciles original supplier discount separately from carrier cost', () => {
    const result = calculateFreight('supplier', 'A', 'IQD', [line('p', 10, 2000000n)], [component({amount: '100000'}), component({id: 'discount', kind: 'supplier-discount', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد', amount: '50000'})], 'invoice-001');
    expect(result.lines[0].acquisitionUnits).toBe('2050000');
    expect(result.supplierDeltaUnits).toBe('-50000'); expect(result.thirdPartyUnits).toBe('100000'); expect(result.expenseUnits).toBe('0');
  });
  it('orders sequential fixed and percentage discounts by stable component ID, not caller array order', () => {
    const fixed = component({id: 'a-fixed', kind: 'supplier-discount', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد', amount: '50000'});
    const percentage = component({id: 'b-percent', kind: 'supplier-discount', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد', amount: '0', discountPercent: '50'});
    expect(calculate([percentage, component(), fixed])).toEqual(calculate([fixed, percentage, component()]));
    expect(calculate([fixed, percentage]).supplierDeltaUnits).toBe('-125000');
  });
  it.each(['shipping', 'handling', 'transportation', 'other-eligible'] as const)('keeps %s capitalization out of operating expenses', kind => {
    const r = calculate([component({kind})]); expect(r.capitalizedUnits).toBe('100'); expect(r.expenseUnits).toBe('0'); expect(r.thirdPartyUnits).toBe('100');
  });
  it('validates raw components at the calculation boundary even without a router', () => {
    expect(() => calculate([{...component(), amount: '-1'}])).toThrow('مكونات');
    expect(() => calculate([])).toThrow('مكونات');
    expect(() => calculate(Array.from({length: 31}, (_, i) => component({id: String(i)})))).toThrow('مكونات');
  });
  it('rejects two purchase sources sharing the same inventory identity', () => {
    expect(() => calculateFreight('supplier', 'A', 'IQD', [line('p1'), {...line('p2'), inventoryId: 'i-p1'}], [component()], 'invoice-001')).toThrow('مكررة');
  });
  it('preserves inputs and unit conservation across manual, weight and quantity expense policies', () => {
    const lines = [{...line('a', 1, 100n), weight: 2n}, {...line('b', 3, 900n), weight: 3n}];
    for (const basis of ['value', 'quantity', 'weight', 'manual'] as const) {
      const c = component({kind: 'third-party-expense', treatment: 'expense', basis, ...(basis === 'manual' ? {weights: [{purchaseId: 'a', weight: '40'}, {purchaseId: 'b', weight: '60'}]} : {})});
      const before = structuredClone({lines, c}); const r = calculateFreight('supplier', 'A', 'IQD', lines, [c], 'invoice-001');
      expect(r.expenseUnits).toBe('100'); expect(r.capitalizedUnits).toBe('0'); expect(r.lines.reduce((s, l) => s + BigInt(l.expenseUnits), 0n)).toBe(100n); expect({lines, c}).toEqual(before);
    }
  });
});

describe('XM-07-07 immutable source accrual statement', () => {
  it('reconciles every external cost channel with full evidence, capitalization and expenses but never cash', () => {
    const f = fixture([
      component({id: 'a-shipping', amount: '100'}), component({id: 'b-handling', kind: 'handling', amount: '20'}),
      component({id: 'c-transport', kind: 'transportation', amount: '30'}), component({id: 'd-other', kind: 'other-eligible', amount: '40'}),
      component({id: 'e-expense', kind: 'third-party-expense', treatment: 'expense', amount: '50'}),
      component({id: 'f-discount', kind: 'supplier-discount', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد', amount: '10'}),
    ]);
    const r = statement(f), carrier = r.entries.find(e => e.partyId === 'carrier')!;
    expect(carrier.amountUnits).toBe('240'); expect(carrier.capitalizedUnits).toBe('190'); expect(carrier.expenseUnits).toBe('50'); expect(carrier.components).toHaveLength(5);
    expect(r.entries.find(e => e.partyId === 'supplier')?.amountUnits).toBe('-10'); expect(r.cashUnits).toBe('0'); expect(r.entries.every(e => e.cashUnits === '0')).toBe(true);
  });
  it('distinguishes supplier-billed shipping from an independent carrier without netting identities', () => {
    const f = fixture([component(), component({id: 'supplier-shipping', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد', amount: '25'})]);
    expect(statement(f).balances.map(p => [p.partyId, p.amountUnits])).toEqual([['carrier', '100'], ['supplier', '25']]);
  });
  it('recovers references longer than the legacy 160-character joined display field', () => {
    const first = 'a'.repeat(160), second = 'b'.repeat(160);
    const f = fixture([component({id: 'a', evidenceRef: first}), component({id: 'b', evidenceRef: second})]);
    expect(f.entries[0].evidenceRef).toHaveLength(160); expect(statement(f).entries[0].evidenceRefs).toEqual([first, second]);
  });
  it('keeps original-date payable when reversal is later and cancels current balance once', () => {
    const f = withReversal(); const before = structuredClone(f);
    const historical = buildFreightStatement('A', 'IQD', f.entries, f.documents, {asOf: '2026-12-24'});
    const current = buildFreightStatement('A', 'IQD', f.entries.reverse(), f.documents, {asOf: '2027-01-10'});
    expect(historical.balances[0].amountUnits).toBe('100'); expect(current.balances[0].amountUnits).toBe('0');
    expect(current.entries.map(e => e.runningBalanceUnits)).toEqual(['100', '0']); expect(current.entries[1].components[0].amountUnits).toBe('-100');
    expect(f.documents).toEqual(before.documents); expect(f.result).toEqual(before.result);
  });
  it('separates USD cents and IQD without Number conversion', () => {
    const f = fixture([component({amount: '0.01'})], 'USD');
    const r = buildFreightStatement('A', 'USD', f.entries, [f.document]); expect(r.balances[0].amount).toBe('0.01'); expect(r.entries[0].amountUnits).toBe('1');
    expect(() => statement(f)).toThrow('غير متصالحة');
  });
  it('filters an authorized party only after validating all source entries', () => {
    const f = fixture([component(), component({id: 'supplier-shipping', payeeKind: 'supplier', partyId: 'supplier', partyName: 'مورد'})]);
    expect(buildFreightStatement('A', 'IQD', f.entries, [f.document], {partyId: 'carrier'}).entries).toHaveLength(1);
    f.entries.find(e => e.partyId === 'supplier')!.amountUnits = '99';
    expect(() => buildFreightStatement('A', 'IQD', f.entries, [f.document], {partyId: 'carrier'})).toThrow('غير متصالحة');
  });
  it.each(['storeId', 'currency', 'amountUnits', 'partyKind', 'partyName', 'effectiveDate', 'documentId'] as const)('fails closed for mismatched entry %s', field => {
    const f = fixture(); f.entries[0][field] = field === 'amountUnits' ? '101' : 'invalid'; expect(() => statement(f)).toThrow('غير متصالحة');
  });
  it('rejects missing and duplicate liability source rows rather than inventing zero balances', () => {
    const f = fixture(); expect(() => buildFreightStatement('A', 'IQD', [], [f.document])).toThrow('غير متصالحة');
    expect(() => buildFreightStatement('A', 'IQD', [...f.entries, {...f.entries[0], id: 'duplicate'}], [f.document])).toThrow('غير متصالحة');
    expect(() => statement(f, [])).toThrow('غير متصالحة');
  });
  it('rejects a mismatched original document source reference', () => {
    const f = fixture(); f.document.sourceRef = 'unrelated-invoice'; expect(() => statement(f)).toThrow('غير متصالحة');
  });
  it.each(['amount', 'reference', 'invalid-json'] as const)('rejects altered immutable document %s', change => {
    const f = fixture();
    if (change === 'invalid-json') f.document.payload = '{';
    else {const p = JSON.parse(f.document.payload); if (change === 'amount') p.components[0].signedUnits = '101'; else p.components[0].evidenceRef = 'forged'; f.document.payload = JSON.stringify(p);}
    expect(() => statement(f)).toThrow('غير متصالحة');
  });
  it('rejects a reversal without original, before original date or with changed payload', () => {
    const f = withReversal(); expect(() => buildFreightStatement('A', 'IQD', f.entries.filter(e => e.documentId === 'r'), [f.reversal])).toThrow('غير متصالحة');
    expect(() => buildFreightStatement('A', 'IQD', f.entries, [f.document, {...f.reversal, effectiveDate: '2026-12-23'}])).toThrow('غير متصالحة');
    const changed = JSON.parse(f.reversal.payload); changed.sourceRef = 'another-source';
    expect(() => buildFreightStatement('A', 'IQD', f.entries, [f.document, {...f.reversal, payload: JSON.stringify(changed)}])).toThrow('غير متصالحة');
  });
  it('rejects a second reversal and duplicate source documents', () => {
    const f = withReversal(); expect(() => buildFreightStatement('A', 'IQD', f.entries, [...f.documents, {...f.reversal, id: 'r2'}])).toThrow('غير متصالحة');
    expect(() => buildFreightStatement('A', 'IQD', f.entries, [f.document, f.document])).toThrow('غير متصالحة');
  });
  it('empty validated store has no fabricated financial amounts', () => {
    expect(buildFreightStatement('A', 'IQD', [], []).balances).toEqual([]); expect(buildFreightStatement('A', 'IQD', [], []).entries).toEqual([]);
  });
});
