import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DayResult } from "../shared/attendance/engine/day";
import type { AdministrativeAttendanceDay } from "../shared/attendance/fullDayApproval";
import type { HrPayrollRecord } from "../drizzle/schema";
import {
  buildPayrollAttendanceEvidence,
  finalizePayrollAttendanceEvidence,
} from "./payrollAttendanceDeductions";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  reads: [] as string[],
  compute: vi.fn(),
  settings: vi.fn(),
  today: "2026-10-26",
}));
const table = (name: string) =>
  new Proxy(
    { tableName: name },
    {
      get(target, property) {
        return property === "tableName"
          ? target.tableName
          : `${name}.${String(property)}`;
      },
    }
  );
const tables = {
  stores: table("stores"),
  hrPayroll: table("hrPayroll"),
  hrEmployees: table("hrEmployees"),
  hrShifts: table("hrShifts"),
};
vi.mock("./db", () => ({
  schema: tables,
  db: {
    select: () => {
      let source = "";
      let condition: any;
      let limit = Infinity;
      const matches = (row: Record<string, unknown>, clause: any): boolean => {
        if (!clause) return true;
        if (clause.type === "and")
          return clause.values.every((item: any) => matches(row, item));
        if (clause.type === "or")
          return clause.values.some((item: any) => matches(row, item));
        const field = clause.field.split(".").at(-1);
        if (clause.type === "in") return clause.value.includes(row[field]);
        return row[field] === clause.value;
      };
      const resolve = () =>
        (mocks.rows[source] ?? [])
          .filter(row => matches(row, condition))
          .slice(0, limit);
      const chain: any = {
        from: (target: any) => {
          source = target.tableName;
          mocks.reads.push(source);
          return chain;
        },
        where: (next: any) => {
          condition = next;
          return chain;
        },
        limit: (value: number) => {
          limit = value;
          return chain;
        },
        orderBy: () => chain,
        then: (yes: any, no: any) => Promise.resolve(resolve()).then(yes, no),
      };
      return chain;
    },
  },
}));
vi.mock("drizzle-orm", () => ({
  eq: (field: string, value: unknown) => ({ type: "eq", field, value }),
  and: (...values: unknown[]) => ({ type: "and", values }),
  or: (...values: unknown[]) => ({ type: "or", values }),
  inArray: (field: string, value: unknown[]) => ({ type: "in", field, value }),
}));
vi.mock("./attendance/service", () => ({
  computeEmployeeRange: mocks.compute,
  getAttendanceSettings: mocks.settings,
  todayInBaghdad: () => mocks.today,
}));
const {
  attendanceDayForPayrollReport,
  buildHrPayrollAttendanceReport,
  payrollForAttendanceReport,
  payrollReportCurrency,
  summarizeAttendanceDays,
} = await import("./hrPayrollAttendanceReport");

function payroll(extra: Partial<HrPayrollRecord> = {}): HrPayrollRecord {
  return {
    id: "synthetic-payroll",
    storeId: "synthetic-a",
    employeeId: "synthetic-employee",
    month: 10,
    year: 2026,
    baseSalary: 300000,
    overtimePay: 1000,
    bonuses: 2000,
    deductions: 10000,
    advancesDeducted: 5000,
    netSalary: 288000,
    currency: "IQD",
    status: "draft",
    paidAt: null,
    paidBy: null,
    paymentMethod: null,
    paymentReference: null,
    cashTransactionId: "must-not-export-cash",
    journalEntryId: "must-not-export-journal",
    bonusNotes: null,
    deductionNotes: null,
    notes: "must-not-export-private-note",
    calculationSnapshot: null,
    createdAt: new Date("2026-10-24T00:00:00Z"),
    updatedAt: new Date("2026-10-24T00:00:00Z"),
    ...extra,
  };
}
function day(extra: Partial<DayResult> = {}): DayResult {
  return {
    date: "2026-10-24",
    status: "present",
    leaveType: null,
    scheduledStart: null,
    scheduledEnd: null,
    scheduledMinutes: 480,
    firstIn: Date.parse("2026-10-24T06:00:00Z"),
    lastOut: Date.parse("2026-10-24T14:00:00Z"),
    workedMinutes: 480,
    lateMinutes: 0,
    rawLateMinutes: 0,
    halfDayAbsence: false,
    earlyLeaveMinutes: 0,
    outsideMinutes: 0,
    overtimeMinutes: 0,
    isWorkingDay: true,
    ...extra,
  };
}
function employee(
  id = "synthetic-employee",
  storeId = "synthetic-a",
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    storeId,
    name: "موظف صناعي للاختبار",
    salaryCurrency: "IQD",
    status: "active",
    isArchived: false,
    shiftId: null,
    hireDate: "2026-10-01",
    endDate: null,
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reads = [];
  mocks.today = "2026-10-26";
  mocks.rows = {
    stores: [{ id: "synthetic-a", name: "متجر صناعي" }],
    hrPayroll: [payroll()],
    hrEmployees: [employee()],
  };
  mocks.settings.mockResolvedValue({ trackingStartDate: "2026-10-01" });
  mocks.compute.mockResolvedValue({
    days: [day()],
    punches: [],
    leaveDays: new Map(),
    appliedCorrections: new Map(),
  });
});

describe("fresh combined attendance + stored payroll report", () => {
  it("reads stored salary without recalculating it, excludes financial and private fields, and does not mutate any row", async () => {
    const report = await buildHrPayrollAttendanceReport(
      "synthetic-a",
      { month: 10, year: 2026 },
      Date.parse("2026-10-26T00:00:00Z")
    );
    expect(report.employees[0].payroll?.net).toBe(288000);
    expect(report.generatedAt).toBe("2026-10-26T00:00:00.000Z");
    expect(report.period.throughDate).toBe("2026-10-26");
    expect(report.employees[0].payroll?.updatedAt).toBe(
      "2026-10-24T00:00:00.000Z"
    );
    expect(report.totalsByCurrency).toEqual([
      { currency: "IQD", net: 288000, employeeCount: 1 },
    ]);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(
      /must-not-export|journalEntry|cashTransaction|private-note|phone|passkey|selfie/
    );
    expect(mocks.rows.hrPayroll[0].netSalary).toBe(288000);
    expect(mocks.compute).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: "synthetic-a",
        from: "2026-10-01",
        to: "2026-10-26",
      })
    );
  });

  it("includes only the current tenant and keeps USD/IQD totals separate without a conversion or aggregate total", async () => {
    mocks.rows.hrPayroll.push(
      payroll({
        id: "usd-payroll",
        employeeId: "usd-employee",
        currency: "USD",
        netSalary: 250,
      })
    );
    mocks.rows.hrPayroll.push(
      payroll({
        id: "foreign",
        employeeId: "foreign-employee",
        storeId: "synthetic-b",
        netSalary: 9000000,
      })
    );
    mocks.rows.hrEmployees.push(
      employee("usd-employee", "synthetic-a", { salaryCurrency: "USD" }),
      employee("foreign-employee", "synthetic-b")
    );
    const report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    expect(report.employees).toHaveLength(2);
    expect(report.totalsByCurrency).toEqual([
      { currency: "IQD", net: 288000, employeeCount: 1 },
      { currency: "USD", net: 250, employeeCount: 1 },
    ]);
    expect(JSON.stringify(report)).not.toContain("9000000");
  });

  it("returns no invented salary when no payroll exists, and preserves locked payroll exactly", async () => {
    mocks.rows.hrPayroll = [];
    let report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    expect(report.employees[0].payroll).toBeNull();
    expect(report.totalsByCurrency).toEqual([]);
    mocks.rows.hrPayroll = [
      payroll({ status: "paid", paidAt: new Date("2026-10-25T12:00:00Z") }),
    ];
    report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    expect(report.employees[0].payroll).toMatchObject({
      status: "paid",
      locked: true,
      net: 288000,
    });
  });

  it("rejects duplicate month rows, missing employees, more than 50 employees, and foreign employee selection rather than truncating or guessing", async () => {
    mocks.rows.hrPayroll.push(payroll({ id: "duplicate" }));
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    mocks.rows.hrPayroll = [payroll({ employeeId: "missing" })];
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    mocks.rows.hrPayroll = [];
    mocks.rows.hrEmployees = Array.from({ length: 51 }, (_, i) =>
      employee(`employee-${i}`)
    );
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", {
        month: 10,
        year: 2026,
        employeeId: "foreign",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects a future month and attendance failure without old cached fallback", async () => {
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", { month: 11, year: 2026 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    mocks.compute.mockRejectedValueOnce(new Error("fresh source unavailable"));
    await expect(
      buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 })
    ).rejects.toThrow("fresh source unavailable");
  });

  it("exports an applied correction as an administrative overlay, not a biometric punch, and leaves the stored salary untouched", async () => {
    const completed = day();
    mocks.compute.mockResolvedValueOnce({
      days: [completed],
      punches: [],
      leaveDays: new Map(),
      appliedCorrections: new Map([
        [
          completed.date,
          {
            approvedCheckoutAt: completed.lastOut,
            approvedAt: Date.parse("2026-10-25T06:00:00Z"),
            approvedByUserId: "private-technical-id",
            reason: "وقت انصراف فعلي موثق",
          },
        ],
      ]),
    });
    const report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    expect(report.employees[0].attendance.days[0].correction).toMatchObject({
      source: "admin_correction",
      correctedAt: "2026-10-25T06:00:00.000Z",
      reason: "وقت انصراف فعلي موثق",
    });
    expect(report.employees[0].payroll?.net).toBe(288000);
    expect(JSON.stringify(report)).not.toMatch(
      /private-technical-id|biometric.*accepted/
    );
    expect(
      attendanceDayForPayrollReport(day({ halfDayAbsence: true })).status
    ).toBe("نصف يوم بسبب التأخير");
  });

  it("refuses invalid or imprecise amounts/currencies without zero substitution", () => {
    for (const value of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() =>
        payrollForAttendanceReport(payroll({ netSalary: value }))
      ).toThrow();
    expect(() =>
      payrollForAttendanceReport(payroll({ netSalary: null as any }))
    ).toThrow();
    expect(() => payrollReportCurrency("EUR")).toThrow();
    expect(() =>
      payrollForAttendanceReport(payroll({ updatedAt: new Date(NaN) }))
    ).toThrow();
  });

  it("labels the next calendar day of a night shift and keeps incomplete/missing time unknown rather than zero work", () => {
    const night = attendanceDayForPayrollReport(
      day({
        firstIn: Date.parse("2026-10-24T19:00:00Z"),
        lastOut: Date.parse("2026-10-24T23:00:00Z"),
      })
    );
    expect(night.checkInTime).toBe("22:00");
    expect(night.checkOutTime).toBe("02:00 (2026-10-25)");
    const missing = attendanceDayForPayrollReport(
      day({ status: "missing_out", lastOut: null, workedMinutes: 0 })
    );
    expect(missing).toMatchObject({
      checkOutTime: null,
      workedMinutes: null,
      earlyLeaveMinutes: null,
      overtimeMinutes: null,
      missingCheckout: true,
    });
    const summary = summarizeAttendanceDays([
      day({ status: "absent", firstIn: null, lastOut: null, workedMinutes: 0 }),
      day({ status: "missing_out", lastOut: null, workedMinutes: 0 }),
    ]);
    expect(summary).toMatchObject({
      presentDays: 1,
      absentDays: 1,
      missingCheckoutDays: 1,
      workedMinutes: 0,
    });
  });

  it("reports a fresh missing checkout as review-pending with no invented half-day, early-leave, or overtime component", async () => {
    mocks.settings.mockResolvedValue({
      trackingStartDate: "2026-10-01",
      graceMinutes: 10,
      lateCountMode: "after_grace",
      halfDayLateMinutes: 240,
    });
    mocks.compute.mockResolvedValueOnce({
      days: [day({
        status: "missing_out",
        lastOut: null,
        workedMinutes: 0,
        rawLateMinutes: 31,
        lateMinutes: 21,
        earlyLeaveMinutes: 40,
        overtimeMinutes: 50,
      })],
      punches: [],
      leaveDays: new Map(),
      appliedCorrections: new Map(),
    });

    const report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    const deduction = report.employees[0].attendance.days[0].deduction;
    expect(deduction).toMatchObject({
      verification: "current_rules_estimate",
      policyVersion: "missing_out_review_v2",
      historical: false,
      provisional: true,
      review: { required: true, reason: "missing_checkout" },
      absence: { units: 0 },
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
    });
    expect(deduction?.reason).toContain("انصراف غير مسجل — يحتاج معالجة");
  });

  it("reports a valid locked v1 proof as historical money rather than recomputing it under the new policy", async () => {
    const dates = Array.from({ length: 26 }, (_, index) =>
      `2026-10-${String(index + 1).padStart(2, "0")}`
    );
    const current = finalizePayrollAttendanceEvidence(buildPayrollAttendanceEvidence({
      baseSalary: 300_000,
      currency: "IQD",
      settings: { graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240 },
      shift: null,
      days: dates.map(date => day({ date })),
      leaveDays: new Map(),
    }), {
      from: "2026-10-01",
      throughDate: "2026-10-26",
      hasLegacyAttendance: false,
      expectedMonthly: { absence: 0, late: 0, earlyLeave: 0 },
    })!;
    const legacy = structuredClone(current) as any;
    legacy.version = 1;
    delete legacy.policyVersion;
    delete legacy.review;
    const historicalDay = legacy.days.find((item: any) => item.date === "2026-10-24");
    historicalDay.absenceUnits = 0.5;
    historicalDay.absenceWeight = 5_000;
    historicalDay.components = { absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 };
    historicalDay.absenceReason = "سجل تاريخي قديم: انصراف مفقود حُوّل آنذاك إلى نصف يوم.";
    historicalDay.reason = historicalDay.absenceReason;
    for (const item of legacy.days) {
      delete item.classification;
      delete item.halfDayAbsence;
      delete item.pendingReview;
      delete item.reviewReason;
    }
    legacy.monthly = { absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 };
    mocks.rows.hrPayroll = [payroll({
      status: "confirmed",
      calculationSnapshot: {
        version: 1,
        baseSalary: 300_000,
        overtimePay: 1_000,
        bonuses: 2_000,
        deductions: 5_000,
        advancesDeducted: 5_000,
        netSalary: 293_000,
        currency: "IQD",
        bonusNotes: null,
        deductionNotes: null,
        preserveHumanCalculationNotes: false,
        attendanceDeductionEvidence: legacy,
      },
      deductions: 5_000,
      netSalary: 293_000,
    })];
    mocks.compute.mockResolvedValueOnce({
      days: [day({ status: "missing_out", lastOut: null, workedMinutes: 0 })],
      punches: [],
      leaveDays: new Map(),
      appliedCorrections: new Map(),
    });

    const report = await buildHrPayrollAttendanceReport("synthetic-a", {
      month: 10,
      year: 2026,
    });
    const deduction = report.employees[0].attendance.days[0].deduction;
    expect(deduction).toMatchObject({
      verification: "verified_snapshot",
      basis: "saved_snapshot",
      policyVersion: "legacy_missing_out_half_day_v1",
      historical: true,
      review: { required: false, reason: null },
      components: { absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 },
    });
    expect(deduction?.reason).toContain("دليل مالي تاريخي محفوظ");
    expect(report.employees[0].payroll?.deductions).toBe(5_000);
  });

  it("reports actual Nov3/Nov5 grace with raw37/grace10/engine27/deduction0, no invented IN/OUT and guarded checkout", async () => {
    mocks.today = "2026-11-06";
    mocks.rows.hrPayroll = [];
    mocks.rows.hrEmployees = [employee("synthetic-employee", "synthetic-a", {
      baseSalary: 300_000, shiftId: "synthetic-shift", hireDate: "2026-11-01",
    })];
    mocks.rows.hrShifts = [{ id: "synthetic-shift", storeId: "synthetic-a", allowedDelayMinutes: 10,
      absentDeductionDays: "1", lateDeductionPerMinute: 84, earlyLeaveDeductionPerMinute: 50 }];
    mocks.settings.mockResolvedValue({ trackingStartDate: "2026-11-01", graceMinutes: 10,
      lateCountMode: "after_grace", halfDayLateMinutes: 240 });
    const grace = { id: "synthetic-initial", reason: "سماح أول أيام العمل 1–5 نوفمبر",
      approvedAt: Date.parse("2026-11-06T01:15:02.000Z") };
    const raw: AdministrativeAttendanceDay[] = [
      { ...day({ date: "2026-11-03", status: "absent", firstIn: null, lastOut: null, workedMinutes: 0 }), administrativeInitialGrace: grace },
      { ...day({ date: "2026-11-05", status: "missing_out", firstIn: Date.parse("2026-11-05T06:37:00Z"),
        lastOut: null, workedMinutes: 0, rawLateMinutes: 37, lateMinutes: 27 }), administrativeInitialGrace: grace },
    ];
    const before = structuredClone(raw);
    mocks.compute.mockResolvedValue({ days: raw, punches: [], leaveDays: new Map(), appliedCorrections: new Map() });
    const report = await buildHrPayrollAttendanceReport("synthetic-a", { month: 11, year: 2026 }, grace.approvedAt);
    const result = report.employees[0];
    expect(result.payroll).toBeNull();
    expect(result.storeOvertimePayPolicy).toBeUndefined();
    expect(result.attendance.summary).toMatchObject({ presentDays: 1, absentDays: 0, administrativelyExcusedDays: 1,
      rawLateMinutes: 37, engineLateMinutes: 27, lateMinutes: 0, earlyLeaveMinutes: 0,
      workedMinutes: 0, overtimeMinutes: 0, missingCheckoutDays: 1 });
    expect(result.attendance.days[0]).toMatchObject({ status: "سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور",
      checkInTime: null, checkOutTime: null, workedMinutes: null, overtimeMinutes: null,
      deduction: { absence: { units: 0 }, components: { absence: 0, late: 0, earlyLeave: 0, total: 0 }, review: { required: false } } });
    expect(result.attendance.days[1]).toMatchObject({ checkOutTime: null, workedMinutes: null, overtimeMinutes: null,
      earlyLeaveMinutes: null, missingCheckout: true, rawLateMinutes: 37, lateMinutes: 27,
      deduction: { verification: "current_rules_estimate", late: { rawMinutes: 37, graceMinutes: 10,
        engineChargeableMinutes: 27, chargeableMinutes: 0 }, totalAmount: 0,
        monthlyComponentTotals: { absence: 0, late: 0, earlyLeave: 0 }, review: { required: true, reason: "missing_checkout" } } });
    expect(result.attendance.days[1].deduction?.reason).toContain(grace.reason);
    expect(report.totalsByCurrency).toEqual([]);
    expect(raw).toEqual(before);
    expect(mocks.reads).toEqual(["stores", "hrPayroll", "hrEmployees", "hrShifts"]);
  });

  it("only shows saved overtime policy for locked payroll and never recomputes its stored wage", async () => {
    const policy = { enabled: false, effectiveFrom: "2026-11-06" };
    mocks.rows.hrPayroll = [payroll({ status: "paid", overtimePay: 1_000,
      calculationSnapshot: { version: 1, storeOvertimePayPolicy: policy } as any })];
    const before = structuredClone(mocks.rows.hrPayroll);
    const report = await buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 });
    expect(report.employees[0].storeOvertimePayPolicy).toEqual(policy);
    expect(report.employees[0].payroll).toMatchObject({ locked: true, overtime: 1_000, net: 288_000 });
    expect(mocks.rows.hrPayroll).toEqual(before);
    mocks.rows.hrPayroll = [payroll({ status: "confirmed", calculationSnapshot: { version: 1 } as any })];
    const old = await buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 });
    expect(old.employees[0].storeOvertimePayPolicy).toBeUndefined();
    mocks.rows.hrPayroll = [payroll({ calculationSnapshot: { version: 1, storeOvertimePayPolicy: { ...policy, storeId: "private" } } as any })];
    await expect(buildHrPayrollAttendanceReport("synthetic-a", { month: 10, year: 2026 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
