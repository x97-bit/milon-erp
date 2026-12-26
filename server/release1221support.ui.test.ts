/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sorani, loadSorani } from "@/lib/sorani";
import { clearWorkspaceLeaveGuards, registerWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { supportTicketNotificationHref } from "@/components/support/SupportNotificationLink";

const fixture = vi.hoisted(() => ({
  locale: "en", detail: undefined as any, loading: false, fetching: false, error: null as Error | null,
  queries: [] as { id: string; enabled: boolean }[], list: [] as any[], notice: undefined as any,
  listLoading: false, markTicket: vi.fn(), markNotice: vi.fn(), retry: vi.fn(), invalidate: vi.fn(),
  writes: vi.fn(), fetch: vi.fn(() => { throw new Error("HTTP forbidden"); }),
}));
const ticket = (id = "ticket-121") => ({ id, subject: `Original synthetic subject ${id}`, category: "technical", status: "open", priority: "normal", createdAt: "2026-12-21T08:00:00Z", replies: [] });
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: fixture.locale === "en" ? "en" : "ar", locale: fixture.locale, isRtl: fixture.locale !== "en",
  text: (ar: string, en: string) => fixture.locale === "ckb" ? sorani(ar) : fixture.locale === "ar" ? ar : en,
}) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (copy: string | TemplateStringsArray, ...values: unknown[]) => {
  if (typeof copy === "string") return copy;
  return copy.reduce((result, part, index) => result + (index ? String(values[index - 1]) : "") + part, "");
}, useDisplayLocale: () => fixture.locale }));
vi.mock("@/lib/workspaceHistory", () => ({ useWorkspaceHref: () => useLocation()[0] }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => false }) }));
vi.mock("@/components/HRNotificationDetailDialog", () => ({ HRNotificationDetailDialog: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("framer-motion", () => ({
  useIsPresent: () => true, // Passthrough AnimatePresence has no retained exit frame.
  useReducedMotion: () => true, AnimatePresence: ({ children }: any) => children,
  motion: { div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => createElement("div", { ...props, ref })) },
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => createElement("div", null, children),
  CounterPageHeader: ({ title, subtitle, actions }: any) => createElement("header", null, createElement("h1", null, title), subtitle, actions),
  CounterPanel: ({ title, children }: any) => createElement("section", null, createElement("h2", null, title), children),
  CounterToolbar: ({ children }: any) => createElement("div", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => createElement("div", null, children), SelectTrigger: ({ children }: any) => createElement("div", null, children),
  SelectContent: () => null, SelectValue: () => null, SelectItem: () => null,
}));
vi.mock("@/lib/trpc", () => {
  const query = (data?: any) => ({ data, isLoading: false, isFetching: false, refetch: fixture.retry });
  const mutation = { useMutation: () => ({ mutate: fixture.writes, isPending: false }) };
  return { trpc: {
    useUtils: () => ({ support: { unreadCount: { invalidate: fixture.invalidate } }, storeNotifications: { unreadCount: { invalidate: fixture.invalidate }, list: { invalidate: fixture.invalidate } } }),
    support: {
      list: { useQuery: () => query(fixture.list) },
      getById: { useQuery: ({ id }: { id: string }, options: { enabled: boolean }) => {
        fixture.queries.push({ id, enabled: options.enabled });
        return { ...query(fixture.detail), isLoading: fixture.loading, isFetching: fixture.fetching, error: fixture.error };
      } },
      markRead: { useMutation: () => ({ mutate: fixture.markTicket }) },
      create: mutation, reply: mutation, close: mutation, reopen: mutation,
    },
    storeNotifications: {
      unreadCount: { useQuery: () => query({ count: 1 }) },
      list: { useQuery: () => ({ ...query(fixture.notice ? [fixture.notice] : []), isLoading: fixture.listLoading }) },
      markRead: { useMutation: () => ({ mutate: fixture.markNotice }) }, markAllRead: mutation,
    },
    hr: { notifications: { unreadCount: { useQuery: () => query() }, list: { useQuery: () => query() }, markRead: mutation, markAllRead: mutation } },
  } };
});
import Support from "@/pages/Support";
import { NotificationBell } from "@/components/NotificationBell";

let host: HTMLDivElement;
let root: Root;
let route: ReturnType<typeof memoryLocation>;
function App() {
  const [path] = useLocation();
  return createElement(React.Fragment, null, createElement(NotificationBell, { position: "header" }), path === "/support" ? createElement(Support) : createElement("h1", null, "Synthetic dashboard"));
}
async function render() { await act(async () => root.render(createElement(Router, { hook: route.hook }, createElement(App)))); }
async function click(node: HTMLButtonElement | null) { expect(node).toBeTruthy(); await act(async () => node!.click()); }
const button = (copy: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent?.trim() === copy || node.querySelector(".xm-notice-heading")?.textContent === copy) ?? null;
beforeEach(async () => {
  await loadSorani(); vi.clearAllMocks(); clearWorkspaceLeaveGuards();
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", fixture.fetch);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fixture.locale = "en"; fixture.loading = false; fixture.fetching = false; fixture.error = null; fixture.detail = undefined;
  fixture.queries = []; fixture.list = []; fixture.listLoading = false;
  fixture.notice = { id: "notice-a", type: "support_reply", category: "support", title: "Original synthetic support notice", message: null, isRead: false,
    relatedEntityId: "ticket-121", relatedEntityType: "support_ticket", actionUrl: "/support", priority: "normal", createdAt: "2026-12-21T08:00:00Z" };
  route = memoryLocation({ path: "/dashboard", record: true });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); clearWorkspaceLeaveGuards(); expect(fixture.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("release1221 support notification mounted behavior", () => {
  it.each([
    ["ar", "جارٍ تحميل التذكرة", "العودة إلى التذاكر"],
    ["en", "Loading ticket", "Back to tickets"],
    ["ckb", "تیکەتەکە بار دەکرێت", "گەڕانەوە بۆ تیکەتەکان"],
  ])("opens an old notice's exact ticket, waits and marks only loaded authorized detail (%s)", async (locale, loading, backCopy) => {
    fixture.locale = locale; fixture.loading = true;
    await render(); await click(host.querySelector("[data-notification-trigger]")); await click(button("Original synthetic support notice"));
    expect(route.history?.at(-1)).toBe("/support?ticket=ticket-121");
    expect(fixture.queries.some(query => query.id === "ticket-121" && query.enabled)).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(loading);
    expect(fixture.markTicket).not.toHaveBeenCalled();
    expect(fixture.markNotice).toHaveBeenCalledWith({ id: "notice-a" });
    // The ticket need not be in the list; notifications are not list selection.
    fixture.detail = ticket(); fixture.loading = false; await render();
    expect(host.querySelector('h1')?.textContent).toBe("Original synthetic subject ticket-121");
    expect(fixture.markTicket.mock.calls).toEqual([[{ ticketId: "ticket-121" }]]);
    await render(); expect(fixture.markTicket).toHaveBeenCalledTimes(1);
    const back = host.querySelector<HTMLButtonElement>(`[aria-label="${backCopy}"]`);
    expect(back).toBeTruthy(); await click(back);
    expect(route.history?.at(-1)).toBe("/support");
    expect(fixture.writes).not.toHaveBeenCalled();
  });
  it("keeps an exit during detail loading without marking ticket read", async () => {
    route = memoryLocation({ path: "/support?ticket=ticket-121", record: true }); fixture.loading = true;
    await render(); await click(button("Back to tickets"));
    expect(route.history?.at(-1)).toBe("/support"); expect(fixture.markTicket).not.toHaveBeenCalled();
  });
  it("waits for access revalidation even when the cached ticket ID matches", async () => {
    route = memoryLocation({ path: "/support?ticket=ticket-121" }); fixture.detail = ticket(); fixture.fetching = true;
    await render(); expect(host.textContent).toContain("Loading ticket");
    expect(host.textContent).not.toContain("Original synthetic subject"); expect(fixture.markTicket).not.toHaveBeenCalled();
    fixture.fetching = false; fixture.error = new Error("Synthetic access revoked"); await render();
    expect(host.textContent).not.toContain("Original synthetic subject"); expect(fixture.markTicket).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not load the ticket");
  });
  it.each(["FORBIDDEN", "NOT_FOUND"])("does not disclose cached detail or mark ticket read after %s", async code => {
    route = memoryLocation({ path: "/support?ticket=ticket-121" });
    fixture.detail = ticket(); fixture.error = Object.assign(new Error("Synthetic private SQL must not be rendered"), { data: { code } });
    await render(); expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not load the ticket");
    expect(host.textContent).not.toContain("Original synthetic subject"); expect(host.textContent).not.toContain("SQL");
    expect(fixture.markTicket).not.toHaveBeenCalled(); await click(button("Retry")); expect(fixture.retry).toHaveBeenCalledTimes(1);
  });
  it("never displays or marks a previous ticket while a different deep link is fetching", async () => {
    route = memoryLocation({ path: "/support?ticket=ticket-121", record: true }); fixture.detail = ticket(); await render();
    fixture.fetching = true;
    await act(async () => route.navigate("/support?ticket=ticket-other"));
    expect(host.textContent).toContain("Loading ticket"); expect(host.textContent).not.toContain("Original synthetic subject");
    expect(fixture.markTicket.mock.calls).toEqual([[{ ticketId: "ticket-121" }]]);
    fixture.detail = ticket("ticket-other"); fixture.fetching = false; await render();
    expect(host.querySelector("h1")?.textContent).toBe("Original synthetic subject ticket-other");
    expect(fixture.markTicket.mock.calls).toEqual([[{ ticketId: "ticket-121" }], [{ ticketId: "ticket-other" }]]);
  });
  it.each(["", "%2Fbad"])("rejects invalid linked ID %s without an enabled detail read", async id => {
    route = memoryLocation({ path: `/support?ticket=${id}` }); fixture.loading = true;
    await render(); expect(host.textContent).toContain("Ticket not found"); expect(host.textContent).not.toContain("Loading ticket");
    expect(fixture.queries.every(query => !query.enabled)).toBe(true); expect(fixture.markTicket).not.toHaveBeenCalled();
  });
  it("honors a draft leave veto before either navigating or marking the support notice", async () => {
    registerWorkspaceLeaveGuard("Synthetic draft"); vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click(host.querySelector("[data-notification-trigger]")); await click(button("Original synthetic support notice"));
    expect(route.history).toEqual(["/dashboard"]); expect(fixture.markNotice).not.toHaveBeenCalled(); expect(fixture.markTicket).not.toHaveBeenCalled();
    expect(host.querySelector('[data-notification-trigger]')?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("release1221 support link compatibility and scope", () => {
  it("prefers the related ticket over conflicting URL/store/admin parameters", () => {
    expect(supportTicketNotificationHref({ ...fixture.notice, actionUrl: "/super-admin/support?ticket=other&storeId=store-b" })).toBe("/support?ticket=ticket-121");
  });
  it("accepts a new exact URL without entity metadata but strips unrelated parameters", () => {
    expect(supportTicketNotificationHref({ ...fixture.notice, relatedEntityId: null, relatedEntityType: null, actionUrl: "/support?ticket=ticket-121&storeId=store-b" })).toBe("/support?ticket=ticket-121");
  });
  it.each(["https://other.invalid/support?ticket=other", "//other.invalid/support?ticket=other", "/super-admin/support?ticket=other", "/support?ticket=one&ticket=two", "/support?ticket=%2Fbad"])("does not trust unsupported support URL %s", actionUrl => {
    expect(supportTicketNotificationHref({ ...fixture.notice, relatedEntityId: null, relatedEntityType: null, actionUrl })).toBe("/support");
  });
  it("does not change non-support notifications", () => {
    expect(supportTicketNotificationHref({ type: "debt_overdue", category: "finance", actionUrl: "/debts" })).toBeUndefined();
  });
});
