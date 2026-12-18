import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, gte, lt, or, sql, type SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, queryCache } from "./db";
import { agents, agentCommissions, stores, subscriptions, users } from "../drizzle/schema";
import { renewalRequests as requests, renewalRequestEvents as events, type RenewalRequestRow as RequestRow } from "../drizzle/renewalRequestsSchema";
import type { Decision, OperatorRequest, OwnerRequest, QueueFilter, QueueResult, RenewalActor } from "../shared/renewalRequests";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { lockStoreFinance } from "./storeFinanceLock";
import { executeRequestEffect } from "./renewalRequestEffects";
import { actionsFor, commandHash, conflict, currentAgentId, decisionFingerprint, digest, displayedStatus, effectiveSubscriptionId, entitlement, notFound, originFingerprint, ownerDTO, validAssignmentScope } from "./renewalRequestDomain";
import { decisionInput, queueFilterInput, replyInput, submitInput } from "./renewalRequestDomainInputs";
import { isPinnedPlatformOwner } from "./platformIdentity";
export { rerouteRenewalOnFreeze } from "./renewalRequestDomainFreeze";
import { lockRetentionUser } from "./deletionRetention";

export type RenewalOwnerActor = { userId: string; storeId: string; role: string };
type Effect = { subscriptionId: string; commissionId: string | null; startDate: Date; endDate: Date };
type Dependencies = {
  db: typeof db;
  enabled: () => boolean;
  now: () => Date;
  effect: typeof executeRequestEffect;
  invalidate: (storeId: string) => Promise<void>;
  log: (event: string, data: Record<string, unknown>) => void;
};
type Snapshot = { store: typeof stores.$inferSelect; effective: any; kind: RequestRow["kind"]; expired: boolean; frozen: boolean; agentId: string | null };

/** Production always uses Drizzle. The dependency seam exists ONLY for hermetic transaction doubles. */
export function createRenewalRequestsService(deps: Dependencies) {
  function enabled() {
    if (!deps.enabled()) throw new TRPCError({ code: "NOT_FOUND", message: "طلبات التفعيل غير متاحة حالياً" });
  }
  async function guarded<T>(operation: string, run: () => Promise<T>): Promise<T> {
    enabled(); // Before transaction, identity, or ANY request-table IO.
    try { return await run(); }
    catch (error) {
      // Never log supplied messages, keys, SQL, credentials, or a raw database exception.
      deps.log("renewal_request_failed", { operation, code: error instanceof TRPCError ? error.code : "INTERNAL_SERVER_ERROR" });
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إتمام الطلب. حدّث الحالة قبل المحاولة مجدداً." });
    }
  }
  async function owner(tx: any, actor: RenewalOwnerActor, lock: boolean): Promise<typeof stores.$inferSelect> {
    if (actor.role !== "store_admin" || !actor.userId || !actor.storeId || actor.storeId === "default") throw notFound();
    if (lock) await lockStoreFinance(actor.storeId, tx);
    const [result] = await tx.select({ store: stores, principal: { openId: users.openId, storeId: users.storeId, role: users.role, active: users.isActive, employeeId: users.employeeId } })
      .from(stores).innerJoin(users, eq(users.openId, stores.ownerOpenId))
      .where(and(eq(stores.id, actor.storeId), eq(stores.ownerOpenId, actor.userId), eq(users.openId, actor.userId))).limit(1);
    if (!result || result.principal.openId !== actor.userId || result.store.ownerOpenId !== actor.userId ||
        result.principal.storeId !== actor.storeId || result.principal.role !== "store_admin" ||
        result.principal.employeeId !== null || result.principal.active !== true || result.store.isActive !== true) throw notFound();
    return result.store;
  }
  async function operator(tx: any, actor: RenewalActor): Promise<void> {
    if (actor.role === "admin") {
      const [principal] = await tx.select({ id: users.openId, role: users.role, active: users.isActive }).from(users).where(eq(users.openId, actor.id)).limit(1);
      // Transport has already verified the live session; recognize only the persisted pinned identity.
      if (!principal || principal.id !== actor.id || principal.active !== true ||
          (principal.role !== "admin" && !isPinnedPlatformOwner(principal.id))) throw notFound();
    } else if (actor.role === "agent") {
      const [principal] = await tx.select({ id: agents.id, active: agents.isActive }).from(agents).where(eq(agents.id, actor.id)).limit(1);
      if (!principal || principal.id !== actor.id || principal.active !== true) throw notFound();
    } else throw notFound();
  }
  async function snapshot(tx: any, storeId: string, now: Date, locked = false): Promise<Snapshot> {
    const [store] = await tx.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) throw notFound();
    let query = tx.select().from(subscriptions).where(eq(subscriptions.storeId, storeId));
    const rows = await (locked ? query.for("update") : query);
    const access = entitlement(rows, now);
    const [relation] = await tx.select({ agentId: currentAgentId(stores.id, now) }).from(stores).where(eq(stores.id, storeId)).limit(1);
    return { store, ...access, frozen: store.isActive !== true || access.frozen, agentId: relation?.agentId ?? null };
  }
  function eligible(s: Snapshot): void {
    if (s.frozen || !s.expired || !s.effective) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "الطلب متاح فقط لمالك متجر ذي اشتراك منتهٍ وغير موقوف." });
  }
  function mayRead(row: RequestRow, actor: RenewalActor, s: Snapshot): boolean {
    // Entitlement may now be active after execution; that alone NEVER invalidates an authorized replay.
    return actor.role === "admin" || (!s.frozen && row.assigneeAgentId === actor.id && s.agentId === actor.id);
  }
  async function requestById(tx: any, id: string, lock = false): Promise<RequestRow> {
    const q = tx.select().from(requests).where(eq(requests.id, id)).limit(1);
    const [row] = await (lock ? q.for("update") : q);
    if (!row) throw notFound();
    return row;
  }
  async function receipt(tx: any, storeId: string, operation: string, actor: { role: string; id: string }, key: string, fingerprint: string) {
    const [prior] = await tx.select().from(events).where(and(eq(events.storeId, storeId), eq(events.operation, operation), eq(events.commandKeyHash, commandHash(actor, key)))).limit(1);
    if (prior && (prior.fingerprint !== fingerprint || prior.actorRole !== actor.role || prior.actorId !== actor.id)) throw conflict();
    return prior;
  }
  async function event(tx: any, row: RequestRow, actor: { role: "owner" | "admin" | "agent" | "system"; id: string }, patch: Record<string, unknown>) {
    if (actor.role === "owner" || actor.role === "admin") await lockRetentionUser(tx, actor.id);
    await tx.insert(events).values({ id: nanoid(), requestId: row.id, storeId: row.storeId, operation: "routing", actorRole: actor.role, actorId: actor.id,
      action: row.lastAction, fromStatus: row.status, toStatus: row.status, fromVersion: row.version, toVersion: row.version,
      fromAssigneeAgentId: row.assigneeAgentId, toAssigneeAgentId: row.assigneeAgentId,
      outcome: "recorded", createdAt: deps.now(), ...patch });
  }
  async function reroute(tx: any, row: RequestRow, s: Snapshot, now: Date): Promise<RequestRow> {
    if (row.openSlot !== 1 || (!s.frozen && (!row.assigneeAgentId || row.assigneeAgentId === s.agentId))) return row;
    if (!row.assigneeAgentId && row.status === "review" && row.lastAction === "admin_review_required") return row;
    const next: RequestRow = { ...row, assigneeAgentId: null, status: "review", version: row.version + 1, lastAction: "admin_review_required", updatedAt: now,
      publicReason: "الطلب قيد مراجعة الإدارة. يمكنك التواصل مع الدعم للمساعدة." };
    await tx.update(requests).set({ assigneeAgentId: null, status: next.status, version: next.version, lastAction: next.lastAction, updatedAt: now, publicReason: next.publicReason }).where(eq(requests.id, row.id));
    await event(tx, row, { role: "system", id: "renewal-domain" }, { action: next.lastAction, toStatus: next.status, toVersion: next.version,
      toAssigneeAgentId: null,
      internalReason: "Assignment no longer authorized or store administratively blocked." });
    return next;
  }
  function projected(row: RequestRow, s: Snapshot): RequestRow {
    if (row.openSlot === 1 && row.assigneeAgentId && (s.frozen || s.agentId !== row.assigneeAgentId)) {
      return { ...row, assigneeAgentId: null, status: "review", lastAction: "admin_review_required" };
    }
    return row;
  }
  async function operatorDTO(tx: any, row: RequestRow, actor: RenewalActor, s: Snapshot): Promise<OperatorRequest> {
    const view = projected(row, s);
    let assigneeName: string | null = null;
    if (view.assigneeAgentId) {
      const [agent] = await tx.select({ name: agents.name }).from(agents).where(eq(agents.id, view.assigneeAgentId)).limit(1);
      assigneeName = agent?.name ?? null;
    }
    const executable = !s.frozen && s.expired && s.kind === view.kind && s.effective && originFingerprint(s.effective) === view.originFingerprint;
    return { ...ownerDTO(view), storeName: s.store.name, assigneeAgentId: view.assigneeAgentId, assigneeName,
      lastAction: view.lastAction, ownerMessage: view.ownerMessage, allowedActions: actionsFor(view, actor, Boolean(executable)) };
  }

  async function mine(actor: RenewalOwnerActor): Promise<{ request: OwnerRequest | null }> {
    return guarded("mine", () => deps.db.transaction(async tx => {
      const store = await owner(tx, actor, false);
      const s = await snapshot(tx, store.id, deps.now());
      if (s.frozen) throw notFound();
      const [row] = await tx.select().from(requests).where(and(eq(requests.storeId, store.id), eq(requests.ownerActorId, actor.userId)))
        .orderBy(desc(requests.openSlot), desc(requests.createdAt), desc(requests.id)).limit(1);
      return { request: row ? ownerDTO(projected(row, s)) : null };
    }));
  }
  async function submit(actor: RenewalOwnerActor, input: { key: string }): Promise<OwnerRequest> {
    return guarded("submit", async () => {
      input = submitInput.parse(input);
      return deps.db.transaction(async tx => {
        const now = deps.now();
        const store = await owner(tx, actor, true);
        const identity = { role: "owner" as const, id: actor.userId };
        const fingerprint = digest(["submit", store.id, actor.userId, "access"]);
        const previous = await receipt(tx, store.id, "submit", identity, input.key, fingerprint);
        if (previous) {
          const old = await requestById(tx, previous.requestId, true);
          if (old.storeId !== store.id || old.ownerActorId !== actor.userId) throw notFound();
          const s = await snapshot(tx, store.id, now, true);
          if (s.frozen) throw notFound();
          return ownerDTO(projected(old, s));
        }
        const [pending] = await tx.select().from(requests).where(and(eq(requests.storeId, store.id), eq(requests.purpose, "access"), eq(requests.openSlot, 1))).limit(1).for("update");
        const s = await snapshot(tx, store.id, now, true);
        if (s.frozen) throw notFound();
        eligible(s);
        let row: RequestRow;
        if (pending) {
          // Ownership changes require a separate administrative resolution, not role-based adoption.
          if (pending.ownerActorId !== actor.userId) throw notFound();
          row = await reroute(tx, pending, s, now);
        } else {
          row = { id: nanoid(), reference: `XR-${nanoid(16).toUpperCase()}`, storeId: store.id, ownerActorId: actor.userId, purpose: "access", kind: s.kind,
            status: "received", openSlot: 1, assigneeAgentId: s.kind === "access" ? null : s.agentId, originSubscriptionId: s.effective.id,
            originFingerprint: originFingerprint(s.effective), version: 1, publicReason: null, ownerMessage: null, lastAction: "received",
            subscriptionId: null, commissionId: null, endDate: null, createdAt: now, updatedAt: now, closedAt: null };
          await tx.insert(requests).values(row);
        }
        // Every key, including a second tab joining an existing request, receives a persistent receipt.
        await event(tx, row, identity, { operation: "submit", action: pending ? "joined" : "received", commandKeyHash: commandHash(identity, input.key), fingerprint,
          fromStatus: pending ? row.status : null, fromVersion: pending ? row.version : null, createdAt: now });
        return ownerDTO(row);
      });
    });
  }
  async function reply(actor: RenewalOwnerActor, input: { id: string; version: number; key: string; message: string }): Promise<OwnerRequest> {
    return guarded("reply", async () => {
      input = replyInput.parse(input);
      return deps.db.transaction(async tx => {
        const now = deps.now(); const store = await owner(tx, actor, true);
        const [ownedRow] = await tx.select().from(requests).where(and(eq(requests.id, input.id), eq(requests.storeId, store.id), eq(requests.ownerActorId, actor.userId))).limit(1).for("update");
        if (!ownedRow) throw notFound();
        let row = ownedRow;
        if (row.storeId !== store.id || row.ownerActorId !== actor.userId) throw notFound();
        const s = await snapshot(tx, store.id, now, true);
        if (s.frozen) throw notFound();
        const identity = { role: "owner" as const, id: actor.userId };
        const fingerprint = digest([input.id, input.version, input.message]);
        const prior = await receipt(tx, store.id, "reply", identity, input.key, fingerprint);
        if (prior) {
          if (prior.requestId !== row.id) throw conflict();
          return ownerDTO(projected(row, s));
        }
        eligible(s);
        if (row.version !== input.version || row.status !== "needs_owner") throw conflict();
        const next: RequestRow = { ...row, version: row.version + 1, status: "review", ownerMessage: input.message,
          publicReason: null, lastAction: "owner_replied", updatedAt: now };
        await tx.update(requests).set({ status: next.status, version: next.version, ownerMessage: input.message,
          publicReason: null, lastAction: next.lastAction, updatedAt: now }).where(eq(requests.id, row.id));
        await event(tx, row, identity, { operation: "reply", commandKeyHash: commandHash(identity, input.key), fingerprint,
          action: "owner_replied", ownerMessage: input.message, toStatus: "review", toVersion: next.version, createdAt: now });
        row = await reroute(tx, next, s, now);
        return ownerDTO(row);
      });
    });
  }

  async function detailForOperator(actor: RenewalActor, id: string): Promise<OperatorRequest> {
    return guarded("detail", () => deps.db.transaction(async tx => {
      await operator(tx, actor);
      const row = await requestById(tx, id);
      const s = await snapshot(tx, row.storeId, deps.now());
      if (!mayRead(row, actor, s)) throw notFound();
      return operatorDTO(tx, row, actor, s);
    }));
  }
  async function listForOperator(actor: RenewalActor, supplied: QueueFilter): Promise<QueueResult> {
    return guarded("queue", async () => {
      const filter = queueFilterInput.parse(supplied);
      const now = deps.now(); const limit = filter.limit ?? 30;
      const filterHash = digest([actor.role, actor.id, filter.from, filter.to, filter.status]);
      let cursor: { id: string; at: string; filter: string } | undefined;
      if (filter.cursor) {
        try {
          cursor = JSON.parse(Buffer.from(filter.cursor, "base64url").toString("utf8"));
          if (!cursor || cursor.filter !== filterHash || typeof cursor.id !== "string" || cursor.id.length > 64 || !Number.isFinite(Date.parse(cursor.at))) throw new Error();
        } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "مؤشر الصفحة غير صالح" }); }
      }
      return deps.db.transaction(async tx => {
        await operator(tx, actor);
        const valid = validAssignmentScope(now);
        const status = displayedStatus(now);
        const conditions: SQL[] = [gte(requests.createdAt, new Date(filter.from)), lt(requests.createdAt, new Date(filter.to))];
        if (actor.role === "agent") conditions.push(eq(requests.assigneeAgentId, actor.id), valid);
        if (actor.role === "admin" && filter.status === "actionable") conditions.push(sql`not coalesce(${valid}, false)`);
        if (filter.status === "actionable") conditions.push(sql`${status} in ('received','review')`);
        else if (filter.status !== "all") conditions.push(sql`${status} = ${filter.status}`);
        const scope = and(...conditions);
        // A single repeatable-read transaction holds count/list to the same scope and snapshot.
        const [totalRow] = await tx.select({ total: count() }).from(requests).innerJoin(stores, eq(stores.id, requests.storeId)).where(scope);
        const pageWhere = cursor ? and(scope, or(lt(requests.createdAt, new Date(cursor.at)), and(eq(requests.createdAt, new Date(cursor.at)), lt(requests.id, cursor.id)))) : scope;
        const rows = await tx.select({ request: requests, storeName: stores.name, agentName: agents.name,
          valid: sql<number>`coalesce(${valid}, false)`, effective: subscriptions,
          storeActive: stores.isActive,
        }).from(requests).innerJoin(stores, eq(stores.id, requests.storeId)).leftJoin(agents, eq(agents.id, requests.assigneeAgentId))
          .leftJoin(subscriptions, eq(subscriptions.id, effectiveSubscriptionId(stores.id, now)))
          .where(pageWhere).orderBy(desc(requests.createdAt), desc(requests.id)).limit(limit + 1);
        const page = rows.slice(0, limit);
        const items = page.map(item => {
          const row = item.request;
          const rerouted = row.openSlot === 1 && Boolean(row.assigneeAgentId) && !Boolean(item.valid);
          const view: RequestRow = rerouted ? { ...row, assigneeAgentId: null, status: "review", lastAction: "admin_review_required" } : row;
          const access = entitlement(item.effective ? [item.effective] : [], now);
          const executable = item.storeActive === true && access.expired && !access.frozen && access.kind === row.kind &&
            item.effective !== null && originFingerprint(item.effective) === row.originFingerprint;
          return { ...ownerDTO(view), storeName: item.storeName, assigneeAgentId: view.assigneeAgentId,
            assigneeName: view.assigneeAgentId ? item.agentName : null, lastAction: view.lastAction, ownerMessage: view.ownerMessage,
            allowedActions: actionsFor(view, actor, executable) };
        });
        const last = page.at(-1)?.request;
        return { items, total: Number(totalRow?.total ?? 0), nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ id: last.id, at: last.createdAt.toISOString(), filter: filterHash })).toString("base64url") : null };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    });
  }

  async function verifyEffect(tx: any, result: Effect, row: RequestRow, actor: RenewalActor, now: Date, existingIds: Set<string>): Promise<void> {
    if (!result || existingIds.has(result.subscriptionId) || !(result.startDate instanceof Date) || !(result.endDate instanceof Date) ||
        !Number.isFinite(result.startDate.getTime()) || !Number.isFinite(result.endDate.getTime()) || result.endDate <= result.startDate ||
        result.startDate.getTime() < Math.floor(now.getTime() / 1000) * 1000) throw new Error("effect mismatch");
    const [sub] = await tx.select().from(subscriptions).where(and(eq(subscriptions.id, result.subscriptionId), eq(subscriptions.storeId, row.storeId))).limit(1);
    // Existing subscription columns are second-precision timestamps; compare at their storage precision.
    const sameDate = (a: Date | null, b: Date) => a instanceof Date && Math.floor(a.getTime() / 1000) === Math.floor(b.getTime() / 1000);
    if (!sub || sub.status !== "active" || sub.plan !== "basic" || !sameDate(sub.startDate, result.startDate) || !sameDate(sub.endDate, result.endDate)) throw new Error("effect mismatch");
    if (actor.role === "agent") {
      if (!result.commissionId) throw new Error("commission missing");
      const [commission] = await tx.select().from(agentCommissions).where(and(eq(agentCommissions.id, result.commissionId), eq(agentCommissions.storeId, row.storeId),
        eq(agentCommissions.subscriptionId, result.subscriptionId), eq(agentCommissions.agentId, actor.id))).limit(1);
      if (!commission || commission.status !== "pending" || commission.type !== "renewal") throw new Error("commission mismatch");
    } else if (result.commissionId !== null) throw new Error("unexpected commission");
    // Receipt and tracking show the stored entitlement dates, not unpersisted milliseconds.
    result.startDate = sub.startDate;
    result.endDate = sub.endDate!;
  }
  async function decideForOperator(actor: RenewalActor, supplied: Decision): Promise<OperatorRequest> {
    return guarded("decide", async () => {
      const input = decisionInput.parse(supplied);
      if (input.action === "assign" && actor.role !== "admin") throw notFound();
      // Locate only the lock key; no DTO, receipt, or store identity is exposed before authorization.
      const located = await deps.db.select({ storeId: requests.storeId }).from(requests).where(eq(requests.id, input.id)).limit(1);
      if (!located[0]) throw notFound();
      let invalidateStore: string | null = null;
      const outcome = await deps.db.transaction(async tx => {
        const now = deps.now();
        await lockStoreFinance(located[0].storeId, tx); // universal order: STORE -> REQUEST -> effect rows
        let row = await requestById(tx, input.id, true);
        await operator(tx, actor);
        const s = await snapshot(tx, row.storeId, now, true);
        row = await reroute(tx, row, s, now);
        if (!mayRead(row, actor, s)) return { error: notFound() };
        const fingerprint = decisionFingerprint(input);
        const prior = await receipt(tx, row.storeId, "decision", actor, input.key, fingerprint);
        if (prior) {
          if (prior.requestId !== row.id || prior.outcome === "claimed") throw conflict();
          return { value: await operatorDTO(tx, row, actor, s) };
        }
        if (row.version !== input.version || row.openSlot !== 1) return { error: conflict() };
        if (row.status === "needs_owner" && !["close", "assign"].includes(input.action)) return { error: conflict() };
        if (input.action === "execute" && (row.status !== "review" || (actor.role === "admin" && row.assigneeAgentId !== null))) return { error: conflict() };
        if (input.action === "execute" && (s.frozen || !s.expired || !s.effective || s.kind !== row.kind || originFingerprint(s.effective) !== row.originFingerprint || row.kind === "access")) {
          const next = { status: "review" as const, assigneeAgentId: null, version: row.version + 1, lastAction: "entitlement_changed", updatedAt: now,
            publicReason: "تغيرت حالة الاشتراك. يلزم تأكيد الإدارة قبل التنفيذ." };
          await tx.update(requests).set(next).where(eq(requests.id, row.id));
          await event(tx, row, actor, { action: "entitlement_changed", toStatus: next.status, toVersion: next.version,
            toAssigneeAgentId: null,
            internalReason: "The current entitlement is frozen, active, unknown, or differs from the submitted purpose." });
          return { error: new TRPCError({ code: "PRECONDITION_FAILED", message: next.publicReason }) };
        }
        if (input.action === "execute" && row.status === "needs_owner") return { error: conflict() };
        let patch: Partial<RequestRow> = { version: row.version + 1, updatedAt: now, lastAction: input.action };
        let publicReason: string | null = input.action === "assign" && row.status === "needs_owner" ? row.publicReason : null;
        let effect: Effect | undefined;
        let claimId: string | undefined;
        if (input.action === "assign") {
          if (input.agentId !== null && (s.frozen || row.kind === "access" || input.agentId !== s.agentId)) throw notFound();
          patch = { ...patch, assigneeAgentId: input.agentId, status: row.status === "needs_owner" ? "needs_owner" : "review" };
        } else if (input.action === "review") {
          patch.status = "review";
          // Explicit admin review can rebase a changed, now-understood expired entitlement;
          // it never executes or chooses a price, and the next action uses a new version.
          if (actor.role === "admin" && !s.frozen && s.expired && s.effective) {
            patch.kind = s.kind; patch.originSubscriptionId = s.effective.id; patch.originFingerprint = originFingerprint(s.effective);
            if (s.kind === "access") patch.assigneeAgentId = null;
          }
        } else if (input.action === "need_info") {
          patch.status = "needs_owner"; publicReason = input.reason!;
        } else if (input.action === "close") {
          patch.status = "closed"; patch.openSlot = null; patch.closedAt = now; publicReason = input.reason!;
        } else {
          // Claim unique (requestId, executionSlot=1) before any effect. Rollback removes
          // claim AND effect on every error; no separately committed "processing" state.
          claimId = nanoid();
          await event(tx, row, actor, { id: claimId, operation: "decision", commandKeyHash: commandHash(actor, input.key), fingerprint,
            action: "execute", outcome: "claimed", executionSlot: 1, toStatus: "activated", toVersion: row.version + 1, createdAt: now });
          const oldSubs = await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.storeId, row.storeId));
          effect = await deps.effect(tx, { storeId: row.storeId, requestId: row.id, actor, months: input.months!, now });
          await verifyEffect(tx, effect, row, actor, now, new Set(oldSubs.map(x => x.id)));
          patch = { ...patch, status: "activated", openSlot: null, closedAt: now, subscriptionId: effect.subscriptionId, commissionId: effect.commissionId, endDate: effect.endDate };
          await tx.update(events).set({ outcome: "succeeded", effectId: nanoid(), subscriptionId: effect.subscriptionId, commissionId: effect.commissionId,
            startDate: effect.startDate, endDate: effect.endDate }).where(and(eq(events.id, claimId), eq(events.outcome, "claimed")));
          invalidateStore = row.storeId;
        }
        patch.publicReason = publicReason;
        await tx.update(requests).set(patch).where(and(eq(requests.id, row.id), eq(requests.version, input.version)));
        if (!claimId) await event(tx, row, actor, { operation: "decision", commandKeyHash: commandHash(actor, input.key), fingerprint, action: input.action,
          toStatus: patch.status ?? row.status, toVersion: row.version + 1, publicReason,
          toAssigneeAgentId: "assigneeAgentId" in patch ? patch.assigneeAgentId : row.assigneeAgentId,
          internalReason: ["review", "assign"].includes(input.action) ? input.reason ?? null : null, createdAt: now });
        const result = await requestById(tx, row.id);
        // Re-read persisted request as well as actual effect before reporting activation.
        if (effect && (result.status !== "activated" || result.subscriptionId !== effect.subscriptionId || result.openSlot !== null)) throw new Error("receipt state mismatch");
        if (effect && claimId) {
          const [finalReceipt] = await tx.select().from(events).where(and(eq(events.id, claimId), eq(events.requestId, row.id), eq(events.storeId, row.storeId))).limit(1).for("update");
          if (!finalReceipt || finalReceipt.outcome !== "succeeded" || finalReceipt.executionSlot !== 1 || !finalReceipt.effectId ||
              finalReceipt.actorRole !== actor.role || finalReceipt.actorId !== actor.id || finalReceipt.commandKeyHash !== commandHash(actor, input.key) ||
              finalReceipt.fingerprint !== fingerprint || finalReceipt.subscriptionId !== effect.subscriptionId || finalReceipt.commissionId !== effect.commissionId ||
              finalReceipt.toStatus !== "activated" || finalReceipt.toVersion !== result.version ||
              finalReceipt.startDate?.getTime() !== effect.startDate.getTime() || finalReceipt.endDate?.getTime() !== effect.endDate.getTime() ||
              result.endDate?.getTime() !== effect.endDate.getTime()) throw new Error("final receipt mismatch");
        }
        return { value: await operatorDTO(tx, result, actor, effect ? { ...s, expired: false } : s) };
      });
      if ("error" in outcome && outcome.error) throw outcome.error;
      if (invalidateStore) {
        try { await deps.invalidate(invalidateStore); }
        catch { deps.log("renewal_cache_invalidation_failed", { operation: "execute" }); }
      }
      return outcome.value!;
    });
  }
  return { mine, submit, reply, listForOperator, detailForOperator, decideForOperator };
}

const service = createRenewalRequestsService({ db, enabled: renewalRequestsEnabled, now: () => new Date(), effect: executeRequestEffect,
  invalidate: async storeId => { await queryCache.invalidate(`sub:${storeId}`); },
  log: (event, data) => console.warn(`[${event}]`, data),
});
export const { mine, submit, reply, listForOperator, detailForOperator, decideForOperator } = service;
