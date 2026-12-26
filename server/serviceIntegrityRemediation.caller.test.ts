import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  lockedTables: [] as string[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  periodGuard: vi.fn(),
  attribution: vi.fn(),
  maintenanceEvent: vi.fn(),
}));

type Table = { __tableName: string; [field: string]: string };
const table = (name: string, fields: string[]): Table => Object.assign(
  Object.fromEntries(fields.map((field) => [field, `${name}.${field}`])),
  { __tableName: name },
);

function chain(): any {
  let source: Table | string | undefined;
  const result: any = {};
  result.from = vi.fn((next: Table | string) => { source = next; return result; });
  result.where = vi.fn(() => result);
  result.orderBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn(() => {
    mocks.lockedTables.push(typeof source === "string" ? source : source?.__tableName || "unknown");
    return result;
  });
  result.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  schema: {
    settings: table("settings", ["id", "storeId", "key", "value"]),
    stores: table("stores", ["id"]),
    hrEmployees: table("hrEmployees", ["id", "storeId", "status", "isArchived"]),
    hrPayroll: table("hrPayroll", ["id", "storeId", "employeeId", "month", "year", "status"]),
    hrShifts: table("hrShifts", ["id", "storeId"]),
    hrShiftDays: table("hrShiftDays", ["shiftId"]),
    hrHolidays: table("hrHolidays", ["storeId"]),
    hrAttendance: table("hrAttendance", ["storeId", "date"]),
    hrRewardsPenalties: table("hrRewardsPenalties", ["storeId", "date", "id"]),
    hrAdvances: table("hrAdvances", ["storeId", "status", "numberOfInstallments", "id"]),
    hrAdvanceInstallments: table("hrAdvanceInstallments", ["advanceId", "dueDate", "isPaid", "id"]),
    hrNotifications: table("hrNotifications", ["id", "storeId", "isRead", "createdAt", "recipientId", "type", "message"]),
    hrDepartments: table("hrDepartments", ["id", "storeId", "isArchived", "name"]),
    users: table("users", ["storeId", "employeeId", "role", "isActive", "openId"]),
    sales: table("sales", ["storeId", "status", "saleDate", "userId", "performedByEmployeeId", "totalPriceDinar"]),
    maintenance: table("maintenance", ["id", "storeId"]),
    cashRegisterTransactions: table("cashRegisterTransactions", ["storeId"]),
    journalEntries: table("journalEntries", ["storeId"]),
    financialReversals: table("financialReversals", ["id", "storeId", "sourceType", "sourceId"]),
    externalMaintenance: table("externalMaintenance", ["id", "storeId", "status", "qaStatus", "chargeAmount", "customerName", "customerPhone", "deviceModel", "paymentMethod", "linkedDebtId", "cashTransactionId", "journalEntryId", "deliveredAt", "deliveredBy", "deliveredByUserId", "deliveredByEmployeeId"]),
    maintenancePartRequests: table("maintenancePartRequests", ["storeId", "externalMaintenanceId", "depositAmount", "depositRefundAmount"]),
    warrantyClaims: table("warrantyClaims", ["id", "storeId", "warrantyId", "status", "claimNumber", "maintenanceId", "decision"]),
    warranties: table("warranties", ["id", "storeId", "status", "endDate", "warrantyNumber"]),
    maintenanceReceivableLocks: table("maintenanceReceivableLocks", ["id", "storeId", "customerKey", "createdAt", "updatedAt"]),
    debts: table("debts", ["id", "storeId", "customerPhone", "customerName", "status", "currency", "totalAmount", "remainingAmount", "updatedAt"]),
    debtTransactions: table("debtTransactions", ["id"]),
    inventory: table("inventory", ["id", "storeId"]),
    inventoryMovements: table("inventoryMovements", ["id"]),
    maintenanceParts: table("maintenanceParts", ["id", "maintenanceId"]),
    supplierPurchases: table("supplierPurchases", ["id", "storeId"]),
    maintenanceEvents: table("maintenanceEvents", ["id"]),
    maintenanceEstimates: table("maintenanceEstimates", ["id", "storeId", "externalMaintenanceId", "status", "version"]),
    maintenanceEstimateItems: table("maintenanceEstimateItems", ["id", "storeId", "estimateId"]),
    externalMaintenanceParts: table("externalMaintenanceParts", ["id", "externalMaintenanceId"]),
    maintenanceQaInspections: table("maintenanceQaInspections", ["id", "storeId", "externalMaintenanceId"]),
    suppliers: table("suppliers", ["id", "storeId"]),
    externalMaintenancePhotos: table("externalMaintenancePhotos", ["id", "storeId"]),
    subscriptions: table("subscriptions", ["storeId"]),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(), and: vi.fn(), ne: vi.fn(), desc: vi.fn(), gte: vi.fn(), lte: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn(), count: vi.fn(),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: (...permissions: string[]) => async ({ ctx, next }: any) => {
    const isManager = ["admin", "root", "store_admin"].includes(ctx.user.role);
    const grants = ctx.user.permissions || [];
    if (!isManager && !permissions.every((permission) => grants.includes(permission))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.periodGuard }));
// Smart attendance sync is covered by attendance.integration.ts; these tests mock the DB without its tables.
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: vi.fn(async () => ({ employees: 0, written: 0, removed: 0 })),
  syncStoreAttendance: vi.fn(async () => ({ employees: 0, written: 0, removed: 0 })),
  getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })),
  computeEmployeeRange: vi.fn(async () => ({ days: [], leaveDays: new Map() })),
  isValidAttendanceDate: (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date,
}));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: mocks.attribution }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: mocks.maintenanceEvent, assertMaintenanceTransition: vi.fn() }));
vi.mock("./maintenanceCost", () => ({ calculateMaintenanceCostIQD: vi.fn(), calculatePurchaseUnitCostIQD: vi.fn() }));
vi.mock("./maintenanceAssignment", () => ({ calculateTrackedLaborMinutes: vi.fn(() => 0), MAINTENANCE_PRIORITIES: ["low", "normal", "high", "urgent"] }));
vi.mock("./maintenanceQueue", () => ({ assignMaintenanceTechnician: vi.fn(), pauseMaintenanceWork: vi.fn(), resumeMaintenanceWork: vi.fn(), setMaintenancePriority: vi.fn() }));
vi.mock("./maintenancePhotoStorage", () => ({ getPrivateMaintenancePhotoUrl: vi.fn(), uploadPrivateMaintenancePhoto: vi.fn() }));
vi.mock("./maintenanceEstimate", () => ({ assertApprovedEstimateMatchesCompletion: vi.fn(), assertEstimateValidityDate: vi.fn(), calculateMaintenanceEstimateTotals: vi.fn(), MAINTENANCE_ESTIMATE_ITEM_TYPES: ["part", "labor"] }));
vi.mock("./maintenancePartRequest", () => ({ assertInventoryReservationAvailable: vi.fn(), assertMaintenanceDeposit: vi.fn(), assertPartRequestTransition: vi.fn(), calculateNetMaintenanceDeposit: vi.fn(() => 0), calculateRemainingMaintenanceCollection: vi.fn((charge, deposits) => charge - deposits) }));
vi.mock("./maintenanceQa", () => ({ assertQaOverrideAllowed: vi.fn(), assertQaSeparation: vi.fn(), calculateMaintenanceQaResult: vi.fn() }));
vi.mock("./maintenanceQueueSummary", () => ({ buildExternalMaintenanceQueueSummary: vi.fn() }));
vi.mock("./warrantyWorkflow", () => ({ assertWarrantyClaimDecisionTransition: vi.fn(), assertWarrantyClaimResolution: vi.fn(), assertWarrantyClaimStatusTransition: vi.fn() }));
vi.mock("./warrantyCost", () => ({ calculateWarrantyClaimCost: vi.fn() }));

const { hrRouter } = await import("./hrRouter");
const { externalMaintenanceRouter } = await import("./maintenanceRouter");
const { warrantyRouter } = await import("./warrantyRouter");
const { warrantyCheckHandler } = await import("./scheduledWarrantyCheck");

const managerContext = { req: {} as any, res: {} as any, user: { userId: "manager-a", storeId: "store-a", role: "store_admin" as const, name: "مدير المتجر" } };
const employeeContext = { req: {} as any, res: {} as any, user: { userId: "employee-a", storeId: "store-a", role: "user" as const, name: "موظف", permissions: [] as string[] } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue.length = 0;
  mocks.lockedTables.length = 0;
  mocks.select.mockImplementation(chain);
  mocks.values.mockResolvedValue({ affectedRows: 1 });
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.set.mockReturnValue({ where: vi.fn(async () => ({ affectedRows: 1 })) });
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
  mocks.transaction.mockImplementation(async (callback: (tx: any) => unknown) => callback({
    select: mocks.select, insert: mocks.insert, update: mocks.update,
  }));
  mocks.cash.mockResolvedValue({ id: "cash-1" });
  mocks.journal.mockResolvedValue({ id: "journal-1" });
  mocks.periodGuard.mockResolvedValue(undefined);
  mocks.attribution.mockResolvedValue({ userId: "manager-a", employeeId: "employee-a" });
  mocks.maintenanceEvent.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
});

describe("service integrity remediation", () => {
  it("denies the store-wide HR notification feed to a user without HR viewing authority while retaining it for a store manager", async () => {
    await expect(hrRouter.createCaller(employeeContext).notifications.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.select).not.toHaveBeenCalled();

    mocks.queue.push([{ id: "notice-a", storeId: "store-a", message: "تنبيه HR" }]);
    await expect(hrRouter.createCaller(managerContext).notifications.list()).resolves.toEqual([
      expect.objectContaining({ id: "notice-a", storeId: "store-a" }),
    ]);
  });

  it("locks the active tenant employee set before checking and inserting a payroll period", async () => {
    mocks.queue.push(
      [{ id: "store-a" }],
      [], // The store has no explicit attendance/overtime policy.
      [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false, baseSalary: 100_000, salaryCurrency: "IQD", shiftId: null }],
      [{ count: 0 }], [], [], [], [], [],
    );

    await expect(hrRouter.createCaller(managerContext).payroll.generate({ month: 10, year: 2026 }))
      .resolves.toMatchObject({ success: true, count: 1 });
    expect(mocks.lockedTables).toContain("stores");
    expect(mocks.lockedTables).toContain("hrEmployees");
    expect(mocks.values).toHaveBeenCalledWith([expect.objectContaining({ storeId: "store-a", employeeId: "employee-a", month: 10, year: 2026 })]);
  });

  it("locks a completed repair before recording its cash and journal delivery effects", async () => {
    mocks.queue.push(
      [{ id: "repair-a", storeId: "store-a", status: "completed", qaStatus: "passed", chargeAmount: 50_000, customerName: "عميل", customerPhone: "0770", deviceModel: "هاتف" }],
      [{ deposits: 0 }],
      [],
    );

    await expect(externalMaintenanceRouter.createCaller(managerContext).deliver({ id: "repair-a", paymentMethod: "cash" }))
      .resolves.toMatchObject({ success: true, amountCollected: 50_000, cashTransactionId: "cash-1", journalEntryId: "journal-1" });
    expect(mocks.lockedTables).toContain("externalMaintenance");
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ referenceId: "repair-a", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceId: "repair-a", executor: expect.anything() }));
  });

  it("locks a warranty before checking for and creating its one open claim", async () => {
    mocks.queue.push(
      [{ id: "store-a" }],
      [{ id: "warranty-a", storeId: "store-a", status: "active", endDate: "2099-12-31" }],
      [],
      [],
    );

    await expect(warrantyRouter.createCaller(managerContext).createClaim({
      warrantyId: "warranty-a", problemDescription: "الشاشة لا تعمل", problemCategory: "screen",
    })).resolves.toMatchObject({ id: expect.any(String), claimNumber: expect.stringMatching(/^CL-/) });
    expect(mocks.lockedTables).toContain("stores");
    expect(mocks.lockedTables).toContain("warranties");
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ warrantyId: "warranty-a", storeId: "store-a", status: "open" }));
  });

  it("sends the central scheduled warranty owner only aggregate counts, never customer or device PII", async () => {
    process.env.BUILT_IN_FORGE_API_URL = "https://forge.example";
    process.env.BUILT_IN_FORGE_API_KEY = "test-key";
    mocks.queue.push(
      [{ id: "warranty-a", customerName: "عميلة خاصة", customerPhone: "07701234567", deviceName: "هاتف خاص", endDate: "2099-12-31" }],
      [],
      [{ count: 0 }],
    );
    const res = { json: vi.fn(), status: vi.fn() } as any;

    await warrantyCheckHandler({} as any, res);

    expect(fetch).toHaveBeenCalledOnce();
    const request = (fetch as any).mock.calls[0][1];
    const notification = JSON.parse(request.body);
    expect(notification.content).toContain("ضمانات تنتهي خلال 7 أيام: 1");
    expect(notification.content).not.toContain("عميلة خاصة");
    expect(notification.content).not.toContain("07701234567");
    expect(notification.content).not.toContain("هاتف خاص");
  });
});
