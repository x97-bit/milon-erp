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

describe("PPL-03 shift local dismissal", () => {
  it("keeps an edited shift through Escape when discard is declined", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click(byText("تعديل الأوقات"));
    await change(document.querySelector<HTMLInputElement>("#shift-name"), "Draft shift");
    await act(async () => document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector<HTMLInputElement>("#shift-name")?.value).toBe("Draft shift");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mocks.update.mutateAsync).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await click(byText("إلغاء"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("does not ask to discard an untouched edit, or after successful save", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click(byText("تعديل الأوقات"));
    await click(byText("إلغاء"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    await click(byText("تعديل الأوقات"));
    await change(document.querySelector<HTMLInputElement>("#shift-name"), "Saved shift");
    await click(byText("حفظ"));
    expect(mocks.update.mutateAsync).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
});
