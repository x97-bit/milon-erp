// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const fake = vi.hoisted(() => ({
    identity: { id: "agent-A", username: "synthetic-A", name: "Synthetic agent" },
    support: { account: "support-A", drafts: {}, ticketId: null },
    pending: {}, inputs: {}, writes: vi.fn(),
    createStore: vi.fn(),
    queue: vi.fn(), detailLoading: false, renewalRole: "admin",
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar, en) => en, language: "en", locale: "en", isRtl: false, setLanguage: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/branding/BrandLogo", () => ({ BrandLogo: () => null }));
vi.mock("@/hooks/useSupportDraftAccount", () => ({ useSupportDraftAccount: () => ({ verified: fake.support, retry: vi.fn() }) }));
vi.mock("@/hooks/useRenewalRequestsFeature", () => ({ RENEWAL_REQUESTS_CLIENT: true }));
vi.mock("@/components/counter/CounterPage", () => ({
    CounterPage: ({ children }) => React.createElement("div", null, children),
    CounterPageHeader: ({ title, actions }) => React.createElement("header", null, React.createElement("h1", null, title), actions),
    CounterPanel: ({ title, actions, children }) => React.createElement("section", null, React.createElement("h2", null, title), actions, children),
    CounterToolbar: ({ children }) => React.createElement("nav", null, children),
}));
vi.mock("@/components/platformFinance/VersionedPlanDialog", () => ({ default: ({ plan, proposalId, onClose }) => React.createElement("section", { role: "dialog", "data-plan": plan.id, "data-proposal": proposalId }, React.createElement("button", { onClick: onClose }, "Close versioned plan")) }));
vi.mock("@/lib/trpc", () => {
    const noRead = { invalidate: vi.fn().mockResolvedValue(undefined), fetch: vi.fn().mockResolvedValue(undefined) };
    const ticket = (id) => ({ id, subject: `Ticket ${id}`, storeName: "Synthetic store", status: "open", priority: "normal", category: "technical", createdAt: "2026-12-01", replies: [] });
    const plans = ["plan-A", "plan-B"].map(id => ({ id, name: id, planKey: "basic", status: "approved", annualAmountIQD: 100, maxUsers: 1, maxProducts: 1, maxMonthlySales: 1, storageQuotaMB: 1 }));
    const client = { superAdmin: { createStore: { mutate: (...args) => fake.createStore(...args) } }, users: { me: { query: async () => ({ role: fake.renewalRole, openId: "admin-A", platformOwner:true }) } }, renewals: { queue: { query: (...args) => fake.queue(...args) }, detail: { query: vi.fn() }, decide: { mutate: fake.writes } } };
    const procedure = (name) => ({
        ...noRead,
        useQuery: (input, options) => {
            fake.inputs[name] = { input, options };
            let data;
            if (name === "agent.me")
                data = fake.identity;
            else if (name === "agent.dashboard")
                data = { recentCommissions: [] };
            else if (name === "agent.subscriptionQuote")
                data = { amountIQD: 100, maxUsers: 1, maxProducts: 1 };
            else if (["agent.clients", "agent.commissions"].includes(name))
                data = [];
            else if (name === "agent.getNotifications")
                data = { notifications: [], unreadCount: 0 };
            else if (name === "support.adminList")
                data = { tickets: [ticket("A"), ticket("B")], total: 2 };
            else if (name === "support.adminGetById")
                data = input?.id ? ticket(input.id) : undefined;
            else if (name === "superAdmin.listStores")
                data = { stores: [], total: 0 };
            else if (["superAdmin.listSubscriptionPlans", "superAdmin.listSubscriptionPlanCatalog"].includes(name))
                data = { plans };
            else if (name === "superAdmin.finance.flags")
                data = { planApprovals: true };
            else if (["superAdmin.awaitingSubscriptionPlanDecisions", "superAdmin.subscriptionPlanDecisionLog"].includes(name))
                data = { items: [], readAt: "2026-12-01" };
            else if (name === "superAdmin.auditActionState")
                data = { canBlock: true, canUnblock: false, canRevoke: false, blockState: "unblocked" };
            else if (name === "renewals.enabled")
                data = true;
            return { data, isLoading: name === "support.adminGetById" && fake.detailLoading, isFetching: false, error: null, refetch: vi.fn(), isError: false, status: "success" };
        },
        useMutation: () => ({ isPending: !!fake.pending[name], mutate: fake.writes }),
    });
    const tree = (prefix = "") => new Proxy({}, { get: (_target, key) => key === "Provider" && !prefix ? ({ children }: { children: React.ReactNode }) => children : key === "useUtils" ? () => ({ client, support: tree("support"), superAdmin: tree("superAdmin") }) : key === "invalidate" || key === "fetch" ? noRead[key] : ["useQuery", "useMutation"].includes(key) ? procedure(prefix)[key] : tree(prefix ? `${prefix}.${key}` : key) });
    return { trpc: tree() };
});
import AgentDashboard from "@/pages/AgentDashboard";
import SuperAdminSupport from "@/pages/SuperAdminSupport";
import SuperAdminSubscriptionPlans from "@/pages/SuperAdminSubscriptionPlans";
import SuperAdminManagement from "@/pages/SuperAdminManagement";
import { SecurityActions } from "@/pages/SuperAdminAuditLog";
import { PendingDialog, PendingDialogContent } from "@/components/super-admin/PendingDialog";
import { DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { RenewalDecisionJourney } from "@/components/super-admin/b3/RenewalDecisionJourney";
import { OperatorWorkspace } from "@/components/renewals/OperatorWorkspace";
import { baghdadBounds } from "@/components/renewals/operatorSupport";
import { publishSessionChange } from "@/lib/sessionEvents";
globalThis.React = React;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container, root;
async function render(element) { await act(async () => root.render(element)); }
async function click(target) { await act(async () => target.click()); }
function button(text, scope = document) { const result = Array.from(scope.querySelectorAll("button")).find(el => el.textContent?.trim() === text); expect(result, text).toBeTruthy(); return result; }
async function type(input, value) { await act(async () => { const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function url(value) { await act(async () => window.history.pushState({}, "", value)); }
async function back() { await act(async () => { await new Promise<void>((resolve, reject) => { const timeout = setTimeout(() => { window.removeEventListener("popstate", done); reject(new Error("Native Back did not emit popstate")); }, 2000); const done = () => { clearTimeout(timeout); resolve(); }; window.addEventListener("popstate", done, { once: true }); window.history.back(); }); }); }
async function flush() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); }
beforeEach(() => {
    fake.pending = {};
    fake.inputs = {};
    fake.writes.mockClear();
    fake.createStore.mockReset();
    fake.identity = { id: "agent-A", username: "synthetic-A", name: "Synthetic agent" };
    fake.detailLoading = false;
    fake.support = { account: "support-A", drafts: {}, ticketId: null };
    localStorage.clear();
    localStorage.setItem("agent-logged-in", "true");
    window.history.replaceState({}, "", "/super-admin");
    Element.prototype.scrollIntoView ??= () => { };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
describe("ADM navigation regression", () => {
    it("ADM-01 unknown section resolves to overview and password draft survives section history only in memory", async () => {
        await url("/agent/dashboard?section=unknown"); await render(React.createElement(AgentDashboard));
        expect(container.querySelector("[role=region]")?.getAttribute("aria-labelledby")).toBe("agent-section-dashboard");
        await click(container.querySelector("#agent-section-password"));
        const password = container.querySelector('input[type="password"]'); await type(password, "synthetic-current");
        await click(container.querySelector("#agent-section-clients")); await back();
        expect(container.querySelector('input[type="password"]').value).toBe("synthetic-current");
        expect(Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index))).join(" ")).not.toContain("synthetic-current");
    });
    it("ADM-03 clearing a legacy linked proposal changes the query and native Back restores it", async () => {
        await url("/super-admin/subscription-plans?revision=revision-A"); await render(React.createElement(SuperAdminSubscriptionPlans));
        await click(button("Back to list"));
        expect(new URLSearchParams(window.location.search).get("revision")).toBeNull();
        expect(fake.inputs["superAdmin.awaitingSubscriptionPlanDecisions"].input).not.toHaveProperty("revisionId");
        await back();
        expect(fake.inputs["superAdmin.awaitingSubscriptionPlanDecisions"].input).toMatchObject({ revisionId: "revision-A" });
        expect(fake.writes).not.toHaveBeenCalled();
    });

    it("ADM-01 preserves the new-store draft through sections and native Back with synchronized pressed state", async () => {
        await url("/agent/dashboard?section=create");
        await render(React.createElement(AgentDashboard, null));
        await type(container.querySelector("#agent-store-name"), "Synthetic draft");
        await click(container.querySelector("#agent-section-clients"));
        expect(window.location.search).toBe("?section=clients");
        expect(container.querySelector("#agent-section-clients")?.getAttribute("aria-pressed")).toBe("true");
        await back();
        expect(window.location.search).toBe("?section=create");
        expect(container.querySelector("#agent-store-name").value).toBe("Synthetic draft");
        expect(container.querySelector("[role=region]")?.getAttribute("aria-labelledby")).toBe("agent-section-create");
        expect(fake.writes).not.toHaveBeenCalled();
    });
    it("ADM-01 clears all sensitive and customer draft fields when verified agent identity changes", async () => {
        await url("/agent/dashboard?section=create");
        await render(React.createElement(AgentDashboard, null));
        await type(container.querySelector("#agent-store-name"), "A-only draft");
        await type(container.querySelector("#agent-store-password"), "synthetic-password");
        fake.identity = { id: "agent-B", username: "synthetic-B", name: "Other synthetic agent" };
        await render(React.createElement(AgentDashboard, null));
        expect(container.querySelector("#agent-store-name").value).toBe("");
        expect(container.querySelector("#agent-store-password").value).toBe("");
        expect(localStorage.getItem("agent-store-name")).toBeNull();
        await type(container.querySelector("#agent-store-name"), "B-only draft");
        await act(async () => publishSessionChange());
        expect(container.querySelector("#agent-store-name").value).toBe("");
    });
    it("ADM-01 pending creation disables section and sign-out interaction without submitting a write", async () => {
        fake.pending["agent.createStore"] = true;
        await url("/agent/dashboard?section=create");
        await render(React.createElement(AgentDashboard, null));
        expect(container.querySelector("#agent-section-clients").disabled).toBe(true);
        expect(button("Sign out").disabled).toBe(true);
        expect(fake.writes).not.toHaveBeenCalled();
    });
    it("ADM-02 opens the named ticket in the URL, restores filters and row focus on native Back, and follows same-path links", async () => {
        await url("/super-admin/support");
        await render(React.createElement(SuperAdminSupport, null));
        await type(container.querySelector("#support-ticket-search"), "synthetic");
        await click(container.querySelector('[data-ticket-id="A"]'));
        expect(new URLSearchParams(window.location.search).get("ticket")).toBe("A");
        expect(container.querySelector("h1")?.textContent).toBe("Ticket A");
        expect(window.location.search).not.toContain("synthetic");
        expect(JSON.stringify(window.history.state)).not.toContain("synthetic");
        expect(fake.writes).toHaveBeenCalledTimes(1);
        await back();
        expect(container.querySelector("#support-ticket-search").value).toBe("synthetic");
        expect(document.activeElement?.getAttribute("data-ticket-id")).toBe("A");
        await url("/super-admin/support?ticket=B");
        expect(container.querySelector("h1")?.textContent).toBe("Ticket B");
        expect(fake.inputs["support.adminGetById"].input).toEqual({ id: "B" });
        expect(fake.writes).toHaveBeenCalledTimes(1); // URL synchronization never marks or replies.
    });
    it("ADM-02 read completion does not take focus from a reply field", async () => {
        await url("/super-admin/support?ticket=A");
        await render(React.createElement(SuperAdminSupport, null));
        const reply = container.querySelector("textarea");
        reply.focus();
        await render(React.createElement(SuperAdminSupport, null));
        expect(document.activeElement).toBe(reply);
    });
    it("ADM-03 plan/revision queries and V2 dialog follow current links and reopen after close plus Back", async () => {
        await url("/super-admin/subscription-plans?workflow=v2&plan=plan-A&proposal=proposal-A");
        await render(React.createElement(SuperAdminSubscriptionPlans, null));
        expect(document.querySelector('[data-plan="plan-A"]')?.getAttribute("data-proposal")).toBe("proposal-A");
        await url("/super-admin/subscription-plans?workflow=v2&plan=plan-B&proposal=proposal-B");
        expect(fake.inputs["superAdmin.awaitingSubscriptionPlanDecisions"].input).toMatchObject({ revisionId: "proposal-B", planId: "plan-B" });
        expect(document.querySelector('[data-plan="plan-B"]')?.getAttribute("data-proposal")).toBe("proposal-B");
        await click(button("Close versioned plan"));
        expect(document.querySelector('[data-plan]')).toBeNull();
        await back();
        expect(document.querySelector('[data-plan="plan-B"]')).not.toBeNull();
        await url("/super-admin/subscription-plans?revision=revision-C");
        expect(fake.inputs["superAdmin.awaitingSubscriptionPlanDecisions"].input).toMatchObject({ revisionId: "revision-C" });
        expect(fake.writes).not.toHaveBeenCalled();
    });
    it("ADM-03 unavailable linked plan never opens a different plan", async () => {
        await url("/super-admin/subscription-plans?workflow=v2&plan=missing&proposal=missing");
        await render(React.createElement(SuperAdminSubscriptionPlans, null));
        expect(document.querySelector('[data-plan]')).toBeNull();
        expect(container.textContent).toContain("Linked plan unavailable");
    });
    it("ADM-05 opens a real alert dialog, puts focus on Cancel, and Escape restores the exact action opener", async () => {
        await render(React.createElement(SecurityActions, { row: { id: "event-A", ipAddress: "198.51.100.5", action: "login_failure" }, text: (_ar, en) => en, onFocusIp: vi.fn(), onFocusUser: vi.fn() }));
        const opener = button("Block IP for 24 hours");
        opener.focus();
        await click(opener);
        const alert = document.querySelector('[role="alertdialog"]');
        expect(alert).not.toBeNull();
        expect(document.activeElement?.textContent).toBe("Cancel");
        expect(alert.getAttribute("aria-describedby")).toBeTruthy();
        await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(document.querySelector('[role="alertdialog"]')).toBeNull();
        expect(document.activeElement).toBe(opener);
        expect(fake.writes).not.toHaveBeenCalled();
    });
    it("ADM-06 pending management create hides close, disables Cancel/fields and survives Escape", async () => {
        let finish;
        fake.createStore.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        await render(React.createElement(SuperAdminManagement, null));
        await click(button("New store"));
        await type(document.querySelector("#milon-management-field-1"), "Synthetic store");
        await type(document.querySelector("#milon-management-field-2"), "synthetic-store");
        await type(document.querySelector("#milon-management-field-3"), "Synthetic_Owner");
        await type(document.querySelector("#milon-management-owner-password"), "SyntheticPass123");
        await click(button("Create store"));
        expect(fake.createStore).toHaveBeenCalledTimes(1);
        expect(fake.createStore.mock.calls[0][0]).toMatchObject({ ownerUsername: "synthetic_owner", ownerPassword: "SyntheticPass123" });
        expect(fake.createStore.mock.calls[0][0]).not.toHaveProperty("ownerOpenId");
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();
        expect(document.querySelector('[data-slot="dialog-close"]')).toBeNull();
        expect(button("Cancel").matches(":disabled")).toBe(true);
        expect(document.querySelector("#milon-management-field-1").matches(":disabled")).toBe(true);
        expect(document.querySelector("#milon-management-field-3").matches(":disabled")).toBe(true);
        expect(document.querySelector("#milon-management-owner-password").matches(":disabled")).toBe(true);
        expect(document.querySelector("#milon-management-owner-password").value).toBe("");
        await act(async () => document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();
        expect(fake.createStore).toHaveBeenCalledTimes(1);
        expect(fake.writes).not.toHaveBeenCalled();
        await act(async () => finish({ id: "synthetic-new-store" }));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });
    it("ADM-06 the pending dialog allows dismissal only after the operation becomes idle", async () => {
        const onOpenChange = vi.fn();
        const element = (pending) => React.createElement(PendingDialog, { pending: pending, open: true, onOpenChange: onOpenChange },
            React.createElement(PendingDialogContent, { pending: pending },
                React.createElement(DialogTitle, null, "Synthetic operation"),
                React.createElement(DialogDescription, null, "Pending operation"),
                React.createElement("button", null, "Cancel")));
        await render(element(true));
        await act(async () => document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(onOpenChange).not.toHaveBeenCalled();
        await render(element(false));
        await click(document.querySelector('[data-slot="dialog-close"]'));
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });
});
describe("ADM-04 asynchronous renewal reads preserve keyboard focus", () => {
    it("explains why a verified platform owner without the admin role cannot decide renewals, without queue access or retry", async () => {
        fake.renewalRole = "store_admin";
        try {
            await url("/super-admin?decision=renewals"); await render(React.createElement(RenewalDecisionJourney, null)); await flush();
            expect(container.querySelector('[role="alert"]')?.textContent).toContain("system administrator role");
            expect(container.querySelector('a[href="/super-admin"]')).not.toBeNull();
            expect(container.querySelector("button")).toBeNull(); expect(fake.queue).not.toHaveBeenCalled(); expect(fake.writes).not.toHaveBeenCalled();
        } finally { fake.renewalRole = "admin"; }
    });
    it("B3 delayed queue completion and refetch keep focus in the date filter", async () => {
        let resolve;
        let read = 0; fake.queue.mockImplementation(() => read++ === 0 ? new Promise(r => { resolve = r; }) : Promise.resolve({ items: [], total: 0 }));
        await url("/super-admin?decision=renewals");
        await render(React.createElement(RenewalDecisionJourney, null));
        await flush();
        const input = container.querySelector('input[type="date"]');
        input.focus();
        await act(async () => resolve({ items: [], total: 0 }));
        await flush();
        expect(document.activeElement).toBe(input);
        await click(button("Apply filters")); await flush();
        expect(document.activeElement).toBe(input);
    });
    it("Operator delayed queue completion preserves a working filter, then explicit view navigation focuses its heading", async () => {
        let resolve;
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        let read = 0; const api = { queue: () => read++ === 0 ? new Promise(r => { resolve = r; }) : Promise.resolve({ items: [], total: 0 }), detail: vi.fn(), decide: fake.writes };
        await render(React.createElement(QueryClientProvider, { client: client },
            React.createElement(OperatorWorkspace, { role: "admin", identity: "synthetic-admin", api: api, initialFilter: { ...baghdadBounds("2026-12-01", "2026-12-09"), status: "actionable", limit: 20 } })));
        const input = container.querySelector('input[type="date"]');
        // Summary renders filters; a delayed read must not replace their focus.
        expect(input).not.toBeNull();
        input.focus();
        await act(async () => resolve({ items: [], total: 0 }));
        await flush();
        expect(document.activeElement).toBe(input);
        await act(async () => { await client.invalidateQueries(); }); await flush();
        expect(document.activeElement).toBe(input);
        await click(container.querySelector('[data-testid="operator-summary-count"]'));
        expect(document.activeElement?.tagName).toBe("H2");
        client.clear();
    });
});
