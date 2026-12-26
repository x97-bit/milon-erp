import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  HISTORICAL_CLASSES, draftHistoricalCorrectionProposal, reviewHistoricalSnapshot,
  type HistoricalSnapshot, type HistoricalRef, type HistoricalRecord, type HistoricalClass,
} from "./rem24HistoricalReview";

type Data = Required<Omit<HistoricalSnapshot, "scope" | "coverage">>;
type Fixture = { -readonly [K in keyof Data]: Data[K] extends readonly (infer Row)[] ? Row[] : Data[K] } & {
  scope: { snapshotId: string; storeId: string; from: string; through: string };
  coverage: Record<keyof Omit<Data, "version">, "complete" | "partial">;
};
const ref = (table: string, id = "synthetic-1"): HistoricalRef => ({ table, id });
function fixture(): Fixture {
  return {
    version: 1, scope: { snapshotId: "synthetic/offline", storeId: "synthetic-store", from: "2026-12-01", through: "2026-12-24" },
    coverage: { records: "complete", postings: "complete", inventory: "complete", movements: "complete", costBases: "complete", costs: "complete", balances: "complete", balanceEvents: "complete", advances: "complete", recoveries: "complete", payrolls: "complete", payments: "complete" },
    records: [], postings: [], inventory: [], movements: [], costBases: [], costs: [], balances: [], balanceEvents: [], advances: [], recoveries: [], payrolls: [], payments: [],
  };
}
function record(s: Fixture, target: HistoricalRef, businessDate = "2026-12-05", references: HistoricalRecord["references"] = []): HistoricalRef {
  s.records.push({ ref: target, storeId: s.scope.storeId, businessDate, references }); return target;
}
function codes(s: Fixture, category?: HistoricalClass) {
  return reviewHistoricalSnapshot(s).findings.filter(row => !category || row.category === category).map(row => row.code);
}
function balance(s: Fixture, kind: "customer" | "supplier" | "delivery", currency: "IQD" | "USD" = "IQD") {
  const account = record(s, ref(`${kind}-accounts`));
  const opening = record(s, ref(`${kind}-openings`), s.scope.from);
  s.balances.push({ record: account, kind, currency, opening: { source: opening, amount: "0" }, recordedBalance: "0" });
  return account;
}
function stock(s: Fixture) {
  const item = record(s, ref("inventory")); const opening = record(s, ref("inventory-opening"), s.scope.from);
  s.inventory.push({ record: item, opening: { source: opening, quantity: "4" }, recordedQuantity: "4", physicalQuantity: "4", reservedQuantity: "1", tracking: "quantity" });
  return item;
}
function advance(s: Fixture) {
  const target = record(s, ref("advances")); const opening = record(s, ref("advance-opening"), s.scope.from);
  const payroll = record(s, ref("payrolls"));
  s.advances.push({ record: target, currency: "IQD", principal: "100", totalRecovered: "40", remaining: "60", openingRecovered: { source: opening, amount: "0" } });
  s.payrolls.push({ record: payroll, currency: "IQD", recoveryCapacity: "50", recordedRecovered: "40" });
  s.recoveries.push({ record: record(s, ref("recoveries")), advance: target, payroll, currency: "IQD", amount: "50", released: "10" });
  return { target, payroll };
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { Object.freeze(value); for (const child of Object.values(value)) freeze(child); }
  return value;
}

describe("rem24 standalone historical snapshot review — no posting or repair", () => {
  it("reports all ten explicitly complete empty collections as scoped zero checks, not global certification", () => {
    const report = reviewHistoricalSnapshot(fixture());
    expect(report.mode).toBe("offline-read-only");
    expect(report.classes.map(row => row.category)).toEqual([...HISTORICAL_CLASSES]);
    expect(report.classes).toHaveLength(10);
    expect(report.classes.every(row => row.status === "matched" && row.checked === 0)).toBe(true);
    expect(report.findings).toEqual([]);
  });
  it("omitted collections are incomplete rather than empty or matched", () => {
    const report = reviewHistoricalSnapshot({ version: 1, scope: fixture().scope, coverage: {} });
    expect(report.classes.every(row => row.status === "incomplete")).toBe(true);
    expect(report.findings.every(row => row.status === "incomplete")).toBe(true);
    expect(report.findings.some(row => row.difference)).toBe(false);
  });
  it.each([
    { from: "2026-02-30" }, { through: "2026-11-30" }, { storeId: "" }, { snapshotId: "" },
  ])("rejects malformed or reversed snapshot scope %j", change => {
    const s = fixture(); Object.assign(s.scope, change); expect(() => reviewHistoricalSnapshot(s)).toThrow();
  });
  it("rejects foreign-store records, rather than silently mixing or leaking them", () => {
    const s = fixture(); record(s, ref("sales")); s.records[0] = { ...s.records[0], storeId: "other-store" };
    expect(() => reviewHistoricalSnapshot(s)).toThrow(/foreign/);
  });
  it("rejects repeated export record IDs instead of calling them duplicate postings", () => {
    const s = fixture(); record(s, ref("sales")); s.records.push(s.records[0]);
    expect(() => reviewHistoricalSnapshot(s)).toThrow(/repeated/);
  });
  it("potential duplicates require distinct IDs and exact source, ledger, role, currency identity", () => {
    const s = fixture(); const source = record(s, ref("sales"));
    s.postings.push(
      { record: record(s, ref("journal", "j1")), source, ledger: "journal", singleEffectKey: "down-payment:original", currency: "IQD", amount: "10" },
      { record: record(s, ref("journal", "j2")), source, ledger: "journal", singleEffectKey: "down-payment:original", currency: "IQD", amount: "99" },
      { record: record(s, ref("cash", "c1")), source, ledger: "cash", singleEffectKey: "down-payment:original", currency: "IQD", amount: "10" },
      { record: record(s, ref("journal", "j3")), source, ledger: "journal", singleEffectKey: "down-payment:reversal-1", currency: "IQD", amount: "-10" },
      { record: record(s, ref("journal", "j4")), source, ledger: "journal", singleEffectKey: "down-payment:original", currency: "USD", amount: "10" },
    );
    const findings = reviewHistoricalSnapshot(s).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ category: "potential_duplicate_postings", status: "review", code: "shared_exclusive_source_effect" });
    expect(findings[0].sources.map(row => row.record.id)).toEqual(["synthetic-1", "j1", "j2"]);
    expect(findings[0].sources.every(row => row.present && row.href.startsWith("snapshot://synthetic%2Foffline/synthetic-store/"))).toBe(true);
  });
  it("same amount/date/name does not infer duplicates, including different sources and split roles", () => {
    const s = fixture(); const source = record(s, ref("sales", "s1")); const other = record(s, ref("sales", "s2"));
    for (const [id, target, role] of [["j1", source, "line:1"], ["j2", source, "line:2"], ["j3", other, "line:1"]] as const) {
      s.postings.push({ record: record(s, ref("journal", id)), source: target, ledger: "journal", singleEffectKey: role, currency: "IQD", amount: "10" });
    }
    expect(codes(s, "potential_duplicate_postings")).toEqual([]);
    s.postings[1] = { ...s.postings[1], singleEffectKey: null };
    expect(codes(s, "potential_duplicate_postings")).toEqual(["missing_single_effect_identity"]);
  });
  it("repeated posting export rows are invalid input, not new financial postings", () => {
    const s = fixture(); const source = record(s, ref("sales"));
    const posting = { record: record(s, ref("journal")), source, ledger: "journal" as const, singleEffectKey: "one", currency: "IQD" as const, amount: "1" };
    s.postings.push(posting, posting); expect(() => reviewHistoricalSnapshot(s)).toThrow(/repeated postings/);
  });
  it("distinguishes required absent finance links, orphan targets, optional links and unexported links", () => {
    const s = fixture(); const missing = ref("journal", "absent");
    record(s, ref("sales", "sale"), "2026-12-05", [
      { field: "journalEntryId", target: null, required: true, financial: true },
      { field: "optionalCash", target: null, required: false, financial: true },
      { field: "purchaseId", target: missing, required: true, financial: false },
    ]);
    const result = reviewHistoricalSnapshot(s);
    expect(result.findings.map(row => row.code)).toEqual(["missing_financial_link:journalEntryId", "unresolved_reference:purchaseId"]);
    expect(result.findings[1].sources[1]).toMatchObject({ record: missing, present: false });
    s.coverage.records = "partial";
    expect(reviewHistoricalSnapshot(s).findings.find(row => row.code === "unresolved_reference:purchaseId")?.status).toBe("incomplete");
    s.records[0] = { ...s.records[0], references: null };
    expect(codes(s)).toContain("references_not_exported");
  });
  it("uses table and ID together for references and URL-escapes source links", () => {
    const s = fixture(); record(s, ref("sales", "id /?#"), "2026-12-05", [{ field: "journal", target: ref("journal", "id /?#"), required: true, financial: true }]);
    const finding = reviewHistoricalSnapshot(s).findings[0];
    expect(finding.code).toBe("unresolved_reference:journal");
    expect(finding.sources[0].href).toContain("id%20%2F%3F%23");
  });
  it("reconciles inventory opening plus signed movements, physical count and reservations", () => {
    const s = fixture(); const item = stock(s);
    s.movements.push({ record: record(s, ref("movements")), inventory: item, quantityDelta: "-1" });
    s.inventory[0] = { ...s.inventory[0], physicalQuantity: "2", reservedQuantity: "5" };
    const result = reviewHistoricalSnapshot(s).findings.filter(row => row.category === "inventory_discrepancies");
    expect(result.map(row => row.code)).toEqual(["physical_count_mismatch", "invalid_stock_relationship", "inventory_movement_mismatch"]);
    expect(result.at(-1)).toMatchObject({ observed: { value: "4", unit: "item" }, expected: { value: "3", unit: "item" }, difference: { value: "1", unit: "item" } });
  });
  it("does not infer zero movement, opening, physical count or fractional item counts from missing evidence", () => {
    const s = fixture(); stock(s); s.coverage.movements = "partial";
    s.inventory[0] = { ...s.inventory[0], opening: null, physicalQuantity: null, recordedQuantity: "1.5" };
    expect(codes(s)).toContain("missing_inventory_opening");
    expect(codes(s)).toContain("missing_or_invalid_amount");
    expect(codes(s)).not.toContain("inventory_movement_mismatch");
    expect(reviewHistoricalSnapshot(s).classes.find(row => row.category === "inventory_discrepancies")?.status).toBe("incomplete");
  });
  it("flags serialized quantity over one and preserves explicitly documented zero quantities", () => {
    const s = fixture(); stock(s); s.inventory[0] = { ...s.inventory[0], tracking: "serialized" };
    expect(codes(s)).toContain("invalid_stock_relationship");
    s.inventory[0] = { ...s.inventory[0], recordedQuantity: "0", physicalQuantity: "0", reservedQuantity: "0", opening: { source: s.inventory[0].opening!.source, quantity: "0" } };
    expect(codes(s)).toEqual([]);
  });
  it("cost relationships use dated purchase/posting snapshots in exact cents, not today's inventory cost", () => {
    const s = fixture(); const basis = record(s, ref("cost-snapshots"), "2026-12-02"); const sale = record(s, ref("sale-items"));
    s.costBases.push({ record: basis, kind: "purchase_snapshot", currency: "USD", unitCost: "0.10" });
    s.costs.push({ record: sale, basis, currency: "USD", quantity: "3", recordedCost: "0.31" });
    expect(reviewHistoricalSnapshot(s).findings[0]).toMatchObject({ category: "incorrect_historical_cost_relationships", expected: { value: "30", unit: "USD-cent" }, difference: { value: "1", unit: "USD-cent" } });
    s.costBases[0] = { ...s.costBases[0], kind: "current_inventory" };
    expect(codes(s)).toEqual(["missing_historical_cost_basis"]);
  });
  it("rejects future historical cost basis and mismatched cost currency without conversion", () => {
    const s = fixture(); const basis = record(s, ref("basis"), "2026-12-10"); const sale = record(s, ref("sale"));
    s.costBases.push({ record: basis, kind: "posting_snapshot", currency: "USD", unitCost: "1" });
    s.costs.push({ record: sale, basis, currency: "IQD", quantity: "1", recordedCost: "1" });
    expect(codes(s)).toEqual(["cost_basis_after_event"]);
    s.records[0] = { ...s.records[0], businessDate: "2026-12-01" };
    expect(codes(s)).toEqual(["cost_basis_currency_mismatch"]);
  });
  it.each(["customer", "supplier", "delivery"] as const)("reconciles %s only from explicit opening and source-backed signed effects including reversal", kind => {
    const s = fixture(); const account = balance(s, kind, "USD");
    s.balanceEvents.push(
      { record: record(s, ref("charges")), account, currency: "USD", signedAmount: "0.30" },
      { record: record(s, ref("receipts")), account, currency: "USD", signedAmount: "-0.10" },
      { record: record(s, ref("reversals")), account, currency: "USD", signedAmount: "0.10" },
    );
    const finding = reviewHistoricalSnapshot(s).findings[0];
    expect(finding.category).toBe(`unreconciled_${kind === "delivery" ? "delivery_settlements" : `${kind}_balances`}`);
    expect(finding).toMatchObject({ expected: { value: "30", unit: "USD-cent" }, difference: { value: "-30", unit: "USD-cent" } });
    expect(finding.sources).toHaveLength(5);
    s.coverage.balanceEvents = "partial";
    expect(codes(s)).not.toContain("balance_evidence_mismatch");
  });
  it("keeps dual-currency accounts separate even with a shared account record ID", () => {
    const s = fixture(); const account = balance(s, "supplier", "IQD");
    s.balances.push({ ...s.balances[0], currency: "USD", recordedBalance: "0.30" });
    s.balanceEvents.push({ record: record(s, ref("purchase")), account, currency: "USD", signedAmount: "0.30" });
    expect(codes(s)).toEqual([]);
    s.balances.pop();
    expect(codes(s)).toContain("balance_event_without_account");
    expect(codes(s)).not.toContain("balance_evidence_mismatch");
  });
  it("delivery signed fees, settlements and compensating reversals reconcile without counting gross twice", () => {
    const s = fixture(); const account = balance(s, "delivery");
    for (const [id, value] of [["collected", "100"], ["settlement", "-90"], ["fee", "-10"], ["settlement-reversal", "90"], ["fee-reversal", "10"]]) {
      s.balanceEvents.push({ record: record(s, ref("delivery-events", id)), account, currency: "IQD", signedAmount: value });
    }
    s.balances[0] = { ...s.balances[0], recordedBalance: "100" };
    expect(codes(s)).toEqual([]);
  });
  it.each([null, "", "1.001", "NaN", "1e3", "1,000"])("missing/invalid USD evidence %j is not zero or rounded", value => {
    const s = fixture(); const account = balance(s, "customer", "USD");
    s.balanceEvents.push({ record: record(s, ref("charge")), account, currency: "USD", signedAmount: value });
    expect(codes(s)).toContain("missing_or_invalid_amount"); expect(codes(s)).not.toContain("balance_evidence_mismatch");
  });
  it("whole IQD and large historical totals remain exact beyond safe JS integers", () => {
    const s = fixture(); const account = balance(s, "supplier");
    s.balances[0] = { ...s.balances[0], recordedBalance: "90071992547409930001" };
    s.balanceEvents.push({ record: record(s, ref("purchase")), account, currency: "IQD", signedAmount: "90071992547409930000" });
    expect(reviewHistoricalSnapshot(s).findings[0]).toMatchObject({ difference: { value: "1", unit: "IQD" } });
    s.balanceEvents[0] = { ...s.balanceEvents[0], signedAmount: "0.5" };
    expect(codes(s)).toContain("missing_or_invalid_amount");
  });
  it("no opening is inferred from recorded balance or unexplained difference", () => {
    const s = fixture(); balance(s, "customer"); s.balances[0] = { ...s.balances[0], opening: null };
    expect(codes(s)).toEqual(["missing_explicit_opening"]);
    s.balances[0] = { ...s.balances[0], opening: { source: s.records[1].ref, amount: "0" } };
    s.records[1] = { ...s.records[1], businessDate: "2026-12-02" };
    expect(codes(s)).toEqual(["opening_after_scope_start"]);
  });
  it("out-of-window events do not participate in reconciliation", () => {
    const s = fixture(); const account = balance(s, "customer");
    s.balanceEvents.push({ record: record(s, ref("receipt"), "2026-12-25"), account, currency: "IQD", signedAmount: "10" });
    expect(codes(s)).toContain("event_outside_scope"); expect(codes(s)).not.toContain("balance_evidence_mismatch");
  });
  it("unknown currency is incomplete, never a fallback IQD zero", () => {
    const s = fixture(); balance(s, "customer");
    s.balances[0] = { ...s.balances[0], currency: "EUR" as "IQD" };
    expect(codes(s)).toContain("missing_or_invalid_amount");
    expect(codes(s)).not.toContain("balance_evidence_mismatch");
  });
  it("net recovery includes releases, preserves remaining debt and respects payroll capacity", () => {
    const s = fixture(); advance(s); expect(codes(s)).toEqual([]);
    s.payrolls[0] = { ...s.payrolls[0], recoveryCapacity: "39" };
    expect(reviewHistoricalSnapshot(s).findings[0]).toMatchObject({ code: "payroll_recovery_exceeds_capacity", difference: { value: "1", unit: "IQD" } });
    s.advances[0] = { ...s.advances[0], principal: "30", remaining: "0" };
    expect(codes(s)).toContain("advance_remaining_mismatch"); expect(codes(s)).toContain("advance_over_recovery");
  });
  it.each(["bad-release", "currency", "missing-payroll", "missing-amount"])("invalid recovery %s cannot be reinterpreted as zero", variant => {
    const s = fixture(); advance(s);
    if (variant === "bad-release") s.recoveries[0] = { ...s.recoveries[0], released: "51" };
    if (variant === "currency") s.recoveries[0] = { ...s.recoveries[0], currency: "USD" };
    if (variant === "missing-payroll") s.payrolls = [];
    if (variant === "missing-amount") s.recoveries[0] = { ...s.recoveries[0], amount: null };
    const result = codes(s);
    expect(result.length).toBeGreaterThan(0);
    expect(result).not.toContain("advance_allocation_mismatch"); expect(result).not.toContain("payroll_recovery_mismatch");
  });
  it("missing recovery opening and partial allocations are incomplete, not forgiven", () => {
    const s = fixture(); advance(s); s.coverage.recoveries = "partial";
    s.advances[0] = { ...s.advances[0], openingRecovered: null };
    expect(codes(s)).toContain("missing_recovery_opening"); expect(codes(s)).not.toContain("advance_allocation_mismatch");
  });
  it("unknown and missing historical payment channels do not default to cash or bank", () => {
    const s = fixture(); const source = record(s, ref("expenses"));
    s.payments.push({ record: record(s, ref("payment")), source, currency: "IQD", amount: "0", channel: "unknown", channelEvidence: source });
    expect(codes(s)).toEqual(["unresolved_historical_channel"]);
    s.payments[0] = { ...s.payments[0], channel: "cash", channelEvidence: null };
    expect(codes(s)).toEqual(["missing_channel_source"]);
  });
  it.each(["cash", "bank_transfer", "electronic", "delivery_offset", "payroll_setoff", "opening"] as const)("accepts explicitly source-evidenced %s channel without posting", channel => {
    const s = fixture(); const source = record(s, ref("historical-method"));
    s.payments.push({ record: record(s, ref("payment")), source, currency: "IQD", amount: "0", channel, channelEvidence: source });
    expect(codes(s)).toEqual([]);
  });
  it("a missing source is incomplete and source-linked, not an invented monetary zero", () => {
    const s = fixture(); balance(s, "supplier"); const absent = ref("opening", "missing");
    s.balances[0] = { ...s.balances[0], opening: { source: absent, amount: "0" } };
    const finding = reviewHistoricalSnapshot(s).findings[0];
    expect(finding).toMatchObject({ status: "incomplete", code: "missing_source_record" });
    expect(finding.sources[0]).toMatchObject({ present: false, record: absent }); expect(finding.difference).toBeUndefined();
  });
  it("is deterministic, accepts deep-frozen snapshots and does not mutate or alias original evidence", () => {
    const s = fixture(); const account = balance(s, "customer");
    s.balanceEvents.push({ record: record(s, ref("charge")), account, currency: "IQD", signedAmount: "1" });
    const before = JSON.stringify(s); freeze(s);
    const report = reviewHistoricalSnapshot(s);
    expect(JSON.stringify(s)).toBe(before); expect(reviewHistoricalSnapshot(s)).toEqual(report);
    expect(() => JSON.stringify(report)).not.toThrow();
    (report.scope as { storeId: string }).storeId = "changed-copy";
    (report.findings[0].sources[0].record as { id: string }).id = "changed-copy";
    expect(JSON.stringify(s)).toBe(before);
  });
  it("draft correction contract preserves source links, exact effects, external approval, compensation and audit requirements only", () => {
    const s = fixture(); balance(s, "customer"); s.balances[0] = { ...s.balances[0], recordedBalance: "1" };
    const report = freeze(reviewHistoricalSnapshot(s));
    const input = freeze({ id: "proposal-1", proposedCorrection: "External compensating adjustment after review", reason: "Source-backed mismatch", compensatingTransaction: "Separate transaction referencing original charge", expectedFinancialEffect: [{ value: "-1", unit: "IQD" as const }], expectedInventoryEffect: [{ value: "0", unit: "item" as const, inventory: ref("inventory", "reviewed-item") }] });
    const proposal = draftHistoricalCorrectionProposal(report, 0, input);
    expect(proposal).toMatchObject({ status: "requires_external_review", snapshotId: s.scope.snapshotId, storeId: s.scope.storeId,
      approval: { required: true, evidence: null }, compensatingTransaction: { status: "proposed_only" },
      permanentAuditHistory: { required: true, appendOnly: true, preserveOriginals: true } });
    expect(proposal.originalRecords).toEqual(report.findings[0].sources);
    expect(proposal.originalRecords[0]).not.toBe(report.findings[0].sources[0]);
    expect(proposal.expectedFinancialEffect).toEqual([{ value: "-1", unit: "IQD" }]);
    expect(() => draftHistoricalCorrectionProposal(report, 999, input)).toThrow();
    expect(() => draftHistoricalCorrectionProposal(report, 0, { ...input, reason: " " })).toThrow();
    expect(() => draftHistoricalCorrectionProposal(report, 0, { ...input, expectedFinancialEffect: [{ value: "0.01", unit: "USD-cent" }] })).toThrow();
    expect(() => draftHistoricalCorrectionProposal(report, 0, { ...input, expectedInventoryEffect: [{ value: "1", unit: "item", inventory: ref("", "") }] })).toThrow();
    expect(Object.keys(proposal)).not.toContain("approvedBy");
  });
  it("cannot draft correction from missing collection evidence without an original record", () => {
    const report = reviewHistoricalSnapshot({ version: 1, scope: fixture().scope, coverage: {} });
    expect(() => draftHistoricalCorrectionProposal(report, 0, { id: "draft", proposedCorrection: "review", reason: "review", compensatingTransaction: "review", expectedFinancialEffect: [], expectedInventoryEffect: [] })).toThrow(/source-backed/);
  });
  it("production module has only the established pure cash helper import and no service/IO/approval dependencies", () => {
    const source = readFileSync(new URL("./rem24HistoricalReview.ts", import.meta.url), "utf8");
    expect(source.match(/^import .*$/gm)).toEqual(['import { cashMinor, type CashCurrency } from "../shared/cashMoney";']);
    expect(source).not.toMatch(/\b(?:fetch|require|setInterval|setTimeout)\s*\(|\bimport\s*\(|process\.(?:env|exit|cwd)|node:|from\s+["'].*(?:db|router|Posting|fs|http)/);
    expect(source).not.toMatch(/\.(?:insert|update|delete|execute|transaction|writeFile|appendFile)\s*\(/);
  });
});
