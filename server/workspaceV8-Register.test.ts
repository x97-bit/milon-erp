/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Register from "@/pages/Register";
import { usePublicLocale } from "@/components/public/PublicLocale";

type Payload = {
  fullName: string;
  storeName: string;
  phone: string;
  city?: string;
  email: string;
  password: string;
  confirmPassword: string;
  ref?: string;
};
type Result = {
  user: {
    username: string;
    role: string;
    displayName: string;
    storeName: string;
    openId: string;
    logoUrl?: string;
    storeId: string;
  };
};
const fake = vi.hoisted(() => ({
  payloads: [] as Payload[],
  pending: null as null | {
    resolve: (data: Result) => void;
    reject: (error: Error) => void;
  },
  navigate: vi.fn(),
  resetQueries: vi.fn(),
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/register", fake.navigate],
  useSearch: () => window.location.search,
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/lib/sessionQueryCache", () => ({
  resetSessionQueriesForIdentityHandoff: fake.resetQueries,
}));
vi.mock("@/components/AppLayout", () => ({}));
vi.mock("@/pages/StoreAppLauncher", () => ({}));
vi.mock("@/components/branding/BrandLogo", () => ({ BrandLogo: () => null }));
// Exercise the real locale provider and registration UI without unrelated shared shell behavior.
vi.mock("@/components/public/PublicShell", () => ({
  PublicShell: ({ children }: { children: React.ReactNode }) => children,
  PublicHeader: () => {
    const { language, setLanguage } = usePublicLocale();
    return createElement(
      "button",
      {
        id: "test-language",
        onClick: () => setLanguage(language === "ar" ? "en" : "ar"),
      },
      "Language"
    );
  },
  PublicFooter: () => null,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    trial: {
      register: {
        useMutation: (options: {
          onSuccess: (data: Result) => void;
          onError: (error: Error) => void;
        }) => {
          const [isPending, setPending] = useState(false);
          return {
            isPending,
            mutate: (payload: Payload) => {
              fake.payloads.push(payload);
              setPending(true);
              void new Promise<Result>((resolve, reject) => {
                fake.pending = { resolve, reject };
              }).then(
                data => {
                  setPending(false);
                  options.onSuccess(data);
                },
                error => {
                  setPending(false);
                  options.onError(error);
                }
              );
            },
          };
        },
      },
    },
  },
}));

let container: HTMLDivElement;
let root: Root;
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  vi.clearAllMocks();
  fake.payloads = [];
  fake.pending = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/register?ref=synthetic-ref");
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
  await act(async () => root.render(createElement(Register)));
}
function input(field: string) {
  return container.querySelector<HTMLInputElement>(`#registration-${field}`)!;
}
async function enter(field: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input(field), value);
    input(field).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
}
async function click(selector: string) {
  await act(async () =>
    container.querySelector<HTMLButtonElement>(selector)!.click()
  );
}
async function fillToAccount() {
  await enter("fullName", "  Synthetic Owner  ");
  await enter("phone", "٠٧٧٠ ١٢٣ ٤٥٦٧");
  await submit();
  await enter("storeName", "  Synthetic Store  ");
  await enter("city", "  Baghdad  ");
  await submit();
  await enter("email", " OWNER@EXAMPLE.COM ");
  await enter("password", "Synthetic123");
  await enter("confirmPassword", "Synthetic123");
}
function step() {
  return container.querySelector('[aria-current="step"]');
}

describe("Register v8 localized presentation and preserved registration contracts", () => {
  it("keeps the free-trial badge and advertises three days (72 hours) in both locales", async () => {
    await mount();
    expect(container.querySelector(".register-form-top p")?.textContent)
      .toBe("تجربة مجانية لمدة 3 أيام (72 ساعة)");
    const benefit = container.querySelector(".register-benefit");
    expect(benefit?.querySelector("strong")?.textContent).toBe("3 أيام مجانية (72 ساعة)");
    expect(benefit?.querySelector("svg")).not.toBeNull();
    await click("#test-language");
    expect(container.querySelector(".register-form-top p")?.textContent)
      .toBe("Free 3-day trial (72 hours)");
    expect(container.querySelector(".register-benefit strong")?.textContent).toBe("3 free days (72 hours)");
    expect(container.textContent).not.toMatch(/7[- ]days?|free week|أسبوع|7 أيام/);
  });

  it("keeps form-first reading order, field order, validation and draft while changing locale and moving between steps", async () => {
    await mount();
    const layout = container.querySelector(".register-layout")!;
    expect(
      layout.firstElementChild?.classList.contains("register-form-surface")
    ).toBe(true);
    expect(layout.lastElementChild?.tagName).toBe("ASIDE");
    expect(
      container
        .querySelector('main[data-milon-page="Register"]')
        ?.getAttribute("lang")
    ).toBe("ar");
    expect(
      Array.from(container.querySelectorAll("input")).map(field => field.name)
    ).toEqual(["fullName", "phone"]);
    expect(input("fullName").autocomplete).toBe("name");
    expect(input("phone").getAttribute("dir")).toBe("ltr");
    await submit();
    expect(input("fullName").getAttribute("aria-invalid")).toBe("true");
    expect(input("fullName").getAttribute("aria-describedby")).toBe(
      "registration-fullName-error"
    );
    expect(step()?.textContent).toContain("المالك");
    expect(fake.payloads).toHaveLength(0);
    await enter("fullName", "Synthetic Owner");
    await enter("phone", "٠٧٧٠ ١٢٣ ٤٥٦٧");
    await submit();
    expect(step()?.textContent).toContain("المتجر");
    expect(
      container
        .querySelector(".register-stepper li")
        ?.getAttribute("aria-label")
    ).toContain("مكتملة");
    expect(
      Array.from(container.querySelectorAll("input")).map(field => field.name)
    ).toEqual(["storeName", "city"]);
    await enter("storeName", "Synthetic Store");
    await click("#test-language");
    expect(container.querySelector("main")?.getAttribute("dir")).toBe("ltr");
    expect(step()?.textContent).toContain("Store");
    expect(input("storeName").value).toBe("Synthetic Store");
    await click("form .counter-action-secondary");
    expect(input("fullName").value).toBe("Synthetic Owner");
    expect(input("phone").value).toBe("٠٧٧٠ ١٢٣ ٤٥٦٧");
  });

  it("renders English field errors, password controls and Arabic-only legal consent without changing field contracts", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount();
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Enter your full name"
    );
    await fillToAccount();
    expect(
      Array.from(container.querySelectorAll("input")).map(field => field.name)
    ).toEqual(["email", "password", "confirmPassword"]);
    expect(input("email").autocomplete).toBe("email");
    expect(input("email").maxLength).toBe(100);
    expect(input("password").type).toBe("password");
    expect(input("confirmPassword").autocomplete).toBe("new-password");
    const toggle =
      'button[aria-controls="registration-password registration-confirmPassword"]';
    expect(container.querySelector(toggle)?.getAttribute("aria-label")).toBe(
      "Show password"
    );
    expect(container.querySelector(toggle)?.classList.contains("h-11")).toBe(
      true
    );
    await click(toggle);
    expect(input("password").type).toBe("text");
    expect(input("confirmPassword").type).toBe("text");
    expect(container.querySelector(toggle)?.getAttribute("aria-pressed")).toBe(
      "true"
    );
    const legal = container.querySelector('p[lang="ar"][dir="rtl"]');
    expect(legal?.textContent).toBe(
      "بإنشاء الحساب أنت توافق على الشروط وسياسة الخصوصية."
    );
    expect(legal?.querySelector('a[href="/terms"]')).toBeTruthy();
    expect(legal?.querySelector('a[href="/privacy"]')).toBeTruthy();
    expect(container.textContent).toContain("available in Arabic");
    await enter("confirmPassword", "Mismatch123");
    await submit();
    expect(
      container.querySelector("#registration-confirmPassword-error")
        ?.textContent
    ).toBe("The passwords do not match");
    expect(fake.payloads).toHaveLength(0);
  });

  it("waits for rejection, preserves the full draft and exact payload, and never announces success or mutates auth early", async () => {
    localStorage.setItem("milon-public-language", "en");
    await mount();
    await fillToAccount();
    const emailDraft = input("email").value;
    await submit();
    expect(fake.payloads).toEqual([
      {
        fullName: "Synthetic Owner",
        storeName: "Synthetic Store",
        phone: "٠٧٧٠ ١٢٣ ٤٥٦٧",
        city: "Baghdad",
        email: "owner@example.com",
        password: "Synthetic123",
        confirmPassword: "Synthetic123",
        ref: "synthetic-ref",
      },
    ]);
    expect(container.querySelector("form")).toBeNull();
    expect(
      container.querySelector('main[data-milon-page="Register"][role="status"]')
    ).toBeTruthy();
    expect(container.textContent).toContain("Creating your account and store");
    expect(container.textContent).not.toContain(
      "Your account has been created"
    );
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(fake.resetQueries).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
    // Locale changes while pending must not lose the provider or draft on rejection.
    await click("#test-language");
    await act(async () =>
      fake.pending!.reject(new Error("البريد الإلكتروني مستخدم"))
    );
    expect(container.querySelector("main")?.getAttribute("lang")).toBe("ar");
    expect(input("email").value).toBe(emailDraft);
    expect(input("password").value).toBe("Synthetic123");
    expect(input("confirmPassword").value).toBe("Synthetic123");
    expect(
      container.querySelector("#registration-email-error")?.textContent
    ).toBe("البريد الإلكتروني مستخدم");
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(fake.resetQueries).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
    await click("form .counter-action-secondary");
    expect(input("storeName").value).toBe("  Synthetic Store  ");
    expect(input("city").value).toBe("  Baghdad  ");
  });

  it("retains the confirmed-success session and dashboard handoff after the server resolves", async () => {
    await mount();
    await fillToAccount();
    await submit();
    expect(sessionStorage.getItem("isAuthenticated")).toBeNull();
    await act(async () =>
      fake.pending!.resolve({
        user: {
          username: "synthetic-owner",
          role: "admin",
          displayName: "Synthetic Owner",
          storeName: "Synthetic Store",
          openId: "synthetic-open-id",
          storeId: "synthetic-store-id",
        },
      })
    );
    expect(fake.resetQueries).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem("isAuthenticated")).toBe("true");
    expect(sessionStorage.getItem("authUser")).toBe("synthetic-owner");
    expect(sessionStorage.getItem("currentStoreId")).toBe("synthetic-store-id");
    expect(localStorage.getItem("rememberMe")).toBe("false");
    expect(container.textContent).toContain("تم إنشاء حسابك");
    expect(fake.navigate).toHaveBeenCalledWith("/dashboard");
    expect(fake.payloads).toHaveLength(1);
  });
});
