/**
 * Authoritative face verification (ported from Dawam server/face/verify.ts).
 * The browser only guides the user; every decision is recomputed here from the uploaded frames.
 * Milon change: the reference lives in attendance_profiles (store-scoped) and private storage.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import {
  FRONTAL_MAX_YAW,
  MAX_FACE_RATIO,
  MIN_DETECTION_SCORE,
  MIN_FACE_RATIO,
  SAME_SESSION_MAX_DISTANCE,
  TURN_MIN_YAW_SERVER,
  classifyDistance,
  euclidean,
  matchConfidence,
  turnSatisfied,
  type FaceResult,
  type LivenessAction,
} from "../../../shared/attendance/engine/face";
import { db, schema } from "../../db";
import { openTemplate, sealTemplate } from "../keys";
import { fetchAttendanceImage } from "../storage";
import { analyzeFrames, type FrameAnalysis } from "./engine";

/** Server tolerance for "looking straight" (a little looser than the browser's guidance). */
const SERVER_FRONTAL_MAX_YAW = FRONTAL_MAX_YAW + 0.05;

function bad(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

/** Returns an Arabic problem description, or null when the frame holds one usable face. */
export function frameProblem(a: FrameAnalysis): string | null {
  if (a.faces === 0 || !a.descriptor || a.score < MIN_DETECTION_SCORE) {
    return "لم يتم العثور على وجه واضح. انظر للكاميرا مباشرة في إضاءة جيدة وبدون نظارة شمسية أو كمامة";
  }
  if (a.confidentFaces > 1) return "يظهر أكثر من وجه في الصورة. تأكد أنك وحدك أمام الكاميرا";
  if (a.faceRatio < MIN_FACE_RATIO) return "وجهك بعيد عن الكاميرا. قرّب الجوال قليلاً";
  if (a.faceRatio > MAX_FACE_RATIO) return "وجهك قريب جداً من الكاميرا. أبعد الجوال قليلاً";
  return null;
}

export type LivenessCheck = { ok: boolean; reason: string | null };

export function checkLiveness(frontal: FrameAnalysis, turned: FrameAnalysis | null, action: LivenessAction | null): LivenessCheck {
  if (!turned || !action) return { ok: false, reason: "اختبار الحركة مطلوب. أعد المحاولة" };
  const p = frameProblem(turned);
  if (p) return { ok: false, reason: p };
  if (Math.abs(frontal.yaw) > SERVER_FRONTAL_MAX_YAW) return { ok: false, reason: "انظر للكاميرا مباشرة في الصورة الأولى" };
  if (!turnSatisfied(action, turned.yaw, TURN_MIN_YAW_SERVER)) {
    return { ok: false, reason: "لم يكتمل اختبار الحركة. أدر رأسك ببطء في الاتجاه المطلوب" };
  }
  if (euclidean(frontal.descriptor!, turned.descriptor!) > SAME_SESSION_MAX_DISTANCE) {
    return { ok: false, reason: "الصورتان لا تبدوان لنفس الشخص. أعد المحاولة" };
  }
  return { ok: true, reason: null };
}

// ------------------------------------------------------------------ enrollment
export type EnrollmentFace = { template: string; score: number };

/** Validates the reference capture and returns the sealed template. Throws BAD_REQUEST with guidance. */
export async function buildEnrollmentFace(input: {
  frontal: Buffer;
  turned: Buffer | null;
  action: LivenessAction | null;
  requireLiveness: boolean;
}): Promise<EnrollmentFace> {
  let frames: FrameAnalysis[];
  try {
    frames = await analyzeFrames(input.turned ? [input.frontal, input.turned] : [input.frontal]);
  } catch (err) {
    console.warn("[attendance-face] enrollment analysis failed:", (err as Error).message);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذّر تحليل الصورة الآن. أعد المحاولة بعد قليل" });
  }
  const [frontal, turned] = frames;
  const p = frameProblem(frontal);
  if (p) bad(p);
  if (Math.abs(frontal.yaw) > SERVER_FRONTAL_MAX_YAW) bad("انظر للكاميرا مباشرة لالتقاط الصورة المرجعية");
  if (input.requireLiveness) {
    const l = checkLiveness(frontal, turned ?? null, input.action);
    if (!l.ok) bad(l.reason!);
  }
  return { template: sealTemplate(frontal.descriptor!), score: frontal.score };
}

// ------------------------------------------------------------------ punches
export type PunchFace = {
  faceResult: FaceResult;
  faceDistance: number | null;
  confidence: number | null;
  livenessOk: boolean | null;
  flags: string[];
};

type Profile = typeof schema.attendanceProfiles.$inferSelect;

/**
 * Loads the employee's face template. If the sealed template cannot be opened (e.g. the
 * server secret changed) it is derived again from the private reference photo and stored.
 */
async function referenceTemplate(profile: Profile | null): Promise<Float32Array | null> {
  if (!profile) return null;
  const t = openTemplate(profile.faceTemplate);
  if (t) return t;
  if (!profile.referencePhotoKey) return null;
  const bytes = await fetchAttendanceImage(profile.referencePhotoKey);
  if (!bytes) return null;
  const [a] = await analyzeFrames([bytes]);
  if (!a || frameProblem(a)) return null;
  const sealed = sealTemplate(a.descriptor!);
  const now = Date.now();
  // Rehydration is best-effort. It must never recreate a template after a manager
  // removed the reference, nor overwrite a newer enrollment that won the race.
  // A punch will lock and re-check the reference key before it can be accepted.
  await db.update(schema.attendanceProfiles)
    .set({ faceTemplate: sealed, faceEnrolledAt: now, updatedAt: now })
    .where(and(
      eq(schema.attendanceProfiles.employeeId, profile.employeeId),
      eq(schema.attendanceProfiles.storeId, profile.storeId),
      eq(schema.attendanceProfiles.referencePhotoKey, profile.referencePhotoKey),
      profile.faceTemplate === null
        ? isNull(schema.attendanceProfiles.faceTemplate)
        : eq(schema.attendanceProfiles.faceTemplate, profile.faceTemplate),
      eq(schema.attendanceProfiles.updatedAt, profile.updatedAt),
    ));
  return Float32Array.from(a.descriptor!);
}

/**
 * Verifies the punch frames. Throws BAD_REQUEST for problems the employee can fix by retrying
 * (no face, several faces, liveness not completed). Identity outcomes are returned, not thrown,
 * so the caller applies the store's policy (Milon: anything but "match" is rejected).
 */
export async function verifyPunchFace(input: {
  profile: Profile | null;
  faceMatchEnabled: boolean;
  faceLiveness: boolean;
  threshold: number;
  frontal: Buffer | null;
  turned: Buffer | null;
  action: LivenessAction | null;
}): Promise<PunchFace> {
  if (!input.faceMatchEnabled) return { faceResult: "skipped", faceDistance: null, confidence: null, livenessOk: null, flags: [] };
  if (!input.frontal) bad("صورة الوجه مطلوبة للتحقق");

  let frames: FrameAnalysis[];
  try {
    frames = await analyzeFrames(input.turned && input.faceLiveness ? [input.frontal, input.turned] : [input.frontal]);
  } catch (err) {
    console.warn("[attendance-face] punch analysis failed:", (err as Error).message);
    return { faceResult: "engine_error", faceDistance: null, confidence: null, livenessOk: null, flags: ["face_engine_error"] };
  }
  const [frontal, turned] = frames;
  const p = frameProblem(frontal);
  if (p) bad(p);

  let livenessOk: boolean | null = null;
  if (input.faceLiveness) {
    const l = checkLiveness(frontal, turned ?? null, input.action);
    if (!l.ok) bad(l.reason!);
    livenessOk = true;
  }

  let ref: Float32Array | null = null;
  try {
    ref = await referenceTemplate(input.profile);
  } catch (err) {
    console.warn("[attendance-face] reference load failed:", (err as Error).message);
    return { faceResult: "engine_error", faceDistance: null, confidence: null, livenessOk, flags: ["face_engine_error"] };
  }
  if (!ref) return { faceResult: "no_reference", faceDistance: null, confidence: null, livenessOk, flags: ["face_no_reference"] };

  const distance = Math.round(euclidean(frontal.descriptor!, ref) * 1000) / 1000;
  const cls = classifyDistance(distance, input.threshold);
  const flags = cls === "match" ? [] : cls === "uncertain" ? ["face_uncertain"] : ["face_mismatch"];
  return { faceResult: cls, faceDistance: distance, confidence: matchConfidence(distance, input.threshold), livenessOk, flags };
}
