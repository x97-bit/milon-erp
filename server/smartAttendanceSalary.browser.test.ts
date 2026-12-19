/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  permissions: {
    viewEmployees: true,
    manageEmployees: true,
    viewShifts: true,
    manageShifts: true,
    viewPayroll: true,
  },
  employees: {} as any,
  shifts: {} as any,
  useEmployeeQuery: vi.fn(),
  useShiftQuery: vi.fn(),
  update: vi.fn(async (_input: unknown) => ({ success: true })),
  invalidateEmployees: vi.fn(async () => undefined),
  invalidateOverview: vi.fn(async () => undefined),
  invalidatePayroll: vi.fn(async () => undefined),
  openSchedule: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (scope: string) =>
      scope === "hrEmployees"
        ? mocks.permissions.viewEmployees
        : scope === "hrShifts"
          ? mocks.permissions.viewShifts
          : scope === "hrPayroll"
            ? mocks.permissions.viewPayroll
            : false,
    canManage: (scope: string) =>
      scope === "hrEmployees"
        ? mocks.permissions.manageEmployees
        : scope === "hrShifts"
          ? mocks.permissions.manageShifts
          : scope === "hrAttendance",
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: {
        employees: { invalidate: mocks.invalidateEmployees },
        payroll: { invalidate: mocks.invalidatePayroll },
      },
      attendance: {
        admin: { overview: { invalidate: mocks.invalidateOverview } },
      },
    }),
    hr: {
      employees: {
        list: {
          useQuery: (...args: unknown[]) => {
            mocks.useEmployeeQuery(...args);
            return mocks.employees;
          },
        },
        update: {
          useMutation: () => ({ mutateAsync: mocks.update, isPending: false }),
        },
      },
      shifts: {
        list: {
          useQuery: (...args: unknown[]) => {
            mocks.useShiftQuery(...args);
            return mocks.shifts;
          },
        },
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, warning: mocks.warning },
}));
import { SmartAttendanceSalary } from "@/components/hr/SmartAttendanceSalary";

const employee = {
  id: "employee-lab",
  name: "موظف صناعي",
  jobTitle: "المبيعات",
  baseSalary: 300000,
  salaryCurrency: "IQD",
  shiftId: "shift-lab",
};
const shift = {
  id: "shift-lab",
  name: "وردية صناعية",
  lateDeductionPerMinute: 0,
  earlyLeaveDeductionPerMinute: 100,
  absentDeductionDays: "0.00",
  overtimePricePerHour: 0,
};
let root: Root;
let host: HTMLDivElement;
const render = async () => {
  await act(async () =>
    root.render(
      createElement(SmartAttendanceSalary, {
        onOpenSchedule: mocks.openSchedule,
      })
    )
  );
};
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(el =>
    el.textContent?.includes(text)
  );
const click = async (text: string) => {
  const el = button(text);
  expect(el).toBeTruthy();
  await act(async () => el!.click());
};
const input = async (value: string) => {
  const el = document.querySelector<HTMLInputElement>("#employee-base-salary")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const currency = async (value: string) => {
  const el = document.querySelector<HTMLSelectElement>(
    "#employee-salary-currency"
  )!;
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  mocks.permissions = {
    viewEmployees: true,
    manageEmployees: true,
    viewShifts: true,
    manageShifts: true,
    viewPayroll: true,
  };
  mocks.employees = {
    data: [{ ...employee }],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  };
  mocks.shifts = {
    data: [{ ...shift }],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  };
  mocks.update.mockImplementation(async () => ({ success: true }));
  mocks.invalidateEmployees.mockImplementation(async () => undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("تعيين راتب الموظف داخل البصمة", () => {
  it("يعرض المبلغ الأساسي من الموظف والقواعد من ورديته مع المحافظة على صفر الخصم", async () => {
    await render();
    expect(host.textContent).toContain("300,000");
    expect(host.textContent).toContain("دينار عراقي");
    expect(host.textContent).toContain("0 لكل دقيقة محسوبة");
    expect(host.textContent).toContain("0 × أجر اليوم");
    expect(host.textContent).toContain("أجر الساعة × 1.5");
    expect(host.textContent).toContain("لا يعيد كتابة كشوف الرواتب");
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("لا يركّب طلب الموظفين أو يعرض مبلغاً مخبأ لمستخدم حضور فقط", async () => {
    mocks.permissions.viewEmployees = false;
    mocks.permissions.manageEmployees = false;
    await render();
    expect(host.textContent).toBe("");
    expect(mocks.useEmployeeQuery).not.toHaveBeenCalled();
    expect(mocks.useShiftQuery).not.toHaveBeenCalled();
    expect(button("تعديل الراتب")).toBeUndefined();
  });
  it("يعرض مبلغاً للقراءة فقط لحامل عرض الموظفين دون إدارة", async () => {
    mocks.permissions.manageEmployees = false;
    await render();
    expect(host.textContent).toContain("300,000");
    expect(button("تعديل الراتب")).toBeUndefined();
    expect(button("تعيين الراتب")).toBeUndefined();
  });
  it("يحفظ salary وcurrency فقط في endpoint الموظفين الحالي ثم يحدث الثلاثة", async () => {
    await render();
    await click("تعديل الراتب");
    expect(mocks.update).not.toHaveBeenCalled();
    await input("٥٠٠٠٠٠");
    await click("حفظ الراتب");
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({
      id: employee.id,
      baseSalary: 500000,
      salaryCurrency: "IQD",
    });
    expect(mocks.invalidateEmployees).toHaveBeenCalledTimes(1);
    expect(mocks.invalidateOverview).toHaveBeenCalledTimes(1);
    expect(mocks.invalidatePayroll).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
  it.each(["", "-1", "0.5", "1e6", "2147483648"])(
    "يرفض %s دون أي طلب تعديل",
    async value => {
      await render();
      await click("تعديل الراتب");
      await input(value);
      await click("حفظ الراتب");
      expect(mocks.update).not.toHaveBeenCalled();
      expect(document.querySelector("[role=alert]")?.textContent).toContain(
        "أدخل مبلغاً صحيحاً"
      );
      expect(document.querySelector("[role=dialog]")).not.toBeNull();
    }
  );
  it("لا يفترض مبلغاً إذا كانت القيمة الحالية صفر ويسمح بالصفر الصريح", async () => {
    mocks.employees.data = [{ ...employee, baseSalary: 0 }];
    await render();
    expect(host.textContent).toContain("القيمة الحالية 0");
    await click("تعيين الراتب");
    expect(
      document.querySelector<HTMLInputElement>("#employee-base-salary")?.value
    ).toBe("");
    await input("0");
    await click("حفظ الراتب");
    expect(mocks.update).toHaveBeenCalledWith({
      id: employee.id,
      baseSalary: 0,
      salaryCurrency: "IQD",
    });
  });
  it("يبقي المسودة ولا يعطي نجاحاً عند فشل الحفظ", async () => {
    mocks.update.mockRejectedValueOnce(new Error("تعذر حفظ مبلغ الاختبار"));
    await render();
    await click("تعديل الراتب");
    await input("450000");
    await click("حفظ الراتب");
    expect(
      document.querySelector<HTMLInputElement>("#employee-base-salary")?.value
    ).toBe("450000");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "تعذر حفظ مبلغ الاختبار"
    );
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.invalidateEmployees).not.toHaveBeenCalled();
  });
  it("ينتظر الحفظ ويمنع نقر حفظ ثانٍ وإغلاق نافذة عملية معلّقة", async () => {
    let finish!: (value: { success: boolean }) => void;
    mocks.update.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    await render();
    await click("تعديل الراتب");
    await input("600000");
    await click("حفظ الراتب");
    expect(mocks.success).not.toHaveBeenCalled();
    expect(button("جارٍ حفظ الراتب")?.disabled).toBe(true);
    await click("جارٍ حفظ الراتب");
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(button("إلغاء")?.disabled).toBe(true);
    await act(async () => finish({ success: true }));
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });
  it("لا يحول فشل تحديث العرض إلى فشل حفظ أو طلب كتابة آخر", async () => {
    mocks.invalidateEmployees.mockRejectedValueOnce(new Error("تحديث فقط"));
    await render();
    await click("تعديل الراتب");
    await input("450000");
    await click("حفظ الراتب");
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.warning).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
  it("لا يكشف قواعد الوردية دون صلاحية عرضها ولا يفترض وردية", async () => {
    mocks.permissions.viewShifts = false;
    await render();
    expect(mocks.useShiftQuery).toHaveBeenCalledWith(undefined, {
      enabled: false,
    });
    expect(host.textContent).toContain("يتطلب صلاحية");
    expect(
      host.querySelector('[aria-label="قواعد الراتب من الوردية"]')
    ).toBeNull();
    expect(button("قواعد الخصم")).toBeUndefined();
    mocks.permissions.viewShifts = true;
    mocks.employees.data = [{ ...employee, shiftId: null }];
    await render();
    expect(host.textContent).toContain("لم تُربط وردية");
  });
  it("يربط قواعد الخصم بنفس إدارة الوردية الحالية", async () => {
    await render();
    await click("إدارة الوردية وقواعد الخصم");
    expect(mocks.openSchedule).toHaveBeenCalledTimes(1);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("يحجب الأرقام القديمة والإجراءات عند فشل قراءة الموظفين", async () => {
    mocks.employees.error = new Error("غير متاح");
    await render();
    expect(host.textContent).toContain("تعذر تحميل رواتب الموظفين");
    expect(host.textContent).not.toContain("300,000");
    expect(button("تعديل الراتب")).toBeUndefined();
  });
  it("يحذر عند تغيير العملة دون اختراع تحويل لها", async () => {
    await render();
    await click("تعديل الراتب");
    await currency("USD");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain(
      "ليس تحويل المبلغ"
    );
    await input("400");
    await click("حفظ الراتب");
    expect(mocks.update).toHaveBeenCalledWith({
      id: employee.id,
      baseSalary: 400,
      salaryCurrency: "USD",
    });
  });
  it("يمحو واجهة الراتب والمسودة فور زوال صلاحية عرض الموظفين", async () => {
    await render();
    await click("تعديل الراتب");
    await input("500000");
    mocks.permissions.viewEmployees = false;
    await render();
    expect(host.textContent).toBe("");
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
});
