/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  permissions: {
    viewShifts: true,
    manageShifts: true,
    viewAttendance: true,
    manageAttendance: true,
  },
  overview: {} as any,
  overviewCalls: [] as unknown[][],
  invalidateOverview: vi.fn(async () => undefined),
  save: {
    isPending: false,
    mutateAsync: vi.fn(async (input: unknown) => ({
      ...settings,
      ...(input as object),
      updatedAt: 2,
    })),
  },
  createEnrollment: {
    isPending: false,
    mutateAsync: vi.fn(async () => ({
      path: "/attendance/enroll/synthetic",
      expiresAt: 1_792_000_000_000,
      employeeName: "موظف صناعي",
    })),
  },
  revokeDevice: {
    isPending: false,
    mutateAsync: vi.fn(async () => ({ ok: true })),
  },
  deleteReference: {
    isPending: false,
    mutateAsync: vi.fn(async () => ({ ok: true, removed: true })),
  },
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (scope: string) =>
      scope === "hrShifts"
        ? mocks.permissions.viewShifts
        : scope === "hrAttendance"
          ? mocks.permissions.viewAttendance
          : false,
    canManage: (scope: string) =>
      scope === "hrShifts"
        ? mocks.permissions.manageShifts
        : scope === "hrAttendance"
          ? mocks.permissions.manageAttendance
          : false,
  }),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      attendance: {
        admin: {
          overview: { invalidate: mocks.invalidateOverview },
          searchPlace: { fetch: vi.fn(async () => ({ results: [] })) },
        },
      },
    }),
    attendance: {
      admin: {
        overview: {
          useQuery: (...args: unknown[]) => {
            mocks.overviewCalls.push(args);
            return mocks.overview;
          },
        },
        referencePhoto: {
          useQuery: () => ({ data: null, isLoading: false, error: null }),
        },
        saveSettings: { useMutation: () => mocks.save },
        createEnrollment: { useMutation: () => mocks.createEnrollment },
        revokeDevice: { useMutation: () => mocks.revokeDevice },
        deleteReference: { useMutation: () => mocks.deleteReference },
      },
    },
  },
}));
vi.mock("@/components/hr/HRShifts", () => ({
  HRShifts: ({
    embedded,
    onDirtyChange,
  }: {
    embedded?: boolean;
    onDirtyChange?: (dirty: boolean) => void;
  }) =>
    createElement(
      "div",
      { "data-schedule-shifts": embedded ? "embedded" : "legacy" },
      createElement(
        "button",
        { onClick: () => onDirtyChange?.(true) },
        "وسم مسودة الوردية"
      )
    ),
}));
vi.mock("@/components/hr/AttendanceSetupGuide", () => ({
  AttendanceSetupGuide: () =>
    createElement(
      "div",
      { "data-attendance-setup-guide": "synthetic" },
      "دليل التجهيز"
    ),
}));
vi.mock("@/components/attendance/StoreLocationPicker", () => ({
  StoreLocationPicker: () =>
    createElement(
      "div",
      { "data-store-location-picker": "synthetic" },
      "خريطة صناعية"
    ),
}));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn(async () => "data:image/png;base64,synthetic") },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import HRScheduleWorkspace from "@/components/hr/workspace/HRScheduleWorkspace";
import { confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";

const settings = {
  enabled: true,
  locationName: "المتجر الصناعي",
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

let root: Root;
let host: HTMLDivElement;

function overviewResult(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      settings: { ...settings },
      locationConfigured: true,
      employees: [],
    },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  };
}

const findButton = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(button =>
    button.textContent?.includes(text)
  );
async function click(text: string) {
  const target = findButton(text);
  expect(target, `زر «${text}» موجود`).toBeTruthy();
  await act(async () => target?.click());
}
async function setInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function render(initialTask: string | null = null) {
  await act(async () =>
    root.render(createElement(HRScheduleWorkspace, { initialTask }))
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.permissions = {
    viewShifts: true,
    manageShifts: true,
    viewAttendance: true,
    manageAttendance: true,
  };
  mocks.overview = overviewResult();
  mocks.overviewCalls.length = 0;
  mocks.invalidateOverview.mockClear();
  mocks.save.mutateAsync.mockClear();
  mocks.createEnrollment.mutateAsync.mockClear();
  mocks.revokeDevice.mutateAsync.mockClear();
  mocks.deleteReference.mutateAsync.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document
    .querySelectorAll(
      "[data-slot=alert-dialog-portal],[data-slot=dialog-portal]"
    )
    .forEach(node => node.remove());
  vi.unstubAllGlobals();
});

describe("مساحة الدوام والسياسات", () => {
  it("يفتح قائمة الورديات افتراضياً ولا يحمّل overview البصمة من دون مهمة تجهيز", async () => {
    await render();
    expect(
      host.querySelector("[data-schedule-shifts=embedded]")
    ).not.toBeNull();
    expect(host.querySelector("#smart-attendance-settings-panel")).toBeNull();
    expect(mocks.overviewCalls[0]).toEqual([
      undefined,
      { enabled: false, refetchOnWindowFocus: false, refetchInterval: false },
    ]);
  });

  it("يحمّل الإعداد عند فتح مهمته، ويحفظ مسودة متسخة أمام تحديث قراءة أحدث ويحرس تنقل الجذر", async () => {
    await render("setup");
    expect(
      host.querySelector("#smart-attendance-settings-panel")
    ).not.toBeNull();
    expect(mocks.overviewCalls[0]).toEqual([
      undefined,
      { enabled: true, refetchOnWindowFocus: false, refetchInterval: false },
    ]);
    expect(
      host.querySelectorAll("#smart-attendance-settings-panel [role=switch]")
    ).toHaveLength(1);
    expect(host.textContent).toContain("مطابقة الوجه إلزامية");
    expect(host.textContent).toContain("حركة الرأس إلزامية");
    expect(host.textContent).toContain("لا يمكن استبدال البصمة بتسجيل يدوي");

    const name = host.querySelector<HTMLInputElement>("#sa-location-name");
    expect(name).not.toBeNull();
    await setInput(name!, "مسودة موقع لم تحفظ");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmWorkspaceLeave("/hr?tab=schedule", "/inventory")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();

    mocks.overview = overviewResult({
      data: {
        settings: {
          ...settings,
          locationName: "إعداد خادم أحدث",
          updatedAt: 2,
        },
        locationConfigured: true,
        employees: [],
      },
    });
    await render("setup");
    expect(
      host.querySelector<HTMLInputElement>("#sa-location-name")?.value
    ).toBe("مسودة موقع لم تحفظ");
    expect(host.textContent).toContain("تتوفر إعدادات أحدث من الخادم");
    expect(mocks.save.mutateAsync).not.toHaveBeenCalled();
  });

  it("لا يخرج من مهمة الإعداد المتسخة إلا بعد تأكيد تجاهل المسودة", async () => {
    await render("setup");
    const name = host.querySelector<HTMLInputElement>("#sa-location-name");
    expect(name).not.toBeNull();
    await setInput(name!, "مسودة انتقال محلية");

    await click("الأجهزة والتفعيل");
    expect(host.querySelector("#smart-attendance-settings-panel")).not.toBeNull();
    const confirmation = document.querySelector<HTMLElement>(
      "[data-slot=alert-dialog-content]"
    );
    expect(confirmation?.textContent).toContain("توجد تعديلات غير محفوظة");
    expect(confirmation?.textContent).toContain("تجاهل المسودة والانتقال");
    expect(host.querySelector("#smart-attendance-devices-panel")).toBeNull();

    const discard = [...(confirmation?.querySelectorAll<HTMLButtonElement>("button") || [])].find(
      button => button.textContent?.includes("تجاهل المسودة والانتقال")
    );
    await act(async () => discard?.click());
    expect(host.querySelector("#smart-attendance-devices-panel")).not.toBeNull();
    expect(mocks.save.mutateAsync).not.toHaveBeenCalled();
  });

  it("لا يجعل صلاحية الورديات إعداد محرك البصمة متاحاً، ويعامل مدير الإعدادات بلا ورديات كمهمة تجهيز", async () => {
    mocks.permissions = {
      viewShifts: true,
      manageShifts: true,
      viewAttendance: true,
      manageAttendance: false,
    };
    await render();
    expect(findButton("تجهيز البصمة")).toBeUndefined();
    expect(findButton("الأجهزة والتفعيل")).toBeUndefined();
    expect(host.querySelector("[data-schedule-shifts]")).not.toBeNull();

    mocks.permissions = {
      viewShifts: false,
      manageShifts: false,
      viewAttendance: true,
      manageAttendance: true,
    };
    await render("shifts");
    expect(host.querySelector("[data-schedule-shifts]")).toBeNull();
    expect(
      host.querySelector("#smart-attendance-settings-panel")
    ).not.toBeNull();
    expect(host.textContent).not.toContain("راتب الموظف");
  });

  it("يفتح مهمة الأجهزة فقط لمدير الحضور ويحافظ على تسمية رابط التفعيل المنفصلة", async () => {
    mocks.overview = overviewResult({
      data: {
        settings: { ...settings },
        locationConfigured: true,
        employees: [
          {
            id: "employee-synthetic",
            name: "موظف صناعي",
            hasAccount: true,
            shift: null,
            device: null,
            faceEnrolled: false,
            hasReferencePhoto: false,
            pendingLinkExpiresAt: null,
          },
        ],
      },
    });
    await render("devices");
    expect(
      host.querySelector("#smart-attendance-devices-panel")
    ).not.toBeNull();
    expect(host.textContent).toContain(
      "رابط التفعيل لا يساوي رابط صفحة البصمة اليومية"
    );
    await click("رابط التفعيل");
    expect(mocks.createEnrollment.mutateAsync).toHaveBeenCalledWith({
      employeeId: "employee-synthetic",
    });
    expect(
      document.querySelector('[aria-label="رابط التفعيل"]')
    ).not.toBeNull();
    expect(
      document.querySelector('a[href="/attendance"]')?.textContent
    ).toContain("رابط صفحة البصمة اليومية — لهاتف مفعّل");
  });

  it("يبقي حذف مرجع الوجه خلف تأكيد ثم ينشئ رابط تفعيل جديداً للموظف ذي الحساب", async () => {
    mocks.overview = overviewResult({
      data: {
        settings: { ...settings },
        locationConfigured: true,
        employees: [
          {
            id: "employee-reference",
            name: "موظف المرجع",
            hasAccount: true,
            shift: null,
            device: { label: "هاتف", createdAt: 1_790_000_000_000 },
            faceEnrolled: true,
            hasReferencePhoto: true,
            pendingLinkExpiresAt: null,
          },
        ],
      },
    });
    await render("devices");
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-reference-delete-employee="employee-reference"]'
    );
    expect(trigger).toBeTruthy();
    await act(async () => trigger?.click());
    expect(mocks.deleteReference.mutateAsync).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLElement>(
      "[data-slot=alert-dialog-content]"
    );
    expect(dialog?.textContent).toContain("قالب الوجه من ملف التحقق");
    expect(dialog?.textContent).toContain(
      "الحضور أو الرواتب أو الوردية أو الحساب أو Passkey"
    );
    const confirm = [
      ...(dialog?.querySelectorAll<HTMLButtonElement>("button") || []),
    ].find(button => button.textContent?.includes("حذف الصورة المرجعية"));
    await act(async () => confirm?.click());
    expect(mocks.deleteReference.mutateAsync).toHaveBeenCalledWith({
      employeeId: "employee-reference",
    });
    expect(mocks.createEnrollment.mutateAsync).toHaveBeenCalledWith({
      employeeId: "employee-reference",
    });
  });
});
