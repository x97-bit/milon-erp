/**
 * Smart attendance constants shared by server and client (Milon).
 * Durations follow Dawam shared/const.ts.
 */
export const ATTENDANCE_CHALLENGE_TTL_MS = 2 * 60_000;
export const ATTENDANCE_ENROLL_TTL_MS = 24 * 60 * 60_000;
export const ATTENDANCE_MAX_IMAGE_BYTES = 400 * 1024;
export const ATTENDANCE_DUPLICATE_PUNCH_MS = 2 * 60_000;

/** Why a punch attempt was refused (stored on attendance_punches.reject_reason). */
export type AttendanceRejectReason =
  | "outside_fence"
  | "low_accuracy"
  | "impossible_travel"
  | "face_mismatch"
  | "face_uncertain"
  | "face_no_reference"
  | "face_engine_error"
  | "no_location"
  | "disabled";

export const ATTENDANCE_REJECT_AR: Record<AttendanceRejectReason, string> = {
  outside_fence: "خارج موقع المتجر",
  low_accuracy: "دقة الموقع ضعيفة",
  impossible_travel: "انتقال غير منطقي بين بصمتين",
  face_mismatch: "الوجه غير مطابق",
  face_uncertain: "تطابق الوجه غير مؤكد",
  face_no_reference: "لا توجد صورة مرجعية",
  face_engine_error: "تعذّر تحليل الوجه",
  no_location: "موقع المتجر غير محدد",
  disabled: "البصمة الذكية متوقفة",
};

export const ATTENDANCE_KIND_AR = { in: "حضور", out: "انصراف" } as const;

export function attendanceRejectLabel(reason: string | null | undefined): string {
  if (!reason) return "";
  return (ATTENDANCE_REJECT_AR as Record<string, string>)[reason] ?? reason;
}

/** Valid fence radius / accuracy bounds for the owner's settings form. */
export const ATTENDANCE_RADIUS_MIN_M = 30;
export const ATTENDANCE_RADIUS_MAX_M = 1000;
export const ATTENDANCE_ACCURACY_MIN_M = 10;
export const ATTENDANCE_ACCURACY_MAX_M = 200;
