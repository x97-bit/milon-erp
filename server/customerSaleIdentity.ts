import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { normalizeDebtCustomerName, normalizeDebtCustomerPhone } from "../shared/debtAccountIdentity";
import { customerDirectoryDegraded, customerDirectoryWritesEnabled } from "./customerProfileGate";

export type CustomerSaleIdentity = {
  customerProfileId?: string | null;
  customerName: string;
  customerPhone?: string | null;
};

/** No-profile clients remain legacy-owned in every mode; never infer a profile. */
export function assertCustomerSaleRollout(input: { customerProfileId?: string | null; saleType?: string }) {
  if (!customerDirectoryWritesEnabled()) {
    if (input.customerProfileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل؛ لا يمكن ربط الفاتورة بملف عميل" });
  }
}

/** Degraded mode keeps posted profile records readable but immutable. */
export function assertCustomerProfileWritable(record: { customerProfileId?: string | null }) {
  if (record.customerProfileId && customerDirectoryDegraded()) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "سجلات ملفات العملاء للقراءة فقط أثناء الوضع الآمن؛ أعد تفعيل الإصدار الواعي بالهوية قبل تعديلها" });
  }
}

/** Old clients cannot mutate a profile debtor by supplying only an account ID. */
export function assertDebtProfileSelection(record: { customerProfileId?: string | null }, requestedProfile?: string | null) {
  assertCustomerProfileWritable(record);
  if ((record.customerProfileId || null) !== (requestedProfile || null)) {
    throw new TRPCError({ code: "CONFLICT", message: "يجب تأكيد ملف العميل المطابق لحساب الدين؛ لا يمكن الكتابة بهوية قديمة إلى ملف محفوظ" });
  }
}

/** Only use a real transaction executor. Profile row serializes account discovery + creation. */
export async function lockCustomerSaleIdentity(tx: any, storeId: string, input: CustomerSaleIdentity): Promise<CustomerSaleIdentity> {
  if (!input.customerProfileId) return input;
  assertCustomerSaleRollout(input);
  const [profile] = await tx.select({ id: storeCustomers.id, storeId: storeCustomers.storeId, name: storeCustomers.name, phone: storeCustomers.phone })
    .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, input.customerProfileId))).limit(1).for("update");
  // Missing, foreign, or stale IDs share one non-disclosing error.
  if (!profile || profile.storeId !== storeId || profile.id !== input.customerProfileId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك؛ أعد اختياره" });
  }
  const name = String(profile.name || "");
  const phone = profile.phone || null;
  if (!name.trim() || (phone && phone.length > 20)) {
    throw new TRPCError({ code: "CONFLICT", message: "بيانات ملف العميل غير متوافقة مع الفاتورة؛ راجع الاسم وطول الهاتف" });
  }
  if ((input.customerName.trim() && normalizeDebtCustomerName(input.customerName) !== normalizeDebtCustomerName(name)) ||
      (input.customerPhone?.trim() && normalizeDebtCustomerPhone(input.customerPhone) !== normalizeDebtCustomerPhone(phone))) {
    throw new TRPCError({ code: "CONFLICT", message: "بيانات العميل لا تطابق الملف المحفوظ؛ أعد اختيار العميل" });
  }
  return { customerProfileId: profile.id, customerName: name, customerPhone: phone };
}

/** Posted snapshots cannot be relabelled to a different person/profile via sale or debt edits. */
export function assertProfileSnapshotUnchanged(existing: CustomerSaleIdentity, requested: Partial<CustomerSaleIdentity>) {
  assertCustomerProfileWritable(existing);
  const previousProfile = existing.customerProfileId || null;
  if (requested.customerProfileId !== undefined && (requested.customerProfileId || null) !== previousProfile) {
    throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تغيير ملف العميل المرتبط بسجل مالي معتمد" });
  }
  if (!previousProfile) return;
  if ((requested.customerName !== undefined && requested.customerName !== existing.customerName) ||
      (requested.customerPhone !== undefined && (requested.customerPhone || null) !== (existing.customerPhone || null))) {
    throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل هوية العميل في سجل مرتبط بملف محفوظ" });
  }
}

/** Null is legacy ownership, never a wildcard for a saved profile. */
export function assertSaleDebtProfileLink(sale: { customerProfileId?: string | null }, debt: { customerProfileId?: string | null }) {
  if ((sale.customerProfileId || null) !== (debt.customerProfileId || null)) {
    throw new TRPCError({ code: "CONFLICT", message: "ملف الفاتورة لا يطابق حساب الدين المرتبط؛ تعذرت التسوية بأمان" });
  }
}
