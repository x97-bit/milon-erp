// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ language: "ar", catalog: {} as any, awaiting: {} as any, history: {} as any, inputs: [] as any[], refetchCatalog: vi.fn(), refetchAwaiting: vi.fn(), refetchHistory: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: mocks.language, isRtl: mocks.language === "ar", text: (ar: string, en: string) => mocks.language === "ar" ? ar : en }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/platformFinance/VersionedPlanDialog", () => ({ default: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: { superAdmin: {
  finance: { flags: { useQuery: () => ({ data: { planApprovals: false } }) } },
  listSubscriptionPlanCatalog: { useQuery: () => mocks.catalog },
  awaitingSubscriptionPlanDecisions: { useQuery: (input: any) => { mocks.inputs.push(["awaiting", input]); return mocks.awaiting; } },
  subscriptionPlanDecisionLog: { useQuery: (input: any) => { mocks.inputs.push(["history", input]); return mocks.history; } },
  proposeSubscriptionPlanUpdate: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
  approveSubscriptionPlan: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
  retireSubscriptionPlan: { useMutation: () => ({ isPending: false, mutate: vi.fn() }) },
} } }));
import SuperAdminSubscriptionPlans from "../client/src/pages/SuperAdminSubscriptionPlans";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
const plan = { id: "synthetic-plan", planKey: "basic", name: "Synthetic plan", status: "approved", annualAmountIQD: 100000, effectiveAnnualAmountIQD: 100000, maxUsers: 3, maxProducts: 400, maxMonthlySales: 900, storageQuotaMB: 1024, effectiveFrom: "2026-01-01" };
const revision = { id: "proposal-a", planId: plan.id, action: "proposed", processedAt: null, snapshot: JSON.stringify({ ...plan, annualAmountIQD: 150000 }), reason: "Synthetic price reason", changedBy: "synthetic-proposer", createdAt: "2026-12-09T10:00:00Z", currentPlan: plan };
const query = (data: any, refetch: any) => ({ data, error: null, isLoading: false, isFetching: false, refetch });
const buttons = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].filter(el => el.textContent?.trim() === text);
const section = (id: string) => container.querySelector<HTMLElement>(`section[aria-labelledby="${id}"]`)!;
async function render() { await act(async () => root.render(createElement(SuperAdminSubscriptionPlans))); }
async function click(button: HTMLButtonElement) { expect(button).toBeTruthy(); await act(async () => button.click()); }
beforeEach(() => {
  vi.clearAllMocks(); mocks.inputs = []; mocks.language = "ar"; vi.stubGlobal("React", React);
  window.history.replaceState({}, "", "/super-admin/subscription-plans");
  mocks.catalog = query({ plans: [{ ...plan }], readAt: "2026-12-09T10:01:00Z" }, mocks.refetchCatalog);
  mocks.awaiting = query({ items: [{ ...revision }], hasMore: true, readAt: "2026-12-09T10:01:00Z" }, mocks.refetchAwaiting);
  mocks.history = query({ items: [{ ...revision, id: "history-a", action: "approved", changedBy: "synthetic-decider", reason: "Synthetic decision reason" }], hasMore: true, readAt: "2026-12-09T10:01:00Z" }, mocks.refetchHistory);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("B4 actual plans page reads", () => {
  it("consumes B3 V2 proposal and plan together and explicitly refuses confirmation while finance is OFF", async () => {
    window.history.replaceState({}, "", "/super-admin/subscription-plans?proposal=v2-77&plan=synthetic-plan&workflow=v2&period=week");
    mocks.awaiting.data.items = [{ ...revision, id: "v2-77" }];
    await render();
    expect(mocks.inputs.filter(i => i[0] === "awaiting").at(-1)).toEqual(["awaiting", { page: 1, pageSize: 20, revisionId: "v2-77", planId: "synthetic-plan", workflow: "v2" }]);
    expect(container.textContent).toContain("مسار الاعتماد بالإصدار متوقف");
    expect(buttons(section("pending-revisions-heading"), "اعتماد")[0].disabled).toBe(true);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await click(buttons(section("pending-revisions-heading"), "العودة إلى القائمة")[0]);
    expect(window.location.search).toBe("?period=week");
  });
  it("consumes the exact B3 proposal link, preserves unrelated URL filters, and never opens an unrelated row", async () => {
    window.history.replaceState({}, "", "/super-admin/subscription-plans?revision=target-77&period=week");
    mocks.awaiting.data.items = []; mocks.awaiting.data.hasMore = false;
    await render();
    expect(mocks.inputs.filter(i => i[0] === "awaiting").at(-1)).toEqual(["awaiting", { page: 1, pageSize: 20, revisionId: "target-77" }]);
    expect(section("pending-revisions-heading").textContent).toContain("لم يُفتح اقتراح آخر");
    expect(buttons(section("pending-revisions-heading"), "اعتماد")).toHaveLength(0);
    await click(buttons(section("pending-revisions-heading"), "العودة إلى القائمة")[0]);
    expect(window.location.search).toBe("?period=week");
    expect(mocks.inputs.filter(i => i[0] === "awaiting").at(-1)).toEqual(["awaiting", { page: 1, pageSize: 20 }]);
  });
  it("separates awaiting rows from the decision log and shows effective/proposed/delta, actor/time/reason", async () => {
    await render(); const pending = section("pending-revisions-heading"), history = section("history-revisions-heading");
    expect(pending.textContent).toContain("synthetic-proposer"); expect(pending.textContent).toContain("Synthetic price reason");
    expect(pending.textContent).toContain("09/12/2026 13:00");
    const comparison = pending.querySelector('[aria-label="مقارنة السعر"]')!;
    for (const amount of ["100,000 IQD", "150,000 IQD", "50,000 IQD"]) expect(comparison.textContent).toContain(amount);
    expect(history.textContent).toContain("synthetic-decider"); expect(history.textContent).not.toContain("Synthetic price reason");
    expect(buttons(history, "اعتماد")).toHaveLength(0);
  });
  it("paginates the decision log independently, keeps awaiting on its page and refreshes all reads without resetting", async () => {
    await render(); await click(buttons(section("history-revisions-heading"), "التالي")[0]);
    expect(mocks.inputs.at(-1)).toEqual(["history", { page: 2, pageSize: 20 }]);
    expect(mocks.inputs.filter(i => i[0] === "awaiting").at(-1)).toEqual(["awaiting", { page: 1, pageSize: 20 }]);
    await click(buttons(container, "تحديث")[0]);
    for (const refetch of [mocks.refetchCatalog, mocks.refetchAwaiting, mocks.refetchHistory]) expect(refetch).toHaveBeenCalledTimes(1);
    expect(section("history-revisions-heading").textContent).toContain("2");
  });
  it("reaches the last result and disables next only for that list", async () => {
    mocks.history.data.items[0].reason = "Synthetic last decision"; mocks.history.data.hasMore = false;
    await render(); expect(section("history-revisions-heading").textContent).toContain("Synthetic last decision");
    expect(buttons(section("history-revisions-heading"), "التالي")[0].disabled).toBe(true);
    expect(buttons(section("pending-revisions-heading"), "التالي")[0].disabled).toBe(false);
  });
  it("keeps awaiting data useful while history loads and does not claim a failed read is empty", async () => {
    mocks.history = query(undefined, mocks.refetchHistory); mocks.history.error = new Error("Synthetic unavailable");
    await render(); expect(section("pending-revisions-heading").textContent).toContain("synthetic-proposer");
    expect(section("history-revisions-heading").querySelector('[role="alert"]')).not.toBeNull();
    expect(section("history-revisions-heading").textContent).not.toContain("لا توجد قرارات");
    await click(buttons(section("history-revisions-heading"), "إعادة المحاولة")[0]); expect(mocks.refetchHistory).toHaveBeenCalledTimes(1);
  });
  it("never offers price approval to reactivate a retired plan, or invents an effective zero", async () => {
    mocks.awaiting.data.items[0].currentPlan = { ...plan, status: "retired", effectiveAnnualAmountIQD: null };
    await render(); const pending = section("pending-revisions-heading");
    expect(buttons(pending, "اعتماد")[0].disabled).toBe(true); expect(pending.textContent).toContain("إعادة التفعيل قرار منفصل");
    expect(pending.querySelector('[aria-label="مقارنة السعر"]')!.textContent).toContain("غير سارٍ أو غير متاح");
    expect([...pending.querySelectorAll('[aria-label="مقارنة السعر"] dd')].some(el => el.textContent === "0 IQD")).toBe(false);
  });
  it("blocks approval when the authoritative awaiting read failed, preserving stale rows for review", async () => {
    mocks.awaiting.error = new Error("Synthetic failed refresh"); await render();
    expect(section("pending-revisions-heading").textContent).toContain("synthetic-proposer");
    expect(buttons(section("pending-revisions-heading"), "اعتماد")[0].disabled).toBe(true);
  });
  it("uses English/LTR labels and preserves synthetic values and unknown actor", async () => {
    mocks.language = "en"; mocks.awaiting.data.items[0].changedBy = ""; await render();
    expect(container.querySelector('[data-milon-page="SuperAdminSubscriptionPlans"]')!.getAttribute("dir")).toBe("ltr");
    expect(section("pending-revisions-heading").textContent).toContain("Proposed by: Unavailable");
    expect(section("pending-revisions-heading").textContent).toContain("Effective price now");
    expect(section("history-revisions-heading").textContent).toContain("Decision and processed revision log");
  });
});
