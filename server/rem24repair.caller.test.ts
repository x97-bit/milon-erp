import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCanonicalBusinessDate } from "../shared/businessDate";
import {
  createSimpleMaintenanceSnapshot,
  readSimpleMaintenanceSnapshot,
} from "../shared/simpleMaintenance";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  period: vi.fn(),
  deniedPermissions: new Set<string>(),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  deleteWhere: vi.fn(),
  locks: [] as string[],
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.innerJoin = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.offset = vi.fn(() => chain);
  chain.for = vi.fn((mode: string) => {
    mocks.locks.push(mode);
    return chain;
  });
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.remove,
    transaction: mocks.transaction,
  },
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    maintenance: { id: "maintenance.id", storeId: "maintenance.storeId", purchaseId: "maintenance.purchaseId" },
    maintenanceParts: { id: "maintenancePart.id", maintenanceId: "maintenancePart.maintenanceId" },
    supplierPurchases: { id: "purchase.id", storeId: "purchase.storeId", status: "purchase.status" },
    externalMaintenance: {
      id: "repair.id",
      storeId: "repair.storeId",
      status: "repair.status",
      customerPhone: "repair.phone",
      customerName: "repair.customer",
      chargeAmount: "repair.charge",
    },
    externalMaintenanceParts: {
      id: "part.id",
      externalMaintenanceId: "part.repair",
      inventoryId: "part.inventory",
    },
    maintenanceReceivableLocks: {
      id: "lock.id",
      storeId: "lock.store",
      customerKey: "lock.customer",
    },
    maintenanceEvents: {
      id: "event.id",
      storeId: "event.store",
      maintenanceType: "event.type",
      maintenanceId: "event.repair",
      eventType: "event.eventType",
      createdAt: "event.created",
    },
    inventory: {
      id: "inventory.id",
      storeId: "inventory.store",
      productType: "inventory.type",
      quantity: "inventory.quantity",
      reservedQuantity: "inventory.reserved",
    },
    inventoryMovements: { id: "movement.id" },
    maintenancePartRequests: {
      storeId: "request.store",
      externalMaintenanceId: "request.repair",
      depositAmount: "request.deposit",
      depositRefundAmount: "request.refund",
    },
    warrantyClaims: {
      id: "claim.id",
      storeId: "claim.store",
      maintenanceId: "claim.repair",
      decision: "claim.decision",
      status: "claim.status",
    },
    debts: {
      id: "debt.id",
      storeId: "debt.store",
      customerPhone: "debt.phone",
      customerName: "debt.name",
      direction: "debt.direction",
      status: "debt.status",
      currency: "debt.currency",
    },
    debtTransactions: { id: "debtTransaction.id", debtId: "debtTransaction.debtId", externalMaintenanceId: "debtTransaction.repair" },
    users: undefined,
    hrEmployees: undefined,
    subscriptions: { storeId: "subscription.store" },
    cashRegisterSessions: {},
    cashTransactions: {},
    journalEntries: {},
    journalSequences: {},
  },
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ eq: args })),
  and: vi.fn((...args) => ({ and: args })),
  ne: vi.fn(),
  desc: vi.fn(),
  sql: Object.assign(
    vi.fn(() => ({})),
    { join: vi.fn(() => ({})) }
  ),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn((...args) => ({ inArray: args })),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: (...permissions: string[]) => async ({ next }: any) => {
    if (permissions.some(permission => mocks.deniedPermissions.has(permission))) throw new Error("FORBIDDEN");
    return next();
  },
  userHasPermission: vi.fn(
    async (user: any, permission: string) =>
      user.permissions?.[permission] !== false
  ),
}));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({
    userId,
    employeeId: null,
  })),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: mocks.period,
  parseCanonicalBusinessDate: (value: string) => value,
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  requireCashTransaction: async (params: any) => {
    const result = await mocks.cash(params);
    if (!result) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: params.closedMessage,
      });
    }
    return result;
  },
}));

vi.mock("./operationReceipt", async () => { const { z } = await import("zod"); return { operationRequestId: z.string().min(8), withOperation: async (_tx: any, _user: any, _path: any, _input: any, execute: any) => execute() }; });
vi.mock("./maintenanceCustomerAccountRouter", () => ({ maintenanceCustomerAccountRouter: {} }));
const { externalMaintenanceRouter, maintenanceListRouter } = await import("./maintenanceRouter");

const baseContext = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "مالك",
  },
};
const uuid = "5e1f3cb2-3e29-4c38-8f14-29426c220001";
const manualPricing = {
  partDescription: "شاشة",
  partSource: "manual" as const,
  quantity: 1,
  partCharge: 30_000,
  laborCharge: 20_000,
  actualPartCost: null,
  actualLaborCost: 0,
};
const noPartPricing = {
  partSource: "none" as const,
  quantity: 1,
  partCharge: 0,
  laborCharge: 0,
  actualPartCost: null,
  actualLaborCost: 0,
};
function snapshot(pricing = manualPricing) {
  return JSON.stringify(
    createSimpleMaintenanceSnapshot({
      ...pricing,
      chargeAmount: pricing.partCharge + pricing.laborCharge,
    })
  );
}
function repair(overrides: Record<string, unknown> = {}) {
  return {
    id: "repair-a",
    storeId: "store-a",
    receivedByUserId: "owner-a",
    customerName: "عميل",
    customerPhone: null,
    deviceModel: "iPhone",
    deviceColor: null,
    deviceImei: null,
    issueDescription: "شاشة",
    privacyAcknowledged: true,
    expectedCompletionDate: null,
    notes: null,
    workflowTemplateSnapshot: snapshot(),
    partsCost: null,
    laborCost: 0,
    chargeAmount: 50_000,
    status: "received",
    ...overrides,
  };
}
function caller(overrides: Record<string, unknown> = {}) {
  return externalMaintenanceRouter.createCaller({
    ...baseContext,
    user: { ...baseContext.user, ...overrides },
  } as any);
}
function queue(...rows: unknown[][]) {
  mocks.queue.push(...rows);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T09:00:00Z"));
  vi.clearAllMocks();
  mocks.deniedPermissions.clear();
  mocks.queue.length = 0;
  mocks.locks.length = 0;
  mocks.select.mockImplementation(selectChain);
  mocks.values.mockReturnValue({
    onDuplicateKeyUpdate: vi.fn(async () => undefined),
  });
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.where.mockResolvedValue({ affectedRows: 1 });
  mocks.set.mockReturnValue({ where: mocks.where });
  mocks.update.mockReturnValue({ set: mocks.set });
  mocks.deleteWhere.mockResolvedValue({ affectedRows: 1 });
  mocks.remove.mockReturnValue({ where: mocks.deleteWhere });
  mocks.transaction.mockImplementation(async (callback: any) =>
    callback({
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
      delete: mocks.remove,
    })
  );
  mocks.period.mockResolvedValue(undefined);
  mocks.cash.mockResolvedValue({ id: "cash-a" });
  mocks.journal.mockResolvedValue({ id: "journal-a", sequenceNumber: 1 });
});

const ev = (eventType: string, metadata: any, id = eventType) => ({ id, eventType, metadata: JSON.stringify(metadata) });
const laborObligation = () => ev("technician_obligation", { amountIqd: 15000, beneficiaryId: "tech-1", beneficiaryName: "فني", costTreatment: "independent", sourceCostRecognized: true });
const generalDeposit = () => ev("service_deposit", { version: 1, amountIqd: 30000, paymentMethod: "cash", cashTransactionId: "c1", journalEntryId: "j1" });
const completed = (extra: any = {}) => repair({ status: "completed", chargeAmount: 75000, laborCost: 15000, completedDate: "2026-12-24", workflowTemplateSnapshot: JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "manual", partDescription: "شاشة", quantity: 1, partCharge: 20000, laborCharge: 55000, chargeAmount: 75000, actualPartCost: 20000, actualLaborCost: 15000 })), ...extra });
describe("rem24 repair real procedure tests — no DB", () => {
  it("settles technician 15000 as cash out without a duplicate expense or cost update", async () => {
    queue([completed()], [laborObligation()]);
    const result = await caller().settleTechnician({ id: "repair-a", amountIqd: 15000, paymentMethod: "cash", effectiveDate: "2026-12-24" });
    expect(result.outstandingIqd).toBe(0);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amountIQD: 15000, transactionType: "maintenance_technician_payment", referenceType: "maintenance_payment" }));
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "technician_payment" }));
  });
  it("supports partial settlement and blocks overpayment or salary duplicate", async () => {
    queue([completed()], [laborObligation()]); expect((await caller().settleTechnician({ id: "repair-a", amountIqd: 5000, paymentMethod: "cash", effectiveDate: "2026-12-24" })).outstandingIqd).toBe(10000);
    queue([completed()], [laborObligation()]); await expect(caller().settleTechnician({ id: "repair-a", amountIqd: 15001, paymentMethod: "cash", effectiveDate: "2026-12-24" })).rejects.toThrow("يتجاوز");
    queue([completed()], [ev("technician_obligation", { amountIqd: 15000, beneficiaryId: "employee1", costTreatment: "included_in_payroll", sourceCostRecognized: true })]); await expect(caller().settleTechnician({ id: "repair-a", amountIqd: 15000, paymentMethod: "cash", effectiveDate: "2026-12-24" })).rejects.toThrow("الرواتب"); expect(mocks.cash).toHaveBeenCalledTimes(1);
  });
  it("records cost obligation but neither pays nor recognizes expense again", async () => {
    queue([completed()], []);
    const result = await caller().recordTechnicianObligation({ id: "repair-a", technicianKind: "external", beneficiaryId: "tech-1", beneficiaryName: "فني خارجي", costTreatment: "independent", effectiveDate: "2026-12-24" });
    expect(result).toMatchObject({ amountIqd: 15000, outstandingIqd: 15000 }); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("reverses electronic technician payment without cash and refuses second reversal", async () => {
    const payment = ev("technician_payment", { amountIqd: 15000, paymentMethod: "card", journalEntryId: "j1" }, "p1");
    queue([completed({ status: "cancelled" })], [laborObligation(), payment]);
    const result = await caller().reverseTechnicianPayment({ id: "repair-a", paymentEventId: "p1", effectiveDate: "2026-12-24", reason: "استرداد أجر موثق", paymentReference: "bank-ref-2" });
    expect(result.amountIqd).toBe(15000); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 15000 }));
    queue([completed()], [laborObligation(), payment, ev("technician_payment_reversal", { paymentEventId: "p1" })]); await expect(caller().reverseTechnicianPayment({ id: "repair-a", paymentEventId: "p1", effectiveDate: "2026-12-24", reason: "استرداد أجر موثق" })).rejects.toThrow("معكوسة");
  });
  it("records general advance without a fictitious part and refunds original channel only", async () => {
    queue([completed({ status: "received" })], [], []);
    expect((await caller().servicePayment({ id: "repair-a", amountIqd: 30000, paymentMethod: "cash", effectiveDate: "2026-12-24", action: "deposit" })).netDepositIqd).toBe(30000);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "service_deposit" }));
    queue([completed()], [generalDeposit()]); await expect(caller().servicePayment({ id: "repair-a", amountIqd: 10000, paymentMethod: "card", paymentReference: "bank-1", effectiveDate: "2026-12-24", action: "refund", reason: "رد عربون موثق" })).rejects.toThrow("قناة");
    queue([completed()], [generalDeposit()]); expect((await caller().servicePayment({ id: "repair-a", amountIqd: 10000, paymentMethod: "cash", effectiveDate: "2026-12-24", action: "refund", reason: "رد عربون موثق" })).netDepositIqd).toBe(20000);
    expect(mocks.cash).toHaveBeenLastCalledWith(expect.objectContaining({ direction: "out", amountIQD: 10000 }));
  });
  it("rejects advances beyond approved service charge", async () => {
    queue([completed()], [generalDeposit()], []); await expect(caller().servicePayment({ id: "repair-a", amountIqd: 50000, paymentMethod: "cash", effectiveDate: "2026-12-24", action: "deposit" })).rejects.toThrow("يتجاوز"); expect(mocks.cash).not.toHaveBeenCalled();
  });
  it("delivers 45000 after deposit 30000 and replays identical historical receipt without effects", async () => {
    queue([completed()], [{ deposits: 0 }], [generalDeposit()], []);
    const first = await caller().deliver({ id: "repair-a", paymentMethod: "cash" }); expect(first).toMatchObject({ amountCollected: 45000, depositApplied: 30000 });
    const deliveredEvent = mocks.values.mock.calls.map(c => c[0]).find(value => value.eventType === "delivered");
    queue([completed({ status: "delivered", paymentMethod: "cash" })], [deliveredEvent]); const writes = mocks.values.mock.calls.length;
    expect(await caller().deliver({ id: "repair-a", paymentMethod: "cash" })).toEqual({ ...first, alreadyDelivered: true }); expect(mocks.values.mock.calls.length).toBe(writes); expect(mocks.cash).toHaveBeenCalledTimes(1);
  });
  it("requires historical event for replay, not guessed paid amount", async () => {
    queue([completed({ status: "delivered", paymentMethod: "cash" })], []); await expect(caller().deliver({ id: "repair-a", paymentMethod: "cash" })).rejects.toThrow("مفقود"); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
  it.each(["simpleComplete", "simpleCancel", "complete", "submitQa", "delete"])("guards closed period before %s effects", async method => {
    mocks.period.mockRejectedValue(new Error("closed period"));
    queue([completed({ status: method === "submitQa" ? "qa_pending" : "in_progress", workflowTemplateSnapshot: method.startsWith("simple") ? completed().workflowTemplateSnapshot : null })]);
    const input: any = method === "complete" ? { id: "repair-a", laborCost: 15000, chargeAmount: 75000, completedDate: "2026-12-24" } : method === "submitQa" ? { id: "repair-a", checklist: {} } : method === "simpleCancel" || method === "delete" ? { id: "repair-a", reason: "إلغاء صناعي موثق" } : { id: "repair-a" };
    if (method === "submitQa") for (const k of ["repairedIssue", "powerAndBoot", "displayAndTouch", "chargingAndBattery", "audio", "cameras", "connectivity", "biometrics", "privacyAndCustomerData"]) input.checklist[k] = "pass";
    await expect((caller() as any)[method](input)).rejects.toThrow("closed period"); expect(mocks.values).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  });
  it("rejects invalid completion date before writes", async () => {
    await expect(caller().complete({ id: "repair-a", completedDate: "2026-02-30", laborCost: 0, chargeAmount: 0 })).rejects.toThrow(); expect(mocks.values).not.toHaveBeenCalled();
  });
  it("checks an existing warranty recognition date before QA can replace its financial snapshot", async () => {
    const historicalDate = "2026-01-03";
    queue(
      [completed({ status: "qa_pending", workflowTemplateSnapshot: null })],
      [{ id: "claim-a", warrantyId: "warranty-a", resolvedDate: historicalDate, costDinar: 12000 }],
    );
    mocks.period.mockImplementation(async ({ effectiveDate }: any) => {
      if (effectiveDate === historicalDate) throw new Error("historical period closed");
    });
    const checklist: any = Object.fromEntries(["repairedIssue", "powerAndBoot", "displayAndTouch", "chargingAndBattery", "audio", "cameras", "connectivity", "biometrics", "privacyAndCustomerData"].map(key => [key, "pass"]));
    await expect(caller().submitQa({ id: "repair-a", checklist, overrideReason: "اعتماد مالك بعد فحص موثق" })).rejects.toThrow("historical period closed");
    expect(mocks.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: historicalDate, executor: expect.anything() }));
    expect(mocks.set.mock.calls.some(([value]) => value.resolution === "repaired")).toBe(false);
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    // Transaction rollback itself is proven on real MySQL in period.mts.
  });
  it("preserves the original warranty resolution date when releasing delivered custody", async () => {
    queue(
      [completed({ chargeAmount: 0, workflowTemplateSnapshot: null, qaStatus: "legacy_passed" })],
      [{ deposits: 0 }], [],
      [{ id: "claim-a", status: "resolved", resolvedDate: "2026-01-03" }],
    );
    await expect(caller().deliver({ id: "repair-a", paymentMethod: "card" })).resolves.toMatchObject({ success: true, amountCollected: 0 });
    const closing = mocks.set.mock.calls.map(([value]) => value).find(value => value.status === "closed");
    expect(closing).toBeDefined();
    expect(closing).not.toHaveProperty("resolvedDate");
    expect(closing).not.toHaveProperty("costDinar");
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });
  it("documents unrepaired custody release without service revenue or money", async () => {
    queue([completed({ status: "cancelled" })], [], [], [], [], [], [], []);
    const input = { id: "repair-a", recipientName: "زبون الاختبار", confirmationReference: "signed-paper-1", outcome: "unrepairable" as const, effectiveDate: "2026-12-24" };
    expect(await caller().returnUnrepairedDevice(input)).toMatchObject({ repairRevenueIqd: 0, recipientName: "زبون الاختبار" }); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
    queue([completed({ status: "cancelled" })], [], [], [ev("custody_released", {})]); await expect(caller().returnUnrepairedDevice(input)).rejects.toThrow("مسبقاً");
  });
  it("blocks cancellation and custody release until service deposits reconciled", async () => {
    queue([completed({ status: "cancelled" })], [generalDeposit()]); await expect(caller().returnUnrepairedDevice({ id: "repair-a", recipientName: "زبون", confirmationReference: "receipt-1", outcome: "cancelled", effectiveDate: "2026-12-24" })).rejects.toThrow("عربون");
    queue([completed()], [generalDeposit()]); await expect(caller().simpleCancel({ id: "repair-a", reason: "إلغاء الخدمة" })).rejects.toThrow("عربون"); expect(mocks.values).not.toHaveBeenCalled();
  });
});
describe("rem24 repair internal physical ownership movements", () => {
  const purchase = { id: "p1", productType: "phone", quantity: 1, status: "in_maintenance", purchaseCurrency: "IQD", priceOriginal: "200000", name: "phone", imei: null };
  const cycle = { id: "m1", status: "in_progress", purchaseId: "p1", inventoryId: "i1" };
  const device = { id: "i1", purchaseId: "p1", productType: "phone", quantity: 1, reservedQuantity: 0, status: "in_maintenance", saleId: null, imei: null, totalCostDinar: 235000, maintenanceCostDinar: 35000, partsCost: 20000, laborCost: 15000 };
  it("pairs future outbound transfer with one return and never changes the physical quantity", async () => {
    queue([cycle], [device], [purchase], [{ costDinar: 20000, quantity: 1 }], [{ movementType: "out", source: "inventory", destination: "maintenance" }]);
    await maintenanceListRouter.createCaller(baseContext as any).complete({ maintenanceId: "m1", laborCostDinar: 15000 });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ totalCostDinar: 270000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: "i1", movementType: "in", quantity: 1, referenceId: "m1" }));
    expect(mocks.set.mock.calls.every(([value]) => value.quantity === undefined)).toBe(true);
  });
  it("does not invent a second ownership receipt for legacy cycle with no matching outgoing", async () => {
    queue([cycle], [device], [purchase], [], []);
    await maintenanceListRouter.createCaller(baseContext as any).complete({ maintenanceId: "m1", laborCostDinar: 15000 });
    expect(mocks.values.mock.calls.some(([value]) => value.movementType === "in")).toBe(false);
  });
  it("still records first physical receipt for direct supplier purchase to maintenance", async () => {
    queue([{ ...cycle, inventoryId: null }], [], [purchase], []);
    await maintenanceListRouter.createCaller(baseContext as any).complete({ maintenanceId: "m1", laborCostDinar: 15000 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ purchaseId: "p1", quantity: 1, totalCostDinar: 215000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "in", quantity: 1 }));
  });
  it("rejects second completion with zero writes", async () => {
    queue([{ ...cycle, status: "completed" }]);
    await expect(maintenanceListRouter.createCaller(baseContext as any).complete({ maintenanceId: "m1", laborCostDinar: 15000 })).rejects.toThrow("مسبقاً");
    expect(mocks.values).not.toHaveBeenCalled();
  });
});
describe("rem24 repair delivery allocation real procedure behavior", () => {
  it("posts mixed cash/card collection and returns zero credit when fully settled", async () => {
    queue([completed()], [{ deposits: 0 }], [generalDeposit()], []);
    const input = { id: "repair-a", paymentMethod: "cash" as const, allocations: [{ paymentMethod: "cash" as const, amountIqd: 20000 }, { paymentMethod: "card" as const, amountIqd: 25000, paymentReference: "bank-ref-1" }] };
    const first = await caller().deliver(input);
    expect(first).toMatchObject({ amountCollected: 45000, depositApplied: 30000, creditAmount: 0, linkedDebtId: null });
    expect(mocks.cash).toHaveBeenCalledTimes(1); expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 20000, direction: "in" })); expect(mocks.journal).toHaveBeenCalledTimes(2);
    const event = mocks.values.mock.calls.map(c => c[0]).find(v => v.eventType === "delivered");
    queue([completed({ status: "delivered", paymentMethod: "cash" })], [event]);
    expect(await caller().deliver(input)).toEqual({ ...first, alreadyDelivered: true }); expect(mocks.cash).toHaveBeenCalledTimes(1);
  });
  it("credit replay preserves the original 45000 due and deposit without creating cash", async () => {
    const original = ev("delivered", { amount: 45000, depositApplied: 30000, originalChargeAmount: 75000, paymentMethod: "credit", linkedDebtId: "debt-1", cashTransactionId: null, journalEntryId: "j1" });
    queue([completed({ status: "delivered", paymentMethod: "credit", linkedDebtId: "debt-1" })], [original]);
    expect(await caller().deliver({ id: "repair-a", paymentMethod: "credit" })).toMatchObject({ amountCollected: 45000, depositApplied: 30000, alreadyDelivered: true }); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
  it("fully deposited repair requires no extra cash or journal", async () => {
    queue([completed()], [{ deposits: 45000 }], [generalDeposit()], []);
    expect(await caller().deliver({ id: "repair-a", paymentMethod: "cash" })).toMatchObject({ amountCollected: 0, depositApplied: 75000 }); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
  });
  it("rejects an excessive collection before any financial write", async () => {
    queue([completed()], [{ deposits: 0 }], [generalDeposit()]);
    await expect(caller().deliver({ id: "repair-a", paymentMethod: "cash", allocations: [{ paymentMethod: "cash", amountIqd: 46000 }] })).rejects.toThrow("يتجاوز"); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
});

afterEach(() => { vi.useRealTimers(); });

describe("rem24 repair financial permission and source boundary", () => {
  it("refuses technician payment without accounting permission before any source access", async () => {
    mocks.deniedPermissions.add("accountingManage");
    await expect(caller().settleTechnician({ id: "repair-a", amountIqd: 15000, paymentMethod: "cash", effectiveDate: "2026-12-24" })).rejects.toThrow("FORBIDDEN");
    expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
  it("refuses an unavailable same-store repair before creating any payment", async () => {
    queue([]);
    await expect(caller().servicePayment({ id: "other-store-repair", amountIqd: 30000, paymentMethod: "cash", effectiveDate: "2026-12-24", action: "deposit" })).rejects.toThrow("متجرك");
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
  it("does not backdate a cash technician payment to an earlier till day", async () => {
    queue([completed()], [laborObligation()]);
    await expect(caller().settleTechnician({ id: "repair-a", amountIqd: 15000, paymentMethod: "cash", effectiveDate: "2026-12-23" })).rejects.toThrow("القاصة الحالي");
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled();
  });
});
