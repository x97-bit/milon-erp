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

describe("PPL-03 leave and holiday dismissal", () => {
  it("declining Escape or cancel retains a leave reason; accepted cancel discards", async () => {
    mocks.allowed = new Set(["hrLeaves", "hrEmployees"]); mocks.managed = new Set(["hrLeaves"]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click("طلب إجازة");
    await type("#time-off-reason", "Unsubmitted reason");
    await act(async () => document.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector<HTMLTextAreaElement>("#time-off-reason")?.value).toBe("Unsubmitted reason");
    expect(confirm).toHaveBeenCalledTimes(1);
    await click("إلغاء");
    expect(document.querySelector<HTMLTextAreaElement>("#time-off-reason")?.value).toBe("Unsubmitted reason");
    expect(mocks.createLeave).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); await click("إلغاء"); await click("طلب إجازة");
    expect(document.querySelector<HTMLTextAreaElement>("#time-off-reason")?.value).toBe("");
  });
  it("a pristine holiday edit closes without confirmation, a changed name stays", async () => {
    mocks.allowed = new Set(["hrHolidays"]); mocks.managed = new Set(["hrHolidays"]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render("holidays"); await click("تعديل"); await click("إلغاء");
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(confirm).not.toHaveBeenCalled();
    await click("تعديل"); await type("#time-off-holiday-name", "Draft holiday"); await click("إلغاء");
    expect(document.querySelector<HTMLInputElement>("#time-off-holiday-name")?.value).toBe("Draft holiday");
    expect(confirm).toHaveBeenCalledTimes(1); expect(mocks.updateHoliday).not.toHaveBeenCalled();
  });
});
