import type { DayResult } from "./engine/day";

/**
 * Persisted administrative decision. It is never a biometric punch and must be
 * re-validated against the accepted-IN timeline before it affects a day result.
 */
export type AdministrativeFullDayApproval = {
  id: string;
  storeId: string;
  employeeId: string;
  workDate: string;
  firstAcceptedInPunchId: string;
  lastAcceptedInPunchId: string;
  acceptedInFingerprint: string;
  reason: string;
  approvedByUserId: string;
  approvedAt: number;
  originalStateJson: string;
};

/**
 * The raw Dawam DayResult remains intact. A verified administrative decision
 * only waives the late / half-day attendance effect and carries safe metadata.
 */
export type AdministrativeAttendanceDay = DayResult & {
  administrativeFullDayApproval?: {
    id: string;
    reason: string;
    approvedAt: number;
  };
  /** Verified by the service against store, employee and completed employed dates.
   * Independent from full-day approval: it can waive absence without an IN.
   * Never changes punches, raw time or the missing-checkout review requirement.
   */
  administrativeInitialGrace?: {
    id: string;
    reason: string;
    approvedAt: number;
  };
};
