import { describe, expect, it } from "vitest";
import { allocateUnits } from "../shared/operationMoney";
import {
  reviewSupplierReturn, reviewSupplierLandedCosts, reviewSupplierAdvanceAllocation,
  SUPPLIER_REVIEW_GATES,
  type SupplierReviewContext, type SupplierReviewEvidence, type SupplierReturnLine,
  type SupplierReturnReviewInput, type SupplierLandedCostInput, type SupplierCostComponent,
  type SupplierAdvanceInput,
} from "./rem24SupplierReview";

const context: SupplierReviewContext = { storeId: "store-a", supplierId: "supplier-a", expectedSnapshotVersion: "snapshot-7" };
const proof = (evidenceRef: string): SupplierReviewEvidence => ({
  storeId: context.storeId, supplierId: context.supplierId, snapshotVersion: context.expectedSnapshotVersion, evidenceRef,
});
function returnInput(): SupplierReturnReviewInput {
  return {
    currency: "IQD", mode: "partial",
    lines: [{
      purchaseId: "purchase-1", purchaseItemId: "item-1", currency: "IQD",
      originalQuantity: 10, priorReturnedQuantity: 0, availableQuantity: 10,
      originalSupplierUnits: 2_000_000n, priorReturnedSupplierUnits: 0n,
      originalInventoryCostUnits: 2_050_000n, priorReturnedInventoryCostUnits: 0n,
      stock: { kind: "bulk" }, evidence: proof("purchase:1/item:1"),
      inventoryEvidence: proof("inventory:1/available"), priorReturnsEvidence: proof("returns:1/none"),
    }],
    requests: [{ purchaseItemId: "item-1", quantity: 2, serialRefs: [] }],
    selectedPolicy: { rounding: "cumulative-quantity-largest-remainder", evidence: proof("return-policy:draft-1") },
    settlement: {
      supplierCreditUnits: 400_000n, supplierRefundUnits: 0n,
      outstandingSupplierUnits: 2_000_000n, refundAvailableUnits: 0n,
      currency: "IQD", evidence: proof("settlement:1"),
    },
  };
}
function returnWithLine(patch: Partial<SupplierReturnLine>): SupplierReturnReviewInput {
  const input = returnInput();
  return { ...input, lines: [{ ...input.lines[0], ...patch }] };
}
function component(overrides: Partial<SupplierCostComponent> = {}): SupplierCostComponent {
  return {
    id: "shipping-1", kind: "shipping", amountUnits: 100_000n, currency: "IQD",
    payee: { kind: "third-party", partyId: "carrier" }, treatment: "capitalize",
    selectedPolicy: { basis: "quantity", weights: [{ purchaseItemId: "item-1", weight: 10n }], evidence: proof("allocation-policy:draft-1") },
    evidence: proof("carrier-invoice:1"), ...overrides,
  };
}
function costInput(): SupplierLandedCostInput {
  return {
    currency: "IQD", reviewEvidence: proof("landed-cost-review:1"),
    lines: [{ purchaseId: "purchase-1", purchaseItemId: "item-1", quantity: 10, productUnits: 2_000_000n, currency: "IQD", evidence: proof("purchase:1/item:1") }],
    components: [
      component({ id: "discount-1", kind: "supplier-discount", amountUnits: 50_000n, payee: { kind: "supplier" }, evidence: proof("supplier-discount:1") }),
      component(),
    ],
  };
}
function advanceInput(): SupplierAdvanceInput {
  return {
    currency: "IQD",
    priorPayment: {
      paymentRef: "advance-payment:1", purpose: "supplier-advance", currency: "IQD", paidUnits: 500_000n,
      previouslyAllocatedUnits: 100_000n, refundedUnits: 50_000n, reversed: false,
      evidence: proof("payment:1/receipt"), consumptionEvidence: proof("payment:1/allocations-refunds"),
    },
    selectedEligibility: { treatment: "unallocated-supplier-advance", evidence: proof("advance-policy:draft-1") },
    invoices: [{
      purchaseId: "purchase-1", currency: "IQD", obligationUnits: 600_000n,
      paidAtPurchaseUnits: 200_000n, subsequentPaidUnits: 100_000n, supplierCreditUnits: 50_000n,
      evidence: proof("invoice:1"), priorPaymentsEvidence: proof("invoice:1/prior-payments"),
    }],
    allocations: [{ purchaseId: "purchase-1", units: 200_000n }],
  };
}
function assertClosed(result: ReturnType<typeof reviewSupplierReturn> | ReturnType<typeof reviewSupplierLandedCosts> | ReturnType<typeof reviewSupplierAdvanceAllocation>) {
  expect(result).toMatchObject({ kind: "reviewed-proposal", postingAllowed: false, approved: false, capabilityComplete: false });
  expect(Object.values(result.gates).every(gate => gate === "closed")).toBe(true);
  expect(result.evidenceRefs.length).toBeGreaterThan(0);
  expect(result.storeId).toBe(context.storeId);
  expect(result.snapshotVersion).toBe(context.expectedSnapshotVersion);
}

describe("supplier return review is a nonposting calculation, not deletion or a ledger", () => {
  it("calculates the evidenced partial return and reconciles original cost separately from supplier recovery", () => {
    const result = reviewSupplierReturn(context, returnInput());
    expect(result).toMatchObject({ supplierUnits: 400_000n, inventoryCostUnits: 410_000n, coverage: "partial", supplierCreditUnits: 400_000n, supplierRefundUnits: 0n });
    expect(result.lines[0]).toMatchObject({ purchaseId: "purchase-1", purchaseItemId: "item-1", remainingQuantity: 10, eligibleQuantity: 10, remainingAfterProposal: 8, costReconciliationUnits: 10_000n });
    expect(result.evidenceRefs).toEqual(expect.arrayContaining(["purchase:1/item:1", "inventory:1/available", "returns:1/none", "return-policy:draft-1", "settlement:1"]));
    assertClosed(result);
  });
  it("calculates a full original return without rewriting the source", () => {
    const input = returnInput();
    const result = reviewSupplierReturn(context, {
      ...input, mode: "full", requests: [{ purchaseItemId: "item-1", quantity: 10, serialRefs: [] }],
      settlement: { ...input.settlement, supplierCreditUnits: 2_000_000n },
    });
    expect(result.coverage).toBe("full-original");
    expect(result.lines[0].remainingAfterProposal).toBe(0);
    expect(result.inventoryCostUnits).toBe(2_050_000n);
    expect(input.lines[0].availableQuantity).toBe(10);
  });
  it("calculates all remaining after an evidenced earlier partial return", () => {
    const input = returnWithLine({ priorReturnedQuantity: 2, availableQuantity: 8, priorReturnedSupplierUnits: 400_000n, priorReturnedInventoryCostUnits: 410_000n });
    const result = reviewSupplierReturn(context, {
      ...input, mode: "full", requests: [{ purchaseItemId: "item-1", quantity: 8, serialRefs: [] }],
      settlement: { ...input.settlement, supplierCreditUnits: 1_600_000n },
    });
    expect(result.coverage).toBe("full-remaining");
    expect(result.supplierUnits).toBe(1_600_000n);
    expect(result.inventoryCostUnits).toBe(1_640_000n);
  });
  it("supports explicitly split credit/refund after prior payment without choosing a channel", () => {
    const input = returnInput();
    const result = reviewSupplierReturn(context, {
      ...input, settlement: { ...input.settlement, supplierCreditUnits: 100_000n, supplierRefundUnits: 300_000n, outstandingSupplierUnits: 100_000n, refundAvailableUnits: 300_000n },
    });
    expect(result.outstandingAfterProposalUnits).toBe(0n);
    expect(result.refundAvailableAfterProposalUnits).toBe(0n);
    expect(result).not.toHaveProperty("cashEffect");
    assertClosed(result);
  });
  it("supports an all-refund cash-paid proposal with no supplier credit", () => {
    const input = returnInput();
    const result = reviewSupplierReturn(context, { ...input, settlement: { ...input.settlement, supplierCreditUnits: 0n, supplierRefundUnits: 400_000n, outstandingSupplierUnits: 0n, refundAvailableUnits: 400_000n } });
    expect(result.supplierRefundUnits).toBe(400_000n);
  });
  it("refuses full mode when sold/reserved/maintenance stock prevents returning all remaining", () => {
    const input = returnWithLine({ availableQuantity: 2 });
    expect(() => reviewSupplierReturn(context, { ...input, mode: "full" })).toThrow("full_return_requires_all_remaining_stock");
    expect(() => reviewSupplierReturn(context, returnWithLine({ availableQuantity: 1 }))).toThrow("return_exceeds_eligible_quantity");
  });
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 100_001])("rejects invalid return quantity %s", value => {
    const input = returnInput();
    expect(() => reviewSupplierReturn(context, { ...input, requests: [{ ...input.requests[0], quantity: value }] })).toThrow("invalid_quantity");
  });
  it("refuses duplicate/missing original item references and omitted full-return lines", () => {
    const input = returnInput();
    expect(() => reviewSupplierReturn(context, { ...input, requests: [input.requests[0], input.requests[0]] })).toThrow("duplicate_reference");
    expect(() => reviewSupplierReturn(context, { ...input, requests: [{ ...input.requests[0], purchaseItemId: "foreign-item" }] })).toThrow("original_purchase_item_not_found");
    expect(() => reviewSupplierReturn(context, {
      ...input, mode: "full", lines: [...input.lines, { ...input.lines[0], purchaseItemId: "item-2" }],
      requests: [{ ...input.requests[0], quantity: 10 }],
    })).toThrow("full_return_requires_all_remaining_stock");
  });
  it.each([
    { supplierCreditUnits: 400_001n, supplierRefundUnits: 0n, error: "explicit_credit_refund_split_required" },
    { supplierCreditUnits: 400_000n, outstandingSupplierUnits: 399_999n, error: "credit_exceeds_outstanding" },
    { supplierCreditUnits: 0n, supplierRefundUnits: 400_000n, error: "refund_exceeds_evidenced_available" },
  ])("rejects an unsafe credit/refund split: $error", ({ error, ...patch }) => {
    const input = returnInput();
    expect(() => reviewSupplierReturn(context, { ...input, settlement: { ...input.settlement, ...patch } })).toThrow(error);
  });
  it("requires the selected return rounding policy and consistent prior cost evidence", () => {
    const input = returnInput();
    expect(() => reviewSupplierReturn(context, { ...input, selectedPolicy: undefined as unknown as SupplierReturnReviewInput["selectedPolicy"] })).toThrow("explicit_return_policy_required");
    expect(() => reviewSupplierReturn(context, returnWithLine({ priorReturnedSupplierUnits: 1n }))).toThrow("prior_return_rounding_evidence_mismatch");
  });
  it("conserves USD cents through three sequential partial returns, including remainder ties", () => {
    let priorSupplier = 0n, priorCost = 0n;
    const supplierParts: bigint[] = [], costParts: bigint[] = [];
    for (let prior = 0; prior < 3; prior++) {
      const base = returnInput();
      const result = reviewSupplierReturn(context, {
        ...base, currency: "USD", mode: prior === 2 ? "full" : "partial",
        lines: [{ ...base.lines[0], currency: "USD", originalQuantity: 3, priorReturnedQuantity: prior, availableQuantity: 3 - prior, originalSupplierUnits: 100n, originalInventoryCostUnits: 101n, priorReturnedSupplierUnits: priorSupplier, priorReturnedInventoryCostUnits: priorCost }],
        requests: [{ purchaseItemId: "item-1", quantity: 1, serialRefs: [] }],
        settlement: { ...base.settlement, currency: "USD", supplierCreditUnits: 0n, supplierRefundUnits: [33n, 34n, 33n][prior], refundAvailableUnits: 100n - priorSupplier },
      });
      supplierParts.push(result.supplierUnits); costParts.push(result.inventoryCostUnits);
      priorSupplier += result.supplierUnits; priorCost += result.inventoryCostUnits;
    }
    expect(supplierParts).toEqual([33n, 34n, 33n]);
    expect(costParts).toEqual([34n, 33n, 34n]);
    expect(priorSupplier).toBe(100n); expect(priorCost).toBe(101n);
  });
  function serializedInput(): SupplierReturnReviewInput {
    const base = returnInput();
    return { ...base, lines: [{ ...base.lines[0], stock: { kind: "serialized", serials: Array.from({ length: 10 }, (_, index) => ({ serialRef: `serial-${index}`, inventoryRef: `device-${index}`, state: "eligible" as const, evidence: proof(`device-evidence:${index}`) })) } }], requests: [{ purchaseItemId: "item-1", quantity: 2, serialRefs: ["serial-0", "serial-1"] }] };
  }
  it("requires explicit eligible serialized identities and retains their evidence", () => {
    const result = reviewSupplierReturn(context, serializedInput());
    expect(result.lines[0].serialRefs).toEqual(["serial-0", "serial-1"]);
    expect(result.evidenceRefs).toContain("device-evidence:0");
  });
  it.each(["sold", "reserved", "maintenance", "returned"] as const)("refuses a serialized %s device", state => {
    const base = serializedInput();
    const stock = base.lines[0].stock;
    if (stock.kind !== "serialized") throw new Error("fixture");
    const isReturn = state === "returned";
    expect(() => reviewSupplierReturn(context, {
      ...base, lines: [{ ...base.lines[0], availableQuantity: 9,
        priorReturnedQuantity: isReturn ? 1 : 0,
        priorReturnedSupplierUnits: isReturn ? 200_000n : 0n,
        priorReturnedInventoryCostUnits: isReturn ? 205_000n : 0n,
        stock: { kind: "serialized", serials: stock.serials.map((serial, index) => index === 0 ? { ...serial, state } : serial) },
      }],
    })).toThrow("serial_not_eligible");
  });
  it("refuses duplicate serials, unknown serials and implicit serial selection", () => {
    const input = serializedInput();
    for (const serialRefs of [["serial-0", "serial-0"], ["serial-0", "foreign"], []]) {
      expect(() => reviewSupplierReturn(context, { ...input, requests: [{ ...input.requests[0], serialRefs }] })).toThrow();
    }
    const stock = input.lines[0].stock;
    if (stock.kind !== "serialized") throw new Error("fixture");
    expect(() => reviewSupplierReturn(context, { ...input, lines: [{ ...input.lines[0], stock: { ...stock, serials: stock.serials.map(serial => ({ ...serial, inventoryRef: "same-device" })) } }] })).toThrow("duplicate_reference");
  });
});

describe("landed-cost proposal with explicitly selected policies", () => {
  it("matches the requirement example and separates supplier obligation from third-party cost", () => {
    const result = reviewSupplierLandedCosts(context, costInput());
    expect(result).toMatchObject({ acquisitionUnits: 2_050_000n, supplierObligationUnits: 1_950_000n, thirdPartyObligationUnits: 100_000n, expenseUnits: 0n });
    expect(result.lines[0].unitCost).toEqual({ numeratorUnits: 2_050_000n, denominatorQuantity: 10n });
    expect(result.thirdPartyObligations).toEqual([{ partyId: "carrier", amountUnits: 100_000n }]);
    assertClosed(result);
  });
  it.each(["quantity", "value"] as const)("uses exact allocateUnits with the explicit %s weights, including USD remainder cents", basis => {
    const base = costInput();
    const weights = basis === "quantity" ? [1n, 2n] : [300n, 100n];
    const result = reviewSupplierLandedCosts(context, {
      ...base, currency: "USD",
      lines: [
        { ...base.lines[0], quantity: 1, productUnits: 300n, currency: "USD" },
        { ...base.lines[0], purchaseItemId: "item-2", quantity: 2, productUnits: 100n, currency: "USD" },
      ],
      components: [component({ amountUnits: 5n, currency: "USD", selectedPolicy: { basis, weights: [{ purchaseItemId: "item-2", weight: weights[1] }, { purchaseItemId: "item-1", weight: weights[0] }], evidence: proof("explicit-policy:2") } })],
    });
    expect(result.components[0].allocations.map(allocation => allocation.units)).toEqual(allocateUnits(5n, weights));
    expect(result.acquisitionUnits).toBe(405n);
    expect(result.components[0].basis).toBe(basis);
  });
  it("uses stable source-line order for ties and never rounds rational unit costs back into totals", () => {
    const base = costInput();
    const result = reviewSupplierLandedCosts(context, {
      ...base, lines: [{ ...base.lines[0], quantity: 3, productUnits: 100n }, { ...base.lines[0], purchaseItemId: "item-2", quantity: 3, productUnits: 100n }],
      components: [component({ amountUnits: 1n, selectedPolicy: { basis: "quantity", weights: [{ purchaseItemId: "item-2", weight: 3n }, { purchaseItemId: "item-1", weight: 3n }], evidence: proof("tie-policy:1") } })],
    });
    expect(result.lines.map(line => line.acquisitionUnits)).toEqual([101n, 100n]);
    expect(result.lines[0].unitCost).toEqual({ numeratorUnits: 101n, denominatorQuantity: 3n });
  });
  it("separates expensed third-party costs and supplier shipping without double counting", () => {
    const base = costInput();
    const result = reviewSupplierLandedCosts(context, {
      ...base, components: [
        ...base.components,
        component({ id: "handling", kind: "handling", amountUnits: 20_000n, payee: { kind: "supplier" } }),
        component({ id: "expense", kind: "third-party-expense", amountUnits: 7n, treatment: "expense" }),
        component({ id: "transport", kind: "transportation", amountUnits: 3n }),
        component({ id: "other", kind: "other-eligible", amountUnits: 1n }),
      ],
    });
    expect(result.supplierObligationUnits).toBe(1_970_000n);
    expect(result.thirdPartyObligationUnits).toBe(100_011n);
    expect(result.acquisitionUnits).toBe(2_070_004n);
    expect(result.expenseUnits).toBe(7n);
    expect(result.acquisitionUnits + result.expenseUnits).toBe(result.supplierObligationUnits + result.thirdPartyObligationUnits);
  });
  it("refuses missing policy, fabricated weights, missing lines, negative/zero-sum weights", () => {
    const base = costInput();
    const policies = [
      undefined,
      { basis: "quantity", weights: [{ purchaseItemId: "item-1", weight: 9n }], evidence: proof("policy") },
      { basis: "quantity", weights: [], evidence: proof("policy") },
      { basis: "quantity", weights: [{ purchaseItemId: "item-1", weight: -10n }], evidence: proof("policy") },
    ];
    for (const policy of policies) expect(() => reviewSupplierLandedCosts(context, { ...base, components: [component({ selectedPolicy: policy as SupplierCostComponent["selectedPolicy"] })] })).toThrow();
    expect(() => reviewSupplierLandedCosts(context, {
      ...base, lines: [{ ...base.lines[0], productUnits: 0n }], components: [component({ selectedPolicy: { basis: "value", weights: [{ purchaseItemId: "item-1", weight: 0n }], evidence: proof("zero-value-policy") } })],
    })).toThrow();
  });
  it("refuses duplicate costs and discounts exceeding source inventory cost", () => {
    const input = costInput();
    expect(() => reviewSupplierLandedCosts(context, { ...input, components: [component(), component()] })).toThrow("duplicate_reference");
    expect(() => reviewSupplierLandedCosts(context, { ...input, components: [component({ kind: "supplier-discount", payee: { kind: "supplier" }, amountUnits: 2_000_001n })] })).toThrow("invalid_units");
  });
  it("refuses assigning supplier discounts to a third party or capitalizing an explicit expense", () => {
    const input = costInput();
    expect(() => reviewSupplierLandedCosts(context, { ...input, components: [component({ kind: "supplier-discount" })] })).toThrow("invalid_supplier_discount");
    expect(() => reviewSupplierLandedCosts(context, { ...input, components: [component({ kind: "third-party-expense" })] })).toThrow("invalid_third_party_expense");
  });
});

describe("advance eligibility and explicit allocation after prior payments", () => {
  it("deducts prior allocation/refund from advance and prior payments/credit from invoice", () => {
    const result = reviewSupplierAdvanceAllocation(context, advanceInput());
    expect(result).toMatchObject({ paymentRef: "advance-payment:1", eligibleAdvanceUnits: 350_000n, allocatedUnits: 200_000n, unallocatedAfterProposalUnits: 150_000n });
    expect(result.invoices[0]).toMatchObject({ paidAtPurchaseUnits: 200_000n, subsequentPaidUnits: 100_000n, outstandingUnits: 250_000n, outstandingAfterProposalUnits: 50_000n, statusBeforeProposal: "partial", statusAfterProposal: "partial" });
    expect(result.evidenceRefs).toEqual(expect.arrayContaining(["payment:1/receipt", "payment:1/allocations-refunds", "invoice:1/prior-payments", "advance-policy:draft-1"]));
    assertClosed(result);
  });
  it("permits evidenced unallocated advance before any invoice without generating a new payment", () => {
    const base = advanceInput();
    const result = reviewSupplierAdvanceAllocation(context, { ...base, invoices: [], allocations: [] });
    expect(result.eligibleAdvanceUnits).toBe(350_000n);
    expect(result.unallocatedAfterProposalUnits).toBe(350_000n);
    expect(result.allocations).toEqual([]);
  });
  it("settles one invoice fully and another partially, preserving paid-at-purchase facts", () => {
    const input = advanceInput();
    const result = reviewSupplierAdvanceAllocation(context, {
      ...input, invoices: [...input.invoices, { ...input.invoices[0], purchaseId: "purchase-2", obligationUnits: 300_000n, paidAtPurchaseUnits: 0n, subsequentPaidUnits: 0n, supplierCreditUnits: 0n }],
      allocations: [{ purchaseId: "purchase-1", units: 250_000n }, { purchaseId: "purchase-2", units: 100_000n }],
    });
    expect(result.unallocatedAfterProposalUnits).toBe(0n);
    expect(result.invoices[0]).toMatchObject({ statusAfterProposal: "settled", outstandingAfterProposalUnits: 0n, paidAtPurchaseUnits: 200_000n });
    expect(result.invoices[1]).toMatchObject({ statusBeforeProposal: "unpaid", statusAfterProposal: "partial", outstandingAfterProposalUnits: 200_000n });
    expect(input.invoices[0].paidAtPurchaseUnits).toBe(200_000n);
  });
  it("refuses allocation against original total instead of outstanding after prior payment", () => {
    const input = advanceInput();
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, allocations: [{ purchaseId: "purchase-1", units: 250_001n }] })).toThrow("allocation_exceeds_outstanding_after_prior_payment");
  });
  it("refuses aggregate allocations exceeding the unallocated advance", () => {
    const input = advanceInput();
    expect(() => reviewSupplierAdvanceAllocation(context, {
      ...input, invoices: [input.invoices[0], { ...input.invoices[0], purchaseId: "purchase-2" }],
      allocations: [{ purchaseId: "purchase-1", units: 200_000n }, { purchaseId: "purchase-2", units: 200_000n }],
    })).toThrow("allocation_exceeds_unallocated_advance");
  });
  it("refuses reversed payments and never reclassifies ordinary settlement or overpayment automatically", () => {
    const input = advanceInput();
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, priorPayment: { ...input.priorPayment, reversed: true } })).toThrow("reversed_or_unknown_payment");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, priorPayment: { ...input.priorPayment, purpose: "settlement" } })).toThrow("settlement_is_not_an_advance");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, priorPayment: { ...input.priorPayment, refundedUnits: 500_000n } })).toThrow("invalid_units");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, selectedEligibility: undefined as unknown as SupplierAdvanceInput["selectedEligibility"] })).toThrow("explicit_advance_eligibility_required");
  });
  it("refuses duplicate/unknown allocations, zero allocation, and invoices already overpaid", () => {
    const input = advanceInput();
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, allocations: [...input.allocations, ...input.allocations] })).toThrow("duplicate_reference");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, allocations: [{ purchaseId: "foreign", units: 1n }] })).toThrow("allocation_invoice_not_found");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, allocations: [{ purchaseId: "purchase-1", units: 0n }] })).toThrow("invalid_units");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...input, invoices: [{ ...input.invoices[0], paidAtPurchaseUnits: 600_000n }] })).toThrow("invalid_units");
  });
  it("keeps large exact USD minor units without number conversion or FX", () => {
    const input = advanceInput();
    const amount = 9_007_199_254_740_993n;
    const result = reviewSupplierAdvanceAllocation(context, {
      ...input, currency: "USD", priorPayment: { ...input.priorPayment, currency: "USD", paidUnits: amount, previouslyAllocatedUnits: 0n, refundedUnits: 0n },
      invoices: [{ ...input.invoices[0], currency: "USD", obligationUnits: amount, paidAtPurchaseUnits: 1n, subsequentPaidUnits: 2n, supplierCreditUnits: 0n }],
      allocations: [{ purchaseId: "purchase-1", units: amount - 3n }],
    });
    expect(result.unallocatedAfterProposalUnits).toBe(3n);
    expect(result.invoices[0].statusAfterProposal).toBe("settled");
  });
});

describe("closed decisions, evidence, tenant scope, staleness and no FX", () => {
  it.each(["store", "supplier", "snapshot"] as const)("rejects mismatched %s across every review entry point", kind => {
    const badContext = {
      ...context,
      ...(kind === "store" ? { storeId: "store-b" } : kind === "supplier" ? { supplierId: "supplier-b" } : { expectedSnapshotVersion: "snapshot-8" }),
    };
    const error = kind === "snapshot" ? "stale_snapshot" : "tenant_or_supplier_mismatch";
    expect(() => reviewSupplierReturn(badContext, returnInput())).toThrow(error);
    expect(() => reviewSupplierLandedCosts(badContext, costInput())).toThrow(error);
    expect(() => reviewSupplierAdvanceAllocation(badContext, advanceInput())).toThrow(error);
  });
  it("checks nested inventory, allocation-policy and prior-payment evidence rather than only the envelope", () => {
    const ret = returnInput(), cost = costInput(), advance = advanceInput();
    const stale = { ...proof("stale"), snapshotVersion: "old" };
    expect(() => reviewSupplierReturn(context, { ...ret, lines: [{ ...ret.lines[0], inventoryEvidence: stale }] })).toThrow("stale_snapshot");
    expect(() => reviewSupplierLandedCosts(context, { ...cost, components: [component({ selectedPolicy: { ...component().selectedPolicy, evidence: stale } })] })).toThrow("stale_snapshot");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...advance, invoices: [{ ...advance.invoices[0], priorPaymentsEvidence: { ...proof("foreign"), storeId: "foreign-store" } }] })).toThrow("tenant_or_supplier_mismatch");
  });
  it("rejects empty evidence references and blank tenant identities", () => {
    expect(() => reviewSupplierReturn({ ...context, storeId: "" }, returnInput())).toThrow("invalid_reference");
    expect(() => reviewSupplierReturn(context, returnWithLine({ priorReturnsEvidence: proof("") }))).toThrow("invalid_reference");
  });
  it("rejects mixed currencies at each boundary without attempting FX", () => {
    const ret = returnInput(), cost = costInput(), advance = advanceInput();
    expect(() => reviewSupplierReturn(context, { ...ret, settlement: { ...ret.settlement, currency: "USD" } })).toThrow("currency_mismatch_no_fx");
    expect(() => reviewSupplierReturn(context, returnWithLine({ currency: "USD" }))).toThrow("currency_mismatch_no_fx");
    expect(() => reviewSupplierLandedCosts(context, { ...cost, components: [component({ currency: "USD" })] })).toThrow("currency_mismatch_no_fx");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...advance, priorPayment: { ...advance.priorPayment, currency: "USD" } })).toThrow("currency_mismatch_no_fx");
    expect(() => reviewSupplierAdvanceAllocation(context, { ...advance, invoices: [{ ...advance.invoices[0], currency: "USD" }] })).toThrow("currency_mismatch_no_fx");
  });
  it("rejects negative or non-bigint money at runtime", () => {
    expect(() => reviewSupplierReturn(context, returnWithLine({ originalSupplierUnits: -1n }))).toThrow("invalid_units");
    expect(() => reviewSupplierReturn(context, returnWithLine({ originalSupplierUnits: 100 as unknown as bigint }))).toThrow("invalid_units");
  });
  it("is deterministic, does not mutate inputs, and cannot turn a calculation into approval", () => {
    const ret = returnInput(), cost = costInput(), advance = advanceInput();
    const before = structuredClone({ ret, cost, advance });
    const result = reviewSupplierReturn(context, ret);
    expect(reviewSupplierReturn(context, ret)).toEqual(result);
    expect(reviewSupplierLandedCosts(context, cost)).toEqual(reviewSupplierLandedCosts(context, cost));
    expect(reviewSupplierAdvanceAllocation(context, advance)).toEqual(reviewSupplierAdvanceAllocation(context, advance));
    expect({ ret, cost, advance }).toEqual(before);
    expect(Object.isFrozen(SUPPLIER_REVIEW_GATES)).toBe(true);
    assertClosed(result);
  });
});
