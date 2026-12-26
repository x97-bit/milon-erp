import { describe, expect, it } from "vitest";
import {
  REM24_LEDGER_MODE, compareLedgerToSubledger, denyLedgerActivation,
  ledgerMinorFromDecimal, ledgerTrialBalance, validateBalancedReversal, validateLedgerCandidate,
  type LedgerContext, type LedgerEntry, type LedgerLine, type LedgerSource,
  type LedgerComparisonScope, type SubledgerObservation,
} from "./rem24LedgerOff";

// Synthetic identifiers and explicit mappings only: no business chart is inferred.
const source = (eventId = "event-1"): LedgerSource => ({
  storeId: "synthetic-store", system: "fixture", entityType: "fixture-only",
  entityId: "synthetic-document", eventId, revision: "1", evidenceRef: "fixture-evidence",
});
const context = (): LedgerContext => ({
  storeId: "synthetic-store",
  accounts: ["fixture-a", "fixture-b"].flatMap(id => (["IQD", "USD"] as const).map(currency => ({
    storeId: "synthetic-store", id, currency, mappingRef: "fixture-mapping", approvalRef: "fixture-reference-only",
  }))),
  periods: [
    { storeId: "synthetic-store", id: "old", start: "2026-11-01", end: "2026-11-30", status: "closed" },
    { storeId: "synthetic-store", id: "current", start: "2026-12-01", end: "2026-12-31", status: "open" },
  ],
});
const lines = (amount = 30n, currency: "IQD" | "USD" = "USD"): LedgerLine[] => [
  { id: "line-a", accountId: "fixture-a", currency, debitMinor: amount, creditMinor: 0n, sourceRowRef: "fixture-row-a" },
  { id: "line-b", accountId: "fixture-b", currency, debitMinor: 0n, creditMinor: amount, sourceRowRef: "fixture-row-b" },
];
const entry = (patch: Partial<LedgerEntry> = {}): LedgerEntry => ({
  mode: "OFF", id: "entry-1", storeId: "synthetic-store", kind: "recognition",
  effectiveDate: "2026-12-24", periodId: "current", source: source(), lines: lines(), ...patch,
});
const original = () => entry({ effectiveDate: "2026-11-24", periodId: "old" });
const reversal = (base = original(), patch: Partial<LedgerEntry> = {}): LedgerEntry => entry({
  id: "reversal-1", kind: "reversal", source: source("event-reversal"),
  reverses: { entryId: base.id, sourceEventId: base.source.eventId, reason: "synthetic correction", approvalRef: "fixture-reference-only" },
  exchangeSnapshot: base.exchangeSnapshot,
  lines: base.lines.map(line => ({ ...line, id: `reversed-${line.id}`, sourceRowRef: `reversal-${line.sourceRowRef}`, reversesLineId: line.id, debitMinor: line.creditMinor, creditMinor: line.debitMinor })),
  ...patch,
});
const scope = (): LedgerComparisonScope => ({
  storeId: "synthetic-store", from: "2026-12-01", through: "2026-12-31",
  snapshotRef: "fixture-snapshot", basis: "period_movement_debit_positive",
});
const observation = (patch: Partial<SubledgerObservation> = {}): SubledgerObservation => ({
  storeId: "synthetic-store", accountId: "fixture-a", currency: "USD", netDebitMinor: 30n,
  mappingRef: "fixture-mapping", approvalRef: "fixture-reference-only", source: source("observation-1"), ...patch,
});
function frozen<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(frozen); Object.freeze(value);
  }
  return value;
}

describe("XM-03-12 OFF-only exact monetary boundary", () => {
  it("uses existing IQD integer / USD cent conventions without binary floats", () => {
    expect(ledgerMinorFromDecimal("300000", "IQD")).toBe(300000n);
    expect(ledgerMinorFromDecimal("0.10", "USD") + ledgerMinorFromDecimal("0.20", "USD")).toBe(30n);
    expect(ledgerMinorFromDecimal("-0.01", "USD")).toBe(-1n);
    expect(ledgerMinorFromDecimal("1234567.89", "USD")).toBe(123456789n);
  });
  it.each([
    ["10050.5", "IQD"], ["10050.0", "IQD"], ["1.005", "USD"], ["1.000", "USD"],
    ["1e3", "USD"], ["1,000", "IQD"], [" 1", "IQD"], ["+1", "USD"], ["", "USD"],
    ["NaN", "USD"], ["Infinity", "USD"], ["1", "EUR"], [1.2, "USD"],
  ])("rejects invalid or lossy decimal boundary %s %s", (value, currency) => {
    expect(() => ledgerMinorFromDecimal(value as string, currency as "USD")).toThrow();
  });
  it("retains exact values above Number.MAX_SAFE_INTEGER, without claiming DB capacity", () => {
    const large = 90071992547409931234567890n;
    expect(ledgerMinorFromDecimal("900719925474099312345678.90", "USD")).toBe(large);
    expect(validateLedgerCandidate(entry({ lines: lines(large) }), context()).totals[0].debitMinor).toBe(large);
  });
  it.each([undefined, true, { enabled: true }, { mode: "ON", approvalRef: "anything", mappingsVerified: true }])("denies activation unconditionally for %j", value => {
    expect(REM24_LEDGER_MODE).toBe("OFF");
    expect(() => denyLedgerActivation(value)).toThrow("activation and posting are prohibited");
  });
});

describe("explicit double-entry structural validation, never policy generation", () => {
  it("validates a balanced supplied entry while retaining distinct business and settlement dates", () => {
    const candidate = frozen(entry({ settlementDate: "2026-12-25" }));
    expect(validateLedgerCandidate(candidate, frozen(context()))).toEqual({
      mode: "OFF", activationAllowed: false, totals: [{ currency: "USD", debitMinor: 30n, creditMinor: 30n }],
    });
    expect(candidate.effectiveDate).toBe("2026-12-24");
    expect(candidate.settlementDate).toBe("2026-12-25");
  });
  it("validates each currency independently without conversion or netting", () => {
    const mixed = [...lines(7n, "IQD"), ...lines(11n).map(line => ({ ...line, id: `usd-${line.id}` }))];
    expect(validateLedgerCandidate(entry({ lines: mixed }), context()).totals).toHaveLength(2);
    const crossCurrency = [lines(30n, "IQD")[0], lines(30n, "USD")[1]];
    expect(() => validateLedgerCandidate(entry({ lines: crossCurrency }), context())).toThrow("cross-currency netting");
  });
  it.each([
    { debitMinor: -1n }, { debitMinor: 0n }, { creditMinor: 1n },
    { debitMinor: 30 }, { debitMinor: "30" }, { debitMinor: NaN },
    { currency: "EUR" }, { sourceRowRef: "" }, { accountId: "unmapped" },
  ])("rejects invalid line %#", patch => {
    const invalid = [{ ...lines()[0], ...patch }, lines()[1]] as LedgerLine[];
    expect(() => validateLedgerCandidate(entry({ lines: invalid }), context())).toThrow();
  });
  it("rejects one-sided, duplicate and unbalanced lines instead of inventing offsets", () => {
    expect(() => validateLedgerCandidate(entry({ lines: [lines()[0]] }), context())).toThrow();
    expect(() => validateLedgerCandidate(entry({ lines: [lines()[0], { ...lines()[1], id: "line-a" }] }), context())).toThrow("Duplicate lineId");
    expect(() => validateLedgerCandidate(entry({ lines: [lines()[0], { ...lines()[1], creditMinor: 29n }] }), context())).toThrow("Unbalanced");
  });
  it.each([
    { mode: "ON" }, { storeId: "foreign" }, { kind: "invented-policy" }, { id: "" },
    { effectiveDate: "2026-02-30" }, { settlementDate: "2026-2-1" },
    { effectiveDate: "2026-11-24", periodId: "old" }, { periodId: "unknown" },
    { effectiveDate: "2027-01-01" },
  ])("rejects invalid entry boundary %j", patch => {
    expect(() => validateLedgerCandidate(entry(patch as Partial<LedgerEntry>), context())).toThrow();
  });
  it.each(["system", "entityType", "entityId", "eventId", "revision", "evidenceRef"] as const)("requires source provenance %s", field => {
    expect(() => validateLedgerCandidate(entry({ source: { ...source(), [field]: "" } }), context())).toThrow();
  });
  it("rejects foreign source even with the same source ID", () => {
    expect(() => validateLedgerCandidate(entry({ source: { ...source(), storeId: "foreign" } }), context())).toThrow("Foreign financial source");
  });
  it("requires caller-supplied chart, mapping and approval references", () => {
    const base = context();
    expect(() => validateLedgerCandidate(entry(), { ...base, accounts: [] })).toThrow("mapping");
    expect(() => validateLedgerCandidate(entry(), { ...base, accounts: [{ ...base.accounts[0], approvalRef: "" }] })).toThrow("approvalRef");
    expect(() => validateLedgerCandidate(entry(), { ...base, accounts: [{ ...base.accounts[0], storeId: "foreign" }] })).toThrow("Foreign chart");
    expect(() => validateLedgerCandidate(entry(), { ...base, accounts: [...base.accounts, base.accounts[0]] })).toThrow("Duplicate account");
  });
  it("rejects ambiguous, duplicate, reversed, malformed and foreign periods", () => {
    const base = context(), current = base.periods[1];
    for (const periods of [
      [...base.periods, { ...current, id: "overlapping" }], [...base.periods, current],
      [{ ...current, start: "2026-12-31", end: "2026-12-01" }],
      [{ ...current, start: "2026-13-01" }], [{ ...current, storeId: "foreign" }],
    ]) expect(() => validateLedgerCandidate(entry(), { ...base, periods })).toThrow();
  });
  it.each(["opening_balance", "historical_correction"] as const)("requires documented basis and approval for %s, without creating history", kind => {
    expect(() => validateLedgerCandidate(entry({ kind }), context())).toThrow("historical basis");
    expect(() => validateLedgerCandidate(entry({ kind, historicalEvidence: { basisRef: "fixture", approvalRef: "" } }), context())).toThrow("historical approval");
    expect(validateLedgerCandidate(entry({ kind, historicalEvidence: { basisRef: "fixture", approvalRef: "fixture" } }), context()).activationAllowed).toBe(false);
  });
  it("validates a supplied exchange snapshot only as evidence and never consults a rate", () => {
    const exchangeSnapshot = { evidenceRef: "historical-rate", baseCurrency: "USD", quoteCurrency: "IQD", numeratorMinor: 1500n, denominatorMinor: 100n } as const;
    const candidate = frozen(entry({ exchangeSnapshot }));
    expect(validateLedgerCandidate(candidate, context()).totals[0].debitMinor).toBe(30n);
    expect(candidate.exchangeSnapshot).toBe(exchangeSnapshot);
    for (const patch of [{ numeratorMinor: 0n }, { denominatorMinor: -1n }, { baseCurrency: "IQD" }, { evidenceRef: "" }, { denominatorMinor: 100 }]) {
      expect(() => validateLedgerCandidate(entry({ exchangeSnapshot: { ...exchangeSnapshot, ...patch } as any }), context())).toThrow();
    }
  });
});

describe("balanced, provenance-linked reversal and historical read-only trial balance", () => {
  it("accepts a separately dated open-period reversal of an unchanged closed original", () => {
    const old = frozen(original()), reverse = frozen(reversal(old));
    expect(validateBalancedReversal(old, reverse, frozen(context())).totals).toEqual([{ currency: "USD", debitMinor: 30n, creditMinor: 30n }]);
    expect(old.lines[0].debitMinor).toBe(30n);
    const trial = ledgerTrialBalance([old, reverse], context());
    expect(trial.mode).toBe("OFF"); expect(trial.activationAllowed).toBe(false);
    expect(trial.rows).toHaveLength(2);
    expect(trial.rows.every(row => row.debitMinor === 30n && row.creditMinor === 30n && row.netDebitMinor === 0n)).toBe(true);
  });
  it("requires the dedicated original-aware validator for a reversal candidate", () => {
    expect(() => validateLedgerCandidate(reversal(), context())).toThrow("validateBalancedReversal");
  });
  it("rejects an otherwise balanced reversal of different amounts", () => {
    const old = original(), reverse = reversal(old);
    const wrong = reverse.lines.map(line => ({ ...line, debitMinor: line.debitMinor ? 29n : 0n, creditMinor: line.creditMinor ? 29n : 0n }));
    expect(() => validateBalancedReversal(old, { ...reverse, lines: wrong }, context())).toThrow("exactly swap");
  });
  it("rejects a closed-period reversal even when the original is valid history", () => {
    expect(() => validateBalancedReversal(original(), reversal(original(), { effectiveDate: "2026-11-25", periodId: "old" }), context())).toThrow("Closed accounting period");
  });
  it.each([
    { entryId: "wrong" }, { sourceEventId: "wrong" }, { reason: "" }, { approvalRef: "" },
  ])("requires exact original references and documented reason/approval %j", patch => {
    const old = original(), reverse = reversal(old);
    expect(() => validateBalancedReversal(old, { ...reverse, reverses: { ...reverse.reverses!, ...patch } }, context())).toThrow();
  });
  it("rejects same event, missing/duplicate original line and wrong account", () => {
    const old = original(), reverse = reversal(old);
    expect(() => validateBalancedReversal(old, { ...reverse, source: old.source }, context())).toThrow("distinct source event");
    expect(() => validateBalancedReversal(old, { ...reverse, lines: reverse.lines.map(line => ({ ...line, reversesLineId: "line-a" })) }, context())).toThrow();
    expect(() => validateBalancedReversal(old, { ...reverse, lines: reverse.lines.map(line => ({ ...line, accountId: line.accountId === "fixture-a" ? "fixture-b" : "fixture-a" })) }, context())).toThrow("exactly swap");
    expect(() => validateBalancedReversal(old, { ...reverse, lines: [{ ...reverse.lines[0], reversesLineId: "unknown" }, reverse.lines[1]] }, context())).toThrow();
  });
  it("preserves exact historical exchange metadata rather than repricing", () => {
    const old = original();
    const withRate = { ...old, exchangeSnapshot: { evidenceRef: "old-rate", baseCurrency: "USD", quoteCurrency: "IQD", numeratorMinor: 1500n, denominatorMinor: 100n } as const };
    expect(validateBalancedReversal(withRate, reversal(withRate), context()).activationAllowed).toBe(false);
    expect(() => validateBalancedReversal(withRate, reversal(withRate, { exchangeSnapshot: { ...withRate.exchangeSnapshot, numeratorMinor: 1550n } }), context())).toThrow("must be preserved");
    expect(() => validateBalancedReversal(withRate, reversal(withRate, { exchangeSnapshot: undefined }), context())).toThrow("must be preserved");
  });
  it("detects duplicate entry/event and repeated reversals in supplied snapshots only", () => {
    const old = original(), reverse = reversal(old);
    expect(() => ledgerTrialBalance([old, old], context())).toThrow("Duplicate entry");
    expect(() => ledgerTrialBalance([old, { ...old, id: "entry-2" }], context())).toThrow("Duplicate source event");
    expect(() => ledgerTrialBalance([old, reverse, { ...reverse, id: "reversal-2", source: source("event-reversal-2") }], context())).toThrow("Duplicate reversal");
    expect(() => ledgerTrialBalance([reverse], context())).toThrow("original missing");
  });
  it("does not treat an empty trial balance as opening history", () => {
    expect(ledgerTrialBalance([], context())).toEqual({ mode: "OFF", activationAllowed: false, rows: [] });
  });
});

describe("read-only selected-control-account subledger comparison", () => {
  it("reports selected account match with provenance, excluded offsets and no activation", () => {
    const candidate = frozen(entry()), controls = frozen([observation()]), inputScope = frozen(scope());
    const result = compareLedgerToSubledger(frozen([candidate]), frozen(context()), inputScope, controls);
    expect(result).toMatchObject({ mode: "OFF", activationAllowed: false, status: "MATCH", coverage: "SELECTED_CONTROL_ACCOUNTS_ONLY", scope: inputScope });
    expect(result.rows[0]).toMatchObject({ candidateMinor: 30n, subledgerMinor: 30n, differenceMinor: 0n, status: "MATCH", source: source("observation-1") });
    expect(result.excludedAccounts[0]).toMatchObject({ accountId: "fixture-b", netDebitMinor: -30n });
    expect(result.candidateSources).toEqual([{ entryId: candidate.id, source: source() }]);
    result.rows[0].source.evidenceRef = "changed output only";
    expect(controls[0].source.evidenceRef).toBe("fixture-evidence");
  });
  it("reports exact one-cent difference and debit-positive signed observations", () => {
    const mismatch = compareLedgerToSubledger([entry()], context(), scope(), [observation({ netDebitMinor: 29n })]);
    expect(mismatch.status).toBe("DIFFERENCE"); expect(mismatch.rows[0].differenceMinor).toBe(1n);
    const credit = compareLedgerToSubledger([entry()], context(), scope(), [observation({ accountId: "fixture-b", netDebitMinor: -30n })]);
    expect(credit.status).toBe("MATCH");
  });
  it("never compares IQD to USD or converts missing data into a zero match", () => {
    const result = compareLedgerToSubledger([entry()], context(), scope(), [observation({ currency: "IQD", netDebitMinor: 0n })]);
    expect(result.status).toBe("INCOMPLETE");
    expect(result.rows[0]).toMatchObject({ status: "MISSING_CANDIDATE", candidateMinor: null, differenceMinor: null });
    expect(compareLedgerToSubledger([entry()], context(), scope(), []).status).toBe("INCOMPLETE");
  });
  it("uses effective dates and the explicit movement window, not cash date or lifetime balance", () => {
    const old = original(), reverse = reversal(old);
    const result = compareLedgerToSubledger([old, reverse], context(), scope(), [observation({ netDebitMinor: -30n })]);
    expect(result.status).toBe("MATCH");
    expect(result.candidateSources).toHaveLength(1);
    expect(result.candidateSources[0].entryId).toBe(reverse.id);
    const outside = { ...scope(), from: "2027-01-01", through: "2027-01-31" };
    expect(compareLedgerToSubledger([entry()], context(), outside, [observation()]).rows[0].status).toBe("MISSING_CANDIDATE");
  });
  it.each([
    { storeId: "foreign" }, { mappingRef: "guessed" }, { approvalRef: "unapproved" },
    { netDebitMinor: 0.3 }, { currency: "EUR" }, { source: { ...source(), evidenceRef: "" } },
    { source: { ...source(), storeId: "foreign" } },
  ])("rejects unsafe subledger observation %j", patch => {
    expect(() => compareLedgerToSubledger([entry()], context(), scope(), [observation(patch as Partial<SubledgerObservation>)])).toThrow();
  });
  it("rejects duplicate observations, not silently summing snapshots", () => {
    expect(() => compareLedgerToSubledger([entry()], context(), scope(), [observation(), observation()])).toThrow("duplicate subledger observation");
  });
  it.each([
    { from: "2026-12-31", through: "2026-12-01" }, { from: "2026-02-30" },
    { snapshotRef: "" }, { basis: "lifetime_balance" }, { storeId: "foreign" },
  ])("rejects invalid comparison scope %j", patch => {
    expect(() => compareLedgerToSubledger([entry()], context(), { ...scope(), ...patch } as LedgerComparisonScope, [observation()])).toThrow();
  });
});
