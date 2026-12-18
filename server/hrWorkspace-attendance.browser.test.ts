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
  usePermissions: () => ({ canView: (scope: string) => scope === "hrAttendance", canManage: (scope: string) => scope === "hrAttendance" && mocks.canManageAttendance }),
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

describe("مساحة متابعة الحضور", () => {
  it("تقرأ نتائج اليوم من projection البصمات فقط ولا تفعل تدقيق RAW قبل فتحه", async () => {
    await render();

    const date = host.querySelector<HTMLInputElement>("#hr-attendance-results-date")?.value;
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(mocks.resultInput).toEqual({ date });
    expect(mocks.resultOptions).toMatchObject({ refetchOnWindowFocus: false });
    expect(mocks.auditInput).toEqual({ from: date, to: date });
    expect(mocks.auditOptions).toMatchObject({ enabled: false, refetchOnWindowFocus: false, retry: false });
    expect(host.textContent).toContain("النتائج مشتقة من البصمات المقبولة فقط");
    expect(host.textContent).toContain("معرّف الموظف: employee-lab-1");
    expect(host.textContent).toContain("متأخر: 1");
    expect(host.querySelector("textarea,select,input[type=time]")).toBeNull();
  });

  it("يفعل الاستعلام الخام عند إفصاح المدير فقط ويبقي المقبول والمرفوض واضحين", async () => {
    mocks.rawAudit = {
      data: [
        { id: "raw-accepted", employeeId: "employee-lab-1", employeeName: "موظف مختبر", kind: "in", status: "accepted", serverTime: "2026-10-26T06:00:00.000Z", workDate: "2026-10-26", distanceM: 8, accuracyM: 4, faceLabel: "تم التحقق" },
        { id: "raw-rejected", employeeId: "employee-lab-1", employeeName: "موظف مختبر", kind: "out", status: "rejected", rejectLabel: "خارج السياج", serverTime: "2026-10-26T13:00:00.000Z", workDate: "2026-10-26", distanceM: 400, accuracyM: 8, faceLabel: null },
      ],
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(async () => undefined),
    };
    await render();
    expect(mocks.auditOptions).toMatchObject({ enabled: false });

    await act(async () => setDetailsOpen(true));
    expect(mocks.auditOptions).toMatchObject({ enabled: true });
    expect(host.textContent).toContain("1 بصمة مقبولة");
    expect(host.textContent).toContain("1 محاولة مرفوضة");
    expect(host.textContent).toContain("المحاولات المرفوضة محفوظة للتدقيق ولا تنشئ حضوراً");
    expect(host.textContent).toContain("خارج السياج");
  });

  it("لا يعرض تصحيح الانصراف للمشاهد، ويعرضه فقط لمدير الحضور على نتيجة ناقصة صحيحة", async () => {
    await render();
    expect(host.querySelector("[data-correct-missing-checkout]")).toBeNull();

    const pastDate = addBusinessDays(businessDate(), -1);
    mocks.results = { ...mocks.results, data: [{ ...resultRow, date: pastDate }] };
    mocks.canManageAttendance = true;
    const date = host.querySelector<HTMLInputElement>("#hr-attendance-results-date");
    expect(date).not.toBeNull();
    await setInput(date!, pastDate);
    const correction = host.querySelector<HTMLButtonElement>("[data-correct-missing-checkout='result-lab-1']");
    expect(correction).not.toBeNull();
    expect(correction?.textContent).toContain("اعتماد انصراف مفقود");
    expect(host.textContent).toContain("تصحيح انصراف إداري — لا يغيّر البصمة الأصلية");
  });

  it("يرفض عرض الصفوف اليدوية التاريخية كمتابعة بصمة حالية", async () => {
    mocks.results = {
      data: [{ ...resultRow, id: "manual-old", source: "manual", checkInTime: "08:00", notes: "سجل يدوي قديم" }],
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(async () => undefined),
    };
    await render();

    expect(host.textContent).toContain("لا توجد نتائج حضور مشتقة لهذا التاريخ");
    expect(host.textContent).not.toContain("سجل يدوي قديم");
    expect(host.textContent).not.toContain("08:00");
  });

  it("لا يركب الواجهة الذكية القديمة أو محرر الوردية أو الراتب داخل وجهة المتابعة", async () => {
    const source = await import("node:fs/promises").then(({ readFile }) => readFile("client/src/components/hr/workspace/HRAttendanceWorkspace.tsx", "utf8"));
    for (const forbidden of ["HRSmartAttendance", "HRShifts", "SmartAttendanceSalary", "attendance.admin.overview.useQuery"]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
    expect(source).toContain("trpc.hr.attendance.list.useQuery");
    expect(source).toContain("trpc.attendance.admin.punches.useQuery");
  });
});
