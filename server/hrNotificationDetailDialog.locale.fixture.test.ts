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

// Every request is a local fixture; no server, database or network is involved.
const mocks = vi.hoisted(() => ({
  allowed: new Set<string>(),
  canView: vi.fn(),
  advanceGet: vi.fn(),
  leaveGet: vi.fn(),
  rewardGet: vi.fn(),
  refetch: vi.fn(),
  state: "ready" as "ready" | "loading" | "error" | "missing",
  advance: {} as Record<string, unknown>,
  leave: {} as Record<string, unknown>,
  reward: {} as Record<string, unknown>,
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: mocks.canView }),
}));
vi.mock("@/lib/trpc", () => {
  const query = (data: unknown) => ({
    data: mocks.state === "missing" ? undefined : data,
    isLoading: mocks.state === "loading",
    isError: mocks.state === "error",
    refetch: mocks.refetch,
  });
  return {
    trpc: {
      hr: {
        advances: { get: { useQuery: (input: unknown, options: unknown) => {
          mocks.advanceGet(input, options);
          return query(mocks.advance);
        } } },
        leaves: { get: { useQuery: (input: unknown, options: unknown) => {
          mocks.leaveGet(input, options);
          return query(mocks.leave);
        } } },
        rewardsPenalties: { get: { useQuery: (input: unknown, options: unknown) => {
          mocks.rewardGet(input, options);
          return query(mocks.reward);
        } } },
      },
    },
  };
});

import {
  HRNotificationDetailDialog,
  hrNotificationDetailKind,
  type HRNotificationRef,
} from "@/components/HRNotificationDetailDialog";

let host: HTMLDivElement | undefined;
let root: Root | undefined;
let activeNotification: HRNotificationRef | null;
let focusTarget: HTMLButtonElement | undefined;
let returnFocus: (() => void) | undefined;
const onOpenChange = vi.fn();
const notification = (type = "advance_approved", overrides: Partial<HRNotificationRef> = {}): HRNotificationRef => ({
  id: "notice-original-001",
  type,
  title: "عنوان أصلي Original 123",
  message: "رسالة أصلية USD 987.65",
  relatedEntityId: "raw-record-001",
  createdAt: "2026-09-01T07:08:09.123Z",
  ...overrides,
});
const dialog = () => document.querySelector<HTMLElement>('.xm-notice-detail[role="dialog"]');
const fieldValues = () => Array.from(dialog()?.querySelectorAll("dd") ?? []).map((node) => node.textContent);
const totalGets = () => mocks.advanceGet.mock.calls.length + mocks.leaveGet.mock.calls.length + mocks.rewardGet.mock.calls.length;

function renderTree() {
  const detail = createElement(HRNotificationDetailDialog, {
    notification: activeNotification,
    onOpenChange,
    onReturnFocus: returnFocus,
  });
  return createElement(WorkspaceLocaleProvider, { children: detail });
}
async function renderDetail(language: WorkspaceLanguage, item: HRNotificationRef | null = notification(), onReturnFocus?: () => void) {
  window.localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
  activeNotification = item;
  returnFocus = onReturnFocus;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root?.render(renderTree()));
}
async function changeLanguage(language: WorkspaceLanguage) {
  await act(async () => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: language })));
}
async function closeAndFlush() {
  await act(async () => dialog()?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  mocks.allowed = new Set(["hrAdvances", "hrLeaves", "hrRewards"]);
  mocks.canView.mockReset().mockImplementation((page: string) => mocks.allowed.has(page));
  mocks.advanceGet.mockReset();
  mocks.leaveGet.mockReset();
  mocks.rewardGet.mockReset();
  mocks.refetch.mockReset();
  mocks.state = "ready";
  mocks.advance = {
    employeeName: "موظف أصلي Employee 42", amount: 1234.5, currency: "USD", status: "approved",
    requestDate: "2026-09-01 raw", numberOfInstallments: 2, monthlyInstallment: 617.25,
    totalPaid: 0, reason: "سبب أصلي Original reason ١٢",
  };
  mocks.leave = {
    employeeName: "موظف أصلي Employee 42", leaveTypeName: "إجازة أصلية Original leave",
    startDate: "2026-09-01 raw", endDate: "2026-09-02 raw", totalDays: 1.5,
    status: "approved", approverComment: "ملاحظة أصلية Original note", reason: "سبب أصلي Original reason ١٢",
  };
  mocks.reward = {
    employeeName: "موظف أصلي Employee 42", type: "reward", amount: 98765.5,
    date: "2026-09-01 raw", includedInPayroll: false, reason: "سبب أصلي Original reason ١٢",
  };
  onOpenChange.mockReset().mockImplementation((open: boolean) => {
    if (!open) {
      activeNotification = null;
      root?.render(renderTree());
    }
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  host?.remove();
  focusTarget?.remove();
  host = undefined;
  root = undefined;
  focusTarget = undefined;
  returnFocus = undefined;
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const languages = ["ar", "en"] as const;
const detailKinds = [
  { type: "advance_approved", permission: "hrAdvances", kind: "advance", get: "advanceGet", loading: ["جارٍ تحميل تفاصيل السلفة", "Loading advance details"], error: ["تعذر تحميل تفاصيل السلفة", "Unable to load advance details"], description: ["قد تكون السلفة حُذفت أو لا تملك صلاحية عرضها.", "The advance may have been deleted, or you may not have permission to view it."] },
  { type: "leave_approved", permission: "hrLeaves", kind: "leave", get: "leaveGet", loading: ["جارٍ تحميل تفاصيل الإجازة", "Loading leave details"], error: ["تعذر تحميل تفاصيل الإجازة", "Unable to load leave details"], description: ["قد يكون الطلب حُذف أو لا تملك صلاحية عرضه.", "The request may have been deleted, or you may not have permission to view it."] },
  { type: "reward_recorded", permission: "hrRewards", kind: "rewardPenalty", get: "rewardGet", loading: ["جارٍ تحميل التفاصيل", "Loading details"], error: ["تعذر تحميل تفاصيل السجل", "Unable to load record details"], description: ["قد يكون السجل حُذف أو لا تملك صلاحية عرضه.", "The record may have been deleted, or you may not have permission to view it."] },
] as const;

for (const language of languages) {
  const copyIndex = language === "ar" ? 0 : 1;
  describe(`HR notification details in ${language}`, () => {
    it("uses a real mounted Radix portal, localized close name, direction and text-start", async () => {
      await renderDetail(language);
      const content = dialog();
      expect(content).toBeTruthy();
      expect(host?.contains(content)).toBe(false);
      expect(host?.getAttribute("aria-hidden")).toBe("true");
      expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeTruthy();
      expect(content?.contains(document.activeElement)).toBe(true);
      expect(content?.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
      expect(content?.getAttribute("lang")).toBe(language);
      expect(content?.classList.contains("text-start")).toBe(true);
      expect(content?.querySelector('[data-slot="dialog-close"]')?.textContent).toBe(language === "ar" ? "إغلاق" : "Close");
      expect(content?.querySelector(".xm-notice-detail-title")?.textContent).toBe(notification().title);
      expect(content?.querySelector(".xm-notice-detail-desc")?.textContent).toBe(notification().message);
      const description = document.getElementById(content?.getAttribute("aria-describedby") ?? "");
      expect(description?.textContent).toBe(notification().message);
      expect(content?.classList.contains("max-h-[calc(100dvh-2rem)]")).toBe(true);
      expect(content?.querySelector(".xm-notice-detail-body")?.classList.contains("overflow-y-auto")).toBe(true);
      for (const row of content?.querySelectorAll(".xm-notice-field, dt, dd, .xm-notice-detail-head") ?? []) {
        expect(row.classList.contains("text-start")).toBe(true);
        expect(row.classList.contains("text-right")).toBe(false);
      }
    });

    it("preserves advance record data and the original USD amount formatter", async () => {
      await renderDetail(language);
      expect(dialog()?.querySelector("dl")?.getAttribute("aria-label")).toBe(language === "ar" ? "تفاصيل السلفة" : "Advance details");
      expect(Array.from(dialog()?.querySelectorAll("dt") ?? []).map((node) => node.textContent)).toEqual(language === "ar"
        ? ["الموظف", "المبلغ", "الحالة", "تاريخ الطلب", "عدد الأقساط", "القسط الشهري", "المسدد", "السبب"]
        : ["Employee", "Amount", "Status", "Request date", "Number of installments", "Monthly installment", "Paid", "Reason"]);
      expect(fieldValues()).toEqual(["موظف أصلي Employee 42", "$1,234.50", language === "ar" ? "مقبولة" : "Approved", "2026-09-01 raw", "2", "$617.25", "$0.00", "سبب أصلي Original reason ١٢"]);
      expect(mocks.advanceGet).toHaveBeenCalledWith({ id: "raw-record-001" }, { retry: false });
      expect(mocks.leaveGet).not.toHaveBeenCalled();
      expect(mocks.rewardGet).not.toHaveBeenCalled();
      for (const value of dialog()?.querySelectorAll("bdi") ?? []) expect(value.getAttribute("dir")).toBe("ltr");
    });

    it("preserves leave strings, raw date range, day count and approver note", async () => {
      await renderDetail(language, notification("leave_rejected"));
      expect(Array.from(dialog()?.querySelectorAll("dt") ?? []).map((node) => node.textContent)).toEqual(language === "ar"
        ? ["الموظف", "نوع الإجازة", "الفترة", "عدد الأيام", "الحالة", "ملاحظة المعتمد", "السبب"]
        : ["Employee", "Leave type", "Period", "Number of days", "Status", "Approver's note", "Reason"]);
      expect(fieldValues()).toEqual(["موظف أصلي Employee 42", "إجازة أصلية Original leave", "2026-09-01 raw → 2026-09-02 raw", "1.5", language === "ar" ? "مقبولة" : "Approved", "ملاحظة أصلية Original note", "سبب أصلي Original reason ١٢"]);
      expect(mocks.leaveGet).toHaveBeenCalledWith({ id: "raw-record-001" }, { retry: false });
      expect(mocks.advanceGet).not.toHaveBeenCalled();
      expect(mocks.rewardGet).not.toHaveBeenCalled();
    });

    it.each([
      { status: "pending", ar: "قيد المراجعة", en: "Pending review", tone: "warning" },
      { status: "approved", ar: "مقبولة", en: "Approved", tone: "positive" },
      { status: "rejected", ar: "مرفوضة", en: "Rejected", tone: "danger" },
      { status: "deducted", ar: "تم الخصم", en: "Deducted", tone: "neutral" },
      { status: "raw-status-١٢", ar: "raw-status-١٢", en: "raw-status-١٢", tone: "neutral" },
    ])("localizes advance status $status and retains unknown status strings", async (copy) => {
      mocks.advance.status = copy.status;
      await renderDetail(language);
      const status = dialog()?.querySelector(".xm-notice-detail-status");
      expect(status?.textContent).toBe(copy[language]);
      expect(status?.getAttribute("data-tone")).toBe(copy.tone);
    });

    it.each([
      { status: "pending", ar: "قيد المراجعة", en: "Pending review", tone: "warning" },
      { status: "approved", ar: "مقبولة", en: "Approved", tone: "positive" },
      { status: "rejected", ar: "مرفوضة", en: "Rejected", tone: "danger" },
      { status: "cancelled", ar: "ملغاة", en: "Cancelled", tone: "neutral" },
      { status: "raw-status-١٢", ar: "raw-status-١٢", en: "raw-status-١٢", tone: "neutral" },
    ])("localizes leave status $status and retains unknown status strings", async (copy) => {
      mocks.leave.status = copy.status;
      await renderDetail(language, notification("leave_approved"));
      const status = dialog()?.querySelector(".xm-notice-detail-status");
      expect(status?.textContent).toBe(copy[language]);
      expect(status?.getAttribute("data-tone")).toBe(copy.tone);
    });

    it.each([
      { type: "reward", included: true }, { type: "reward", included: false },
      { type: "penalty", included: true }, { type: "penalty", included: false },
    ])("localizes $type and payroll=$included without changing IQD amounts", async ({ type, included }) => {
      mocks.reward.type = type;
      mocks.reward.includedInPayroll = included;
      await renderDetail(language, notification(type === "reward" ? "reward_recorded" : "penalty_recorded"));
      const isReward = type === "reward";
      const recordType = language === "ar" ? (isReward ? "مكافأة" : "عقوبة") : (isReward ? "Reward" : "Penalty");
      const payroll = language === "ar" ? (included ? "أُدرج في كشف الرواتب" : "لم يُدرج بعد") : (included ? "Included in payroll" : "Not included yet");
      expect(fieldValues()).toEqual(["موظف أصلي Employee 42", recordType, "98,765.5 IQD", "2026-09-01 raw", payroll, "سبب أصلي Original reason ١٢"]);
      expect(dialog()?.querySelector(isReward ? ".xm-notice-detail-positive" : ".xm-notice-detail-negative")?.textContent).toBe("98,765.5 IQD");
      expect(mocks.rewardGet).toHaveBeenCalledWith({ id: "raw-record-001" }, { retry: false });
      const statuses = dialog()?.querySelectorAll(".xm-notice-detail-status");
      expect(statuses?.[0]?.getAttribute("data-tone")).toBe(isReward ? "positive" : "danger");
      expect(statuses?.[1]?.getAttribute("data-tone")).toBe(included ? "positive" : "neutral");
    });

    for (const detail of detailKinds) {
      it(`does not fetch ${detail.kind} details when its exact view permission is forbidden`, async () => {
        mocks.allowed.delete(detail.permission);
        await renderDetail(language, notification(detail.type));
        expect(mocks.canView).toHaveBeenCalledWith(detail.permission);
        expect(totalGets()).toBe(0);
        const note = dialog()?.querySelector('[role="note"]');
        expect(note?.textContent).toBe(language === "ar"
          ? "لا تملك صلاحية عرض تفاصيل هذا السجل. اطلب الصلاحية من مالك المتجر."
          : "You do not have permission to view this record's details. Ask the store owner for permission.");
        expect(note?.getAttribute("data-tone")).toBe("warning");
      });

      it(`does not fetch ${detail.kind} details without a linked record, preserving fallback precedence`, async () => {
        mocks.allowed.clear();
        await renderDetail(language, notification(detail.type, { relatedEntityId: null }));
        expect(totalGets()).toBe(0);
        expect(dialog()?.querySelector(".xm-notice-detail-note")?.textContent).toBe(language === "ar"
          ? "لا يرتبط هذا الإشعار بسجل محدد." : "This notification is not linked to a specific record.");
        expect(dialog()?.querySelector('[role="note"]')).toBeNull();
      });

      it(`localizes ${detail.kind} loading status`, async () => {
        mocks.state = "loading";
        await renderDetail(language, notification(detail.type));
        const state = dialog()?.querySelector('[role="status"]');
        expect(state?.textContent).toBe(detail.loading[copyIndex]);
        expect(state?.getAttribute("aria-busy")).toBe("true");
        expect(state?.getAttribute("aria-live")).toBe("polite");
        expect(dialog()?.querySelector(".xm-notice-detail-retry")).toBeNull();
      });

      it.each(["error", "missing"] as const)(`localizes ${detail.kind} %s without implying an authoritative empty result and preserves retry`, async (state) => {
        mocks.state = state;
        await renderDetail(language, notification(detail.type));
        const alert = dialog()?.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain(detail.error[copyIndex]);
        expect(alert?.textContent).toContain(detail.description[copyIndex]);
        expect(alert?.getAttribute("aria-live")).toBe("assertive");
        expect(alert?.getAttribute("aria-busy")).toBe("false");
        const retry = dialog()?.querySelector<HTMLButtonElement>(".xm-notice-detail-retry");
        expect(retry?.textContent).toBe(language === "ar" ? "إعادة المحاولة" : "Retry");
        await act(async () => retry?.click());
        expect(mocks.refetch).toHaveBeenCalledTimes(1);
        expect(mocks[detail.get]).toHaveBeenCalledWith({ id: "raw-record-001" }, { retry: false });
      });
    }

    it("keeps unknown notification types message-only without permission checks or fetches", async () => {
      mocks.allowed.clear();
      await renderDetail(language, notification("unknown-type-original"));
      expect(mocks.canView).not.toHaveBeenCalled();
      expect(totalGets()).toBe(0);
      expect(dialog()?.querySelector(".xm-notice-detail-desc")?.textContent).toBe(notification().message);
      expect(dialog()?.querySelector(".xm-notice-detail-body")).toBeNull();
    });

    it("localizes missing-title chrome without inventing missing-message or employee content", async () => {
      mocks.advance.employeeName = null;
      await renderDetail(language, notification("advance_approved", { title: "", message: null }));
      expect(dialog()?.querySelector(".xm-notice-detail-title")?.textContent).toBe(language === "ar" ? "تفاصيل الإشعار" : "Notification details");
      expect(dialog()?.hasAttribute("aria-describedby")).toBe(false);
      expect(dialog()?.querySelector(".xm-notice-detail-desc")).toBeNull();
      expect(fieldValues()[0]).toBe("—");
    });

    it("returns focus via the optional callback when the real Radix close button dismisses", async () => {
      focusTarget = document.createElement("button");
      focusTarget.textContent = "Notification bell fixture";
      document.body.appendChild(focusTarget);
      focusTarget.focus();
      const onReturnFocus = vi.fn(() => focusTarget?.focus());
      await renderDetail(language, notification(), onReturnFocus);
      await closeAndFlush();
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onReturnFocus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(focusTarget);
      expect(dialog()).toBeNull();
    });
  });
}

describe("HR detail dialog presentation contracts", () => {
  it.each([
    ["advance_approved", "advance"], ["advance_rejected", "advance"],
    ["leave_approved", "leave"], ["leave_rejected", "leave"],
    ["reward_recorded", "rewardPenalty"], ["penalty_recorded", "rewardPenalty"],
    ["unrecognized-raw", "message"],
  ])("retains the %s notification kind mapping", (type, expected) => {
    expect(hrNotificationDetailKind(type)).toBe(expected);
  });

  it("does not mount or fetch any detail when closed", async () => {
    await renderDetail("en", null);
    expect(dialog()).toBeNull();
    expect(totalGets()).toBe(0);
  });

  it("updates an open dialog with the workspace hook without translating record values", async () => {
    await renderDetail("ar");
    const original = fieldValues();
    await changeLanguage("en");
    expect(dialog()?.getAttribute("dir")).toBe("ltr");
    expect(dialog()?.querySelector('[data-slot="dialog-close"]')?.textContent).toBe("Close");
    expect(dialog()?.querySelector(".xm-notice-detail-status")?.textContent).toBe("Approved");
    expect(fieldValues().filter((_value, index) => index !== 2)).toEqual(original.filter((_value, index) => index !== 2));
    await changeLanguage("ar");
    expect(dialog()?.getAttribute("dir")).toBe("rtl");
    expect(fieldValues()).toEqual(original);
  });

  it("can close without the optional callback, leaving default focus handling to Radix", async () => {
    focusTarget = document.createElement("button");
    document.body.appendChild(focusTarget);
    focusTarget.focus();
    await renderDetail("en");
    await closeAndFlush();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(dialog()).toBeNull();
  });

  it("preserves escape dismissal and the portable focus callback", async () => {
    const onReturnFocus = vi.fn();
    await renderDetail("en", notification(), onReturnFocus);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onReturnFocus).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });
});
