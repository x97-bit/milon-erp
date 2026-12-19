/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { navigate } from "wouter/use-browser-location";

const state = vi.hoisted(() => ({
  queries: {} as Record<string, any>,
  requests: {} as Record<string, ReturnType<typeof vi.fn>>,
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  setLocation: vi.fn(),
  queryInputs: {} as Record<string, unknown>,
}));
vi.mock("wouter", async importOriginal => ({
  ...await importOriginal<typeof import("wouter")>(),
  useLocation: () => [window.location.pathname, state.setLocation],
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error, info: state.info },
}));
vi.mock("@/lib/trpc", async () => {
  const react = await import("react");
  const query = (key: string) => ({
    useQuery: (input: unknown) => {
      state.queryInputs[key] = input;
      return state.queries[key];
    },
  });
  const mutation = (key: string) => ({
    useMutation: (options: any) => {
      const [pending, setPending] = react.useState(false);
      const [error, setError] = react.useState<Error | null>(null);
      const [variables, setVariables] = react.useState<any>();
      return {
        isPending: pending,
        error,
        variables,
        mutate: (payload: unknown) => {
          setPending(true);
          setError(null);
          setVariables(payload);
          Promise.resolve()
            .then(() => state.requests[key](payload))
            .then(
              data => {
                setPending(false);
                options.onSuccess?.(data);
              },
              (cause: Error) => {
                setPending(false);
                setError(cause);
                options.onError?.(cause);
              }
            );
        },
      };
    },
  });
  return {
    trpc: {
      agent: {
        me: query("me"),
        dashboard: query("dashboard"),
        subscriptionQuote: query("subscriptionQuote"),
        clients: query("clients"),
        commissions: query("commissions"),
        settlementHistory: query("settlementHistory"),
        getNotifications: query("getNotifications"),
        logout: mutation("logout"),
        createStore: mutation("createStore"),
        changePassword: mutation("changePassword"),
        markNotificationRead: mutation("markNotificationRead"),
        markAllNotificationsRead: mutation("markAllNotificationsRead"),
      },
    },
  };
});
import AgentDashboard from "@/pages/AgentDashboard";
import {
  WORKSPACE_LOCALE_KEY,
  WorkspaceLocaleProvider,
} from "@/contexts/WorkspaceLocale";
let root: Root | undefined;
let container: HTMLDivElement | undefined;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function render() {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root?.render(
    createElement(WorkspaceLocaleProvider, null, createElement(AgentDashboard))
  ));
}
function button(text: string) {
  const result = Array.from(container!.querySelectorAll("button")).find(
    element => element.textContent?.trim() === text
  );
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function fill(id: string, value: string) {
  const input = container!.querySelector(`#${id}`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
  state.success.mockClear();
  state.error.mockClear();
  state.info.mockClear();
  state.setLocation.mockClear();
  state.setLocation.mockImplementation(navigate);
  window.history.replaceState(null, "", "/agent/dashboard");
  state.requests = Object.fromEntries(
    [
      "logout",
      "createStore",
      "changePassword",
      "markNotificationRead",
      "markAllNotificationsRead",
    ].map(key => [key, vi.fn().mockResolvedValue({})])
  );
  const ready = (data: unknown) => ({
    data,
    error: null,
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
  });
  state.queries = {
    me: ready({ id: "synthetic-agent", username: "synthetic-agent", name: "وكيل اختبار" }),
    dashboard: ready({
      totalClients: 2,
      pendingCommissions: 100,
      settledCommissions: 200,
      totalSalesAmount: 1000,
      ownerPendingAmount: 700,
      referralCode: "TEST",
      recentCommissions: [],
    }),
    subscriptionQuote: ready({
      nameAr: "الخطة الأساسية السنوية",
      amountIQD: 120000,
      maxUsers: 3,
      maxProducts: 100,
    }),
    clients: ready([]),
    commissions: ready([]),
    settlementHistory: ready({ settlements: [] }),
    getNotifications: ready({
      unreadCount: 1,
      notifications: [
        {
          id: 17,
          isRead: false,
          title: "إشعار اختبار",
          message: "نص اصطناعي",
          type: "commission_settled",
          createdAt: "2026-11-01T12:00:00Z",
          amount: "100",
        },
      ],
    }),
  };
  localStorage.setItem("agent-logged-in", "true");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("workspace v8 AgentDashboard focused UI", () => {
  it("awaits clipboard confirmation and does not announce success for a rejected copy", async () => {
    const copy = deferred<void>();
    const writeText = vi.fn(() => copy.promise);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await render();
    const page = container!.querySelector('[data-milon-page="AgentDashboard"]');
    expect(page?.getAttribute("lang")).toBe("ar");
    expect(page?.getAttribute("dir")).toBe("rtl");
    const language = container!.querySelector<HTMLSelectElement>(
      'select[aria-label="لغة مساحة العمل"]'
    );
    expect(language?.value).toBe("ar");
    expect(language?.getAttribute("dir")).toBe("rtl");
    await click("نسخ الرابط");
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/ref/TEST`
    );
    expect(state.success).not.toHaveBeenCalled();
    expect(button("جارٍ النسخ…").disabled).toBe(true);
    await act(async () => copy.reject(new Error("Clipboard denied")));
    expect(state.success).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
      "نسخه يدويًا"
    );
    expect(button("نسخ الرابط").disabled).toBe(false);
  });
  it("announces copy success only after the write resolves", async () => {
    const copy = deferred<void>();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(() => copy.promise) },
      configurable: true,
    });
    await render();
    await click("نسخ الرابط");
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => copy.resolve());
    expect(state.success).toHaveBeenCalledWith("تم نسخ الرابط!");
  });
  it("keeps the store draft and original payload on rejection; password is masked", async () => {
    const request = deferred<any>();
    state.requests.createStore.mockImplementation(() => request.promise);
    await render();
    await click("متجر جديد");
    const draft = {
      storeName: "متجر اختبار",
      ownerName: "مالك اختبار",
      phone: "07000000000",
      city: "بغداد",
      plan: "basic",
      username: "test-owner",
      password: "Test1234",
    };
    for (const [id, value] of [
      ["agent-store-name", draft.storeName],
      ["agent-owner-name", draft.ownerName],
      ["agent-store-phone", draft.phone],
      ["agent-store-city", draft.city],
      ["agent-store-username", draft.username],
      ["agent-store-password", draft.password],
    ])
      await fill(id, value);
    expect(
      (container!.querySelector("#agent-store-password") as HTMLInputElement)
        .type
    ).toBe("password");
    await act(async () =>
      container!
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
    expect(state.requests.createStore).toHaveBeenCalledWith(draft);
    expect(state.queryInputs.subscriptionQuote).toEqual({
      plan: "basic",
      months: 12,
    });
    expect(state.success).not.toHaveBeenCalled();
    expect(button("جاري الإنشاء...").disabled).toBe(true);
    expect(
      (
        container!.querySelector("#agent-store-name") as HTMLInputElement
      ).closest("fieldset")?.disabled
    ).toBe(true);
    await act(async () => request.reject(new Error("رفض اصطناعي")));
    expect(state.success).not.toHaveBeenCalled();
    expect(
      (container!.querySelector("#agent-store-name") as HTMLInputElement).value
    ).toBe(draft.storeName);
    expect(
      (container!.querySelector("#agent-store-password") as HTMLInputElement)
        .value
    ).toBe(draft.password);
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
      "رفض اصطناعي"
    );
    expect(button("إنشاء المتجر وتسجيل العمولة").disabled).toBe(false);
  });
  it("uses a native notification button and awaits confirmation without changing its payload", async () => {
    const request = deferred<any>();
    state.requests.markNotificationRead.mockImplementation(
      () => request.promise
    );
    await render();
    await click("الإشعارات");
    const action = button("تحديد كمقروء");
    expect(action.tagName).toBe("BUTTON");
    expect(action.getAttribute("aria-label")).toContain("إشعار اختبار");
    await click("تحديد كمقروء");
    expect(state.requests.markNotificationRead).toHaveBeenCalledWith({
      notificationId: 17,
    });
    expect(button("جارٍ التحديد…").disabled).toBe(true);
    expect(button("تحديد الكل كمقروء").disabled).toBe(true);
    expect(container!.textContent).toContain("غير مقروء");
    expect(state.queries.getNotifications.refetch).not.toHaveBeenCalled();
    await act(async () => request.reject(new Error("رفض اصطناعي")));
    expect(state.success).not.toHaveBeenCalled();
    expect(state.queries.getNotifications.refetch).not.toHaveBeenCalled();
    expect(container!.textContent).toContain("لم يؤكد الخادم التغيير");
    expect(button("تحديد كمقروء").disabled).toBe(false);
  });
  it("preserves the session when sign out is pending or rejected", async () => {
    const request = deferred<any>();
    state.requests.logout.mockImplementation(() => request.promise);
    await render();
    await click("خروج");
    expect(button("جارٍ الخروج…").disabled).toBe(true);
    expect(localStorage.getItem("agent-logged-in")).toBe("true");
    expect(state.setLocation).not.toHaveBeenCalled();
    await act(async () => request.reject(new Error("رفض اصطناعي")));
    expect(localStorage.getItem("agent-logged-in")).toBe("true");
    expect(state.setLocation).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    expect(container!.textContent).toContain("لم تتغير الجلسة");
  });
  it("preserves the password draft and original two-field payload after rejection", async () => {
    const request = deferred<any>();
    state.requests.changePassword.mockImplementation(() => request.promise);
    await render();
    await click("كلمة المرور");
    const inputs = Array.from(container!.querySelectorAll("input"));
    for (const [index, value] of ["Old1234", "New12345", "New12345"].entries()) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(inputs[index], value);
        inputs[index].dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await act(async () =>
      container!
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
    expect(state.requests.changePassword).toHaveBeenCalledWith({
      currentPassword: "Old1234",
      newPassword: "New12345",
    });
    expect(inputs.every(input => input.disabled)).toBe(true);
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => request.reject(new Error("رفض اصطناعي")));
    expect(inputs.map(input => input.value)).toEqual([
      "Old1234",
      "New12345",
      "New12345",
    ]);
    expect(inputs.every(input => !input.disabled)).toBe(true);
    expect(state.success).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
      "رفض اصطناعي"
    );
  });
  it("shows a read error rather than a zero balance and retries only the read", async () => {
    state.queries.dashboard = {
      ...state.queries.dashboard,
      data: undefined,
      error: new Error("offline"),
    };
    await render();
    expect(container!.textContent).toContain(
      "لا تعني هذه الحالة أن الرصيد صفر"
    );
    expect(container!.textContent).not.toContain("0 د.ع");
    await click("إعادة محاولة القراءة");
    expect(state.queries.dashboard.refetch).toHaveBeenCalledTimes(1);
    expect(state.requests.createStore).not.toHaveBeenCalled();
  });
  it("keeps commission filters present during initial loading and labels the selected scope", async () => {
    state.queries.commissions = {
      ...state.queries.commissions,
      data: undefined,
      isLoading: true,
      isFetching: true,
    };
    await render();
    await click("العمولات");
    expect(button("الكل").getAttribute("aria-pressed")).toBe("true");
    await click("معلّقة");
    expect(state.queryInputs.commissions).toEqual({ status: "pending" });
    expect(button("معلّقة").getAttribute("aria-pressed")).toBe("true");
    expect(container!.textContent).not.toContain("0 د.ع");
    state.queries.commissions = {
      ...state.queries.commissions,
      data: [
        {
          id: 5,
          storeName: "متجر",
          status: "pending",
          type: "new_subscription",
          createdAt: "2026-11-01",
          commissionAmount: "100",
          saleAmount: "1000",
        },
      ],
      isLoading: false,
      isFetching: true,
    };
    await render();
    expect(container!.textContent).toContain("ملخص نتائج التصفية المعروضة");
    expect(button("معلّقة").getAttribute("aria-pressed")).toBe("true");
    expect(container!.querySelector("table caption")?.textContent).toContain(
      "التصفية المختارة"
    );
    expect(
      container!.querySelector('[role="region"][tabindex="0"]')
    ).not.toBeNull();
  });
  it("uses the existing locale for English text and direction without changing auth storage", async () => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
    localStorage.setItem("agent-token", "synthetic-agent-token");
    localStorage.setItem("agent-info", JSON.stringify({ id: "synthetic-agent" }));
    const authKeys = ["agent-logged-in", "agent-token", "agent-info"];
    const authBefore = authKeys.map(key => localStorage.getItem(key));
    await render();
    expect(
      container!
        .querySelector('[data-milon-page="AgentDashboard"]')
        ?.getAttribute("dir")
    ).toBe("ltr");
    expect(
      container!
        .querySelector('[data-milon-page="AgentDashboard"]')
        ?.getAttribute("lang")
    ).toBe("en");
    expect(button("Commissions")).toBeTruthy();
    expect(container!.textContent).toContain("100 IQD");
    expect(localStorage.getItem("agent-logged-in")).toBe("true");
    const language = container!.querySelector<HTMLSelectElement>(
      'select[aria-label="Workspace language"]'
    );
    expect(language?.value).toBe("en");
    expect(language?.getAttribute("dir")).toBe("ltr");
    expect(Array.from(language!.options, option => option.value)).toEqual([
      "ar", "en", "ckb",
    ]);
    await act(async () => {
      language!.value = "ar";
      language!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const page = container!.querySelector('[data-milon-page="AgentDashboard"]');
    expect(page?.getAttribute("lang")).toBe("ar");
    expect(page?.getAttribute("dir")).toBe("rtl");
    expect(button("العمولات")).toBeTruthy();
    expect(container!.textContent).toContain("100 د.ع");
    expect(language!.value).toBe("ar");
    expect(language!.getAttribute("dir")).toBe("rtl");
    expect(language!.disabled).toBe(false);
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("ar");
    expect(authKeys.map(key => localStorage.getItem(key))).toEqual(authBefore);
    expect(state.setLocation).not.toHaveBeenCalled();
    for (const request of Object.values(state.requests)) {
      expect(request).not.toHaveBeenCalled();
    }
  });
  it("preserves the server pricing, auth keys, seven section identities and owner aggregation", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/AgentDashboard.tsx"),
      "utf8"
    );
    expect(source).toContain(
      'subscriptionQuote.amountIQD.toLocaleString("en-US")'
    );
    expect(source).toContain('parseFloat(s.ownerAmount || "0")');
    expect(source).toContain("createMutation.mutate(form)");
    expect(source).toMatch(
      /changeMutation\.mutate\(\{\s*currentPassword: form\.currentPassword,\s*newPassword: form\.newPassword,?\s*\}\)/
    );
    expect(source).not.toContain("value={form.saleAmount}");
    for (const id of [
      "dashboard",
      "create",
      "clients",
      "commissions",
      "settlements",
      "notifications",
      "password",
    ])
      expect(source).toContain(`id: "${id}"`);
    for (const key of ["agent-token", "agent-logged-in", "agent-info"])
      expect(source).toContain(`removeItem("${key}")`);
  });
});
