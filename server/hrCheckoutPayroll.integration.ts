/**
 * Manager-approved missing checkout + draft payroll refresh on the dedicated local MySQL test DB.
 *
 * Real: MySQL/Drizzle transactions, attendanceRouter/hrRouter callers, correction overlay,
 * Dawam attendance calculation, payroll generation, and report query.
 * Mocked: nothing. Fixtures are synthetic and this suite never writes biometric media, locations,
 * cash, journals, or accepted OUT punches.
 *
 * Prerequisite: parent integration must export attendanceCheckoutCorrections from drizzle/schema
 * and apply the reviewed additive migration on milon_hr_backport_20261026_test before this suite runs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const REQUIRED_DATABASE = "milon_hr_backport_20261026_test";
const enabled = process.env.RUN_LOCAL_HR_CHECKOUT_PAYROLL_TEST === "1";

// This guard must remain before every dynamic server/db/service/router import.
if (enabled) {
  const databaseUrl = assertDatabaseIntegrationEnvironment();
  const target = new URL(databaseUrl);
  const databaseName = decodeURIComponent(target.pathname).replace(/^\/+|\/+$/g, "");
  if (
    target.hostname !== "127.0.0.1"
    || target.port !== "3307"
    || databaseName !== REQUIRED_DATABASE
  ) {
    throw new Error(`HR checkout/payroll integration requires 127.0.0.1:3307/${REQUIRED_DATABASE}.`);
  }
}

type DbModule = typeof import("./db");
type AttendanceRouter = typeof import("./attendanceRouter")["attendanceRouter"];
type HrRouter = typeof import("./hrRouter")["hrRouter"];
type BusinessDateModule = typeof import("../shared/businessDate");
type SafeSqlDiagnostic = typeof import("./hrSqlAcceptance.helpers")["safeSqlDiagnostic"];

type FixtureEmployee = {
  id: string;
  label: string;
};

type PayrollSnapshot = {
  id: string;
  status: string;
  baseSalary: number;
  overtimePay: number;
  bonuses: number;
  deductions: number;
  advancesDeducted: number;
  netSalary: number;
  currency: string;
  paidAt: Date | null;
};

const FIXTURE_PREFIX = "HRCP";
const atBaghdad = (date: string, time: string) => Date.parse(`${date}T${time}:00+03:00`);

(enabled ? describe : describe.skip)("HR checkout correction and payroll refresh on isolated MySQL", () => {
  let db: DbModule["db"];
  let schema: DbModule["schema"];
  let attendanceRouter: AttendanceRouter;
  let hrRouter: HrRouter;
  let businessDate: BusinessDateModule["businessDate"];
  let addBusinessDays: BusinessDateModule["addBusinessDays"];
  let safeSqlDiagnostic: SafeSqlDiagnostic;
  let hrFinancialSchema: typeof import("../drizzle/rem24hr");

  const suffix = nanoid(10);
  const storeA = `${FIXTURE_PREFIX}-store-a-${suffix}`;
  const storeB = `${FIXTURE_PREFIX}-store-b-${suffix}`;
  const managerA = `${FIXTURE_PREFIX}-manager-a-${suffix}`;
  const managerB = `${FIXTURE_PREFIX}-manager-b-${suffix}`;
  const shiftDay = `${FIXTURE_PREFIX}-shift-day-${suffix}`;
  const shiftNight = `${FIXTURE_PREFIX}-shift-night-${suffix}`;
  const advanceId = `${FIXTURE_PREFIX}-advance-${suffix}`;
  const employees: Record<string, FixtureEmployee> = {
    day: { id: `${FIXTURE_PREFIX}-employee-day-${suffix}`, label: "HR Fixture day correction" },
    night: { id: `${FIXTURE_PREFIX}-employee-night-${suffix}`, label: "HR Fixture night correction" },
    noIn: { id: `${FIXTURE_PREFIX}-employee-no-in-${suffix}`, label: "HR Fixture no IN" },
    closed: { id: `${FIXTURE_PREFIX}-employee-raw-out-${suffix}`, label: "HR Fixture raw OUT" },
    race: { id: `${FIXTURE_PREFIX}-employee-race-${suffix}`, label: "HR Fixture race" },
    payroll: { id: `${FIXTURE_PREFIX}-employee-payroll-${suffix}`, label: "HR Fixture payroll" },
    confirmed: { id: `${FIXTURE_PREFIX}-employee-confirmed-${suffix}`, label: "HR Fixture confirmed" },
    paid: { id: `${FIXTURE_PREFIX}-employee-paid-${suffix}`, label: "HR Fixture paid" },
  };
  const req = { socket: { remoteAddress: "127.0.0.1" } } as any;

  let dayDate = "";
  let nightDate = "";
  let noInDate = "";
  let closedDate = "";
  let raceDate = "";
  let payrollDate = "";
  let confirmedDate = "";
  let paidDate = "";
  let futureDate = "";
  let payrollMonth = 0;
  let payrollYear = 0;
  let originalPunchCount = 0;
  let originalPunchDigest = "";

  const adminContext = (userId: string, storeId: string) => ({
    req,
    res: {} as any,
    user: { userId, storeId, role: "store_admin", name: "HR Fixture manager" },
  });
  const attendanceAdmin = (userId = managerA, storeId = storeA) => attendanceRouter.createCaller(adminContext(userId, storeId));
  const hrAdmin = (userId = managerA, storeId = storeA) => hrRouter.createCaller(adminContext(userId, storeId));

  async function correctionRows(storeId = storeA, employeeId?: string) {
    return db.select().from(schema.attendanceCheckoutCorrections).where(and(
      eq(schema.attendanceCheckoutCorrections.storeId, storeId),
      employeeId ? eq(schema.attendanceCheckoutCorrections.employeeId, employeeId) : undefined,
    ));
  }

  async function attendanceRows(employeeId: string, date: string) {
    return db.select().from(schema.hrAttendance).where(and(
      eq(schema.hrAttendance.storeId, storeA),
      eq(schema.hrAttendance.employeeId, employeeId),
      eq(schema.hrAttendance.date, date),
    ));
  }

  async function rawPunchFingerprint() {
    const rows = await db.select({
      id: schema.attendancePunches.id,
      employeeId: schema.attendancePunches.employeeId,
      kind: schema.attendancePunches.kind,
      status: schema.attendancePunches.status,
      serverTime: schema.attendancePunches.serverTime,
      workDate: schema.attendancePunches.workDate,
    }).from(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeA));
    const canonical = rows.sort((a, b) => a.id.localeCompare(b.id));
    return {
      count: canonical.length,
      digest: createHash("sha256").update(JSON.stringify(canonical)).digest("hex"),
    };
  }

  async function payrollFor(employeeId: string) {
    const rows = await db.select().from(schema.hrPayroll).where(and(
      eq(schema.hrPayroll.storeId, storeA),
      eq(schema.hrPayroll.employeeId, employeeId),
      eq(schema.hrPayroll.month, payrollMonth),
      eq(schema.hrPayroll.year, payrollYear),
    ));
    expect(rows, "expected exactly one payroll row for the synthetic employee").toHaveLength(1);
    return rows[0];
  }

  function payrollSnapshot(row: Awaited<ReturnType<typeof payrollFor>>): PayrollSnapshot {
    return {
      id: row.id,
      status: row.status,
      baseSalary: row.baseSalary,
      overtimePay: row.overtimePay,
      bonuses: row.bonuses,
      deductions: row.deductions,
      advancesDeducted: row.advancesDeducted,
      netSalary: row.netSalary,
      currency: row.currency,
      paidAt: row.paidAt,
    };
  }

  async function expectTrpcRejection(operation: () => Promise<unknown>, code: TRPCError["code"]) {
    const result = await operation().then(
      () => ({ ok: true as const }),
      (error) => ({ ok: false as const, error }),
    );
    if (result.ok) throw new Error(`Expected ${code} rejection.`);
    if (!(result.error instanceof TRPCError)) {
      throw new Error(`Expected a tRPC rejection, received ${safeSqlDiagnostic(result.error)}.`);
    }
    expect(result.error.code).toBe(code);
  }

  async function expectNoDecisionOrProjectionWrite(params: {
    storeId?: string;
    employeeId: string;
    date: string;
    operation: () => Promise<unknown>;
    code: TRPCError["code"];
  }) {
    const scopedStore = params.storeId ?? storeA;
    const beforeCorrections = await correctionRows(scopedStore, params.employeeId);
    const beforeProjection = scopedStore === storeA
      ? await attendanceRows(params.employeeId, params.date)
      : [];
    await expectTrpcRejection(params.operation, params.code);
    expect(await correctionRows(scopedStore, params.employeeId)).toEqual(beforeCorrections);
    if (scopedStore === storeA) {
      expect(await attendanceRows(params.employeeId, params.date)).toEqual(beforeProjection);
    }
  }

  beforeAll(async () => {
    // Dynamic module loading begins only after the top-level isolated-DB gate.
    ({ db, schema } = await import("./db"));
    hrFinancialSchema = await import("../drizzle/rem24hr");
    ({ attendanceRouter } = await import("./attendanceRouter"));
    ({ hrRouter } = await import("./hrRouter"));
    ({ businessDate, addBusinessDays } = await import("../shared/businessDate"));
    ({ safeSqlDiagnostic } = await import("./hrSqlAcceptance.helpers"));

    const today = businessDate();
    // Use only one finished business month. This keeps the correction date and the
    // corresponding confirmed/paid payroll month identical even when the test runs
    // during the first days of a calendar month.
    const currentMonthStart = `${today.slice(0, 8)}01`;
    const completedMonthEnd = addBusinessDays(currentMonthStart, -1);
    dayDate = addBusinessDays(completedMonthEnd, -12);
    nightDate = addBusinessDays(completedMonthEnd, -11);
    noInDate = addBusinessDays(completedMonthEnd, -10);
    closedDate = addBusinessDays(completedMonthEnd, -9);
    raceDate = addBusinessDays(completedMonthEnd, -8);
    payrollDate = addBusinessDays(completedMonthEnd, -7);
    confirmedDate = addBusinessDays(completedMonthEnd, -6);
    paidDate = addBusinessDays(completedMonthEnd, -5);
    futureDate = addBusinessDays(today, 1);
    payrollYear = Number(payrollDate.slice(0, 4));
    payrollMonth = Number(payrollDate.slice(5, 7));
    const trackingStartDate = dayDate;
    const nowMs = Date.now();

    await db.insert(schema.stores).values([
      { id: storeA, name: "HR Fixture Store A", slug: `hrcp-a-${suffix}`, ownerOpenId: managerA } as any,
      { id: storeB, name: "HR Fixture Store B", slug: `hrcp-b-${suffix}`, ownerOpenId: managerB } as any,
    ]);
    await db.insert(schema.attendanceSettings).values([
      {
        storeId: storeA,
        enabled: true,
        locationName: "HR Fixture location A",
        lat: 33.3152,
        lng: 44.3661,
        radiusM: 100,
        maxAccuracyM: 50,
        faceMatchEnabled: false,
        faceMatchThreshold: 0.5,
        faceLiveness: false,
        graceMinutes: 0,
        lateCountMode: "after_grace",
        halfDayLateMinutes: 240,
        earlyLeaveGraceMinutes: 0,
        overtimeMinMinutes: 30,
        missingOutAfterHours: 4,
        weekendDays: [],
        trackingStartDate,
        updatedBy: managerA,
        createdAt: nowMs,
        updatedAt: nowMs,
      },
      {
        storeId: storeB,
        enabled: true,
        locationName: "HR Fixture location B",
        lat: 33.3152,
        lng: 44.3661,
        radiusM: 100,
        maxAccuracyM: 50,
        faceMatchEnabled: false,
        faceMatchThreshold: 0.5,
        faceLiveness: false,
        graceMinutes: 0,
        lateCountMode: "after_grace",
        halfDayLateMinutes: 240,
        earlyLeaveGraceMinutes: 0,
        overtimeMinMinutes: 30,
        missingOutAfterHours: 4,
        weekendDays: [],
        trackingStartDate,
        updatedBy: managerB,
        createdAt: nowMs,
        updatedAt: nowMs,
      },
    ] as any);
    await db.insert(schema.hrShifts).values([
      {
        id: shiftDay,
        storeId: storeA,
        name: "HR Fixture day shift",
        startTime: "09:00",
        endTime: "17:00",
        allowedDelayMinutes: 0,
        breakDurationMinutes: 0,
        lateDeductionPerMinute: 0,
        earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "1",
        officialHours: "8",
        overtimePricePerHour: 0,
        isActive: true,
      },
      {
        id: shiftNight,
        storeId: storeA,
        name: "HR Fixture night shift",
        startTime: "22:00",
        endTime: "06:00",
        allowedDelayMinutes: 0,
        breakDurationMinutes: 0,
        lateDeductionPerMinute: 0,
        earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "1",
        officialHours: "8",
        overtimePricePerHour: 0,
        isActive: true,
      },
    ] as any);
    await db.insert(schema.hrShiftDays).values([
      ...Array.from({ length: 7 }, (_, dayOfWeek) => ({ id: `${FIXTURE_PREFIX}-day-${dayOfWeek}-${suffix}`, shiftId: shiftDay, dayOfWeek, isWorkDay: true })),
      ...Array.from({ length: 7 }, (_, dayOfWeek) => ({ id: `${FIXTURE_PREFIX}-night-${dayOfWeek}-${suffix}`, shiftId: shiftNight, dayOfWeek, isWorkDay: true })),
    ] as any);
    await db.insert(schema.hrEmployees).values(Object.values(employees).map((employee) => ({
      id: employee.id,
      storeId: storeA,
      name: employee.label,
      hireDate: trackingStartDate,
      shiftId: employee.id === employees.night.id ? shiftNight : shiftDay,
      baseSalary: 600_000,
      salaryCurrency: "IQD",
      status: "active",
      isArchived: false,
    })) as any);

    const acceptedIn = (employeeId: string, date: string, time: string) => ({
      id: `${FIXTURE_PREFIX}-punch-${employeeId.slice(-8)}-${date}-${time.replace(":", "")}`,
      storeId: storeA,
      employeeId,
      kind: "in",
      status: "accepted",
      serverTime: atBaghdad(date, time),
      workDate: date,
      withinFence: true,
      createdAt: nowMs,
    });
    const acceptedOut = (employeeId: string, date: string, time: string) => ({
      id: `${FIXTURE_PREFIX}-punch-${employeeId.slice(-8)}-${date}-${time.replace(":", "")}`,
      storeId: storeA,
      employeeId,
      kind: "out",
      status: "accepted",
      serverTime: atBaghdad(date, time),
      workDate: date,
      withinFence: true,
      createdAt: nowMs,
    });
    await db.insert(schema.attendancePunches).values([
      acceptedIn(employees.day.id, dayDate, "09:00"),
      acceptedIn(employees.night.id, nightDate, "22:00"),
      acceptedIn(employees.closed.id, closedDate, "09:00"),
      acceptedOut(employees.closed.id, closedDate, "17:00"),
      acceptedIn(employees.race.id, raceDate, "09:00"),
      acceptedIn(employees.payroll.id, payrollDate, "09:00"),
      acceptedIn(employees.confirmed.id, confirmedDate, "09:00"),
      acceptedIn(employees.paid.id, paidDate, "09:00"),
    ] as any);
    await db.insert(schema.hrAdvances).values({
      id: advanceId,
      storeId: storeA,
      employeeId: employees.payroll.id,
      amount: 10_001,
      currency: "IQD",
      requestDate: payrollDate,
      reason: "HR Fixture approved advance",
      status: "approved",
      approvedBy: managerA,
      approvedAt: new Date(nowMs),
      numberOfInstallments: 1,
      monthlyInstallment: 10_001,
      totalPaid: 0,
      remainingAmount: 10_001,
    } as any);

    const raw = await rawPunchFingerprint();
    originalPunchCount = raw.count;
    originalPunchDigest = raw.digest;
  });

  afterAll(async () => {
    if (!db) return;
    const employeeIds = Object.values(employees).map((employee) => employee.id);
    try {
      // Delete only this run's IDs/scopes and remove children before their fixture parents.
      await db.delete(schema.auditLog).where(inArray(schema.auditLog.storeId, [storeA, storeB]));
      await db.delete(schema.attendanceCheckoutCorrections).where(inArray(schema.attendanceCheckoutCorrections.storeId, [storeA, storeB]));
      await db.delete(schema.hrAttendance).where(and(
        eq(schema.hrAttendance.storeId, storeA),
        inArray(schema.hrAttendance.employeeId, employeeIds),
      ));
      await db.delete(schema.attendancePunches).where(and(
        eq(schema.attendancePunches.storeId, storeA),
        inArray(schema.attendancePunches.employeeId, employeeIds),
      ));
      await db.delete(hrFinancialSchema.hrPayrollRecoveries).where(eq(hrFinancialSchema.hrPayrollRecoveries.storeId, storeA));
      await db.delete(hrFinancialSchema.hrAdvanceFunding).where(and(
        eq(hrFinancialSchema.hrAdvanceFunding.storeId, storeA),
        eq(hrFinancialSchema.hrAdvanceFunding.advanceId, advanceId),
      ));
      await db.delete(schema.hrAdvances).where(and(
        eq(schema.hrAdvances.storeId, storeA),
        eq(schema.hrAdvances.id, advanceId),
      ));
      await db.delete(schema.hrPayroll).where(and(
        eq(schema.hrPayroll.storeId, storeA),
        inArray(schema.hrPayroll.employeeId, employeeIds),
        eq(schema.hrPayroll.month, payrollMonth),
        eq(schema.hrPayroll.year, payrollYear),
      ));
      await db.delete(schema.hrShiftDays).where(inArray(schema.hrShiftDays.shiftId, [shiftDay, shiftNight]));
      await db.delete(schema.hrEmployees).where(and(
        eq(schema.hrEmployees.storeId, storeA),
        inArray(schema.hrEmployees.id, employeeIds),
      ));
      await db.delete(schema.hrShifts).where(and(eq(schema.hrShifts.storeId, storeA), inArray(schema.hrShifts.id, [shiftDay, shiftNight])));
      await db.delete(schema.attendanceSettings).where(inArray(schema.attendanceSettings.storeId, [storeA, storeB]));
      await db.delete(schema.stores).where(inArray(schema.stores.id, [storeA, storeB]));
    } catch (error) {
      // Keep the diagnostic credential- and SQL-free, including during a failed suite cleanup.
      throw new Error(`Synthetic HR fixture cleanup failed: ${safeSqlDiagnostic(error)}`);
    }
  });

  it("persists immutable checkout overlays, refreshes only automatic drafts, keeps locked wages fixed, and reports fresh attendance with stored IQD wages", async () => {
    // Foreign-store, missing-IN, future, and already-closed raw state all fail before any correction/projection write.
    await expectNoDecisionOrProjectionWrite({
      storeId: storeB,
      employeeId: employees.day.id,
      date: dayDate,
      code: "NOT_FOUND",
      operation: () => attendanceAdmin(managerB, storeB).admin.correctMissingCheckout({
        employeeId: employees.day.id,
        date: dayDate,
        checkOutTime: "17:00",
        reason: "HR Fixture foreign store denial",
      }),
    });
    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.noIn.id,
      date: noInDate,
      code: "PRECONDITION_FAILED",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.noIn.id,
        date: noInDate,
        checkOutTime: "17:00",
        reason: "HR Fixture no IN denial",
      }),
    });
    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.day.id,
      date: futureDate,
      code: "PRECONDITION_FAILED",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.day.id,
        date: futureDate,
        checkOutTime: "17:00",
        reason: "HR Fixture future denial",
      }),
    });
    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.closed.id,
      date: closedDate,
      code: "PRECONDITION_FAILED",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.closed.id,
        date: closedDate,
        checkOutTime: "17:00",
        reason: "HR Fixture raw OUT denial",
      }),
    });

    const dayCorrection = await attendanceAdmin().admin.correctMissingCheckout({
      employeeId: employees.day.id,
      date: dayDate,
      checkOutTime: "17:00",
      reason: "HR Fixture manager-approved same-day checkout",
    });
    expect(dayCorrection).toMatchObject({ employeeId: employees.day.id, workDate: dayDate, syncPending: false });
    expect((await attendanceRows(employees.day.id, dayDate))[0]).toMatchObject({
      source: "punch",
      checkInTime: "09:00",
      checkOutTime: "17:00",
    });

    const nextCalendarDay = addBusinessDays(nightDate, 1);
    const nightCorrection = await attendanceAdmin().admin.correctMissingCheckout({
      employeeId: employees.night.id,
      date: nightDate,
      checkoutDate: nextCalendarDay,
      checkOutTime: "06:00",
      reason: "HR Fixture manager-approved night checkout",
    });
    expect(nightCorrection).toMatchObject({ employeeId: employees.night.id, workDate: nightDate, syncPending: false });
    expect((await attendanceRows(employees.night.id, nightDate))[0]).toMatchObject({
      source: "punch",
      checkInTime: "22:00",
      checkOutTime: "06:00",
    });

    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.day.id,
      date: dayDate,
      code: "CONFLICT",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.day.id,
        date: dayDate,
        checkOutTime: "17:00",
        reason: "HR Fixture duplicate correction denial",
      }),
    });

    // This is a real two-caller MySQL race. Store -> employee row locking plus the daily
    // unique index must permit exactly one immutable correction decision.
    const raceAttempts = await Promise.allSettled([
      attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.race.id,
        date: raceDate,
        checkOutTime: "17:00",
        reason: "HR Fixture concurrent checkout A",
      }),
      attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.race.id,
        date: raceDate,
        checkOutTime: "17:00",
        reason: "HR Fixture concurrent checkout B",
      }),
    ]);
    expect(raceAttempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    const rejectedRace = raceAttempts.find((attempt) => attempt.status === "rejected");
    if (!rejectedRace || !(rejectedRace.reason instanceof TRPCError)) {
      throw new Error(`Expected one tRPC conflict in correction race; got ${safeSqlDiagnostic(rejectedRace && "reason" in rejectedRace ? rejectedRace.reason : rejectedRace)}.`);
    }
    expect(rejectedRace.reason.code).toBe("CONFLICT");
    expect(await correctionRows(storeA, employees.race.id)).toHaveLength(1);

    // Approval alone is not delivery. The real generator must leave this
    // unfunded synthetic advance outstanding and create no recovery allocation.
    await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
    const unfundedPayroll = await payrollFor(employees.payroll.id);
    expect(unfundedPayroll.advancesDeducted).toBe(0);
    const recoveryRows = () => db.select().from(hrFinancialSchema.hrPayrollRecoveries).where(and(
      eq(hrFinancialSchema.hrPayrollRecoveries.storeId, storeA),
      eq(hrFinancialSchema.hrPayrollRecoveries.advanceId, advanceId),
    ));
    expect(await recoveryRows()).toHaveLength(0);
    expect((await db.select().from(schema.hrAdvances).where(eq(schema.hrAdvances.id, advanceId)))[0])
      .toMatchObject({ status: "approved", totalPaid: 0, remainingAmount: 10_001, deductedFromPayrollId: null });
    // Document only this fixture's synthetic prior delivery through the existing
    // reviewed API; no historical production balance, cash, or journal is changed.
    const openingInput = { id: advanceId, effectiveDate: payrollDate, reference: "HR Fixture synthetic original advance delivery" };
    const opening = await hrAdmin().advances.documentOpening(openingInput);
    expect(opening).toMatchObject({ success: true, cashTransactionId: null, journalEntryId: null });
    await expectTrpcRejection(() => hrAdmin().advances.documentOpening(openingInput), "CONFLICT");
    const fundingRows = await db.select().from(hrFinancialSchema.hrAdvanceFunding).where(and(
      eq(hrFinancialSchema.hrAdvanceFunding.storeId, storeA),
      eq(hrFinancialSchema.hrAdvanceFunding.advanceId, advanceId),
    ));
    expect(fundingRows).toHaveLength(1);
    expect(fundingRows[0]).toMatchObject({ id: opening.fundingId, kind: "opening", amount: 10_001, currency: "IQD", effectiveDate: payrollDate, reversedAt: null, cashTransactionId: null, journalEntryId: null });
    expect(await db.select().from(schema.cashRegisterTransactions).where(eq(schema.cashRegisterTransactions.storeId, storeA))).toHaveLength(0);
    expect(await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeA))).toHaveLength(0);

    // Establish the automatic baseline first. The missing checkout must initially affect the
    // draft, and the generated row must safely claim the single IQD advance once.
    const firstGeneration = await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
    expect(firstGeneration.success).toBe(true);
    const payrollBeforeCorrection = await payrollFor(employees.payroll.id);
    expect(payrollBeforeCorrection.status).toBe("draft");
    expect(payrollBeforeCorrection.currency).toBe("IQD");
    expect(Number.isSafeInteger(payrollBeforeCorrection.baseSalary)).toBe(true);
    expect(Number.isSafeInteger(payrollBeforeCorrection.netSalary)).toBe(true);
    const payrollId = payrollBeforeCorrection.id;
    const advanceDeduction = payrollBeforeCorrection.advancesDeducted;
    expect(payrollId).toBe(unfundedPayroll.id);
    expect(advanceDeduction).toBe(10_001);
    expect(payrollBeforeCorrection.netSalary).toBe(unfundedPayroll.netSalary - 10_001);
    expect((await attendanceRows(employees.payroll.id, payrollDate))[0]).toMatchObject({ status: "present", checkOutTime: null, workingHours: null, lateMinutes: 0, source: "punch", notes: "انصراف غير مسجل — يحتاج معالجة؛ لا يفرض نصف يوم تلقائياً" });
    const { readPayrollAttendanceEvidenceSnapshot } = await import("./payrollAttendanceDeductions");
    const storedEvidence = readPayrollAttendanceEvidenceSnapshot((payrollBeforeCorrection.calculationSnapshot as any)?.attendanceDeductionEvidence);
    expect(storedEvidence).not.toBeNull();
    expect(storedEvidence?.monthly.total).toBe(payrollBeforeCorrection.deductions);
    expect(storedEvidence?.review?.pendingMissingCheckoutDates).toEqual([payrollDate]);
    expect(storedEvidence?.days.find(day => day.date === payrollDate)).toMatchObject({
      absenceUnits: 0,
      pendingReview: true,
      reviewReason: "missing_checkout",
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
    });

    // Lock two independently generated records. No payment/cash/journal fixture is created;
    // this directly verifies the correction/generation immutability boundary.
    await db.update(schema.hrPayroll).set({ status: "confirmed" }).where(eq(schema.hrPayroll.id, (await payrollFor(employees.confirmed.id)).id));
    await db.update(schema.hrPayroll).set({ status: "paid", paidAt: new Date() }).where(eq(schema.hrPayroll.id, (await payrollFor(employees.paid.id)).id));
    const confirmedBefore = payrollSnapshot(await payrollFor(employees.confirmed.id));
    const paidBefore = payrollSnapshot(await payrollFor(employees.paid.id));
    const lockedSourceReport = await hrAdmin().payroll.attendanceReport({ month: payrollMonth, year: payrollYear, employeeId: employees.confirmed.id });
    expect(lockedSourceReport.employees[0].attendance.days.find(day => day.date === confirmedDate)?.deduction).toMatchObject({ verification: "verified_snapshot", basis: "saved_snapshot", absence: { units: 0 } });
    expect(payrollSnapshot(await payrollFor(employees.confirmed.id))).toEqual(confirmedBefore);

    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.confirmed.id,
      date: confirmedDate,
      code: "CONFLICT",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.confirmed.id,
        date: confirmedDate,
        checkOutTime: "17:00",
        reason: "HR Fixture confirmed wage remains locked",
      }),
    });
    await expectNoDecisionOrProjectionWrite({
      employeeId: employees.paid.id,
      date: paidDate,
      code: "CONFLICT",
      operation: () => attendanceAdmin().admin.correctMissingCheckout({
        employeeId: employees.paid.id,
        date: paidDate,
        checkOutTime: "17:00",
        reason: "HR Fixture paid wage remains locked",
      }),
    });

    const payrollCorrection = await attendanceAdmin().admin.correctMissingCheckout({
      employeeId: employees.payroll.id,
      date: payrollDate,
      checkOutTime: "17:00",
      reason: "HR Fixture payroll source correction",
    });
    expect(payrollCorrection).toMatchObject({ employeeId: employees.payroll.id, workDate: payrollDate, syncPending: false });
    expect((await attendanceRows(employees.payroll.id, payrollDate))[0]).toMatchObject({
      source: "punch",
      status: "present",
      checkOutTime: "17:00",
    });

    const refreshed = await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
    expect(refreshed).toMatchObject({ success: true, created: 0 });
    expect(refreshed.updated).toBeGreaterThan(0);
    expect(refreshed.locked).toBeGreaterThanOrEqual(2);
    const payrollAfterRefresh = await payrollFor(employees.payroll.id);
    expect(payrollAfterRefresh.id).toBe(payrollId);
    expect(payrollAfterRefresh.netSalary).toBe(payrollBeforeCorrection.netSalary);
    expect(payrollAfterRefresh.advancesDeducted).toBe(advanceDeduction);
    expect((await db.select().from(schema.hrPayroll).where(and(
      eq(schema.hrPayroll.storeId, storeA),
      eq(schema.hrPayroll.employeeId, employees.payroll.id),
      eq(schema.hrPayroll.month, payrollMonth),
      eq(schema.hrPayroll.year, payrollYear),
    )))).toHaveLength(1);
    const [claimedAdvance] = await db.select().from(schema.hrAdvances).where(and(
      eq(schema.hrAdvances.storeId, storeA),
      eq(schema.hrAdvances.id, advanceId),
    ));
    expect(claimedAdvance).toMatchObject({ status: "deducted", deductedFromPayrollId: payrollId, totalPaid: 10_001, remainingAmount: 0 });

    // A second refresh keeps the same automatic draft ID and captured advance rather than
    // duplicating salary or deduction. Confirmed and paid rows remain byte-for-byte equivalent
    // across their financial values.
    const repeatedRefresh = await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
    expect(repeatedRefresh).toMatchObject({ success: true, created: 0 });
    const payrollAfterRepeat = await payrollFor(employees.payroll.id);
    expect(payrollSnapshot(payrollAfterRepeat)).toEqual(payrollSnapshot(payrollAfterRefresh));
    expect(payrollAfterRepeat.advancesDeducted).toBe(advanceDeduction);
    expect(payrollSnapshot(await payrollFor(employees.confirmed.id))).toEqual(confirmedBefore);
    expect(payrollSnapshot(await payrollFor(employees.paid.id))).toEqual(paidBefore);
    expect(await recoveryRows()).toMatchObject([
      { payrollId, advanceId, amount: 10_001, released: 0, installmentId: null },
    ]);
    expect(await recoveryRows()).toHaveLength(1);

    // Simulate a historical/manual draft ONLY in this suite's synthetic row.
    // Default refresh must preserve it, while an explicit reviewed request audits before/after.
    await db.update(schema.hrPayroll).set({ calculationSnapshot: null, bonuses: 7000, notes: "Synthetic human note preserved", bonusNotes: "Synthetic previous note" })
      .where(and(eq(schema.hrPayroll.id, payrollId), eq(schema.hrPayroll.storeId, storeA)));
    const legacyBefore = await payrollFor(employees.payroll.id);
    const safeLegacyRefresh = await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
    expect(safeLegacyRefresh).toMatchObject({ legacyReviewCount: 1 });
    expect(payrollSnapshot(await payrollFor(employees.payroll.id))).toEqual(payrollSnapshot(legacyBefore));
    const reviewed = await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear, refreshPolicy: "recalculate_drafts" });
    expect(reviewed).toMatchObject({ recalculatedWithReviewCount: 1 });
    const reviewedPayroll = await payrollFor(employees.payroll.id);
    expect(reviewedPayroll).toMatchObject({ id: payrollId, baseSalary: legacyBefore.baseSalary, advancesDeducted: advanceDeduction, currency: "IQD", notes: legacyBefore.notes, bonusNotes: legacyBefore.bonusNotes });
    expect(reviewedPayroll.calculationSnapshot).not.toBeNull();
    const audits = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.storeId, storeA), eq(schema.auditLog.resourceId, payrollId), eq(schema.auditLog.action, "hr_payroll_draft_recalculated_after_review")));
    expect(audits).toHaveLength(1);
    expect(audits[0].details).toContain("recalculate_drafts");
    expect(audits[0].details).not.toContain("Synthetic human note");
    expect(payrollSnapshot(await payrollFor(employees.confirmed.id))).toEqual(confirmedBefore);
    expect(payrollSnapshot(await payrollFor(employees.paid.id))).toEqual(paidBefore);

    const report = await hrAdmin().payroll.attendanceReport({
      month: payrollMonth,
      year: payrollYear,
      employeeId: employees.payroll.id,
    });
    expect(report.employees).toHaveLength(1);
    const reportedEmployee = report.employees[0];
    expect(reportedEmployee.id).toBe(employees.payroll.id);
    expect(reportedEmployee.currency).toBe("IQD");
    expect(reportedEmployee.payroll).toMatchObject({
      id: payrollId,
      status: "draft",
      advances: advanceDeduction,
      net: reviewedPayroll.netSalary,
      locked: false,
    });
    expect(reportedEmployee.attendance.days.find((day) => day.date === payrollDate)).toMatchObject({
      checkOutTime: "17:00",
      missingCheckout: false,
    });
    const serializedReport = JSON.stringify(report);
    expect(serializedReport).not.toMatch(/face|selfie|coordinate|latitude|longitude|passkey|phone|session|journal|cashTransaction/i);
    expect(serializedReport).not.toContain("HR Fixture Store B");
    // Only this local synthetic record is changed to simulate a locked legacy payroll.
    await db.update(schema.hrPayroll).set({ calculationSnapshot: null }).where(and(eq(schema.hrPayroll.storeId, storeA), eq(schema.hrPayroll.employeeId, employees.confirmed.id)));
    const legacyLockedReport = await hrAdmin().payroll.attendanceReport({ month: payrollMonth, year: payrollYear, employeeId: employees.confirmed.id });
    expect(legacyLockedReport.employees[0].attendance.days.find(day => day.date === confirmedDate)?.deduction).toMatchObject({ verification: "unavailable", totalAmount: null, components: { total: null } });
    expect(payrollSnapshot(await payrollFor(employees.confirmed.id))).toEqual(confirmedBefore);

    // Corrections are overlays only: every raw accepted input is identical after success,
    // failure, race, report, generation, and repeated refresh paths.
    expect(await rawPunchFingerprint()).toEqual({ count: originalPunchCount, digest: originalPunchDigest });
  });
});
