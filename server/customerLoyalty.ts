import { TRPCError } from "@trpc/server";
import { and, eq, isNull, type AnyColumn } from "drizzle-orm";
import { loyaltyCustomers, loyaltySettings, pointsTransactions } from "../drizzle/schema";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { assertCustomerProfileWritable } from "./customerSaleIdentity";

export type LoyaltyIdentity = { customerProfileId?: string | null; phone?: string };
type Scope = { storeId: string; userId: string };
export function loyaltyLevel(points: number) { return points >= 500000 ? "gold" : points >= 200000 ? "silver" : "bronze"; }
export function checkedPoints(value: number): number {
  if (!Number.isSafeInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "رصيد النقاط يتجاوز الحد المسموح" });
  }
  return value;
}
/** OFF must not emit a predicate for an undeployed column. Restart after rollout changes. */
export function legacyLoyaltyOnly(column: AnyColumn = loyaltyCustomers.customerProfileId) {
  return customerDirectoryEnabled() ? isNull(column) : undefined;
}
export function loyaltyIdentityWhere(identity: LoyaltyIdentity) {
  if (identity.customerProfileId) {
    if (!customerDirectoryEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل" });
    return eq(loyaltyCustomers.customerProfileId, identity.customerProfileId);
  }
  if (!identity.phone?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف العميل أو حساب الهاتف التاريخي" });
  return and(eq(loyaltyCustomers.phone, identity.phone), legacyLoyaltyOnly());
}
export function loyaltyAuditIdentity(customer: { customerProfileId?: string | null; phone: string }) {
  return { customerPhone: customer.phone, ...(customer.customerProfileId ? { customerProfileId: customer.customerProfileId } : {}) };
}
export async function findLoyaltyCustomer(tx: any, storeId: string, identity: LoyaltyIdentity, lock = false, userId?: string) {
  const query = tx.select().from(loyaltyCustomers)
    .where(and(eq(loyaltyCustomers.storeId, storeId), userId ? eq(loyaltyCustomers.userId, userId) : undefined, loyaltyIdentityWhere(identity))).limit(2);
  const rows = lock ? await query.for("update") : await query;
  if (rows.length > 1) throw new TRPCError({ code: "CONFLICT", message: "حساب الهاتف التاريخي ملتبس؛ لا يمكن اختيار رصيد تلقائياً" });
  const customer = rows[0];
  if (customer && (customer.storeId !== storeId || (customer.customerProfileId || null) !== (identity.customerProfileId || null))) {
    throw new TRPCError({ code: "CONFLICT", message: "ملكية نقاط العميل غير متطابقة" });
  }
  return customer || null;
}
/** Call only within a store-serialized transaction; profile lock prevents parallel enrollment. */
export async function enrollLoyaltyCustomer(tx: any, scope: Scope, identity: LoyaltyIdentity & { name?: string }, actorScoped = false) {
  assertCustomerProfileWritable(identity);
  let name = identity.name || null, phone = identity.phone || "";
  if (identity.customerProfileId) {
    if (!customerDirectoryEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل" });
    const [profile] = await tx.select().from(storeCustomers)
      .where(and(eq(storeCustomers.storeId, scope.storeId), eq(storeCustomers.id, identity.customerProfileId))).limit(1).for("update");
    if (!profile || profile.storeId !== scope.storeId || profile.id !== identity.customerProfileId) throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك" });
    name = profile.name; phone = profile.phone || "";
  }
  const existing = await findLoyaltyCustomer(tx, scope.storeId, identity, true, actorScoped ? scope.userId : undefined);
  if (existing) {
    // Preserve legacy contact refresh; never reassign a profile or move its balance.
    const updatedName = identity.customerProfileId ? existing.name : identity.name || existing.name;
    await tx.update(loyaltyCustomers).set({ name: updatedName, lastVisit: new Date() })
      .where(and(eq(loyaltyCustomers.storeId, scope.storeId), eq(loyaltyCustomers.id, existing.id)));
    return { ...existing, name: updatedName };
  }
  if (actorScoped && identity.customerProfileId && await findLoyaltyCustomer(tx, scope.storeId, identity, true)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "حساب الولاء غير موجود ضمن صلاحية المستخدم" });
  }
  await tx.insert(loyaltyCustomers).values({ ...scope, phone, name, ...(identity.customerProfileId ? { customerProfileId: identity.customerProfileId } : {}), totalPoints: 0, lifetimePoints: 0, membershipLevel: "bronze" });
  const customer = await findLoyaltyCustomer(tx, scope.storeId, identity, true, actorScoped ? scope.userId : undefined);
  if (!customer) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إنشاء حساب الولاء" });
  return customer;
}
export async function adjustLoyaltyPoints(tx: any, scope: Scope, identity: LoyaltyIdentity, points: number, deduct: boolean, notes?: string) {
  assertCustomerProfileWritable(identity);
  checkedPoints(points);
  if (points < 1) throw new TRPCError({ code: "BAD_REQUEST", message: "النقاط يجب أن تكون موجبة" });
  const customer = await findLoyaltyCustomer(tx, scope.storeId, identity, true, scope.userId);
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "حساب الولاء غير موجود" });
  if (deduct && customer.totalPoints < points) throw new TRPCError({ code: "BAD_REQUEST", message: "رصيد النقاط غير كافي" });
  const newTotal = checkedPoints(customer.totalPoints + (deduct ? -points : points));
  const newLifetime = checkedPoints(customer.lifetimePoints + (deduct ? 0 : points));
  const newLevel = loyaltyLevel(newLifetime);
  await tx.update(loyaltyCustomers).set(deduct ? { totalPoints: newTotal } : { totalPoints: newTotal, lifetimePoints: newLifetime, membershipLevel: newLevel })
    .where(and(eq(loyaltyCustomers.storeId, scope.storeId), eq(loyaltyCustomers.id, customer.id)));
  await tx.insert(pointsTransactions).values({ ...scope, ...loyaltyAuditIdentity(customer), pointsAdded: deduct ? 0 : points, pointsDeducted: deduct ? points : 0, reason: deduct ? "manual_deduct" : "manual_add", notes: notes || (deduct ? "خصم يدوي" : "إضافة يدوية") });
  return { success: true, newTotal, newLevel };
}
/** Checkout retains its existing store settings selection. Management remains actor-scoped. */
export async function getStoreLoyaltySettings(tx: any, storeId: string) {
  const rows = await tx.select().from(loyaltySettings).where(eq(loyaltySettings.storeId, storeId)).limit(1);
  return rows[0] || null;
}
export async function earnSaleLoyalty(tx: any, scope: Scope, sale: { id: string; invoiceNumber: string; customerProfileId?: string | null; customerPhone?: string | null; customerName: string; totalPriceDinar: number }) {
  const empty = { loyaltyPointsEarned: 0, loyaltyCustomerId: null as number | null, spinEligible: false, discountEligible: false, discountPoints: 0, customerTotalPoints: 0 };
  if (!sale.customerProfileId && !sale.customerPhone) return empty;
  const settings = await getStoreLoyaltySettings(tx, scope.storeId);
  if (!settings?.isActive) return empty;
  const points = checkedPoints(Math.floor(sale.totalPriceDinar / 1000) * (settings.pointsPer1000Iqd || 1));
  const identity = { customerProfileId: sale.customerProfileId, phone: sale.customerPhone || undefined, name: sale.customerName };
  // Existing checkout only enrolled/credited purchases that earned points.
  if (points <= 0) return { ...empty, spinEligible: !sale.customerProfileId && sale.totalPriceDinar >= (settings.minInvoiceForSpin || 25000) };
  const customer = await enrollLoyaltyCustomer(tx, scope, identity);
  const newTotal = checkedPoints(customer.totalPoints + points), newLifetime = checkedPoints(customer.lifetimePoints + points);
  const prior = await tx.select().from(pointsTransactions).where(and(eq(pointsTransactions.storeId, scope.storeId), eq(pointsTransactions.invoiceId, sale.id), eq(pointsTransactions.reason, "purchase"))).limit(1);
  if (prior.length) throw new TRPCError({ code: "CONFLICT", message: "تم احتساب نقاط الفاتورة مسبقاً" });
  await tx.update(loyaltyCustomers).set({ totalPoints: newTotal, lifetimePoints: newLifetime, lastVisit: new Date() })
    .where(and(eq(loyaltyCustomers.storeId, scope.storeId), eq(loyaltyCustomers.id, customer.id)));
  if (points > 0) await tx.insert(pointsTransactions).values({ ...scope, ...loyaltyAuditIdentity(customer), invoiceId: sale.id, pointsAdded: points, pointsDeducted: 0, reason: "purchase", notes: `نقاط من فاتورة ${sale.invoiceNumber}` });
  return { loyaltyPointsEarned: points, loyaltyCustomerId: customer.id as number, spinEligible: !sale.customerProfileId && sale.totalPriceDinar >= settings.minInvoiceForSpin, discountEligible: newTotal >= settings.pointsFor1000Discount, discountPoints: newTotal, customerTotalPoints: newTotal };
}
/** Source sale is already locked. Audit identity, not editable phone, owns reversal. */
export async function reverseSaleLoyalty(tx: any, scope: Scope, sale: any, event: { reason: "return" | "void"; id: string; cumulativeRefunded: number; full: boolean }) {
  assertCustomerProfileWritable(sale);
  if (!sale.customerProfileId && !sale.customerPhone) return;
  const history = await tx.select().from(pointsTransactions).where(and(eq(pointsTransactions.storeId, scope.storeId), eq(pointsTransactions.invoiceId, sale.id)));
  const profileId = sale.customerProfileId || null;
  // Null legacy history is not a wildcard for a profile, even with the same phone.
  const owned = history.filter((row: any) => (row.customerProfileId || null) === profileId);
  if (profileId && history.some((row: any) => (row.customerProfileId || null) !== profileId)) {
    throw new TRPCError({ code: "CONFLICT", message: "سجل نقاط الفاتورة لا يطابق ملكيتها" });
  }
  const sum = (reasons: string[], column: string) => owned.filter((row: any) => reasons.includes(row.reason)).reduce((n: number, row: any) => n + (row[column] || 0), 0);
  const credited = sum(["purchase"], "pointsAdded");
  const reversed = sum(event.reason === "void" ? ["return", "void"] : ["return"], "pointsDeducted");
  const available = Math.max(0, credited - reversed);
  const originalValue = sale.totalPriceDinar || event.cumulativeRefunded;
  // Preserve existing return/void math and zero-clamped total/lifetime policy.
  const deserved = event.full ? credited : Math.min(credited, Math.floor(credited * event.cumulativeRefunded / originalValue));
  const deduct = Math.min(available, Math.max(0, deserved - reversed));
  if (deduct <= 0) return;
  const customer = await findLoyaltyCustomer(tx, scope.storeId, { customerProfileId: profileId, phone: sale.customerPhone || undefined }, true);
  if (!customer && profileId) throw new TRPCError({ code: "CONFLICT", message: "حساب نقاط الملف الأصلي غير موجود؛ تعذر العكس الآمن" });
  if (!customer) return; // Existing orphan legacy audit semantics, no automatic claim.
  await tx.update(loyaltyCustomers).set({ totalPoints: Math.max(0, (customer.totalPoints || 0) - deduct), lifetimePoints: Math.max(0, (customer.lifetimePoints || 0) - deduct) })
    .where(and(eq(loyaltyCustomers.storeId, scope.storeId), eq(loyaltyCustomers.id, customer.id)));
  await tx.insert(pointsTransactions).values({ ...scope, ...loyaltyAuditIdentity(customer), invoiceId: sale.id, pointsAdded: 0, pointsDeducted: deduct,
    reason: event.reason, notes: event.reason === "void" ? `إلغاء نقاط فاتورة ${sale.invoiceNumber}: ${event.id}` : `إلغاء نقاط مرتجع ${event.id}` });
}
