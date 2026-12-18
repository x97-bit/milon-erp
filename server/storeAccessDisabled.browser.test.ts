/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePublicLocale } from "@/components/public/PublicLocale";
import { getOfficialMilonContact } from "@/lib/officialMilonContact";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(), navigate: vi.fn(), resetSession: vi.fn(), permissions: vi.fn(),
  toast: vi.fn(), publish: vi.fn(), fetch: vi.fn(),
  options: null as null | { onError: (error: unknown) => void; onSuccess: (data: unknown) => void },
  setTheme: vi.fn(), restoreTheme: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ permissions: { get: { setData: mocks.permissions } } }),
  users: { login: { useMutation: (options: typeof mocks.options) => {
    mocks.options = options; return { mutate: mocks.mutate };
  } } },
} }));
vi.mock("wouter", async (importOriginal) => ({
  ...await importOriginal<typeof import("wouter")>(),
  useLocation: () => ["/login", mocks.navigate],
}));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ setTemporaryTheme: mocks.setTheme, restoreTheme: mocks.restoreTheme }) }));
vi.mock("@/lib/sessionQueryCache", () => ({ resetSessionQueriesForIdentityHandoff: mocks.resetSession }));
vi.mock("@/lib/sessionEvents", () => ({ publishSessionChange: mocks.publish }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("@/components/branding/loginSatinFold", () => ({ startLoginSatinFold: () => undefined }));
vi.mock("@/components/AppLayout", () => ({ AppLayout: () => null }));
vi.mock("@/pages/StoreAppLauncher", () => ({ default: () => null }));
vi.mock("@/components/public/PublicShell", () => ({
  PublicShell: ({ children }: { children: React.ReactNode }) => createElement("div", {}, children),
  PublicFooter: () => null,
  PublicHeader: () => {
    const { language, setLanguage } = usePublicLocale();
    return createElement("button", { "data-test": "locale", onClick: () => setLanguage(language === "ar" ? "en" : "ar") }, "Language");
  },
}));

import Login from "@/pages/Login";
import { isStoreAccessDisabled, StoreAccessDisabled } from "@/components/StoreAccessDisabled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
const disabled = { data: { code: "FORBIDDEN" }, message: "STORE_DISABLED" };

beforeEach(() => {
  vi.clearAllMocks(); mocks.options = null;
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", mocks.fetch);
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState({}, "", "/login");
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear(); container.remove(); vi.unstubAllGlobals();
  localStorage.clear(); sessionStorage.clear();
});
async function mount(node: React.ReactNode) {
  await act(async () => root.render(createElement(QueryClientProvider, { client }, node)));
}
function field(id: string) { return container.querySelector<HTMLInputElement>(`#${id}`)!; }
async function type(id: string, value: string) {
  const input = field(id);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => container.querySelector<HTMLFormElement>("form")!.requestSubmit());
}
function storageSnapshot(storage: Storage) {
  return Object.fromEntries(Object.keys(storage).map(key => [key, storage.getItem(key)]));
}
function expectNoAuthEffects() {
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(mocks.resetSession).not.toHaveBeenCalled();
  expect(mocks.permissions).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(localStorage.getItem("isAuthenticated")).toBeNull();
  expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
}

describe("strict existing store-access denial predicate", () => {
  it("accepts only exact FORBIDDEN + STORE_DISABLED, including a typed client Error", () => {
    expect(isStoreAccessDisabled(disabled)).toBe(true);
    expect(isStoreAccessDisabled(Object.assign(new Error("STORE_DISABLED"), { data: { code: "FORBIDDEN" } }))).toBe(true);
  });
  it.each([
    null, undefined, false, "STORE_DISABLED", new Error("STORE_DISABLED"), {},
    { code: "FORBIDDEN", message: "STORE_DISABLED" },
    { data: null, message: "STORE_DISABLED" },
    { data: "FORBIDDEN", message: "STORE_DISABLED" },
    { data: { code: "UNAUTHORIZED" }, message: "STORE_DISABLED" },
    { data: { code: "INTERNAL_SERVER_ERROR" }, message: "STORE_DISABLED" },
    { data: { code: "FORBIDDEN" }, message: "STORE_DISABLED " },
    { data: { code: "FORBIDDEN" }, message: "store_disabled" },
    { data: { code: "FORBIDDEN", message: "STORE_DISABLED" } },
    { data: { code: "FORBIDDEN" }, message: "SUBSCRIPTION_SUSPENDED" },
    { data: { code: "FORBIDDEN" }, message: "الحساب معطل - تواصل مع المدير" },
  ])("rejects a different/missing denial shape %#", error => expect(isStoreAccessDisabled(error)).toBe(false));
});

describe("reusable role-unknown administrative access display", () => {
  for (const locale of ["ar", "en"] as const) {
    it(`${locale}: has conditional owner/employee guidance and public selectable contact without outbound actions`, async () => {
      await mount(createElement(StoreAccessDisabled, { locale }));
      const alert = container.querySelector('[data-testid="store-access-disabled"]')!;
      expect(alert.getAttribute("role")).toBe("alert");
      expect(alert.getAttribute("lang")).toBe(locale);
      expect(alert.getAttribute("dir")).toBe(locale === "ar" ? "rtl" : "ltr");
      expect(alert.getAttribute("data-embedded")).toBe("false");
      expect(container.querySelector("main h1")).not.toBeNull();
      expect(alert.textContent).toContain(locale === "ar" ? "إذا كنت مالك المتجر" : "If you own the store");
      expect(alert.textContent).toContain(locale === "ar" ? "إذا كنت موظفًا" : "If you are an employee");
      expect(alert.textContent).toContain(locale === "ar" ? "أبلغ مدير المتجر" : "inform your store manager");
      const contact = getOfficialMilonContact("store-disabled", locale);
      expect(alert.querySelector('bdi[dir="ltr"]')?.textContent).toBe(contact.number);
      expect(alert.textContent).toContain(contact.message);
      expect(contact.message).not.toMatch(/subscription|renew|trial|paid|purchase|اشتراك|تجديد|تجرب|دفع|شراء/i);
      expect(alert.textContent).not.toMatch(/subscription|renew|trial|paid|purchase|اشتراك|تجديد|تجرب|دفع|شراء/i);
      expect(container.querySelector("a, form, input, button")).toBeNull();
      expectNoAuthEffects();
    });
    it(`${locale}: embedded display has no nested main and retry only invokes the caller`, async () => {
      const retry = vi.fn();
      await mount(createElement(StoreAccessDisabled, { locale, embedded: true, onRetry: retry }));
      expect(container.querySelector("main, h1")).toBeNull();
      expect(container.querySelector("h2")).not.toBeNull();
      const button = container.querySelector<HTMLButtonElement>("button")!;
      expect(button.type).toBe("button");
      await act(async () => button.click());
      expect(retry).toHaveBeenCalledOnce(); expectNoAuthEffects();
    });
  }
});

describe("Login denial, credentials and failed-network handling — mock only", () => {
  it.each(["ar", "en"] as const)("%s: denied login preserves credentials, remember choice, drafts and cached data without grants", async locale => {
    localStorage.setItem("milon-public-language", locale);
    localStorage.setItem("draft:sale", JSON.stringify({ note: "Synthetic local draft" }));
    sessionStorage.setItem("draft:inventory", "Synthetic session draft");
    client.setQueryData(["synthetic-draft"], { note: "Synthetic cached draft" });
    const localBefore = storageSnapshot(localStorage);
    const sessionBefore = storageSnapshot(sessionStorage);
    await mount(createElement(Login));
    expect(container.querySelector('a[href="/register"]')).not.toBeNull();
    await type("username", "synthetic@example.invalid"); await type("password", "synthetic-secret");
    await act(async () => field("remember-me").click());
    await submit();
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(field("username").readOnly).toBe(true);
    await act(async () => mocks.options?.onError(disabled));
    expect(container.querySelector('[data-testid="store-access-disabled"][data-embedded="true"]')).not.toBeNull();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelector("#login-error")?.textContent).not.toContain("STORE_DISABLED");
    expect(field("username").getAttribute("aria-describedby")).toBe("login-error");
    expect(field("password").getAttribute("aria-describedby")).toBe("login-error");
    expect(field("username").value).toBe("synthetic@example.invalid");
    expect(field("password").value).toBe("synthetic-secret");
    expect(field("password").type).toBe("password");
    expect(field("remember-me").checked).toBe(true);
    expect(field("username").readOnly).toBe(false);
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(storageSnapshot(localStorage)).toEqual(localBefore);
    expect(storageSnapshot(sessionStorage)).toEqual(sessionBefore);
    expect(client.getQueryData(["synthetic-draft"])).toEqual({ note: "Synthetic cached draft" });
    expect(container.querySelector("#login-error")?.textContent).not.toContain("synthetic@");
    expect(container.querySelector("#login-error")?.textContent).not.toContain("synthetic-secret");
    expectNoAuthEffects();
    await submit();
    expect(container.querySelector('[data-testid="store-access-disabled"]')).toBeNull();
    expect(mocks.mutate).toHaveBeenLastCalledWith({ username: "synthetic@example.invalid", password: "synthetic-secret", rememberMe: true });
    await act(async () => mocks.options?.onError(disabled));
    expectNoAuthEffects();
  });
  it.each([
    ["bad credentials", { data: { code: "UNAUTHORIZED" }, message: "اسم المستخدم أو كلمة المرور غير صحيحة" }, "The username or password is incorrect"],
    ["bad credentials cannot masquerade as store denial", { data: { code: "UNAUTHORIZED" }, message: "STORE_DISABLED" }, "The username or password is incorrect"],
    ["failed network", new Error("Synthetic fetch failed"), "Unable to sign in. Please try again."],
    ["message alone is not authoritative", new Error("STORE_DISABLED"), "Unable to sign in. Please try again."],
    ["other forbidden denial", { data: { code: "FORBIDDEN" }, message: "SUBSCRIPTION_SUSPENDED" }, "Unable to sign in. Please try again."],
  ])("%s remains separate and preserves fields/drafts", async (_label, error, expected) => {
    localStorage.setItem("milon-public-language", "en");
    localStorage.setItem("draft:sale", "Synthetic unchanged draft");
    sessionStorage.setItem("draft:inventory", "Synthetic unchanged session draft");
    const localBefore = storageSnapshot(localStorage); const sessionBefore = storageSnapshot(sessionStorage);
    await mount(createElement(Login));
    await type("username", "synthetic@example.invalid"); await type("password", "synthetic-secret");
    await act(async () => field("remember-me").click()); await submit();
    await act(async () => mocks.options?.onError(error));
    expect(container.querySelector('[data-testid="store-access-disabled"]')).toBeNull();
    expect(container.querySelector("#login-error")?.textContent).toBe(expected);
    expect(mocks.toast).toHaveBeenCalledWith(expected);
    expect(field("username").value).toBe("synthetic@example.invalid");
    expect(field("password").value).toBe("synthetic-secret");
    expect(field("remember-me").checked).toBe(true);
    expect(storageSnapshot(localStorage)).toEqual(localBefore); expect(storageSnapshot(sessionStorage)).toEqual(sessionBefore);
    expectNoAuthEffects();
    await submit(); expect(mocks.mutate).toHaveBeenCalledTimes(2);
  });
  it("retains the existing unsuccessful response credential message", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount(createElement(Login));
    await type("username", "synthetic@example.invalid"); await type("password", "synthetic-secret"); await submit();
    await act(async () => mocks.options?.onSuccess({ success: false }));
    expect(container.querySelector("#login-error")?.textContent).toBe("The username or password is incorrect");
    expectNoAuthEffects();
  });
  it("changes denial copy AR/EN in place without a new login or credential changes", async () => {
    await mount(createElement(Login));
    await type("username", "synthetic@example.invalid"); await type("password", "synthetic-secret"); await submit();
    await act(async () => mocks.options?.onError(disabled));
    expect(container.querySelector('[data-testid="store-access-disabled"]')?.getAttribute("dir")).toBe("rtl");
    await act(async () => container.querySelector<HTMLButtonElement>('[data-test="locale"]')!.click());
    expect(container.querySelector('[data-testid="store-access-disabled"]')?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector("#login-error")?.textContent).toContain(getOfficialMilonContact("store-disabled", "en").message);
    expect(field("username").value).toBe("synthetic@example.invalid"); expect(field("password").value).toBe("synthetic-secret");
    expect(mocks.mutate).toHaveBeenCalledOnce(); expectNoAuthEffects();
  });
});
