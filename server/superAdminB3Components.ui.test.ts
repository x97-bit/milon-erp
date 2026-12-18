/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import { NeedsAction } from "@/components/super-admin/b3/NeedsAction";
import { DecisionFirstContent } from "@/components/super-admin/b3/DecisionFirstContent";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { publishSessionChange } from "@/lib/sessionEvents";
const flag = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/useRenewalRequestsFeature", () => ({ get RENEWAL_REQUESTS_CLIENT() { return flag.enabled; } }));
let root: Root, container: HTMLDivElement, queryClient: QueryClient;
type Request = { path: string; ok: (data: unknown) => void; fail: () => void };
let pending: Request[], calls: string[];
const ticket = { id: "synthetic-ticket", subject: "Synthetic waiting subject", status: "open", lastReplyBy: "store", lastReplyAt: "2026-12-09T10:00:00Z", createdAt: "2026-12-09T09:00:00Z" };
async function flush() { await act(async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); }
function request(path: string) { const index = pending.findIndex(r => r.path === path); expect(index).toBeGreaterThanOrEqual(0); return pending.splice(index, 1)[0]; }
async function complete(path: string, data: unknown) { await act(async () => request(path).ok(data)); await flush(); }
async function mount(guarded = false, path = "/super-admin") {
  const client = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
    calls.push(op.path); pending.push({ path: op.path, ok(data) { observer.next({ result: { data } }); observer.complete(); }, fail() { observer.error(TRPCClientError.from({ error: { code: -32603, message: "Synthetic read failure", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } })); } }); return () => {};
  })] });
  const child = path === "/super-admin" ? createElement(NeedsAction) : createElement(DecisionFirstContent, null, createElement("div", { "data-child": true }, "Original page"));
  await act(async () => root.render(createElement(trpc.Provider, { client, queryClient }, createElement(QueryClientProvider, { client: queryClient }, createElement(Router, { hook: memoryLocation({ path }).hook }, guarded ? createElement(SuperAdminRoute, null, child) : child)))));
  await flush();
}
beforeEach(() => { vi.stubGlobal("React", React); vi.stubGlobal("fetch", vi.fn(() => { throw Error("Network forbidden"); })); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; flag.enabled = true; pending = []; calls = []; queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); queryClient.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("B3 actual components, intercepted synthetic transport", () => {
  it("queries independent sources and links a waiting ticket and proposal to exact IDs", async () => {
    await mount();
    expect(calls).toContain("superAdmin.waitingTicketDecision"); expect(calls).toContain("superAdmin.pendingPriceDecision"); expect(calls).toContain("superAdmin.backupMonitoring");
    await complete("renewals.enabled", true); await complete("renewals.queue", { items: [], total: 0, nextCursor: null });
    await complete("superAdmin.waitingTicketDecision", { first: { ...ticket, waitingSince: ticket.lastReplyAt }, total: 1 });
    await complete("superAdmin.pendingPriceDecision", { first: { id: "synthetic-proposal", planId: "plan", workflow: "legacy", createdAt: "2026-12-09" }, total: 1, v2Enabled: false });
    await complete("superAdmin.backupMonitoring", { restoreDrill: { ok: false, status: "stale" }, lastRestoreDrill: { restoreDrillAt: "2026-12-01" } });
    const hrefs = Array.from(container.querySelectorAll("a")).map(a => a.getAttribute("href"));
    expect(hrefs).toContain("/super-admin/support?ticket=synthetic-ticket&status=all");
    expect(hrefs).toContain("/super-admin/subscription-plans?revision=synthetic-proposal");
    expect(hrefs).toContain("/super-admin/backups#restore-drill");
    expect(container.textContent).toContain("آخر تمرين ناجح قديم");
    expect(container.querySelector('[data-testid="b3-renewal-alert"]')?.getAttribute("href")).toContain("decision=renewals");
    expect(calls.some(c => /decide|Reply|approve/i.test(c))).toBe(false);
  });
  it("fails one source without claiming no requests or hiding another confirmed item", async () => {
    await mount(); await complete("superAdmin.waitingTicketDecision", { first: { ...ticket, waitingSince: ticket.lastReplyAt }, total: 1 });
    await act(async () => request("superAdmin.pendingPriceDecision").fail()); await flush();
    const sections = Array.from(container.querySelectorAll(".xm-b3-read"));
    const failed = sections.find(s => s.textContent?.includes("اقتراح سعر"))!;
    expect(failed.textContent).toContain("تعذر التحقق"); expect(failed.textContent).not.toContain("لا توجد اقتراحات");
    expect(container.textContent).toContain("Synthetic waiting subject");
  });
  it("uses the whole-predicate server count and versioned proposal destination", async () => {
    await mount(); await complete("superAdmin.waitingTicketDecision", { first: { ...ticket, waitingSince: ticket.lastReplyAt }, total: 130 });
    await complete("superAdmin.pendingPriceDecision", { total: 7, legacyTotal: 1, v2Total: 6, v2Enabled: true, first: { id: "v2-proposal", planId: "versioned-plan", workflow: "v2", createdAt: "2026-12-01" } });
    expect(container.textContent).toContain("130");
    expect(Array.from(container.querySelectorAll("a")).map(a => a.getAttribute("href"))).toContain("/super-admin/subscription-plans?proposal=v2-proposal&plan=versioned-plan&workflow=v2");
    expect(container.textContent).toContain("يشمل اقتراحات التسعير ذات النسخة الثانية");
    expect(calls).not.toContain("support.adminList"); expect(calls).not.toContain("superAdmin.listSubscriptionPlans");
  });
  it("does not query renewal queue when feature is disabled", async () => {
    flag.enabled = false; await mount(); expect(calls).not.toContain("renewals.queue"); expect(calls).not.toContain("renewals.enabled");
    expect(container.textContent).toContain("لا توجد قراءة للعدد");
  });
  it("does not alter other page content or start decision queries there", async () => {
    await mount(false, "/super-admin/management"); expect(container.textContent).toBe("Original page"); expect(calls).toEqual([]);
  });
  it("actual guard hides all decision rows before re-verification, even with late replies", async () => {
    await mount(true); expect(calls).toEqual(["users.me"]); expect(container.querySelector('[data-testid="b3-needs-action"]')).toBeNull();
    await complete("users.me", { openId: "synthetic-admin", role: "admin", username: "synthetic" });
    await complete("superAdmin.waitingTicketDecision", { first: { ...ticket, waitingSince: ticket.lastReplyAt }, total: 1 });
    expect(container.textContent).toContain("Synthetic waiting subject");
    const old = request("superAdmin.pendingPriceDecision");
    await act(async () => publishSessionChange()); await flush();
    expect(container.querySelector('[data-testid="b3-needs-action"]')).toBeNull(); expect(container.textContent).not.toContain("Synthetic waiting subject");
    await complete("users.me", { openId: "other-user", role: "user" });
    await act(async () => old.ok({ first: null, total: 0 })); await flush();
    expect(container.querySelector('[data-testid="b3-needs-action"]')).toBeNull();
  });
  it("opens a real renewal detail and returns to the identical list URL/filter and opener", async () => {
    const path = "/super-admin?decision=renewals&from=2026-12-01T21%3A00%3A00.000Z&to=2026-12-10T21%3A00%3A00.000Z&status=review";
    await mount(false, path);
    await complete("users.me", { openId: "synthetic-admin", role: "admin" });
    await complete("renewals.enabled", true);
    const item = { id: "synthetic-renewal", reference: "LAB-R-1", kind: "renewal", status: "review", version: 1, createdAt: "2026-12-02T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z", publicReason: null, endDate: null, storeName: "Synthetic renewal store", assigneeAgentId: null, assigneeName: null, lastAction: "review", ownerMessage: null, allowedActions: [] };
    await complete("renewals.queue", { total: 1, items: [item], nextCursor: null });
    const opener = container.querySelector<HTMLAnchorElement>("#xm-b3-request-synthetic-renewal")!;
    expect(opener).not.toBeNull();
    const detailUrl = opener.getAttribute("href")!;
    await act(async () => opener.click()); await flush();
    await complete("renewals.detail", item);
    expect(container.querySelector('[data-testid="operator-detail"]')).not.toBeNull();
    const back = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).find(a => a.textContent?.includes("بنفس الفلاتر"))!;
    const backUrl = back.getAttribute("href")!;
    expect(new URL(backUrl, "https://local.invalid").searchParams.get("status")).toBe("review");
    expect(new URL(detailUrl, "https://local.invalid").searchParams.get("from")).toBe(new URL(backUrl, "https://local.invalid").searchParams.get("from"));
    await act(async () => back.click()); await flush();
    await complete("renewals.queue", { total: 1, items: [item], nextCursor: null });
    expect(container.querySelector('[data-testid="operator-detail"]')).toBeNull();
    expect(document.activeElement?.id).toBe("xm-b3-request-synthetic-renewal");
    expect(calls.some(c => c === "renewals.decide")).toBe(false);
  });

});
