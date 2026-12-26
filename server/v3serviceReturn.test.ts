import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
const h = vi.hoisted(() => ({ tables: new Map<any, any[]>(), columns: new Map<any, string>(), reads: [] as any[], locks: [] as string[], writes: [] as any[], period: vi.fn(), finance: vi.fn(), cash: vi.fn(), journal: vi.fn(), next: 0 }));
vi.mock("drizzle-orm", async original => ({ ...await original<any>(), eq: (column: any, value: any) => ({ kind: "eq", column, value }), and: (...clauses: any[]) => ({ kind: "and", clauses }), inArray: (column: any, values: any[]) => ({ kind: "in", column, values }), isNull: (column: any) => ({ kind: "null", column }) }));
vi.mock("./auth", () => ({ credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn() }));
vi.mock("./platformIdentity", () => ({ isPinnedPlatformOwner: () => false, platformAccountGuardsEnabled: () => false }));
vi.mock("./customerSaleIdentity", () => ({ assertCustomerProfileWritable: vi.fn(), assertProfileSnapshotUnchanged: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.finance }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.period }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async ({ userId }: any) => ({ userId, employeeId: "employee-a" }) }));
vi.mock("./financePostingService", () => ({ requireCashTransaction: h.cash, addCashTransaction: h.cash, addJournalEntry: h.journal }));
vi.mock("./maintenanceWorkflow", () => ({ assertMaintenanceTransition: (type: string, from: string, to: string) => { if (from === "delivered") throw Error("delivered cannot cancel"); }, appendMaintenanceEvent: async (_tx: any, input: any) => { h.tables.get((await import("./db")).schema.maintenanceEvents)!.push({ ...input, id: `event-${++h.next}`, metadata: JSON.stringify(input.metadata || {}) }); } }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  function value(row: any, column: any) { return row[h.columns.get(column)!]; }
  function matches(row: any, condition: any): boolean {
    if (!condition?.kind) return true;
    if (condition.kind === "and") return condition.clauses.every((clause: any) => matches(row, clause));
    if (condition.kind === "eq") return value(row, condition.column) === condition.value;
    if (condition.kind === "in") return condition.values.includes(value(row, condition.column));
    if (condition.kind === "null") return value(row, condition.column) == null;
    throw Error("Unsupported predicate");
  }
  const db: any = {
    select: () => {
      let table: any, condition: any, cap: number | undefined, join: any;
      const chain: any = { from: (target: any) => { table = target; return chain; }, innerJoin: (target: any) => { join = target; return chain; }, where: (target: any) => { condition = target; return chain; }, orderBy: () => chain, limit: (n: number) => { cap = n; return chain; }, for: () => { h.locks.push(table ? table[Symbol.for("drizzle:Name")] : "unknown"); return chain; }, then: (resolve: any, reject: any) => {
        h.reads.push({ table, condition, join });
        let rows = h.tables.get(table) || [];
        if (join) rows = rows.flatMap(row => (h.tables.get(join) || []).filter(debt => debt.id === row.debtId).map(debt => ({ ...debt, ...row })));
        rows = rows.filter(row => matches(row, condition));
        return Promise.resolve(structuredClone(cap === undefined ? rows : rows.slice(0, cap))).then(resolve, reject);
      } }; return chain;
    },
    insert: (table: any) => ({ values: (input: any) => {
      const perform = (duplicate: boolean) => { const rows = h.tables.get(table) || []; const items = Array.isArray(input) ? input : [input]; for (const item of items) { const existing = rows.find(row => row.id === item.id || (table === receipts && row.storeId === item.storeId && row.kind === item.kind && row.requestId === item.requestId)); if (!existing) { rows.push({ ...structuredClone(item), ...(table === receipts ? { result: null } : {}) }); h.writes.push({ table, value: item }); } else if (!duplicate) throw Error("duplicate"); } h.tables.set(table, rows); return [{ affectedRows: 1 }]; };
      return { then: (resolve: any, reject: any) => Promise.resolve().then(() => perform(false)).then(resolve, reject), onDuplicateKeyUpdate: async () => perform(true) };
    } }),
    update: (table: any) => ({ set: (patch: any) => ({ where: async (condition: any) => { let count = 0; for (const row of h.tables.get(table) || []) if (matches(row, condition)) { Object.assign(row, patch); count++; } h.writes.push({ table, patch }); return [{ affectedRows: count }]; } }) }),
    delete: () => { throw Error("Financial history must not be deleted"); },
    transaction: async (execute: any) => { const before = new Map([...h.tables].map(([table, rows]) => [table, structuredClone(rows)])); const writeCount = h.writes.length; try { return await execute(db); } catch (error) { h.tables = before; h.writes.length = writeCount; throw error; } },
  };
  const { operationReceipts: receipts } = await import("../drizzle/operationReceipts");
  return { schema, db, queryCache: { get: async () => undefined, set: async () => {}, invalidate: async () => {} }, CACHE_TTL: { SUBSCRIPTION: 1 }, metricsCollector: {} };
});
import { getTableColumns, getTableName } from "drizzle-orm";
import { schema } from "./db";
import { operationReceipts } from "../drizzle/operationReceipts";
import { clearPermissionsCache } from "./permissionMiddleware";
import { externalMaintenanceRouter } from "./maintenanceRouter";
import { assertPartDepositsSettled, validateReturnedMaintenanceParts } from "./maintenanceUnrepairedReturn";
import { serviceDepositTotal } from "./maintenanceFinancialRules";

const ctx: any = { req: {}, res: {}, user: { userId: "actor-a", storeId: "service-a", role: "user", name: "Employee" } };
const caller = (context = ctx) => externalMaintenanceRouter.createCaller(context);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const part = { id: "part-a", externalMaintenanceId: "repair-a", inventoryId: "stock-a", partName: "Screen", quantity: 2, costDinar: 7000 };
const confirmation = { partId: part.id, quantity: 2, confirmationReference: "signed-return-a" };
const snapshot = JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "inventory", inventoryId: "stock-a", quantity: 2, partCharge: 20000, laborCharge: 10000, actualPartCost: 14000, actualLaborCost: 0, chargeAmount: 30000 }));
const repair = (changes = {}) => ({ id: "repair-a", storeId: "service-a", customerName: "Customer", customerProfileId: "profile-a", deviceModel: "Phone", status: "completed", completedDate: today(), partsCost: 14000, laborCost: 0, chargeAmount: 30000, workflowTemplateSnapshot: snapshot, ...changes });
const release = (changes = {}) => ({ id: "repair-a", requestId: "release-key-a", recipientName: "Recipient", confirmationReference: "signed-device", outcome: "unrepairable" as const, effectiveDate: today(), ...changes });
const cancel = (changes = {}) => ({ id: "repair-a", requestId: "cancel-key-a", reason: "Customer declined repair", returnedParts: [confirmation], ...changes });
function grant(...permissions: string[]) { clearPermissionsCache(); h.tables.set(schema.userPermissions, [{ userId: "actor-a", ...Object.fromEntries(permissions.map(key => [key, true])) }]); }
function event(type: string, metadata: any) { return { id: `fixture-${++h.next}`, storeId: "service-a", maintenanceType: "external", maintenanceId: "repair-a", eventType: type, metadata: JSON.stringify(metadata) }; }
function deposit(type: string, amount: number, method: string) { return event(type, { version: 1, amountIqd: amount, paymentMethod: method, cashTransactionId: method === "cash" ? "cash-proof" : null, journalEntryId: "journal-proof" }); }
function noMoney() { expect(h.cash).not.toHaveBeenCalled(); expect(h.journal).not.toHaveBeenCalled(); }
function state() { return structuredClone([...h.tables.values()]); }
beforeEach(() => {
  vi.clearAllMocks(); h.tables.clear(); h.columns.clear(); h.reads.length = h.writes.length = h.locks.length = 0; h.next = 0;
  for (const table of [schema.userPermissions, schema.subscriptions, schema.externalMaintenance, schema.externalMaintenanceParts, schema.inventory, schema.inventoryMovements, schema.maintenanceEvents, schema.maintenancePartRequests, schema.debts, schema.debtTransactions, operationReceipts]) {
    h.tables.set(table, []); for (const [name, column] of Object.entries(getTableColumns(table))) h.columns.set(column, name);
  }
  h.finance.mockImplementation(async () => { h.locks.push("finance"); }); h.period.mockResolvedValue(undefined);
  h.cash.mockImplementation(() => { throw Error("No cash posting allowed"); }); h.journal.mockImplementation(() => { throw Error("No journal posting allowed"); });
  grant("maintenanceView", "maintenanceFinancialDelivery", "maintenanceCancel", "maintenanceParts");
  h.tables.set(schema.externalMaintenance, [repair()]); h.tables.set(schema.externalMaintenanceParts, [structuredClone(part)]);
  h.tables.set(schema.inventory, [{ id: "stock-a", storeId: "service-a", name: "Screen", productType: "spare_part", quantity: 3, reservedQuantity: 1, status: "in_stock", purchasePriceDinar: 7000 }]);
});

describe("XM-08-12 unrepaired return uses documented physical returns, not charges", () => {
  it.each(["unrepairable", "declined", "cancelled"] as const)("cancels consumed parts once, releases %s once and retains costs and customer obligations", async outcome => {
    h.tables.set(schema.debts, [{ id: "unrelated-debt", storeId: "service-a", customerProfileId: "profile-a", currency: "USD", remainingAmount: "35.50" }]);
    h.tables.set(schema.debtTransactions, [{ id: "unrelated-source", debtId: "unrelated-debt", externalMaintenanceId: "another-repair", amount: "35.50" }]);
    const obligation = structuredClone(h.tables.get(schema.debts));
    const cancelled = await caller().simpleCancel(cancel()); const afterCancel = state();
    expect(await caller().simpleCancel(cancel())).toEqual(cancelled); expect(state()).toEqual(afterCancel);
    expect(h.tables.get(schema.inventory)![0]).toMatchObject({ quantity: 5, reservedQuantity: 1, purchasePriceDinar: 7000 });
    expect(h.tables.get(schema.externalMaintenanceParts)).toEqual([part]);
    expect(h.tables.get(schema.inventoryMovements)).toHaveLength(1);
    const result = await caller().returnUnrepairedDevice(release({ outcome })); const beforeReplay = state();
    expect(await caller().returnUnrepairedDevice(release({ outcome }))).toEqual(result); expect(state()).toEqual(beforeReplay);
    expect(result).toMatchObject({ repairRevenueIqd: 0, diagnosticFeeIqd: 0, outcome });
    expect(h.tables.get(schema.externalMaintenance)![0]).toMatchObject({ status: "cancelled", chargeAmount: 30000, partsCost: 14000 });
    expect(h.tables.get(schema.externalMaintenance)![0].deliveredAt).toBeUndefined(); expect(h.tables.get(schema.debts)).toEqual(obligation);
    expect(h.tables.get(schema.maintenanceEvents)!.filter(row => row.eventType === "custody_released")).toHaveLength(1);
    const history = await caller().customerPaymentHistory({ id: "repair-a" }); expect(history.custody).toBe("released"); noMoney();
    expect(h.locks.indexOf("finance")).toBeLessThan(h.locks.indexOf("external_maintenance"));
  });
  it("requires physical proof instead of restoring stock automatically", async () => { const before = state(); await expect(caller().simpleCancel(cancel({ returnedParts: undefined }))).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); noMoney(); });
  it.each([{ quantity: 1 }, { partId: "unknown" }, { confirmationReference: "" }])("rejects stale or incomplete return confirmation %j", async patch => { const before = state(); await expect(caller().simpleCancel(cancel({ returnedParts: [{ ...confirmation, ...patch }] }))).rejects.toMatchObject({ code: patch.confirmationReference === "" ? "BAD_REQUEST" : "CONFLICT" }); expect(state()).toEqual(before); });
  it("rejects duplicate confirmations", async () => { await expect(caller().simpleCancel(cancel({ returnedParts: [confirmation, confirmation] }))).rejects.toMatchObject({ code: "CONFLICT" }); });
  it.each(["missing", "foreign", "phone", "overflow"])("refuses %s inventory without any stock write", async kind => { if (kind === "missing") h.tables.set(schema.inventory, []); else Object.assign(h.tables.get(schema.inventory)![0], kind === "foreign" ? { storeId: "service-b" } : kind === "phone" ? { productType: "phone" } : { quantity: 2147483647 }); const before = state(); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); });
  it("blocks mixed outstanding deposits before cancellation and permits documented full original-channel refunds", async () => { h.tables.set(schema.maintenanceEvents, [deposit("service_deposit", 8000, "cash"), deposit("service_deposit", 7000, "card")]); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" }); h.tables.get(schema.maintenanceEvents)!.push(deposit("service_deposit_refund", 8000, "cash"), deposit("service_deposit_refund", 7000, "card")); await caller().simpleCancel(cancel()); await caller().returnUnrepairedDevice(release()); expect((await caller().customerPaymentHistory({ id: "repair-a" })).netServiceDepositIqd).toBe(0); noMoney(); });
  it.each(["linkedDebtId", "cashTransactionId", "journalEntryId", "deliveredAt"])("blocks recognized %s without erasing it", async field => { Object.assign(h.tables.get(schema.externalMaintenance)![0], { [field]: "existing" }); const before = state(); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); });
  it("blocks a debt source linked to this repair even if the cached link is absent", async () => { h.tables.set(schema.debts, [{ id: "debt-a", storeId: "service-a", currency: "IQD", remainingAmount: "0.00" }]); h.tables.set(schema.debtTransactions, [{ id: "source-a", debtId: "debt-a", externalMaintenanceId: "repair-a", amount: "30000.00" }]); const before = state(); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); expect(h.reads.some(row => row.join === schema.debts)).toBe(true); });
  it.each(["technician_obligation", "customer_account_receipt"])("fails closed on recognized %s history", async type => { h.tables.set(schema.maintenanceEvents, [event(type, {})]); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" }); });
  it("rejects historical cancelled parts without an unambiguous physical return", async () => { h.tables.set(schema.externalMaintenance, [repair({ status: "cancelled" })]); const before = state(); await expect(caller().returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); });
  it("requires the original return movement, not only cancellation JSON", async () => { await caller().simpleCancel(cancel()); h.tables.set(schema.inventoryMovements, []); await expect(caller().returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "CONFLICT" }); });
  it("rejects a new custody key and changed existing key after a successful release", async () => { await caller().simpleCancel(cancel()); await caller().returnUnrepairedDevice(release()); const before = state(); await expect(caller().returnUnrepairedDevice(release({ requestId: "release-key-b" }))).rejects.toMatchObject({ code: "CONFLICT" }); await expect(caller().returnUnrepairedDevice(release({ recipientName: "Changed recipient" }))).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); });
  it("requires financial-delivery permission and authentication before effects", async () => { grant("maintenanceCancel", "maintenanceParts"); await expect(caller().returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "FORBIDDEN" }); await expect(caller({ ...ctx, user: null }).returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.finance).not.toHaveBeenCalled(); });
  it("requires parts permission when physically restoring parts", async () => { grant("maintenanceCancel"); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.tables.get(schema.inventory)![0].quantity).toBe(3); });
  it("foreign-store return and cancellation review cannot expose a repair", async () => { const foreign = caller({ ...ctx, user: { ...ctx.user, storeId: "service-b", role: "store_admin" } }); await expect(foreign.returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "NOT_FOUND" }); await expect(foreign.cancellationParts({ id: "repair-a" })).rejects.toMatchObject({ code: "NOT_FOUND" }); });
  it("locked accounting period rolls back cancellation and custody", async () => { h.period.mockRejectedValue(Object.assign(Error("locked"), { code: "CONFLICT" })); const before = state(); await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(state()).toEqual(before); noMoney(); });
  it("legacy cancellation uses the same physical return proof and preserves consumption", async () => { h.tables.set(schema.externalMaintenance, [repair({ workflowTemplateSnapshot: null, status: "in_progress", completedDate: null })]); await caller().delete(cancel()); expect(h.tables.get(schema.externalMaintenanceParts)).toEqual([part]); expect(h.tables.get(schema.inventory)![0].quantity).toBe(5); await caller().returnUnrepairedDevice(release()); noMoney(); });
  it("restores two consumed rows from the same stock once in aggregate and proves each row", async () => {
    h.tables.set(schema.externalMaintenance, [repair({ workflowTemplateSnapshot: null, status: "in_progress", completedDate: null })]);
    h.tables.get(schema.externalMaintenanceParts)!.push({ ...part, id: "part-b", quantity: 1 });
    await caller().delete(cancel({ returnedParts: [confirmation, { ...confirmation, partId: "part-b", quantity: 1, confirmationReference: "signed-return-b" }] }));
    expect(h.tables.get(schema.inventory)![0].quantity).toBe(6); expect(h.tables.get(schema.inventoryMovements)).toHaveLength(2);
    await caller().returnUnrepairedDevice(release()); expect(h.tables.get(schema.externalMaintenanceParts)).toHaveLength(2); noMoney();
  });
  it("refuses a part deposit in a terminal state until its original-channel refund is documented", async () => {
    h.tables.set(schema.maintenancePartRequests, [{ id: "request-a", storeId: "service-a", externalMaintenanceId: "repair-a", status: "returned", depositAmount: 5000, depositRefundAmount: 0 }]);
    await expect(caller().simpleCancel(cancel())).rejects.toMatchObject({ code: "CONFLICT" });
    Object.assign(h.tables.get(schema.maintenancePartRequests)![0], { depositRefundAmount: 5000, depositPaymentMethod: "cash", depositRefundPaymentMethod: "cash", depositJournalEntryId: "deposit-journal", depositRefundJournalEntryId: "refund-journal", depositCashTransactionId: "deposit-cash", depositRefundCashTransactionId: "refund-cash" });
    await caller().simpleCancel(cancel()); await caller().returnUnrepairedDevice(release()); noMoney();
  });
  it("does not accept changed cancellation data under a committed operation key", async () => { await caller().simpleCancel(cancel()); const before = state(); await expect(caller().simpleCancel(cancel({ reason: "Changed reason" }))).rejects.toMatchObject({ code: "CONFLICT" }); expect(state()).toEqual(before); });
  it("allows an uncharged no-parts cancelled device and rejects unsupported diagnosis inputs", async () => { h.tables.set(schema.externalMaintenance, [repair({ status: "cancelled", completedDate: null })]); h.tables.set(schema.externalMaintenanceParts, []); await expect(caller().returnUnrepairedDevice({ ...release(), diagnosticFeeIqd: 1000 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(await caller().returnUnrepairedDevice(release())).toMatchObject({ diagnosticFeeIqd: 0 }); noMoney(); });
  it("refuses an old completed inventory repair whose consumed history was deleted", async () => { h.tables.set(schema.externalMaintenance, [repair({ status: "cancelled" })]); h.tables.set(schema.externalMaintenanceParts, []); await expect(caller().returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "CONFLICT" }); noMoney(); });
  it("refuses a legacy issue movement whose original consumed row is missing", async () => {
    h.tables.set(schema.externalMaintenance, [repair({ status: "cancelled", completedDate: null, workflowTemplateSnapshot: null })]); h.tables.set(schema.externalMaintenanceParts, []);
    h.tables.set(schema.inventoryMovements, [{ id: "old-issue", storeId: "service-a", referenceId: "repair-a", movementType: "out", destination: "external_maintenance", quantity: 2 }]);
    await expect(caller().returnUnrepairedDevice(release())).rejects.toMatchObject({ code: "CONFLICT" }); noMoney();
  });
});

describe("fail-closed monetary and physical input checks", () => {
  it("refuses zero net from a cash deposit refunded through card", () => { expect(() => serviceDepositTotal([deposit("service_deposit", 10000, "cash"), deposit("service_deposit_refund", 10000, "card")])).toThrow("القناة"); });
  it.each([{ depositAmount: -1 }, { depositAmount: "100", depositRefundAmount: "100" }, { depositAmount: 10, depositRefundAmount: 11 }, { depositAmount: NaN }])("rejects corrupt or over-refunded part deposit %j", request => { expect(() => assertPartDepositsSettled([request])).toThrow(); });
  it("rejects a numerical zero part balance without refund provenance", () => { expect(() => assertPartDepositsSettled([{ depositAmount: 100, depositRefundAmount: 100 }])).toThrow("غير موثق"); });
  it("accepts a fully refunded documented electronic part deposit", () => { expect(() => assertPartDepositsSettled([{ depositAmount: 100, depositRefundAmount: 100, depositPaymentMethod: "electronic", depositRefundPaymentMethod: "electronic", depositJournalEntryId: "in-journal", depositRefundJournalEntryId: "out-journal" }])).not.toThrow(); });
  it("sorts duplicate-stock rows deterministically without losing them", () => { expect(validateReturnedMaintenanceParts([{ ...part, id: "z" }, { ...part, id: "a" }], [{ ...confirmation, partId: "z" }, { ...confirmation, partId: "a" }]).map(row => row.id)).toEqual(["a", "z"]); });
});
