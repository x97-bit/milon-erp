import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import type {
  MaintenanceCustomerAccountKey,
  MaintenanceCustomerAccountReceiptMetadata,
} from "../shared/maintenanceCustomerAccount";

// Only persistence and effect-producing dependencies are replaced. Authentication,
// permissions, router input/output validation, projection and provenance are real.
const h = vi.hoisted(() => ({
  tables: new Map<any, any[]>(),
  columns: new Map<any, string>(),
  reads: [] as Array<{ table: any; condition: any; limit?: number }>,
  failReadTable: null as any,
  afterRead: null as null | ((table: any, rows: any[]) => any[]),
  insert: vi.fn(), update: vi.fn(), remove: vi.fn(), transaction: vi.fn(), lock: vi.fn(),
  finance: vi.fn(), cash: vi.fn(), journal: vi.fn(), period: vi.fn(), attribution: vi.fn(),
  event: vi.fn(), transition: vi.fn(), resolve: vi.fn(), create: vi.fn(), increase: vi.fn(),
}));
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<any>(),
  eq: (column: any, value: any) => ({ kind: "eq", column, value }),
  inArray: (column: any, values: any[]) => ({ kind: "in", column, values }),
  and: (...clauses: any[]) => ({ kind: "and", clauses }),
  or: (...clauses: any[]) => ({ kind: "or", clauses }),
  desc: (column: any) => column,
}));
vi.mock("./auth", () => ({
  credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn(),
}));
vi.mock("./platformIdentity", () => ({
  isPinnedPlatformOwner: () => false, platformAccountGuardsEnabled: () => false,
}));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./customerSaleIdentity", () => ({ assertCustomerProfileWritable: vi.fn() }));
vi.mock("./maintenanceProfile", () => ({
  resolveRepairProfileDebt: h.resolve, assertNewUnassignedRepairDebt: h.resolve,
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.finance }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.period }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.attribution }));
vi.mock("./financePostingService", () => ({ requireCashTransaction: h.cash, addJournalEntry: h.journal }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: h.event, assertMaintenanceTransition: h.transition }));
vi.mock("./debtAccountLedger", () => ({
  createReceivableDebtAccountWithIncrease: h.create, appendDebtIncrease: h.increase,
  decimalNumberToMinor: (value: number) => BigInt(value) * 100n,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  function matches(row: any, condition: any): boolean {
    // SQL snapshot predicates are followed by the real strict simple classifier.
    if (!condition?.kind) return true;
    if (condition.kind === "and") return condition.clauses.every((part: any) => matches(row, part));
    if (condition.kind === "or") return condition.clauses.some((part: any) => matches(row, part));
    const key = h.columns.get(condition.column)!;
    if (condition.kind === "eq") return row[key] === condition.value;
    if (condition.kind === "in") return condition.values.includes(row[key]);
    throw new Error("Unsupported synthetic predicate");
  }
  return {
    schema,
    // No real database module, connection, pool or Redis module is imported.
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
          for: h.lock,
          then: (resolve: any, reject: any) => {
            h.reads.push({ table, condition, limit: cap });
            if (h.failReadTable === table) return Promise.reject(new Error("Synthetic evidence read unavailable")).then(resolve, reject);
            const matchesCondition = (h.tables.get(table) || []).filter(row => matches(row, condition));
            let rows = structuredClone(cap === undefined ? matchesCondition : matchesCondition.slice(0, cap));
            if (h.afterRead) rows = h.afterRead(table, rows);
            return Promise.resolve(rows).then(resolve, reject);
          },
        };
        return chain;
      },
      insert: h.insert, update: h.update, delete: h.remove, transaction: h.transaction,
    },
  };
});

import { getTableColumns } from "drizzle-orm";
import { schema } from "./db";
import { clearPermissionsCache } from "./permissionMiddleware";
import * as projection from "./maintenanceCustomerAccountProjection";
import { maintenanceCustomerAccountRouter } from "./maintenanceCustomerAccountRouter";

const storeId = "status-store-a";
const requestId = "55555555-5555-4555-8555-555555555555";
const otherRequestId = "66666666-6666-4666-8666-666666666666";
const key: MaintenanceCustomerAccountKey = { kind: "profile", customerProfileId: "profile-a" };
const ctx = { req: {}, res: {}, user: { userId: "status-employee", storeId, role: "user", name: "Synthetic employee" } };
const api = (context: any = ctx) => maintenanceCustomerAccountRouter.createCaller(context);
const effects = [h.insert, h.update, h.remove, h.transaction, h.lock, h.finance, h.cash, h.journal,
  h.period, h.attribution, h.event, h.transition, h.resolve, h.create, h.increase];
const snapshot = JSON.stringify(createSimpleMaintenanceSnapshot({
  partSource: "none", quantity: 1, partCharge: 0, laborCharge: 10000,
  actualPartCost: null, actualLaborCost: 0, chargeAmount: 10000,
}));

function grant(grants = ["maintenanceFinancialDelivery", "debtsView", "debtsManage"]) {
  clearPermissionsCache();
  h.tables.set(schema.userPermissions, [{ userId: ctx.user.userId, ...Object.fromEntries(grants.map(name => [name, true])) }]);
}
function contains(condition: any, column: any, value: any): boolean {
  return condition?.kind === "eq" && condition.column === column && condition.value === value ||
    Boolean(condition?.clauses?.some((part: any) => contains(part, column, value)));
}
function save(metadata: MaintenanceCustomerAccountReceiptMetadata) {
  h.tables.get(schema.maintenanceEvents)![0].metadata = JSON.stringify(metadata);
}
function rehash(metadata: MaintenanceCustomerAccountReceiptMetadata) {
  metadata.requestPayloadHash = projection.sha256({ requestId: metadata.requestId, requestPayload: metadata.requestPayload });
  save(metadata);
}
function statusInput(metadata: MaintenanceCustomerAccountReceiptMetadata) {
  return { operation: metadata.requestPayload.operation, requestId, previewRevision: metadata.requestPayload.previewRevision };
}
function seed(
  operation: "settlement" | "debt_payment" = "settlement",
  method: "cash" | "card" | "credit" | "transfer" = "cash",
  customerKey: MaintenanceCustomerAccountKey = key,
  aggregate = false,
): MaintenanceCustomerAccountReceiptMetadata {
  customerKey = structuredClone(customerKey);
  const id = `mca-receipt-${projection.sha256(`${storeId}\0${requestId}`).slice(0, 52)}`;
  const collection = operation === "debt_payment";
  const creditSource = collection || method === "credit";
  const allocation: any = collection
    ? aggregate ? { target: "debt_account", debtId: "debt-a", amountIqd: 10000 }
      : { target: "repair", maintenanceId: "repair-a", debtId: "debt-a", amountIqd: 10000 }
    : { maintenanceId: "repair-a", debtId: method === "credit" ? "debt-a" : null, amountIqd: 10000 };
  const plan: any = {
    customerKey, selectionMode: "selected", paymentMethod: method,
    allocations: [{ ...allocation, ...(!collection && method === "credit" ? { debtId: null } : {}) }],
    totalIqd: 10000, review: { required: false, reasons: [] },
    ...(!collection ? { existingDebtId: null, maintenanceIds: ["repair-a"] } : {}),
  };
  const projectionRevisionAtWrite = "b".repeat(64);
  const requestPayload: any = {
    operation, plan, previewRevision: projection.sha256({ projectionRevision: projectionRevisionAtWrite, plan }),
    confirmSelectedRepairWithoutPhone: customerKey.kind === "repair",
  };
  const metadata: MaintenanceCustomerAccountReceiptMetadata = {
    schema: "maintenance_customer_receipt", version: 1, receiptId: id, requestId,
    kind: collection ? "delivered_credit_collection" : "ready_settlement", customerKey,
    requestPayload, requestPayloadHash: projection.sha256({ requestId, requestPayload }),
    projectionRevisionAtWrite, anchorMaintenanceId: "repair-a", totalIqd: 10000, paymentMethod: method,
    allocations: [allocation], cashTransactionId: method === "cash" ? "cash-a" : null,
    journalEntryId: method === "credit" ? null : "journal-a",
    debtTransactionIds: !collection && method === "credit" ? ["source-a"] : [],
    debtPayments: collection ? [{ debtId: "debt-a", debtPaymentId: "payment-a", amountIqd: 10000 }] : [],
  };
  h.tables.set(schema.maintenanceEvents, [{
    id, storeId, maintenanceType: "external", eventType: "customer_account_receipt", maintenanceId: "repair-a",
    metadata: JSON.stringify(metadata), createdAt: new Date("2026-12-01T10:00:00Z"),
  }]);
  h.tables.set(schema.externalMaintenance, [{
    id: "repair-a", storeId, customerProfileId: customerKey.kind === "profile" ? customerKey.customerProfileId : null,
    customerName: "Synthetic customer", customerPhone: customerKey.kind === "repair" ? null : "07701234567",
    deviceModel: "Synthetic device", receivedDate: "2026-12-01", completedDate: "2026-12-01",
    createdAt: new Date("2026-12-01T08:00:00Z"), deliveredAt: new Date("2026-12-01T09:00:00Z"),
    status: "delivered", qaStatus: "not_started", chargeAmount: 10000, workflowTemplateSnapshot: snapshot,
    paymentMethod: creditSource ? "credit" : method, linkedDebtId: creditSource ? "debt-a" : null,
    cashTransactionId: !collection ? metadata.cashTransactionId : null,
    journalEntryId: !collection ? metadata.journalEntryId : null,
  }]);
  if (creditSource) {
    h.tables.set(schema.debts, [{
      id: "debt-a", storeId, customerProfileId: customerKey.kind === "profile" ? customerKey.customerProfileId : null,
      customerName: "Synthetic customer", customerPhone: customerKey.kind === "repair" ? null : "07701234567",
      direction: "receivable", currency: "IQD", status: collection ? "paid" : "active",
      totalAmount: "10000.00", paidAmount: collection ? "10000.00" : "0.00",
      remainingAmount: collection ? "0.00" : "10000.00", legacyOpeningTotalAmount: null,
    }]);
    h.tables.set(schema.debtTransactions, [{
      id: "source-a", debtId: "debt-a", type: "purchase", amount: "10000.00", saleId: null,
      externalMaintenanceId: "repair-a", notes: collection ? "Earlier delivery" : `Receipt ${id}`,
    }]);
  }
  if (collection) h.tables.set(schema.debtPayments, [{
    id: "payment-a", debtId: "debt-a", amount: "10000.00", paymentMethod: method, notes: `Receipt ${id}`,
  }]);
  if (method === "cash") h.tables.set(schema.cashRegisterTransactions, [{
    id: "cash-a", storeId, transactionType: collection ? "debt_collection" : "maintenance_collection",
    direction: "in", currency: "IQD", amountIQD: 10000, amountUSD: "0.00",
    referenceType: "maintenance_customer_receipt", referenceId: id,
  }]);
  if (method !== "credit") h.tables.set(schema.journalEntries, [{
    id: "journal-a", storeId, entryType: collection ? "debt_collection" : "maintenance",
    debitAmountIQD: 10000, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00",
    referenceType: "maintenance_customer_receipt", referenceId: id,
  }]);
  return metadata;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.tables.clear(); h.columns.clear(); h.reads.length = 0; h.failReadTable = null; h.afterRead = null;
  for (const table of [schema.userPermissions, schema.subscriptions, schema.externalMaintenance, schema.maintenancePartRequests,
    schema.maintenanceEvents, schema.debts, schema.debtTransactions, schema.debtPayments,
    schema.cashRegisterTransactions, schema.journalEntries, schema.maintenanceReceivableLocks]) {
    h.tables.set(table, []);
    for (const [name, column] of Object.entries(getTableColumns(table))) h.columns.set(column, name);
  }
  for (const effect of effects) effect.mockImplementation(() => { throw new Error("Status must never write, lock or execute"); });
  grant();
});
afterEach(() => {
  for (const effect of effects) expect(effect).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("UX-01 read-only maintenance customer receipt status (no DB)", () => {
  it("is a protected query, not a mutation", () => {
    expect(maintenanceCustomerAccountRouter._def.procedures.receiptStatus._def.type).toBe("query");
  });

  it.each([
    ["settlement", "cash"], ["settlement", "card"], ["settlement", "credit"],
    ["debt_payment", "cash"], ["debt_payment", "card"], ["debt_payment", "transfer"],
  ] as const)("returns only a receipt ID for proven %s/%s, repeatedly without any effect", async (operation, method) => {
    const metadata = seed(operation, method);
    const before = structuredClone([...h.tables.values()]);
    for (let i = 0; i < 3; i++) expect(await api().receiptStatus(statusInput(metadata)))
      .toEqual({ status: "applied", receiptId: metadata.receiptId });
    expect([...h.tables.values()]).toEqual(before);
    const read = h.reads.find(item => item.table === schema.maintenanceEvents)!;
    expect(read.limit).toBe(1);
    expect(contains(read.condition, schema.maintenanceEvents.storeId, storeId)).toBe(true);
    expect(contains(read.condition, schema.maintenanceEvents.id, metadata.receiptId)).toBe(true);
    expect(contains(read.condition, schema.maintenanceEvents.maintenanceType, "external")).toBe(true);
    expect(contains(read.condition, schema.maintenanceEvents.eventType, "customer_account_receipt")).toBe(true);
  });

  it.each([
    { kind: "phone", normalizedPhone: "07701234567" },
    { kind: "repair", maintenanceId: "repair-a" },
  ] as const)("proves legacy identity %j without inferring a customer from a name", async customerKey => {
    const metadata = seed("settlement", "card", customerKey);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "applied", receiptId: metadata.receiptId });
  });

  it("supports an explicit aggregate debt-account receipt without manufacturing device allocations", async () => {
    const metadata = seed("debt_payment", "transfer", key, true);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "applied", receiptId: metadata.receiptId });
  });

  it("uses the original projection revision, not the changed post-write projection", async () => {
    const metadata = seed();
    const current = await projection.buildCustomerAccountProjection({
      storeId, customerKey: key, canViewLinkedDebt: true,
      capabilities: { canView: true, canViewLinkedDebt: true, canSettleReady: true, canCollectDeliveredCredit: true, canReadInvoice: true },
    });
    expect(current.projectionRevision).not.toBe(metadata.projectionRevisionAtWrite);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "applied", receiptId: metadata.receiptId });
  });

  it("an eligible unpaid plan with no receipt stays unconfirmed; no execution fallback", async () => {
    const metadata = seed();
    const row = h.tables.get(schema.externalMaintenance)![0];
    Object.assign(row, { status: "completed", paymentMethod: null, deliveredAt: null, cashTransactionId: null, journalEntryId: null });
    h.tables.set(schema.maintenanceEvents, []);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    expect(h.reads.filter(item => item.table !== schema.userPermissions)).toHaveLength(1);
  });

  it("a missing result may become applied after a late committed receipt, with no retry", async () => {
    const metadata = seed("debt_payment", "cash");
    const event = h.tables.get(schema.maintenanceEvents)![0];
    h.tables.set(schema.maintenanceEvents, []);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    h.tables.set(schema.maintenanceEvents, [event]);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "applied", receiptId: metadata.receiptId });
  });

  it("requires authentication before any lookup", async () => {
    const metadata = seed();
    await expect(api({ ...ctx, user: null }).receiptStatus(statusInput(metadata))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.reads).toHaveLength(0);
  });

  it.each(["settlement", "debt_payment"] as const)("requires financial-delivery permission before %s lookup", async operation => {
    const metadata = seed(operation);
    grant(["maintenanceView", "debtsView", "debtsManage"]);
    await expect(api().receiptStatus(statusInput(metadata))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads.every(item => item.table === schema.userPermissions)).toBe(true);
  });

  it.each(["debtsView", "debtsManage"])("requires %s before looking up even a missing debt-payment receipt", async missing => {
    const metadata = seed("debt_payment");
    grant(["maintenanceFinancialDelivery", "debtsView", "debtsManage"].filter(item => item !== missing));
    h.tables.set(schema.maintenanceEvents, []);
    await expect(api().receiptStatus(statusInput(metadata))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads.every(item => item.table === schema.userPermissions)).toBe(true);
  });

  it.each(["cash", "card", "credit"] as const)("settlement/%s keeps existing execution authority without granting extra debt disclosure", async method => {
    const metadata = seed("settlement", method);
    grant(["maintenanceFinancialDelivery"]);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "applied", receiptId: metadata.receiptId });
  });

  it.each(["store_admin", "admin", "root"])("preserves the existing %s permission bypass but not store isolation", async role => {
    const metadata = seed();
    grant([]);
    expect(await api({ ...ctx, user: { ...ctx.user, role } }).receiptStatus(statusInput(metadata)))
      .toEqual({ status: "applied", receiptId: metadata.receiptId });
    expect(await api({ ...ctx, user: { ...ctx.user, role, storeId: "foreign-store" } }).receiptStatus(statusInput(metadata)))
      .toEqual({ status: "unconfirmed" });
  });

  it.each(["", "default"])("refuses invalid store context %s before receipt reads", async invalid => {
    const metadata = seed();
    await expect(api({ ...ctx, user: { ...ctx.user, storeId: invalid } }).receiptStatus(statusInput(metadata)))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads.every(item => item.table === schema.userPermissions)).toBe(true);
  });

  it.each([
    { requestId: "not-a-uuid" }, { previewRevision: "not-a-digest" }, { operation: "execute" },
    { storeId: "foreign-store" }, { plan: {} }, { requestId: "" },
  ])("rejects malformed or extra status input %j without receipt reads", async changed => {
    const metadata = seed();
    await expect(api().receiptStatus({ ...statusInput(metadata), ...changed } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reads.every(item => item.table === schema.userPermissions)).toBe(true);
  });

  it.each([
    { requestId: otherRequestId }, { previewRevision: "f".repeat(64) }, { operation: "debt_payment" },
  ] as const)("returns unconfirmed without leaking a receipt for lookup mismatch %j", async changed => {
    const metadata = seed();
    expect(await api().receiptStatus({ ...statusInput(metadata), ...changed })).toEqual({ status: "unconfirmed" });
  });

  it.each([
    { storeId: "foreign-store" }, { id: "wrong-id" }, { maintenanceType: "internal" },
    { eventType: "delivered" }, { maintenanceId: "other-anchor" }, { metadata: "not-json" },
    { metadata: "{}" }, { metadata: null },
  ])("treats absent/malformed/wrong-scope event %j as unconfirmed", async changed => {
    const metadata = seed();
    Object.assign(h.tables.get(schema.maintenanceEvents)![0], changed);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it("defensively rejects a foreign event even if an adapter ignores the scoped predicate", async () => {
    const metadata = seed();
    h.afterRead = (table, rows) => table === schema.maintenanceEvents ? rows.map(row => ({ ...row, storeId: "foreign-store" })) : rows;
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it.each([
    (m: any) => { m.receiptId = "other-receipt"; },
    (m: any) => { m.requestId = otherRequestId; },
    (m: any) => { m.kind = "delivered_credit_collection"; },
    (m: any) => { m.totalIqd++; },
    (m: any) => { m.paymentMethod = "card"; },
    (m: any) => { m.customerKey = { kind: "profile", customerProfileId: "profile-b" }; },
    (m: any) => { m.requestPayload.plan.totalIqd++; },
    (m: any) => { m.requestPayload.plan.customerKey.customerProfileId = "profile-b"; },
    (m: any) => { m.requestPayload.plan.allocations[0].amountIqd++; },
    (m: any) => { m.requestPayload.previewRevision = "f".repeat(64); },
    (m: any) => { m.projectionRevisionAtWrite = "f".repeat(64); },
    (m: any) => { m.allocations[0].amountIqd++; },
  ])("rejects metadata/payload mismatch #%# even when its payload hash is recomputed", async mutate => {
    const metadata = seed();
    const input = statusInput(metadata);
    mutate(metadata); rehash(metadata);
    expect(await api().receiptStatus(input)).toEqual({ status: "unconfirmed" });
  });

  it("rejects a matching stored preview string that is not the digest of the stored pre-write projection and plan", async () => {
    const metadata = seed();
    metadata.requestPayload.previewRevision = "e".repeat(64);
    rehash(metadata);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    expect(h.reads.some(item => item.table === schema.externalMaintenance)).toBe(false);
  });

  it("rejects a corrupted payload hash without falling through to proof or execution", async () => {
    const metadata = seed(); metadata.requestPayloadHash = "f".repeat(64); save(metadata);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    expect(h.reads.some(item => item.table === schema.externalMaintenance)).toBe(false);
  });

  it("does not accept a changed account/amount even if a coherent new digest and payload hash are stored", async () => {
    const metadata = seed(); const input = statusInput(metadata);
    metadata.requestPayload.plan.customerKey = { kind: "profile", customerProfileId: "profile-b" };
    metadata.requestPayload.plan.totalIqd = 20000;
    metadata.requestPayload.previewRevision = projection.sha256({ projectionRevision: metadata.projectionRevisionAtWrite, plan: metadata.requestPayload.plan });
    rehash(metadata);
    expect(await api().receiptStatus(input)).toEqual({ status: "unconfirmed" });
  });

  it("retains explicit no-phone identity confirmation in receipt evidence", async () => {
    const metadata = seed("settlement", "card", { kind: "repair", maintenanceId: "repair-a" });
    metadata.requestPayload.confirmSelectedRepairWithoutPhone = false; rehash(metadata);
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it.each(["cash-missing", "cash-reference", "cash-direction", "cash-currency", "journal-missing", "journal-amount", "repair-missing", "repair-owner", "repair-charge"])(
    "requires durable settlement evidence, not just valid JSON: %s", async failure => {
      const metadata = seed();
      if (failure === "cash-missing") h.tables.set(schema.cashRegisterTransactions, []);
      if (failure === "cash-reference") h.tables.get(schema.cashRegisterTransactions)![0].referenceType = "unrelated";
      if (failure === "cash-direction") h.tables.get(schema.cashRegisterTransactions)![0].direction = "out";
      if (failure === "cash-currency") h.tables.get(schema.cashRegisterTransactions)![0].currency = "USD";
      if (failure === "journal-missing") h.tables.set(schema.journalEntries, []);
      if (failure === "journal-amount") h.tables.get(schema.journalEntries)![0].debitAmountIQD = 9999;
      if (failure === "repair-missing") h.tables.set(schema.externalMaintenance, []);
      if (failure === "repair-owner") h.tables.get(schema.externalMaintenance)![0].customerProfileId = "profile-b";
      if (failure === "repair-charge") h.tables.get(schema.externalMaintenance)![0].chargeAmount++;
      expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    }
  );

  it.each(["payment-missing", "payment-amount", "payment-method", "payment-reference", "source-missing", "source-amount", "source-owner", "debt-foreign", "debt-profile", "debt-direction", "journal-reference"])(
    "requires durable collection evidence for %s even on a fully paid current debt", async failure => {
      const metadata = seed("debt_payment", "cash");
      if (failure === "payment-missing") h.tables.set(schema.debtPayments, []);
      if (failure === "payment-amount") h.tables.get(schema.debtPayments)![0].amount = "9999.00";
      if (failure === "payment-method") h.tables.get(schema.debtPayments)![0].paymentMethod = "card";
      if (failure === "payment-reference") h.tables.get(schema.debtPayments)![0].notes = "Other receipt";
      if (failure === "source-missing") h.tables.set(schema.debtTransactions, []);
      if (failure === "source-amount") h.tables.get(schema.debtTransactions)![0].amount = "9999.00";
      if (failure === "source-owner") h.tables.get(schema.debtTransactions)![0].externalMaintenanceId = "foreign-repair";
      if (failure === "debt-foreign") h.tables.get(schema.debts)![0].storeId = "foreign-store";
      if (failure === "debt-profile") h.tables.get(schema.debts)![0].customerProfileId = "profile-b";
      if (failure === "debt-direction") h.tables.get(schema.debts)![0].direction = "payable";
      if (failure === "journal-reference") h.tables.get(schema.journalEntries)![0].referenceId = "other-receipt";
      expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
    }
  );

  it("does not mistake a different valid receipt in the account for this request", async () => {
    const metadata = seed(); const originalId = metadata.receiptId;
    metadata.requestId = otherRequestId;
    metadata.receiptId = `mca-receipt-${projection.sha256(`${storeId}\0${otherRequestId}`).slice(0, 52)}`;
    rehash(metadata);
    const rows = h.tables.get(schema.maintenanceEvents)!;
    rows[0].id = metadata.receiptId;
    rows.push({ ...rows[0], id: originalId, metadata: "{}" });
    h.tables.get(schema.cashRegisterTransactions)![0].referenceId = metadata.receiptId;
    h.tables.get(schema.journalEntries)![0].referenceId = metadata.receiptId;
    expect(await api().receiptStatus({ ...statusInput(metadata), requestId })).toEqual({ status: "unconfirmed" });
  });

  it("requires the proven metadata to be exactly the candidate read, including the original revision", async () => {
    const metadata = seed();
    let reads = 0;
    h.afterRead = (table, rows) => {
      if (table !== schema.maintenanceEvents || ++reads === 1) return rows;
      return rows.map(row => {
        const changed = JSON.parse(row.metadata);
        changed.projectionRevisionAtWrite = "e".repeat(64);
        return { ...row, metadata: JSON.stringify(changed) };
      });
    };
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it("returns unconfirmed when evidence cannot be read, never a financial retry", async () => {
    const metadata = seed(); h.failReadTable = schema.journalEntries;
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it("does not confirm a candidate that is absent from the proven receipt projection", async () => {
    const metadata = seed();
    let reads = 0;
    h.afterRead = (table, rows) => table === schema.maintenanceEvents && ++reads > 1 ? [] : rows;
    expect(await api().receiptStatus(statusInput(metadata))).toEqual({ status: "unconfirmed" });
  });

  it("a receipt lookup failure propagates without confirming success or issuing a write", async () => {
    const metadata = seed(); h.failReadTable = schema.maintenanceEvents;
    await expect(api().receiptStatus(statusInput(metadata))).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
