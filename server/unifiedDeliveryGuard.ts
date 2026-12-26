import { and, asc, eq, gt } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { customerNameKey, customerPhoneKey } from "../shared/customerDirectory";
import { schema } from "./db";
import type { Tx } from "./unifiedDirectory";
import { lockStoreFinance } from "./storeFinanceLock";
export async function assertDeliveryDistinct(
  tx: Tx,
  storeId: string,
  input: { name: string; phone?: string | null },
  except?: { id: string; name: string; phone: string | null }
) {
  const name = customerNameKey(input.name),
    phone = customerPhoneKey(input.phone || "");
  if (!storeId || storeId === "default" || !name)
    throw new TRPCError({ code: "BAD_REQUEST" });
  if (!except) await lockStoreFinance(storeId, tx);
  const checkName = !except || name !== customerNameKey(except.name);
  const checkPhone = !except || phone !== customerPhoneKey(except.phone || "");
  if (!checkName && !checkPhone) return;
  const t = schema.deliveryCompanies;
  let after: string | undefined;
  for (;;) {
    const batch: { id: string; name: string; phone: string | null }[] = await tx
      .select({ id: t.id, name: t.name, phone: t.phone })
      .from(t)
      .where(and(eq(t.storeId, storeId), after ? gt(t.id, after) : undefined))
      .orderBy(asc(t.id))
      .limit(250)
      .for("update");
    if (
      batch.some(
        s =>
          s.id !== except?.id && ((checkName && customerNameKey(s.name) === name) ||
          (checkPhone && phone && customerPhoneKey(s.phone || "") === phone))
      )
    )
      throw new TRPCError({
        code: "CONFLICT",
        message: "توجد شركة مشابهة. راجع الشركات الحالية قبل إنشاء ملف آخر.",
      });
    if (batch.length < 250) return;
    after = batch[batch.length - 1].id;
  }
}

export async function assertDeliveryUpdate(
  tx: Tx, storeId: string, id: string, data: { name?: string; phone?: string }
) {
  await lockStoreFinance(storeId, tx);
  const t = schema.deliveryCompanies;
  const [old] = await tx.select({ id: t.id, name: t.name, phone: t.phone })
    .from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1).for("update");
  if (!old || old.id !== id) throw new TRPCError({ code: "NOT_FOUND" });
  await assertDeliveryDistinct(tx, storeId, {
    name: data.name ?? old.name, phone: data.phone ?? old.phone,
  }, old);
}
