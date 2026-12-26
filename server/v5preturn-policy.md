# XM-07-06/07/08 proportional supplier return development policy

This is an explicitly selected development/test policy, not a production activation or a relaxation of the default return guard. The purchase-screen supplier-return operation offers `proportional-nonrecoverable-freight-v1`. It is usable only when `NODE_ENV` is `development` or `test`, the exact store has both `preturn` and `freight` in `XM_V2_DEVELOPMENT_GRANTS`, and `XM_V5_PRETURN_DEVELOPMENT_POLICIES` maps that exact store to the exact policy name. Example (synthetic store only):

```text
XM_V2_DEVELOPMENT_GRANTS={"synthetic-store":["preturn","freight","advances"]}
XM_V5_PRETURN_DEVELOPMENT_POLICIES={"synthetic-store":"proportional-nonrecoverable-freight-v1"}
```

Missing, malformed, wildcard, boolean or foreign-store configuration refuses the policy. Configuration is rechecked on return reversal. `original-cost-v1` retains the existing active-freight refusal. No database schema changes are required: policy evidence is stored in the existing return snapshot and ordinary dated accrual expenses and return account entries.

## Eligible evidence

Only IQD receipts with one original inventory identity, one active freight allocation, no purchase correction and exact representable integer per-unit cost are accepted. Freight components, allocation totals, liabilities, original receipt movement, supplier/store/currency/serial identity and current inventory cost must reconcile. Supplier discounts reduce recoverable supplier value. Capitalized charges payable to the same supplier are recoverable from that supplier. Capitalized independent third-party charges are non-recoverable under this policy. Supplier expense-only components require a separate policy and are refused.

Original quantity must reconcile to physical stock, prior posted returns and evidenced net sold quantity. Reservations, maintenance, missing or changed evidence, merged sources, stale snapshots, excessive returns, unallocated payment history, currency mismatch and financial capacity/date restrictions remain rejected. Full returns still require all remaining original stock to be eligible. Historical sale costs are read from saved sale-item cost snapshots, never recalculated. Expense-only acquisition costs remain previously consumed costs, never reallocated to stock.

## Exact required example

A 10-unit purchase at 200,000 IQD has product cost 2,000,000. A 50,000 supplier discount and 100,000 capitalized third-party freight yield inventory acquisition value 2,050,000, supplier obligation 1,950,000 and independent carrier obligation 100,000. Existing advance allocation of 300,000 creates no new cash; an additional 500,000 payment leaves supplier payable 1,150,000.

A return of two units recovers supplier cost 390,000, removes acquisition value 410,000, recognizes 20,000 of non-recoverable freight as an accrual expense, and leaves inventory value 1,640,000. If entirely reducing payable, supplier payable becomes 760,000. The carrier obligation remains 100,000: no refund, liability reduction or cash movement is inferred from the goods return. The UI shows supplier recovery, supplier freight, zero third-party recovery, non-recoverable freight, remaining stock, previous expenses and preserved historical sold cost before confirmation.

Return postings debit the selected supplier-payable/cash/bank/future-credit settlement for 390,000, debit non-recoverable freight for 20,000, and credit inventory for 410,000. Return reversal verifies the saved and live cost policy, original inventory movement, journal/account entries and non-recoverable accrual expense, then appends exact offsets. It restores 10 units / 2,050,000 acquisition value and 1,150,000 supplier payable without changing the carrier obligation or original receipt. Existing cash/bank funding and credit-allocation dependencies remain mandatory.

## Verification and limitations

Synthetic tests exercise the actual return router, the actual advances service, the purchase-screen return component and pure financial evidence checks; memory executors are not SQL isolation/concurrency evidence. The parent-provided harness `scripts/remediation/v2/v5purchase.mts` uses actual router callers and the harness's independent SQL observer for the full required example, exact replay and return reversal. The implementation subagent does not execute SQL, restoration, browser, deploy or production activation. The parent must run this harness against independently restored synthetic databases and verify application-native screens, aggregate legacy reporting and SQL transaction/isolation behavior. The legacy supplier-statement module is untouched; the supplier-advance statement adds read-only source-backed commercial adjustments to its own view.
