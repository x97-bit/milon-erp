/**
 * Smart attendance service: Milon data <-> Dawam engine.
 *
 * - One location (fence) per store, stored in attendance_settings.
 * - Day results come from the unchanged Dawam engine (shared/attendance/engine/day.ts).
 * - Accepted punches are the only source of attendance (manual entry was removed).
 *   hr_attendance is a projection of them (source='punch') read by HR screens and payroll.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, schema } from "../db";
import { attendanceCheckoutCorrections } from "../../drizzle/attendanceCorrectionsSchema";
import { computeDay, workDateFor, type DayResult, type DayRules, type ShiftDef } from "../../shared/attendance/engine/day";
import { addDays, dateRange, localParts, weekdayOf } from "../../shared/attendance/engine/time";
import { BUSINESS_TIME_ZONE } from "../../shared/businessDate";
import { enginePunchInputForRawTerminalState, overlayApprovedCheckout, type ApprovedCheckoutOverlay } from "../../shared/attendance/checkoutCorrection";
import type { AdministrativeAttendanceDay } from "../../shared/attendance/fullDayApproval";
import {
  applyVerifiedFullDayApproval,
  loadFullDayApprovalsForRange,
  validateFullDayApproval,
  type VerifiedFullDayApproval,
} from "./fullDayApprovals";
import { classifyPayrollAttendanceDay } from "../payrollAttendanceClassification";
import { getStoreAttendancePayrollPolicy } from "./storePayrollPolicy";
import { initialGracePeriodForEmployee, type StoreAttendancePayrollPolicy } from "../../shared/attendance/storePayrollPolicy";

export const ATTENDANCE_TZ: string = BUSINESS_TIME_ZONE;

export type AttendanceSettings = {
  storeId: string;
  enabled: boolean;
  locationName: string | null;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  maxAccuracyM: number;
  faceMatchEnabled: boolean;
  faceMatchThreshold: number;
  faceLiveness: boolean;
  graceMinutes: number;
  lateCountMode: "after_grace" | "from_start";
  halfDayLateMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeMinMinutes: number;
  missingOutAfterHours: number;
  weekendDays: number[];
  trackingStartDate: string | null;
  updatedAt: number | null;
};

/** Dawam defaults (Friday weekend, Baghdad time). */
export function defaultAttendanceSettings(storeId: string): AttendanceSettings {
  return {
    storeId,
    enabled: false,
    locationName: null,
    lat: null,
    lng: null,
    radiusM: 100,
    maxAccuracyM: 50,
    faceMatchEnabled: true,
    faceMatchThreshold: 0.5,
    faceLiveness: true,
    graceMinutes: 10,
    lateCountMode: "after_grace",
    halfDayLateMinutes: 240,
    earlyLeaveGraceMinutes: 5,
    overtimeMinMinutes: 30,
    missingOutAfterHours: 4,
    weekendDays: [5],
    trackingStartDate: null,
    updatedAt: null,
  };
}

function normalizeWeekend(value: unknown): number[] {
  if (!Array.isArray(value)) return [5];
  const days = [...new Set(value.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))];
  return days.sort();
}

/** True only for an actual Gregorian YYYY-MM-DD date, not merely a matching string. */
export function isValidAttendanceDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

/** Attendance projection reads and writes are deliberately kept small and bounded. */
export function assertAttendanceRange(from: string, to: string, maxDays = 62): void {
  if (!isValidAttendanceDate(from) || !isValidAttendanceDate(to) || from > to) {
    throw new RangeError("Invalid attendance date range");
  }
  const fromMs = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
  const toMs = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
  if (((toMs - fromMs) / 86_400_000) + 1 > maxDays) {
    throw new RangeError(`Attendance date range cannot exceed ${maxDays} days`);
  }
}

export async function getAttendanceSettings(storeId: string): Promise<AttendanceSettings> {
  const [row] = await db.select().from(schema.attendanceSettings).where(eq(schema.attendanceSettings.storeId, storeId)).limit(1);
  const base = defaultAttendanceSettings(storeId);
  if (!row) return base;
  return {
    storeId,
    enabled: Boolean(row.enabled),
    locationName: row.locationName ?? null,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    radiusM: row.radiusM ?? base.radiusM,
    maxAccuracyM: row.maxAccuracyM ?? base.maxAccuracyM,
    faceMatchEnabled: Boolean(row.faceMatchEnabled),
    faceMatchThreshold: Number(row.faceMatchThreshold ?? base.faceMatchThreshold),
    faceLiveness: Boolean(row.faceLiveness),
    graceMinutes: row.graceMinutes ?? base.graceMinutes,
    lateCountMode: row.lateCountMode === "from_start" ? "from_start" : "after_grace",
    halfDayLateMinutes: row.halfDayLateMinutes ?? base.halfDayLateMinutes,
    earlyLeaveGraceMinutes: row.earlyLeaveGraceMinutes ?? base.earlyLeaveGraceMinutes,
    overtimeMinMinutes: row.overtimeMinMinutes ?? base.overtimeMinMinutes,
    missingOutAfterHours: row.missingOutAfterHours ?? base.missingOutAfterHours,
    weekendDays: normalizeWeekend(row.weekendDays ?? base.weekendDays),
    trackingStartDate: row.trackingStartDate ?? null,
    updatedAt: row.updatedAt ?? null,
  };
}

export function hasLocation(s: AttendanceSettings): s is AttendanceSettings & { lat: number; lng: number } {
  return typeof s.lat === "number" && typeof s.lng === "number" && Number.isFinite(s.lat) && Number.isFinite(s.lng);
}

export function dayRules(s: AttendanceSettings): DayRules {
  return {
    timezone: ATTENDANCE_TZ,
    weekendDays: s.weekendDays,
    graceMinutes: s.graceMinutes,
    lateCountMode: s.lateCountMode,
    halfDayLateMinutes: s.halfDayLateMinutes,
    earlyLeaveGraceMinutes: s.earlyLeaveGraceMinutes,
    overtimeMinMinutes: s.overtimeMinMinutes,
    missingOutAfterHours: s.missingOutAfterHours,
  };
}

// ------------------------------------------------------------------ shifts
type ShiftRow = typeof schema.hrShifts.$inferSelect;
type ShiftDayRow = typeof schema.hrShiftDays.$inferSelect;

export type EmployeeShift = {
  shift: ShiftRow;
  days: ShiftDayRow[];
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
function cleanTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().slice(0, 5);
  return HHMM.test(v) ? v : null;
}

/**
 * Milon shift -> Dawam ShiftDef for one date. Per-weekday rows (hr_shift_days) can mark a
 * day off or override start/end; without rows the shift applies to every non-weekend day.
 */
export function shiftDefFor(es: EmployeeShift | null, date: string, rules: DayRules): ShiftDef | null {
  if (!es) return null;
  const start = cleanTime(es.shift.startTime);
  const end = cleanTime(es.shift.endTime);
  if (!start || !end) return null;
  const weekday = weekdayOf(date);
  const dayRow = es.days.find(d => d.dayOfWeek === weekday);
  let weekendDays = rules.weekendDays;
  if (es.days.length > 0) {
    // Explicit week plan: non-work days are the weekend for this shift.
    weekendDays = [0, 1, 2, 3, 4, 5, 6].filter(d => {
      const row = es.days.find(r => r.dayOfWeek === d);
      return row ? !row.isWorkDay : rules.weekendDays.includes(d);
    });
  }
  return {
    startTime: cleanTime(dayRow?.customStartTime) ?? start,
    endTime: cleanTime(dayRow?.customEndTime) ?? end,
    breakMinutes: Math.max(0, es.shift.breakDurationMinutes ?? 0),
    graceMinutes: es.shift.allowedDelayMinutes ?? null,
    weekendDays,
  };
}

export async function loadEmployeeShift(storeId: string, shiftId: string | null | undefined): Promise<EmployeeShift | null> {
  if (!shiftId) return null;
  const [shift] = await db.select().from(schema.hrShifts)
    .where(and(eq(schema.hrShifts.id, shiftId), eq(schema.hrShifts.storeId, storeId))).limit(1);
  if (!shift || shift.isActive === false) return null;
  const days = await db.select().from(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, shift.id));
  return { shift, days };
}

// ------------------------------------------------------------------ employees
export type AttendanceEmployee = typeof schema.hrEmployees.$inferSelect;
/** Least-privilege employee shape required to calculate attendance or export a report. */
export type AttendanceRangeEmployee = Pick<AttendanceEmployee, "id" | "storeId" | "shiftId" | "hireDate" | "endDate">;

export async function getStoreEmployee(storeId: string, employeeId: string): Promise<AttendanceEmployee | null> {
  const [emp] = await db.select().from(schema.hrEmployees)
    .where(and(eq(schema.hrEmployees.id, employeeId), eq(schema.hrEmployees.storeId, storeId))).limit(1);
  return emp ?? null;
}

export function isEmployeeActive(emp: AttendanceEmployee | null): emp is AttendanceEmployee {
  return Boolean(emp && !emp.isArchived && (emp.status ?? "active") === "active");
}

/** The HR employee linked to the signed-in account (users.employee_id), same store only. */
export async function employeeForAccount(storeId: string, openId: string): Promise<AttendanceEmployee | null> {
  const [user] = await db.select({ employeeId: schema.users.employeeId, storeId: schema.users.storeId })
    .from(schema.users).where(eq(schema.users.openId, openId)).limit(1);
  if (!user?.employeeId || user.storeId !== storeId) return null;
  return getStoreEmployee(storeId, user.employeeId);
}

// ------------------------------------------------------------------ day computation
export type PunchRow = typeof schema.attendancePunches.$inferSelect;

async function holidaySet(storeId: string, from: string, to: string): Promise<Set<string>> {
  const rows = await db.select().from(schema.hrHolidays).where(eq(schema.hrHolidays.storeId, storeId));
  const out = new Set<string>();
  const days = dateRange(from, to);
  for (const h of rows) {
    if (h.isRecurring && h.recurringMonthDay) {
      for (const d of days) if (d.slice(5) === h.recurringMonthDay) out.add(d);
    } else if (h.date && h.date >= from && h.date <= to) {
      out.add(h.date);
    }
  }
  return out;
}

export type ApprovedLeaveDay = {
  leaveTypeId: string;
  /** Missing legacy leave-type metadata is conservatively treated as paid. */
  isPaid: boolean;
};

async function approvedLeaveDays(storeId: string, employeeId: string, from: string, to: string): Promise<Map<string, ApprovedLeaveDay>> {
  const rows = await db.select().from(schema.hrLeaveApplications).where(and(
    eq(schema.hrLeaveApplications.storeId, storeId),
    eq(schema.hrLeaveApplications.employeeId, employeeId),
    eq(schema.hrLeaveApplications.status, "approved"),
    lte(schema.hrLeaveApplications.startDate, to),
    gte(schema.hrLeaveApplications.endDate, from),
  ));
  const leaveTypeIds = [...new Set(rows.map(row => row.leaveTypeId))];
  const leaveTypes = leaveTypeIds.length > 0
    ? await db.select({ id: schema.hrLeaveTypes.id, isPaid: schema.hrLeaveTypes.isPaid }).from(schema.hrLeaveTypes).where(and(
      eq(schema.hrLeaveTypes.storeId, storeId),
      inArray(schema.hrLeaveTypes.id, leaveTypeIds),
    ))
    : [];
  const paidByType = new Map(leaveTypes.map(type => [type.id, Boolean(type.isPaid)]));
  const out = new Map<string, ApprovedLeaveDay>();
  for (const l of rows) {
    for (const d of dateRange(l.startDate < from ? from : l.startDate, l.endDate > to ? to : l.endDate)) {
      out.set(d, { leaveTypeId: l.leaveTypeId || "leave", isPaid: paidByType.get(l.leaveTypeId) ?? true });
    }
  }
  return out;
}

export async function acceptedPunches(storeId: string, employeeId: string, from: string, to: string): Promise<PunchRow[]> {
  return db.select().from(schema.attendancePunches).where(and(
    eq(schema.attendancePunches.storeId, storeId),
    eq(schema.attendancePunches.employeeId, employeeId),
    eq(schema.attendancePunches.status, "accepted"),
    gte(schema.attendancePunches.workDate, from),
    lte(schema.attendancePunches.workDate, to),
  )).orderBy(asc(schema.attendancePunches.serverTime));
}

export type ComputedRange = {
  days: AdministrativeAttendanceDay[];
  punches: PunchRow[];
  /** Approved leave metadata keyed by date; used by the projection and payroll. */
  leaveDays: Map<string, ApprovedLeaveDay>;
  /** Safe audit metadata for manager-approved checkout overlays that were actually applied. */
  appliedCorrections: Map<string, AppliedCheckoutCorrection>;
  /** Safe audit metadata for verified administrative full-day / late waivers. */
  appliedFullDayApprovals: Map<string, VerifiedFullDayApproval>;
  /** Internal scoped source, never serialized as employee/approver details in public reports. */
  storePayrollPolicy?: StoreAttendancePayrollPolicy | null;
};
export type AppliedCheckoutCorrection = Pick<ApprovedCheckoutOverlay,
  "id" | "workDate" | "acceptedLastInPunchId" | "approvedCheckoutAt" | "approvedByUserId" | "approvedAt"> & {
  reason: string;
};

/** Compute every day of [from, to] for one employee with the Dawam engine. */
export async function computeEmployeeRange(input: {
  storeId: string;
  employee: AttendanceRangeEmployee;
  settings: AttendanceSettings;
  from: string;
  to: string;
  nowMs?: number;
  /** A generator can pass the policy read under its store transaction lock. */
  storePayrollPolicy?: StoreAttendancePayrollPolicy | null;
}): Promise<ComputedRange> {
  const { storeId, employee, settings, from, to } = input;
  assertAttendanceRange(from, to);
  if (employee.storeId !== undefined && employee.storeId !== storeId) throw new Error("Employee attendance scope mismatch");
  const nowMs = input.nowMs ?? Date.now();
  const rules = dayRules(settings);
  const storePayrollPolicy = input.storePayrollPolicy !== undefined
    ? input.storePayrollPolicy
    : await getStoreAttendancePayrollPolicy(storeId);
  if (storePayrollPolicy && storePayrollPolicy.storeId !== storeId) throw new Error("Attendance payroll policy scope mismatch");
  const today = todayInBaghdad(nowMs);
  // Approval-table read failures intentionally reject the full computation. Falling back to a
  // raw-only result would silently ignore a real administrative decision after deployment issues.
  const [es, holidays, leaves, punches, corrections, fullDayApprovals] = await Promise.all([
    loadEmployeeShift(storeId, employee.shiftId),
    holidaySet(storeId, from, to),
    approvedLeaveDays(storeId, employee.id, from, to),
    acceptedPunches(storeId, employee.id, from, to),
    db.select().from(attendanceCheckoutCorrections).where(and(
      eq(attendanceCheckoutCorrections.storeId, storeId),
      eq(attendanceCheckoutCorrections.employeeId, employee.id),
      gte(attendanceCheckoutCorrections.workDate, from),
      lte(attendanceCheckoutCorrections.workDate, to),
    )).orderBy(asc(attendanceCheckoutCorrections.workDate)),
    loadFullDayApprovalsForRange({ storeId, employeeId: employee.id, from, to }),
  ]);
  const correctionByDate = new Map(corrections.map(correction => [correction.workDate, correction]));
  const fullDayApprovalByDate = new Map<string, (typeof fullDayApprovals)[number]>();
  for (const approval of fullDayApprovals) {
    if (fullDayApprovalByDate.has(approval.workDate)) {
      // The database unique key prevents this in production, but a corrupt/mocked result must
      // not choose an arbitrary decision and silently alter payroll-facing attendance.
      throw new Error("Duplicate administrative full-day approval in scoped range");
    }
    fullDayApprovalByDate.set(approval.workDate, approval);
  }
  const appliedCorrections = new Map<string, AppliedCheckoutCorrection>();
  const appliedFullDayApprovals = new Map<string, VerifiedFullDayApproval>();
  const hire = employee.hireDate && /^\d{4}-\d{2}-\d{2}$/.test(employee.hireDate) ? employee.hireDate : null;
  const end = employee.endDate && /^\d{4}-\d{2}-\d{2}$/.test(employee.endDate) ? employee.endDate : null;
  const tracking = settings.trackingStartDate;
  const days = dateRange(from, to).map(date => {
    const shift = shiftDefFor(es, date, rules);
    const rawDayPunches = punches.filter(p => p.workDate === date && (p.kind === "in" || p.kind === "out"));
    const overlay = overlayApprovedCheckout({
      rawAcceptedPunches: rawDayPunches,
      correction: correctionByDate.get(date) ?? null,
    });
    if (overlay.state === "applied") {
      const correction = overlay.correction;
      appliedCorrections.set(date, {
        id: correction.id,
        workDate: correction.workDate,
        acceptedLastInPunchId: correction.acceptedLastInPunchId,
        approvedCheckoutAt: correction.approvedCheckoutAt,
        approvedByUserId: correction.approvedByUserId,
        approvedAt: correction.approvedAt,
        reason: correction.reason,
      });
    }
    // No correction (or a stale correction suppressed by integrity checks) must preserve the
    // true final raw IN as an open shift. A valid correction alone gets the full raw sequence
    // plus its synthetic OUT so historical breaks remain accurately represented.
    const enginePunches = overlay.state === "applied"
      ? overlay.punchInput
      : enginePunchInputForRawTerminalState(rawDayPunches);
    const computedDay = computeDay(shift, enginePunches, rules, {
      date,
      nowMs,
      isHoliday: holidays.has(date),
      leaveType: leaves.get(date)?.leaveTypeId ?? null,
      notEmployed: Boolean((hire && date < hire) || (end && date > end)),
      untracked: Boolean(!tracking || date < tracking),
    });
    const approval = fullDayApprovalByDate.get(date);
    if (!approval) {
      const grace = initialGracePeriodForEmployee(storePayrollPolicy, employee.id, date);
      // Initial grace is an explicit financial exception, not biometric evidence. Do not
      // change firstIn/lastOut/worked/late raw fields or grant any future/untracked day.
      if (grace && date <= today && !["not_employed", "untracked", "upcoming"].includes(computedDay.status)) {
        return {
          ...computedDay,
          administrativeInitialGrace: { id: grace.id, reason: grace.reason, approvedAt: grace.approvedAt },
        };
      }
      return computedDay;
    }
    // Validate after the unchanged engine computation. The overlay cannot invent a checkout or
    // change the raw engine status; it only waives late / half-day effects of verified IN evidence.
    const verified = validateFullDayApproval({
      approval,
      rawAcceptedPunches: rawDayPunches,
      storeId,
      employeeId: employee.id,
      workDate: date,
    });
    const applied = applyVerifiedFullDayApproval(computedDay, verified);
    appliedFullDayApprovals.set(date, verified);
    return applied;
  });
  return { days, punches, leaveDays: leaves, appliedCorrections, appliedFullDayApprovals, storePayrollPolicy };
}

export function workDateNow(es: EmployeeShift | null, settings: AttendanceSettings, nowMs = Date.now()): string {
  const rules = dayRules(settings);
  const today = localParts(nowMs, ATTENDANCE_TZ).date;
  return workDateFor(nowMs, shiftDefFor(es, today, rules), ATTENDANCE_TZ);
}

export function todayInBaghdad(nowMs = Date.now()): string {
  return localParts(nowMs, ATTENDANCE_TZ).date;
}

// ------------------------------------------------------------------ hr_attendance sync
function hhmm(ms: number | null): string | null {
  if (ms === null) return null;
  const p = localParts(ms, ATTENDANCE_TZ);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

export type AttendanceRowDraft = {
  status: "present" | "absent" | "late" | "half_day" | "day_off";
  checkInTime: string | null;
  checkOutTime: string | null;
  workingHours: string | null;
  overtimeHours: string;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  notes: string | null;
};

/**
 * Engine day -> hr_attendance row. Days with no obligation or still running return null
 * (weekend/holiday without work, upcoming, in progress without a check-in, untracked,
 * not employed, no shift without punch). A day in progress that already has an accepted
 * check-in is written as present/late with no check-out yet, so the owner sees the employee
 * is on shift before the check-out punch. An approved leave without an accepted punch is a
 * day_off projection, never a fabricated attendance punch. A verified administrative full-day
 * approval can waive lateness and half-day absence in the projection, but never fabricates a
 * checkout, working time, or overtime and never changes the raw engine status.
 */
export function attendanceRowFromDay(d: AdministrativeAttendanceDay, leave?: ApprovedLeaveDay, correction?: AppliedCheckoutCorrection): AttendanceRowDraft | null {
  const hours = (m: number) => (Math.round((m / 60) * 10) / 10).toFixed(1);
  const base = {
    checkInTime: hhmm(d.firstIn),
    checkOutTime: hhmm(d.lastOut),
    workingHours: d.workedMinutes > 0 ? hours(d.workedMinutes) : null,
    overtimeHours: hours(d.overtimeMinutes),
    lateMinutes: d.lateMinutes,
    earlyLeaveMinutes: d.earlyLeaveMinutes,
  };
  const fullDayApproval = d.administrativeFullDayApproval;
  if (fullDayApproval) {
    // Preserve the missing-out classification call and its guard semantics. The classifier sees
    // the raw source status, which is intentionally still `missing_out`; the projection merely
    // displays the verified manager decision as present and keeps physical outputs unknown.
    const missingCheckout = d.status === "missing_out" && d.lastOut === null;
    if (missingCheckout) classifyPayrollAttendanceDay(d);
    return {
      ...base,
      status: "present",
      checkOutTime: missingCheckout ? null : base.checkOutTime,
      workingHours: missingCheckout ? null : base.workingHours,
      overtimeHours: missingCheckout ? hours(0) : base.overtimeHours,
      lateMinutes: 0,
      earlyLeaveMinutes: missingCheckout ? 0 : base.earlyLeaveMinutes,
      notes: `حاضر بموافقة إدارية: ${fullDayApproval.reason}${missingCheckout ? " — انصراف غير مسجل — يحتاج معالجة" : ""}`,
    };
  }
  const initialGrace = d.administrativeInitialGrace;
  if (initialGrace) {
    const classification = classifyPayrollAttendanceDay(d);
    const unknownSpan = d.firstIn === null || d.lastOut === null;
    return {
      ...base,
      status: "present",
      checkOutTime: d.firstIn === null ? null : base.checkOutTime,
      workingHours: unknownSpan ? null : base.workingHours,
      overtimeHours: unknownSpan ? hours(0) : base.overtimeHours,
      lateMinutes: classification.payrollChargeableLateMinutes,
      earlyLeaveMinutes: classification.payrollChargeableEarlyLeaveMinutes,
      notes: `سماح بداية العمل بموافقة الإدارة: ${initialGrace.reason}${d.firstIn === null ? " — لا توجد بصمة حضور؛ الساعات غير معروفة" : d.lastOut === null ? " — انصراف غير مسجل — يحتاج معالجة" : ""}`,
    };
  }
  switch (d.status) {
    case "leave":
      return {
        ...base,
        status: "day_off",
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        notes: leave?.isPaid === false ? "إجازة معتمدة غير مدفوعة" : "إجازة معتمدة مدفوعة",
      };
    case "absent":
      return { ...base, status: "absent", lateMinutes: 0, earlyLeaveMinutes: 0, notes: "غياب: لا توجد بصمة حضور مقبولة" };
    case "missing_out": {
      const classification = classifyPayrollAttendanceDay(d);
      // Checkout-dependent values are unknown until a manager-approved correction exists.
      // The classifier preserves the separate, pre-existing long-late half-day rule.
      const pendingCheckout = {
        ...base,
        checkOutTime: null,
        workingHours: null,
        overtimeHours: hours(0),
        earlyLeaveMinutes: 0,
      };
      if (classification.kind === "late_half_day") {
        return {
          ...pendingCheckout,
          status: "half_day",
          lateMinutes: classification.payrollChargeableLateMinutes,
          notes: `تأخير طويل (${d.rawLateMinutes} دقيقة) يُحسب نصف يوم — انصراف غير مسجل — يحتاج معالجة`,
        };
      }
      return {
        ...pendingCheckout,
        status: classification.accumulatorStatus === "late" ? "late" : "present",
        lateMinutes: classification.payrollChargeableLateMinutes,
        notes: "انصراف غير مسجل — يحتاج معالجة؛ لا يفرض نصف يوم تلقائياً",
      };
    }
    case "present":
      if (d.halfDayAbsence) return { ...base, status: "half_day", notes: `تأخير طويل (${d.rawLateMinutes} دقيقة) يُحسب نصف يوم${correction ? " — انصراف مصحح بموافقة المدير" : ""}` };
      return { ...base, status: d.lateMinutes > 0 ? "late" : "present", notes: correction ? "انصراف مصحح بموافقة المدير" : null };
    case "in_progress": {
      if (d.firstIn === null) return null;
      const running = { ...base, workingHours: null, overtimeHours: hours(0), earlyLeaveMinutes: 0 };
      if (d.halfDayAbsence) return { ...running, status: "half_day", notes: `في الدوام — تأخير طويل (${d.rawLateMinutes} دقيقة) يُحسب نصف يوم` };
      return { ...running, status: d.lateMinutes > 0 ? "late" : "present", notes: "في الدوام — لم تُسجَّل بصمة الانصراف بعد" };
    }
    case "weekend":
    case "holiday":
      if (d.firstIn === null || d.lastOut === null) return null;
      return { ...base, status: "present", lateMinutes: 0, earlyLeaveMinutes: 0, notes: `${d.status === "holiday" ? "عمل في عطلة رسمية" : "عمل في العطلة الأسبوعية"}${correction ? " — انصراف مصحح بموافقة المدير" : ""}` };
    default:
      return null;
  }
}

/**
 * Rebuild hr_attendance for [from, to] from accepted punches only. Punches are the single
 * source of truth: there is no manual attendance entry, so on every tracked day an engine
 * result supersedes a legacy row. Only stale engine projections are removed; accepted raw
 * punches and pre-tracking legacy history are never deleted. Callers exclude tracked manual rows.
 */
export async function syncEmployeeAttendance(input: {
  storeId: string;
  employee: AttendanceEmployee;
  settings: AttendanceSettings;
  from: string;
  to: string;
  nowMs?: number;
}): Promise<{ written: number; removed: number; days: DayResult[] }> {
  const { storeId, employee } = input;
  const { days, leaveDays, appliedCorrections } = await computeEmployeeRange(input);
  const existing = await db.select().from(schema.hrAttendance).where(and(
    eq(schema.hrAttendance.storeId, storeId),
    eq(schema.hrAttendance.employeeId, employee.id),
    gte(schema.hrAttendance.date, input.from),
    lte(schema.hrAttendance.date, input.to),
  ));
  const byDate = new Map(existing.map(r => [r.date, r]));
  let written = 0;
  const staleProjectionIds: string[] = [];
  for (const d of days) {
    const row = byDate.get(d.date);
    const draft = attendanceRowFromDay(d, leaveDays.get(d.date), appliedCorrections.get(d.date));
    if (!draft) {
      // A newly approved holiday / changed obligation must not leave an old computed
      // absence in payroll. This is a disposable projection, not the source punch history.
      if (row?.source === "punch") staleProjectionIds.push(row.id);
      continue;
    }
    const unchanged = row
      && row.source === "punch"
      && row.status === draft.status
      && (row.checkInTime ?? null) === draft.checkInTime
      && (row.checkOutTime ?? null) === draft.checkOutTime
      && (row.lateMinutes ?? 0) === draft.lateMinutes
      && (row.earlyLeaveMinutes ?? 0) === draft.earlyLeaveMinutes
      && String(row.overtimeHours ?? "0.0") === draft.overtimeHours
      && (row.workingHours === null ? null : String(row.workingHours)) === draft.workingHours
      && (row.notes ?? null) === draft.notes;
    if (unchanged) continue;
    await db.insert(schema.hrAttendance).values({
      id: row?.id ?? nanoid(),
      storeId,
      employeeId: employee.id,
      date: d.date,
      status: draft.status,
      checkInTime: draft.checkInTime,
      checkOutTime: draft.checkOutTime,
      workingHours: draft.workingHours,
      overtimeHours: draft.overtimeHours,
      notes: draft.notes,
      markedBy: "punch-engine",
      source: "punch",
      lateMinutes: draft.lateMinutes,
      earlyLeaveMinutes: draft.earlyLeaveMinutes,
    }).onDuplicateKeyUpdate({
      set: {
        status: draft.status,
        checkInTime: draft.checkInTime,
        checkOutTime: draft.checkOutTime,
        workingHours: draft.workingHours,
        overtimeHours: draft.overtimeHours,
        notes: draft.notes,
        markedBy: "punch-engine",
        source: "punch",
        lateMinutes: draft.lateMinutes,
        earlyLeaveMinutes: draft.earlyLeaveMinutes,
        updatedAt: new Date(),
      },
    });
    written++;
  }
  if (staleProjectionIds.length) {
    await db.delete(schema.hrAttendance).where(and(
      eq(schema.hrAttendance.storeId, storeId),
      eq(schema.hrAttendance.employeeId, employee.id),
      eq(schema.hrAttendance.source, "punch"),
      inArray(schema.hrAttendance.id, staleProjectionIds),
    ));
  }
  return { written, removed: staleProjectionIds.length, days };
}

/** Sync every active employee of the store for [from, to] (bounded to 62 days). */
export async function syncStoreAttendance(storeId: string, from: string, to: string, nowMs = Date.now()) {
  assertAttendanceRange(from, to);
  const settings = await getAttendanceSettings(storeId);
  if (!settings.trackingStartDate) return { employees: 0, written: 0, removed: 0 };
  const start = from < settings.trackingStartDate ? settings.trackingStartDate : from;
  if (start > to) return { employees: 0, written: 0, removed: 0 };
  const employees = await db.select().from(schema.hrEmployees).where(and(
    eq(schema.hrEmployees.storeId, storeId),
    eq(schema.hrEmployees.isArchived, false),
  ));
  let written = 0;
  let removed = 0;
  let count = 0;
  for (const employee of employees) {
    if (!isEmployeeActive(employee)) continue;
    count++;
    const r = await syncEmployeeAttendance({ storeId, employee, settings, from: start, to, nowMs });
    written += r.written;
    removed += r.removed;
  }
  return { employees: count, written, removed };
}

/**
 * Before payroll: recompute punch-derived days of the payroll month up to today.
 * No-op when smart attendance was never enabled. Errors propagate (payroll must not use stale rows).
 */
export async function syncPayrollAttendance(storeId: string, year: number, month: number, nowMs = Date.now()) {
  const settings = await getAttendanceSettings(storeId);
  if (!settings.trackingStartDate) return { employees: 0, written: 0, removed: 0 };
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const monthEnd = addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1);
  const today = todayInBaghdad(nowMs);
  const to = monthEnd < today ? monthEnd : today;
  if (from > to) return { employees: 0, written: 0, removed: 0 };
  return syncStoreAttendance(storeId, from, to, nowMs);
}
