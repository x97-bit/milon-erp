/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Decision,
  OperatorRequest,
  QueueFilter,
} from "@shared/renewalRequests";
import { trpc } from "@/lib/trpc";
import { OperatorRenewals } from "@/components/renewals/OperatorRenewals";
import { OperatorWorkspace } from "@/components/renewals/OperatorWorkspace";
import {
  baghdadBounds,
  initialOperatorFilter,
  type OperatorApi,
} from "@/components/renewals/operatorSupport";
import {
  WorkspaceLocaleProvider,
  WORKSPACE_LOCALE_KEY,
} from "@/contexts/WorkspaceLocale";
import { publishSessionChange } from "@/lib/sessionEvents";
import { lastActionLabel } from "@/components/renewals/operatorPresentation";

const flag = vi.hoisted(() => ({
  enabled: false,
  capability: true,
  capabilityCalls: 0,
}));
vi.mock("@/hooks/useRenewalRequestsFeature", () => ({
  get RENEWAL_REQUESTS_CLIENT() {
    return flag.enabled;
  },
  useRenewalRequestsFeature: () => {
    flag.capabilityCalls++;
    return flag.capability;
  },
}));
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const filter: QueueFilter = {
  ...baghdadBounds("2026-12-01", "2026-12-09"),
  status: "actionable",
  limit: 20,
};
const request: OperatorRequest = {
  id: "synthetic-request",
  reference: "LAB-001",
  kind: "renewal",
  status: "review",
  version: 4,
  createdAt: "2026-12-02T10:00:00.000Z",
  updatedAt: "2026-12-09T19:00:00.000Z",
  publicReason: "Please provide the invoice reference.",
  endDate: null,
  storeName: "Synthetic Store",
  assigneeAgentId: "synthetic-agent",
  assigneeName: "Synthetic Agent",
  lastAction: "review",
  ownerMessage: "Invoice reference: LAB-ONLY",
  allowedActions: ["review", "need_info", "close", "execute", "assign"],
};
let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient;
let api: OperatorApi;
let calls: string[];
let liveItem: OperatorRequest;
let identity: unknown;
let pendingIdentity: ((value: unknown) => void) | undefined;
let holdIdentity: boolean;
let client: ReturnType<typeof trpc.createClient>;
async function flush() {
  await act(async () => {
    for (let i = 0; i < 4; i++)
      await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function render(element: React.ReactElement) {
  await act(async () =>
    root.render(
      createElement(
        trpc.Provider,
        { client, queryClient },
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(WorkspaceLocaleProvider, null, element),
        ),
      ),
    ),
  );
  await flush();
}
async function mountView(
  role: "admin" | "agent" = "admin",
  actor = "synthetic-admin",
) {
  await render(
    createElement(OperatorWorkspace, {
      role,
      identity: actor,
      api,
      initialFilter: filter,
    }),
  );
}
function get<T extends Element = HTMLElement>(id: string): T {
  const element = container.querySelector<T>(`[data-testid="${id}"]`);
  if (!element) throw new Error(`Missing ${id}: ${container.textContent}`);
  return element;
}
function absent(id: string) {
  expect(container.querySelector(`[data-testid="${id}"]`)).toBeNull();
}
async function click(id: string) {
  await act(async () => get<HTMLElement>(id).click());
  await flush();
}
async function value(id: string, next: string) {
  const element = get<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(id);
  const proto =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, next);
  await act(async () => {
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}
async function openDetail() {
  await click("operator-summary-count");
  await click("operator-open-synthetic-request");
}
async function prepare(
  action: Decision["action"],
  reason?: string,
  months?: string,
) {
  await click(`operator-action-${action}`);
  if (reason !== undefined) await value("operator-reason", reason);
  if (months !== undefined) await value("operator-months", months);
  // Dispatch submit directly so tests include whitespace validation independently of native required validity.
  await act(async () =>
    get("operator-prepare")
      .closest("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await flush();
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network forbidden in operator UI tests");
    }),
  );
  flag.enabled = false;
  flag.capability = true;
  flag.capabilityCalls = 0;
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  liveItem = structuredClone(request);
  calls = [];
  holdIdentity = false;
  pendingIdentity = undefined;
  identity = { openId: "synthetic-admin", role: "admin" };
  api = {
    queue: vi.fn(async () => ({
      items: [structuredClone(liveItem)],
      total: 47,
      nextCursor: "opaque-next",
    })),
    detail: vi.fn(async () => structuredClone(liveItem)),
    decide: vi.fn(async (decision) => {
      liveItem = {
        ...liveItem,
        version: liveItem.version + 1,
        status:
          decision.action === "execute"
            ? "activated"
            : decision.action === "need_info"
              ? "needs_owner"
              : decision.action === "close"
                ? "closed"
                : "review",
      };
      return structuredClone(liveItem);
    }),
  };
  client = trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            calls.push(op.path);
            const complete = (data: unknown) => {
              observer.next({ result: { data } });
              observer.complete();
            };
            if (op.path === "users.me" || op.path === "agent.me") {
              if (holdIdentity) pendingIdentity = complete;
              else complete(identity);
            } else if (op.path.endsWith("queue") || op.path.endsWith("Queue")) {
              void api
                .queue(op.input as QueueFilter)
                .then(complete, (error) => observer.error(error));
            } else if (
              op.path.endsWith("detail") ||
              op.path.endsWith("Detail")
            ) {
              void api
                .detail((op.input as { id: string }).id)
                .then(complete, (error) => observer.error(error));
            } else if (
              op.path.endsWith("decide") ||
              op.path.endsWith("Decide")
            ) {
              void api
                .decide(op.input as Decision)
                .then(complete, (error) => observer.error(error));
            } else observer.error(new Error(`Unexpected RPC ${op.path}`));
            return () => {};
          }),
    ],
  });
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe("Batch 2 operator feature and session boundary", () => {
  it("OFF mounts no capability, identity or request hook", async () => {
    await render(createElement(OperatorRenewals, { role: "admin" }));
    expect(container.textContent).toBe("");
    expect(calls).toEqual([]);
    expect(flag.capabilityCalls).toBe(0);
  });
  it.each(["user", "store_admin"])(
    "ON refuses wrong %s account before capability or queue",
    async (role) => {
      flag.enabled = true;
      identity = { openId: "synthetic-other", role };
      await render(createElement(OperatorRenewals, { role: "admin" }));
      expect(calls).toEqual(["users.me"]);
      expect(flag.capabilityCalls).toBe(0);
      absent("operator-renewals");
    },
  );
  it("does not read private data before fresh identity verification completes", async () => {
    flag.enabled = true;
    holdIdentity = true;
    await render(createElement(OperatorRenewals, { role: "admin" }));
    absent("operator-renewals");
    expect(flag.capabilityCalls).toBe(0);
    expect(calls).toEqual(["users.me"]);
    await act(async () => pendingIdentity!(identity));
    await flush();
    expect(calls).toContain("renewals.queue");
    get("operator-summary-count");
  });
  it("server capability OFF does not mount queue/detail/decision", async () => {
    flag.enabled = true;
    flag.capability = false;
    await render(createElement(OperatorRenewals, { role: "admin" }));
    expect(calls).toEqual(["users.me"]);
    absent("operator-renewals");
  });
  it("uses actual agent namespace after verifying active agent", async () => {
    flag.enabled = true;
    identity = { id: "synthetic-agent", isActive: true };
    await render(createElement(OperatorRenewals, { role: "agent" }));
    expect(calls).toEqual(["agent.me", "agent.renewalQueue"]);
    await openDetail();
    expect(calls).toContain("agent.renewalDetail");
    absent("operator-action-assign");
  });
  it("refuses a disabled agent before capability or request hooks", async () => {
    flag.enabled = true;
    identity = { id: "synthetic-agent", isActive: false };
    await render(createElement(OperatorRenewals, { role: "agent" }));
    expect(calls).toEqual(["agent.me"]);
    expect(flag.capabilityCalls).toBe(0);
    absent("operator-renewals");
  });
  it("account switch immediately removes private details and retry form until reverified", async () => {
    flag.enabled = true;
    await render(createElement(OperatorRenewals, { role: "admin" }));
    await openDetail();
    await prepare("close", "Synthetic owner guidance");
    get("operator-confirmation");
    holdIdentity = true;
    identity = { openId: "synthetic-employee", role: "user" };
    await act(async () => publishSessionChange());
    await flush();
    absent("operator-detail");
    absent("operator-confirmation");
    expect(container.textContent).not.toContain("Synthetic Store");
    await act(async () => pendingIdentity!(identity));
    await flush();
    absent("operator-renewals");
    expect(api.decide).not.toHaveBeenCalled();
  });
  it("late details from prior identity do not leak after account switch", async () => {
    flag.enabled = true;
    let resolveDetail!: (item: OperatorRequest) => void;
    api.detail = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveDetail = resolve;
        }),
    );
    await render(createElement(OperatorRenewals, { role: "admin" }));
    await openDetail();
    holdIdentity = true;
    await act(async () => publishSessionChange());
    await flush();
    await act(async () => resolveDetail(liveItem));
    await flush();
    expect(container.textContent).not.toContain("Synthetic Store");
    absent("operator-detail");
  });
});

describe("Batch 2 operator immutable selection and reads", () => {
  it("maps inclusive Baghdad calendar days to exact exclusive UTC bounds", () => {
    expect(baghdadBounds("2026-12-01", "2026-12-09")).toEqual({
      from: "2026-11-30T21:00:00.000Z",
      to: "2026-12-09T21:00:00.000Z",
    });
    expect(baghdadBounds("2026-12-09", "2026-12-09")).toEqual({
      from: "2026-12-08T21:00:00.000Z",
      to: "2026-12-09T21:00:00.000Z",
    });
    expect(() => baghdadBounds("2026-02-30", "2026-03-01")).toThrow();
    expect(() => baghdadBounds("2026-12-10", "2026-12-09")).toThrow();
    expect(
      initialOperatorFilter(new Date("2026-12-09T21:30:00Z")),
    ).toMatchObject({ to: "2026-12-10T21:00:00.000Z", status: "actionable" });
  });
  it("opens record in exactly two clicks, with same count/status/period through detail and back", async () => {
    await mountView();
    expect(get("operator-summary-count").textContent).toContain("47");
    await value("operator-status", "needs_owner");
    await value("operator-period-start", "2026-12-03");
    await click("operator-filter-apply");
    const snapshot = get("operator-filter-context").outerHTML;
    await openDetail();
    expect(get("operator-filter-context").outerHTML).toBe(snapshot);
    expect(get("operator-detail").textContent).toContain(
      "Invoice reference: LAB-ONLY",
    );
    await click("operator-back");
    expect(get("operator-filter-context").outerHTML).toBe(snapshot);
    get("operator-list");
    await click("operator-back");
    expect(get("operator-filter-context").outerHTML).toBe(snapshot);
    get("operator-summary-count");
    for (const [input] of vi.mocked(api.queue).mock.calls.slice(1))
      expect(input).toMatchObject({
        ...baghdadBounds("2026-12-03", "2026-12-09"),
        status: "needs_owner",
      });
  });
  it("shows authoritative total and uses opaque cursors with reversible page history", async () => {
    vi.mocked(api.queue).mockImplementation(async (input) => ({
      items: [liveItem],
      total: 47,
      nextCursor: input.cursor ? null : "opaque-next",
    }));
    await mountView();
    await click("operator-summary-count");
    await click("operator-next");
    expect(vi.mocked(api.queue).mock.calls.at(-1)![0]).toEqual({
      ...filter,
      cursor: "opaque-next",
    });
    expect(get<HTMLButtonElement>("operator-next").disabled).toBe(true);
    expect(get("operator-list").textContent).toContain("47");
    await click("operator-open-synthetic-request");
    await click("operator-back");
    expect(get("operator-list").textContent).toContain("Page 2");
    await click("operator-previous");
    expect(get("operator-list").textContent).toContain("Page 1");
  });
  it("read failure is never a zero count or an empty queue", async () => {
    vi.mocked(api.queue).mockRejectedValue(new Error("Synthetic read failure"));
    await mountView();
    get("operator-read-error");
    absent("operator-summary-count");
    absent("operator-empty");
  });
  it("refused detail hides cached store and permitted actions", async () => {
    vi.mocked(api.detail).mockRejectedValue(
      Object.assign(new Error("Synthetic freeze/scope denial"), {
        data: { code: "FORBIDDEN" },
      }),
    );
    await mountView();
    await openDetail();
    get("operator-read-error");
    absent("operator-detail");
    absent("operator-action-execute");
    expect(container.textContent).not.toContain("Invoice reference: LAB-ONLY");
  });
  it("controlled preview identity changes reset selection and never reuse prior actor data", async () => {
    await mountView();
    await openDetail();
    await prepare("close", "Synthetic reason");
    api.queue = vi.fn(async () => ({ items: [], total: 0, nextCursor: null }));
    await mountView("admin", "synthetic-admin-B");
    absent("operator-detail");
    absent("operator-confirmation");
    expect(get("operator-summary-count").textContent).toContain("0");
  });
  it("Arabic view has RTL, keyboard buttons and narrow wrapping instead of a destructive modal", async () => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
    await mountView();
    await openDetail();
    expect(get("operator-renewals").getAttribute("dir")).toBe("rtl");
    expect(get("operator-renewals").getAttribute("lang")).toBe("ar");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(get("operator-back").tagName).toBe("BUTTON");
    expect(get("operator-detail").textContent).toContain("رسالة المالك");
  });
});

describe("Batch 2 operator safe decisions", () => {
  it("shows past-tense human last actions and generic unknown labels, never raw machine text", async () => {
    expect(lastActionLabel("owner_replied")).toEqual([
      "ردّ المالك على الطلب",
      "Owner replied to the request",
    ]);
    expect(lastActionLabel("admin_review_required")[1]).toBe(
      "Request referred for administrator review",
    );
    expect(lastActionLabel("entitlement_changed")[1]).toContain(
      "Entitlement changed",
    );
    expect(lastActionLabel("execute")[1]).toBe(
      "Subscription executed and effect confirmed",
    );
    expect(lastActionLabel("__proto__")).toEqual([
      "إجراء مسجّل",
      "Recorded action",
    ]);
    liveItem.lastAction = "machine_internal_unknown";
    liveItem.endDate = "2027-01-09T21:00:00.000Z";
    await mountView();
    await openDetail();
    expect(get("operator-detail").textContent).toContain("Recorded action");
    expect(get("operator-detail").textContent).not.toContain(
      "machine_internal_unknown",
    );
    expect(get("operator-detail").textContent).toContain("10 Jan 2027");
  });
  it("rejects duration outside the actual 1 to 12 month contract before confirmation", async () => {
    await mountView();
    await openDetail();
    await prepare("execute", undefined, "13");
    absent("operator-confirmation");
    expect(api.decide).not.toHaveBeenCalled();
  });
  it("rapid duplicate confirmation clicks dispatch one concurrent command", async () => {
    let resolveDecision!: (item: OperatorRequest) => void;
    api.decide = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveDecision = resolve;
        }),
    );
    await mountView();
    await openDetail();
    await prepare("execute", undefined, "2");
    const button = get<HTMLElement>("operator-confirm");
    await act(async () => {
      button.click();
      button.click();
    });
    await flush();
    expect(api.decide).toHaveBeenCalledOnce();
    await act(async () => resolveDecision(liveItem));
    await flush();
  });
  it.each(["need_info", "close", "assign"] as const)(
    "requires actionable nonblank reason for %s before confirmation",
    async (action) => {
      await mountView();
      await openDetail();
      await prepare(action, "   ");
      absent("operator-confirmation");
      expect(api.decide).not.toHaveBeenCalled();
      await value(
        "operator-reason",
        "Please provide the missing invoice reference, then reply to this request.",
      );
      await act(async () =>
        get("operator-prepare")
          .closest("form")!
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          ),
      );
      await flush();
      get("operator-confirmation");
      expect(api.decide).not.toHaveBeenCalled();
    },
  );
  it("requires explicit integer months and a distinct real-execution confirmation without invented money", async () => {
    await mountView();
    await openDetail();
    await prepare("execute", undefined, "");
    absent("operator-confirmation");
    await value("operator-months", "1.5");
    await act(async () =>
      get("operator-prepare")
        .closest("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    await flush();
    absent("operator-confirmation");
    await value("operator-months", "3");
    await act(async () =>
      get("operator-prepare")
        .closest("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    await flush();
    expect(get("operator-confirmation").textContent).toContain("for 3 months");
    expect(get("operator-confirm").textContent).toContain(
      "real subscription execution",
    );
    expect(get("operator-confirmation").textContent).toContain(
      "contract provides no quote",
    );
    expect(get("operator-confirmation").textContent).not.toMatch(/IQD|USD|\$/);
    expect(api.decide).not.toHaveBeenCalled();
    await click("operator-confirm");
    expect(api.decide).toHaveBeenCalledOnce();
    expect(vi.mocked(api.decide).mock.calls[0][0]).toMatchObject({
      id: request.id,
      version: 4,
      action: "execute",
      months: 3,
    });
    expect(api.detail).toHaveBeenCalledTimes(2);
    absent("operator-confirmation");
  });
  it("network response-loss retry preserves the entire decision including version and key", async () => {
    vi.mocked(api.decide).mockRejectedValueOnce(
      new Error("Synthetic response lost"),
    );
    await mountView();
    await openDetail();
    await prepare("close", "Synthetic owner next step");
    await click("operator-confirm");
    get("operator-action-error");
    absent("operator-reason");
    const first = structuredClone(vi.mocked(api.decide).mock.calls[0][0]);
    await click("operator-action-retry");
    expect(vi.mocked(api.decide).mock.calls[1][0]).toEqual(first);
    expect(first.key).toMatch(/^[\da-f-]{36}$/i);
    expect(api.detail).toHaveBeenCalledTimes(2);
  });
  it("deliberate fresh-read after a failure generates a new command with fresh version", async () => {
    vi.mocked(api.decide).mockRejectedValueOnce(
      new Error("Synthetic stale decision"),
    );
    await mountView();
    await openDetail();
    await prepare("close", "Synthetic guidance");
    await click("operator-confirm");
    const first = vi.mocked(api.decide).mock.calls[0][0];
    liveItem.version = 8;
    await click("operator-fresh-read");
    await prepare("close", "New synthetic guidance");
    await click("operator-confirm");
    const second = vi.mocked(api.decide).mock.calls[1][0];
    expect(second.key).not.toBe(first.key);
    expect(second.version).toBe(8);
  });
  it("success followed by read failure does not offer reexecution of the committed effect", async () => {
    await mountView();
    await openDetail();
    await prepare("execute", undefined, "2");
    vi.mocked(api.detail).mockRejectedValueOnce(
      new Error("Synthetic post-commit read error"),
    );
    await click("operator-confirm");
    get("operator-read-error");
    absent("operator-action-retry");
    absent("operator-action-execute");
    expect(container.textContent).toContain(
      "server confirmed the subscription effect",
    );
    expect(api.decide).toHaveBeenCalledOnce();
  });
  it("freeze/role denial during mutation removes details and unsafe retry actions", async () => {
    vi.mocked(api.decide).mockRejectedValue(
      Object.assign(new Error("Synthetic role denial"), {
        data: { code: "FORBIDDEN" },
      }),
    );
    await mountView();
    await openDetail();
    await prepare("execute", undefined, "2");
    await click("operator-confirm");
    get("operator-read-error");
    absent("operator-detail");
    absent("operator-action-retry");
    absent("operator-action-execute");
  });
  it("empty permissions and unresolved access never expose financial execution", async () => {
    liveItem.allowedActions = [];
    await mountView();
    await openDetail();
    get("operator-actions-denied");
    absent("operator-action-execute");
    await click("operator-back");
    await click("operator-back");
    liveItem.kind = "access";
    liveItem.allowedActions = ["execute", "review"];
    await openDetail();
    absent("operator-action-execute");
    get("operator-action-review");
  });
  it("admin reassignment confirms administration explicitly without creating privileges", async () => {
    await mountView();
    await openDetail();
    await prepare(
      "assign",
      "Relationship ambiguous; route to administration for verification.",
    );
    expect(get("operator-confirmation").textContent).toContain(
      "no subscription execution or permission grant",
    );
    await click("operator-confirm");
    expect(vi.mocked(api.decide).mock.calls[0][0]).toMatchObject({
      action: "assign",
      agentId: null,
    });
  });
});
