import type { DayResult } from "../shared/attendance/engine/day";
import type { AdministrativeAttendanceDay } from "../shared/attendance/fullDayApproval";
import {
  ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON,
  ADMINISTRATIVE_INITIAL_GRACE_REASON,
  ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON,
  PAYROLL_ATTENDANCE_POLICY_VERSION,
  administrativeFullDayApprovalForPayroll,
  normalizeAdministrativeInitialGrace,
  classifyPayrollAttendanceDay,
  type PayrollAdministrativeFullDayApproval,
  type PayrollAdministrativeInitialGrace,
  type PayrollAttendanceClassificationKind,
  type PayrollAttendancePolicyVersion,
} from "./payrollAttendanceClassification";

/**
 * Pure evidence builder for the payroll attendance branches in hrRouter.
 *
 * It does not decide policy, write a payroll, or touch a database. Its only
 * purpose is to preserve the exact attendance inputs and the monthly component
 * rounding that the existing generator already applies, so dated explanations
 * can reconcile without pretending that independently rounded days were paid.
 */

export type AttendanceEvidenceCurrency = "IQD" | "USD";
export type AttendanceEvidenceLeave = { isPaid: boolean };

export type AttendanceEvidenceSettings = {
  graceMinutes: number;
  lateCountMode: "after_grace" | "from_start";
  halfDayLateMinutes: number;
};

export type AttendanceEvidenceShift = {
  allowedDelayMinutes: number | null | undefined;
  absentDeductionDays: string | number | null | undefined;
  lateDeductionPerMinute: number | null | undefined;
  earlyLeaveDeductionPerMinute: number | null | undefined;
};

export type PayrollAttendanceEvidenceComponentTotals = {
  absence: number;
  late: number;
  earlyLeave: number;
  total: number;
};

export type PayrollAttendanceEvidenceDay = {
  date: string;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  firstIn: number | null;
  lastOut: number | null;
  rawLateMinutes: number;
  engineChargeableLateMinutes: number;
  /** The minutes that actually enter the existing `late` payroll branch. */
  payrollChargeableLateMinutes: number;
  graceMinutes: number;
  lateCountMode: "after_grace" | "from_start";
  lateDeductionPerMinute: number;
  halfDayLateMinutes: number;
  earlyLeaveMinutes: number;
  earlyLeaveDeductionPerMinute: number;
  outsideDuringShiftMinutes: number;
  absenceUnits: number;
  /** Unpaid leave is intentionally a separate rate path in the existing formula. */
  unpaidLeaveUnits: number;
  absenceDeductionDays: number | null;
  dailyRate: number;
  /** Present only in new-policy evidence; absent fields identify a v1 legacy row. */
  classification?: PayrollAttendanceClassificationKind;
  /** True only for the classifier's real long-late half-day outcome. */
  halfDayAbsence?: boolean;
  /** A missing checkout remains unresolved even when a known late component exists. */
  pendingReview?: boolean;
  reviewReason?: "missing_checkout" | null;
  /** Safe approval summary only; no approver, punch, fingerprint, or source payload fields. */
  administrativeFullDayApproval?: PayrollAdministrativeFullDayApproval;
  administrativeInitialGrace?: PayrollAdministrativeInitialGrace;
  absenceReason: string;
  reason: string;
  /** Exact pre-month-rounding weights used only for deterministic allocation. */
  absenceWeight: number;
  lateWeight: number;
  earlyLeaveWeight: number;
  components: PayrollAttendanceEvidenceComponentTotals;
};

export type PayrollAttendanceEvidenceSnapshot = {
  /** v1 is readable historical evidence; all newly built evidence is v2. */
  version: 1 | 2;
  /** v1 inputs normalize to the legacy label during safe reads. */
  policyVersion: PayrollAttendancePolicyVersion | "legacy_missing_out_half_day_v1";
  currency: AttendanceEvidenceCurrency;
  baseSalary: number;
  dailyRate: number;
  policy: {
    graceMinutes: number;
    lateCountMode: "after_grace" | "from_start";
    halfDayLateMinutes: number;
    absenceDeductionDays: number | null;
    lateDeductionPerMinute: number;
    earlyLeaveDeductionPerMinute: number;
  };
  /** The existing generator rounds these once for the entire period. */
  monthly: PayrollAttendanceEvidenceComponentTotals;
  /** Sorted by work date; no punch, biometric, contact, location, or journal ids. */
  days: PayrollAttendanceEvidenceDay[];
  /** New-policy dates that prevent payroll confirmation/payment until corrected. */
  review?: {
    pendingMissingCheckoutDates: string[];
  };
  /**
   * Absent on an in-memory estimate. Required before a saved JSON attachment
   * can be called verified: older/pre-tracking projections are deliberately
   * not allocated from smart-attendance dates.
   */
  coverage?: {
    from: string;
    throughDate: string;
    payrollAttendanceInputs: "complete_smart_range_no_legacy";
    componentScope: "attendance_only";
  };
};

export type BuildPayrollAttendanceEvidenceInput = {
  baseSalary: unknown;
  currency: unknown;
  settings: Partial<AttendanceEvidenceSettings>;
  shift: AttendanceEvidenceShift | null;
  days: DayResult[];
  leaveDays: Map<string, AttendanceEvidenceLeave>;
};

const MAX = Number.MAX_SAFE_INTEGER;

function safeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function nonNegativeSafeInteger(value: unknown): number | null {
  const number = safeInteger(value);
  return number !== null && number >= 0 ? number : null;
}

function nonNegativeFinite(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function safeRounded(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value);
  return Number.isSafeInteger(rounded) && rounded <= MAX ? rounded : null;
}

function safeSum(values: number[]): number | null {
  const total = values.reduce((sum, value) => sum + value, 0);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

function isCurrency(value: unknown): value is AttendanceEvidenceCurrency {
  return value === "IQD" || value === "USD";
}

function validDay(day: DayResult): boolean {
  return [
    day.rawLateMinutes,
    day.lateMinutes,
    day.earlyLeaveMinutes,
    day.outsideMinutes,
  ].every(value => nonNegativeSafeInteger(value) !== null)
    && [day.scheduledStart, day.scheduledEnd, day.firstIn, day.lastOut].every(
      value => value === null || safeInteger(value) !== null
    );
}

function sortByDate<T extends { date: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Allocate one already-rounded monthly component to dates by exact component
 * weights. This makes output integers sum to the existing monthly value. Ties
 * intentionally break by work date so a refreshed report is deterministic.
 */
export function allocateMonthlyComponent(
  total: number,
  weightedDates: Array<{ date: string; weight: number }>
): Map<string, number> | null {
  if (nonNegativeSafeInteger(total) === null) return null;
  if (weightedDates.some(item => !Number.isFinite(item.weight) || item.weight < 0))
    return null;
  const eligible = weightedDates.filter(item => item.weight > 0);
  const weightTotal = eligible.reduce((sum, item) => sum + item.weight, 0);
  if (!Number.isFinite(weightTotal) || weightTotal < 0) return null;
  if (weightTotal === 0)
    return total === 0 ? new Map(weightedDates.map(item => [item.date, 0])) : null;

  const parts = eligible.map(item => {
    const exact = (total * item.weight) / weightTotal;
    const floor = Math.floor(exact);
    return { ...item, floor, fraction: exact - floor };
  });
  const floorTotal = parts.reduce((sum, part) => sum + part.floor, 0);
  const extra = total - floorTotal;
  if (!Number.isSafeInteger(extra) || extra < 0 || extra > parts.length) return null;
  parts.sort((a, b) => b.fraction - a.fraction || a.date.localeCompare(b.date));
  const result = new Map<string, number>(weightedDates.map(item => [item.date, 0]));
  for (const [index, part] of parts.entries())
    result.set(part.date, part.floor + (index < extra ? 1 : 0));
  return result;
}

function ordinaryAbsenceReason(kind: "absent" | "missing_out_review" | "late_half_day" | "unpaid_leave" | "none", raw: number, threshold: number): string {
  switch (kind) {
    case "absent":
      return "غياب كامل: لا توجد بصمة حضور مقبولة؛ يُحتسب يوم غياب كامل.";
    case "missing_out_review":
      return "انصراف غير مسجل — يحتاج معالجة إدارية. لا يُعامل كغياب أو نصف يوم تلقائياً، ولا يُفترض منه خروج مبكر أو عمل إضافي.";
    case "late_half_day":
      return `تأخير خام ${raw} دقيقة تجاوز حد نصف اليوم ${threshold} دقيقة؛ حُوِّل إلى نصف يوم ولا تُضاف دقائق التأخير إلى مكوّن التأخير.`;
    case "unpaid_leave":
      return "إجازة معتمدة غير مدفوعة: تُحتسب بسعر يوم واحد منفصل، ولا يطبق عليها معامل غياب الوردية.";
    default:
      return "لا يوجد مكوّن غياب لهذا اليوم.";
  }
}

function administrativeFullDayApprovalAbsenceReason(raw: number): string {
  return `${ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON}: التأخير الخام ${raw} دقيقة محفوظ للمعلومة، ويُعفى هذا اليوم من نصف اليوم والغياب وخصم التأخير. الانصراف غير مسجل ويبقى خروجه المبكر وعمله الإضافي غير معلومين.`;
}

function initialGraceReason(day: DayResult, grace: PayrollAdministrativeInitialGrace, pendingReview: boolean): string {
  const title = day.firstIn === null ? ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON : ADMINISTRATIVE_INITIAL_GRACE_REASON;
  const physical = day.firstIn === null
    ? "لا يُثبت السماح حضوراً فعلياً ولا يُختلق دخول أو خروج أو وقت عمل أو إضافي."
    : pendingReview
      ? "الانصراف غير مسجل ويحتاج معالجة؛ الخروج المبكر والإضافي غير معلومين ولا يرفع الإعفاء حاجز الاعتماد أو الصرف."
      : "وقت العمل والخروج المبكر والإضافي الفعلي محفوظ دون تغيير.";
  return `${title}: ${grace.reason}. يُعفى أثر خصومات الحضور (الغياب ونصف اليوم والتأخير والخروج المبكر) لأيام البداية المعتمدة فقط؛ التأخير الخام ${day.rawLateMinutes} دقيقة ودقائق المحرك ${day.lateMinutes} محفوظة، والدقائق المحملة 0. ${physical}`;
}

function lateReason(input: {
  raw: number;
  engine: number;
  payroll: number;
  grace: number;
  mode: "after_grace" | "from_start";
  rate: number;
  excludedByHalfDay: boolean;
  pendingMissingCheckoutReview: boolean;
  administrativeFullDayApproval: boolean;
}): string {
  if (input.administrativeFullDayApproval) {
    return `${ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON}: التأخير الخام ${input.raw} دقيقة محفوظ للمعلومة ولا يدخل مكوّن التأخير. الانصراف غير مسجل ويحتاج معالجة؛ لا يُفترض خروج مبكر أو عمل إضافي ولا يرفع ذلك حاجز مراجعة المسير.`;
  }
  if (input.pendingMissingCheckoutReview) {
    if (input.excludedByHalfDay)
      return `انصراف غير مسجل — يحتاج معالجة. التأخير الخام ${input.raw} دقيقة لا يدخل مكوّن التأخير لأن سياسة نصف اليوم الحقيقية بسبب التأخير الطويل ما زالت قائمة؛ لا يُفترض خروج مبكر أو إضافي ولا يُعتمد/يُصرف المسير قبل معالجة الانصراف.`;
    if (input.payroll === 0)
      return `الانصراف غير مسجل — يحتاج معالجة. لا توجد دقائق تأخير محملة من الدخول، ولا يُفترض خروج مبكر أو إضافي.`;
    return `الانصراف غير مسجل — يحتاج معالجة. التأخير الخام ${input.raw} دقيقة؛ دقائق المحرك بعد السماح ${input.engine} والمحملة مؤقتاً ${input.payroll} فقط بسعر ${input.rate}. لا يُثبت هذا تسوية نهائية ولا يُفترض خروج مبكر أو إضافي.`;
  }
  if (input.excludedByHalfDay)
    return `التأخير الخام ${input.raw} دقيقة لا يدخل مكوّن التأخير لأن اليوم حُوِّل إلى نصف يوم بسبب التأخير الطويل.`;
  if (input.raw <= input.grace)
    return `التأخير الخام ${input.raw} دقيقة ضمن حد السماح ${input.grace} دقيقة؛ الدقائق المحملة 0.`;
  const modeText = input.mode === "after_grace" ? "بعد السماح" : "من بداية الدوام";
  const rateText = input.rate === 0
    ? "سعر دقيقة التأخير المضبوط 0، لذلك لا ينتج مبلغ رغم الدقائق المحملة."
    : `سعر الدقيقة ${input.rate}.`;
  return `التأخير الخام ${input.raw} دقيقة؛ حد السماح ${input.grace} دقيقة؛ وضع العد «${modeText}»؛ دقائق المحرك والمحملة ${input.payroll}. ${rateText}`;
}

function dayReason(absence: string, late: string, outside: number): string {
  const outsideText = outside > 0
    ? ` دقائق خارج الدوام ${outside} لا تمثل مكوّن خصم مستقل في معادلة الرواتب الحالية.`
    : "";
  return `${absence} ${late}${outsideText}`;
}

/**
 * Builds new-policy evidence from the same classifier that payroll accumulation
 * must use. Actual absence and true long-late half-day policy remain intact.
 * A missing checkout is review-pending, never a synthetic half day; its known
 * post-grace arrival lateness is only a provisional component until correction.
 */
export function buildPayrollAttendanceEvidence(
  input: BuildPayrollAttendanceEvidenceInput
): PayrollAttendanceEvidenceSnapshot | null {
  const baseSalary = nonNegativeSafeInteger(input.baseSalary);
  if (baseSalary === null || !isCurrency(input.currency)) return null;
  const graceMinutes = nonNegativeSafeInteger(input.settings.graceMinutes);
  const halfDayLateMinutes = nonNegativeSafeInteger(input.settings.halfDayLateMinutes);
  const lateCountMode = input.settings.lateCountMode;
  if (
    graceMinutes === null ||
    halfDayLateMinutes === null ||
    (lateCountMode !== "after_grace" && lateCountMode !== "from_start")
  )
    return null;

  const dailyRate = safeRounded(baseSalary / 30);
  if (dailyRate === null) return null;

  const shift = input.shift;
  const shiftGrace = shift ? nonNegativeSafeInteger(shift.allowedDelayMinutes) : null;
  const lateDeductionPerMinute = shift
    ? nonNegativeSafeInteger(shift.lateDeductionPerMinute)
    : 0;
  const earlyLeaveDeductionPerMinute = shift
    ? nonNegativeSafeInteger(shift.earlyLeaveDeductionPerMinute)
    : 0;
  const absentDeductionDays = shift
    ? nonNegativeFinite(
      typeof shift.absentDeductionDays === "string"
        ? Number(shift.absentDeductionDays)
        : shift.absentDeductionDays
    )
    : null;
  if (
    (shift && (shiftGrace === null || lateDeductionPerMinute === null || earlyLeaveDeductionPerMinute === null || absentDeductionDays === null)) ||
    lateDeductionPerMinute === null ||
    earlyLeaveDeductionPerMinute === null
  )
    return null;
  const effectiveGrace = shiftGrace ?? graceMinutes;

  const dates = new Set<string>();
  const rows: Omit<PayrollAttendanceEvidenceDay, "components">[] = [];
  for (const day of sortByDate(input.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || dates.has(day.date) || !validDay(day)) return null;
    dates.add(day.date);
    const rawGrace = (day as AdministrativeAttendanceDay).administrativeInitialGrace;
    if (rawGrace !== undefined && !normalizeAdministrativeInitialGrace(rawGrace)) return null;

    const classification = classifyPayrollAttendanceDay(day);
    const administrativeFullDayApproval = classification.administrativeFullDayApproval;
    const administrativeInitialGrace = classification.administrativeInitialGrace;
    let absenceUnits = classification.absenceUnits;
    let unpaidLeaveUnits = 0;
    let absenceKind: "absent" | "missing_out_review" | "late_half_day" | "unpaid_leave" | "none" =
      classification.kind === "absent"
        ? "absent"
        : classification.kind === "missing_out_review"
          ? "missing_out_review"
          : classification.kind === "late_half_day"
            ? "late_half_day"
            : "none";
    let payrollChargeableLateMinutes = classification.payrollChargeableLateMinutes;
    let chargeEarlyLeave = classification.payrollChargeableEarlyLeaveMinutes;

    if (
      day.status === "leave" &&
      day.isWorkingDay &&
      !administrativeInitialGrace &&
      input.leaveDays.get(day.date)?.isPaid === false
    ) {
      unpaidLeaveUnits = 1;
      absenceKind = "unpaid_leave";
    }

    const absenceWeight = shift
      ? absenceUnits * dailyRate * absentDeductionDays! + unpaidLeaveUnits * dailyRate
      : (absenceUnits + unpaidLeaveUnits) * dailyRate;
    const lateWeight = payrollChargeableLateMinutes * lateDeductionPerMinute;
    const earlyLeaveWeight = chargeEarlyLeave * earlyLeaveDeductionPerMinute;
    if (
      !Number.isFinite(absenceWeight) || absenceWeight < 0 ||
      !Number.isFinite(lateWeight) || lateWeight < 0 ||
      !Number.isFinite(earlyLeaveWeight) || earlyLeaveWeight < 0
    )
      return null;

    const graceExplanation = administrativeInitialGrace
      ? initialGraceReason(day, administrativeInitialGrace, classification.pendingReview)
      : null;
    const absenceReason = graceExplanation ?? (administrativeFullDayApproval
      ? administrativeFullDayApprovalAbsenceReason(day.rawLateMinutes)
      : ordinaryAbsenceReason(
        absenceKind,
        day.rawLateMinutes,
        halfDayLateMinutes
      ));
    const lateExplanation = graceExplanation ?? lateReason({
      raw: day.rawLateMinutes,
      engine: day.lateMinutes,
      payroll: payrollChargeableLateMinutes,
      grace: effectiveGrace,
      mode: lateCountMode,
      rate: lateDeductionPerMinute,
      excludedByHalfDay: absenceKind === "late_half_day",
      pendingMissingCheckoutReview: classification.pendingReview,
      administrativeFullDayApproval: Boolean(administrativeFullDayApproval),
    });
    rows.push({
      date: day.date,
      scheduledStart: day.scheduledStart,
      scheduledEnd: day.scheduledEnd,
      firstIn: day.firstIn,
      lastOut: day.lastOut,
      rawLateMinutes: day.rawLateMinutes,
      engineChargeableLateMinutes: day.lateMinutes,
      payrollChargeableLateMinutes,
      graceMinutes: effectiveGrace,
      lateCountMode,
      lateDeductionPerMinute,
      halfDayLateMinutes,
      earlyLeaveMinutes: chargeEarlyLeave,
      earlyLeaveDeductionPerMinute,
      outsideDuringShiftMinutes: day.outsideMinutes,
      absenceUnits,
      unpaidLeaveUnits,
      absenceDeductionDays: absentDeductionDays,
      dailyRate,
      classification: classification.kind,
      // Never copy the raw engine flag. `missing_out` can carry it only when
      // the separate long-late rule really applies; ordinary missing checkout
      // remains false and has zero absence units.
      halfDayAbsence: classification.kind === "late_half_day",
      pendingReview: classification.pendingReview,
      reviewReason: classification.reviewReason,
      administrativeFullDayApproval,
      ...(administrativeInitialGrace ? { administrativeInitialGrace } : {}),
      absenceReason,
      reason: dayReason(absenceReason, graceExplanation ? "" : lateExplanation, day.outsideMinutes),
      absenceWeight,
      lateWeight,
      earlyLeaveWeight,
    });
  }

  const absence = safeRounded(rows.reduce((sum, row) => sum + row.absenceWeight, 0));
  const late = safeRounded(rows.reduce((sum, row) => sum + row.lateWeight, 0));
  const earlyLeave = safeRounded(rows.reduce((sum, row) => sum + row.earlyLeaveWeight, 0));
  if (absence === null || late === null || earlyLeave === null) return null;
  const total = safeSum([absence, late, earlyLeave]);
  if (total === null) return null;

  const allocatedAbsence = allocateMonthlyComponent(absence, rows.map(row => ({ date: row.date, weight: row.absenceWeight })));
  const allocatedLate = allocateMonthlyComponent(late, rows.map(row => ({ date: row.date, weight: row.lateWeight })));
  const allocatedEarly = allocateMonthlyComponent(earlyLeave, rows.map(row => ({ date: row.date, weight: row.earlyLeaveWeight })));
  if (!allocatedAbsence || !allocatedLate || !allocatedEarly) return null;

  const dayCandidates = rows.map((row): PayrollAttendanceEvidenceDay | null => {
    const components = {
      absence: nonNegativeSafeInteger(allocatedAbsence.get(row.date)),
      late: nonNegativeSafeInteger(allocatedLate.get(row.date)),
      earlyLeave: nonNegativeSafeInteger(allocatedEarly.get(row.date)),
    };
    if (
      components.absence === null ||
      components.late === null ||
      components.earlyLeave === null
    )
      return null;
    const componentTotal = safeSum([
      components.absence,
      components.late,
      components.earlyLeave,
    ]);
    if (componentTotal === null) return null;
    return {
      ...row,
      components: { absence: components.absence, late: components.late, earlyLeave: components.earlyLeave, total: componentTotal },
    } satisfies PayrollAttendanceEvidenceDay;
  });
  if (dayCandidates.some(day => day === null)) return null;
  const days = dayCandidates.filter((day): day is PayrollAttendanceEvidenceDay => day !== null);

  const reconciled = {
    absence: safeSum(days.map(day => day.components.absence)),
    late: safeSum(days.map(day => day.components.late)),
    earlyLeave: safeSum(days.map(day => day.components.earlyLeave)),
    total: safeSum(days.map(day => day.components.total)),
  };
  if (
    reconciled.absence !== absence || reconciled.late !== late ||
    reconciled.earlyLeave !== earlyLeave || reconciled.total !== total
  )
    return null;

  return {
    version: 2,
    policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
    currency: input.currency,
    baseSalary,
    dailyRate,
    policy: {
      graceMinutes: effectiveGrace,
      lateCountMode,
      halfDayLateMinutes,
      absenceDeductionDays: absentDeductionDays,
      lateDeductionPerMinute,
      earlyLeaveDeductionPerMinute,
    },
    monthly: { absence, late, earlyLeave, total },
    days,
    review: {
      pendingMissingCheckoutDates: days
        .filter(day => day.pendingReview && day.reviewReason === "missing_checkout")
        .map(day => day.date),
    },
  };
}

/** Attach only to a payroll being generated now; never backfill locked history. */
export function finalizePayrollAttendanceEvidence(
  evidence: PayrollAttendanceEvidenceSnapshot | null,
  coverage: {
    from: string;
    throughDate: string;
    hasLegacyAttendance: boolean;
    expectedMonthly: Omit<PayrollAttendanceEvidenceComponentTotals, "total">;
  },
): PayrollAttendanceEvidenceSnapshot | null {
  if (!evidence || coverage.hasLegacyAttendance) return null;
  const fromMs = Date.parse(`${coverage.from}T00:00:00Z`);
  const throughMs = Date.parse(`${coverage.throughDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(throughMs) || fromMs > throughMs) return null;
  if (new Date(fromMs).toISOString().slice(0, 10) !== coverage.from || new Date(throughMs).toISOString().slice(0, 10) !== coverage.throughDate) return null;
  const expectedDateCount = (throughMs - fromMs) / 86_400_000 + 1;
  if (!Number.isSafeInteger(expectedDateCount) || expectedDateCount < 1 || expectedDateCount > 31 || evidence.days.length !== expectedDateCount) return null;
  for (let index = 0; index < expectedDateCount; index++) {
    if (evidence.days[index].date !== new Date(fromMs + index * 86_400_000).toISOString().slice(0, 10)) return null;
  }
  const totals = coverage.expectedMonthly;
  if ([totals.absence, totals.late, totals.earlyLeave].some(value => nonNegativeSafeInteger(value) === null)) return null;
  if (evidence.monthly.absence !== totals.absence || evidence.monthly.late !== totals.late || evidence.monthly.earlyLeave !== totals.earlyLeave) return null;
  return {
    ...evidence,
    coverage: { from: coverage.from, throughDate: coverage.throughDate, payrollAttendanceInputs: "complete_smart_range_no_legacy", componentScope: "attendance_only" },
  };
}

function isEvidenceComponentTotals(value: unknown): value is PayrollAttendanceEvidenceComponentTotals {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return [item.absence, item.late, item.earlyLeave, item.total].every(
    amount => nonNegativeSafeInteger(amount) !== null
  );
}

function isClassification(value: unknown): value is PayrollAttendanceClassificationKind {
  return value === "absent" || value === "late_half_day" || value === "late" ||
    value === "present" || value === "missing_out_review" || value === "non_deductible" ||
    value === "administrative_initial_grace";
}

function isAdministrativeInitialGrace(value: unknown): value is PayrollAdministrativeInitialGrace {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !["id", "reason", "approvedAtISO"].includes(key))) return false;
  if (typeof record.approvedAtISO !== "string") return false;
  const normalized = normalizeAdministrativeInitialGrace({
    id: record.id, reason: record.reason, approvedAt: Date.parse(record.approvedAtISO),
  });
  return normalized !== null && record.id === normalized.id && record.reason === normalized.reason &&
    record.approvedAtISO === normalized.approvedAtISO;
}

function isAdministrativeFullDayApproval(
  value: unknown
): value is PayrollAdministrativeFullDayApproval {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  // Evidence is an explicit privacy boundary. Retain only the stable public
  // summary and reject, rather than silently carrying, source record anchors,
  // approver IDs, fingerprints, raw punches, salary, or original-state data.
  if (Object.keys(record).some(key => key !== "id" && key !== "reason" && key !== "approvedAt")) return false;
  const normalized = administrativeFullDayApprovalForPayroll({
    administrativeFullDayApproval: value,
  } as unknown as DayResult);
  return normalized !== null &&
    record.id === normalized.id &&
    record.reason === normalized.reason &&
    record.approvedAt === normalized.approvedAt;
}

function canonicalDateList(value: unknown, from: string, throughDate: string): string[] | null {
  if (!Array.isArray(value)) return null;
  const dates: string[] = [];
  for (const date of value) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > throughDate) return null;
    dates.push(date);
  }
  const sorted = [...dates].sort((a, b) => a.localeCompare(b));
  if (new Set(sorted).size !== sorted.length || sorted.some((date, index) => date !== dates[index])) return null;
  return dates;
}

/**
 * Trust only an internally complete saved evidence object. A malformed optional
 * attachment does not invalidate legacy payroll baselines; it simply remains
 * unavailable for a verified historical explanation.
 */
export function readPayrollAttendanceEvidenceSnapshot(
  value: unknown
): PayrollAttendanceEvidenceSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const snapshot = value as Partial<PayrollAttendanceEvidenceSnapshot>;
  const isNewPolicy = snapshot.version === 2;
  if (
    (snapshot.version !== 1 && snapshot.version !== 2) ||
    (isNewPolicy && snapshot.policyVersion !== PAYROLL_ATTENDANCE_POLICY_VERSION) ||
    (!isNewPolicy && snapshot.policyVersion !== undefined) ||
    !isCurrency(snapshot.currency) ||
    nonNegativeSafeInteger(snapshot.baseSalary) === null ||
    nonNegativeSafeInteger(snapshot.dailyRate) === null ||
    !snapshot.policy || typeof snapshot.policy !== "object" ||
    nonNegativeSafeInteger(snapshot.policy.graceMinutes) === null ||
    nonNegativeSafeInteger(snapshot.policy.halfDayLateMinutes) === null ||
    nonNegativeSafeInteger(snapshot.policy.lateDeductionPerMinute) === null ||
    nonNegativeSafeInteger(snapshot.policy.earlyLeaveDeductionPerMinute) === null ||
    (snapshot.policy.lateCountMode !== "after_grace" && snapshot.policy.lateCountMode !== "from_start") ||
    (snapshot.policy.absenceDeductionDays !== null && nonNegativeFinite(snapshot.policy.absenceDeductionDays) === null) ||
    !isEvidenceComponentTotals(snapshot.monthly) ||
    !Array.isArray(snapshot.days) ||
    !snapshot.coverage || typeof snapshot.coverage !== "object" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.coverage.from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.coverage.throughDate) ||
    snapshot.coverage.from > snapshot.coverage.throughDate ||
    snapshot.coverage.payrollAttendanceInputs !== "complete_smart_range_no_legacy" ||
    snapshot.coverage.componentScope !== "attendance_only"
  )
    return null;
  // Re-build from the saved rows is intentionally avoided: evidence captures
  // historical values and must not silently substitute current policy. Validate
  // the closed shape required by the report instead.
  const days: PayrollAttendanceEvidenceDay[] = [];
  const seen = new Set<string>();
  for (const valueDay of snapshot.days) {
    if (!valueDay || typeof valueDay !== "object" || Array.isArray(valueDay)) return null;
    const day = valueDay as Partial<PayrollAttendanceEvidenceDay>;
    const approvedFullDay = day.administrativeFullDayApproval;
    const initialGrace = day.administrativeInitialGrace;
    if (
      typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || seen.has(day.date) ||
      day.date < snapshot.coverage.from || day.date > snapshot.coverage.throughDate ||
      !isEvidenceComponentTotals(day.components) ||
      nonNegativeSafeInteger(day.rawLateMinutes) === null ||
      nonNegativeSafeInteger(day.engineChargeableLateMinutes) === null ||
      nonNegativeSafeInteger(day.payrollChargeableLateMinutes) === null ||
      nonNegativeSafeInteger(day.graceMinutes) === null ||
      (day.lateCountMode !== "after_grace" && day.lateCountMode !== "from_start") ||
      nonNegativeSafeInteger(day.lateDeductionPerMinute) === null ||
      nonNegativeSafeInteger(day.halfDayLateMinutes) === null ||
      nonNegativeSafeInteger(day.earlyLeaveMinutes) === null ||
      nonNegativeSafeInteger(day.earlyLeaveDeductionPerMinute) === null ||
      nonNegativeSafeInteger(day.outsideDuringShiftMinutes) === null ||
      nonNegativeFinite(day.absenceUnits) === null ||
      nonNegativeFinite(day.unpaidLeaveUnits) === null ||
      (day.absenceDeductionDays !== null && nonNegativeFinite(day.absenceDeductionDays) === null) ||
      nonNegativeSafeInteger(day.dailyRate) === null ||
      typeof day.absenceReason !== "string" || typeof day.reason !== "string" ||
      nonNegativeFinite(day.absenceWeight) === null ||
      nonNegativeFinite(day.lateWeight) === null ||
      nonNegativeFinite(day.earlyLeaveWeight) === null ||
      ![day.scheduledStart, day.scheduledEnd, day.firstIn, day.lastOut].every(
        instant => instant === null || safeInteger(instant) !== null
      ) ||
      (!isNewPolicy && (approvedFullDay !== undefined || initialGrace !== undefined)) ||
      (isNewPolicy && (
        !isClassification(day.classification) ||
        typeof day.halfDayAbsence !== "boolean" ||
        day.halfDayAbsence !== (day.classification === "late_half_day") ||
        typeof day.pendingReview !== "boolean" ||
        (day.reviewReason !== "missing_checkout" && day.reviewReason !== null) ||
        day.pendingReview !== (day.reviewReason === "missing_checkout") ||
        (day.classification === "administrative_initial_grace" && initialGrace === undefined) ||
        (initialGrace !== undefined && (
          !isAdministrativeInitialGrace(initialGrace) ||
          (day.classification !== "administrative_initial_grace" && day.classification !== "missing_out_review") ||
          day.halfDayAbsence !== false ||
          day.pendingReview !== (day.firstIn !== null && day.lastOut === null) ||
          (day.classification === "missing_out_review") !== day.pendingReview ||
          (day.firstIn === null && day.lastOut !== null) ||
          day.absenceUnits !== 0 || day.unpaidLeaveUnits !== 0 ||
          day.payrollChargeableLateMinutes !== 0 || day.earlyLeaveMinutes !== 0 ||
          day.absenceWeight !== 0 || day.lateWeight !== 0 || day.earlyLeaveWeight !== 0 ||
          day.components.absence !== 0 || day.components.late !== 0 ||
          day.components.earlyLeave !== 0 || day.components.total !== 0
        )) ||
        (approvedFullDay !== undefined && (
          !isAdministrativeFullDayApproval(approvedFullDay) ||
          day.classification !== "missing_out_review" ||
          day.halfDayAbsence !== false ||
          day.pendingReview !== true ||
          day.reviewReason !== "missing_checkout" ||
          day.absenceUnits !== 0 ||
          day.unpaidLeaveUnits !== 0 ||
          day.payrollChargeableLateMinutes !== 0 ||
          day.earlyLeaveMinutes !== 0 ||
          day.components.absence !== 0 ||
          day.components.late !== 0 ||
          day.components.earlyLeave !== 0 ||
          day.components.total !== 0
        ))
      ))
    )
      return null;
    if (safeSum([day.components.absence, day.components.late, day.components.earlyLeave]) !== day.components.total) return null;
    seen.add(day.date);
    days.push(day as PayrollAttendanceEvidenceDay);
  }
  const fromMs = Date.parse(`${snapshot.coverage.from}T00:00:00Z`);
  const throughMs = Date.parse(`${snapshot.coverage.throughDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(throughMs) || new Date(fromMs).toISOString().slice(0, 10) !== snapshot.coverage.from || new Date(throughMs).toISOString().slice(0, 10) !== snapshot.coverage.throughDate) return null;
  const count = (throughMs - fromMs) / 86_400_000 + 1;
  const sortedDays = sortByDate(days);
  if (!Number.isSafeInteger(count) || count < 1 || count > 31 || sortedDays.length !== count) return null;
  if (sortedDays.some((day, index) => day.date !== new Date(fromMs + index * 86_400_000).toISOString().slice(0, 10))) return null;
  if (safeSum([snapshot.monthly.absence, snapshot.monthly.late, snapshot.monthly.earlyLeave]) !== snapshot.monthly.total) return null;
  const componentSums = {
    absence: safeSum(days.map(day => day.components.absence)),
    late: safeSum(days.map(day => day.components.late)),
    earlyLeave: safeSum(days.map(day => day.components.earlyLeave)),
    total: safeSum(days.map(day => day.components.total)),
  };
  if (
    componentSums.absence !== snapshot.monthly.absence ||
    componentSums.late !== snapshot.monthly.late ||
    componentSums.earlyLeave !== snapshot.monthly.earlyLeave ||
    componentSums.total !== snapshot.monthly.total
  )
    return null;
  if (isNewPolicy) {
    if (!snapshot.review || typeof snapshot.review !== "object" || Array.isArray(snapshot.review)) return null;
    const reviewDates = canonicalDateList(
      snapshot.review.pendingMissingCheckoutDates,
      snapshot.coverage.from,
      snapshot.coverage.throughDate
    );
    const expectedReviewDates = days
      .filter(day => day.pendingReview && day.reviewReason === "missing_checkout")
      .map(day => day.date)
      .sort((a, b) => a.localeCompare(b));
    if (
      !reviewDates ||
      reviewDates.length !== expectedReviewDates.length ||
      reviewDates.some((date, index) => date !== expectedReviewDates[index])
    )
      return null;
    return {
      ...snapshot,
      version: 2,
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      days,
      review: { pendingMissingCheckoutDates: reviewDates },
    } as PayrollAttendanceEvidenceSnapshot;
  }
  // v1 remains usable only to explain previously saved money. It is never
  // upgraded or reused as proof that the new missing-checkout policy ran.
  return {
    ...snapshot,
    version: 1,
    policyVersion: "legacy_missing_out_half_day_v1",
    days,
  } as PayrollAttendanceEvidenceSnapshot;
}
