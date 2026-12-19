// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(), mutate: vi.fn(), success: vi.fn(), error: vi.fn(), logout: vi.fn(), fetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: mocks.logout, isPending: false }) }));
vi.mock("wouter", async importOriginal => ({
  ...await importOriginal<typeof import("wouter")>(),
  useLocation: () => ["/profile", mocks.navigate],
}));
vi.mock("@/lib/trpc", () => ({ trpc: { users: { changePassword: { useMutation: () => {
  const [isPending, setPending] = React.useState(false);
  return { isPending, mutateAsync: async (payload: unknown) => {
    setPending(true);
    try { return await mocks.mutate(payload); } finally { setPending(false); }
  } };
} } } } }));
import Profile from "../client/src/pages/Profile";
import { WorkspaceLocaleProvider } from "../client/src/contexts/WorkspaceLocale";

let root: Root;
let container: HTMLDivElement;
const input = (id: string) => container.querySelector<HTMLInputElement>(`#profile-${id}-password`)!;
const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.includes(label))!;
const appsLink = () => container.querySelector<HTMLAnchorElement>('a[href="/dashboard"]')!;
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function type(id: string, value: string) {
  const node = input(id);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
  await act(async () => node.dispatchEvent(new Event("input", { bubbles: true })));
}
async function render(language: "ar" | "en" = "ar") {
  localStorage.setItem("milon-workspace-locale", language);
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(Profile))));
}
async function submit(twice = false) {
  await act(async () => {
    const form = container.querySelector("form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    if (twice) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
async function draft(language: "ar" | "en" = "ar") {
  await render(language);
  await click(button(language === "ar" ? "تغيير كلمة المرور" : "Change password"));
  await type("current", "current-synthetic");
  await type("new", "new-synthetic");
  await type("confirm", "new-synthetic");
}
function deferred() {
  let resolve!: (result: { success: boolean; message?: string }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ success: boolean; message?: string }>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.mutate.mockReset();
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", mocks.fetch);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authUser", "synthetic-mixed-اسم-very-long-account-name");
  sessionStorage.setItem("authRole", "user");
  sessionStorage.setItem("authTime", "2026-11-21T08:00:00Z");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  expect(mocks.fetch).not.toHaveBeenCalled();
  sessionStorage.clear(); localStorage.clear(); vi.unstubAllGlobals();
});

describe("Profile v8 presentation and awaited password contracts", () => {
  it.each([
    ["en", "Apps home"],
    ["ar", "شاشة التطبيقات"],
  ] as const)("renders one named dashboard link, not another Back button, in %s", async (language, label) => {
    await render(language);
    const link = appsLink();
    expect(container.querySelectorAll('a[href="/dashboard"]')).toHaveLength(1);
    // Real Button asChild + Wouter must produce the native link role, never
    // an anchor wrapping a button (or an anchor overriding its role to button).
    expect(link).toBeInstanceOf(HTMLAnchorElement);
    expect(link.getAttribute("href")).toBe("/dashboard");
    expect(link.getAttribute("role")).toBeNull();
    expect(link.textContent?.trim()).toBe(label);
    expect(link.getAttribute("aria-label")).toBeNull();
    expect(link.querySelector('button, [role="button"], a')).toBeNull();
    expect(link.closest("button")).toBeNull();
    expect(link.querySelector('svg.lucide-layout-grid[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('[data-workspace-back], .xm-page-return')).toBeNull();
    expect(container.textContent).not.toContain("Back to applications");
    expect(container.textContent).not.toContain("العودة للتطبيقات");
    expect(button(language === "ar" ? "تسجيل الخروج" : "Sign out")).toBeInstanceOf(HTMLButtonElement);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.logout).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("keeps immediate explicit dashboard routing and leaves the open password draft untouched", async () => {
    await draft("en");
    const form = container.querySelector("form")!;
    const submitted = vi.fn(); form.addEventListener("submit", submitted);
    expect(appsLink().closest("form")).toBeNull();
    await act(async () => {
      appsLink().click();
      // Routing is synchronous: no animation, timer or form result gates it.
      expect(mocks.navigate).toHaveBeenCalledTimes(1);
      expect(mocks.navigate).toHaveBeenCalledWith("/dashboard");
    });
    expect(submitted).not.toHaveBeenCalled();
    expect(container.querySelector("form")).toBe(form);
    expect(input("current").value).toBe("current-synthetic");
    expect(input("new").value).toBe("new-synthetic");
    expect(input("confirm").value).toBe("new-synthetic");
    expect(mocks.navigate).toHaveBeenCalledTimes(1); expect(mocks.navigate).toHaveBeenCalledWith("/dashboard");
    expect(mocks.logout).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it.each([
    ["Ctrl", "click", { ctrlKey: true }],
    ["Meta", "click", { metaKey: true }],
    ["Alt", "click", { altKey: true }],
    ["Shift", "click", { shiftKey: true }],
    ["middle", "click", { button: 1 }],
    ["right", "click", { button: 2 }],
    ["auxiliary", "auxclick", { button: 1 }],
  ] as const)("retains native %s link activation without routing or submitting", async (_name, eventType, options) => {
    await draft("en");
    const submitted = vi.fn(); container.querySelector("form")!.addEventListener("submit", submitted);
    let preventedByApp: boolean | undefined;
    // Observe the real Wouter handler, then cancel only the test browser's
    // unsupported navigation default; no application handler may consume it.
    container.addEventListener(eventType, event => {
      preventedByApp = event.defaultPrevented;
      event.preventDefault();
    }, { once: true });
    await act(async () => {
      appsLink().dispatchEvent(new MouseEvent(eventType, { bubbles: true, cancelable: true, ...options }));
    });
    expect(preventedByApp).toBe(false);
    expect(appsLink().getAttribute("href")).toBe("/dashboard");
    expect(mocks.navigate).not.toHaveBeenCalled(); expect(submitted).not.toHaveBeenCalled();
    expect(mocks.logout).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
    expect(input("new").value).toBe("new-synthetic");
  });
  it("respects already-prevented link activation and retains logout as its own action", async () => {
    await render("en");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    event.preventDefault();
    await act(async () => { appsLink().dispatchEvent(event); });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.logout).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
    await click(button("Sign out"));
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled(); expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("blocks duplicate submission, edits and cancellation while pending; rejection keeps the full draft", async () => {
    const pending = deferred(); mocks.mutate.mockReturnValue(pending.promise);
    await draft("en"); await submit(true);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({ currentPassword: "current-synthetic", newPassword: "new-synthetic" });
    expect(container.querySelector("form")!.getAttribute("aria-busy")).toBe("true");
    for (const node of container.querySelectorAll<HTMLInputElement | HTMLButtonElement>("form input, form button")) expect(node.disabled).toBe(true);
    await click(button("Cancel"));
    expect(input("new").value).toBe("new-synthetic"); expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("synthetic rejection")));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("Unable to change");
    expect(input("current").value).toBe("current-synthetic");
    expect(input("new").value).toBe("new-synthetic"); expect(input("confirm").value).toBe("new-synthetic");
    expect(button("Cancel").disabled).toBe(false);
    expect(input("current").getAttribute("aria-describedby")).toBe("profile-password-error");
  });
  it("keeps the draft and shows the existing server message on a resolved rejection", async () => {
    mocks.mutate.mockResolvedValue({ success: false, message: "رفض تجريبي من الخادم" });
    await draft(); await submit();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("رفض تجريبي من الخادم");
    expect(input("new").value).toBe("new-synthetic"); expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });
  it("only closes after confirmed success and reopens with empty hidden passwords and returned focus", async () => {
    const pending = deferred(); mocks.mutate.mockReturnValue(pending.promise);
    await draft();
    await click(container.querySelector<HTMLButtonElement>('[aria-controls="profile-current-password"]')!);
    await click(container.querySelector<HTMLButtonElement>('[aria-controls="profile-new-password"]')!);
    await submit(); expect(container.querySelector("form")).not.toBeNull(); expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ success: true }));
    expect(mocks.success).toHaveBeenCalledTimes(1); expect(container.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(button("تغيير كلمة المرور"));
    await click(button("تغيير كلمة المرور"));
    for (const id of ["current", "new", "confirm"]) { expect(input(id).value).toBe(""); expect(input(id).type).toBe("password"); }
    expect(document.activeElement).toBe(input("current"));
  });
  it("preserves field order and eight-character rules with linked labels, autofill and focused inline errors", async () => {
    await draft("en");
    expect([...container.querySelectorAll<HTMLInputElement>("form input")].map(node => node.id)).toEqual(["profile-current-password", "profile-new-password", "profile-confirm-password"]);
    for (const id of ["current", "new", "confirm"]) expect(container.querySelector(`label[for="profile-${id}-password"]`)).not.toBeNull();
    expect(input("current").autocomplete).toBe("current-password"); expect(input("new").autocomplete).toBe("new-password");
    await type("new", "abcdefg"); await submit(); expect(mocks.mutate).not.toHaveBeenCalled();
    expect(input("new").getAttribute("aria-invalid")).toBe("true"); expect(document.activeElement).toBe(input("new"));
    await type("new", "abcdefgh"); await type("confirm", "different"); await submit();
    expect(mocks.mutate).not.toHaveBeenCalled(); expect(document.activeElement).toBe(input("confirm"));
    expect(input("confirm").getAttribute("aria-describedby")).toBe("profile-password-error");
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("do not match");
  });
  it("does not invent admin, online, last-login or creation-date facts and keeps the stored session keys unchanged", async () => {
    const before = { authUser: sessionStorage.getItem("authUser"), authRole: sessionStorage.getItem("authRole"), authTime: sessionStorage.getItem("authTime") };
    await render("en");
    expect(container.querySelector('[data-milon-page="Profile"]')!.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Stored session role"); expect(container.textContent).not.toContain("System administrator");
    expect(container.textContent).not.toContain("January 2025"); expect(container.textContent).not.toContain("Online now");
    expect(container.querySelector("bdi")!.textContent).toBe(before.authUser);
    for (const [key, value] of Object.entries(before)) expect(sessionStorage.getItem(key)).toBe(value);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("labels the preserved missing-time fallback as page opening, not a login, and unknown roles as unavailable", async () => {
    sessionStorage.removeItem("authTime"); sessionStorage.removeItem("authRole");
    await render();
    expect(container.textContent).toContain("وقت فتح الصفحة");
    expect(container.textContent).not.toContain("متصل الآن"); expect(container.textContent).not.toContain("يناير 2025");
    expect(container.querySelectorAll("dd")[1].textContent).toBe("غير متوفر");
    expect(sessionStorage.getItem("authTime")).not.toBeNull();
    expect(sessionStorage.getItem("authRole")).toBeNull();
  });
});
