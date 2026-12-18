/**
 * Smart attendance on a real MySQL 8 database (dedicated local synthetic DB only).
 *
 * Mocked: the passkey cryptography (WebAuthn), the face neural network and private storage.
 * Real: every router rule, the Dawam day engine, hr_attendance sync, payroll and store isolation.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_ATTENDANCE_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_att_20261021_test") {
    throw new Error("Attendance integration tests require the dedicated local synthetic MySQL database.");
  }
}

const face = vi.hoisted(() => ({ next: "match" as string }));

vi.mock("./infrastructure/redis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./infrastructure/redis")>();
  return { ...actual, getRedis: () => { throw new Error("Redis disabled for isolated MySQL integration; use memory fallback"); } };
});

vi.mock("./attendance/webauthn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attendance/webauthn")>();
  return {
    ...actual,
    // Passkey signature checks are the library's job; here: "the registered, non-revoked phone signed".
    finishAuthentication: vi.fn(async (opts: { storeId: string; employeeId: string }) => {
      const { db, schema } = await import("./db");
      const { and: a, eq: e, isNull } = await import("drizzle-orm");
      const [d] = await db.select().from(schema.attendanceDevices).where(a(
        e(schema.attendanceDevices.storeId, opts.storeId),
        e(schema.attendanceDevices.employeeId, opts.employeeId),
        isNull(schema.attendanceDevices.revokedAt),
      )).limit(1);
      if (!d) throw new TRPCError({ code: "FORBIDDEN", message: "no device" });
      return d;
    }),
    verifyRegistration: vi.fn(async (opts: { challengeId: string }) => ({
      credentialId: `cred-${opts.challengeId}-${Math.random().toString(36).slice(2, 8)}`,
      publicKey: "lab-public-key",
      counter: 0,
      transports: ["internal"],
      deviceType: "singleDevice",
      backedUp: false,
      rpId: "x-milon.com",
    })),
  };
});

vi.mock("./attendance/face/verify", () => ({
  verifyPunchFace: vi.fn(async () => ({
    faceResult: face.next,
    faceDistance: face.next === "match" ? 0.31 : 0.72,
    confidence: face.next === "match" ? 0.98 : 0.02,
    livenessOk: null,
    flags: [],
  })),
  buildEnrollmentFace: vi.fn(async () => ({ template: "v1h:LAB-SECRET-TEMPLATE", score: 0.97 })),
}));

vi.mock("./attendance/face/engine", () => ({ warmFaceEngine: vi.fn(async () => undefined) }));

vi.mock("./attendance/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attendance/storage")>();
  return {
    ...actual,
    uploadAttendanceImage: vi.fn(async (i: { storeId: string; kind: string; month: string }) => `attendance-private/${i.storeId}/${i.kind}/${i.month}/${nanoid(8)}.jpg`),
    attendanceImageUrl: vi.fn(async (key: string) => `https://lab.invalid/${key}`),
  };
});

/** Baghdad wall clock -> epoch ms (UTC+3, no DST). */
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+03:00`);

function jpeg(): string {
  const b = Buffer.alloc(2000, 7);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff;
  return `data:image/jpeg;base64,${b.toString("base64")}`;
}

const STORE_LAT = 33.3152;
const STORE_LNG = 44.3661;
const authResponse = {
  id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key" as const,
  response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln" },
  clientExtensionResults: {},
};
const regResponse = {
  id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key" as const,
  response: { clientDataJSON: "e30", attestationObject: "YXR0" },
  clientExtensionResults: {},
};

(enabled ? describe : describe.skip)("smart attendance on isolated MySQL 8", () => {
  let db: typeof import("./db")["db"];
  let schema: typeof import("./db")["schema"];
  let attendanceRouter: typeof import("./attendanceRouter")["attendanceRouter"];
  let hrRouter: typeof import("./hrRouter")["hrRouter"];

  const storeA = `att-a-${nanoid(8)}`;
  const storeB = `att-b-${nanoid(8)}`;
  const ownerA = `att-owner-a-${nanoid(6)}`;
  const ownerB = `att-owner-b-${nanoid(6)}`;
  const empOpenId = `att-emp-${nanoid(6)}`;
  const otherOpenId = `att-other-${nanoid(6)}`;
  const empId = `att-e-${nanoid(8)}`;
  const shiftId = `att-s-${nanoid(8)}`;
  const req = { socket: { remoteAddress: "127.0.0.1" } } as any;

  const caller = (user: { userId: string; storeId: string; role: string; name: string }) =>
    attendanceRouter.createCaller({ req, res: {} as any, user } as any);
  const owner = () => caller({ userId: ownerA, storeId: storeA, role: "store_admin", name: "LAB owner A" });
  const ownerOfB = () => caller({ userId: ownerB, storeId: storeB, role: "store_admin", name: "LAB owner B" });
  const employee = () => caller({ userId: empOpenId, storeId: storeA, role: "user", name: "LAB employee" });
  const hrOwner = () => hrRouter.createCaller({ req, res: {} as any, user: { userId: ownerA, storeId: storeA, role: "store_admin", name: "LAB owner A" } } as any);

  const punch = async (over: Partial<{ lat: number; lng: number; accuracyM: number }> = {}) => {
    const liveness = await employee().faceChallenge();
    return employee().punch({
      challengeId: nanoid(10),
      response: authResponse,
      lat: STORE_LAT,
      lng: STORE_LNG,
      accuracyM: 12,
      selfie: jpeg(),
      challengeFrame: jpeg(),
      livenessToken: liveness.token,
      ...over,
    });
  };
  const punchesOf = () => db.select().from(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeA));
  const dayRow = async (date: string) => {
    const [r] = await db.select().from(schema.hrAttendance).where(and(
      eq(schema.hrAttendance.storeId, storeA), eq(schema.hrAttendance.employeeId, empId), eq(schema.hrAttendance.date, date),
    ));
    return r ?? null;
  };
  const expectCode = async (p: Promise<unknown>, code: string, text?: string) => {
    const err = await p.then(() => null, (e) => e);
    expect(err, `expected ${code}`).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
    if (text) expect((err as TRPCError).message).toContain(text);
  };

  let enrollToken = "";
  let acceptedInId = "";
  const paidLeaveTypeId = `att-paid-${nanoid(8)}`;
  const unpaidLeaveTypeId = `att-unpaid-${nanoid(8)}`;

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    ({ attendanceRouter } = await import("./attendanceRouter"));
    ({ hrRouter } = await import("./hrRouter"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2026-10-12", "08:00"));
    await db.insert(schema.stores).values([
      { id: storeA, name: "LAB store A", slug: storeA, ownerOpenId: ownerA } as any,
      { id: storeB, name: "LAB store B", slug: storeB, ownerOpenId: ownerB } as any,
    ]);
    await db.insert(schema.hrShifts).values({
      id: shiftId, storeId: storeA, name: "LAB 9-5", startTime: "09:00", endTime: "17:00",
      allowedDelayMinutes: 10, breakDurationMinutes: 0, lateDeductionPerMinute: 100,
      earlyLeaveDeductionPerMinute: 50, absentDeductionDays: "1", officialHours: "8", overtimePricePerHour: 0,
    } as any);
    await db.insert(schema.hrEmployees).values({
      id: empId, storeId: storeA, name: "LAB Ahmed", hireDate: "2026-01-01", shiftId,
      baseSalary: 600_000, status: "active", isArchived: false,
    } as any);
    await db.insert(schema.users).values([
      { openId: empOpenId, storeId: storeA, employeeId: empId, role: "user", username: `lab_${nanoid(6)}`, name: "LAB Ahmed", isActive: true } as any,
      { openId: otherOpenId, storeId: storeB, role: "user", username: `lab_${nanoid(6)}`, name: "LAB other", isActive: true } as any,
    ]);
  });

  afterAll(async () => {
    vi.useRealTimers();
    if (!db) return;
    for (const storeId of [storeA, storeB]) {
      await db.delete(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeId));
      await db.delete(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeId));
      await db.delete(schema.attendanceEnrollments).where(eq(schema.attendanceEnrollments.storeId, storeId));
      await db.delete(schema.attendanceChallenges).where(eq(schema.attendanceChallenges.storeId, storeId));
      await db.delete(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.storeId, storeId));
      await db.delete(schema.attendanceSettings).where(eq(schema.attendanceSettings.storeId, storeId));
      await db.delete(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeId));
      await db.delete(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeId));
      await db.delete(schema.hrLeaveApplications).where(eq(schema.hrLeaveApplications.storeId, storeId));
      await db.delete(schema.hrHolidays).where(eq(schema.hrHolidays.storeId, storeId));
      await db.delete(schema.hrLeaveTypes).where(eq(schema.hrLeaveTypes.storeId, storeId));
      await db.delete(schema.hrEmployees).where(eq(schema.hrEmployees.storeId, storeId));
      await db.delete(schema.hrShifts).where(eq(schema.hrShifts.storeId, storeId));
      await db.delete(schema.users).where(eq(schema.users.storeId, storeId));
      await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
    }
  });

  const settings = {
    enabled: true, locationName: "LAB shop", lat: STORE_LAT, lng: STORE_LNG, radiusM: 100, maxAccuracyM: 50,
    faceMatchEnabled: true, faceLiveness: true, faceMatchThreshold: 0.5, graceMinutes: 10,
    lateCountMode: "after_grace" as const, halfDayLateMinutes: 240, earlyLeaveGraceMinutes: 5,
    overtimeMinMinutes: 30, missingOutAfterHours: 4, weekendDays: [5], trackingStartDate: "2026-10-12",
  };

  it("smart schedule CRUD and employee binding are atomic and store-scoped on real MySQL", async () => {
    const created = await hrOwner().shifts.create({
      name: "LAB visible night schedule", startTime: "22:00", endTime: "06:00", allowedDelayMinutes: 15,
      absentDeductionDays: 0, breakDurationMinutes: 0,
      days: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, isWorkDay: true,
        ...(dayOfWeek === 1 ? { customStartTime: "23:00", customEndTime: "07:00" } : {}),
      })),
    });
    const foreignHR = hrRouter.createCaller({ req, res: {} as any, user: { userId: ownerB, storeId: storeB, role: "store_admin", name: "LAB owner B" } } as any);
    try {
      const saved = await hrOwner().shifts.getById({ id: created.id });
      expect(saved.days).toHaveLength(7);
      expect(Number(saved.absentDeductionDays)).toBe(0);
      expect(saved.days.find(d => d.dayOfWeek === 1)?.customStartTime).toBe("23:00");
      await hrOwner().shifts.assignToEmployee({ employeeId: empId, shiftId: created.id });
      const roster = await hrOwner().shifts.roster();
      expect(roster.find(e => e.id === empId)?.shiftId).toBe(created.id);
      expect(Object.keys(roster[0]).sort()).toEqual(["id", "jobTitle", "name", "shiftId"]);
      expect((await hrOwner().shifts.list()).find(s => s.id === created.id)?.assignedCount).toBe(1);

      await expectCode(foreignHR.shifts.delete({ id: created.id }), "NOT_FOUND");
      expect((await hrOwner().shifts.getById({ id: created.id })).days).toHaveLength(7);
      await expectCode(hrOwner().shifts.bulkAssign({ employeeIds: [empId, `missing-${nanoid(8)}`], shiftId }), "BAD_REQUEST");
      expect((await hrOwner().shifts.roster()).find(e => e.id === empId)?.shiftId).toBe(created.id);
      await expectCode(hrOwner().shifts.update({ id: created.id, startTime: "99:99" }), "BAD_REQUEST");
      await hrOwner().shifts.update({ id: created.id, endTime: "07:00" });
      const edited = await hrOwner().shifts.getById({ id: created.id });
      expect(edited.endTime).toBe("07:00");
      expect(edited.days).toHaveLength(7);
      await hrOwner().shifts.delete({ id: created.id });
      expect((await hrOwner().shifts.roster()).find(e => e.id === empId)?.shiftId).toBeNull();
      await expectCode(hrOwner().shifts.getById({ id: created.id }), "NOT_FOUND");
    } finally {
      await hrOwner().shifts.assignToEmployee({ employeeId: empId, shiftId });
      const leftover = await db.select().from(schema.hrShifts).where(eq(schema.hrShifts.id, created.id));
      if (leftover.length) await hrOwner().shifts.delete({ id: created.id });
    }
  });

  it("owner settings: location is required before enabling; employees cannot manage", async () => {
    await expectCode(owner().admin.saveSettings({ ...settings, lat: null, lng: null }), "BAD_REQUEST", "حدّد موقع المتجر");
    const saved = await owner().admin.saveSettings(settings);
    expect(saved.enabled).toBe(true);
    expect(saved.trackingStartDate).toBe("2026-10-12");
    await expectCode(employee().admin.saveSettings(settings), "FORBIDDEN");
    await expectCode(employee().admin.overview(), "FORBIDDEN");
  });

  it("enrollment link: consent required, single use, other stores cannot issue it", async () => {
    await expectCode(ownerOfB().admin.createEnrollment({ employeeId: empId }), "NOT_FOUND");
    const link = await owner().admin.createEnrollment({ employeeId: empId });
    enrollToken = link.path.split("/").pop()!;
    expect(link.path).toMatch(/^\/attendance\/enroll\/[A-Za-z0-9_-]{40,}$/);
    const [stored] = await db.select().from(schema.attendanceEnrollments).where(eq(schema.attendanceEnrollments.storeId, storeA));
    expect(stored.tokenHash).not.toContain(enrollToken); // only the hash is kept
    const pub = attendanceRouter.createCaller({ req, res: {} as any, user: null } as any);
    expect(await pub.enroll.info({ token: enrollToken })).toMatchObject({ state: "valid", employeeName: "LAB Ahmed", faceRequired: true });
    // No consent -> refused, and the link stays usable (no half-registered phone).
    await expectCode(pub.enroll.finish({ token: enrollToken, challengeId: "c1", response: regResponse, biometricConsent: false, photo: jpeg() }), "BAD_REQUEST", "الموافقة");
    expect((await pub.enroll.info({ token: enrollToken })).state).toBe("valid");
    expect(await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeA))).toHaveLength(0);
    const enrollmentLiveness = await pub.enroll.faceChallenge({ token: enrollToken });
    const done = await pub.enroll.finish({ token: enrollToken, challengeId: "c2", response: regResponse, biometricConsent: true, photo: jpeg(), turned: jpeg(), livenessToken: enrollmentLiveness.token });
    expect(done).toMatchObject({ ok: true, face: true });
    await expectCode(pub.enroll.finish({ token: enrollToken, challengeId: "c3", response: regResponse, biometricConsent: true, photo: jpeg(), turned: jpeg(), livenessToken: enrollmentLiveness.token }), "PRECONDITION_FAILED", "مسبقاً");
    expect((await pub.enroll.info({ token: enrollToken })).state).toBe("used");
    const devices = await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeA));
    expect(devices).toHaveLength(1);
    const [profile] = await db.select().from(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.employeeId, empId));
    expect(profile.referencePhotoKey).toMatch(/^attendance-private\//);
    expect(profile.biometricConsentAt).toBeGreaterThan(0);
  });

  it("rejects outside the store, weak GPS and a different face; keeps no outside coordinates or photos", async () => {
    vi.setSystemTime(at("2026-10-12", "09:20"));
    await expectCode(punch({ lat: STORE_LAT + 0.01 }), "FORBIDDEN", "خارج موقع المتجر");
    vi.setSystemTime(at("2026-10-12", "09:21"));
    await expectCode(punch({ accuracyM: 80 }), "BAD_REQUEST", "دقة الموقع ضعيفة");
    vi.setSystemTime(at("2026-10-12", "09:22"));
    face.next = "mismatch";
    await expectCode(punch(), "FORBIDDEN", "الوجه غير مطابق");
    face.next = "uncertain";
    await expectCode(punch(), "FORBIDDEN", "لم نتأكد");
    face.next = "match";
    const rows = await punchesOf();
    expect(rows.map(r => r.rejectReason).sort()).toEqual(["face_mismatch", "face_uncertain", "outside_fence"]);
    for (const r of rows) {
      expect(r.status).toBe("rejected");
      expect(r.lat).toBeNull();
      expect(r.lng).toBeNull();
      expect(r.selfieKey).toBeNull();
    }
    expect(rows.find(r => r.rejectReason === "outside_fence")!.distanceM).toBeGreaterThan(1000);
    expect(await dayRow("2026-10-12")).toBeNull();
  });

  it("accepts check-in, blocks a duplicate, then check-out writes the day with real late and early-leave minutes", async () => {
    vi.setSystemTime(at("2026-10-12", "09:25"));
    const first = await punch();
    acceptedInId = first.id;
    expect(first).toMatchObject({ kind: "in", workDate: "2026-10-12", faceResult: "match" });
    vi.setSystemTime(at("2026-10-12", "09:26"));
    await expectCode(punch(), "CONFLICT", "قبل قليل");
    // Day in progress: visible to the owner as on shift (late), no check-out yet.
    expect(await dayRow("2026-10-12")).toMatchObject({ status: "late", source: "punch", checkInTime: "09:25", checkOutTime: null, lateMinutes: 15, earlyLeaveMinutes: 0 });
    vi.setSystemTime(at("2026-10-12", "16:30"));
    expect(await punch()).toMatchObject({ kind: "out" });
    const row = await dayRow("2026-10-12");
    expect(row).toMatchObject({ status: "late", source: "punch", checkInTime: "09:25", checkOutTime: "16:30", lateMinutes: 15, earlyLeaveMinutes: 30 });
    const [accepted] = (await punchesOf()).filter(r => r.id === acceptedInId);
    expect(accepted.selfieKey).toMatch(/^attendance-private\//);
    expect(accepted.withinFence).toBe(true);
  });

  it("employee screen shows today without the face template", async () => {
    vi.setSystemTime(at("2026-10-12", "16:31"));
    const me = await employee().me();
    expect(me.linked).toBe(true);
    if (!me.linked) return;
    expect(me.nextKind).toBe("in");
    expect(me.hasDevice).toBe(true);
    expect(me.faceEnrolled).toBe(true);
    expect(me.punches.filter(p => p.status === "accepted")).toHaveLength(2);
    expect(JSON.stringify(me)).not.toContain("LAB-SECRET-TEMPLATE");
    const other = await caller({ userId: otherOpenId, storeId: storeB, role: "user", name: "LAB other" }).me();
    expect(other.linked).toBe(false);
  });

  it("punches are the only source: no manual entry, a legacy row is replaced on tracked days", async () => {
    await expectCode((hrOwner().attendance as any).markBulk({ date: "2026-10-13", records: [{ employeeId: empId, status: "present" }] }), "NOT_FOUND");
    // Rows written before manual entry was removed (legacy data): one on a tracked day,
    // one before tracking started.
    vi.setSystemTime(at("2026-10-13", "08:30"));
    await db.insert(schema.hrAttendance).values([
      { id: `att-legacy-${nanoid(6)}`, storeId: storeA, employeeId: empId, date: "2026-10-13", status: "present", checkInTime: "09:00", checkOutTime: "17:00", workingHours: "8.0", source: "manual", markedBy: ownerA },
      { id: `att-legacy-${nanoid(6)}`, storeId: storeA, employeeId: empId, date: "2026-10-11", status: "present", checkInTime: "09:00", checkOutTime: "17:00", workingHours: "8.0", source: "manual", markedBy: ownerA },
    ] as any);
    vi.setSystemTime(at("2026-10-13", "09:40"));
    await punch();
    expect(await dayRow("2026-10-13")).toMatchObject({ status: "late", source: "punch", checkInTime: "09:40", checkOutTime: null, lateMinutes: 30 });
    vi.setSystemTime(at("2026-10-13", "17:00"));
    await punch();
    expect(await dayRow("2026-10-13")).toMatchObject({ status: "late", source: "punch", markedBy: "punch-engine", checkInTime: "09:40", checkOutTime: "17:00", lateMinutes: 30, earlyLeaveMinutes: 0 });
    // History before tracking started is not owned by the engine and stays as it was.
    expect(await dayRow("2026-10-11")).toMatchObject({ status: "present", source: "manual" });
    // The owner sees the punch-derived row through the read-only list.
    const listed = await hrOwner().attendance.list({ date: "2026-10-13" });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ employeeId: empId, source: "punch", status: "late", lateMinutes: 30 });
  });

  it("projects paid/unpaid approved leave without invented punches, and charges only tracked unpaid leave with no real work", async () => {
    await db.insert(schema.hrLeaveTypes).values([
      { id: paidLeaveTypeId, storeId: storeA, name: "LAB paid", isPaid: true, isActive: true },
      { id: unpaidLeaveTypeId, storeId: storeA, name: "LAB unpaid", isPaid: false, isActive: true },
    ] as any);
    await db.insert(schema.hrLeaveApplications).values([
      { id: `att-leave-${nanoid(8)}`, storeId: storeA, employeeId: empId, leaveTypeId: paidLeaveTypeId, startDate: "2026-10-14", endDate: "2026-10-14", totalDays: 1, status: "approved" },
      { id: `att-leave-${nanoid(8)}`, storeId: storeA, employeeId: empId, leaveTypeId: unpaidLeaveTypeId, startDate: "2026-10-15", endDate: "2026-10-15", totalDays: 1, status: "approved" },
      // This is unpaid leave metadata, but accepted punches prove actual work and must win.
      { id: `att-leave-${nanoid(8)}`, storeId: storeA, employeeId: empId, leaveTypeId: unpaidLeaveTypeId, startDate: "2026-10-17", endDate: "2026-10-17", totalDays: 1, status: "approved" },
    ] as any);
    vi.setSystemTime(at("2026-10-17", "09:00"));
    await punch();
    vi.setSystemTime(at("2026-10-17", "17:00"));
    await punch();
    vi.setSystemTime(at("2026-10-18", "08:00"));
    await owner().admin.sync({ from: "2026-10-12", to: "2026-10-18" });
    expect(await dayRow("2026-10-14")).toMatchObject({ status: "day_off", source: "punch", notes: "إجازة معتمدة مدفوعة", checkInTime: null, checkOutTime: null });
    expect(await dayRow("2026-10-15")).toMatchObject({ status: "day_off", source: "punch", notes: "إجازة معتمدة غير مدفوعة", checkInTime: null, checkOutTime: null });
    expect(await dayRow("2026-10-16")).toBeNull(); // Friday weekend
    expect(await dayRow("2026-10-17")).toMatchObject({ status: "present", source: "punch", checkInTime: "09:00", checkOutTime: "17:00" });
    expect(await dayRow("2026-10-18")).toBeNull(); // today, before the shift
    expect(await dayRow("2026-10-11")).toMatchObject({ source: "manual" }); // before tracking started: untouched
    // The absence penalty may be two days; approved unpaid leave still costs only one.
    await db.update(schema.hrShifts).set({ absentDeductionDays: "2.0" }).where(eq(schema.hrShifts.id, shiftId));
    await hrOwner().payroll.generate({ month: 10, year: 2026 });
    const [pay] = await db.select().from(schema.hrPayroll).where(and(eq(schema.hrPayroll.storeId, storeA), eq(schema.hrPayroll.employeeId, empId)));
    // One unpaid leave workday x 20,000 + (15 + 30) late min x 100 + 30 early min x 50.
    // Paid leave and the day that was actually worked while marked leave have no absence charge.
    expect(pay.deductions).toBe(26_000);
    expect(pay.netSalary).toBe(574_000);
    expect(pay.deductionNotes).toContain("إجازة غير مدفوعة 1 يوم");
  });

  it("refreshes an older selected day and removes a stale absence projection after a holiday is approved", async () => {
    vi.setSystemTime(at("2026-10-19", "08:00"));
    const before = await hrOwner().attendance.list({ date: "2026-10-18" });
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ status: "absent", source: "punch" });
    const punchCount = (await db.select().from(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeA))).length;
    await db.insert(schema.hrHolidays).values({ id: `att-holiday-${nanoid(8)}`, storeId: storeA, name: "LAB newly approved holiday", date: "2026-10-18", isRecurring: false });
    expect(await hrOwner().attendance.list({ date: "2026-10-18" })).toHaveLength(0);
    expect(await dayRow("2026-10-18")).toBeNull();
    expect((await db.select().from(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeA))).length).toBe(punchCount);
    expect(await dayRow("2026-10-11")).toMatchObject({ source: "manual" });
    await expectCode(hrOwner().attendance.list({ date: "2026-02-30" }), "BAD_REQUEST");
    await expectCode(hrOwner().attendance.list({ month: 1.5, year: 2026 }), "BAD_REQUEST");
  });

  it("another store sees nothing of this store", async () => {
    const ov = await ownerOfB().admin.overview();
    expect(ov.employees).toHaveLength(0);
    expect(ov.punches).toHaveLength(0);
    expect(await ownerOfB().admin.punches({ from: "2026-10-01", to: "2026-10-31" })).toHaveLength(0);
    await expectCode(ownerOfB().admin.punchPhoto({ punchId: acceptedInId, which: "selfie" }), "NOT_FOUND");
    await expectCode(ownerOfB().admin.referencePhoto({ employeeId: empId }), "NOT_FOUND");
    await expectCode(ownerOfB().admin.revokeDevice({ employeeId: empId }), "NOT_FOUND");
    const mine = await owner().admin.punchPhoto({ punchId: acceptedInId, which: "selfie" });
    expect(mine.url).toContain("attendance-private/");
  });

  it("deletes only the face reference, keeps payroll and accepted history, then allows a fresh enrollment", async () => {
    const beforePunches = (await punchesOf()).filter(p => p.status === "accepted");
    const beforeRows = await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeA));
    const beforePayroll = await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeA));
    const beforeDevices = await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeA));
    await expectCode(ownerOfB().admin.deleteReference({ employeeId: empId }), "NOT_FOUND");
    await expectCode(employee().admin.deleteReference({ employeeId: empId }), "FORBIDDEN");
    expect(await owner().admin.deleteReference({ employeeId: empId })).toMatchObject({ ok: true, removed: true });
    const [cleared] = await db.select().from(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.employeeId, empId));
    expect(cleared).toMatchObject({ referencePhotoKey: null, faceTemplate: null, faceEnrolledAt: null, biometricConsentAt: null });
    expect(await owner().admin.deleteReference({ employeeId: empId })).toMatchObject({ ok: true, removed: false });
    await expectCode(owner().admin.referencePhoto({ employeeId: empId }), "NOT_FOUND");
    expect((await punchesOf()).filter(p => p.status === "accepted")).toEqual(beforePunches);
    expect(await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeA))).toEqual(beforeRows);
    expect(await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeA))).toEqual(beforePayroll);
    expect(await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeA))).toEqual(beforeDevices);
    // A legacy template can outlive its image key; deletion must still remove it.
    await db.update(schema.attendanceProfiles).set({ faceTemplate: "LAB-LEGACY-ONLY", faceEnrolledAt: Date.now() })
      .where(eq(schema.attendanceProfiles.employeeId, empId));
    expect(await owner().admin.deleteReference({ employeeId: empId })).toMatchObject({ ok: true, removed: true });
    const [legacyCleared] = await db.select().from(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.employeeId, empId));
    expect(legacyCleared.faceTemplate).toBeNull();
    expect(legacyCleared.faceEnrolledAt).toBeNull();
    face.next = "no_reference";
    await expectCode(punch(), "FORBIDDEN", "لا توجد صورة مرجعية");
    face.next = "match";
    const link = await owner().admin.createEnrollment({ employeeId: empId });
    const token = link.path.split("/").pop()!;
    const pub = attendanceRouter.createCaller({ req, res: {} as any, user: null } as any);
    const challenge = await pub.enroll.faceChallenge({ token });
    await pub.enroll.finish({ token, challengeId: "fresh-reference", response: regResponse, biometricConsent: true, photo: jpeg(), turned: jpeg(), livenessToken: challenge.token });
    const [fresh] = await db.select().from(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.employeeId, empId));
    expect(fresh.referencePhotoKey).toMatch(/^attendance-private\//);
    expect(fresh.faceTemplate).not.toBeNull();
    expect(fresh.faceEnrolledAt).not.toBeNull();
    expect((await punchesOf()).filter(p => p.status === "accepted")).toEqual(beforePunches);
  });

  it("updates the employee salary only, preserves saved payroll and punches, and excludes salary from attendance overview", async () => {
    const beforePunches = await punchesOf();
    const beforeAttendance = await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeA));
    const beforePayroll = await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeA));
    const [beforeEmployee] = await db.select().from(schema.hrEmployees).where(eq(schema.hrEmployees.id, empId));
    await hrOwner().employees.update({ id: empId, baseSalary: 750_000, salaryCurrency: "IQD" });
    const updated = await hrOwner().employees.getById({ id: empId });
    expect(updated).toMatchObject({ baseSalary: 750_000, salaryCurrency: "IQD", shiftId: beforeEmployee.shiftId, name: beforeEmployee.name });
    expect(await punchesOf()).toEqual(beforePunches);
    expect(await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeA))).toEqual(beforeAttendance);
    expect(await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeA))).toEqual(beforePayroll);
    const overview = await owner().admin.overview();
    const overviewEmployee = overview.employees.find(row => row.id === empId);
    expect(overviewEmployee).not.toHaveProperty("baseSalary");
    expect(overviewEmployee).not.toHaveProperty("salaryCurrency");
  });

  it("revoking the phone stops punching until a new link is used", async () => {
    await owner().admin.revokeDevice({ employeeId: empId });
    await expectCode(employee().punchBegin({ origin: "https://x-milon.com" }), "PRECONDITION_FAILED", "لا يوجد جهاز مسجّل");
    const pub = attendanceRouter.createCaller({ req, res: {} as any, user: null } as any);
    expect((await pub.enroll.info({ token: enrollToken })).state).toBe("used");
  });
});
