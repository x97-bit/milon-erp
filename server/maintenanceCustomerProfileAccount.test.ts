import { describe, expect, it, vi } from "vitest";
import {
  maintenanceCustomerAccountKeySchema,
  maintenanceCustomerAccountSettlementPreviewInputSchema,
  type MaintenanceCustomerAccountKey,
  type MaintenanceCustomerAccountReceiptMetadata,
} from "../shared/maintenanceCustomerAccount";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

vi.mock("./db", async () => ({ db: {}, schema: await import("../drizzle/schema") }));

import { schema } from "./db";
import {
  buildCustomerAccountProjectionFromRows,
  keyForRepair,
  keyIdentity,
  rowsForKey,
  sha256,
  validateCustomerAccountReceiptProvenance,
  type ReceiptProvenanceSources,
} from "./maintenanceCustomerAccountProjection";
import { maintenanceCustomerKeyToken, maintenanceCustomerKeysEqual } from "../client/src/lib/maintenanceCustomerAccount";

const storeId = "store-profile";
const profileKey = { kind: "profile" as const, customerProfileId: "profile-a" };
const phoneKey = { kind: "phone" as const, normalizedPhone: "07701234567" };
const requestId = "11111111-1111-4111-8111-111111111111";
const receiptId = `mca-receipt-${sha256(`${storeId}\0${requestId}`).slice(0, 52)}`;
const createdAt = new Date("2026-10-01T10:00:00.000Z");
const snapshot = JSON.stringify(createSimpleMaintenanceSnapshot({
  partSource: "none", quantity: 1, partCharge: 0, laborCharge: 10_000,
  actualPartCost: null, actualLaborCost: 0, chargeAmount: 10_000,
}));

function repair(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, storeId, customerProfileId: null, customerName: "زبون الصيانة",
    customerPhone: "07701234567", deviceModel: `device-${id}`, deviceImei: null,
    issueDescription: null, receivedDate: "2026-10-01", completedDate: "2026-10-02",
    deliveredAt: null, status: "completed", qaStatus: "not_started", chargeAmount: 10_000,
    paymentMethod: null, linkedDebtId: null, cashTransactionId: null,
    journalEntryId: null, workflowTemplateSnapshot: snapshot, createdAt, ...overrides,
  } as any;
}
function debt(overrides: Record<string, unknown> = {}) {
  return {
    id: "debt-a", storeId, customerProfileId: "profile-a", customerName: "اسم قديم",
    customerPhone: "07709999999", direction: "receivable", currency: "IQD", status: "active",
    totalAmount: "10000.00", paidAmount: "0.00", remainingAmount: "10000.00",
    legacyOpeningTotalAmount: null, ...overrides,
  } as any;
}
function transaction(overrides: Record<string, unknown> = {}) {
  return {
    id: "source-a", debtId: "debt-a", type: "purchase", amount: "10000.00",
    saleId: null, externalMaintenanceId: "repair-a", notes: `إيصال ${receiptId}`, ...overrides,
  } as any;
}
function emptySources(overrides: Partial<ReceiptProvenanceSources> = {}): ReceiptProvenanceSources {
  return {
    repairs: [], parts: [], debts: [], debtTransactions: [], debtPayments: [],
    receiptEvents: [], cashTransactions: [], journalEntries: [], ...overrides,
  };
}
function executor(sources = emptySources()) {
  const byTable = new Map<any, unknown[]>([
    [schema.maintenancePartRequests, sources.parts], [schema.debts, sources.debts],
    [schema.debtTransactions, sources.debtTransactions], [schema.debtPayments, sources.debtPayments],
    [schema.maintenanceEvents, sources.receiptEvents], [schema.cashRegisterTransactions, sources.cashTransactions],
    [schema.journalEntries, sources.journalEntries],
  ]);
  return {
    select: vi.fn(() => {
      let table: unknown;
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; },
        where: () => chain,
        then: (resolve: any, reject: any) => Promise.resolve(byTable.get(table) || []).then(resolve, reject),
      };
      return chain;
    }),
  };
}
function projection(rows: any[], sources = emptySources(), customerKey: MaintenanceCustomerAccountKey = profileKey, canViewLinkedDebt = true) {
  return buildCustomerAccountProjectionFromRows({
    executor: executor(sources), storeId, customerKey, storeRows: rows, canViewLinkedDebt,
    capabilities: { canView: true, canViewLinkedDebt, canSettleReady: true,
      canCollectDeliveredCredit: canViewLinkedDebt, canReadInvoice: true },
  });
}
function readyMetadata(key: MaintenanceCustomerAccountKey = profileKey): MaintenanceCustomerAccountReceiptMetadata {
  const allocation = { maintenanceId: "repair-a", amountIqd: 10_000, debtId: "debt-a" };
  const plan = { customerKey: key, selectionMode: "selected" as const, paymentMethod: "credit" as const,
    existingDebtId: "debt-a", maintenanceIds: ["repair-a"], allocations: [allocation],
    totalIqd: 10_000, review: { required: false, reasons: [] } };
  const requestPayload = { operation: "settlement" as const, previewRevision: "a".repeat(64), plan,
    confirmSelectedRepairWithoutPhone: false };
  return {
    schema: "maintenance_customer_receipt", version: 1, receiptId, requestId, kind: "ready_settlement",
    customerKey: key, requestPayload, requestPayloadHash: sha256({ requestId, requestPayload }),
    projectionRevisionAtWrite: "b".repeat(64), anchorMaintenanceId: "repair-a", totalIqd: 10_000,
    paymentMethod: "credit", allocations: [allocation], cashTransactionId: null, journalEntryId: null,
    debtTransactionIds: ["source-a"], debtPayments: [],
  };
}
function receiptEvent(metadata: MaintenanceCustomerAccountReceiptMetadata) {
  return { id: receiptId, storeId, maintenanceType: "external", maintenanceId: "repair-a",
    eventType: "customer_account_receipt", metadata: JSON.stringify(metadata), createdAt } as any;
}
function creditRepair(overrides: Record<string, unknown> = {}) {
  return repair("repair-a", { customerProfileId: "profile-a", status: "delivered", paymentMethod: "credit",
    linkedDebtId: "debt-a", deliveredAt: createdAt, ...overrides });
}
function provenance(metadata: MaintenanceCustomerAccountReceiptMetadata, sources: ReceiptProvenanceSources, key = metadata.customerKey) {
  return validateCustomerAccountReceiptProvenance({ storeId, customerKey: key, event: receiptEvent(metadata), sources });
}

describe("explicit maintenance customer profile account identity", () => {
  it("accepts a strict profile key and never accepts caller-controlled store scope or alternate identity fields", () => {
    expect(maintenanceCustomerAccountKeySchema.parse(profileKey)).toEqual(profileKey);
    expect(maintenanceCustomerAccountKeySchema.safeParse({ ...profileKey, storeId: "other" }).success).toBe(false);
    expect(maintenanceCustomerAccountKeySchema.safeParse({ ...profileKey, normalizedPhone: phoneKey.normalizedPhone }).success).toBe(false);
    expect(maintenanceCustomerAccountKeySchema.safeParse({ ...profileKey, customerProfileId: " " }).success).toBe(false);
    expect(maintenanceCustomerAccountKeySchema.safeParse({ ...profileKey, customerProfileId: "a".repeat(65) }).success).toBe(false);
    expect(maintenanceCustomerAccountSettlementPreviewInputSchema.parse({ customerKey: profileKey,
      selectionMode: "selected", maintenanceIds: ["repair-a"], paymentMethod: "credit" })
      .confirmSelectedRepairWithoutPhone).toBe(false);
  });

  it("uses exact profile identity ahead of any phone or name and retains legacy phone normalization", () => {
    expect(keyForRepair(repair("a", { customerProfileId: "profile-a" }))).toEqual(profileKey);
    expect(keyForRepair(repair("b", { customerProfileId: "profile-a", customerPhone: null }))).toEqual(profileKey);
    expect(keyForRepair(repair("c", { customerPhone: "٠٧٧٠ ١٢٣٤٥٦٧" }))).toEqual(phoneKey);
    expect(keyForRepair(repair("d", { customerPhone: null }))).toEqual({ kind: "repair", maintenanceId: "d" });
    expect(keyIdentity(profileKey)).toBe("profile:profile-a");
    expect(maintenanceCustomerKeyToken(profileKey)).toBe(keyIdentity(profileKey));
    expect(maintenanceCustomerKeysEqual(profileKey, { kind: "profile", customerProfileId: "profile-b" })).toBe(false);
    expect(maintenanceCustomerKeysEqual(profileKey, { kind: "repair", maintenanceId: "profile-a" })).toBe(false);
  });

  it("partitions profile, another same-phone profile, legacy phone, and no-phone repair groups without mixing", () => {
    const rows = [repair("a", { customerProfileId: "profile-a" }),
      repair("b", { customerProfileId: "profile-a", customerPhone: null, customerName: "اسم مختلف" }),
      repair("c", { customerProfileId: "profile-b" }), repair("legacy"), repair("no-phone", { customerPhone: null })];
    expect(rowsForKey(rows, profileKey).map(row => row.id)).toEqual(["a", "b"]);
    expect(rowsForKey(rows, phoneKey).map(row => row.id)).toEqual(["legacy"]);
    expect(rowsForKey(rows, { kind: "repair", maintenanceId: "no-phone" }).map(row => row.id)).toEqual(["no-phone"]);
    expect(() => rowsForKey(rows, { kind: "repair", maintenanceId: "b" })).toThrow();
    expect(() => rowsForKey([rows[0]], phoneKey)).toThrow();
    expect(() => rowsForKey(rows, { kind: "profile", customerProfileId: "missing" })).toThrow();
  });

  it("projects only same-store simple profile repairs despite changed contact details or no phone", async () => {
    const result = await projection([repair("a", { customerProfileId: "profile-a" }),
      repair("b", { customerProfileId: "profile-a", customerPhone: null, customerName: "اسم آخر" }),
      repair("c", { customerProfileId: "profile-b" }), repair("legacy"),
      repair("foreign", { customerProfileId: "profile-a", storeId: "foreign" }),
      repair("enterprise", { customerProfileId: "profile-a", workflowTemplateSnapshot: null })]);
    expect(result.devices.map(row => row.maintenanceId)).toEqual(["a", "b"]);
    expect(result.summary.totals.readyToSettleIqd).toBe(20_000);
    expect(result.summary.review.required).toBe(false);
    expect(result.summary.displayPhone).toBe("07701234567");
  });

  it("accepts a profile credit receipt with the exact paid debt even after name and phone change", () => {
    const metadata = readyMetadata();
    const sources = emptySources({ repairs: [creditRepair({ customerPhone: null, customerName: "اسم جديد" })],
      debts: [debt({ status: "paid", paidAmount: "10000.00", remainingAmount: "0.00" })], debtTransactions: [transaction()] });
    expect(provenance(metadata, sources).metadata?.receiptId).toBe(receiptId);
    expect(provenance(metadata, sources).reason).toBeNull();
  });

  it("rejects receipts crossing profiles, legacy ownership, stores, and customer keys despite a shared phone", () => {
    const metadata = readyMetadata();
    const sources = emptySources({ repairs: [creditRepair()], debts: [debt()], debtTransactions: [transaction()] });
    for (const customerProfileId of [null, "profile-b"]) {
      expect(provenance(metadata, { ...sources, debts: [debt({ customerProfileId })] }).metadata).toBeNull();
      expect(provenance(metadata, { ...sources, repairs: [creditRepair({ customerProfileId })] }).metadata).toBeNull();
    }
    expect(provenance(metadata, { ...sources, debts: [debt({ storeId: "foreign" })] }).metadata).toBeNull();
    expect(provenance(metadata, { ...sources, repairs: [creditRepair({ storeId: "foreign" })] }).metadata).toBeNull();
    expect(provenance(metadata, sources, phoneKey).metadata).toBeNull();
    expect(provenance(metadata, sources, { kind: "profile", customerProfileId: "profile-b" }).metadata).toBeNull();
  });

  it("preserves legacy credit receipt validation and prevents legacy receipts from adopting a profile debt", () => {
    const metadata = readyMetadata(phoneKey);
    const sources = emptySources({ repairs: [creditRepair({ customerProfileId: null })],
      debts: [debt({ customerProfileId: null, customerPhone: "07701234567" })], debtTransactions: [transaction()] });
    expect(provenance(metadata, sources).reason).toBeNull();
    expect(provenance(metadata, { ...sources, debts: [debt()] }).metadata).toBeNull();
    expect(provenance(metadata, { ...sources, repairs: [creditRepair()] }).metadata).toBeNull();
  });

  it("preserves explicit no-phone legacy repair receipts without promoting them to a profile", () => {
    const repairKey = { kind: "repair" as const, maintenanceId: "repair-a" };
    const metadata = readyMetadata(repairKey);
    metadata.requestPayload.confirmSelectedRepairWithoutPhone = true;
    metadata.requestPayloadHash = sha256({ requestId, requestPayload: metadata.requestPayload });
    const sources = emptySources({ repairs: [creditRepair({ customerProfileId: null, customerPhone: null })],
      debts: [debt({ customerProfileId: null, customerPhone: null, customerName: "زبون الصيانة" })],
      debtTransactions: [transaction()] });
    expect(provenance(metadata, sources).reason).toBeNull();
    expect(provenance(metadata, { ...sources, repairs: [creditRepair({ customerPhone: null })] }).metadata).toBeNull();
    expect(provenance(metadata, { ...sources, debts: [debt({ customerPhone: null })] }).metadata).toBeNull();
  });

  it("accepts exact profile collection receipt evidence after full payment and isolates it from legacy and other profiles", () => {
    const allocation = { target: "repair" as const, maintenanceId: "repair-a", debtId: "debt-a", amountIqd: 10_000 };
    const plan = { customerKey: profileKey, selectionMode: "selected" as const, paymentMethod: "card" as const,
      allocations: [allocation], totalIqd: 10_000, review: { required: false, reasons: [] } };
    const requestPayload = { operation: "debt_payment" as const, previewRevision: "c".repeat(64), plan,
      confirmSelectedRepairWithoutPhone: false };
    const metadata: MaintenanceCustomerAccountReceiptMetadata = {
      ...readyMetadata(), kind: "delivered_credit_collection", paymentMethod: "card", allocations: [allocation],
      requestPayload, requestPayloadHash: sha256({ requestId, requestPayload }), journalEntryId: "collection-journal",
      debtTransactionIds: [], debtPayments: [{ debtId: "debt-a", debtPaymentId: "payment-a", amountIqd: 10_000 }],
    };
    const sources = emptySources({ repairs: [creditRepair({ customerPhone: null })],
      debts: [debt({ status: "paid", paidAmount: "10000.00", remainingAmount: "0.00" })],
      debtTransactions: [transaction({ notes: "original source" })],
      debtPayments: [{ id: "payment-a", debtId: "debt-a", amount: "10000.00", paymentMethod: "card", notes: receiptId } as any],
      journalEntries: [{ id: "collection-journal", storeId, entryType: "debt_collection", debitAmountIQD: 10_000,
        creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00", referenceType: "maintenance_customer_receipt",
        referenceId: receiptId } as any],
    });
    expect(provenance(metadata, sources).reason).toBeNull();
    for (const customerProfileId of [null, "profile-b"]) {
      expect(provenance(metadata, { ...sources, debts: [debt({ customerProfileId })] }).metadata).toBeNull();
      expect(provenance(metadata, { ...sources, repairs: [creditRepair({ customerProfileId })] }).metadata).toBeNull();
    }
    expect(provenance(metadata, sources, phoneKey).metadata).toBeNull();
  });

  it("uses exact profile debt identity for collectible repairs, independent of old phone snapshots", async () => {
    const row = creditRepair();
    const result = await projection([row], emptySources({ debts: [debt()], debtTransactions: [transaction()] }));
    expect(result.devices[0].financialState).toBe("credit_collectible_exact");
    expect(result.devices[0].confirmedRemainingIqd).toBe(10_000);
    expect(result.summary.totals.statementRemainingIqd).toBe(10_000);
    for (const customerProfileId of [null, "profile-b"]) {
      const invalid = await projection([row], emptySources({ debts: [debt({ customerProfileId })], debtTransactions: [transaction()] }));
      expect(invalid.devices[0].financialState).toBe("needs_review");
      expect(invalid.devices[0].review.reasons).toContain("linked_debt_customer_identity_mismatch");
      expect(invalid.summary.totals.allRemainingCollectibleIqd).toBeNull();
    }
  });

  it("refuses mixed sale, legacy, or other-profile source attribution even on an exact profile debt", async () => {
    const row = creditRepair();
    for (const foreignSource of [
      transaction({ id: "sale-source", saleId: "sale-a", externalMaintenanceId: null }),
      transaction({ id: "legacy-source", externalMaintenanceId: "legacy" }),
      transaction({ id: "other-profile-source", externalMaintenanceId: "other-profile" }),
    ]) {
      const result = await projection([row, repair("legacy"), repair("other-profile", { customerProfileId: "profile-b" })],
        emptySources({ debts: [debt({ totalAmount: "20000.00", remainingAmount: "20000.00" })],
          debtTransactions: [transaction(), foreignSource] }));
      expect(result.devices[0].financialState).toBe("needs_review");
      expect(result.debtAccounts[0].review.reasons).toContain("debt_account_mixed_sources");
      expect(result.summary.totals.allRemainingCollectibleIqd).toBeNull();
    }
  });

  it("retains unknown historical payment aggregate semantics and does not invent per-repair attribution", async () => {
    const row = creditRepair();
    const result = await projection([row], emptySources({
      debts: [debt({ paidAmount: "1000.00", remainingAmount: "9000.00" })], debtTransactions: [transaction()],
      debtPayments: [{ id: "old-payment", debtId: "debt-a", amount: "1000.00", notes: null } as any],
    }));
    expect(result.devices[0].financialState).toBe("credit_account_aggregate_only");
    expect(result.devices[0].confirmedRemainingIqd).toBeNull();
    expect(result.debtAccounts[0].confirmedMaintenanceGroupRemainingIqd).toBe(9000);
    expect(result.debtAccounts[0].review.reasons).toContain("historical_payment_allocation_unknown");
  });

  it("withholds linked-debt amounts without debt-view authority", async () => {
    const result = await projection([creditRepair()], emptySources({ debts: [debt()], debtTransactions: [transaction()] }), profileKey, false);
    expect(result.debtAccounts).toEqual([]);
    expect(result.devices[0].linkedDebtId).toBeNull();
    expect(result.devices[0].confirmedRemainingIqd).toBeNull();
    expect(result.summary.totals.allRemainingCollectibleIqd).toBeNull();
  });

  it("preserves the pre-profile canonical revision shape for legacy rows with null or absent profile columns", async () => {
    const row = repair("legacy");
    const expectedLegacySource = {
      key: phoneKey,
      repairs: [{ id: row.id, customerName: row.customerName, customerPhone: row.customerPhone,
        deviceModel: row.deviceModel, status: row.status, qaStatus: row.qaStatus, chargeAmount: row.chargeAmount,
        paymentMethod: row.paymentMethod, linkedDebtId: row.linkedDebtId, cashTransactionId: row.cashTransactionId,
        journalEntryId: row.journalEntryId, receivedDate: row.receivedDate, completedDate: row.completedDate,
        deliveredAt: null, workflowTemplateSnapshot: row.workflowTemplateSnapshot }],
      parts: [], debts: [], transactions: [], payments: [], cash: [], journals: [], receipts: [],
    };
    const result = await projection([row], emptySources(), phoneKey);
    expect(result.projectionRevision).toBe(sha256(expectedLegacySource));
    const absent = { ...row };
    delete absent.customerProfileId;
    expect((await projection([absent], emptySources(), phoneKey)).projectionRevision).toBe(result.projectionRevision);
    const profile = await projection([repair("legacy", { customerProfileId: "profile-a" })]);
    expect(profile.projectionRevision).not.toBe(result.projectionRevision);
  });
});
