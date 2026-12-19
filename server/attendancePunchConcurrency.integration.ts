/**
 * Regression: two independently verified requests that both observed the same expected
 * direction must never both create accepted punches. This intentionally uses the real
 * MySQL transaction/row locks, while WebAuthn, face ML and private object storage are
 * mocked. It is opt-in because it writes only the dedicated local synthetic database.
 *
 * Run (not run by default):
 * RUN_DB_INTEGRATION=1 RUN_LOCAL_ATTENDANCE_CONCURRENCY_TEST=1 \
 * DATABASE_URL='mysql://...@127.0.0.1:3307/milon_att_20261021_test' \
 * pnpm vitest run server/attendancePunchConcurrency.integration.ts --config vitest.integration.config.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_ATTENDANCE_CONCURRENCY_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_att_20261021_test") {
    throw new Error("Attendance concurrency integration requires the dedicated local synthetic MySQL database.");
  }
}

const faceGate = vi.hoisted(() => {
  let arrived = 0;
  let release: (() => void) | null = null;
  let promise: Promise<void> | null = null;
  let releaseAt = 0;
  let arrivalWaiters: Array<() => void> = [];
  return {
    reset(autoReleaseAt = 0) {
      arrived = 0;
      release = null;
      releaseAt = autoReleaseAt;
      arrivalWaiters = [];
      promise = new Promise<void>((resolve) => { release = resolve; });
    },
    async wait() {
      if (!promise) throw new Error("face gate was not initialized");
      arrived += 1;
      for (const waiter of arrivalWaiters.splice(0)) waiter();
      if (releaseAt > 0 && arrived >= releaseAt) release?.();
      await promise;
    },
    async waitForArrivals(count: number) {
      if (arrived >= count) return;
      await new Promise<void>((resolve) => arrivalWaiters.push(resolve));
    },
    release() { release?.(); },
  };
});

const audit = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("./attendance/webauthn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attendance/webauthn")>();
  return {
    ...actual,
    // The router test targets acceptance serialization after a valid assertion. Counter
    // races are covered by finishAuthentication's own conditional update in production.
    finishAuthentication: vi.fn(async (opts: { storeId: string; employeeId: string }) => {
      const { db, schema } = await import("./db");
      const { and: a, eq: e, isNull } = await import("drizzle-orm");
      const [device] = await db.select().from(schema.attendanceDevices).where(a(
        e(schema.attendanceDevices.storeId, opts.storeId),
        e(schema.attendanceDevices.employeeId, opts.employeeId),
        isNull(schema.attendanceDevices.revokedAt),
      )).limit(1);
      if (!device) throw new TRPCError({ code: "UNAUTHORIZED", message: "no device" });
      return device;
    }),
  };
});

vi.mock("./attendance/face/verify", () => ({
  verifyPunchFace: vi.fn(async () => {
    await faceGate.wait();
    return { faceResult: "match", faceDistance: 0.2, confidence: 0.99, livenessOk: true, flags: [] };
  }),
  buildEnrollmentFace: vi.fn(),
}));
vi.mock("./attendance/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attendance/keys")>();
  return { ...actual, readLivenessToken: vi.fn(() => "turn_left") };
});
vi.mock("./attendance/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attendance/storage")>();
  return { ...actual, uploadAttendanceImage: vi.fn(async () => `attendance-private/lab/${nanoid(8)}.jpg`) };
});
vi.mock("./auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./auth")>();
  return { ...actual, logAuditEvent: audit };
});

function jpeg(): string {
  const bytes = Buffer.alloc(2_000, 7);
  bytes[0] = 0xff; bytes[1] = 0xd8; bytes[2] = 0xff;
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

(enabled ? describe : describe.skip)("attendance accepted-punch transaction concurrency", () => {
  let db: typeof import("./db")["db"];
  let schema: typeof import("./db")["schema"];
  let attendanceRouter: typeof import("./attendanceRouter")["attendanceRouter"];
  const storeId = `att-con-${nanoid(8)}`;
  const otherStoreId = `att-con-other-${nanoid(8)}`;
  const employeeId = `att-con-e-${nanoid(8)}`;
  const openId = `att-con-u-${nanoid(8)}`;
  const deviceId = `att-con-d-${nanoid(8)}`;
  const request = { socket: { remoteAddress: "127.0.0.1" } } as any;

  const employee = () => attendanceRouter.createCaller({
    req: request,
    res: {} as any,
    user: { userId: openId, storeId, role: "user", name: "Concurrency employee" },
  } as any);
  const manager = () => attendanceRouter.createCaller({
    req: request,
    res: {} as any,
    user: { userId: `owner-${storeId}`, storeId, role: "store_admin", name: "Concurrency manager" },
  } as any);
  const otherManager = () => attendanceRouter.createCaller({
    req: request,
    res: {} as any,
    user: { userId: `owner-${otherStoreId}`, storeId: otherStoreId, role: "store_admin", name: "Other manager" },
  } as any);
  const input = () => ({
    challengeId: nanoid(10),
    response: {
      id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key" as const,
      response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln" },
      clientExtensionResults: {},
    },
    lat: 33.3152,
    lng: 44.3661,
    accuracyM: 8,
    selfie: jpeg(),
    challengeFrame: jpeg(),
    livenessToken: "test-token",
  });

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    ({ attendanceRouter } = await import("./attendanceRouter"));
    const now = Date.now();
    await db.insert(schema.stores).values({ id: storeId, name: "Concurrency lab", slug: storeId, ownerOpenId: `owner-${storeId}` } as any);
    await db.insert(schema.stores).values({ id: otherStoreId, name: "Other concurrency lab", slug: otherStoreId, ownerOpenId: `owner-${otherStoreId}` } as any);
    await db.insert(schema.hrEmployees).values({
      id: employeeId, storeId, name: "Concurrency employee", hireDate: "2026-01-01",
      baseSalary: 0, status: "active", isArchived: false,
    } as any);
    await db.insert(schema.users).values({
      openId, storeId, employeeId, role: "user", username: `con_${nanoid(8)}`, name: "Concurrency employee", isActive: true,
    } as any);
    await db.insert(schema.attendanceSettings).values({
      storeId, enabled: true, locationName: "Concurrency lab", lat: 33.3152, lng: 44.3661,
      radiusM: 100, maxAccuracyM: 50, faceMatchEnabled: true, faceLiveness: true,
      faceMatchThreshold: 0.5, graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240,
      earlyLeaveGraceMinutes: 5, overtimeMinMinutes: 30, missingOutAfterHours: 4, weekendDays: [5],
      trackingStartDate: "2026-01-01", createdAt: now, updatedAt: now,
    });
    await db.insert(schema.attendanceDevices).values({
      id: deviceId, storeId, employeeId, credentialId: `cred-${deviceId}`, publicKey: "lab-key", counter: 0,
      transports: ["internal"], rpId: "x-milon.com", createdAt: now,
    });
    await db.insert(schema.attendanceProfiles).values({
      employeeId, storeId, referencePhotoKey: "attendance-private/lab/reference.jpg", faceTemplate: "unused-by-mock",
      faceEnrolledAt: now, biometricConsentAt: now, updatedAt: now,
    });
    await db.insert(schema.hrAttendance).values({
      id: `att-con-day-${nanoid(8)}`, storeId, employeeId, date: "2026-01-02", status: "present", checkInTime: "09:00", checkOutTime: "17:00",
      workingHours: "8.0", source: "punch", markedBy: "punch-engine",
    } as any);
    await db.insert(schema.hrPayroll).values({
      id: `att-con-pay-${nanoid(8)}`, storeId, employeeId, month: 1, year: 2026, baseSalary: 100_000, netSalary: 100_000,
    } as any);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeId));
    await db.delete(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeId));
    await db.delete(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeId));
    await db.delete(schema.attendanceProfiles).where(eq(schema.attendanceProfiles.storeId, storeId));
    await db.delete(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeId));
    await db.delete(schema.attendanceSettings).where(eq(schema.attendanceSettings.storeId, storeId));
    await db.delete(schema.users).where(eq(schema.users.storeId, storeId));
    await db.delete(schema.hrEmployees).where(eq(schema.hrEmployees.storeId, storeId));
    await db.delete(schema.stores).where(eq(schema.stores.id, storeId));
    await db.delete(schema.stores).where(eq(schema.stores.id, otherStoreId));
  });

  it("accepts exactly one of two concurrent requests that both expected check-in", async () => {
    faceGate.reset(2);
    const attempts = await Promise.allSettled([employee().punch(input()), employee().punch(input())]);
    const accepted = attempts.filter((r) => r.status === "fulfilled");
    const rejected = attempts.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(TRPCError);
    expect((rejected[0].reason as TRPCError).code).toBe("CONFLICT");

    const rows = await db.select().from(schema.attendancePunches).where(and(
      eq(schema.attendancePunches.storeId, storeId),
      eq(schema.attendancePunches.employeeId, employeeId),
      eq(schema.attendancePunches.status, "accepted"),
    ));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "in", deviceId });
  });

  it("scopes deletion, clears only the reference fields idempotently, and leaves historical rows and devices intact", async () => {
    const beforeAttendance = await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeId));
    const beforePayroll = await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeId));
    const beforeDevices = await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeId));
    audit.mockClear();

    await expect(otherManager().admin.deleteReference({ employeeId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(manager().admin.deleteReference({ employeeId })).resolves.toEqual({ ok: true, removed: true });
    const [cleared] = await db.select().from(schema.attendanceProfiles).where(and(
      eq(schema.attendanceProfiles.employeeId, employeeId),
      eq(schema.attendanceProfiles.storeId, storeId),
    ));
    expect(cleared).toMatchObject({ referencePhotoKey: null, faceTemplate: null, faceEnrolledAt: null, biometricConsentAt: null });
    expect(await db.select().from(schema.hrAttendance).where(eq(schema.hrAttendance.storeId, storeId))).toEqual(beforeAttendance);
    expect(await db.select().from(schema.hrPayroll).where(eq(schema.hrPayroll.storeId, storeId))).toEqual(beforePayroll);
    expect(await db.select().from(schema.attendanceDevices).where(eq(schema.attendanceDevices.storeId, storeId))).toEqual(beforeDevices);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "attendance.reference_deleted", resource: "hr_employee", resourceId: employeeId,
    }));
    const auditEvent = (audit.mock.calls as unknown[][])[0]?.[0] ?? {};
    expect(JSON.stringify(auditEvent)).not.toContain("reference.jpg");
    expect(JSON.stringify(auditEvent)).not.toContain("unused-by-mock");
    await expect(manager().admin.deleteReference({ employeeId })).resolves.toEqual({ ok: true, removed: false });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("rejects an already-verified punch when deletion wins before the profile lock", async () => {
    const now = Date.now();
    await db.delete(schema.attendancePunches).where(eq(schema.attendancePunches.storeId, storeId));
    await db.update(schema.attendanceProfiles).set({
      referencePhotoKey: "attendance-private/lab/reference-reenrolled.jpg",
      faceTemplate: "reenrolled-template",
      faceEnrolledAt: now,
      biometricConsentAt: now,
      updatedAt: now,
    }).where(and(eq(schema.attendanceProfiles.employeeId, employeeId), eq(schema.attendanceProfiles.storeId, storeId)));
    faceGate.reset();
    const pendingPunch = employee().punch(input());
    await faceGate.waitForArrivals(1);
    await expect(manager().admin.deleteReference({ employeeId })).resolves.toEqual({ ok: true, removed: true });
    faceGate.release();
    await expect(pendingPunch).rejects.toMatchObject({ code: "CONFLICT" });
    const accepted = await db.select().from(schema.attendancePunches).where(and(
      eq(schema.attendancePunches.storeId, storeId),
      eq(schema.attendancePunches.employeeId, employeeId),
      eq(schema.attendancePunches.status, "accepted"),
    ));
    expect(accepted).toHaveLength(0);
  });
});
