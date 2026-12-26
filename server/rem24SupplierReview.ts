import { allocateUnits, type Currency } from "../shared/operationMoney";

/** Offline calculations only. These evidence references are supplied, not verified externally. */
export type SupplierReviewContext = Readonly<{
  storeId: string;
  supplierId: string;
  expectedSnapshotVersion: string;
}>;
export type SupplierReviewEvidence = Readonly<{
  storeId: string;
  supplierId: string;
  snapshotVersion: string;
  evidenceRef: string;
}>;
export const SUPPLIER_REVIEW_GATES = Object.freeze({
  returnPolicy: "closed",
  landedCostPolicy: "closed",
  advancePolicy: "closed",
  approval: "closed",
  posting: "closed",
  reversal: "closed",
  idempotentExecution: "closed",
} as const);

function requireFact(value: unknown, code: string): asserts value {
  if (!value) throw new RangeError(code);
}
function identifier(value: string): void {
  requireFact(typeof value === "string" && value.length > 0 && value.trim() === value, "invalid_reference");
}
function units(value: bigint, positive = false): void {
  requireFact(typeof value === "bigint" && (positive ? value > 0n : value >= 0n), "invalid_units");
}
function quantity(value: number, positive = false): void {
  requireFact(Number.isSafeInteger(value) && value >= (positive ? 1 : 0) && value <= 100_000, "invalid_quantity");
}
function currency(value: Currency): void {
  requireFact(value === "IQD" || value === "USD", "invalid_currency");
}
function sameCurrency(actual: Currency, expected: Currency): void {
  currency(actual);
  requireFact(actual === expected, "currency_mismatch_no_fx");
}
function unique(values: readonly string[]): void {
  values.forEach(identifier);
  requireFact(new Set(values).size === values.length, "duplicate_reference");
}
const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n);

function review(context: SupplierReviewContext) {
  identifier(context.storeId);
  identifier(context.supplierId);
  identifier(context.expectedSnapshotVersion);
  const references = new Set<string>();
  const evidence = (fact: SupplierReviewEvidence): void => {
    requireFact(fact && typeof fact === "object", "missing_evidence");
    identifier(fact.evidenceRef);
    identifier(fact.snapshotVersion);
    requireFact(fact.storeId === context.storeId && fact.supplierId === context.supplierId, "tenant_or_supplier_mismatch");
    requireFact(fact.snapshotVersion === context.expectedSnapshotVersion, "stale_snapshot");
    references.add(fact.evidenceRef);
  };
  return {
    evidence,
    result: () => ({
      kind: "reviewed-proposal" as const,
      storeId: context.storeId,
      supplierId: context.supplierId,
      snapshotVersion: context.expectedSnapshotVersion,
      postingAllowed: false as const,
      approved: false as const,
      capabilityComplete: false as const,
      gates: SUPPLIER_REVIEW_GATES,
      evidenceRefs: [...references],
    }),
  };
}

export type SupplierReturnSerial = Readonly<{
  serialRef: string;
  inventoryRef: string;
  state: "eligible" | "sold" | "reserved" | "maintenance" | "returned";
  evidence: SupplierReviewEvidence;
}>;
export type SupplierReturnLine = Readonly<{
  purchaseId: string;
  purchaseItemId: string;
  currency: Currency;
  originalQuantity: number;
  priorReturnedQuantity: number;
  /** Current, evidenced, unreserved and physically returnable stock, not historical receipt quantity. */
  availableQuantity: number;
  originalSupplierUnits: bigint;
  priorReturnedSupplierUnits: bigint;
  originalInventoryCostUnits: bigint;
  priorReturnedInventoryCostUnits: bigint;
  stock: Readonly<{ kind: "bulk" }> | Readonly<{ kind: "serialized"; serials: readonly SupplierReturnSerial[] }>;
  evidence: SupplierReviewEvidence;
  inventoryEvidence: SupplierReviewEvidence;
  priorReturnsEvidence: SupplierReviewEvidence;
}>;
export type SupplierReturnReviewInput = Readonly<{
  currency: Currency;
  mode: "full" | "partial";
  lines: readonly SupplierReturnLine[];
  requests: readonly Readonly<{ purchaseItemId: string; quantity: number; serialRefs: readonly string[] }>[];
  selectedPolicy: Readonly<{
    rounding: "cumulative-quantity-largest-remainder";
    evidence: SupplierReviewEvidence;
  }>;
  settlement: Readonly<{
    supplierCreditUnits: bigint;
    supplierRefundUnits: bigint;
    outstandingSupplierUnits: bigint;
    /** Net evidenced refundable amount after previous refunds, not original paid-now. */
    refundAvailableUnits: bigint;
    currency: Currency;
    evidence: SupplierReviewEvidence;
  }>;
}>;

/** Exact cumulative allocation avoids gaining/losing minor units across partial returns. */
function cumulative(total: bigint, returned: number, original: number): bigint {
  return allocateUnits(total, [BigInt(returned), BigInt(original - returned)])[0];
}
export function reviewSupplierReturn(context: SupplierReviewContext, input: SupplierReturnReviewInput) {
  const audit = review(context);
  currency(input.currency);
  requireFact(input.mode === "full" || input.mode === "partial", "invalid_return_mode");
  requireFact(input.selectedPolicy?.rounding === "cumulative-quantity-largest-remainder", "explicit_return_policy_required");
  audit.evidence(input.selectedPolicy.evidence);
  requireFact(input.lines.length > 0 && input.requests.length > 0, "empty_return");
  unique(input.lines.map(line => line.purchaseItemId));
  unique(input.requests.map(line => line.purchaseItemId));
  const serialRefs: string[] = [], inventoryRefs: string[] = [];
  for (const line of input.lines) {
    identifier(line.purchaseId);
    sameCurrency(line.currency, input.currency);
    audit.evidence(line.evidence);
    audit.evidence(line.inventoryEvidence);
    audit.evidence(line.priorReturnsEvidence);
    quantity(line.originalQuantity, true);
    quantity(line.priorReturnedQuantity);
    quantity(line.availableQuantity);
    requireFact(line.priorReturnedQuantity <= line.originalQuantity, "prior_return_exceeds_original");
    const remaining = line.originalQuantity - line.priorReturnedQuantity;
    requireFact(line.availableQuantity <= remaining, "stock_exceeds_remaining");
    units(line.originalSupplierUnits);
    units(line.priorReturnedSupplierUnits);
    units(line.originalInventoryCostUnits);
    units(line.priorReturnedInventoryCostUnits);
    requireFact(line.priorReturnedSupplierUnits === cumulative(line.originalSupplierUnits, line.priorReturnedQuantity, line.originalQuantity)
      && line.priorReturnedInventoryCostUnits === cumulative(line.originalInventoryCostUnits, line.priorReturnedQuantity, line.originalQuantity),
    "prior_return_rounding_evidence_mismatch");
    requireFact(line.stock.kind === "bulk" || line.stock.kind === "serialized", "invalid_stock_kind");
    if (line.stock.kind === "serialized") {
      requireFact(line.stock.serials.length === line.originalQuantity, "serial_quantity_mismatch");
      for (const serial of line.stock.serials) {
        audit.evidence(serial.evidence);
        requireFact(["eligible", "sold", "reserved", "maintenance", "returned"].includes(serial.state), "invalid_serial_state");
        serialRefs.push(serial.serialRef);
        inventoryRefs.push(serial.inventoryRef);
      }
      requireFact(line.stock.serials.filter(serial => serial.state === "returned").length === line.priorReturnedQuantity, "serial_prior_return_mismatch");
      requireFact(line.stock.serials.filter(serial => serial.state === "eligible").length === line.availableQuantity, "serial_availability_mismatch");
    }
  }
  unique(serialRefs);
  unique(inventoryRefs);
  const lines = input.requests.map(request => {
    const line = input.lines.find(candidate => candidate.purchaseItemId === request.purchaseItemId);
    requireFact(line, "original_purchase_item_not_found");
    quantity(request.quantity, true);
    const remainingQuantity = line.originalQuantity - line.priorReturnedQuantity;
    const eligibleQuantity = Math.min(remainingQuantity, line.availableQuantity);
    requireFact(request.quantity <= eligibleQuantity, "return_exceeds_eligible_quantity");
    unique(request.serialRefs);
    if (line.stock.kind === "serialized") {
      const serials = line.stock.serials;
      requireFact(request.serialRefs.length === request.quantity, "explicit_serial_selection_required");
      requireFact(request.serialRefs.every(ref => serials.some(serial => serial.serialRef === ref && serial.state === "eligible")), "serial_not_eligible");
    } else {
      requireFact(request.serialRefs.length === 0, "bulk_cannot_select_serials");
    }
    const cumulativeQuantity = line.priorReturnedQuantity + request.quantity;
    const supplierUnits = cumulative(line.originalSupplierUnits, cumulativeQuantity, line.originalQuantity) - line.priorReturnedSupplierUnits;
    const inventoryCostUnits = cumulative(line.originalInventoryCostUnits, cumulativeQuantity, line.originalQuantity) - line.priorReturnedInventoryCostUnits;
    return {
      purchaseId: line.purchaseId, purchaseItemId: line.purchaseItemId,
      remainingQuantity, eligibleQuantity, requestedQuantity: request.quantity,
      remainingAfterProposal: remainingQuantity - request.quantity,
      serialRefs: [...request.serialRefs],
      supplierUnits, inventoryCostUnits,
      costReconciliationUnits: inventoryCostUnits - supplierUnits,
    };
  });
  const allRemaining = input.lines.every(line => {
    const remaining = line.originalQuantity - line.priorReturnedQuantity;
    return remaining === 0 || lines.some(result => result.purchaseItemId === line.purchaseItemId && result.requestedQuantity === remaining);
  });
  requireFact(input.mode !== "full" || allRemaining, "full_return_requires_all_remaining_stock");
  const supplierUnits = sum(lines.map(line => line.supplierUnits));
  const settlement = input.settlement;
  sameCurrency(settlement.currency, input.currency);
  audit.evidence(settlement.evidence);
  units(settlement.supplierCreditUnits);
  units(settlement.supplierRefundUnits);
  units(settlement.outstandingSupplierUnits);
  units(settlement.refundAvailableUnits);
  requireFact(settlement.supplierCreditUnits + settlement.supplierRefundUnits === supplierUnits, "explicit_credit_refund_split_required");
  requireFact(settlement.supplierCreditUnits <= settlement.outstandingSupplierUnits, "credit_exceeds_outstanding");
  requireFact(settlement.supplierRefundUnits <= settlement.refundAvailableUnits, "refund_exceeds_evidenced_available");
  return {
    ...audit.result(), currency: input.currency, operation: "purchase-return" as const,
    coverage: allRemaining ? input.lines.every(line => line.priorReturnedQuantity === 0) ? "full-original" as const : "full-remaining" as const : "partial" as const,
    lines, supplierUnits,
    inventoryCostUnits: sum(lines.map(line => line.inventoryCostUnits)),
    supplierCreditUnits: settlement.supplierCreditUnits,
    supplierRefundUnits: settlement.supplierRefundUnits,
    outstandingAfterProposalUnits: settlement.outstandingSupplierUnits - settlement.supplierCreditUnits,
    refundAvailableAfterProposalUnits: settlement.refundAvailableUnits - settlement.supplierRefundUnits,
  };
}

export type SupplierCostLine = Readonly<{
  purchaseId: string;
  purchaseItemId: string;
  quantity: number;
  productUnits: bigint;
  currency: Currency;
  evidence: SupplierReviewEvidence;
}>;
export type SupplierCostComponent = Readonly<{
  id: string;
  kind: "supplier-discount" | "shipping" | "handling" | "transportation" | "other-eligible" | "third-party-expense";
  amountUnits: bigint;
  currency: Currency;
  payee: Readonly<{ kind: "supplier" }> | Readonly<{ kind: "third-party"; partyId: string }>;
  treatment: "capitalize" | "expense";
  selectedPolicy: Readonly<{
    basis: "quantity" | "value";
    /** All source lines exactly once; weights must equal their evidenced quantity or gross product value. */
    weights: readonly Readonly<{ purchaseItemId: string; weight: bigint }>[];
    evidence: SupplierReviewEvidence;
  }>;
  evidence: SupplierReviewEvidence;
}>;
export type SupplierLandedCostInput = Readonly<{
  currency: Currency;
  lines: readonly SupplierCostLine[];
  components: readonly SupplierCostComponent[];
  reviewEvidence: SupplierReviewEvidence;
}>;

export function reviewSupplierLandedCosts(context: SupplierReviewContext, input: SupplierLandedCostInput) {
  const audit = review(context);
  currency(input.currency);
  audit.evidence(input.reviewEvidence);
  requireFact(input.lines.length > 0, "empty_cost_lines");
  unique(input.lines.map(line => line.purchaseItemId));
  unique(input.components.map(component => component.id));
  for (const line of input.lines) {
    identifier(line.purchaseId);
    quantity(line.quantity, true);
    units(line.productUnits);
    sameCurrency(line.currency, input.currency);
    audit.evidence(line.evidence);
  }
  const capitalized = input.lines.map(() => 0n), expensed = input.lines.map(() => 0n);
  let supplierObligationUnits = sum(input.lines.map(line => line.productUnits));
  const thirdParties = new Map<string, bigint>();
  const components = input.components.map(component => {
    sameCurrency(component.currency, input.currency);
    audit.evidence(component.evidence);
    units(component.amountUnits);
    requireFact(["supplier-discount", "shipping", "handling", "transportation", "other-eligible", "third-party-expense"].includes(component.kind), "invalid_cost_kind");
    requireFact(component.treatment === "capitalize" || component.treatment === "expense", "explicit_cost_treatment_required");
    requireFact(component.payee.kind === "supplier" || component.payee.kind === "third-party", "explicit_cost_payee_required");
    if (component.kind === "supplier-discount") {
      requireFact(component.payee.kind === "supplier" && component.treatment === "capitalize", "invalid_supplier_discount");
    }
    if (component.kind === "third-party-expense") {
      requireFact(component.payee.kind === "third-party" && component.treatment === "expense", "invalid_third_party_expense");
    }
    const policy = component.selectedPolicy;
    requireFact(policy && (policy.basis === "quantity" || policy.basis === "value"), "explicit_allocation_policy_required");
    audit.evidence(policy.evidence);
    unique(policy.weights.map(weight => weight.purchaseItemId));
    requireFact(policy.weights.length === input.lines.length, "policy_must_cover_all_lines");
    // Source line order, not caller weight order, owns allocateUnits' stable remainder tie-break.
    const weights = input.lines.map(line => {
      const selected = policy.weights.find(weight => weight.purchaseItemId === line.purchaseItemId);
      requireFact(selected, "policy_missing_source_line");
      units(selected.weight);
      const expected = policy.basis === "quantity" ? BigInt(line.quantity) : line.productUnits;
      requireFact(selected.weight === expected, "policy_weight_mismatch");
      return selected.weight;
    });
    const signedUnits = component.kind === "supplier-discount" ? -component.amountUnits : component.amountUnits;
    const allocated = allocateUnits(signedUnits, weights);
    allocated.forEach((amount, index) => {
      if (component.treatment === "capitalize") capitalized[index] += amount;
      else expensed[index] += amount;
    });
    if (component.payee.kind === "supplier") supplierObligationUnits += signedUnits;
    else {
      identifier(component.payee.partyId);
      requireFact(component.payee.partyId !== context.supplierId, "third_party_is_supplier");
      thirdParties.set(component.payee.partyId, (thirdParties.get(component.payee.partyId) ?? 0n) + signedUnits);
    }
    return {
      id: component.id, kind: component.kind, treatment: component.treatment,
      payee: { ...component.payee }, basis: policy.basis, signedUnits,
      allocations: input.lines.map((line, index) => ({ purchaseItemId: line.purchaseItemId, weight: weights[index], units: allocated[index] })),
    };
  });
  const lines = input.lines.map((line, index) => {
    const acquisitionUnits = line.productUnits + capitalized[index];
    units(acquisitionUnits);
    return {
      purchaseId: line.purchaseId, purchaseItemId: line.purchaseItemId, quantity: line.quantity,
      productUnits: line.productUnits, capitalizedAdjustmentUnits: capitalized[index],
      acquisitionUnits, expenseUnits: expensed[index],
      // Preserve a rational unit cost instead of rounding and multiplying it back.
      unitCost: { numeratorUnits: acquisitionUnits, denominatorQuantity: BigInt(line.quantity) },
    };
  });
  units(supplierObligationUnits);
  const acquisitionUnits = sum(lines.map(line => line.acquisitionUnits));
  const expenseUnits = sum(expensed);
  const thirdPartyObligationUnits = sum([...thirdParties.values()]);
  requireFact(acquisitionUnits + expenseUnits === supplierObligationUnits + thirdPartyObligationUnits, "cost_reconciliation_failed");
  return {
    ...audit.result(), operation: "landed-cost" as const, currency: input.currency,
    components, lines, supplierObligationUnits, thirdPartyObligationUnits,
    thirdPartyObligations: [...thirdParties].map(([partyId, amountUnits]) => ({ partyId, amountUnits })),
    acquisitionUnits, expenseUnits,
  };
}

export type SupplierInvoiceSnapshot = Readonly<{
  purchaseId: string;
  currency: Currency;
  obligationUnits: bigint;
  paidAtPurchaseUnits: bigint;
  subsequentPaidUnits: bigint;
  supplierCreditUnits: bigint;
  evidence: SupplierReviewEvidence;
  priorPaymentsEvidence: SupplierReviewEvidence;
}>;
export type SupplierAdvanceInput = Readonly<{
  currency: Currency;
  priorPayment: Readonly<{
    paymentRef: string;
    purpose: "supplier-advance" | "settlement";
    currency: Currency;
    paidUnits: bigint;
    previouslyAllocatedUnits: bigint;
    refundedUnits: bigint;
    reversed: boolean;
    evidence: SupplierReviewEvidence;
    consumptionEvidence: SupplierReviewEvidence;
  }>;
  selectedEligibility: Readonly<{
    treatment: "unallocated-supplier-advance";
    evidence: SupplierReviewEvidence;
  }>;
  invoices: readonly SupplierInvoiceSnapshot[];
  allocations: readonly Readonly<{ purchaseId: string; units: bigint }>[];
}>;
const settlementStatus = (outstanding: bigint, obligation: bigint) => outstanding === 0n
  ? "settled" as const : outstanding === obligation ? "unpaid" as const : "partial" as const;

export function reviewSupplierAdvanceAllocation(context: SupplierReviewContext, input: SupplierAdvanceInput) {
  const audit = review(context);
  currency(input.currency);
  requireFact(input.selectedEligibility?.treatment === "unallocated-supplier-advance", "explicit_advance_eligibility_required");
  audit.evidence(input.selectedEligibility.evidence);
  const payment = input.priorPayment;
  identifier(payment.paymentRef);
  sameCurrency(payment.currency, input.currency);
  audit.evidence(payment.evidence);
  audit.evidence(payment.consumptionEvidence);
  requireFact(payment.purpose === "supplier-advance", "settlement_is_not_an_advance");
  requireFact(payment.reversed === false, "reversed_or_unknown_payment");
  units(payment.paidUnits, true);
  units(payment.previouslyAllocatedUnits);
  units(payment.refundedUnits);
  const availableUnits = payment.paidUnits - payment.previouslyAllocatedUnits - payment.refundedUnits;
  units(availableUnits);
  unique(input.invoices.map(invoice => invoice.purchaseId));
  unique(input.allocations.map(allocation => allocation.purchaseId));
  const invoices = input.invoices.map(invoice => {
    sameCurrency(invoice.currency, input.currency);
    audit.evidence(invoice.evidence);
    audit.evidence(invoice.priorPaymentsEvidence);
    units(invoice.obligationUnits);
    units(invoice.paidAtPurchaseUnits);
    units(invoice.subsequentPaidUnits);
    units(invoice.supplierCreditUnits);
    const outstandingUnits = invoice.obligationUnits - invoice.paidAtPurchaseUnits - invoice.subsequentPaidUnits - invoice.supplierCreditUnits;
    units(outstandingUnits);
    return {
      purchaseId: invoice.purchaseId, obligationUnits: invoice.obligationUnits,
      paidAtPurchaseUnits: invoice.paidAtPurchaseUnits, subsequentPaidUnits: invoice.subsequentPaidUnits,
      supplierCreditUnits: invoice.supplierCreditUnits, outstandingUnits,
      statusBeforeProposal: settlementStatus(outstandingUnits, invoice.obligationUnits),
    };
  });
  const allocations = input.allocations.map(allocation => {
    units(allocation.units, true);
    const invoice = invoices.find(candidate => candidate.purchaseId === allocation.purchaseId);
    requireFact(invoice, "allocation_invoice_not_found");
    requireFact(allocation.units <= invoice.outstandingUnits, "allocation_exceeds_outstanding_after_prior_payment");
    return { purchaseId: allocation.purchaseId, units: allocation.units };
  });
  const allocatedUnits = sum(allocations.map(allocation => allocation.units));
  requireFact(allocatedUnits <= availableUnits, "allocation_exceeds_unallocated_advance");
  return {
    ...audit.result(), operation: "advance-allocation" as const, currency: input.currency,
    paymentRef: payment.paymentRef, eligibleAdvanceUnits: availableUnits, allocatedUnits,
    unallocatedAfterProposalUnits: availableUnits - allocatedUnits,
    invoices: invoices.map(invoice => {
      const proposedUnits = allocations.find(allocation => allocation.purchaseId === invoice.purchaseId)?.units ?? 0n;
      const outstandingAfterProposalUnits = invoice.outstandingUnits - proposedUnits;
      return {
        ...invoice, proposedAllocationUnits: proposedUnits, outstandingAfterProposalUnits,
        statusAfterProposal: settlementStatus(outstandingAfterProposalUnits, invoice.obligationUnits),
      };
    }),
    allocations,
  };
}
