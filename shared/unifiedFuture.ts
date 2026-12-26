/** DESIGN ONLY: pure reference models, never imported by live financial writers. */
import type { UnifiedLine } from './unified';

export type FutureCurrency = NonNullable<UnifiedLine['currency']>;
export type Minor = bigint;
export type FutureScope = Readonly<{ storeId: string; partyId: string }>;
export type Money = Readonly<{ currency: FutureCurrency; minor: Minor }>;
const MAX_MINOR = 10n ** 30n - 1n; // Proposed DECIMAL(30,0), NOT an existing-ledger limit.

function requireValue(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
function identifier(value: string): void {
  requireValue(typeof value === 'string' && value.length > 0 && value.length <= 128, 'invalid_id');
}
function amount(value: bigint, positive = false): void {
  requireValue(typeof value === 'bigint' && value >= (positive ? 1n : 0n) && value <= MAX_MINOR, 'invalid_minor');
}
function currency(value: FutureCurrency): void {
  requireValue(value === 'IQD' || value === 'USD', 'unsupported_currency');
}
function scope(expected: FutureScope, actual: FutureScope): void {
  identifier(expected.storeId); identifier(expected.partyId);
  requireValue(expected.storeId === actual.storeId && expected.partyId === actual.partyId, 'scope_mismatch');
}
function version(value: string): void {
  requireValue(/^[1-9]\d{0,29}$/.test(value), 'invalid_version');
}

/** Operational convention matches vouchers: IQD whole dinars, USD cents, no rounding. */
export function parseFutureMoney(text: string, denomination: FutureCurrency): Money {
  currency(denomination);
  requireValue(typeof text === 'string' && text.length <= 34, 'invalid_amount');
  const pattern = denomination === 'IQD' ? /^(0|[1-9]\d*)$/ : /^(0|[1-9]\d*)(\.\d{1,2})?$/;
  requireValue(pattern.test(text), 'invalid_amount');
  const [whole, fraction = ''] = text.split('.');
  const minor = denomination === 'IQD' ? BigInt(whole) : BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  amount(minor);
  return { currency: denomination, minor };
}
export function formatFutureMoney(money: Money): string {
  currency(money.currency);
  requireValue(typeof money.minor === 'bigint' && money.minor >= -MAX_MINOR && money.minor <= MAX_MINOR, 'invalid_minor');
  if (money.currency === 'IQD') return money.minor.toString();
  const abs = money.minor < 0n ? -money.minor : money.minor;
  return `${money.minor < 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** Canonical request values use strings for all financial amounts and versions. */
export type CanonicalValue = null | boolean | string | readonly CanonicalValue[] | { readonly [key: string]: CanonicalValue };
export function canonicalFutureRequest(operation: string, payload: CanonicalValue): string {
  identifier(operation);
  const seen = new Set<object>();
  const encode = (value: CanonicalValue): string => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    requireValue(typeof value === 'object', 'noncanonical_value');
    requireValue(!seen.has(value), 'cyclic_request');
    seen.add(value);
    let result: string;
    if (Array.isArray(value)) result = `[${value.map(encode).join(',')}]`;
    else {
      requireValue(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null, 'noncanonical_object');
      const object = value as { readonly [key: string]: CanonicalValue };
      result = `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${encode(object[key])}`).join(',')}}`;
    }
    seen.delete(value);
    return result;
  };
  return encode({ schemaVersion: '1', operation, payload });
}

export type ServiceCost = Readonly<{ status: 'known'; minor: Minor }> | Readonly<{ status: 'zero' }> | Readonly<{ status: 'unknown' }>;
export type ServiceInvoiceDraft = FutureScope & Readonly<{
  id: string; invoiceNumber: string; serviceType: string; description: string;
  quantity: string; unitPrice: Money; discountMinor: Minor; cost: ServiceCost; paidMinor: Minor;
  paymentMethod: 'cash' | 'bank' | 'electronic' | 'credit';
  serviceDate: string; dueDate: string | null; createdBy: string; notes: string | null;
  completion: 'pending' | 'completed'; state: 'draft' | 'issued' | 'cancelled' | 'reversed';
  reversalOf: string | null; revenueRecognitionApproved: boolean; costRecognitionApproved: boolean;
}>;
export function calculateFutureService(invoice: ServiceInvoiceDraft) {
  identifier(invoice.id); identifier(invoice.storeId); identifier(invoice.partyId);
  currency(invoice.unitPrice.currency); amount(invoice.unitPrice.minor);
  amount(invoice.discountMinor); amount(invoice.paidMinor);
  requireValue(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(invoice.quantity), 'invalid_quantity');
  const [whole, fraction = ''] = invoice.quantity.split('.');
  const scale = 10n ** BigInt(fraction.length);
  const quantity = BigInt(whole) * scale + BigInt(fraction || '0');
  requireValue(quantity > 0n, 'invalid_quantity');
  const numerator = quantity * invoice.unitPrice.minor;
  requireValue(numerator % scale === 0n, 'fractional_minor_requires_policy');
  const grossMinor = numerator / scale;
  amount(grossMinor);
  requireValue(invoice.discountMinor <= grossMinor, 'discount_exceeds_gross');
  const netMinor = grossMinor - invoice.discountMinor;
  requireValue(invoice.paidMinor <= netMinor, 'service_overpayment_requires_advance');
  if (invoice.cost.status === 'known') amount(invoice.cost.minor);
  const costMinor = invoice.cost.status === 'unknown' ? null : invoice.cost.status === 'zero' ? 0n : invoice.cost.minor;
  const revenueReady = invoice.state === 'issued' && invoice.completion === 'completed' && invoice.revenueRecognitionApproved;
  const profitReady = revenueReady && invoice.costRecognitionApproved && costMinor !== null;
  return {
    grossMinor, discountMinor: invoice.discountMinor, netMinor, paidMinor: invoice.paidMinor,
    outstandingMinor: netMinor - invoice.paidMinor, costMinor,
    paymentStatus: invoice.paidMinor === netMinor ? 'paid' as const : invoice.paidMinor === 0n ? 'unpaid' as const : 'partial' as const,
    revenueReady, grossProfitMinor: profitReady ? netMinor - costMinor : null,
    // Reversed/cancelled originals retain evidence; projections must apply reversal events separately.
    activeReceivable: invoice.state === 'issued',
  };
}

export type TreasuryKind = 'daily_till' | 'main_safe' | 'bank' | 'wallet' | 'qi' | 'provider' | 'settlement';
export type TreasuryAccountSnapshot = Readonly<{
  id: string; storeId: string; currency: FutureCurrency; kind: TreasuryKind;
  version: string; balanceMinor: Minor; active: boolean;
}>;
function accountInStore(account: TreasuryAccountSnapshot, storeId: string, denomination: FutureCurrency): void {
  identifier(account.id); version(account.version); currency(account.currency);
  amount(account.balanceMinor);
  requireValue(account.storeId === storeId && account.currency === denomination, 'account_scope_mismatch');
  requireValue(account.active, 'inactive_account');
}
const cashAccount = (account: TreasuryAccountSnapshot) => account.kind === 'daily_till' || account.kind === 'main_safe';
export type ClaimSnapshot = FutureScope & Readonly<{
  id: string; sourceType: 'sale' | 'maintenance' | 'service' | 'installment' | 'supplier' | 'delivery' | 'wages' | 'debt';
  sourceId: string; basis: 'document' | 'aggregate'; coverageGroupId: string;
  side: 'receivable' | 'payable'; currency: FutureCurrency; outstandingMinor: Minor;
  version: string; dueDate: string | null;
}>;
export type AllocationRequest = Readonly<{ claimId: string; minor: Minor; expectedVersion: string }>;
export type UnallocatedPolicy = Readonly<{ mode: 'reject' }> | Readonly<{ mode: 'approved_credit'; policyId: string }>;
export type PaymentPurpose = 'collect_debt' | 'collect_installment' | 'collect_maintenance' | 'collect_service' | 'collect_delivery' | 'allocate' | 'independent_receipt' | 'advance' | 'pay_supplier' | 'pay_debt' | 'pay_company' | 'pay_wages' | 'independent_payment';
export type FuturePaymentRequest = FutureScope & Readonly<{
  id: string; revision: string; direction: 'in' | 'out'; purpose: PaymentPurpose;
  money: Money; method: 'cash' | 'bank' | 'electronic'; accountId: string;
  effectiveDate: string; description: string; allocations: readonly AllocationRequest[];
  unallocatedPolicy: UnallocatedPolicy;
}>;
const incoming: readonly PaymentPurpose[] = ['collect_debt', 'collect_installment', 'collect_maintenance', 'collect_service', 'collect_delivery', 'allocate', 'independent_receipt', 'advance'];
const outgoing: readonly PaymentPurpose[] = ['pay_supplier', 'pay_debt', 'pay_company', 'pay_wages', 'allocate', 'independent_payment'];
const purposeSources: Partial<Record<PaymentPurpose, ClaimSnapshot['sourceType']>> = {
  collect_debt: 'debt', collect_installment: 'installment', collect_maintenance: 'maintenance', collect_service: 'service',
  collect_delivery: 'delivery', pay_supplier: 'supplier', pay_debt: 'debt', pay_wages: 'wages', pay_company: 'delivery',
};
export function planFuturePayment(request: FuturePaymentRequest, claims: readonly ClaimSnapshot[], account: TreasuryAccountSnapshot) {
  identifier(request.id); version(request.revision); scope(request, request);
  currency(request.money.currency); amount(request.money.minor, true);
  requireValue((request.direction === 'in' ? incoming : outgoing).includes(request.purpose), 'purpose_direction_mismatch');
  accountInStore(account, request.storeId, request.money.currency);
  requireValue(account.id === request.accountId, 'account_mismatch');
  requireValue((request.method === 'cash') === cashAccount(account), 'method_account_mismatch');
  if (request.method === 'bank') requireValue(account.kind === 'bank', 'method_account_mismatch');
  requireValue(request.direction !== 'out' || account.balanceMinor >= request.money.minor, 'insufficient_funds');
  const byId = new Map<string, ClaimSnapshot>();
  for (const claim of claims) {
    scope(request, claim); identifier(claim.id); identifier(claim.coverageGroupId);
    currency(claim.currency); amount(claim.outstandingMinor); version(claim.version);
    requireValue(!byId.has(claim.id), 'duplicate_claim');
    byId.set(claim.id, claim);
  }
  const seen = new Set<string>();
  const coverage = new Map<string, { aggregate: boolean; count: number }>();
  let allocatedMinor = 0n;
  const allocations = request.allocations.map(allocation => {
    amount(allocation.minor, true); version(allocation.expectedVersion);
    requireValue(!seen.has(allocation.claimId), 'duplicate_allocation'); seen.add(allocation.claimId);
    const claim = byId.get(allocation.claimId);
    requireValue(claim, 'claim_not_found');
    requireValue(claim.currency === request.money.currency, 'currency_mismatch');
    requireValue(claim.side === (request.direction === 'in' ? 'receivable' : 'payable'), 'claim_side_mismatch');
    requireValue(claim.version === allocation.expectedVersion, 'stale_claim');
    const source = purposeSources[request.purpose];
    requireValue(!source || claim.sourceType === source, 'purpose_source_mismatch');
    requireValue(allocation.minor <= claim.outstandingMinor, 'allocation_exceeds_claim');
    const group = coverage.get(claim.coverageGroupId);
    requireValue(!group || (!group.aggregate && claim.basis !== 'aggregate'), 'overlapping_claim_basis');
    coverage.set(claim.coverageGroupId, { aggregate: claim.basis === 'aggregate', count: (group?.count ?? 0) + 1 });
    allocatedMinor += allocation.minor;
    return { claimId: claim.id, sourceType: claim.sourceType, sourceId: claim.sourceId, coverageGroupId: claim.coverageGroupId,
      basis: claim.basis, expectedVersion: claim.version, minor: allocation.minor,
      beforeMinor: claim.outstandingMinor, afterMinor: claim.outstandingMinor - allocation.minor };
  });
  requireValue(allocatedMinor <= request.money.minor, 'allocations_exceed_payment');
  const independent = request.purpose === 'independent_receipt' || request.purpose === 'independent_payment';
  requireValue(!independent || allocations.length === 0, 'independent_must_not_settle_claims');
  requireValue(request.purpose !== 'advance' || allocations.length === 0, 'advance_must_be_unallocated');
  const unallocatedMinor = request.money.minor - allocatedMinor;
  if (!independent && unallocatedMinor > 0n) {
    requireValue(request.unallocatedPolicy.mode === 'approved_credit', 'unallocated_requires_policy');
    identifier(request.unallocatedPolicy.policyId);
  }
  const treasuryEffectMinor = request.direction === 'in' ? request.money.minor : -request.money.minor;
  const balanceAfterMinor = account.balanceMinor + treasuryEffectMinor;
  amount(balanceAfterMinor);
  const canonical = canonicalFutureRequest('payment.create', {
    storeId: request.storeId, partyId: request.partyId, id: request.id, revision: request.revision,
    direction: request.direction, purpose: request.purpose, currency: request.money.currency, minor: request.money.minor.toString(),
    method: request.method, accountId: account.id, accountKind: account.kind, accountVersion: account.version,
    balanceBeforeMinor: account.balanceMinor.toString(), effectiveDate: request.effectiveDate, description: request.description,
    unallocatedPolicy: request.unallocatedPolicy.mode === 'reject' ? { mode: 'reject' } : { mode: 'approved_credit', policyId: request.unallocatedPolicy.policyId },
    allocations: [...allocations].sort((a, b) => a.claimId < b.claimId ? -1 : a.claimId > b.claimId ? 1 : 0).map(a => ({
      claimId: a.claimId, sourceType: a.sourceType, sourceId: a.sourceId, basis: a.basis, coverageGroupId: a.coverageGroupId,
      expectedVersion: a.expectedVersion, minor: a.minor.toString(), beforeMinor: a.beforeMinor.toString(),
    })),
  });
  return {
    storeId: request.storeId, partyId: request.partyId, paymentId: request.id, currency: request.money.currency,
    canonical, allocations, allocatedMinor, unallocatedMinor,
    unallocatedTreatment: independent ? 'independent' as const : unallocatedMinor > 0n ? 'approved_credit' as const : 'none' as const,
    balanceBeforeMinor: account.balanceMinor, balanceAfterMinor, treasuryEffectMinor,
    cashEffectMinor: cashAccount(account) ? treasuryEffectMinor : 0n,
    warning: independent ? 'independent_does_not_change_debt' as const : null,
  };
}

/** A suggestion only: callers still need an explicit consent bound to the final preview. */
export function suggestOldestFutureAllocations(claims: readonly ClaimSnapshot[], budget: Money): readonly AllocationRequest[] {
  currency(budget.currency); amount(budget.minor);
  if (claims.length === 0) return [];
  const first = claims[0];
  const ids = new Set<string>();
  for (const claim of claims) {
    scope(first, claim); amount(claim.outstandingMinor); version(claim.version);
    requireValue(claim.currency === budget.currency && claim.side === first.side && claim.basis === 'document', 'suggestion_scope_mismatch');
    requireValue(!ids.has(claim.id), 'duplicate_claim'); ids.add(claim.id);
  }
  const sorted = [...claims].sort((a, b) => {
    const left = a.dueDate ?? '9999-12-31'; const right = b.dueDate ?? '9999-12-31';
    return left < right ? -1 : left > right ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  let available = budget.minor;
  return sorted.flatMap(claim => {
    const minor = claim.outstandingMinor < available ? claim.outstandingMinor : available;
    available -= minor;
    return minor > 0n ? [{ claimId: claim.id, minor, expectedVersion: claim.version }] : [];
  });
}
export type FutureConsent = Readonly<{ storeId: string; actorId: string; canonical: string; decision: 'approve' | 'reject' }>;
export function assertFutureConsent(proposal: Readonly<{ storeId: string; canonical: string }>, consent: FutureConsent, authenticated: Readonly<{ storeId: string; actorId: string }>): void {
  identifier(authenticated.actorId);
  requireValue(proposal.storeId === authenticated.storeId && consent.storeId === authenticated.storeId && consent.actorId === authenticated.actorId, 'consent_scope_mismatch');
  requireValue(consent.decision === 'approve' && consent.canonical === proposal.canonical, 'explicit_matching_consent_required');
}

/** Optional future setoff: a proposal only, never inferred from a displayed net balance. */
export function planFutureSetoff(receivable: ClaimSnapshot, payable: ClaimSnapshot, minor: Minor, policyId: string) {
  scope(receivable, payable); amount(minor, true); identifier(policyId);
  currency(receivable.currency); version(receivable.version); version(payable.version);
  amount(receivable.outstandingMinor); amount(payable.outstandingMinor);
  requireValue(receivable.id !== payable.id && receivable.side === 'receivable' && payable.side === 'payable', 'invalid_setoff_sides');
  requireValue(receivable.currency === payable.currency, 'currency_mismatch');
  requireValue(minor <= receivable.outstandingMinor && minor <= payable.outstandingMinor, 'setoff_exceeds_claim');
  const canonical = canonicalFutureRequest('claims.setoff', {
    storeId: receivable.storeId, partyId: receivable.partyId, currency: receivable.currency, minor: minor.toString(), policyId,
    receivableId: receivable.id, receivableVersion: receivable.version, receivableBefore: receivable.outstandingMinor.toString(),
    payableId: payable.id, payableVersion: payable.version, payableBefore: payable.outstandingMinor.toString(),
  });
  return { storeId: receivable.storeId, canonical, treasuryEffectMinor: 0n,
    receivableAfterMinor: receivable.outstandingMinor - minor, payableAfterMinor: payable.outstandingMinor - minor };
}

export type DurableRequest = Readonly<{ storeId: string; key: string; operation: string; canonical: string }>;
export type DurableResult = Readonly<{ resourceId: string; responseJson: string }>;
export type DurableRecord = DurableRequest & (
  | Readonly<{ state: 'pending' }>
  | Readonly<{ state: 'committed'; result: DurableResult }>
  | Readonly<{ state: 'rejected'; errorCode: string }>
);
/** A decision table, NOT durable storage, a mutex, a lease or an exactly-once guarantee. */
export function decideFutureIdempotency(authenticatedStoreId: string, request: DurableRequest, existing: DurableRecord | null) {
  identifier(authenticatedStoreId); identifier(request.operation);
  requireValue(request.storeId === authenticatedStoreId, 'request_store_mismatch');
  requireValue(/^[A-Za-z0-9_-]{16,96}$/.test(request.key) && request.canonical.length > 0, 'invalid_request_identity');
  if (!existing) return { action: 'reserve' as const };
  requireValue(existing.storeId === authenticatedStoreId && existing.key === request.key, 'record_scope_mismatch');
  requireValue(existing.operation === request.operation && existing.canonical === request.canonical, 'idempotency_conflict');
  if (existing.state === 'committed') return { action: 'replay' as const, result: existing.result };
  if (existing.state === 'rejected') return { action: 'replay_rejection' as const, errorCode: existing.errorCode };
  return { action: 'pending' as const }; // Query status; never silently retry with a new key.
}
export function commitFutureIdempotency(record: DurableRecord, result: DurableResult): DurableRecord {
  requireValue(record.state === 'pending', 'request_already_final');
  identifier(result.resourceId); requireValue(result.responseJson.length > 0, 'missing_response_snapshot');
  return { ...record, state: 'committed', result: { ...result } };
}

export type TreasuryLeg = Readonly<{ accountId: string; currency: FutureCurrency; deltaMinor: Minor }>;
export function planFutureTransfer(storeId: string, from: TreasuryAccountSnapshot, to: TreasuryAccountSnapshot, money: Money, state: 'pending' | 'confirmed') {
  currency(money.currency); amount(money.minor, true);
  accountInStore(from, storeId, money.currency); accountInStore(to, storeId, money.currency);
  requireValue(from.id !== to.id, 'same_account_transfer');
  requireValue(from.balanceMinor >= money.minor, 'insufficient_funds'); amount(to.balanceMinor + money.minor);
  const legs: readonly TreasuryLeg[] = state === 'pending' ? [] : [
    { accountId: from.id, currency: money.currency, deltaMinor: -money.minor },
    { accountId: to.id, currency: money.currency, deltaMinor: money.minor },
  ];
  return { state, legs, revenueMinor: 0n, expenseMinor: 0n };
}
export function planFutureProviderSettlement(storeId: string, provider: TreasuryAccountSnapshot, bank: TreasuryAccountSnapshot, gross: Money, feeMinor: Minor, state: 'pending' | 'confirmed', bankMatchReference: string | null) {
  currency(gross.currency); amount(gross.minor, true); amount(feeMinor);
  accountInStore(provider, storeId, gross.currency); accountInStore(bank, storeId, gross.currency);
  requireValue(['provider', 'qi', 'settlement'].includes(provider.kind) && bank.kind === 'bank' && provider.id !== bank.id, 'invalid_settlement_accounts');
  requireValue(feeMinor < gross.minor && provider.balanceMinor >= gross.minor, 'invalid_settlement_amount');
  const netMinor = gross.minor - feeMinor; amount(bank.balanceMinor + netMinor);
  if (state === 'confirmed') { requireValue(bankMatchReference !== null, 'bank_match_required'); identifier(bankMatchReference); }
  const legs: readonly TreasuryLeg[] = state === 'pending' ? [] : [
    { accountId: provider.id, currency: gross.currency, deltaMinor: -gross.minor },
    { accountId: bank.id, currency: gross.currency, deltaMinor: netMinor },
  ];
  return { state, legs, netMinor, feeExpenseMinor: state === 'confirmed' ? feeMinor : 0n, saleRevenueMinor: 0n, cashEffectMinor: 0n };
}

export type ReversibleAllocation = Readonly<{ id: string; claimId: string; minor: Minor; reversed: boolean }>;
export type PostedFuturePayment = FutureScope & Readonly<{
  id: string; version: string; state: 'committed' | 'reversed'; currency: FutureCurrency;
  amountMinor: Minor; treasuryAccountId: string; treasuryEffectMinor: Minor;
  allocations: readonly ReversibleAllocation[];
}>;
export function planFutureReversal(original: PostedFuturePayment, request: FutureScope & Readonly<{
  mode: 'payment' | 'allocation'; allocationIds: readonly string[]; reason: string; effectiveDate: string; periodOpen: boolean;
}>) {
  scope(original, request); version(original.version); currency(original.currency); amount(original.amountMinor, true);
  requireValue(original.state === 'committed', 'payment_already_reversed');
  requireValue(original.treasuryEffectMinor === original.amountMinor || original.treasuryEffectMinor === -original.amountMinor, 'invalid_original_effect');
  requireValue(request.reason.trim().length >= 3 && request.periodOpen, 'reversal_reason_or_period');
  const ids = new Set<string>(); let total = 0n;
  for (const allocation of original.allocations) {
    identifier(allocation.id); amount(allocation.minor, true);
    requireValue(!ids.has(allocation.id), 'duplicate_allocation'); ids.add(allocation.id);
    if (!allocation.reversed) total += allocation.minor;
  }
  requireValue(total <= original.amountMinor, 'invalid_original_allocations');
  requireValue(new Set(request.allocationIds).size === request.allocationIds.length, 'duplicate_reversal_selection');
  requireValue(request.mode !== 'payment' || request.allocationIds.length === 0, 'full_reversal_has_no_selection');
  const selected = request.mode === 'payment' ? original.allocations.filter(a => !a.reversed) : request.allocationIds.map(id => {
    const allocation = original.allocations.find(a => a.id === id);
    requireValue(allocation && !allocation.reversed, 'allocation_missing_or_reversed'); return allocation;
  });
  requireValue(request.mode === 'payment' || selected.length > 0, 'empty_reversal');
  const releasedMinor = selected.reduce((sum, a) => sum + a.minor, 0n);
  const activeMinor = original.allocations.filter(a => !a.reversed).reduce((sum, a) => sum + a.minor, 0n);
  const canonical = canonicalFutureRequest(`reversal.${request.mode}`, {
    storeId: original.storeId, partyId: original.partyId, originalId: original.id, version: original.version,
    currency: original.currency, amountMinor: original.amountMinor.toString(), accountId: original.treasuryAccountId,
    treasuryEffectMinor: original.treasuryEffectMinor.toString(),
    allocations: [...original.allocations].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(a => ({ id: a.id, claimId: a.claimId, minor: a.minor.toString(), reversed: a.reversed })),
    selected: selected.map(a => a.id).sort(), reason: request.reason.trim(), effectiveDate: request.effectiveDate,
  });
  return {
    storeId: original.storeId, canonical, reversalOf: original.id, releases: selected.map(a => ({ ...a })), releasedMinor,
    treasuryEffectMinor: request.mode === 'payment' ? -original.treasuryEffectMinor : 0n,
    unallocatedDeltaMinor: request.mode === 'payment' ? -(original.amountMinor - activeMinor) : releasedMinor,
  };
}

export type FutureJournalLine = Readonly<{
  storeId: string; accountId: string; currency: FutureCurrency; debitMinor: Minor; creditMinor: Minor;
  partyId: string | null; sourceType: string; sourceId: string;
}>;
export type FutureJournal = Readonly<{
  id: string; storeId: string; sourceEventId: string; mappingVersion: string; effectiveDate: string;
  periodId: string; periodOpen: boolean; reversalOf: string | null; lines: readonly FutureJournalLine[];
}>;
/** Readiness validation only: it neither infers counterpart accounts nor posts a journal. */
export function assertFutureJournalBalanced(journal: FutureJournal): void {
  identifier(journal.id); identifier(journal.storeId); identifier(journal.sourceEventId); identifier(journal.mappingVersion); identifier(journal.periodId);
  requireValue(journal.periodOpen && journal.lines.length >= 2, 'closed_period_or_empty_journal');
  const totals = new Map<FutureCurrency, { debit: Minor; credit: Minor; count: number }>();
  for (const line of journal.lines) {
    requireValue(line.storeId === journal.storeId, 'journal_store_mismatch');
    identifier(line.accountId); identifier(line.sourceId); identifier(line.sourceType); currency(line.currency);
    amount(line.debitMinor); amount(line.creditMinor);
    requireValue((line.debitMinor > 0n) !== (line.creditMinor > 0n), 'invalid_journal_side');
    const total = totals.get(line.currency) ?? { debit: 0n, credit: 0n, count: 0 };
    total.debit += line.debitMinor; total.credit += line.creditMinor; total.count++;
    amount(total.debit); amount(total.credit); totals.set(line.currency, total);
  }
  for (const total of totals.values()) requireValue(total.count >= 2 && total.debit === total.credit, 'unbalanced_currency');
}
