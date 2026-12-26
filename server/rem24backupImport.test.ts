import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({ writes: [] as any[], selects: [] as any[], retainedItems: [] as any[], retainedReturns: [] as any[], scope: [] as any[], role: "store_admin" }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const executor: any = {
    select: () => { let table: any, where: any; const chain: any = { from: (t: any) => { table = t; return chain; }, where: (w: any) => { where = w; return chain; }, for: () => chain, limit: () => chain,
      then: (resolve: any, reject: any) => { const name = getTableName(table); h.selects.push({ name, query: new MySqlDialect().sqlToQuery(where) }); return Promise.resolve(name === "sale_items" ? h.retainedItems : name === "returns" ? h.retainedReturns : []).then(resolve, reject); } }; return chain; },
    insert: (table: any) => ({ values: async (row: any) => { h.writes.push({ type: "insert", name: getTableName(table), row }); } }),
    delete: (table: any) => ({ where: async () => { h.writes.push({ type: "delete", name: getTableName(table) }); } }),
    execute: async () => [[], []],
  };
  executor.transaction = async (run: any) => run(executor);
  return { db: executor, schema };
});
vi.mock("./trpc", () => { const t = initTRPC.context<any>().create(); return { router: t.router, protectedProcedure: t.procedure, adminProcedure: t.procedure }; });
vi.mock("./permissionMiddleware", () => ({ requireStoreAdmin: () => async ({ ctx, next }: any) => { if (ctx.user.role !== "store_admin") throw Error("permission denied"); return next(); }, requirePermission: () => async ({ next }: any) => next(), userHasPermission: vi.fn(async () => true) }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn(async () => undefined) }));
vi.mock("./supplierReceiptCorrection", () => ({ restoreSupplierReceipt: vi.fn() }));
vi.mock("./inventoryTrashRestore", () => ({ restoreInventoryTrash: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn() }));
vi.mock("./middleware/trpcRateLimit", () => ({ bulkOperationRateLimit: ({ next }: any) => next(), exportRateLimit: ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditBackupImport: ({ next }: any) => next(), auditBackupExport: ({ next }: any) => next() }));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
vi.mock("./imeiGuard", () => ({ ACTIVE_INVENTORY_STATUSES: [], ACTIVE_PURCHASE_STATUSES: [], assertImeisAvailable: vi.fn(), assertImportedImeisAvailable: vi.fn(), collectImportedActiveImeis: () => [], normalizeImei: (value: string) => value }));
vi.mock("./backupCustomerDirectory", () => ({ assertPortableCustomerDirectoryPayload: () => {}, readCustomerDirectoryBackupShape: async () => ({ installed: false }), CUSTOMER_DIRECTORY_BACKUP_VERSION: "2.1", PORTABLE_CUSTOMER_COLUMNS: {} }));
vi.mock("./backupPartyDirectory", () => ({ assertPortablePartyPayload: () => {}, readPartyBackupShape: async () => ({ directory: false, vouchers: false }) }));
vi.mock("./operationReceipt", async () => { const { z } = await import("zod"); return { operationRequestId: z.string().min(8), withOperation: async (_tx: any, user: any, path: any, input: any, run: any) => { const record: any = { user, path, requestId: input.requestId }; h.scope.push(record); record.result = await run(); return record.result; } }; });
const { backupDataRouter } = await import("./backupRouter");
const caller = () => backupDataRouter.createCaller({ req: {}, user: { userId: "owner", storeId: "store-a", role: h.role } } as any);
const base = () => ({ inventory: [{ id: "inv", quantity: 2, reservedQuantity: 0, purchasePriceDinar: 100 }], sales: [{ id: "sale", saleType: "cash", totalPriceDinar: 200, totalPriceUSD: 0, subtotalDinar: 200, discountAmount: 0 }], saleItems: [{ id: "item", saleId: "sale", inventoryId: "inv", quantity: 2, returnedQuantity: 0, priceDinar: 100, priceUSD: 0 }] });
const rejected = async (data: any, clearExisting = false) => { await expect(caller().import({ data, clearExisting })).rejects.toBeTruthy(); expect(h.writes).toEqual([]); };
beforeEach(() => { h.writes.length = h.selects.length = h.scope.length = 0; h.retainedItems = []; h.retainedReturns = []; h.role = "store_admin"; });

describe("XM-13-01 portable financial closure", () => {
  it.each(["linkedDebtId", "linkedInstallmentId", "linkedDeliveryId", "deliveryCompanyId"])("rejects %s before any write or lookup", async field => { const data: any = base(); data.sales[0][field] = "unknown-or-other-store"; await rejected(data, true); expect(h.selects).toEqual([]); expect(h.scope).toEqual([]); });
  it.each(["credit", "partial", "installment", "delivery"])("rejects incomplete %s even without a link", async saleType => { const data = base(); data.sales[0].saleType = saleType; await rejected(data); });
  it("preserves simple cash data, caller scope and exact receipt path", async () => { const data: any = base(); data.inventory[0].storeId = "foreign"; await expect(caller().import({ data, requestId: "backup:synthetic-1" })).resolves.toMatchObject({ success: true }); expect(h.writes).toHaveLength(3); expect(h.writes.every(write => write.row.storeId === "store-a")).toBe(true); expect(h.scope[0]).toMatchObject({ path: "backup.import", requestId: "backup:synthetic-1", user: { storeId: "store-a" } }); });
  it("does not weaken store admin authorization", async () => { h.role = "sales"; await rejected(base()); expect(h.scope).toEqual([]); });
  it.each(["cashTransactionId", "journalEntryId"])("refuses unresolved supplier payment %s before writes", async field => { await rejected({ supplierPayments: [{ id: "payment", supplierId: "supplier", [field]: "missing-evidence" }] }); expect(h.selects).toEqual([]); });
  it.each(["debt_transactions", "installments", "xm_operation_receipts", "journalEntries"])("rejects unsupported evidence table %s instead of silently stripping it", async name => { await rejected({ ...base(), [name]: [] }); expect(h.scope).toEqual([]); });
  it.each(["debtId", "cashTransactionId", "journalEntryId", "reversalId"])("rejects customer purchase %s without its complete evidence", async field => { await rejected({ customerPurchases: [{ id: "cp", [field]: "missing" }] }); });
});
describe("XM-13-02 portable invariants", () => {
  it.each([{ quantity: -7 }, { quantity: 1, reservedQuantity: 2 }, { purchasePriceDinar: -100 }, { purchasePriceUSD: "-0.01" }, { quantity: 0.5 }, { purchasePricePerUnit: "NaN" }])("rejects inventory %j with zero deletes", async patch => { const data = base(); Object.assign(data.inventory[0], patch); await rejected(data, true); });
  it("rejects cross-invoice return even with independently existing parents", async () => { const data: any = base(); data.sales.push({ id: "sale-b" }); data.returns = [{ id: "r", saleId: "sale-b", saleItemId: "item", quantity: 1 }]; await rejected(data); });
  it("rejects cumulative returns over sold quantity", async () => { const data: any = base(); data.saleItems[0].returnedQuantity = 2; data.returns = [1, 2, 3].map(n => ({ id: `r${n}`, saleId: "sale", saleItemId: "item", quantity: 1 })); await rejected(data); });
  it("accepts complete return evidence and counter without synthetic postings", async () => { const data: any = base(); data.saleItems[0].returnedQuantity = 2; data.returns = [1, 2].map(n => ({ id: `r${n}`, saleId: "sale", saleItemId: "item", quantity: 1 })); await expect(caller().import({ data })).resolves.toMatchObject({ success: true }); expect(h.writes.map(write => write.name)).toEqual(["inventory", "sales", "sale_items", "returns", "returns"]); });
  it("rejects a changed total instead of recalculating history", async () => { const data = base(); data.sales[0].totalPriceDinar = 199; await rejected(data); });
  it("rejects a stored item's new return because raw import cannot update its counter", async () => { h.retainedItems = [{ id: "old-item", saleId: "sale", quantity: 2, returnedQuantity: 1 }]; const data: any = { ...base(), returns: [{ id: "new-return", saleId: "sale", saleItemId: "old-item", quantity: 1 }] }; await rejected(data); expect(h.selects.filter(select => ["returns", "sale_items"].includes(select.name)).every(select => select.query.params.includes("store-a"))).toBe(true); });
  it("keeps explicit legacy default quantity and no-key clients supported", async () => { await expect(caller().import({ data: { inventory: [{ id: "legacy" }] } })).resolves.toMatchObject({ success: true }); expect(h.scope[0].requestId).toBeUndefined(); });
  it.each([0.5, 2147483648])("rejects invalid integer financial field %s", async value => { const data = base(); data.inventory[0].purchasePriceDinar = value; await rejected(data); });
  it("does not default an omitted returned counter to zero over recorded returns", async () => { const data: any = base(); delete data.saleItems[0].returnedQuantity; data.returns = [{ id: "r", saleId: "sale", saleItemId: "item", quantity: 1 }]; await rejected(data); });
  it("persists the same complete JSON DTO returned to the client in operation recovery", async () => { const result = await caller().import({ data: base(), requestId: "backup:synthetic-2" }); expect(h.scope[0].result).toEqual({ success: true, imported: result.imported }); expect(JSON.parse(JSON.stringify(result))).toEqual(h.scope[0].result); });
  it("rejects negative purchase price and overpaid purchase terms", async () => { await rejected({ supplierPurchases: [{ id: "p", supplierId: "__customer__", priceOriginal: "-1" }] }); await rejected({ purchasePaymentTerms: [{ id: "t", purchaseId: "p", totalAmount: "10.00", paidNow: "11.00" }] }); });
  it("rejects a refund over the price of its returned units", async () => { const data: any = base(); data.saleItems[0].returnedQuantity = 1; data.returns = [{ id: "r", saleId: "sale", saleItemId: "item", quantity: 1, refundAmountDinar: 101 }]; await rejected(data); });
  it("rejects payment terms with a missing supplier payment before writing", async () => { await rejected({ supplierPurchases: [{ id: "p", supplierId: "__customer__" }], purchasePaymentTerms: [{ id: "t", purchaseId: "p", supplierPaymentId: "missing" }] }); });
  it("rejects aggregate refunds over net invoice after discount", async () => { const data: any = base(); data.sales[0].discountAmount = 100; data.sales[0].totalPriceDinar = 100; data.saleItems[0].returnedQuantity = 2; data.returns = [{ id: "r", saleId: "sale", saleItemId: "item", quantity: 2, refundAmountDinar: 101 }]; await rejected(data); });
});
