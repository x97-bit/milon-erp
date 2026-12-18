/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  permissions: { view: true, manage: true, attendanceManage: false } as { view: boolean; manage: boolean; attendanceManage?: boolean },
  shiftsQuery: {} as any,
  rosterQuery: {} as any,
  getById: vi.fn(),
  create: { isPending: false, mutateAsync: vi.fn() },
  update: { isPending: false, mutateAsync: vi.fn() },
  remove: { isPending: false, mutateAsync: vi.fn() },
  bulkAssign: { isPending: false, mutateAsync: vi.fn() },
  assignOne: { isPending: false, mutateAsync: vi.fn() },
  invalidates: {
    list: vi.fn(), roster: vi.fn(), getById: vi.fn(), payroll: vi.fn(), overview: vi.fn(), attendanceList: vi.fn(), dashboard: vi.fn(), monthly: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({
    hr: {
      shifts: {
        list: { invalidate: mocks.invalidates.list },
        roster: { invalidate: mocks.invalidates.roster },
        getById: { fetch: mocks.getById, invalidate: mocks.invalidates.getById },
      },
      payroll: { invalidate: mocks.invalidates.payroll },
      attendance: {
        list: { invalidate: mocks.invalidates.attendanceList },
        dashboardOverview: { invalidate: mocks.invalidates.dashboard },
        monthlySummary: { invalidate: mocks.invalidates.monthly },
      },
    },
    attendance: { admin: { overview: { invalidate: mocks.invalidates.overview } } },
  }),
  hr: {
    shifts: {
      list: { useQuery: () => mocks.shiftsQuery },
      roster: { useQuery: () => mocks.rosterQuery },
      create: { useMutation: () => mocks.create },
      update: { useMutation: () => mocks.update },
      delete: { useMutation: () => mocks.remove },
      bulkAssign: { useMutation: () => mocks.bulkAssign },
      assignToEmployee: { useMutation: () => mocks.assignOne },
    },
  },
} }));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (key: string) => key === "hrShifts" && mocks.permissions.view,
    canManage: (key: string) => key === "hrShifts" ? mocks.permissions.manage : key === "hrAttendance" && Boolean(mocks.permissions.attendanceManage),
  }),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

import { HRShifts } from "@/components/hr/HRShifts";

let root: Root;
let host: HTMLDivElement;

const savedCustomDays = [
  { id: "sun", shiftId: "morning", dayOfWeek: 0, isWorkDay: true, customStartTime: "07:30", customEndTime: "15:30", customOfficialHours: "7" },
  { id: "mon", shiftId: "morning", dayOfWeek: 1, isWorkDay: false, customStartTime: null, customEndTime: null, customOfficialHours: null },
];
const shift = {
  id: "morning", name: "وردية المتجر", startTime: "08:00", endTime: "16:00", officialHours: "8",
  breakDurationMinutes: 60, allowedDelayMinutes: 15, notes: null, assignedCount: 1, days: savedCustomDays,
  lateDeductionPerMinute: 250, earlyLeaveDeductionPerMinute: 100, absentDeductionDays: "1.5", overtimePricePerHour: 1000, overtimeStartAfterMinutes: 30,
};

function all(selector: string): Element[] { return [...document.body.querySelectorAll(selector)]; }
function byText(text: string): HTMLButtonElement | undefined {
  return all("button").find((element) => element.textContent?.includes(text)) as HTMLButtonElement | undefined;
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => { element?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
async function change(input: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  expect(input).toBeTruthy();
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
  await act(async () => { input?.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function render(props: React.ComponentProps<typeof HRShifts> = {}) { await act(async () => root.render(createElement(HRShifts, props))); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.permissions = { view: true, manage: true };
  mocks.shiftsQuery = { data: [shift], isLoading: false, error: null, isFetching: false, refetch: vi.fn() };
  mocks.rosterQuery = {
    data: [{ id: "employee-1", name: "أحمد", jobTitle: "مبيعات", shiftId: "morning" }, { id: "employee-2", name: "سارة", jobTitle: "صندوق", shiftId: null }],
    isLoading: false, error: null, isFetching: false, refetch: vi.fn(),
  };
  mocks.getById.mockReset(); mocks.getById.mockResolvedValue({ ...shift, days: savedCustomDays });
  for (const mutation of [mocks.create, mocks.update, mocks.remove, mocks.bulkAssign, mocks.assignOne]) {
    mutation.isPending = false; mutation.mutateAsync.mockReset(); mutation.mutateAsync.mockResolvedValue({ success: true });
  }
  Object.values(mocks.invalidates).forEach((invalidate) => (invalidate as any).mockReset());
  mocks.toast.success.mockReset(); mocks.toast.error.mockReset(); mocks.toast.warning.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("smart shift editor", () => {
  it("shows schedule facts but no mutations to a read-only shifts viewer", async () => {
    mocks.permissions = { view: true, manage: false };
    await render();

    expect(document.body.textContent).toContain("وردية المتجر");
    expect(document.body.textContent).toContain("08:00 — 16:00");
    expect(document.body.textContent).toContain("الأحد");
    expect(byText("وردية جديدة")).toBeUndefined();
    expect(byText("تعديل الأوقات")).toBeUndefined();
    expect(byText("ربط الموظفين")).toBeUndefined();
    expect(byText("حذف")).toBeUndefined();
    expect(byText("إعدادات الخصم")).toBeUndefined();
    const summary = document.body.querySelector('[aria-label="قواعد الخصم المحفوظة"]');
    expect(summary?.textContent).toContain("250 / دقيقة محسوبة");
    expect(summary?.textContent).toContain("100 / دقيقة محسوبة");
    expect(summary?.textContent).toContain("1.5 × أجر يوم");
    expect(summary?.querySelector("input")).toBeNull();
    expect(mocks.getById).not.toHaveBeenCalled();
  });

  it("does not open a fallback editor or replace saved custom days when getById fails", async () => {
    mocks.getById.mockRejectedValueOnce(new Error("تعذر قراءة الأيام"));
    await render();
    await click(byText("تعديل الأوقات"));

    expect(mocks.getById).toHaveBeenCalledWith({ id: "morning" });
    expect(document.body.textContent).toContain("تعذر قراءة الأيام");
    expect(document.body.querySelector("#shift-day-0")).toBeNull();
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps custom saved days intact in edit mode, including a zero absence deduction", async () => {
    mocks.getById.mockResolvedValueOnce({
      ...shift,
      absentDeductionDays: "0",
      days: [
        { id: "sun", shiftId: "morning", dayOfWeek: 0, isWorkDay: true, customStartTime: "07:30", customEndTime: "15:30", customOfficialHours: "7" },
        { id: "fri", shiftId: "morning", dayOfWeek: 5, isWorkDay: false, customStartTime: null, customEndTime: null, customOfficialHours: null },
      ],
    });
    await render();
    await click(byText("تعديل الأوقات"));

    expect((document.body.querySelector("#shift-day-custom-0") as HTMLButtonElement).getAttribute("data-state")).toBe("checked");
    expect((document.body.querySelector("#shift-day-start-0") as HTMLInputElement).value).toBe("07:30");
    expect((document.body.querySelector("#shift-day-end-0") as HTMLInputElement).value).toBe("15:30");

    expect(document.body.querySelector("#shift-absent-deduction")?.closest("details")).toBeNull();
    expect((document.body.querySelector("#shift-absent-deduction") as HTMLInputElement).value).toBe("0");
  });

  it("saves different Friday hours independently without resetting another day's custom timetable", async () => {
    mocks.getById.mockResolvedValueOnce({ ...shift, days: [...savedCustomDays, { dayOfWeek: 5, isWorkDay: false }] });
    await render(); await click(byText("تعديل الأوقات"));
    await click(document.body.querySelector("#shift-day-5"));
    await click(document.body.querySelector("#shift-day-custom-5"));
    await change(document.body.querySelector("#shift-day-start-5"), "14:00");
    await change(document.body.querySelector("#shift-day-end-5"), "20:00");
    await click(byText("حفظ الأوقات"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({ dayOfWeek: 0, customStartTime: "07:30", customEndTime: "15:30", customOfficialHours: 7 }),
        expect.objectContaining({ dayOfWeek: 5, isWorkDay: true, customStartTime: "14:00", customEndTime: "20:00" }),
      ]),
    }));
  });

  it("preserves legacy custom official hours alone without forcing new custom clock times", async () => {
    mocks.getById.mockResolvedValueOnce({ ...shift, days: [{ dayOfWeek: 5, isWorkDay: true, customStartTime: null, customEndTime: null, customOfficialHours: "6" }] });
    await render(); await click(byText("تعديل الأوقات"));
    await change(document.body.querySelector("#shift-name"), "اسم معدل فقط");
    await click(byText("حفظ الأوقات"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      days: [expect.objectContaining({ dayOfWeek: 5, customOfficialHours: 6, customStartTime: undefined, customEndTime: undefined })],
    }));
  });

  it("bulk-edits selected weekdays then gives Friday its own hours, only saving at the final create action", async () => {
    await render(); await click(byText("وردية جديدة"));
    await change(document.body.querySelector("#shift-name"), "جدول أسبوع مفصل");
    await change(document.body.querySelector("#shift-start-time"), "08:00");
    await change(document.body.querySelector("#shift-end-time"), "16:00");
    expect((document.body.querySelector("#shift-week-bulk-apply") as HTMLButtonElement).disabled).toBe(true);
    await click(byText("كل الأيام"));
    await click(document.body.querySelector("#shift-week-select-5"));
    await click(document.body.querySelector("#shift-week-select-6"));
    await click(byText("وقت خاص"));
    await change(document.body.querySelector("#shift-week-bulk-start"), "09:00");
    await change(document.body.querySelector("#shift-week-bulk-end"), "17:00");
    await click(document.body.querySelector("#shift-week-bulk-apply"));
    expect(mocks.create.mutateAsync).not.toHaveBeenCalled();
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
    expect((document.body.querySelector("#shift-day-start-0") as HTMLInputElement).value).toBe("09:00");
    expect(document.body.querySelector("#shift-day-start-5")).toBeNull();
    await click(document.body.querySelector("#shift-day-5"));
    await click(document.body.querySelector("#shift-day-custom-5"));
    await change(document.body.querySelector("#shift-day-start-5"), "14:00");
    await change(document.body.querySelector("#shift-day-end-5"), "20:00");
    await click(byText("إنشاء الوردية"));
    const payload = mocks.create.mutateAsync.mock.calls[0][0];
    for (let dayOfWeek = 0; dayOfWeek < 5; dayOfWeek++) expect(payload.days.find((d: any) => d.dayOfWeek === dayOfWeek)).toMatchObject({ isWorkDay: true, customStartTime: "09:00", customEndTime: "17:00" });
    expect(payload.days.find((d: any) => d.dayOfWeek === 5)).toMatchObject({ isWorkDay: true, customStartTime: "14:00", customEndTime: "20:00" });
    expect(payload.days.find((d: any) => d.dayOfWeek === 6).isWorkDay).toBe(false);
    expect(payload.days.every((d: any) => !Object.hasOwn(d, "hasCustomTime"))).toBe(true);
  });

  it("refuses invalid bulk clock times without changing any existing day or calling an API", async () => {
    await render(); await click(byText("تعديل الأوقات"));
    await click(byText("أيام العمل الحالية")); await click(byText("وقت خاص"));
    await change(document.body.querySelector("#shift-week-bulk-start"), "09:00");
    await change(document.body.querySelector("#shift-week-bulk-end"), "09:00");
    await click(document.body.querySelector("#shift-week-bulk-apply"));
    expect(document.body.textContent).toContain("يجب أن يختلف وقت البداية");
    expect((document.body.querySelector("#shift-day-start-0") as HTMLInputElement).value).toBe("07:30");
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps explicitly typed bulk hours intact if the base shift hours are changed later", async () => {
    await render(); await click(byText("وردية جديدة")); await click(byText("وقت خاص"));
    await change(document.body.querySelector("#shift-week-bulk-start"), "14:00");
    await change(document.body.querySelector("#shift-week-bulk-end"), "20:00");
    await change(document.body.querySelector("#shift-start-time"), "09:00");
    await change(document.body.querySelector("#shift-end-time"), "17:00");
    expect((document.body.querySelector("#shift-week-bulk-start") as HTMLInputElement).value).toBe("14:00");
    expect((document.body.querySelector("#shift-week-bulk-end") as HTMLInputElement).value).toBe("20:00");
  });

  it("blocks equal or invalid schedule times before creating a shift", async () => {
    await render();
    await click(byText("وردية جديدة"));
    await change(document.body.querySelector("#shift-name"), "وردية اختبار");
    await change(document.body.querySelector("#shift-start-time"), "09:00");
    await change(document.body.querySelector("#shift-end-time"), "09:00");
    await click(byText("إنشاء الوردية"));

    expect(document.body.textContent).toContain("لا يمكن أن يكون وقت الانصراف مساوياً لوقت البداية");
    expect(mocks.create.mutateAsync).not.toHaveBeenCalled();
    expect((document.body.querySelector("#shift-start-time") as HTMLInputElement).type).toBe("time");
    expect((document.body.querySelector("#shift-end-time") as HTMLInputElement).type).toBe("time");
  });

  it("creates only after API acceptance, then bulk-binds additions and individually unbinds removals", async () => {
    await render();
    await click(byText("وردية جديدة"));
    await change(document.body.querySelector("#shift-name"), "وردية ليلية");
    await change(document.body.querySelector("#shift-start-time"), "22:00");
    await change(document.body.querySelector("#shift-end-time"), "06:00");
    await click(document.body.querySelector("#shift-day-0"));
    await click(byText("إنشاء الوردية"));

    expect(mocks.create.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      name: "وردية ليلية", startTime: "22:00", endTime: "06:00",
      days: expect.arrayContaining([expect.objectContaining({ dayOfWeek: 0, isWorkDay: true })]),
    }));
    expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringContaining("تم إنشاء الوردية"));

    await click(byText("ربط الموظفين"));
    await click(document.body.querySelector("#shift-employee-employee-1"));
    await click(document.body.querySelector("#shift-employee-employee-2"));
    await click(byText("حفظ الربط"));

    expect(mocks.bulkAssign.mutateAsync).toHaveBeenCalledWith({ employeeIds: ["employee-2"], shiftId: "morning" });
    expect(mocks.assignOne.mutateAsync).toHaveBeenCalledWith({ employeeId: "employee-1", shiftId: null });
  });

  it("locks closing controls while a create request remains pending", async () => {
    let release!: (result: unknown) => void;
    mocks.create.mutateAsync.mockImplementationOnce(() => {
      mocks.create.isPending = true;
      return new Promise((resolve) => { release = resolve; });
    });
    await render();
    await click(byText("وردية جديدة"));
    await change(document.body.querySelector("#shift-name"), "وردية معلقة");
    await change(document.body.querySelector("#shift-start-time"), "08:00");
    await change(document.body.querySelector("#shift-end-time"), "16:00");
    await click(document.body.querySelector("#shift-day-0"));
    await click(byText("إنشاء الوردية"));
    await render();

    expect((byText("إلغاء") as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.querySelector('[data-slot="dialog-close"]')).toBeNull();

    mocks.create.isPending = false;
    await act(async () => { release({ id: "new-shift" }); });
  });

  it("opens a direct rules editor and sends only monetary rules and grace without clocks, days, employees or legacy OT threshold", async () => {
    await render(); await click(byText("إعدادات الخصم"));
    expect(document.body.textContent).toContain("قواعد الراتب والخصم من البصمة");
    expect(document.body.querySelector("#shift-late-deduction")?.closest("details")).toBeNull();
    expect(document.body.querySelector("#shift-start-time")).toBeNull();
    expect(document.body.querySelector("#shift-day-0")).toBeNull();
    await change(document.body.querySelector("#shift-delay-minutes"), "0");
    await change(document.body.querySelector("#shift-late-deduction"), "500");
    await change(document.body.querySelector("#shift-early-deduction"), "200");
    await change(document.body.querySelector("#shift-absent-deduction"), "0");
    await change(document.body.querySelector("#shift-overtime-price"), "0");
    await click(byText("حفظ قواعد الخصم"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledOnce();
    expect(mocks.update.mutateAsync).toHaveBeenCalledWith({
      id: "morning", allowedDelayMinutes: 0, lateDeductionPerMinute: 500, earlyLeaveDeductionPerMinute: 200, absentDeductionDays: 0, overtimePricePerHour: 0,
    });
    expect(mocks.invalidates.getById).toHaveBeenCalledOnce();
    expect(mocks.invalidates.payroll).toHaveBeenCalledOnce();
    expect(mocks.bulkAssign.mutateAsync).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps rules visible in create and sends explicit prices with the original weekly schedule", async () => {
    await render(); await click(byText("وردية جديدة"));
    expect(document.body.textContent).not.toContain("إعدادات مالية متقدمة");
    expect(document.body.querySelector("#shift-late-deduction")?.closest("details")).toBeNull();
    await change(document.body.querySelector("#shift-name"), "وردية قواعد صناعية");
    await change(document.body.querySelector("#shift-start-time"), "22:00");
    await change(document.body.querySelector("#shift-end-time"), "06:00");
    await click(document.body.querySelector("#shift-day-5"));
    await change(document.body.querySelector("#shift-late-deduction"), "500");
    await change(document.body.querySelector("#shift-early-deduction"), "300");
    await change(document.body.querySelector("#shift-absent-deduction"), "0.5");
    await change(document.body.querySelector("#shift-overtime-price"), "2000");
    await click(byText("إنشاء الوردية"));
    expect(mocks.create.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      lateDeductionPerMinute: 500, earlyLeaveDeductionPerMinute: 300, absentDeductionDays: 0.5, overtimePricePerHour: 2000,
      startTime: "22:00", endTime: "06:00", days: expect.arrayContaining([expect.objectContaining({ dayOfWeek: 5, isWorkDay: true })]),
    }));
  });

  it("describes zero rates explicitly without treating zero OT as disabled", async () => {
    mocks.shiftsQuery.data = [{ ...shift, lateDeductionPerMinute: 0, earlyLeaveDeductionPerMinute: 0, absentDeductionDays: "0", overtimePricePerHour: 0 }];
    await render();
    const summary = document.body.querySelector('[aria-label="قواعد الخصم المحفوظة"]');
    expect(summary?.textContent).toContain("لا خصم نقدي · 0");
    expect(summary?.textContent).toContain("لا خصم للغياب · 0");
    expect(summary?.textContent).toContain("أجر الساعة × 1.5 · تلقائي");
  });

  it("shows the actual store rules and restricts its settings action to attendance manage, independent of shift manage", async () => {
    const onOpen = vi.fn();
    const props = { engineRules: { lateCountMode: "from_start" as const, earlyLeaveGraceMinutes: 7, overtimeMinMinutes: 20 }, onOpenAttendanceSettings: onOpen };
    await render(props);
    expect(document.body.textContent).toContain("كامل التأخير من البداية عند تجاوز المهلة");
    expect(document.body.textContent).toContain("7 دقيقة؛ عند التجاوز يُحسب كامل الخروج المبكر");
    expect(byText("تعديل إعدادات محرك البصمة")).toBeUndefined();
    mocks.permissions = { view: true, manage: false, attendanceManage: true };
    await render(props);
    await click(byText("تعديل إعدادات محرك البصمة"));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(byText("إعدادات الخصم")).toBeUndefined();
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
  });

  it.each([
    ["shift-late-deduction", "", "أدخل مبلغاً صحيحاً"],
    ["shift-late-deduction", "-1", "أدخل مبلغاً صحيحاً"],
    ["shift-early-deduction", "0.5", "دون كسور"],
    ["shift-overtime-price", "2147483648", "أدخل مبلغاً صحيحاً"],
    ["shift-absent-deduction", "1.55", "بمنزلة عشرية واحدة"],
    ["shift-delay-minutes", "121", "بين 0 و120"],
  ])("rejects invalid %s=%s without silently replacing it with zero", async (id, value, message) => {
    await render(); await click(byText("إعدادات الخصم"));
    await change(document.body.querySelector(`#${id}`), value);
    await click(byText("حفظ قواعد الخصم"));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("retains the financial draft after API rejection and prevents a second submission while pending", async () => {
    mocks.update.mutateAsync.mockRejectedValueOnce(new Error("رفض حفظ القواعد"));
    await render(); await click(byText("إعدادات الخصم"));
    await change(document.body.querySelector("#shift-late-deduction"), "700");
    await click(byText("حفظ قواعد الخصم"));
    expect(document.body.textContent).toContain("رفض حفظ القواعد");
    expect((document.body.querySelector("#shift-late-deduction") as HTMLInputElement).value).toBe("700");
    let resolve!: (result: unknown) => void;
    mocks.update.mutateAsync.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await click(byText("حفظ قواعد الخصم"));
    await click(byText("حفظ قواعد الخصم"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledTimes(2);
    await act(async () => resolve({ success: true }));
  });

  it("does not report a successful save as failed when refreshing the cache fails", async () => {
    mocks.invalidates.list.mockRejectedValueOnce(new Error("فشل تحديث العرض"));
    await render(); await click(byText("إعدادات الخصم")); await click(byText("حفظ قواعد الخصم"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledOnce();
    expect(mocks.toast.success).toHaveBeenCalled();
    expect(mocks.toast.warning).toHaveBeenCalledWith(expect.stringContaining("تم الحفظ"));
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });

  it("unmounts financial inputs if shift manage is revoked while editing", async () => {
    await render(); await click(byText("إعدادات الخصم"));
    mocks.permissions = { view: true, manage: false };
    await render();
    expect(document.body.querySelector("#shift-late-deduction")).toBeNull();
    expect(byText("حفظ قواعد الخصم")).toBeUndefined();
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
  });
});
