/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const invalidateOverview = vi.fn(async () => undefined);
  const deleteOptions = { current: undefined as any };
  const deleteReference = {
    isPending: false,
    mutateAsync: vi.fn(async (input: { employeeId: string }) => {
      await deleteOptions.current?.onSuccess?.({ ok: true, removed: true }, input);
      return { ok: true, removed: true };
    }),
  };
  return {
    overview: {} as any,
    permissions: { manage: true },
    invalidateOverview,
    deleteOptions,
    deleteReference,
    createEnrollment: { mutate: vi.fn(), isPending: false },
    saveSettings: { mutate: vi.fn(), isPending: false },
    revokeDevice: { mutate: vi.fn(), isPending: false },
    utils: {
      hr: { attendance: { list: { invalidate: vi.fn() } } },
      attendance: {
        admin: {
          overview: { invalidate: invalidateOverview },
          searchPlace: { fetch: vi.fn(async () => ({ results: [] })) },
        },
      },
    },
  };
});

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => mocks.utils,
    attendance: {
      admin: {
        overview: { useQuery: () => mocks.overview },
        saveSettings: { useMutation: () => mocks.saveSettings },
        createEnrollment: { useMutation: () => mocks.createEnrollment },
        revokeDevice: { useMutation: () => mocks.revokeDevice },
        deleteReference: { useMutation: (options: unknown) => {
          mocks.deleteOptions.current = options;
          return mocks.deleteReference;
        } },
        punchPhoto: { useQuery: () => ({ data: null, isPending: false }) },
        referencePhoto: { useQuery: () => ({ data: null, isPending: false }) },
      },
    },
    hr: { attendance: { list: { useQuery: () => ({ data: [], isPending: false, isError: false, error: null, refetch: vi.fn() }) } } },
  },
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canManage: (scope: string) => scope === "hrAttendance" && mocks.permissions.manage,
    canView: () => false,
  }),
}));

vi.mock("@/components/attendance/StoreLocationPicker", () => ({
  StoreLocationPicker: () => createElement("div"),
}));

import { HRSmartAttendance } from "@/components/hr/HRSmartAttendance";

let root: Root;
let host: HTMLDivElement;

const employee = {
  id: "employee-delete-face",
  name: "موظف الحذف",
  hasAccount: true,
  shift: null,
  device: null,
  faceEnrolled: true,
  hasReferencePhoto: true,
  hasFacePhoto: true,
};

const settings = {
  enabled: true,
  locationName: "المتجر الرئيسي",
  lat: 33.3152,
  lng: 44.3661,
  radiusM: 75,
  maxAccuracyM: 50,
  faceMatchEnabled: true,
  faceLiveness: true,
  faceMatchThreshold: 0.45,
  graceMinutes: 10,
  lateCountMode: "after_grace" as const,
  halfDayLateMinutes: 120,
  earlyLeaveGraceMinutes: 10,
  overtimeMinMinutes: 30,
  missingOutAfterHours: 4,
  weekendDays: [5],
  trackingStartDate: "2026-10-01",
  updatedAt: 1,
};

function overviewResult(employeeOverrides: Record<string, unknown> = {}) {
  return {
    data: {
      today: "2026-10-22",
      settings: { ...settings },
      locationConfigured: true,
      employees: [{ ...employee, ...employeeOverrides }],
      punches: [],
    },
    dataUpdatedAt: 1,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  };
}

const findButton = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")]
  .find((candidate) => candidate.textContent?.includes(text));

async function render() {
  await act(async () => root.render(createElement(HRSmartAttendance)));
}

async function openDevices() {
  const tab = findButton(host, "الموظفون والأجهزة");
  expect(tab).toBeTruthy();
  await act(async () => tab?.click());
}

async function openDeleteConfirmation() {
  const trigger = host.querySelector<HTMLButtonElement>(`[data-reference-delete-employee="${employee.id}"]`);
  expect(trigger).toBeTruthy();
  await act(async () => trigger?.click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.permissions.manage = true;
  mocks.overview = overviewResult();
  mocks.invalidateOverview.mockClear();
  mocks.createEnrollment.mutate.mockClear();
  mocks.deleteReference.mutateAsync.mockReset();
  mocks.deleteReference.mutateAsync.mockImplementation(async (input: { employeeId: string }) => {
    await mocks.deleteOptions.current?.onSuccess?.({ ok: true, removed: true }, input);
    return { ok: true, removed: true };
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.querySelectorAll("[data-slot=alert-dialog-portal]").forEach((node) => node.remove());
  vi.unstubAllGlobals();
});

describe("حذف مرجع الوجه في إدارة البصمة", () => {
  it("لا يحذف قبل التأكيد، ثم يبطل overview ويوجّه لإعادة التسجيل", async () => {
    await render();
    await openDevices();
    await openDeleteConfirmation();

    const confirmation = document.querySelector<HTMLElement>("[data-slot=alert-dialog-content]");
    expect(confirmation?.textContent).toContain("حذف الصورة المرجعية لـ موظف الحذف؟");
    expect(confirmation?.textContent).toContain("إزالة مرجع الوجه المسجل وقالب الوجه من ملف التحقق");
    expect(confirmation?.textContent).toContain("سجلات الحضور أو الرواتب أو الوردية أو الحساب أو Passkey");
    expect(confirmation?.textContent).toContain("حتى يعيد تسجيل وجهه عبر رابط التفعيل الجديد");
    expect(findButton(confirmation!, "إلغاء")).toBeTruthy();
    expect(mocks.deleteReference.mutateAsync).not.toHaveBeenCalled();

    const confirm = findButton(confirmation!, "حذف الصورة المرجعية");
    await act(async () => confirm?.click());

    expect(mocks.deleteReference.mutateAsync).toHaveBeenCalledTimes(1);
    expect(mocks.deleteReference.mutateAsync).toHaveBeenCalledWith({ employeeId: "employee-delete-face" });
    expect(mocks.invalidateOverview).toHaveBeenCalledTimes(1);
    expect(mocks.createEnrollment.mutate).toHaveBeenCalledWith({ employeeId: "employee-delete-face" });
    expect(document.querySelector("[data-slot=alert-dialog-content]")).toBeNull();
  });

  it("يبقي زر العرض مستقلاً ويتيح حذف قالب الوجه بلا ملف، ويخفيه عن غير المدير", async () => {
    mocks.overview = overviewResult({ faceEnrolled: true, hasReferencePhoto: false });
    await render();
    await openDevices();
    expect([...host.querySelectorAll<HTMLButtonElement>("button")].some((button) => button.textContent?.trim() === "الصورة المرجعية")).toBe(false);
    expect(host.querySelector(`[data-reference-delete-employee="${employee.id}"]`)).toBeTruthy();

    mocks.permissions.manage = false;
    mocks.overview = overviewResult({ faceEnrolled: true });
    await render();
    await openDevices();
    expect(host.querySelector(`[data-reference-delete-employee="${employee.id}"]`)).toBeNull();
  });

  it("يبقي التأكيد مفتوحاً عند فشل الإزالة", async () => {
    mocks.deleteReference.mutateAsync.mockRejectedValueOnce(new Error("رفض الحذف"));
    await render();
    await openDevices();
    await openDeleteConfirmation();

    const confirmation = document.querySelector<HTMLElement>("[data-slot=alert-dialog-content]");
    const confirm = findButton(confirmation!, "حذف الصورة المرجعية");
    await act(async () => confirm?.click());

    expect(mocks.deleteReference.mutateAsync).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-slot=alert-dialog-content]")?.textContent).toContain("حذف الصورة المرجعية لـ موظف الحذف؟");
    expect(mocks.createEnrollment.mutate).not.toHaveBeenCalled();
  });
});
