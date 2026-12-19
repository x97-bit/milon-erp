/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  overview: {} as any,
  log: {} as any,
  logInput: {} as any,
  logOptions: {} as any,
  invalidate: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: { attendance: { list: { invalidate: mocks.invalidate } } },
    }),
    attendance: {
      admin: {
        overview: { useQuery: () => mocks.overview },
        correctMissingCheckout: {
          useMutation: () => ({ isPending: false, mutateAsync: vi.fn() }),
        },
      },
    },
    hr: {
      attendance: {
        list: {
          useQuery: (input: unknown, options: unknown) => {
            mocks.logInput = input;
            mocks.logOptions = options;
            return mocks.log;
          },
        },
      },
    },
  },
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canManage: () => false, canView: () => true }),
}));

import { SmartAttendanceActivity } from "@/components/hr/SmartAttendanceActivity";
import { AttendanceSetupGuide } from "@/components/hr/AttendanceSetupGuide";
let root: Root;
let host: HTMLDivElement;
const employee = {
  id: "lab-person",
  name: "موظف اختباري",
  hasAccount: true,
  shift: { startTime: "09:00", endTime: "17:00" },
  device: {},
  faceEnrolled: true,
};
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.overview = {
    data: { today: "2026-10-22", employees: [employee] },
    dataUpdatedAt: 1,
    isSuccess: true,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  };
  mocks.log = { data: [], isPending: false, isError: false, refetch: vi.fn() };
  mocks.invalidate.mockClear();
  mocks.openSettings.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function ActivityHarness() {
  const [date, setDate] = React.useState<string | null>(null);
  return createElement(SmartAttendanceActivity, {
    today: mocks.overview.data.today,
    employees: mocks.overview.data.employees,
    selectedDate: date,
    onSelectDate: setDate,
    onRefresh: mocks.overview.refetch,
  });
}
const renderLog = () =>
  act(async () => root.render(createElement(ActivityHarness)));
const button = (text: string) =>
  [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text));

describe("fingerprint-only daily record", () => {
  it("has only a date picker, no manual status/time/note entry, and caps it to server today", async () => {
    await renderLog();
    expect(host.textContent).toContain("لا توجد بصمة مقبولة");
    const inputs = [...host.querySelectorAll("input")];
    expect(inputs).toHaveLength(1);
    expect(inputs[0].type).toBe("date");
    expect(inputs[0].max).toBe("2026-10-22");
    expect(host.querySelector("textarea,select,input[type=time]")).toBeNull();
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="اليوم التالي"]')
        ?.disabled
    ).toBe(true);
    expect(mocks.logInput).toEqual({ date: "2026-10-22" });
  });
  it("does not show daily counts while the log is loading or after a log error", async () => {
    mocks.log.isPending = true;
    await renderLog();
    expect(host.querySelector('[aria-label="ملخص اليوم"]')).toBeNull();
    mocks.log = {
      ...mocks.log,
      isPending: false,
      isError: true,
      error: new Error("خلل سجل"),
    };
    await renderLog();
    expect(host.querySelector('[aria-label="ملخص اليوم"]')).toBeNull();
    await act(async () => button("إعادة المحاولة")?.click());
    expect(mocks.log.refetch).toHaveBeenCalled();
  });
  it("follows the server day across midnight instead of keeping yesterday selected", async () => {
    await renderLog();
    mocks.overview.data = { ...mocks.overview.data, today: "2026-10-23" };
    mocks.overview.dataUpdatedAt = 2;
    await renderLog();
    expect(mocks.logInput).toEqual({ date: "2026-10-23" });
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe(
      "2026-10-23"
    );
  });
  it("shows derived absences and approved leaves without inventing check-in times", async () => {
    mocks.log.data = [
      {
        id: "projection",
        employeeId: employee.id,
        status: "day_off",
        source: "punch",
        checkInTime: null,
        checkOutTime: null,
        workingHours: null,
        overtimeHours: "0.0",
        notes: "إجازة معتمدة غير مدفوعة",
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
      },
    ];
    await renderLog();
    expect(host.textContent).toContain("إجازة معتمدة");
    expect(host.textContent).toContain("إجازة معتمدة غير مدفوعة");
    expect(host.textContent).not.toContain("09:00حضور");
  });
});

describe("saved fingerprint setup readiness", () => {
  const defaults = {
    locationConfigured: true,
    enabled: true,
    verified: true,
    employees: [employee],
    manage: true,
    canEditEmployees: true,
    canEditAccounts: true,
    onOpenSettings: mocks.openSettings,
  };
  it("only reports ready when saved location, verification, account, shift, phone and face are complete", async () => {
    await act(async () =>
      root.render(createElement(AttendanceSetupGuide, defaults))
    );
    expect(host.textContent).toContain("البصمة جاهزة");
    await act(async () =>
      root.render(
        createElement(AttendanceSetupGuide, {
          ...defaults,
          employees: [{ ...employee, faceEnrolled: false }],
        })
      )
    );
    expect(host.textContent).toContain("إكمال تجهيز البصمة");
    expect(host.textContent).not.toContain("البصمة جاهزة");
  });
  it("offers permitted setup routes but none to a read-only viewer", async () => {
    const incomplete = {
      ...defaults,
      locationConfigured: false,
      employees: [{ ...employee, hasAccount: false }],
    };
    await act(async () =>
      root.render(createElement(AttendanceSetupGuide, incomplete))
    );
    expect(host.querySelector('a[href="/hr?tab=people"]')).not.toBeNull();
    expect(host.querySelector('a[href="/admin"]')).toBeNull();
    expect([...host.querySelectorAll('a[href="/hr?tab=people"]')].map(link => link.textContent)).toEqual(["بيانات الموظفين", "ربط حساب الموظف"]);
    await act(async () => button("تجهيز الموقع والتفعيل")?.click());
    expect(mocks.openSettings).toHaveBeenCalledTimes(1);
    await act(async () =>
      root.render(
        createElement(AttendanceSetupGuide, {
          ...incomplete,
          manage: false,
          canEditEmployees: false,
          canEditAccounts: false,
        })
      )
    );
    expect(host.querySelector("a,button")).toBeNull();
  });
  it("never treats an empty staff list as complete", async () => {
    await act(async () =>
      root.render(
        createElement(AttendanceSetupGuide, { ...defaults, employees: [] })
      )
    );
    expect(host.textContent).not.toContain("البصمة جاهزة");
  });
});
