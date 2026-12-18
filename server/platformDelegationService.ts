import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { users, stores, supportTickets, supportReplies, subscriptions, subscriptionPlans, backupRuns } from "../drizzle/schema";
import { renewalRequests } from "../drizzle/renewalRequestsSchema";
import { platformDelegationAudit as audit, platformDelegationGrants as grants, platformSubscriptionProposals as proposals } from "../drizzle/platformDelegationSchema";
import { credentialVersion, credentialsMatch, isSessionActive, type TokenPayload } from "./auth";
import { isPinnedPlatformOwner, platformDelegationEnabled } from "./platformIdentity";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { effectivePlanPrice } from "./subscriptionPlanReads";
import { lockRetentionUser } from "./deletionRetention";

export const DELEGATION_TEMPLATES = ["platform_support", "operations_monitor", "subscriptions_officer"] as const;
export type DelegationTemplate = typeof DELEGATION_TEMPLATES[number];
export const TEMPLATE_CAPABILITIES = {
  platform_support: ["ticket.read", "ticket.reply"],
  operations_monitor: ["health.read", "backups.read"],
  subscriptions_officer: ["subscription.read", "request.read", "plan.propose"],
} as const;
export type DelegationScope = { storeId: string; ticketId?: string };
export type GrantInput = DelegationScope & { delegateId: string; template: DelegationTemplate; expiresAt: Date; reason: string };
const refuse = (message = "PLATFORM_SCOPE_DENIED") => new TRPCError({ code: "FORBIDDEN", message });
const validReason = (reason: string) => {
  if (!reason.trim() || reason.trim().length > 1000) throw new TRPCError({ code: "BAD_REQUEST", message: "REASON_REQUIRED" });
  return reason.trim();
};

/** Query current account every request. Never trust a cached role, cookie hint or createCaller shortcut.
 * The HTTP context supplies a signature-verified token; session/credential checks remain mandatory.
 */
export async function resolveFreshPlatformPrincipal(executor: any, token: TokenPayload | null): Promise<TokenPayload> {
  if (!token || !token.credentialVersion || !await isSessionActive(token)) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
  }
  const [record] = await executor.select().from(users).where(eq(users.openId, token.userId)).limit(1);
  if (!record || record.isActive !== true || record.role !== token.role || record.storeId !== token.storeId ||
      !credentialsMatch(token.credentialVersion, credentialVersion(record.password))) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
  }
  return { ...token, name: record.displayName || record.username || token.name };
}

/** Only database IO is injected for isolated SQL tests. Production receives the real app db.
 * Reads use live grants. Mutations recheck under grant-row locks in the same transaction as writes.
 */
export function createPlatformDelegationService(database: any) {
  const enabled = () => {
    if (!platformDelegationEnabled()) throw new TRPCError({ code: "NOT_FOUND", message: "PLATFORM_DELEGATION_DISABLED" });
  };
  const owner = async (tx: any, token: TokenPayload | null) => {
    const actor = await resolveFreshPlatformPrincipal(tx, token);
    if (!isPinnedPlatformOwner(actor.userId)) throw refuse("PLATFORM_OWNER_REQUIRED");
    return actor;
  };
  const recordAudit = async (tx: any, actor: TokenPayload, targetId: string, grantId: string | null, action: string, reason: string, scope: unknown) => {
    await lockRetentionUser(tx, actor.userId);
    await tx.insert(audit).values({ id: nanoid(), actorId: actor.userId, targetId, grantId, action, reason: validReason(reason), scope: JSON.stringify(scope), createdAt: new Date() });
  };
  const authorize = async (tx: any, token: TokenPayload | null, grantId: string, template: DelegationTemplate, scope: DelegationScope, lock = false) => {
    enabled();
    const actor = await resolveFreshPlatformPrincipal(tx, token);
    let query = tx.select().from(grants).where(and(eq(grants.id, grantId), eq(grants.delegateId, actor.userId), eq(grants.template, template),
      eq(grants.storeId, scope.storeId), isNull(grants.revokedAt), gt(grants.expiresAt, new Date())));
    if (lock) query = query.for("update");
    const [grant] = await query;
    if (!grant || (template === "platform_support" && (!scope.ticketId || grant.ticketId !== scope.ticketId))) throw refuse();
    // Check after lock wait too: expiry cannot be bypassed by a blocked transaction.
    if (new Date(grant.expiresAt).getTime() <= Date.now()) throw refuse("PLATFORM_GRANT_EXPIRED");
    return { actor, grant };
  };
  return {
    async access(token: TokenPayload | null) {
      if (!platformDelegationEnabled()) return { enabled: false, owner: false, grants: [] };
      const actor = await resolveFreshPlatformPrincipal(database, token);
      const mine = await database.select().from(grants).where(and(eq(grants.delegateId, actor.userId), isNull(grants.revokedAt), gt(grants.expiresAt, new Date())));
      return { enabled: true, owner: isPinnedPlatformOwner(actor.userId), actorId: actor.userId, grants: mine.map((g: any) => ({ ...g, capabilities: TEMPLATE_CAPABILITIES[g.template as DelegationTemplate] || [] })) };
    },
    async whoHasAccess(token: TokenPayload | null) {
      enabled();
      await owner(database, token);
      return database.select({ id: grants.id, delegateId: grants.delegateId, person: users.displayName, username: users.username,
        template: grants.template, storeId: grants.storeId, ticketId: grants.ticketId, expiresAt: grants.expiresAt, revokedAt: grants.revokedAt, reason: grants.reason })
        .from(grants).leftJoin(users, eq(users.openId, grants.delegateId)).orderBy(desc(grants.createdAt)).limit(200);
    },
    async previewGrant(token: TokenPayload | null, input: GrantInput) {
      enabled();
      await owner(database, token);
      validReason(input.reason);
      if (!DELEGATION_TEMPLATES.includes(input.template) || !Number.isFinite(input.expiresAt.getTime()) || input.expiresAt.getTime() <= Date.now() || input.expiresAt.getTime() > Date.now() + 30 * 86400000 ||
          (input.template === "platform_support" ? !input.ticketId : Boolean(input.ticketId))) throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_GRANT_SCOPE_OR_EXPIRY" });
      const [delegate] = await database.select({ id: users.openId, person: users.displayName, username: users.username, active: users.isActive }).from(users).where(eq(users.openId, input.delegateId)).limit(1);
      const [store] = await database.select({ id: stores.id, name: stores.name }).from(stores).where(eq(stores.id, input.storeId)).limit(1);
      if (!delegate || delegate.active !== true || !store) throw refuse("INVALID_DELEGATE_OR_STORE");
      if (input.template === "platform_support") {
        const [ticket] = await database.select({ id: supportTickets.id }).from(supportTickets).where(and(eq(supportTickets.id, input.ticketId!), eq(supportTickets.storeId, input.storeId))).limit(1);
        if (!ticket) throw refuse();
      }
      return { ...input, person: delegate.person || delegate.username || delegate.id, storeName: store.name, capabilities: TEMPLATE_CAPABILITIES[input.template] };
    },
    async grant(token: TokenPayload | null, input: GrantInput) {
      enabled();
      validReason(input.reason);
      if (!DELEGATION_TEMPLATES.includes(input.template) || !input.storeId || !input.delegateId || !Number.isFinite(input.expiresAt.getTime()) ||
          input.expiresAt.getTime() <= Date.now() || input.expiresAt.getTime() > Date.now() + 30 * 86400000 ||
          (input.template === "platform_support" ? !input.ticketId : Boolean(input.ticketId))) throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_GRANT_SCOPE_OR_EXPIRY" });
      return database.transaction(async (tx: any) => {
        const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, input.storeId)).limit(1).for("update");
        if (!store) throw refuse("INVALID_DELEGATE_OR_STORE");
        // Store first, then ordered account identities. A grant cannot appear after teardown checks.
        for (const id of [...new Set([token?.userId || "", input.delegateId])].sort()) await lockRetentionUser(tx, id);
        const actor = await owner(tx, token);
        const [delegate] = await tx.select().from(users).where(eq(users.openId, input.delegateId)).limit(1).for("update");
        if (!delegate || delegate.isActive !== true || !store) throw refuse("INVALID_DELEGATE_OR_STORE");
        if (input.template === "platform_support") {
          // The grant itself is the explicit ticket assignment. There is no legacy assignee column.
          const [ticket] = await tx.select({ id: supportTickets.id }).from(supportTickets).where(and(eq(supportTickets.id, input.ticketId!), eq(supportTickets.storeId, input.storeId))).limit(1);
          if (!ticket) throw refuse();
        }
        const id = nanoid();
        await tx.insert(grants).values({ id, ...input, ticketId: input.ticketId || null, grantedBy: actor.userId, createdAt: new Date() });
        await recordAudit(tx, actor, input.delegateId, id, "grant", input.reason, input);
        return { id, success: true };
      });
    },
    async revoke(token: TokenPayload | null, input: { grantId: string; reason: string }) {
      enabled();
      return database.transaction(async (tx: any) => {
        const actor = await owner(tx, token);
        const [grant] = await tx.select().from(grants).where(eq(grants.id, input.grantId)).for("update");
        if (!grant) throw new TRPCError({ code: "NOT_FOUND", message: "GRANT_NOT_FOUND" });
        if (!grant.revokedAt) await tx.update(grants).set({ revokedAt: new Date() }).where(eq(grants.id, grant.id));
        await recordAudit(tx, actor, grant.delegateId, grant.id, "revoke", input.reason, { storeId: grant.storeId, ticketId: grant.ticketId });
        // No authorization cache exists: the next request reads revokedAt directly, in all workers.
        return { success: true };
      });
    },
    async ticket(token: TokenPayload | null, input: DelegationScope & { grantId: string; ticketId: string }) {
      await authorize(database, token, input.grantId, "platform_support", input);
      const [ticket] = await database.select().from(supportTickets).where(and(eq(supportTickets.id, input.ticketId), eq(supportTickets.storeId, input.storeId))).limit(1);
      if (!ticket) throw refuse();
      const replies = await database.select({ id: supportReplies.id, message: supportReplies.message, senderName: supportReplies.senderName, createdAt: supportReplies.createdAt })
        .from(supportReplies).where(eq(supportReplies.ticketId, ticket.id)).orderBy(supportReplies.createdAt).limit(200);
      return { ticket, replies };
    },
    async reply(token: TokenPayload | null, input: DelegationScope & { grantId: string; ticketId: string; message: string; reason: string }) {
      enabled();
      if (!input.message.trim() || input.message.length > 5000) throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_MESSAGE" });
      return database.transaction(async (tx: any) => {
        const { actor } = await authorize(tx, token, input.grantId, "platform_support", input, true);
        const [ticket] = await tx.select().from(supportTickets).where(and(eq(supportTickets.id, input.ticketId), eq(supportTickets.storeId, input.storeId))).for("update");
        if (!ticket || ticket.status === "closed") throw refuse();
        const id = nanoid(), now = new Date();
        await tx.insert(supportReplies).values({ id, ticketId: ticket.id, senderId: actor.userId, senderName: actor.name, senderRole: "delegate", message: input.message.trim(), createdAt: now });
        await tx.update(supportTickets).set({ lastReplyAt: now, lastReplyBy: "admin", updatedAt: now }).where(and(eq(supportTickets.id, ticket.id), eq(supportTickets.storeId, input.storeId)));
        await recordAudit(tx, actor, ticket.id, input.grantId, "ticket_reply", input.reason, input.storeId);
        return { id, success: true };
      });
    },
    async operations(token: TokenPayload | null, input: DelegationScope & { grantId: string }) {
      await authorize(database, token, input.grantId, "operations_monitor", input);
      const [store] = await database.select({ id: stores.id, isActive: stores.isActive }).from(stores).where(eq(stores.id, input.storeId)).limit(1);
      if (!store) throw refuse();
      // backup_runs is a whole-platform manifest with no store_id. Never expose paths or bytes.
      // An explicitly granted monitor receives health-only aggregate status, not another store's data.
      let backup: { status: string; createdAt?: Date; restoreDrillStatus?: string } = { status: "unavailable" };
      try {
        const [latest] = await database.select({ status: backupRuns.status, createdAt: backupRuns.createdAt, restoreDrillStatus: backupRuns.restoreDrillStatus }).from(backupRuns).orderBy(desc(backupRuns.createdAt)).limit(1);
        backup = latest || { status: "not_configured" };
      } catch { /* Missing/unhealthy optional backup manifest is reported, never opens privileges. */ }
      return { storeId: input.storeId, storeActive: store.isActive, service: "ok", backup, readOnly: true };
    },
    async subscription(token: TokenPayload | null, input: DelegationScope & { grantId: string }) {
      await authorize(database, token, input.grantId, "subscriptions_officer", input);
      const rows = await database.select({ id: subscriptions.id, storeId: subscriptions.storeId, plan: subscriptions.plan, status: subscriptions.status, startDate: subscriptions.startDate, endDate: subscriptions.endDate })
        .from(subscriptions).where(eq(subscriptions.storeId, input.storeId)).limit(100);
      // Independent request flag: never read an absent request table while that feature is off.
      const requests = renewalRequestsEnabled() ? await database.select({ id: renewalRequests.id, reference: renewalRequests.reference, status: renewalRequests.status, createdAt: renewalRequests.createdAt })
        .from(renewalRequests).where(eq(renewalRequests.storeId, input.storeId)).limit(100) : [];
      const drafts = await database.select({ id: proposals.id, subscriptionId: proposals.subscriptionId, proposedPlanId: proposals.proposedPlanId, status: proposals.status, reason: proposals.reason })
        .from(proposals).where(and(eq(proposals.storeId, input.storeId), eq(proposals.actorId, token!.userId))).limit(100);
      return { subscriptions: rows, requests, requestsEnabled: renewalRequestsEnabled(), proposals: drafts };
    },
    async propose(token: TokenPayload | null, input: DelegationScope & { grantId: string; subscriptionId: string; proposedPlanId: string; reason: string }) {
      enabled();
      return database.transaction(async (tx: any) => {
        const { actor } = await authorize(tx, token, input.grantId, "subscriptions_officer", input, true);
        const [subscription] = await tx.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.id, input.subscriptionId), eq(subscriptions.storeId, input.storeId))).limit(1);
        const [plan] = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, input.proposedPlanId)).limit(1);
        // Reuse the existing approved catalog/window rule. No delegate-supplied price or financial write.
        if (!subscription || !plan || effectivePlanPrice(plan, new Date()) === null) throw refuse();
        const id = nanoid();
        await tx.insert(proposals).values({ id, grantId: input.grantId, storeId: input.storeId, subscriptionId: input.subscriptionId, proposedPlanId: input.proposedPlanId, actorId: actor.userId, reason: validReason(input.reason), status: "proposed", createdAt: new Date() });
        await recordAudit(tx, actor, subscription.id, input.grantId, "plan_proposed", input.reason, { storeId: input.storeId, proposedPlanId: input.proposedPlanId });
        return { id, success: true, status: "proposed" as const };
      });
    },
  };
}
