/**
 * Super Admin Router
 * 
 * Provides full system-wide management capabilities:
 * - Overview dashboard with KPIs
 * - Store management (list, details, enable/disable)
 * - User management across all stores
 * - Subscription management
 * - Audit log viewer
 * - Usage statistics per store
 * 
 * All procedures use superAdminProcedure (requires super_admin or root role)
 */
import { z } from "zod";
import { superAdminHomeProcedures } from "./superAdminHomeProcedures";
import { subscriptionPlanReadProcedures } from "./subscriptionPlanReads";
import { auditB4Procedures } from "./auditReadB4";
import { auditActionB4Procedures } from "./auditActionStateB4";
import { superAdminDecisionProcedures } from "./superAdminDecisionReads";
import { planApprovalV2Enabled } from "./platformFinance";
import net from "node:net";
import { TRPCError } from "@trpc/server";
import { router, superAdminProcedure, clearPrincipalCache } from "./trpc";
import { platformFinanceRoutes } from "./platformFinanceRoutes";
import { guardLegacyPlan, guardLegacySettlement } from "./platformFinance";
import { db, queryCache } from "./db";
import { logAuditEvent, revokePrincipalSessions } from "./auth";
import { getTrustedClientIp } from "./clientAddress";
import { blockIP, getBlockedIPs, rescanRecordedRequest, unblockIP } from "./middleware/security";
import {
  AUDIT_CATEGORIES,
  SECURITY_ACTIONS,
  actionsForCategory,
  classifySeverity,
  parseDetailsObject,
  parseUserAgent,
} from "../shared/securityEventInsight";
import {
  stores,
  users,
  storeMembers,
  subscriptions,
  auditLog,
  sales,
  saleItems,
  inventory,
  suppliers,
  maintenance,
  expenses,
  agents,
  agentCommissions,
  agentNotifications,
  subscriptionPlans,
  subscriptionPlanRevisions,
} from "../drizzle/schema";
import { eq, desc, sql, and, gte, lt, lte, like, count, sum, inArray, isNull } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { businessDate, addBusinessDays, businessDayStartUtc, businessDayEndUtcExclusive } from "../shared/businessDate";
import { guardedPlatformAccountChange } from "./platformAccountGuard";

// Notification helper
async function notifyOwner({ title, content }: { title: string; content: string }): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!forgeBaseUrl || !forgeKey) return false;
  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}
import { nanoid } from "nanoid";
import { newPasswordSchema, newOwnerPasswordSchema } from "../shared/passwordPolicy";
import { quoteApprovedAgentSubscription } from "./agentSubscriptionPlans";
import { backupMonitoringProcedures } from "./backupMonitoringRouter";
import { hardDeleteStoreData } from "./storeHardDelete";
import { lockStoreFinance } from "./storeFinanceLock";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { adjustedSubscriptionEndDate, createUnmanagedAdminSubscription, mutateLegacyAdminSubscription } from "./renewalRequestFinanceLegacyAdmin";
import { assertNoManagedRenewalRequest, legacyStoreTransaction } from "./renewalRequestFinanceFence";
import { addMonths } from "./subscriptionEffective";
import { storeReadProcedures } from "./superAdminStores";
import { superAdminAgentsReadProcedures } from "./superAdminAgentsReadProcedures";
import { usageInput, readUsagePage, readUsageDetails } from "./superAdminUsage";

async function invalidateStoreAccess(storeId: string) {
  await Promise.all([
    clearPrincipalCache(),
    queryCache.invalidate(`sub:${storeId}`),
  ]);
}

// Deletion has already committed when cache invalidation runs. A cache outage must not turn a
// completed data operation into a reported deletion failure, or stop invalidation of later targets.
async function invalidateDeletedStoreAccess(storeId: string) {
  try {
    await invalidateStoreAccess(storeId);
  } catch {
    console.warn("Store deletion committed, but access cache invalidation failed");
  }
}

function storeDeletionAudit(storeId: string, actor: { userId: string; name?: string | null }, hardDelete: boolean) {
  return {
    id: nanoid(),
    storeId: "system",
    userId: actor.userId,
    action: hardDelete ? "store_permanently_deleted" : "store_deactivated",
    resource: "stores",
    resourceId: storeId,
    details: JSON.stringify({ deletedBy: actor.name, hardDelete }),
    createdAt: new Date(),
  };
}

function subscriptionPlanSnapshot(plan: {
  planKey: string;
  name: string;
  status: string;
  annualAmountIQD: number;
  maxUsers: number;
  maxProducts: number;
  maxMonthlySales: number;
  storageQuotaMB: number;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
}) {
  return JSON.stringify({
    planKey: plan.planKey,
    name: plan.name,
    status: plan.status,
    annualAmountIQD: plan.annualAmountIQD,
    maxUsers: plan.maxUsers,
    maxProducts: plan.maxProducts,
    maxMonthlySales: plan.maxMonthlySales,
    storageQuotaMB: plan.storageQuotaMB,
    effectiveFrom: plan.effectiveFrom.toISOString(),
    effectiveUntil: plan.effectiveUntil?.toISOString() ?? null,
  });
}

// ==================== SECURITY LOG HELPERS ====================
const SUMMARY_RESCAN_LIMIT = 2000;
const THREAT_ACTION_SET = new Set(["security_blocked", "scanner_blocked", "ddos_blocked", "possible_exfiltration", "ip_auto_blocked"]);

export type SecuritySummary = {
  startDate: string;
  endDate: string | null;
  defaultedStart: boolean;
  /** Anonymous rejections the current rules still reject: scanners, probes. */
  attacks: number;
  /** Rejected requests from signed-in users (usually odd input, not attackers). */
  userRejected: number;
  /** Recorded by an older rule; today's filter accepts the same request. */
  falsePositives: number;
  signinFailures: number;
  signinSuccesses: number;
  adminActions: number;
  /** True when the false-positive re-check covered only the newest rows. */
  rescanPartial: boolean;
};

export function buildSecuritySummary(
  rows: Array<{ action: string; signedIn: number | string; count: number | string }>,
  blockedSample: Array<{ userId: string | null; details: string | null }>,
  range: { startDate: string; endDate: string | null; defaultedStart: boolean },
): SecuritySummary {
  let anonymousThreats = 0;
  let signedInThreats = 0;
  let signinFailures = 0;
  let signinSuccesses = 0;
  let adminActions = 0;
  let blockedTotal = 0;
  for (const row of rows) {
    const n = Number(row.count) || 0;
    const signedIn = Number(row.signedIn) === 1;
    if (row.action === "security_blocked") blockedTotal += n;
    if (THREAT_ACTION_SET.has(row.action)) {
      // A scanner user-agent is an attack signal even with a session.
      if (signedIn && row.action !== "scanner_blocked") signedInThreats += n;
      else anonymousThreats += n;
    } else if (row.action === "login_failed" || row.action === "login_rate_limited") signinFailures += n;
    else if (row.action === "login_success") signinSuccesses += n;
    else if (row.action === "ip_manual_blocked" || row.action === "ip_unblocked" || row.action === "sessions_revoked") adminActions += n;
  }
  let anonymousFalse = 0;
  let signedInFalse = 0;
  for (const row of blockedSample) {
    const details = parseDetailsObject(row.details);
    if (rescanRecordedRequest(details) !== "now_allowed") continue;
    if (row.userId || details.signedIn === true) signedInFalse++;
    else anonymousFalse++;
  }
  return {
    ...range,
    attacks: Math.max(0, anonymousThreats - anonymousFalse),
    userRejected: Math.max(0, signedInThreats - signedInFalse),
    falsePositives: anonymousFalse + signedInFalse,
    signinFailures,
    signinSuccesses,
    adminActions,
    rescanPartial: blockedTotal > blockedSample.length,
  };
}

function emptyAuditPage(page: number, limit: number) {
  return {
    logs: [] as any[],
    total: 0,
    page,
    limit,
    actions: [] as string[],
    summary: null as SecuritySummary | null,
  };
}

/** Canonical form of a single client address, or "" when it is not one. */
export function normalizeBlockableIp(value: string | null | undefined): string {
  let v = String(value ?? "").trim();
  if (v.toLowerCase().startsWith("::ffff:") && net.isIPv4(v.slice(7))) v = v.slice(7);
  return net.isIP(v) ? v.toLowerCase() : "";
}

/** Loopback, private, link-local and unspecified addresses are never blocked from the panel. */
export function isNonPublicIp(ip: string): boolean {
  const list = new net.BlockList();
  list.addSubnet("0.0.0.0", 8, "ipv4");
  list.addSubnet("10.0.0.0", 8, "ipv4");
  list.addSubnet("100.64.0.0", 10, "ipv4");
  list.addSubnet("127.0.0.0", 8, "ipv4");
  list.addSubnet("169.254.0.0", 16, "ipv4");
  list.addSubnet("172.16.0.0", 12, "ipv4");
  list.addSubnet("192.168.0.0", 16, "ipv4");
  list.addAddress("::", "ipv6");
  list.addAddress("::1", "ipv6");
  list.addSubnet("fc00::", 7, "ipv6");
  list.addSubnet("fe80::", 10, "ipv6");
  return list.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");
}

export const superAdminRouter = router({
  finance: platformFinanceRoutes,
  ...superAdminDecisionProcedures(db, superAdminProcedure, planApprovalV2Enabled),
  // ==================== OVERVIEW ====================
  overview: superAdminHomeProcedures.overview,

  // ==================== BACKUP MONITORING ====================
  ...backupMonitoringProcedures,

  // ==================== SALES TREND ====================
  salesTrend: superAdminHomeProcedures.salesTrend,

  // ==================== STORES ====================
  ...storeReadProcedures,

  updateStoreStatus: superAdminProcedure
    .input(
      z.object({
        storeId: z.string(),
        isActive: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        // Toggling the administrative store flag does not create a subscription
        // or extend a date. A prior disable already sent open work to admin review.
        await legacyStoreTransaction(input.storeId, input.isActive ? "metadata" : "negative", ctx.user.userId, async (tx, now) => {
          await tx.update(stores).set({ isActive: input.isActive, updatedAt: now }).where(eq(stores.id, input.storeId));
          await tx.insert(auditLog).values({ id: nanoid(), storeId: input.storeId, userId: ctx.user.userId,
            action: input.isActive ? "store_enabled" : "store_disabled", resource: "stores", resourceId: input.storeId,
            details: JSON.stringify({ changedBy: ctx.user.name }), createdAt: now });
        });
        await invalidateStoreAccess(input.storeId);
        return { success: true };
      }
      await db
        .update(stores)
        .set({
          isActive: input.isActive,
          updatedAt: new Date(),
        })
        .where(eq(stores.id, input.storeId));
      await invalidateStoreAccess(input.storeId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: input.isActive ? "store_enabled" : "store_disabled",
        resource: "stores",
        resourceId: input.storeId,
        details: JSON.stringify({ changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== USERS ====================
  listAllUsers: superAdminProcedure
    .input(
      z.object({
        search: z.string().optional(),
        role: z.string().optional(),
        storeId: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(20),
      }).optional()
    )
    .query(async ({ input }) => {
      const { search, role, storeId, page, limit } = input || { search: undefined, role: undefined, storeId: undefined, page: 1, limit: 20 };
      const offset = ((page || 1) - 1) * (limit || 20);

      let conditions: any[] = [];
      if (role) conditions.push(eq(users.role, role));
      if (storeId) conditions.push(eq(users.storeId, storeId));
      if (search) conditions.push(like(users.username, `%${search}%`));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const usersList = await db
        .select({
          id: users.id,
          openId: users.openId,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          storeId: users.storeId,
          isActive: users.isActive,
          lastLogin: users.lastLogin,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(whereClause)
        .orderBy(desc(users.createdAt))
        .limit(limit || 20)
        .offset(offset);

      // Enrich with store name
      const usersWithStore = await Promise.all(
        usersList.map(async (user) => {
          if (user.storeId) {
            const store = await db
              .select({ name: stores.name })
              .from(stores)
              .where(eq(stores.id, user.storeId))
              .limit(1);
            return { ...user, storeName: store[0]?.name || "Unknown" };
          }
          return { ...user, storeName: "No Store" };
        })
      );

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(users)
        .where(whereClause);

      return {
        users: usersWithStore,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 20,
      };
    }),

  updateUserRole: superAdminProcedure
    .input(
      z.object({
        userId: z.string(),
        role: z.enum(["admin", "store_admin", "user"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await guardedPlatformAccountChange(db, ctx.user, input.userId, { role: input.role }, "super_admin_role_change", async tx => {
      await tx
        .update(users)
        .set({
          role: input.role,
          updatedAt: new Date(),
        })
        .where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_role_changed",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ newRole: input.role, changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== SUBSCRIPTIONS ====================
  listSubscriptions: superAdminProcedure
    .input(
      z.object({
        status: z.string().optional(),
        plan: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(20),
      }).optional()
    )
    .query(async ({ input }) => {
      const { status, plan, page, limit } = input || { status: undefined, plan: undefined, page: 1, limit: 20 };
      const offset = ((page || 1) - 1) * (limit || 20);

      let conditions: any[] = [];
      if (status) conditions.push(eq(subscriptions.status, status));
      if (plan) conditions.push(eq(subscriptions.plan, plan));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const subsList = await db
        .select()
        .from(subscriptions)
        .where(whereClause)
        .orderBy(desc(subscriptions.createdAt))
        .limit(limit || 20)
        .offset(offset);

      // Enrich with store name
      const subsWithStore = await Promise.all(
        subsList.map(async (sub) => {
          const store = await db
            .select({ name: stores.name })
            .from(stores)
            .where(eq(stores.id, sub.storeId))
            .limit(1);
          return { ...sub, storeName: store[0]?.name || "Unknown" };
        })
      );

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(subscriptions)
        .where(whereClause);

      return {
        subscriptions: subsWithStore,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 20,
      };
    }),

  createSubscription: superAdminProcedure
    .input(z.object({
      storeId: z.string().min(1),
      plan: z.literal("basic").default("basic"),
      months: z.number().int().min(1).max(12).default(12),
      paymentMethod: z.string().max(50).optional(),
      notes: z.string().max(1_000).optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await createUnmanagedAdminSubscription(input, ctx.user);
        await queryCache.invalidate(`sub:${input.storeId}`);
        return result;
      }
      const id = nanoid();
      const now = new Date();
      const quote = await quoteApprovedAgentSubscription(input.plan, input.months);
      const endDate = addMonths(now, input.months);

      await db.insert(subscriptions).values({
        id,
        storeId: input.storeId,
        plan: input.plan,
        status: "active",
        startDate: now,
        endDate,
        maxUsers: quote.maxUsers,
        maxProducts: quote.maxProducts,
        maxMonthlySales: quote.maxMonthlySales,
        storageQuotaMB: quote.storageQuotaMB,
        amount: quote.amountIQD.toString(),
        currency: "IQD",
        paymentMethod: input.paymentMethod || null,
        notes: input.notes ? `${input.notes} — تسعير الخطة الخادمي المعتمد` : "تسعير الخطة الخادمي المعتمد",
        createdAt: now,
        updatedAt: now,
      });

      // A new subscription must immediately replace a cached expired/no-row entitlement.
      await queryCache.invalidate(`sub:${input.storeId}`);
      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "subscription_created",
        resource: "subscriptions",
        resourceId: id,
        details: JSON.stringify({ plan: input.plan, createdBy: ctx.user.name }),
        createdAt: now,
      });

      return { id, success: true };
    }),

  updateSubscription: superAdminProcedure
    .input(z.object({
      id: z.string().min(1),
      status: z.enum(["active", "expired", "suspended", "cancelled"]).optional(),
      paymentMethod: z.string().max(50).optional(),
      notes: z.string().max(1_000).optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "update", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true };
      }
      const updateData: any = { updatedAt: new Date() };
      if (input.status !== undefined) updateData.status = input.status;
      if (input.paymentMethod !== undefined) updateData.paymentMethod = input.paymentMethod;
      if (input.notes !== undefined) updateData.notes = input.notes;

      await db
        .update(subscriptions)
        .set(updateData)
        .where(eq(subscriptions.id, input.id));

      // A freeze, cancellation or reactivation must apply on the store's next request, not after the
      // cached subscription row expires (same invalidation as extend / set end date).
      const [changed] = await db.select({ storeId: subscriptions.storeId }).from(subscriptions)
        .where(eq(subscriptions.id, input.id)).limit(1);
      if (changed?.storeId) await invalidateStoreAccess(changed.storeId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "subscription_updated",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Extend or reduce subscription duration by days
  adjustSubscriptionDuration: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        days: z.number(), // positive = extend, negative = reduce
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "adjust", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true, newEndDate: result.newEndDate! };
      }
      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (!sub) throw new Error("الاشتراك غير موجود");

      const currentEnd = sub.endDate ? new Date(sub.endDate) : new Date();
      const newEnd = adjustedSubscriptionEndDate(currentEnd, input.days);

      // If extending and subscription was expired, reactivate it
      const now = new Date();
      const shouldReactivate = input.days > 0 && newEnd > now && sub.status === "expired";

      const updateData: any = { endDate: newEnd, updatedAt: new Date() };
      if (shouldReactivate) updateData.status = "active";

      await db.update(subscriptions).set(updateData).where(eq(subscriptions.id, input.id));

      // If reactivating, also reactivate the store
      if (shouldReactivate) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub.storeId));
      }
      await invalidateStoreAccess(sub.storeId);

      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub.storeId,
        userId: ctx.user.userId,
        action: input.days > 0 ? "subscription_extended" : "subscription_reduced",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({
          days: input.days,
          previousEnd: currentEnd.toISOString(),
          newEnd: newEnd.toISOString(),
          reason: input.reason,
          changedBy: ctx.user.name,
        }),
        createdAt: new Date(),
      });

      return { success: true, newEndDate: newEnd.toISOString() };
    }),

  // Set subscription end date directly
  setSubscriptionEndDate: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        endDate: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "endDate", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true, newEndDate: result.newEndDate! };
      }
      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (!sub) throw new Error("الاشتراك غير موجود");

      const newEnd = new Date(input.endDate);
      const now = new Date();
      const shouldReactivate = newEnd > now && (sub.status === "expired" || sub.status === "cancelled");

      const updateData: any = { endDate: newEnd, updatedAt: new Date() };
      if (shouldReactivate) updateData.status = "active";

      await db.update(subscriptions).set(updateData).where(eq(subscriptions.id, input.id));

      if (shouldReactivate) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub.storeId));
      }
      await invalidateStoreAccess(sub.storeId);

      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub.storeId,
        userId: ctx.user.userId,
        action: "subscription_end_date_set",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({
          previousEnd: sub.endDate ? new Date(sub.endDate).toISOString() : null,
          newEnd: newEnd.toISOString(),
          reason: input.reason,
          changedBy: ctx.user.name,
        }),
        createdAt: new Date(),
      });

      return { success: true, newEndDate: newEnd.toISOString() };
    }),

  freezeSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "freeze", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true };
      }
      await db
        .update(subscriptions)
        .set({ status: "suspended", updatedAt: new Date(), notes: input.reason || "تم التجميد من قبل مدير النظام" })
        .where(eq(subscriptions.id, input.id));
      // Also deactivate the store
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (sub[0]) {
        await db.update(stores).set({ isActive: false }).where(eq(stores.id, sub[0].storeId));
        await invalidateStoreAccess(sub[0].storeId);
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_frozen",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ reason: input.reason, frozenBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  unfreezeSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "unfreeze", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true };
      }
      await db
        .update(subscriptions)
        .set({ status: "active", updatedAt: new Date(), notes: null })
        .where(eq(subscriptions.id, input.id));
      // Reactivate the store
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (sub[0]) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub[0].storeId));
        await invalidateStoreAccess(sub[0].storeId);
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_unfrozen",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ unfrozenBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  deleteSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (renewalRequestsEnabled()) {
        const result = await mutateLegacyAdminSubscription({ kind: "cancel", ...input }, ctx.user);
        await invalidateStoreAccess(result.storeId);
        return { success: true };
      }
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      // Mark as cancelled (soft delete)
      await db
        .update(subscriptions)
        .set({ status: "cancelled", updatedAt: new Date(), notes: input.reason || "تم الحذف من قبل مدير النظام" })
        .where(eq(subscriptions.id, input.id));
      // Deactivate the store
      if (sub[0]) {
        await db.update(stores).set({ isActive: false }).where(eq(stores.id, sub[0].storeId));
        await invalidateStoreAccess(sub[0].storeId);
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_deleted",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ reason: input.reason, deletedBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  // ==================== STORE CRUD ====================
  createStore: superAdminProcedure
    .input(
      z.object({
        name: z.string().min(1),
        slug: z.string().min(1),
        ownerUsername: z.string().trim().toLowerCase().min(3).max(100)
          .regex(/^[a-zA-Z0-9_]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية وأرقام فقط"),
        ownerPassword: newOwnerPasswordSchema,
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        country: z.string().optional(),
        currency: z.string().default("IQD"),
        secondaryCurrency: z.string().default("USD"),
        exchangeRate: z.string().default("1480"),
        taxNumber: z.string().optional(),
      }).strict()
    )
    .mutation(async ({ input, ctx }) => {
      const { createNewStoreOwner } = await import("./newStoreOwner");
      const result = await createNewStoreOwner(db, input, ctx.user);

      // The store, new owner, membership and audit have committed. No credentials
      // belong in notifications or diagnostic errors, including driver causes.
      try {
        await notifyOwner({
          title: "🏪 إنشاء متجر جديد (بواسطة الأدمن)",
          content: `متجر: ${input.name}\nالهاتف: ${input.phone || "غير محدد"}\nالبريد: ${input.email || "غير محدد"}\nأنشأه: ${ctx.user.name}`,
        });
      } catch {
        // Notification failure must not turn a committed creation into a retry.
      }
      return result;
    }),
  updateStore: superAdminProcedure
    .input(
      z.object({
        storeId: z.string(),
        name: z.string().optional(),
        slug: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        country: z.string().optional(),
        currency: z.string().optional(),
        secondaryCurrency: z.string().optional(),
        exchangeRate: z.string().optional(),
        taxNumber: z.string().optional(),
        logoUrl: z.string().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.name !== undefined) updateData.name = input.name;
      if (input.slug !== undefined) updateData.slug = input.slug;
      if (input.phone !== undefined) updateData.phone = input.phone;
      if (input.email !== undefined) updateData.email = input.email;
      if (input.address !== undefined) updateData.address = input.address;
      if (input.city !== undefined) updateData.city = input.city;
      if (input.country !== undefined) updateData.country = input.country;
      if (input.currency !== undefined) updateData.currency = input.currency;
      if (input.secondaryCurrency !== undefined) updateData.secondaryCurrency = input.secondaryCurrency;
      if (input.exchangeRate !== undefined) updateData.exchangeRate = input.exchangeRate;
      if (input.taxNumber !== undefined) updateData.taxNumber = input.taxNumber;
      if (input.logoUrl !== undefined) updateData.logoUrl = input.logoUrl;
      if (input.isActive !== undefined) updateData.isActive = input.isActive;

      if (renewalRequestsEnabled()) {
        const mode = input.isActive === false ? "negative" : "metadata";
        await legacyStoreTransaction(input.storeId, mode, ctx.user.userId, async (tx, now) => {
          await tx.update(stores).set({ ...updateData, updatedAt: now }).where(eq(stores.id, input.storeId));
          await tx.insert(auditLog).values({ id: nanoid(), storeId: input.storeId, userId: ctx.user.userId,
            action: "store_updated", resource: "stores", resourceId: input.storeId,
            details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }), createdAt: now });
        });
        await invalidateStoreAccess(input.storeId);
        return { success: true };
      }
      await db.update(stores).set(updateData).where(eq(stores.id, input.storeId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "store_updated",
        resource: "stores",
        resourceId: input.storeId,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  deleteStore: superAdminProcedure
    .input(z.object({ storeId: z.string(), hardDelete: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const storeId = input.storeId;

      if (input.hardDelete) {
        // Hard delete: remove all store data permanently, as one transaction, using the shared
        // reviewed deletion graph (TEN-09/TEN-10). Same code path as the bulk delete.
        await db.transaction(async (tx) => {
          await lockStoreFinance(storeId, tx);
          // A hard delete would destroy effect evidence. No deletion policy for
          // managed receipts was approved in Batch 2: use deactivation instead.
          await assertNoManagedRenewalRequest(tx, storeId);
          await hardDeleteStoreData(tx, storeId);
          // Keep the surviving system audit atomic with deletion. An audit failure rolls back data.
          await tx.insert(auditLog).values(storeDeletionAudit(storeId, ctx.user, true));
        });
      } else if (renewalRequestsEnabled()) {
        await legacyStoreTransaction(storeId, "negative", ctx.user.userId, async (tx, now) => {
          await tx.update(stores).set({ isActive: false, updatedAt: now }).where(eq(stores.id, storeId));
          await tx.insert(auditLog).values(storeDeletionAudit(storeId, ctx.user, false));
        });
      } else {
        // Soft delete: just deactivate
        await db.update(stores).set({ isActive: false, updatedAt: new Date() }).where(eq(stores.id, storeId));
        // Preserve best-effort soft-delete auditing, after a successful data operation only.
        try {
          await db.insert(auditLog).values(storeDeletionAudit(storeId, ctx.user, false));
        } catch {
          // Audit log failure shouldn't block soft deactivation.
        }
      }
      await invalidateDeletedStoreAccess(storeId);

      return { success: true };
    }),

  // Bulk delete stores
  bulkDeleteStores: superAdminProcedure
    .input(z.object({ storeIds: z.array(z.string()).min(1).max(100), hardDelete: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const { storeIds, hardDelete } = input;
      const successfulStoreIds: string[] = [];
      const failedStoreIds: string[] = [];

      for (const storeId of new Set(storeIds)) {
        try {
          if (hardDelete) {
            // One transaction per store, same graph as the single delete. A failure rolls this store
            // back completely and the store is reported in failedStoreIds.
            await db.transaction(async (tx) => {
              await lockStoreFinance(storeId, tx);
              await assertNoManagedRenewalRequest(tx, storeId);
              await hardDeleteStoreData(tx, storeId);
              await tx.insert(auditLog).values(storeDeletionAudit(storeId, ctx.user, true));
            });
          } else if (renewalRequestsEnabled()) {
            await legacyStoreTransaction(storeId, "negative", ctx.user.userId, async (tx, now) => {
              await tx.update(stores).set({ isActive: false, updatedAt: now }).where(eq(stores.id, storeId));
              await tx.insert(auditLog).values(storeDeletionAudit(storeId, ctx.user, false));
            });
          } else {
            await db.update(stores).set({ isActive: false, updatedAt: new Date() }).where(eq(stores.id, storeId));
          }
          // Only publish success after the transaction (including its audit) has committed.
          successfulStoreIds.push(storeId);
        } catch (e) {
          // Continue with other stores even if one fails
          console.error(`Failed to delete store ${storeId}:`, e);
          failedStoreIds.push(storeId);
        }
      }
      for (const storeId of successfulStoreIds) {
        await invalidateDeletedStoreAccess(storeId);
      }

      const deletedCount = successfulStoreIds.length;
      // Hard deletes already have a truthful per-store transactional audit. Preserve the soft bulk
      // summary, but never describe failed targets (or an all-failed batch) as successful deactivations.
      if (!hardDelete && deletedCount > 0) {
        try {
          await db.insert(auditLog).values({
            id: nanoid(),
            storeId: "system",
            userId: ctx.user.userId,
            action: "stores_bulk_deactivated",
            resource: "stores",
            resourceId: successfulStoreIds.join(","),
            details: JSON.stringify({ deletedBy: ctx.user.name, count: deletedCount, hardDelete }),
            createdAt: new Date(),
          });
        } catch { /* audit log failure shouldn't block soft deactivation */ }
      }

      return { success: true, deletedCount, failedStoreIds };
    }),

  // ==================== USER CRUD ====================
  createUser: superAdminProcedure
    .input(
      z.object({
        username: z.string().min(1),
        password: newPasswordSchema,
        displayName: z.string().optional(),
        role: z.enum(["admin", "store_admin", "user"]).default("user"),
        storeId: z.string(),
        email: z.string().optional(),
        isActive: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const bcrypt = await import("bcryptjs");
      const openId = nanoid();
      const hashedPassword = await bcrypt.default.hash(input.password, 12);
      const now = new Date();

      await db.insert(users).values({
        openId,
        storeId: input.storeId,
        username: input.username,
        password: hashedPassword,
        displayName: input.displayName || input.username,
        role: input.role,
        email: input.email || null,
        isActive: input.isActive,
        loginMethod: "local",
        createdAt: now,
        updatedAt: now,
        lastSignedIn: now,
      });

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "user_created",
        resource: "users",
        resourceId: openId,
        details: JSON.stringify({ username: input.username, role: input.role, createdBy: ctx.user.name }),
        createdAt: now,
      });

      return { openId, success: true };
    }),

  updateUser: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        username: z.string().optional(),
        displayName: z.string().optional(),
        role: z.enum(["admin", "store_admin", "user"]).optional(),
        storeId: z.string().optional(),
        email: z.string().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.username !== undefined) updateData.username = input.username;
      if (input.displayName !== undefined) updateData.displayName = input.displayName;
      if (input.role !== undefined) updateData.role = input.role;
      if (input.storeId !== undefined) updateData.storeId = input.storeId;
      if (input.email !== undefined) updateData.email = input.email;
      if (input.isActive !== undefined) updateData.isActive = input.isActive;

      await guardedPlatformAccountChange(db, ctx.user, input.userId, updateData, "super_admin_identity_update", async tx => {
        await tx.update(users).set(updateData).where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_updated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Deactivate user (soft delete)
  deactivateUser: superAdminProcedure
    .input(z.object({ userId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      // Protect system admin from deactivation
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (targetUser && targetUser.role === "admin") {
        throw new Error("لا يمكن تعطيل حساب مدير النظام");
      }
      await guardedPlatformAccountChange(db, ctx.user, input.userId, { isActive: false }, "super_admin_deactivate", async tx => {
        await tx.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_deactivated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ deactivatedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Permanent delete user (hard delete - irreversible)
  deleteUser: superAdminProcedure
    .input(z.object({ userId: z.string(), confirmDelete: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      // Get user info before deletion for audit
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (!targetUser) throw new Error("المستخدم غير موجود");

      // Prevent deleting yourself
      if (input.userId === ctx.user.userId) {
        throw new Error("لا يمكنك حذف حسابك الخاص");
      }

      // Protect system admin from deletion
      if (targetUser.role === "admin") {
        throw new Error("لا يمكن حذف حساب مدير النظام");
      }

      // Delete related data
      if (!input.confirmDelete) throw new TRPCError({ code: "BAD_REQUEST", message: "DELETE_CONFIRMATION_REQUIRED" });
      await guardedPlatformAccountChange(db, ctx.user, input.userId, { delete: true }, "super_admin_confirmed_delete", async tx => {
        await tx.delete(storeMembers).where(eq(storeMembers.userOpenId, input.userId));
        await tx.delete(users).where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_permanently_deleted",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({
          deletedBy: ctx.user.name,
          deletedUsername: targetUser.username,
          deletedDisplayName: targetUser.displayName,
        }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  resetPassword: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        newPassword: newPasswordSchema,
      })
    )
    .mutation(async ({ input, ctx }) => {
      const bcrypt = await import("bcryptjs");
      const hashedPassword = await bcrypt.default.hash(input.newPassword, 12);

      await guardedPlatformAccountChange(db, ctx.user, input.userId, { password: hashedPassword }, "super_admin_password_reset", async tx => {
        await tx.update(users).set({ password: hashedPassword, updatedAt: new Date() }).where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "password_reset",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ resetBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  toggleUserStatus: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        isActive: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Protect system admin from status toggle
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (targetUser && targetUser.role === "admin" && !input.isActive) {
        throw new Error("لا يمكن تعطيل حساب مدير النظام");
      }
      await guardedPlatformAccountChange(db, ctx.user, input.userId, { isActive: input.isActive }, "super_admin_status_toggle", async tx => {
        await tx.update(users).set({ isActive: input.isActive, updatedAt: new Date() }).where(eq(users.openId, input.userId));
      });
      await revokePrincipalSessions(input.userId);
      await clearPrincipalCache(input.userId);

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: input.isActive ? "user_activated" : "user_deactivated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== AUDIT LOG ====================
  ...auditB4Procedures,
  ...auditActionB4Procedures,

  // ==================== SECURITY ACTIONS ====================
  /** Addresses currently blocked in this server process (manual and automatic). */
  listBlockedIps: superAdminProcedure.query(() => {
    return getBlockedIPs()
      .filter((entry) => net.isIP(entry.ip) !== 0)
      .map((entry) => ({
        ip: entry.ip,
        reason: entry.reason,
        manual: entry.manual,
        blockedAt: entry.blockedAt,
        expiresAt: entry.expiresAt,
      }));
  }),

  blockIpAddress: superAdminProcedure
    .input(
      z.object({
        ip: z.string().trim().max(45),
        hours: z.union([z.literal(1), z.literal(24), z.literal(168)]),
        reason: z.string().trim().max(200).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const ip = normalizeBlockableIp(input.ip);
      if (!ip) throw new TRPCError({ code: "BAD_REQUEST", message: "عنوان IP غير صالح" });
      const callerIp = normalizeBlockableIp(getTrustedClientIp(ctx.req));
      if (!callerIp) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من عنوان المنفذ — لا إجراء قبل التحقق" });
      if (getBlockedIPs().some(entry => normalizeBlockableIp(entry.ip) === ip))
        throw new TRPCError({ code: "CONFLICT", message: "حالة الحظر تغيرت — أعد التحقق" });
      if (callerIp && callerIp === ip) {
        // A manual block applies to every request, including this admin's own.
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حظر عنوانك الحالي — ستفقد الوصول للوحة" });
      }
      if (isNonPublicIp(ip)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "هذا عنوان داخلي أو محلي ولا يمكن حظره" });
      }
      const reason = input.reason || "Manual block from the super-admin security log";
      blockIP(ip, reason, input.hours * 60 * 60 * 1000, { manual: true });
      await logAuditEvent({
        action: "ip_manual_blocked",
        userId: ctx.user.userId,
        details: { ip, reason, hours: input.hours, source: "super_admin_log", changedBy: ctx.user.name },
        ipAddress: callerIp || undefined,
      });
      return { success: true, ip, expiresAt: Date.now() + input.hours * 60 * 60 * 1000 };
    }),

  unblockIpAddress: superAdminProcedure
    .input(z.object({ ip: z.string().trim().max(45) }))
    .mutation(async ({ ctx, input }) => {
      const ip = normalizeBlockableIp(input.ip);
      if (!ip) throw new TRPCError({ code: "BAD_REQUEST", message: "عنوان IP غير صالح" });
      if (!normalizeBlockableIp(getTrustedClientIp(ctx.req)))
        throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من عنوان المنفذ — لا إجراء قبل التحقق" });
      if (!getBlockedIPs().some(entry => normalizeBlockableIp(entry.ip) === ip))
        throw new TRPCError({ code: "CONFLICT", message: "حالة الحظر تغيرت — أعد التحقق" });
      const removed = unblockIP(ip);
      await logAuditEvent({
        action: "ip_unblocked",
        userId: ctx.user.userId,
        details: { ip, removed, source: "super_admin_log", changedBy: ctx.user.name },
        ipAddress: normalizeBlockableIp(getTrustedClientIp(ctx.req)) || undefined,
      });
      return { success: true, removed };
    }),

  /** Sign a user out everywhere (every device and browser). */
  revokeUserSessions: superAdminProcedure
    .input(z.object({ userId: z.string().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const [target] = await db
        .select({ openId: users.openId, username: users.username, storeId: users.storeId })
        .from(users)
        .where(eq(users.openId, input.userId))
        .limit(1);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود" });
      if (target.openId === ctx.user.userId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إنهاء جلساتك من هنا — استخدم تسجيل الخروج" });
      }
      if (target.username === "root") {
        throw new TRPCError({ code: "FORBIDDEN", message: "حساب root محمي ولا تُنهى جلساته من السجل" });
      }
      await revokePrincipalSessions(target.openId);
      await clearPrincipalCache(target.openId);
      await logAuditEvent({
        action: "sessions_revoked",
        userId: ctx.user.userId,
        storeId: target.storeId || undefined,
        resource: "users",
        resourceId: target.openId,
        details: { target: target.username, source: "super_admin_log", changedBy: ctx.user.name },
        ipAddress: normalizeBlockableIp(getTrustedClientIp(ctx.req)) || undefined,
      });
      return { success: true };
    }),
  // ==================== USAGE STATS ====================
  getUsageStats: superAdminProcedure
    .input(usageInput)
    .query(async ({ input }) => {
      const execute = (statement: Parameters<typeof db.execute>[0]) => db.execute(statement);
      return input?.storeId
        ? readUsageDetails(execute, input.storeId)
        : readUsagePage(execute, input);
    }),

  // ==================== SUBSCRIPTION PLAN GOVERNANCE ====================
  ...subscriptionPlanReadProcedures(db, superAdminProcedure, planApprovalV2Enabled),
  listSubscriptionPlans: superAdminProcedure.query(async () => {
    const plans = await db.select().from(subscriptionPlans).orderBy(desc(subscriptionPlans.updatedAt));
    const revisions = await db.select().from(subscriptionPlanRevisions).orderBy(desc(subscriptionPlanRevisions.createdAt));
    return { plans, revisions };
  }),

  proposeSubscriptionPlanUpdate: superAdminProcedure
    .input(z.object({
      planId: z.string().min(1),
      name: z.string().min(1).max(100),
      annualAmountIQD: z.number().int().positive(),
      maxUsers: z.number().int().positive(),
      maxProducts: z.number().int().positive(),
      maxMonthlySales: z.number().int().positive(),
      storageQuotaMB: z.number().int().positive(),
      reason: z.string().min(4).max(1_000),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const [plan] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, input.planId)).limit(1);
      if (!plan) throw new Error("خطة الاشتراك غير موجودة");
      const now = new Date();
      const revisedPlan = {
        ...plan,
        name: input.name,
        status: "draft",
        annualAmountIQD: input.annualAmountIQD,
        maxUsers: input.maxUsers,
        maxProducts: input.maxProducts,
        maxMonthlySales: input.maxMonthlySales,
        storageQuotaMB: input.storageQuotaMB,
        effectiveFrom: now,
        effectiveUntil: null,
      };
      await db.transaction(async (tx) => {
        await guardLegacyPlan(tx, input.planId);
        await tx.insert(subscriptionPlanRevisions).values({
          id: nanoid(), planId: plan.id, action: "proposed", snapshot: subscriptionPlanSnapshot(revisedPlan), reason: input.reason,
          changedBy: ctx.user.userId, createdAt: now,
        });
        await tx.insert(auditLog).values({
          id: nanoid(), userId: ctx.user.userId, action: "subscription_plan_proposed", resource: "subscription_plans", resourceId: plan.id,
          details: JSON.stringify({ planKey: plan.planKey, reason: input.reason }), createdAt: now,
        });
      });
      return { success: true, status: "draft" as const };
    }),

  approveSubscriptionPlan: superAdminProcedure
    .input(z.object({ revisionId: z.string().min(1), reason: z.string().min(4).max(1_000) }).strict())
    .mutation(async ({ input, ctx }) => {
      const [proposal] = await db.select().from(subscriptionPlanRevisions).where(eq(subscriptionPlanRevisions.id, input.revisionId)).limit(1);
      if (!proposal || proposal.action !== "proposed" || proposal.processedAt) throw new Error("اقتراح تعديل الخطة غير موجود أو تمت معالجته");
      const [plan] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, proposal.planId)).limit(1);
      if (!plan) throw new Error("خطة الاشتراك غير موجودة");
      let proposed: unknown;
      try {
        proposed = JSON.parse(proposal.snapshot);
      } catch {
        throw new Error("بيانات اقتراح الخطة غير صالحة");
      }
      const proposedPlan = z.object({
        planKey: z.string().min(1), name: z.string().min(1).max(100), annualAmountIQD: z.number().int().positive(),
        maxUsers: z.number().int().positive(), maxProducts: z.number().int().positive(),
        maxMonthlySales: z.number().int().positive(), storageQuotaMB: z.number().int().positive(),
      }).safeParse(proposed);
      if (!proposedPlan.success || proposedPlan.data.planKey !== plan.planKey) throw new Error("بيانات اقتراح الخطة غير صالحة");
      const now = new Date();
      const approvedPlan = { ...plan, ...proposedPlan.data, status: "approved", effectiveFrom: now, effectiveUntil: null };
      await db.transaction(async (tx) => {
        await guardLegacyPlan(tx, plan.id);
        const processed: any = await tx.update(subscriptionPlanRevisions).set({ processedBy: ctx.user.userId, processedAt: now })
          .where(and(eq(subscriptionPlanRevisions.id, proposal.id), eq(subscriptionPlanRevisions.action, "proposed"), isNull(subscriptionPlanRevisions.processedAt)));
        const affectedRows = Array.isArray(processed) ? processed[0]?.affectedRows : processed?.affectedRows;
        if (affectedRows !== 1) throw new Error("تمت معالجة اقتراح الخطة بالفعل");
        await tx.update(subscriptionPlans).set({
          name: proposedPlan.data.name, annualAmountIQD: proposedPlan.data.annualAmountIQD, maxUsers: proposedPlan.data.maxUsers,
          maxProducts: proposedPlan.data.maxProducts, maxMonthlySales: proposedPlan.data.maxMonthlySales, storageQuotaMB: proposedPlan.data.storageQuotaMB,
          status: "approved", effectiveFrom: now, effectiveUntil: null, approvedBy: ctx.user.userId, approvedAt: now, updatedAt: now,
        })
          .where(eq(subscriptionPlans.id, plan.id));
        await tx.insert(subscriptionPlanRevisions).values({
          id: nanoid(), planId: plan.id, action: "approved", snapshot: subscriptionPlanSnapshot(approvedPlan), reason: input.reason,
          changedBy: ctx.user.userId, createdAt: now,
        });
        await tx.insert(auditLog).values({
          id: nanoid(), userId: ctx.user.userId, action: "subscription_plan_approved", resource: "subscription_plans", resourceId: plan.id,
          details: JSON.stringify({ planKey: plan.planKey, reason: input.reason }), createdAt: now,
        });
      });
      return { success: true, status: "approved" as const };
    }),

  retireSubscriptionPlan: superAdminProcedure
    .input(z.object({ planId: z.string().min(1), reason: z.string().min(4).max(1_000) }).strict())
    .mutation(async ({ input, ctx }) => {
      const [plan] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, input.planId)).limit(1);
      if (!plan) throw new Error("خطة الاشتراك غير موجودة");
      const now = new Date();
      const retiredPlan = { ...plan, status: "retired", effectiveUntil: now };
      await db.transaction(async (tx) => {
        await guardLegacyPlan(tx, plan.id);
        await tx.update(subscriptionPlans).set({ status: "retired", effectiveUntil: now, updatedAt: now }).where(eq(subscriptionPlans.id, plan.id));
        await tx.insert(subscriptionPlanRevisions).values({
          id: nanoid(), planId: plan.id, action: "retired", snapshot: subscriptionPlanSnapshot(retiredPlan), reason: input.reason,
          changedBy: ctx.user.userId, createdAt: now,
        });
        await tx.insert(auditLog).values({
          id: nanoid(), userId: ctx.user.userId, action: "subscription_plan_retired", resource: "subscription_plans", resourceId: plan.id,
          details: JSON.stringify({ planKey: plan.planKey, reason: input.reason }), createdAt: now,
        });
      });
      return { success: true, status: "retired" as const };
    }),

  // ==================== AGENTS MANAGEMENT ====================
  ...superAdminAgentsReadProcedures,

  createAgent: superAdminProcedure
    .input(z.object({
      name: z.string().min(1),
      username: z.string().min(3),
      password: newPasswordSchema,
      phone: z.string().min(1),
      city: z.string().optional(),
      commissionRate: z.number().default(20),
      fixedCommission: z.number().optional(),
      maxStores: z.number().nullable().optional(),
    }))
    .mutation(async ({ input }) => {
      // Check if username exists
      const existing = await db.select().from(agents).where(eq(agents.username, input.username)).limit(1);
      if (existing.length > 0) throw new Error("اسم المستخدم موجود مسبقاً");

      const hashedPassword = await bcrypt.hash(input.password, 10);
      const id = nanoid();
      const referralCode = nanoid(8);

      await db.insert(agents).values({
        id,
        name: input.name,
        username: input.username,
        password: hashedPassword,
        phone: input.phone,
        city: input.city || null,
        commissionRate: String(input.commissionRate),
        fixedCommission: input.fixedCommission ? String(input.fixedCommission) : null,
        commissionType: input.fixedCommission ? "fixed" : "percentage",
        maxStores: input.maxStores || null,
        referralCode,
        isActive: true,
        totalEarnings: "0",
        pendingBalance: "0",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await notifyOwner({ title: "وكيل جديد", content: `تم إنشاء وكيل جديد: ${input.name} (${input.username})` });
      return { id, referralCode };
    }),

  updateAgent: superAdminProcedure
    .input(z.object({
      agentId: z.string(),
      name: z.string().optional(),
      phone: z.string().optional(),
      city: z.string().optional(),
      commissionRate: z.number().optional(),
      fixedCommission: z.number().nullable().optional(),
      maxStores: z.number().nullable().optional(),
      newPassword: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.name) updateData.name = input.name;
      if (input.phone) updateData.phone = input.phone;
      if (input.city !== undefined) updateData.city = input.city || null;
      if (input.commissionRate !== undefined) updateData.commissionRate = String(input.commissionRate);
      if (input.fixedCommission !== undefined) {
        updateData.fixedCommission = input.fixedCommission ? String(input.fixedCommission) : null;
        updateData.commissionType = input.fixedCommission ? "fixed" : "percentage";
      }
      if (input.maxStores !== undefined) updateData.maxStores = input.maxStores;
      if (input.newPassword) {
        updateData.password = await bcrypt.hash(input.newPassword, 10);
      }
      await db.update(agents).set(updateData).where(eq(agents.id, input.agentId));
      return { success: true };
    }),

  toggleAgent: superAdminProcedure
    .input(z.object({ agentId: z.string() }))
    .mutation(async ({ input }) => {
      const agent = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
      if (!agent[0]) throw new Error("الوكيل غير موجود");
      const newStatus = !agent[0].isActive;
      await db.update(agents).set({ isActive: newStatus, updatedAt: new Date() }).where(eq(agents.id, input.agentId));
      return { isActive: newStatus };
    }),

  settleCommission: superAdminProcedure
    .input(z.object({
      agentId: z.string(),
      amount: z.number().positive(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => {
      await guardLegacySettlement(tx, input.agentId);
      const agent = await tx.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
      if (!agent[0]) throw new Error("الوكيل غير موجود");

      const currentPending = Number(agent[0].pendingBalance);

      if (input.amount > currentPending) throw new Error("المبلغ أكبر من الرصيد المعلّق");

      // Update agent balance - only decrease pendingBalance (what agent owes admin)
      // totalEarnings is already set correctly when the commission is created (on createStore)
      await tx.update(agents).set({
        pendingBalance: String(currentPending - input.amount),
        updatedAt: new Date(),
      }).where(eq(agents.id, input.agentId));

      // Mark pending commissions as settled (up to the amount)
      // Compare ownerAmount (what agent owes admin per commission), not commissionAmount (agent's cut)
      const pendingComms = await tx
        .select()
        .from(agentCommissions)
        .where(and(eq(agentCommissions.agentId, input.agentId), eq(agentCommissions.status, "pending")))
        .orderBy(agentCommissions.createdAt);

      let remaining = input.amount;
      for (const comm of pendingComms) {
        if (remaining <= 0) break;
        const ownerAmt = Number(comm.ownerAmount);
        if (ownerAmt <= remaining) {
          await tx.update(agentCommissions).set({
            status: "settled",
            settledAt: new Date(),
            settledBy: ctx.user.userId,
            settlementNotes: input.notes || null,
          }).where(eq(agentCommissions.id, comm.id));
          remaining -= ownerAmt;
        }
      }

      // Create notification for the agent
      await tx.insert(agentNotifications).values({
        id: nanoid(),
        agentId: input.agentId,
        type: "commission_settled",
        title: "تم تسوية عمولة",
        message: `تم تسوية مبلغ ${input.amount.toLocaleString()} د.ع من رصيدك المعلّق${input.notes ? `. ملاحظات: ${input.notes}` : ""}`,
        amount: input.amount.toString(),
        isRead: false,
        createdAt: new Date(),
      });

      return { success: true, newPendingBalance: currentPending - input.amount };
      });
    }),
});
