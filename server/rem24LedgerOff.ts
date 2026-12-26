import { isCanonicalBusinessDate } from "../shared/businessDate";
import { cashMinor, type CashCurrency } from "../shared/cashMoney";

/** XM-03-12: isolated validation/comparison only. Never a posting service. */
export const REM24_LEDGER_MODE = "OFF" as const;
export type LedgerCurrency = CashCurrency;
export type LedgerSource = Readonly<{
  storeId: string;
  system: string;
  entityType: string;
  entityId: string;
  eventId: string;
  revision: string;
  evidenceRef: string;
}>;
export type LedgerAccount = Readonly<{
  storeId: string;
  id: string;
  currency: LedgerCurrency;
  mappingRef: string;
  approvalRef: string;
}>;
export type LedgerPeriod = Readonly<{
  storeId: string;
  id: string;
  start: string;
  end: string;
  status: "open" | "closed";
}>;
export type LedgerContext = Readonly<{
  storeId: string;
  accounts: readonly LedgerAccount[];
  periods: readonly LedgerPeriod[];
}>;
export type LedgerLine = Readonly<{
  id: string;
  accountId: string;
  currency: LedgerCurrency;
  debitMinor: bigint;
  creditMinor: bigint;
  sourceRowRef: string;
  reversesLineId?: string;
}>;
export type LedgerEntry = Readonly<{
  mode: "OFF";
  id: string;
  storeId: string;
  kind: "obligation" | "accrual" | "recognition" | "allocation" | "payment" | "collection" | "settlement" | "adjustment" | "historical_correction" | "opening_balance" | "reversal";
  effectiveDate: string;
  settlementDate?: string;
  periodId: string;
  source: LedgerSource;
  lines: readonly LedgerLine[];
  /** Supplied historical evidence, not generated balances or verified approval. */
  historicalEvidence?: Readonly<{ basisRef: string; approvalRef: string }>;
  reverses?: Readonly<{ entryId: string; sourceEventId: string; reason: string; approvalRef: string }>;
  /** Preserved metadata ONLY. No conversion, rounding or current-rate lookup. */
  exchangeSnapshot?: Readonly<{
    evidenceRef: string;
    baseCurrency: LedgerCurrency;
    quoteCurrency: LedgerCurrency;
    numeratorMinor: bigint;
    denominatorMinor: bigint;
  }>;
}>;

const KINDS = new Set(["obligation", "accrual", "recognition", "allocation", "payment", "collection", "settlement", "adjustment", "historical_correction", "opening_balance", "reversal"]);
function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RangeError(message);
}
function text(value: unknown, field: string): asserts value is string {
  requireThat(typeof value === "string" && value.length > 0 && value.trim() === value, `Missing or noncanonical ${field}`);
}
function currency(value: unknown): asserts value is LedgerCurrency {
  requireThat(value === "IQD" || value === "USD", "Unsupported currency");
}
function units(value: unknown, signed = false): asserts value is bigint {
  requireThat(typeof value === "bigint" && (signed || value >= 0n), "Integer bigint minor units required");
}
function date(value: unknown): asserts value is string {
  requireThat(isCanonicalBusinessDate(value), "Invalid business date");
}
const key = (accountId: string, value: LedgerCurrency) => JSON.stringify([accountId, value]);
const eventKey = (source: LedgerSource) => JSON.stringify([source.storeId, source.system, source.eventId]);

/** Explicit string boundary: reject extra precision; never accept binary floats. */
export function ledgerMinorFromDecimal(value: string, valueCurrency: LedgerCurrency): bigint {
  currency(valueCurrency);
  requireThat(typeof value === "string", "Decimal text required; numbers are not accepted");
  requireThat((valueCurrency === "IQD" ? /^-?\d+$/ : /^-?\d+(?:\.\d{1,2})?$/).test(value), "Invalid precision or decimal text");
  return cashMinor(value, valueCurrency);
}

/** Cannot be enabled by environment variables, approval strings or caller flags. */
export function denyLedgerActivation(_request?: unknown): never {
  throw new Error("XM-03-12 OFF-only: activation and posting are prohibited");
}

function validateContext(context: LedgerContext): Map<string, LedgerAccount> {
  text(context.storeId, "storeId");
  requireThat(Array.isArray(context.accounts) && Array.isArray(context.periods), "Explicit chart and periods required");
  const accounts = new Map<string, LedgerAccount>();
  for (const account of context.accounts) {
    requireThat(account.storeId === context.storeId, "Foreign chart account");
    text(account.id, "accountId"); currency(account.currency);
    text(account.mappingRef, "mappingRef"); text(account.approvalRef, "approvalRef");
    const accountKey = key(account.id, account.currency);
    requireThat(!accounts.has(accountKey), "Duplicate account/currency");
    accounts.set(accountKey, account);
  }
  const periods = new Set<string>();
  for (const period of context.periods) {
    requireThat(period.storeId === context.storeId, "Foreign period");
    text(period.id, "periodId"); date(period.start); date(period.end);
    requireThat(period.start <= period.end && (period.status === "open" || period.status === "closed"), "Invalid period");
    requireThat(!periods.has(period.id), "Duplicate period");
    periods.add(period.id);
  }
  return accounts;
}

function validateEntry(entry: LedgerEntry, context: LedgerContext, requireOpen: boolean) {
  const accounts = validateContext(context);
  requireThat(entry.mode === "OFF", "OFF mode required");
  requireThat(entry.storeId === context.storeId && entry.source?.storeId === context.storeId, "Foreign financial source");
  text(entry.id, "entryId"); text(entry.periodId, "periodId");
  requireThat(KINDS.has(entry.kind), "Unknown financial event kind");
  for (const field of ["system", "entityType", "entityId", "eventId", "revision", "evidenceRef"] as const) text(entry.source[field], `source.${field}`);
  date(entry.effectiveDate);
  if (entry.settlementDate !== undefined) date(entry.settlementDate);
  const matchingPeriods = context.periods.filter(period => period.start <= entry.effectiveDate && period.end >= entry.effectiveDate);
  requireThat(matchingPeriods.length === 1 && matchingPeriods[0].id === entry.periodId, "Missing, mismatched or ambiguous accounting period");
  requireThat(!requireOpen || matchingPeriods[0].status === "open", "Closed accounting period");
  if (entry.kind === "opening_balance" || entry.kind === "historical_correction") {
    text(entry.historicalEvidence?.basisRef, "historical basis evidence");
    text(entry.historicalEvidence?.approvalRef, "historical approval reference");
  }
  if (entry.kind === "reversal") {
    text(entry.reverses?.entryId, "original entry reference");
    text(entry.reverses?.sourceEventId, "original event reference");
    text(entry.reverses?.reason, "reversal reason");
    text(entry.reverses?.approvalRef, "reversal approval reference");
    requireThat(entry.reverses!.entryId !== entry.id, "Self reversal");
  } else requireThat(entry.reverses === undefined, "Unexpected reversal metadata");
  if (entry.exchangeSnapshot !== undefined) {
    const snapshot = entry.exchangeSnapshot;
    text(snapshot.evidenceRef, "exchange snapshot evidence");
    currency(snapshot.baseCurrency); currency(snapshot.quoteCurrency);
    units(snapshot.numeratorMinor); units(snapshot.denominatorMinor);
    requireThat(snapshot.baseCurrency !== snapshot.quoteCurrency && snapshot.numeratorMinor > 0n && snapshot.denominatorMinor > 0n, "Invalid exchange snapshot");
  }
  requireThat(Array.isArray(entry.lines) && entry.lines.length >= 2, "At least two explicit lines required");
  const lineIds = new Set<string>();
  const totals = new Map<LedgerCurrency, { debitMinor: bigint; creditMinor: bigint }>();
  for (const line of entry.lines) {
    text(line.id, "lineId"); text(line.accountId, "accountId"); text(line.sourceRowRef, "source row evidence");
    requireThat(!lineIds.has(line.id), "Duplicate lineId"); lineIds.add(line.id);
    currency(line.currency); units(line.debitMinor); units(line.creditMinor);
    requireThat((line.debitMinor > 0n && line.creditMinor === 0n) || (line.creditMinor > 0n && line.debitMinor === 0n), "Exactly one positive debit or credit per line");
    requireThat(accounts.has(key(line.accountId, line.currency)), "Missing account/currency mapping");
    if (entry.kind === "reversal") text(line.reversesLineId, "original line reference");
    else requireThat(line.reversesLineId === undefined, "Unexpected original line reference");
    const total = totals.get(line.currency) ?? { debitMinor: 0n, creditMinor: 0n };
    total.debitMinor += line.debitMinor; total.creditMinor += line.creditMinor;
    totals.set(line.currency, total);
  }
  for (const total of totals.values()) requireThat(total.debitMinor === total.creditMinor, "Unbalanced currency: cross-currency netting prohibited");
  return { mode: REM24_LEDGER_MODE, activationAllowed: false as const, totals: [...totals].map(([valueCurrency, total]) => ({ currency: valueCurrency, ...total })) };
}

/** Structural eligibility only; references are NOT externally verified approvals. */
export function validateLedgerCandidate(entry: LedgerEntry, context: LedgerContext) {
  requireThat(entry.kind !== "reversal", "Use validateBalancedReversal with its original");
  return validateEntry(entry, context, true);
}

function validateReversal(original: LedgerEntry, reversal: LedgerEntry, context: LedgerContext, requireOpen: boolean) {
  validateEntry(original, context, false);
  const result = validateEntry(reversal, context, requireOpen);
  requireThat(original.kind !== "reversal" && reversal.kind === "reversal", "An original non-reversal is required");
  requireThat(reversal.reverses!.entryId === original.id && reversal.reverses!.sourceEventId === original.source.eventId, "Mismatched original provenance");
  requireThat(eventKey(original.source) !== eventKey(reversal.source), "Reversal requires a distinct source event");
  requireThat(reversal.lines.length === original.lines.length, "Reversal must cover all original lines");
  const seen = new Set<string>();
  for (const line of reversal.lines) {
    const originalLine = original.lines.find(candidate => candidate.id === line.reversesLineId);
    requireThat(originalLine && !seen.has(originalLine.id), "Missing or repeated original line");
    seen.add(originalLine.id);
    requireThat(line.accountId === originalLine.accountId && line.currency === originalLine.currency && line.debitMinor === originalLine.creditMinor && line.creditMinor === originalLine.debitMinor, "Reversal must exactly swap original debit/credit");
  }
  const old = original.exchangeSnapshot, next = reversal.exchangeSnapshot;
  requireThat(old === undefined ? next === undefined : next !== undefined && old.evidenceRef === next.evidenceRef && old.baseCurrency === next.baseCurrency && old.quoteCurrency === next.quoteCurrency && old.numeratorMinor === next.numeratorMinor && old.denominatorMinor === next.denominatorMinor, "Historical exchange snapshot must be preserved");
  return result;
}

/** Historical original may be closed; the separately dated reversal must be open. */
export function validateBalancedReversal(original: LedgerEntry, reversal: LedgerEntry, context: LedgerContext) {
  return validateReversal(original, reversal, context, true);
}

function validateSnapshot(entries: readonly LedgerEntry[], context: LedgerContext) {
  validateContext(context);
  const ids = new Set<string>(), events = new Set<string>(), reversed = new Set<string>();
  for (const entry of entries) {
    validateEntry(entry, context, false);
    requireThat(!ids.has(entry.id), "Duplicate entry in supplied snapshot"); ids.add(entry.id);
    const sourceKey = eventKey(entry.source);
    requireThat(!events.has(sourceKey), "Duplicate source event in supplied snapshot"); events.add(sourceKey);
    if (entry.reverses) {
      requireThat(!reversed.has(entry.reverses.entryId), "Duplicate reversal in supplied snapshot");
      reversed.add(entry.reverses.entryId);
    }
  }
  for (const entry of entries) if (entry.reverses) {
    const original = entries.find(candidate => candidate.id === entry.reverses!.entryId);
    requireThat(original, "Reversal original missing from supplied snapshot");
    validateReversal(original, entry, context, false);
  }
}

export type LedgerTrialRow = Readonly<{
  accountId: string;
  currency: LedgerCurrency;
  debitMinor: bigint;
  creditMinor: bigint;
  netDebitMinor: bigint;
}>;
function trialRows(entries: readonly LedgerEntry[]): LedgerTrialRow[] {
  const rows = new Map<string, { accountId: string; currency: LedgerCurrency; debitMinor: bigint; creditMinor: bigint; netDebitMinor: bigint }>();
  for (const entry of entries) for (const line of entry.lines) {
    const rowKey = key(line.accountId, line.currency);
    const row = rows.get(rowKey) ?? { accountId: line.accountId, currency: line.currency, debitMinor: 0n, creditMinor: 0n, netDebitMinor: 0n };
    row.debitMinor += line.debitMinor; row.creditMinor += line.creditMinor;
    row.netDebitMinor = row.debitMinor - row.creditMinor; rows.set(rowKey, row);
  }
  return [...rows.values()].sort((a, b) => key(a.accountId, a.currency).localeCompare(key(b.accountId, b.currency)));
}

/** Gross debits/credits and debit-positive net; never a mixed-currency total. */
export function ledgerTrialBalance(entries: readonly LedgerEntry[], context: LedgerContext) {
  validateSnapshot(entries, context);
  return { mode: REM24_LEDGER_MODE, activationAllowed: false as const, rows: trialRows(entries) };
}

export type SubledgerObservation = Readonly<{
  storeId: string;
  /** Caller-supplied mapped control account, NOT a guessed legacy journal side. */
  accountId: string;
  currency: LedgerCurrency;
  netDebitMinor: bigint;
  mappingRef: string;
  approvalRef: string;
  source: LedgerSource;
}>;
export type LedgerComparisonScope = Readonly<{
  storeId: string;
  from: string;
  through: string;
  snapshotRef: string;
  /** Same-window movement, not lifetime balance or implicit opening balance. */
  basis: "period_movement_debit_positive";
}>;

/**
 * Compare ONLY caller-selected control accounts with supplied same-window
 * movement observations. No SQL, adapters, inference, mutation or repair.
 * A MATCH is not reconciliation certification or authorization to activate.
 */
export function compareLedgerToSubledger(entries: readonly LedgerEntry[], context: LedgerContext, scope: LedgerComparisonScope, observations: readonly SubledgerObservation[]) {
  validateSnapshot(entries, context);
  requireThat(scope.storeId === context.storeId, "Foreign comparison scope");
  date(scope.from); date(scope.through); text(scope.snapshotRef, "snapshotRef");
  requireThat(scope.from <= scope.through && scope.basis === "period_movement_debit_positive", "Unsupported comparison window or basis");
  const selected = entries.filter(entry => entry.effectiveDate >= scope.from && entry.effectiveDate <= scope.through);
  const trial = trialRows(selected), accounts = validateContext(context), seen = new Set<string>();
  const rows = observations.map(observation => {
    requireThat(observation.storeId === context.storeId && observation.source?.storeId === context.storeId, "Foreign subledger observation");
    text(observation.accountId, "observed accountId"); currency(observation.currency); units(observation.netDebitMinor, true);
    for (const field of ["system", "entityType", "entityId", "eventId", "revision", "evidenceRef"] as const) text(observation.source[field], `observation.source.${field}`);
    const rowKey = key(observation.accountId, observation.currency), account = accounts.get(rowKey);
    requireThat(account && observation.mappingRef === account.mappingRef && observation.approvalRef === account.approvalRef, "Unverified or mismatched supplied mapping references");
    requireThat(!seen.has(rowKey), "Ambiguous duplicate subledger observation"); seen.add(rowKey);
    const candidate = trial.find(row => key(row.accountId, row.currency) === rowKey);
    return {
      accountId: observation.accountId, currency: observation.currency,
      candidateMinor: candidate?.netDebitMinor ?? null,
      subledgerMinor: observation.netDebitMinor,
      differenceMinor: candidate ? candidate.netDebitMinor - observation.netDebitMinor : null,
      status: !candidate ? "MISSING_CANDIDATE" as const : candidate.netDebitMinor === observation.netDebitMinor ? "MATCH" as const : "DIFFERENCE" as const,
      mappingRef: observation.mappingRef, approvalRef: observation.approvalRef,
      source: { ...observation.source },
    };
  });
  const excludedAccounts = trial.filter(row => !seen.has(key(row.accountId, row.currency))).map(row => ({ ...row }));
  const status = rows.length === 0 || rows.some(row => row.status === "MISSING_CANDIDATE") ? "INCOMPLETE" as const : rows.some(row => row.status === "DIFFERENCE") ? "DIFFERENCE" as const : "MATCH" as const;
  return {
    mode: REM24_LEDGER_MODE, activationAllowed: false as const, status,
    coverage: "SELECTED_CONTROL_ACCOUNTS_ONLY" as const,
    scope: { ...scope }, rows, excludedAccounts,
    candidateSources: selected.map(entry => ({ entryId: entry.id, source: { ...entry.source } })),
  };
}

/** Additive XM-03-12 bridge: persisted shadow rows are projected into the same
 * exact-unit validator. The legacy OFF activation contract is unchanged. */
export function shadowRowsToOffEntry(input: {
  id: string; storeId: string; sourceType: string; sourceId: string;
  effectiveDate: string; periodId: string; approvalRef: string;
  kind: LedgerEntry['kind']; basisRef?: string;
  lines: readonly {id:string;accountId:string;currency:LedgerCurrency;debitMinor:string;creditMinor:string;sourceRowRef:string}[];
}): LedgerEntry {
  for (const line of input.lines) {
    requireThat(/^\d{1,30}$/.test(line.debitMinor) && /^\d{1,30}$/.test(line.creditMinor), 'Canonical persisted minor units required');
  }
  return {
    mode: 'OFF', id: input.id, storeId: input.storeId, kind: input.kind,
    effectiveDate: input.effectiveDate, periodId: input.periodId,
    source: {storeId:input.storeId,system:'xm-v2-shadow',entityType:input.sourceType,entityId:input.sourceId,eventId:input.sourceType+':'+input.sourceId,revision:'1',evidenceRef:input.approvalRef},
    historicalEvidence: input.kind==='opening_balance' ? {basisRef:input.basisRef??'',approvalRef:input.approvalRef} : undefined,
    lines: input.lines.map(line=>({...line,debitMinor:BigInt(line.debitMinor),creditMinor:BigInt(line.creditMinor)})),
  };
}
