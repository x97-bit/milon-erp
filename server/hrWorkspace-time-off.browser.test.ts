/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  allowed: new Set<string>(),
  managed: new Set<string>(),
  leavesInput: undefined as unknown,
  leavesOptions: undefined as unknown,
  holidaysOptions: undefined as unknown,
  employeeOptions: undefined as unknown,
  leaveTypesOptions: undefined as unknown,
  leavesQuery: {} as any,
  holidaysQuery: {} as any,
  employeesQuery: {} as any,
  leaveTypesQuery: {} as any,
  leavesInvalidate: vi.fn(),
  holidaysInvalidate: vi.fn(),
  createLeave: vi.fn(),
  approveLeave: vi.fn(),
  rejectLeave: vi.fn(),
  createHoliday: vi.fn(),
  updateHoliday: vi.fn(),
  deleteHoliday: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (page: string) => mocks.allowed.has(page),
    canManage: (page: string) => mocks.managed.has(page),
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: {
        leaves: { invalidate: mocks.leavesInvalidate },
        holidays: { list: { invalidate: mocks.holidaysInvalidate } },
      },
    }),
    hr: {
      leaves: {
        list: {
          useQuery: (input: unknown, options: unknown) => {
            mocks.leavesInput = input;
            mocks.leavesOptions = options;
            return mocks.leavesQuery;
          },
        },
        create: {
          useMutation: () => ({ isPending: false, mutate: mocks.createLeave }),
        },
        approve: {
          useMutation: () => ({ isPending: false, mutate: mocks.approveLeave }),
        },
        reject: {
          useMutation: () => ({ isPending: false, mutate: mocks.rejectLeave }),
        },
      },
      holidays: {
        list: {
          useQuery: (_input: unknown, options: unknown) => {
            mocks.holidaysOptions = options;
            return mocks.holidaysQuery;
          },
        },
        create: {
          useMutation: () => ({
            isPending: false,
            mutate: mocks.createHoliday,
          }),
        },
        update: {
          useMutation: () => ({
            isPending: false,
            mutate: mocks.updateHoliday,
          }),
        },
        delete: {
          useMutation: () => ({
            isPending: false,
            mutate: mocks.deleteHoliday,
          }),
        },
      },
      employees: {
        list: {
          useQuery: (_input: unknown, options: unknown) => {
            mocks.employeeOptions = options;
            return mocks.employeesQuery;
          },
        },
      },
      leaveTypes: {
        list: {
          useQuery: (_input: unknown, options: unknown) => {
            mocks.leaveTypesOptions = options;
            return mocks.leaveTypesQuery;
          },
        },
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

import HRTimeOffWorkspace from "@/components/hr/workspace/HRTimeOffWorkspace";

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const query = (data: unknown, patch: Record<string, unknown> = {}) => ({
  data,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  ...patch,
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.allowed = new Set();
  mocks.managed = new Set();
  mocks.leavesQuery = query([
    {
      id: "leave-1",
      employeeId: "person-1",
      leaveTypeId: "annual",
      startDate: "2026-10-20",
      endDate: "2026-10-22",
      totalDays: 3,
      status: "pending",
      reason: "ظرف عائلي",
    },
  ]);
  mocks.holidaysQuery = query([
    {
      id: "holiday-1",
      name: "عيد اختباري",
      date: "2026-12-25",
      isRecurring: true,
      notes: "سجل صناعي",
    },
  ]);
  mocks.employeesQuery = query([{ id: "person-1", name: "موظف صناعي" }]);
  mocks.leaveTypesQuery = query([{ id: "annual", name: "إجازة سنوية" }]);
  mocks.leavesInvalidate.mockReset();
  mocks.holidaysInvalidate.mockReset();
  mocks.createLeave.mockReset();
  mocks.approveLeave.mockReset();
  mocks.rejectLeave.mockReset();
  mocks.createHoliday.mockReset();
  mocks.updateHoliday.mockReset();
  mocks.deleteHoliday.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.toastError.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.unstubAllGlobals();
});

async function render(initialTask: "leaves" | "holidays" = "leaves") {
  await act(async () =>
    root?.render(createElement(HRTimeOffWorkspace, { initialTask }))
  );
}
function button(text: string) {
  return [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
    element => element.textContent?.trim() === text
  );
}
async function click(text: string) {
  await act(async () => button(text)?.click());
}
async function type(selector: string, value: string) {
  const element = document.body.querySelector<
    HTMLTextAreaElement | HTMLInputElement
  >(selector);
  if (!element) throw new Error(`Missing input ${selector}`);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(element),
      "value"
    )?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("HR time-off workspace", () => {
  it("loads only the allowed leave queue for a view-only leave user and does not request the employee picker", async () => {
    mocks.allowed.add("hrLeaves");
    await render("leaves");

    expect(host?.textContent).toContain("طابور الإجازات");
    expect(host?.textContent).toContain("person-1");
    expect(host?.textContent).not.toContain("موظف صناعي");
    expect(button("طلب إجازة")).toBeUndefined();
    expect(button("قبول")).toBeUndefined();
    expect(mocks.leavesInput).toEqual({ status: "all" });
    expect(mocks.leavesOptions).toMatchObject({ enabled: true });
    expect(mocks.holidaysOptions).toMatchObject({ enabled: false });
    expect(mocks.employeeOptions).toMatchObject({ enabled: false });
    expect(mocks.leaveTypesOptions).toMatchObject({ enabled: false });
  });

  it("uses the approved holidays initial task and hides all holiday management actions from a viewer", async () => {
    mocks.allowed.add("hrHolidays");
    await render("holidays");

    expect(host?.textContent).toContain("تقويم العطلات");
    expect(host?.textContent).toContain("عيد اختباري");
    expect(host?.textContent).toContain("متكررة سنوياً");
    expect(host?.textContent).not.toContain("عطلة جديدة");
    expect(host?.textContent).not.toContain("تعديل");
    expect(host?.textContent).not.toContain("حذف");
    expect(mocks.holidaysOptions).toMatchObject({ enabled: true });
    expect(mocks.leavesOptions).toMatchObject({ enabled: false });
  });

  it("switches a denied leave task to the allowed holiday record without querying leaves", async () => {
    mocks.allowed.add("hrHolidays");
    await render("leaves");

    expect(host?.textContent).toContain("سجل العطلات الرسمية");
    expect(mocks.leavesOptions).toMatchObject({ enabled: false });
    expect(mocks.holidaysOptions).toMatchObject({ enabled: true });
  });

  it("collects an optional reviewer comment in one leave decision dialog and retains the existing approval mutation contract", async () => {
    mocks.allowed = new Set(["hrLeaves"]);
    mocks.managed.add("hrLeaves");
    await render();

    await click("قبول");
    expect(document.body.textContent).toContain("مراجعة قبول طلب الإجازة");
    expect(document.body.textContent).toContain("ظرف عائلي");
    await type("#time-off-review-comment", "موافق وفق الجدول");
    await click("تأكيد القبول");

    expect(mocks.approveLeave).toHaveBeenCalledWith({
      id: "leave-1",
      comment: "موافق وفق الجدول",
    });
    expect(mocks.rejectLeave).not.toHaveBeenCalled();
  });

  it("requests employee and leave-type pickers only after a managed leave form opens and only when employee view exists", async () => {
    mocks.allowed = new Set(["hrLeaves", "hrEmployees"]);
    mocks.managed.add("hrLeaves");
    await render();
    expect(mocks.employeeOptions).toMatchObject({ enabled: false });
    expect(mocks.leaveTypesOptions).toMatchObject({ enabled: false });

    await click("طلب إجازة");
    expect(document.body.querySelector("#time-off-employee")).not.toBeNull();
    expect(mocks.employeeOptions).toMatchObject({ enabled: true });
    expect(mocks.leaveTypesOptions).toMatchObject({ enabled: true });
  });

  it("uses an explicit large-touch deletion confirmation and preserves the holiday delete mutation contract", async () => {
    mocks.allowed.add("hrHolidays");
    mocks.managed.add("hrHolidays");
    await render("holidays");

    await click("حذف");
    expect(document.body.textContent).toContain("حذف العطلة الرسمية؟");
    expect(document.body.textContent).toContain(
      "لا يغيّر هذا الإجراء الراحة الأسبوعية أو سجلات الحضور القائمة"
    );
    await click("حذف العطلة");
    expect(mocks.deleteHoliday).toHaveBeenCalledWith({ id: "holiday-1" });
  });

  it("reports a leave query failure with retry instead of showing a synthetic zero queue", async () => {
    mocks.allowed.add("hrLeaves");
    const retry = vi.fn();
    mocks.leavesQuery = query(undefined, { isError: true, refetch: retry });
    await render();

    expect(host?.textContent).toContain("تعذر تحميل طابور الإجازات");
    expect(host?.textContent).not.toContain(
      "لا توجد طلبات ضمن الحالة المختارة"
    );
    await click("إعادة المحاولة");
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
