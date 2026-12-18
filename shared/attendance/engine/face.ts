// Ported unchanged from Dawam (github.com/x97-bit/dawam @082ab22, shared/engine/face.ts).
// Keep in sync with Dawam; Milon-specific rules live in shared/attendance/*.ts, not here.
/**
 * Shared face-verification rules used by the browser (live guidance) and the server
 * (authoritative decision). Pure functions only, so they are unit-testable.
 *
 * Yaw convention: frames are captured MIRRORED (like a selfie preview), so when the user
 * turns their head to THEIR right the nose moves towards the RIGHT of the image.
 * yaw = (noseX - jawLeftX) / (jawRightX - jawLeftX) - 0.5   → 0 frontal, + right, - left.
 */

export type LivenessAction = "turn_left" | "turn_right";
export const LIVENESS_ACTIONS: readonly LivenessAction[] = ["turn_left", "turn_right"];

export const LIVENESS_AR: Record<LivenessAction, string> = {
  turn_left: "أدر رأسك قليلاً إلى اليسار",
  turn_right: "أدر رأسك قليلاً إلى اليمين",
};

/** Frontal capture: |yaw| must be at most this. */
export const FRONTAL_MAX_YAW = 0.09;
/** Browser asks for at least this much turn before capturing the challenge frame. */
export const TURN_MIN_YAW_CLIENT = 0.15;
/** Server accepts a challenge frame with at least this much turn (tolerates model differences). */
export const TURN_MIN_YAW_SERVER = 0.1;
/** Challenge frame vs frontal frame of the same capture: same-person bound (pose differs). */
export const SAME_SESSION_MAX_DISTANCE = 0.6;
/** Face width relative to the (square) frame. */
export const MIN_FACE_RATIO = 0.22;
export const MAX_FACE_RATIO = 0.9;
/** Minimum detector confidence for a usable face. */
export const MIN_DETECTION_SCORE = 0.6;
/** Distance band above the threshold treated as "uncertain" rather than "mismatch". */
export const UNCERTAIN_BAND = 0.08;

export type FaceResult = "match" | "uncertain" | "mismatch" | "no_reference" | "engine_error" | "skipped";

export const FACE_RESULT_AR: Record<FaceResult, string> = {
  match: "الوجه مطابق",
  uncertain: "تطابق غير مؤكد",
  mismatch: "الوجه غير مطابق",
  no_reference: "لا توجد بصمة وجه مرجعية",
  engine_error: "تعذّر التحقق من الوجه",
  skipped: "التحقق من الوجه غير مفعّل",
};

export function yawFromLandmarks(points: { x: number; y: number }[]): number {
  if (points.length < 31) return 0;
  const jawL = points[0];
  const jawR = points[16];
  const nose = points[30];
  const width = jawR.x - jawL.x;
  if (!(Math.abs(width) > 1e-6)) return 0;
  return (nose.x - jawL.x) / width - 0.5;
}

export function isFrontal(yaw: number) {
  return Math.abs(yaw) <= FRONTAL_MAX_YAW;
}

export function turnSatisfied(action: LivenessAction, yaw: number, minYaw: number) {
  return action === "turn_right" ? yaw >= minYaw : yaw <= -minYaw;
}

export function classifyDistance(distance: number, threshold: number): "match" | "uncertain" | "mismatch" {
  if (distance <= threshold) return "match";
  if (distance <= threshold + UNCERTAIN_BAND) return "uncertain";
  return "mismatch";
}

/**
 * Human-friendly confidence (0–100) from a descriptor distance: a logistic curve centred on
 * the threshold. distance = threshold → 50%, threshold − 0.1 → ~88%, threshold + 0.1 → ~12%.
 */
export function matchConfidence(distance: number, threshold: number): number {
  const p = 1 / (1 + Math.exp((distance - threshold) / 0.05));
  return Math.max(0, Math.min(100, Math.round(p * 100)));
}

export function euclidean(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return Number.POSITIVE_INFINITY;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}
