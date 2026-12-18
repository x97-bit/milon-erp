import { and, eq, inArray, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import {
  computeEmployeeRange,
  getAttendanceSettings,
  todayInBaghdad,
} from "./attendance/service";
import { DAY_STATUS_AR, type DayResult } from "../shared/attendance/engine/day";
import { localParts } from "../shared/attendance/engine/time";
import { BUSINESS_TIME_ZONE } from "../shared/businessDate";
import {
  buildPayrollAttendanceEvidence,
  readPayrollAttendanceEvidenceSnapshot,
  type PayrollAttendanceEvidenceDay,
  type PayrollAttendanceEvidenceSnapshot,
} from "./payrollAttendanceDeductions";
import {
  ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON,
  ADMINISTRATIVE_INITIAL_GRACE_REASON,
  ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON,
  administrativeFullDayApprovalForPayroll,
  administrativeInitialGraceForPayroll,
  classifyPayrollAttendanceDay,
} from "./payrollAttendanceClassification";
import { isUnchangedAutomaticPayrollDraft } from "./payrollRefresh";
import {
  hrPayrollAttendanceReportSchema,
  hrPayrollStoreOvertimePayPolicySchema,
  type HRPayrollAttendanceDeduction,
  type HRPayrollAttendanceDay,
  type HRPayrollAttendanceReport,
  type HRPayrollAttendanceReportEmployee,
  type HRPayrollAttendanceReportInput,
  type HRPayrollAttendanceStoredPayroll,
  type HRPayrollAttendanceSummary,
} from "../shared/hrPayrollAttendanceReport";

/** A full export must be bounded; never silently omit employees or days. */
export const HR_ATTENDANCE_REPORT_MAX_EMPLOYEES = 50;
const REPORT_CONCURRENCY = 4;

type PayrollRow = typeof schema.hrPayroll.$inferSelect;
type Currency = "IQD" | "USD";
type ShiftRow = typeof schema.hrShifts.$inferSelect;

export function payrollReportCurrency(value: unknown): Currency {
  if (value === "IQD" || value === "USD") return value;
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "عملة كشف الراتب غير مدعومة؛ لم يُنشأ تقرير بأرقام موسومة خطأ",
  });
}

/** Reject malformed explicit proof, but keep old snapshots with no field usable. */
export function storedOvertimePayPolicyForReport(snapshot: unknown): HRPayrollAttendanceReportEmployee["storeOvertimePayPolicy"] {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return undefined;
  const value = (snapshot as Record<string, unknown>).storeOvertimePayPolicy;
  if (value === undefined) return undefined;
  const parsed = hrPayrollStoreOvertimePayPolicySchema.safeParse(value);
  if (!parsed.success) throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "دليل سياسة أجر الإضافي المحفوظ غير صالح؛ لم يُخمن التقرير سياسة بديلة",
  });
  return parsed.data;
}

function amount(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isSafeInteger(number) ||
    number < 0
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "قيمة راتب غير صالحة؛ راجع المسودة قبل تنزيل التقرير",
    });
  }
  return number;
}

function iso(
  value: Date | string | number | null | undefined,
  required = false
): string | null {
  if (value === null || value === undefined || value === "") {
    if (!required) return null;
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "تاريخ تحديث كشف الراتب غير موجود",
    });
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "تاريخ كشف الراتب غير صالح",
    });
  return date.toISOString();
}

/** Deliberate allowlist: no journal/cash identifiers, employee contacts or media. */
export function payrollForAttendanceReport(
  row: PayrollRow
): HRPayrollAttendanceStoredPayroll {
  if (!["draft", "confirmed", "paid"].includes(row.status)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "حالة كشف الراتب غير صالحة",
    });
  }
  return {
    id: row.id,
    status: row.status,
    base: amount(row.baseSalary),
    overtime: amount(row.overtimePay),
    bonuses: amount(row.bonuses),
    deductions: amount(row.deductions),
    advances: amount(row.advancesDeducted),
    net: amount(row.netSalary),
    updatedAt: iso(row.updatedAt, true)!,
    paidAt: iso(row.paidAt),
    locked: row.status !== "draft",
  };
}

function hhmm(value: number | null, workDate: string): string | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "توقيت بصمة غير صالح",
    });
  const parts = localParts(value, BUSINESS_TIME_ZONE);
  const time = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  // A night shift retains its work date; the next calendar day is never hidden.
  return parts.date === workDate ? time : `${time} (${parts.date})`;
}

function minutes(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "نتيجة دقائق حضور غير صالحة",
    });
  return value;
}

function knownNonNegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function deductionClock(value: number | null): string | null {
  if (value === null || !Number.isSafeInteger(value) || value < 0) return null;
  const parts = localParts(value, BUSINESS_TIME_ZONE);
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")} (${parts.date})`;
}

function evidenceDayForDate(
  snapshot: PayrollAttendanceEvidenceSnapshot | null,
  date: string
): PayrollAttendanceEvidenceDay | null {
  return snapshot?.days.find(day => day.date === date) ?? null;
}

function deductionFromEvidenceDay(
  evidence: PayrollAttendanceEvidenceSnapshot,
  day: PayrollAttendanceEvidenceDay
): HRPayrollAttendanceDeduction {
  const components = day.components;
  return {
    kind: "attendance_deduction_evidence_v1",
    verification: "verified_snapshot",
    basis: "saved_snapshot",
    comparison: {
      snapshot: { ...components },
      estimated: null,
      reconciliation: "matches_snapshot",
    },
    provisional: false,
    policyVersion: evidence.policyVersion,
    historical: evidence.version === 1,
    review: {
      required: evidence.version === 2 && day.pendingReview === true,
      reason: evidence.version === 2 && day.reviewReason === "missing_checkout"
        ? "missing_checkout"
        : null,
    },
    currency: evidence.currency,
    method: {
      monthlyRounding: "component_monthly_rounding",
      allocation: "largest_remainder_by_date",
    },
    scheduled: {
      start: deductionClock(day.scheduledStart),
      end: deductionClock(day.scheduledEnd),
      nightShift:
        day.scheduledStart !== null &&
        day.scheduledEnd !== null &&
        localParts(day.scheduledStart, BUSINESS_TIME_ZONE).date !==
          localParts(day.scheduledEnd, BUSINESS_TIME_ZONE).date,
    },
    actual: {
      in: deductionClock(day.firstIn),
      out: deductionClock(day.lastOut),
    },
    late: {
      rawMinutes: day.rawLateMinutes,
      engineChargeableMinutes: day.engineChargeableLateMinutes,
      chargeableMinutes: day.payrollChargeableLateMinutes,
      graceMinutes: day.graceMinutes,
      lateCountMode: day.lateCountMode,
      perMinuteRate: day.lateDeductionPerMinute,
    },
    absence: {
      units: day.absenceUnits + day.unpaidLeaveUnits,
      dailyRate: day.dailyRate,
      absentDeductionDays: day.absenceDeductionDays,
      reason: day.absenceReason,
    },
    outsideDuringShiftMinutes: day.outsideDuringShiftMinutes,
    components,
    componentReasons: {
      absence: day.absenceReason,
      late: day.reason,
      earlyLeave:
        day.earlyLeaveMinutes > 0
          ? `خروج مبكر محمل ${day.earlyLeaveMinutes} دقيقة بسعر ${day.earlyLeaveDeductionPerMinute} للدقيقة.`
          : "لا توجد دقائق خروج مبكر محملة لهذا اليوم.",
    },
    monthlyComponentTotals: {
      absence: evidence.monthly.absence,
      late: evidence.monthly.late,
      earlyLeave: evidence.monthly.earlyLeave,
    },
    totalAmount: components.total,
    ...(day.administrativeInitialGrace ? { administrativeInitialGrace: day.administrativeInitialGrace } : {}),
    reason: evidence.version === 1
      ? `دليل مالي تاريخي محفوظ وفق سياسة سابقة؛ لا يُعاد احتسابه بالقواعد الحالية. ${day.reason}`
      : day.reason,
  };
}

function currentEstimateDeduction(
  evidence: PayrollAttendanceEvidenceSnapshot,
  day: PayrollAttendanceEvidenceDay
): HRPayrollAttendanceDeduction {
  const components = day.components;
  return {
    kind: "attendance_deduction_evidence_v1",
    verification: "current_rules_estimate",
    basis: "current_rules",
    comparison: {
      snapshot: null,
      estimated: { ...components },
      reconciliation: "not_comparable",
    },
    provisional: true,
    policyVersion: evidence.policyVersion,
    historical: false,
    review: {
      required: day.pendingReview === true,
      reason: day.reviewReason === "missing_checkout" ? "missing_checkout" : null,
    },
    currency: evidence.currency,
    method: {
      monthlyRounding: "component_monthly_rounding",
      allocation: "largest_remainder_by_date",
    },
    scheduled: {
      start: deductionClock(day.scheduledStart),
      end: deductionClock(day.scheduledEnd),
      nightShift:
        day.scheduledStart !== null &&
        day.scheduledEnd !== null &&
        localParts(day.scheduledStart, BUSINESS_TIME_ZONE).date !==
          localParts(day.scheduledEnd, BUSINESS_TIME_ZONE).date,
    },
    actual: {
      in: deductionClock(day.firstIn),
      out: deductionClock(day.lastOut),
    },
    late: {
      rawMinutes: day.rawLateMinutes,
      engineChargeableMinutes: day.engineChargeableLateMinutes,
      chargeableMinutes: day.payrollChargeableLateMinutes,
      graceMinutes: day.graceMinutes,
      lateCountMode: day.lateCountMode,
      perMinuteRate: day.lateDeductionPerMinute,
    },
    absence: {
      units: day.absenceUnits + day.unpaidLeaveUnits,
      dailyRate: day.dailyRate,
      absentDeductionDays: day.absenceDeductionDays,
      reason: day.absenceReason,
    },
    outsideDuringShiftMinutes: day.outsideDuringShiftMinutes,
    components,
    componentReasons: {
      absence: day.absenceReason,
      late: day.reason,
      earlyLeave:
        day.earlyLeaveMinutes > 0
          ? `خروج مبكر محمل ${day.earlyLeaveMinutes} دقيقة بسعر ${day.earlyLeaveDeductionPerMinute} للدقيقة.`
          : "لا توجد دقائق خروج مبكر محملة لهذا اليوم.",
    },
    monthlyComponentTotals: {
      absence: evidence.monthly.absence,
      late: evidence.monthly.late,
      earlyLeave: evidence.monthly.earlyLeave,
    },
    totalAmount: components.total,
    ...(day.administrativeInitialGrace ? { administrativeInitialGrace: day.administrativeInitialGrace } : {}),
    reason: `تقدير بالقواعد الحالية فقط؛ لا يثبت مبلغاً تاريخياً محجوزاً. ${day.reason}`,
  };
}

function savedAttendanceEvidence(row: PayrollRow | undefined, from: string, throughDate: string): PayrollAttendanceEvidenceSnapshot | null {
  if (!row) return null;
  // Locked payrolls are immutable. If a complete saved proof exists, report it
  // as historical evidence rather than attempting to rebuild it from current
  // rules. Drafts keep the stricter automatic-baseline consistency check.
  if (row.status === "draft" && !isUnchangedAutomaticPayrollDraft(row)) return null;
  const value = row.calculationSnapshot;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const evidence = readPayrollAttendanceEvidenceSnapshot(
    (value as { attendanceDeductionEvidence?: unknown }).attendanceDeductionEvidence
  );
  return evidence && evidence.currency === row.currency && evidence.baseSalary === row.baseSalary
    && evidence.coverage?.from === from && evidence.coverage.throughDate <= throughDate ? evidence : null;
}

function unavailableDeduction(
  day: DayResult,
  currency: Currency,
  settings: { graceMinutes?: unknown; lateCountMode?: unknown },
  reason: string
): HRPayrollAttendanceDeduction {
  const rawLate = knownNonNegativeInteger(day.rawLateMinutes);
  const engineLate = knownNonNegativeInteger(day.lateMinutes);
  const early = knownNonNegativeInteger(day.earlyLeaveMinutes);
  const outside = knownNonNegativeInteger(day.outsideMinutes);
  const grace = knownNonNegativeInteger(settings.graceMinutes);
  const administrativeFullDayApproval = administrativeFullDayApprovalForPayroll(day);
  const classification = classifyPayrollAttendanceDay(day);
  const administrativeInitialGrace = classification.administrativeInitialGrace;
  const currentStatusReason = administrativeInitialGrace
    ? `${day.firstIn === null ? ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON : ADMINISTRATIVE_INITIAL_GRACE_REASON}: ${administrativeInitialGrace.reason}. إعفاء خصومات الحضور لأيام البداية فقط؛ الخام ${rawLate ?? "غير متاح"} ودقائق المحرك ${engineLate ?? "غير متاح"} محفوظة. لا يثبت هذا مبلغاً تاريخياً أو حضوراً وهمياً؛ الخروج والإضافي غير معلومين عند نقص البصمات ولا يرفع حاجز المراجعة.`
    : day.status === "missing_out"
    ? administrativeFullDayApproval
      ? `${ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON}: التأخير الخام ${rawLate ?? "غير متاح"} دقيقة محفوظ للمعلومة، ويُعفى اليوم من نصف اليوم وخصم التأخير. الانصراف غير مسجل ويحتاج معالجة؛ لا يُفترض خروج مبكر أو عمل إضافي ولا يثبت هذا مبلغاً أو صلاحية صرف.`
      : "انصراف غير مسجل — يحتاج معالجة إدارية. لا يُعامل كغياب أو نصف يوم تلقائياً، ولا يُفترض منه خروج مبكر أو عمل إضافي. قد يبقى تأخير الدخول المعروف تقديراً أولياً فقط؛ لا يثبت مبلغ الكشف القديم."
    : day.halfDayAbsence
      ? "حالة اليوم الحالية تجاوزت عتبة نصف اليوم بسبب التأخير؛ لا تجمع معها دقائق التأخير في المكوّن نفسه. هذا لا يثبت مبلغاً تاريخياً."
      : (day.status === "present" || day.status === "in_progress") && day.lateMinutes > 0
        ? `الحالة الحالية تأخير ${day.lateMinutes} دقيقة محتسبة في المحرك، وليس نصف يوم. الخصم المالي القديم لا يستنتج من هذه الدقائق.`
        : "حالة اليوم الحالية وحدها لا تثبت مبلغ خصم محفوظ."
  return {
    kind: "attendance_deduction_evidence_v1",
    verification: "unavailable",
    basis: "none",
    comparison: {
      snapshot: null,
      estimated: null,
      reconciliation: "unavailable",
    },
    provisional: true,
    policyVersion: "unavailable",
    historical: false,
    review: {
      required: classification.pendingReview,
      reason: classification.reviewReason,
    },
    currency,
    method: { monthlyRounding: "unavailable", allocation: "unavailable" },
    scheduled: {
      start: deductionClock(day.scheduledStart),
      end: deductionClock(day.scheduledEnd),
      nightShift:
        day.scheduledStart !== null &&
        day.scheduledEnd !== null &&
        localParts(day.scheduledStart, BUSINESS_TIME_ZONE).date !==
          localParts(day.scheduledEnd, BUSINESS_TIME_ZONE).date,
    },
    actual: {
      in: deductionClock(day.firstIn),
      out: deductionClock(day.lastOut),
    },
    late: {
      rawMinutes: rawLate,
      engineChargeableMinutes: engineLate,
      chargeableMinutes: null,
      graceMinutes: grace,
      lateCountMode:
        settings.lateCountMode === "after_grace" || settings.lateCountMode === "from_start"
          ? settings.lateCountMode
          : null,
      perMinuteRate: null,
    },
    absence: {
      units: null,
      dailyRate: null,
      absentDeductionDays: null,
      reason: "لا توجد أدلة محفوظة كافية لإسناد مبلغ خصم إلى هذا التاريخ.",
    },
    outsideDuringShiftMinutes: outside,
    components: { absence: null, late: null, earlyLeave: null, total: null },
    componentReasons: {
      absence: "المبلغ غير متاح من لقطة الرواتب المحفوظة.",
      late: currentStatusReason,
      earlyLeave: "المبلغ غير متاح من لقطة الرواتب المحفوظة.",
    },
    monthlyComponentTotals: { absence: null, late: null, earlyLeave: null },
    totalAmount: null,
    ...(administrativeInitialGrace ? { administrativeInitialGrace } : {}),
    reason: `${reason} ${currentStatusReason}`,
  };
}

export function attendanceDayForPayrollReport(
  day: DayResult
): HRPayrollAttendanceDay {
  const noCompletedSpan = day.firstIn === null || day.lastOut === null;
  const classification = classifyPayrollAttendanceDay(day);
  const initialGrace = classification.administrativeInitialGrace;
  const missingCheckout = day.status === "missing_out" || (Boolean(initialGrace) && day.firstIn !== null && day.lastOut === null);
  const administrativeFullDayApproval = administrativeFullDayApprovalForPayroll(day);
  return {
    date: day.date,
    status:
      initialGrace && day.firstIn === null
        ? ADMINISTRATIVE_INITIAL_GRACE_NO_IN_REASON
        : missingCheckout && administrativeFullDayApproval
        ? "حاضر كامل بموافقة إدارية — انصراف غير مسجل"
        : initialGrace
        ? `${ADMINISTRATIVE_INITIAL_GRACE_REASON}${missingCheckout ? " — انصراف غير مسجل" : ""}`
        : day.halfDayAbsence && day.status === "present"
        ? "نصف يوم بسبب التأخير"
        : (DAY_STATUS_AR[day.status] ?? day.status),
    scheduledStartTime: hhmm(day.scheduledStart, day.date),
    scheduledEndTime: hhmm(day.scheduledEnd, day.date),
    checkInTime: hhmm(day.firstIn, day.date),
    checkOutTime: hhmm(day.lastOut, day.date),
    workedMinutes: noCompletedSpan ? null : minutes(day.workedMinutes),
    lateMinutes: minutes(day.lateMinutes),
    rawLateMinutes: minutes(day.rawLateMinutes),
    // A missing OUT never measures the end of work. Keep known arrival/late
    // information, but do not turn the engine's default zeroes into observed
    // early-leave or overtime quantities in the report contract.
    earlyLeaveMinutes: missingCheckout || (initialGrace && noCompletedSpan) ? null : minutes(day.earlyLeaveMinutes),
    outsideDuringShiftMinutes: minutes(day.outsideMinutes),
    overtimeMinutes: missingCheckout || (initialGrace && noCompletedSpan) ? null : minutes(day.overtimeMinutes),
    missingCheckout,
    administrativeFullDayApproval: administrativeFullDayApproval ?? undefined,
    ...(initialGrace ? { administrativeInitialGrace: initialGrace } : {}),
    correction: null,
  };
}

export function summarizeAttendanceDays(
  days: DayResult[]
): HRPayrollAttendanceSummary {
  return days.reduce(
    (summary, day) => {
      const classification = classifyPayrollAttendanceDay(day);
      const initialGrace = classification.administrativeInitialGrace;
      if (
        day.firstIn !== null &&
        !["not_employed", "untracked", "upcoming"].includes(day.status)
      )
        summary.presentDays++;
      if (initialGrace && day.firstIn === null) summary.administrativelyExcusedDays = (summary.administrativelyExcusedDays ?? 0) + 1;
      if (day.status === "absent" && !initialGrace) summary.absentDays++;
      if (classification.pendingReview) summary.missingCheckoutDays++;
      summary.rawLateMinutes = (summary.rawLateMinutes ?? 0) + minutes(day.rawLateMinutes);
      summary.engineLateMinutes = (summary.engineLateMinutes ?? 0) + minutes(day.lateMinutes);
      summary.lateMinutes += minutes(classification.payrollChargeableLateMinutes);
      summary.earlyLeaveMinutes += minutes(classification.payrollChargeableEarlyLeaveMinutes);
      if (classification.knownOvertimeMinutes !== null)
        summary.overtimeMinutes += minutes(classification.knownOvertimeMinutes);
      if (day.firstIn !== null && day.lastOut !== null)
        summary.workedMinutes += minutes(day.workedMinutes);
      return summary;
    },
    {
      presentDays: 0,
      absentDays: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      workedMinutes: 0,
      missingCheckoutDays: 0,
      administrativelyExcusedDays: 0,
      rawLateMinutes: 0,
      engineLateMinutes: 0,
    }
  );
}

async function boundedMap<T, R>(
  items: T[],
  transform: (item: T) => Promise<R>
): Promise<R[]> {
  const result = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      result[index] = await transform(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(REPORT_CONCURRENCY, items.length) }, worker)
  );
  return result;
}

/**
 * Fresh read-only attendance projection plus STORED payroll. This does not generate
 * payroll or overwrite projections/payments. The issue timestamp is not a payroll
 * calculation timestamp: approved/paid salaries stay frozen and clearly labelled.
 */
export async function buildHrPayrollAttendanceReport(
  storeId: string,
  input: HRPayrollAttendanceReportInput,
  nowMs = Date.now()
): Promise<HRPayrollAttendanceReport> {
  if (!storeId) throw new TRPCError({ code: "FORBIDDEN" });
  const from = `${input.year}-${String(input.month).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(input.year, input.month, 0))
    .toISOString()
    .slice(0, 10);
  const today = todayInBaghdad(nowMs);
  if (from > today)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "الشهر المختار لم يبدأ بعد؛ اختر فترة حضور فعلية",
    });
  const throughDate = to < today ? to : today;
  const [stores, payrolls, settings] = await Promise.all([
    db
      .select({ name: schema.stores.name })
      .from(schema.stores)
      .where(eq(schema.stores.id, storeId))
      .limit(1),
    db
      .select()
      .from(schema.hrPayroll)
      .where(
        and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.year, input.year),
          eq(schema.hrPayroll.month, input.month),
          input.employeeId
            ? eq(schema.hrPayroll.employeeId, input.employeeId)
            : undefined
        )
      )
      .limit(HR_ATTENDANCE_REPORT_MAX_EMPLOYEES + 1),
    getAttendanceSettings(storeId),
  ]);
  if (!stores[0])
    throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
  const payrollByEmployee = new Map<string, PayrollRow>();
  for (const payroll of payrolls) {
    if (payrollByEmployee.has(payroll.employeeId))
      throw new TRPCError({
        code: "CONFLICT",
        message: "يوجد كشفان لنفس الموظف والشهر؛ راجعهما قبل تنزيل تقرير موحد",
      });
    payrollByEmployee.set(payroll.employeeId, payroll);
  }
  const periodEmployeeIds = [...payrollByEmployee.keys()];
  const eligible = periodEmployeeIds.length
    ? or(
        and(
          eq(schema.hrEmployees.isArchived, false),
          eq(schema.hrEmployees.status, "active")
        ),
        inArray(schema.hrEmployees.id, periodEmployeeIds)
      )
    : and(
        eq(schema.hrEmployees.isArchived, false),
        eq(schema.hrEmployees.status, "active")
      );
  const employees = await db
    .select({
      id: schema.hrEmployees.id,
      storeId: schema.hrEmployees.storeId,
      name: schema.hrEmployees.name,
      baseSalary: schema.hrEmployees.baseSalary,
      salaryCurrency: schema.hrEmployees.salaryCurrency,
      status: schema.hrEmployees.status,
      isArchived: schema.hrEmployees.isArchived,
      shiftId: schema.hrEmployees.shiftId,
      hireDate: schema.hrEmployees.hireDate,
      endDate: schema.hrEmployees.endDate,
    })
    .from(schema.hrEmployees)
    .where(
      and(
        eq(schema.hrEmployees.storeId, storeId),
        input.employeeId
          ? eq(schema.hrEmployees.id, input.employeeId)
          : eligible
      )
    )
    .orderBy(schema.hrEmployees.name, schema.hrEmployees.id)
    .limit(HR_ATTENDANCE_REPORT_MAX_EMPLOYEES + 1);
  if (input.employeeId && !employees.length)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "الموظف غير موجود في متجرك",
    });
  if (
    employees.length > HR_ATTENDANCE_REPORT_MAX_EMPLOYEES ||
    payrolls.length > HR_ATTENDANCE_REPORT_MAX_EMPLOYEES
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "التقرير يتجاوز 50 موظفاً؛ اختر موظفاً لتنزيل كشف كامل دون اقتطاع",
    });
  }
  const knownEmployeeIds = new Set(employees.map(employee => employee.id));
  if (payrolls.some(payroll => !knownEmployeeIds.has(payroll.employeeId)))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "كشف راتب مرتبط بملف موظف غير متاح؛ لم يُقتطع من التقرير",
    });
  if (!employees.length)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "لا توجد ملفات موظفين لهذه الفترة",
    });
  // One report-scoped rule read: never perform a query for each date. The
  // existing attendance range still remains the sole source of day results.
  const employeeShiftIds = [...new Set(
    employees
      .map(employee => employee.shiftId)
      .filter((shiftId): shiftId is string => typeof shiftId === "string" && shiftId.length > 0)
  )];
  const shifts: ShiftRow[] = employeeShiftIds.length > 0
    ? await db
      .select()
      .from(schema.hrShifts)
      .where(and(
        eq(schema.hrShifts.storeId, storeId),
        inArray(schema.hrShifts.id, employeeShiftIds)
      ))
    : [];
  const shiftById = new Map(shifts.map(shift => [shift.id, shift]));
  const reports = await boundedMap(
    employees,
    async (employee): Promise<HRPayrollAttendanceReportEmployee> => {
      const row = payrollByEmployee.get(employee.id);
      const currency = payrollReportCurrency(row?.currency ?? employee.salaryCurrency);
      const range = await computeEmployeeRange({
        storeId,
        employee,
        settings,
        from,
        to: throughDate,
        nowMs,
      });
      const snapshotEvidence = savedAttendanceEvidence(row, from, throughDate);
      // A confirmed/paid legacy v1 snapshot lacks policy/date evidence. Its
      // frozen amount is retained above, but no current rule is ever asserted
      // to be its historical per-date withholding.
      const canEstimateCurrentRules =
        (!snapshotEvidence && row?.status === "draft") || !row;
      const currentEvidence = canEstimateCurrentRules
        ? buildPayrollAttendanceEvidence({
          baseSalary: row?.baseSalary ?? employee.baseSalary,
          currency,
          settings,
          shift: employee.shiftId ? shiftById.get(employee.shiftId) ?? null : null,
          days: range.days,
          leaveDays: range.leaveDays,
        })
        : null;
      const days = range.days.map(day => {
        const result = attendanceDayForPayrollReport(day);
        const correction = range.appliedCorrections.get(day.date);
        if (
          correction &&
          day.lastOut === correction.approvedCheckoutAt &&
          day.firstIn !== null
        ) {
          result.correction = {
            source: "admin_correction",
            correctedAt: iso(correction.approvedAt, true)!,
            correctedByName: null,
            reason: correction.reason,
          };
        }
        const savedDay = evidenceDayForDate(snapshotEvidence, day.date);
        const estimatedDay = evidenceDayForDate(currentEvidence, day.date);
        if (snapshotEvidence && savedDay) {
          result.deduction = deductionFromEvidenceDay(snapshotEvidence, savedDay);
        } else if (currentEvidence && estimatedDay) {
          result.deduction = currentEstimateDeduction(currentEvidence, estimatedDay);
        } else {
          result.deduction = unavailableDeduction(
            day,
            currency,
            { ...settings, graceMinutes: employee.shiftId ? shiftById.get(employee.shiftId)?.allowedDelayMinutes ?? settings.graceMinutes : settings.graceMinutes },
            row?.status !== "draft"
              ? "كشف راتب مقفل بلا دليل يومي متوافق؛ لا يمكن إثبات مبلغ تاريخي لكل يوم من القواعد الحالية أو من إجمالي الخصومات."
              : "لا تتوفر مدخلات سليمة كافية لبناء تقدير يومي بالقواعد الحالية؛ لم يُخمن مبلغ."
          );
        }
        return result;
      });
      return {
        id: employee.id,
        name: employee.name,
        currency,
        payroll: row ? payrollForAttendanceReport(row) : null,
        ...(row ? { storeOvertimePayPolicy: storedOvertimePayPolicyForReport(row.calculationSnapshot) } : {}),
        attendance: { summary: summarizeAttendanceDays(range.days), days },
      };
    }
  );
  const totals = new Map<
    Currency,
    { currency: Currency; net: number; employeeCount: number }
  >();
  for (const employee of reports) {
    if (!employee.payroll) continue;
    const total = totals.get(employee.currency) ?? {
      currency: employee.currency,
      net: 0,
      employeeCount: 0,
    };
    total.net += employee.payroll.net;
    if (!Number.isSafeInteger(total.net))
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "إجمالي الراتب يتجاوز مجال الأرقام الدقيقة",
      });
    total.employeeCount++;
    totals.set(employee.currency, total);
  }
  return hrPayrollAttendanceReportSchema.parse({
    store: { name: stores[0].name?.trim() || "المتجر" },
    period: { month: input.month, year: input.year, from, to, throughDate },
    generatedAt: new Date(nowMs).toISOString(),
    employees: reports,
    totalsByCurrency: [...totals.values()].sort((a, b) =>
      a.currency.localeCompare(b.currency)
    ),
  });
}
