import { z } from "zod";

/**
 * Contract for hr.payroll.attendanceReport.
 *
 * This deliberately represents stored payroll values only. Consumers must never
 * derive salary or totals from attendance data. It excludes biometric, location,
 * contact, session, and journal data by design.
 */
export const hrPayrollAttendanceReportInputSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
  employeeId: z.string().trim().min(1).max(64).optional(),
}).strict();

export const hrPayrollAttendanceCorrectionSchema = z.object({
  source: z.literal("admin_correction"),
  correctedAt: z.string().datetime().optional(),
  correctedByName: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});

/**
 * Public report-safe summary of a verified full-day approval. It intentionally
 * excludes approver identity, raw-punch anchors, fingerprints and original
 * state; it also never represents a checkout correction.
 */
export const hrPayrollAdministrativeFullDayApprovalSchema = z.object({
  id: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(1).max(1000),
  approvedAt: z.string().datetime(),
}).strict();

export const hrPayrollAdministrativeInitialGraceSchema = z.object({
  id: z.string().min(1).max(128).refine(value => value === value.trim()),
  reason: z.string().min(1).max(1000).refine(value => value === value.trim()),
  approvedAtISO: z.string().datetime().refine(value => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
  }),
}).strict();

/** Only a saved calculationSnapshot may supply this report-safe policy proof. */
export const hrPayrollStoreOvertimePayPolicySchema = z.object({
  enabled: z.boolean(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }),
}).strict();

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const reportClockTimeSchema = z.string().regex(/^\d{2}:\d{2}( \(\d{4}-\d{2}-\d{2}\))?$/);

/**
 * An additive explanation of attendance-only money for one work date.
 *
 * `current_rules_estimate` is deliberately not evidence of historical money
 * withheld. A legacy calculationSnapshot v1 stores no date-level policy or
 * component evidence, so a locked/paid payroll must keep this label unless a
 * future compatible snapshot explicitly proves otherwise.
 */
export const hrPayrollAttendanceDeductionSchema = z.object({
  kind: z.literal("attendance_deduction_evidence_v1"),
  verification: z.enum([
    "verified_snapshot",
    "current_rules_estimate",
    "unavailable",
  ]),
  /** Direct source of the explanation; no payroll values are rewritten. */
  basis: z.enum(["saved_snapshot", "current_rules", "none"]),
  /**
   * A compatible future snapshot can be compared to a current estimate without
   * exposing journals. Existing snapshot v1 does not contain enough evidence.
   */
  comparison: z.object({
    snapshot: z.object({
      absence: nonNegativeSafeInteger,
      late: nonNegativeSafeInteger,
      earlyLeave: nonNegativeSafeInteger,
      total: nonNegativeSafeInteger,
    }).nullable(),
    estimated: z.object({
      absence: nonNegativeSafeInteger,
      late: nonNegativeSafeInteger,
      earlyLeave: nonNegativeSafeInteger,
      total: nonNegativeSafeInteger,
    }).nullable(),
    reconciliation: z.enum([
      "matches_snapshot",
      "differs_from_snapshot",
      "not_comparable",
      "unavailable",
    ]),
  }),
  provisional: z.boolean(),
  /** v1 evidence is retained as historical money, never upgraded to the new policy. */
  policyVersion: z.enum([
    "missing_out_review_v2",
    "legacy_missing_out_half_day_v1",
    "unavailable",
  ]),
  /** True only for a valid saved v1 evidence row. Financial fields stay frozen. */
  historical: z.boolean(),
  /** A fresh draft with an unresolved checkout cannot be confirmed or paid. */
  review: z.object({
    required: z.boolean(),
    reason: z.enum(["missing_checkout"]).nullable(),
  }),
  currency: z.enum(["IQD", "USD"]).nullable(),
  method: z.object({
    /** The existing payroll engine rounds attendance components for the full month. */
    monthlyRounding: z.enum(["component_monthly_rounding", "unavailable"]),
    /** Daily integer display amounts are allocated from the rounded component total. */
    allocation: z.enum(["largest_remainder_by_date", "unavailable"]),
  }),
  scheduled: z.object({
    start: reportClockTimeSchema.nullable(),
    end: reportClockTimeSchema.nullable(),
    nightShift: z.boolean().nullable(),
  }),
  actual: z.object({
    in: reportClockTimeSchema.nullable(),
    out: reportClockTimeSchema.nullable(),
  }),
  late: z.object({
    /** Actual minutes after scheduled start, before any grace. */
    rawMinutes: nonNegativeSafeInteger.nullable(),
    /** Engine result after grace; it can be excluded by half-day/missing-out conversion. */
    engineChargeableMinutes: nonNegativeSafeInteger.nullable(),
    /** Minutes actually fed to the payroll late component for this date. */
    chargeableMinutes: nonNegativeSafeInteger.nullable(),
    graceMinutes: nonNegativeSafeInteger.nullable(),
    lateCountMode: z.enum(["after_grace", "from_start"]).nullable(),
    perMinuteRate: nonNegativeSafeInteger.nullable(),
  }),
  absence: z.object({
    /** 1 for absence, .5 for true late half-day, 1 for unpaid leave. */
    units: z.number().nonnegative().finite().nullable(),
    dailyRate: nonNegativeSafeInteger.nullable(),
    /** Shift absence multiplier; null when no active shift applies. */
    absentDeductionDays: z.number().nonnegative().finite().nullable(),
    reason: z.string(),
  }),
  /** Outside-during-shift minutes are shown only to state that they are not an existing payroll component. */
  outsideDuringShiftMinutes: nonNegativeSafeInteger.nullable(),
  components: z.object({
    absence: nonNegativeSafeInteger.nullable(),
    late: nonNegativeSafeInteger.nullable(),
    earlyLeave: nonNegativeSafeInteger.nullable(),
    total: nonNegativeSafeInteger.nullable(),
  }),
  componentReasons: z.object({
    absence: z.string(),
    late: z.string(),
    earlyLeave: z.string(),
  }),
  /** The rounded monthly component totals to which daily allocations reconcile exactly. */
  monthlyComponentTotals: z.object({
    absence: nonNegativeSafeInteger.nullable(),
    late: nonNegativeSafeInteger.nullable(),
    earlyLeave: nonNegativeSafeInteger.nullable(),
  }),
  totalAmount: nonNegativeSafeInteger.nullable(),
  /** Factual Arabic explanation; never a raw biometric, location, session, or journal value. */
  reason: z.string(),
  administrativeInitialGrace: hrPayrollAdministrativeInitialGraceSchema.optional(),
});

export const hrPayrollAttendanceDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.string(),
  /** Scheduled timestamps retain the next calendar date for overnight shifts. */
  scheduledStartTime: reportClockTimeSchema.nullable().optional(),
  scheduledEndTime: reportClockTimeSchema.nullable().optional(),
  checkInTime: reportClockTimeSchema.nullable(),
  checkOutTime: reportClockTimeSchema.nullable(),
  workedMinutes: z.number().int().nullable(),
  /** Engine minutes after grace; see deduction.late for payroll applicability. */
  lateMinutes: z.number().int().nullable(),
  rawLateMinutes: z.number().int().nullable().optional(),
  earlyLeaveMinutes: z.number().int().nullable(),
  outsideDuringShiftMinutes: z.number().int().nullable().optional(),
  overtimeMinutes: z.number().int().nullable(),
  missingCheckout: z.boolean(),
  /** Waives approved full-day/late components only; unresolved checkout remains true. */
  administrativeFullDayApproval: hrPayrollAdministrativeFullDayApprovalSchema.optional(),
  /** Monetary waiver only; never asserts a physical IN or OUT. */
  administrativeInitialGrace: hrPayrollAdministrativeInitialGraceSchema.optional(),
  /** An auditable overlay, not a verified biometric punch. */
  correction: hrPayrollAttendanceCorrectionSchema.nullable().optional(),
  /** Optional additive, dated HR attendance explanation. Never a journal daily field. */
  deduction: hrPayrollAttendanceDeductionSchema.nullable().optional(),
});

export const hrPayrollAttendanceSummarySchema = z.object({
  /** Physical accepted-IN days only, excluding administrative no-IN waivers. */
  presentDays: z.number().int(),
  absentDays: z.number().int(),
  /** Chargeable payroll minutes, not raw or engine lateness. */
  lateMinutes: z.number().int(),
  earlyLeaveMinutes: z.number().int(),
  overtimeMinutes: z.number().int(),
  workedMinutes: z.number().int(),
  missingCheckoutDays: z.number().int(),
  /** Explicitly separate administrative no-IN treatment from physical presence. */
  administrativelyExcusedDays: z.number().int().nonnegative().optional(),
  rawLateMinutes: z.number().int().nonnegative().optional(),
  engineLateMinutes: z.number().int().nonnegative().optional(),
});

export const hrPayrollAttendanceStoredPayrollSchema = z.object({
  id: z.string(),
  status: z.string(),
  base: z.number(),
  overtime: z.number(),
  bonuses: z.number(),
  deductions: z.number(),
  advances: z.number(),
  net: z.number(),
  updatedAt: z.string().datetime(),
  paidAt: z.string().datetime().nullable().optional(),
  locked: z.boolean(),
});

export const hrPayrollAttendanceReportEmployeeSchema = z.object({
  id: z.string(),
  name: z.string(),
  currency: z.enum(["IQD", "USD"]),
  /** Null means no stored payroll record exists for the requested period. */
  payroll: hrPayrollAttendanceStoredPayrollSchema.nullable(),
  /** Absent for old/locked payrolls without this explicit saved snapshot proof. */
  storeOvertimePayPolicy: hrPayrollStoreOvertimePayPolicySchema.optional(),
  attendance: z.object({
    summary: hrPayrollAttendanceSummarySchema,
    days: z.array(hrPayrollAttendanceDaySchema),
  }),
});

export const hrPayrollAttendanceReportSchema = z.object({
  store: z.object({ name: z.string() }),
  period: z.object({
    month: z.number().int().min(1).max(12),
    year: z.number().int().min(2000).max(2100),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Last day included in derived attendance; later period dates are future/not yet due. */
    throughDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  /** UTC ISO-8601 issue timestamp. */
  generatedAt: z.string().datetime(),
  employees: z.array(hrPayrollAttendanceReportEmployeeSchema),
  /** Kept separate per currency; amounts must never be converted or combined in the client. */
  totalsByCurrency: z.array(z.object({
    currency: z.enum(["IQD", "USD"]),
    net: z.number(),
    employeeCount: z.number().int().optional(),
  })),
});

export type HRPayrollAttendanceReportInput = z.infer<typeof hrPayrollAttendanceReportInputSchema>;
export type HRPayrollAttendanceCorrection = z.infer<typeof hrPayrollAttendanceCorrectionSchema>;
export type HRPayrollAdministrativeFullDayApproval = z.infer<typeof hrPayrollAdministrativeFullDayApprovalSchema>;
export type HRPayrollAdministrativeInitialGrace = z.infer<typeof hrPayrollAdministrativeInitialGraceSchema>;
export type HRPayrollStoreOvertimePayPolicy = z.infer<typeof hrPayrollStoreOvertimePayPolicySchema>;
export type HRPayrollAttendanceDeduction = z.infer<typeof hrPayrollAttendanceDeductionSchema>;
export type HRPayrollAttendanceDay = z.infer<typeof hrPayrollAttendanceDaySchema>;
export type HRPayrollAttendanceSummary = z.infer<typeof hrPayrollAttendanceSummarySchema>;
export type HRPayrollAttendanceStoredPayroll = z.infer<typeof hrPayrollAttendanceStoredPayrollSchema>;
export type HRPayrollAttendanceReportEmployee = z.infer<typeof hrPayrollAttendanceReportEmployeeSchema>;
export type HRPayrollAttendanceReport = z.infer<typeof hrPayrollAttendanceReportSchema>;

/** Explicit privacy boundary for endpoint reviews and export implementations. */
export const HR_PAYROLL_ATTENDANCE_REPORT_EXCLUDED_FIELDS = [
  "images", "coordinates", "faces", "passkeys", "phone", "session", "journal", "dailyFinancialFields",
  "punchIds", "correctionApproverIds", "approvedByUserId", "firstAcceptedInPunchId",
  "lastAcceptedInPunchId", "acceptedInFingerprint", "originalStateJson",
] as const;
