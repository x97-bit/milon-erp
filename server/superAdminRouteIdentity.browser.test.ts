/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { getQueryKey } from "@trpc/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import { resetSessionQueriesForIdentityHandoff } from "@/lib/sessionQueryCache";
import { publishSessionChange, SESSION_CHANGE_STORAGE_KEY } from "@/lib/sessionEvents";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";

// Mirrors users.me's public response. Production employees have role "user", not "employee".
// No DB modules, live URLs, actual credentials or backend request handlers are imported.
type Identity = {
  openId: string;
  username: string | null;
  displayName: string | null;
  role: "admin" | "store_admin" | "user";
  platformOwner?: boolean;
  storeName: string | null;
  storeId: string;
  logoUrl: string | null;
};
const admin: Identity = {
  openId: "fixture-platform-admin", username: "fixture.admin", displayName: "Synthetic Admin",
  role: "admin", storeName: null, storeId: "fixture-platform-admin", logoUrl: null,
};
const employee: Identity = {
  ...admin, openId: "fixture-employee", username: "fixture.employee", role: "user", storeId: "fixture-store",
};
const storeAdmin: Identity = {
  ...employee, openId: "fixture-store-owner", username: "fixture.store.owner", role: "store_admin",
};
type IdentityError = "NOT_FOUND" | "UNAUTHORIZED" | "INTERNAL_SERVER_ERROR";
type PendingIdentity = {
  path: string;
  succeed: (identity: Identity | null) => void;
  fail: (code: IdentityError, message?: string) => void;
};
let pending: PendingIdentity[];
let calls: string[];
let mountedChildren: number;
let root: Root | undefined;
let container: HTMLDivElement | undefined;
let queryClient: QueryClient;
let client: ReturnType<typeof trpc.createClient>;
let location: ReturnType<typeof memoryLocation> & { history: string[] };
let blockedNetwork: ReturnType<typeof vi.fn>;
const meKey = getQueryKey(trpc.users.me, undefined, "query");

function ProtectedChild() {
  useEffect(() => { mountedChildren += 1; }, []);
  return createElement("div", { "data-testid": "protected-super-admin" }, "Synthetic protected administrator content");
}
function cachedHint(role = "admin", openId = admin.openId) {
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", openId);
  sessionStorage.setItem("authRole", role);
}
async function flush() {
  await act(async () => {
    for (let index = 0; index < 3; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}
async function mount() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(trpc.Provider, { client, queryClient },
      createElement(QueryClientProvider, { client: queryClient },
        createElement(Router, { hook: location.hook },
          createElement(SuperAdminRoute, null, createElement(ProtectedChild))))));
  });
  await flush();
}
async function unmount() {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
}
function nextRequest() {
  expect(pending.length, "The mounted guard must ask the backend for users.me").toBeGreaterThan(0);
  return pending.shift()!;
}
async function succeed(identity: Identity | null) {
  const request = nextRequest();
  await act(async () => request.succeed(identity));
  await flush();
}
async function fail(code: IdentityError, message?: string) {
  const request = nextRequest();
  await act(async () => request.fail(code, message));
  await flush();
}
function protectedChild() {
  return container?.querySelector('[data-testid="protected-super-admin"]');
}
function expectNoProtectedChild() {
  expect(protectedChild()).toBeNull();
  expect(mountedChildren, "Protected children must never mount before successful live authorization").toBe(0);
}
async function clickRetry() {
  const retry = Array.from(container?.querySelectorAll("button") || [])
    .find((button) => /إعادة المحاولة|حاول مرة أخرى|retry/i.test(button.textContent || ""));
  expect(retry, "Verification outage must offer a retry without granting access").toBeDefined();
  await act(async () => retry!.click());
  await flush();
}
async function recheck() {
  // Browser lifecycle revalidation works with the guard's deliberately uncached users.me query.
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await flush();
  expect(pending.length, "A focused guarded tab must recheck the backend identity").toBeGreaterThan(0);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  blockedNetwork = vi.fn(() => { throw new Error("Network forbidden in synthetic identity regression tests"); });
  vi.stubGlobal("fetch", blockedNetwork);
  sessionStorage.clear();
  localStorage.clear();
  pending = [];
  calls = [];
  mountedChildren = 0;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  location = memoryLocation({ path: "/super-admin", record: true });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  // Real tRPC hooks and real QueryClient, with only the terminal backend transport replaced.
  client = trpc.createClient({
    links: [() => ({ op }) => observable((observer) => {
      calls.push(op.path);
      if (op.path !== "users.me") throw new Error(`Unexpected synthetic backend procedure: ${op.path}`);
      pending.push({
        path: op.path,
        succeed(identity) {
          observer.next({ result: { data: identity } });
          observer.complete();
        },
        fail(code, message = "Synthetic identity verification failure") {
          const numericCode = code === "NOT_FOUND" ? -32004 : code === "UNAUTHORIZED" ? -32001 : -32603;
          const httpStatus = code === "NOT_FOUND" ? 404 : code === "UNAUTHORIZED" ? 401 : 500;
          // The existing server marks enumeration-safe guest/expired responses in this header.
          const meta = code === "NOT_FOUND" ? { response: { headers: new Headers({ "x-milon-auth": "none" }) } } : undefined;
          observer.error(TRPCClientError.from({ error: { code: numericCode, message, data: { code, httpStatus } } }, { meta }));
        },
      });
      return () => {};
    })],
  });
});
afterEach(async () => {
  await unmount();
  queryClient.clear();
  expect(blockedNetwork).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mounted SuperAdminRoute live identity boundary (synthetic backend only)", () => {
  it("hides admin content offline and coalesces reconnect events without reviving revoked access", async () => {
    await mount(); await succeed(admin); expect(protectedChild()).not.toBeNull();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("offline")); }); await flush();
    expect(protectedChild()).toBeNull(); expect(container?.querySelector("[data-connection-lost]")).not.toBeNull();
    expect(calls).toEqual(["users.me"]);
    online.mockReturnValue(true);
    await act(async () => { for (const type of ["online", "focus", "pageshow"]) window.dispatchEvent(new Event(type)); });
    await flush(); expect(protectedChild()).toBeNull(); expect(calls).toEqual(["users.me", "users.me"]);
    await succeed(employee); expect(protectedChild()).toBeNull();
  });
  it("does not grant a stale cached admin hint while server identity verification is pending", async () => {
    // Realistic: a tab retained the previous admin hint after expiry/account handoff.
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    await succeed(employee);
    expectNoProtectedChild();
  });

  it("allows a genuine server admin without any cached authentication or role hint", async () => {
    await mount();
    expectNoProtectedChild();
    const spinner = container!.querySelector('[role="status"][aria-busy="true"] svg.xm-transit-spinner');
    expect(spinner).not.toBeNull();
    expect(Array.from(spinner!.parentElement!.children, child => child.localName)).toEqual(["svg", "span"]);
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    expect(mountedChildren).toBe(1);
    expect(calls).toEqual(["users.me"]);
  });

  it("admits a non-admin pinned owner only after the server returns a verified owner decision", async () => {
    cachedHint("user", employee.openId);
    await mount();
    expectNoProtectedChild();
    await succeed({ ...employee, openId: "fixture-pinned-owner", platformOwner: true });
    expect(protectedChild()).not.toBeNull();
    await recheck();
    expect(protectedChild()).toBeNull();
    await fail("UNAUTHORIZED", "SESSION_REVOKED");
    expect(protectedChild()).toBeNull();
  });

  it("does not carry a pinned owner decision to the next account or changed credentials", async () => {
    await mount();
    await succeed({ ...employee, openId: "fixture-pinned-owner", platformOwner: true });
    expect(protectedChild()).not.toBeNull();
    await recheck();
    await succeed({ ...employee, platformOwner: false });
    expect(protectedChild()).toBeNull();
    await clickRetry();
    await fail("UNAUTHORIZED", "SESSION_CHANGED");
    expect(protectedChild()).toBeNull();
  });

  it.each(["user", "store_admin"])("ignores stale %s hint when the current server identity is an admin", async (hint) => {
    cachedHint(hint, employee.openId);
    await mount();
    expectNoProtectedChild();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it.each([
    ["store admin", storeAdmin],
    ["employee (production role=user)", employee],
  ] as const)("denies %s despite a stale cached admin hint", async (_label, identity) => {
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    await succeed(identity);
    expectNoProtectedChild();
    expect(container?.textContent).toContain("غير مصرح بالوصول");
  });

  it("denies a guest using the server's enumeration-safe NOT_FOUND response", async () => {
    await mount();
    expectNoProtectedChild();
    await fail("NOT_FOUND", 'No procedure found on path "users.me"');
    expectNoProtectedChild();
  });

  it("offers account switching without logging out or deleting another tab's remembered identity", async () => {
    localStorage.setItem("rememberMe", "true");
    localStorage.setItem("authOpenId", admin.openId);
    await mount();
    await succeed(storeAdmin);
    expectNoProtectedChild();
    const switchAccount = Array.from(container?.querySelectorAll("button, a") || [])
      .find((element) => /تبديل الحساب|تغيير الحساب|تسجيل الدخول|switch account|sign in/i.test(element.textContent || ""));
    expect(switchAccount, "Restricted account needs an explicit switch/sign-in action").toBeDefined();
    await act(async () => (switchAccount as HTMLElement).click());
    await flush();
    expect(location.history.at(-1)).toBe("/login?switchAccount=1");
    expect(localStorage.getItem("rememberMe")).toBe("true");
    expect(localStorage.getItem("authOpenId")).toBe(admin.openId);
    // This isolated guard remains mounted across navigation; the real App unmounts it.
    // A route-change users.me recheck is harmless, but revoking the shared cookie is not.
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((path) => path === "users.me")).toBe(true);
    expectNoProtectedChild();
  });

  it.each([
    ["expired cookie", "NOT_FOUND", 'No procedure found on path "users.me"'],
    ["revoked session", "UNAUTHORIZED", "SESSION_REVOKED"],
    ["changed credentials", "UNAUTHORIZED", "SESSION_CHANGED"],
  ] as const)("denies %s even with a cached admin hint", async (_label, code, message) => {
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    await fail(code, message);
    expectNoProtectedChild();
  });

  it("fails closed on a backend outage and recovers only after a successful retry", async () => {
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    await fail("INTERNAL_SERVER_ERROR", "حدث خطأ داخلي في الخادم");
    expectNoProtectedChild();
    await clickRetry();
    expectNoProtectedChild();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    expect(mountedChildren).toBe(1);
    expect(calls).toEqual(["users.me", "users.me"]);
  });

  it("does not grant cached QueryClient admin data before a fresh mount-time verification", async () => {
    queryClient.setQueryData(meKey, admin);
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    await succeed(employee);
    expectNoProtectedChild();
  });

  it("hides an already-mounted admin child while rechecking and denies a newly revoked session", async () => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await recheck();
    expect(protectedChild()).toBeNull();
    await fail("UNAUTHORIZED", "SESSION_REVOKED");
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it("hides cached authorization on recheck outage, then recovers after retry", async () => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await recheck();
    expect(protectedChild()).toBeNull();
    await fail("INTERNAL_SERVER_ERROR");
    expect(protectedChild()).toBeNull();
    await clickRetry();
    expect(protectedChild()).toBeNull();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    expect(mountedChildren).toBe(2);
  });

  it("rechecks the server role instead of retaining admin authorization after a role change", async () => {
    cachedHint("admin");
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await recheck();
    expect(protectedChild()).toBeNull();
    await succeed(storeAdmin);
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it("uses the real login query-cache handoff before rechecking a switched account", async () => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await unmount();
    cachedHint("admin", employee.openId); // previous role hint deliberately lingers
    resetSessionQueriesForIdentityHandoff(queryClient);
    await mount();
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
    await succeed(employee);
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
    await unmount();
    sessionStorage.clear();
    resetSessionQueriesForIdentityHandoff(queryClient);
    await mount();
    expect(protectedChild()).toBeNull();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    expect(mountedChildren).toBe(2);
    expect(calls).toEqual(["users.me", "users.me", "users.me"]);
  });

  it("revalidates when navigating to another guarded admin page", async () => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await act(async () => location.navigate("/super-admin/management"));
    await flush();
    expect(protectedChild()).toBeNull();
    await succeed(employee);
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it.each(["pageshow", "visibilitychange"])("requires fresh authorization after %s", async (eventType) => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    await act(async () => {
      if (eventType === "visibilitychange") {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
        document.dispatchEvent(new Event(eventType));
      } else {
        window.dispatchEvent(new Event(eventType));
      }
    });
    await flush();
    expect(protectedChild()).toBeNull();
    await succeed(employee);
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it.each(["same tab", "another tab"])("does not retain old admin authorization after an account change in %s", async (origin) => {
    await mount();
    await succeed(admin);
    expect(protectedChild()).not.toBeNull();
    cachedHint("admin", employee.openId);
    await act(async () => {
      if (origin === "same tab") {
        publishSessionChange();
      } else {
        const oldValue = localStorage.getItem(SESSION_CHANGE_STORAGE_KEY);
        const newValue = "synthetic-other-tab-session-change";
        localStorage.setItem(SESSION_CHANGE_STORAGE_KEY, newValue);
        window.dispatchEvent(new StorageEvent("storage", { key: SESSION_CHANGE_STORAGE_KEY, oldValue, newValue, storageArea: localStorage }));
      }
    });
    await flush();
    expect(protectedChild()).toBeNull();
    await succeed(employee);
    expect(protectedChild()).toBeNull();
    expect(mountedChildren).toBe(1);
  });

  it("ignores an old pending admin response after the cookie session has switched accounts", async () => {
    cachedHint("admin");
    await mount();
    expectNoProtectedChild();
    const supersededAdminRequest = nextRequest();
    await act(async () => publishSessionChange());
    await flush();
    expectNoProtectedChild();
    await succeed(employee);
    expectNoProtectedChild();
    await act(async () => supersededAdminRequest.succeed(admin));
    await flush();
    expectNoProtectedChild();
  });
});
