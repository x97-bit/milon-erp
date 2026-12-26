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
    [schema.maintenanceEvents, [...sources.receiptEvents, ...(sources.servicePaymentEvents || []), ...(sources.deliveryEvents || [])]], [schema.cashRegisterTransactions, sources.cashTransactions],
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
function serviceEvent() { return { id: "dep1", storeId, maintenanceType: "external", maintenanceId: "repair-a", eventType: "service_deposit", metadata: JSON.stringify({ version: 1, amountIqd: 30000, paymentMethod: "cash", cashTransactionId: "dep-c", journalEntryId: "dep-j", effectiveDate: "2026-10-01" }), createdAt } as any; }
function depositSources(extra: Partial<ReceiptProvenanceSources> = {}) {
  return emptySources({ servicePaymentEvents: [serviceEvent()], cashTransactions: [{ id: "dep-c", storeId, referenceType: "maintenance_payment", referenceId: "dep1", direction: "in", amountIQD: 30000 } as any], journalEntries: [{ id: "dep-j", storeId, referenceType: "maintenance_payment", referenceId: "dep1", debitAmountIQD: 30000, creditAmountIQD: 0 } as any], ...extra });
}
describe("rem24 repair grouped customer account reconciliation", () => {
  it("shows service deposit on a simple repair, revision and 45000 due", async () => {
    const row = repair("repair-a", { customerProfileId: "profile-a", chargeAmount: 75000 });
    const result = await projection([row], depositSources());
    expect(result.devices[0]).toMatchObject({ depositAppliedIqd: 30000, deliveryDueIqd: 45000, financialState: "ready_to_settle" });
    expect(result.summary.totals).toMatchObject({ statementPaidIqd: 30000, statementRemainingIqd: 45000 });
    const noDeposit = await projection([row]); expect(result.projectionRevision).not.toBe(noDeposit.projectionRevision);
  });
  it("fails closed if event has a payment link but no matching ledger document", async () => {
    const result = await projection([repair("repair-a", { customerProfileId: "profile-a", chargeAmount: 75000 })], depositSources({ cashTransactions: [] }));
    expect(result.devices[0].depositAppliedIqd).toBeNull(); expect(result.devices[0].financialState).not.toBe("ready_to_settle");
  });
  it("reconciles 30000 deposit +15000 collected +30000 credit with source-backed debt", async () => {
    const row = repair("repair-a", { customerProfileId: "profile-a", status: "delivered", chargeAmount: 75000, paymentMethod: "credit", linkedDebtId: "debt-a", deliveredAt: createdAt, cashTransactionId: "cash-delivery", journalEntryId: "journal-cash" });
    const sources = depositSources();
    sources.debts = [debt({ totalAmount: "30000.00", paidAmount: "0.00", remainingAmount: "30000.00" })]; sources.debtTransactions = [transaction({ amount: "30000.00" })];
    const allocation = [{ paymentMethod: "cash", amountIqd: 10000, cashTransactionId: "cash-delivery", journalEntryId: "journal-cash" }, { paymentMethod: "card", amountIqd: 5000, cashTransactionId: null, journalEntryId: "journal-card", paymentReference: "bank-ref" }];
    sources.deliveryEvents = [{ id: "delivery1", storeId, maintenanceType: "external", maintenanceId: "repair-a", eventType: "delivered", fromStatus: "completed", toStatus: "delivered", createdAt, metadata: JSON.stringify({ originalChargeAmount: 75000, amountCollected: 15000, creditAmount: 30000, depositApplied: 30000, paymentMethod: "credit", linkedDebtId: "debt-a", allocations: allocation }) } as any];
    sources.cashTransactions.push({ id: "cash-delivery", storeId, direction: "in", transactionType: "maintenance_collection", amountIQD: 10000, referenceType: "external_maintenance", referenceId: "repair-a" } as any);
    sources.journalEntries.push(...[{ id: "journal-cash", amount: 10000 }, { id: "journal-card", amount: 5000 }].map(j => ({ id: j.id, storeId, entryType: "maintenance", debitAmountIQD: j.amount, creditAmountIQD: 0, referenceType: "external_maintenance", referenceId: "repair-a" })) as any);
    const result = await projection([row], sources);
    expect(result.devices[0]).toMatchObject({ financialState: "credit_collectible_exact", deliveryCollectedIqd: 15000, creditSourceAmountIqd: 30000, confirmedRemainingIqd: 30000 });
    expect(result.summary.totals).toMatchObject({ serviceTotalIqd: 75000, statementPaidIqd: 45000, statementRemainingIqd: 30000 });
  });
});
