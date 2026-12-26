import { describe, expect, it } from 'vitest';
import {
  assertFutureConsent, assertFutureJournalBalanced, calculateFutureService, canonicalFutureRequest,
  commitFutureIdempotency, decideFutureIdempotency, formatFutureMoney, parseFutureMoney,
  planFuturePayment, planFutureProviderSettlement, planFutureReversal, planFutureSetoff, planFutureTransfer,
  suggestOldestFutureAllocations,
  type ClaimSnapshot, type DurableRequest, type FutureJournal, type FuturePaymentRequest,
  type PostedFuturePayment, type ServiceInvoiceDraft, type TreasuryAccountSnapshot,
} from '../shared/unifiedFuture';

// Synthetic fixtures only. No db/router imports, credentials, timers or external services.
const scope = { storeId: 'synthetic-store', partyId: 'synthetic-party' };
const money = (minor: bigint) => ({ currency: 'IQD' as const, minor });
const account = (overrides: Partial<TreasuryAccountSnapshot> = {}): TreasuryAccountSnapshot => ({
  id: 'till', storeId: scope.storeId, currency: 'IQD', kind: 'daily_till',
  balanceMinor: 100000n, version: '1', active: true, ...overrides,
});
const claim = (id: string, outstandingMinor: bigint, overrides: Partial<ClaimSnapshot> = {}): ClaimSnapshot => ({
  ...scope, id, sourceType: 'sale', sourceId: `doc-${id}`, basis: 'document', coverageGroupId: 'customer-sale-balance',
  currency: 'IQD', side: 'receivable', version: '1', dueDate: '2026-12-20', outstandingMinor, ...overrides,
});
const claims = () => [
  claim('sale', 50000n), claim('maintenance', 100000n, { sourceType: 'maintenance', coverageGroupId: 'maintenance-balance' }),
  claim('service', 30000n, { sourceType: 'service', coverageGroupId: 'service-balance' }),
];
const payment = (overrides: Partial<FuturePaymentRequest> = {}): FuturePaymentRequest => ({
  ...scope, id: 'payment-1', revision: '1', direction: 'in', purpose: 'allocate', money: money(70000n),
  method: 'cash', accountId: 'till', effectiveDate: '2026-12-21', description: 'Synthetic payment',
  allocations: [{ claimId: 'sale', minor: 50000n, expectedVersion: '1' }, { claimId: 'maintenance', minor: 20000n, expectedVersion: '1' }],
  unallocatedPolicy: { mode: 'reject' }, ...overrides,
});
const service = (overrides: Partial<ServiceInvoiceDraft> = {}): ServiceInvoiceDraft => ({
  ...scope, id: 'service-1', invoiceNumber: 'SYN-001', serviceType: 'consulting', description: 'Synthetic consulting',
  quantity: '1', unitPrice: money(100000n), discountMinor: 0n, cost: { status: 'known', minor: 20000n },
  paidMinor: 30000n, paymentMethod: 'cash', serviceDate: '2026-12-21', dueDate: '2026-12-22', createdBy: 'actor',
  notes: null, completion: 'completed', state: 'issued', reversalOf: null,
  revenueRecognitionApproved: true, costRecognitionApproved: true, ...overrides,
});
const durable = (overrides: Partial<DurableRequest> = {}): DurableRequest => ({
  storeId: scope.storeId, key: 'synthetic-request-0001', operation: 'payment.create',
  canonical: canonicalFutureRequest('payment.create', { minor: '70000', partyId: scope.partyId }), ...overrides,
});
const original = (overrides: Partial<PostedFuturePayment> = {}): PostedFuturePayment => ({
  ...scope, id: 'payment-1', version: '1', state: 'committed', currency: 'IQD', amountMinor: 70000n,
  treasuryAccountId: 'till', treasuryEffectMinor: 70000n,
  allocations: [{ id: 'a-sale', claimId: 'sale', minor: 50000n, reversed: false }, { id: 'a-maintenance', claimId: 'maintenance', minor: 20000n, reversed: false }],
  ...overrides,
});
const reversalRequest = { ...scope, mode: 'payment' as const, allocationIds: [], reason: 'Synthetic correction', effectiveDate: '2026-12-21', periodOpen: true };
const journal = (): FutureJournal => ({
  id: 'j-1', storeId: scope.storeId, sourceEventId: 'event-1', mappingVersion: 'v1', effectiveDate: '2026-12-21',
  periodId: 'period-1', periodOpen: true, reversalOf: null,
  lines: [
    { storeId: scope.storeId, accountId: 'cash', currency: 'IQD', debitMinor: 70000n, creditMinor: 0n, partyId: scope.partyId, sourceType: 'payment', sourceId: 'payment-1' },
    { storeId: scope.storeId, accountId: 'receivable', currency: 'IQD', debitMinor: 0n, creditMinor: 70000n, partyId: scope.partyId, sourceType: 'payment', sourceId: 'payment-1' },
  ],
});

describe('future exact minor-unit model', () => {
  it('keeps cents exact and exceeds Number safe integers without precision loss', () => {
    const a = parseFutureMoney('9007199254740993.01', 'USD');
    expect(a.minor).toBe(900719925474099301n);
    expect(formatFutureMoney(a)).toBe('9007199254740993.01');
    expect(parseFutureMoney('0.10', 'USD').minor + parseFutureMoney('0.20', 'USD').minor).toBe(30n);
    expect(formatFutureMoney({ currency: 'USD', minor: -1n })).toBe('-0.01');
    expect(parseFutureMoney('100000', 'IQD').minor).toBe(100000n);
  });
  it.each(['1.0', '-1', '01', '1e3', ' 1', '١', '1,000'])('rejects invalid IQD %s', text => {
    expect(() => parseFutureMoney(text, 'IQD')).toThrow('invalid_amount');
  });
  it('rejects extra cents and overflow, with no rounding', () => {
    expect(() => parseFutureMoney('0.001', 'USD')).toThrow('invalid_amount');
    expect(() => parseFutureMoney('1' + '0'.repeat(30), 'IQD')).toThrow('invalid_minor');
  });
});

describe('future services', () => {
  it('reproduces service example without stock or maintenance dependency', () => {
    const result = calculateFutureService(service());
    expect(result).toMatchObject({ grossMinor: 100000n, netMinor: 100000n, paidMinor: 30000n,
      outstandingMinor: 70000n, grossProfitMinor: 80000n, paymentStatus: 'partial', activeReceivable: true });
  });
  it('distinguishes zero cost from unknown cost', () => {
    expect(calculateFutureService(service({ cost: { status: 'zero' } })).grossProfitMinor).toBe(100000n);
    expect(calculateFutureService(service({ cost: { status: 'unknown' } }))).toMatchObject({ costMinor: null, grossProfitMinor: null });
  });
  it.each<Partial<ServiceInvoiceDraft>>([{ completion: 'pending' }, { revenueRecognitionApproved: false }, { costRecognitionApproved: false }, { state: 'cancelled' }, { state: 'reversed' }])('does not recognize profit prematurely: %j', override => {
    expect(calculateFutureService(service(override)).grossProfitMinor).toBeNull();
  });
  it('handles fractional quantity exactly, discount and full settlement', () => {
    expect(calculateFutureService(service({ quantity: '1.5', unitPrice: money(100n), discountMinor: 10n, paidMinor: 140n })))
      .toMatchObject({ grossMinor: 150n, netMinor: 140n, outstandingMinor: 0n, paymentStatus: 'paid' });
    expect(() => calculateFutureService(service({ quantity: '0.5', unitPrice: money(1n) }))).toThrow('fractional_minor_requires_policy');
  });
  it('rejects overpayment and excessive discount instead of silently creating advances', () => {
    expect(() => calculateFutureService(service({ paidMinor: 100001n }))).toThrow('service_overpayment_requires_advance');
    expect(() => calculateFutureService(service({ discountMinor: 100001n }))).toThrow('discount_exceeds_gross');
    expect(calculateFutureService(service({ paidMinor: 0n, paymentMethod: 'credit' })).paymentStatus).toBe('unpaid');
  });
});

describe('future payment planning and explicit consent', () => {
  it('allocates 70000 once, leaving 110000 across claims without mutating snapshots', () => {
    const snapshots = claims(); const before = snapshots.map(c => c.outstandingMinor);
    const plan = planFuturePayment(payment(), snapshots, account());
    expect(plan.allocations.map(a => a.afterMinor)).toEqual([0n, 80000n]);
    expect(plan.allocations.reduce((sum, a) => sum + a.afterMinor, 0n) + snapshots[2].outstandingMinor).toBe(110000n);
    expect(plan.treasuryEffectMinor).toBe(70000n); expect(plan.cashEffectMinor).toBe(70000n);
    expect(plan.balanceAfterMinor).toBe(170000n); expect(plan.unallocatedMinor).toBe(0n);
    expect(snapshots.map(c => c.outstandingMinor)).toEqual(before);
  });
  it('leaves debts intact for independent vouchers and preserves warning semantics', () => {
    const plan = planFuturePayment(payment({ purpose: 'independent_receipt', allocations: [] }), claims(), account());
    expect(plan).toMatchObject({ allocations: [], allocatedMinor: 0n, unallocatedTreatment: 'independent', warning: 'independent_does_not_change_debt' });
    expect(() => planFuturePayment(payment({ purpose: 'independent_receipt' }), claims(), account())).toThrow('independent_must_not_settle_claims');
  });
  it('requires an approved residual-credit policy, including advances', () => {
    expect(() => planFuturePayment(payment({ allocations: [] }), [], account())).toThrow('unallocated_requires_policy');
    const plan = planFuturePayment(payment({ purpose: 'advance', allocations: [], unallocatedPolicy: { mode: 'approved_credit', policyId: 'policy-1' } }), [], account());
    expect(plan.unallocatedMinor).toBe(70000n);
    expect(plan.unallocatedTreatment).toBe('approved_credit');
  });
  it.each([
    ['allocation_exceeds_claim', [{ claimId: 'sale', minor: 60000n, expectedVersion: '1' }]],
    ['allocations_exceed_payment', [{ claimId: 'sale', minor: 50000n, expectedVersion: '1' }, { claimId: 'maintenance', minor: 30000n, expectedVersion: '1' }]],
    ['duplicate_allocation', [{ claimId: 'sale', minor: 10000n, expectedVersion: '1' }, { claimId: 'sale', minor: 10000n, expectedVersion: '1' }]],
    ['stale_claim', [{ claimId: 'sale', minor: 50000n, expectedVersion: '2' }]],
  ] as const)('rejects %s', (error, allocations) => {
    expect(() => planFuturePayment(payment({ allocations }), claims(), account())).toThrow(error);
  });
  it('rejects mixed store, party, currency and liability side', () => {
    for (const [override, error] of [
      [{ storeId: 'other-store' }, 'scope_mismatch'], [{ partyId: 'other-party' }, 'scope_mismatch'],
      [{ currency: 'USD' }, 'currency_mismatch'], [{ side: 'payable' }, 'claim_side_mismatch'],
    ] as const) {
      const snapshots = claims(); snapshots[0] = { ...snapshots[0], ...override };
      expect(() => planFuturePayment(payment(), snapshots, account())).toThrow(error);
    }
  });
  it('rejects overlapping aggregate debt and document allocation', () => {
    const snapshots = [claim('sale', 50000n), claim('aggregate', 500000n, { basis: 'aggregate', sourceType: 'debt' })];
    expect(() => planFuturePayment(payment({ allocations: [{ claimId: 'sale', minor: 50000n, expectedVersion: '1' }, { claimId: 'aggregate', minor: 20000n, expectedVersion: '1' }] }), snapshots, account())).toThrow('overlapping_claim_basis');
  });
  it('supports outgoing payable allocation and checks treasury funds', () => {
    const request = payment({ direction: 'out', purpose: 'pay_supplier', allocations: [{ claimId: 'supplier', minor: 70000n, expectedVersion: '1' }] });
    const snapshots = [claim('supplier', 90000n, { side: 'payable', sourceType: 'supplier' })];
    expect(planFuturePayment(request, snapshots, account()).treasuryEffectMinor).toBe(-70000n);
    expect(() => planFuturePayment(request, snapshots, account({ balanceMinor: 1n }))).toThrow('insufficient_funds');
    expect(() => planFuturePayment(payment({ direction: 'out', purpose: 'collect_service' }), claims(), account())).toThrow('purpose_direction_mismatch');
  });
  it('rejects account mismatch and uses no physical cash effect for electronics', () => {
    const wallet = account({ id: 'wallet', kind: 'wallet' });
    const request = payment({ method: 'electronic', accountId: 'wallet' });
    expect(planFuturePayment(request, claims(), wallet).cashEffectMinor).toBe(0n);
    expect(() => planFuturePayment(request, claims(), { ...wallet, storeId: 'other-store' })).toThrow('account_scope_mismatch');
    expect(() => planFuturePayment(payment(), claims(), wallet)).toThrow('account_mismatch');
    expect(() => planFuturePayment(payment(), claims(), account({ kind: 'bank' }))).toThrow('method_account_mismatch');
  });
  it('proposes oldest due first, stable ties and undated last; never mutates inputs', () => {
    const snapshots = [claim('z', 50000n, { dueDate: null }), claim('b', 40000n), claim('a', 50000n)];
    expect(suggestOldestFutureAllocations(snapshots, money(70000n))).toEqual([
      { claimId: 'a', minor: 50000n, expectedVersion: '1' }, { claimId: 'b', minor: 20000n, expectedVersion: '1' },
    ]);
    expect(snapshots.map(c => c.id)).toEqual(['z', 'b', 'a']);
    expect(() => suggestOldestFutureAllocations([claim('agg', 1n, { basis: 'aggregate' })], money(1n))).toThrow('suggestion_scope_mismatch');
  });
  it('binds consent to actor, store, purpose and full preview, not a generic checkbox', () => {
    const plan = planFuturePayment(payment(), claims(), account());
    const auth = { storeId: scope.storeId, actorId: 'actor' };
    const consent = { ...auth, canonical: plan.canonical, decision: 'approve' as const };
    expect(() => assertFutureConsent(plan, consent, auth)).not.toThrow();
    const changed = planFuturePayment(payment({ description: 'Changed purpose explanation' }), claims(), account());
    expect(() => assertFutureConsent(changed, consent, auth)).toThrow('explicit_matching_consent_required');
    expect(() => assertFutureConsent(plan, { ...consent, decision: 'reject' }, auth)).toThrow('explicit_matching_consent_required');
    expect(() => assertFutureConsent(plan, consent, { ...auth, actorId: 'other-actor' })).toThrow('consent_scope_mismatch');
    const stale = planFuturePayment(payment(), claims(), account({ version: '2', balanceMinor: 200000n }));
    expect(() => assertFutureConsent(stale, consent, auth)).toThrow('explicit_matching_consent_required');
  });
});

describe('durable idempotency reference decisions (no persistence guarantee)', () => {
  it('canonicalizes objects, not array order, and includes operation/schema version', () => {
    expect(canonicalFutureRequest('create', { b: '2', a: '1' })).toBe(canonicalFutureRequest('create', { a: '1', b: '2' }));
    expect(canonicalFutureRequest('reverse', { a: '1' })).not.toBe(canonicalFutureRequest('create', { a: '1' }));
    expect(canonicalFutureRequest('create', ['a', 'b'])).not.toBe(canonicalFutureRequest('create', ['b', 'a']));
  });
  it('rejects runtime noncanonical objects instead of dropping financial values', () => {
    // @ts-expect-error Numbers are deliberately excluded from canonical financial contracts.
    expect(() => canonicalFutureRequest('create', { minor: 0.1 })).toThrow('noncanonical_value');
    // @ts-expect-error Dates need explicit business-date strings, not implicit serialization.
    expect(() => canonicalFutureRequest('create', new Date('2026-12-21'))).toThrow('noncanonical_object');
  });
  it('replays committed response unchanged after serialization/restart and does not reserve again', () => {
    const request = durable(); expect(decideFutureIdempotency(scope.storeId, request, null).action).toBe('reserve');
    const pending = { ...request, state: 'pending' as const };
    expect(decideFutureIdempotency(scope.storeId, request, pending).action).toBe('pending');
    const committed = commitFutureIdempotency(pending, { resourceId: 'payment-1', responseJson: '{"state":"committed","id":"payment-1"}' });
    // Explicit serialization models only the decision input surviving; it is not a DB integration test.
    const restored: typeof committed = JSON.parse(JSON.stringify(committed));
    expect(decideFutureIdempotency(scope.storeId, request, restored)).toEqual({ action: 'replay', result: { resourceId: 'payment-1', responseJson: '{"state":"committed","id":"payment-1"}' } });
    expect(pending.state).toBe('pending');
    expect(() => commitFutureIdempotency(committed, { resourceId: 'other', responseJson: '{}' })).toThrow('request_already_final');
  });
  it('rejects key reuse with changed financial content or operation', () => {
    const request = durable(); const record = { ...request, state: 'pending' as const };
    expect(() => decideFutureIdempotency(scope.storeId, { ...request, canonical: request.canonical + 'changed' }, record)).toThrow('idempotency_conflict');
    expect(() => decideFutureIdempotency(scope.storeId, { ...request, operation: 'payment.reverse' }, record)).toThrow('idempotency_conflict');
  });
  it('does not deduplicate separate equal-amount operations by amount', () => {
    const request = durable(); const second = durable({ key: 'synthetic-request-0002' });
    expect(request.canonical).toBe(second.canonical);
    expect(decideFutureIdempotency(scope.storeId, request, null).action).toBe('reserve');
    expect(decideFutureIdempotency(scope.storeId, second, null).action).toBe('reserve');
  });
  it('blocks cross-store lookup and mismatched stored request identity', () => {
    const request = durable();
    expect(() => decideFutureIdempotency('other-store', request, null)).toThrow('request_store_mismatch');
    expect(() => decideFutureIdempotency(scope.storeId, request, { ...request, storeId: 'other-store', state: 'pending' })).toThrow('record_scope_mismatch');
  });
  it('replays terminal business rejection and rejects short keys', () => {
    const request = durable();
    expect(decideFutureIdempotency(scope.storeId, request, { ...request, state: 'rejected', errorCode: 'stale_claim' })).toEqual({ action: 'replay_rejection', errorCode: 'stale_claim' });
    expect(() => decideFutureIdempotency(scope.storeId, { ...request, key: 'short' }, null)).toThrow('invalid_request_identity');
  });
});

describe('treasury reference plans', () => {
  it('transfers without generating revenue/expense and keeps pending transfers effect-free', () => {
    const bank = account({ id: 'bank', kind: 'bank', balanceMinor: 0n });
    const plan = planFutureTransfer(scope.storeId, account(), bank, money(10000n), 'confirmed');
    expect(plan.legs.reduce((sum, leg) => sum + leg.deltaMinor, 0n)).toBe(0n);
    expect(plan).toMatchObject({ revenueMinor: 0n, expenseMinor: 0n });
    expect(planFutureTransfer(scope.storeId, account(), bank, money(10000n), 'pending').legs).toEqual([]);
    expect(() => planFutureTransfer(scope.storeId, account(), { ...bank, currency: 'USD' }, money(1n), 'confirmed')).toThrow('account_scope_mismatch');
    expect(() => planFutureTransfer(scope.storeId, account(), account(), money(1n), 'confirmed')).toThrow('same_account_transfer');
  });
  it('settles 1000000 gross less 10000 fee into bank once, with zero new sale/cash', () => {
    const provider = account({ id: 'provider', kind: 'qi', balanceMinor: 1000000n });
    const bank = account({ id: 'bank', kind: 'bank', balanceMinor: 0n });
    const plan = planFutureProviderSettlement(scope.storeId, provider, bank, money(1000000n), 10000n, 'confirmed', 'statement-line-1');
    expect(plan).toMatchObject({ netMinor: 990000n, feeExpenseMinor: 10000n, saleRevenueMinor: 0n, cashEffectMinor: 0n });
    expect(plan.legs.map(leg => leg.deltaMinor)).toEqual([-1000000n, 990000n]);
    expect(plan.legs.reduce((sum, leg) => sum + leg.deltaMinor, 0n) + plan.feeExpenseMinor).toBe(0n);
    expect(planFutureProviderSettlement(scope.storeId, provider, bank, money(1000000n), 10000n, 'pending', null).legs).toEqual([]);
    expect(() => planFutureProviderSettlement(scope.storeId, provider, bank, money(1000000n), 10000n, 'confirmed', null)).toThrow('bank_match_required');
  });
});

describe('append-only future reversals', () => {
  it('releases claims and exactly negates the single original treasury effect', () => {
    const source = original(); const plan = planFutureReversal(source, reversalRequest);
    expect(plan).toMatchObject({ releasedMinor: 70000n, treasuryEffectMinor: -70000n, unallocatedDeltaMinor: 0n, reversalOf: source.id });
    expect(source.state).toBe('committed'); expect(source.allocations.every(a => !a.reversed)).toBe(true);
  });
  it('allocation reversal releases credit without a second cash movement', () => {
    const plan = planFutureReversal(original(), { ...reversalRequest, mode: 'allocation', allocationIds: ['a-maintenance'] });
    expect(plan).toMatchObject({ releasedMinor: 20000n, treasuryEffectMinor: 0n, unallocatedDeltaMinor: 20000n });
    expect(() => planFutureReversal(original(), { ...reversalRequest, mode: 'allocation', allocationIds: ['a-maintenance', 'a-maintenance'] })).toThrow('duplicate_reversal_selection');
  });
  it('full reversal does not reopen an already released allocation twice', () => {
    const source = original({ version: '2', allocations: [{ id: 'a-sale', claimId: 'sale', minor: 50000n, reversed: true }, { id: 'a-maintenance', claimId: 'maintenance', minor: 20000n, reversed: false }] });
    expect(planFutureReversal(source, reversalRequest)).toMatchObject({ releasedMinor: 20000n, treasuryEffectMinor: -70000n, unallocatedDeltaMinor: -50000n });
    expect(() => planFutureReversal(source, { ...reversalRequest, mode: 'allocation', allocationIds: ['a-sale'] })).toThrow('allocation_missing_or_reversed');
  });
  it('permits reallocation history above payment total while bounding active allocations', () => {
    const source = original({ version: '3', allocations: [
      { id: 'old', claimId: 'sale', minor: 70000n, reversed: true },
      { id: 'new', claimId: 'maintenance', minor: 70000n, reversed: false },
    ] });
    expect(planFutureReversal(source, reversalRequest)).toMatchObject({ releasedMinor: 70000n, unallocatedDeltaMinor: 0n });
  });
  it('rejects repeats, closed periods and other parties; binds reversal consent', () => {
    expect(() => planFutureReversal(original({ state: 'reversed' }), reversalRequest)).toThrow('payment_already_reversed');
    expect(() => planFutureReversal(original(), { ...reversalRequest, periodOpen: false })).toThrow('reversal_reason_or_period');
    expect(() => planFutureReversal(original(), { ...reversalRequest, partyId: 'other-party' })).toThrow('scope_mismatch');
    const plan = planFutureReversal(original(), reversalRequest);
    const auth = { storeId: scope.storeId, actorId: 'actor' };
    expect(() => assertFutureConsent(plan, { ...auth, canonical: plan.canonical, decision: 'approve' }, auth)).not.toThrow();
  });
});

describe('setoff design stays separate from informational net balances', () => {
  it('requires a policy and matching consent while moving no treasury funds', () => {
    const receivable = claim('owed-to-store', 150000n);
    const payable = claim('owed-to-party', 25000n, { side: 'payable', sourceType: 'supplier' });
    const plan = planFutureSetoff(receivable, payable, 25000n, 'approved-policy');
    expect(plan).toMatchObject({ receivableAfterMinor: 125000n, payableAfterMinor: 0n, treasuryEffectMinor: 0n });
    expect(receivable.outstandingMinor).toBe(150000n); expect(payable.outstandingMinor).toBe(25000n);
    const auth = { storeId: scope.storeId, actorId: 'actor' };
    expect(() => assertFutureConsent(plan, { ...auth, canonical: '', decision: 'approve' }, auth)).toThrow('explicit_matching_consent_required');
    expect(() => planFutureSetoff(receivable, { ...payable, currency: 'USD' }, 1n, 'policy')).toThrow('currency_mismatch');
    expect(() => planFutureSetoff(receivable, payable, 25001n, 'policy')).toThrow('setoff_exceeds_claim');
  });
});

describe('general ledger readiness, never a posting engine', () => {
  it('accepts balanced journal with explicit source and accounts', () => {
    expect(() => assertFutureJournalBalanced(journal())).not.toThrow();
  });
  it('rejects unbalanced, closed-period, two-sided and foreign-store lines', () => {
    const j = journal();
    expect(() => assertFutureJournalBalanced({ ...j, lines: [j.lines[0], { ...j.lines[1], creditMinor: 69999n }] })).toThrow('unbalanced_currency');
    expect(() => assertFutureJournalBalanced({ ...j, periodOpen: false })).toThrow('closed_period_or_empty_journal');
    expect(() => assertFutureJournalBalanced({ ...j, lines: [{ ...j.lines[0], creditMinor: 1n }, j.lines[1]] })).toThrow('invalid_journal_side');
    expect(() => assertFutureJournalBalanced({ ...j, lines: [{ ...j.lines[0], storeId: 'other-store' }, j.lines[1]] })).toThrow('journal_store_mismatch');
  });
  it('does not balance IQD debit against USD credit, even at equal numeric amount', () => {
    const j = journal();
    expect(() => assertFutureJournalBalanced({ ...j, lines: [j.lines[0], { ...j.lines[1], currency: 'USD' }] })).toThrow('unbalanced_currency');
    const usd = j.lines.map(line => ({ ...line, currency: 'USD' as const }));
    expect(() => assertFutureJournalBalanced({ ...j, lines: [...j.lines, ...usd] })).not.toThrow();
  });
});
