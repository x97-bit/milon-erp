import { z } from "zod";

/**
 * Stable contract for the external-maintenance customer account.
 *
 * This module is deliberately pure: it has no database, router, React, or
 * cryptographic dependency. The server is authoritative for every amount,
 * identity decision, preview revision, and receipt effect.
 */
export const MAINTENANCE_CUSTOMER_ACCOUNT_CONTRACT_VERSION = 1 as const;
export const MAINTENANCE_CUSTOMER_ACCOUNT_RECEIPT_METADATA_VERSION = 1 as const;
export const MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_PAGE_SIZE = 50 as const;
export const MAINTENANCE_CUSTOMER_ACCOUNT_MAX_DEVICE_PAGE_SIZE = 200 as const;
/** A complete group projection never silently scans an unbounded store history. */
export const MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_SOURCE_ROWS =
  10_000 as const;
/** One no-DDL receipt metadata payload must remain safely below MySQL TEXT capacity. */
export const MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT = 100 as const;

/** All current external-maintenance monetary values are whole IQD. */
export const maintenanceCustomerAccountAmountIqdSchema = z
  .number()
  .int()
  .min(0)
  .max(2_000_000_000);

const nonEmptyIdSchema = z.string().trim().min(1).max(64);
const requestIdSchema = z.string().uuid();
const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/i);
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoDateTimeSchema = z.string().datetime();

/** Reads only an already-proven receipt; never authorizes execution or retry. */
export const maintenanceCustomerAccountReceiptStatusInputSchema = z
  .object({
    operation: z.enum(["settlement", "debt_payment"]),
    requestId: requestIdSchema,
    /** Binds the lookup to the original account, allocations and amount. */
    previewRevision: revisionSchema,
  })
  .strict();

export const maintenanceCustomerAccountReceiptStatusOutputSchema = z
  .discriminatedUnion("status", [
    z.object({ status: z.literal("unconfirmed") }).strict(),
    z
      .object({
        status: z.literal("applied"),
        receiptId: nonEmptyIdSchema,
      })
      .strict(),
  ]);

/**
 * A projection key, not the database lock key. Store scope is always supplied
 * by authenticated server context and must never be supplied by the client.
 *
 * - profile: exact explicit saved-profile membership, independent of contact data.
 * - phone: legacy-only grouping; never includes profile-linked repairs.
 * - repair: an explicit one-repair key for a record with no usable phone. It
 *   intentionally prevents a name-only merge.
 */
export const maintenanceCustomerAccountKeySchema = z.discriminatedUnion(
  "kind",
  [
    z
      .object({
        kind: z.literal("profile"),
        customerProfileId: nonEmptyIdSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("phone"),
        normalizedPhone: z.string().regex(/^\d+$/).max(50),
      })
      .strict(),
    z
      .object({
        kind: z.literal("repair"),
        maintenanceId: nonEmptyIdSchema,
      })
      .strict(),
  ]
);

export const maintenanceCustomerAccountReviewReasonSchema = z.enum([
  "missing_phone_identity",
  "identity_confirmation_required",
  "ambiguous_or_unverified_customer_identity",
  "invalid_or_missing_amount",
  "unsupported_repair_status",
  "unlinked_credit_delivery",
  "missing_linked_debt",
  "linked_debt_not_receivable_iqd",
  "linked_debt_customer_identity_mismatch",
  "linked_debt_source_missing",
  "linked_debt_source_conflict",
  "debt_account_mixed_sources",
  "debt_account_has_legacy_opening",
  "debt_account_total_unreconciled",
  "debt_account_fractional_iqd_amount",
  "historical_payment_allocation_unknown",
  "receipt_metadata_invalid",
  "receipt_metadata_conflicts_with_ledger",
  "account_payment_not_collectible",
  "selection_contains_ineligible_repair",
  "selection_contains_unrelated_debt_account",
  "too_many_receipt_allocations",
  "linked_debt_view_not_permitted",
  "invoice_amounts_not_confirmed",
  "group_projection_limit_exceeded",
]);

export const maintenanceCustomerAccountReviewSchema = z
  .object({
    required: z.boolean(),
    reasons: z.array(maintenanceCustomerAccountReviewReasonSchema),
  })
  .strict();

export const maintenanceCustomerAccountCapabilitiesSchema = z
  .object({
    /** Includes only the maintenance data available to the caller. */
    canView: z.boolean(),
    /** False when debt-linked values are withheld by debt-view permission. */
    canViewLinkedDebt: z.boolean(),
    /** Existing completed repairs can be delivered using their original chain. */
    canSettleReady: z.boolean(),
    /** Requires both maintenance financial-delivery and debt-management authority. */
    canCollectDeliveredCredit: z.boolean(),
    /** A view-only, never-mutating statement/print snapshot can be requested. */
    canReadInvoice: z.boolean(),
  })
  .strict();

export const maintenanceCustomerAccountPaymentMethodSchema = z.enum([
  "cash",
  "card",
  "transfer",
]);

export const maintenanceCustomerAccountDeliveryPaymentMethodSchema = z.enum([
  "cash",
  "card",
  "credit",
]);

export const maintenanceCustomerAccountReceiptAllocationSchema =
  z.discriminatedUnion("target", [
    z
      .object({
        /** A repair target is allowed only when the server has an exact per-repair remaining amount. */
        target: z.literal("repair"),
        maintenanceId: nonEmptyIdSchema,
        debtId: nonEmptyIdSchema,
        amountIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
          value => value > 0
        ),
      })
      .strict(),
    z
      .object({
        /**
         * An account target is explicit account-level collection only. It is used
         * when a maintenance-only debt account has a known group balance but old,
         * unallocated payments make per-repair remaining amounts unknowable.
         */
        target: z.literal("debt_account"),
        debtId: nonEmptyIdSchema,
        amountIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
          value => value > 0
        ),
      })
      .strict(),
  ]);

export const maintenanceCustomerAccountReceiptAllocationEvidenceSchema = z
  .object({
    receiptId: nonEmptyIdSchema,
    requestId: requestIdSchema,
    debtPaymentId: nonEmptyIdSchema.nullable(),
    allocation: maintenanceCustomerAccountReceiptAllocationSchema,
    createdAt: isoDateTimeSchema,
  })
  .strict();

const maintenanceCustomerAccountDebtAccountOutputSchema = z
  .object({
    debtId: nonEmptyIdSchema,
    direction: z.literal("receivable"),
    currency: z.literal("IQD"),
    status: z.enum(["active", "paid", "overdue"]),
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    paidIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    remainingIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    maintenanceSourceTotalIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    nonMaintenanceSourceTotalIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    historicalUnallocatedPaymentIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    allocationState: z.enum([
      "exact_per_repair",
      "maintenance_group_aggregate_only",
      "mixed_or_unverifiable",
      "not_collectible",
    ]),
    confirmedMaintenanceGroupRemainingIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

export const maintenanceCustomerAccountDeviceSchema = z
  .object({
    maintenanceId: nonEmptyIdSchema,
    customerKey: maintenanceCustomerAccountKeySchema,
    customerName: z.string().min(1).max(255),
    customerPhone: z.string().nullable(),
    normalizedCustomerPhone: z.string().regex(/^\d+$/).nullable(),
    deviceModel: z.string().min(1).max(255),
    deviceImei: z.string().nullable(),
    issueDescription: z.string().nullable(),
    receivedDate: dateOnlySchema,
    completedDate: dateOnlySchema.nullable(),
    deliveredAt: isoDateTimeSchema.nullable(),
    status: z.enum([
      "received",
      "in_progress",
      "waiting_for_parts",
      "awaiting_approval",
      "qa_pending",
      "completed",
      "delivered",
      "cancelled",
    ]),
    /** The stored repair charge. Null explicitly means it was not safely readable. */
    chargeAmountIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Deposits are applied only when source part-request evidence is complete. */
    depositAppliedIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** The amount that original delivery would collect/create as receivable. */
    deliveryDueIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    originalPaymentMethod:
      maintenanceCustomerAccountDeliveryPaymentMethodSchema.nullable(),
    linkedDebtId: nonEmptyIdSchema.nullable(),
    sourceDebtTransactionId: nonEmptyIdSchema.nullable(),
    /** Explicit payment allocations received at original delivery, separately from later debt payments. */
    deliveryCollectedIqd: maintenanceCustomerAccountAmountIqdSchema.nullable().optional(),
    /** Credit source amount from the linked debt transaction, not inferred from the repair flag. */
    creditSourceAmountIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Null prevents assigning historical general debt payments to a device. */
    historicallyAllocatedPaidIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Null whenever historical allocation ambiguity prevents a safe per-device balance. */
    confirmedRemainingIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /**
     * The row's permitted financial action. `credit_account_aggregate_only`
     * deliberately does not authorize a selected-device payment.
     */
    financialState: z.enum([
      "ready_to_settle",
      "settled",
      "credit_collectible_exact",
      "credit_account_aggregate_only",
      "needs_review",
      "not_collectible",
    ]),
    receiptAllocations: z.array(
      maintenanceCustomerAccountReceiptAllocationEvidenceSchema
    ),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

export const maintenanceCustomerAccountTotalsSchema = z
  .object({
    currency: z.literal("IQD"),
    deviceCount: z.number().int().nonnegative(),
    readyToSettleDeviceCount: z.number().int().nonnegative(),
    deliveredCreditDeviceCount: z.number().int().nonnegative(),
    settledDeviceCount: z.number().int().nonnegative(),
    reviewDeviceCount: z.number().int().nonnegative(),
    /** Total stored repair charge only if every included line has a known charge. */
    serviceTotalIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Full paid statement amount, including proven deposits and debt payments; never cash-only. */
    statementPaidIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Full remaining statement amount for the selected billed repairs, computed by the server. */
    statementRemainingIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Total already settled as delivered cash/card only if fully known. */
    settledIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Total collectable by the original delivery flow for completed devices. */
    readyToSettleIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Total source-backed credit repair amount only if every credit source is proven. */
    creditChargedIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Exact device-attributed paid amount; null if any historical allocation is unknown. */
    creditPaidAllocatedIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Sum of exact per-device credit remaining; null if any device is ambiguous. */
    creditRemainingExactIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Known maintenance-only account balance even where individual rows are unknown. */
    creditRemainingGroupAggregateIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /**
     * Amount eligible for the selected `pay all remaining` operation. It is null
     * rather than zero whenever review is required or a linked debt is hidden.
     */
    allRemainingCollectibleIqd:
      maintenanceCustomerAccountAmountIqdSchema.nullable(),
    /** Amount that cannot be represented as confirmed paid/remaining. */
    unconfirmedIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
  })
  .strict();

export const maintenanceCustomerAccountGroupSummarySchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    displayName: z.string().min(1).max(255),
    profileCode: z.string().min(1).max(64).optional(),
    displayPhone: z.string().nullable(),
    totals: maintenanceCustomerAccountTotalsSchema,
    review: maintenanceCustomerAccountReviewSchema,
    capabilities: maintenanceCustomerAccountCapabilitiesSchema,
    /** Server-computed SHA-256 of the financial projection, not client money. */
    projectionRevision: revisionSchema,
  })
  .strict();

export const maintenanceCustomerAccountListInputSchema = z
  .object({
    /** Opaque server cursor over customer groups, never a repair-row offset. */
    cursor: z.string().min(1).max(512).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_GROUP_PAGE_SIZE)
      .default(25),
    search: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const maintenanceCustomerAccountListOutputSchema = z
  .object({
    items: z.array(maintenanceCustomerAccountGroupSummarySchema),
    nextCursor: z.string().nullable(),
    /** True only when all matching group summaries have been returned. */
    complete: z.boolean(),
  })
  .strict();

export const maintenanceCustomerAccountGetInputSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    /** Opaque cursor over device rows inside this one complete server-side group. */
    deviceCursor: z.string().min(1).max(512).optional(),
    deviceLimit: z
      .number()
      .int()
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_DEVICE_PAGE_SIZE)
      .default(50),
  })
  .strict();

export const maintenanceCustomerAccountGetOutputSchema = z
  .object({
    account: maintenanceCustomerAccountGroupSummarySchema
      .extend({
        customerNameVariants: z.array(z.string().min(1).max(255)),
        debtAccounts: z.array(
          maintenanceCustomerAccountDebtAccountOutputSchema
        ),
      })
      .strict(),
    /** Page membership belongs to the account; aggregate fields always cover its complete group. */
    devices: z.array(maintenanceCustomerAccountDeviceSchema),
    nextDeviceCursor: z.string().nullable(),
    devicesComplete: z.boolean(),
  })
  .strict();

const settlementSelectionSchema = z.discriminatedUnion("selectionMode", [
  z
    .object({
      selectionMode: z.literal("selected"),
      maintenanceIds: z
        .array(nonEmptyIdSchema)
        .min(1)
        .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
    })
    .strict(),
  z
    .object({
      /** All currently eligible `completed` repairs in this exact customer key. */
      selectionMode: z.literal("all_remaining"),
      maintenanceIds: z
        .array(nonEmptyIdSchema)
        .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT)
        .default([]),
    })
    .strict(),
]);

const settlementIdentityFields = {
  customerKey: maintenanceCustomerAccountKeySchema,
  paymentMethod: maintenanceCustomerAccountDeliveryPaymentMethodSchema,
  /** Explicit acknowledgement is mandatory for the no-phone, selected-repair key. */
  confirmSelectedRepairWithoutPhone: z.boolean().default(false),
  /** Only permitted when paymentMethod is credit; server revalidates source identity. */
  existingDebtId: nonEmptyIdSchema.optional(),
};

export const maintenanceCustomerAccountSettlementPreviewInputSchema = z
  .discriminatedUnion("selectionMode", [
    settlementSelectionSchema.options[0].extend(settlementIdentityFields),
    settlementSelectionSchema.options[1].extend(settlementIdentityFields),
  ])
  .superRefine((value, issue) => {
    if (
      value.selectionMode === "all_remaining" &&
      value.maintenanceIds.length > 0
    ) {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maintenanceIds"],
        message: "All-remaining preview derives IDs on the server",
      });
    }
    if (value.existingDebtId && value.paymentMethod !== "credit") {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["existingDebtId"],
        message: "existingDebtId is valid only for credit settlement",
      });
    }
    if (
      value.customerKey.kind === "repair" &&
      !value.confirmSelectedRepairWithoutPhone
    ) {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmSelectedRepairWithoutPhone"],
        message: "Explicit no-phone repair confirmation is required",
      });
    }
  });

export const maintenanceCustomerAccountSettlementAllocationSchema = z
  .object({
    maintenanceId: nonEmptyIdSchema,
    amountIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    /** Credit creates or increases this account; cash/card rows retain null. */
    debtId: nonEmptyIdSchema.nullable(),
  })
  .strict();

export const maintenanceCustomerAccountSettlementPlanSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    selectionMode: z.enum(["selected", "all_remaining"]),
    paymentMethod: maintenanceCustomerAccountDeliveryPaymentMethodSchema,
    existingDebtId: nonEmptyIdSchema.nullable(),
    maintenanceIds: z
      .array(nonEmptyIdSchema)
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
    allocations: z
      .array(maintenanceCustomerAccountSettlementAllocationSchema)
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

export const maintenanceCustomerAccountSettlementPreviewOutputSchema = z
  .object({
    plan: maintenanceCustomerAccountSettlementPlanSchema,
    /** Must be echoed verbatim by executeSettlement; recomputed under server locks. */
    previewRevision: revisionSchema,
  })
  .strict();

export const maintenanceCustomerAccountExecuteSettlementInputSchema = z
  .object({
    requestId: requestIdSchema,
    previewRevision: revisionSchema,
    plan: maintenanceCustomerAccountSettlementPlanSchema,
    /** The acknowledgement travels with execution because it is immutable request data. */
    confirmSelectedRepairWithoutPhone: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, issue) => {
    if (
      value.plan.customerKey.kind === "repair" &&
      !value.confirmSelectedRepairWithoutPhone
    ) {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmSelectedRepairWithoutPhone"],
        message: "Explicit no-phone repair confirmation is required",
      });
    }
  });

export const maintenanceCustomerAccountSettlementReceiptSchema = z
  .object({
    receiptId: nonEmptyIdSchema,
    requestId: requestIdSchema,
    kind: z.literal("ready_settlement"),
    customerKey: maintenanceCustomerAccountKeySchema,
    paymentMethod: maintenanceCustomerAccountDeliveryPaymentMethodSchema,
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    allocations: z
      .array(maintenanceCustomerAccountSettlementAllocationSchema)
      .min(1),
    /** One shared cash movement for cash, otherwise null. */
    cashTransactionId: nonEmptyIdSchema.nullable(),
    /** One shared journal entry for a cash/card grouped settlement, otherwise null for credit. */
    journalEntryId: nonEmptyIdSchema.nullable(),
    debtTransactionIds: z.array(nonEmptyIdSchema),
    alreadyApplied: z.boolean(),
  })
  .strict();

/** A selected collection source; the server derives the monetary allocation. */
export const maintenanceCustomerAccountDebtPaymentTargetSchema =
  z.discriminatedUnion("target", [
    z
      .object({
        /** Permitted only when this delivered credit repair has an exact proven remaining amount. */
        target: z.literal("repair"),
        maintenanceId: nonEmptyIdSchema,
      })
      .strict(),
    z
      .object({
        /** Explicit maintenance-only account aggregate, never a per-device payment claim. */
        target: z.literal("debt_account"),
        debtId: nonEmptyIdSchema,
      })
      .strict(),
  ]);

const selectedDebtPaymentSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    selectionMode: z.literal("selected"),
    paymentMethod: maintenanceCustomerAccountPaymentMethodSchema,
    confirmSelectedRepairWithoutPhone: z.boolean().default(false),
    targets: z
      .array(maintenanceCustomerAccountDebtPaymentTargetSchema)
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
  })
  .strict();

const allRemainingDebtPaymentSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    selectionMode: z.literal("all_remaining"),
    paymentMethod: maintenanceCustomerAccountPaymentMethodSchema,
    confirmSelectedRepairWithoutPhone: z.boolean().default(false),
    /** The preview derives all canonical allocations from the complete group. */
    targets: z
      .array(maintenanceCustomerAccountDebtPaymentTargetSchema)
      .max(0)
      .default([]),
  })
  .strict();

export const maintenanceCustomerAccountDebtPaymentPreviewInputSchema = z
  .discriminatedUnion("selectionMode", [
    selectedDebtPaymentSchema,
    allRemainingDebtPaymentSchema,
  ])
  .superRefine((value, issue) => {
    if (
      value.customerKey.kind === "repair" &&
      !value.confirmSelectedRepairWithoutPhone
    ) {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmSelectedRepairWithoutPhone"],
        message: "Explicit no-phone repair confirmation is required",
      });
    }
  });

export const maintenanceCustomerAccountDebtPaymentPlanSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    selectionMode: z.enum(["selected", "all_remaining"]),
    paymentMethod: maintenanceCustomerAccountPaymentMethodSchema,
    allocations: z
      .array(maintenanceCustomerAccountReceiptAllocationSchema)
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

export const maintenanceCustomerAccountDebtPaymentPreviewOutputSchema = z
  .object({
    plan: maintenanceCustomerAccountDebtPaymentPlanSchema,
    /** Must be echoed verbatim by executeDebtPayment; recomputed after all locks. */
    previewRevision: revisionSchema,
  })
  .strict();

export const maintenanceCustomerAccountExecuteDebtPaymentInputSchema = z
  .object({
    requestId: requestIdSchema,
    previewRevision: revisionSchema,
    plan: maintenanceCustomerAccountDebtPaymentPlanSchema,
    /** The acknowledgement travels with execution because it is part of the immutable request payload. */
    confirmSelectedRepairWithoutPhone: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, issue) => {
    if (
      value.plan.customerKey.kind === "repair" &&
      !value.confirmSelectedRepairWithoutPhone
    ) {
      issue.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmSelectedRepairWithoutPhone"],
        message: "Explicit no-phone repair confirmation is required",
      });
    }
  });

export const maintenanceCustomerAccountDebtPaymentReceiptSchema = z
  .object({
    receiptId: nonEmptyIdSchema,
    requestId: requestIdSchema,
    kind: z.literal("delivered_credit_collection"),
    customerKey: maintenanceCustomerAccountKeySchema,
    paymentMethod: maintenanceCustomerAccountPaymentMethodSchema,
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    allocations: z
      .array(maintenanceCustomerAccountReceiptAllocationSchema)
      .min(1),
    /** One payment row exists per touched debt account; this is still one customer receipt. */
    debtPayments: z
      .array(
        z
          .object({
            debtId: nonEmptyIdSchema,
            debtPaymentId: nonEmptyIdSchema,
            amountIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
              value => value > 0
            ),
          })
          .strict()
      )
      .min(1),
    /** Exactly one cash movement for cash; cards/transfers never insert a till row. */
    cashTransactionId: nonEmptyIdSchema.nullable(),
    /** Exactly one journal entry for the full collection. */
    journalEntryId: nonEmptyIdSchema,
    alreadyApplied: z.boolean(),
  })
  .strict();

export const maintenanceCustomerAccountInvoiceInputSchema = z
  .object({
    customerKey: maintenanceCustomerAccountKeySchema,
    /** Optional explicit invoice membership; source totals and review are rebuilt for this selection. */
    maintenanceIds: z
      .array(nonEmptyIdSchema)
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT)
      .optional(),
    /** Optional existing receipt to identify a current-payment line; it never creates a receipt. */
    receiptId: nonEmptyIdSchema.optional(),
    /** Opaque cursor over statement lines, not over the main repair list. */
    lineCursor: z.string().min(1).max(512).optional(),
    lineLimit: z
      .number()
      .int()
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_DEVICE_PAGE_SIZE)
      .default(100),
    /** Later pages must echo the first page revision or fail stale; the route never writes. */
    snapshotRevision: revisionSchema.optional(),
  })
  .strict();

export const maintenanceCustomerAccountInvoiceLineSchema = z
  .object({
    maintenanceId: nonEmptyIdSchema,
    deviceModel: z.string().min(1).max(255),
    receivedDate: dateOnlySchema,
    deliveredAt: isoDateTimeSchema.nullable(),
    status: z.string(),
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    paidIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    remainingIqd: maintenanceCustomerAccountAmountIqdSchema.nullable(),
    amountState: z.enum([
      "exact",
      "group_aggregate_only",
      "needs_review",
      "not_applicable",
    ]),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

export const maintenanceCustomerAccountInvoiceOutputSchema = z
  .object({
    documentKind: z.literal("maintenance_customer_account_statement"),
    reference: nonEmptyIdSchema,
    issuedAt: isoDateTimeSchema,
    customerKey: maintenanceCustomerAccountKeySchema,
    customerName: z.string().min(1).max(255),
    customerPhone: z.string().nullable(),
    currency: z.literal("IQD"),
    lines: z.array(maintenanceCustomerAccountInvoiceLineSchema),
    nextLineCursor: z.string().nullable(),
    linesComplete: z.boolean(),
    /** Stable across all pages only while the source projection has not changed. */
    snapshotRevision: revisionSchema,
    totals: maintenanceCustomerAccountTotalsSchema,
    currentReceipt: z
      .union([
        maintenanceCustomerAccountSettlementReceiptSchema,
        maintenanceCustomerAccountDebtPaymentReceiptSchema,
      ])
      .nullable(),
    review: maintenanceCustomerAccountReviewSchema,
  })
  .strict();

/** Exact normalized payload persisted with a request ID for retry comparison. */
export const maintenanceCustomerAccountReceiptRequestPayloadSchema =
  z.discriminatedUnion("operation", [
    z
      .object({
        operation: z.literal("settlement"),
        previewRevision: revisionSchema,
        plan: maintenanceCustomerAccountSettlementPlanSchema,
        confirmSelectedRepairWithoutPhone: z.boolean(),
      })
      .strict(),
    z
      .object({
        operation: z.literal("debt_payment"),
        previewRevision: revisionSchema,
        plan: maintenanceCustomerAccountDebtPaymentPlanSchema,
        confirmSelectedRepairWithoutPhone: z.boolean(),
      })
      .strict(),
  ]);

/** Typed, versioned metadata accepted as authoritative receipt-allocation evidence. */
export const maintenanceCustomerAccountReceiptMetadataSchema = z
  .object({
    schema: z.literal("maintenance_customer_receipt"),
    version: z.literal(MAINTENANCE_CUSTOMER_ACCOUNT_RECEIPT_METADATA_VERSION),
    receiptId: nonEmptyIdSchema,
    requestId: requestIdSchema,
    kind: z.enum(["ready_settlement", "delivered_credit_collection"]),
    customerKey: maintenanceCustomerAccountKeySchema,
    /** The canonical, typed retry input (excluding outer requestId, which is already above). */
    requestPayload: maintenanceCustomerAccountReceiptRequestPayloadSchema,
    /** SHA-256 of the normalized complete execute request; used only for retry equality. */
    requestPayloadHash: revisionSchema,
    /** Fresh server projection used to reject a first stale execution. */
    projectionRevisionAtWrite: revisionSchema,
    anchorMaintenanceId: nonEmptyIdSchema,
    totalIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
      value => value > 0
    ),
    paymentMethod: z.enum(["cash", "card", "transfer", "credit"]),
    allocations: z
      .array(
        z.union([
          maintenanceCustomerAccountSettlementAllocationSchema,
          maintenanceCustomerAccountReceiptAllocationSchema,
        ])
      )
      .min(1)
      .max(MAINTENANCE_CUSTOMER_ACCOUNT_MAX_ALLOCATION_COUNT),
    cashTransactionId: nonEmptyIdSchema.nullable(),
    journalEntryId: nonEmptyIdSchema.nullable(),
    debtTransactionIds: z.array(nonEmptyIdSchema),
    debtPayments: z.array(
      z
        .object({
          debtId: nonEmptyIdSchema,
          debtPaymentId: nonEmptyIdSchema,
          amountIqd: maintenanceCustomerAccountAmountIqdSchema.refine(
            value => value > 0
          ),
        })
        .strict()
    ),
  })
  .strict();

export type MaintenanceCustomerAccountKey = z.infer<
  typeof maintenanceCustomerAccountKeySchema
>;
export type MaintenanceCustomerAccountReviewReason = z.infer<
  typeof maintenanceCustomerAccountReviewReasonSchema
>;
export type MaintenanceCustomerAccountReview = z.infer<
  typeof maintenanceCustomerAccountReviewSchema
>;
export type MaintenanceCustomerAccountCapabilities = z.infer<
  typeof maintenanceCustomerAccountCapabilitiesSchema
>;
export type MaintenanceCustomerAccountReceiptAllocation = z.infer<
  typeof maintenanceCustomerAccountReceiptAllocationSchema
>;
export type MaintenanceCustomerAccountReceiptAllocationEvidence = z.infer<
  typeof maintenanceCustomerAccountReceiptAllocationEvidenceSchema
>;
export type MaintenanceCustomerAccountDebtAccount = z.infer<
  typeof maintenanceCustomerAccountDebtAccountOutputSchema
>;
export type MaintenanceCustomerAccountDevice = z.infer<
  typeof maintenanceCustomerAccountDeviceSchema
>;
export type MaintenanceCustomerAccountTotals = z.infer<
  typeof maintenanceCustomerAccountTotalsSchema
>;
export type MaintenanceCustomerAccountGroupSummary = z.infer<
  typeof maintenanceCustomerAccountGroupSummarySchema
>;
export type MaintenanceCustomerAccountListInput = z.infer<
  typeof maintenanceCustomerAccountListInputSchema
>;
export type MaintenanceCustomerAccountListOutput = z.infer<
  typeof maintenanceCustomerAccountListOutputSchema
>;
export type MaintenanceCustomerAccountGetInput = z.infer<
  typeof maintenanceCustomerAccountGetInputSchema
>;
export type MaintenanceCustomerAccountGetOutput = z.infer<
  typeof maintenanceCustomerAccountGetOutputSchema
>;
export type MaintenanceCustomerAccountSettlementPreviewInput = z.infer<
  typeof maintenanceCustomerAccountSettlementPreviewInputSchema
>;
export type MaintenanceCustomerAccountSettlementPlan = z.infer<
  typeof maintenanceCustomerAccountSettlementPlanSchema
>;
export type MaintenanceCustomerAccountSettlementPreviewOutput = z.infer<
  typeof maintenanceCustomerAccountSettlementPreviewOutputSchema
>;
export type MaintenanceCustomerAccountExecuteSettlementInput = z.infer<
  typeof maintenanceCustomerAccountExecuteSettlementInputSchema
>;
export type MaintenanceCustomerAccountSettlementReceipt = z.infer<
  typeof maintenanceCustomerAccountSettlementReceiptSchema
>;
export type MaintenanceCustomerAccountDebtPaymentPreviewInput = z.infer<
  typeof maintenanceCustomerAccountDebtPaymentPreviewInputSchema
>;
export type MaintenanceCustomerAccountDebtPaymentPlan = z.infer<
  typeof maintenanceCustomerAccountDebtPaymentPlanSchema
>;
export type MaintenanceCustomerAccountDebtPaymentPreviewOutput = z.infer<
  typeof maintenanceCustomerAccountDebtPaymentPreviewOutputSchema
>;
export type MaintenanceCustomerAccountExecuteDebtPaymentInput = z.infer<
  typeof maintenanceCustomerAccountExecuteDebtPaymentInputSchema
>;
export type MaintenanceCustomerAccountDebtPaymentReceipt = z.infer<
  typeof maintenanceCustomerAccountDebtPaymentReceiptSchema
>;
export type MaintenanceCustomerAccountInvoiceInput = z.infer<
  typeof maintenanceCustomerAccountInvoiceInputSchema
>;
export type MaintenanceCustomerAccountInvoiceOutput = z.infer<
  typeof maintenanceCustomerAccountInvoiceOutputSchema
>;
export type MaintenanceCustomerAccountReceiptMetadata = z.infer<
  typeof maintenanceCustomerAccountReceiptMetadataSchema
>;
export type MaintenanceCustomerAccountReceiptStatusInput = z.infer<
  typeof maintenanceCustomerAccountReceiptStatusInputSchema
>;
export type MaintenanceCustomerAccountReceiptStatusOutput = z.infer<
  typeof maintenanceCustomerAccountReceiptStatusOutputSchema
>;
