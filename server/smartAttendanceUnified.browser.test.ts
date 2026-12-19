/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const invalidateList = vi.fn();
  const invalidateOverview = vi.fn();
  const searchPlace = vi.fn(async () => ({ results: [] }));
  return {
    overview: {} as any,
    log: {} as any,
    permissions: { viewShifts: true, manageShifts: true, manage: true, viewEmployees: true, manageEmployees: true, viewUsers: true, manageUsers: true },
    invalidateList,
    invalidateOverview,
    searchPlace,
    saveSettings: { mutate: vi.fn(), isPending: false },
    createEnrollment: { mutate: vi.fn(), isPending: false },
    revokeDevice: { mutate: vi.fn(), isPending: false },
    deleteReference: { mutateAsync: vi.fn(async () => ({ ok: true, removed: true })), isPending: false },
    utils: {
      hr: { attendance: { list: { invalidate: invalidateList } } },
      attendance: {
        admin: {
          overview: { invalidate: invalidateOverview },
          searchPlace: { fetch: searchPlace },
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
        deleteReference: { useMutation: () => mocks.deleteReference },
        punchPhoto: { useQuery: () => ({ data: null, isPending: false }) },
        referencePhoto: { useQuery: () => ({ data: null, isPending: false }) },
      },
    },
    hr: {
      attendance: {
        list: { useQuery: () => mocks.log },
      },
    },
  },
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canManage: (scope: string) => scope === "hrShifts" ? mocks.permissions.manageShifts : scope === "hrAttendance" ? mocks.permissions.manage : scope === "hrEmployees" ? mocks.permissions.manageEmployees : scope === "users" ? mocks.permissions.manageUsers : false,
    canView: (scope: string) => scope === "hrShifts" ? mocks.permissions.viewShifts : scope === "hrEmployees" ? mocks.permissions.viewEmployees : scope === "users" ? mocks.permissions.viewUsers : false,
  }),
}));

vi.mock("@/components/attendance/StoreLocationPicker", () => ({
  StoreLocationPicker: () => createElement("div", { "data-store-location-picker": "simple" }, "خريطة الموقع المبسطة"),
}));
vi.mock("@/components/hr/SmartAttendanceSalary", () => ({
  SmartAttendanceSalary: () => createElement("div", { "data-salary-editor": true }, "محرر راتب الموظف"),
}));

vi.mock("@/components/hr/HRShifts", () => ({ HRShifts: ({ engineRules, onOpenAttendanceSettings }: { engineRules?: { lateCountMode: string; earlyLeaveGraceMinutes: number; overtimeMinMinutes: number }; onOpenAttendanceSettings?: () => void }) => {
  const [draft, setDraft] = React.useState("");
  return createElement("div", { "data-smart-schedule-editor": true, "data-engine-mode": engineRules?.lateCountMode, "data-early-grace": engineRules?.earlyLeaveGraceMinutes, "data-overtime-min": engineRules?.overtimeMinMinutes }, "الدوام والورديات",
    createElement("input", { id: "schedule-draft", value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value) }),
    onOpenAttendanceSettings && createElement("button", { onClick: onOpenAttendanceSettings }, "تعديل إعدادات محرك البصمة"));
} }));

import { HRSmartAttendance } from "@/components/hr/HRSmartAttendance";

let root: Root;
let host: HTMLDivElement;

const employee = {
  id: "employee-1",
  name: "موظف اختبار",
  hasAccount: true,
  shift: { name: "الصباحية", startTime: "09:00", endTime: "17:00" },
  device: { label: "هاتف العمل", createdAt: "2026-10-20T09:00:00.000Z" },
  faceEnrolled: false,
  hasReferencePhoto: true,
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

function overviewResult(overrides: Record<string, unknown> = {}) {
  return {
    data: { today: "2026-10-22", settings: { ...settings }, locationConfigured: true, employees: [{ ...employee }], punches: [] },
    dataUpdatedAt: 1,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  };
}

const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text));
const render = async () => { await act(async () => root.render(createElement(HRSmartAttendance))); };
const click = async (text: string) => {
  const target = button(text);
  expect(target, `زر «${text}» موجود`).toBeTruthy();
  await act(async () => target?.click());
};
const setInput = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.permissions = { viewShifts: true, manageShifts: true, manage: true, viewEmployees: true, manageEmployees: true, viewUsers: true, manageUsers: true };
  mocks.overview = overviewResult();
  mocks.log = { data: [], isPending: false, isError: false, error: null, refetch: vi.fn() };
  mocks.invalidateList.mockClear();
  mocks.invalidateOverview.mockClear();
  mocks.searchPlace.mockClear();
  mocks.saveSettings.mutate.mockClear();
  mocks.createEnrollment.mutate.mockClear();
  mocks.revokeDevice.mutate.mockClear();
  mocks.deleteReference.mutateAsync.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("مساحة البصمة الذكية الموحدة", () => {
  it("يظهر تعيين راتب الموظف من رأس البصمة ويفتح القسم الحالي فقط", async () => {
    await render();
    expect(host.querySelector("[data-salary-editor]")).toBeNull();
    await click("تعيين راتب الموظف");
    expect(host.querySelector("#smart-attendance-salary-panel")).not.toBeNull();
    expect(host.querySelector("[data-salary-editor]")).not.toBeNull();
    expect(host.querySelector("#smart-attendance-activity-panel")).toBeNull();
  });

  it("لا تمنح إدارة البصمة وحدها الوصول لقسم الراتب", async () => {
    mocks.permissions.viewEmployees = false;
    mocks.permissions.manageEmployees = false;
    await render();
    expect(host.querySelector("#smart-attendance-salary-tab")).toBeNull();
    expect(host.querySelector("#smart-attendance-open-salary")).toBeNull();
    expect(host.querySelector("[data-salary-editor]")).toBeNull();
  });

  it("يبدأ في المتابعة داخل منظومة واحدة، مع سجل التدقيق مغلقاً ومن دون لوحات أجهزة أو إعدادات", async () => {
    await render();

    expect(host.textContent).toContain("منظومة حضور واحدة");
    expect(host.textContent).toContain("هذه نتائج البصمة الذكية، وليست طريقة حضور أخرى");
    expect(host.querySelector("#smart-attendance-activity-panel")).not.toBeNull();
    expect(host.querySelector("#smart-attendance-devices-panel")).toBeNull();
    expect(host.querySelector("#smart-attendance-settings-panel")).toBeNull();
    const audit = host.querySelector<HTMLDetailsElement>("[data-smart-punch-audit]");
    expect(audit).not.toBeNull();
    expect(audit?.open).toBe(false);
  });

  it("يفتح إجراء الجاهزية قسم الأجهزة ويظهر للمدير عناصر التفعيل والصورة المرجعية وإلغاء الجهاز", async () => {
    await render();
    await click("تفعيل وجه وهاتف الموظف");

    expect(host.querySelector("#smart-attendance-devices-panel")).not.toBeNull();
    expect(host.textContent).toContain("أجهزة البصمة للموظفين");
    expect(button("رابط التفعيل")).toBeTruthy();
    expect(button("إلغاء الجهاز")).toBeTruthy();
    expect(button("الصورة المرجعية")).toBeTruthy();
  });

  it("لا يعرض للمشاهد غير المخوّل الإعدادات أو إنشاء/إلغاء الأجهزة أو الصورة المرجعية", async () => {
    mocks.permissions = { viewShifts: false, manageShifts: false, manage: false, viewEmployees: false, manageEmployees: false, viewUsers: false, manageUsers: false };
    await render();
    await click("الموظفون والأجهزة");

    expect(button("إعدادات البصمة")).toBeUndefined();
    expect(host.querySelector("#smart-attendance-settings-toggle")).toBeNull();
    expect(button("رابط التفعيل")).toBeUndefined();
    expect(button("إلغاء الجهاز")).toBeUndefined();
    expect(button("الصورة المرجعية")).toBeUndefined();
  });

  it("يعرض إعدادات الوجه وحركة الرأس الإلزامية من دون مفاتيح تعطيل لهما", async () => {
    await render();
    await click("إعدادات البصمة");

    const panel = host.querySelector("#smart-attendance-settings-panel");
    expect(panel?.textContent).toContain("مطابقة الوجه إلزامية");
    expect(panel?.textContent).toContain("حركة الرأس إلزامية");
    expect(panel?.textContent).toContain("لا يمكن استبدال البصمة بتسجيل يدوي أو إيقاف التحقق من الوجه");
    expect(panel?.querySelectorAll('[role="switch"]')).toHaveLength(1);
    expect(panel?.querySelector('[aria-label*="الوجه"]')).toBeNull();
  });

  it("يحتفظ بتعديل إعداد غير محفوظ عند التنقل ولا يستدعي طفرة الحفظ", async () => {
    await render();
    await click("إعدادات البصمة");
    const name = host.querySelector<HTMLInputElement>("#sa-location-name");
    expect(name).not.toBeNull();
    await setInput(name!, "موقع لم يُحفظ");
    await click("الموظفون والأجهزة");
    await click("إعدادات البصمة");

    expect(host.querySelector<HTMLInputElement>("#sa-location-name")?.value).toBe("موقع لم يُحفظ");
    expect(mocks.saveSettings.mutate).not.toHaveBeenCalled();
  });

  it("يحتفظ باليوم المختار عند الانتقال إلى الأجهزة ثم العودة للمتابعة", async () => {
    await render();
    const date = host.querySelector<HTMLInputElement>("#attendance-log-date");
    expect(date).not.toBeNull();
    await setInput(date!, "2026-10-21");
    await click("الموظفون والأجهزة");
    await click("متابعة البصمة");

    expect(host.querySelector<HTMLInputElement>("#attendance-log-date")?.value).toBe("2026-10-21");
  });

  it("يبطل قائمة الحضور مرة واحدة عند تغير dataUpdatedAt للـ overview مع مالك واحد للتحديث", async () => {
    await render();
    expect(mocks.invalidateList).not.toHaveBeenCalled();

    mocks.overview = overviewResult({ dataUpdatedAt: 2 });
    await render();
    expect(mocks.invalidateList).toHaveBeenCalledTimes(1);

    await render();
    expect(mocks.invalidateList).toHaveBeenCalledTimes(1);
  });

  it("لا يخترع عدادات حضور عندما يكون overview في حالة تحميل أو خطأ", async () => {
    mocks.overview = overviewResult({ isLoading: true, data: undefined });
    await render();
    expect(host.textContent).toContain("جاري تحميل البصمة الذكية");
    expect(host.querySelector('[aria-label="ملخص اليوم"]')).toBeNull();
    expect(host.textContent).not.toContain("حاضر:");

    mocks.overview = overviewResult({ data: undefined, error: new Error("خلل overview") });
    await render();
    expect(host.textContent).toContain("خلل overview");
    expect(host.querySelector('[aria-label="ملخص اليوم"]')).toBeNull();
    expect(host.textContent).not.toContain("حاضر:");
  });

  it("يظهر إعداد الوقت مباشرة ويحافظ على مسودة الوردية عند التنقل داخل البصمة", async () => {
    await render();
    expect(button("تحديد الوردية والوقت")).toBeTruthy();
    await click("الدوام والورديات");
    expect(host.querySelector("[data-smart-schedule-editor]")).not.toBeNull();
    await setInput(host.querySelector<HTMLInputElement>("#schedule-draft")!, "مسودة دوام");
    await click("الموظفون والأجهزة");
    expect(host.querySelector<HTMLDivElement>("#smart-attendance-schedule-panel")?.hidden).toBe(true);
    await click("الدوام والورديات");
    expect(host.querySelector<HTMLInputElement>("#schedule-draft")?.value).toBe("مسودة دوام");
    expect(mocks.saveSettings.mutate).not.toHaveBeenCalled();
  });

  it("يربط شرح قواعد الوردية بإعدادات المتجر المحفوظة ويفتح إعدادات المحرك دون حفظ تلقائي", async () => {
    await render(); await click("الدوام والورديات");
    const schedule = host.querySelector("[data-smart-schedule-editor]");
    expect(schedule?.getAttribute("data-engine-mode")).toBe("after_grace");
    expect(schedule?.getAttribute("data-early-grace")).toBe("10");
    expect(schedule?.getAttribute("data-overtime-min")).toBe("30");
    await click("تعديل إعدادات محرك البصمة");
    expect(host.querySelector("#smart-attendance-settings-panel")).not.toBeNull();
    expect(host.querySelector<HTMLDivElement>("#smart-attendance-schedule-panel")?.hidden).toBe(true);
    expect(mocks.saveSettings.mutate).not.toHaveBeenCalled();
  });

  it("لا تمنح إدارة الورديات رابط إدارة محرك البصمة", async () => {
    mocks.permissions.manage = false;
    await render(); await click("الدوام والورديات");
    expect(button("تعديل إعدادات محرك البصمة")).toBeUndefined();
    expect(host.querySelector("#smart-attendance-settings-panel")).toBeNull();
    expect(mocks.saveSettings.mutate).not.toHaveBeenCalled();
  });

  it("يفتح اختيار الوردية من بيانات الموظف ويوضح نقص الجدول دون تسجيل حضور", async () => {
    mocks.overview.data.employees = [{ ...employee, shift: null }];
    await render();
    expect(host.textContent).toContain("لم تُحدد الوردية بعد");
    await click("تحديد أوقات الدوام وربط الوردية");
    expect(host.querySelector<HTMLDivElement>("#smart-attendance-schedule-panel")?.hidden).toBe(false);
    expect(host.querySelector("[data-smart-schedule-editor]")).not.toBeNull();
    expect(mocks.createEnrollment.mutate).not.toHaveBeenCalled();
  });

  it("يحترم صلاحية عرض الوردية ولا يفتحها بقيمة رابط غير مخوّلة", async () => {
    mocks.permissions.viewShifts = false;
    await act(async () => root.render(createElement(HRSmartAttendance, { initialSchedule: true })));
    expect(button("الدوام والورديات")).toBeUndefined();
    expect(button("تحديد الوردية والوقت")).toBeUndefined();
    expect(host.querySelector("[data-smart-schedule-editor]")).toBeNull();
    expect(host.querySelector("#smart-attendance-activity-panel")).not.toBeNull();
  });

  it("لا يعرض صف سجل قديم مصدره manual كنتيجة حضور", async () => {
    mocks.log = {
      data: [{
        id: "legacy-manual-row",
        employeeId: employee.id,
        date: "2026-10-22",
        status: "present",
        source: "manual",
        checkInTime: "08:00",
        checkOutTime: "17:00",
        workingHours: "9.0",
        overtimeHours: "0.0",
        notes: "سجل يدوي قديم",
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
      }],
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    await render();

    const row = host.querySelector(`[data-attendance-employee="${employee.id}"]`);
    expect(row?.textContent).toContain("لا توجد بصمة مقبولة");
    expect(row?.textContent).not.toContain("نتيجة تلقائية");
    expect(row?.textContent).not.toContain("سجل يدوي قديم");
    expect(row?.textContent).not.toContain("08:00");
  });
});
