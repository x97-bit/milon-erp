import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

const h = vi.hoisted(() => ({
  tables: new Map<any, any[]>(), columns: new Map<any, string>(),
  write: vi.fn(() => { throw new Error("Financial/persistence writes are forbidden in this test"); }),
}));
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<any>(),
  eq: (column: any, value: any) => ({ kind: "eq", column, value }),
  inArray: (column: any, values: any[]) => ({ kind: "in", column, values }),
  and: (...clauses: any[]) => ({ kind: "and", clauses }),
  or: (...clauses: any[]) => ({ kind: "or", clauses }),
  desc: (column: any) => column,
}));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn() }));
vi.mock("./platformIdentity", () => ({ isPinnedPlatformOwner: () => false, platformAccountGuardsEnabled: () => false }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => false }));
vi.mock("./customerSaleIdentity", () => ({ assertCustomerProfileWritable: h.write }));
vi.mock("./maintenanceProfile", () => ({ resolveRepairProfileDebt: h.write, assertNewUnassignedRepairDebt: h.write }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.write }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.write }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.write }));
vi.mock("./financePostingService", () => ({ requireCashTransaction: h.write, addJournalEntry: h.write }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: h.write, assertMaintenanceTransition: h.write }));
vi.mock("./debtAccountLedger", () => ({
  createReceivableDebtAccountWithIncrease: h.write, appendDebtIncrease: h.write,
  decimalNumberToMinor: (value: number) => BigInt(value) * 100n,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  function matches(row: any, condition: any): boolean {
    if (!condition?.kind) return true; // SQL snapshot narrowing is followed by the real classifier.
    if (condition.kind === "and") return condition.clauses.every((part: any) => matches(row, part));
    if (condition.kind === "or") return condition.clauses.some((part: any) => matches(row, part));
    const key = h.columns.get(condition.column)!;
    return condition.kind === "eq" ? row[key] === condition.value : condition.values.includes(row[key]);
  }
  return {
    schema,
    queryCache: { get: async () => undefined, set: async () => {}, invalidate: async () => {} },
    CACHE_TTL: { SUBSCRIPTION: 1 }, metricsCollector: {},
    db: {
      select: () => {
        let table: any, condition: any, cap: number | undefined;
        const chain: any = {
          from: (value: any) => { table = value; return chain; },
          where: (value: any) => { condition = value; return chain; },
          orderBy: () => chain,
          limit: (value: number) => { cap = value; return chain; },
          for: h.write,
          then: (resolve: any, reject: any) => {
            const rows = (h.tables.get(table) || []).filter(row => matches(row, condition));
            return Promise.resolve(structuredClone(cap === undefined ? rows : rows.slice(0, cap))).then(resolve, reject);
          },
        };
        return chain;
      },
      insert: h.write, update: h.write, delete: h.write, transaction: h.write,
    },
  };
});

import { getTableColumns } from "drizzle-orm";
import { db, schema } from "./db";
import { buildCustomerAccountProjectionFromRows } from "./maintenanceCustomerAccountProjection";
import { maintenanceCustomerAccountRouter } from "./maintenanceCustomerAccountRouter";

const storeId = "review18-free-store";
const key = { kind: "phone" as const, normalizedPhone: "07701234567" };
const date = new Date("2026-12-17T10:00:00.000Z");
function snapshot(amount = 0) {
  return JSON.stringify(createSimpleMaintenanceSnapshot({
    partSource: "none", quantity: 1, partCharge: 0, laborCharge: amount,
    actualPartCost: null, actualLaborCost: 0, chargeAmount: amount,
  }));
}
function repair(overrides: Record<string, unknown> = {}) {
  return {
    id: "free-a", storeId, customerProfileId: null, customerName: "زبون الصيانة",
    customerPhone: key.normalizedPhone, deviceModel: "هاتف", deviceImei: null,
    issueDescription: null, receivedDate: "2026-12-16", completedDate: "2026-12-17",
    deliveredAt: date, createdAt: date, status: "delivered", qaStatus: "not_started",
    chargeAmount: 0, paymentMethod: "cash", linkedDebtId: null,
    cashTransactionId: null, journalEntryId: null, workflowTemplateSnapshot: snapshot(), ...overrides,
  } as any;
}
function delivery(row: any, metadataOverrides: Record<string, unknown> = {}, eventOverrides: Record<string, unknown> = {}) {
  return {
    id: `delivery-${row.id}`, storeId, maintenanceType: "external", maintenanceId: row.id,
    eventType: "delivered", fromStatus: "completed", toStatus: "delivered", createdAt: date,
    metadata: JSON.stringify({
      customerProfileId: row.customerProfileId, paymentMethod: row.paymentMethod,
      amount: 0, originalChargeAmount: 0, depositApplied: 0,
      linkedDebtId: null, cashTransactionId: null, journalEntryId: null, ...metadataOverrides,
    }), ...eventOverrides,
  };
}
function seed(row = repair(), events = [delivery(row)]) {
  h.tables.set(schema.externalMaintenance, [row]);
  h.tables.set(schema.maintenanceEvents, events);
  return row;
}
async function projection(canViewLinkedDebt = true) {
  return buildCustomerAccountProjectionFromRows({
    executor: db, storeId, customerKey: key,
    storeRows: h.tables.get(schema.externalMaintenance) as any[], canViewLinkedDebt,
    capabilities: { canView: true, canViewLinkedDebt, canSettleReady: true,
      canCollectDeliveredCredit: canViewLinkedDebt, canReadInvoice: true },
  });
}
function invoice(maintenanceIds?: string[]) {
  return maintenanceCustomerAccountRouter.createCaller({
    req: {}, res: {}, user: { userId: "review18-owner", storeId, role: "admin", name: "مالك" },
  } as any).invoice({ customerKey: key, maintenanceIds });
}
async function expectUnconfirmed() {
  const result = await projection();
  expect(result.devices[0].financialState).not.toBe("settled");
  const statement = await invoice();
  expect(statement.lines[0].amountState).not.toBe("exact");
  expect(statement.lines[0].paidIqd).toBeNull();
  expect(statement.totals.statementPaidIqd).toBeNull();
  expect(h.write).not.toHaveBeenCalled();
}
beforeEach(() => {
  h.tables.clear(); h.columns.clear(); h.write.mockClear();
  for (const table of Object.values(schema)) {
    try { for (const [name, column] of Object.entries(getTableColumns(table as any))) h.columns.set(column, name); } catch { /* non-table schema exports */ }
  }
});

describe("review18 #12: confirmed free simple delivery", () => {
  it.each(["cash", "card", "credit"])("reports explicit zero as settled in projection and real invoice (%s), without a payment", async paymentMethod => {
    seed(repair({ paymentMethod }));
    for (const canViewLinkedDebt of [true, false]) {
      const result = await projection(canViewLinkedDebt);
      expect(result.devices[0]).toMatchObject({ financialState: "settled", chargeAmountIqd: 0,
        depositAppliedIqd: 0, deliveryDueIqd: 0, confirmedRemainingIqd: 0,
        originalPaymentMethod: paymentMethod, linkedDebtId: null, receiptAllocations: [],
        review: { required: false, reasons: [] } });
      expect(result.summary.totals).toMatchObject({ currency: "IQD", settledDeviceCount: 1,
        deliveredCreditDeviceCount: 0, statementPaidIqd: 0, statementRemainingIqd: 0,
        serviceTotalIqd: 0, settledIqd: 0, reviewDeviceCount: 0 });
      expect(result.validReceipts).toEqual([]);
    }
    const statement = await invoice();
    expect(statement.lines[0]).toMatchObject({ totalIqd: 0, paidIqd: 0, remainingIqd: 0, amountState: "exact" });
    expect(statement.totals).toMatchObject({ settledDeviceCount: 1, deliveredCreditDeviceCount: 0,
      statementPaidIqd: 0, statementRemainingIqd: 0, allRemainingCollectibleIqd: 0 });
    expect(statement.currentReceipt).toBeNull();
    expect(h.write).not.toHaveBeenCalled();
  });

  it.each([null, undefined, -1, "0", Number.NaN])("does not infer a free price from invalid/missing source %s", async chargeAmount => {
    seed(repair({ chargeAmount })); await expectUnconfirmed();
  });
  it.each(["amount", "originalChargeAmount", "depositApplied"])("requires an explicit numeric zero for delivery %s", async field => {
    for (const value of [undefined, null, "0", 1]) {
      const row = repair(); seed(row, [delivery(row, { [field]: value })]); await expectUnconfirmed();
    }
  });
  it.each([
    { linkedDebtId: "debt-a" }, { cashTransactionId: "cash-a" }, { journalEntryId: "journal-a" },
    { paymentMethod: null }, { deliveredAt: null }, { deliveredAt: new Date("invalid") },
  ])("rejects inconsistent source %j", async overrides => {
    seed(repair(overrides)); await expectUnconfirmed();
  });
  it.each([
    { linkedDebtId: "debt-a" }, { cashTransactionId: "cash-a" }, { journalEntryId: "journal-a" },
    { paymentMethod: "card" }, { linkedDebtId: undefined }, { journalEntryId: undefined },
    { customerProfileId: "foreign-profile" },
  ])("rejects conflicting/missing delivery metadata %j", async overrides => {
    const row = repair(); seed(row, [delivery(row, overrides)]); await expectUnconfirmed();
  });
  it.each([
    { storeId: "foreign" }, { maintenanceType: "internal" }, { maintenanceId: "foreign" },
    { eventType: "status_changed" }, { fromStatus: "received" }, { toStatus: "completed" },
    { metadata: "{" }, { createdAt: new Date("invalid") },
  ])("requires a correct owned delivery event %j", async overrides => {
    const row = repair(); seed(row, [delivery(row, {}, overrides)]); await expectUnconfirmed();
  });
  it("rejects absent and duplicate delivery evidence and includes evidence changes in revision", async () => {
    const row = seed(); const before = await projection();
    h.tables.set(schema.maintenanceEvents, []); const after = await projection();
    expect(after.projectionRevision).not.toBe(before.projectionRevision); await expectUnconfirmed();
    h.tables.set(schema.maintenanceEvents, [delivery(row), delivery(row, {}, { id: "duplicate" })]);
    await expectUnconfirmed();
  });
  it.each([
    { depositAmount: null, depositRefundAmount: 0 }, { depositAmount: 0, depositRefundAmount: null },
    { depositAmount: 1, depositRefundAmount: 0 }, { depositAmount: 0, depositRefundAmount: 1 },
  ])("rejects missing/contradictory deposits %j", async amounts => {
    seed(); h.tables.set(schema.maintenancePartRequests, [{ id: "part-a", storeId, externalMaintenanceId: "free-a", ...amounts }]);
    await expectUnconfirmed();
  });
  it.each(["cash", "journal", "debt", "receipt"])("detects unlinked contradictory %s evidence through the real source loader", async type => {
    seed();
    const reference = { id: "conflict", storeId, referenceType: "external_maintenance", referenceId: "free-a" };
    if (type === "cash") h.tables.set(schema.cashRegisterTransactions, [{ ...reference, amountIQD: 0, amountUSD: "1.00", currency: "USD" }]);
    if (type === "journal") h.tables.set(schema.journalEntries, [{ ...reference, debitAmountIQD: 0, debitAmountUSD: "1.00" }]);
    if (type === "debt") h.tables.set(schema.debtTransactions, [{ id: "conflict", externalMaintenanceId: "free-a", debtId: "unlinked", amount: "1.00" }]);
    if (type === "receipt") h.tables.get(schema.maintenanceEvents)!.push({ ...delivery(repair()), id: "forged", eventType: "customer_account_receipt", metadata: "{}" });
    await expectUnconfirmed();
  });
  it("does not classify ready or unsupported legacy records as settled free deliveries", async () => {
    seed(repair({ status: "completed", deliveredAt: null }));
    expect((await projection()).devices[0].financialState).toBe("not_collectible");
    expect((await invoice()).lines[0]).toMatchObject({ amountState: "not_applicable", paidIqd: null });
    expect((await invoice()).totals.settledDeviceCount).toBe(0);
    seed(repair({ workflowTemplateSnapshot: null })); await expect(projection()).rejects.toThrow();
    expect(h.write).not.toHaveBeenCalled();
  });
  it.each(["cash", "card", "credit"])("does not offer collection or infer settlement before a free repair is delivered (%s)", async paymentMethod => {
    seed(repair({ status: "completed", deliveredAt: null, paymentMethod }), []);
    const result = await projection();
    expect(result.devices[0]).toMatchObject({ financialState: "not_collectible", chargeAmountIqd: 0, deliveryDueIqd: 0, confirmedRemainingIqd: null });
    expect(result.summary.totals.settledDeviceCount).toBe(0);
    expect((await invoice()).lines[0]).toMatchObject({ amountState: "not_applicable", paidIqd: null });
    expect(h.write).not.toHaveBeenCalled();
  });
  it.each(["cash", "card"])("preserves paid delivery evidence checks and exact combined/selected invoice totals (%s)", async paymentMethod => {
    seed();
    const paid = repair({ id: "paid-b", chargeAmount: 10000, paymentMethod,
      workflowTemplateSnapshot: snapshot(10000), cashTransactionId: paymentMethod === "cash" ? "cash-b" : null,
      journalEntryId: paymentMethod === "card" ? "journal-b" : null });
    h.tables.get(schema.externalMaintenance)!.push(paid);
    const result = await projection(); expect(result.devices.find(item => item.maintenanceId === paid.id)?.financialState).toBe("needs_review");
    const reference = { id: paymentMethod === "cash" ? "cash-b" : "journal-b", storeId,
      referenceType: "external_maintenance", referenceId: paid.id };
    h.tables.set(paymentMethod === "cash" ? schema.cashRegisterTransactions : schema.journalEntries,
      [paymentMethod === "cash" ? { ...reference, direction: "in", transactionType: "maintenance_collection", amountIQD: 10000,
        amountUSD: "0.00", currency: "IQD" } : { ...reference, entryType: "maintenance", debitAmountIQD: 10000,
        debitAmountUSD: "0.00", creditAmountUSD: "0.00" }]);
    const combined = await invoice();
    expect(combined.lines.map(line => line.amountState)).toEqual(["exact", "exact"]);
    expect(combined.totals).toMatchObject({ serviceTotalIqd: 10000, statementPaidIqd: 10000, statementRemainingIqd: 0, settledDeviceCount: 2 });
    const selected = await invoice(["free-a"]);
    expect(selected.totals).toMatchObject({ serviceTotalIqd: 0, statementPaidIqd: 0, statementRemainingIqd: 0, settledDeviceCount: 1 });
    expect(h.write).not.toHaveBeenCalled();
  });
});
