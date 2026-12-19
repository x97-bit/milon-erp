import { describe, expect, it } from "vitest";
import {
  REQUIRED_ATTENDANCE_SECURITY_MESSAGE_AR,
  hasRequiredAttendanceSecurity,
  requiredAttendanceSecurityError,
} from "./attendance/attendancePolicy";

describe("attendance mandatory proof policy", () => {
  it.each([
    [{ faceMatchEnabled: false, faceLiveness: true }],
    [{ faceMatchEnabled: true, faceLiveness: false }],
    [{ faceMatchEnabled: false, faceLiveness: false }],
  ])("rejects disabled legacy flags: %o", (flags) => {
    expect(hasRequiredAttendanceSecurity(flags)).toBe(false);
    expect(requiredAttendanceSecurityError(flags)).toBe(REQUIRED_ATTENDANCE_SECURITY_MESSAGE_AR);
  });

  it("permits only face matching together with liveness", () => {
    expect(hasRequiredAttendanceSecurity({ faceMatchEnabled: true, faceLiveness: true })).toBe(true);
    expect(requiredAttendanceSecurityError({ faceMatchEnabled: true, faceLiveness: true })).toBeNull();
  });
});
