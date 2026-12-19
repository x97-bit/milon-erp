// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({ enabled: true, plans: [] as any[], props: [] as any[] }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ isRtl: false, language: "en", text: (_ar: string, en: string) => en }) }));
vi.mock("@/components/platformFinance/VersionedPlanDialog", () => ({ default: (props: any) => { fake.props.push(props); return React.createElement("div", { "data-v2-link": props.proposalId }, props.plan.id); } }));
vi.mock("@/lib/trpc", () => {
  const read = (data: any) => ({ data, isLoading: false, isFetching: false, error: null, refetch: vi.fn() });
  const mutation = () => ({ isPending: false, mutate: vi.fn() });
  return { trpc: { superAdmin: {
    finance: { flags: { useQuery: () => read({ planApprovals: fake.enabled, settlements: false }) } },
    listSubscriptionPlanCatalog: { useQuery: () => read({ plans: fake.plans, readAt: new Date() }) },
    awaitingSubscriptionPlanDecisions: { useQuery: () => read({ items: [], hasMore: false, readAt: new Date() }) },
    subscriptionPlanDecisionLog: { useQuery: () => read({ items: [], hasMore: false, readAt: new Date() }) },
    proposeSubscriptionPlanUpdate: { useMutation: mutation }, approveSubscriptionPlan: { useMutation: mutation }, retireSubscriptionPlan: { useMutation: mutation },
  } } };
});
import SuperAdminSubscriptionPlans from "../client/src/pages/SuperAdminSubscriptionPlans";
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; fake.enabled = true; fake.props = [];
  fake.plans = ["target-plan", "unrelated-plan"].map(id => ({ id, planKey: id, name: id, status: "approved", annualAmountIQD: 75000, maxUsers: 3, maxProducts: 100, maxMonthlySales: 100, storageQuotaMB: 200, effectiveFrom: new Date() }));
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function render(query: string) { window.history.replaceState({}, "", `/super-admin/subscription-plans${query}`); await act(async () => root.render(createElement(SuperAdminSubscriptionPlans))); }
describe("B6 actual page V2 deep link", () => {
  it("opens target plan and exact pending proposal contract without using unrelated row", async () => { await render("?proposal=target-proposal&plan=target-plan&workflow=v2&period=week"); const last = fake.props.at(-1); expect(last.plan.id).toBe("target-plan"); expect(last.proposalId).toBe("target-proposal"); expect(document.querySelector('[data-v2-link="target-proposal"]')).not.toBeNull(); });
  it("OFF V2 workflow opens no legacy or unrelated proposal", async () => { fake.enabled = false; await render("?proposal=target-proposal&plan=target-plan&workflow=v2"); expect(fake.props).toHaveLength(0); expect(document.body.textContent).toContain("Versioned approval is OFF"); });
  it("missing target plan opens no fallback row", async () => { await render("?proposal=target-proposal&plan=missing-plan&workflow=v2"); expect(fake.props).toHaveLength(0); expect(document.body.textContent).toContain("Linked plan unavailable"); });
});
