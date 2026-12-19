/**
 * Smart attendance (Dawam engine inside Milon).
 *
 * Employee punch, in this order (cheap checks first, like Dawam employeeApp.punch):
 *   1. Fresh passkey (Face ID / fingerprint) of the device bound to this employee, single-use challenge.
 *   2. Server time only.
 *   3. Location sanity + accuracy limit.
 *   4. Selfie + head-turn liveness token.
 *   5. Duplicate guard, in/out alternation.
 *   6. Geofence (one store location) -> outside = REJECTED (owner decision, no review queue).
 *   7. Face match against the encrypted reference template -> anything but "match" = REJECTED.
 *   8. Private images, punch row, hr_attendance sync (punches are the only source).
 * Rejected attempts after a valid passkey are kept without images or outside coordinates.
 */
import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, isNull, lte, gt } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema } from "./db";
import { logAuditEvent } from "./auth";
import { router, protectedProcedure, publicProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { rateLimit } from "./middleware/trpcRateLimit";
import { clientIp } from "./middleware/requestPrincipal";
import { PlaceSearchUnavailable, searchPlaces } from "./attendance/placeSearch";
import { DAY_STATUS_AR } from "../shared/attendance/engine/day";
import { evaluateFence, isImpossibleTravel, isValidLatLng } from "../shared/attendance/engine/geo";
import { addDays, DATE_RE } from "../shared/attendance/engine/time";
import { FACE_RESULT_AR, LIVENESS_AR } from "../shared/attendance/engine/face";
import {
  ATTENDANCE_ACCURACY_MAX_M,
  ATTENDANCE_ACCURACY_MIN_M,
  ATTENDANCE_DUPLICATE_PUNCH_MS,
  ATTENDANCE_ENROLL_TTL_MS,
  ATTENDANCE_RADIUS_MAX_M,
  ATTENDANCE_RADIUS_MIN_M,
  attendanceRejectLabel,
  type AttendanceRejectReason,
} from "../shared/attendance/constants";
import {
  activeDevices,
  beginAuthentication,
  beginRegistration,
  finishAuthentication,
  parseAttendanceOrigin,
  verifyRegistration,
} from "./attendance/webauthn";
import { issueLivenessToken, readLivenessToken } from "./attendance/keys";
import { attendanceImageUrl, decodeAttendanceJpeg, uploadAttendanceImage } from "./attendance/storage";
import { buildEnrollmentFace, verifyPunchFace } from "./attendance/face/verify";
import { warmFaceEngine } from "./attendance/face/engine";
import { requiredAttendanceSecurityError } from "./attendance/attendancePolicy";
import { createMissingCheckoutCorrection } from "./attendance/checkoutCorrections";
import { resolvePunchContext } from "./attendance/punchContext";
import {
  computeEmployeeRange,
  employeeForAccount,
  getAttendanceSettings,
  getStoreEmployee,
  hasLocation,
  isEmployeeActive,
  loadEmployeeShift,
  syncEmployeeAttendance,
  syncStoreAttendance,
  todayInBaghdad,
  type AttendanceEmployee,
} from "./attendance/service";

// ------------------------------------------------------------------ input shapes (Dawam _schemas.ts)
const b64url = z.string().max(4096).regex(/^[A-Za-z0-9_-]*={0,2}$/);
const zRegistrationResponse = z.object({
  id: b64url,
  rawId: b64url,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: b64url,
    attestationObject: z.string().max(16384),
    transports: z.array(z.string().max(32)).max(10).optional(),
    authenticatorData: z.string().max(16384).optional(),
    publicKey: z.string().max(4096).optional(),
    publicKeyAlgorithm: z.number().optional(),
  }).passthrough(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
});
const zAuthenticationResponse = z.object({
  id: b64url,
  rawId: b64url,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: b64url,
    authenticatorData: b64url,
    signature: b64url,
    userHandle: b64url.optional(),
  }).passthrough(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
});
const zJpeg = z.string().max(600_000);
const zOrigin = z.string().url().max(255);
const zToken = z.string().min(20).max(128).regex(/^[A-Za-z0-9_-]+$/);
const zDate = z.string().regex(DATE_RE);
const missingCheckoutCorrectionInput = z.object({
  employeeId: z.string().trim().min(1).max(64),
  date: zDate,
  checkOutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** Explicit date supports overnight shifts. It is validated again against the work date in the service. */
  checkoutDate: zDate.optional(),
  /** Alternative convenience flag for the next date of an overnight shift. */
  nextDay: z.boolean().optional(),
  reason: z.string().trim().min(1).max(1000),
});

// ------------------------------------------------------------------ rate limits
const punchBeginLimit = rateLimit({ maxRequests: 20, windowMs: 5 * 60_000, keyBy: "user", keyPrefix: "att-punch-begin", message: "محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة" });
const faceChallengeLimit = rateLimit({ maxRequests: 30, windowMs: 5 * 60_000, keyBy: "user", keyPrefix: "att-face-challenge", message: "محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة" });
const punchLimit = rateLimit({ maxRequests: 10, windowMs: 5 * 60_000, keyBy: "user", keyPrefix: "att-punch", message: "محاولات بصمة كثيرة. انتظر 5 دقائق ثم أعد المحاولة" });
const enrollReadLimit = rateLimit({ maxRequests: 40, windowMs: 10 * 60_000, keyBy: "token+ip", keyPrefix: "att-enroll-read", message: "محاولات كثيرة على رابط التسجيل" });
const enrollWriteLimit = rateLimit({ maxRequests: 30, windowMs: 10 * 60_000, keyBy: "token+ip", keyPrefix: "att-enroll-write", message: "محاولات كثيرة على رابط التسجيل. انتظر قليلاً" });
const placeSearchLimit = rateLimit({ maxRequests: 30, windowMs: 5 * 60_000, keyBy: "store+user", keyPrefix: "att-place-search", message: "بحث كثير عن الأماكن. انتظر قليلاً ثم أعد المحاولة" });

// ------------------------------------------------------------------ helpers
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const punchSubject = (storeId: string, employeeId: string) => `p:${storeId}:${employeeId}`;
const enrollSubject = (enrollmentId: string) => `e:${enrollmentId}`;

function userAgentOf(req: { headers?: Record<string, unknown> } | undefined): string | null {
  const ua = req?.headers?.["user-agent"];
  return typeof ua === "string" ? ua.slice(0, 255) : null;
}

/** The page origin the browser reports must match the request's Origin header when present. */
function assertSameOrigin(req: { headers?: Record<string, unknown> } | undefined, origin: string) {
  const header = req?.headers?.origin;
  if (typeof header === "string" && header && header.replace(/\/+$/, "") !== origin.replace(/\/+$/, "")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "عنوان الصفحة غير مطابق. افتح النظام من الرابط الرسمي" });
  }
}

async function requireLinkedEmployee(ctx: { user: { storeId: string; userId: string } }): Promise<AttendanceEmployee> {
  const emp = await employeeForAccount(ctx.user.storeId, ctx.user.userId);
  if (!emp) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "حسابك غير مربوط بملف موظف. راجع صاحب المتجر" });
  if (!isEmployeeActive(emp)) throw new TRPCError({ code: "FORBIDDEN", message: "ملف الموظف غير نشط" });
  return emp;
}

/** Attendance has no face/liveness opt-out; legacy disabled rows fail closed. */
function requireMandatoryAttendanceSecurity(settings: { faceMatchEnabled: boolean; faceLiveness: boolean }) {
  const message = requiredAttendanceSecurityError(settings);
  if (message) throw new TRPCError({ code: "PRECONDITION_FAILED", message });
}

async function storeName(storeId: string): Promise<string> {
  const [s] = await db.select({ name: schema.stores.name }).from(schema.stores).where(eq(schema.stores.id, storeId)).limit(1);
  return s?.name?.trim() || "ميلون";
}

function publicPunch(p: typeof schema.attendancePunches.$inferSelect) {
  return {
    id: p.id,
    kind: p.kind as "in" | "out",
    status: p.status as "accepted" | "rejected",
    rejectReason: p.rejectReason,
    rejectLabel: attendanceRejectLabel(p.rejectReason),
    serverTime: p.serverTime,
    workDate: p.workDate,
    distanceM: p.distanceM === null ? null : Math.round(p.distanceM),
    accuracyM: p.accuracyM === null ? null : Math.round(p.accuracyM),
    faceResult: p.faceResult,
    faceLabel: p.faceResult ? (FACE_RESULT_AR as Record<string, string>)[p.faceResult] ?? p.faceResult : null,
    hasSelfie: Boolean(p.selfieKey),
    hasChallenge: Boolean(p.challengeKey),
  };
}

/** Load an enrollment link by its raw token; returns null when unknown. */
async function enrollmentByToken(token: string) {
  const [row] = await db.select().from(schema.attendanceEnrollments)
    .where(eq(schema.attendanceEnrollments.tokenHash, sha256(token))).limit(1);
  return row ?? null;
}

function enrollmentState(row: typeof schema.attendanceEnrollments.$inferSelect | null, now = Date.now()) {
  if (!row) return "invalid" as const;
  if (row.revokedAt) return "revoked" as const;
  if (row.usedAt) return "used" as const;
  if (row.expiresAt <= now) return "expired" as const;
  return "valid" as const;
}

async function requireValidEnrollment(token: string) {
  const row = await enrollmentByToken(token);
  const state = enrollmentState(row);
  if (state !== "valid" || !row) {
    const msg = state === "used" ? "تم استخدام رابط التسجيل مسبقاً. اطلب رابطاً جديداً"
      : state === "expired" ? "انتهت صلاحية رابط التسجيل. اطلب رابطاً جديداً"
      : state === "revoked" ? "أُلغي رابط التسجيل. اطلب رابطاً جديداً"
      : "رابط التسجيل غير صالح";
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: msg });
  }
  const emp = await getStoreEmployee(row.storeId, row.employeeId);
  if (!isEmployeeActive(emp)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ملف الموظف غير نشط" });
  return { row, emp };
}

function affectedRows(result: unknown): number {
  const r = result as { affectedRows?: number } | Array<{ affectedRows?: number }>;
  return Number((Array.isArray(r) ? r[0]?.affectedRows : r?.affectedRows) ?? 0);
}

// ------------------------------------------------------------------ employee procedures
const employeeRouter = router({
  /** Everything the employee punch screen needs. Never exposes the face template or other employees. */
  me: protectedProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const emp = await employeeForAccount(storeId, ctx.user.userId);
    const s = await getAttendanceSettings(storeId);
    const base = {
      enabled: s.enabled && hasLocation(s),
      settingsEnabled: s.enabled,
      locationConfigured: hasLocation(s),
      location: hasLocation(s) ? { name: s.locationName, lat: s.lat, lng: s.lng, radiusM: s.radiusM } : null,
      maxAccuracyM: s.maxAccuracyM,
      faceMatchEnabled: s.faceMatchEnabled,
      faceLiveness: s.faceLiveness,
      serverNow: Date.now(),
    };
    if (!emp || !isEmployeeActive(emp)) return { ...base, linked: false as const };
    const es = await loadEmployeeShift(storeId, emp.shiftId);
    const now = Date.now();
    const { workDate, nextKind } = await resolvePunchContext({ storeId, employeeId: emp.id, employeeShift: es, settings: s, nowMs: now });
    const [{ days }, devices, [profile], todays] = await Promise.all([
      computeEmployeeRange({ storeId, employee: emp, settings: s, from: workDate, to: workDate, nowMs: now }),
      activeDevices(storeId, emp.id),
      db.select({ faceEnrolledAt: schema.attendanceProfiles.faceEnrolledAt }).from(schema.attendanceProfiles)
        .where(and(eq(schema.attendanceProfiles.employeeId, emp.id), eq(schema.attendanceProfiles.storeId, storeId))).limit(1),
      db.select().from(schema.attendancePunches).where(and(
        eq(schema.attendancePunches.storeId, storeId),
        eq(schema.attendancePunches.employeeId, emp.id),
        eq(schema.attendancePunches.workDate, workDate),
      )).orderBy(schema.attendancePunches.serverTime, schema.attendancePunches.id),
    ]);
    const day = days[days.length - 1] ?? null;
    return {
      ...base,
      linked: true as const,
      employee: { id: emp.id, name: emp.name },
      workDate,
      day: day ? {
        status: day.status,
        statusLabel: DAY_STATUS_AR[day.status],
        scheduledStart: day.scheduledStart,
        scheduledEnd: day.scheduledEnd,
        firstIn: day.firstIn,
        lastOut: day.lastOut,
        workedMinutes: day.workedMinutes,
        lateMinutes: day.lateMinutes,
        earlyLeaveMinutes: day.earlyLeaveMinutes,
        overtimeMinutes: day.overtimeMinutes,
      } : null,
      shift: es ? { name: es.shift.name, startTime: es.shift.startTime, endTime: es.shift.endTime } : null,
      nextKind,
      punches: todays.map(publicPunch),
      hasDevice: devices.length > 0,
      deviceLabel: devices[0]?.label ?? null,
      faceEnrolled: Boolean(profile?.faceEnrolledAt),
    };
  }),

  /** The employee's own month (engine view). */
  myMonth: protectedProcedure.input(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await requireLinkedEmployee(ctx);
    const s = await getAttendanceSettings(storeId);
    const from = `${input.month}-01`;
    const today = todayInBaghdad();
    const monthEnd = addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1);
    const to = monthEnd < today ? monthEnd : today;
    if (from > to) return { days: [] };
    const { days } = await computeEmployeeRange({ storeId, employee: emp, settings: s, from, to });
    return {
      days: days.reverse().map(d => ({
        date: d.date,
        status: d.status,
        statusLabel: DAY_STATUS_AR[d.status],
        firstIn: d.firstIn,
        lastOut: d.lastOut,
        workedMinutes: d.workedMinutes,
        lateMinutes: d.lateMinutes,
        earlyLeaveMinutes: d.earlyLeaveMinutes,
        overtimeMinutes: d.overtimeMinutes,
        halfDayAbsence: d.halfDayAbsence,
      })),
    };
  }),

  punchBegin: protectedProcedure.use(punchBeginLimit).input(z.object({ origin: zOrigin })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await requireLinkedEmployee(ctx);
    const s = await getAttendanceSettings(storeId);
    if (!s.enabled || !hasLocation(s)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "البصمة الذكية غير مفعّلة في هذا المتجر" });
    requireMandatoryAttendanceSecurity(s);
    assertSameOrigin(ctx.req, input.origin);
    const allow = await activeDevices(storeId, emp.id);
    if (!allow.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يوجد جهاز مسجّل. اطلب رابط تسجيل من صاحب المتجر" });
    return beginAuthentication({ storeId, employeeId: emp.id, allow, webOrigin: input.origin });
  }),

  /** Random head-turn challenge for the next punch (signed, 5 minutes). Also warms the face engine. */
  faceChallenge: protectedProcedure.use(faceChallengeLimit).mutation(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const emp = await requireLinkedEmployee(ctx);
    const s = await getAttendanceSettings(storeId);
    requireMandatoryAttendanceSecurity(s);
    void warmFaceEngine();
    const t = issueLivenessToken(punchSubject(storeId, emp.id));
    return { ...t, label: LIVENESS_AR[t.action] };
  }),

  punch: protectedProcedure.use(punchLimit).input(z.object({
    challengeId: z.string().min(1).max(64),
    response: zAuthenticationResponse,
    lat: z.number().finite(),
    lng: z.number().finite(),
    accuracyM: z.number().finite().min(0).max(100_000),
    selfie: zJpeg.nullable(),
    challengeFrame: zJpeg.nullable().optional(),
    livenessToken: z.string().max(400).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await requireLinkedEmployee(ctx);
    const s = await getAttendanceSettings(storeId);
    if (!s.enabled || !hasLocation(s)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "البصمة الذكية غير مفعّلة في هذا المتجر" });
    requireMandatoryAttendanceSecurity(s);

    // 1) Fresh Face ID / fingerprint of this employee's registered phone (single-use challenge).
    const device = await finishAuthentication({ storeId, employeeId: emp.id, challengeId: input.challengeId, response: input.response as never });
    const now = Date.now(); // server time is the only time that counts
    const ip = clientIp(ctx.req) || null;
    const ua = userAgentOf(ctx.req as never);

    // 2) Location sanity
    if (!isValidLatLng(input)) throw new TRPCError({ code: "BAD_REQUEST", message: "إحداثيات غير صالحة" });
    if (input.accuracyM > s.maxAccuracyM) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `دقة الموقع ضعيفة (±${Math.round(input.accuracyM)} م). فعّل الموقع الدقيق وانتقل لمكان مفتوح ثم أعد المحاولة` });
    }

    // 3) Selfie + liveness
    const selfie = input.selfie ? decodeAttendanceJpeg(input.selfie) : null;
    if (s.faceMatchEnabled && !selfie) throw new TRPCError({ code: "BAD_REQUEST", message: "صورة الوجه مطلوبة" });
    const challengeFrame = input.challengeFrame ? decodeAttendanceJpeg(input.challengeFrame) : null;
    const livenessAction = s.faceMatchEnabled && s.faceLiveness ? readLivenessToken(input.livenessToken, punchSubject(storeId, emp.id)) : null;
    if (s.faceMatchEnabled && s.faceLiveness && !livenessAction) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت مهلة اختبار الحركة. أعد المحاولة" });
    }

    // 4) Direction & duplicates (accepted punches only)
    const es = await loadEmployeeShift(storeId, emp.shiftId);
    const { workDate, nextKind: kind, latestAccepted: prev } = await resolvePunchContext({
      storeId, employeeId: emp.id, employeeShift: es, settings: s, nowMs: now,
    });
    if (prev && now - prev.serverTime < ATTENDANCE_DUPLICATE_PUNCH_MS) {
      throw new TRPCError({ code: "CONFLICT", message: "تم تسجيل بصمتك قبل قليل" });
    }
    // Revalidated under locks immediately before the accepted insert. This prevents two
    // concurrent, independently verified requests from accepting the same direction.
    const expectedLastAcceptedId = prev?.id ?? null;
    const expectedKind = kind;

    const rejectAttempt = async (reason: AttendanceRejectReason, message: string, extra: Partial<typeof schema.attendancePunches.$inferInsert> = {}) => {
      await db.insert(schema.attendancePunches).values({
        id: nanoid(),
        storeId,
        employeeId: emp.id,
        kind,
        status: "rejected",
        rejectReason: reason,
        serverTime: now,
        workDate,
        accuracyM: input.accuracyM,
        withinFence: false,
        ip,
        userAgent: ua,
        deviceId: device.id,
        createdAt: now,
        ...extra,
      });
      await logAuditEvent({
        storeId,
        userId: ctx.user.userId,
        action: "attendance.punch_rejected",
        resource: "hr_employee",
        resourceId: emp.id,
        details: { reason, kind, workDate, distanceM: extra.distanceM ?? null, faceResult: extra.faceResult ?? null },
        ipAddress: ip ?? undefined,
        userAgent: ua ?? undefined,
      });
      throw new TRPCError({ code: "FORBIDDEN", message });
    };

    // 5) Geofence: outside the store = rejected (no outside coordinates are kept).
    const fence = evaluateFence({ lat: input.lat, lng: input.lng }, [{ id: 1, name: s.locationName || "المتجر", lat: s.lat, lng: s.lng, radiusM: s.radiusM }]);
    if (!fence.within) {
      const away = Math.max(0, Math.round(fence.outsideByM ?? 0));
      await rejectAttempt("outside_fence", `أنت خارج موقع المتجر بحوالي ${away} م. البصمة تُقبل داخل المتجر فقط`, { distanceM: fence.distanceM });
    }
    const prevWithLoc = prev && prev.lat != null && prev.lng != null ? { lat: prev.lat, lng: prev.lng, time: prev.serverTime } : null;
    if (isImpossibleTravel(prevWithLoc, { lat: input.lat, lng: input.lng, time: now })) {
      await rejectAttempt("impossible_travel", "تعذّر قبول البصمة: الموقع غير منطقي مقارنة بالبصمة السابقة", { distanceM: fence.distanceM });
    }

    // 6) Face: detection + liveness + match (server-side, authoritative).
    const [profile] = await db.select().from(schema.attendanceProfiles)
      .where(and(eq(schema.attendanceProfiles.employeeId, emp.id), eq(schema.attendanceProfiles.storeId, storeId))).limit(1);
    // A rehydration of an old sealed template may legitimately update the template and
    // enrollment timestamp while this request is being analyzed. The private reference
    // key, however, is the stable identity for the reference used by this analysis.
    const referencePhotoKeyAtVerification = profile?.referencePhotoKey ?? null;
    const face = await verifyPunchFace({
      profile: profile ?? null,
      faceMatchEnabled: s.faceMatchEnabled,
      faceLiveness: s.faceLiveness,
      threshold: s.faceMatchThreshold,
      frontal: selfie,
      turned: challengeFrame,
      action: livenessAction,
    });
    const faceExtra = { distanceM: fence.distanceM, withinFence: true, faceResult: face.faceResult, faceDistance: face.faceDistance, livenessOk: face.livenessOk, flags: face.flags };
    if (face.faceResult === "mismatch") await rejectAttempt("face_mismatch", "الوجه غير مطابق لصاحب الحساب. لم تُسجّل البصمة", faceExtra);
    if (face.faceResult === "uncertain") await rejectAttempt("face_uncertain", "لم نتأكد من تطابق الوجه. انظر للكاميرا مباشرة في إضاءة جيدة وأعد المحاولة", faceExtra);
    if (face.faceResult === "no_reference") await rejectAttempt("face_no_reference", "لا توجد صورة مرجعية لوجهك. اطلب رابط تسجيل جديد من صاحب المتجر", faceExtra);
    if (face.faceResult === "engine_error") await rejectAttempt("face_engine_error", "تعذّر تحليل صورة الوجه الآن. أعد المحاولة بعد لحظات", faceExtra);

    // 7) Persist: private images (in parallel), then the accepted punch.
    const month = workDate.slice(0, 7);
    const [selfieKey, challengeKey] = await Promise.all([
      selfie ? uploadAttendanceImage({ storeId, employeeId: emp.id, kind: "selfie", month, bytes: selfie }) : Promise.resolve(null),
      challengeFrame && s.faceMatchEnabled && s.faceLiveness
        ? uploadAttendanceImage({ storeId, employeeId: emp.id, kind: "challenge", month, bytes: challengeFrame })
        : Promise.resolve(null),
    ]);
    const punchId = nanoid();
    await db.transaction(async (tx) => {
      // The employee row serializes acceptance across this employee's devices. The device
      // row makes a concurrent revocation linearizable with the accepted insert.
      const [lockedEmployee] = await tx.select().from(schema.hrEmployees).where(and(
        eq(schema.hrEmployees.id, emp.id),
        eq(schema.hrEmployees.storeId, storeId),
      )).limit(1).for("update");
      if (!isEmployeeActive(lockedEmployee ?? null)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "ملف الموظف غير نشط" });
      }
      const [lockedDevice] = await tx.select().from(schema.attendanceDevices).where(and(
        eq(schema.attendanceDevices.id, device.id),
        eq(schema.attendanceDevices.storeId, storeId),
        eq(schema.attendanceDevices.employeeId, emp.id),
        isNull(schema.attendanceDevices.revokedAt),
      )).limit(1).for("update");
      if (!lockedDevice) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "تم إلغاء تسجيل هذا الجهاز قبل حفظ البصمة. أعد التحقق" });
      }
      // Lock after the employee/device locks, matching deleteReference's employee ->
      // profile order. Do not compare the original encrypted template or updatedAt:
      // verifyPunchFace may safely rehydrate an old seal before this point. A missing or
      // different private reference means it was deleted or replaced before acceptance.
      const [lockedProfile] = await tx.select().from(schema.attendanceProfiles).where(and(
        eq(schema.attendanceProfiles.employeeId, emp.id),
        eq(schema.attendanceProfiles.storeId, storeId),
      )).limit(1).for("update");
      if (face.faceResult === "match" && (
        !referencePhotoKeyAtVerification ||
        lockedProfile?.referencePhotoKey !== referencePhotoKeyAtVerification ||
        !lockedProfile.faceTemplate ||
        !lockedProfile.faceEnrolledAt
      )) {
        throw new TRPCError({ code: "CONFLICT", message: "تغيّرت بيانات التحقق قبل حفظ البصمة. أعد المحاولة بعد تسجيل صورة مرجعية جديدة" });
      }

      // Current reads after the serializer lock include an approved checkout committed
      // during verification. Re-evaluate the bounded window with live SERVER time too:
      // crossing midnight / expiry cannot silently write a stale direction or work date.
      const lockedContext = await resolvePunchContext({
        storeId, employeeId: emp.id, employeeShift: es, settings: s,
        nowMs: Date.now(), executor: tx, lock: true,
      });
      const lockedLast = lockedContext.latestAccepted;
      if ((lockedLast?.id ?? null) !== expectedLastAcceptedId ||
        lockedContext.nextKind !== expectedKind || lockedContext.workDate !== workDate ||
        (lockedEmployee.shiftId ?? null) !== (emp.shiftId ?? null)) {
        throw new TRPCError({ code: "CONFLICT", message: "تغيّرت حالة الدوام أثناء التحقق. أعد البصمة لمعرفة الإجراء التالي" });
      }
      if (lockedLast && now - lockedLast.serverTime < ATTENDANCE_DUPLICATE_PUNCH_MS) {
        throw new TRPCError({ code: "CONFLICT", message: "تم تسجيل بصمتك قبل قليل" });
      }
      await tx.insert(schema.attendancePunches).values({
        id: punchId,
        storeId,
        employeeId: emp.id,
        kind: expectedKind,
        status: "accepted",
        serverTime: now,
        workDate,
        lat: input.lat,
        lng: input.lng,
        accuracyM: input.accuracyM,
        distanceM: fence.distanceM,
        withinFence: true,
        selfieKey,
        challengeKey,
        faceResult: face.faceResult,
        faceDistance: face.faceDistance,
        livenessOk: face.livenessOk,
        flags: face.flags,
        ip,
        userAgent: ua,
        deviceId: lockedDevice.id,
        createdAt: now,
      });
    });
    // Audit/projection do not define whether the source punch was accepted. Do not report a
    // failure after the accepted row committed because either secondary write is unavailable.
    try {
      await logAuditEvent({
        storeId,
        userId: ctx.user.userId,
        action: kind === "in" ? "attendance.check_in" : "attendance.check_out",
        resource: "hr_employee",
        resourceId: emp.id,
        details: { punchId, workDate, distanceM: Math.round(fence.distanceM ?? 0), faceResult: face.faceResult },
        ipAddress: ip ?? undefined,
        userAgent: ua ?? undefined,
      });
    } catch (err) {
      console.warn("[attendance] audit after accepted punch failed:", (err as Error).message);
    }
    // Keep hr_attendance (derived from punches only) current for the last week.
    let syncPending = false;
    try {
      await syncEmployeeAttendance({ storeId, employee: emp, settings: s, from: addDays(workDate, -7), to: workDate, nowMs: now });
    } catch (err) {
      console.warn("[attendance] sync after punch failed:", (err as Error).message);
      syncPending = true;
    }
    return { id: punchId, kind, serverTime: now, workDate, distanceM: Math.round(fence.distanceM ?? 0), faceResult: face.faceResult, syncPending };
  }),
});

// ------------------------------------------------------------------ public enrollment (single-use link)
const enrollRouter = router({
  info: publicProcedure.use(enrollReadLimit).input(z.object({ token: zToken })).query(async ({ input }) => {
    const row = await enrollmentByToken(input.token);
    const state = enrollmentState(row);
    if (state !== "valid" || !row) return { state };
    const emp = await getStoreEmployee(row.storeId, row.employeeId);
    if (!isEmployeeActive(emp)) return { state: "invalid" as const };
    const s = await getAttendanceSettings(row.storeId);
    return {
      state,
      employeeName: emp.name,
      storeName: await storeName(row.storeId),
      expiresAt: row.expiresAt,
      faceRequired: s.faceMatchEnabled,
      liveness: s.faceMatchEnabled && s.faceLiveness,
    };
  }),

  faceChallenge: publicProcedure.use(enrollWriteLimit).input(z.object({ token: zToken })).mutation(async ({ input }) => {
    const { row } = await requireValidEnrollment(input.token);
    requireMandatoryAttendanceSecurity(await getAttendanceSettings(row.storeId));
    void warmFaceEngine();
    const t = issueLivenessToken(enrollSubject(row.id));
    return { ...t, label: LIVENESS_AR[t.action] };
  }),

  /** Validate the reference face + head turn BEFORE the phone creates a passkey (nothing is stored). */
  checkFace: publicProcedure.use(enrollWriteLimit).input(z.object({
    token: zToken,
    photo: zJpeg,
    turned: zJpeg.nullable().optional(),
    livenessToken: z.string().max(400).nullable().optional(),
  })).mutation(async ({ input }) => {
    const { row } = await requireValidEnrollment(input.token);
    const s = await getAttendanceSettings(row.storeId);
    requireMandatoryAttendanceSecurity(s);
    const photo = decodeAttendanceJpeg(input.photo);
    const turned = input.turned ? decodeAttendanceJpeg(input.turned) : null;
    // Peek only: the same token is verified again (and must still be valid) in finish.
    const action = readLivenessToken(input.livenessToken, enrollSubject(row.id));
    if (!action) throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت مهلة اختبار الحركة. أعد المحاولة" });
    await buildEnrollmentFace({ frontal: photo, turned, action, requireLiveness: true });
    return { ok: true as const };
  }),

  begin: publicProcedure.use(enrollWriteLimit).input(z.object({ token: zToken, origin: zOrigin })).mutation(async ({ ctx, input }) => {
    const { row, emp } = await requireValidEnrollment(input.token);
    requireMandatoryAttendanceSecurity(await getAttendanceSettings(row.storeId));
    assertSameOrigin(ctx.req, input.origin);
    parseAttendanceOrigin(input.origin);
    return beginRegistration({
      storeId: row.storeId,
      employeeId: emp.id,
      userName: `${emp.name}`.slice(0, 64) || "employee",
      displayName: emp.name,
      rpName: await storeName(row.storeId),
      webOrigin: input.origin,
    });
  }),

  finish: publicProcedure.use(enrollWriteLimit).input(z.object({
    token: zToken,
    challengeId: z.string().min(1).max(64),
    response: zRegistrationResponse,
    biometricConsent: z.boolean(),
    photo: zJpeg.nullable(),
    turned: zJpeg.nullable().optional(),
    livenessToken: z.string().max(400).nullable().optional(),
    label: z.string().trim().max(120).optional(),
  })).mutation(async ({ ctx, input }) => {
    const { row, emp } = await requireValidEnrollment(input.token);
    const s = await getAttendanceSettings(row.storeId);
    requireMandatoryAttendanceSecurity(s);
    const ip = clientIp(ctx.req) || null;
    const ua = userAgentOf(ctx.req as never);

    // Face reference first: a bad photo must not leave a half-registered device.
    let face: { template: string } | null = null;
    let photo: Buffer | null = null;
    if (!input.biometricConsent) throw new TRPCError({ code: "BAD_REQUEST", message: "الموافقة على استخدام صورة الوجه للتحقق مطلوبة" });
    if (!input.photo) throw new TRPCError({ code: "BAD_REQUEST", message: "الصورة المرجعية للوجه مطلوبة" });
    photo = decodeAttendanceJpeg(input.photo);
    const turned = input.turned ? decodeAttendanceJpeg(input.turned) : null;
    const action = readLivenessToken(input.livenessToken, enrollSubject(row.id));
    if (!action) throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت مهلة اختبار الحركة. أعد المحاولة" });
    face = await buildEnrollmentFace({ frontal: photo, turned, action, requireLiveness: true });

    const cred = await verifyRegistration({ storeId: row.storeId, employeeId: emp.id, challengeId: input.challengeId, response: input.response as never });
    const now = Date.now();
    const photoKey = photo
      ? await uploadAttendanceImage({ storeId: row.storeId, employeeId: emp.id, kind: "reference", month: todayInBaghdad(now).slice(0, 7), bytes: photo })
      : null;

    await db.transaction(async (tx) => {
      // Claim the link atomically: a second tab cannot reuse it.
      const claim = await tx.update(schema.attendanceEnrollments)
        .set({ usedAt: now })
        .where(and(
          eq(schema.attendanceEnrollments.id, row.id),
          isNull(schema.attendanceEnrollments.usedAt),
          isNull(schema.attendanceEnrollments.revokedAt),
          gt(schema.attendanceEnrollments.expiresAt, now),
        ));
      if (affectedRows(claim) !== 1) throw new TRPCError({ code: "CONFLICT", message: "تم استخدام رابط التسجيل مسبقاً" });
      // One phone per employee: older devices stop working.
      await tx.update(schema.attendanceDevices)
        .set({ revokedAt: now })
        .where(and(
          eq(schema.attendanceDevices.storeId, row.storeId),
          eq(schema.attendanceDevices.employeeId, emp.id),
          isNull(schema.attendanceDevices.revokedAt),
        ));
      await tx.insert(schema.attendanceDevices).values({
        id: nanoid(),
        storeId: row.storeId,
        employeeId: emp.id,
        credentialId: cred.credentialId,
        publicKey: cred.publicKey,
        counter: cred.counter,
        transports: cred.transports,
        deviceType: cred.deviceType,
        backedUp: cred.backedUp,
        label: input.label || (ua ? ua.replace(/\s+/g, " ").slice(0, 120) : null),
        rpId: cred.rpId,
        createdAt: now,
      });
      if (face && photoKey) {
        await tx.insert(schema.attendanceProfiles).values({
          employeeId: emp.id,
          storeId: row.storeId,
          referencePhotoKey: photoKey,
          faceTemplate: face.template,
          faceEnrolledAt: now,
          biometricConsentAt: now,
          updatedAt: now,
        }).onDuplicateKeyUpdate({
          set: { referencePhotoKey: photoKey, faceTemplate: face.template, faceEnrolledAt: now, biometricConsentAt: now, updatedAt: now },
        });
      }
    });
    await logAuditEvent({
      storeId: row.storeId,
      userId: row.createdBy,
      action: "attendance.device_enrolled",
      resource: "hr_employee",
      resourceId: emp.id,
      details: { enrollmentId: row.id, face: Boolean(face) },
      ipAddress: ip ?? undefined,
      userAgent: ua ?? undefined,
    });
    return { ok: true as const, employeeName: emp.name, face: Boolean(face) };
  }),
});

// ------------------------------------------------------------------ owner / HR management
const settingsInput = z.object({
  enabled: z.boolean(),
  locationName: z.string().trim().max(160).nullable(),
  lat: z.number().finite().min(-90).max(90).nullable(),
  lng: z.number().finite().min(-180).max(180).nullable(),
  radiusM: z.number().int().min(ATTENDANCE_RADIUS_MIN_M).max(ATTENDANCE_RADIUS_MAX_M),
  maxAccuracyM: z.number().int().min(ATTENDANCE_ACCURACY_MIN_M).max(ATTENDANCE_ACCURACY_MAX_M),
  faceMatchEnabled: z.boolean(),
  faceLiveness: z.boolean(),
  faceMatchThreshold: z.number().min(0.35).max(0.65),
  graceMinutes: z.number().int().min(0).max(120),
  lateCountMode: z.enum(["after_grace", "from_start"]),
  halfDayLateMinutes: z.number().int().min(30).max(600),
  earlyLeaveGraceMinutes: z.number().int().min(0).max(120),
  overtimeMinMinutes: z.number().int().min(0).max(240),
  missingOutAfterHours: z.number().int().min(1).max(12),
  weekendDays: z.array(z.number().int().min(0).max(6)).max(6),
  trackingStartDate: zDate.nullable(),
});

const adminRouter = router({
  overview: protectedProcedure.use(requirePermission("hrAttendanceView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const s = await getAttendanceSettings(storeId);
    const today = todayInBaghdad();
    if (s.enabled && s.trackingStartDate) {
      try { await syncStoreAttendance(storeId, addDays(today, -10), today); }
      catch (err) { console.warn("[attendance] overview sync failed:", (err as Error).message); }
    }
    const employees = await db.select().from(schema.hrEmployees).where(and(eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.isArchived, false)));
    const active = employees.filter(e => isEmployeeActive(e));
    const ids = active.map(e => e.id);
    const now = Date.now();
    const [devices, profiles, accounts, enrollments, shifts, punches] = ids.length ? await Promise.all([
      db.select().from(schema.attendanceDevices).where(and(eq(schema.attendanceDevices.storeId, storeId), inArray(schema.attendanceDevices.employeeId, ids), isNull(schema.attendanceDevices.revokedAt))),
      db.select({ employeeId: schema.attendanceProfiles.employeeId, faceEnrolledAt: schema.attendanceProfiles.faceEnrolledAt, hasPhoto: schema.attendanceProfiles.referencePhotoKey })
        .from(schema.attendanceProfiles).where(and(eq(schema.attendanceProfiles.storeId, storeId), inArray(schema.attendanceProfiles.employeeId, ids))),
      db.select({ employeeId: schema.users.employeeId, isActive: schema.users.isActive, username: schema.users.username })
        .from(schema.users).where(and(
          eq(schema.users.storeId, storeId),
          inArray(schema.users.employeeId, ids),
          eq(schema.users.role, "user"),
          eq(schema.users.isActive, true),
        )),
      db.select().from(schema.attendanceEnrollments).where(and(
        eq(schema.attendanceEnrollments.storeId, storeId),
        inArray(schema.attendanceEnrollments.employeeId, ids),
        isNull(schema.attendanceEnrollments.usedAt),
        isNull(schema.attendanceEnrollments.revokedAt),
        gt(schema.attendanceEnrollments.expiresAt, now),
      )),
      db.select({ id: schema.hrShifts.id, name: schema.hrShifts.name, startTime: schema.hrShifts.startTime, endTime: schema.hrShifts.endTime })
        .from(schema.hrShifts).where(eq(schema.hrShifts.storeId, storeId)),
      db.select().from(schema.attendancePunches).where(and(eq(schema.attendancePunches.storeId, storeId), gte(schema.attendancePunches.workDate, addDays(today, -6))))
        .orderBy(desc(schema.attendancePunches.serverTime)).limit(200),
    ]) : [[], [], [], [], [], []] as const;
    const nameOf = new Map(employees.map(e => [e.id, e.name]));
    const shiftOf = new Map(shifts.map(sh => [sh.id, sh]));
    return {
      settings: s,
      today,
      locationConfigured: hasLocation(s),
      employees: active.map(e => {
        const dev = devices.find(d => d.employeeId === e.id) ?? null;
        const prof = profiles.find(p => p.employeeId === e.id) ?? null;
        const acc = accounts.find(a => a.employeeId === e.id) ?? null;
        const link = enrollments.filter(x => x.employeeId === e.id).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
        const sh = e.shiftId ? shiftOf.get(e.shiftId) ?? null : null;
        return {
          id: e.id,
          name: e.name,
          hasAccount: Boolean(acc),
          shift: sh ? { name: sh.name, startTime: sh.startTime, endTime: sh.endTime } : null,
          device: dev ? { label: dev.label, createdAt: dev.createdAt, lastUsedAt: dev.lastUsedAt } : null,
          faceEnrolled: Boolean(prof?.faceEnrolledAt),
          hasReferencePhoto: Boolean(prof?.hasPhoto),
          pendingLinkExpiresAt: link?.expiresAt ?? null,
        };
      }),
      punches: punches.map(p => ({ ...publicPunch(p), employeeId: p.employeeId, employeeName: nameOf.get(p.employeeId) ?? "—" })),
    };
  }),

  /** Store-location picker search (owner only). The server queries the maps provider; no key reaches the browser. */
  searchPlace: protectedProcedure.use(requirePermission("hrAttendanceManage")).use(placeSearchLimit).input(z.object({
    query: z.string().trim().min(2).max(120),
    near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
  })).query(async ({ input }) => {
    try {
      return { results: await searchPlaces(input.query, input.near) };
    } catch (e) {
      if (e instanceof PlaceSearchUnavailable) {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "خدمة البحث عن الأماكن غير متاحة الآن. اضغط على مكان المحل في الخريطة أو الصق رابط Waze" });
      }
      throw e;
    }
  }),
  saveSettings: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(settingsInput).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const hasLoc = input.lat !== null && input.lng !== null;
    if (input.enabled && !hasLoc) throw new TRPCError({ code: "BAD_REQUEST", message: "حدّد موقع المتجر قبل تفعيل البصمة الذكية" });
    if (!input.faceMatchEnabled || !input.faceLiveness) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "البصمة الذكية تتطلب تفعيل التحقق بالوجه واختبار الحركة ولا يمكن إيقافهما" });
    }
    if (input.lat !== null && input.lng !== null && !isValidLatLng({ lat: input.lat, lng: input.lng })) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "إحداثيات الموقع غير صالحة" });
    }
    const prev = await getAttendanceSettings(storeId);
    const now = Date.now();
    // Absences are only computed from the first enabled day onward (never retroactively).
    const trackingStartDate = input.trackingStartDate ?? prev.trackingStartDate ?? (input.enabled ? todayInBaghdad(now) : null);
    const weekendDays = Array.from(new Set(input.weekendDays)).sort();
    const values = {
      enabled: input.enabled,
      locationName: input.locationName || null,
      lat: input.lat,
      lng: input.lng,
      radiusM: input.radiusM,
      maxAccuracyM: input.maxAccuracyM,
      faceMatchEnabled: input.faceMatchEnabled,
      faceLiveness: input.faceLiveness,
      faceMatchThreshold: input.faceMatchThreshold,
      graceMinutes: input.graceMinutes,
      lateCountMode: input.lateCountMode,
      halfDayLateMinutes: input.halfDayLateMinutes,
      earlyLeaveGraceMinutes: input.earlyLeaveGraceMinutes,
      overtimeMinMinutes: input.overtimeMinMinutes,
      missingOutAfterHours: input.missingOutAfterHours,
      weekendDays,
      trackingStartDate,
      updatedBy: ctx.user.userId,
      updatedAt: now,
    };
    await db.insert(schema.attendanceSettings).values({ storeId, ...values, createdAt: now }).onDuplicateKeyUpdate({ set: values });
    await logAuditEvent({
      storeId,
      userId: ctx.user.userId,
      action: "attendance.settings_updated",
      resource: "attendance_settings",
      resourceId: storeId,
      details: { enabled: input.enabled, radiusM: input.radiusM, maxAccuracyM: input.maxAccuracyM, faceMatchEnabled: input.faceMatchEnabled, faceLiveness: values.faceLiveness, locationChanged: prev.lat !== input.lat || prev.lng !== input.lng },
      ipAddress: clientIp(ctx.req) || undefined,
    });
    return getAttendanceSettings(storeId);
  }),

  /** Single-use 24 h enrollment link for one employee's phone (older unused links are revoked). */
  createEnrollment: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({ employeeId: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await getStoreEmployee(storeId, input.employeeId);
    if (!isEmployeeActive(emp)) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود أو غير نشط" });
    const [account] = await db.select({ openId: schema.users.openId }).from(schema.users).where(and(
      eq(schema.users.storeId, storeId),
      eq(schema.users.employeeId, emp.id),
      eq(schema.users.role, "user"),
      eq(schema.users.isActive, true),
    )).limit(1);
    if (!account) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يجب ربط الموظف بحساب مستخدم نشط قبل إنشاء رابط تسجيل البصمة" });
    }
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    const expiresAt = now + ATTENDANCE_ENROLL_TTL_MS;
    await db.transaction(async (tx) => {
      await tx.update(schema.attendanceEnrollments).set({ revokedAt: now }).where(and(
        eq(schema.attendanceEnrollments.storeId, storeId),
        eq(schema.attendanceEnrollments.employeeId, emp.id),
        isNull(schema.attendanceEnrollments.usedAt),
        isNull(schema.attendanceEnrollments.revokedAt),
      ));
      await tx.insert(schema.attendanceEnrollments).values({
        id: nanoid(), storeId, employeeId: emp.id, tokenHash: sha256(token), expiresAt, createdBy: ctx.user.userId, createdAt: now,
      });
    });
    await logAuditEvent({ storeId, userId: ctx.user.userId, action: "attendance.enrollment_created", resource: "hr_employee", resourceId: emp.id, details: { expiresAt }, ipAddress: clientIp(ctx.req) || undefined });
    return { path: `/attendance/enroll/${token}`, expiresAt, employeeName: emp.name };
  }),

  /** Stop the employee's registered phone and any open link (the employee re-enrolls with a new link). */
  revokeDevice: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({ employeeId: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await getStoreEmployee(storeId, input.employeeId);
    if (!emp) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.update(schema.attendanceDevices).set({ revokedAt: now }).where(and(
        eq(schema.attendanceDevices.storeId, storeId), eq(schema.attendanceDevices.employeeId, emp.id), isNull(schema.attendanceDevices.revokedAt),
      ));
      await tx.update(schema.attendanceEnrollments).set({ revokedAt: now }).where(and(
        eq(schema.attendanceEnrollments.storeId, storeId), eq(schema.attendanceEnrollments.employeeId, emp.id),
        isNull(schema.attendanceEnrollments.usedAt), isNull(schema.attendanceEnrollments.revokedAt),
      ));
    });
    await logAuditEvent({ storeId, userId: ctx.user.userId, action: "attendance.device_revoked", resource: "hr_employee", resourceId: emp.id, ipAddress: clientIp(ctx.req) || undefined });
    return { ok: true as const };
  }),

  punches: protectedProcedure.use(requirePermission("hrAttendanceView")).input(z.object({ from: zDate, to: zDate, employeeId: z.string().max(64).optional() })).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const to = input.to < input.from ? input.from : input.to;
    const rows = await db.select().from(schema.attendancePunches).where(and(
      eq(schema.attendancePunches.storeId, storeId),
      gte(schema.attendancePunches.workDate, input.from),
      lte(schema.attendancePunches.workDate, to),
      ...(input.employeeId ? [eq(schema.attendancePunches.employeeId, input.employeeId)] : []),
    )).orderBy(desc(schema.attendancePunches.serverTime)).limit(500);
    const emps = await db.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name }).from(schema.hrEmployees).where(eq(schema.hrEmployees.storeId, storeId));
    const nameOf = new Map(emps.map(e => [e.id, e.name]));
    return rows.map(p => ({ ...publicPunch(p), employeeId: p.employeeId, employeeName: nameOf.get(p.employeeId) ?? "—" }));
  }),

  /** Short-lived private URL for a punch selfie / head-turn frame. */
  punchPhoto: protectedProcedure.use(requirePermission("hrAttendanceView")).input(z.object({ punchId: z.string().min(1).max(64), which: z.enum(["selfie", "challenge"]) })).query(async ({ ctx, input }) => {
    const [p] = await db.select({ selfieKey: schema.attendancePunches.selfieKey, challengeKey: schema.attendancePunches.challengeKey })
      .from(schema.attendancePunches)
      .where(and(eq(schema.attendancePunches.id, input.punchId), eq(schema.attendancePunches.storeId, ctx.user.storeId))).limit(1);
    const key = input.which === "selfie" ? p?.selfieKey : p?.challengeKey;
    if (!key) throw new TRPCError({ code: "NOT_FOUND", message: "الصورة غير موجودة" });
    return { url: await attendanceImageUrl(key) };
  }),

  referencePhoto: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({ employeeId: z.string().min(1).max(64) })).query(async ({ ctx, input }) => {
    const [p] = await db.select({ key: schema.attendanceProfiles.referencePhotoKey }).from(schema.attendanceProfiles)
      .where(and(eq(schema.attendanceProfiles.employeeId, input.employeeId), eq(schema.attendanceProfiles.storeId, ctx.user.storeId))).limit(1);
    if (!p?.key) throw new TRPCError({ code: "NOT_FOUND", message: "لا توجد صورة مرجعية" });
    return { url: await attendanceImageUrl(p.key) };
  }),

  /** Forget only the biometric reference. Devices, enrollment links, punches, and payroll remain historical records. */
  deleteReference: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({ employeeId: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const emp = await getStoreEmployee(storeId, input.employeeId);
    if (!emp) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });
    const now = Date.now();
    const removed = await db.transaction(async (tx) => {
      // This is intentionally the same lock order used before an accepted punch is
      // persisted. It makes deleting a reference linearizable with that acceptance.
      const [lockedEmployee] = await tx.select().from(schema.hrEmployees).where(and(
        eq(schema.hrEmployees.id, emp.id),
        eq(schema.hrEmployees.storeId, storeId),
      )).limit(1).for("update");
      if (!lockedEmployee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });
      const [lockedProfile] = await tx.select().from(schema.attendanceProfiles).where(and(
        eq(schema.attendanceProfiles.employeeId, emp.id),
        eq(schema.attendanceProfiles.storeId, storeId),
      )).limit(1).for("update");
      if (!lockedProfile || [lockedProfile.referencePhotoKey, lockedProfile.faceTemplate,
        lockedProfile.faceEnrolledAt, lockedProfile.biometricConsentAt].every(value => value == null)) return false;
      await tx.update(schema.attendanceProfiles).set({
        referencePhotoKey: null,
        faceTemplate: null,
        faceEnrolledAt: null,
        biometricConsentAt: null,
        updatedAt: now,
      }).where(and(
        eq(schema.attendanceProfiles.employeeId, emp.id),
        eq(schema.attendanceProfiles.storeId, storeId),
      ));
      return true;
    });
    if (removed) {
      // Deliberately omit the photo key, template, URL, and all biometric material.
      await logAuditEvent({
        storeId,
        userId: ctx.user.userId,
        action: "attendance.reference_deleted",
        resource: "hr_employee",
        resourceId: emp.id,
        ipAddress: clientIp(ctx.req) || undefined,
      });
    }
    return { ok: true as const, removed };
  }),

  /** Rebuild hr_attendance for a range from accepted punches (the only attendance source). */
  sync: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({ from: zDate, to: zDate })).mutation(async ({ ctx, input }) => {
    const to = input.to < input.from ? input.from : input.to;
    const today = todayInBaghdad();
    return syncStoreAttendance(ctx.user.storeId, input.from, to > today ? today : to);
  }),
  /**
   * Persist a single immutable, manager-approved overlay for a missing smart checkout.
   * This never inserts or edits attendance_punches; the correction service locks and
   * validates the final accepted raw IN and all financial lock boundaries before writing.
   */
  correctMissingCheckout: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(missingCheckoutCorrectionInput).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const correction = await createMissingCheckoutCorrection({
      storeId,
      approvedByUserId: ctx.user.userId,
      input,
    });
    // Refresh the disposable punch-derived projection immediately. The immutable correction
    // remains intact if this secondary projection write fails; a later payroll/report compute
    // sees it, and callers are explicitly informed rather than silently claiming success.
    const employee = await getStoreEmployee(storeId, correction.employeeId);
    const settings = await getAttendanceSettings(storeId);
    let syncPending = false;
    try {
      if (!employee) throw new Error("employee disappeared after correction approval");
      await syncEmployeeAttendance({
        storeId,
        employee,
        settings,
        from: correction.workDate,
        to: correction.workDate,
      });
    } catch (error) {
      console.warn("[attendance] sync after approved missing checkout correction failed:", (error as Error).message);
      syncPending = true;
    }
    return { ...correction, syncPending };
  }),
});

export const attendanceRouter = router({
  ...employeeRouter._def.procedures,
  enroll: enrollRouter,
  admin: adminRouter,
});
