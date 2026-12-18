import { TRPCError } from "@trpc/server";
import { eq, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { users, stores, auditLog } from "../drizzle/schema";
import { isPinnedPlatformOwner, platformAccountGuardsEnabled } from "./platformIdentity";
import { assertUserDeletionRetention } from "./deletionRetention";

type AccountActor = { userId: string };
export type AccountChange = { role?: string; isActive?: boolean; username?: string; email?: string | null; storeId?: string; password?: string; delete?: boolean };
/** Keep existing admin authority. The new guard is independently OFF until approval.
 * Lock the same ordered admin set for all identity changes; two concurrent demotions
 * cannot both decide that another admin will remain active. Audit and write are atomic.
 */
export async function guardedPlatformAccountChange<T>(database: any, actor: AccountActor, targetId: string, change: AccountChange,
  reason: string, write: (tx: any) => Promise<T>): Promise<T> {
  // Ownership is structural, not a platform feature flag. Changing a password,
  // suspending access, and ordinary profile edits are not ownership transfers.
  const checkBinding = change.storeId !== undefined || change.role !== undefined;
  if (!platformAccountGuardsEnabled() && !change.delete && !checkBinding) return write(database);
  return database.transaction(async (tx: any) => {
    if (platformAccountGuardsEnabled() && change.delete && isPinnedPlatformOwner(targetId)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "PINNED_PLATFORM_OWNER_PROTECTED" });
    }
    // Teardown always checks retained evidence, even after optional features are switched OFF.
    // Take the existing domain store lock before account locks, matching retained-record writers.
    if (change.delete) await assertUserDeletionRetention(tx, targetId);
    if (checkBinding) {
      const [locator] = await tx.select({ storeId: users.storeId, id: users.openId })
        .from(users).where(eq(users.openId, targetId)).limit(1);
      if (!locator || locator.id !== targetId) throw new TRPCError({ code: "NOT_FOUND", message: "ACCOUNT_NOT_FOUND" });
      // Store first, then account. A moved target must be looked up anew, never
      // validated against an unrelated store from an earlier snapshot.
      const [store] = await tx.select({ owner: stores.ownerOpenId }).from(stores)
        .where(eq(stores.id, locator.storeId)).limit(1).for("update");
      const [current] = await tx.select({ storeId: users.storeId, id: users.openId }).from(users)
        .where(eq(users.openId, targetId)).limit(1).for("update");
      if (!current || current.id !== targetId || current.storeId !== locator.storeId)
        throw new TRPCError({ code: "CONFLICT", message: "تغير ارتباط الحساب بالمتجر. أعد تحميل البيانات." });
      if (store?.owner === targetId && ((change.storeId !== undefined && change.storeId !== current.storeId) ||
          (change.role !== undefined && change.role !== "store_admin")))
        throw new TRPCError({ code: "CONFLICT", message: "هذا الحساب هو مالك المتجر. لا يمكن نقل ملكيته أو تغيير دوره من تعديل المستخدم العادي." });
    }
    if (!platformAccountGuardsEnabled()) return write(tx);
    const locked = await tx.select().from(users).where(or(eq(users.role, "admin"), eq(users.openId, targetId)))
      .orderBy(users.openId).for("update");
    const target = locked.find((row: any) => row.openId === targetId);
    if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "ACCOUNT_NOT_FOUND" });
    const denied = (message: string) => { throw new TRPCError({ code: "FORBIDDEN", message }); };
    if (isPinnedPlatformOwner(targetId)) {
      if (change.delete || change.isActive === false || (change.role !== undefined && change.role !== target.role) ||
          (change.username !== undefined && change.username !== target.username) || (change.email !== undefined && change.email !== target.email) ||
          (change.storeId !== undefined && change.storeId !== target.storeId) || (change.password !== undefined && actor.userId !== targetId)) {
        denied("PINNED_PLATFORM_OWNER_PROTECTED");
      }
    }
    if (target.role === "admin" && target.isActive === true &&
        (change.delete || change.isActive === false || (change.role !== undefined && change.role !== "admin")) &&
        locked.filter((row: any) => row.role === "admin" && row.isActive === true).length <= 1) denied("LAST_ACTIVE_PLATFORM_ADMIN");
    if (!reason.trim() || reason.length > 1000) throw new TRPCError({ code: "BAD_REQUEST", message: "SECURITY_CHANGE_REASON_REQUIRED" });
    const result = await write(tx);
    await tx.insert(auditLog).values({ id: nanoid(), userId: actor.userId, resource: "users", resourceId: targetId,
      action: "platform_account_security_change", details: JSON.stringify({ actor: actor.userId, reason, fields: Object.keys(change),
        previousRole: target.role, nextRole: change.role ?? target.role, previousActive: target.isActive, nextActive: change.isActive ?? target.isActive }), createdAt: new Date() });
    return result;
  });
}

/** Store deletion also deletes accounts. Lock the same admin set before the graph starts. */
export async function assertPlatformStoreAccountDeletion(tx: { execute: (query: any) => Promise<unknown> }, storeId: string) {
  if (!platformAccountGuardsEnabled()) return;
  const { sql } = await import("drizzle-orm");
  const result: any = await tx.execute(sql`SELECT openId, role, is_active, store_id FROM users WHERE role = 'admin' OR store_id = ${storeId} ORDER BY openId FOR UPDATE`);
  const rows: any[] = Array.isArray(result?.[0]) ? result[0] : result;
  if (rows.some(row => row.store_id === storeId && isPinnedPlatformOwner(row.openId))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "PINNED_PLATFORM_OWNER_PROTECTED" });
  }
  const activeAdmins = rows.filter(row => row.role === "admin" && Boolean(row.is_active));
  if (activeAdmins.length && activeAdmins.every(row => row.store_id === storeId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
  }
}
