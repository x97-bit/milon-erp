import type { DayResult } from "../shared/attendance/engine/day";
import type { AdministrativeAttendanceDay } from "../shared/attendance/fullDayApproval";

/**
 * Payroll policy introduced after the legacy automatic missing-checkout half-day
 * conversion. This value is persisted with new evidence so a legacy v1 proof
 * can never be mistaken for proof generated under this policy.
 */
export const PAYROLL_ATTENDANCE_POLICY_VERSION = "missing_out_review_v2" as const;
export type PayrollAttendancePolicyVersion = typeof PAYROLL_ATTENDANCE_POLICY_VERSION;

/** Public, factual wording for a verified administrative full-day approval. */
export const ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON =
  "اعتماد يوم كامل وإعفاء التأخير بموافقة إدارية";

export const ADMINISTRATIVE_INITIAL_GRACE_REASON = "سماح بداية العمل بموافقة الإدارة";
export const ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON =
  `${ADMINISTRATIVE_INITIAL_GRACE_REASON} — لا توجد بصمة حضور`;

/** Safe serializable summary of a separately verified initial-days decision. */
export type PayrollAdministrativeInitialGrace = {
  id: string;
  reason: string;
  approvedAtISO: string;
};

/**
 * The only approval fields payroll evidence and reports may retain. In
 * particular, no approver identity, raw-punch anchors, fingerprints, or
 * original-state payload crosses this boundary.
 */
export type PayrollAdministrativeFullDayApproval = {
  id: string;
  reason: string;
  approvedAt: string;
};

function approvalText(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= maximum ? text : null;
}

function approvalTimestamp(value: unknown): string | null {
  const timestamp = typeof value === "number"
    ? Number.isSafeInteger(value) && value >= 0 ? value : Number.NaN
    : typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/**
 * Read a fully verified overlay only as the deliberately small, serializable
 * summary payroll is allowed to store or report. The attendance service is the
 * authority that verifies the full record's tenant, IN anchors and fingerprint;
 * malformed metadata is never treated as a waiver here.
 */
export function administrativeFullDayApprovalForPayroll(
  day: AdministrativeAttendanceDay
): PayrollAdministrativeFullDayApproval | null {
  const candidate = day.administrativeFullDayApproval;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  const id = approvalText(record.id, 128);
  const reason = approvalText(record.reason, 1_000);
  const approvedAt = approvalTimestamp(record.approvedAt);
  return id && reason && approvedAt ? { id, reason, approvedAt } : null;
}

/** Raw verified overlay must contain exactly these fields and a numeric timestamp. */
export function normalizeAdministrativeInitialGrace(value: unknown): PayrollAdministrativeInitialGrace | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !["id", "reason", "approvedAt"].includes(key))) return null;
  const id = approvalText(record.id, 128);
  const reason = approvalText(record.reason, 1_000);
  const approvedAtISO = typeof record.approvedAt === "number" ? approvalTimestamp(record.approvedAt) : null;
  return id && reason && approvedAtISO && record.id === id && record.reason === reason
    ? { id, reason, approvedAtISO } : null;
}

export function administrativeInitialGraceForPayroll(day: AdministrativeAttendanceDay): PayrollAdministrativeInitialGrace | null {
  // Defense in depth: the service additionally verifies tenant, employee, past
  // work date and employment. Never waive future/non-employed/untracked days.
  if (!["absent", "present", "missing_out", "in_progress", "leave"].includes(day.status) ||
    (day.status === "in_progress" && day.firstIn === null)) return null;
  return normalizeAdministrativeInitialGrace(day.administrativeInitialGrace);
}

/**
 * The existing payroll accumulator understands these status labels. `null`
 * deliberately means that the accepted engine day has no attendance-deduction
 * input (for example an upcoming day or an approved leave).
 */
export type PayrollAttendanceAccumulatorStatus =
  | "absent"
  | "half_day"
  | "late"
  | "present"
  | null;

export type PayrollAttendanceClassificationKind =
  | "absent"
  | "late_half_day"
  | "late"
  | "present"
  | "missing_out_review"
  | "administrative_initial_grace"
  | "non_deductible";

/**
 * Pure payroll-relevant interpretation of one accepted `DayResult`.
 *
 * It never writes to or changes the raw attendance result. In particular, a
 * missing checkout has no known early-leave or overtime outcome. The known
 * arrival can still supply the engine's already-graced late minutes as a
 * provisional late component; the caller must block confirmation/payment while
 * `pendingReview` is true.
 */
export type PayrollAttendanceDayInfo = {
  policyVersion: PayrollAttendancePolicyVersion;
  sourceStatus: DayResult["status"];
  kind: PayrollAttendanceClassificationKind;
  accumulatorStatus: PayrollAttendanceAccumulatorStatus;
  /** 1 for actual absence; .5 only for the real long-late policy. */
  absenceUnits: 0 | 0.5 | 1;
  /** Uses `DayResult.lateMinutes` as-is; grace is never applied a second time. */
  payrollChargeableLateMinutes: number;
  /** Financially chargeable early-leave minutes; zero while checkout is unknown. */
  payrollChargeableEarlyLeaveMinutes: number;
  /** Null means checkout is missing and early leave must not be invented. */
  knownEarlyLeaveMinutes: number | null;
  /** Null means checkout is missing and overtime must not be invented. */
  knownOvertimeMinutes: number | null;
  /** Safe approval summary only when the verified full-day overlay is present. */
  administrativeFullDayApproval?: PayrollAdministrativeFullDayApproval;
  /** Administrative payroll treatment only; not evidence of physical presence. */
  administrativeInitialGrace?: PayrollAdministrativeInitialGrace;
  pendingReview: boolean;
  reviewReason: "missing_checkout" | null;
};

function ordinary(
  day: DayResult,
  kind: "late" | "present" | "non_deductible" = "non_deductible"
): PayrollAttendanceDayInfo {
  const isLate = kind === "late";
  return {
    policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
    sourceStatus: day.status,
    kind,
    accumulatorStatus: isLate ? "late" : kind === "present" ? "present" : null,
    absenceUnits: 0,
    payrollChargeableLateMinutes: isLate ? day.lateMinutes : 0,
    payrollChargeableEarlyLeaveMinutes: 0,
    knownEarlyLeaveMinutes: 0,
    knownOvertimeMinutes: day.overtimeMinutes,
    pendingReview: false,
    reviewReason: null,
  };
}

/**
 * Map a real, accepted attendance engine day into the values that payroll may
 * accumulate under the missing-checkout-review policy.
 *
 * A `missing_out` day never becomes a half day merely because checkout is
 * missing. A separate true long-late flag from the raw engine remains the
 * existing half-day policy even when its checkout is also pending review.
 * That incomplete day still cannot be confirmed or paid before correction.
 */
export function classifyPayrollAttendanceDay(day: DayResult): PayrollAttendanceDayInfo {
  const fullDayApproval = administrativeFullDayApprovalForPayroll(day);
  const initialGrace = administrativeInitialGraceForPayroll(day);

  if (initialGrace) {
    const missingCheckout = day.status === "missing_out" || (day.firstIn !== null && day.lastOut === null);
    const knownPhysicalTime = day.firstIn !== null && day.lastOut !== null;
    return {
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      sourceStatus: day.status,
      kind: missingCheckout ? "missing_out_review" : "administrative_initial_grace",
      accumulatorStatus: "present",
      absenceUnits: 0,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: knownPhysicalTime ? day.earlyLeaveMinutes : null,
      knownOvertimeMinutes: knownPhysicalTime ? day.overtimeMinutes : null,
      administrativeInitialGrace: initialGrace,
      ...(day.status === "missing_out" && fullDayApproval ? { administrativeFullDayApproval: fullDayApproval } : {}),
      pendingReview: missingCheckout,
      reviewReason: missingCheckout ? "missing_checkout" : null,
    };
  }

  if (day.status === "absent") {
    return {
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      sourceStatus: day.status,
      kind: "absent",
      accumulatorStatus: "absent",
      absenceUnits: 1,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: 0,
      knownOvertimeMinutes: day.overtimeMinutes,
      pendingReview: false,
      reviewReason: null,
    };
  }

  if (day.status === "missing_out" && fullDayApproval) {
    // The verified approval waives only the full-day/late monetary branches.
    // It is not a checkout correction: missing-out review and unknown physical
    // early-leave/overtime stay in force, so payment confirmation remains guarded.
    return {
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      sourceStatus: day.status,
      kind: "missing_out_review",
      accumulatorStatus: "present",
      absenceUnits: 0,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      administrativeFullDayApproval: fullDayApproval,
      pendingReview: true,
      reviewReason: "missing_checkout",
    };
  }

  if (day.status === "missing_out" && day.halfDayAbsence) {
    return {
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      sourceStatus: day.status,
      kind: "late_half_day",
      accumulatorStatus: "half_day",
      absenceUnits: 0.5,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      pendingReview: true,
      reviewReason: "missing_checkout",
    };
  }

  if (day.status === "missing_out") {
    const isLate = day.lateMinutes > 0;
    return {
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      sourceStatus: day.status,
      kind: "missing_out_review",
      accumulatorStatus: isLate ? "late" : "present",
      absenceUnits: 0,
      // `lateMinutes` is calculated by the engine after its configured grace.
      payrollChargeableLateMinutes: day.lateMinutes,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      pendingReview: true,
      reviewReason: "missing_checkout",
    };
  }

  if (day.status === "in_progress" && day.firstIn !== null) {
    if (day.halfDayAbsence) {
      return {
        policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
        sourceStatus: day.status,
        kind: "late_half_day",
        accumulatorStatus: "half_day",
        absenceUnits: 0.5,
        payrollChargeableLateMinutes: 0,
        payrollChargeableEarlyLeaveMinutes: 0,
        knownEarlyLeaveMinutes: 0,
        knownOvertimeMinutes: 0,
        pendingReview: false,
        reviewReason: null,
      };
    }
    return ordinary(day, day.lateMinutes > 0 ? "late" : "present");
  }

  if (day.status === "present") {
    if (day.halfDayAbsence) {
      // This is the existing real very-late half-day policy. Early leave stays
      // chargeable exactly as the old payroll accumulator did for present days.
      return {
        policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
        sourceStatus: day.status,
        kind: "late_half_day",
        accumulatorStatus: "half_day",
        absenceUnits: 0.5,
        payrollChargeableLateMinutes: 0,
        payrollChargeableEarlyLeaveMinutes: day.earlyLeaveMinutes,
        knownEarlyLeaveMinutes: day.earlyLeaveMinutes,
        knownOvertimeMinutes: day.overtimeMinutes,
        pendingReview: false,
        reviewReason: null,
      };
    }
    return {
      ...ordinary(day, day.lateMinutes > 0 ? "late" : "present"),
      payrollChargeableEarlyLeaveMinutes: day.earlyLeaveMinutes,
      knownEarlyLeaveMinutes: day.earlyLeaveMinutes,
    };
  }

  if (
    (day.status === "weekend" || day.status === "holiday") &&
    day.firstIn !== null &&
    day.lastOut !== null
  ) {
    // The existing router feeds completed holiday/weekend overtime through a
    // present record, with no absence, late, or early-leave component.
    return {
      ...ordinary(day, "present"),
      accumulatorStatus: "present",
      knownOvertimeMinutes: day.overtimeMinutes,
    };
  }

  return ordinary(day);
}
