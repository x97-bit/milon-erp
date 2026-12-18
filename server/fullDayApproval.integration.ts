/**
 * Real-MySQL acceptance coverage for the immutable administrative full-day
 * approval overlay. Every row in this suite is synthetic and scoped to a
 * nanoid-suffixed store in the dedicated local test database.
 *
 * The source approval is inserted directly because this change deliberately
 * has no new public management endpoint. The integration assertions exercise
 * the actual approval reader, attendance sync, payroll evidence, and final
 * checkout guard through their real routers.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const REQUIRED_DATABASE = "milon_hr_full_day_20261102_test";
const enabled = process.env.RUN_LOCAL_HR_FULL_DAY_TEST === "1";
const FIXED_NOW = Date.parse("2026-11-02T08:00:00+03:00");
const WORK_DATE = "2026-11-01";
const FIXTURE_PREFIX = "HRFD";

// This guard must run before any dynamic server/db import below. It both
// requires the general integration opt-in and limits this destructive fixture
// to its own loopback *_test database and synthetic test account.
if (enabled) {
  const databaseUrl = assertDatabaseIntegrationEnvironment();
  const target = new URL(databaseUrl);
  const databaseName = decodeURIComponent(target.pathname).replace(/^\/+|\/+$/g, "");
  if (
    target.hostname !== "127.0.0.1" ||
    target.port !== "3307" ||
    decodeURIComponent(target.username) !== "milon_hr_full_day_runner" ||
    databaseName !== REQUIRED_DATABASE
  ) {
    throw new Error("Full-day approval integration requires its dedicated loopback synthetic database.");
  }
}

// Redis is optional infrastructure for these router calls. Keep this SQL
// acceptance suite deterministic and fully local when no Redis server exists.
vi.mock("./infrastructure/redis", async importOriginal => {
  const actual = await importOriginal<typeof import("./infrastructure/redis")>();
  const localRedis = {
    ping: async () => "PONG",
    get: async () => null,
    setex: async () => "OK",
    keys: async () => [],
    del: async () => 0,
    pipeline: () => ({
      zremrangebyscore: () => undefined,
      zadd: () => undefined,
      zcard: () => undefined,
      expire: () => undefined,
      exec: async () => [],
    }),
  };
  return {
    ...actual,
    getRedis: () => localRedis as any,
    getSubscriber: () => localRedis as any,
  };
});

type DbModule = typeof import("./db");
type AttendanceRouter = (typeof import("./attendanceRouter"))["attendanceRouter"];
type HrRouter = (typeof import("./hrRouter"))["hrRouter"];
type AttendanceService = typeof import("./attendance/service");
type FullDayApprovalModule = typeof import("./attendance/fullDayApprovals");

type FixtureEmployee = {
  id: string;
  label: string;
};

type AcceptedPunch = {
  id: string;
  kind: string;
  status: string;
  serverTime: number;
  workDate: string;
};

(enabled ? describe : describe.skip)(
  "administrative full-day approval on isolated MySQL",
  () => {
    let db: DbModule["db"];
    let schema: DbModule["schema"];
    let attendanceRouter: AttendanceRouter;
    let hrRouter: HrRouter;
    let attendanceService: AttendanceService;
    let fullDayApproval: FullDayApprovalModule;

    const suffix = nanoid(10);
    const storeId = `${FIXTURE_PREFIX}-store-${suffix}`;
    const managerId = `${FIXTURE_PREFIX}-manager-${suffix}`;
    const shiftId = `${FIXTURE_PREFIX}-shift-${suffix}`;
    const primary = {
      id: `${FIXTURE_PREFIX}-approved-${suffix}`,
      label: "Synthetic approved full-day employee",
    } satisfies FixtureEmployee;
    const other = {
      id: `${FIXTURE_PREFIX}-other-${suffix}`,
      label: "Synthetic no-approval control employee",
    } satisfies FixtureEmployee;
    const invalid = {
      id: `${FIXTURE_PREFIX}-invalid-${suffix}`,
      label: "Synthetic invalid-approval employee",
    } satisfies FixtureEmployee;
    const racing = {
      id: `${FIXTURE_PREFIX}-race-${suffix}`,
      label: "Synthetic duplicate-approval employee",
    } satisfies FixtureEmployee;
    const employees = [primary, other, invalid, racing];
    const req = { socket: { remoteAddress: "127.0.0.1" } } as any;

    const atBaghdad = (date: string, time: string) =>
      Date.parse(`${date}T${time}:00+03:00`);
    const checkInAt = atBaghdad(WORK_DATE, "21:40");
    const laterInAt = atBaghdad(WORK_DATE, "22:00");
    const approvalId = (employeeId: string, tag: string) =>
      `${FIXTURE_PREFIX}-${tag}-${employeeId.slice(-10)}`;
    const adminContext = () => ({
      req,
      res: {} as any,
      user: {
        userId: managerId,
        storeId,
        role: "store_admin" as const,
        name: "Synthetic full-day manager",
      },
    });
    const attendanceAdmin = () => attendanceRouter.createCaller(adminContext());
    const hrAdmin = () => hrRouter.createCaller(adminContext());

    async function acceptedPunchesFor(employeeId: string): Promise<AcceptedPunch[]> {
      return db
        .select({
          id: schema.attendancePunches.id,
          kind: schema.attendancePunches.kind,
          status: schema.attendancePunches.status,
          serverTime: schema.attendancePunches.serverTime,
          workDate: schema.attendancePunches.workDate,
        })
        .from(schema.attendancePunches)
        .where(and(
          eq(schema.attendancePunches.storeId, storeId),
          eq(schema.attendancePunches.employeeId, employeeId),
          eq(schema.attendancePunches.workDate, WORK_DATE),
          eq(schema.attendancePunches.status, "accepted"),
        ))
        .orderBy(schema.attendancePunches.serverTime, schema.attendancePunches.id);
    }

    async function attendanceFor(employeeId: string) {
      const rows = await db
        .select()
        .from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          eq(schema.hrAttendance.employeeId, employeeId),
          eq(schema.hrAttendance.date, WORK_DATE),
        ));
      expect(rows, "expected one synthetic punch projection").toHaveLength(1);
      return rows[0];
    }

    async function payrollFor(employeeId: string) {
      const rows = await db
        .select()
        .from(schema.hrPayroll)
        .where(and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.employeeId, employeeId),
          eq(schema.hrPayroll.month, 11),
          eq(schema.hrPayroll.year, 2026),
        ));
      expect(rows, "expected one synthetic November payroll").toHaveLength(1);
      return rows[0];
    }

    async function approvalsFor(employeeId: string) {
      return db
        .select()
        .from(schema.attendanceFullDayApprovals)
        .where(and(
          eq(schema.attendanceFullDayApprovals.storeId, storeId),
          eq(schema.attendanceFullDayApprovals.employeeId, employeeId),
          eq(schema.attendanceFullDayApprovals.workDate, WORK_DATE),
        ));
    }

    async function insertNativeApproval(params: {
      employeeId: string;
      id: string;
      acceptedInFingerprint?: string;
      originalStateJson?: string;
    }) {
      const rawAcceptedPunches = await acceptedPunchesFor(params.employeeId);
      const anchors = fullDayApproval.acceptedInApprovalAnchors(rawAcceptedPunches);
      const originalStateJson = fullDayApproval.buildOriginalStateJson({
        storeId,
        employeeId: params.employeeId,
        workDate: WORK_DATE,
        rawAcceptedPunches,
      });
      await db.insert(schema.attendanceFullDayApprovals).values({
        id: params.id,
        storeId,
        employeeId: params.employeeId,
        workDate: WORK_DATE,
        ...anchors,
        acceptedInFingerprint: params.acceptedInFingerprint ?? anchors.acceptedInFingerprint,
        reason: "Synthetic manager-approved full-day and late waiver",
        approvedByUserId: managerId,
        approvedAt: FIXED_NOW,
        originalStateJson: params.originalStateJson ?? originalStateJson,
      } as any);
      return { rawAcceptedPunches, anchors, originalStateJson };
    }

    async function ensurePrimaryApproval() {
      const existing = await approvalsFor(primary.id);
      if (existing.length === 0) {
        return insertNativeApproval({
          employeeId: primary.id,
          id: approvalId(primary.id, "valid"),
        });
      }
      expect(existing).toHaveLength(1);
      const rawAcceptedPunches = await acceptedPunchesFor(primary.id);
      return {
        rawAcceptedPunches,
        anchors: fullDayApproval.acceptedInApprovalAnchors(rawAcceptedPunches),
        originalStateJson: fullDayApproval.buildOriginalStateJson({
          storeId,
          employeeId: primary.id,
          workDate: WORK_DATE,
          rawAcceptedPunches,
        }),
      };
    }

    async function expectTrpcRejection(
      operation: () => Promise<unknown>,
      code: TRPCError["code"] = "PRECONDITION_FAILED",
    ) {
      const outcome = await operation().then(
        () => ({ ok: true as const }),
        error => ({ ok: false as const, error }),
      );
      if (outcome.ok) throw new Error(`Expected ${code} rejection.`);
      if (!(outcome.error instanceof TRPCError)) {
        throw new Error("Expected a tRPC rejection from the real attendance/payroll path.");
      }
      expect(outcome.error.code).toBe(code);
    }

    async function expectUnapprovedHalfDay(employeeId: string) {
      const employee = (await db
        .select()
        .from(schema.hrEmployees)
        .where(and(
          eq(schema.hrEmployees.storeId, storeId),
          eq(schema.hrEmployees.id, employeeId),
        )))
        .at(0);
      expect(employee).toBeTruthy();
      const settings = await attendanceService.getAttendanceSettings(storeId);
      const computed = await attendanceService.computeEmployeeRange({
        storeId,
        employee: employee!,
        settings,
        from: WORK_DATE,
        to: WORK_DATE,
        nowMs: FIXED_NOW,
      });
      expect(computed.days).toHaveLength(1);
      expect(computed.days[0]).toMatchObject({
        status: "missing_out",
        firstIn: checkInAt,
        lastOut: null,
        workedMinutes: 0,
        rawLateMinutes: 400,
        lateMinutes: 0,
        halfDayAbsence: true,
        overtimeMinutes: 0,
      });
      expect(computed.days[0].administrativeFullDayApproval).toBeUndefined();
    }

    beforeAll(async () => {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);

      // Dynamic loading begins only after the exact isolated-database guard.
      ({ db, schema } = await import("./db"));
      ({ attendanceRouter } = await import("./attendanceRouter"));
      ({ hrRouter } = await import("./hrRouter"));
      attendanceService = await import("./attendance/service");
      fullDayApproval = await import("./attendance/fullDayApprovals");

      await db.insert(schema.stores).values({
        id: storeId,
        name: "Synthetic full-day approval fixture",
        slug: `hrfd-${suffix}`,
        ownerOpenId: managerId,
      });
      await db.insert(schema.attendanceSettings).values({
        storeId,
        enabled: true,
        locationName: "Synthetic attendance location",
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
        trackingStartDate: WORK_DATE,
        updatedBy: managerId,
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      } as any);
      await db.insert(schema.hrShifts).values({
        id: shiftId,
        storeId,
        name: "Synthetic 15:00 to 23:00 shift",
        startTime: "15:00",
        endTime: "23:00",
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
        })) as any,
      );
      await db.insert(schema.hrEmployees).values(
        employees.map(employee => ({
          id: employee.id,
          storeId,
          name: employee.label,
          hireDate: WORK_DATE,
          endDate: WORK_DATE,
          shiftId,
          baseSalary: 600_000,
          salaryCurrency: "IQD",
          status: "active",
          isArchived: false,
        })) as any,
      );
      await db.insert(schema.attendancePunches).values(
        employees.map(employee => ({
          id: `${FIXTURE_PREFIX}-in-${employee.id}`,
          storeId,
          employeeId: employee.id,
          kind: "in",
          status: "accepted",
          serverTime: checkInAt,
          workDate: WORK_DATE,
          withinFence: true,
          createdAt: FIXED_NOW,
        })) as any,
      );
    });

    afterAll(async () => {
      try {
        if (!db) return;
        const employeeIds = employees.map(employee => employee.id);
        // Delete fixture-only dependents before their synthetic parents. No row
        // from another store or any non-prefixed employee is ever targeted.
        await db.delete(schema.auditLog).where(eq(schema.auditLog.storeId, storeId));
        await db.delete(schema.cashRegisterTransactions).where(eq(schema.cashRegisterTransactions.storeId, storeId));
        await db.delete(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeId));
        await db.delete(schema.journalSequences).where(eq(schema.journalSequences.storeId, storeId));
        await db.delete(schema.cashRegisterSessions).where(eq(schema.cashRegisterSessions.storeId, storeId));
        await db.delete(schema.attendanceFullDayApprovals).where(eq(schema.attendanceFullDayApprovals.storeId, storeId));
        await db.delete(schema.hrAttendance).where(and(
          eq(schema.hrAttendance.storeId, storeId),
          inArray(schema.hrAttendance.employeeId, employeeIds),
        ));
        await db.delete(schema.attendancePunches).where(and(
          eq(schema.attendancePunches.storeId, storeId),
          inArray(schema.attendancePunches.employeeId, employeeIds),
        ));
        await db.delete(schema.hrPayroll).where(and(
          eq(schema.hrPayroll.storeId, storeId),
          inArray(schema.hrPayroll.employeeId, employeeIds),
        ));
        await db.delete(schema.hrEmployees).where(and(
          eq(schema.hrEmployees.storeId, storeId),
          inArray(schema.hrEmployees.id, employeeIds),
        ));
        await db.delete(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, shiftId));
        await db.delete(schema.hrShifts).where(and(
          eq(schema.hrShifts.storeId, storeId),
          eq(schema.hrShifts.id, shiftId),
        ));
        await db.delete(schema.attendanceSettings).where(eq(schema.attendanceSettings.storeId, storeId));
        await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
      } catch {
        throw new Error("Synthetic full-day approval fixture cleanup failed.");
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the 21:40 November 1 check-in as a raw 400-minute late missing checkout without approval", async () => {
      await expectUnapprovedHalfDay(primary.id);
      await attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE });
      expect(await attendanceFor(primary.id)).toMatchObject({
        source: "punch",
        status: "half_day",
        checkInTime: "21:40",
        checkOutTime: null,
        workingHours: null,
        lateMinutes: 0,
      });
      expect(await approvalsFor(primary.id)).toHaveLength(0);
    });

    it("leaves a different employee without an approval unchanged", async () => {
      await expectUnapprovedHalfDay(other.id);
      await attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE });
      expect(await attendanceFor(other.id)).toMatchObject({
        source: "punch",
        status: "half_day",
        checkInTime: "21:40",
        checkOutTime: null,
        workingHours: null,
        lateMinutes: 0,
      });
      expect(await approvalsFor(other.id)).toHaveLength(0);
    });

    it("uses exact native anchors and snapshot, then remains present with unknown checkout through two syncs", async () => {
      const beforeRawPunches = await acceptedPunchesFor(primary.id);
      const inserted = await ensurePrimaryApproval();
      const [persisted] = await approvalsFor(primary.id);
      expect(persisted).toMatchObject({
        id: approvalId(primary.id, "valid"),
        storeId,
        employeeId: primary.id,
        workDate: WORK_DATE,
        firstAcceptedInPunchId: inserted.anchors.firstAcceptedInPunchId,
        lastAcceptedInPunchId: inserted.anchors.lastAcceptedInPunchId,
        acceptedInFingerprint: inserted.anchors.acceptedInFingerprint,
        originalStateJson: inserted.originalStateJson,
      });
      expect(inserted.anchors.acceptedInCount).toBe(1);
      expect(inserted.anchors.firstAcceptedInServerTime).toBe(checkInAt);
      expect(inserted.anchors.lastAcceptedInServerTime).toBe(checkInAt);

      await attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE });
      await attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE });

      expect(await attendanceFor(primary.id)).toMatchObject({
        source: "punch",
        status: "present",
        checkInTime: "21:40",
        checkOutTime: null,
        workingHours: null,
        overtimeHours: "0.0",
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
      });
      const rawAfterTwoSyncs = await acceptedPunchesFor(primary.id);
      expect(rawAfterTwoSyncs).toEqual(beforeRawPunches);
      expect(rawAfterTwoSyncs).toHaveLength(1);
      expect(rawAfterTwoSyncs[0]).toMatchObject({ kind: "in", serverTime: checkInAt });
      expect(rawAfterTwoSyncs.some(punch => punch.kind === "out")).toBe(false);
    });

    it("writes zero approved-day payroll evidence yet keeps confirm and payment blocked by the live open checkout", async () => {
      await ensurePrimaryApproval();
      const generated = await hrAdmin().payroll.generate({ month: 11, year: 2026 });
      expect(generated.success).toBe(true);

      const primaryPayroll = await payrollFor(primary.id);
      expect(primaryPayroll).toMatchObject({
        status: "draft",
        baseSalary: 600_000,
        deductions: 0,
        netSalary: 600_000,
      });
      const evidence = (primaryPayroll.calculationSnapshot as any)?.attendanceDeductionEvidence;
      expect(evidence).toMatchObject({
        version: 2,
        monthly: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
        review: { pendingMissingCheckoutDates: [WORK_DATE] },
      });
      expect(evidence?.days.find((day: any) => day.date === WORK_DATE)).toMatchObject({
        rawLateMinutes: 400,
        engineChargeableLateMinutes: 0,
        payrollChargeableLateMinutes: 0,
        classification: "missing_out_review",
        absenceUnits: 0,
        halfDayAbsence: false,
        pendingReview: true,
        reviewReason: "missing_checkout",
        components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
        administrativeFullDayApproval: {
          id: approvalId(primary.id, "valid"),
          reason: "Synthetic manager-approved full-day and late waiver",
          approvedAt: new Date(FIXED_NOW).toISOString(),
        },
      });

      const cashBefore = await db.select().from(schema.cashRegisterTransactions)
        .where(eq(schema.cashRegisterTransactions.storeId, storeId));
      const journalBefore = await db.select().from(schema.journalEntries)
        .where(eq(schema.journalEntries.storeId, storeId));
      expect(cashBefore).toHaveLength(0);
      expect(journalBefore).toHaveLength(0);

      await expectTrpcRejection(
        () => hrAdmin().payroll.confirm({ month: 11, year: 2026 }),
      );
      expect((await payrollFor(primary.id)).status).toBe("draft");

      // A pre-existing confirmed payroll must remain subject to exactly the same
      // live-source checkout guard; the full-day waiver cannot produce money.
      await db.update(schema.hrPayroll).set({ status: "confirmed" }).where(and(
        eq(schema.hrPayroll.id, primaryPayroll.id),
        eq(schema.hrPayroll.storeId, storeId),
      ));
      await expectTrpcRejection(
        () => hrAdmin().payroll.markPaid({
          ids: [primaryPayroll.id],
          paymentMethod: "cash",
        }),
      );
      expect((await payrollFor(primary.id)).status).toBe("confirmed");
      expect(await db.select().from(schema.cashRegisterTransactions)
        .where(eq(schema.cashRegisterTransactions.storeId, storeId))).toHaveLength(0);
      expect(await db.select().from(schema.journalEntries)
        .where(eq(schema.journalEntries.storeId, storeId))).toHaveLength(0);
    });

    it("fails closed for cross-scope, forged-hash, malformed-snapshot, and stale native records instead of waiving", async () => {
      await attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE });
      expect(await attendanceFor(invalid.id)).toMatchObject({ status: "half_day", lateMinutes: 0 });

      const raw = await acceptedPunchesFor(invalid.id);
      const foreignSnapshot = fullDayApproval.buildOriginalStateJson({
        storeId: `${FIXTURE_PREFIX}-foreign-${suffix}`,
        employeeId: invalid.id,
        workDate: WORK_DATE,
        rawAcceptedPunches: raw,
      });
      for (const [tag, overrides] of [
        ["foreign", { originalStateJson: foreignSnapshot }],
        ["hash", { acceptedInFingerprint: "0".repeat(64) }],
        ["snapshot", { originalStateJson: "{not-json" }],
      ] as const) {
        const id = approvalId(invalid.id, tag);
        await insertNativeApproval({ employeeId: invalid.id, id, ...overrides });
        await expectTrpcRejection(
          () => attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE }),
        );
        expect(await attendanceFor(invalid.id)).toMatchObject({ status: "half_day", lateMinutes: 0 });
        await db.delete(schema.attendanceFullDayApprovals).where(eq(schema.attendanceFullDayApprovals.id, id));
      }

      const staleApprovalId = approvalId(invalid.id, "stale");
      await insertNativeApproval({ employeeId: invalid.id, id: staleApprovalId });
      const stalePunchId = `${FIXTURE_PREFIX}-stale-in-${suffix}`;
      await db.insert(schema.attendancePunches).values({
        id: stalePunchId,
        storeId,
        employeeId: invalid.id,
        kind: "in",
        status: "accepted",
        serverTime: laterInAt,
        workDate: WORK_DATE,
        withinFence: true,
        createdAt: FIXED_NOW,
      } as any);
      await expectTrpcRejection(
        () => attendanceAdmin().admin.sync({ from: WORK_DATE, to: WORK_DATE }),
      );
      expect(await attendanceFor(invalid.id)).toMatchObject({ status: "half_day", lateMinutes: 0 });
      await db.delete(schema.attendanceFullDayApprovals)
        .where(eq(schema.attendanceFullDayApprovals.id, staleApprovalId));
      await db.delete(schema.attendancePunches).where(eq(schema.attendancePunches.id, stalePunchId));
    });

    it("enforces the store-employee-day unique key under concurrent native approval inserts", async () => {
      const rawAcceptedPunches = await acceptedPunchesFor(racing.id);
      const anchors = fullDayApproval.acceptedInApprovalAnchors(rawAcceptedPunches);
      const originalStateJson = fullDayApproval.buildOriginalStateJson({
        storeId,
        employeeId: racing.id,
        workDate: WORK_DATE,
        rawAcceptedPunches,
      });
      const values = (id: string) => ({
        id,
        storeId,
        employeeId: racing.id,
        workDate: WORK_DATE,
        ...anchors,
        reason: "Synthetic concurrent approval contender",
        approvedByUserId: managerId,
        approvedAt: FIXED_NOW,
        originalStateJson,
      });
      const attempts = await Promise.allSettled([
        db.insert(schema.attendanceFullDayApprovals).values(values(approvalId(racing.id, "race-a")) as any),
        db.insert(schema.attendanceFullDayApprovals).values(values(approvalId(racing.id, "race-b")) as any),
      ]);
      expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
      expect(attempts.filter(attempt => attempt.status === "rejected")).toHaveLength(1);
      expect(await approvalsFor(racing.id)).toHaveLength(1);
      await db.delete(schema.attendanceFullDayApprovals).where(and(
        eq(schema.attendanceFullDayApprovals.storeId, storeId),
        eq(schema.attendanceFullDayApprovals.employeeId, racing.id),
        eq(schema.attendanceFullDayApprovals.workDate, WORK_DATE),
      ));
    });
  },
);
