import { postStockWriterMovement } from "./v4stockWriter";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { businessDate } from "../shared/businessDate";

/**
 * Restores a deleted inventory device together with the maintenance graph the delete archived (PUR-07).
 *
 * Snapshot formats accepted from `trash.relatedData`:
 * - null: device only;
 * - legacy array: maintenance rows only (the original restore semantics);
 * - object `{ maintenance, parts, movements, events, returnedParts? }` written by inventory delete.
 *   `returnedParts` is the exact list of spare-part quantities the delete put back on the shelf.
 *
 * Rules:
 * - movements were never deleted, so they are re-linked by original id, never duplicated;
 * - deleted maintenance, parts and internal events are re-inserted with their original ids;
 * - a part the delete returned to stock is consumed again with a new, explicit "out" movement;
 * - an older object snapshot that cannot prove which parts went back to stock is refused rather than guessed;
 * - JSON timestamps are turned back into Dates (PUR-12 for this trash type); invalid values are refused.
 * The caller runs this inside the restore transaction and deletes the trash row only after it returns.
 */
type Row = Record<string, unknown>;
type ReturnedPart = { partId: string; inventoryId: string; quantity: number; movementId: string };
export type InventoryTrashActor = { storeId: string; performedBy: string; userId: string | null; employeeId: string | null };

const TIMESTAMP_FIELDS = {
  inventory: ["createdAt", "updatedAt"],
  maintenance: ["startedAt", "pausedAt", "completedAt", "createdAt"],
  parts: ["createdAt"],
  events: ["createdAt"],
  movements: ["createdAt"],
} as const;

const INT_MAX = 2147483647;
const isSafeInt = (value: unknown, min: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= INT_MAX;
const conflict = (message: string) => new TRPCError({ code: "CONFLICT", message });
const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

/** Converts serialized timestamps back to Dates; null/absent stay as they are, anything unparsable is refused. */
export function reviveTimestamps(row: Row, fields: readonly string[]): Row {
  const out: Row = { ...row };
  for (const field of fields) {
    const value = out[field];
    if (value === undefined || value === null) continue;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) throw bad(`قيمة التاريخ ${field} في سلة المحذوفات غير صالحة`);
      continue;
    }
    if (typeof value !== "string" && typeof value !== "number") throw bad(`قيمة التاريخ ${field} في سلة المحذوفات غير صالحة`);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw bad(`قيمة التاريخ ${field} في سلة المحذوفات غير صالحة`);
    out[field] = date;
  }
  return out;
}

const isPlainRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
function rowArray(bundle: Row, key: string, required: boolean): Row[] {
  const value = bundle[key];
  if (value === undefined && !required) return [];
  if (!Array.isArray(value) || !value.every(isPlainRow)) throw bad(`لقطة ${key} في سلة المحذوفات غير صالحة`);
  return value;
}
function requireIds(rows: Row[], label: string): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row.id !== "string" || !row.id || ids.has(row.id)) throw bad(`معرفات ${label} في سلة المحذوفات غير صالحة أو مكررة`);
    ids.add(row.id);
  }
  return ids;
}

export type InventoryTrashBundle = {
  form: "none" | "legacy" | "object";
  maintenance: Row[]; parts: Row[]; movements: Row[]; events: Row[];
  /** null when an object snapshot predates the manifest. */
  returnedParts: ReturnedPart[] | null;
  /** Active-maintenance parts the delete could not return (stock row missing); an explicit, trustworthy omission. */
  skippedPartIds: Set<string>;
};

/** True when the delete could have put this part back on the shelf (active maintenance, stock other than the device). */
function isEligiblePart(part: Row, maintenance: Row[], deviceId: string): boolean {
  const parent = maintenance.find((record) => record.id === part.maintenanceId);
  return !!parent && parent.status !== "completed" && part.inventoryId !== deviceId;
}

/** Validates the snapshot graph before anything is written. */
export function parseInventoryTrashBundle(deviceId: string, related: unknown): InventoryTrashBundle {
  if (related === null || related === undefined) return { form: "none", maintenance: [], parts: [], movements: [], events: [], returnedParts: [], skippedPartIds: new Set() };
  if (Array.isArray(related)) {
    if (!related.every(isPlainRow)) throw bad("لقطة الصيانة في سلة المحذوفات غير صالحة");
    requireIds(related, "الصيانة");
    for (const record of related) {
      if (record.inventoryId !== deviceId) throw bad("سجل صيانة في اللقطة لا يخص هذا الجهاز");
    }
    return { form: "legacy", maintenance: related, parts: [], movements: [], events: [], returnedParts: [], skippedPartIds: new Set() };
  }
  if (!isPlainRow(related)) throw bad("لقطة سلة المحذوفات غير صالحة");
  const maintenance = rowArray(related, "maintenance", false);
  const parts = rowArray(related, "parts", false);
  const movements = rowArray(related, "movements", false);
  const events = rowArray(related, "events", false);
  const maintenanceIds = requireIds(maintenance, "الصيانة");
  requireIds(parts, "القطع"); requireIds(movements, "الحركات"); requireIds(events, "الأحداث");
  for (const record of maintenance) {
    if (record.inventoryId !== deviceId) throw bad("سجل صيانة في اللقطة لا يخص هذا الجهاز");
  }
  for (const part of parts) {
    if (typeof part.maintenanceId !== "string" || !maintenanceIds.has(part.maintenanceId)) throw bad("قطعة في اللقطة لا تخص صيانة هذا الجهاز");
    if (typeof part.inventoryId !== "string" || !part.inventoryId) throw bad("قطعة في اللقطة بلا صنف مخزون");
    if (!isSafeInt(part.quantity, isEligiblePart(part, maintenance, deviceId) ? 1 : 0)) throw bad("كمية قطعة في اللقطة غير صالحة");
  }
  for (const event of events) {
    if (event.maintenanceType !== "internal" || typeof event.maintenanceId !== "string" || !maintenanceIds.has(event.maintenanceId)) {
      throw bad("حدث في اللقطة لا يخص صيانة هذا الجهاز الداخلية");
    }
  }
  for (const movement of movements) {
    const linked = movement.inventoryItemId === deviceId || (typeof movement.referenceId === "string" && maintenanceIds.has(movement.referenceId));
    if (!linked) throw bad("حركة مخزون في اللقطة لا تخص هذا الجهاز أو صيانته");
  }
  let returnedParts: ReturnedPart[] | null = null;
  if (related.returnedParts !== undefined) {
    if (!Array.isArray(related.returnedParts)) throw bad("قائمة القطع المعادة في اللقطة غير صالحة");
    const seenParts = new Set<string>(), seenMovements = new Set<string>();
    returnedParts = related.returnedParts.map((entry) => {
      if (!isPlainRow(entry)) throw bad("قائمة القطع المعادة في اللقطة غير صالحة");
      const { partId, inventoryId, quantity, movementId } = entry as Row;
      const part = parts.find((candidate) => candidate.id === partId);
      if (typeof partId !== "string" || !partId || typeof inventoryId !== "string" || !inventoryId || typeof movementId !== "string" || !movementId || !part
        || part.inventoryId !== inventoryId || !isSafeInt(quantity, 1) || part.quantity !== quantity
        || !isEligiblePart(part, maintenance, deviceId)
        || seenParts.has(partId) || seenMovements.has(movementId)) {
        throw bad("قائمة القطع المعادة في اللقطة لا تطابق قطع الصيانة");
      }
      seenParts.add(partId); seenMovements.add(movementId);
      return { partId, inventoryId, quantity: quantity as number, movementId };
    });
  }
  const skippedPartIds = new Set<string>();
  if (related.skippedParts !== undefined) {
    if (!Array.isArray(related.skippedParts)) throw bad("قائمة القطع غير المعادة في اللقطة غير صالحة");
    for (const entry of related.skippedParts) {
      const part = isPlainRow(entry) ? parts.find((candidate) => candidate.id === entry.partId) : undefined;
      if (!part || !isEligiblePart(part, maintenance, deviceId) || skippedPartIds.has(part.id as string)) throw bad("قائمة القطع غير المعادة في اللقطة لا تطابق قطع الصيانة");
      skippedPartIds.add(part.id as string);
    }
    for (const entry of returnedParts ?? []) if (skippedPartIds.has(entry.partId)) throw bad("قطعة مذكورة كمعادة وكغير معادة في اللقطة");
  }
  return { form: "object", maintenance, parts, movements, events, returnedParts, skippedPartIds };
}


type PreparedRows = { device: Row; maintenance: Row[]; parts: Row[]; events: Row[]; movements: Row[] };

/** Every row is revived and validated before the first read or write, so a malformed snapshot issues no domain write. */
function prepareRows(storeId: string, item: Row, bundle: InventoryTrashBundle): PreparedRows {
  for (const field of ["quantity", "reservedQuantity"]) {
    if (item[field] !== undefined && item[field] !== null && !isSafeInt(item[field], 0)) throw bad("كمية الجهاز في سلة المحذوفات غير صالحة");
  }
  return {
    device: reviveTimestamps({ ...item, storeId }, TIMESTAMP_FIELDS.inventory),
    maintenance: bundle.maintenance.map((record) => reviveTimestamps({ ...record, storeId }, TIMESTAMP_FIELDS.maintenance)),
    parts: bundle.parts.map((part) => {
      // Parts have no store column; ownership comes from the validated maintenance parent.
      const { storeId: _ignored, ...partRow } = part;
      return reviveTimestamps(partRow, TIMESTAMP_FIELDS.parts);
    }),
    events: bundle.events.map((event) => reviveTimestamps({ ...event, storeId }, TIMESTAMP_FIELDS.events)),
    movements: bundle.movements.map((movement) => reviveTimestamps({ ...movement, storeId }, TIMESTAMP_FIELDS.movements)),
  };
}

export async function restoreInventoryTrash(tx: any, params: { actor: InventoryTrashActor; item: Row; related: unknown }): Promise<void> {
  const { actor, item } = params;
  const storeId = actor.storeId;
  const deviceId = typeof item.id === "string" ? item.id : "";
  if (!deviceId) throw bad("بيانات الجهاز في سلة المحذوفات غير صالحة");
  const bundle = parseInventoryTrashBundle(deviceId, params.related);
  const prepared = prepareRows(storeId, item, bundle);

  // Which parts must have been returned to stock by the delete, and does the snapshot prove it?
  const eligible = bundle.parts.filter((part) => isEligiblePart(part, bundle.maintenance, deviceId));
  if (bundle.form === "object" && bundle.returnedParts === null && eligible.length > 0) {
    throw conflict("لا يمكن استعادة هذا الجهاز تلقائياً: لقطة الحذف القديمة لا تثبت أي قطع أُعيدت إلى المخزون. راجعها يدوياً قبل الاستعادة");
  }
  const returned = bundle.returnedParts ?? [];
  const listed = new Set(returned.map((entry) => entry.partId));
  if (eligible.some((part) => !listed.has(part.id as string) && !bundle.skippedPartIds.has(part.id as string))) {
    throw conflict("لقطة الحذف لا تغطي كل قطع الصيانة النشطة؛ لا يمكن تحديد ما أُعيد إلى المخزون، فتحتاج الاستعادة مراجعة يدوية");
  }

  // 1. Every stock row the graph points at is locked in one fixed order and must be a live row of this store.
  const needByStock = new Map<string, number>();
  for (const entry of returned) {
    const total = (needByStock.get(entry.inventoryId) || 0) + entry.quantity;
    if (total > INT_MAX) throw bad("كمية القطع المعادة في اللقطة غير صالحة");
    needByStock.set(entry.inventoryId, total);
  }
  const sparePartIds = new Set(bundle.parts.filter((part) => part.inventoryId !== deviceId && !bundle.skippedPartIds.has(part.id as string)
    && isEligiblePart(part, bundle.maintenance, deviceId)).map((part) => part.inventoryId as string));
  const linkedIds = new Set<string>(bundle.parts.filter((part) => part.inventoryId !== deviceId).map((part) => part.inventoryId as string));
  const movementLinks = new Set<string>();
  for (const movement of bundle.movements) {
    const link = movement.inventoryItemId;
    if (link === null || link === undefined || link === deviceId) continue;
    if (typeof link !== "string" || !link) throw bad("حركة مخزون في اللقطة بمعرّف صنف غير صالح");
    linkedIds.add(link); movementLinks.add(link);
  }
  const lockedStock = new Map<string, Row>();
  for (const stockId of Array.from(linkedIds).sort()) {
    // Looked up by id alone so a row owned by another store is detected and refused, never silently re-attached.
    const [stock] = await tx.select().from(schema.inventory).where(eq(schema.inventory.id, stockId)).limit(1).for("update");
    if (stock && stock.storeId !== storeId) throw conflict("صنف مخزون مرتبط باللقطة يخص متجراً آخر؛ لا يمكن استعادة الجهاز وصيانته");
    const mustExist = needByStock.has(stockId) || sparePartIds.has(stockId) || movementLinks.has(stockId);
    if (!stock) {
      if (mustExist) throw conflict("صنف مخزون مرتبط باللقطة لم يعد موجوداً في هذا المتجر؛ لا يمكن استعادة الجهاز وصيانته تلقائياً");
      continue; // a historical link (completed or explicitly skipped part) to an item deleted since then
    }
    if (sparePartIds.has(stockId) && stock.productType !== "spare_part") throw conflict("صنف مرتبط بقطعة صيانة في اللقطة لم يعد قطعة غيار؛ لا يمكن استعادة الجهاز تلقائياً");
    const need = needByStock.get(stockId);
    if (need !== undefined) {
      const quantity = stock.quantity, reserved = stock.reservedQuantity ?? 0;
      if (!isSafeInt(quantity, 0) || !isSafeInt(reserved, 0) || reserved > quantity) throw conflict("كمية أو حجز قطعة الغيار المخزنة غير صالح؛ لا يمكن استعادة الجهاز وصيانته");
      if (stock.status !== "in_stock" || quantity - reserved < need) {
        throw conflict("قطع الغيار التي أُعيدت عند الحذف لم تعد متاحة بالكمية نفسها؛ لا يمكن استعادة الجهاز وصيانته");
      }
    }
    lockedStock.set(stockId, stock);
  }
  for (const entry of [...returned].sort((a, b) => (a.movementId < b.movementId ? -1 : 1))) {
    const [cleanup] = await tx.select().from(schema.inventoryMovements)
      .where(and(eq(schema.inventoryMovements.id, entry.movementId), eq(schema.inventoryMovements.storeId, storeId))).limit(1).for("update");
    if (!cleanup || cleanup.movementType !== "in" || cleanup.referenceType !== "inventory_deletion_cleanup"
      || cleanup.referenceId !== deviceId || cleanup.inventoryItemId !== entry.inventoryId || cleanup.quantity !== entry.quantity) {
      throw conflict("حركة إعادة القطعة المسجلة عند الحذف غير موجودة أو لا تطابق؛ لا يمكن استعادة الجهاز تلقائياً");
    }
  }

  // 2. Surviving movements are read, locked and checked before the first write; only the links the delete changed are repaired.
  const maintenanceIds = new Set(bundle.maintenance.map((record) => record.id as string));
  const movementPlan: Array<{ kind: "insert"; row: Row } | { kind: "patch"; where: unknown; patch: Row }> = [];
  for (const movement of [...prepared.movements].sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : 1))) {
    const where = and(eq(schema.inventoryMovements.id, movement.id as string), eq(schema.inventoryMovements.storeId, storeId));
    const [current] = await tx.select().from(schema.inventoryMovements).where(where).limit(1).for("update");
    if (!current) {
      const link = movement.inventoryItemId;
      if (typeof link === "string" && link !== deviceId && !lockedStock.has(link)) throw conflict("حركة مخزون مفقودة في اللقطة تشير إلى صنف لم يعد موجوداً؛ لا يمكن استعادتها تلقائياً");
      movementPlan.push({ kind: "insert", row: movement });
      continue;
    }
    if ((current.referenceId ?? null) !== ((movement.referenceId as string | null | undefined) ?? null)) throw conflict("حركة مخزون من اللقطة تغيّر مرجعها بعد الحذف؛ لا يمكن استعادتها تلقائياً");
    const patch: Row = {};
    if (movement.inventoryItemId === deviceId && current.inventoryItemId == null) patch.inventoryItemId = deviceId;
    else if ((current.inventoryItemId ?? null) !== (movement.inventoryItemId ?? null)) throw conflict("حركة مخزون من اللقطة تغيّر ربطها بعد الحذف؛ لا يمكن استعادتها تلقائياً");
    const archived = movement.referenceType === "maintenance" && maintenanceIds.has(movement.referenceId as string) && current.referenceType === "maintenance_archived";
    if (archived) patch.referenceType = "maintenance";
    else if (current.referenceType !== movement.referenceType) throw conflict("حركة مخزون من اللقطة تغيّر مرجعها بعد الحذف؛ لا يمكن استعادتها تلقائياً");
    if (Object.keys(patch).length > 0) movementPlan.push({ kind: "patch", where, patch });
  }

  // 3. Writes start here: device, maintenance, parts and events with their original ids (a duplicate id fails and rolls back).
  await tx.insert(schema.inventory).values(prepared.device as any);
  for (const record of prepared.maintenance) await tx.insert(schema.maintenance).values(record as any);
  for (const part of prepared.parts) await tx.insert(schema.maintenanceParts).values(part as any);
  for (const event of prepared.events) await tx.insert(schema.maintenanceEvents).values(event as any);
  for (const step of movementPlan) {
    if (step.kind === "insert") await tx.insert(schema.inventoryMovements).values(step.row as any);
    else await tx.update(schema.inventoryMovements).set(step.patch).where(step.where as any);
  }

  // 4. Consume again exactly what the delete returned, with an explicit compensating movement.
  for (const [stockId, need] of Array.from(needByStock.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const stock = lockedStock.get(stockId)!;
    await tx.update(schema.inventory).set({ quantity: (stock.quantity as number) - need })
      .where(and(eq(schema.inventory.id, stockId), eq(schema.inventory.storeId, storeId)));
    await postStockWriterMovement(tx, { actor: {storeId,userId:requireStockActorId(actor),name:actor.performedBy}, item: stock, quantityBefore: stock.quantity as number, quantityAfter: (stock.quantity as number) - need, movement: {
      id: nanoid(), storeId, inventoryItemId: stockId, movementType: "out", quantity: need,
      productName: (stock.name as string) || "", productType: stock.productType as string, imei: (stock.imei as string) || null,
      source: "inventory", destination: "maintenance", referenceType: "inventory_restore", referenceId: deviceId,
      performedBy: actor.performedBy, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId,
      notes: "إعادة استهلاك قطعة بعد استعادة الجهاز وصيانته من سلة المحذوفات", movementDate: businessDate(),
    } });
  }
}

function requireStockActorId(actor: InventoryTrashActor): string {
  if (!actor.userId) throw new TRPCError({code:"PRECONDITION_FAILED",message:"منفذ حركة الاستعادة غير مثبت؛ لا تستنتج الهوية من الاسم"});
  return actor.userId;
}
