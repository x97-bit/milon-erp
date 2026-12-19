/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Login from "@/pages/Login";

type LoginResult = { success: boolean; user?: { role: string; username: string; openId: string; storeId: string }; permissions?: unknown };
type LoginPayload = { username: string; password: string; rememberMe: boolean };
const fake = vi.hoisted(() => ({
  payloads: [] as LoginPayload[],
  pending: null as null | { resolve: (data: LoginResult) => void; reject: (error: Error) => void },
  navigate: vi.fn(),
  error: vi.fn(),
  resetQueries: vi.fn(),
  setPermissions: vi.fn(),
  setTemporaryTheme: vi.fn(),
  restoreTheme: vi.fn(),
  sound: vi.fn(),
}));

vi.mock("wouter", () => ({ useLocation: () => ["/login", fake.navigate], Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", { href, ...props }, children) }));
vi.mock("sonner", () => ({ toast: { error: fake.error } }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ setTemporaryTheme: fake.setTemporaryTheme, restoreTheme: fake.restoreTheme }),
}));
vi.mock("@/lib/sessionQueryCache", () => ({ resetSessionQueriesForIdentityHandoff: fake.resetQueries }));
vi.mock("@/lib/scanSounds", () => ({ playLoginSuccessSound: fake.sound }));
vi.mock("@/components/AppLayout", () => ({}));
vi.mock("@/pages/StoreAppLauncher", () => ({}));
vi.mock("@/components/SuperAdminLayout", () => ({}));
vi.mock("@/pages/SuperAdminOverview", () => ({}));
// Keep the real locale provider and page controls; exclude shared shell behavior from this narrow test.
vi.mock("@/components/public/PublicShell", () => ({
  PublicShell: ({ children }: { children: React.ReactNode }) => children,
  PublicHeader: () => null,
  PublicFooter: () => null,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ permissions: { get: { setData: fake.setPermissions } } }),
    users: {
      login: {
        useMutation: (options: { onSuccess: (data: LoginResult) => void; onError: (error: Error) => void }) => ({
          mutate: (payload: LoginPayload) => {
            fake.payloads.push(payload);
            void new Promise<LoginResult>((resolve, reject) => {
              fake.pending = { resolve, reject };
            }).then(options.onSuccess, options.onError);
          },
        }),
      },
    },
  },
}));

let container: HTMLDivElement;
let root: Root;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  vi.clearAllMocks();
  fake.payloads = [];
  fake.pending = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/login");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(createElement(Login)));
}

function input(id: "username" | "password" | "remember-me") {
  return container.querySelector<HTMLInputElement>(`#${id}`)!;
}

async function enter(id: "username" | "password", value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(id), value);
    input(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

function primary() {
  return container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
}

function alert() {
  return container.querySelector<HTMLElement>('[role="alert"]');
}

describe("Login v8 presentation and request state", () => {
  it("preserves field order, validation and autofill, and configures identifier entry without normalizing credentials", async () => {
    await mount();
    expect(Array.from(container.querySelectorAll("input")).map(field => field.id)).toEqual(["username", "password", "remember-me"]);
    expect(input("username").type).toBe("text");
    expect(input("username").required).toBe(true);
    expect(input("username").autocomplete).toBe("username");
    expect(input("username").getAttribute("autocapitalize")).toBe("none");
    expect(input("username").getAttribute("autocorrect")).toBe("off");
    expect(input("username").getAttribute("spellcheck")).toBe("false");
    expect(input("password").type).toBe("password");
    expect(input("password").required).toBe(true);
    expect(input("password").autocomplete).toBe("current-password");
    expect(container.querySelector('main[data-milon-page="Login"]')).toBeTruthy();
    expect(container.querySelector('button[aria-controls="password"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(fake.setTemporaryTheme).toHaveBeenCalledWith("light");
  });

  it("awaits rejection, prevents duplicate submission, preserves the exact draft and payload, and exposes a persistent generic error", async () => {
    localStorage.setItem("rememberMe", "true");
    await mount();
    await enter("username", "  user name  ");
    await enter("password", " exact password ");
    await submit();
    expect(fake.payloads).toEqual([{ username: "  user name  ", password: " exact password ", rememberMe: true }]);
    expect(input("username").readOnly).toBe(true);
    expect(input("password").readOnly).toBe(true);
    expect(input("remember-me").disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('button[aria-controls="password"]')?.disabled).toBe(true);
    expect(primary().disabled).toBe(true);
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem("isAuthenticated")).toBeNull();
    await submit();
    expect(fake.payloads).toHaveLength(1);

    await act(async () => fake.pending!.reject(new Error("private server detail")));
    expect(alert()?.textContent).toBe("تعذر تسجيل الدخول. يرجى المحاولة مجددًا.");
    expect(fake.error).toHaveBeenCalledWith("تعذر تسجيل الدخول. يرجى المحاولة مجددًا.");
    expect(input("username").value).toBe("  user name  ");
    expect(input("password").value).toBe(" exact password ");
    expect(input("username").readOnly).toBe(false);
    expect(input("password").readOnly).toBe(false);
    expect(input("remember-me").disabled).toBe(false);
    expect(primary().disabled).toBe(false);
    expect(container.querySelector("form")?.getAttribute("aria-describedby")).toBe("login-error");
    expect(input("username").getAttribute("aria-describedby")).toBe("login-error");
    expect(input("password").getAttribute("aria-describedby")).toBe("login-error");
    expect(input("username").hasAttribute("aria-invalid")).toBe(false);
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(fake.resetQueries).not.toHaveBeenCalled();
    expect(localStorage.getItem("isAuthenticated")).toBeNull();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();

    await enter("password", "corrected draft");
    expect(alert()).not.toBeNull();
    await submit();
    expect(alert()).toBeNull();
    expect(fake.payloads[1]).toEqual({ username: "  user name  ", password: "corrected draft", rememberMe: true });
    await act(async () => fake.pending!.reject(new Error("second rejection")));
  });

  it("shows credentials rejection without changing authentication, and translates it using the existing English preference", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount();
    await enter("username", "synthetic-user");
    await enter("password", "synthetic-password");
    await submit();
    expect(primary().textContent).toBe("Signing in...");
    await act(async () => fake.pending!.resolve({ success: false }));
    expect(alert()?.textContent).toBe("The username or password is incorrect");
    expect(primary().disabled).toBe(false);
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
    expect(document.documentElement.dir).toBe("ltr");
    await submit();
    await act(async () => fake.pending!.reject(new Error("untranslated private reason")));
    expect(alert()?.textContent).toBe("Unable to sign in. Please try again.");
    expect(localStorage.getItem("milon-public-language")).toBe("en");
  });

  it("keeps the success handoff and rememberMe storage contract pending until confirmed server success", async () => {
    await mount();
    await enter("username", "synthetic-user");
    await enter("password", "synthetic-password");
    await submit();
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(fake.sound).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
    await act(async () => fake.pending!.resolve({ success: true, user: { role: "user", username: "synthetic-user", openId: "synthetic-id", storeId: "synthetic-store" } }));
    expect(sessionStorage.getItem("isAuthenticated")).toBe("true");
    expect(sessionStorage.getItem("authUser")).toBe("synthetic-user");
    expect(localStorage.getItem("isAuthenticated")).toBeNull();
    expect(localStorage.getItem("rememberMe")).toBe("false");
    expect(fake.resetQueries).toHaveBeenCalledOnce();
    expect(fake.navigate).toHaveBeenCalledWith("/dashboard");
    expect(primary().textContent).toBe("جارٍ فتح مساحة العمل...");
    expect(input("username").readOnly).toBe(true);
    expect(primary().disabled).toBe(true);
    await submit();
    expect(fake.payloads).toHaveLength(1);
  });
});
