/**
 * Real local MySQL acceptance for store-scoped attendance/payroll policy.
 * Only biometric verification, image storage and Redis are stubbed; native
 * compute, readers, sync, appRouter, payroll and SQL transactions are real.
 * Every fixture belongs to this run's random APINT-prefixed stores.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_ATTENDANCE_POLICY_TEST === "1";
function assertIsolatedTarget() {
  const target = new URL(assertDatabaseIntegrationEnvironment());
  if (process.env.NODE_ENV !== "test" || process.env.RUN_DB_INTEGRATION !== "1" ||
    target.protocol !== "mysql:" || target.hostname !== "127.0.0.1" || target.port !== "3307" ||
    target.pathname !== "/milon_attendance_policy_20261106_test" ||
    target.username !== "milon_attendance_policy_runner" || target.search || target.hash) {
    throw new Error("Attendance policy SQL requires its exact isolated loopback test target.");
  }
}
if (enabled) assertIsolatedTarget();

const faceGate = vi.hoisted(() => {
  let arrivals = 0;
  let release: (() => void) | undefined;
  let barrier: Promise<void> | null = null;
  return {
    reset() { arrivals = 0; barrier = new Promise<void>(resolve => { release = resolve; }); },
    async wait() { if (!barrier) return; if (++arrivals === 2) release?.(); await barrier; },
    clear() { release?.(); barrier = null; },
  };
});
vi.mock("./infrastructure/redis", async importOriginal => {
  const actual = await importOriginal<typeof import("./infrastructure/redis")>();
  const client = {
    ping: async () => "PONG", get: async () => null, setex: async () => "OK", keys: async () => [],
    del: async () => 0, publish: async () => 0, quit: async () => "OK",
    pipeline: () => ({ zremrangebyscore() {}, zadd() {}, zcard() {}, expire() {}, exec: async () => [] }),
  };
  return { ...actual, getRedis: () => client as any, getSubscriber: () => client as any };
});
vi.mock("./attendance/webauthn", async importOriginal => {
  const actual = await importOriginal<typeof import("./attendance/webauthn")>();
  return { ...actual, finishAuthentication: async (input: { storeId: string; employeeId: string }) => {
    const { db, schema } = await import("./db");
    const [device] = await db.select().from(schema.attendanceDevices).where(and(
      eq(schema.attendanceDevices.storeId, input.storeId), eq(schema.attendanceDevices.employeeId, input.employeeId),
    )).limit(1);
    if (!device) throw new Error("Missing synthetic authenticated device");
    return device;
  } };
});
vi.mock("./attendance/face/verify", () => ({
  buildEnrollmentFace: vi.fn(),
  verifyPunchFace: async () => { await faceGate.wait(); return {
    faceResult: "match", faceDistance: 0.2, confidence: 0.99, livenessOk: true, flags: [],
  }; },
}));
vi.mock("./attendance/face/engine", () => ({ warmFaceEngine: async () => undefined }));
vi.mock("./attendance/keys", async importOriginal => ({
  ...await importOriginal<typeof import("./attendance/keys")>(), readLivenessToken: () => "turn_left",
}));
vi.mock("./attendance/storage", async importOriginal => ({
  ...await importOriginal<typeof import("./attendance/storage")>(),
  uploadAttendanceImage: async () => `attendance-private/synthetic/${nanoid(8)}.jpg`,
}));

const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+03:00`);
const NOW = at("2026-11-08", "08:00");
const APPROVED_AT = at("2026-11-06", "04:15");
const prefix = `APINT-${nanoid(10)}`;
const storeA = `${prefix}-store-a`;
const storeB = `${prefix}-store-b`;
const managerId = `${prefix}-manager`;
const shiftA = `${prefix}-shift-a`;
const shiftB = `${prefix}-shift-b`;
const policyId = `${prefix}-policy`;
const key = "hr.attendancePayrollPolicy.v1";
const primary = { id: `${prefix}-primary`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-01", endDate: null };
const control = { id: `${prefix}-control`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-01", endDate: "2026-11-05" };
const overtimeA = { id: `${prefix}-ot-a`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-07", endDate: "2026-11-07" };
const policyBoundary = { id: `${prefix}-ot-boundary`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-05", endDate: "2026-11-05" };
const overtimeB = { id: `${prefix}-ot-b`, storeId: storeB, shiftId: shiftB, hireDate: "2026-11-07", endDate: "2026-11-07" };
const foreign = { id: `${prefix}-foreign`, storeId: storeB, shiftId: shiftB, hireDate: "2026-11-01", endDate: "2026-11-05" };
const lockedConfirmed = { id: `${prefix}-locked-c`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-07", endDate: "2026-11-07" };
const lockedPaid = { id: `${prefix}-locked-p`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-07", endDate: "2026-11-07" };
const manual = { id: `${prefix}-manual`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-07", endDate: "2026-11-07" };
const racing = { id: `${prefix}-racing`, storeId: storeA, shiftId: shiftA, hireDate: "2026-11-07", endDate: "2026-11-07" };
const employees = [primary, control, overtimeA, policyBoundary, overtimeB, foreign, lockedConfirmed, lockedPaid, manual, racing];
type Employee = typeof employees[number];
const policy = {
  version: 1, storeId: storeA, overtimePay: { enabled: false, effectiveFrom: "2026-11-06" },
  initialGracePeriods: [{ id: `${prefix}-grace`, employeeId: primary.id, from: "2026-11-01", to: "2026-11-05",
    reason: "Synthetic first-days administrative grace", approvedAt: APPROVED_AT, approvedByUserId: managerId }],
};

(enabled ? describe : describe.skip)("attendance payroll policy on fresh isolated MySQL", () => {
  let db: typeof import("./db")["db"];
  let schema: typeof import("./db")["schema"];
  let pool: typeof import("./db")["pool"];
  let service: typeof import("./attendance/service");
  let approvals: typeof import("./attendance/fullDayApprovals");
  let context: typeof import("./attendance/punchContext");
  let classification: typeof import("./payrollAttendanceClassification");
  let engine: typeof import("../shared/attendance/engine/day");
  let appRouter: typeof import("./routers")["appRouter"];
  let baselineRaw: string;
  let baselineApproval: string;
  let baselineLocked: string;
  let baselineHistory: string;
  let baselineManual: string;
  let baselineShifts: string;
  // Internal createCaller follows fullDayApproval.integration.ts: no Express
  // headers, so no forged HTTP session. Real permissions/subscription remain.
  const req = { socket: { remoteAddress: "127.0.0.1" }, get: () => undefined } as any;
  const admin = (storeId = storeA) => appRouter.createCaller({ req, res: {} as any,
    user: { userId: managerId, storeId, role: "store_admin", name: "Synthetic acceptance manager" } });
  const employeeCaller = () => appRouter.createCaller({ req, res: {} as any,
    user: { userId: `${prefix}-user`, storeId: storeA, role: "user", name: "Synthetic race employee" } });
  const json = (value: unknown) => JSON.stringify(value);
  const whereEmployee = (employee: Employee) => and(eq(schema.hrAttendance.storeId, employee.storeId), eq(schema.hrAttendance.employeeId, employee.id));
  async function employeeRow(employee: Employee) {
    const [row] = await db.select().from(schema.hrEmployees).where(and(eq(schema.hrEmployees.storeId, employee.storeId), eq(schema.hrEmployees.id, employee.id)));
    if (!row) throw new Error("Missing synthetic employee");
    return row;
  }
  async function compute(employee: Employee, from: string, to = from, nowMs = NOW) {
    return service.computeEmployeeRange({ storeId: employee.storeId, employee: await employeeRow(employee),
      settings: await service.getAttendanceSettings(employee.storeId), from, to, nowMs });
  }
  async function projected(employee: Employee, date: string) {
    const rows = await db.select().from(schema.hrAttendance).where(and(whereEmployee(employee), eq(schema.hrAttendance.date, date)));
    expect(rows).toHaveLength(1);
    return rows[0];
  }
  async function payroll(employee: Employee, month = 11) {
    const rows = await db.select().from(schema.hrPayroll).where(and(eq(schema.hrPayroll.storeId, employee.storeId), eq(schema.hrPayroll.employeeId, employee.id), eq(schema.hrPayroll.year, 2026), eq(schema.hrPayroll.month, month)));
    expect(rows).toHaveLength(1);
    return rows[0];
  }
  async function punch(employee: Employee, date: string, kind: "in" | "out", instant: number, tag: string) {
    await db.insert(schema.attendancePunches).values({ id: `${prefix}-${tag}`, storeId: employee.storeId,
      employeeId: employee.id, kind, status: "accepted", serverTime: instant, workDate: date, withinFence: true, createdAt: NOW });
  }
  async function complete(employee: Employee, date: string, inputTime = "15:00", outDate = date, outTime = "23:59") {
    const tag = `${employee.id.slice(prefix.length + 1)}-${date.slice(-2)}`;
    await punch(employee, date, "in", at(date, inputTime), `${tag}-in`);
    await punch(employee, date, "out", at(outDate, outTime), `${tag}-out`);
  }
  async function lockedBytes() {
    // The raw mysql2 TEXT representation preserves the stored JSON bytes too.
    const [rows] = await pool.query("SELECT *, CAST(calculation_snapshot AS CHAR) AS snapshot_text FROM hr_payroll WHERE store_id=? AND employee_id IN (?,?) ORDER BY id", [storeA, lockedConfirmed.id, lockedPaid.id]);
    return json(rows);
  }
  async function rawBytes() {
    const [rows] = await pool.query("SELECT * FROM attendance_punches WHERE store_id IN (?,?) AND employee_id <> ? ORDER BY id", [storeA, storeB, racing.id]);
    return json(rows);
  }
  async function mutationSnapshot() {
    const parts = await Promise.all([
      db.select().from(schema.hrAttendance).where(inArray(schema.hrAttendance.storeId, [storeA, storeB])).orderBy(schema.hrAttendance.id),
      db.select().from(schema.hrPayroll).where(inArray(schema.hrPayroll.storeId, [storeA, storeB])).orderBy(schema.hrPayroll.id),
      db.select().from(schema.auditLog).where(inArray(schema.auditLog.storeId, [storeA, storeB])).orderBy(schema.auditLog.id),
      db.select().from(schema.attendancePunches).where(inArray(schema.attendancePunches.storeId, [storeA, storeB])).orderBy(schema.attendancePunches.id),
      db.select().from(schema.cashRegisterTransactions).where(inArray(schema.cashRegisterTransactions.storeId, [storeA, storeB])).orderBy(schema.cashRegisterTransactions.id),
      db.select().from(schema.journalEntries).where(inArray(schema.journalEntries.storeId, [storeA, storeB])).orderBy(schema.journalEntries.id),
    ]);
    return json(parts);
  }
  async function rejectPrecondition(operation: () => Promise<unknown>) {
    await expect(operation()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  }
  async function noMoney() {
    expect(await db.select().from(schema.cashRegisterTransactions).where(eq(schema.cashRegisterTransactions.storeId, storeA))).toHaveLength(0);
    expect(await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeA))).toHaveLength(0);
  }

  beforeAll(async () => {
    assertIsolatedTarget();
    // Fake Date only: real timers retain functioning MySQL socket deadlines.
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
    ({ db, schema, pool } = await import("./db"));
    service = await import("./attendance/service"); approvals = await import("./attendance/fullDayApprovals");
    context = await import("./attendance/punchContext"); classification = await import("./payrollAttendanceClassification");
    engine = await import("../shared/attendance/engine/day"); ({ appRouter } = await import("./routers"));
    // This read happens only after both independent exact-target guards.
    const [dbIdentity] = await pool.query("SELECT DATABASE() AS db_name");
    expect((dbIdentity as any[])[0].db_name).toBe("milon_attendance_policy_20261106_test");
    console.info(`SYNTHETIC_FIXTURE_PREFIX=${prefix}`);
    await db.insert(schema.stores).values([storeA, storeB].map(id => ({ id, name: "Synthetic attendance-policy fixture", slug: id.toLowerCase(), ownerOpenId: managerId })));
    for (const storeId of [storeA, storeB]) {
      await db.insert(schema.attendanceSettings).values({ storeId, enabled: true, locationName: "Synthetic test fence", lat: 33.3152, lng: 44.3661,
        radiusM: 100, maxAccuracyM: 50, faceMatchEnabled: true, faceLiveness: true, faceMatchThreshold: 0.5,
        graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240, earlyLeaveGraceMinutes: 0,
        overtimeMinMinutes: 30, missingOutAfterHours: 4, weekendDays: [], trackingStartDate: "2026-11-01", updatedBy: managerId, createdAt: NOW, updatedAt: NOW });
    }
    for (const [id, storeId] of [[shiftA, storeA], [shiftB, storeB]]) {
      await db.insert(schema.hrShifts).values({ id, storeId, name: "Synthetic exact 15:00–23:59 original shift", startTime: "15:00", endTime: "23:59",
        allowedDelayMinutes: 10, breakDurationMinutes: 0, lateDeductionPerMinute: 84, earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "1.0", officialHours: "9.0", overtimePricePerHour: 0, isActive: true });
      await db.insert(schema.hrShiftDays).values(Array.from({ length: 7 }, (_, dayOfWeek) => ({
        id: `${id}-day-${dayOfWeek}`, shiftId: id, dayOfWeek, isWorkDay: true,
        // Original Friday override remains 16:00; Saturday stays 15:00.
        customStartTime: dayOfWeek === 5 ? "16:00" : null, customEndTime: null, customOfficialHours: dayOfWeek === 5 ? "8.0" : null,
      })));
    }
    await db.insert(schema.hrEmployees).values(employees.map(employee => ({ ...employee, name: `Synthetic ${employee.id.slice(prefix.length + 1)}`,
      baseSalary: 600_000, salaryCurrency: "IQD", status: "active", isArchived: false })));
    await db.insert(schema.settings).values({ id: policyId, storeId: storeA, key, value: json(policy) });
    await punch(primary, "2026-11-01", "in", at("2026-11-01", "21:40"), "primary-01-in");
    await complete(primary, "2026-11-02"); await complete(primary, "2026-11-04");
    await punch(primary, "2026-11-05", "in", at("2026-11-05", "15:37"), "primary-05-in");
    await complete(primary, "2026-11-07", "15:37", "2026-11-08", "00:30");
    await punch(control, "2026-11-05", "in", at("2026-11-05", "15:37"), "control-05-in");
    await punch(foreign, "2026-11-05", "in", at("2026-11-05", "15:37"), "foreign-05-in");
    await complete(overtimeA, "2026-11-07", "15:00", "2026-11-08", "00:30");
    await complete(policyBoundary, "2026-11-05", "15:00", "2026-11-06", "00:30");
    await complete(overtimeB, "2026-11-07", "15:00", "2026-11-08", "00:30");
    // The existing November 1 overlay uses the real native anchors and snapshot.
    const raw = await service.acceptedPunches(storeA, primary.id, "2026-11-01", "2026-11-01");
    await db.insert(schema.attendanceFullDayApprovals).values({ id: `${prefix}-full-day`, storeId: storeA, employeeId: primary.id, workDate: "2026-11-01",
      ...approvals.acceptedInApprovalAnchors(raw), reason: "Synthetic pre-existing full-day approval",
      approvedByUserId: managerId, approvedAt: at("2026-11-02", "11:00"), originalStateJson: approvals.buildOriginalStateJson({ storeId: storeA, employeeId: primary.id, workDate: "2026-11-01", rawAcceptedPunches: raw }) });
    await db.insert(schema.hrAttendance).values({ id: `${prefix}-archive-attendance`, storeId: storeA, employeeId: primary.id, date: "2026-10-31",
      status: "late", checkInTime: "15:17", checkOutTime: null, workingHours: null, lateMinutes: 7, source: "manual", notes: "Synthetic October immutable archive" });
    await db.insert(schema.hrPayroll).values([
      { id: `${prefix}-archive-payroll`, storeId: storeA, employeeId: primary.id, month: 10, year: 2026, baseSalary: 600_000, deductions: 55_000, netSalary: 545_000, status: "confirmed", notes: "Synthetic prior correction 55000" },
      ...[lockedConfirmed, lockedPaid, manual].map((employee, index) => ({ id: `${prefix}-pay-${index}`, storeId: storeA, employeeId: employee.id,
        month: 11, year: 2026, baseSalary: 600_000, overtimePay: 1234, deductions: 9876, netSalary: 591358,
        status: ["confirmed", "paid", "draft"][index], paidAt: index === 1 ? new Date(at("2026-11-07", "12:00")) : null,
        notes: "Synthetic protected November historical/manual row", calculationSnapshot: { opaqueSyntheticSentinel: `unchanged-${index}` } as any })),
    ]);
    await db.insert(schema.users).values({ openId: `${prefix}-user`, storeId: storeA, employeeId: racing.id, username: `${prefix}-user`, name: "Synthetic race account", role: "user", isActive: true });
    await db.insert(schema.attendanceDevices).values({ id: `${prefix}-device`, storeId: storeA, employeeId: racing.id, credentialId: `${prefix}-credential`, publicKey: "synthetic-authenticated-device", counter: 0, transports: ["internal"], rpId: "synthetic.invalid", createdAt: NOW });
    await db.insert(schema.attendanceProfiles).values({ storeId: storeA, employeeId: racing.id, referencePhotoKey: `attendance-private/${prefix}/reference.jpg`, faceTemplate: "synthetic-stubbed-template", faceEnrolledAt: NOW, biometricConsentAt: NOW, updatedAt: NOW });
    baselineRaw = await rawBytes(); baselineLocked = await lockedBytes();
    baselineApproval = json(await db.select().from(schema.attendanceFullDayApprovals).where(eq(schema.attendanceFullDayApprovals.storeId, storeA)));
    baselineHistory = json([await payroll(primary, 10), await projected(primary, "2026-10-31")]);
    baselineManual = json(await payroll(manual));
    baselineShifts = json([await db.select().from(schema.hrShifts).where(inArray(schema.hrShifts.id, [shiftA, shiftB])).orderBy(schema.hrShifts.id),
      await db.select().from(schema.hrShiftDays).where(inArray(schema.hrShiftDays.shiftId, [shiftA, shiftB])).orderBy(schema.hrShiftDays.id)]);
  }, 60_000);

  afterAll(async () => {
    faceGate.clear();
    try {
      if (!db) return;
      assertIsolatedTarget();
      // Every delete is limited to the two stores CREATED ABOVE, never a table wipe.
      for (const table of [schema.auditLog, schema.cashRegisterTransactions, schema.journalEntries, schema.journalSequences,
        schema.cashRegisterSessions, schema.attendanceFullDayApprovals, schema.hrAttendance, schema.attendancePunches,
        schema.hrPayroll, schema.attendanceProfiles, schema.attendanceDevices, schema.users, schema.hrEmployees, schema.settings, schema.attendanceSettings]) {
        await db.delete(table).where(inArray(table.storeId, [storeA, storeB]));
      }
      await db.delete(schema.hrShiftDays).where(inArray(schema.hrShiftDays.shiftId, [shiftA, shiftB]));
      await db.delete(schema.hrShifts).where(inArray(schema.hrShifts.id, [shiftA, shiftB]));
      await db.delete(schema.stores).where(inArray(schema.stores.id, [storeA, storeB]));
      console.info(`SYNTHETIC_FIXTURE_CLEANUP_OK=${prefix}`);
    } finally { if (pool) await pool.end(); vi.useRealTimers(); }
  }, 60_000);

  it("preserves exact 15:00–23:59, grace 10, after_grace, rate 84 and Friday/Saturday originals", async () => {
    const settings = await service.getAttendanceSettings(storeA);
    const shift = await service.loadEmployeeShift(storeA, shiftA);
    expect(settings).toMatchObject({ graceMinutes: 10, lateCountMode: "after_grace" });
    expect(shift!.shift).toMatchObject({ startTime: "15:00", endTime: "23:59", allowedDelayMinutes: 10, lateDeductionPerMinute: 84 });
    expect(service.shiftDefFor(shift, "2026-11-06", service.dayRules(settings))).toMatchObject({ startTime: "16:00", endTime: "23:59" });
    expect(service.shiftDefFor(shift, "2026-11-07", service.dayRules(settings))).toMatchObject({ startTime: "15:00", endTime: "23:59" });
  });

  it("waives Nov 3 no-IN financially, never fabricating raw presence, checkout or hours", async () => {
    const range = await compute(primary, "2026-11-03"); const day = range.days[0];
    expect(day).toMatchObject({ status: "absent", firstIn: null, lastOut: null, workedMinutes: 0,
      administrativeInitialGrace: { id: policy.initialGracePeriods[0].id, reason: policy.initialGracePeriods[0].reason, approvedAt: APPROVED_AT } });
    expect(range.punches).toHaveLength(0);
    expect(classification.classifyPayrollAttendanceDay(day)).toMatchObject({ kind: "administrative_initial_grace", accumulatorStatus: "present", absenceUnits: 0,
      payrollChargeableLateMinutes: 0, payrollChargeableEarlyLeaveMinutes: 0, knownEarlyLeaveMinutes: null, knownOvertimeMinutes: null, pendingReview: false });
    await admin().attendance.admin.sync({ from: "2026-11-01", to: "2026-11-05" });
    expect(await projected(primary, "2026-11-03")).toMatchObject({ status: "present", checkInTime: null, checkOutTime: null, workingHours: null, lateMinutes: 0, overtimeHours: "0.0" });
  });

  it("retains Nov 5 engine raw37/graced27 and unknown OUT while chargeable grace classification is zero", async () => {
    const day = (await compute(primary, "2026-11-05")).days[0];
    expect(day).toMatchObject({ status: "missing_out", firstIn: at("2026-11-05", "15:37"), lastOut: null, workedMinutes: 0,
      rawLateMinutes: 37, lateMinutes: 27, overtimeMinutes: 0, halfDayAbsence: false });
    expect(classification.classifyPayrollAttendanceDay(day)).toMatchObject({ kind: "missing_out_review", accumulatorStatus: "present", absenceUnits: 0,
      payrollChargeableLateMinutes: 0, knownEarlyLeaveMinutes: null, knownOvertimeMinutes: null, pendingReview: true, reviewReason: "missing_checkout" });
    expect(await projected(primary, "2026-11-05")).toMatchObject({ status: "present", checkInTime: "15:37", checkOutTime: null, workingHours: null, lateMinutes: 0 });
  });

  it("preserves the pre-existing native Nov 1 full-day approval independently of initial grace", async () => {
    const day = (await compute(primary, "2026-11-01")).days[0];
    expect(day).toMatchObject({ status: "missing_out", rawLateMinutes: 400, lateMinutes: 0, firstIn: at("2026-11-01", "21:40"), lastOut: null, workedMinutes: 0,
      administrativeFullDayApproval: { id: `${prefix}-full-day` } });
    expect(day.administrativeInitialGrace).toBeUndefined();
    expect(classification.classifyPayrollAttendanceDay(day)).toMatchObject({ pendingReview: true, knownOvertimeMinutes: null, absenceUnits: 0 });
    expect(json(await db.select().from(schema.attendanceFullDayApprovals).where(eq(schema.attendanceFullDayApprovals.storeId, storeA)))).toBe(baselineApproval);
  });

  it("isolates another employee and another store from the primary employee initial grace", async () => {
    for (const employee of [control, foreign]) {
      const absent = (await compute(employee, "2026-11-03")).days[0];
      expect(absent.administrativeInitialGrace).toBeUndefined();
      expect(classification.classifyPayrollAttendanceDay(absent)).toMatchObject({ accumulatorStatus: "absent", absenceUnits: 1 });
      const late = (await compute(employee, "2026-11-05")).days[0];
      expect(late.administrativeInitialGrace).toBeUndefined();
      expect(classification.classifyPayrollAttendanceDay(late)).toMatchObject({ payrollChargeableLateMinutes: 27, pendingReview: true });
    }
    await expect(admin(storeB).hr.payroll.attendanceReport({ month: 11, year: 2026, employeeId: primary.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("expires grace on Nov 6, rejects future grace and makes Nov 7 late27 with actual after-midnight OUT", async () => {
    const absent = (await compute(primary, "2026-11-06")).days[0];
    expect(absent.administrativeInitialGrace).toBeUndefined();
    expect(classification.classifyPayrollAttendanceDay(absent)).toMatchObject({ absenceUnits: 1 });
    const future = (await compute(primary, "2026-11-03", "2026-11-03", at("2026-11-02", "08:00"))).days[0];
    expect(future.status).toBe("upcoming"); expect(future.administrativeInitialGrace).toBeUndefined();
    const day = (await compute(primary, "2026-11-07")).days[0];
    expect(day).toMatchObject({ firstIn: at("2026-11-07", "15:37"), lastOut: at("2026-11-08", "00:30"), rawLateMinutes: 37, lateMinutes: 27 });
    expect(day.administrativeInitialGrace).toBeUndefined();
    expect(classification.classifyPayrollAttendanceDay(day)).toMatchObject({ payrollChargeableLateMinutes: 27, knownOvertimeMinutes: 0, pendingReview: false });
    // 00:30 is only 31 minutes after 23:59; arrival was 37 minutes late.
    // Native engine offsets overtime against required minutes, so known OT=0.
    const plain = engine.computeDay({ startTime: "15:00", endTime: "23:59", breakMinutes: 0, graceMinutes: 10, weekendDays: [] },
      [{ kind: "in", time: day.firstIn! }, { kind: "out", time: day.lastOut! }], service.dayRules(await service.getAttendanceSettings(storeA)),
      { date: "2026-11-07", nowMs: NOW, isHoliday: false, leaveType: null });
    expect(day).toEqual(plain);
  });

  it("retains genuine 31 overtime minutes in both stores without altering the time engine", async () => {
    for (const employee of [overtimeA, overtimeB]) {
      const day = (await compute(employee, "2026-11-07")).days[0];
      expect(day).toMatchObject({ status: "present", firstIn: at("2026-11-07", "15:00"), lastOut: at("2026-11-08", "00:30"),
        overtimeMinutes: 31, rawLateMinutes: 0, lateMinutes: 0 });
      expect(classification.classifyPayrollAttendanceDay(day)).toMatchObject({ knownOvertimeMinutes: 31, pendingReview: false });
    }
  });

  it("runs actual appRouter hr.payroll.generate: configured store OT pay zero; other store rate-zero fallback positive", async () => {
    expect((await admin().hr.payroll.generate({ month: 11, year: 2026 })).success).toBe(true);
    expect((await admin(storeB).hr.payroll.generate({ month: 11, year: 2026 })).success).toBe(true);
    const configured = await payroll(overtimeA); const fallback = await payroll(overtimeB);
    expect(configured).toMatchObject({ overtimePay: 0, baseSalary: 600_000, deductions: 0, netSalary: 600_000 });
    const expectedFallback = Math.round(0.5 * 600_000 / (30 * 9) * 1.5);
    expect(fallback.overtimePay).toBe(expectedFallback); expect(fallback.overtimePay).toBeGreaterThan(0);
    expect((configured.calculationSnapshot as any).storeOvertimePayPolicy).toEqual({ enabled: false, effectiveFrom: "2026-11-06" });
    expect((fallback.calculationSnapshot as any).storeOvertimePayPolicy).toBeUndefined();
    const evidence = (await payroll(primary)).calculationSnapshot as any;
    expect(evidence.attendanceDeductionEvidence.days.find((day: any) => day.date === "2026-11-03")).toMatchObject({
      absenceUnits: 0, payrollChargeableLateMinutes: 0, classification: "administrative_initial_grace", components: { absence: 0, late: 0, earlyLeave: 0, total: 0 } });
    expect(evidence.attendanceDeductionEvidence.days.find((day: any) => day.date === "2026-11-05")).toMatchObject({
      rawLateMinutes: 37, engineChargeableLateMinutes: 27, payrollChargeableLateMinutes: 0, pendingReview: true,
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 } });
    expect(evidence.attendanceDeductionEvidence.days.find((day: any) => day.date === "2026-11-07")).toMatchObject({
      rawLateMinutes: 37, engineChargeableLateMinutes: 27, payrollChargeableLateMinutes: 27, components: { late: Math.round(27 * 84) } });
    expect((await payroll(primary)).deductions).toBe(Math.round(600_000 / 30) + Math.round(27 * 84));
  }, 60_000);

  it("applies zero overtime pay to a prior-workdate session whose genuine checkout crosses the effective policy date", async () => {
    const day = (await compute(policyBoundary, "2026-11-05")).days[0];
    expect(day).toMatchObject({ firstIn: at("2026-11-05", "15:00"), lastOut: at("2026-11-06", "00:30"), overtimeMinutes: 31 });
    expect(day.administrativeInitialGrace).toBeUndefined();
    expect(await payroll(policyBoundary)).toMatchObject({ overtimePay: 0, deductions: 0, netSalary: 600_000 });
  });

  it("actual payroll report keeps no-IN administrative metadata and unknown physical outputs, but known OT minutes", async () => {
    const report = await admin().hr.payroll.attendanceReport({ month: 11, year: 2026, employeeId: primary.id });
    const employee = report.employees[0]; const noIn = employee.attendance.days.find(day => day.date === "2026-11-03")!;
    expect(noIn).toMatchObject({ checkInTime: null, checkOutTime: null, workedMinutes: null, overtimeMinutes: null, missingCheckout: false,
      administrativeInitialGrace: { id: policy.initialGracePeriods[0].id } });
    expect(noIn.status).toContain("لا توجد بصمة حضور");
    const missing = employee.attendance.days.find(day => day.date === "2026-11-05")!;
    expect(missing).toMatchObject({ rawLateMinutes: 37, lateMinutes: 27, checkOutTime: null, workedMinutes: null, overtimeMinutes: null,
      earlyLeaveMinutes: null, missingCheckout: true, administrativeInitialGrace: { id: policy.initialGracePeriods[0].id } });
    expect(employee.attendance.summary.administrativelyExcusedDays).toBe(1);
    expect(employee.attendance.summary.presentDays).toBe(5);
    expect(employee.attendance.summary.lateMinutes).toBe(27);
    const otReport = await admin().hr.payroll.attendanceReport({ month: 11, year: 2026, employeeId: overtimeA.id });
    expect(otReport.employees[0].attendance.days.find(day => day.date === "2026-11-07")).toMatchObject({ overtimeMinutes: 31 });
    expect(otReport.employees[0].payroll!.overtime).toBe(0);
    expect(otReport.employees[0].storeOvertimePayPolicy).toEqual({ enabled: false, effectiveFrom: "2026-11-06" });
  }, 60_000);

  it("blocks actual confirm and markPaid despite full-day/initial waivers and preserves final raw IN/no financial writes", async () => {
    const rawBefore = await rawBytes(); const initial = await payroll(primary);
    await rejectPrecondition(() => admin().hr.payroll.confirm({ month: 11, year: 2026 }));
    expect(json(await payroll(primary))).toBe(json(initial));
    await db.update(schema.hrPayroll).set({ status: "confirmed" }).where(and(eq(schema.hrPayroll.storeId, storeA), eq(schema.hrPayroll.id, initial.id)));
    const confirmed = json(await payroll(primary));
    await rejectPrecondition(() => admin().hr.payroll.markPaid({ ids: [initial.id], paymentMethod: "cash" }));
    expect(json(await payroll(primary))).toBe(confirmed); await noMoney();
    expect(await rawBytes()).toBe(rawBefore);
    const raw = await service.acceptedPunches(storeA, primary.id, "2026-11-05", "2026-11-05");
    expect(raw).toHaveLength(1); expect(raw[0].kind).toBe("in");
    await db.update(schema.hrPayroll).set({ status: "draft" }).where(and(eq(schema.hrPayroll.storeId, storeA), eq(schema.hrPayroll.id, initial.id)));
  }, 60_000);

  it("keeps confirmed/paid November rows byte-identical, preserves manual draft and October history across regeneration", async () => {
    expect(await lockedBytes()).toBe(baselineLocked); expect(json(await payroll(manual))).toBe(baselineManual);
    await admin().hr.payroll.generate({ month: 11, year: 2026 });
    expect(await lockedBytes()).toBe(baselineLocked); expect(json(await payroll(manual))).toBe(baselineManual);
    expect(json([await payroll(primary, 10), await projected(primary, "2026-10-31")])).toBe(baselineHistory);
    expect(await rawBytes()).toBe(baselineRaw);
    expect(json(await db.select().from(schema.attendanceFullDayApprovals).where(eq(schema.attendanceFullDayApprovals.storeId, storeA)))).toBe(baselineApproval);
  }, 60_000);

  it("malformed policy fails closed in actual compute, sync and generator before any attendance/payroll writes", async () => {
    for (const value of ["{not-json", json({ ...policy, storeId: storeB }), json({ ...policy, overtimePay: { enabled: "false", effectiveFrom: "2026-11-06" } })]) {
      await db.update(schema.settings).set({ value }).where(and(eq(schema.settings.storeId, storeA), eq(schema.settings.id, policyId)));
      try {
        const before = await mutationSnapshot();
        await rejectPrecondition(() => compute(primary, "2026-11-05"));
        await rejectPrecondition(() => admin().attendance.admin.sync({ from: "2026-11-01", to: "2026-11-05" }));
        await rejectPrecondition(() => admin().hr.payroll.generate({ month: 11, year: 2026 }));
        expect(await mutationSnapshot()).toBe(before);
      } finally { await db.update(schema.settings).set({ value: json(policy) }).where(and(eq(schema.settings.storeId, storeA), eq(schema.settings.id, policyId))); }
    }
  }, 60_000);

  it("duplicate native settings policy rows fail closed with no writes and do not poison the other store", async () => {
    const duplicateId = `${prefix}-duplicate-policy`;
    await db.insert(schema.settings).values({ id: duplicateId, storeId: storeA, key, value: json(policy) });
    try {
      const before = await mutationSnapshot();
      await rejectPrecondition(() => compute(primary, "2026-11-05"));
      await rejectPrecondition(() => admin().attendance.admin.sync({ from: "2026-11-01", to: "2026-11-05" }));
      await rejectPrecondition(() => admin().hr.payroll.generate({ month: 11, year: 2026 }));
      expect((await compute(overtimeB, "2026-11-07")).days[0].overtimeMinutes).toBe(31);
      expect(await mutationSnapshot()).toBe(before);
    } finally { await db.delete(schema.settings).where(and(eq(schema.settings.storeId, storeA), eq(schema.settings.id, duplicateId))); }
  }, 60_000);

  it("real SQL terminal resolver binds after-midnight OUT to original Friday/Saturday and respects end+6h expiry", async () => {
    const settings = await service.getAttendanceSettings(storeA); const employeeShift = await service.loadEmployeeShift(storeA, shiftA);
    await punch(racing, "2026-11-06", "in", at("2026-11-06", "16:00"), "resolver-friday-in");
    expect(await context.resolvePunchContext({ storeId: storeA, employeeId: racing.id, employeeShift, settings, nowMs: at("2026-11-07", "00:30") })).toMatchObject({ workDate: "2026-11-06", nextKind: "out" });
    expect(await context.resolvePunchContext({ storeId: storeA, employeeId: racing.id, employeeShift, settings, nowMs: at("2026-11-07", "06:00") })).toMatchObject({ workDate: "2026-11-07", nextKind: "in" });
    await punch(racing, "2026-11-07", "in", at("2026-11-07", "15:00"), "resolver-saturday-in");
    expect(await context.resolvePunchContext({ storeId: storeA, employeeId: racing.id, employeeShift, settings, nowMs: at("2026-11-08", "00:30") })).toMatchObject({ workDate: "2026-11-07", nextKind: "out" });
    expect(await context.resolvePunchContext({ storeId: storeB, employeeId: racing.id, employeeShift: null, settings: await service.getAttendanceSettings(storeB), nowMs: at("2026-11-08", "00:30") })).toMatchObject({ workDate: "2026-11-08", nextKind: "in", latestAccepted: null });
  });

  it("two real pooled SQL transactions racing appRouter after-midnight checkout accept only one OUT on original workdate", async () => {
    // Prove distinct concurrent MySQL connections are available, not an in-memory queue.
    const first = await pool.getConnection(); const second = await pool.getConnection();
    try {
      const [a] = await first.query("SELECT CONNECTION_ID() AS id"); const [b] = await second.query("SELECT CONNECTION_ID() AS id");
      expect((a as any[])[0].id).not.toBe((b as any[])[0].id);
    } finally { first.release(); second.release(); }
    const bytes = Buffer.alloc(2000, 7); bytes[0] = 0xff; bytes[1] = 0xd8; bytes[2] = 0xff;
    const jpeg = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    const input = () => ({ challengeId: nanoid(10), response: { id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key" as const,
      response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln" }, clientExtensionResults: {} },
      lat: 33.3152, lng: 44.3661, accuracyM: 8, selfie: jpeg, challengeFrame: jpeg, livenessToken: "synthetic-stubbed-token" });
    vi.setSystemTime(at("2026-11-08", "00:30")); faceGate.reset();
    try {
      const attempts = await Promise.allSettled([employeeCaller().attendance.punch(input()), employeeCaller().attendance.punch(input())]);
      const accepted = attempts.filter((attempt): attempt is PromiseFulfilledResult<any> => attempt.status === "fulfilled");
      const rejected = attempts.filter((attempt): attempt is PromiseRejectedResult => attempt.status === "rejected");
      expect(accepted).toHaveLength(1); expect(rejected).toHaveLength(1); expect(rejected[0].reason).toMatchObject({ code: "CONFLICT" });
      expect(accepted[0].value).toMatchObject({ kind: "out", workDate: "2026-11-07", serverTime: at("2026-11-08", "00:30") });
      const raw = await service.acceptedPunches(storeA, racing.id, "2026-11-07", "2026-11-07");
      expect(raw).toHaveLength(2); expect(raw.filter(row => row.kind === "out")).toHaveLength(1);
      expect((await compute(racing, "2026-11-07")).days[0].overtimeMinutes).toBe(31);
      expect(await rawBytes()).toBe(baselineRaw); expect(await lockedBytes()).toBe(baselineLocked);
      expect(json([await db.select().from(schema.hrShifts).where(inArray(schema.hrShifts.id, [shiftA, shiftB])).orderBy(schema.hrShifts.id),
        await db.select().from(schema.hrShiftDays).where(inArray(schema.hrShiftDays.shiftId, [shiftA, shiftB])).orderBy(schema.hrShiftDays.id)])).toBe(baselineShifts);
    } finally { faceGate.clear(); vi.setSystemTime(NOW); }
  }, 60_000);
});
