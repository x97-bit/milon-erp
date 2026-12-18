/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuperAdminSupport from "@/pages/SuperAdminSupport";
import { clearSupportDraftMemory } from "@/lib/supportDraftMemory";
import { publishSessionChange } from "@/lib/sessionEvents";

type Payload = { ticketId: string; message?: string; status?: string; priority?: string };
type MutationOptions = { onSuccess?: (data: unknown, payload: Payload) => void; onError?: (error: Error) => void };
const fake = vi.hoisted(() => ({
  language: "ar",
  detailLoading: false,
  identity: { openId: "admin-a", storeId: "platform", role: "admin" },
  identityQuery: vi.fn(),
  detailFetch: vi.fn(),
  listInputs: [] as { offset: number; limit: number; search?: string }[],
  total: 2,
  calls: [] as { kind: string; payload: Payload }[],
  pending: {} as Record<string, { resolve: () => void; reject: (error: Error) => void }>,
  success: vi.fn(),
  error: vi.fn(),
  invalidateDetail: vi.fn(),
  invalidateList: vi.fn(),
  invalidateUnread: vi.fn(),
}));

const makeTicket = (id: string) => ({
  id,
  subject: `Synthetic ticket ${id}`,
  storeName: `Synthetic store ${id}`,
  openedByName: "Synthetic owner",
  category: "technical",
  status: "open",
  priority: "normal",
  createdAt: "2026-11-21T08:00:00.000Z",
  replies: [],
});
vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.error } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: fake.language,
    isRtl: fake.language === "ar",
    text: (ar: string, en: string) => fake.language === "ar" ? ar : en,
  }),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
  CounterPageHeader: ({ title, subtitle, actions }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) => createElement("header", null, createElement("h1", null, title), subtitle, actions),
  CounterPanel: ({ title, actions, children }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) => createElement("section", null, createElement("h2", null, title), actions, children),
  CounterToolbar: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
}));
// Native select isolates page pending/label behavior from the shared Radix primitive.
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<{ value: string; disabled?: boolean; onValueChange: (value: string) => void }>({ value: "", onValueChange: () => {} });
  return {
    Select: ({ value, disabled, onValueChange, children }: { value: string; disabled?: boolean; onValueChange: (value: string) => void; children: React.ReactNode }) => createElement(Context.Provider, { value: { value, disabled, onValueChange } }, children),
    SelectTrigger: ({ children: _children, ...props }: React.HTMLAttributes<HTMLSelectElement>) => {
      const state = React.useContext(Context);
      return createElement("select", { ...props, value: state.value, disabled: state.disabled, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => state.onValueChange(event.target.value) },
        ["all", "open", "in_progress", "resolved", "closed", "low", "normal", "high", "urgent"].map((value) => createElement("option", { key: value, value }, value)));
    },
    SelectValue: () => null,
    SelectContent: () => null,
    SelectItem: () => null,
  };
});
vi.mock("@/lib/trpc", () => {
  function useMutation(kind: string, options: MutationOptions) {
    const [state, setState] = React.useState<{ isPending: boolean; variables?: Payload; error?: Error }>({ isPending: false });
    return {
      ...state,
      mutate: (payload: Payload) => {
        fake.calls.push({ kind, payload });
        if (kind === "markRead") { options.onSuccess?.({}, payload); return; }
        setState({ isPending: true, variables: payload });
        void new Promise<void>((resolve, reject) => { fake.pending[kind] = { resolve, reject }; }).then(() => {
          setState({ isPending: false, variables: payload });
          options.onSuccess?.({}, payload);
        }, (error: Error) => {
          setState({ isPending: false, variables: payload, error });
          options.onError?.(error);
        });
      },
    };
  }
  const stableClient = { users: { me: { query: fake.identityQuery } } };
  return { trpc: {
    useUtils: () => ({ client: stableClient, support: { adminGetById: { invalidate: fake.invalidateDetail, fetch: fake.detailFetch }, adminList: { invalidate: fake.invalidateList }, adminUnreadCount: { invalidate: fake.invalidateUnread } } }),
    support: {
      adminList: { useQuery: (input: { offset: number; limit: number; search?: string }) => { fake.listInputs.push(input); return ({ data: { tickets: fake.total > 2 ? Array.from({ length: Math.min(input.limit, fake.total - input.offset) }, (_, i) => makeTicket(String(input.offset + i + 1))) : [makeTicket("A"), makeTicket("B")], total: fake.total }, isLoading: false, isFetching: false, refetch: vi.fn() }); } },
      adminGetById: { useQuery: ({ id }: { id: string }) => ({ data: id ? makeTicket(id) : undefined, isLoading: fake.detailLoading, refetch: vi.fn() }) },
      adminReply: { useMutation: (options: MutationOptions) => useMutation("reply", options) },
      adminUpdateStatus: { useMutation: (options: MutationOptions) => useMutation("status", options) },
      adminUpdatePriority: { useMutation: (options: MutationOptions) => useMutation("priority", options) },
      adminMarkRead: { useMutation: (options: MutationOptions) => useMutation("markRead", options) },
    },
  } };
});

let host: HTMLDivElement;
let root: Root;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  window.history.replaceState(null, "", "/super-admin/support");
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  clearSupportDraftMemory();
  fake.identity = { openId: "admin-a", storeId: "platform", role: "admin" };
  fake.identityQuery.mockImplementation(async () => fake.identity);
  fake.detailFetch.mockResolvedValue({});
  fake.total = 2; fake.listInputs = [];
  fake.language = "ar";
  fake.detailLoading = false;
  fake.calls = [];
  fake.pending = {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render() { await act(async () => root.render(createElement(SuperAdminSupport))); }
async function open(id: string) { await act(async () => host.querySelector<HTMLButtonElement>(`[data-ticket-id="${id}"]`)!.click()); }
async function back() {
  const button = Array.from(host.querySelectorAll("button")).find((node) => /العودة إلى التذاكر|Back to tickets/.test(node.textContent || ""))!;
  await act(async () => {
    if (!window.history.state?.adminSupportDetail) { button.click(); return; }
    await new Promise<void>((resolve, reject) => {
      const done = () => { clearTimeout(timeout); resolve(); };
      const timeout = setTimeout(() => {
        window.removeEventListener("popstate", done);
        reject(new Error("Native support Back did not emit popstate"));
      }, 2000);
      window.addEventListener("popstate", done, { once: true });
      button.click();
    });
  });
  expect(new URLSearchParams(window.location.search).get("ticket")).toBeNull();
}
const textarea = () => host.querySelector<HTMLTextAreaElement>("#support-reply-message")!;
async function writeDraft(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea(), value);
    textarea().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const send = () => Array.from(host.querySelectorAll("button")).find((node) => /إرسال الرد|Send reply|Sending reply/.test(node.textContent || ""))!;
async function select(id: string, value: string) {
  await act(async () => {
    const target = host.querySelector<HTMLSelectElement>(`#${id}`)!;
    target.value = value;
    target.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("B4 SuperAdminSupport scoped draft and awaited presentation", () => {
  it("keeps independent local drafts, marks read once per open, and restores row focus", async () => {
    await render();
    await open("A");
    expect(document.activeElement?.tagName).toBe("H1");
    await writeDraft("draft for A");
    await back();
    expect((document.activeElement as HTMLElement).dataset.ticketId).toBe("A");
    await open("B");
    expect(textarea().value).toBe("");
    await writeDraft("draft for B");
    await back();
    await open("A");
    expect(textarea().value).toBe("draft for A");
    expect(fake.calls.filter((call) => call.kind === "markRead").map((call) => call.payload)).toEqual([{ ticketId: "A" }, { ticketId: "B" }, { ticketId: "A" }]);
    expect(fake.calls.filter((call) => call.kind === "reply")).toEqual([]);
  });

  it("awaits confirmation, prevents duplicate sends, and retains a rejected draft with unchanged trimmed payload", async () => {
    await render(); await open("A"); await writeDraft("  response A  ");
    await act(async () => send().click());
    expect(fake.calls.filter((call) => call.kind === "reply")).toEqual([{ kind: "reply", payload: { ticketId: "A", message: "response A", requestId: expect.any(String) } }]);
    expect(textarea().value).toBe("  response A  ");
    expect(textarea().disabled).toBe(true);
    expect(send().disabled).toBe(true);
    await act(async () => send().click());
    expect(fake.calls.filter((call) => call.kind === "reply")).toHaveLength(1);
    expect(fake.success).not.toHaveBeenCalled();
    await act(async () => fake.pending.reply.reject(new Error("synthetic rejection")));
    expect(textarea().value).toBe("  response A  ");
    expect(textarea().disabled).toBe(false);
    expect(fake.success).not.toHaveBeenCalled();
    expect(fake.invalidateDetail).not.toHaveBeenCalled();
    expect(host.querySelector("#support-reply-feedback")?.getAttribute("role")).toBe("alert");
  });

  it("a late success clears only the sent ticket draft, not a different ticket's newer text", async () => {
    await render(); await open("A"); await writeDraft("reply A");
    await act(async () => send().click());
    await back(); await open("B"); await writeDraft("new reply B");
    expect(textarea().disabled).toBe(false);
    expect(send().disabled).toBe(true);
    await act(async () => fake.pending.reply.resolve());
    expect(textarea().value).toBe("new reply B");
    expect(fake.success).toHaveBeenCalledTimes(1);
    expect(fake.invalidateDetail).toHaveBeenCalledWith({ id: "A" }, { refetchType: "none" });
    expect(fake.invalidateDetail).not.toHaveBeenCalledWith({ id: "B" });
    await back(); await open("A");
    expect(textarea().value).toBe("");
  });

  it("status/priority selectors wait locally and rejection never presents a confirmed change", async () => {
    await render(); await open("A");
    await select("support-ticket-status", "in_progress");
    expect(fake.calls.at(-1)).toEqual({ kind: "status", payload: { ticketId: "A", status: "in_progress" } });
    expect(host.querySelector<HTMLSelectElement>("#support-ticket-status")!.disabled).toBe(true);
    expect(host.querySelector<HTMLSelectElement>("#support-ticket-status")!.value).toBe("open");
    expect(host.querySelector("#support-status-feedback")?.textContent).toContain("جارٍ تحديث الحالة");
    await act(async () => fake.pending.status.reject(new Error("synthetic status rejection")));
    expect(host.querySelector<HTMLSelectElement>("#support-ticket-status")!.disabled).toBe(false);
    expect(host.querySelector("#support-status-feedback")?.getAttribute("role")).toBe("alert");
    expect(fake.success).not.toHaveBeenCalled();
    await select("support-ticket-priority", "urgent");
    expect(fake.calls.at(-1)).toEqual({ kind: "priority", payload: { ticketId: "A", priority: "urgent" } });
    expect(host.querySelector<HTMLSelectElement>("#support-ticket-priority")!.disabled).toBe(true);
    await act(async () => fake.pending.priority.resolve());
    expect(fake.invalidateDetail).toHaveBeenCalledWith({ id: "A" });
  });

  it("uses the existing English locale and preserves local return during detail loading", async () => {
    fake.language = "en";
    await render();
    expect(host.querySelector("[data-milon-page]")?.getAttribute("dir")).toBe("ltr");
    expect(host.querySelector("h1")?.textContent).toBe("Support tickets");
    fake.detailLoading = true;
    await open("A");
    expect(host.querySelector("h1")?.textContent).toBe("Loading ticket");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Loading ticket details");
    await back();
    expect(host.querySelector("h1")?.textContent).toBe("Support tickets");
    expect(fake.calls.filter((call) => call.kind === "reply")).toEqual([]);
  });
});

