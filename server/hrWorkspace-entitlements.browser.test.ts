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

describe("HR entitlement workspace", () => {
  it("keeps an explicit forbidden rewards alias denied rather than falling back to advances", async () => {
    mocks.allowed.add("hrAdvances");
    await render("rewards");

    expect(host.textContent).toContain(
      "سجل المكافآت والجزاءات غير متاح لهذا الحساب"
    );
    expect(host.textContent).not.toContain("سلفة موظف");
    expect(latest(mocks.queryCalls.advances)?.options).toMatchObject({
      enabled: false,
    });
    expect(latest(mocks.queryCalls.rewards)?.options).toMatchObject({
      enabled: false,
    });
  });

  it("uses advance-only viewer access without employee picker or installment data until a record is opened", async () => {
    mocks.allowed.add("hrAdvances");
    await render("advances");

    expect(host.textContent).toContain("سلفة موظف");
    expect(host.textContent).not.toContain("تسجيل سلفة");
    expect(latest(mocks.queryCalls.advances)?.options).toMatchObject({
      enabled: true,
    });
    expect(latest(mocks.queryCalls.rewards)?.options).toMatchObject({
      enabled: false,
    });
    expect(latest(mocks.queryCalls.employees)?.options).toMatchObject({
      enabled: false,
    });
    expect(latest(mocks.queryCalls.installments)?.options).toMatchObject({
      enabled: false,
    });

    await clickText("عرض التفاصيل");
    expect(host.textContent).toContain("تفاصيل السلفة");
    expect(host.textContent).toContain("المتبقي");
    expect(host.textContent).toContain("150,000 د.ع");
    expect(host.textContent).toContain("غير مرتبط بمسير رواتب بعد");
    expect(latest(mocks.queryCalls.installments)?.input).toEqual({
      advanceId: "advance-a",
    });
    expect(latest(mocks.queryCalls.installments)?.options).toMatchObject({
      enabled: true,
    });
    expect(host.textContent).not.toContain("سداد يدوي خارج الراتب");
  });

  it("names the allowed manual installment settlement as outside payroll and sends only the existing protected mutation", async () => {
    mocks.allowed.add("hrAdvances");
    mocks.managed.add("hrAdvances");
    mocks.allowed.add("hrEmployees");
    await render("advances");
    await clickText("عرض التفاصيل");
    await clickText("سداد يدوي خارج الراتب");

    expect(mocks.payInstallment.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.payInstallment.mutate).toHaveBeenCalledWith({
      installmentId: "installment-a",
    });
    expect(host.textContent).toContain(
      "الخصم عبر المسير يبقى مرتبطًا بمرجع المسير مرة واحدة"
    );
  });

  it("loads the employee picker only after an authorized advance manager opens the creation task", async () => {
    mocks.allowed.add("hrAdvances");
    mocks.managed.add("hrAdvances");
    mocks.allowed.add("hrEmployees");
    await render("advances");
    expect(latest(mocks.queryCalls.employees)?.options).toMatchObject({
      enabled: false,
    });

    await clickText("تسجيل سلفة");
    expect(host.textContent).toContain(
      "يُحمّل اختيار الموظف لهذه مهمة الإدارة فقط"
    );
    expect(latest(mocks.queryCalls.employees)?.input).toEqual({
      status: "active",
    });
    expect(latest(mocks.queryCalls.employees)?.options).toMatchObject({
      enabled: true,
    });
    expect(host.querySelector("#hr-entitlements-employee")).not.toBeNull();
    expect(
      host.querySelector("#hr-entitlements-advance-amount")
    ).not.toBeNull();
    expect(mocks.createAdvance.mutate).not.toHaveBeenCalled();
  });

  it("shows IQD-only displayed totals and payroll/executor detail without inventing a combined balance", async () => {
    mocks.allowed.add("hrRewards");
    mocks.managed.add("hrRewards");
    mocks.allowed.add("hrEmployees");
    await render("rewards");

    expect(host.textContent).toContain("إجمالي المكافآت المعروضة (IQD)");
    expect(host.textContent).toContain("25,000 د.ع");
    expect(host.textContent).toContain("إجمالي الجزاءات المعروضة (IQD)");
    expect(host.textContent).toContain("5,000 د.ع");
    expect(host.textContent).not.toContain("20,000 د.ع");
    expect(host.textContent).toContain("إضافة مكافأة أو جزاء");
    expect(latest(mocks.queryCalls.employees)?.options).toMatchObject({
      enabled: false,
    });

    await clickText("عرض التفاصيل");
    expect(host.textContent).toContain("المنفذ: manager-a");
    expect(host.textContent).toContain("مرجع مسير الرواتب: payroll-a");
    expect(host.textContent).toContain("تعديل السجل");
    expect(host.textContent).toContain("حذف السجل");
  });

  it("opens the rewards record for a rewards-only viewer and confines deletion to a short confirmation dialog", async () => {
    mocks.allowed.add("hrRewards");
    mocks.managed.add("hrRewards");
    mocks.allowed.add("hrEmployees");
    await render();

    expect(host.textContent).toContain("إجمالي المكافآت المعروضة (IQD)");
    expect(latest(mocks.queryCalls.rewards)?.options).toMatchObject({
      enabled: true,
    });
    expect(latest(mocks.queryCalls.advances)?.options).toMatchObject({
      enabled: false,
    });
    await clickText("عرض التفاصيل");
    await clickText("حذف السجل");
    expect(document.body.textContent).toContain("حذف سجل المكافأة أو الجزاء؟");
    expect(mocks.deleteReward.mutate).not.toHaveBeenCalled();
  });

  it("reports a retryable read error without presenting an empty list or zero totals", async () => {
    mocks.allowed.add("hrRewards");
    mocks.rewardState.isError = true;
    await render("rewards");

    expect(host.textContent).toContain("تعذر تحميل سجل المكافآت والجزاءات");
    expect(host.textContent).not.toContain("إجمالي المكافآت المعروضة (IQD)");
    expect(host.textContent).not.toContain("لا توجد تعديلات راتب مطابقة");
    await clickText("إعادة المحاولة");
    expect(mocks.rewardState.refetch).toHaveBeenCalledTimes(1);
  });
});
