/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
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
          data => options.onSuccess?.(data),
          error => options.onError?.(error)
        );
      },
    }),
  });
  return {
    trpc: {
      useUtils: () => ({
        superAdmin: {
          auditActionState: { invalidate: () => Promise.resolve() },
          listBlockedIps: { invalidate: () => Promise.resolve() },
          getAuditLog: { invalidate: () => Promise.resolve() },
        },
      }),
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
          useQuery: (input: unknown, options: object) => useQuery({ queryKey: ["eligibility", input], queryFn: () => transport.eligibility(input), ...options }),
        },
        listBlockedIps: {
          useQuery: (input: unknown, options: object) =>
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
});
const first = {
  logs: [row("synthetic-page-one")],
  total: 120,
  actions: ["login", "login_success"],
};
function deferred() {
  let resolve!: (data: typeof first) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<typeof first>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let client: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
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
          createElement(SuperAdminAuditLog)
        )
      )
    )
  );
  await flush();
}
function button(label: string) {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find(item => item.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}
async function click(target: HTMLElement) {
  await act(async () => target.click());
  await flush();
}
async function date(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  transport.read.mockReset().mockResolvedValue(first);
  transport.blocked.mockReset().mockResolvedValue([]);
  transport.eligibility.mockReset().mockResolvedValue({ blockState: "unblocked", canBlock: false, canUnblock: false, canRevoke: false, targetState: "unknown" });
  transport.mutate.mockReset().mockResolvedValue({ success: true });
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

describe("SuperAdminAuditLog B4 scoped read and eligibility", () => {
  it("awaits the new page before relabelling the displayed rows or pagination, preserving query payload", async () => {
    const pending = deferred();
    transport.read
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => pending.promise);
    await render();
    await click(button("Next"));
    // SEC-F2 added four optional filters; unset filters are sent as undefined.
    expect(transport.read.mock.calls[1][0]).toEqual({
      action: undefined,
      startDate: undefined,
      endDate: undefined,
      page: 2,
      limit: 50,
      ip: undefined,
      user: undefined,
      userId: undefined,
      category: undefined,
    });
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("Previous results — loading the new scope.");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("Page 1");
    expect(
      document.querySelector('nav[aria-label="Log pages"]')?.textContent
    ).toContain("Showing 1–50 of 120");
    expect(document.body.textContent).toContain("synthetic-page-one");
    expect(button("Next").disabled).toBe(true);
    await act(async () =>
      pending.resolve({ ...first, logs: [row("synthetic-page-two")] })
    );
    await flush();
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("Page 2");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).not.toContain("Previous results");
    expect(
      document.querySelector('nav[aria-label="Log pages"]')?.textContent
    ).toContain("Showing 51–100 of 120");
    expect(document.body.textContent).toContain("synthetic-page-two");
  });

  it("keeps the filter draft after a rejected read and retries exactly that query without claiming empty results", async () => {
    const pending = deferred();
    transport.read
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue(first);
    await render();
    await date("audit-from", "2026-11-20");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("From the beginning");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("Previous results");
    await act(async () => pending.reject(new Error("synthetic read rejected")));
    await flush();
    expect(
      (document.getElementById("audit-from") as HTMLInputElement).value
    ).toBe("2026-11-20");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Unable to load the security log"
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "synthetic read rejected"
    );
    expect(document.body.textContent).not.toContain("No events match");
    const failedInput = transport.read.mock.calls[1][0];
    expect(failedInput).toEqual({
      action: undefined,
      startDate: "2026-11-20",
      endDate: undefined,
      page: 1,
      limit: 50,
      ip: undefined,
      user: undefined,
      userId: undefined,
      category: undefined,
    });
    await click(button("Retry"));
    expect(transport.read.mock.calls[2][0]).toEqual(failedInput);
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("From 2026-11-20");
  });

  it("labels the previous valid range and links invalid-date errors without sending an invalid read", async () => {
    await render("ar");
    await date("audit-from", "2026-11-20");
    const callsBeforeInvalid = transport.read.mock.calls.length;
    await date("audit-to", "2026-11-19");
    expect(transport.read).toHaveBeenCalledTimes(callsBeforeInvalid);
    for (const id of ["audit-from", "audit-to"]) {
      expect(document.getElementById(id)?.getAttribute("aria-invalid")).toBe(
        "true"
      );
      expect(
        document.getElementById(id)?.getAttribute("aria-describedby")
      ).toBe("audit-range-error");
    }
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("عرض آخر نتائج صحيحة");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("2026-11-20");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).not.toContain("2026-11-19");
    expect(button("تحديث").disabled).toBe(true);
    expect(button("التالي").disabled).toBe(true);
    expect(
      document
        .querySelector('[data-milon-page="SuperAdminAuditLog"]')
        ?.getAttribute("dir")
    ).toBe("rtl");
  });

  it("localizes read-only details, exposes the raw event code, and returns focus to the same launcher", async () => {
    await render();
    const launcher = document.querySelector<HTMLButtonElement>(
      'button[aria-label="View details: Sign-in"]'
    )!;
    launcher.focus();
    await click(launcher);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("dir")).toBe("ltr");
    expect(dialog.textContent).toContain("Event code");
    expect(dialog.textContent).toContain("login_success");
    expect(dialog.textContent).toContain("synthetic evidence");
    expect(dialog.textContent).toContain(
      "2001:db8:0000:0000:0000:0000:0000:1234"
    );
    const close = [
      ...dialog.querySelectorAll<HTMLButtonElement>("button"),
    ].find(
      item =>
        item.textContent?.trim() === "Close" &&
        item.getAttribute("type") === "button"
    )!;
    await click(close);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(launcher);
    expect(transport.read).toHaveBeenCalledTimes(1);
  });
});

const summaryFixture = { startDate: "2026-11-20", endDate: "2026-11-21", defaultedStart: false, attacks: 3, userRejected: 2, falsePositives: 1, signinFailures: 4, signinSuccesses: 2, adminActions: 1, rescanPartial: false };
describe("B4 card and action acceptance", () => {
  it("opens false alarms by their exact category and the card's period, retaining the action filter", async () => {
    transport.read.mockResolvedValue({ ...first, summary: summaryFixture, filterScope: { startDate: "2026-11-20", endDate: "2026-11-21" } });
    await render();
    await click(document.querySelector<HTMLButtonElement>('[data-audit-category="false_positives"]')!);
    const sent=transport.read.mock.calls.at(-1)![0];
    expect(sent).toMatchObject({ category: "false_positives", startDate: "2026-11-20", endDate: "2026-11-21", page: 1 });
    expect(sent.category).not.toBe("threats");
  });
  it("shows no write actions while eligibility is pending, failed or denied and retries the read", async () => {
    const pending=deferred(); transport.eligibility.mockImplementationOnce(() => pending.promise).mockRejectedValueOnce(new Error("state unreadable"));
    await render(); await click(document.querySelector<HTMLButtonElement>('button[aria-label="View details: Sign-in"]')!);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Block state or action eligibility unknown");
    expect(document.body.textContent).not.toContain("Block IP for 24 hours"); expect(document.body.textContent).not.toContain("End all user sessions");
    await act(async () => pending.reject(new Error("state unreadable"))); await flush();
    expect(document.body.textContent).not.toContain("IP is blocked — unblock"); expect(transport.mutate).not.toHaveBeenCalled();
    transport.eligibility.mockResolvedValue({ blockState:"unblocked", canBlock:false, canUnblock:false, canRevoke:false, targetState:"known" });
    await click(button("Verify state")); expect(document.body.textContent).not.toContain("Block IP for 24 hours");
  });
  it("offers unblock only after a successful known blocked-state eligibility read", async () => {
    transport.eligibility.mockResolvedValue({ blockState:"blocked",canBlock:false,canUnblock:true,canRevoke:false,targetState:"known" });
    await render(); await click(document.querySelector<HTMLButtonElement>('button[aria-label="View details: Sign-in"]')!);
    expect(document.body.textContent).not.toContain("Block IP for 24 hours");
    await click(button("IP is blocked — unblock")); expect(transport.mutate).not.toHaveBeenCalled();
    await click(button("Confirm")); expect(transport.mutate).toHaveBeenCalledWith("unblockIpAddress",{ip:row("x").ipAddress});
  });
  it("renders missing saved identity as unknown even when old details claimed signed in, never as shop address", async () => {
    transport.read.mockResolvedValue({ ...first, logs:[{...row("unknown"),userId:null,userName:null,signedIn:true,identityState:"unknown"}] });
    await render(); expect(document.body.textContent).toContain("Visitor / unknown identity");
    await click(document.querySelector<HTMLButtonElement>('button[aria-label="View details: Sign-in"]')!);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("not proof of identity, a shop address or a device location");
  });
});
