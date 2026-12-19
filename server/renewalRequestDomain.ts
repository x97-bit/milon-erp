import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { renewalRequests } from "../drizzle/renewalRequestsSchema";
import type { RenewalRequestRow } from "../drizzle/renewalRequestsSchema";
import { stores } from "../drizzle/schema";
import type { Decision, DecisionAction, OwnerRequest, RenewalActor, RenewalKind } from "../shared/renewalRequests";
import { pickEffectiveSubscription } from "./subscriptionEffective";
import { subscriptionAccessStatus, subscriptionExpiryOrigin } from "./subscriptionAccess";

export const openStates = ["received", "review", "needs_owner"] as const;
export const notFound = () => new TRPCError({ code: "NOT_FOUND", message: "الطلب غير متاح" });
export const conflict = () => new TRPCError({ code: "CONFLICT", message: "تغير الطلب. حدّث البيانات وحاول مرة أخرى." });
export const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const commandHash = (actor: { role: string; id: string }, key: string): string => digest([actor.role, actor.id, key]);
export const decisionFingerprint = (input: Decision): string => digest([input.id, input.version, input.action, input.reason ?? null, input.months ?? null, input.agentId ?? null]);
export function originFingerprint(subscription: { id: string; plan: string; status: string; startDate: Date; endDate: Date | null; updatedAt: Date }): string {
  return digest([subscription.id, subscription.plan, subscription.status, subscription.startDate, subscription.endDate, subscription.updatedAt]);
}

export function entitlement(rows: any[], now: Date): { effective: any; kind: RenewalKind; expired: boolean; frozen: boolean } {
  const effective = pickEffectiveSubscription(rows, now);
  const status = subscriptionAccessStatus(effective, now);
  const origin = subscriptionExpiryOrigin(effective);
  const end = effective?.endDate == null ? NaN : new Date(effective.endDate).getTime();
  return { effective, expired: Boolean(effective) && status === "expired" && Number.isFinite(end) && end < now.getTime(), frozen: status === "suspended" || status === "cancelled",
    kind: origin === "trial" ? "activation" : origin === "paid" ? "renewal" : "access" };
}

export function ownerDTO(row: RenewalRequestRow): OwnerRequest {
  return { id: row.id, reference: row.reference, kind: row.kind, status: row.status, version: row.version,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), publicReason: row.publicReason,
    endDate: row.endDate?.toISOString() ?? null };
}
export function actionsFor(row: RenewalRequestRow, actor: RenewalActor, executable: boolean): DecisionAction[] {
  if (row.openSlot !== 1) return [];
  const result: DecisionAction[] = row.status === "needs_owner" ? ["close"] : ["review", "need_info", "close"];
  if (executable && row.status === "review" && row.kind !== "access" && (actor.role === "agent" || row.assigneeAgentId === null)) result.push("execute");
  if (actor.role === "admin") result.push("assign");
  return result;
}

/** SQL equivalent of pickEffectiveSubscription: blockers newer than any live row
 * take precedence, then longest live row, otherwise longest/newest historical row.
 * Identifiers are trusted Drizzle columns and values are bound parameters, never client SQL.
 */
export function effectiveSubscriptionId(storeColumn: SQL | typeof stores.id, now: Date): SQL {
  // Raw SQL Date parameters otherwise use the mysql2 connection's local timezone,
  // unlike Drizzle timestamp column encoders. Bind an explicit UTC datetime string.
  const at = now.toISOString().replace("T", " ").replace("Z", "");
  // Nest the column so Drizzle's single-table SELECT projection cannot strip its
  // table qualification inside this correlated subquery (MySQL ambiguous id).
  const storeScope = sql`${storeColumn}`;
  return sql`(select es.id from subscriptions es where es.store_id = ${storeScope}
    order by
      case when exists(select 1 from subscriptions lv where lv.store_id = es.store_id and lv.status = 'active' and (lv.end_date is null or lv.end_date >= ${at})) then
        case when es.status in ('suspended','cancelled') and es.updated_at >
          (select max(lc.created_at) from subscriptions lc where lc.store_id = es.store_id and lc.status = 'active' and (lc.end_date is null or lc.end_date >= ${at})) then 0
        when es.status = 'active' and (es.end_date is null or es.end_date >= ${at}) then 1 else 2 end
      else 1 end,
      case when es.status in ('suspended','cancelled') and exists(select 1 from subscriptions bl where bl.store_id = es.store_id and bl.status = 'active' and (bl.end_date is null or bl.end_date >= ${at})) then es.updated_at else null end desc,
      (es.end_date is null) desc, es.end_date desc, es.created_at desc, es.id desc limit 1)`;
}

/** Commissions are not assignments by themselves. Only a unique, active agent,
 * whose non-cancelled relation references the CURRENT effective subscription,
 * can be selected. Old/null subscription links are deliberately insufficient.
 */
export function currentAgentId(storeColumn: SQL | typeof stores.id, now: Date): SQL {
  const effective = effectiveSubscriptionId(storeColumn, now);
  const storeScope = sql`${storeColumn}`;
  return sql`(select case when count(distinct rel.agent_id) = 1 then
      max(case when ra.is_active = 1 then rel.agent_id else null end) else null end
    from agent_commissions rel left join agents ra on ra.id = rel.agent_id
    inner join subscriptions rs on rs.id = rel.subscription_id and rs.store_id = rel.store_id
    where rel.store_id = ${storeScope} and rel.subscription_id = ${effective}
      and rs.plan in ('trial','basic')
      and rel.status in ('pending','settled','referral') and rel.type in ('new_subscription','renewal')
      and not exists(select 1 from subscriptions ambiguous where ambiguous.store_id = rs.store_id and ambiguous.id <> rs.id
        and ((ambiguous.end_date = rs.end_date) or (ambiguous.end_date is null and rs.end_date is null))
        and ambiguous.created_at = rs.created_at))`;
}
export function notFrozenScope(now: Date): SQL {
  return sql`(${stores.isActive} = 1 and exists(select 1 from subscriptions fs where fs.id = ${effectiveSubscriptionId(stores.id, now)} and fs.status in ('active','expired')))`;
}
export function validAssignmentScope(now: Date): SQL {
  return sql`(${renewalRequests.assigneeAgentId} is not null and ${notFrozenScope(now)} and ${renewalRequests.assigneeAgentId} = ${currentAgentId(stores.id, now)})`;
}
export function displayedStatus(now: Date): SQL {
  return sql`case when ${renewalRequests.openSlot} = 1 and ${renewalRequests.assigneeAgentId} is not null and not coalesce(${validAssignmentScope(now)}, false) then 'review' else ${renewalRequests.status} end`;
}
