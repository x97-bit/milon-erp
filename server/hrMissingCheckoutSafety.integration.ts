/**
 * Real-MySQL acceptance coverage for the simple unresolved-punch payroll gate.
 *
 * This suite deliberately exercises only synthetic rows in the dedicated local
 * database. It calls the real attendance and HR routers, uses real MySQL row
 * locks/transactions, and verifies cash and journal rows directly. It does not
 * require historical v2 finalization metadata, source fingerprints, or any
 * date-based accounting assertion beyond the application's ordinary payment
 * setup.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const REQUIRED_DATABASE = "milon_hr_backport_20261026_test";
const isIntegrationDatabaseConfigured =
  process.env.RUN_LOCAL_HR_MISSING_CHECKOUT_SAFETY_TEST === "1";

// This must remain ahead of every dynamic server/db/service/router import.
// assertDatabaseIntegrationEnvironment also requires RUN_DB_INTEGRATION=1,
// rejects production, and requires an explicit *_test MySQL URL.
if (isIntegrationDatabaseConfigured) {
  const databaseUrl = assertDatabaseIntegrationEnvironment();
  const target = new URL(databaseUrl);
  const databaseName = decodeURIComponent(target.pathname).replace(
    /^\/+|\/+$/g,
    ""
  );
  if (
    target.hostname !== "127.0.0.1" ||
    target.port !== "3307" ||
    databaseName !== REQUIRED_DATABASE
  ) {
    throw new Error(
      `HR missing-checkout safety integration requires 127.0.0.1:3307/${REQUIRED_DATABASE}.`
    );
  }
}

type DbModule = typeof import("./db");
type AttendanceRouter =
  (typeof import("./attendanceRouter"))["attendanceRouter"];
type HrRouter = (typeof import("./hrRouter"))["hrRouter"];
type BusinessDateModule = typeof import("../shared/businessDate");
type SafeSqlDiagnostic =
  (typeof import("./hrSqlAcceptance.helpers"))["safeSqlDiagnostic"];

type FixtureEmployee = {
  id: string;
  label: string;
};

const FIXTURE_PREFIX = "HRMC";
const atBaghdad = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+03:00`);

(isIntegrationDatabaseConfigured ? describe : describe.skip)(
  "HR unresolved checkout timeline guard on isolated MySQL",
  () => {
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
    const shiftId = `${FIXTURE_PREFIX}-shift-${suffix}`;
    const advanceId = `${FIXTURE_PREFIX}-advance-${suffix}`;
    const tillId = `${FIXTURE_PREFIX}-till-${suffix}`;
    const foreignEmployeeId = `${FIXTURE_PREFIX}-foreign-employee-${suffix}`;
    const foreignPayrollId = `${FIXTURE_PREFIX}-foreign-payroll-${suffix}`;
    const employees: Record<
      "onTime" | "late31" | "longLate" | "payment" | "legacy",
      FixtureEmployee
    > = {
      onTime: {
        id: `${FIXTURE_PREFIX}-employee-ontime-${suffix}`,
        label: "HR synthetic on-time missing checkout",
      },
      late31: {
        id: `${FIXTURE_PREFIX}-employee-late31-${suffix}`,
        label: "HR synthetic 31-minute late checkout",
      },
      longLate: {
        id: `${FIXTURE_PREFIX}-employee-longlate-${suffix}`,
        label: "HR synthetic long-late checkout",
      },
      payment: {
        id: `${FIXTURE_PREFIX}-employee-payment-${suffix}`,
        label: "HR synthetic payment gate checkout",
      },
      legacy: {
        id: `${FIXTURE_PREFIX}-employee-legacy-${suffix}`,
        label: "HR synthetic corrected legacy payroll",
      },
    };
    const req = { socket: { remoteAddress: "127.0.0.1" } } as any;

    let onTimeDate = "";
    let lateDate = "";
    let longLateDate = "";
    let paymentDate = "";
    let legacyDate = "";
    let payrollMonth = 0;
    let payrollYear = 0;

    const adminContext = (userId: string, storeId: string) => ({
      req,
      res: {} as any,
      user: {
        userId,
        storeId,
        role: "store_admin" as const,
        name: "HR synthetic manager",
      },
    });
    const attendanceAdmin = (userId = managerA, storeId = storeA) =>
      attendanceRouter.createCaller(adminContext(userId, storeId));
    const hrAdmin = (userId = managerA, storeId = storeA) =>
      hrRouter.createCaller(adminContext(userId, storeId));

    async function payrollFor(employeeId: string) {
      const rows = await db
        .select()
        .from(schema.hrPayroll)
        .where(
          and(
            eq(schema.hrPayroll.storeId, storeA),
            eq(schema.hrPayroll.employeeId, employeeId),
            eq(schema.hrPayroll.month, payrollMonth),
            eq(schema.hrPayroll.year, payrollYear)
          )
        );
      expect(rows, "expected exactly one synthetic payroll row").toHaveLength(
        1
      );
      return rows[0];
    }

    async function attendanceFor(employeeId: string, date: string) {
      const rows = await db
        .select()
        .from(schema.hrAttendance)
        .where(
          and(
            eq(schema.hrAttendance.storeId, storeA),
            eq(schema.hrAttendance.employeeId, employeeId),
            eq(schema.hrAttendance.date, date)
          )
        );
      expect(
        rows,
        "expected exactly one punch projection for this synthetic day"
      ).toHaveLength(1);
      return rows[0];
    }

    async function cashRowsFor(payrollId?: string) {
      return db
        .select()
        .from(schema.cashRegisterTransactions)
        .where(
          and(
            eq(schema.cashRegisterTransactions.storeId, storeA),
            payrollId
              ? eq(schema.cashRegisterTransactions.referenceId, payrollId)
              : undefined
          )
        );
    }

    async function journalRowsFor(payrollId?: string) {
      return db
        .select()
        .from(schema.journalEntries)
        .where(
          and(
            eq(schema.journalEntries.storeId, storeA),
            payrollId
              ? eq(schema.journalEntries.referenceId, payrollId)
              : undefined
          )
        );
    }

    async function expectTrpcRejection(
      operation: () => Promise<unknown>,
      code: TRPCError["code"]
    ) {
      const result = await operation().then(
        () => ({ ok: true as const }),
        error => ({ ok: false as const, error })
      );
      if (result.ok) throw new Error(`Expected ${code} rejection.`);
      if (!(result.error instanceof TRPCError)) {
        throw new Error(
          `Expected a tRPC ${code} rejection, received ${safeSqlDiagnostic(result.error)}.`
        );
      }
      expect(result.error.code).toBe(code);
    }

    /**
     * An already-confirmed historical row cannot be repaired through the normal
     * correction endpoint. This fixture represents an overlay that was approved
     * before the payroll became locked, then verifies the timeline reader can
     * recognize that real immutable overlay without changing raw punches.
     */
    async function insertSyntheticApprovedCheckoutOverlay(params: {
      employeeId: string;
      date: string;
      time: string;
    }) {
      const accepted = await db
        .select()
        .from(schema.attendancePunches)
        .where(
          and(
            eq(schema.attendancePunches.storeId, storeA),
            eq(schema.attendancePunches.employeeId, params.employeeId),
            eq(schema.attendancePunches.workDate, params.date),
            eq(schema.attendancePunches.status, "accepted")
          )
        );
      expect(accepted).toHaveLength(1);
      expect(accepted[0].kind).toBe("in");
      const approvedAt = Date.now();
      const id = `${FIXTURE_PREFIX}-overlay-${params.employeeId.slice(-8)}-${params.date}`;
      await db.insert(schema.attendanceCheckoutCorrections).values({
        id,
        storeId: storeA,
        employeeId: params.employeeId,
        workDate: params.date,
        acceptedLastInPunchId: accepted[0].id,
        approvedCheckoutAt: atBaghdad(params.date, params.time),
        reason: "Synthetic pre-lock manager-approved checkout overlay",
        approvedByUserId: managerA,
        approvedAt,
        originalStateJson: JSON.stringify({
          version: 1,
          fixture: "synthetic historical approved checkout",
          workDate: params.date,
          acceptedLastInPunchId: accepted[0].id,
          approvedCheckoutAt: atBaghdad(params.date, params.time),
        }),
      } as any);
      return id;
    }

    beforeAll(async () => {
      // Dynamic loading starts only after the isolated-database gate above.
      ({ db, schema } = await import("./db"));
      hrFinancialSchema = await import("../drizzle/rem24hr");
      ({ attendanceRouter } = await import("./attendanceRouter"));
      ({ hrRouter } = await import("./hrRouter"));
      ({ businessDate, addBusinessDays } =
        await import("../shared/businessDate"));
      ({ safeSqlDiagnostic } = await import("./hrSqlAcceptance.helpers"));

      const today = businessDate();
      const completedMonthEnd = addBusinessDays(`${today.slice(0, 8)}01`, -1);
      onTimeDate = addBusinessDays(completedMonthEnd, -12);
      lateDate = addBusinessDays(completedMonthEnd, -11);
      longLateDate = addBusinessDays(completedMonthEnd, -10);
      paymentDate = addBusinessDays(completedMonthEnd, -9);
      legacyDate = addBusinessDays(completedMonthEnd, -8);
      payrollMonth = Number(onTimeDate.slice(5, 7));
      payrollYear = Number(onTimeDate.slice(0, 4));
      const nowMs = Date.now();

      await db.insert(schema.stores).values([
        {
          id: storeA,
          name: "HR missing-checkout synthetic store A",
          slug: `hrmc-a-${suffix}`,
          ownerOpenId: managerA,
        },
        {
          id: storeB,
          name: "HR missing-checkout synthetic store B",
          slug: `hrmc-b-${suffix}`,
          ownerOpenId: managerB,
        },
      ] as any);
      await db.insert(schema.attendanceSettings).values({
        storeId: storeA,
        enabled: true,
        locationName: "HR synthetic location",
        lat: 33.3152,
        lng: 44.3661,
        radiusM: 100,
        maxAccuracyM: 50,
        faceMatchEnabled: false,
        faceMatchThreshold: 0.5,
        faceLiveness: false,
        graceMinutes: 10,
        lateCountMode: "after_grace",
        halfDayLateMinutes: 240,
        earlyLeaveGraceMinutes: 0,
        overtimeMinMinutes: 30,
        missingOutAfterHours: 4,
        weekendDays: [],
        trackingStartDate: onTimeDate,
        updatedBy: managerA,
        createdAt: nowMs,
        updatedAt: nowMs,
      } as any);
      await db.insert(schema.hrShifts).values({
        id: shiftId,
        storeId: storeA,
        name: "HR synthetic 09:00 shift",
        startTime: "09:00",
        endTime: "17:00",
        allowedDelayMinutes: 10,
        breakDurationMinutes: 0,
        lateDeductionPerMinute: 84,
        earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "1",
        officialHours: "8",
        overtimePricePerHour: 0,
        isActive: true,
      } as any);
      await db.insert(schema.hrShiftDays).values(
        Array.from({ length: 7 }, (_, dayOfWeek) => ({
          id: `${FIXTURE_PREFIX}-shift-day-${dayOfWeek}-${suffix}`,
          shiftId,
          dayOfWeek,
          isWorkDay: true,
        })) as any
      );

      const employmentDate = new Map<string, string>([
        [employees.onTime.id, onTimeDate],
        [employees.late31.id, lateDate],
        [employees.longLate.id, longLateDate],
        [employees.payment.id, paymentDate],
        [employees.legacy.id, legacyDate],
      ]);
      await db.insert(schema.hrEmployees).values([
        ...Object.values(employees).map(employee => ({
          id: employee.id,
          storeId: storeA,
          name: employee.label,
          hireDate: employmentDate.get(employee.id)!,
          endDate: employmentDate.get(employee.id)!,
          shiftId,
          baseSalary: 600_000,
          salaryCurrency: "IQD",
          status: "active",
          isArchived: false,
        })),
        {
          id: foreignEmployeeId,
          storeId: storeB,
          name: "HR synthetic foreign employee",
          hireDate: onTimeDate,
          baseSalary: 600_000,
          salaryCurrency: "IQD",
          status: "active",
          isArchived: false,
        },
      ] as any);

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
      await db
        .insert(schema.attendancePunches)
        .values([
          acceptedIn(employees.onTime.id, onTimeDate, "09:00"),
          acceptedIn(employees.late31.id, lateDate, "09:31"),
          acceptedIn(employees.longLate.id, longLateDate, "13:01"),
          acceptedIn(employees.payment.id, paymentDate, "09:00"),
          acceptedIn(employees.legacy.id, legacyDate, "09:00"),
        ] as any);
      await db.insert(schema.hrAdvances).values({
        id: advanceId,
        storeId: storeA,
        employeeId: employees.late31.id,
        amount: 10_001,
        currency: "IQD",
        requestDate: lateDate,
        reason: "Synthetic approved advance retained across checkout refresh",
        status: "approved",
        approvedBy: managerA,
        approvedAt: new Date(nowMs),
        numberOfInstallments: 1,
        monthlyInstallment: 10_001,
        totalPaid: 0,
        remainingAmount: 10_001,
      } as any);
      await db.insert(schema.cashRegisterSessions).values({
        id: tillId,
        storeId: storeA,
        openedBy: managerA,
        sessionDate: businessDate(),
        status: "open",
        openingBalanceIQD: 0,
      } as any);
      await db.insert(schema.hrPayroll).values({
        id: foreignPayrollId,
        storeId: storeB,
        employeeId: foreignEmployeeId,
        month: payrollMonth,
        year: payrollYear,
        baseSalary: 600_000,
        overtimePay: 0,
        bonuses: 0,
        deductions: 0,
        advancesDeducted: 0,
        netSalary: 600_000,
        currency: "IQD",
        status: "confirmed",
      } as any);
    });

    afterAll(async () => {
      if (!db) return;
      const storeIds = [storeA, storeB];
      const employeeIds = [
        ...Object.values(employees).map(employee => employee.id),
        foreignEmployeeId,
      ];
      try {
        // Delete only fixture scopes, and remove rows that reference other rows first.
        await db
          .delete(schema.auditLog)
          .where(inArray(schema.auditLog.storeId, storeIds));
        await db.delete(hrFinancialSchema.hrPayrollCostEvents)
          .where(eq(hrFinancialSchema.hrPayrollCostEvents.storeId, storeA));
        await db.delete(hrFinancialSchema.hrPayrollRecoveries)
          .where(eq(hrFinancialSchema.hrPayrollRecoveries.storeId, storeA));
        await db.delete(hrFinancialSchema.hrAdvanceFunding).where(and(
          eq(hrFinancialSchema.hrAdvanceFunding.storeId, storeA),
          eq(hrFinancialSchema.hrAdvanceFunding.advanceId, advanceId),
        ));
        await db
          .delete(schema.cashRegisterTransactions)
          .where(eq(schema.cashRegisterTransactions.storeId, storeA));
        await db
          .delete(schema.journalEntries)
          .where(eq(schema.journalEntries.storeId, storeA));
        await db
          .delete(schema.journalSequences)
          .where(eq(schema.journalSequences.storeId, storeA));
        await db
          .delete(schema.cashRegisterSessions)
          .where(eq(schema.cashRegisterSessions.storeId, storeA));
        await db
          .delete(schema.attendanceCheckoutCorrections)
          .where(
            inArray(schema.attendanceCheckoutCorrections.storeId, storeIds)
          );
        await db
          .delete(schema.hrAttendance)
          .where(
            and(
              eq(schema.hrAttendance.storeId, storeA),
              inArray(schema.hrAttendance.employeeId, employeeIds)
            )
          );
        await db
          .delete(schema.attendancePunches)
          .where(
            and(
              eq(schema.attendancePunches.storeId, storeA),
              inArray(schema.attendancePunches.employeeId, employeeIds)
            )
          );
        await db
          .delete(schema.hrAdvances)
          .where(
            and(
              eq(schema.hrAdvances.storeId, storeA),
              eq(schema.hrAdvances.id, advanceId)
            )
          );
        await db
          .delete(schema.hrPayroll)
          .where(
            and(
              inArray(schema.hrPayroll.storeId, storeIds),
              inArray(schema.hrPayroll.employeeId, employeeIds)
            )
          );
        await db
          .delete(schema.hrEmployees)
          .where(
            and(
              inArray(schema.hrEmployees.storeId, storeIds),
              inArray(schema.hrEmployees.id, employeeIds)
            )
          );
        await db
          .delete(schema.hrShiftDays)
          .where(eq(schema.hrShiftDays.shiftId, shiftId));
        await db
          .delete(schema.hrShifts)
          .where(
            and(
              eq(schema.hrShifts.storeId, storeA),
              eq(schema.hrShifts.id, shiftId)
            )
          );
        await db
          .delete(schema.attendanceSettings)
          .where(eq(schema.attendanceSettings.storeId, storeA));
        await db
          .delete(schema.stores)
          .where(inArray(schema.stores.id, storeIds));
      } catch (error) {
        throw new Error(
          `Synthetic HR missing-checkout fixture cleanup failed: ${safeSqlDiagnostic(error)}`
        );
      }
    });

    it("keeps missing checkout payroll facts accurate, blocks unresolved timelines before money moves, and allows closure or an explicit legacy correction marker", async () => {
      // Approval does not prove delivery: no setoff or allocation is allowed yet.
      await hrAdmin().payroll.generate({ month: payrollMonth, year: payrollYear });
      const unfundedPayroll = await payrollFor(employees.late31.id);
      expect(unfundedPayroll).toMatchObject({ advancesDeducted: 0, deductions: 1_764, netSalary: 598_236 });
      const recoveryRows = () => db.select().from(hrFinancialSchema.hrPayrollRecoveries).where(and(
        eq(hrFinancialSchema.hrPayrollRecoveries.storeId, storeA),
        eq(hrFinancialSchema.hrPayrollRecoveries.advanceId, advanceId),
      ));
      expect(await recoveryRows()).toHaveLength(0);
      expect((await db.select().from(schema.hrAdvances).where(eq(schema.hrAdvances.id, advanceId)))[0])
        .toMatchObject({ status: "approved", totalPaid: 0, remainingAmount: 10_001, deductedFromPayrollId: null });
      // This existing API documents a synthetic prior delivery at its true fixture
      // date without inventing cash, journals, or historical customer balances.
      const openingInput = { id: advanceId, effectiveDate: lateDate, reference: "HRMC synthetic original advance delivery" };
      const opening = await hrAdmin().advances.documentOpening(openingInput);
      expect(opening).toMatchObject({ success: true, cashTransactionId: null, journalEntryId: null });
      await expectTrpcRejection(() => hrAdmin().advances.documentOpening(openingInput), "CONFLICT");
      const fundingRows = await db.select().from(hrFinancialSchema.hrAdvanceFunding).where(and(
        eq(hrFinancialSchema.hrAdvanceFunding.storeId, storeA),
        eq(hrFinancialSchema.hrAdvanceFunding.advanceId, advanceId),
      ));
      expect(fundingRows).toHaveLength(1);
      expect(fundingRows[0]).toMatchObject({ id: opening.fundingId, kind: "opening", amount: 10_001, currency: "IQD", effectiveDate: lateDate, reversedAt: null, cashTransactionId: null, journalEntryId: null });
      expect(await cashRowsFor()).toHaveLength(0);
      expect(await journalRowsFor()).toHaveLength(0);

      const firstGeneration = await hrAdmin().payroll.generate({
        month: payrollMonth,
        year: payrollYear,
      });
      expect(firstGeneration.success).toBe(true);

      const onTimeBefore = await payrollFor(employees.onTime.id);
      const lateBefore = await payrollFor(employees.late31.id);
      const longLateBefore = await payrollFor(employees.longLate.id);
      const paymentBefore = await payrollFor(employees.payment.id);
      const legacyBefore = await payrollFor(employees.legacy.id);
      const onTimeEvidence = (onTimeBefore.calculationSnapshot as any)
        ?.attendanceDeductionEvidence;
      const lateEvidence = (lateBefore.calculationSnapshot as any)
        ?.attendanceDeductionEvidence;
      const longLateEvidence = (longLateBefore.calculationSnapshot as any)
        ?.attendanceDeductionEvidence;

      // On-time open IN is review-pending, not a manufactured absence or half day.
      expect(onTimeBefore).toMatchObject({
        status: "draft",
        deductions: 0,
        netSalary: 600_000,
      });
      expect(
        await attendanceFor(employees.onTime.id, onTimeDate)
      ).toMatchObject({
        source: "punch",
        status: "present",
        checkInTime: "09:00",
        checkOutTime: null,
        workingHours: null,
        lateMinutes: 0,
      });
      expect(onTimeEvidence).toMatchObject({
        version: 2,
        review: { pendingMissingCheckoutDates: [onTimeDate] },
      });
      expect(
        onTimeEvidence.days.find((day: any) => day.date === onTimeDate)
      ).toMatchObject({
        absenceUnits: 0,
        components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
        pendingReview: true,
        reviewReason: "missing_checkout",
      });

      // 31 raw minutes with the actual 10-minute grace means known 21 minutes × 84 = 1,764.
      expect(lateBefore).toMatchObject({
        id: unfundedPayroll.id,
        status: "draft",
        deductions: 1_764,
        advancesDeducted: 10_001,
        netSalary: 588_235,
      });
      expect(await attendanceFor(employees.late31.id, lateDate)).toMatchObject({
        source: "punch",
        status: "late",
        checkInTime: "09:31",
        checkOutTime: null,
        workingHours: null,
        lateMinutes: 21,
      });
      expect(lateEvidence).toMatchObject({
        version: 2,
        monthly: { absence: 0, late: 1_764, earlyLeave: 0, total: 1_764 },
        review: { pendingMissingCheckoutDates: [lateDate] },
      });
      expect(
        lateEvidence.days.find((day: any) => day.date === lateDate)
      ).toMatchObject({
        rawLateMinutes: 31,
        engineChargeableLateMinutes: 21,
        payrollChargeableLateMinutes: 21,
        absenceUnits: 0,
        components: { absence: 0, late: 1_764, earlyLeave: 0, total: 1_764 },
        pendingReview: true,
        reviewReason: "missing_checkout",
      });

      // A real long late arrival remains a half day; only the missing checkout is uncertain.
      expect(longLateBefore).toMatchObject({
        status: "draft",
        deductions: 10_000,
        netSalary: 590_000,
      });
      expect(longLateEvidence).toMatchObject({
        version: 2,
        monthly: { absence: 10_000, late: 0, earlyLeave: 0, total: 10_000 },
        review: { pendingMissingCheckoutDates: [longLateDate] },
      });
      expect(
        longLateEvidence.days.find((day: any) => day.date === longLateDate)
      ).toMatchObject({
        classification: "late_half_day",
        absenceUnits: 0.5,
        components: { absence: 10_000, late: 0, earlyLeave: 0, total: 10_000 },
        pendingReview: true,
        reviewReason: "missing_checkout",
      });

      // Preserve a real old saved daily-evidence object, but intentionally do not add a
      // finalization-v2 attachment. The explicit marker is the narrowly scoped historical
      // exception that prevents a pre-existing approved correction from being re-blocked.
      const oldDailyEvidence = structuredClone(
        (legacyBefore.calculationSnapshot as any)?.attendanceDeductionEvidence
      ) as any;
      expect(oldDailyEvidence).toBeTruthy();
      oldDailyEvidence.version = 1;
      delete oldDailyEvidence.policyVersion;
      delete oldDailyEvidence.review;
      for (const day of oldDailyEvidence.days) {
        delete day.classification;
        delete day.pendingReview;
        delete day.reviewReason;
      }
      const legacySnapshot = {
        ...(legacyBefore.calculationSnapshot as any),
        attendanceDeductionEvidence: oldDailyEvidence,
        approvedPayrollCorrection: true,
      };
      await insertSyntheticApprovedCheckoutOverlay({
        employeeId: employees.legacy.id,
        date: legacyDate,
        time: "17:00",
      });
      await attendanceAdmin().admin.sync({ from: legacyDate, to: legacyDate });
      expect(
        await attendanceFor(employees.legacy.id, legacyDate)
      ).toMatchObject({
        checkOutTime: "17:00",
        status: "present",
      });
      await db
        .update(schema.hrPayroll)
        .set({
          status: "confirmed",
          calculationSnapshot: legacySnapshot as any,
        })
        .where(
          and(
            eq(schema.hrPayroll.id, legacyBefore.id),
            eq(schema.hrPayroll.storeId, storeA)
          )
        );
      await db
        .update(schema.hrPayroll)
        .set({ status: "confirmed" })
        .where(
          and(
            eq(schema.hrPayroll.id, paymentBefore.id),
            eq(schema.hrPayroll.storeId, storeA)
          )
        );
      const legacyConfirmed = await payrollFor(employees.legacy.id);
      expect(legacyConfirmed.calculationSnapshot as any).toMatchObject({
        approvedPayrollCorrection: true,
        attendanceDeductionEvidence: { version: 1 },
      });
      expect(
        (legacyConfirmed.calculationSnapshot as any)
          ?.payrollFinalizationEvidence
      ).toBeUndefined();

      // Both confirmation and payment must stop at an open final accepted IN before they
      // can write a cash transaction, journal entry, paid state, or lock a new draft.
      expect(await cashRowsFor()).toHaveLength(0);
      expect(await journalRowsFor()).toHaveLength(0);
      await expectTrpcRejection(
        () =>
          hrAdmin().payroll.confirm({ month: payrollMonth, year: payrollYear }),
        "PRECONDITION_FAILED"
      );
      await expectTrpcRejection(
        () =>
          hrAdmin().payroll.markPaid({
            ids: [paymentBefore.id],
            paymentMethod: "cash",
          }),
        "PRECONDITION_FAILED"
      );
      expect((await payrollFor(employees.onTime.id)).status).toBe("draft");
      expect((await payrollFor(employees.payment.id)).status).toBe("confirmed");
      expect(await cashRowsFor()).toHaveLength(0);
      expect(await journalRowsFor()).toHaveLength(0);

      // These are ordinary manager-approved overlays on drafts. They change no raw punch,
      // resolve the source timeline, and immediately refresh the disposable projection.
      for (const [employeeId, date, checkOutTime] of [
        [employees.onTime.id, onTimeDate, "17:00"],
        [employees.late31.id, lateDate, "17:00"],
        [employees.longLate.id, longLateDate, "17:00"],
      ] as const) {
        const correction = await attendanceAdmin().admin.correctMissingCheckout(
          {
            employeeId,
            date,
            checkOutTime,
            reason: "Synthetic manager-approved missing checkout resolution",
          }
        );
        expect(correction).toMatchObject({
          employeeId,
          workDate: date,
          syncPending: false,
        });
      }
      expect(
        await attendanceFor(employees.onTime.id, onTimeDate)
      ).toMatchObject({
        checkOutTime: "17:00",
        status: "present",
      });
      expect(await attendanceFor(employees.late31.id, lateDate)).toMatchObject({
        checkOutTime: "17:00",
        status: "late",
      });
      expect(
        await attendanceFor(employees.longLate.id, longLateDate)
      ).toMatchObject({
        checkOutTime: "17:00",
        status: "half_day",
      });

      // The payment row was already confirmed to demonstrate the payment block above. This
      // immutable synthetic overlay represents a correction approved before that lock; syncing
      // proves the real overlay is enough to close the raw timeline without forging an OUT punch.
      await insertSyntheticApprovedCheckoutOverlay({
        employeeId: employees.payment.id,
        date: paymentDate,
        time: "17:00",
      });
      await attendanceAdmin().admin.sync({
        from: paymentDate,
        to: paymentDate,
      });
      expect(
        await attendanceFor(employees.payment.id, paymentDate)
      ).toMatchObject({
        checkOutTime: "17:00",
        status: "present",
      });

      const refreshed = await hrAdmin().payroll.generate({
        month: payrollMonth,
        year: payrollYear,
      });
      expect(refreshed).toMatchObject({ success: true, created: 0 });
      expect(refreshed.updated).toBeGreaterThanOrEqual(3);
      expect(refreshed.locked).toBeGreaterThanOrEqual(2);
      const lateAfterRefresh = await payrollFor(employees.late31.id);
      const onTimeAfterRefresh = await payrollFor(employees.onTime.id);
      const longLateAfterRefresh = await payrollFor(employees.longLate.id);
      expect(lateAfterRefresh).toMatchObject({
        id: lateBefore.id,
        deductions: 1_764,
        advancesDeducted: 10_001,
        netSalary: 588_235,
      });
      expect(onTimeAfterRefresh).toMatchObject({
        id: onTimeBefore.id,
        deductions: 0,
        netSalary: 600_000,
      });
      expect(longLateAfterRefresh).toMatchObject({
        id: longLateBefore.id,
        deductions: 10_000,
        netSalary: 590_000,
      });
      const [advanceAfterRefresh] = await db
        .select()
        .from(schema.hrAdvances)
        .where(
          and(
            eq(schema.hrAdvances.storeId, storeA),
            eq(schema.hrAdvances.id, advanceId)
          )
        );
      expect(advanceAfterRefresh).toMatchObject({
        status: "deducted",
        deductedFromPayrollId: lateBefore.id,
        totalPaid: 10_001,
        remainingAmount: 0,
      });
      const refreshAgain = await hrAdmin().payroll.generate({
        month: payrollMonth,
        year: payrollYear,
      });
      expect(refreshAgain).toMatchObject({ success: true, created: 0 });
      expect(await payrollFor(employees.late31.id)).toMatchObject({
        id: lateBefore.id,
        advancesDeducted: 10_001,
        deductions: 1_764,
        netSalary: 588_235,
      });
      expect(await recoveryRows()).toHaveLength(1);
      expect(await recoveryRows()).toMatchObject([
        { payrollId: lateBefore.id, advanceId, amount: 10_001, released: 0, installmentId: null },
      ]);

      // After all active open timelines are closed by their real overlays, only draft rows
      // move to confirmed. The pre-existing confirmed payment and legacy rows stay untouched.
      await expect(
        hrAdmin().payroll.confirm({ month: payrollMonth, year: payrollYear })
      ).resolves.toMatchObject({
        success: true,
        count: 3,
      });
      expect((await payrollFor(employees.onTime.id)).status).toBe("confirmed");
      expect((await payrollFor(employees.late31.id)).status).toBe("confirmed");
      expect((await payrollFor(employees.longLate.id)).status).toBe(
        "confirmed"
      );

      // The confirmed payroll that was blocked while raw IN was open can pay only after the
      // actual overlay closure. Concurrent callers must produce one cash and one journal line.
      const paymentAttempts = await Promise.allSettled([
        hrAdmin().payroll.markPaid({
          ids: [paymentBefore.id],
          paymentMethod: "cash",
        }),
        hrAdmin().payroll.markPaid({
          ids: [paymentBefore.id],
          paymentMethod: "cash",
        }),
      ]);
      expect(
        paymentAttempts.filter(attempt => attempt.status === "fulfilled")
      ).toHaveLength(1);
      const rejectedPayment = paymentAttempts.find(
        attempt => attempt.status === "rejected"
      );
      if (!rejectedPayment || !(rejectedPayment.reason instanceof TRPCError)) {
        throw new Error(
          `Expected exactly one tRPC rejection in concurrent payment, received ${safeSqlDiagnostic(rejectedPayment && "reason" in rejectedPayment ? rejectedPayment.reason : rejectedPayment)}.`
        );
      }
      expect(rejectedPayment.reason.code).toBe("BAD_REQUEST");
      expect(await cashRowsFor(paymentBefore.id)).toMatchObject([
        expect.objectContaining({
          transactionType: "payroll_payment",
          direction: "out",
          amountIQD: paymentBefore.netSalary,
          referenceType: "payroll",
          referenceId: paymentBefore.id,
        }),
      ]);
      expect(await cashRowsFor(paymentBefore.id)).toHaveLength(1);
      expect(await journalRowsFor(paymentBefore.id)).toMatchObject([
        expect.objectContaining({
          entryType: "payroll_payment",
          creditAmountIQD: paymentBefore.netSalary,
          referenceType: "payroll",
          referenceId: paymentBefore.id,
        }),
      ]);
      expect(await journalRowsFor(paymentBefore.id)).toHaveLength(1);
      expect((await payrollFor(employees.payment.id)).status).toBe("paid");

      // Old confirmed money with saved v1 daily evidence plus an explicit approved correction
      // marker is not forced through a new finalization-v2 metadata requirement.
      await expect(
        hrAdmin().payroll.markPaid({
          ids: [legacyBefore.id],
          paymentMethod: "bank_transfer",
          paymentReference: `HRMC-${suffix}`,
        })
      ).resolves.toMatchObject({ success: true, count: 1 });
      const paidLegacy = await payrollFor(employees.legacy.id);
      expect(paidLegacy).toMatchObject({
        status: "paid",
        paymentMethod: "bank_transfer",
        paymentReference: `HRMC-${suffix}`,
        cashTransactionId: null,
      });
      expect(await cashRowsFor(legacyBefore.id)).toHaveLength(0);
      expect(await journalRowsFor(legacyBefore.id)).toHaveLength(1);

      // A payroll ID belonging to another store is rejected after scoped lookup and cannot add
      // financial rows to this store.
      const cashBeforeForeignAttempt = await cashRowsFor();
      const journalBeforeForeignAttempt = await journalRowsFor();
      await expectTrpcRejection(
        () =>
          hrAdmin().payroll.markPaid({
            ids: [foreignPayrollId],
            paymentMethod: "cash",
          }),
        "NOT_FOUND"
      );
      expect(await cashRowsFor()).toEqual(cashBeforeForeignAttempt);
      expect(await journalRowsFor()).toEqual(journalBeforeForeignAttempt);
    });
  }
);
