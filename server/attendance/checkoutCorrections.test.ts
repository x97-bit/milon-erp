import { beforeEach, describe, expect, it, vi } from "vitest";
import { attendanceCheckoutCorrections } from "../../drizzle/attendanceCorrectionsSchema";
import { zonedToUtc } from "../../shared/attendance/engine/time";

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  selectRows: [] as Row[][],
  inserted: [] as Array<{ table: unknown; values: Row }>,
  transaction: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  accountingOpen: vi.fn(async () => undefined),
  nowToday: "2026-10-09",
}));

const table = (name: string, fields: string[]) =>
  Object.assign(
    Object.fromEntries(fields.map(field => [field, `${name}.${field}`])),
    { __tableName: name }
  );
const schema = {
  stores: table("stores", ["id"]),
  hrEmployees: table("hrEmployees", ["id", "storeId", "isArchived", "status"]),
  hrShifts: table("hrShifts", ["id", "storeId", "isActive"]),
  hrShiftDays: table("hrShiftDays", ["shiftId", "dayOfWeek"]),
  attendancePunches: table("attendancePunches", [
    "id",
    "storeId",
    "employeeId",
    "workDate",
    "status",
    "serverTime",
  ]),
  hrPayroll: table("hrPayroll", [
    "id",
    "storeId",
    "employeeId",
    "year",
    "month",
    "status",
  ]),
};

function selectChain(): any {
  const chain: any = {};
  const resolve = () => mocks.selectRows.shift() ?? [];
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => chain);
  chain.then = (
    ok: (value: Row[]) => unknown,
    fail?: (error: unknown) => unknown
  ) => Promise.resolve(resolve()).then(ok, fail);
  return chain;
}

vi.mock("../db", () => ({
  db: {
    transaction: mocks.transaction,
  },
  schema,
}));
vi.mock("drizzle-orm", () => ({
  and: (...args: unknown[]) => args,
  asc: vi.fn(),
  eq: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
}));
vi.mock("../accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: mocks.accountingOpen,
}));
vi.mock("./service", () => ({
  ATTENDANCE_TZ: "Asia/Baghdad",
  dayRules: () => ({
    timezone: "Asia/Baghdad",
    weekendDays: [5],
    graceMinutes: 10,
    lateCountMode: "after_grace",
    halfDayLateMinutes: 240,
    earlyLeaveGraceMinutes: 5,
    overtimeMinMinutes: 30,
    missingOutAfterHours: 4,
  }),
  getAttendanceSettings: vi.fn(async () => ({
    trackingStartDate: "2026-01-01",
    missingOutAfterHours: 4,
  })),
  isEmployeeActive: (employee: Row | null) =>
    Boolean(employee && !employee.isArchived && employee.status === "active"),
  isValidAttendanceDate: (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value),
  shiftDefFor: () => ({
    startTime: "08:00",
    endTime: "16:00",
    breakMinutes: 0,
    weekendDays: [5],
  }),
  todayInBaghdad: () => mocks.nowToday,
}));

const { createMissingCheckoutCorrection } =
  await import("./checkoutCorrections");

const TZ = "Asia/Baghdad";
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const baseEmployee = {
  id: "employee-a",
  storeId: "store-a",
  isArchived: false,
  status: "active",
  hireDate: "2026-01-01",
  endDate: null,
  shiftId: "shift-a",
};
const baseShift = {
  id: "shift-a",
  storeId: "store-a",
  isActive: true,
  startTime: "08:00",
  endTime: "16:00",
  breakDurationMinutes: 0,
};
const baseInput = {
  employeeId: "employee-a",
  date: "2026-10-07",
  checkOutTime: "16:30",
  reason: "عطل موثق في جهاز البصمة",
};

function queueForApproval(payrollRows: Row[] = [], correctionRows: Row[] = []) {
  mocks.selectRows = [
    [{ id: "store-a" }], // store lock
    [baseEmployee], // employee lock
    [baseShift], // shift lock
    [], // shift-day rows
    [
      {
        id: "in-final",
        storeId: "store-a",
        employeeId: "employee-a",
        workDate: "2026-10-07",
        status: "accepted",
        kind: "in",
        serverTime: at("2026-10-07", "09:00"),
      },
    ], // raw accepted history lock
    payrollRows, // all employee/month payroll rows lock, including draft
    correctionRows, // daily correction uniqueness check
  ];
}

describe("missing checkout correction persistence transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inserted = [];
    mocks.select.mockImplementation(() => selectChain());
    mocks.insert.mockImplementation((target: unknown) => ({
      values: vi.fn(async (values: Row) => {
        mocks.inserted.push({ table: target, values });
      }),
    }));
    const tx = { select: mocks.select, insert: mocks.insert };
    mocks.transaction.mockImplementation(
      async (callback: (executor: typeof tx) => unknown) => callback(tx)
    );
  });

  it("persists one auditable overlay decision under locks without writing raw punches", async () => {
    queueForApproval();
    const result = await createMissingCheckoutCorrection({
      storeId: "store-a",
      approvedByUserId: "manager-a",
      input: baseInput,
      nowMs: at("2026-10-09", "12:00"),
    });

    expect(result).toMatchObject({
      employeeId: "employee-a",
      workDate: "2026-10-07",
      approvedCheckoutAt: at("2026-10-07", "16:30"),
    });
    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0]?.table).toBe(attendanceCheckoutCorrections);
    expect(mocks.inserted[0]?.values).toMatchObject({
      storeId: "store-a",
      employeeId: "employee-a",
      workDate: "2026-10-07",
      acceptedLastInPunchId: "in-final",
      approvedByUserId: "manager-a",
      reason: baseInput.reason,
    });
    const snapshot = JSON.parse(
      String(mocks.inserted[0]?.values.originalStateJson)
    );
    expect(snapshot).toMatchObject({
      acceptedInAnchor: {
        id: "in-final",
        serverTime: at("2026-10-07", "09:00"),
      },
    });
    const snapshotKeys = [
      ...Object.keys(snapshot),
      ...Object.values(snapshot).flatMap(value =>
        value && typeof value === "object" ? Object.keys(value as Row) : []
      ),
    ];
    const forbiddenKeys = new Set([
      "selfieKey",
      "challengeKey",
      "faceResult",
      "faceDistance",
      "deviceId",
      "userAgent",
      "ip",
      "lat",
      "lng",
    ]);
    expect(snapshotKeys.some(key => forbiddenKeys.has(key))).toBe(false);
    // The service has no update/insert/delete method for attendancePunches: its only raw access
    // is the SELECT ... FOR UPDATE represented by the fifth locked select in this fixture.
    expect(mocks.insert.mock.calls.map(call => call[0])).toEqual([
      attendanceCheckoutCorrections,
    ]);
    expect(mocks.accountingOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: "store-a",
        effectiveDate: "2026-10-07",
      })
    );
  });

  it("locks and rejects a finalized payroll before the correction uniqueness check or any insert", async () => {
    queueForApproval([{ id: "payroll-a", status: "confirmed" }]);
    await expect(
      createMissingCheckoutCorrection({
        storeId: "store-a",
        approvedByUserId: "manager-a",
        input: baseInput,
        nowMs: at("2026-10-09", "12:00"),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.inserted).toEqual([]);
    // The correction-row query is after the all-status payroll lock; it cannot race a draft -> confirmed transition.
    expect(mocks.select).toHaveBeenCalledTimes(6);
  });

  it("denies a duplicate immutable daily decision without any second insert", async () => {
    queueForApproval([], [{ id: "existing-correction" }]);
    await expect(
      createMissingCheckoutCorrection({
        storeId: "store-a",
        approvedByUserId: "manager-a",
        input: baseInput,
        nowMs: at("2026-10-09", "12:00"),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.inserted).toEqual([]);
  });
});
