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
          listBlockedIps: { invalidate: () => Promise.resolve() },
          getAuditLog: { invalidate: () => Promise.resolve() },
          auditActionState: { invalidate: () => Promise.resolve() },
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
        listBlockedIps: {
          useQuery: (input: unknown, options: object) =>
            useQuery({
              queryKey: ["blocked-ips"],
              queryFn: () => transport.blocked(),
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
  signedIn: true,
  identityState: "authenticated" as const,
  severity: "normal" as const,
  rescan: null,
});
const defaultRange = { startDate: "2026-11-15", endDate: "2026-11-21" };
const pageRows = (name: string) => Array.from({ length: 50 }, (_, index) => row(index === 0 ? name : `${name}-${index + 1}`));
const first = {
  logs: pageRows("synthetic-page-one"),
  total: 120,
  actions: ["login", "login_success"],
  page: 1,
  limit: 50,
  summary: { ...defaultRange, defaultedStart: true, attacks: 0, userRejected: 0, falsePositives: 0, signinFailures: 0, signinSuccesses: 120, adminActions: 0, rescanPartial: false },
  filterScope: { ...defaultRange, category: "all" },
  stateScope: "consistent database snapshot; current request-filter rules",
};
function responseFor(input: { startDate?: string; endDate?: string; page?: number; category?: string }) {
  const range = { startDate: input.startDate ?? defaultRange.startDate, endDate: input.endDate ?? defaultRange.endDate };
  return { ...first, page: input.page ?? 1, summary: { ...first.summary, ...range, defaultedStart: !input.startDate }, filterScope: { ...range, category: input.category ?? "all" } };
}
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
  transport.read.mockReset().mockImplementation(async input => responseFor(input));
  transport.blocked.mockReset().mockResolvedValue([]);
  transport.eligibility.mockReset().mockResolvedValue({ blockState: "unblocked", canBlock: false, canUnblock: false, canRevoke: false, targetState: "known" });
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

describe("SuperAdminAuditLog v8 scoped read presentation", () => {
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
    expect(document.querySelectorAll("tbody tr")).toHaveLength(50);
    await act(async () =>
      pending.resolve({ ...first, page: 2, logs: pageRows("synthetic-page-two") })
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
    expect(document.querySelectorAll("tbody tr")).toHaveLength(50);
  });

  it("keeps the filter draft after a rejected read and retries exactly that query without claiming empty results", async () => {
    const pending = deferred();
    transport.read
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => pending.promise)
      .mockImplementation(async input => responseFor(input));
    await render();
    await date("audit-from", "2026-11-20");
    expect(
      document.getElementById("audit-results-scope")?.textContent
    ).toContain("From 2026-11-15");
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
    expect(dialog.textContent).toContain("synthetic-page-one");
    expect(dialog.textContent).toContain("21/11/2026 10:00");
    expect(dialog.textContent).toContain("Baghdad time");
    expect(dialog.textContent).toContain("not proof of identity, a shop address or a device location");
    expect(transport.eligibility).toHaveBeenCalledWith({ ip: row("x").ipAddress, userId: "synthetic-user" });
    expect(transport.mutate).not.toHaveBeenCalled();
    expect(dialog.textContent).not.toContain("Block IP for 24 hours");
    expect(dialog.textContent).not.toContain("End all user sessions");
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

  it.each(["ar", "en"] as const)("keeps anonymous identity unknown despite legacy claims, preserves raw details and Escape focus (%s)", async language => {
    const anonymous = {
      ...row("synthetic-anonymous"),
      userId: null,
      userName: null,
      userRole: null,
      signedIn: false,
      identityState: "unknown" as const,
      details: '{"signedIn":true,"reason":"synthetic anonymous evidence"}',
      createdAt: "2026-11-20T21:00:00.000Z",
    };
    transport.read.mockResolvedValue({ ...first, total: 1, summary: { ...first.summary, signinSuccesses: 1 }, logs: [anonymous] });
    transport.eligibility.mockResolvedValue({ blockState: "unknown", canBlock: false, canUnblock: false, canRevoke: false, targetState: "unknown" });
    await render(language);
    const page = document.querySelector('[data-milon-page="SuperAdminAuditLog"]')!;
    expect(page.getAttribute("lang")).toBe(language);
    expect(page.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    const identity = language === "ar" ? "زائر / هوية غير معروفة" : "Visitor / unknown identity";
    expect(document.body.textContent).toContain(identity);
    const launcher = document.querySelector<HTMLButtonElement>(language === "ar" ? 'button[aria-label="عرض تفاصيل: تسجيل دخول"]' : 'button[aria-label="View details: Sign-in"]')!;
    expect(launcher).not.toBeNull();
    expect(launcher.tagName).toBe("BUTTON");
    launcher.focus();
    expect(document.activeElement).toBe(launcher);
    await click(launcher);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    expect(dialog.textContent).toContain(identity);
    expect(dialog.textContent).toContain("login_success");
    expect(dialog.textContent).toContain("synthetic anonymous evidence");
    expect(dialog.textContent).toContain("21/11/2026 00:00");
    const actorTerm = [...dialog.querySelectorAll("dt")].find(node => node.textContent === (language === "ar" ? "المستخدم" : "User"))!;
    expect(actorTerm.nextElementSibling?.textContent).toBe(identity);
    expect(transport.eligibility).toHaveBeenCalledWith({ ip: anonymous.ipAddress, userId: undefined });
    const ip = [...dialog.querySelectorAll('bdi[dir="ltr"]')].find(node => node.textContent === anonymous.ipAddress);
    expect(ip).toBeDefined();
    expect(dialog.textContent).not.toContain(language === "ar" ? "حظر العنوان 24 ساعة" : "Block IP for 24 hours");
    expect(dialog.textContent).not.toContain(language === "ar" ? "كل أحداث هذا المستخدم" : "All events of this user");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(launcher);
    expect(transport.read).toHaveBeenCalledTimes(1);
    expect(transport.mutate).not.toHaveBeenCalled();
  });

  it.each(["ar", "en"] as const)("renders the server's inclusive Baghdad range and midnight event on the actual page (%s)", async language => {
    transport.read.mockImplementation(async input => ({ ...responseFor(input), logs: pageRows("synthetic-midnight").map(log => ({ ...log, createdAt: "2026-11-20T21:00:00.000Z" })) }));
    await render(language);
    await date("audit-from", "2026-11-20");
    await date("audit-to", "2026-11-21");
    expect(transport.read.mock.calls.at(-1)![0]).toMatchObject({ startDate: "2026-11-20", endDate: "2026-11-21", page: 1, limit: 50 });
    const scope = document.getElementById("audit-results-scope")!.textContent!;
    expect(scope).toContain("2026-11-20");
    expect(scope).toContain("2026-11-21");
    expect(scope).toContain(language === "ar" ? "إلى (شامل)" : "Through (inclusive)");
    expect(scope).not.toContain("2026-11-15");
    expect(document.body.textContent).toContain("21/11/2026 00:00");
    expect(document.body.textContent).toContain("20/11/2026");
    expect(document.body.textContent).toContain("21/11/2026");
    expect(transport.mutate).not.toHaveBeenCalled();
  });
});
