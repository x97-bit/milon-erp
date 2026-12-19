import type { QueueFilter } from "@shared/renewalRequests";
import { initialOperatorFilter } from "@/components/renewals/operatorSupport";

export const adminNavigationGroups = [
  { ar: "اليوم", en: "Today", paths: ["/super-admin"] },
  { ar: "المتاجر والأعمال", en: "Stores & business", paths: ["/super-admin/management", "/super-admin/agents", "/super-admin/subscription-plans", "/super-admin/usage"] },
  { ar: "التشغيل والأمان", en: "Operations & security", paths: ["/super-admin/audit-log", "/super-admin/monitoring", "/super-admin/backups"] },
  { ar: "الدعم", en: "Support", paths: ["/super-admin/support"] },
] as const;

export function renewalFilter(search: string, now = new Date()): QueueFilter {
  const p = new URLSearchParams(search);
  const fallback = initialOperatorFilter(now);
  const from = p.get("from"), to = p.get("to");
  const raw = p.get("status");
  const status: QueueFilter["status"] = raw === "all" || raw === "received" || raw === "review" || raw === "needs_owner" || raw === "activated" || raw === "closed" ? raw : "actionable";
  const valid = from && to && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to)) && Date.parse(from) < Date.parse(to);
  return { from: valid ? new Date(from).toISOString() : fallback.from, to: valid ? new Date(to).toISOString() : fallback.to, status, limit: 20 };
}

/** The URL itself is the list state: reload, deep link and browser Back preserve it. */
export function renewalHref(filter: QueueFilter, request?: string, cursor?: string): string {
  const p = new URLSearchParams({ decision: "renewals", from: filter.from, to: filter.to, status: filter.status });
  if (request) p.set("request", request);
  if (cursor) p.set("cursor", cursor);
  return `/super-admin?${p}`;
}

export function ticketHref(id: string): string {
  return `/super-admin/support?${new URLSearchParams({ ticket: id, status: "all" })}`;
}
export function proposalHref(id: string): string {
  return `/super-admin/subscription-plans?${new URLSearchParams({ revision: id })}`;
}
export function versionedProposalHref(id: string, planId: string): string {
  return `/super-admin/subscription-plans?${new URLSearchParams({ proposal: id, plan: planId, workflow: "v2" })}`;
}
export function awaitingAdminReply(ticket: { status: string; lastReplyBy?: string | null }): boolean {
  return (ticket.status === "open" || ticket.status === "in_progress") && (ticket.lastReplyBy == null || ticket.lastReplyBy === "store");
}
export function isPendingProposal(revision: { action: string; processedAt?: unknown }): boolean {
  return revision.action === "proposed" && !revision.processedAt;
}
export function ageHours(value: string | Date | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time <= now ? Math.floor((now - time) / 3_600_000) : null;
}
export type ReadState = "loading" | "unverified" | "ready";
/** Cached rows are deliberately not treated as confirmed while reading or after failure. */
export function confirmedRead(query: { data?: unknown; error?: unknown; isFetching?: boolean; isLoading?: boolean }): ReadState {
  if (query.error) return "unverified";
  if (query.isFetching || query.isLoading) return "loading";
  return query.data === undefined ? "unverified" : "ready";
}
