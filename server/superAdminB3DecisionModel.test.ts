import { describe, expect, it } from "vitest";
import { adminNavigationGroups, ageHours, awaitingAdminReply, confirmedRead, isPendingProposal, proposalHref, renewalFilter, renewalHref, ticketHref } from "../client/src/components/super-admin/b3/decisionModel";

describe("B3 decision-first contracts", () => {
  it("retains nine destinations in four groups, without /admin or HR changes", () => {
    expect(adminNavigationGroups).toHaveLength(4);
    const paths = adminNavigationGroups.flatMap(g => [...g.paths]);
    expect(new Set(paths).size).toBe(9);
    expect(paths).not.toContain("/admin");
    expect(paths).not.toContain("/hr");
  });
  it("never treats a read failure or cached refreshing data as an empty confirmed result", () => {
    expect(confirmedRead({ data: { total: 0 }, error: new Error("offline") })).toBe("unverified");
    expect(confirmedRead({ data: { total: 10 }, isFetching: true })).toBe("loading");
    expect(confirmedRead({})).toBe("unverified");
    expect(confirmedRead({ data: { total: 0 } })).toBe("ready");
  });
  it("waits for the admin reply, not simply an unread badge", () => {
    expect(awaitingAdminReply({ status: "open", lastReplyBy: "store" })).toBe(true);
    expect(awaitingAdminReply({ status: "in_progress", lastReplyBy: null })).toBe(true);
    expect(awaitingAdminReply({ status: "open", lastReplyBy: "admin" })).toBe(false);
    expect(awaitingAdminReply({ status: "closed", lastReplyBy: "store" })).toBe(false);
    expect(awaitingAdminReply({ status: "resolved", lastReplyBy: "store" })).toBe(false);
  });
  it("includes only unprocessed proposals", () => {
    expect(isPendingProposal({ action: "proposed", processedAt: null })).toBe(true);
    expect(isPendingProposal({ action: "proposed", processedAt: new Date() })).toBe(false);
    expect(isPendingProposal({ action: "approved" })).toBe(false);
  });
  it("retains exact filter and cursor through detail/list links including encoded identifiers", () => {
    const filter = { from: "2026-12-01T21:00:00.000Z", to: "2026-12-10T21:00:00.000Z", status: "review" as const, limit: 20 };
    const detail = renewalHref(filter, "id &/=?", "cursor&");
    const url = new URL(detail, "https://local.invalid");
    expect(url.searchParams.get("request")).toBe("id &/=?");
    expect(url.searchParams.get("cursor")).toBe("cursor&");
    expect(renewalFilter(url.search)).toEqual(filter);
    expect(renewalHref(renewalFilter(url.search), undefined, url.searchParams.get("cursor")!)).toBe(renewalHref(filter, undefined, "cursor&"));
    expect(new URL(ticketHref("ticket&"), "https://local.invalid").searchParams.get("ticket")).toBe("ticket&");
    expect(new URL(proposalHref("proposal&"), "https://local.invalid").searchParams.get("revision")).toBe("proposal&");
  });
  it("recovers invalid periods without silently widening valid filters", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const valid = renewalFilter("?from=2026-01-01&to=2026-01-05&status=all", now);
    expect(valid.from).toBe("2026-01-01T00:00:00.000Z");
    expect(valid.status).toBe("all");
    const invalid = renewalFilter("?from=NaN&to=broken&status=unsafe", now);
    expect(Number.isFinite(Date.parse(invalid.from))).toBe(true);
    expect(invalid.status).toBe("actionable");
  });
  it("does not invent a zero-hour age for missing or future dates", () => {
    expect(ageHours(null)).toBeNull();
    expect(ageHours("invalid")).toBeNull();
    expect(ageHours("2027-01-01", Date.parse("2026-01-01"))).toBeNull();
    expect(ageHours("2026-12-09T00:00:00Z", Date.parse("2026-12-10T03:00:00Z"))).toBe(27);
  });
});
