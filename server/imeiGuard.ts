import { TRPCError } from "@trpc/server";
import { and, inArray, ne, sql } from "drizzle-orm";
import { schema } from "./db";
import { normalizeImei } from "../shared/customerPurchase";
import { lockStoreFinance } from "./storeFinanceLock";

export { normalizeImei };

/** A device identity is "active" while the store still holds it: in stock, reserved or being repaired. Sold, returned or voided history never blocks. */
export const ACTIVE_INVENTORY_STATUSES = ["in_stock", "reserved", "in_maintenance"] as const;
export const ACTIVE_PURCHASE_STATUSES = ["in_stock", "in_maintenance", "pending_maintenance"] as const;

export type ImeiGuardOptions = {
  /** Inventory row being edited or restored (never conflicts with itself). */
  excludeInventoryId?: string;
  /** Supplier purchase being edited; its own row and the inventory rows it created are not conflicts. */
  excludePurchaseId?: string;
};

/** Normalized, de-duplicated IMEIs; blank values are dropped. Throws when the same IMEI appears twice in one request. */
export function normalizeImeiList(values: Array<string | null | undefined>, duplicateMessage = "يوجد IMEI مكرر في القائمة"): string[] {
  const list = values.map((value) => normalizeImei(value)).filter(Boolean);
  if (new Set(list).size !== list.length) throw new TRPCError({ code: "CONFLICT", message: duplicateMessage });
  return list;
}

const storedImei = (column: unknown) => sql`REPLACE(TRIM(${column}), ' ', '')`;
const inList = (column: unknown, values: string[]) => sql`${storedImei(column)} IN (${sql.join(values.map((value) => sql`${value}`), sql`, `)})`;

/**
 * Refuses an IMEI that is already active in the store (inventory or an open purchase).
 * It takes the per-store lock first, so two writers in the same store cannot both pass the check; call it inside the
 * transaction that performs the write. Comparison ignores spaces on both sides, so legacy values like "3560 0000" match.
 * This is an application guard: the database itself still has no unique key (PUR-03 schema part awaits approval).
 */
export async function assertImeisAvailable(executor: any, storeId: string, imeis: string[], options: ImeiGuardOptions = {}): Promise<void> {
  if (imeis.length === 0) return;
  await lockStoreFinance(storeId, executor);
  const inventoryConditions = [
    sql`${schema.inventory.storeId} = ${storeId}`,
    inArray(schema.inventory.status, [...ACTIVE_INVENTORY_STATUSES]),
    inList(schema.inventory.imei, imeis),
  ];
  if (options.excludeInventoryId) inventoryConditions.push(ne(schema.inventory.id, options.excludeInventoryId));
  if (options.excludePurchaseId) inventoryConditions.push(sql`(${schema.inventory.purchaseId} IS NULL OR ${schema.inventory.purchaseId} <> ${options.excludePurchaseId})`);
  const [activeInventory] = await executor.select({ imei: schema.inventory.imei }).from(schema.inventory).where(and(...inventoryConditions)).limit(1);
  if (activeInventory) {
    throw new TRPCError({ code: "CONFLICT", message: `IMEI ${normalizeImei(activeInventory.imei)} موجود مسبقاً في المخزون` });
  }
  const purchaseConditions = [
    sql`${schema.supplierPurchases.storeId} = ${storeId}`,
    inArray(schema.supplierPurchases.status, [...ACTIVE_PURCHASE_STATUSES]),
    inList(schema.supplierPurchases.imei, imeis),
  ];
  if (options.excludePurchaseId) purchaseConditions.push(ne(schema.supplierPurchases.id, options.excludePurchaseId));
  const [activePurchase] = await executor.select({ imei: schema.supplierPurchases.imei }).from(schema.supplierPurchases).where(and(...purchaseConditions)).limit(1);
  if (activePurchase) {
    throw new TRPCError({ code: "CONFLICT", message: `IMEI ${normalizeImei(activePurchase.imei)} مسجل في مشتريات لم تُبَع بعد` });
  }
}

type ImportRow = Record<string, unknown>;
const rowText = (value: unknown) => (typeof value === "string" ? value : "");
/**
 * Backup import (PUR-03). The import writes inventory and purchase rows in bulk, so the single-row guard cannot see them.
 * This checks the file itself: an IMEI may be active on one inventory row and on one open purchase only, and only when that
 * inventory row belongs to that purchase (the normal pair). It returns the distinct active IMEIs so the caller can check them
 * against the rows already stored. Rows that are sold, returned or voided are history and never block.
 */
export function collectImportedActiveImeis(inventoryRows: ImportRow[] | undefined, purchaseRows: ImportRow[] | undefined): string[] {
  const inventoryOwner = new Map<string, string>();
  for (const row of inventoryRows || []) {
    const imei = normalizeImei(rowText(row.imei));
    if (!imei || !(ACTIVE_INVENTORY_STATUSES as readonly string[]).includes(rowText(row.status))) continue;
    if (inventoryOwner.has(imei)) throw new TRPCError({ code: "CONFLICT", message: `ملف الاستيراد يحوي IMEI ${imei} فعالاً في أكثر من صنف مخزون` });
    inventoryOwner.set(imei, rowText(row.purchaseId));
  }
  const purchaseOwner = new Map<string, string>();
  for (const row of purchaseRows || []) {
    const imei = normalizeImei(rowText(row.imei));
    if (!imei || !(ACTIVE_PURCHASE_STATUSES as readonly string[]).includes(rowText(row.status))) continue;
    if (purchaseOwner.has(imei)) throw new TRPCError({ code: "CONFLICT", message: `ملف الاستيراد يحوي IMEI ${imei} في أكثر من عملية شراء مفتوحة` });
    purchaseOwner.set(imei, rowText(row.id));
  }
  for (const [imei, purchaseId] of purchaseOwner) {
    const stockPurchaseId = inventoryOwner.get(imei);
    if (stockPurchaseId !== undefined && stockPurchaseId !== purchaseId) {
      throw new TRPCError({ code: "CONFLICT", message: `ملف الاستيراد يحوي IMEI ${imei} في مخزون وشراء غير مترابطين` });
    }
  }
  return Array.from(new Set([...inventoryOwner.keys(), ...purchaseOwner.keys()]));
}
/** Checks imported active IMEIs against the rows already stored for the store, in bounded chunks. Run inside the import transaction, after any clear. */
export async function assertImportedImeisAvailable(executor: any, storeId: string, imeis: string[]): Promise<void> {
  for (let index = 0; index < imeis.length; index += 500) {
    await assertImeisAvailable(executor, storeId, imeis.slice(index, index + 500));
  }
}
