/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuperAdminAuditLog from "@/pages/SuperAdminAuditLog";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

const transport = vi.hoisted(() => ({
  read: vi.fn(),
  blocked: vi.fn(),
  mutate: vi.fn(),
  eligibility: vi.fn(),
}));
vi.mock("@/lib/trpc", () => {
  const mutation = (name: string) => ({
    useMutation: (options: {
      onSuccess?: (data: unknown) => void;
      onError?: (error: Error) => void;
    }) => ({
      isPending: false,
      mutate: (input: unknown) => {
        Promise.resolve(transport.mutate(name, input)).then(
          (data) => options.onSuccess?.(data),
          (error) => options.onError?.(error),
        );
      },
    }),
  });
  return {
    trpc: {
      useUtils: () => {
        const client = useQueryClient();
        return {
          superAdmin: {
            listBlockedIps: {
              invalidate: () =>
                client.invalidateQueries({ queryKey: ["blocked-ips"] }),
            },
            auditActionState: {
              invalidate: () =>
                client.invalidateQueries({ queryKey: ["audit-action-state"] }),
            },
            getAuditLog: {
              invalidate: () =>
                client.invalidateQueries({ queryKey: ["audit-log"] }),
            },
          },
        };
      },
      superAdmin: {
        getAuditLog: {
          useQuery: (input: unknown, options: object) =>
            useQuery({
              queryKey: ["audit-log", input],
              queryFn: () => transport.read(input),
              ...options,
            }),
        },
        auditActionState: {
          useQuery: (input: unknown, options: object) =>
            useQuery({
              queryKey: ["audit-action-state", input],
              queryFn: () => transport.eligibility(input),
              ...options,
            }),
        },
        listBlockedIps: {
          useQuery: (_input: unknown, options: object) =>
            useQuery({
              queryKey: ["blocked-ips"],
              queryFn: () => transport.blocked(),
              ...options,
            }),
        },
        blockIpAddress: mutation("blockIpAddress"),
        unblockIpAddress: mutation("unblockIpAddress"),
        revokeUserSessions: mutation("revokeUserSessions"),
      },
    },
  };
});

const EDGE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0";
const row = (id: string) => ({
  id,
  action: "login_success",
  storeId: "synthetic-store",
  userId: "synthetic-user",
  resource: "auth",
  resourceId: null,
  details: '{"reason":"synthetic evidence"}',
  ipAddress: "2001:db8:0000:0000:0000:0000:0000:1234",
  userAgent: "synthetic agent",
  createdAt: "2026-11-21T07:00:00Z",
  userName: id,
  userRole: "admin",
  storeName: "synthetic store",
  signedIn: true,
  identityState: "authenticated",
  severity: "normal",
  rescan: null,
});
const insight = {
  logs: [
    {
      ...row("synthetic-false"),
      id: "false",
      action: "security_blocked",
      userId: null,
      storeId: null,
      userName: null,
      userRole: null,
      storeName: null,
      ipAddress: "169.224.13.229",
      userAgent: EDGE_UA,
      details: '{"threat":"sql_injection","location":"query.input"}',
      signedIn: false,
      identityState: "unknown",
      severity: "false_positive",
      rescan: "now_allowed",
      device: {
        browser: "Edge",
        browserVersion: "158",
        os: "Windows 10/11",
        kind: "desktop",
        label: "Edge 158 · Windows 10/11",
      },
    },
    {
      ...row("synthetic-user"),
      id: "user",
      action: "security_blocked",
      userId: "u-ali",
      storeId: "s-lamsa",
      userName: "Synthetic Ali",
      userRole: "store_admin",
      storeName: "Synthetic Store",
      ipAddress: "169.224.13.229",
      userAgent: EDGE_UA,
      details: '{"threat":"sql_injection","signedIn":true}',
      signedIn: true,
      identityState: "authenticated",
      severity: "user_rejected",
      rescan: "still_blocked",
    },
  ],
  total: 2,
  page: 1,
  limit: 50,
  actions: ["security_blocked"],
  summary: {
    startDate: "2026-11-15",
    endDate: "2026-11-21",
    defaultedStart: true,
    attacks: 0,
    userRejected: 1,
    falsePositives: 1,
    signinFailures: 0,
    signinSuccesses: 0,
    adminActions: 0,
    rescanPartial: false,
  },
  filterScope: {
    category: "all",
    startDate: "2026-11-15",
    endDate: "2026-11-21",
  },
  stateScope: "consistent database snapshot; current request-filter rules",
};
// Facets describe the same base scope, while category narrows the displayed page.
function readResponse(input: Record<string, unknown>) {
  const base = insight.logs.filter(
    (log) =>
      (!input.userId || log.userId === input.userId) &&
      (!input.ip || log.ipAddress === input.ip),
  );
  const categorySeverity = {
    attacks: "attack",
    user_rejected: "user_rejected",
    false_positives: "false_positive",
    signin_failures: "signin_failure",
  } as Record<string, string>;
  const logs = input.category
    ? base.filter(
        (log) => log.severity === categorySeverity[String(input.category)],
      )
    : base;
  return {
    ...insight,
    logs,
    total: logs.length,
    page: input.page,
    filterScope: {
      category: input.category ?? "all",
      startDate: input.startDate ?? insight.summary.startDate,
      endDate: input.endDate ?? insight.summary.endDate,
    },
    summary: {
      ...insight.summary,
      userRejected: base.filter((log) => log.severity === "user_rejected")
        .length,
      falsePositives: base.filter((log) => log.severity === "false_positive")
        .length,
    },
  };
}
function deferred<T>() {
  let resolve!: (data: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let client: QueryClient;
let blockState: "blocked" | "unblocked";
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function render(language: "ar" | "en" = "en") {
  localStorage.setItem("milon-workspace-locale", language);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          WorkspaceLocaleProvider,
          null,
          createElement(SuperAdminAuditLog),
        ),
      ),
    ),
  );
  await flush();
}
function button(label: string) {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((item) => item.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}
async function click(target: HTMLElement) {
  expect(target).toBeDefined();
  await act(async () => target.click());
  await flush();
}
const lastRead = () =>
  transport.read.mock.calls.at(-1)![0] as Record<string, unknown>;
function launcher(id: string) {
  return [
    ...document.querySelectorAll<HTMLButtonElement>("table button[aria-label]"),
  ][insight.logs.findIndex((log) => log.id === id)];
}
async function openRow(id: string) {
  const target = launcher(id);
  expect(target).toBeDefined();
  target.focus();
  await click(target);
  return document.querySelector('[role="dialog"]')!;
}
function writeLabels() {
  return [...document.querySelectorAll('[role="dialog"] button')]
    .map((item) => item.textContent?.trim())
    .filter((label) =>
      /^(Block IP|Block for|IP is blocked|End all user sessions)/.test(
        label ?? "",
      ),
    );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  transport.read
    .mockReset()
    .mockImplementation(async (input) => readResponse(input));
  transport.blocked.mockReset().mockResolvedValue([]);
  blockState = "unblocked";
  transport.eligibility
    .mockReset()
    .mockImplementation(async ({ ip, userId }) => ({
      ip: ip ?? "",
      blockState: ip ? blockState : "unknown",
      canBlock: Boolean(ip && blockState === "unblocked"),
      canUnblock: Boolean(ip && blockState === "blocked"),
      canRevoke: userId === "u-ali",
      targetState: userId === "u-ali" ? "known" : "unknown",
      checkedAt: Date.now(),
      scope:
        "current server process only; in-memory block registry resets on restart",
    }));
  transport.mutate.mockReset().mockImplementation(async (name, input) => {
    if (name === "blockIpAddress") blockState = "blocked";
    if (name === "unblockIpAddress") blockState = "unblocked";
    return { success: true, ip: input.ip };
  });
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  client?.clear();
  root = undefined;
  host = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("SEC-F2 security log insight UI", () => {
  it("separates a false alarm from a signed-in rejection and shows a readable device", async () => {
    await render();
    const table = document.querySelector("table")!;
    expect(
      table.querySelector('[data-severity="false_positive"]')?.textContent,
    ).toBe("False alarm (old rule)");
    expect(
      table.querySelector('[data-severity="user_rejected"]')?.textContent,
    ).toBe("Signed-in user request rejected");
    expect(table.textContent).toContain("Visitor / unknown identity");
    expect(table.textContent).not.toContain("Anonymous visitor / system");
    expect(table.textContent).toContain("Synthetic Ali");
    // Device falls back to parsing the raw agent when the server omits it.
    expect(table.textContent!.match(/Edge 158 · Windows 10\/11/g)).toHaveLength(
      2,
    );
    expect(table.textContent).toContain("21/11/2026 10:00"); // 07:00 UTC in Baghdad.
  });

  it("shows the security summary and narrows cards using the identical effective Baghdad period", async () => {
    await render();
    const summary = document.querySelector(
      '[aria-labelledby="audit-summary-title"]',
    )!;
    expect(summary.textContent).toContain("Last 7 days");
    expect(summary.textContent).toContain("Earlier false alarms");
    expect(
      document.querySelector('[data-audit-category="false_positives"]')
        ?.textContent,
    ).toContain("1");
    await click(
      document.querySelector<HTMLButtonElement>(
        '[data-audit-category="signin_failures"]',
      )!,
    );
    expect(lastRead()).toMatchObject({
      category: "signin_failures",
      page: 1,
      startDate: "2026-11-15",
      endDate: "2026-11-21",
    });
    await click(
      document.querySelector<HTMLButtonElement>(
        '[data-audit-category="false_positives"]',
      )!,
    );
    expect(lastRead()).toMatchObject({
      category: "false_positives",
      page: 1,
      startDate: "2026-11-15",
      endDate: "2026-11-21",
    });
    expect(lastRead().category).not.toBe("threats");
    expect(
      (document.getElementById("audit-from") as HTMLInputElement).value,
    ).toBe("2026-11-15");
    expect(
      (document.getElementById("audit-to") as HTMLInputElement).value,
    ).toBe("2026-11-21");
    expect(
      document.querySelectorAll('table [data-severity="false_positive"]'),
    ).toHaveLength(1);
    expect(
      document.querySelector('table [data-severity="user_rejected"]'),
    ).toBeNull();
  });

  it("sends a typed IP only after typing settles and never sends an invalid one", async () => {
    await render();
    const input = document.getElementById("audit-ip") as HTMLInputElement;
    const type = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const before = transport.read.mock.calls.length;
    await type("169.224");
    await type("169.224.13.229");
    expect(transport.read.mock.calls.length).toBe(before);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(lastRead()).toMatchObject({ ip: "169.224.13.229", page: 1 });
    const settled = transport.read.mock.calls.length;
    await type("169.224.13.229 OR 1=1");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(document.getElementById("audit-ip-error")?.textContent).toContain(
      "This filter is not applied",
    );
    expect(transport.read.mock.calls.length).toBe(settled);
  });

  it("filters to one saved user from the dialog and describes a possibly shared network address", async () => {
    await render();
    const dialog = await openRow("user");
    expect(dialog.textContent).toContain(
      "A possibly shared network address; not proof of identity, a shop address or a device location",
    );
    expect(transport.eligibility).toHaveBeenCalledWith({
      ip: "169.224.13.229",
      userId: "u-ali",
    });
    const link = dialog.querySelector(
      'a[href^="https://search.arin.net/rdap/?query=169.224.13.229"]',
    );
    expect(link).not.toBeNull();
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    await click(button("All events of this user"));
    expect(lastRead()).toMatchObject({
      userId: "u-ali",
      page: 1,
      action: undefined,
      category: undefined,
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // Following a dialog's filter action intentionally moves focus to the new
    // scope control, not to the row whose result position may now have changed.
    const scope = document.getElementById("audit-user-scope") as HTMLButtonElement;
    expect(scope).not.toBeNull();
    expect(scope.tagName).toBe("BUTTON");
    expect(scope.disabled).toBe(false);
    expect(scope.getAttribute("aria-label")).toBe("Remove user filter");
    expect(document.activeElement).toBe(scope);
    expect(scope.parentElement?.textContent).toContain("Synthetic Ali");
    expect(document.querySelectorAll("table tbody tr")).toHaveLength(1);
    expect(document.querySelector("table")?.textContent).toContain("Synthetic Ali");
    expect(document.querySelector('table [data-severity="false_positive"]')).toBeNull();
    expect(transport.mutate).not.toHaveBeenCalled();

    await click(scope);
    expect(lastRead()).toMatchObject({ userId: undefined, page: 1 });
    expect(document.getElementById("audit-user-scope")).toBeNull();
    expect(document.getElementById("audit-user")).not.toBeNull();
    expect(document.querySelectorAll("table tbody tr")).toHaveLength(2);
    expect(document.querySelector('table [data-severity="false_positive"]')).not.toBeNull();
    expect(transport.mutate).not.toHaveBeenCalled();
  });

  it("focuses the applied IP filter without treating a shared address as one saved user", async () => {
    await render();
    await openRow("false");
    await click(button("All events from this IP"));
    expect(lastRead()).toMatchObject({
      ip: "169.224.13.229", userId: undefined, page: 1,
      action: undefined, category: undefined,
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const input = document.getElementById("audit-ip") as HTMLInputElement;
    expect(input.value).toBe("169.224.13.229");
    expect(document.activeElement).toBe(input);
    expect(document.getElementById("audit-user-scope")).toBeNull();
    expect(document.querySelectorAll("table tbody tr")).toHaveLength(2);
    expect(document.querySelector("table")?.textContent).toContain("Visitor / unknown identity");
    expect(document.querySelector("table")?.textContent).toContain("Synthetic Ali");
    expect(transport.mutate).not.toHaveBeenCalled();
  });

  it("asks for confirmation before blocking an IP or ending sessions, and sends exactly the chosen action", async () => {
    await render();
    let dialog = await openRow("user");
    await click(button("Block IP for 24 hours"));
    expect(transport.mutate).not.toHaveBeenCalled();
    const confirmation = document.querySelector('[role="alertdialog"]')!;
    expect(confirmation).not.toBeNull();
    expect(confirmation.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(confirmation.textContent).toContain(
      "including store users on the same ISP network",
    );
    await click(button("Cancel"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(button("Block IP for 24 hours"));
    expect(transport.mutate).not.toHaveBeenCalled();
    await click(button("Block IP for 24 hours"));
    await click(button("Confirm"));
    expect(transport.mutate).toHaveBeenCalledTimes(1);
    expect(transport.mutate).toHaveBeenCalledWith("blockIpAddress", {
      ip: "169.224.13.229",
      hours: 24,
    });
    await flush();
    dialog = document.querySelector('[role="dialog"]')!;
    expect(writeLabels()).toContain("IP is blocked — unblock");
    expect(writeLabels()).not.toContain("Block IP for 24 hours");
    await click(button("End all user sessions"));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "The password is not changed",
    );
    await click(button("Confirm"));
    expect(transport.mutate).toHaveBeenLastCalledWith("revokeUserSessions", {
      userId: "u-ali",
    });
    expect(transport.mutate).toHaveBeenCalledTimes(2);
    expect(transport.eligibility.mock.calls.length).toBeGreaterThan(1);
  });

  it("offers unblock instead of block when the address is already blocked, and hides session actions for unknown rows", async () => {
    blockState = "blocked";
    // The old list endpoint says empty: only verified auditActionState enables writes.
    transport.blocked.mockResolvedValue([]);
    await render();
    const dialog = await openRow("false");
    expect(writeLabels()).toContain("IP is blocked — unblock");
    expect(writeLabels()).not.toContain("Block IP for 24 hours");
    expect(writeLabels()).not.toContain("End all user sessions");
    expect(dialog.textContent).toContain(
      "re-checked with the current rules and is accepted",
    );
    expect(dialog.textContent).toContain("current server process only");
    expect(transport.eligibility).toHaveBeenCalledWith({
      ip: "169.224.13.229",
      userId: undefined,
    });
    await click(button("IP is blocked — unblock"));
    expect(transport.mutate).not.toHaveBeenCalled();
    await click(button("Confirm"));
    expect(transport.mutate).toHaveBeenCalledTimes(1);
    expect(transport.mutate).toHaveBeenCalledWith("unblockIpAddress", {
      ip: "169.224.13.229",
    });
  });

  it("keeps write actions hidden for pending, failed, unknown and denied eligibility, then retries verification", async () => {
    const pending = deferred<unknown>();
    transport.eligibility.mockImplementationOnce(() => pending.promise);
    await render();
    const dialog = await openRow("user");
    expect(dialog.textContent).toContain(
      "Block state or action eligibility unknown",
    );
    expect(writeLabels()).toEqual([]);
    await act(async () =>
      pending.reject(new Error("synthetic state read failed")),
    );
    await flush();
    expect(writeLabels()).toEqual([]);
    expect(transport.mutate).not.toHaveBeenCalled();
    transport.eligibility.mockResolvedValue({
      ip: "169.224.13.229",
      blockState: "unknown",
      canBlock: false,
      canUnblock: false,
      canRevoke: false,
      targetState: "unknown",
      checkedAt: Date.now(),
      scope: "current server process only",
    });
    await click(button("Verify state"));
    expect(writeLabels()).toEqual([]);
    transport.eligibility.mockResolvedValue({
      ip: "169.224.13.229",
      blockState: "unblocked",
      canBlock: false,
      canUnblock: false,
      canRevoke: false,
      targetState: "known",
      checkedAt: Date.now(),
      scope: "current server process only",
    });
    await act(async () =>
      client.invalidateQueries({ queryKey: ["audit-action-state"] }),
    );
    await flush();
    expect(writeLabels()).toEqual([]);
    expect(transport.eligibility).toHaveBeenCalledTimes(3);
    expect(transport.mutate).not.toHaveBeenCalled();
  });

  it("does not promote an old signed-in claim into identity and returns focus to the same details launcher", async () => {
    transport.read.mockResolvedValue({
      ...insight,
      logs: [
        {
          ...insight.logs[0],
          details: '{"signedIn":true}',
          signedIn: false,
          identityState: "unknown",
        },
      ],
      total: 1,
      summary: { ...insight.summary, userRejected: 0 },
    });
    await render();
    const target = launcher("false");
    const dialog = await openRow("false");
    expect(document.querySelector("table")?.textContent).toContain(
      "Visitor / unknown identity",
    );
    expect(dialog.textContent).toContain("Visitor / unknown identity");
    expect(dialog.textContent).toContain("security_blocked");
    expect(dialog.textContent).toContain("Baghdad time");
    expect(dialog.textContent).toContain("Signed in");
    expect(writeLabels()).not.toContain("End all user sessions");
    expect(dialog.textContent).not.toContain("Synthetic Ali");
    await click(button("Close"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(target);
    expect(transport.mutate).not.toHaveBeenCalled();
  });
});
