/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  results: {} as any,
  rawAudit: {} as any,
  resultInput: undefined as unknown,
  resultOptions: undefined as unknown,
  auditInput: undefined as unknown,
  auditOptions: undefined as unknown,
  canManageAttendance: false,
  canViewShifts: false,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: { attendance: { invalidate: vi.fn() }, payroll: { invalidate: vi.fn() } },
      attendance: { admin: { overview: { invalidate: vi.fn() } } },
    }),
    hr: {
      attendance: {
        list: {
          useQuery: (input: unknown, options: unknown) => {
            mocks.resultInput = input;
            mocks.resultOptions = options;
            return mocks.results;
          },
        },
      },
    },
    attendance: {
      admin: {
        punches: {
          useQuery: (input: unknown, options: unknown) => {
            mocks.auditInput = input;
            mocks.auditOptions = options;
            return mocks.rawAudit;
          },
        },
        correctMissingCheckout: { useMutation: () => ({ isPending: false, mutateAsync: vi.fn() }) },
      },
    },
  },
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: (scope: string) => (scope === "hrAttendance" || (scope === "hrShifts" && mocks.canViewShifts)), canManage: (scope: string) => scope === "hrAttendance" && mocks.canManageAttendance }),
}));

import HRAttendanceWorkspace from "@/components/hr/workspace/HRAttendanceWorkspace";
import { addBusinessDays, businessDate } from "@shared/businessDate";

let root: Root;
let host: HTMLDivElement;

const resultRow = {
  id: "result-lab-1",
  employeeId: "employee-lab-1",
  date: "2026-10-26",
  status: "late",
  checkInTime: "09:12",
  checkOutTime: null,
  workingHours: null,
  overtimeHours: "0.0",
  notes: null,
  source: "punch",
  lateMinutes: 12,
  earlyLeaveMinutes: 0,
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.canManageAttendance = false;
  mocks.resultInput = undefined;
  mocks.resultOptions = undefined;
  mocks.auditInput = undefined;
  mocks.auditOptions = undefined;
  mocks.results = { data: [{ ...resultRow }], isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(async () => undefined) };
  mocks.rawAudit = { data: [], isPending: false, isError: false, error: null, refetch: vi.fn(async () => undefined) };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(createElement(HRAttendanceWorkspace)));
}

function setDetailsOpen(open: boolean) {
  const details = host.querySelector<HTMLDetailsElement>("[data-hr-attendance-raw-audit]");
  expect(details).not.toBeNull();
  details!.open = open;
  details!.dispatchEvent(new Event("toggle", { bubbles: true }));
}

async function setInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("PPL-04 attendance policy navigation", () => {
  it("hides the denied policy destination for a follow-up viewer, keeps daily punch", async () => {
    mocks.canViewShifts = false; await render();
    expect(host.querySelector('a[href="/hr?tab=schedule"]')).toBeNull();
    expect(host.querySelector('a[href="/attendance"]')?.textContent).toContain("رابط صفحة البصمة اليومية");
    expect(mocks.auditOptions).toMatchObject({ enabled: false });
  });
  it.each(["shift-view", "attendance-manage"])("allows the existing %s audience to follow policy link", async kind => {
    mocks.canViewShifts = kind === "shift-view"; mocks.canManageAttendance = kind === "attendance-manage"; await render();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/hr?tab=schedule"]'); expect(link).not.toBeNull();
    expect(link?.querySelector("button")).toBeNull(); expect(mocks.auditOptions).toMatchObject({ enabled: false });
  });
});
