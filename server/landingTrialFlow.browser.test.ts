/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "@/pages/Landing";
import Register from "@/pages/Register";

const trialMutationMock = vi.hoisted(() => ({
  mutate: vi.fn(),
  options: null as any,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    trial: {
      register: {
        useMutation: (options: any) => {
          trialMutationMock.options = options;
          return { mutate: trialMutationMock.mutate, isPending: false };
        },
      },
    },
  },
}));

vi.mock("@/components/AppLayout", () => ({ AppLayout: () => null }));
vi.mock("@/pages/StoreAppLauncher", () => ({ default: () => null }));

let root: Root | undefined;
let container: HTMLDivElement;
let queryClient: QueryClient;

async function render(component: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(container);
  await act(async () => root?.render(
    createElement(QueryClientProvider, { client: queryClient }, component),
  ));
}

function setInput(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`);
  if (!input) throw new Error(`لم يتم العثور على الحقل ${id}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function submitForm() {
  const form = container.querySelector("form");
  expect(form).not.toBeNull();
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  HTMLElement.prototype.focus = vi.fn();
  window.history.replaceState({}, "", "/");
  trialMutationMock.mutate.mockReset();
  trialMutationMock.options = null;
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(async () => {
  await act(async () => root?.unmount());
  queryClient?.clear();
  container?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

describe("public guided registration flow", () => {
  it("routes all prominent free-trial actions to the dedicated registration page", async () => {
    await render(createElement(Landing));

    const registerLinks = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href="/register"]'));
    expect(registerLinks.length).toBeGreaterThanOrEqual(1);
    expect(registerLinks.some(anchor => anchor.textContent?.includes("ابدأ مجاناً"))).toBe(true);
    expect(container.querySelector("#trial")).not.toBeNull();
  });

  it("guides the visitor through three steps and submits email as the login identity", async () => {
    window.history.replaceState({}, "", "/register?ref=agent-code");
    await render(createElement(Register));

    expect(container.textContent).toContain("الخطوة 1 من 3");
    await act(async () => {
      setInput("registration-fullName", "مصطفى أحمد");
      setInput("registration-phone", "٠٧٧٠ ١٢٣ ٤٥٦٧");
    });
    await submitForm();

    expect(container.textContent).toContain("الخطوة 2 من 3");
    await act(async () => {
      setInput("registration-storeName", "متجر ميلون التجريبي");
      setInput("registration-city", "بغداد");
    });
    await submitForm();

    expect(container.textContent).toContain("الخطوة 3 من 3");
    await act(async () => {
      setInput("registration-email", "Owner@Example.COM");
      setInput("registration-password", "securepass123");
      setInput("registration-confirmPassword", "securepass123");
    });
    await submitForm();

    expect(trialMutationMock.mutate).toHaveBeenCalledWith({
      fullName: "مصطفى أحمد",
      storeName: "متجر ميلون التجريبي",
      phone: "٠٧٧٠ ١٢٣ ٤٥٦٧",
      city: "بغداد",
      email: "owner@example.com",
      password: "securepass123",
      confirmPassword: "securepass123",
      ref: "agent-code",
    });
    expect(trialMutationMock.mutate.mock.calls[0][0]).not.toHaveProperty("username");
  });

  it("keeps entered data and shows a duplicate email error beside the field", async () => {
    await render(createElement(Register));

    await act(async () => {
      setInput("registration-fullName", "مصطفى أحمد");
      setInput("registration-phone", "07701234567");
    });
    await submitForm();
    await act(async () => setInput("registration-storeName", "متجر المستقبل"));
    await submitForm();
    await act(async () => {
      setInput("registration-email", "existing@example.com");
      setInput("registration-password", "securepass123");
      setInput("registration-confirmPassword", "securepass123");
    });
    await submitForm();

    await act(async () => {
      trialMutationMock.options.onError(new Error("هذا البريد الإلكتروني مرتبط بحساب موجود. سجّل الدخول أو استخدم بريداً آخر"));
    });

    expect(container.textContent).toContain("هذا البريد الإلكتروني مرتبط بحساب موجود");
    expect(container.querySelector<HTMLInputElement>("#registration-email")?.value).toBe("existing@example.com");
  });

  it("establishes the session and opens the dashboard after successful provisioning", async () => {
    await render(createElement(Register));

    await act(async () => {
      trialMutationMock.options.onSuccess({
        success: true,
        username: "owner@example.com",
        trialEndDate: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        message: "تم إنشاء حسابك وتسجيل دخولك بنجاح",
        user: {
          openId: "trial-user-id",
          username: "owner@example.com",
          displayName: "مصطفى أحمد",
          role: "store_admin",
          storeName: "متجر ميلون التجريبي",
          storeId: "trial-store-id",
          logoUrl: null,
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sessionStorage.getItem("isAuthenticated")).toBe("true");
    expect(sessionStorage.getItem("currentStoreId")).toBe("trial-store-id");
    expect(window.location.pathname).toBe("/dashboard");
  });
});
