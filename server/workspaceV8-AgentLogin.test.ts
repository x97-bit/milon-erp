/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentLogin from "@/pages/AgentLogin";

type LoginResult = { success: boolean; agent: { id: number; name: string } };
const fake = vi.hoisted(() => ({
  payloads: [] as Array<{ username: string; password: string }>,
  pending: null as null | { resolve: (data: LoginResult) => void; reject: (error: Error) => void },
  navigate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  setTemporaryTheme: vi.fn(),
  restoreTheme: vi.fn(),
}));

vi.mock("wouter", () => ({ useLocation: () => ["/agent/login", fake.navigate] }));
vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.error } }));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", setTemporaryTheme: fake.setTemporaryTheme, restoreTheme: fake.restoreTheme }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    agent: {
      login: {
        useMutation: (options: { onSuccess: (data: LoginResult) => void; onError: (error: Error) => void }) => ({
          mutate: (payload: { username: string; password: string }) => {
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
  vi.clearAllMocks();
  fake.payloads = [];
  fake.pending = null;
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(createElement(AgentLogin)));
}

function input(id: "username" | "password") {
  const element = container.querySelector<HTMLInputElement>(`#agent-login-${id}`);
  if (!element) throw new Error(`Missing ${id} field`);
  return element;
}

async function enter(id: "username" | "password", value: string) {
  await act(async () => {
    const field = input(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function primary() {
  return container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
}

describe("AgentLogin v8 presentation and request state", () => {
  it("associates labels, preserves field order and exposes autofill without changing validation", async () => {
    await mount();
    expect(Array.from(container.querySelectorAll("input")).map(field => field.id)).toEqual([
      "agent-login-username", "agent-login-password",
    ]);
    for (const id of ["username", "password"] as const) {
      expect(container.querySelector(`label[for="agent-login-${id}"]`)?.textContent).toBeTruthy();
      expect(input(id).required).toBe(true);
      expect(input(id).name).toBe(id);
    }
    expect(input("username").autocomplete).toBe("username");
    expect(input("password").autocomplete).toBe("current-password");
    expect(input("password").type).toBe("password");
    expect(container.querySelector('[data-milon-page="AgentLogin"]')?.getAttribute("dir")).toBe("rtl");
    expect(container.querySelector('a[href="/login"]')).toBeTruthy();
    expect(fake.setTemporaryTheme).toHaveBeenCalledWith("dark");
  });

  it("awaits a rejected request with unchanged payload, locks editing and preserves the draft and persistent error", async () => {
    await mount();
    await enter("username", "  reseller  ");
    await enter("password", " secret with spaces ");
    await submit();

    expect(fake.payloads).toEqual([{ username: "reseller", password: " secret with spaces " }]);
    expect(input("username").readOnly).toBe(true);
    expect(input("password").readOnly).toBe(true);
    expect(primary().disabled).toBe(true);
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    expect(fake.success).not.toHaveBeenCalled();
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem("agent-logged-in")).toBeNull();
    await submit();
    expect(fake.payloads).toHaveLength(1);

    await act(async () => fake.pending!.reject(new Error("رفض الدخول للاختبار")));
    expect(input("username").value).toBe("  reseller  ");
    expect(input("password").value).toBe(" secret with spaces ");
    expect(input("username").readOnly).toBe(false);
    expect(input("password").readOnly).toBe(false);
    expect(primary().disabled).toBe(false);
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("false");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("رفض الدخول للاختبار");
    expect(input("username").getAttribute("aria-describedby")).toBe("agent-login-error");
    expect(input("username").hasAttribute("aria-invalid")).toBe(false);
    expect(fake.success).not.toHaveBeenCalled();
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem("agent-info")).toBeNull();

    await enter("password", "corrected draft");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("رفض الدخول للاختبار");
    await submit();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(fake.payloads[1]).toEqual({ username: "reseller", password: "corrected draft" });
    await act(async () => fake.pending!.reject(new Error("رفض المحاولة الثانية")));
  });

  it("retains the existing trim validation and associates missing fields with the local error", async () => {
    await mount();
    await enter("username", "   ");
    await enter("password", "   ");
    await submit();
    expect(fake.payloads).toHaveLength(0);
    expect(primary().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("يرجى إدخال اسم المستخدم وكلمة المرور");
    expect(input("username").getAttribute("aria-invalid")).toBe("true");
    expect(input("password").getAttribute("aria-invalid")).toBe("true");
    expect(fake.navigate).not.toHaveBeenCalled();
  });

  it("performs the existing session writes and navigation only after confirmed success", async () => {
    await mount();
    await enter("username", "agent");
    await enter("password", "exact password");
    await submit();
    expect(fake.navigate).not.toHaveBeenCalled();
    const agent = { id: 7, name: "وكيل صناعي" };
    await act(async () => fake.pending!.resolve({ success: true, agent }));
    expect(fake.success).toHaveBeenCalledWith("مرحباً وكيل صناعي");
    expect(fake.navigate).toHaveBeenCalledWith("/agent/dashboard");
    expect(localStorage.getItem("agent-logged-in")).toBe("true");
    expect(localStorage.getItem("agent-info")).toBe(JSON.stringify(agent));
  });

  it("uses the existing public English preference for text, direction and fallback errors without another locale key", async () => {
    localStorage.setItem("milon-public-language", "en");
    localStorage.setItem("agent-login-theme", "light");
    await mount();
    expect(container.querySelector("h1")?.textContent).toBe("Agent sign in");
    expect(container.querySelector('[data-milon-page="AgentLogin"]')?.getAttribute("dir")).toBe("ltr");
    expect(input("username").dir).toBe("ltr");
    expect(container.querySelector('button[aria-controls="agent-login-password"]')?.getAttribute("aria-label")).toBe("Show password");
    expect(fake.setTemporaryTheme).toHaveBeenCalledWith("light");
    await enter("username", "agent");
    await enter("password", "password");
    await submit();
    expect(primary().textContent).toBe("Signing in...");
    await act(async () => fake.pending!.reject(new Error("")));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Unable to sign in");
    expect(localStorage.getItem("milon-public-language")).toBe("en");
    expect(localStorage.getItem("agent-login-theme")).toBe("light");
  });
});
