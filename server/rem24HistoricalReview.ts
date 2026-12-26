import { cashMinor, type CashCurrency } from "../shared/cashMoney";

/** Offline verifier only. No loader, router, database, posting, approval or repair IO.
 * Adapters must preserve original currency, signed effects and historical bases.
 * Complete means the entire scoped slice, including reversals/releases, was supplied.
 * Opening evidence is at scope.from; recorded balances are at scope.through.
 */
export const HISTORICAL_CLASSES = [
  "potential_duplicate_postings", "missing_financial_links", "orphaned_references",
  "inventory_discrepancies", "incorrect_historical_cost_relationships",
  "unreconciled_customer_balances", "unreconciled_supplier_balances",
  "unreconciled_delivery_settlements", "incorrect_advance_recovery", "unresolved_payment_channels",
] as const;
export type HistoricalClass = typeof HISTORICAL_CLASSES[number];
export type HistoricalRef = Readonly<{ table: string; id: string }>;
export type HistoricalRecord = Readonly<{
  ref: HistoricalRef; storeId: string; businessDate: string;
  /** null means link evidence was not exported; [] means inspected, no links. */
  references: readonly Readonly<{ field: string; target: HistoricalRef | null; required: boolean; financial: boolean }>[] | null;
}>;
type Located = Readonly<{ record: HistoricalRef }>;
type Money = string | null; // canonical decimal text, NEVER a JS floating-point amount
export type HistoricalPosting = Located & Readonly<{
  source: HistoricalRef | null; ledger: "cash" | "journal";
  /** Explicit single-effect identity from the source operation. Includes role,
   * installment/line/allocation identity and reversal identity where applicable.
   * null means cardinality is unknown; never infer this key from amount/date. */
  singleEffectKey: string | null; currency: CashCurrency; amount: Money;
}>;
export type HistoricalInventory = Located & Readonly<{
  opening: Readonly<{ source: HistoricalRef; quantity: Money }> | null;
  recordedQuantity: Money; physicalQuantity: Money; reservedQuantity: Money;
  tracking: "serialized" | "quantity";
}>;
export type HistoricalMovement = Located & Readonly<{ inventory: HistoricalRef; quantityDelta: Money }>;
export type HistoricalCostBasis = Located & Readonly<{
  kind: "purchase_snapshot" | "posting_snapshot" | "current_inventory";
  currency: CashCurrency; unitCost: Money;
}>;
export type HistoricalCost = Located & Readonly<{
  basis: HistoricalRef | null; currency: CashCurrency; quantity: Money; recordedCost: Money;
}>;
export type HistoricalBalance = Located & Readonly<{
  kind: "customer" | "supplier" | "delivery"; currency: CashCurrency;
  opening: Readonly<{ source: HistoricalRef; amount: Money }> | null;
  recordedBalance: Money;
}>;
/** Signed original-currency balance effects. Payments/reversals and delivery
 * fees are separate source-backed events; no implied FX, gross/net or opening. */
export type HistoricalBalanceEvent = Located & Readonly<{
  account: HistoricalRef; currency: CashCurrency; signedAmount: Money;
}>;
export type HistoricalAdvance = Located & Readonly<{
  currency: CashCurrency; principal: Money; totalRecovered: Money; remaining: Money;
  openingRecovered: Readonly<{ source: HistoricalRef; amount: Money }> | null;
}>;
export type HistoricalRecovery = Located & Readonly<{
  advance: HistoricalRef; payroll: HistoricalRef | null; currency: CashCurrency;
  amount: Money; released: Money;
}>;
export type HistoricalPayroll = Located & Readonly<{
  currency: CashCurrency; recoveryCapacity: Money; recordedRecovered: Money;
}>;
export type HistoricalPayment = Located & Readonly<{
  source: HistoricalRef | null; currency: CashCurrency; amount: Money;
  /** Historical source channel, not a guess from journal/till appearance. */
  channel: "cash" | "bank_transfer" | "electronic" | "delivery_offset" | "payroll_setoff" | "opening" | "unknown" | null;
  channelEvidence: HistoricalRef | null;
}>;
type Collections = {
  records: HistoricalRecord; postings: HistoricalPosting; inventory: HistoricalInventory;
  movements: HistoricalMovement; costBases: HistoricalCostBasis; costs: HistoricalCost;
  balances: HistoricalBalance; balanceEvents: HistoricalBalanceEvent; advances: HistoricalAdvance;
  recoveries: HistoricalRecovery; payrolls: HistoricalPayroll; payments: HistoricalPayment;
};
export type HistoricalSnapshot = Readonly<{
  version: 1;
  scope: Readonly<{ snapshotId: string; storeId: string; from: string; through: string }>;
  coverage: Readonly<Partial<Record<keyof Collections, "complete" | "partial">>>;
}> & { readonly [K in keyof Collections]?: readonly Collections[K][] };
export type HistoricalExact = Readonly<{ value: string; unit: "IQD" | "USD-cent" | "item" }>;
export type HistoricalEvidence = Readonly<{ record: HistoricalRef; href: string; present: boolean }>;
export type HistoricalFinding = Readonly<{
  category: HistoricalClass; status: "review" | "incomplete"; code: string; message: string;
  sources: readonly HistoricalEvidence[];
  observed?: HistoricalExact; expected?: HistoricalExact; difference?: HistoricalExact;
}>;
export type HistoricalReport = Readonly<{
  mode: "offline-read-only"; scope: HistoricalSnapshot["scope"];
  classes: readonly Readonly<{ category: HistoricalClass; status: "matched" | "review" | "incomplete"; checked: number }>[];
  findings: readonly HistoricalFinding[];
}>;
const key = (ref: HistoricalRef) => JSON.stringify([ref.table, ref.id]);
const copyRef = (ref: HistoricalRef): HistoricalRef => ({ table: ref.table, id: ref.id });
const validRef = (ref: HistoricalRef) => ref && typeof ref.table === "string" && ref.table.trim() !== "" && typeof ref.id === "string" && ref.id.trim() !== "";
function validDate(value: string) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
const unitOf = (currency: CashCurrency): HistoricalExact["unit"] => currency === "USD" ? "USD-cent" : "IQD";

export function reviewHistoricalSnapshot(snapshot: HistoricalSnapshot): HistoricalReport {
  const { scope } = snapshot;
  if (snapshot.version !== 1 || !scope || !scope.snapshotId?.trim() || !scope.storeId?.trim() ||
      !validDate(scope.from) || !validDate(scope.through) || scope.from > scope.through) throw new Error("Invalid historical snapshot scope");
  const index = new Map<string, HistoricalRecord>();
  const findings: HistoricalFinding[] = [];
  const checked = new Map(HISTORICAL_CLASSES.map(category => [category, 0]));
  for (const record of snapshot.records ?? []) {
    if (!validRef(record.ref) || record.storeId !== scope.storeId || !validDate(record.businessDate)) throw new Error("Invalid or foreign historical record");
    if (index.has(key(record.ref))) throw new Error("Ambiguous repeated snapshot record identity");
    index.set(key(record.ref), record);
  }
  // Repeated export rows are malformed evidence, not proof of duplicate posting.
  for (const name of Object.keys(snapshot.coverage).concat(Object.keys(snapshot)) as (keyof Collections)[]) {
    if (!["postings", "inventory", "movements", "costBases", "costs", "balances", "balanceEvents", "advances", "recoveries", "payrolls", "payments"].includes(name)) continue;
    const seen = new Set<string>();
    for (const row of (snapshot[name] ?? []) as readonly Located[]) {
      const identity = name === "balances" ? JSON.stringify([key(row.record), (row as HistoricalBalance).currency]) : key(row.record);
      if (!validRef(row.record) || seen.has(identity)) throw new Error(`Invalid or repeated ${name} identity`);
      seen.add(identity);
    }
  }
  function link(ref: HistoricalRef): HistoricalEvidence {
    return { record: copyRef(ref), href: `snapshot://${encodeURIComponent(scope.snapshotId)}/${encodeURIComponent(scope.storeId)}/${encodeURIComponent(ref.table)}/${encodeURIComponent(ref.id)}`, present: index.has(key(ref)) };
  }
  function add(category: HistoricalClass, status: HistoricalFinding["status"], code: string, refs: readonly HistoricalRef[], message: string,
    values: Partial<Pick<HistoricalFinding, "observed" | "expected" | "difference">> = {}) {
    const unique = [...new Map(refs.map(ref => [key(ref), ref])).values()];
    findings.push({ category, status, code, message, sources: unique.map(link), ...values });
  }
  function incomplete(category: HistoricalClass, code: string, refs: readonly HistoricalRef[] = []) {
    add(category, "incomplete", code, refs, "Missing, invalid or incomplete snapshot evidence; no zero or correction inferred.");
  }
  function complete(category: HistoricalClass, names: readonly (keyof Collections)[]) {
    let result = true;
    for (const name of ["records", ...names] as (keyof Collections)[]) {
      if (snapshot.coverage[name] !== "complete" || snapshot[name] === undefined) {
        incomplete(category, `incomplete_collection:${name}`); result = false;
      }
    }
    return result;
  }
  function present(category: HistoricalClass, refs: readonly HistoricalRef[], event?: HistoricalRef): boolean {
    if (refs.some(ref => !validRef(ref) || !index.has(key(ref)))) {
      incomplete(category, "missing_source_record", refs.filter(validRef)); return false;
    }
    if (event) {
      const date = index.get(key(event))!.businessDate;
      if (date < scope.from || date > scope.through) {
        incomplete(category, "event_outside_scope", [event]); return false;
      }
    }
    return true;
  }
  function amount(category: HistoricalClass, raw: Money, currency: CashCurrency | "item", refs: readonly HistoricalRef[]): bigint | null {
    // cashMinor intentionally permits null as zero for live callers. Historical
    // evidence MUST guard null/undefined/empty and unknown currencies first.
    if (typeof raw !== "string" || raw === "" || !["IQD", "USD", "item"].includes(currency)) {
      incomplete(category, "missing_or_invalid_amount", refs); return null;
    }
    try { return cashMinor(raw, currency === "item" ? "IQD" : currency); }
    catch { incomplete(category, "missing_or_invalid_amount", refs); return null; }
  }
  function compare(category: HistoricalClass, code: string, observed: bigint, expected: bigint, unit: HistoricalExact["unit"], refs: readonly HistoricalRef[]) {
    if (observed !== expected) add(category, "review", code, refs, "Source-backed historical values do not reconcile.", {
      observed: { value: observed.toString(), unit }, expected: { value: expected.toString(), unit },
      difference: { value: (observed - expected).toString(), unit },
    });
  }
  function count(category: HistoricalClass) { checked.set(category, checked.get(category)! + 1); }

  const duplicate = "potential_duplicate_postings";
  complete(duplicate, ["postings"]);
  const postingGroups = new Map<string, HistoricalPosting[]>();
  for (const posting of snapshot.postings ?? []) {
    count(duplicate);
    if (!posting.source || !present(duplicate, [posting.record, posting.source], posting.record)) {
      if (!posting.source) incomplete(duplicate, "missing_posting_source", [posting.record]);
      continue;
    }
    if (!posting.singleEffectKey?.trim() || !["cash", "journal"].includes(posting.ledger) || !["IQD", "USD"].includes(posting.currency)) {
      incomplete(duplicate, "missing_single_effect_identity", [posting.record, posting.source]); continue;
    }
    const identity = JSON.stringify([key(posting.source), posting.ledger, posting.singleEffectKey, posting.currency]);
    const group = postingGroups.get(identity) ?? []; group.push(posting); postingGroups.set(identity, group);
  }
  for (const group of postingGroups.values()) if (group.length > 1) {
    add(duplicate, "review", "shared_exclusive_source_effect", [group[0].source!, ...group.map(row => row.record)],
      "Distinct postings claim the same explicit single source effect in the same ledger and currency; external review required.");
  }

  const missing = "missing_financial_links", orphan = "orphaned_references";
  complete(missing, []); const recordsComplete = complete(orphan, []);
  for (const record of snapshot.records ?? []) {
    count(missing); count(orphan);
    if (record.references === null || record.references === undefined) {
      incomplete(missing, "references_not_exported", [record.ref]); incomplete(orphan, "references_not_exported", [record.ref]); continue;
    }
    for (const reference of record.references) {
      if (reference.required && reference.financial && reference.target === null) {
        add(missing, "review", `missing_financial_link:${reference.field}`, [record.ref], "An explicitly required financial source link is absent.");
      }
      if (reference.target) {
        if (!validRef(reference.target)) { incomplete(orphan, "invalid_reference", [record.ref]); continue; }
        if (!index.has(key(reference.target))) add(orphan, recordsComplete ? "review" : "incomplete", `unresolved_reference:${reference.field}`, [record.ref, reference.target],
          recordsComplete ? "Reference target is absent from the complete scoped record registry." : "Partial registry cannot establish an orphan.");
      }
    }
  }

  const inventory = "inventory_discrepancies";
  const movementsComplete = complete(inventory, ["inventory", "movements"]);
  for (const item of snapshot.inventory ?? []) {
    count(inventory);
    if (!present(inventory, [item.record])) continue;
    const recorded = amount(inventory, item.recordedQuantity, "item", [item.record]);
    const physical = amount(inventory, item.physicalQuantity, "item", [item.record]);
    const reserved = amount(inventory, item.reservedQuantity, "item", [item.record]);
    if (recorded !== null && physical !== null) compare(inventory, "physical_count_mismatch", physical, recorded, "item", [item.record]);
    if ((recorded !== null && recorded < 0n) || (physical !== null && physical < 0n) ||
        (reserved !== null && (reserved < 0n || (recorded !== null && reserved > recorded))) ||
        (item.tracking === "serialized" && recorded !== null && recorded > 1n)) {
      add(inventory, "review", "invalid_stock_relationship", [item.record], "Negative, over-reserved or multi-unit serialized stock.");
    }
    if (!item.opening) { incomplete(inventory, "missing_inventory_opening", [item.record]); continue; }
    if (!present(inventory, [item.opening.source])) continue;
    if (index.get(key(item.opening.source))!.businessDate > scope.from) { incomplete(inventory, "opening_after_scope_start", [item.opening.source]); continue; }
    let total = amount(inventory, item.opening.quantity, "item", [item.opening.source]);
    const refs = [item.record, item.opening.source];
    let valid = total !== null && movementsComplete;
    for (const movement of snapshot.movements ?? []) if (key(movement.inventory) === key(item.record)) {
      refs.push(movement.record);
      if (!present(inventory, [movement.record], movement.record)) { valid = false; continue; }
      const delta = amount(inventory, movement.quantityDelta, "item", [movement.record]);
      if (delta === null) valid = false; else total = (total ?? 0n) + delta;
    }
    if (valid && recorded !== null) compare(inventory, "inventory_movement_mismatch", recorded, total!, "item", refs);
  }
  for (const movement of snapshot.movements ?? []) if (!(snapshot.inventory ?? []).some(item => key(item.record) === key(movement.inventory))) {
    incomplete(inventory, "movement_without_inventory", [movement.record, movement.inventory]);
  }

  const costs = "incorrect_historical_cost_relationships";
  complete(costs, ["costs", "costBases"]);
  const basisById = new Map((snapshot.costBases ?? []).map(row => [key(row.record), row]));
  for (const cost of snapshot.costs ?? []) {
    count(costs);
    const basis = cost.basis ? basisById.get(key(cost.basis)) : undefined;
    if (!basis || !["purchase_snapshot", "posting_snapshot"].includes(basis.kind)) {
      incomplete(costs, "missing_historical_cost_basis", [cost.record, ...(cost.basis ? [cost.basis] : [])]); continue;
    }
    if (!present(costs, [cost.record, basis.record], cost.record)) continue;
    if (index.get(key(basis.record))!.businessDate > index.get(key(cost.record))!.businessDate) { incomplete(costs, "cost_basis_after_event", [cost.record, basis.record]); continue; }
    if (cost.currency !== basis.currency) { add(costs, "review", "cost_basis_currency_mismatch", [cost.record, basis.record], "Historical cost basis uses a different currency; no FX guessed."); continue; }
    const quantity = amount(costs, cost.quantity, "item", [cost.record]);
    const unit = amount(costs, basis.unitCost, cost.currency, [basis.record]);
    const recorded = amount(costs, cost.recordedCost, cost.currency, [cost.record]);
    if (unit !== null && unit < 0n) add(costs, "review", "negative_historical_unit_cost", [basis.record], "Historical unit cost is negative.");
    if (quantity !== null && unit !== null && recorded !== null) compare(costs, "historical_extended_cost_mismatch", recorded, quantity * unit, unitOf(cost.currency), [cost.record, basis.record]);
  }

  const balanceClasses = {
    customer: "unreconciled_customer_balances", supplier: "unreconciled_supplier_balances", delivery: "unreconciled_delivery_settlements",
  } as const;
  for (const kind of ["customer", "supplier", "delivery"] as const) {
    const category = balanceClasses[kind];
    const eventsComplete = complete(category, ["balances", "balanceEvents"]);
    for (const account of snapshot.balances ?? []) if (account.kind === kind) {
      count(category);
      if (!present(category, [account.record]) || !account.opening) {
        if (!account.opening) incomplete(category, "missing_explicit_opening", [account.record]); continue;
      }
      if (!present(category, [account.opening.source])) continue;
      if (index.get(key(account.opening.source))!.businessDate > scope.from) { incomplete(category, "opening_after_scope_start", [account.opening.source]); continue; }
      const recorded = amount(category, account.recordedBalance, account.currency, [account.record]);
      let rebuilt = amount(category, account.opening.amount, account.currency, [account.opening.source]);
      let valid = rebuilt !== null && eventsComplete;
      const refs = [account.record, account.opening.source];
      for (const event of snapshot.balanceEvents ?? []) if (key(event.account) === key(account.record) && event.currency === account.currency) {
        refs.push(event.record);
        if (!present(category, [event.record], event.record)) { valid = false; continue; }
        const delta = amount(category, event.signedAmount, account.currency, [event.record]);
        if (delta === null) valid = false; else rebuilt = (rebuilt ?? 0n) + delta;
      }
      if (valid && recorded !== null) compare(category, "balance_evidence_mismatch", recorded, rebuilt!, unitOf(account.currency), refs);
    }
  }
  for (const event of snapshot.balanceEvents ?? []) if (!(snapshot.balances ?? []).some(account => key(account.record) === key(event.account) && account.currency === event.currency)) {
    for (const category of Object.values(balanceClasses)) incomplete(category, "balance_event_without_account", [event.record, event.account]);
  }

  const advances = "incorrect_advance_recovery";
  const recoveriesComplete = complete(advances, ["advances", "recoveries", "payrolls"]);
  const advanceById = new Map((snapshot.advances ?? []).map(row => [key(row.record), row]));
  const payrollById = new Map((snapshot.payrolls ?? []).map(row => [key(row.record), row]));
  const advanceTotals = new Map<string, bigint>(), payrollTotals = new Map<string, bigint>();
  const invalidAdvances = new Set<string>(), invalidPayrolls = new Set<string>();
  for (const recovery of snapshot.recoveries ?? []) {
    const advance = advanceById.get(key(recovery.advance));
    const payroll = recovery.payroll ? payrollById.get(key(recovery.payroll)) : undefined;
    const refs = [recovery.record, recovery.advance, ...(recovery.payroll ? [recovery.payroll] : [])];
    function invalidate() { invalidAdvances.add(key(recovery.advance)); if (recovery.payroll) invalidPayrolls.add(key(recovery.payroll)); }
    if (!advance || (recovery.payroll && !payroll) || !present(advances, refs, recovery.record)) {
      incomplete(advances, "missing_recovery_parent", refs); invalidate(); continue;
    }
    if (advance.currency !== recovery.currency || (payroll && payroll.currency !== recovery.currency)) {
      add(advances, "review", "recovery_currency_mismatch", refs, "Recovery currency differs from advance or payroll."); invalidate(); continue;
    }
    const taken = amount(advances, recovery.amount, recovery.currency, refs);
    const released = amount(advances, recovery.released, recovery.currency, refs);
    if (taken === null || released === null) { invalidate(); continue; }
    if (taken < 0n || released < 0n || released > taken) {
      add(advances, "review", "invalid_recovery_release", refs, "Released recovery is negative or exceeds the original allocation."); invalidate(); continue;
    }
    advanceTotals.set(key(recovery.advance), (advanceTotals.get(key(recovery.advance)) ?? 0n) + taken - released);
    if (recovery.payroll) payrollTotals.set(key(recovery.payroll), (payrollTotals.get(key(recovery.payroll)) ?? 0n) + taken - released);
  }
  for (const advance of snapshot.advances ?? []) {
    count(advances);
    if (!present(advances, [advance.record])) continue;
    const principal = amount(advances, advance.principal, advance.currency, [advance.record]);
    const paid = amount(advances, advance.totalRecovered, advance.currency, [advance.record]);
    const remaining = amount(advances, advance.remaining, advance.currency, [advance.record]);
    if (principal !== null && paid !== null && remaining !== null) {
      compare(advances, "advance_remaining_mismatch", remaining, principal - paid, unitOf(advance.currency), [advance.record]);
      if (principal < 0n || paid < 0n || paid > principal || remaining < 0n) add(advances, "review", "advance_over_recovery", [advance.record], "Recovery exceeds principal or an advance amount is negative.");
    }
    if (!advance.openingRecovered) { incomplete(advances, "missing_recovery_opening", [advance.record]); continue; }
    if (!present(advances, [advance.openingRecovered.source])) continue;
    if (index.get(key(advance.openingRecovered.source))!.businessDate > scope.from) { incomplete(advances, "opening_after_scope_start", [advance.openingRecovered.source]); continue; }
    const opening = amount(advances, advance.openingRecovered.amount, advance.currency, [advance.openingRecovered.source]);
    if (recoveriesComplete && !invalidAdvances.has(key(advance.record)) && paid !== null && opening !== null) {
      compare(advances, "advance_allocation_mismatch", paid, opening + (advanceTotals.get(key(advance.record)) ?? 0n), unitOf(advance.currency),
        [advance.record, advance.openingRecovered.source, ...(snapshot.recoveries ?? []).filter(row => key(row.advance) === key(advance.record)).map(row => row.record)]);
    }
  }
  for (const payroll of snapshot.payrolls ?? []) {
    count(advances);
    if (!present(advances, [payroll.record])) continue;
    const capacity = amount(advances, payroll.recoveryCapacity, payroll.currency, [payroll.record]);
    const recorded = amount(advances, payroll.recordedRecovered, payroll.currency, [payroll.record]);
    const total = payrollTotals.get(key(payroll.record)) ?? 0n;
    const refs = [payroll.record, ...(snapshot.recoveries ?? []).filter(row => row.payroll && key(row.payroll) === key(payroll.record)).map(row => row.record)];
    if (recoveriesComplete && !invalidPayrolls.has(key(payroll.record))) {
      if (recorded !== null) compare(advances, "payroll_recovery_mismatch", recorded, total, unitOf(payroll.currency), refs);
      if (capacity !== null && total > capacity) add(advances, "review", "payroll_recovery_exceeds_capacity", refs, "Recovery exceeds evidenced payroll earnings capacity.",
        { observed: { value: total.toString(), unit: unitOf(payroll.currency) }, expected: { value: capacity.toString(), unit: unitOf(payroll.currency) }, difference: { value: (total - capacity).toString(), unit: unitOf(payroll.currency) } });
    }
  }

  const channels = "unresolved_payment_channels";
  complete(channels, ["payments"]);
  for (const payment of snapshot.payments ?? []) {
    count(channels);
    if (!present(channels, [payment.record], payment.record)) continue;
    amount(channels, payment.amount, payment.currency, [payment.record]);
    if (!payment.source || !payment.channelEvidence) {
      incomplete(channels, "missing_channel_source", [payment.record, ...(payment.source ? [payment.source] : [])]); continue;
    }
    if (!present(channels, [payment.source, payment.channelEvidence])) continue;
    if (!payment.channel || !["cash", "bank_transfer", "electronic", "delivery_offset", "payroll_setoff", "opening"].includes(payment.channel)) {
      add(channels, "review", "unresolved_historical_channel", [payment.record, payment.source, payment.channelEvidence], "Historical source does not resolve the payment channel; no cash/bank default applied.");
    }
  }
  return {
    mode: "offline-read-only", scope: { ...scope }, findings,
    classes: HISTORICAL_CLASSES.map(category => ({ category, checked: checked.get(category)!,
      status: findings.some(row => row.category === category && row.status === "incomplete") ? "incomplete" :
        findings.some(row => row.category === category) ? "review" : "matched" })),
  };
}

/** A draft contract for a SEPARATE reviewed correction process. It cannot approve,
 * execute, persist or authorize anything. Permanent history and compensation are
 * requirements for that external process, not promises that this verifier wrote them.
 */
export type HistoricalCorrectionProposal = Readonly<{
  id: string; snapshotId: string; storeId: string; findingCode: string;
  status: "requires_external_review"; originalRecords: readonly HistoricalEvidence[];
  proposedCorrection: string; reason: string;
  expectedFinancialEffect: readonly HistoricalExact[];
  expectedInventoryEffect: readonly (HistoricalExact & { inventory: HistoricalRef })[];
  approval: Readonly<{ required: true; evidence: null }>;
  compensatingTransaction: Readonly<{ description: string; status: "proposed_only" }>;
  permanentAuditHistory: Readonly<{ required: true; appendOnly: true; preserveOriginals: true }>;
}>;
export function draftHistoricalCorrectionProposal(report: HistoricalReport, findingIndex: number, input: Readonly<{
  id: string; proposedCorrection: string; reason: string; compensatingTransaction: string;
  expectedFinancialEffect: readonly HistoricalExact[];
  expectedInventoryEffect: readonly (HistoricalExact & { inventory: HistoricalRef })[];
}>): HistoricalCorrectionProposal {
  const finding = report.findings[findingIndex];
  if (!Number.isInteger(findingIndex) || !finding || !finding.sources.some(source => source.present) ||
      [input.id, input.proposedCorrection, input.reason, input.compensatingTransaction].some(value => typeof value !== "string" || !value.trim())) throw new Error("A source-backed finding and complete draft explanation are required");
  for (const effect of input.expectedFinancialEffect) if (!["IQD", "USD-cent"].includes(effect.unit) || !/^-?\d+$/.test(effect.value)) throw new Error("Exact financial effects required");
  for (const effect of input.expectedInventoryEffect) if (effect.unit !== "item" || !/^-?\d+$/.test(effect.value) || !validRef(effect.inventory)) throw new Error("Exact identified inventory effects required");
  return {
    id: input.id, snapshotId: report.scope.snapshotId, storeId: report.scope.storeId, findingCode: finding.code,
    status: "requires_external_review", originalRecords: finding.sources.map(source => ({ ...source, record: copyRef(source.record) })),
    proposedCorrection: input.proposedCorrection, reason: input.reason,
    expectedFinancialEffect: input.expectedFinancialEffect.map(effect => ({ ...effect })),
    expectedInventoryEffect: input.expectedInventoryEffect.map(effect => ({ ...effect, inventory: copyRef(effect.inventory) })),
    approval: { required: true, evidence: null }, compensatingTransaction: { description: input.compensatingTransaction, status: "proposed_only" },
    permanentAuditHistory: { required: true, appendOnly: true, preserveOriginals: true },
  };
}
