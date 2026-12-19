// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  reply: vi.fn(),
  close: vi.fn(),
  reopen: vi.fn(),
  markRead: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  upload: vi.fn(),
  fetch: vi.fn(),
  invalidateDetail: vi.fn(),
  invalidateList: vi.fn(),
  retryList: vi.fn(),
  retryDetail: vi.fn(),
  settle: {} as Record<string, (ok: boolean) => void>,
  language: "ar",
  listError: false,
  empty: false,
  queries: [] as any[],
}));
const tickets = [
  {
    id: "ticket-a",
    subject: "تذكرة صناعية أ",
    category: "technical",
    priority: "normal",
    status: "open",
    createdAt: "2026-11-21T08:00:00Z",
    replyCount: 2,
  },
  {
    id: "ticket-b",
    subject: "تذكرة صناعية ب",
    category: "general",
    priority: "high",
    status: "open",
    createdAt: "2026-11-21T09:00:00Z",
    replyCount: 1,
  },
];
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: mocks.language,
    isRtl: mocks.language === "ar",
    text: (ar: string, en: string) => (mocks.language === "ar" ? ar : en),
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock("@/lib/uploadImage", () => ({
  MAX_UPLOAD_FILE_BYTES: 3_928_000,
  uploadImage: mocks.upload,
  imageUploadMessage: () => "فشل رفع الصورة",
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) =>
    createElement("div", { className }, children),
  CounterPageHeader: ({ title, subtitle, actions }: any) =>
    createElement(
      "header",
      null,
      createElement("h1", null, title),
      subtitle,
      actions
    ),
  CounterPanel: ({ title, children, className }: any) =>
    createElement(
      "section",
      { className },
      createElement("h2", null, title),
      children
    ),
  CounterToolbar: ({ label, children }: any) =>
    createElement("div", { "aria-label": label }, children),
}));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<{
    change?: (value: string) => void;
    disabled?: boolean;
  }>({});
  return {
    Select: ({ onValueChange, disabled, children }: any) =>
      createElement(
        Context.Provider,
        { value: { change: onValueChange, disabled } },
        children
      ),
    SelectTrigger: ({ children, ...props }: any) =>
      createElement("div", props, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(Context);
      return createElement(
        "button",
        {
          type: "button",
          "data-option": value,
          disabled: context.disabled,
          onClick: () => context.change?.(value),
        },
        children
      );
    },
  };
});
vi.mock("@/lib/trpc", () => {
  const mutation = (
    kind: "create" | "reply" | "close" | "reopen",
    options: any
  ) => {
    const [isPending, setPending] = React.useState(false);
    const [error, setError] = React.useState<Error | null>(null);
    const [variables, setVariables] = React.useState<any>();
    return {
      isPending,
      error,
      variables,
      mutate: (payload: any) => {
        mocks[kind](payload);
        setVariables(payload);
        setPending(true);
        setError(null);
        mocks.settle[kind] = (ok: boolean) => {
          if (ok) options.onSuccess?.({ success: true }, payload);
          else {
            const failure = new Error("رفض صناعي");
            setError(failure);
            options.onError?.(failure, payload);
          }
          setPending(false);
        };
      },
    };
  };
  return {
    trpc: {
      useUtils: () => ({
        support: {
          unreadCount: { invalidate: vi.fn() },
          list: { invalidate: mocks.invalidateList },
          getById: { invalidate: mocks.invalidateDetail },
        },
      }),
      support: {
        list: {
          useQuery: (query: any) => {
            mocks.queries.push(query);
            return {
              data: mocks.empty ? [] : tickets,
              isLoading: false,
              error: mocks.listError ? new Error("رفض القراءة") : null,
              isFetching: false,
              refetch: mocks.retryList,
            };
          },
        },
        getById: {
          useQuery: ({ id }: any) => ({
            data: {
              ...tickets.find(ticket => ticket.id === id),
              replies: [
                {
                  id: `reply-${id}`,
                  senderRole: "admin",
                  message: "رسالة صناعية",
                  createdAt: "2026-11-21T08:00:00Z",
                  attachments: ["/synthetic-attachment.png"],
                },
              ],
            },
            isLoading: false,
            error: null,
            isFetching: false,
            refetch: mocks.retryDetail,
          }),
        },
        markRead: { useMutation: () => ({ mutate: mocks.markRead }) },
        create: { useMutation: (options: any) => mutation("create", options) },
        reply: { useMutation: (options: any) => mutation("reply", options) },
        close: { useMutation: (options: any) => mutation("close", options) },
        reopen: { useMutation: (options: any) => mutation("reopen", options) },
      },
    },
  };
});
import Support from "@/pages/Support";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let route: ReturnType<typeof memoryLocation>;
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(node =>
    node.textContent?.includes(label)
  )!;
const replyInput = () =>
  container.querySelector<HTMLTextAreaElement>("#support-reply")!;
async function render() {
  await act(async () => root.render(createElement(Router, { hook: route.hook }, createElement(Support))));
}
async function click(node: HTMLButtonElement) {
  expect(node).toBeTruthy();
  await act(async () => node.click());
}
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `#${id}`
  )!;
  expect(input).toBeTruthy();
  const prototype =
    input.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
  await act(async () =>
    input.dispatchEvent(new Event("input", { bubbles: true }))
  );
}
async function openTicket(name: string) {
  await click(button(name));
}
async function back() {
  await click(
    container.querySelector<HTMLButtonElement>(
      '[aria-label="العودة إلى التذاكر"]'
    )!
  );
}
async function uploadFile() {
  const input =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["synthetic"], "synthetic.png", { type: "image/png" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () =>
    input.dispatchEvent(new Event("change", { bubbles: true }))
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", mocks.fetch);
  vi.clearAllMocks();
  mocks.settle = {};
  mocks.language = "ar";
  mocks.listError = false;
  mocks.empty = false;
  mocks.queries = [];
  mocks.upload.mockReset();
  route = memoryLocation({ path: "/support", record: true });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  expect(mocks.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("Support v8 — isolated ticket drafts and confirmed request states", () => {
  it("keeps each reply draft with its ticket, including after navigating away and back", async () => {
    await render();
    await openTicket("تذكرة صناعية أ");
    expect(route.history?.at(-1)).toBe("/support?ticket=ticket-a");
    await type("support-reply", "مسودة أ");
    await back();
    expect(route.history?.at(-1)).toBe("/support");
    await openTicket("تذكرة صناعية ب");
    expect(replyInput().value).toBe("");
    await type("support-reply", "مسودة ب");
    await back();
    await openTicket("تذكرة صناعية أ");
    expect(replyInput().value).toBe("مسودة أ");
    expect(mocks.reply).not.toHaveBeenCalled();
    await back();
    await openTicket("تذكرة صناعية ب");
    expect(replyInput().value).toBe("مسودة ب");
  });
  it("waits for a reply result, prevents conflicting edits/close and keeps the exact rejected draft and payload", async () => {
    await render();
    await openTicket("تذكرة صناعية أ");
    await type("support-reply", "  رد صناعي  ");
    await click(button("إرسال الرد"));
    expect(mocks.reply).toHaveBeenCalledWith({
      ticketId: "ticket-a",
      message: "رد صناعي",
      attachments: undefined,
    });
    expect(replyInput().disabled).toBe(true);
    expect(button("إغلاق التذكرة").disabled).toBe(true);
    expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => mocks.settle.reply(false));
    expect(replyInput().value).toBe("  رد صناعي  ");
    expect(replyInput().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "رفض صناعي"
    );
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("clears only the submitted ticket after confirmation, not the other ticket's newer draft", async () => {
    await render();
    await openTicket("تذكرة صناعية ب");
    await type("support-reply", "مسودة ب محفوظة");
    await back();
    await openTicket("تذكرة صناعية أ");
    await type("support-reply", "رد أ");
    await click(button("إرسال الرد"));
    await back();
    await openTicket("تذكرة صناعية ب");
    expect(replyInput().value).toBe("مسودة ب محفوظة");
    await act(async () => mocks.settle.reply(true));
    expect(replyInput().value).toBe("مسودة ب محفوظة");
    expect(mocks.invalidateDetail).toHaveBeenCalledWith({ id: "ticket-a" });
    await back();
    await openTicket("تذكرة صناعية أ");
    expect(replyInput().value).toBe("");
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });
  it("blocks create submission during an upload and preserves fields and attachment on rejected creation", async () => {
    let finish!: (result: { url: string }) => void;
    mocks.upload.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    await render();
    await click(button("تذكرة جديدة"));
    await type("support-subject", "  موضوع  ");
    await type("support-message", "  رسالة  ");
    await uploadFile();
    expect(button("إرسال التذكرة").disabled).toBe(true);
    expect(button("العودة إلى التذاكر").disabled).toBe(true);
    await click(button("إرسال التذكرة"));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(container.textContent).toContain("جارٍ رفع الصور");
    await act(async () => finish({ url: "/synthetic-create.png" }));
    await click(button("إرسال التذكرة"));
    expect(mocks.create).toHaveBeenCalledWith({
      subject: "موضوع",
      category: "technical",
      priority: "normal",
      message: "رسالة",
      attachments: ["/synthetic-create.png"],
    });
    expect(
      container.querySelector<HTMLInputElement>("#support-subject")!.disabled
    ).toBe(true);
    expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => mocks.settle.create(false));
    expect(
      container.querySelector<HTMLInputElement>("#support-subject")!.value
    ).toBe("  موضوع  ");
    expect(
      container.querySelector<HTMLTextAreaElement>("#support-message")!.value
    ).toBe("  رسالة  ");
    expect(
      container.querySelector('img[src="/synthetic-create.png"]')
    ).not.toBeNull();
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("attaches a delayed upload only to its original ticket and prevents reply submission until completion", async () => {
    let finish!: (result: { url: string }) => void;
    mocks.upload.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    await render();
    await openTicket("تذكرة صناعية أ");
    await type("support-reply", "رد مع صورة");
    await uploadFile();
    expect(button("إرسال الرد").disabled).toBe(true);
    expect(button("إرفاق صورة بالرد").disabled).toBe(true);
    await click(button("إرسال الرد"));
    expect(mocks.reply).not.toHaveBeenCalled();
    await back();
    await openTicket("تذكرة صناعية ب");
    await type("support-reply", "نص ب أحدث");
    await act(async () => finish({ url: "/synthetic-ticket-a.png" }));
    expect(replyInput().value).toBe("نص ب أحدث");
    expect(
      container.querySelector('img[src="/synthetic-ticket-a.png"]')
    ).toBeNull();
    await back();
    await openTicket("تذكرة صناعية أ");
    expect(
      container.querySelector('img[src="/synthetic-ticket-a.png"]')
    ).not.toBeNull();
    await click(button("إرسال الرد"));
    expect(mocks.reply).toHaveBeenCalledWith({
      ticketId: "ticket-a",
      message: "رد مع صورة",
      attachments: ["/synthetic-ticket-a.png"],
    });
  });
  it("shows a local close error without success or losing the reply draft", async () => {
    await render();
    await openTicket("تذكرة صناعية أ");
    await type("support-reply", "مسودة محفوظة");
    await click(button("إغلاق التذكرة"));
    expect(mocks.close).toHaveBeenCalledWith({ ticketId: "ticket-a" });
    expect(button("إرسال الرد").disabled).toBe(true);
    await act(async () => mocks.settle.close(false));
    expect(replyInput().value).toBe("مسودة محفوظة");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "رفض صناعي"
    );
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("retries only the read, preserves filters, distinguishes filtered empty state and uses existing English locale", async () => {
    mocks.language = "en";
    mocks.listError = true;
    await render();
    await type("support-search", "synthetic search");
    await click(button("Retry"));
    expect(mocks.retryList).toHaveBeenCalledTimes(1);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLInputElement>("#support-search")!.value
    ).toBe("synthetic search");
    mocks.listError = false;
    mocks.empty = true;
    await render();
    expect(container.textContent).toContain("No matching tickets");
    expect(
      container
        .querySelector('[data-milon-page="Support"]')
        ?.getAttribute("dir")
    ).toBe("ltr");
    await click(button("Clear filters"));
    expect(mocks.queries.at(-1)).toEqual({ status: "all", search: undefined });
    expect(container.textContent).toContain("No tickets yet");
    expect(container.querySelector("h1")?.textContent).toBe("Support");
    await click(button("New ticket"));
    for (const id of [
      "support-subject",
      "support-category",
      "support-priority",
      "support-message",
    ])
      expect(container.querySelector(`label[for="${id}"]`)).not.toBeNull();
  });

  it("retains local create drafts but drops create and per-ticket replies on authenticated remount", async () => {
    await render();
    await openTicket("تذكرة صناعية أ");
    await type("support-reply", "Private actor A reply");
    await back();
    await click(button("تذكرة جديدة"));
    await type("support-subject", "Private actor A subject");
    await type("support-message", "Private actor A message");
    await click(button("العودة إلى التذاكر"));
    await click(button("تذكرة جديدة"));
    expect(container.querySelector<HTMLInputElement>("#support-subject")!.value).toBe("Private actor A subject");
    await act(async () => root.render(createElement(Router, { hook: route.hook }, createElement(Support, { key: "synthetic-actor-b" }))));
    expect(container.querySelector<HTMLInputElement>("#support-subject")!.value).toBe("");
    expect(container.querySelector<HTMLTextAreaElement>("#support-message")!.value).toBe("");
    await click(button("العودة إلى التذاكر"));
    await openTicket("تذكرة صناعية أ");
    expect(replyInput().value).toBe("");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain("Private actor A");
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain("Private actor A");
  });
});
