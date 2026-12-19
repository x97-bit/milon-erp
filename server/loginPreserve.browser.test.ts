/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_ENDED_EXPIRED, SESSION_ENDED_REASON_KEY, SESSION_EXPIRED_NOTICE } from "@shared/sessionExpiry";
import { rememberStoreReturn, takeStoreReturn } from "@/lib/sessionReturn";

const mocks = vi.hoisted(() => {
  let releaseWarmStoreWorkspace: () => void = () => undefined;
  const warmStoreWorkspace = new Promise<void>(resolve => {
    releaseWarmStoreWorkspace = resolve;
  });

  return {
    loginMutate: vi.fn(),
    loginOptions: null as null | { onSuccess: (data: any) => void; onError: (error: Error) => void },
    navigate: vi.fn(),
    setTemporaryTheme: vi.fn(),
    restoreTheme: vi.fn(),
    resetSessionQueries: vi.fn(),
    permissionSetData: vi.fn(),
    toastError: vi.fn(),
    playLoginSuccessSound: vi.fn(),
    releaseWarmStoreWorkspace,
    warmStoreWorkspace,
  };
});

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ permissions: { get: { setData: mocks.permissionSetData } } }),
    users: {
      login: {
        useMutation: (options: any) => {
          mocks.loginOptions = options;
          return { mutate: mocks.loginMutate, isPending: false };
        },
      },
    },
  },
}));
vi.mock("wouter", () => ({
  useLocation: () => ["/login", mocks.navigate],
  Link: ({ children, href, ...props }: any) => createElement("a", { ...props, href }, children),
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({
    setTemporaryTheme: mocks.setTemporaryTheme,
    restoreTheme: mocks.restoreTheme,
  }),
}));
vi.mock("@/lib/sessionQueryCache", () => ({
  resetSessionQueriesForIdentityHandoff: mocks.resetSessionQueries,
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/scanSounds", () => ({ playLoginSuccessSound: mocks.playLoginSuccessSound }));

// These are Login's real lazy import paths. Holding the initial workspace warm-up
// proves the submitted/successful button remains the only pending UI until routing.
vi.mock("@/components/AppLayout", async () => {
  await mocks.warmStoreWorkspace;
  return { AppLayout: () => null };
});
vi.mock("@/pages/StoreAppLauncher", async () => {
  await mocks.warmStoreWorkspace;
  return { default: () => null };
});
vi.mock("@/components/SuperAdminLayout", () => ({ SuperAdminLayout: () => null }));
vi.mock("@/pages/SuperAdminOverview", () => ({ default: () => null }));

// A component marker is more meaningful than asserting presentation classes: the
// Login page must render exactly its single compact header brand, not a full logo.
vi.mock("@/components/branding/MilonBrand", () => ({
  MilonBrand: ({ compact }: { compact?: boolean }) => createElement("span", {
    "data-testid": "milon-brand",
    "data-compact": compact ? "true" : "false",
  }, "Milon"),
}));
vi.mock("@/components/branding/BrandLogo", () => ({
  BrandLogo: ({ variant = "full" }: { variant?: "full" | "mark" }) => createElement("img", {
    "data-testid": "brand-logo",
    "data-variant": variant,
  }),
}));

import Login from "@/pages/Login";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;
let queryClient: QueryClient | undefined;

async function mountLogin() {
  container = document.createElement("div");
  document.body.appendChild(container);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Login)));
  });
}

async function unmountLogin() {
  await act(async () => root?.unmount());
  queryClient?.clear();
  container?.remove();
  root = undefined;
  queryClient = undefined;
}

function input(id: string) {
  const field = container.querySelector<HTMLInputElement>(`#${id}`);
  if (!field) throw new Error(`لم يتم العثور على الحقل ${id}`);
  return field;
}

async function typeInto(id: string, value: string) {
  const field = input(id);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(field, value);
  await act(async () => {
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function submitForm() {
  const form = container.querySelector("form");
  if (!form) throw new Error("لم يتم العثور على نموذج تسجيل الدخول");
  await act(async () => {
    form.requestSubmit();
  });
}

async function submitWithEnter() {
  const username = input("username");
  // jsdom does not implement a browser's implicit Enter-submit default action.
  // requestSubmit is that native form action; the preceding event documents its source.
  await act(async () => {
    username.focus();
    username.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    username.form?.requestSubmit();
  });
}

function submitButton() {
  const button = container.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!button) throw new Error("لم يتم العثور على زر تسجيل الدخول");
  return button;
}

function successfulUser(role: "admin" | "store_admin" | "user") {
  return {
    success: true,
    user: {
      openId: `${role}-open-id`,
      username: `${role}@example.com`,
      displayName: `Display ${role}`,
      role,
      storeName: "Synthetic Store",
      storeId: "synthetic-store-id",
      logoUrl: null,
    },
    permissions: role === "user" ? { salesView: true } : undefined,
  };
}

async function settleNavigation() {
  await vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.loginMutate.mockReset();
  mocks.loginOptions = null;
  mocks.navigate.mockReset();
  mocks.setTemporaryTheme.mockReset();
  mocks.restoreTheme.mockReset();
  mocks.resetSessionQueries.mockReset();
  mocks.permissionSetData.mockReset();
  mocks.toastError.mockReset();
  mocks.playLoginSuccessSound.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, "", "/login");
  // Login's non-admin icon warm-up stays entirely in-memory in this synthetic test.
  vi.stubGlobal("Image", class { decoding = ""; src = ""; });
});

afterEach(async () => {
  await unmountLogin();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Login preservation behavior", () => {
  it("keeps native credentials, submits an email identity with Enter, and holds its success state in the button until the workspace is warm", async () => {
    window.history.replaceState({}, "", "/login?next=/attendance");
    await mountLogin();

    const username = input("username");
    const password = input("password");
    expect(username.type).toBe("text");
    expect(password.type).toBe("password");
    expect(container.querySelector<HTMLInputElement>("#remember-me")?.checked).toBe(false);

    await typeInto("username", "owner@example.com");
    await typeInto("password", "secret-123");
    await act(async () => {
      (container.querySelector<HTMLButtonElement>('[aria-label="إظهار كلمة المرور"]'))?.click();
    });
    expect(input("password").type).toBe("text");
    await act(async () => {
      (container.querySelector<HTMLButtonElement>('[aria-label="إخفاء كلمة المرور"]'))?.click();
      (container.querySelector<HTMLInputElement>("#remember-me"))?.click();
    });
    expect(input("password").type).toBe("password");
    expect(container.querySelector<HTMLInputElement>("#remember-me")?.checked).toBe(true);

    await submitWithEnter();
    expect(mocks.loginMutate).toHaveBeenCalledTimes(1);
    expect(mocks.loginMutate).toHaveBeenCalledWith({
      username: "owner@example.com",
      password: "secret-123",
      rememberMe: true,
    });
    expect(submitButton().disabled).toBe(true);

    // A second submit event cannot create a second mutation after pending state is visible.
    await submitForm();
    expect(mocks.loginMutate).toHaveBeenCalledTimes(1);

    await act(async () => {
      mocks.loginOptions?.onSuccess(successfulUser("user"));
      await Promise.resolve();
    });
    expect(mocks.resetSessionQueries).toHaveBeenCalledTimes(1);
    expect(mocks.permissionSetData).toHaveBeenCalledWith(undefined, { salesView: true });
    expect(localStorage.getItem("authUser")).toBe("user@example.com");
    expect(sessionStorage.getItem("authUser")).toBe("user@example.com");
    expect(localStorage.getItem("rememberMe")).toBe("true");
    expect(submitButton().disabled).toBe(true);
    expect(container.querySelector("form")).not.toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();

    // loginSuccess is terminal too: no repeated mutation can be sent while navigation waits.
    await submitForm();
    expect(mocks.loginMutate).toHaveBeenCalledTimes(1);

    mocks.releaseWarmStoreWorkspace();
    await settleNavigation();
    expect(mocks.navigate).toHaveBeenCalledWith("/attendance");
  });

  it("keeps the session-expiry notice to one Login visit", async () => {
    sessionStorage.setItem(SESSION_ENDED_REASON_KEY, SESSION_ENDED_EXPIRED);
    await mountLogin();

    expect(container.querySelectorAll('[data-testid="login-session-notice"]')).toHaveLength(1);
    expect(container.textContent).toContain(SESSION_EXPIRED_NOTICE);
    expect(sessionStorage.getItem(SESSION_ENDED_REASON_KEY)).toBeNull();

    await unmountLogin();
    await mountLogin();
    expect(container.querySelector('[data-testid="login-session-notice"]')).toBeNull();
  });

  it("keeps failed credentials and remember choice intact so the user can retry", async () => {
    await mountLogin();
    await typeInto("username", "retry@example.com");
    await typeInto("password", "retry-secret");
    await act(async () => {
      (container.querySelector<HTMLInputElement>("#remember-me"))?.click();
    });
    await submitForm();
    expect(mocks.loginMutate).toHaveBeenCalledTimes(1);

    await act(async () => {
      mocks.loginOptions?.onError(new Error("تعذر الاتصال التجريبي"));
    });
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(mocks.toastError).toHaveBeenCalledWith("تعذر تسجيل الدخول. يرجى المحاولة مجددًا.");
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.resetSessionQueries).not.toHaveBeenCalled();
    expect(mocks.permissionSetData).not.toHaveBeenCalled();
    expect(input("username").value).toBe("retry@example.com");
    expect(input("password").value).toBe("retry-secret");
    expect(container.querySelector<HTMLInputElement>("#remember-me")?.checked).toBe(true);
    expect(submitButton().disabled).toBe(false);

    await submitForm();
    expect(mocks.loginMutate).toHaveBeenCalledTimes(2);
    expect(mocks.loginMutate).toHaveBeenLastCalledWith({
      username: "retry@example.com",
      password: "retry-secret",
      rememberMe: true,
    });
  });

  it("uses session-only identity state when remember-me is off and persists the explicit false preference", async () => {
    await mountLogin();
    await typeInto("username", "session-only@example.com");
    await typeInto("password", "session-secret");
    await submitForm();

    await act(async () => {
      mocks.loginOptions?.onSuccess(successfulUser("store_admin"));
      await Promise.resolve();
    });

    expect(localStorage.getItem("isAuthenticated")).toBeNull();
    expect(localStorage.getItem("authUser")).toBeNull();
    expect(localStorage.getItem("rememberMe")).toBe("false");
    expect(sessionStorage.getItem("isAuthenticated")).toBe("true");
    expect(sessionStorage.getItem("authUser")).toBe("store_admin@example.com");
    await settleNavigation();
    expect(mocks.navigate).toHaveBeenCalledWith("/dashboard");
  });

  it("switches to Sorani and back in-place without submitting or clearing the sign-in draft", async () => {
    await mountLogin();
    await typeInto("username", "synthetic-locale-test");
    await typeInto("password", "123-TEST-draft");
    const field = input("username");
    const password = input("password");
    const form = container.querySelector("form");
    const select = container.querySelector<HTMLSelectElement>(".public-language select")!;
    const { loadSorani } = await import("@/lib/sorani");
    const onSubmit = vi.fn();
    form!.addEventListener("submit", onSubmit);
    for (const locale of ["ckb", "en", "ar"]) {
      await act(async () => {
        select.value = locale;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        if (locale === "ckb") await loadSorani();
      });
      expect(container.querySelector(".public-shell")?.getAttribute("lang")).toBe(locale);
      expect(document.documentElement.dir).toBe(locale === "en" ? "ltr" : "rtl");
      if (locale === "ckb") {
        expect(container.querySelector("#login-title")?.textContent).toBe("چوونەژوورەوە");
        expect(container.querySelector('label[for="password"]')?.textContent).toBe("وشەی نهێنی");
      }
      expect(input("username")).toBe(field);
      expect(input("password")).toBe(password);
      expect(field.value).toBe("synthetic-locale-test");
      expect(password.value).toBe("123-TEST-draft");
      expect(password.type).toBe("password");
      expect(container.querySelector("form")).toBe(form);
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("renders the same credential form in English and returns it to Arabic without changing credential semantics", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mountLogin();

    expect(container.querySelector(".public-shell")?.getAttribute("lang")).toBe("en");
    expect(container.querySelector(".public-shell")?.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Welcome back.");
    expect(container.querySelector('label[for="username"]')?.textContent).toBe("Username or email");
    expect(input("username").getAttribute("autocomplete")).toBe("username");
    expect(input("password").getAttribute("autocomplete")).toBe("current-password");
    expect(input("username").getAttribute("dir")).toBe("ltr");
    expect(input("password").getAttribute("dir")).toBe("ltr");

    await act(async () => {
      const languageToggle = container.querySelector<HTMLSelectElement>(".public-language select");
      if (!languageToggle) throw new Error("تعذر العثور على تبديل اللغة العامة");
      expect(Array.from(languageToggle.options, item => item.value)).toEqual(["ar", "en", "ckb"]);
      languageToggle.value = "ar";
      languageToggle.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.querySelector(".public-shell")?.getAttribute("lang")).toBe("ar");
    expect(container.querySelector(".public-shell")?.getAttribute("dir")).toBe("rtl");
    expect(container.querySelector('label[for="username"]')?.textContent).toBe("اسم المستخدم أو البريد الإلكتروني");
    expect(input("username").getAttribute("autocomplete")).toBe("username");
    expect(input("password").getAttribute("autocomplete")).toBe("current-password");
  });

  it.each([
    ["admin ignores an otherwise allowable next target", "admin", "/login?next=/attendance", "/super-admin"],
    ["store admin uses the normal dashboard", "store_admin", "/login", "/dashboard"],
    ["user uses the normal dashboard", "user", "/login", "/dashboard"],
    ["non-admin accepts the local attendance target", "store_admin", "/login?next=/attendance", "/attendance"],
    ["non-admin cannot request a different protected local route", "user", "/login?next=/super-admin", "/dashboard"],
    ["external next target is rejected", "user", "/login?next=https://evil.example/steal", "/dashboard"],
  ] as const)("%s", async (_label, role, pathname, destination) => {
    window.history.replaceState({}, "", pathname);
    await mountLogin();
    await typeInto("username", `${role}@example.com`);
    await typeInto("password", "route-secret");
    await submitForm();

    await act(async () => {
      mocks.loginOptions?.onSuccess(successfulUser(role));
      await Promise.resolve();
    });
    await settleNavigation();
    expect(mocks.navigate).toHaveBeenCalledWith(destination);
  });

  it.each(["store_admin", "user"] as const)("returns a renewed %s session to saved safe store intent rather than arbitrary next input", async role => {
    rememberStoreReturn("/inventory?search=fixture#stock");
    window.history.replaceState({}, "", "/login?next=https://evil.example/steal");
    await mountLogin();
    await typeInto("username", `${role}@example.com`);
    await typeInto("password", "route-secret");
    await submitForm();
    await act(async () => { mocks.loginOptions?.onSuccess(successfulUser(role)); });
    await settleNavigation();
    expect(mocks.navigate).toHaveBeenCalledWith("/inventory?search=fixture#stock");
    expect(takeStoreReturn()).toBeNull();
  });

  it("platform login consumes store intent but still uses its separate verified admin route", async () => {
    rememberStoreReturn("/sales");
    await mountLogin();
    await typeInto("username", "admin@example.com");
    await typeInto("password", "route-secret");
    await submitForm();
    await act(async () => { mocks.loginOptions?.onSuccess(successfulUser("admin")); });
    await settleNavigation();
    expect(mocks.navigate).toHaveBeenCalledWith("/super-admin");
    expect(takeStoreReturn()).toBeNull();
  });

  it("responds to touch on one decorative icon without submitting, navigating or replacing the sign-in draft", async () => {
    await mountLogin();
    await typeInto("username", "draft@example.test");
    const original = input("username");
    const petals = container.querySelectorAll<HTMLElement>('.xm-login-rose .xm-petal[aria-hidden="true"]');
    expect(petals).toHaveLength(5);
    const dispatch = async (name: string) => {
      const event = Object.assign(new Event(name, { bubbles: true, cancelable: true }), {
        pointerType: "touch", isPrimary: true,
      });
      await act(async () => { petals[2].dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
    };
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) {
      await dispatch("pointerdown");
      expect(Array.from(petals).filter(icon => icon.hasAttribute("data-pressed"))).toEqual([petals[2]]);
      await dispatch(end);
      expect(container.querySelector(".xm-petal[data-pressed]")).toBeNull();
    }
    await act(async () => { container.querySelector(".xm-fold")?.dispatchEvent(new Event("error")); });
    expect(container.querySelectorAll(".xm-login-fallback img")).toHaveLength(1);
    expect(container.querySelector(".xm-login-rose")).toBeNull();
    expect(input("username")).toBe(original);
    expect(original.value).toBe("draft@example.test");
    expect(mocks.loginMutate).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("renders only the compact header mark and public sign-in choices, with no full logo or progress UI", async () => {
    await mountLogin();

    expect(container.querySelectorAll('[data-testid="milon-brand"]')).toHaveLength(1);
    expect(container.querySelectorAll('header [data-testid="milon-brand"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="milon-brand"]')?.getAttribute("data-compact")).toBe("true");
    expect(container.querySelector('[data-testid="brand-logo"][data-variant="full"]')).toBeNull();
    expect(container.querySelector('[role="progressbar"], [data-login-progress], .animate-progress-bar')).toBeNull();
    const choices = container.querySelectorAll<HTMLAnchorElement>('main a[href]');
    expect(Array.from(choices, link => link.getAttribute("href"))).toEqual(["/register", "/agent/login"]);
    for (const link of choices) {
      expect(link.closest("form")).toBeNull();
      expect(link.tabIndex).toBe(0);
      expect(link.className).toContain("min-h-11");
    }
    expect(mocks.loginMutate).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem("isAuthenticated")).toBeNull();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
  });
});
