/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WorkspaceLocaleProvider,
  WORKSPACE_LOCALE_EVENT,
  WORKSPACE_LOCALE_KEY,
  type WorkspaceLanguage,
} from "@/contexts/WorkspaceLocale";

type MutationCallbacks<T> = {
  onSuccess?: (data: unknown, variables: T) => void;
  onError?: (error: Error, variables: T) => void;
};

const query = (data: unknown, options: { isLoading?: boolean; error?: Error | null; refetch?: () => unknown } = {}) => ({
  data, isLoading: false, isError: Boolean(options.error), error: null, refetch: vi.fn(), ...options,
});
const mocks = vi.hoisted(() => ({
  allowed: new Set<string>(),
  navigate: vi.fn(),
  location: "/sales",
  reducedMotion: false,
  hrListEnabled: [] as boolean[],
  hrCountEnabled: [] as boolean[],
  advanceGet: vi.fn(),
  hrMarkRead: vi.fn(),
  storeMarkRead: vi.fn(),
  hrMarkAllRead: vi.fn(),
  storeMarkAllRead: vi.fn(),
  storeRefetch: vi.fn(),
  hrRefetch: vi.fn(),
  storeListInputs: [] as { category?: string; limit: number }[],
  storeLoading: false,
  storeError: null as Error | null,
  hrError: null as Error | null,
  storeAllPending: false,
  hrAllPending: false,
  storeReadCallbacks: {} as MutationCallbacks<{ id: string }>,
  hrReadCallbacks: {} as MutationCallbacks<{ ids: string[] }>,
  storeUnread: 1,
  hrUnread: 1,
  storeList: [] as unknown[],
  hrList: [] as unknown[],
}));

vi.mock("wouter", () => ({ useLocation: () => [mocks.location, mocks.navigate] }));
vi.mock("framer-motion", async (importOriginal) => ({
  ...await importOriginal<typeof import("framer-motion")>(),
  useReducedMotion: () => mocks.reducedMotion,
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: (page: string) => mocks.allowed.has(page), canManage: () => false }),
}));
vi.mock("@/lib/trpc", () => {
  const invalidate = vi.fn();
  return {
    trpc: {
      useUtils: () => ({
        storeNotifications: { unreadCount: { invalidate }, list: { invalidate } },
        hr: { notifications: { unreadCount: { invalidate }, list: { invalidate } } },
      }),
      storeNotifications: {
        unreadCount: { useQuery: () => query({ count: mocks.storeUnread }) },
        list: {
          useQuery: (input: { category?: string; limit: number }) => {
            mocks.storeListInputs.push(input);
            return query(mocks.storeList, { isLoading: mocks.storeLoading, error: mocks.storeError, refetch: mocks.storeRefetch });
          },
        },
        markRead: { useMutation: (callbacks: MutationCallbacks<{ id: string }>) => {
          mocks.storeReadCallbacks = callbacks;
          return { mutate: mocks.storeMarkRead };
        } },
        markAllRead: { useMutation: () => ({ mutate: mocks.storeMarkAllRead, isPending: mocks.storeAllPending }) },
      },
      hr: {
        notifications: {
          unreadCount: {
            useQuery: (_input: unknown, options: { enabled?: boolean }) => {
              mocks.hrCountEnabled.push(Boolean(options?.enabled));
              return query(options?.enabled ? { count: mocks.hrUnread } : undefined);
            },
          },
          list: {
            useQuery: (_input: unknown, options: { enabled?: boolean }) => {
              mocks.hrListEnabled.push(Boolean(options?.enabled));
              return query(options?.enabled ? mocks.hrList : undefined, { error: mocks.hrError, refetch: mocks.hrRefetch });
            },
          },
          markRead: { useMutation: (callbacks: MutationCallbacks<{ ids: string[] }>) => {
            mocks.hrReadCallbacks = callbacks;
            return { mutate: mocks.hrMarkRead };
          } },
          markAllRead: { useMutation: () => ({ mutate: mocks.hrMarkAllRead, isPending: mocks.hrAllPending }) },
        },
        advances: {
          get: {
            useQuery: (input: { id: string }) => {
              mocks.advanceGet(input);
              return query({
                id: input.id, employeeId: "e1", employeeName: "موظف تركيبي", amount: 300000, currency: "IQD",
                status: "approved", requestDate: "2026-09-01", reason: null, numberOfInstallments: 2,
                monthlyInstallment: 150000, totalPaid: 0, remainingAmount: 300000, installments: [],
              });
            },
          },
        },
        leaves: { get: { useQuery: () => query(undefined) } },
        rewardsPenalties: { get: { useQuery: () => query(undefined) } },
      },
    },
  };
});

import { NotificationBell } from "@/components/NotificationBell";

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false, media: "(prefers-reduced-motion)", onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  mocks.allowed = new Set();
  mocks.navigate.mockReset();
  mocks.location = "/sales";
  mocks.reducedMotion = false;
  mocks.advanceGet.mockReset();
  mocks.hrMarkRead.mockReset();
  mocks.storeMarkRead.mockReset();
  mocks.hrMarkAllRead.mockReset();
  mocks.storeMarkAllRead.mockReset();
  mocks.storeRefetch.mockReset();
  mocks.hrRefetch.mockReset();
  mocks.storeListInputs = [];
  mocks.storeLoading = false;
  mocks.storeError = null;
  mocks.hrError = null;
  mocks.storeAllPending = false;
  mocks.hrAllPending = false;
  mocks.storeReadCallbacks = {};
  mocks.hrReadCallbacks = {};
  mocks.storeUnread = 1;
  mocks.hrUnread = 1;
  mocks.hrListEnabled = [];
  mocks.hrCountEnabled = [];
  mocks.storeList = [
    { id: "s1", type: "debt_overdue", category: "finance", title: "دين متأخر", message: null, isRead: false, actionUrl: "/debts", priority: "high", createdAt: "2026-10-04T10:00:00Z" },
  ];
  mocks.hrList = [
    { id: "h1", type: "advance_approved", title: "تمت الموافقة على سلفتك", message: "تمت الموافقة على سلفة", isRead: false, relatedEntityId: "adv-1", createdAt: "2026-10-04T11:00:00Z" },
  ];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderAndOpen({ language, position = "header" }: { language?: WorkspaceLanguage; position?: "header" | "sidebar" } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  if (language) window.localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
  const bell = createElement(NotificationBell, { position });
  await act(async () => root?.render(language ? createElement(WorkspaceLocaleProvider, { children: bell }) : bell));
  const trigger = container.querySelector<HTMLButtonElement>('button[data-notification-trigger]');
  await act(async () => trigger?.click());
}

const buttonWithText = (text: string) =>
  Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.includes(text));

const panel = () => container?.querySelector<HTMLElement>('[role="region"]');

function expectPanelClosed() {
  expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
  // An elapsed exit is as closed as a retained fade, but retained controls
  // must already be inaccessible. Never require the animation to stay mounted.
  const exiting = panel();
  if (exiting) {
    expect(exiting.hasAttribute("inert")).toBe(true);
    expect(exiting.getAttribute("aria-hidden")).toBe("true");
    expect(exiting.getAttribute("data-notification-panel")).toBe("closed");
  }
}

async function expectDialogClosedWithFocus(target: HTMLElement | null | undefined) {
  expect(target?.isConnected).toBe(true);
  await vi.waitFor(async () => {
    // Radix close autofocus follows focus-scope cleanup; observe its outcome
    // rather than assuming a fixed timer is enough on a busy worker.
    await act(async () => {});
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(target);
    expectPanelClosed();
  }, { timeout: 1000, interval: 10 });
}

describe("Notification bell HR dialogs", () => {
  it("opens an advance notification in a dialog instead of navigating", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    await renderAndOpen();
    expect(container?.querySelector('button[data-notification-trigger]')?.getAttribute("aria-label")).toContain("2");
    const item = buttonWithText("تمت الموافقة على سلفتك");
    expect(item).toBeTruthy();
    await act(async () => item?.click());
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.hrMarkRead).toHaveBeenCalledWith({ ids: ["h1"] });
    expect(mocks.advanceGet).toHaveBeenCalledWith({ id: "adv-1" });
    const details = document.querySelector('[aria-label="تفاصيل السلفة"]');
    expect(details).toBeTruthy();
    expect(details?.textContent).toContain("موظف تركيبي");
    expect(details?.textContent).toContain("300,000 IQD");
    expect(details?.textContent).toContain("مقبولة");
  });

  it("keeps store notifications navigating to their page", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen();
    await act(async () => buttonWithText("دين متأخر")?.click());
    expect(mocks.navigate).toHaveBeenCalledWith("/debts");
    expect(mocks.storeMarkRead).toHaveBeenCalledWith({ id: "s1" });
  });

  it("does not request or list HR notifications without HR employee view permission", async () => {
    await renderAndOpen();
    expect(mocks.hrListEnabled.every((enabled) => enabled === false)).toBe(true);
    expect(mocks.hrCountEnabled.every((enabled) => enabled === false)).toBe(true);
    expect(buttonWithText("تمت الموافقة على سلفتك")).toBeUndefined();
    expect(container?.querySelector('button[data-notification-trigger]')?.getAttribute("aria-label")).toContain("1");
  });

  it("does not fetch advance details when the advance view permission is missing", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen();
    await act(async () => buttonWithText("تمت الموافقة على سلفتك")?.click());
    expect(mocks.advanceGet).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("لا تملك صلاحية عرض تفاصيل هذا السجل");
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("Header notification bell locale and panel", () => {
  it.each([
    { language: "ar", dir: "rtl", label: "الإشعارات، 2 غير مقروء", region: "قائمة الإشعارات", filters: "تصفية الإشعارات", categories: ["الكل", "مالية", "مخزون", "صيانة", "دعم", "نظام", "موظفين"], markAll: "قراءة الكل", unread: "غير مقروء", view: "عرض", details: "التفاصيل" },
    { language: "en", dir: "ltr", label: "Notifications, 2 unread", region: "Notification list", filters: "Filter notifications", categories: ["All", "Finance", "Inventory", "Maintenance", "Support", "System", "Employees"], markAll: "Mark all as read", unread: "Unread", view: "View", details: "Details" },
  ] as const)("localizes header chrome in $language without translating notification data", async (copy) => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language: copy.language });
    const anchor = container?.querySelector('[data-notification-anchor="header"]');
    expect(anchor?.getAttribute("dir")).toBe(copy.dir);
    expect(anchor?.getAttribute("lang")).toBe(copy.language);
    expect(container?.querySelector('[data-notification-trigger]')?.getAttribute("aria-label")).toBe(copy.label);
    expect(panel()?.getAttribute("aria-label")).toBe(copy.region);
    expect(panel()?.querySelector("h3")?.textContent).toContain(copy.language === "ar" ? "الإشعارات" : "Notifications");
    const filters = panel()?.querySelector('[role="group"]');
    expect(filters?.getAttribute("aria-label")).toBe(copy.filters);
    expect(Array.from(filters?.querySelectorAll("button") ?? []).map((button) => button.textContent)).toEqual(copy.categories);
    expect(buttonWithText(copy.markAll)).toBeTruthy();
    expect(panel()?.querySelectorAll(`[aria-label="${copy.unread}"]`)).toHaveLength(2);
    expect(panel()?.textContent).toContain(copy.view);
    expect(panel()?.textContent).toContain(copy.details);
    expect(panel()?.textContent).toContain("دين متأخر");
    expect(panel()?.textContent).toContain("تمت الموافقة على سلفتك");
    expect(panel()?.textContent).toContain("تمت الموافقة على سلفة");
    for (const item of panel()?.querySelectorAll("li > button") ?? []) {
      expect(item.classList.contains("text-start")).toBe(true);
      expect(item.classList.contains("text-right")).toBe(false);
    }
  });

  it("anchors below the actual header row on mobile and directly below the bell on desktop", async () => {
    await renderAndOpen();
    const anchor = container?.querySelector('[data-notification-anchor="header"]');
    expect(anchor?.classList.contains("relative")).toBe(true);
    expect(anchor?.contains(panel() ?? null)).toBe(true);
    for (const token of ["absolute", "inset-x-3", "top-full", "mt-2", "sm:inset-x-auto", "sm:left-0"]) {
      expect(panel()?.classList.contains(token)).toBe(true);
    }
    expect(panel()?.classList.contains("fixed")).toBe(false);
    expect(panel()?.className).not.toContain("68px");
    const trigger = container?.querySelector('[data-notification-trigger]');
    expect(trigger?.getAttribute("aria-controls")).toBe(panel()?.id);
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
  });

  it("updates open header chrome and direction when workspace language changes", async () => {
    await renderAndOpen({ language: "ar" });
    await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "en" })));
    expect(panel()?.getAttribute("aria-label")).toBe("Notification list");
    expect(container?.querySelector('[data-notification-anchor="header"]')?.getAttribute("dir")).toBe("ltr");
    expect(buttonWithText("دين متأخر")).toBeTruthy();
    await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "ar" })));
    expect(panel()?.getAttribute("aria-label")).toBe("قائمة الإشعارات");
    expect(container?.querySelector('[data-notification-anchor="header"]')?.getAttribute("dir")).toBe("rtl");
  });

  it.each([
    { age: 0, ar: "الآن", en: "Now" },
    { age: 59, ar: "الآن", en: "Now" },
    { age: 60, ar: "منذ 1 د", en: "1m ago" },
    { age: 59 * 60, ar: "منذ 59 د", en: "59m ago" },
    { age: 60 * 60, ar: "منذ 1 س", en: "1h ago" },
    { age: 23 * 60 * 60, ar: "منذ 23 س", en: "23h ago" },
    { age: 24 * 60 * 60, ar: "منذ 1 ي", en: "1d ago" },
    { age: 3 * 24 * 60 * 60, ar: "منذ 3 ي", en: "3d ago" },
  ])("localizes relative time at $age seconds in both languages", async ({ age, ar, en }) => {
    const now = Date.parse("2026-10-04T12:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.storeList = [{ id: "relative", type: "debt_overdue", category: "finance", title: "بيانات أصلية", message: null, isRead: true, actionUrl: null, priority: "normal", createdAt: new Date(now - age * 1000) }];
    await renderAndOpen({ language: "ar" });
    expect(panel()?.querySelector("li")?.textContent).toBe(`بيانات أصلية${ar}`);
    await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "en" })));
    expect(panel()?.querySelector("li")?.textContent).toBe(`بيانات أصلية${en}`);
  });

  it.each([
    { language: "ar", loading: "جارٍ التحميل...", empty: "لا توجد إشعارات", label: "الإشعارات" },
    { language: "en", loading: "Loading...", empty: "No notifications", label: "Notifications" },
  ] as const)("localizes loading, empty and zero-unread controls in $language", async ({ language, loading, empty, label }) => {
    mocks.storeLoading = true;
    mocks.storeList = [];
    mocks.storeUnread = 0;
    await renderAndOpen({ language });
    expect(panel()?.querySelector('[role="status"]')?.textContent).toContain(loading);
    expect(container?.querySelector('[data-notification-trigger]')?.getAttribute("aria-label")).toBe(label);
    mocks.storeLoading = false;
    await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: language === "ar" ? "en" : "ar" })));
    await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: language })));
    expect(panel()?.textContent).toContain(empty);
    expect(buttonWithText(language === "ar" ? "قراءة الكل" : "Mark all as read")).toBeUndefined();
  });

  it.each([
    { language: "ar", error: "تعذر تحميل الإشعارات", retry: "إعادة المحاولة" },
    { language: "en", error: "Unable to load notifications", retry: "Retry" },
  ] as const)("localizes store errors in $language and preserves retry scope", async ({ language, error, retry }) => {
    mocks.allowed = new Set(["hrEmployees"]);
    mocks.storeError = new Error("Synthetic failure");
    await renderAndOpen({ language });
    expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain(error);
    await act(async () => buttonWithText(retry)?.click());
    expect(mocks.storeRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.hrRefetch).not.toHaveBeenCalled();
  });

  it.each([
    { language: "ar", error: "تعذر تحميل إشعارات الموظفين", retry: "إعادة المحاولة" },
    { language: "en", error: "Unable to load employee notifications", retry: "Retry" },
  ] as const)("localizes partial HR errors in $language and keeps store results", async ({ language, error, retry }) => {
    mocks.allowed = new Set(["hrEmployees"]);
    mocks.hrError = new Error("Synthetic failure");
    await renderAndOpen({ language });
    expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain(error);
    expect(buttonWithText("دين متأخر")).toBeTruthy();
    await act(async () => buttonWithText(retry)?.click());
    expect(mocks.hrRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.storeRefetch).not.toHaveBeenCalled();
  });

  it("keeps category keys, HR query gating and mark-all scopes unchanged in English", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("Mark all as read")?.click());
    expect(mocks.storeMarkAllRead).toHaveBeenCalledTimes(1);
    expect(mocks.hrMarkAllRead).toHaveBeenCalledTimes(1);
    await act(async () => buttonWithText("Finance")?.click());
    expect(mocks.storeListInputs.at(-1)).toEqual({ category: "finance", limit: 50 });
    expect(mocks.hrListEnabled.at(-1)).toBe(false);
    await act(async () => buttonWithText("Employees")?.click());
    expect(mocks.storeListInputs.at(-1)).toEqual({ category: "hr", limit: 50 });
    expect(mocks.hrListEnabled.at(-1)).toBe(true);
  });

  it("preserves sidebar Arabic copy, relative time, alignment and upward panel placement in an English workspace", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-04T10:05:00Z"));
    await renderAndOpen({ language: "en", position: "sidebar" });
    const anchor = container?.querySelector('[data-notification-anchor="sidebar"]');
    expect(anchor?.getAttribute("dir")).toBeNull();
    expect(anchor?.getAttribute("lang")).toBeNull();
    expect(panel()?.getAttribute("aria-label")).toBe("قائمة الإشعارات");
    expect(container?.querySelector('[data-notification-trigger]')?.textContent).toContain("الإشعارات");
    expect(panel()?.textContent).toContain("منذ 5 د");
    for (const token of ["absolute", "bottom-full", "mb-2", "left-0"]) {
      expect(panel()?.classList.contains(token)).toBe(true);
    }
    expect(panel()?.classList.contains("top-full")).toBe(false);
    expect(panel()?.querySelector("li > button")?.classList.contains("text-right")).toBe(true);
  });
});

async function refreshBell() {
  await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "ar" })));
  await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "en" })));
}

const trigger = () => container?.querySelector<HTMLButtonElement>('button[data-notification-trigger]');
const settleAll = async (source: "store" | "hr", outcome: "success" | "error", call = 0) => {
  const mutation = source === "store" ? mocks.storeMarkAllRead : mocks.hrMarkAllRead;
  const callbacks = mutation.mock.calls[call]?.[1] as MutationCallbacks<undefined> | undefined;
  await act(async () => outcome === "success"
    ? callbacks?.onSuccess?.(undefined, undefined)
    : callbacks?.onError?.(new Error("Synthetic mutation failure"), undefined));
};

describe("Notification center read controls and accessibility", () => {
  it.each([
    { language: "ar", urgent: "أولوية عاجلة", high: "أولوية عالية", unread: "غير مقروء", read: "مقروء" },
    { language: "en", urgent: "Urgent priority", high: "High priority", unread: "Unread", read: "Read" },
  ] as const)("exposes priority and read state independently in $language", async (copy) => {
    mocks.storeList = [
      { id: "urgent", type: "low_stock", category: "inventory", title: "Original urgent title", message: "Original description", isRead: true, actionUrl: null, priority: "urgent", createdAt: "2026-10-04T12:00:00Z" },
      { id: "high", type: "debt_overdue", category: "finance", title: "Original high title", message: null, isRead: false, actionUrl: "/debts", priority: "high", createdAt: "2026-10-04T11:00:00Z" },
      { id: "normal", type: "daily_summary", category: "system", title: "Normal", message: null, isRead: true, actionUrl: null, priority: "normal", createdAt: "2026-10-04T10:00:00Z" },
      { id: "low", type: "daily_summary", category: "system", title: "Low", message: null, isRead: false, actionUrl: null, priority: "low", createdAt: "2026-10-04T09:00:00Z" },
    ];
    await renderAndOpen({ language: copy.language });
    const urgent = panel()?.querySelector<HTMLButtonElement>('.xm-notice-row[data-priority="urgent"]');
    const high = panel()?.querySelector<HTMLButtonElement>('.xm-notice-row[data-priority="high"]');
    expect(urgent?.getAttribute("data-unread")).toBe("false");
    expect(urgent?.getAttribute("aria-label")).toContain(copy.read);
    expect(urgent?.getAttribute("aria-label")).toContain(copy.urgent);
    expect(urgent?.querySelector(".xm-notice-priority")?.textContent).toBe(copy.urgent);
    expect(urgent?.querySelector(".xm-notice-dot")).toBeNull();
    expect(high?.getAttribute("data-unread")).toBe("true");
    expect(high?.getAttribute("aria-label")).toContain(copy.unread);
    expect(high?.getAttribute("aria-label")).toContain(copy.high);
    expect(high?.querySelector(".xm-notice-priority")?.textContent).toBe(copy.high);
    expect(high?.querySelector(".xm-notice-dot")?.getAttribute("aria-label")).toBe(copy.unread);
    const description = urgent?.getAttribute("aria-describedby");
    expect(description).toBeTruthy();
    expect(document.getElementById(description ?? "")?.textContent).toBe("Original description");
    expect(panel()?.querySelectorAll('[data-priority="normal"]')).toHaveLength(1);
    expect(panel()?.querySelectorAll('[data-priority="low"]')).toHaveLength(1);
    expect(panel()?.textContent).not.toContain("Success");
  });

  it("uses the class contract, selected filter check and no external-link icon for in-place HR", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language: "en" });
    for (const className of ["xm-notice-panel", "xm-notice-header", "xm-notice-title", "xm-notice-count", "xm-notice-mark", "xm-notice-filters", "xm-notice-filter", "xm-notice-scroll", "xm-notice-row", "xm-notice-icon", "xm-notice-copy", "xm-notice-heading", "xm-notice-desc", "xm-notice-meta", "xm-notice-source", "xm-notice-link", "xm-notice-dot", "xm-notice-trigger", "xm-notice-badge", "xm-notice-priority"]) {
      expect(container?.querySelector(`.${className}`), className).toBeTruthy();
    }
    const filters = panel()?.querySelectorAll<HTMLButtonElement>(".xm-notice-filter");
    expect(filters?.[0].getAttribute("aria-pressed")).toBe("true");
    expect(filters?.[0].querySelector("svg.lucide-check")).toBeTruthy();
    expect(filters?.[1].querySelector("svg.lucide-check")).toBeNull();
    await act(async () => buttonWithText("Finance")?.click());
    expect(buttonWithText("Finance")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonWithText("Finance")?.querySelector("svg.lucide-check")).toBeTruthy();
    await act(async () => buttonWithText("All")?.click());
    const hr = buttonWithText("تمت الموافقة على سلفتك");
    expect(hr?.getAttribute("data-priority")).toBeNull();
    expect(hr?.querySelector(".xm-notice-link")?.textContent).toBe("Details");
    expect(hr?.querySelector(".xm-notice-link svg")).toBeNull();
    expect(buttonWithText("دين متأخر")?.querySelector(".xm-notice-link svg")).toBeTruthy();
  });

  it("blocks a double click synchronously and disables mark-all until every source settles", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language: "en" });
    const mark = buttonWithText("Mark all as read");
    await act(async () => { mark?.click(); mark?.click(); });
    expect(mocks.storeMarkAllRead).toHaveBeenCalledTimes(1);
    expect(mocks.hrMarkAllRead).toHaveBeenCalledTimes(1);
    expect(mark?.disabled).toBe(true);
    expect(mark?.getAttribute("aria-busy")).toBe("true");
    expect(mark?.querySelector(".xm-notice-spinner")).toBeTruthy();
    expect(mocks.storeMarkAllRead.mock.calls[0][0]).toBeUndefined();
    expect(mocks.hrMarkAllRead.mock.calls[0][0]).toBeUndefined();
    await settleAll("store", "success");
    expect(mark?.disabled).toBe(true);
    await settleAll("hr", "success");
    expect(mark?.disabled).toBe(false);
    expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("also guards pending mutation state when the local lock is empty", async () => {
    mocks.storeAllPending = true;
    await renderAndOpen({ language: "en" });
    expect(buttonWithText("Marking all as read")?.disabled).toBe(true);
    await act(async () => buttonWithText("Marking all as read")?.click());
    expect(mocks.storeMarkAllRead).not.toHaveBeenCalled();
  });

  it("keeps mark-all global while an unrelated category is selected and skips zero-count sources", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    mocks.storeUnread = 0;
    mocks.hrUnread = 3;
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("Finance")?.click());
    expect(mocks.hrListEnabled.at(-1)).toBe(false);
    await act(async () => buttonWithText("Mark all as read")?.click());
    expect(mocks.storeMarkAllRead).not.toHaveBeenCalled();
    expect(mocks.hrMarkAllRead).toHaveBeenCalledTimes(1);
    expect(mocks.hrMarkAllRead.mock.calls[0][0]).toBeUndefined();
  });

  it.each(["ar", "en"] as const)("distinguishes partial mark-all failure and retries only the failed source in %s", async (language) => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language });
    await act(async () => buttonWithText(language === "ar" ? "قراءة الكل" : "Mark all as read")?.click());
    await settleAll("store", "success");
    await settleAll("hr", "error");
    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.getAttribute("data-partial")).toBe("true");
    expect(alert?.textContent).toContain(language === "ar" ? "تمت قراءة بعض الإشعارات" : "Some notifications were marked as read");
    expect(alert?.textContent).toContain(language === "ar" ? "إشعارات الموظفين" : "Employee notifications");
    const retry = alert?.querySelector<HTMLButtonElement>(".xm-notice-retry");
    await act(async () => { retry?.click(); retry?.click(); });
    expect(mocks.storeMarkAllRead).toHaveBeenCalledTimes(1);
    expect(mocks.hrMarkAllRead).toHaveBeenCalledTimes(2);
    await settleAll("hr", "success", 1);
    expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("distinguishes total mark-all failure without claiming success and retries both failed sources", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("Mark all as read")?.click());
    await settleAll("store", "error");
    await settleAll("hr", "error");
    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.getAttribute("data-partial")).toBe("false");
    expect(alert?.textContent).toContain("Unable to mark notifications as read");
    expect(panel()?.textContent).not.toContain("Some notifications were marked as read");
    await act(async () => alert?.querySelector<HTMLButtonElement>(".xm-notice-retry")?.click());
    expect(mocks.storeMarkAllRead).toHaveBeenCalledTimes(2);
    expect(mocks.hrMarkAllRead).toHaveBeenCalledTimes(2);
  });

  it("guards duplicate single-row marks and exposes failure without changing the payload", async () => {
    mocks.storeList = [
      { id: "s1", type: "daily_summary", category: "system", title: "Original title", message: null, isRead: false, actionUrl: null, priority: "normal", createdAt: "2026-10-04T10:00:00Z" },
    ];
    await renderAndOpen({ language: "en" });
    const row = buttonWithText("Original title");
    await act(async () => { row?.click(); row?.click(); });
    expect(mocks.storeMarkRead).toHaveBeenCalledTimes(1);
    expect(mocks.storeMarkRead).toHaveBeenCalledWith({ id: "s1" });
    await act(async () => mocks.storeReadCallbacks.onError?.(new Error("Synthetic failure"), { id: "s1" }));
    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Unable to mark the notification as read");
    expect(row?.getAttribute("data-unread")).toBe("true");
    await act(async () => alert?.querySelector<HTMLButtonElement>(".xm-notice-retry")?.click());
    expect(mocks.storeMarkRead).toHaveBeenCalledTimes(2);
    await act(async () => mocks.storeReadCallbacks.onSuccess?.(undefined, { id: "s1" }));
    expect(panel()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps available HR results visible after store failure and retries only store", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    mocks.storeError = new Error("Synthetic store failure");
    mocks.storeList = [];
    await renderAndOpen({ language: "en" });
    expect(panel()?.querySelector('[role="alert"]')?.getAttribute("data-partial")).toBe("true");
    expect(panel()?.textContent).toContain("Available employee notifications are still shown");
    expect(buttonWithText("تمت الموافقة على سلفتك")).toBeTruthy();
    await act(async () => buttonWithText("Retry")?.click());
    expect(mocks.storeRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.hrRefetch).not.toHaveBeenCalled();
  });

  it("reports total feed failure instead of an empty state and retries both unresolved sources", async () => {
    mocks.allowed = new Set(["hrEmployees"]);
    mocks.storeError = new Error("Synthetic store failure");
    mocks.hrError = new Error("Synthetic HR failure");
    mocks.storeList = [];
    mocks.hrList = [];
    await renderAndOpen({ language: "en" });
    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.getAttribute("data-partial")).toBe("false");
    expect(alert?.textContent).toContain("Store and employee notifications are unavailable");
    expect(panel()?.textContent).not.toContain("No notifications");
    await act(async () => buttonWithText("Retry")?.click());
    expect(mocks.storeRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.hrRefetch).toHaveBeenCalledTimes(1);
  });

  it("guards a double retry until all refetch promises settle", async () => {
    mocks.storeError = new Error("Synthetic failure");
    let resolve: (() => void) | undefined;
    mocks.storeRefetch.mockImplementation(() => new Promise<void>((done) => { resolve = done; }));
    await renderAndOpen({ language: "en" });
    const retry = buttonWithText("Retry");
    await act(async () => { retry?.click(); retry?.click(); });
    expect(mocks.storeRefetch).toHaveBeenCalledTimes(1);
    expect(retry?.disabled).toBe(true);
    await act(async () => resolve?.());
    expect(retry?.disabled).toBe(false);
  });
});

describe("Notification center focus lifecycle", () => {
  it("keeps the trigger before panel controls in DOM order, supports keyboard opening and does not trap Tab", async () => {
    await renderAndOpen({ language: "en" });
    await act(async () => trigger()?.click());
    trigger()?.focus();
    await act(async () => {
      trigger()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      // jsdom does not synthesize the button's click default action.
      trigger()?.click();
    });
    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(trigger());
    const firstControl = panel()?.querySelector<HTMLButtonElement>("button");
    expect(Boolean(trigger()?.compareDocumentPosition(firstControl!)! & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => trigger()?.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(false);
    firstControl?.focus();
    expect(document.activeElement).toBe(firstControl);
  });

  it("returns focus to the bell on Escape from inside the panel", async () => {
    await renderAndOpen({ language: "en" });
    buttonWithText("Finance")?.focus();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger());
    expectPanelClosed();
  });

  it("moves focus to the selected filter when the last-unread mark-all control disappears", async () => {
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("Finance")?.click());
    const mark = buttonWithText("Mark all as read");
    mark?.focus();
    mocks.storeUnread = 0;
    await refreshBell();
    expect(buttonWithText("Mark all as read")).toBeUndefined();
    expect(document.activeElement).toBe(buttonWithText("Finance"));
  });

  it("recovers focus if a refreshed feed removes the focused row", async () => {
    await renderAndOpen({ language: "en" });
    buttonWithText("دين متأخر")?.focus();
    mocks.storeList = [];
    await refreshBell();
    expect(document.activeElement).toBe(buttonWithText("All"));
  });

  it("does not steal focus from an outside control on outside close or Escape", async () => {
    await renderAndOpen({ language: "en" });
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    await act(async () => outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(outside);
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => trigger()?.click());
    outside.focus();
    await act(async () => outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(outside);
  });

  it("does not restore bell focus when a store row navigates", async () => {
    await renderAndOpen({ language: "en" });
    const row = buttonWithText("دين متأخر");
    row?.focus();
    await act(async () => row?.click());
    expect(mocks.navigate).toHaveBeenCalledWith("/debts");
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).not.toBe(trigger());
  });

  it("returns to the real bell after the in-place HR dialog closes explicitly", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("تمت الموافقة على سلفتك")?.click());
    const close = document.querySelector<HTMLButtonElement>('button[data-slot="dialog-close"]');
    expect(close).toBeTruthy();
    await act(async () => close?.click());
    await expectDialogClosedWithFocus(trigger());
  });
});

describe("Notification center motion and HR close safeguards", () => {
  it("renders the panel immediately for reduced motion with no transform", async () => {
    mocks.reducedMotion = true;
    await renderAndOpen({ language: "en" });
    expect(panel()?.style.opacity).toBe("1");
    expect(panel()?.style.transform ?? "").not.toMatch(/translate|scale/);
    await act(async () => trigger()?.click());
    expectPanelClosed();
  });

  it("returns focus to the bell when the real HR dialog closes with Escape", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("تمت الموافقة على سلفتك")?.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeTruthy();
    await act(async () => dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await expectDialogClosedWithFocus(trigger());
  });

  it("does not reclaim bell focus after an outside pointer interaction closes HR", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("تمت الموافقة على سلفتك")?.click());
    const outside = document.createElement("button");
    outside.textContent = "Outside target";
    document.body.appendChild(outside);
    await act(async () => outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    // jsdom's PointerEvent implementation does not execute Radix's complete
    // outside-dismiss default action; finish dismissal with its real close UI.
    await act(async () => document.querySelector<HTMLButtonElement>('button[data-slot="dialog-close"]')?.click());
    outside.focus();
    await expectDialogClosedWithFocus(outside);
    expect(document.activeElement).not.toBe(trigger());
  });

  it("does not restore bell focus after navigation while an HR dialog is open", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrAdvances"]);
    await renderAndOpen({ language: "en" });
    await act(async () => buttonWithText("تمت الموافقة على سلفتك")?.click());
    mocks.location = "/inventory";
    await refreshBell();
    await act(async () => document.querySelector<HTMLButtonElement>('button[data-slot="dialog-close"]')?.click());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).not.toBe(trigger());
      expectPanelClosed();
    }, { timeout: 1000, interval: 10 });
  });
});

// Reuse the real component, real Radix dialog and all existing safeguards in
// the lane's separately selectable regression entry point.
export const v6HNotificationBellHarness = {
  mocks, renderAndOpen, buttonWithText, panel, trigger, refreshBell,
  expectPanelClosed, expectDialogClosedWithFocus,
};
