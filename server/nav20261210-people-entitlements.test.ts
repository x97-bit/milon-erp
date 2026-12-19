/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  allowed: new Set<string>(),
  managed: new Set<string>(),
  advances: [] as any[],
  rewards: [] as any[],
  installments: [] as any[],
  employees: [{ id: "employee-a", name: "موظف تجريبي" }] as any[],
  advanceState: { isLoading: false, isError: false, refetch: vi.fn() },
  rewardState: { isLoading: false, isError: false, refetch: vi.fn() },
  installmentState: { isLoading: false, isError: false, refetch: vi.fn() },
  employeeState: { isLoading: false, isError: false, refetch: vi.fn() },
  queryCalls: {
    advances: [] as Array<{
      input: unknown;
      options: { enabled?: boolean } | undefined;
    }>,
    rewards: [] as Array<{
      input: unknown;
      options: { enabled?: boolean } | undefined;
    }>,
    installments: [] as Array<{
      input: unknown;
      options: { enabled?: boolean } | undefined;
    }>,
    employees: [] as Array<{
      input: unknown;
      options: { enabled?: boolean } | undefined;
    }>,
  },
  invalidated: vi.fn(async () => undefined),
  createAdvance: { isPending: false, mutate: vi.fn() },
  approveAdvance: { isPending: false, mutate: vi.fn() },
  rejectAdvance: { isPending: false, mutate: vi.fn() },
  payInstallment: { isPending: false, mutate: vi.fn() },
  createReward: { isPending: false, mutate: vi.fn() },
  updateReward: { isPending: false, mutate: vi.fn() },
  deleteReward: { isPending: false, mutate: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (scope: string) => mocks.allowed.has(scope),
    canManage: (scope: string) => mocks.managed.has(scope),
    isLoading: false,
  }),
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: {
        advances: { invalidate: mocks.invalidated },
        installments: { invalidate: mocks.invalidated },
        rewardsPenalties: { list: { invalidate: mocks.invalidated } },
      },
    }),
    hr: {
      advances: {
        list: {
          useQuery: (
            input: unknown,
            options: { enabled?: boolean } | undefined
          ) => {
            mocks.queryCalls.advances.push({ input, options });
            return { data: mocks.advances, ...mocks.advanceState };
          },
        },
        create: { useMutation: () => mocks.createAdvance },
        approve: { useMutation: () => mocks.approveAdvance },
        reject: { useMutation: () => mocks.rejectAdvance },
      },
      rewardsPenalties: {
        list: {
          useQuery: (
            input: unknown,
            options: { enabled?: boolean } | undefined
          ) => {
            mocks.queryCalls.rewards.push({ input, options });
            return { data: mocks.rewards, ...mocks.rewardState };
          },
        },
        create: { useMutation: () => mocks.createReward },
        update: { useMutation: () => mocks.updateReward },
        delete: { useMutation: () => mocks.deleteReward },
      },
      installments: {
        listByAdvance: {
          useQuery: (
            input: unknown,
            options: { enabled?: boolean } | undefined
          ) => {
            mocks.queryCalls.installments.push({ input, options });
            return { data: mocks.installments, ...mocks.installmentState };
          },
        },
        markPaid: { useMutation: () => mocks.payInstallment },
      },
      employees: {
        list: {
          useQuery: (
            input: unknown,
            options: { enabled?: boolean } | undefined
          ) => {
            mocks.queryCalls.employees.push({ input, options });
            return { data: mocks.employees, ...mocks.employeeState };
          },
        },
      },
    },
  },
}));

import HREntitlementsWorkspace from "@/components/hr/workspace/HREntitlementsWorkspace";

let host: HTMLDivElement;
let root: Root;

function latest<T>(calls: T[]): T | undefined {
  return calls.at(-1);
}

async function render(initialTask?: string | null) {
  await act(async () =>
    root.render(createElement(HREntitlementsWorkspace, { initialTask }))
  );
}

async function clickText(text: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    item => item.textContent?.includes(text)
  );
  expect(button, `زر ${text}`).toBeDefined();
  await act(async () => button?.click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.allowed = new Set();
  mocks.managed = new Set();
  mocks.advances = [
    {
      id: "advance-a",
      employeeId: "employee-a",
      amount: 150_000,
      currency: "IQD",
      requestDate: "2026-10-20",
      status: "approved",
      numberOfInstallments: 2,
      monthlyInstallment: 75_000,
      totalPaid: 0,
      remainingAmount: 150_000,
    },
  ];
  mocks.rewards = [
    {
      id: "reward-a",
      employeeId: "employee-a",
      type: "reward",
      amount: 25_000,
      reason: "أداء متميز",
      date: "2026-10-21",
      performedBy: "manager-a",
      payrollId: "payroll-a",
    },
    {
      id: "penalty-a",
      employeeId: "employee-a",
      type: "penalty",
      amount: 5_000,
      reason: "تأخير",
      date: "2026-10-22",
    },
  ];
  mocks.installments = [
    {
      id: "installment-a",
      installmentNumber: 1,
      amount: 75_000,
      dueDate: "2026-11-01",
      isPaid: false,
    },
  ];
  Object.assign(mocks.advanceState, {
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  Object.assign(mocks.rewardState, {
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  Object.assign(mocks.installmentState, {
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  Object.assign(mocks.employeeState, {
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  for (const calls of Object.values(mocks.queryCalls)) calls.length = 0;
  mocks.invalidated.mockClear();
  for (const mutation of [
    mocks.createAdvance,
    mocks.approveAdvance,
    mocks.rejectAdvance,
    mocks.payInstallment,
    mocks.createReward,
    mocks.updateReward,
    mocks.deleteReward,
  ]) {
    mutation.isPending = false;
    mutation.mutate.mockClear();
  }
  mocks.toast.success.mockClear();
  mocks.toast.error.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("PPL-03 entitlement drafts and PPL-H3 narrow picker", () => {
  it("cancel preserves an advance draft on stay and discards it only on acceptance", async () => {
    mocks.allowed = new Set(["hrAdvances", "hrEmployees"]); mocks.managed = new Set(["hrAdvances"]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await clickText("تسجيل سلفة");
    const input = host.querySelector<HTMLInputElement>("#hr-entitlements-advance-amount")!;
    expect(input).toBeTruthy();
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "150"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await clickText("إلغاء"); expect(input.isConnected).toBe(true); expect(input.value).toBe("150"); expect(confirm).toHaveBeenCalledTimes(1);
    expect(mocks.createAdvance.mutate).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); await clickText("إلغاء"); await clickText("تسجيل سلفة");
    expect(host.querySelector<HTMLInputElement>("#hr-entitlements-advance-amount")?.value).toBe("");
  });
  it("does not issue employee reads for a narrow advance manager and explains the blocked picker", async () => {
    mocks.allowed = new Set(["hrAdvances"]); mocks.managed = new Set(["hrAdvances"]);
    await render();
    expect(host.querySelector("#hr-entitlements-picker-grant")?.textContent).toContain("يلزم عرض الموظفين");
    await clickText("تسجيل سلفة");
    expect(host.querySelector("#hr-entitlements-advance-amount")).toBeNull();
    expect(mocks.queryCalls.employees.every(call => call.options?.enabled === false)).toBe(true);
    expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("يلزم عرض الموظفين"));
    await clickText("عرض التفاصيل");
    expect(host.textContent).toContain("تفاصيل السلفة");
    expect(mocks.createAdvance.mutate).not.toHaveBeenCalled();
  });
});
