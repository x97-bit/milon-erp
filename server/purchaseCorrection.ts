import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "./db";
import { TRPCError } from "@trpc/server";
import { isCanonicalBusinessDate } from "../shared/businessDate";

export const PURCHASE_CORRECTION_ACTION = "supplier_purchase_financial_correction";
export type PurchaseCorrection = {
  id: string; purchaseId: string; supplierId: string; storeId: string;
  effectiveDate: string; reason: string; sequence: number; createdAt: unknown;
  currency: "IQD" | "USD"; delta: number; before: any; after: any;
  inventoryPolicy: "remaining_stock_only"; historicalSaleCostRecalculated: false;
};
/** Only version 2 events are dated postings. Legacy audit rows are not invented postings. */
export function decodePurchaseCorrections(rows: readonly any[]): PurchaseCorrection[] {
  return rows.flatMap(row => {
    let data: any;
    try { data = JSON.parse(row.details || "{}"); } catch { throw new TRPCError({ code: "CONFLICT", message: "تعذر قراءة سجل تصحيح الشراء" }); }
    if (data.version !== 2) return [];
    if (data.purchaseId !== row.resourceId || data.storeId !== row.storeId ||
      !Number.isSafeInteger(data.sequence) || data.sequence < 1 || !Number.isFinite(data.delta) ||
      !["IQD", "USD"].includes(data.currency) || !data.before || !data.after ||
      typeof data.effectiveDate !== "string" || !isCanonicalBusinessDate(data.effectiveDate) ||
      typeof data.reason !== "string" || data.reason.trim().length < 3) {
      throw new TRPCError({ code: "CONFLICT", message: "سجل تصحيح الشراء غير متطابق؛ راجع التدقيق" });
    }
    return [{ ...data, id: row.id, createdAt: row.createdAt } as PurchaseCorrection];
  }).sort((a, b) => a.purchaseId.localeCompare(b.purchaseId) || a.sequence - b.sequence);
}
export async function loadPurchaseCorrections(executor: Pick<typeof db, "select">, storeId: string, purchaseIds?: readonly string[]) {
  if (purchaseIds && !purchaseIds.length) return [];
  if (purchaseIds && purchaseIds.length > 500) {
    const all: PurchaseCorrection[] = [];
    for (let offset = 0; offset < purchaseIds.length; offset += 500) all.push(...await loadPurchaseCorrections(executor, storeId, purchaseIds.slice(offset, offset + 500)));
    return all;
  }
  return decodePurchaseCorrections(await executor.select().from(schema.auditLog).where(and(
    eq(schema.auditLog.storeId, storeId), eq(schema.auditLog.resource, "supplier_purchases"),
    eq(schema.auditLog.action, PURCHASE_CORRECTION_ACTION),
    ...(purchaseIds ? [inArray(schema.auditLog.resourceId, [...purchaseIds])] : []),
  )));
}
export function correctedPurchase(purchase: any, corrections: readonly PurchaseCorrection[]) {
  const own = corrections.filter(row => row.purchaseId === purchase.id);
  if (own.some((row, index) => row.sequence !== index + 1 || row.storeId !== purchase.storeId || row.supplierId !== purchase.supplierId)) {
    throw new TRPCError({ code: "CONFLICT", message: "سلسلة تصحيح الشراء غير مكتملة أو غير متطابقة؛ راجع التدقيق" });
  }
  const latest = own.at(-1);
  return latest ? { ...purchase, priceOriginal: latest.after.priceOriginal, priceUSD: latest.after.priceUSD,
    priceIQD: latest.after.priceIQD, exchangeRateAtPurchase: latest.after.exchangeRateAtPurchase,
    correctionDate: latest.effectiveDate, correctionCount: own.length } : { ...purchase, correctionCount: 0 };
}
export function correctionDelta(previous: number, next: number, quantity: number, currency: "IQD" | "USD") {
  // Work in integer currency units so repeated USD corrections do not accumulate float noise.
  const scale = currency === "USD" ? 100 : 1;
  return (Math.round(next * scale) - Math.round(previous * scale)) * quantity / scale;
}
