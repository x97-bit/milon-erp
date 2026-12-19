import { TRPCError } from "@trpc/server";
import { and, eq, or } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerNameKey, customerPhoneKey } from "../shared/customerDirectory";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";
import {
  lockCustomerSaleIdentity,
  type CustomerSaleIdentity,
} from "./customerSaleIdentity";
import { findAndLockAutomaticReceivableDebtAccount } from "./debtAccountLedger";
import type { schema } from "./db";

export async function lockRepairIdentity(
  tx: any,
  storeId: string,
  input: CustomerSaleIdentity,
) {
  if (
    input.customerProfileId &&
    (!customerWorkflowEnabled() || !customerDirectoryWritesEnabled())
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "ربط الصيانة بملف الزبون غير متاح حالياً",
    });
  }
  const identity = await lockCustomerSaleIdentity(tx, storeId, input);
  return {
    customerName: identity.customerName,
    customerPhone: identity.customerPhone || null,
    customerProfileId: identity.customerProfileId || null,
  };
}

/** Serialize with POS and grouped delivery. An explicit ID is a confirmation, not an override. */
export async function resolveRepairProfileDebt(
  tx: any,
  storeId: string,
  profileId: string,
  explicitDebtId?: string | null,
): Promise<typeof schema.debts.$inferSelect | null> {
  if (!profileId?.trim())
    throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف الزبون" });
  const source = await lockRepairIdentity(tx, storeId, {
    customerProfileId: profileId,
    customerName: "",
  });
  const account = await findAndLockAutomaticReceivableDebtAccount(tx, {
    storeId,
    source,
  });
  if (
    (explicitDebtId != null && explicitDebtId !== account?.id) ||
    (account &&
      (account.storeId !== storeId ||
        account.customerProfileId !== profileId ||
        account.direction !== "receivable" ||
        account.currency !== "IQD" ||
        !["active", "overdue", "paid"].includes(account.status)))
  ) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "حساب الدين لا يطابق ملف زبون الصيانة وحساب الدينار",
    });
  }
  return account;
}

/** Never create a parallel guest debt on a possible directory collision. No inferred ownership. */
export async function assertNewUnassignedRepairDebt(
  tx: any,
  storeId: string,
  source: CustomerSaleIdentity,
) {
  if (!customerWorkflowEnabled()) return;
  if (!customerDirectoryWritesEnabled())
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "تعذر التحقق من ملف الزبون في الوضع الآمن",
    });
  const phone = customerPhoneKey(source.customerPhone || "");
  const [possible] = await tx
    .select({ id: storeCustomers.id })
    .from(storeCustomers)
    .where(
      and(
        eq(storeCustomers.storeId, storeId),
        or(
          eq(storeCustomers.nameKey, customerNameKey(source.customerName)),
          phone ? eq(storeCustomers.phoneKey, phone) : undefined,
        ),
      ),
    )
    .limit(1)
    .for("update");
  if (possible)
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "يوجد ملف زبون محتمل. اختر الملف الصحيح للصيانة قبل تسجيل دين جديد.",
    });
}
