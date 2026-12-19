import type { Request } from "express";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema as S } from "./db";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { PURCHASE_INT_MAX } from "./purchaseMoney";
import { EXISTING_STOCK_SUPPLIER_ID } from "../shared/existingStock";
import { CUSTOMER_PURCHASE_SUPPLIER_ID } from "../shared/customerPurchase";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Purchase = typeof S.supplierPurchases.$inferSelect;
type Stock = typeof S.inventory.$inferSelect;
type Receipt = typeof S.inventoryMovements.$inferSelect;
type Terms = typeof S.purchasePaymentTerms.$inferSelect;
type Bundle = { purchase: Purchase; stock: Stock; receipt: Receipt; terms: Terms | null };
const version = "supplier-receipt-v1";
const invalid = "بيانات الشراء غير مكتملة أو غير متطابقة؛ راجع سجل الشراء والمخزون قبل التصحيح";
function conflict(message = invalid): never {
  throw new TRPCError({ code: "CONFLICT", message });
}

export const correctionInput = z.object({
  id: z.string().min(1).max(64), expectedSupplierId: z.string().min(1).max(64),
  expectedQuantity: z.number().int().positive(), expectedCurrency: z.enum(["IQD", "USD"]),
  expectedUnitPrice: z.string().max(16).regex(/^\d+(?:\.\d{1,2})?$/), reason: z.string().trim().min(3).max(300),
}).strict();

// The full range of DECIMAL(12,2) fits exactly in safe integer cents. No FX or floating multiplication.
function units(value: unknown, currency: string): number {
  if ((typeof value !== "string" && typeof value !== "number") || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) conflict();
  const [whole, fraction = ""] = String(value).split(".");
  if (currency === "IQD" && Number(fraction) === 0) return Number(whole);
  if (currency !== "USD") conflict();
  return Number(whole + fraction.padEnd(2, "0"));
}

export function matchesReceipt(p: Purchase, stock: Stock | undefined, m: Receipt) {
  return !!stock && m.storeId === p.storeId && m.referenceType === "purchase" && m.referenceId === p.id
    && m.inventoryItemId === stock.id && m.movementType === "in" && m.source === "purchase"
    && m.destination === "inventory" && m.quantity === p.quantity && m.movementDate === p.purchaseDate
    && m.productType === p.productType && m.imei === p.imei;
}

function validateBundle({ purchase: p, stock: i, receipt: m, terms: t }: Bundle, storeId: string) {
  if (!p.id || !i.id || !m.id || !p.supplierId || p.storeId !== storeId || i.storeId !== storeId ||
      p.supplierId === EXISTING_STOCK_SUPPLIER_ID || p.supplierId === CUSTOMER_PURCHASE_SUPPLIER_ID ||
      i.purchaseId !== p.id || i.supplierId !== p.supplierId || i.purchaseCurrency !== p.purchaseCurrency ||
      i.productType !== p.productType || p.imei !== i.imei || i.purchaseDate !== p.purchaseDate ||
      !Number.isSafeInteger(p.quantity) || p.quantity < 1 || !matchesReceipt(p, i, m)) conflict();
  if (i.reservedQuantity !== 0 || i.status === "reserved") conflict("الصنف محجوز؛ راجع طلبات الصيانة قبل إلغاء الشراء");
  if (p.status !== "in_stock" || i.status !== "in_stock" || i.saleId != null || i.quantity !== p.quantity ||
      i.itemStatus !== "ready" || i.maintenanceCostDinar || i.partsCost || i.laborCost) {
    conflict("الصنف غير متاح بكميته الأصلية أو مرتبط بصيانة أو بيع. راجع سجل حركته");
  }
  const unit = units(p.priceOriginal, p.purchaseCurrency);
  const total = unit * p.quantity;
  if (!Number.isSafeInteger(total) || total > limit(p.purchaseCurrency) ||
      units(i.purchasePricePerUnit, p.purchaseCurrency) !== unit || units(i.purchasePriceOriginal, p.purchaseCurrency) !== unit ||
      (unit === 0 && Number(p.purchaseCurrency === "IQD" ? p.priceIQD : p.priceUSD) !== 0)) conflict();
  if (t && (!t.id || t.storeId !== storeId || t.purchaseId !== p.id || t.sourceType !== "supplier" ||
      t.currency !== p.purchaseCurrency || units(t.totalAmount, t.currency) !== total)) conflict();
  return total;
}

function limit(currency: string) { return currency === "IQD" ? PURCHASE_INT_MAX : 999_999_999_999; }

// Neither direction posts any cash or journal entry. A reversed payment must remain reversed.
async function checkPayment(tx: Tx, {purchase: p, terms: t}: Bundle, total: number) {
  const paid = t ? units(t.paidNow, t.currency) : 0;
  if (!t || !paid) {
    if (t && (t.method !== "credit" || t.supplierPaymentId || t.cashTransactionId || t.journalEntryId)) conflict();
    return;
  }
  if (!t.supplierPaymentId || paid > total || (t.method !== "cash" && t.method !== "partial")) conflict();
  const a = S.supplierPayments, r = S.financialReversals;
  const [row] = await tx.select({ payment: a, reversal: r }).from(a).innerJoin(r, and(
    eq(r.storeId, p.storeId), eq(r.sourceType, "supplier_payment"), eq(r.sourceId, a.id),
  )).where(and(eq(a.id, t.supplierPaymentId), eq(a.storeId, p.storeId), eq(a.supplierId, p.supplierId))).limit(1);
  if (!row || row.payment.paymentCurrency !== t.currency || units(row.payment.amountOriginal, t.currency) !== paid ||
      row.payment.journalEntryId !== t.journalEntryId || row.payment.cashTransactionId !== t.cashTransactionId ||
      row.reversal.sourceJournalEntryId !== t.journalEntryId || row.reversal.sourceCashTransactionId !== t.cashTransactionId ||
      units(t.currency === "IQD" ? row.reversal.amountIQD : row.reversal.amountUSD, t.currency) !== paid) {
    conflict("تعذر مطابقة الدفعة مع سند عكسها. راجع كشف المورد");
  }
}

// One bounded check for references which can exist even without a corresponding stock movement.
async function checkLinks(tx: Tx, {purchase: p, stock: i}: Bundle) {
  const store = p.storeId, id = i.id;
  const [linked] = await tx.select({id: S.stores.id}).from(S.stores).where(and(eq(S.stores.id, store), sql`(
    EXISTS (SELECT 1 FROM ${S.maintenance} WHERE store_id = ${store} AND (inventory_id = ${id} OR purchase_id = ${p.id} OR active_purchase_id = ${p.id}))
    OR EXISTS (SELECT 1 FROM ${S.maintenanceParts} WHERE inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.externalMaintenanceParts} WHERE inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.maintenanceEstimateItems} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.maintenancePartRequests} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.accessoriesSales} WHERE store_id = ${store} AND inventory_item_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.saleItems} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.warrantyClaims} WHERE store_id = ${store} AND resolution_inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.wheelPrizes} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.raffles} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.predictionContests} WHERE store_id = ${store} AND inventory_id = ${id})
    OR EXISTS (SELECT 1 FROM ${S.customerPurchases} WHERE store_id = ${store} AND purchase_id = ${p.id})
    OR EXISTS (SELECT 1 FROM ${S.inventoryManualEntries} WHERE store_id = ${store} AND (purchase_id = ${p.id} OR inventory_id = ${id}))
  )`)).limit(1);
  if (linked) conflict("الصنف مرتبط بعملية أخرى. راجع سجل البيع أو الصيانة أو الضمان أو الجوائز");
}

async function applyPrincipal(tx: Tx, bundle: Bundle, restoring: boolean) {
  const p = bundle.purchase, currency = p.purchaseCurrency;
  const total = validateBundle(bundle, p.storeId);
  await checkPayment(tx, bundle, total);
  await checkLinks(tx, bundle);
  const where = and(eq(S.suppliers.storeId, p.storeId), eq(S.suppliers.id, p.supplierId));
  const [supplier] = await tx.select().from(S.suppliers).where(where).limit(1).for("update");
  if (!supplier || supplier.id !== p.supplierId) conflict("المورد غير موجود في متجرك. راجع كشف المورد");
  const current = units(currency === "IQD" ? supplier.balanceIQD : supplier.balanceUSD, currency);
  const next = current + (restoring ? total : -total);
  if (next < 0) conflict("رصيد المورد لا يغطي قيمة الإلغاء. راجع الدفعات في كشف المورد؛ لم تتغيّر القاصة");
  if (next > limit(currency)) conflict("رصيد المورد الناتج أكبر من الحد المسموح");
  if (!total) return;
  const [result] = await tx.update(S.suppliers).set(currency === "IQD" ? { balanceIQD: next } : {
    balanceUSD: `${Math.floor(next / 100)}.${String(next % 100).padStart(2, "0")}`,
  }).where(where);
  if (result.affectedRows !== 1) conflict();
}

function digest(raw: string, related: object) {
  return createHash("sha256").update(raw).update(JSON.stringify(related)).digest("hex");
}

// Unlike the general best-effort middleware, the audit must commit with the payable and stock.
async function recordCorrection(tx: Tx, bundle: Bundle, userId: string, req: Request, trashId: string, action: "delete" | "restore", reason: string) {
  const { purchase: p, receipt, stock, terms } = bundle;
  await tx.insert(S.auditLog).values({
    id: nanoid(), storeId: p.storeId, userId, resource: "supplierPurchases", resourceId: p.id,
    action: `supplierPurchases.${action}`, ipAddress: req?.ip || req?.socket?.remoteAddress || null,
    userAgent: req?.headers?.["user-agent"] || null,
    details: JSON.stringify({ action, reason, trashId, supplierId: p.supplierId, quantity: p.quantity,
      currency: p.purchaseCurrency, unitPrice: p.priceOriginal, purchaseDate: p.purchaseDate,
      inventoryId: stock.id, movementId: receipt.id, termsId: terms?.id, paymentId: terms?.supplierPaymentId }),
  });
}

/** Called under the store and source locks; either the entire correction commits or nothing does. */
export async function archiveSupplierReceipt(tx: Tx, bundle: Bundle, request: z.infer<typeof correctionInput> | string, userId: string, req: Request) {
  const {purchase: p, stock, receipt, terms} = bundle, storeId = p.storeId;
  if (typeof request === "string" || request.id !== p.id || request.expectedSupplierId !== p.supplierId ||
      request.expectedQuantity !== p.quantity || request.expectedCurrency !== p.purchaseCurrency ||
      units(request.expectedUnitPrice, request.expectedCurrency) !== units(p.priceOriginal, p.purchaseCurrency)) {
    conflict("حدّث صفحة المشتريات وراجع الكمية والسعر والمورد وأدخل سبب الحذف قبل التأكيد");
  }
  await applyPrincipal(tx, bundle, false);
  const itemData = JSON.stringify(p);
  const related = { version, reason: request.reason, inventory: [stock], movements: [receipt], terms };
  const relatedData = JSON.stringify({ ...related, checksum: digest(itemData, related) });
  if (Buffer.byteLength(itemData) > 65535 || Buffer.byteLength(relatedData) > 65535) conflict("حجم بيانات الشراء أكبر من سعة السلة؛ لم يتم الحذف");
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30);
  const trashId = nanoid();
  await tx.insert(S.trash).values({ id: trashId, userId, storeId, itemType: "supplier_purchase", originalId: p.id,
    itemData, relatedData, deletedAt: new Date(), deletedBy: userId, expiresAt });
  const m = S.inventoryMovements;
  const [removed] = await tx.delete(m).where(and(eq(m.storeId, storeId), eq(m.id, receipt.id), eq(m.inventoryItemId, stock.id), eq(m.referenceId, p.id)));
  if (removed.affectedRows !== 1) conflict();
  if (terms) {
    const t = S.purchasePaymentTerms;
    const [removedTerms] = await tx.delete(t).where(and(eq(t.storeId, storeId), eq(t.id, terms.id), eq(t.purchaseId, p.id)));
    if (removedTerms.affectedRows !== 1) conflict();
  }
  const [removedStock] = await tx.delete(S.inventory).where(and(eq(S.inventory.storeId, storeId), eq(S.inventory.id, stock.id), eq(S.inventory.purchaseId, p.id)));
  const [removedPurchase] = await tx.delete(S.supplierPurchases).where(and(eq(S.supplierPurchases.storeId, storeId), eq(S.supplierPurchases.id, p.id)));
  if (removedStock.affectedRows !== 1 || removedPurchase.affectedRows !== 1) conflict();
  await recordCorrection(tx, bundle, userId, req, trashId, "delete", request.reason);
  return { success: true };
}

function timestamp(value: unknown) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) conflict();
  return new Date(value);
}

/** No synthesis from the old ID-only snapshots. All original rows, dates and payment references are mandatory. */
export async function restoreSupplierReceipt(tx: Tx, trash: typeof S.trash.$inferSelect, storeId: string, data: unknown, userId: string, req: Request) {
  const saved = data as { version: string; reason: string; inventory: Stock[]; movements: Receipt[]; terms: Terms | null; checksum: string };
  if (!saved || saved.version !== version || saved.inventory?.length !== 1 || saved.movements?.length !== 1 || !Object.hasOwn(saved, "terms")) {
    conflict("نسخة الشراء القديمة لا تحتوي على تفاصيل كافية لاستعادتها بأمان. بقيت في السلة");
  }
  const { checksum, ...related } = saved;
  if (checksum !== digest(trash.itemData, related) || trash.storeId !== storeId || trash.expiresAt <= new Date()) conflict();
  const p = JSON.parse(trash.itemData) as Purchase, [i] = saved.inventory, [m] = saved.movements, t = saved.terms;
  if (!p || !i || !m || p.id !== trash.originalId || p.storeId !== storeId) conflict();
  p.createdAt = timestamp(p.createdAt);
  i.createdAt = timestamp(i.createdAt);
  if (i.updatedAt !== null) i.updatedAt = timestamp(i.updatedAt);
  m.createdAt = timestamp(m.createdAt);
  if (t) t.createdAt = timestamp(t.createdAt);
  await assertAccountingPeriodOpen({storeId, effectiveDate: p.purchaseDate, executor: tx});
  const [collision] = await tx.select({id: S.stores.id}).from(S.stores).where(and(eq(S.stores.id, storeId), sql`(
    EXISTS (SELECT 1 FROM ${S.inventory} WHERE store_id = ${storeId} AND (id = ${i.id} OR purchase_id = ${p.id}))
    OR EXISTS (SELECT 1 FROM ${S.supplierPurchases} WHERE store_id = ${storeId} AND id = ${p.id})
    OR EXISTS (SELECT 1 FROM ${S.inventoryMovements} WHERE store_id = ${storeId} AND (id = ${m.id} OR inventory_item_id = ${i.id} OR reference_id = ${p.id}))
    OR EXISTS (SELECT 1 FROM ${S.purchasePaymentTerms} WHERE store_id = ${storeId} AND (purchase_id = ${p.id} OR id = ${t?.id ?? null}))
  )`)).limit(1);
  if (collision) conflict("تعارض مع سجل موجود. لم يتغيّر الرصيد وبقي الشراء في السلة");
  await applyPrincipal(tx, {purchase: p, stock: i, receipt: m, terms: t}, true);
  await tx.insert(S.supplierPurchases).values(p);
  await tx.insert(S.inventory).values(i);
  await tx.insert(S.inventoryMovements).values(m);
  if (t) await tx.insert(S.purchasePaymentTerms).values(t);
  await recordCorrection(tx, {purchase: p, stock: i, receipt: m, terms: t}, userId, req, trash.id, "restore", saved.reason);
}
