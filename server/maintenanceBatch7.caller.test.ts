// Batch 7 (maintenance) caller tests. The real routers run against in-memory executor mocks; no SQL, storage or runtime configuration.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import { and, eq } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({
  queue: [] as any[][],
  writes: [] as Array<{ kind: string; table: any; data?: any }>,
  reads: [] as Array<{ table?: any; locked: boolean; where?: any }>,
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), remove: vi.fn(),
  cash: vi.fn(), journal: vi.fn(), period: vi.fn(),
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: {
    select: h.select, insert: h.insert, update: h.update, delete: h.remove,
    transaction: async (fn: any) => fn({ select: h.select, insert: h.insert, update: h.update, delete: h.remove }),
  } };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, publicProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next(), userHasPermission: async () => true }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async () => ({ userId: "synthetic-user", employeeId: "synthetic-employee" }) }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.period }));
vi.mock("./financePostingService", () => ({ addCashTransaction: h.cash, requireCashTransaction: h.cash, addJournalEntry: h.journal }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined }));
vi.mock("./schemas", () => ({ sanitizeInput: (value: string) => value }));
vi.mock("./maintenanceQueue", () => ({ assignMaintenanceTechnician: vi.fn(), pauseMaintenanceWork: vi.fn(), resumeMaintenanceWork: vi.fn(), setMaintenancePriority: vi.fn() }));
vi.mock("./maintenancePhotoStorage", () => ({ getPrivateMaintenancePhotoUrl: vi.fn(), uploadPrivateMaintenancePhoto: vi.fn() }));
vi.mock("./debtAccountLedger", () => ({ appendDebtIncrease: vi.fn(), createReceivableDebtAccountWithIncrease: vi.fn(), decimalNumberToMinor: vi.fn(), resolveReceivableDebtAccount: vi.fn() }));
const { externalMaintenanceRouter, maintenanceListRouter, replaceEstimatePartRequests } = await import("./maintenanceRouter");
const { schema } = await import("./db");
const ctx = { req: {}, res: {}, user: { userId: "synthetic-user", storeId: "mnt-synthetic-store", role: "store_admin", name: "Synthetic Owner" } };
const external = externalMaintenanceRouter.createCaller(ctx as any);
const internal = maintenanceListRouter.createCaller(ctx as any);
const queue = (...rows: any[][]) => h.queue.push(...rows);
/** Collects every string literal bound in a drizzle where-clause (status lists etc.), without following table/column back-references. */
function boundStrings(node: any, out: string[] = [], seen = new Set<any>(), depth = 0): string[] {
  if (node == null || depth > 8) return out;
  if (typeof node === "string") { out.push(node); return out; }
  if (typeof node !== "object" || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) { for (const item of node) boundStrings(item, out, seen, depth + 1); return out; }
  if (node.constructor?.name === "PgTable" || node.constructor?.name === "MySqlTable" || "_" in node && node._?.columns) return out;
  if (Array.isArray(node.queryChunks)) boundStrings(node.queryChunks, out, seen, depth + 1);
  if ("value" in node && node.constructor?.name === "Param") boundStrings(node.value, out, seen, depth + 1);
  return out;
}
const writesTo = (table: any, kind?: string) => h.writes.filter((w) => w.table === table && (!kind || w.kind === kind));
function chain(): any {
  const record: any = { locked: false };
  h.reads.push(record);
  const c: any = {};
  for (const name of ["limit", "orderBy", "offset", "innerJoin", "leftJoin"]) c[name] = () => c;
  c.where = (clause: any) => { record.where = clause; return c; };
  c.from = (table: any) => { record.table = table; return c; };
  c.for = () => { record.locked = true; return c; };
  c.then = (resolve: any, reject: any) => Promise.resolve(h.queue.shift() || []).then(resolve, reject);
  return c;
}
const simple = (charge = 50000) => JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "none", quantity: 1, partCharge: 0, laborCharge: charge, actualPartCost: null, actualLaborCost: 0, chargeAmount: charge }));
beforeEach(() => {
  vi.clearAllMocks(); h.queue.length = 0; h.writes.length = 0; h.reads.length = 0;
  h.select.mockImplementation(chain);
  h.insert.mockImplementation((table: any) => ({ values: (data: any) => { h.writes.push({ kind: "insert", table, data }); const r: any = Promise.resolve({}); r.onDuplicateKeyUpdate = async () => ({}); return r; } }));
  h.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async () => { h.writes.push({ kind: "update", table, data }); return { affectedRows: 1 }; } }) }));
  h.remove.mockImplementation((table: any) => ({ where: async () => { h.writes.push({ kind: "delete", table }); return { affectedRows: 1 }; } }));
  h.cash.mockResolvedValue({ id: "cash-synthetic" }); h.journal.mockResolvedValue({ id: "journal-synthetic" }); h.period.mockResolvedValue(undefined);
});

describe("MNT-05: no endpoint overwrites inventory valuation outside the locked completion service", () => {
  it("returnToInventory no longer exists on the internal maintenance router", async () => {
    expect((maintenanceListRouter as any)._def.procedures.returnToInventory).toBeUndefined();
    await expect((internal as any).returnToInventory({ inventoryId: "stock", partsCost: -50000, laborCost: 0 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });
});

describe("MNT-10: legacy completion and internal cost edits accept whole, bounded numbers only", () => {
  const complete = (extra: Record<string, unknown>) => external.complete({ id: "repair", laborCost: 0, chargeAmount: 0, completedDate: "2026-11-25", ...extra } as any);
  it("refuses a fractional labor cost before any read or write", async () => {
    await expect(complete({ laborCost: 0.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reads).toEqual([]); expect(h.writes).toEqual([]);
  });
  it("refuses a fractional charge and a fractional or oversized part quantity", async () => {
    await expect(complete({ chargeAmount: 1000.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(complete({ parts: [{ inventoryId: "stock", quantity: 0.5 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(complete({ parts: [{ inventoryId: "stock", quantity: 100_001 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("refuses amounts that do not fit the INT column", async () => {
    await expect(complete({ laborCost: 2_147_483_648 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(complete({ chargeAmount: 2_147_483_648 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("refuses a parts cost total that would overflow the INT column, and writes nothing durable", async () => {
    queue([{ id: "repair", status: "in_progress" }], [], [{ id: "warranty-claim" }], [], [{ id: "stock", name: "Screen", quantity: 100, reservedQuantity: 0, status: "in_stock", productType: "spare_part", totalCostDinar: 100_000_000 }]);
    await expect(complete({ parts: [{ inventoryId: "stock", quantity: 50 }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
  });
  it("accepts whole values (warranty completion with a part)", async () => {
    queue([{ id: "repair", status: "in_progress" }], [], [{ id: "warranty-claim" }], [], [{ id: "stock", name: "Screen", quantity: 3, reservedQuantity: 0, status: "in_stock", productType: "spare_part", totalCostDinar: 8000 }]);
    await expect(complete({ laborCost: 5000, parts: [{ inventoryId: "stock", quantity: 2 }] })).resolves.toMatchObject({ status: "qa_pending", partsCost: 16000 });
  });
  it("internal cost edit refuses negative, fractional and oversized costs", async () => {
    for (const costDinar of [-1, 1.5, 2_147_483_648]) {
      await expect(internal.update({ id: "cycle", data: { costDinar } } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(h.writes).toEqual([]);
  });
});
describe("MNT-04: the generic legacy update cannot rewrite simple, delivered, cancelled or completed repairs", () => {
  const upd = (data: Record<string, unknown>) => external.update({ id: "repair", data } as any);
  it("refuses a simple-workflow repair (customer identity of a delivered simple repair stays fixed)", async () => {
    queue([{ id: "repair", status: "delivered", workflowTemplateSnapshot: simple(), storeId: "mnt-synthetic-store" }]);
    await expect(upd({ customerName: "Someone Else" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
  });
  it("refuses any edit of a delivered or cancelled legacy repair", async () => {
    for (const status of ["delivered", "cancelled"]) {
      h.writes.length = 0;
      queue([{ id: "repair", status, workflowTemplateSnapshot: null }]);
      await expect(upd({ customerPhone: "07000000000" })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(writesTo(schema.externalMaintenance)).toEqual([]);
    }
  });
  it("refuses identity edits of a completed repair but allows a technician or notes change", async () => {
    queue([{ id: "repair", status: "completed", workflowTemplateSnapshot: null }]);
    await expect(upd({ customerName: "Changed" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
    queue([{ id: "repair", status: "completed", workflowTemplateSnapshot: null }]);
    await expect(upd({ notes: "ok" })).resolves.toEqual({ success: true });
  });
  it("reads the repair under a row lock and still lets an open repair be edited", async () => {
    queue([{ id: "repair", status: "in_progress", workflowTemplateSnapshot: null }]);
    await expect(upd({ customerName: "Corrected Name" })).resolves.toEqual({ success: true });
    expect(h.reads[0].locked).toBe(true);
    expect(writesTo(schema.externalMaintenance, "update")).toHaveLength(1);
  });
});
describe("MNT-07: completion cannot consume stock that other repairs have reserved", () => {
  const complete = (parts: any[]) => external.complete({ id: "repair", laborCost: 0, chargeAmount: 0, completedDate: "2026-11-25", parts } as any);
  const stock = (extra: Record<string, unknown> = {}) => ({ id: "stock", name: "Screen", quantity: 3, reservedQuantity: 0, status: "in_stock", productType: "spare_part", totalCostDinar: 8000, ...extra });
  const ownReservation = (quantity: number) => ({ id: "req", status: "reserved", inventoryId: "stock", quantity, estimateId: null });
  it("refuses an own reservation greater than the shelf's total reserved quantity", async () => {
    queue([{ id: "repair", status: "in_progress" }], [ownReservation(2)], [{ id: "warranty-claim" }], [], [stock({ reservedQuantity: 1 })]);
    await expect(complete([{ inventoryId: "stock", quantity: 2 }])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.externalMaintenanceParts)).toEqual([]);
  });
  it("refuses when other repairs hold the reservation and the free quantity is too small", async () => {
    queue([{ id: "repair", status: "in_progress" }], [], [{ id: "warranty-claim" }], [], [stock({ reservedQuantity: 2 })]);
    await expect(complete([{ inventoryId: "stock", quantity: 2 }])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.externalMaintenanceParts)).toEqual([]);
  });
  it("lets the repair consume its own reservation even when the shelf is fully reserved", async () => {
    queue([{ id: "repair", status: "in_progress" }], [ownReservation(2)], [{ id: "warranty-claim" }], [], [stock({ reservedQuantity: 2 })]);
    await expect(complete([{ inventoryId: "stock", quantity: 2 }])).resolves.toMatchObject({ status: "qa_pending", partsCost: 16000 });
    expect(writesTo(schema.inventory, "update")).toHaveLength(1);
  });
  it("counts other repairs' reservations beside its own", async () => {
    queue([{ id: "repair", status: "in_progress" }], [ownReservation(2)], [{ id: "warranty-claim" }], [], [stock({ quantity: 4, reservedQuantity: 3 })]);
    await expect(complete([{ inventoryId: "stock", quantity: 2 }])).resolves.toMatchObject({ status: "qa_pending" });
  });
  it("refuses a stock row that is not in stock", async () => {
    queue([{ id: "repair", status: "in_progress" }], [], [{ id: "warranty-claim" }], [], [stock({ status: "damaged" })]);
    await expect(complete([{ inventoryId: "stock", quantity: 1 }])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writesTo(schema.inventory)).toEqual([]);
  });
});
describe("MNT-01: cancelling a legacy repair is idempotent and restores consumed parts exactly once", () => {
  const cancel = () => external.delete({ id: "repair", reason: "customer withdrew", returnedParts: [{ partId: "p1", quantity: 2, confirmationReference: "signed-part-return-p1" }] } as any);
  const part = { id: "p1", inventoryId: "stock", quantity: 2, partName: "Screen", costDinar: 8000 };
  const stockRow = { id: "stock", quantity: 3, status: "in_stock", productType: "spare_part", imei: null };
  it("restores each consumed part once, under row locks, and records one inbound movement", async () => {
    queue([{ id: "repair", status: "in_progress", deviceModel: "Phone" }], [], [], [], [], [], [part], [stockRow]);
    await expect(cancel()).resolves.toMatchObject({ success: true, status: "cancelled" });
    expect(h.reads[0].locked).toBe(true);
    const stockUpdates = writesTo(schema.inventory, "update");
    expect(stockUpdates).toHaveLength(1);
    expect(stockUpdates[0].data.quantity).toBe(5);
    expect(writesTo(schema.inventoryMovements, "insert")).toHaveLength(1);
  });
  it("a repeated cancel returns an idempotent result and writes nothing", async () => {
    queue([{ id: "repair", status: "cancelled", deviceModel: "Phone" }], [], [], [part], [{ ...stockRow, quantity: 5 }]);
    await expect(cancel()).resolves.toMatchObject({ success: true, status: "cancelled", alreadyCancelled: true });
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.inventoryMovements)).toEqual([]);
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
    expect(h.queue.length).toBe(3);
  });
  it("still refuses to cancel a delivered repair", async () => {
    queue([{ id: "repair", status: "delivered", deviceModel: "Phone" }]);
    await expect(cancel()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.inventory)).toEqual([]);
  });
});
describe("MNT-02: every reservation held by a repair is released when its requests are cancelled or replaced", () => {
  const requestRow = (extra: Record<string, unknown>) => ({ id: "req", storeId: "mnt-synthetic-store", externalMaintenanceId: "repair", status: "reserved", requestType: "inventory", inventoryId: "stock", quantity: 2, depositAmount: 0, depositRefundAmount: 0, ...extra });
  const reservationReleases = () => writesTo(schema.inventory, "update").filter((w) => w.data && "reservedQuantity" in w.data);
  const tx = () => ({ select: (...a: any[]) => h.select(...a), update: (...a: any[]) => h.update(...a), insert: (...a: any[]) => h.insert(...a) });
  it.each([{ status: "sold" }, { status: "in_maintenance" }, { status: "in_stock", itemStatus: "needs_maintenance" }, { status: "in_stock", itemStatus: "in_maintenance" }])("never reserves an unavailable estimate item: %j", async state => {
    queue([], [{ id: "line", inventoryId: "stock", description: "Screen", quantity: 1 }], [{ id: "stock", productType: "spare_part", quantity: 1, reservedQuantity: 0, ...state }]);
    await expect(replaceEstimatePartRequests(tx(), { storeId: "mnt-synthetic-store", maintenanceId: "repair", estimateId: "est", actor: { userId: "u", employeeId: null } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.maintenancePartRequests)).toEqual([]);
    expect(h.reads.find(r => r.table === schema.inventory)?.locked).toBe(true);
  });
  it("refuses special-order receipt linked to a sold item", async () => {
    queue([{ id: "repair", status: "waiting_for_parts" }], [requestRow({ requestType: "special_order", status: "ordered", inventoryId: null })], [{ id: "stock", productType: "spare_part", quantity: 3, reservedQuantity: 0, status: "sold" }]);
    await expect(external.updatePartRequest({ id: "repair", requestId: "req", status: "received", inventoryId: "stock" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.maintenancePartRequests)).toEqual([]);
  });
  it("refuses to cancel a request when the guarded reservation subtraction affects no row", async () => {
    queue([{ id: "repair", status: "waiting_for_parts" }], [requestRow({ requestType: "special_order", status: "received", quantity: 1 })], [{ id: "stock" }]);
    h.update.mockImplementation(() => ({ set: () => ({ where: async () => [{ affectedRows: 0 }] }) }));
    await expect(external.updatePartRequest({ id: "repair", requestId: "req", status: "cancelled", reason: "supplier cancelled" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.maintenancePartRequests)).toEqual([]);
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
  });
  it("cancelling a repair releases a received special-order reservation as well as a reserved one", async () => {
    const requests = [requestRow({ id: "r1", status: "reserved" }), requestRow({ id: "r2", status: "received", requestType: "special_order", inventoryId: "stock-2", quantity: 1 })];
    queue([{ id: "repair", status: "in_progress", deviceModel: "Phone" }], [], [], [], requests, requests, [{id:"stock",storeId:"mnt-synthetic-store",quantity:3,reservedQuantity:2,name:"fixture",productType:"spare_part",status:"in_stock",totalCostDinar:5000,purchaseCurrency:"IQD"}], [{id:"stock-2",storeId:"mnt-synthetic-store",quantity:3,reservedQuantity:1,name:"fixture",productType:"spare_part",status:"in_stock",totalCostDinar:5000,purchaseCurrency:"IQD"}], []);
    await external.delete({ id: "repair", reason: "customer withdrew" } as any);
    expect(reservationReleases()).toHaveLength(2);
  });
  it("replacing an estimate releases a received special-order reservation", async () => {
    queue([requestRow({ id: "r2", status: "received", requestType: "special_order", quantity: 1 })], [{id:"stock",storeId:"mnt-synthetic-store",quantity:3,reservedQuantity:2,name:"fixture",productType:"spare_part",status:"in_stock",totalCostDinar:5000,purchaseCurrency:"IQD"}], []);
    await replaceEstimatePartRequests(tx(), { storeId: "mnt-synthetic-store", maintenanceId: "repair", estimateId: "est", actor: { userId: "u", employeeId: "e" } });
    expect(reservationReleases()).toHaveLength(1);
  });
  it("cancelling a received special-order part request releases its reservation", async () => {
    queue([{ id: "repair", status: "waiting_for_parts", workflowTemplateSnapshot: null }], [requestRow({ id: "req", status: "received", requestType: "special_order", quantity: 1 })], [{id:"stock",storeId:"mnt-synthetic-store",quantity:3,reservedQuantity:2,name:"fixture",productType:"spare_part",status:"in_stock",totalCostDinar:5000,purchaseCurrency:"IQD"}], [], []);
    await expect(external.updatePartRequest({ id: "repair", requestId: "req", status: "cancelled", reason: "supplier cancelled" } as any)).resolves.toMatchObject({ success: true, status: "cancelled" });
    expect(reservationReleases()).toHaveLength(1);
  });
  it("cancelling a special-order request that holds no reservation does not touch stock", async () => {
    queue([{ id: "repair", status: "waiting_for_parts", workflowTemplateSnapshot: null }], [requestRow({ id: "req", status: "ordered", requestType: "special_order", inventoryId: null, quantity: 1 })], [], []);
    await expect(external.updatePartRequest({ id: "repair", requestId: "req", status: "cancelled", reason: "supplier cancelled" } as any)).resolves.toMatchObject({ success: true });
    expect(reservationReleases()).toEqual([]);
  });
});
describe("MNT-03: a deposit can never be stranded by cancelling a repair whose part was already issued", () => {
  const deposit = (extra: Record<string, unknown>) => ({ id: "req", storeId: "mnt-synthetic-store", externalMaintenanceId: "repair", status: "issued", requestType: "special_order", inventoryId: "stock", quantity: 1, depositAmount: 30000, depositRefundAmount: 0, depositPaymentMethod: "cash", depositCashTransactionId: "deposit-cash", depositJournalEntryId: "deposit-journal", ...extra });
  const part = { id: "p1", inventoryId: "stock", quantity: 1, partName: "Screen", costDinar: 8000 };
  it.each(["requested", "reserved", "ordered", "received", "issued", "cancelled", "returned"])("refuses to cancel while a %s request still holds a net deposit, and writes nothing", async status => {
    const repairRow = { id: "repair", status: "in_progress", deviceModel: "Phone" };
    const requestRow = deposit({ status });
    queue([repairRow], [], [], [], [requestRow]);
    await expect(external.delete({ id: "repair", reason: "customer withdrew" } as any)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "يجب رد وديعة القطعة قبل إلغاء الصيانة أو رد الجهاز",
    });
    const requestReads = h.reads.filter((r) => r.table === schema.maintenancePartRequests);
    expect(requestReads).toHaveLength(1);
    const requestRead = requestReads[0];
    // The guard now inspects every request for this exact repair and tenant,
    // including issued/returned/cancelled ones, rather than filtering statuses.
    expect(boundStrings(requestRead.where)).toEqual(["mnt-synthetic-store", "repair"]);
    const dialect = new MySqlDialect();
    expect(dialect.sqlToQuery(requestRead.where)).toEqual(dialect.sqlToQuery(and(
      eq(schema.maintenancePartRequests.storeId, "mnt-synthetic-store"),
      eq(schema.maintenancePartRequests.externalMaintenanceId, "repair"),
    )!));
    expect(h.reads[0].locked).toBe(true);
    expect(writesTo(schema.inventory)).toEqual([]);
    expect(writesTo(schema.maintenancePartRequests)).toEqual([]);
    expect(writesTo(schema.externalMaintenance)).toEqual([]);
    expect(h.writes).toEqual([]);
    expect(h.insert).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.cash).not.toHaveBeenCalled();
    expect(h.journal).not.toHaveBeenCalled();
    expect(repairRow).toEqual({ id: "repair", status: "in_progress", deviceModel: "Phone" });
    expect(requestRow).toEqual(deposit({ status }));
    expect(h.queue).toEqual([]);
  });
  it("cancels once the issued request's deposit has been refunded, and marks it returned", async () => {
    const refunded = deposit({ depositRefundAmount: 30000, depositRefundPaymentMethod: "cash", depositRefundCashTransactionId: "refund-cash", depositRefundJournalEntryId: "refund-journal" });
    queue([{ id: "repair", status: "in_progress", deviceModel: "Phone" }], [], [], [], [refunded], [refunded], [part], [{ id: "stock", quantity: 0, status: "sold", productType: "spare_part", imei: null }]);
    await expect(external.delete({ id: "repair", reason: "customer withdrew", returnedParts: [{ partId: "p1", quantity: 1, confirmationReference: "signed-part-return-p1" }] } as any)).resolves.toMatchObject({ success: true, status: "cancelled" });
    expect(writesTo(schema.maintenancePartRequests, "update").some((w) => w.data.status === "returned")).toBe(true);
  });
  it("lets the deposit of an issued request be refunded before the cancel", async () => {
    queue([{ id: "repair", status: "in_progress", customerName: "Customer", workflowTemplateSnapshot: null }], [deposit({})]);
    await expect(external.refundPartDeposit({ id: "repair", requestId: "req", paymentMethod: "cash" } as any)).resolves.toMatchObject({ success: true, amount: 30000 });
    expect(writesTo(schema.maintenancePartRequests, "update")[0].data.depositRefundAmount).toBe(30000);
  });
  it("lets a returned request's deposit be refunded, once", async () => {
    queue([{ id: "repair", status: "cancelled", customerName: "Customer", workflowTemplateSnapshot: null }], [deposit({ status: "returned" })]);
    await expect(external.refundPartDeposit({ id: "repair", requestId: "req", paymentMethod: "cash" } as any)).resolves.toMatchObject({ success: true });
    queue([{ id: "repair", status: "cancelled", customerName: "Customer", workflowTemplateSnapshot: null }], [deposit({ status: "returned", depositRefundAmount: 30000 })]);
    await expect(external.refundPartDeposit({ id: "repair", requestId: "req", paymentMethod: "cash" } as any)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("never refunds a deposit that delivery has already applied to the charge", async () => {
    queue([{ id: "repair", status: "delivered", customerName: "Customer", workflowTemplateSnapshot: null }], [deposit({})]);
    await expect(external.refundPartDeposit({ id: "repair", requestId: "req", paymentMethod: "cash" } as any)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.maintenancePartRequests)).toEqual([]);
  });
});

describe("MNT-06: the monthly profit report never treats an unknown manual part cost as zero", () => {
  const unknown = JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "manual", quantity: 1, partCharge: 30000, laborCharge: 20000, actualPartCost: null, actualLaborCost: 0, chargeAmount: 50000 }));
  const known = (extra: Record<string, unknown> = {}) => ({ status: "completed", completedDate: "2026-09-03", receivedDate: "2026-09-01", chargeAmount: 50000, partsCost: 10000, laborCost: 5000, technicianName: "Tech A", workflowTemplateSnapshot: null, ...extra });
  it("reports null profit, null margin and a missing-cost count for the totals and the technician row", async () => {
    queue([known({ id: "k" }), known({ id: "u", partsCost: 0, technicianName: "Tech B", workflowTemplateSnapshot: unknown })]);
    const report: any = await external.monthlyProfitReport({ month: "2026-09" } as any);
    expect(report.totalProfit).toBeNull();
    expect(report.profitMargin).toBeNull();
    expect(report.missingCostCount).toBe(1);
    expect(report.totalRevenue).toBe(100000);
    const a = report.byTechnician.find((t: any) => t.name === "Tech A");
    const b = report.byTechnician.find((t: any) => t.name === "Tech B");
    expect(a.profit).toBe(35000);
    expect(a.missingCostCount).toBe(0);
    expect(b.profit).toBeNull();
    expect(b.missingCostCount).toBe(1);
    expect(report.byTechnician[report.byTechnician.length - 1].name).toBe("Tech B");
  });
  it("keeps numeric profit and margin when every cost is recorded", async () => {
    queue([known({ id: "k" })]);
    const report: any = await external.monthlyProfitReport({ month: "2026-09" } as any);
    expect(report.totalProfit).toBe(35000);
    expect(report.profitMargin).toBe(70);
    expect(report.missingCostCount).toBe(0);
  });
});
