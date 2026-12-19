import { TRPCError } from "@trpc/server";
import { eq, and } from "drizzle-orm";
import { db, schema } from "./db";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { lockStoreFinance } from "./storeFinanceLock";

export type FinanceTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Caller must hold the store lock. ANY managed request, including a terminal
 * receipt, fences old positive commands: their payload has no operation key and
 * cannot distinguish a retry from a deliberate new financial operation. */
export async function assertNoManagedRenewalRequest(tx: FinanceTx, storeId: string): Promise<void> {
  if (!renewalRequestsEnabled()) return;
  const [request] = await tx.select({ id: schema.renewalRequests.id })
    .from(schema.renewalRequests).where(eq(schema.renewalRequests.storeId, storeId))
    .limit(1).for("update");
  if (request) throw new TRPCError({
    code: "CONFLICT",
    message: "لهذا المتجر طلب تفعيل أو تجديد متتبّع. استخدم قرار التنفيذ داخل الطلب؛ التصحيح أو التمديد المنفصل بعد إغلاقه يحتاج عملية إدارية مستقلة معتمدة، وليس إعادة هذا النداء القديم.",
  });
}

export async function lockLegacyRenewalStore(tx: FinanceTx, storeId: string): Promise<void> {
  await lockStoreFinance(storeId, tx);
  const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores)
    .where(eq(schema.stores.id, storeId)).limit(1).for("update");
  if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
}

/** Only called in a feature-ON branch. Freeze history and the legacy mutation
 * commit or roll back together; store -> request is the shared lock order. */
export async function legacyStoreTransaction<T>(
  storeId: string,
  mode: "positive" | "negative" | "metadata",
  actorId: string,
  mutate: (tx: FinanceTx, now: Date) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await lockLegacyRenewalStore(tx, storeId);
    const now = new Date();
    if (mode === "positive") await assertNoManagedRenewalRequest(tx, storeId);
    if (mode === "negative") {
      const { rerouteRenewalOnFreeze } = await import("./renewalRequestDomainFreeze");
      await rerouteRenewalOnFreeze(tx, storeId, actorId, now);
    }
    return mutate(tx, now);
  });
}

/** The first lookup is ONLY a locator, not authorization or authoritative state.
 * Re-read the subscription under the store lock before deciding or mutating it. */
export async function legacySubscriptionTransaction<T>(
  subscriptionId: string,
  mode: "positive" | "negative" | "metadata" | ((sub: typeof schema.subscriptions.$inferSelect) => "positive" | "negative" | "metadata"),
  actorId: string,
  mutate: (tx: FinanceTx, sub: typeof schema.subscriptions.$inferSelect, now: Date) => Promise<T>,
): Promise<T> {
  const [locator] = await db.select({ storeId: schema.subscriptions.storeId })
    .from(schema.subscriptions).where(eq(schema.subscriptions.id, subscriptionId)).limit(1);
  if (!locator) throw new TRPCError({ code: "NOT_FOUND", message: "الاشتراك غير موجود" });
  return legacyStoreTransaction(locator.storeId, "metadata", actorId, async (tx, now) => {
    // Lock request rows before the subscription, matching domain order even
    // when the operation classification needs the subscription's current date.
    await tx.select({ id: schema.renewalRequests.id }).from(schema.renewalRequests)
      .where(eq(schema.renewalRequests.storeId, locator.storeId)).for("update");
    const [sub] = await tx.select().from(schema.subscriptions)
      .where(and(eq(schema.subscriptions.id, subscriptionId), eq(schema.subscriptions.storeId, locator.storeId)))
      .limit(1).for("update");
    if (!sub) throw new TRPCError({ code: "CONFLICT", message: "تغير الاشتراك؛ حدّث الصفحة" });
    const operation = typeof mode === "function" ? mode(sub) : mode;
    if (operation === "positive") await assertNoManagedRenewalRequest(tx, locator.storeId);
    if (operation === "negative") {
      const { rerouteRenewalOnFreeze } = await import("./renewalRequestDomainFreeze");
      await rerouteRenewalOnFreeze(tx, locator.storeId, actorId, now);
    }
    return mutate(tx, sub, now);
  });
}
