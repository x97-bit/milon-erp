import { describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import type { MaintenanceCustomerAccountReceiptMetadata } from "../shared/maintenanceCustomerAccount";

vi.mock("./infrastructure/redis", () => ({
  getRedis: () => ({ ping: async () => "PONG" }),
}));
vi.mock("./db", () => ({ db: {}, schema: {} }));

import {
  sha256,
  validateCustomerAccountReceiptProvenance,
  type ReceiptProvenanceInput,
  type ReceiptProvenanceSources,
} from "./maintenanceCustomerAccountProjection";

const storeId = "store-provenance";
const otherStoreId = "foreign-store";
const customerKey = { kind: "phone" as const, normalizedPhone: "07701234567" };
const requestIds = {
  cash: "11111111-1111-4111-8111-111111111111",
  card: "22222222-2222-4222-8222-222222222222",
  credit: "33333333-3333-4333-8333-333333333333",
  collection: "44444444-4444-4444-8444-444444444444",
};

function receiptId(requestId: string) {
  return `mca-receipt-${sha256(`${storeId}\0${requestId}`).slice(0, 52)}`;
}

function simpleSnapshot(amount: number) {
  return JSON.stringify(
    createSimpleMaintenanceSnapshot({
      partSource: "none",
      quantity: 1,
      partCharge: 0,
      laborCharge: amount,
      actualPartCost: null,
      actualLaborCost: 0,
      chargeAmount: amount,
    })
  );
}

function repair(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    storeId,
    customerName: "زبون الإثبات",
    customerPhone: "07701234567",
    deviceModel: `جهاز ${id}`,
    deviceImei: null,
    issueDescription: null,
    receivedDate: "2026-10-01",
    completedDate: "2026-10-02",
    deliveredAt: new Date("2026-10-02T10:00:00.000Z"),
    status: "delivered",
    qaStatus: "not_started",
    chargeAmount: 10_000,
    paymentMethod: "cash",
    linkedDebtId: null,
    cashTransactionId: "cash-cash",
    journalEntryId: "journal-cash",
    workflowTemplateSnapshot: simpleSnapshot(10_000),
    createdAt: new Date("2026-10-01T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function debt(id = "debt-credit", overrides: Record<string, unknown> = {}) {
  return {
    id,
    storeId,
    userId: "user-a",
    customerName: "زبون الإثبات",
    customerPhone: "07701234567",
    description: null,
    direction: "receivable",
    currency: "IQD",
    totalAmount: "10000.00",
    paidAmount: "10000.00",
    remainingAmount: "0.00",
    legacyOpeningTotalAmount: null,
    dueDate: null,
    status: "paid",
    notes: null,
    createdAt: new Date("2026-10-02T10:00:00.000Z"),
    updatedAt: new Date("2026-10-03T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function cash(
  id: string,
  receipt: string,
  type: "maintenance_collection" | "debt_collection",
  amount = 10_000,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    storeId,
    sessionId: "till-a",
    userId: "user-a",
    employeeId: null,
    transactionType: type,
    direction: "in",
    amountIQD: amount,
    amountUSD: "0.00",
    currency: "IQD",
    referenceType: "maintenance_customer_receipt",
    referenceId: receipt,
    description: "تحصيل",
    notes: null,
    createdAt: new Date("2026-10-03T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function journal(
  id: string,
  receipt: string,
  type: "maintenance" | "debt_collection",
  amount = 10_000,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    storeId,
    userId: "user-a",
    employeeId: null,
    sequenceNumber: 1,
    entryDate: "2026-10-03",
    entryType: type,
    description: "قيد إثبات",
    debitAmountIQD: amount,
    creditAmountIQD: 0,
    debitAmountUSD: "0.00",
    creditAmountUSD: "0.00",
    referenceType: "maintenance_customer_receipt",
    referenceId: receipt,
    relatedParty: "زبون الإثبات",
    createdAt: new Date("2026-10-03T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function transaction(
  id: string,
  debtId: string,
  maintenanceId: string,
  receipt: string,
  amount = 10_000,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    debtId,
    type: "purchase",
    amount: `${amount}.00`,
    description: "تسليم صيانة",
    transactionDate: "2026-10-02",
    saleId: null,
    externalMaintenanceId: maintenanceId,
    notes: `إيصال حساب عميل ${receipt}`,
    createdAt: new Date("2026-10-02T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function payment(
  id: string,
  debtId: string,
  receipt: string,
  method: "cash" | "card" | "transfer" = "cash",
  amount = 10_000,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    debtId,
    amount: `${amount}.00`,
    paymentDate: "2026-10-03",
    paymentMethod: method,
    notes: `إيصال حساب عميل ${receipt}`,
    createdAt: new Date("2026-10-03T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function readyMetadata(
  method: "cash" | "card" | "credit",
  requestId: string,
  repairId: string,
  options: { debtId?: string | null; amount?: number } = {}
): MaintenanceCustomerAccountReceiptMetadata {
  const id = receiptId(requestId);
  const amount = options.amount ?? 10_000;
  const allocation = {
    maintenanceId: repairId,
    amountIqd: amount,
    debtId: method === "credit" ? options.debtId || "debt-credit" : null,
  };
  const plan = {
    customerKey,
    selectionMode: "selected" as const,
    paymentMethod: method,
    existingDebtId:
      method === "credit" ? options.debtId || "debt-credit" : null,
    maintenanceIds: [repairId],
    allocations: [
      {
        ...allocation,
        debtId: method === "credit" ? options.debtId || "debt-credit" : null,
      },
    ],
    totalIqd: amount,
    review: { required: false, reasons: [] },
  };
  const requestPayload = {
    operation: "settlement" as const,
    previewRevision: "a".repeat(64),
    plan,
    confirmSelectedRepairWithoutPhone: false,
  };
  return {
    schema: "maintenance_customer_receipt",
    version: 1,
    receiptId: id,
    requestId,
    kind: "ready_settlement",
    customerKey,
    requestPayload,
    requestPayloadHash: sha256({ requestId, requestPayload }),
    projectionRevisionAtWrite: "b".repeat(64),
    anchorMaintenanceId: repairId,
    totalIqd: amount,
    paymentMethod: method,
    allocations: [allocation],
    cashTransactionId: method === "cash" ? "cash-cash" : null,
    journalEntryId:
      method === "cash" || method === "card" ? `journal-${method}` : null,
    debtTransactionIds: method === "credit" ? ["transaction-credit"] : [],
    debtPayments: [],
  };
}

function collectionMetadata(
  method: "cash" | "card" | "transfer",
  requestId = requestIds.collection,
  repairId = "repair-credit"
): MaintenanceCustomerAccountReceiptMetadata {
  const id = receiptId(requestId);
  const allocation = {
    target: "repair" as const,
    maintenanceId: repairId,
    debtId: "debt-credit",
    amountIqd: 10_000,
  };
  const plan = {
    customerKey,
    selectionMode: "selected" as const,
    paymentMethod: method,
    allocations: [allocation],
    totalIqd: 10_000,
    review: { required: false, reasons: [] },
  };
  const requestPayload = {
    operation: "debt_payment" as const,
    previewRevision: "c".repeat(64),
    plan,
    confirmSelectedRepairWithoutPhone: false,
  };
  return {
    schema: "maintenance_customer_receipt",
    version: 1,
    receiptId: id,
    requestId,
    kind: "delivered_credit_collection",
    customerKey,
    requestPayload,
    requestPayloadHash: sha256({ requestId, requestPayload }),
    projectionRevisionAtWrite: "d".repeat(64),
    anchorMaintenanceId: repairId,
    totalIqd: 10_000,
    paymentMethod: method,
    allocations: [allocation],
    cashTransactionId: method === "cash" ? "cash-collection" : null,
    journalEntryId: "journal-collection",
    debtTransactionIds: [],
    debtPayments: [
      {
        debtId: "debt-credit",
        debtPaymentId: "payment-collection",
        amountIqd: 10_000,
      },
    ],
  };
}

function event(
  metadata: MaintenanceCustomerAccountReceiptMetadata,
  overrides: Record<string, unknown> = {}
) {
  return {
    id: metadata.receiptId,
    storeId,
    maintenanceType: "external",
    maintenanceId: metadata.anchorMaintenanceId,
    eventType: "customer_account_receipt",
    fromStatus: null,
    toStatus: null,
    reason: null,
    metadata: JSON.stringify(metadata),
    performedByUserId: "user-a",
    performedByEmployeeId: null,
    createdAt: new Date("2026-10-03T10:00:00.000Z"),
    ...overrides,
  } as any;
}

function input(
  metadata: MaintenanceCustomerAccountReceiptMetadata,
  sources: Partial<ReceiptProvenanceSources>,
  eventOverrides: Record<string, unknown> = {}
): ReceiptProvenanceInput {
  return {
    storeId,
    customerKey,
    event: event(metadata, eventOverrides),
    sources: {
      repairs: [],
      parts: [],
      debts: [],
      debtTransactions: [],
      debtPayments: [],
      receiptEvents: [],
      cashTransactions: [],
      journalEntries: [],
      ...sources,
    } as ReceiptProvenanceSources,
  };
}

function expectValid(candidate: ReceiptProvenanceInput) {
  const result = validateCustomerAccountReceiptProvenance(candidate);
  expect(result.reason).toBeNull();
  expect(result.metadata?.receiptId).toBe(candidate.event.id);
}

function expectConflict(candidate: ReceiptProvenanceInput) {
  const result = validateCustomerAccountReceiptProvenance(candidate);
  expect(result.metadata).toBeNull();
  expect(result.reason).toBe("receipt_metadata_conflicts_with_ledger");
}

describe("maintenance customer receipt provenance", () => {
  it("accepts a source-backed ready cash receipt", () => {
    const metadata = readyMetadata("cash", requestIds.cash, "repair-cash");
    expectValid(
      input(metadata, {
        repairs: [repair("repair-cash")],
        cashTransactions: [
          cash("cash-cash", metadata.receiptId, "maintenance_collection"),
        ],
        journalEntries: [
          journal("journal-cash", metadata.receiptId, "maintenance"),
        ],
      })
    );
  });

  it("accepts a source-backed ready card receipt with no till effect", () => {
    const metadata = readyMetadata("card", requestIds.card, "repair-card");
    expectValid(
      input(metadata, {
        repairs: [
          repair("repair-card", {
            paymentMethod: "card",
            cashTransactionId: null,
            journalEntryId: "journal-card",
          }),
        ],
        journalEntries: [
          journal("journal-card", metadata.receiptId, "maintenance"),
        ],
      })
    );
  });

  it("accepts a ready credit receipt only with its exact owned debt source", () => {
    const metadata = readyMetadata(
      "credit",
      requestIds.credit,
      "repair-credit"
    );
    expectValid(
      input(metadata, {
        repairs: [
          repair("repair-credit", {
            paymentMethod: "credit",
            linkedDebtId: "debt-credit",
            cashTransactionId: null,
            journalEntryId: null,
          }),
        ],
        debts: [debt()],
        debtTransactions: [
          transaction(
            "transaction-credit",
            "debt-credit",
            "repair-credit",
            metadata.receiptId
          ),
        ],
      })
    );
  });

  it("a legacy repair receipt cannot adopt a saved-profile debtor sharing its phone", () => {
    const metadata = readyMetadata("credit", requestIds.credit, "repair-credit");
    expectConflict(input(metadata, {
      repairs: [repair("repair-credit", { paymentMethod: "credit", linkedDebtId: "debt-credit", cashTransactionId: null, journalEntryId: null })],
      debts: [debt("debt-credit", { customerProfileId: "profile-other" })],
      debtTransactions: [transaction("transaction-credit", "debt-credit", "repair-credit", metadata.receiptId)],
    }));
  });

  it("accepts a historical credit collection even after the debt has later reached zero", () => {
    const metadata = collectionMetadata("cash");
    expectValid(
      input(metadata, {
        repairs: [
          repair("repair-credit", {
            paymentMethod: "credit",
            linkedDebtId: "debt-credit",
            cashTransactionId: null,
            journalEntryId: null,
          }),
        ],
        debts: [
          debt("debt-credit", {
            totalAmount: "10000.00",
            paidAmount: "10000.00",
            remainingAmount: "0.00",
            status: "paid",
          }),
        ],
        debtTransactions: [
          transaction(
            "transaction-credit",
            "debt-credit",
            "repair-credit",
            receiptId(requestIds.credit)
          ),
        ],
        debtPayments: [
          payment("payment-collection", "debt-credit", metadata.receiptId),
        ],
        cashTransactions: [
          cash("cash-collection", metadata.receiptId, "debt_collection"),
        ],
        journalEntries: [
          journal("journal-collection", metadata.receiptId, "debt_collection"),
        ],
      })
    );
  });

  it("accepts card and transfer collections only with their journal and no till artifact", () => {
    for (const method of ["card", "transfer"] as const) {
      const metadata = collectionMetadata(method);
      expectValid(
        input(metadata, {
          repairs: [
            repair("repair-credit", {
              paymentMethod: "credit",
              linkedDebtId: "debt-credit",
              cashTransactionId: null,
              journalEntryId: null,
            }),
          ],
          debts: [debt()],
          debtTransactions: [
            transaction(
              "transaction-credit",
              "debt-credit",
              "repair-credit",
              receiptId(requestIds.credit)
            ),
          ],
          debtPayments: [
            payment(
              "payment-collection",
              "debt-credit",
              metadata.receiptId,
              method
            ),
          ],
          journalEntries: [
            journal(
              "journal-collection",
              metadata.receiptId,
              "debt_collection"
            ),
          ],
        })
      );
    }
  });

  it("rejects missing cash, wrong cash direction/currency/reference, and incorrect journal amounts", () => {
    const metadata = readyMetadata("cash", requestIds.cash, "repair-cash");
    const base = {
      repairs: [repair("repair-cash")],
      cashTransactions: [
        cash("cash-cash", metadata.receiptId, "maintenance_collection"),
      ],
      journalEntries: [
        journal("journal-cash", metadata.receiptId, "maintenance"),
      ],
    };
    expectConflict(input(metadata, { ...base, cashTransactions: [] }));
    expectConflict(
      input(metadata, {
        ...base,
        cashTransactions: [
          cash(
            "cash-cash",
            metadata.receiptId,
            "maintenance_collection",
            10_000,
            { direction: "out" }
          ),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        cashTransactions: [
          cash(
            "cash-cash",
            metadata.receiptId,
            "maintenance_collection",
            10_000,
            { currency: "USD", amountUSD: "1.00" }
          ),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        cashTransactions: [
          cash(
            "cash-cash",
            metadata.receiptId,
            "maintenance_collection",
            10_000,
            { referenceType: "external_maintenance" }
          ),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        journalEntries: [
          journal("journal-cash", metadata.receiptId, "maintenance", 9_999),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        journalEntries: [
          journal("journal-cash", "wrong-receipt", "maintenance"),
        ],
      })
    );
  });

  it("rejects wrong event id, deterministic receipt id, store, customer group, anchor, and foreign repair target", () => {
    const metadata = readyMetadata("card", requestIds.card, "repair-card");
    const base = {
      repairs: [
        repair("repair-card", {
          paymentMethod: "card",
          cashTransactionId: null,
          journalEntryId: "journal-card",
        }),
      ],
      journalEntries: [
        journal("journal-card", metadata.receiptId, "maintenance"),
      ],
    };
    expectConflict(input(metadata, base, { id: "other-event" }));
    expectConflict(
      input({ ...metadata, receiptId: "mca-receipt-forged" }, base, {
        id: "mca-receipt-forged",
      })
    );
    expectConflict(input(metadata, base, { storeId: otherStoreId }));
    expectConflict({
      ...input(metadata, base),
      customerKey: { kind: "phone", normalizedPhone: "07709999999" },
    });
    expectConflict(input(metadata, base, { maintenanceId: "foreign-anchor" }));
    const foreign = {
      ...metadata,
      allocations: [
        { maintenanceId: "foreign-repair", amountIqd: 10_000, debtId: null },
      ],
      anchorMaintenanceId: "foreign-repair",
    } as MaintenanceCustomerAccountReceiptMetadata;
    expectConflict(
      input(
        foreign,
        {
          repairs: [
            ...base.repairs,
            repair("foreign-repair", {
              storeId: otherStoreId,
              paymentMethod: "card",
              cashTransactionId: null,
              journalEntryId: "journal-card",
            }),
          ],
          journalEntries: base.journalEntries,
        },
        {
          id: foreign.receiptId,
          maintenanceId: "foreign-repair",
          metadata: JSON.stringify(foreign),
        }
      )
    );
  });

  it("rejects request-plan drift, duplicate targets, card till artifacts, and ready credit source-link mismatches", () => {
    const card = readyMetadata("card", requestIds.card, "repair-card");
    const cardBase = {
      repairs: [
        repair("repair-card", {
          paymentMethod: "card",
          cashTransactionId: null,
          journalEntryId: "journal-card",
        }),
      ],
      journalEntries: [journal("journal-card", card.receiptId, "maintenance")],
    };
    const drifted = {
      ...card,
      totalIqd: 9_999,
    } as MaintenanceCustomerAccountReceiptMetadata;
    expectConflict(
      input(drifted, cardBase, { metadata: JSON.stringify(drifted) })
    );
    expectConflict(
      input(card, {
        ...cardBase,
        cashTransactions: [
          cash("extra-cash", card.receiptId, "maintenance_collection"),
        ],
      })
    );

    const credit = readyMetadata("credit", requestIds.credit, "repair-credit");
    const creditBase = {
      repairs: [
        repair("repair-credit", {
          paymentMethod: "credit",
          linkedDebtId: "debt-credit",
          cashTransactionId: null,
          journalEntryId: null,
        }),
      ],
      debts: [debt()],
      debtTransactions: [
        transaction(
          "transaction-credit",
          "debt-credit",
          "repair-credit",
          credit.receiptId
        ),
      ],
    };
    expectConflict(
      input(credit, {
        ...creditBase,
        debtTransactions: [
          transaction(
            "transaction-credit",
            "debt-credit",
            "repair-credit",
            credit.receiptId,
            9_999
          ),
        ],
      })
    );
    expectConflict(
      input(credit, {
        ...creditBase,
        debtTransactions: [
          transaction(
            "transaction-credit",
            "debt-credit",
            "foreign-repair",
            credit.receiptId
          ),
        ],
      })
    );
    expectConflict(
      input(credit, {
        ...creditBase,
        repairs: [
          repair("repair-credit", {
            paymentMethod: "credit",
            linkedDebtId: "debt-foreign",
            cashTransactionId: null,
            journalEntryId: null,
          }),
        ],
      })
    );
  });

  it("rejects collection payment/source artifacts that are made up, foreign, duplicated, or do not reconcile per debt", () => {
    const metadata = collectionMetadata("cash");
    const base = {
      repairs: [
        repair("repair-credit", {
          paymentMethod: "credit",
          linkedDebtId: "debt-credit",
          cashTransactionId: null,
          journalEntryId: null,
        }),
      ],
      debts: [debt()],
      debtTransactions: [
        transaction(
          "transaction-credit",
          "debt-credit",
          "repair-credit",
          receiptId(requestIds.credit)
        ),
      ],
      debtPayments: [
        payment("payment-collection", "debt-credit", metadata.receiptId),
      ],
      cashTransactions: [
        cash("cash-collection", metadata.receiptId, "debt_collection"),
      ],
      journalEntries: [
        journal("journal-collection", metadata.receiptId, "debt_collection"),
      ],
    };
    expectConflict(input(metadata, { ...base, debtPayments: [] }));
    expectConflict(
      input(metadata, {
        ...base,
        debtPayments: [
          payment(
            "payment-collection",
            "debt-credit",
            metadata.receiptId,
            "card"
          ),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        debtPayments: [
          payment("payment-collection", "debt-credit", "other-receipt"),
        ],
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        debtTransactions: [
          transaction(
            "transaction-credit",
            "debt-credit",
            "repair-credit",
            receiptId(requestIds.credit),
            9_999
          ),
        ],
      })
    );
    const duplicate = {
      ...metadata,
      allocations: [metadata.allocations[0], metadata.allocations[0]],
      totalIqd: 20_000,
    } as MaintenanceCustomerAccountReceiptMetadata;
    expectConflict(
      input(
        duplicate,
        {
          ...base,
          debtPayments: [
            payment(
              "payment-collection",
              "debt-credit",
              duplicate.receiptId,
              "cash",
              20_000
            ),
          ],
          cashTransactions: [
            cash(
              "cash-collection",
              duplicate.receiptId,
              "debt_collection",
              20_000
            ),
          ],
          journalEntries: [
            journal(
              "journal-collection",
              duplicate.receiptId,
              "debt_collection",
              20_000
            ),
          ],
        },
        { metadata: JSON.stringify(duplicate) }
      )
    );
    const duplicatePayment = {
      ...metadata,
      debtPayments: [metadata.debtPayments[0], metadata.debtPayments[0]],
    } as MaintenanceCustomerAccountReceiptMetadata;
    expectConflict(
      input(duplicatePayment, base, {
        metadata: JSON.stringify(duplicatePayment),
      })
    );
    expectConflict(
      input(metadata, {
        ...base,
        debts: [debt("debt-credit", { storeId: otherStoreId })],
      })
    );
  });
});
