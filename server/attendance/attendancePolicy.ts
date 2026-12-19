/**
 * Attendance is intentionally limited to face matching, liveness, a UV-required
 * platform passkey, and the store geofence. These settings must not become
 * per-store opt-outs: old rows with either flag off fail closed until re-saved.
 */
export const REQUIRED_ATTENDANCE_SECURITY_MESSAGE_AR =
  "إعدادات البصمة القديمة غير مكتملة: يجب تفعيل التحقق بالوجه واختبار الحركة ثم حفظ الإعدادات";

export type AttendanceSecurityFlags = {
  faceMatchEnabled: boolean;
  faceLiveness: boolean;
};

export function hasRequiredAttendanceSecurity(flags: AttendanceSecurityFlags): boolean {
  return flags.faceMatchEnabled === true && flags.faceLiveness === true;
}

/** Returns a user-safe Arabic error when the mandatory proof policy is not met. */
export function requiredAttendanceSecurityError(flags: AttendanceSecurityFlags): string | null {
  return hasRequiredAttendanceSecurity(flags) ? null : REQUIRED_ATTENDANCE_SECURITY_MESSAGE_AR;
}
