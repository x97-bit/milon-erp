import { postStockWriterMovement } from "./v4stockWriter";
import { assertStockRowChanged } from "./rem24inventorySafety";
/**
 * «إضافة مخزون موجود» core. Everything that writes runs inside ONE transaction:
 * batch row (idempotency), per-IMEI mutex rows, duplicate check, purchase-shaped
 * stock records (marker supplier), inventory movements, ONE aggregated journal
 * entry per batch, entry rows and append-only audit rows. Any throw rolls back all.
 *
 * No cash transaction, no supplier balance, no debt, no purchase payment terms.
 * The store always comes from the caller (server session), never from input.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import { addJournalEntry } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { calculatePurchaseUnitCostIQD } from "./maintenanceCost";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { businessDate } from "../shared/businessDate";
import {
  EXISTING_STOCK_ACTIVE_INVENTORY_STATUSES,
  EXISTING_STOCK_ACTIVE_PURCHASE_STATUSES,
  EXISTING_STOCK_CONDITION_TO_ITEM_STATUS,
  EXISTING_STOCK_JOURNAL_PARTY,
  EXISTING_STOCK_JOURNAL_TYPE,
  EXISTING_STOCK_MAX_IMPORT_ROWS,
  EXISTING_STOCK_REASON_LABELS,
  EXISTING_STOCK_REASON_TO_SOURCE,
  EXISTING_STOCK_SUPPLIER_ID,
  EXISTING_STOCK_VOID_JOURNAL_TYPE,
  canonicalExistingStockItems,
  normalizeExistingStockRow,
  sumExistingStockCost,
  type ExistingStockItem,
  type ExistingStockRawRow,
  type ExistingStockRowIssue,
} from "../shared/existingStock";

type Executor = any;
export type ExistingStockActor = { userId: string; name?: string | null };

export type PreparedRow = { index: number; item: ExistingStockItem | null; issues: ExistingStockRowIssue[] };
export type ExistingStockBatchResult = {
  batchId: string;
  replayed: boolean;
  itemCount: number;
  totalIqd: number;
  totalUsd: number;
  journalEntryId: string | null;
  entries: Array<{ entryId: string; purchaseId: string; inventoryId: string | null; maintenanceId: string | null }>;
};

const imeiKeyOf = (imei: string) => createHash("sha256").update(imei.trim().toUpperCase()).digest("hex");
export const existingStockContentHash = (storeId: string, items: readonly ExistingStockItem[]) =>
  createHash("sha256").update(`${storeId}\n${canonicalExistingStockItems(items)}`).digest("hex");

function mysqlErrno(error: unknown): number | undefined {
  const e = error as { errno?: number; cause?: { errno?: number } } | null;
  return e?.errno ?? e?.cause?.errno;
}
const isDuplicateKey = (error: unknown) => mysqlErrno(error) === 1062;
const isDeadlock = (error: unknown) => mysqlErrno(error) === 1213;

/** Validate every raw row and flag the same IMEI twice inside the batch. Pure. */
export function prepareExistingStockRows(rawRows: readonly ExistingStockRawRow[]): PreparedRow[] {
  if (rawRows.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "لا توجد صفوف للإضافة" });
  if (rawRows.length > EXISTING_STOCK_MAX_IMPORT_ROWS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `الحد الأقصى ${EXISTING_STOCK_MAX_IMPORT_ROWS} صف في الملف الواحد` });
  }
  const seen = new Map<string, number>();
  return rawRows.map((raw, index) => {
    const normalized = normalizeExistingStockRow(raw);
    if (!normalized.ok) return { index, item: null, issues: normalized.issues };
    const issues: ExistingStockRowIssue[] = [];
    if (normalized.item.imei) {
      const key = normalized.item.imei.toUpperCase();
      const first = seen.get(key);
      if (first !== undefined) issues.push({ field: "imei", message: `IMEI مكرر داخل الملف (أول ظهور في الصف ${first + 1})` });
      else seen.set(key, index);
    }
    return { index, item: issues.length ? null : normalized.item, issues };
  });
}

/**
 * Set-based duplicate check against ACTIVE stock in ALL stores (never one query
 * per row). Uses the imei indexes: equality on the trimmed value (trailing
 * spaces/case are collation-insensitive) plus an indexed prefix range for legacy
 * values that start with whitespace. Returns the normalised IMEIs that are taken.
 */
export async function findActiveImeiConflicts(executor: Executor, imeis: readonly string[]): Promise<Set<string>> {
  const wanted = Array.from(new Set(imeis.map((value) => value.trim().toUpperCase()).filter(Boolean)));
  const taken = new Set<string>();
  if (wanted.length === 0) return taken;
  const candidates = Array.from(new Set(wanted.flatMap((value) => [value, value.toLowerCase()])));
  const inv = schema.inventory;
  const pur = schema.supplierPurchases;
  const activeInv = [...EXISTING_STOCK_ACTIVE_INVENTORY_STATUSES];
  const activePur = [...EXISTING_STOCK_ACTIVE_PURCHASE_STATUSES];
  const wantedSet = new Set(wanted);
  const collect = (rows: Array<{ imei: string | null }>) => {
    for (const row of rows) {
      const key = String(row.imei ?? "").trim().toUpperCase();
      if (key && wantedSet.has(key)) taken.add(key);
    }
  };
  collect(await executor.select({ imei: inv.imei }).from(inv).where(and(inArray(inv.imei, candidates), inArray(inv.status, activeInv))));
  collect(await executor.select({ imei: inv.imei }).from(inv).where(and(or(like(inv.imei, " %"), like(inv.imei, "\t%")), inArray(inv.status, activeInv))));
  collect(await executor.select({ imei: pur.imei }).from(pur).where(and(inArray(pur.imei, candidates), inArray(pur.status, activePur))));
  collect(await executor.select({ imei: pur.imei }).from(pur).where(and(or(like(pur.imei, " %"), like(pur.imei, "\t%")), inArray(pur.status, activePur))));
  return taken;
}

/** Preview: validation + duplicate check, no writes. */
export async function previewExistingStockRows(executor: Executor, rawRows: readonly ExistingStockRawRow[]) {
  const prepared = prepareExistingStockRows(rawRows);
  const imeis = prepared.flatMap((row) => (row.item?.imei ? [row.item.imei] : []));
  const taken = await findActiveImeiConflicts(executor, imeis);
  for (const row of prepared) {
    if (row.item?.imei && taken.has(row.item.imei.toUpperCase())) {
      row.issues.push({ field: "imei", message: "IMEI موجود مسبقاً في مخزون نشط" });
      row.item = null;
    }
  }
  return prepared;
}

async function assertStore(executor: Executor, storeId: string) {
  if (!storeId || storeId === "default") throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن إضافة مخزون بلا متجر محدد" });
  const [store] = await executor.select({ id: schema.stores.id, exchangeRate: schema.stores.exchangeRate })
    .from(schema.stores).where(eq(schema.stores.id, storeId)).limit(1);
  if (!store) throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير موجود" });
  return store as { id: string; exchangeRate: unknown };
}

export type CreateBatchOptions = {
  storeId: string;
  actor: ExistingStockActor;
  rows: readonly ExistingStockRawRow[];
  origin: "single" | "excel";
  /** Single add: client request id. Excel: omitted (the content hash is the key). */
  requestId?: string;
  /** Test seam only; never exposed through the router. */
  hooks?: { afterRecords?: () => void | Promise<void> };
};

async function readReplay(executor: Executor, storeId: string, key: string, hash: string): Promise<ExistingStockBatchResult | null> {
  const [batch] = await executor.select().from(schema.inventoryManualBatches).where(and(
    eq(schema.inventoryManualBatches.storeId, storeId), eq(schema.inventoryManualBatches.idempotencyKey, key),
  )).limit(1);
  if (!batch) return null;
  if (batch.contentHash !== hash) throw new TRPCError({ code: "CONFLICT", message: "معرّف الطلب استُخدم سابقاً لمحتوى مختلف" });
  const entries = await executor.select().from(schema.inventoryManualEntries).where(eq(schema.inventoryManualEntries.batchId, batch.id));
  if (entries.length > 0 && entries.every((entry: { status: string }) => entry.status === "voided")) {
    throw new TRPCError({ code: "CONFLICT", message: "هذه الدفعة أُضيفت وأُلغيت سابقاً؛ عدّل الملف أو أضف الأصناف يدوياً" });
  }
  return {
    batchId: batch.id, replayed: true, itemCount: batch.itemCount, totalIqd: Number(batch.totalIqd), totalUsd: Number(batch.totalUsd),
    journalEntryId: batch.journalEntryId,
    entries: entries.map((entry: { id: string; purchaseId: string; inventoryId: string | null }) => ({
      entryId: entry.id, purchaseId: entry.purchaseId, inventoryId: entry.inventoryId, maintenanceId: null,
    })),
  };
}

export async function createExistingStockBatch(options: CreateBatchOptions): Promise<ExistingStockBatchResult> {
  const { storeId, actor } = options;
  await assertStore(db, storeId);
  const prepared = prepareExistingStockRows(options.rows);
  const invalid = prepared.filter((row) => row.issues.length > 0);
  if (invalid.length > 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${invalid.length} صف يحتوي أخطاء؛ لم يُحفظ شيء. الصف ${invalid[0].index + 1}: ${invalid[0].issues[0].message}` });
  }
  const items = prepared.map((row) => row.item as ExistingStockItem);
  const hash = existingStockContentHash(storeId, items);
  const key = options.origin === "single" ? `req:${options.requestId ?? ""}` : `file:${hash}`;
  if (options.origin === "single" && !options.requestId) throw new TRPCError({ code: "BAD_REQUEST", message: "معرّف الطلب مطلوب" });

  const earlier = await readReplay(db, storeId, key, hash);
  if (earlier) return earlier;

  // Mutex rows are created (committed) up front so the in-transaction lock is a plain, ordered X lock.
  const lockKeys = Array.from(new Set(items.flatMap((item) => (item.imei ? [imeiKeyOf(item.imei)] : [])))).sort();
  if (lockKeys.length > 0) {
    await db.insert(schema.inventoryImeiLocks).values(lockKeys.map((imeiKey) => ({ imeiKey }))).onDuplicateKeyUpdate({ set: { imeiKey: sql`imei_key` } });
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      // READ COMMITTED: the duplicate check after the IMEI lock must see rows another request committed while we waited.
      return await db.transaction(async (tx) => runBatch(tx, options, items, hash, key, lockKeys), { isolationLevel: "read committed" });
    } catch (error) {
      if (isDuplicateKey(error)) {
        // Another request with the same key committed first: return its result.
        const winner = await readReplay(db, storeId, key, hash);
        if (winner) return winner;
      }
      if (isDeadlock(error) && attempt < 3) continue;
      throw error;
    }
  }
}

async function runBatch(tx: Executor, options: CreateBatchOptions, items: ExistingStockItem[], hash: string, key: string, lockKeys: string[]): Promise<ExistingStockBatchResult> {
  const { storeId, actor } = options;
  const today = businessDate();
  const store = await assertStore(tx, storeId);
  await assertAccountingPeriodOpen({ storeId, effectiveDate: today, executor: tx });
  const attribution = await resolveOperationalAttribution({ storeId, userId: actor.userId, executor: tx });
  const totals = sumExistingStockCost(items);
  const batchId = nanoid();

  // 1. Idempotency row first: a second identical request waits here, then hits the unique key.
  await tx.insert(schema.inventoryManualBatches).values({
    id: batchId, storeId, idempotencyKey: key, contentHash: hash, origin: options.origin, itemCount: items.length,
    totalIqd: totals.iqd, totalUsd: totals.usd.toFixed(2), status: "active", createdByUserId: actor.userId,
  });

  // 2. Serialise every IMEI of this batch (sorted order, one X lock each), then check duplicates under the locks.
  if (lockKeys.length > 0) {
    await tx.select({ k: schema.inventoryImeiLocks.imeiKey }).from(schema.inventoryImeiLocks)
      .where(inArray(schema.inventoryImeiLocks.imeiKey, lockKeys)).orderBy(schema.inventoryImeiLocks.imeiKey).for("update");
    const taken = await findActiveImeiConflicts(tx, items.flatMap((item) => (item.imei ? [item.imei] : [])));
    if (taken.size > 0) {
      const first = items.findIndex((item) => item.imei && taken.has(item.imei.toUpperCase()));
      throw new TRPCError({ code: "CONFLICT", message: `IMEI موجود مسبقاً في مخزون نشط (الصف ${first + 1})` });
    }
  }
  const needsRate = items.some((item) => item.currency === "USD");
  const rate = Number(store.exchangeRate || 0);
  if (needsRate && !(rate > 0)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "حدد سعر صرف صالحاً في إعدادات المتجر قبل إضافة صنف بكلفة بالدولار" });

  // 3. Records.
  const purchases: any[] = [];
  const inventoryRows: any[] = [];
  const movements: any[] = [];
  const entryRows: any[] = [];
  const auditRows: any[] = [];
  const results: ExistingStockBatchResult["entries"] = [];
  const maintenanceJobs: Array<{ maintenanceId: string; purchaseId: string; source: string }> = [];
  const performedBy = actor.name || actor.userId;
  for (const item of items) {
    const purchaseId = nanoid();
    const entryId = nanoid();
    const source = EXISTING_STOCK_REASON_TO_SOURCE[item.reason];
    const toMaintenance = item.productType === "phone" && item.destination === "maintenance";
    const exchangeRateAtPurchase = item.currency === "USD" ? rate : 1;
    const priceUSD = item.currency === "USD" ? item.unitCost : 0;
    const priceDinar = calculatePurchaseUnitCostIQD({ purchaseCurrency: item.currency, priceOriginal: item.unitCost, exchangeRateAtPurchase });
    const lineIqd = item.currency === "IQD" ? item.unitCost * item.quantity : 0;
    const lineUsd = item.currency === "USD" ? Math.round(item.unitCost * 100) * item.quantity / 100 : 0;
    const note = `${EXISTING_STOCK_REASON_LABELS[item.reason].ar}${item.reasonNote ? ` — ${item.reasonNote}` : ""}`;
    purchases.push({
      id: purchaseId, userId: actor.userId, storeId, supplierId: EXISTING_STOCK_SUPPLIER_ID, purchaseDate: today,
      productType: item.productType, name: item.name, model: item.model || item.name,
      // Legacy production purchases require a non-null colour even when the optional field is absent.
      color: item.color ?? "", imei: item.imei,
      storage: item.storage, quantity: item.quantity, purchaseCurrency: item.currency, priceOriginal: String(item.unitCost),
      priceUSD: String(priceUSD), priceIQD: priceDinar, exchangeRateAtPurchase: String(exchangeRateAtPurchase),
      category: item.category, notes: `إضافة مخزون موجود: ${note}`, status: toMaintenance ? "in_maintenance" : "in_stock",
    });
    let inventoryId: string | null = null;
    let maintenanceId: string | null = null;
    if (toMaintenance) {
      maintenanceId = nanoid();
      maintenanceJobs.push({ maintenanceId, purchaseId, source });
    } else {
      inventoryId = nanoid();
      inventoryRows.push({
        id: inventoryId, userId: actor.userId, storeId, purchaseId, productType: item.productType, name: item.name,
        model: item.model || item.name, color: item.color, imei: item.imei, storage: item.storage, quantity: item.quantity,
        minQuantity: 0, supplierId: EXISTING_STOCK_SUPPLIER_ID, purchaseCurrency: item.currency,
        purchasePricePerUnit: String(item.unitCost), purchasePriceOriginal: String(item.unitCost), purchasePriceDinar: priceDinar,
        purchasePriceUSD: String(priceUSD), exchangeRateAtPurchase: String(exchangeRateAtPurchase), totalCostDinar: priceDinar,
        salePriceDinar: item.salePriceDinar, salePriceUSD: 0, category: item.category, notes: `إضافة مخزون موجود: ${note}`,
        status: "in_stock", itemStatus: EXISTING_STOCK_CONDITION_TO_ITEM_STATUS[item.condition], purchaseDate: today,
      });
      movements.push({
        id: nanoid(), storeId, inventoryItemId: inventoryId, movementType: "in", quantity: item.quantity,
        productName: item.name || item.model || "", productType: item.productType, imei: item.imei, source,
        destination: "inventory", referenceType: "purchase", referenceId: purchaseId, performedBy,
        performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
        notes: `إضافة مخزون موجود: ${note}`, movementDate: today,
      });
    }
    entryRows.push({
      id: entryId, storeId, batchId, purchaseId, inventoryId, source, reason: item.reason, reasonNote: item.reasonNote,
      itemCondition: item.condition, destination: item.destination, productType: item.productType, name: item.name,
      imei: item.imei, quantity: item.quantity, unitCost: String(item.unitCost), currency: item.currency,
      totalCostIqd: lineIqd, totalCostUsd: lineUsd.toFixed(2), status: "active", createdByUserId: actor.userId,
    });
    auditRows.push({
      id: nanoid(), storeId, batchId, entryId, action: "create", actorUserId: actor.userId, actorName: actor.name || null,
      reason: note, quantity: item.quantity, costIqd: lineIqd, costUsd: lineUsd.toFixed(2),
      details: JSON.stringify({ source, condition: item.condition, destination: item.destination, productType: item.productType, origin: options.origin }),
    });
    results.push({ entryId, purchaseId, inventoryId, maintenanceId });
  }
  await tx.insert(schema.supplierPurchases).values(purchases);
  if (inventoryRows.length) await tx.insert(schema.inventory).values(inventoryRows);
  for (const movement of movements) {
    const item = inventoryRows.find(row => row.id === movement.inventoryItemId);
    await postStockWriterMovement(tx,{actor:{...actor,storeId},item,movement,quantityBefore:0,quantityAfter:movement.quantity});
  }
  for (const job of maintenanceJobs) {
    await tx.insert(schema.maintenance).values({
      id: job.maintenanceId, storeId, purchaseId: job.purchaseId, activePurchaseId: job.purchaseId, status: "pending",
      maintenanceDate: today, description: "", costDinar: 0, technicianName: "", createdByUserId: attribution.userId,
      createdByEmployeeId: attribution.employeeId, notes: "",
    });
    await appendMaintenanceEvent(tx, {
      storeId, maintenanceType: "internal", maintenanceId: job.maintenanceId, eventType: "created", toStatus: "pending",
      metadata: { purchaseId: job.purchaseId, source: job.source }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
    });
  }
  await options.hooks?.afterRecords?.();

  // 4. ONE aggregated journal entry for the batch (debit inventory / opening balance; IQD and USD stay separate).
  const reasons = Array.from(new Set(items.map((item) => EXISTING_STOCK_REASON_LABELS[item.reason].ar))).join("، ");
  const journal = await addJournalEntry({
    storeId, userId: actor.userId, entryType: EXISTING_STOCK_JOURNAL_TYPE,
    description: `رصيد افتتاحي — إضافة مخزون موجود: ${items.length} صنف (${reasons})`,
    debitAmountIQD: totals.iqd, debitAmountUSD: totals.usd,
    referenceType: "inventory_manual_batch", referenceId: batchId, relatedParty: EXISTING_STOCK_JOURNAL_PARTY,
    entryDate: today, executor: tx,
  });
  await tx.update(schema.inventoryManualBatches).set({ journalEntryId: journal.id }).where(eq(schema.inventoryManualBatches.id, batchId));
  for (const row of entryRows) row.journalEntryId = journal.id;
  await tx.insert(schema.inventoryManualEntries).values(entryRows);
  await tx.insert(schema.inventoryManualAudit).values(auditRows);
  return { batchId, replayed: false, itemCount: items.length, totalIqd: totals.iqd, totalUsd: totals.usd, journalEntryId: journal.id, entries: results };
}

/** Void one entry: only while it was never sold, reserved, used or moved. Reverses the journal and keeps the history. */
export async function voidExistingStockEntry(options: { storeId: string; actor: ExistingStockActor; entryId: string; reason: string }) {
  const { storeId, actor, entryId, reason } = options;
  await assertStore(db, storeId);
  return db.transaction(async (tx) => {
    const today = businessDate();
    await assertAccountingPeriodOpen({ storeId, effectiveDate: today, executor: tx });
    const [entry] = await tx.select().from(schema.inventoryManualEntries).where(and(
      eq(schema.inventoryManualEntries.id, entryId), eq(schema.inventoryManualEntries.storeId, storeId),
    )).for("update").limit(1);
    if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير موجود في متجرك" });
    if (entry.status !== "active") throw new TRPCError({ code: "CONFLICT", message: "تم إلغاء هذا السجل مسبقاً" });
    const [purchase] = await tx.select().from(schema.supplierPurchases).where(and(
      eq(schema.supplierPurchases.id, entry.purchaseId), eq(schema.supplierPurchases.storeId, storeId),
    )).for("update").limit(1);
    if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المخزون المرتبط غير موجود" });
    const refuse: (message:string)=>never = (message: string) => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
    const attribution = await resolveOperationalAttribution({ storeId, userId: actor.userId, executor: tx });
    const items = await tx.select().from(schema.inventory).where(and(
      eq(schema.inventory.storeId, storeId), eq(schema.inventory.purchaseId, entry.purchaseId),
    )).for("update").limit(2);
    const [maintenanceRow] = await tx.select().from(schema.maintenance).where(and(
      eq(schema.maintenance.storeId, storeId), eq(schema.maintenance.purchaseId, entry.purchaseId),
    )).for("update").limit(1);
    const item = items[0];
    if (items.length > 1) refuse("بيانات السجل غير متسقة؛ راجعها قبل الإلغاء");
    if (entry.destination === "maintenance" && !item) {
      if (!maintenanceRow || maintenanceRow.status !== "pending") refuse("الجهاز دخل مسار الصيانة؛ لا يُلغى سجله بعد بدء العمل");
      const [parts] = await tx.select({ id: schema.maintenanceParts.id }).from(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, maintenanceRow.id)).limit(1);
      if (parts) refuse("استُهلكت قطع في الصيانة؛ لا يمكن إلغاء السجل");
      if (purchase.status !== "in_maintenance" && purchase.status !== "pending_maintenance") refuse("حالة الجهاز لا تسمح بالإلغاء");
      await tx.delete(schema.maintenance).where(and(eq(schema.maintenance.id, maintenanceRow.id), eq(schema.maintenance.storeId, storeId)));
      await appendMaintenanceEvent(tx, {
        storeId, maintenanceType: "internal", maintenanceId: maintenanceRow.id, eventType: "cancelled", fromStatus: "pending", toStatus: "cancelled",
        reason, metadata: { purchaseId: purchase.id, source: "existing_stock_void" }, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
      });
    } else {
      if (!item) refuse("القطعة لم تعد موجودة في المخزون؛ لا يمكن إلغاء سجلها");
      if (maintenanceRow) refuse("الجهاز دخل الصيانة؛ لا يُلغى سجله");
      if (purchase.status !== "in_stock") refuse("لا يمكن الإلغاء بعد بيع القطعة أو استخدامها");
      if (!["in_stock", "available"].includes(String(item.status)) || (item.reservedQuantity ?? 0) !== 0 || item.saleId || item.quantity !== entry.quantity) {
        refuse("لا يمكن الإلغاء إلا والقطعة سليمة في المخزن دون بيع أو حجز أو سحب جزئي");
      }
      const [saleLink] = await tx.select({ id: schema.saleItems.id }).from(schema.saleItems).where(and(eq(schema.saleItems.storeId, storeId), eq(schema.saleItems.inventoryId, item.id))).limit(1);
      if (saleLink) refuse("القطعة مرتبطة ببيع؛ استخدم المرتجع بدل الإلغاء");
      const [partUse] = await tx.select({ id: schema.maintenanceParts.id }).from(schema.maintenanceParts).where(eq(schema.maintenanceParts.inventoryId, item.id)).limit(1);
      if (partUse) refuse("استُخدمت القطعة في الصيانة؛ لا يمكن إلغاء سجلها");
      const others = await tx.select({ id: schema.inventoryMovements.id, referenceId: schema.inventoryMovements.referenceId }).from(schema.inventoryMovements).where(and(
        eq(schema.inventoryMovements.storeId, storeId), eq(schema.inventoryMovements.inventoryItemId, item.id),
      ));
      if (others.some((row: { referenceId: string | null }) => row.referenceId !== entry.purchaseId)) refuse("للقطعة حركات مخزون لاحقة؛ راجعها قبل الإلغاء");
      if (purchase.priceIQD===null || !Number.isSafeInteger(purchase.priceIQD) || purchase.priceIQD < 0 || item.totalCostDinar !== purchase.priceIQD || Number(item.maintenanceCostDinar ?? 0) !== 0) refuse("تغيرت كلفة الافتتاح أو رسملته؛ راجع المصدر قبل الإلغاء ولا تستخدم كلفة اليوم");
      await postStockWriterMovement(tx, { actor:{...actor,storeId},item,after:{...item,status:"voided"},unitCostDinar:purchase.priceIQD,quantityBefore:entry.quantity,quantityAfter:0, movement: {
        id: nanoid(), storeId, inventoryItemId: item.id, movementType: "out", quantity: entry.quantity,
        productName: item.name || item.model || "", productType: item.productType, imei: item.imei || null,
        source: "inventory", destination: "existing_stock_void", referenceType: "purchase", referenceId: purchase.id,
        performedBy: actor.name || actor.userId, performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
        notes: `إلغاء إضافة مخزون موجود: ${reason}`, movementDate: today,
      } });
      assertStockRowChanged(await tx.delete(schema.inventory).where(and(eq(schema.inventory.id, item.id), eq(schema.inventory.storeId, storeId),eq(schema.inventory.quantity,entry.quantity))));
    }
    assertStockRowChanged(await tx.update(schema.supplierPurchases).set({ status: "voided" }).where(and(eq(schema.supplierPurchases.id, purchase.id), eq(schema.supplierPurchases.storeId, storeId),eq(schema.supplierPurchases.status,purchase.status))));
    const costIqd = Number(entry.totalCostIqd);
    const costUsd = Number(entry.totalCostUsd);
    const journal = await addJournalEntry({
      storeId, userId: actor.userId, entryType: EXISTING_STOCK_VOID_JOURNAL_TYPE,
      description: `إلغاء رصيد افتتاحي — ${entry.name}${entry.imei ? ` (IMEI ${entry.imei})` : ""}: ${reason}`,
      creditAmountIQD: costIqd, creditAmountUSD: costUsd,
      referenceType: "inventory_manual_entry", referenceId: entry.id, relatedParty: EXISTING_STOCK_JOURNAL_PARTY,
      entryDate: today, executor: tx,
    });
    assertStockRowChanged(await tx.update(schema.inventoryManualEntries).set({
      status: "voided", voidReason: reason, voidedAt: new Date(), voidedByUserId: actor.userId, voidJournalEntryId: journal.id,
    }).where(and(eq(schema.inventoryManualEntries.id, entry.id),eq(schema.inventoryManualEntries.storeId,storeId),eq(schema.inventoryManualEntries.status,"active"))));
    await tx.insert(schema.inventoryManualAudit).values({
      id: nanoid(), storeId, batchId: entry.batchId, entryId: entry.id, action: "void", actorUserId: actor.userId,
      actorName: actor.name || null, reason, quantity: entry.quantity, costIqd, costUsd: costUsd.toFixed(2),
      details: JSON.stringify({ voidJournalEntryId: journal.id }),
    });
    return { success: true as const, voidJournalEntryId: journal.id };
  });
}
