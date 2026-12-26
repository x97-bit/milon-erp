import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  values: vi.fn(),
  onDuplicateKeyUpdate: vi.fn(),
  set: vi.fn(),
  audit: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  notify: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.innerJoin = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.offset = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => Promise.resolve(mocks.selectQueue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.selectQueue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    externalMaintenance: { id: "id", storeId: "storeId", status: "status", customerPhone: "customerPhone", customerName: "customerName", chargeAmount: "chargeAmount" },
    externalMaintenanceParts: { id: "id", externalMaintenanceId: "externalMaintenanceId", inventoryId: "inventoryId" },
    maintenanceEvents: { id: "event.id", storeId: "event.storeId", maintenanceType: "event.maintenanceType", maintenanceId: "event.maintenanceId", eventType: "event.eventType", createdAt: "event.createdAt" },
    maintenanceDiagnoses: { id: "diagnosis.id", storeId: "diagnosis.storeId", externalMaintenanceId: "diagnosis.externalMaintenanceId", version: "diagnosis.version" },
    maintenanceEstimates: { id: "estimate.id", storeId: "estimate.storeId", externalMaintenanceId: "estimate.externalMaintenanceId", diagnosisId: "estimate.diagnosisId", version: "estimate.version", status: "estimate.status", validUntil: "estimate.validUntil" },
    maintenanceEstimateItems: { id: "estimateItem.id", storeId: "estimateItem.storeId", estimateId: "estimateItem.estimateId", itemType: "estimateItem.itemType", inventoryId: "estimateItem.inventoryId", quantity: "estimateItem.quantity" },
    maintenancePartRequests: { id: "partRequest.id", storeId: "partRequest.storeId", externalMaintenanceId: "partRequest.externalMaintenanceId", estimateId: "partRequest.estimateId", estimateItemId: "partRequest.estimateItemId", inventoryId: "partRequest.inventoryId", supplierId: "partRequest.supplierId", status: "partRequest.status", depositAmount: "partRequest.depositAmount", depositRefundAmount: "partRequest.depositRefundAmount", createdAt: "partRequest.createdAt" },
    maintenanceQaInspections: { id: "qa.id", storeId: "qa.storeId", externalMaintenanceId: "qa.externalMaintenanceId", createdAt: "qa.createdAt" },
    maintenanceReceivableLocks: { id: "lock.id", storeId: "lock.storeId", customerKey: "lock.customerKey" },
    inventory: { id: "id", storeId: "storeId", productType: "productType", quantity: "quantity", reservedQuantity: "reservedQuantity" },
    inventoryMovements: { id: "id" },
    warrantyClaims: { id: "warrantyClaim.id", storeId: "warrantyClaim.storeId", maintenanceId: "warrantyClaim.maintenanceId", warrantyId: "warrantyClaim.warrantyId", decision: "warrantyClaim.decision", status: "warrantyClaim.status" },
    warranties: { id: "warranty.id", storeId: "warranty.storeId" },
    suppliers: { id: "supplier.id", storeId: "supplier.storeId", name: "supplier.name" },
    debts: { id: "id", storeId: "storeId", customerPhone: "customerPhone", customerName: "customerName", status: "status", currency: "currency" },
    debtTransactions: { id: "id", debtId: "debtId", externalMaintenanceId: "externalMaintenanceId" },
    subscriptions: { storeId: "storeId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  ne: vi.fn((...args) => ({ type: "ne", args })),
  and: vi.fn((...args) => ({ type: "and", args })),
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
  gte: vi.fn(), lte: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn((...args) => ({ type: "inArray", args })),
}));

vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; },
}));

vi.mock("./notificationRouter", () => ({ createStoreNotification: mocks.notify }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: "employee-qa" })) }));

const { externalMaintenanceRouter } = await import("./maintenanceRouter");
const { db } = await import("./db");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

describe("external maintenance operational traceability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.onDuplicateKeyUpdate.mockResolvedValue({});
    mocks.values.mockImplementation(() => ({ onDuplicateKeyUpdate: mocks.onDuplicateKeyUpdate }));
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.delete.mockImplementation(() => ({ where: vi.fn().mockResolvedValue({}) }));
    (db.transaction as any).mockImplementation(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete }));
    mocks.cash.mockResolvedValue({ id: "cash-a", sessionId: "session-a" });
    mocks.journal.mockResolvedValue({ id: "journal-a", sequenceNumber: 3 });
  });

  it("creates the received repair and its first immutable event in one transaction", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.create({
      customerName: "عميل", customerPhone: "0770", deviceModel: "iPhone 15",
      issueDescription: "الشاشة لا تعمل", receivedDate: "2026-09-07",
      intakeScreenCondition: "cracked", intakeBodyCondition: "good", intakePowersOn: false,
      privacyAcknowledged: true,
    })).resolves.toMatchObject({ id: expect.any(String) });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", status: "received", deviceModel: "iPhone 15" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ maintenanceType: "external", eventType: "received", toStatus: "received" }));
  });

  it("rejects intake before privacy and condition checks are acknowledged", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.create({
      customerName: "عميل", customerPhone: "0770", deviceModel: "iPhone 15",
      issueDescription: "الشاشة لا تعمل", receivedDate: "2026-09-07",
    } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("starts work through the state machine and writes a status event", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "received", startedAt: null }]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.update({ id: "repair-a", data: { status: "in_progress" } })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "in_progress", startedAt: expect.any(Date) }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "status_changed", fromStatus: "received", toStatus: "in_progress" }));
  });

  it("returns event history only after proving the repair belongs to the caller store", async () => {
    queue(
      [{ id: "repair-a" }],
      [{ id: "event-a", eventType: "received", maintenanceId: "repair-a" }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.history({ id: "repair-a" })).resolves.toEqual([{ id: "event-a", eventType: "received", maintenanceId: "repair-a" }]);
    queue([]);
    await expect(caller.history({ id: "foreign-repair" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects diagnosis creation for a repair outside the caller store", async () => {
    queue([]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.recordDiagnosis({
      id: "foreign-repair", symptomSummary: "لا يعمل", findings: "عطل في الطاقة", proposedWork: "فحص دائرة الطاقة",
      beforeChecks: { display: "not_tested", touch: "not_tested", cameras: "not_tested", audio: "not_tested", charging: "fail", connectivity: "not_tested", buttons: "not_tested", biometrics: "not_tested" },
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("increments diagnosis versions and starts a received repair with an immutable event", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "received", startedAt: null, startedByUserId: null, startedByEmployeeId: null }],
      [{ maxVersion: 2 }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.recordDiagnosis({
      id: "repair-a", symptomSummary: "لا يشحن", findings: "منفذ الشحن تالف", rootCause: "رطوبة", proposedWork: "تبديل منفذ الشحن",
      beforeChecks: { display: "pass", touch: "pass", cameras: "pass", audio: "pass", charging: "fail", connectivity: "pass", buttons: "pass", biometrics: "not_tested" },
    })).resolves.toMatchObject({ version: 3 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", externalMaintenanceId: "repair-a", version: 3, findings: "منفذ الشحن تالف" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "in_progress", startedAt: expect.any(Date) }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "diagnosis_recorded", fromStatus: "received", toStatus: "in_progress" }));
  });

  it("rejects an estimate when the diagnosis does not belong to the same repair", async () => {
    queue([{ id: "repair-a", status: "in_progress" }], []);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.createEstimate({
      id: "repair-a", diagnosisId: "foreign-diagnosis", scopeSummary: "تبديل الشاشة",
      items: [{ itemType: "labor", description: "أجور العمل", quantity: 1, unitPrice: 20_000 }], discountAmount: 0,
      validUntil: "2099-09-30", expectedDurationDays: 2,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("calculates estimate totals on the server, increments the version, and preserves approved history", async () => {
    queue(
      [{ id: "repair-a", status: "in_progress" }],
      [{ id: "diagnosis-a" }],
      [{ maxVersion: 4 }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.createEstimate({
      id: "repair-a", diagnosisId: "diagnosis-a", scopeSummary: "تبديل الشاشة وفحص الجهاز",
      items: [
        { itemType: "part", description: "شاشة", quantity: 1, unitPrice: 70_000 },
        { itemType: "labor", description: "أجور العمل", quantity: 1, unitPrice: 20_000 },
      ],
      discountAmount: 5_000, validUntil: "2099-09-30", expectedDurationDays: 2,
    })).resolves.toMatchObject({ version: 5, totalAmount: 85_000 });
    expect(mocks.set).toHaveBeenCalledWith({ status: "superseded" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ version: 5, partsTotal: 70_000, laborTotal: 20_000, totalAmount: 85_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ lineTotal: 70_000 }), expect.objectContaining({ lineTotal: 20_000 })]));
  });

  it("strictly rejects a caller-controlled total in the estimate contract", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.createEstimate({
      id: "repair-a", diagnosisId: "diagnosis-a", scopeSummary: "تبديل الشاشة",
      items: [{ itemType: "labor", description: "أجور العمل", quantity: 1, unitPrice: 20_000 }], discountAmount: 0,
      validUntil: "2099-09-30", expectedDurationDays: 2, totalAmount: 1,
    } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("only sends a valid draft estimate and moves the repair to awaiting approval", async () => {
    queue(
      [{ id: "repair-a", status: "in_progress" }],
      [{ id: "estimate-a", status: "draft", version: 2, totalAmount: 50_000, validUntil: "2099-09-30" }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.sendEstimate({ id: "repair-a", estimateId: "estimate-a" })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "sent", sentAt: expect.any(Date) }));
    expect(mocks.set).toHaveBeenCalledWith({ status: "awaiting_approval" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "estimate_sent", fromStatus: "in_progress", toStatus: "awaiting_approval" }));
  });

  it("rejects sending an estimate that is no longer a draft", async () => {
    queue([{ id: "repair-a", status: "in_progress" }], [{ id: "estimate-a", status: "approved", validUntil: "2099-09-30" }]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.sendEstimate({ id: "repair-a", estimateId: "estimate-a" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("requires a rejection reason and accepts a decision only on a sent estimate", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-a", decision: "rejected", customerName: "أحمد علي", evidence: "اتصال هاتفي موثق" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue([{ id: "repair-a", status: "awaiting_approval" }], [{ id: "estimate-a", status: "draft", validUntil: "2099-09-30" }]);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-a", decision: "approved", customerName: "أحمد علي", evidence: "موافقة خطية داخل المتجر" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("records approval evidence, supersedes the previous approved quote, and resumes work", async () => {
    queue(
      [{ id: "repair-a", status: "awaiting_approval" }],
      [{ id: "estimate-new", status: "sent", version: 3, totalAmount: 60_000, validUntil: "2099-09-30" }],
      [],
      [],
      [],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-new", decision: "approved", customerName: "أحمد علي", evidence: "رسالة واتساب محفوظة" })).resolves.toEqual({ success: true, status: "approved" });
    expect(mocks.set).toHaveBeenCalledWith({ status: "superseded" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "approved", decisionCustomerName: "أحمد علي", decisionEvidence: "رسالة واتساب محفوظة" }));
    expect(mocks.set).toHaveBeenCalledWith({ status: "in_progress" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "estimate_approved", toStatus: "in_progress" }));
  });

  it("reserves same-store inventory atomically when the customer approves a quoted part", async () => {
    queue(
      [{ id: "repair-a", status: "awaiting_approval" }],
      [{ id: "estimate-new", status: "sent", version: 1, totalAmount: 60_000, validUntil: "2099-09-30" }],
      [],
      [],
      [{ id: "estimate-item-a", itemType: "part", inventoryId: "part-a", description: "شاشة", quantity: 1 }],
      [{ id: "part-a", storeId: "store-a", productType: "spare_part", status: "in_stock", quantity: 3, reservedQuantity: 1, totalCostDinar: 8_000 }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-new", decision: "approved", customerName: "أحمد علي", evidence: "موافقة خطية" })).resolves.toEqual({ success: true, status: "approved" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ requestType: "inventory", status: "reserved", inventoryId: "part-a", quantity: 1 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "estimate_approved", toStatus: "in_progress" }));
  });

  it("creates a special-order request and waits for parts when an approved part is not in inventory", async () => {
    queue(
      [{ id: "repair-a", status: "awaiting_approval" }],
      [{ id: "estimate-new", status: "sent", version: 1, totalAmount: 60_000, validUntil: "2099-09-30" }],
      [],
      [],
      [{ id: "estimate-item-a", itemType: "part", inventoryId: null, description: "قطعة طلب خارجي", quantity: 1 }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-new", decision: "approved", customerName: "أحمد علي", evidence: "موافقة خطية" })).resolves.toEqual({ success: true, status: "approved" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ requestType: "special_order", status: "requested", description: "قطعة طلب خارجي" }));
    expect(mocks.set).toHaveBeenCalledWith({ status: "waiting_for_parts" });
  });

  it("returns a rejected quote to received with its reason preserved", async () => {
    queue(
      [{ id: "repair-a", status: "awaiting_approval" }],
      [{ id: "estimate-a", status: "sent", version: 1, totalAmount: 60_000, validUntil: "2099-09-30" }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.decideEstimate({ id: "repair-a", estimateId: "estimate-a", decision: "rejected", customerName: "أحمد علي", evidence: "اتصال هاتفي موثق", rejectionReason: "الكلفة أعلى من الميزانية" })).resolves.toEqual({ success: true, status: "rejected" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected", rejectionReason: "الكلفة أعلى من الميزانية" }));
    expect(mocks.set).toHaveBeenCalledWith({ status: "received" });
  });

  it("rejects completion without an approved estimate", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }], [], [], []);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 15_000, completedDate: "2026-09-07", parts: [] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("rejects completion when amount or part scope differs from the approved estimate", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }], [],
      [], [{ id: "estimate-a", status: "approved", totalAmount: 15_000, validUntil: "2099-09-30" }], [],
    );
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 14_000, completedDate: "2026-09-07", parts: [] })).rejects.toMatchObject({ code: "CONFLICT" });
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }], [],
      [], [{ id: "estimate-a", status: "approved", totalAmount: 15_000, validUntil: "2099-09-30" }],
      [{ itemType: "part", inventoryId: "screen", quantity: 1 }],
    );
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 15_000, completedDate: "2026-09-07", parts: [] })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("strictly rejects the removed caller-controlled parts cost", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.complete({ id: "repair-a", partsCost: 1, laborCost: 0, chargeAmount: 0, completedDate: "2026-09-07" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("rejects submitting the same repair to QA more than once", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "qa_pending", deviceModel: "iPhone" }]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 15_000, completedDate: "2026-09-07", parts: [] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("records one customer part deposit with cash and journal traces", async () => {
    queue(
      [{ id: "repair-a", customerName: "عميل", storeId: "store-a" }],
      [{ id: "request-a", externalMaintenanceId: "repair-a", requestType: "special_order", status: "ordered", depositAmount: 0 }],
      [{ totalAmount: 100_000 }],
      [{ deposits: 10_000 }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.recordPartDeposit({ id: "repair-a", requestId: "request-a", amount: 20_000, paymentMethod: "cash" })).resolves.toMatchObject({ success: true, cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 20_000, referenceType: "maintenance_part_request", referenceId: "request-a", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 20_000, entryType: "maintenance_part_deposit", referenceId: "request-a", executor: expect.anything() }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ depositAmount: 20_000, depositCashTransactionId: "cash-a", depositJournalEntryId: "journal-a" }));
  });

  it("refunds a part deposit once with auditable cash and journal outflows", async () => {
    queue(
      [{ id: "repair-a", customerName: "عميل", storeId: "store-a" }],
      [{ id: "request-a", externalMaintenanceId: "repair-a", storeId: "store-a", requestType: "special_order", status: "ordered", depositAmount: 20_000, depositRefundAmount: 0, depositPaymentMethod: "cash", depositCashTransactionId: "deposit-cash-a", depositJournalEntryId: "deposit-journal-a" }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.refundPartDeposit({ id: "repair-a", requestId: "request-a", paymentMethod: "cash" })).resolves.toMatchObject({ success: true, amount: 20_000, cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "maintenance_part_deposit_refund", direction: "out", amountIQD: 20_000, referenceId: "request-a", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "maintenance_part_deposit_refund", creditAmountIQD: 20_000, referenceId: "request-a", executor: expect.anything() }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ depositRefundAmount: 20_000, depositRefundCashTransactionId: "cash-a", depositRefundJournalEntryId: "journal-a", depositRefundedByEmployeeId: "employee-qa" }));

    queue(
      [{ id: "repair-a", customerName: "عميل", storeId: "store-a" }],
      [{ id: "request-a", externalMaintenanceId: "repair-a", storeId: "store-a", requestType: "special_order", status: "ordered", depositAmount: 20_000, depositRefundAmount: 20_000, depositPaymentMethod: "cash", depositCashTransactionId: "deposit-cash-a", depositJournalEntryId: "deposit-journal-a" }],
    );
    await expect(caller.refundPartDeposit({ id: "repair-a", requestId: "request-a", paymentMethod: "cash" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "electronic"])("rejects a cash refund with absent or different original channel (%s) without posting", async (depositPaymentMethod) => {
    queue(
      [{ id: "repair-a", customerName: "عميل", storeId: "store-a" }],
      [{ id: "request-a", externalMaintenanceId: "repair-a", storeId: "store-a", requestType: "special_order", status: "ordered", depositAmount: 20_000, depositRefundAmount: 0, depositPaymentMethod }],
    );
    await expect(externalMaintenanceRouter.createCaller(ownerContext).refundPartDeposit({ id: "repair-a", requestId: "request-a", paymentMethod: "cash" })).rejects.toMatchObject({ code: "CONFLICT", message: "رد وديعة القطعة يجب أن يحافظ على قناة القبض الأصلية" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("derives a passed QA result, records the immutable attempt, and marks a linked warranty resolved", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "qa_pending", assignedTechnicianEmployeeId: "tech-a", deviceModel: "iPhone", customerName: "عميل", completedDate: "2026-09-07", partsCost: 4_000, laborCost: 5_000 }],
      [{ id: "claim-a", warrantyId: "warranty-a", status: "in_progress" }],
    );
    const checklist = { repairedIssue: "pass", powerAndBoot: "pass", displayAndTouch: "pass", chargingAndBattery: "pass", audio: "pass", cameras: "pass", connectivity: "pass", biometrics: "not_applicable", privacyAndCustomerData: "pass" } as const;
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.submitQa({ id: "repair-a", checklist })).resolves.toEqual({ success: true, status: "completed", qaStatus: "passed" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ externalMaintenanceId: "repair-a", result: "passed", checklist: expect.any(String) }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "completed", qaStatus: "passed", qaInspectionId: expect.any(String) }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "resolved", resolution: "repaired", costDinar: 9_000 }));
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "maintenance_ready", relatedEntityId: "repair-a" }));
  });

  it("returns a failed QA attempt to the technician and keeps the failure evidence", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "qa_pending", assignedTechnicianEmployeeId: "tech-a", deviceModel: "iPhone" }]);
    const checklist = { repairedIssue: "fail", powerAndBoot: "pass", displayAndTouch: "pass", chargingAndBattery: "pass", audio: "pass", cameras: "pass", connectivity: "pass", biometrics: "not_applicable", privacyAndCustomerData: "pass" } as const;
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    await expect(caller.submitQa({ id: "repair-a", checklist, failureReason: "العطل الأساسي ما زال ظاهراً" })).resolves.toEqual({ success: true, status: "in_progress", qaStatus: "failed" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ result: "failed", failureReason: "العطل الأساسي ما زال ظاهراً" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "in_progress", qaStatus: "failed", qaPassedAt: null }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("allows an approved warranty repair to complete only at zero customer charge", async () => {
    const caller = externalMaintenanceRouter.createCaller(ownerContext);
    queue([{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }], [], [{ id: "claim-a" }]);
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 1, completedDate: "2026-09-07", parts: [] })).rejects.toMatchObject({ code: "CONFLICT" });
    queue([{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }], [], [{ id: "claim-a" }], []);
    await expect(caller.complete({ id: "repair-a", laborCost: 5_000, chargeAmount: 0, completedDate: "2026-09-07", parts: [] })).resolves.toEqual({ success: true, status: "qa_pending", partsCost: 0 });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "qa_pending", qaStatus: "pending", chargeAmount: 0, partsCost: 0 }));
  });

  it("rejects an unavailable inventory part before it can create a partial completion", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }],
      [],
      [],
      [{ id: "estimate-a", status: "approved", totalAmount: 15_000, validUntil: "2099-09-30" }],
      [{ itemType: "part", inventoryId: "foreign-part", quantity: 1 }],
      [],
      [],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.complete({
      id: "repair-a", laborCost: 5_000, chargeAmount: 15_000, completedDate: "2026-09-03",
      parts: [{ inventoryId: "foreign-part", quantity: 1 }],
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("commits the consumed part, inventory movement, and completed repair together", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "in_progress", deviceModel: "iPhone" }],
      [],
      [],
      [{ id: "estimate-a", status: "approved", totalAmount: 15_000, validUntil: "2099-09-30" }],
      [{ itemType: "part", inventoryId: "part-a", quantity: 1 }],
      [],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", productType: "spare_part", quantity: 2, reservedQuantity: 0, status: "in_stock", totalCostDinar: 4_000, purchasePriceDinar: 3_000, imei: null }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.complete({
      id: "repair-a", laborCost: 5_000, chargeAmount: 15_000, completedDate: "2026-09-03",
      parts: [{ inventoryId: "part-a", quantity: 1 }],
    })).resolves.toEqual({ success: true, status: "qa_pending", partsCost: 4_000 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ externalMaintenanceId: "repair-a", inventoryId: "part-a", costDinar: 4_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "external_maintenance", referenceId: "repair-a" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "qa_pending", qaStatus: "pending", partsCost: 4_000 }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("rejects delivery when the repair is not a completed record of the caller's store", async () => {
    queue([]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.deliver({ id: "repair-b", paymentMethod: "cash" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("creates an explicitly linked debt transaction when a completed repair is delivered on credit", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "completed", qaStatus: "passed", customerName: "عميل", customerPhone: "0770", deviceModel: "iPhone", issueDescription: "شاشة", chargeAmount: 20_000 }],
      [{ deposits: 5_000 }],
      [], // No service-deposit events, in addition to the part deposit above.
      [{ id: "receivable-lock-a" }],
      [{ id: "debt-a", storeId: "store-a", customerName: "عميل", customerPhone: "0770", direction: "receivable", currency: "IQD", status: "active", totalAmount: "10", paidAmount: "0", legacyOpeningTotalAmount: null }],
      [],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.deliver({ id: "repair-a", paymentMethod: "credit", existingDebtId: "debt-a" })).resolves.toMatchObject({ success: true, amountCollected: 15_000, depositApplied: 5_000, linkedDebtId: "debt-a", journalEntryId: "journal-a" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ debtId: "debt-a", externalMaintenanceId: "repair-a", amount: "15000.00" }));
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "external_maintenance", referenceId: "repair-a", debitAmountIQD: 0, executor: expect.anything() }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "delivered", linkedDebtId: "debt-a", journalEntryId: "journal-a" }));
  });

  it("rejects a mixed bulk-delivery request without writing any selected repair", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "completed" }]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.deliverAll({ ids: ["repair-a", "repair-b"], paymentMethod: "cash" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("cancels a completed undelivered repair with a reason, restores parts, and keeps the repair row", async () => {
    const completedRepair = { id: "repair-a", storeId: "store-a", status: "completed", deviceModel: "iPhone", partsCost: 7_000, laborCost: 5_000, chargeAmount: 20_000 };
    const consumedPart = { id: "used-part-a", externalMaintenanceId: "repair-a", inventoryId: "part-a", partName: "شاشة", quantity: 1, costDinar: 7_000 };
    queue(
      [completedRepair],
      [], // No service deposit may be stranded by cancellation.
      [], // No persisted debt source.
      [], // No delivery or technician settlement events.
      [], // All part-request deposits are settled.
      [], // No open reservations to release.
      [consumedPart],
      [{ id: "part-a", storeId: "store-a", name: "شاشة", productType: "spare_part", status: "in_stock", quantity: 2, imei: null }],
    );
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "repair-a", reason: "الزبون طلب إيقاف الصيانة", returnedParts: [{ partId: "used-part-a", quantity: 1, confirmationReference: "signed-part-return-a" }] })).resolves.toEqual({ success: true, status: "cancelled" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled", cancellationReason: "الزبون طلب إيقاف الصيانة" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "maintenance_part_return", referenceId: "repair-a" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "cancelled", fromStatus: "completed", toStatus: "cancelled" }));
    expect(mocks.values.mock.calls.map(([row]) => row).filter(row => row?.movementType)).toEqual([{
      id: expect.any(String),
      storeId: "store-a",
      inventoryItemId: "part-a",
      movementType: "in",
      quantity: 1,
      productName: "شاشة",
      productType: "spare_part",
      imei: null,
      source: "external_maintenance",
      destination: "inventory",
      referenceType: "maintenance_part_return",
      referenceId: "repair-a",
      performedBy: "مالك المتجر",
      performedByUserId: "owner-a",
      performedByEmployeeId: "employee-qa",
      notes: "استرجاع فعلي للقطعة used-part-a — signed-part-return-a",
      movementDate: businessDate(),
    }]);
    const events = mocks.values.mock.calls.map(([row]) => row).filter(row => row?.eventType);
    expect(events.filter(row=>row.sourceType==="maintenance_part_return")).toEqual([expect.objectContaining({eventType:"in",storeId:"store-a",sourceDocument:"repair-a"})]);
    expect(events.filter(row=>row.sourceType!=="maintenance_part_return")).toEqual([{
      id: expect.any(String),
      storeId: "store-a",
      maintenanceType: "external",
      maintenanceId: "repair-a",
      eventType: "cancelled",
      fromStatus: "completed",
      toStatus: "cancelled",
      reason: "الزبون طلب إيقاف الصيانة",
      metadata: expect.any(String),
      performedByUserId: "owner-a",
      performedByEmployeeId: "employee-qa",
    }]);
    expect(JSON.parse(events.find(row=>row.eventType==="cancelled").metadata)).toEqual({
      restoredParts: 1,
      returnedParts: [{ partId: "used-part-a", inventoryId: "part-a", quantity: 1, unitCostIqd: 7_000, confirmationReference: "signed-part-return-a" }],
      releasedReservations: 0,
      repairRevenueIqd: 0,
      diagnosticFeeIqd: 0,
    });
    expect(mocks.values).toHaveBeenCalledTimes(3);
    expect(mocks.values.mock.calls.filter(([row])=>!row.postingId)).toHaveLength(2);
    expect(mocks.set.mock.calls).toEqual([
      [{ quantity: 3, status: "in_stock" }],
      [{ status: "returned", updatedAt: expect.any(Date) }],
      [{ status: "cancelled", cancellationReason: "الزبون طلب إيقاف الصيانة", cancelledAt: expect.any(Date), cancelledByUserId: "owner-a", cancelledByEmployeeId: "employee-qa" }],
    ]);
    expect(completedRepair).toEqual({ id: "repair-a", storeId: "store-a", status: "completed", deviceModel: "iPhone", partsCost: 7_000, laborCost: 5_000, chargeAmount: 20_000 });
    expect(consumedPart).toEqual({ id: "used-part-a", externalMaintenanceId: "repair-a", inventoryId: "part-a", partName: "شاشة", quantity: 1, costDinar: 7_000 });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("rejects cancellation if the consumed inventory row is missing, before any effects", async () => {
    queue(
      [{ id: "repair-a", storeId: "store-a", status: "completed", deviceModel: "iPhone" }],
      [], [], [], [], [],
      [{ id: "used-part-a", externalMaintenanceId: "repair-a", inventoryId: "part-a", quantity: 1, costDinar: 7_000 }],
      [],
    );
    await expect(externalMaintenanceRouter.createCaller(ownerContext).delete({ id: "repair-a", reason: "الزبون طلب إيقاف الصيانة", returnedParts: [{ partId: "used-part-a", quantity: 1, confirmationReference: "signed-part-return-a" }] })).rejects.toMatchObject({ code: "CONFLICT", message: "قطعة الاستعادة مفقودة من المتجر؛ لم يتغير الإلغاء" });
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("refuses to cancel a delivered repair", async () => {
    queue([{ id: "repair-a", storeId: "store-a", status: "delivered" }]);
    const caller = externalMaintenanceRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "repair-a", reason: "محاولة إلغاء بعد التسليم" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
