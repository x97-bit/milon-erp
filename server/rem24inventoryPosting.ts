import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";
import { businessDate } from "../shared/businessDate";
import { parseStockBusinessDate as parseCanonicalBusinessDate } from "./v4stockDate";
import { v2Enabled } from "./v2Gate";
import { stockHash } from "./v2stockReplay";
import { mirrorApprovedStockPosting } from "./rem24inventoryPostingV2";
import { stockLocation } from "./v5stockIdentity";
import { assertStockRowChanged } from "./rem24inventorySafety";

type Item = { id: string; name: string; productType: string; quantity: number; reservedQuantity?: number | null; status: string; itemStatus?: string | null; imei?: string | null; purchaseId?: string | null; totalCostDinar?: number | null; purchasePriceDinar?: number | null; maintenanceCostDinar?: number | null };
export type StockActor = { storeId: string; userId: string; name?: string | null };
export function inventoryPhysicalQuantity(item: Pick<Item, "productType" | "quantity" | "status">): number {
  if (["sold", "used", "voided", "returned", "written_off", "migrated", "archived", "in_maintenance"].includes(item.status)) return 0;
  return Number(item.quantity);
}
export function stockUnitCost(item: Pick<Item, "totalCostDinar" | "purchasePriceDinar">): number {
  const source: unknown = item.totalCostDinar ?? item.purchasePriceDinar;
  if (source === null || source === undefined || (typeof source !== "number" && typeof source !== "string") || (typeof source === "string" && !source.trim())) throw new TRPCError({code:"PRECONDITION_FAILED",message:"كلفة تاريخية مفقودة؛ اعزل الصنف للمراجعة ولا تستبدلها بصفر أو بسعر اليوم"});
  const value = Number(source);
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كلفة المخزون غير صالحة؛ راجع السجل قبل الترحيل" });
  return value;
}
export function canIssueReward(item: Partial<Item> | undefined | null): boolean {
  if (!item || item.status !== "in_stock" || item.itemStatus === "in_maintenance" || item.itemStatus === "needs_maintenance") return false;
  const quantity = Number(item.quantity), reserved = Number(item.reservedQuantity ?? 0);
  return Number.isSafeInteger(quantity) && Number.isSafeInteger(reserved) && reserved >= 0 && quantity > reserved && (item.productType !== "phone" && !item.imei || quantity === 1);
}
export function assertStableTracking(item: Item, data: { productType?: string; imei?: string | null }): void {
  if (data.imei !== undefined && (data.imei || "").trim() && item.productType !== "phone" && !item.imei) throw new TRPCError({code:"BAD_REQUEST",message:"لا يمكن تحويل صنف كمية إلى تتبع مسلسل بتعديل IMEI؛ استخدم هوية جهاز جديدة"});
  if (data.productType !== undefined && data.productType !== item.productType) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تغيير نمط تتبع الصنف. استخدم تحويلاً موثقاً إلى هوية جديدة بدلاً من إعادة تفسير الرصيد والتاريخ." });
  if (item.imei && data.imei !== undefined && !(data.imei || "").trim()) throw new TRPCError({code:"BAD_REQUEST",message:"لا يمكن إزالة هوية التتبع المسلسل من السجل"});
  if ((item.productType === "phone" || item.imei) && inventoryPhysicalQuantity(item) > 0 && item.quantity !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "الجهاز المسلسل يجب أن يمثل وحدة واحدة؛ راجع بياناته قبل التعديل" });
  if (data.imei !== undefined && (data.imei || "").replace(/\s/g, "") !== (item.imei || "").replace(/\s/g, "") && (item.status !== "in_stock" || item.purchaseId)) throw new TRPCError({ code: "BAD_REQUEST", message: "هوية الجهاز مرتبطة بتاريخ شراء أو تصرف؛ يلزم تصحيح موثق دون إعادة كتابة الهوية التاريخية" });
}

export async function postInventoryLedger(tx: any, args: {
  actor: StockActor; item: Item; postingId: string; eventType: string;
  quantityBefore: number; quantityAfter: number; sourceType: string; sourceDocument: string;
  date?: string; identity?: string; ownershipDelta?: number; physicalDelta?: number; reservationDelta?: number;
  valuationDeltaDinar?: number; unitCostDinar?: number; reversalOf?: string; notes?: string;
  maintenanceDeltaDinar?: number; sourceEventKey?: string;
  after?: Item;
  idempotent?: boolean;
}): Promise<void> {
  const identity = args.identity ?? `inventory:${args.item.id}`;
  if (!/^(inventory|legacy_accessory):[a-zA-Z0-9_-]{1,64}$/.test(identity) || identity.slice(identity.indexOf(':')+1) !== args.item.id ||
      (args.item as any).historicalOnly ||
      ((args.item as any).storeId !== undefined && (args.item as any).storeId !== args.actor.storeId) ||
      !args.actor.storeId || !args.actor.userId || !args.postingId || args.postingId.length>64 ||
      !args.sourceType || args.sourceType.length>40 || !args.sourceDocument || args.sourceDocument.length>128) {
    throw new TRPCError({code:'FORBIDDEN',message:'هوية أو مصدر دفتر المخزون لا يطابق المتجر'});
  }
  const delta = args.quantityAfter - args.quantityBefore;
  for (const value of [args.quantityBefore, args.quantityAfter, delta, args.ownershipDelta ?? delta, args.physicalDelta ?? delta, args.reservationDelta ?? 0]) {
    if (!Number.isSafeInteger(value) || Math.abs(value) > 2_147_483_647) throw new TRPCError({ code: "BAD_REQUEST", message: "أثر كمية غير صالح" });
  }
  if (args.quantityBefore < 0 || args.quantityAfter < 0) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يسمح برصيد سالب" });
  const cost = args.unitCostDinar ?? stockUnitCost(args.item);
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > 2_147_483_647) throw new TRPCError({code:"BAD_REQUEST", message:"لقطة الكلفة غير صالحة"});
  const ownershipDelta = args.ownershipDelta ?? delta;
  const valuation = args.valuationDeltaDinar ?? ownershipDelta * cost;
  if (!Number.isSafeInteger(valuation)) throw new TRPCError({code:"BAD_REQUEST", message:"أثر القيمة أكبر من الحد الدقيق"});
  if(args.maintenanceDeltaDinar!==undefined&&!Number.isSafeInteger(args.maintenanceDeltaDinar))throw new TRPCError({code:"BAD_REQUEST",message:"أثر رسملة الصيانة غير دقيق"});
  const maintenance = Number(args.item.maintenanceCostDinar ?? 0);
  if (!Number.isSafeInteger(maintenance) || maintenance<0 || maintenance>cost) throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة رسملة الصيانة غير متسقة'});
  const enabled = v2Enabled(args.actor.storeId,"stock");
  const [prior] = enabled || args.idempotent
    ? await tx.select().from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId,args.actor.storeId),eq(rem24InventoryLedger.postingId,args.postingId))).limit(1)
    : [];
  if (args.idempotent && !prior) throw new TRPCError({code:"CONFLICT",message:"حركة سابقة بلا قيد مخزني مطابق"});
  // A retry must compare the original after-snapshot, not today's stock after
  // unrelated later sales. Preserve evidence created before a V2 flag change.
  const priorSnapshot = prior ? JSON.parse(prior.snapshot) : undefined;
  let after = args.after;
  if (!after && prior) after = priorSnapshot.after ? { ...args.item, ...priorSnapshot.after, totalCostDinar: priorSnapshot.after.unitCost } : undefined;
  if (!after && enabled && !prior) {
    const table=identity.startsWith('legacy_accessory:')?schema.accessoriesInventory:schema.inventory;
    const [savedItem]=await tx.select().from(table).where(and(eq(table.storeId,args.actor.storeId),eq(table.id,args.item.id))).limit(1);
    after=savedItem;
  }
  if (after && ((after as any).historicalOnly || ((after as any).storeId !== undefined && (after as any).storeId !== args.actor.storeId) || after.id !== args.item.id || (after.imei??null) !== (args.item.imei??null) || (after.productType??args.item.productType) !== args.item.productType || (after.purchaseId??null) !== (args.item.purchaseId??null))) throw new TRPCError({code:'CONFLICT',message:'لقطة ما بعد الحركة تغير الهوية التاريخية'});
  let stockSequence:number|undefined;
  if(prior) stockSequence = priorSnapshot.stockSequence;
  else if(enabled){
    // Caller holds the store-first business lock. Sequence is evidence in existing JSON, no schema migration.
    const priorRows=await tx.select().from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId,args.actor.storeId),eq(rem24InventoryLedger.inventoryIdentity,identity)));
    const priorPosting=priorRows.find((r:any)=>r.postingId===args.postingId);
    if(priorPosting)stockSequence=JSON.parse(priorPosting.snapshot).stockSequence;
    else stockSequence=priorRows.reduce((max:number,r:any)=>{const n=JSON.parse(r.snapshot).stockSequence;return Number.isSafeInteger(n)?Math.max(max,n):max;},0)+1;
  }
  const row = {
    id: nanoid(), storeId: args.actor.storeId, inventoryIdentity: identity,
    postingId: args.postingId, eventType: args.eventType, trackingType: args.item.productType === "phone" || args.item.imei ? "serialized" : "quantity",
    signedDelta: delta, ownershipDelta: args.ownershipDelta ?? delta, physicalDelta: args.physicalDelta ?? delta, reservationDelta: args.reservationDelta ?? 0,
    quantityBefore: args.quantityBefore, quantityAfter: args.quantityAfter, unitCostDinar: cost, valuationDeltaDinar: String(valuation), currency: "IQD",
    sourceType: args.sourceType, sourceDocument: args.sourceDocument, businessDate: parseCanonicalBusinessDate(args.date ?? businessDate()), reversalOf: args.reversalOf,
    actorId: args.actor.userId, snapshot: JSON.stringify({ inventoryId: args.item.id, name: args.item.name, productType: args.item.productType, imei: args.item.imei ?? null, purchaseId: args.item.purchaseId ?? null, status: args.item.status, reservedQuantity: args.item.reservedQuantity ?? 0, maintenanceCostDinar: maintenance, notes: args.notes ?? null, ...(args.maintenanceDeltaDinar!==undefined?{maintenanceDeltaDinar:args.maintenanceDeltaDinar}:{}), ...(args.sourceEventKey?{sourceEventKey:args.sourceEventKey}:{}), ...(after?{after:{status:after.status,location:stockLocation(after.status),unitCost:stockUnitCost(after),imei:after.imei??null,purchaseId:after.purchaseId??null,productType:after.productType??args.item.productType}}:{}) }),
  };
  if(stockSequence!==undefined)row.snapshot=JSON.stringify({...JSON.parse(row.snapshot),stockSequence});
  if (Buffer.byteLength(row.snapshot)>60000) throw new TRPCError({code:'BAD_REQUEST',message:'لقطة المخزون أكبر من الحد الآمن'});
  if (prior && Object.keys(row).filter(k=>k!=="id").some(k=>stockHash((prior as any)[k] ?? null)!==stockHash((row as any)[k] ?? null))) throw new TRPCError({code:"CONFLICT",message:"تغير دليل حركة المخزون ذات المرجع الثابت"});
  if (!prior) await tx.insert(rem24InventoryLedger).values(row);
  if (!enabled) return;
  // Read DB-assigned timestamp/defaults so the evidence hashes identically after restore/reconciliation.
  const [saved] = prior ? [prior] : await tx.select().from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId,args.actor.storeId),eq(rem24InventoryLedger.id,row.id))).limit(1);
  if (!saved) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"تعذر التحقق من حفظ دفتر المخزون"});
  const [movement] = await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId,args.actor.storeId),eq(schema.inventoryMovements.id,args.postingId))).limit(1);
  await mirrorApprovedStockPosting(tx,args.actor,saved,movement);
}

/** Caller holds the store lock and transaction; never overwrite an existing source. */
export async function postStockMovementRow(tx: any, actor: StockActor, row: any): Promise<boolean> {
  if (!row.id || row.storeId !== actor.storeId || !row.referenceId || !row.referenceType) throw new TRPCError({code:"FORBIDDEN",message:"مصدر حركة المخزون لا يطابق المتجر"});
  const legacy = !v2Enabled(actor.storeId,"stock");
  if (legacy) {
    // No extra reads on the ordinary path. Only the unique key violation
    // permits a replay check; all other failures abort the transaction.
    try { await tx.insert(schema.inventoryMovements).values(row); return false; }
    catch (error: any) {
      if ((error?.cause ?? error)?.code !== 'ER_DUP_ENTRY') throw error;
    }
  }
  const [prior] = await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId,actor.storeId),eq(schema.inventoryMovements.id,row.id))).limit(1);
  if (prior && Object.keys(row).some(k=>stockHash(prior[k] ?? null)!==stockHash(row[k] ?? null))) throw new TRPCError({code:"CONFLICT",message:"تغير مصدر الحركة ذات المرجع الثابت"});
  if (!prior && legacy) throw new TRPCError({code:"CONFLICT",message:"تعذر إثبات مرجع الحركة المكررة"});
  if (!prior) await tx.insert(schema.inventoryMovements).values(row);
  return !!prior;
}

/** Caller owns the transaction, authorization and store-first lock. Positive out quantity is legacy-compatible; signed delta lives in the ledger. */
export async function postInventoryMovement(tx: any, args: {
  actor: StockActor; item: Item; movementId?: string; movementType: string;
  quantityBefore: number; quantityAfter: number; sourceType: string; sourceDocument: string;
  source?: string; destination?: string; date?: string; notes?: string; reversalOf?: string;
  ownershipDelta?: number; physicalDelta?: number; reservationDelta?: number;
  valuationDeltaDinar?: number; unitCostDinar?: number;
  maintenanceDeltaDinar?: number; after?: Item;
}): Promise<string> {
  const id = args.movementId ?? nanoid();
  const delta = args.quantityAfter - args.quantityBefore;
  if (!['in','out','stock_count','adjustment'].includes(args.movementType) ||
      (args.movementType==='out'&&delta>0) || (args.movementType==='in'&&delta<0)) throw new TRPCError({code:'BAD_REQUEST',message:'اتجاه حركة المخزون لا يطابق الأثر'});
  const row = {
    id, storeId: args.actor.storeId, inventoryItemId: args.item.id, movementType: args.movementType,
    quantity: args.movementType === "out" ? Math.abs(delta) : delta, productName: args.item.name,
    productType: args.item.productType, imei: args.item.imei, source: args.source ?? args.sourceType,
    destination: args.destination ?? "inventory", referenceType: args.sourceType, referenceId: args.sourceDocument,
    performedBy: args.actor.name || args.actor.userId, performedByUserId: args.actor.userId,
    movementDate: parseCanonicalBusinessDate(args.date ?? businessDate()), notes: args.notes,
  };
  const replay = args.movementId ? await postStockMovementRow(tx,args.actor,row) : false;
  if (!args.movementId) await tx.insert(schema.inventoryMovements).values(row);
  await postInventoryLedger(tx, { ...args, postingId: id, eventType: args.movementType, idempotent: replay });
  return id;
}

/** A request-owned hold/release is a durable zero-quantity posting, never inferred during reconciliation. */
export async function postInventoryReservation(tx: any, args: {
  actor: StockActor; item: Item; postingId: string; sourceDocument: string; date: string;
  reservedBefore: number; reservedAfter: number; reversalOf?: string; notes?: string;
  sourceEventKey: string;
}): Promise<void> {
  const physical = inventoryPhysicalQuantity(args.item);
  if (![args.reservedBefore,args.reservedAfter].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=physical)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"الحجز يتجاوز الرصيد المادي أو غير صالح"});
  if (!/^(reservation|reservation_release):[a-zA-Z0-9_-]{1,64}$/.test(args.sourceEventKey)) throw new TRPCError({code:"BAD_REQUEST",message:"مرجع دورة الحجز غير صالح"});
  await postInventoryLedger(tx,{...args,eventType:"reservation",sourceType:"maintenance_reservation",quantityBefore:physical,quantityAfter:physical,ownershipDelta:0,physicalDelta:0,reservationDelta:args.reservedAfter-args.reservedBefore,valuationDeltaDinar:0});
}

/** Capitalize the documented amount once, with unchanged ownership/location and exact cost snapshots. */
export async function postInventoryCapitalization(tx: any, args: {
  actor: StockActor; item: Item; postingId: string; sourceDocument: string; date: string;
  amountDinar: number; reversalOf?: string; notes?: string;
  sourceEventKey: string;
}): Promise<void> {
  if (!Number.isSafeInteger(args.amountDinar) || Math.abs(args.amountDinar)>2_147_483_647 || (args.amountDinar<0&&!args.reversalOf)) throw new TRPCError({code:"BAD_REQUEST",message:"رسملة الصيانة غير صالحة أو العكس بلا مرجع"});
  if (!/^maintenance_cost:[a-zA-Z0-9_-]{1,64}$/.test(args.sourceEventKey)) throw new TRPCError({code:"BAD_REQUEST",message:"مرجع رسملة الصيانة غير صالح"});
  const quantity=Number(args.item.quantity);
  if ((args.item.productType!=="phone"&&!args.item.imei)||quantity!==1||["sold","used","returned","written_off","voided","migrated","archived"].includes(args.item.status)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"الرسملة تتطلب جهازاً مملوكاً واحداً"});
  const cost=stockUnitCost(args.item),maintenance=Number(args.item.maintenanceCostDinar ?? 0);
  if (!Number.isSafeInteger(maintenance)||maintenance<0||maintenance>cost) throw new TRPCError({code:"PRECONDITION_FAILED",message:"لقطة كلفة الصيانة غير متسقة"});
  await postInventoryLedger(tx,{...args,item:{...args.item,maintenanceCostDinar:maintenance},postingId:args.postingId,eventType:"maintenance_capitalization",sourceType:"maintenance_capitalization",quantityBefore:quantity,quantityAfter:quantity,ownershipDelta:0,physicalDelta:0,reservationDelta:0,valuationDeltaDinar:args.amountDinar,maintenanceDeltaDinar:args.amountDinar});
}

/** Fresh locking read, including maintenance by either identity; never erase somebody else's reservation. */
export async function issueInventoryReward(tx: any, args: { actor: StockActor; inventoryId: string; sourceType: "raffle_reward" | "wheel_reward" | "public_game_reward"; sourceDocument: string }): Promise<string> {
  const [item] = await tx.select().from(schema.inventory).where(and(
    eq(schema.inventory.id, args.inventoryId), eq(schema.inventory.storeId, args.actor.storeId),
    sql`NOT EXISTS (SELECT 1 FROM maintenance AS reward_maintenance WHERE reward_maintenance.store_id = ${args.actor.storeId} AND reward_maintenance.status NOT IN ('completed', 'cancelled') AND (reward_maintenance.inventory_id = ${schema.inventory.id} OR reward_maintenance.purchase_id = ${schema.inventory.purchaseId}))`,
  )).limit(1).for("update");
  if (!canIssueReward(item)) throw new TRPCError({ code: "CONFLICT", message: "الجائزة غير متاحة أو محجوزة أو تحت الصيانة" });
  const next = item.quantity - 1;
  const result = await tx.update(schema.inventory).set({ quantity: item.productType === "phone" || item.imei ? 1 : next, status: next === 0 ? "sold" : "in_stock" }).where(and(eq(schema.inventory.id, item.id), eq(schema.inventory.storeId, args.actor.storeId), eq(schema.inventory.status, "in_stock"), eq(schema.inventory.quantity, item.quantity), sql`${schema.inventory.reservedQuantity} < ${schema.inventory.quantity}`));
  assertStockRowChanged(result);
  return postInventoryMovement(tx, { ...args, item, movementType: "out", quantityBefore: item.quantity, quantityAfter: next, destination: "reward", notes: "صرف جائزة؛ لا يمثل بيعاً أو إيراداً" });
}
