import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { nanoid } from "nanoid";
import { attendanceCheckoutCorrections } from "../../drizzle/attendanceCorrectionsSchema";
import { addDays, hhmmToMinutes, weekdayOf } from "../../shared/attendance/engine/time";
import {
  assertCheckoutCorrectionRequest,
  enginePunchInputForRawTerminalState,
  requestedCheckoutUtc,
} from "../../shared/attendance/checkoutCorrection";
import { assertAccountingPeriodOpen } from "../accountingPeriodGuard";
import { db, schema } from "../db";
import {
  ATTENDANCE_TZ,
  dayRules,
  getAttendanceSettings,
  isEmployeeActive,
  isValidAttendanceDate,
  shiftDefFor,
  todayInBaghdad,
  type AttendanceEmployee,
  type EmployeeShift,
} from "./service";
import { computeDay, shiftWindow } from "../../shared/attendance/engine/day";

export type MissingCheckoutCorrectionInput = {
  employeeId: string;
  date: string;
  checkOutTime: string;
  /** Explicit local calendar date. It may be the work date or the next date only. */
  checkoutDate?: string;
  /** Convenience alternative to checkoutDate for an overnight shift. */
  nextDay?: boolean;
  reason: string;
};

export type CreatedMissingCheckoutCorrection = {
  id: string;
  employeeId: string;
  workDate: string;
  approvedCheckoutAt: number;
  approvedAt: number;
};

function correctionError(
  code: "BAD_REQUEST" | "CONFLICT" | "NOT_FOUND" | "PRECONDITION_FAILED",
  message: string
): never {
  throw new TRPCError({ code, message });
}

function monthParts(date: string): { year: number; month: number } {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

function isNightShift(
  shift: NonNullable<ReturnType<typeof shiftDefFor>>
): boolean {
  return hhmmToMinutes(shift.endTime) <= hhmmToMinutes(shift.startTime);
}

async function loadLockedEmployeeShift(
  tx: any,
  storeId: string,
  employee: AttendanceEmployee
): Promise<EmployeeShift | null> {
  if (!employee.shiftId) return null;
  const [shift] = await tx
    .select()
    .from(schema.hrShifts)
    .where(
      and(
        eq(schema.hrShifts.id, employee.shiftId),
        eq(schema.hrShifts.storeId, storeId)
      )
    )
    .limit(1)
    .for("update");
  if (!shift || shift.isActive === false) return null;
  const days = await tx
    .select()
    .from(schema.hrShiftDays)
    .where(eq(schema.hrShiftDays.shiftId, shift.id))
    .orderBy(asc(schema.hrShiftDays.dayOfWeek));
  return { shift, days };
}

/**
 * Persist exactly one manager-approved overlay for an already completed smart-attendance day.
 * The transaction takes store then employee locks, matching payroll generation. It locks every
 * payroll row in the employee/month (including draft rows) before checking final status, so a
 * concurrent confirmation cannot pass between the lock check and correction insert. It never
 * writes attendance_punches or payroll records.
 */
export async function createMissingCheckoutCorrection(params: {
  storeId: string;
  approvedByUserId: string;
  input: MissingCheckoutCorrectionInput;
  nowMs?: number;
}): Promise<CreatedMissingCheckoutCorrection> {
  const nowMs = params.nowMs ?? Date.now();
  const { storeId, approvedByUserId, input } = params;
  try {
    assertCheckoutCorrectionRequest(input);
  } catch (error) {
    correctionError(
      "BAD_REQUEST",
      error instanceof Error ? error.message : "طلب تصحيح الانصراف غير صالح"
    );
  }
  if (!isValidAttendanceDate(input.date))
    correctionError("BAD_REQUEST", "تاريخ الدوام غير صالح");

  // Settings are only read. A correction still needs historical smart-attendance tracking even
  // if a store later disables new punching, so trackingStartDate—not today's enabled toggle—is the boundary.
  const settings = await getAttendanceSettings(storeId);
  if (!settings.trackingStartDate || input.date < settings.trackingStartDate) {
    correctionError(
      "PRECONDITION_FAILED",
      "لا يمكن تصحيح يوم خارج فترة تفعيل البصمة الذكية"
    );
  }

  return db.transaction(async tx => {
    // Payroll generation serializes at store scope before employee scope. Preserve the same
    // ordering so a concurrent payroll confirmation and correction cannot deadlock around an
    // employee row, and so payroll sees a linearized decision boundary.
    const [lockedStore] = await tx
      .select({ id: schema.stores.id })
      .from(schema.stores)
      .where(eq(schema.stores.id, storeId))
      .limit(1)
      .for("update");
    if (!lockedStore) correctionError("NOT_FOUND", "المتجر غير موجود");
    const [employee] = await tx
      .select()
      .from(schema.hrEmployees)
      .where(
        and(
          eq(schema.hrEmployees.id, input.employeeId),
          eq(schema.hrEmployees.storeId, storeId)
        )
      )
      .limit(1)
      .for("update");
    if (!employee)
      correctionError("NOT_FOUND", "الموظف غير موجود في هذا المتجر");
    if (!isEmployeeActive(employee)) {
      correctionError(
        "PRECONDITION_FAILED",
        "لا يمكن تصحيح دوام موظف غير نشط أو مؤرشف"
      );
    }
    if (
      (employee.hireDate && input.date < employee.hireDate) ||
      (employee.endDate && input.date > employee.endDate)
    ) {
      correctionError(
        "PRECONDITION_FAILED",
        "تاريخ التصحيح خارج فترة عمل الموظف"
      );
    }

    const employeeShift = await loadLockedEmployeeShift(tx, storeId, employee);
    const shift = shiftDefFor(employeeShift, input.date, dayRules(settings));
    if (!shift)
      correctionError(
        "PRECONDITION_FAILED",
        "لا توجد وردية عمل صالحة لهذا اليوم"
      );

    const todayDate = todayInBaghdad(nowMs);
    if (input.date > todayDate)
      correctionError("PRECONDITION_FAILED", "لا يمكن تصحيح يوم مستقبلي");

    const { checkoutDate, checkoutAt } = requestedCheckoutUtc({
      ...input,
      timezone: ATTENDANCE_TZ,
    });
    if (checkoutDate === addDays(input.date, 1) && !isNightShift(shift)) {
      correctionError(
        "BAD_REQUEST",
        "اليوم التالي للانصراف مسموح للوردية الليلية فقط"
      );
    }
    if (
      checkoutDate !== input.date &&
      checkoutDate !== addDays(input.date, 1)
    ) {
      correctionError(
        "BAD_REQUEST",
        "تاريخ الانصراف يجب أن يكون يوم الدوام أو اليوم التالي فقط"
      );
    }
    if (checkoutAt > nowMs)
      correctionError(
        "BAD_REQUEST",
        "وقت الانصراف المقترح لا يمكن أن يكون مستقبلياً"
      );

    const accepted = await tx
      .select()
      .from(schema.attendancePunches)
      .where(
        and(
          eq(schema.attendancePunches.storeId, storeId),
          eq(schema.attendancePunches.employeeId, employee.id),
          eq(schema.attendancePunches.workDate, input.date),
          eq(schema.attendancePunches.status, "accepted")
        )
      )
      .orderBy(
        asc(schema.attendancePunches.serverTime),
        asc(schema.attendancePunches.id)
      )
      .for("update");
    const lastAccepted = accepted[accepted.length - 1];
    if (!lastAccepted || lastAccepted.kind !== "in") {
      correctionError(
        "PRECONDITION_FAILED",
        "يلزم وجود بصمة حضور ذكية مقبولة ومفتوحة، ولا يمكن تعديل البصمات المرفوضة أو يوم مغلق"
      );
    }
    if (checkoutAt <= lastAccepted.serverTime)
      correctionError(
        "BAD_REQUEST",
        "يجب أن يكون الانصراف بعد آخر بصمة حضور مقبولة"
      );
    if (checkoutAt > lastAccepted.serverTime + 24 * 60 * 60_000) {
      correctionError(
        "BAD_REQUEST",
        "فترة الانصراف المقترحة تتجاوز الحد الآمن البالغ 24 ساعة من الحضور"
      );
    }
    const window = shiftWindow(input.date, shift, ATTENDANCE_TZ);
    if (nowMs <= window.end + settings.missingOutAfterHours * 3_600_000) {
      correctionError(
        "PRECONDITION_FAILED",
        "الوردية لم تكتمل بعد؛ لا يمكن تصحيح انصراف قيد التقدم"
      );
    }
    if (isNightShift(shift) && checkoutAt > window.end + 12 * 60 * 60_000) {
      correctionError(
        "BAD_REQUEST",
        "انصراف الوردية الليلية خارج نافذة التصحيح الآمنة"
      );
    }

    // Do not use rawDay.status as an eligibility test. Dawam intentionally pairs first IN to
    // the last OUT, so IN 09:00 / OUT 12:00 / IN 13:00 can look "present" even though the
    // current accepted raw state is an open final IN. The final accepted kind below is the
    // authoritative smart-attendance state for correction eligibility.
    const rawDay = computeDay(
      shift,
      enginePunchInputForRawTerminalState(accepted),
      dayRules(settings),
      {
        date: input.date,
        nowMs,
        isHoliday: false,
        leaveType: null,
        notEmployed: Boolean(
          (employee.hireDate && input.date < employee.hireDate) ||
          (employee.endDate && input.date > employee.endDate)
        ),
        untracked: false,
      }
    );
    // Prevent a correction from changing a finalized salary. Draft payroll is intentionally
    // allowed because normal recomputation may refresh it; confirmed and paid are immutable.
    const { year, month } = monthParts(input.date);
    const lockedPayrolls = await tx
      .select({ id: schema.hrPayroll.id, status: schema.hrPayroll.status })
      .from(schema.hrPayroll)
      .where(
        and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.employeeId, employee.id),
          eq(schema.hrPayroll.year, year),
          eq(schema.hrPayroll.month, month)
        )
      )
      .for("update");
    if (
      lockedPayrolls.some(
        payroll => payroll.status === "confirmed" || payroll.status === "paid"
      )
    ) {
      correctionError(
        "CONFLICT",
        "لا يمكن تغيير دوام شهر يحتوي على راتب مؤكد أو مصروف. يلزم إجراء تصحيح مالي موثق منفصل"
      );
    }

    // A locked accounting period is an independent hard boundary even though this flow does
    // not create a financial event by itself.
    await assertAccountingPeriodOpen({
      storeId,
      effectiveDate: input.date,
      executor: tx,
    });

    const [existing] = await tx
      .select({ id: attendanceCheckoutCorrections.id })
      .from(attendanceCheckoutCorrections)
      .where(
        and(
          eq(attendanceCheckoutCorrections.storeId, storeId),
          eq(attendanceCheckoutCorrections.employeeId, employee.id),
          eq(attendanceCheckoutCorrections.workDate, input.date)
        )
      )
      .limit(1)
      .for("update");
    if (existing)
      correctionError(
        "CONFLICT",
        "يوجد تصحيح انصراف معتمد بالفعل لهذا الموظف وهذا اليوم ولا يمكن تعديله"
      );

    const id = nanoid();
    const shiftDay = employeeShift?.days.find(day => day.dayOfWeek === weekdayOf(input.date));
    const configuredOfficialHours = Number(shiftDay?.customOfficialHours ?? employeeShift?.shift.officialHours);
    const snapshotOfficialMinutes = Number.isFinite(configuredOfficialHours) && configuredOfficialHours > 0
      ? Math.round(configuredOfficialHours * 60)
      : null;
    const originalStateJson = JSON.stringify({
      version: 1,
      capturedAt: nowMs,
      workDate: input.date,
      // Whitelist decision facts only. Do not retain raw full rows, coordinates, device / IP,
      // face fields, selfie/challenge keys, or images in a correction audit record.
      acceptedInAnchor: {
        id: lastAccepted.id,
        serverTime: lastAccepted.serverTime,
      },
      shift: {
        startTime: shift.startTime,
        endTime: shift.endTime,
        breakMinutes: shift.breakMinutes,
        officialMinutes: snapshotOfficialMinutes,
      },
      computed: {
        scheduledStart: rawDay.scheduledStart,
        scheduledEnd: rawDay.scheduledEnd,
        scheduledMinutes: rawDay.scheduledMinutes,
        firstIn: rawDay.firstIn,
        lastOut: rawDay.lastOut,
        workedMinutes: rawDay.workedMinutes,
        rawLateMinutes: rawDay.rawLateMinutes,
      },
      requestedLocalCheckout: { date: checkoutDate, time: input.checkOutTime },
    });
    await tx.insert(attendanceCheckoutCorrections).values({
      id,
      storeId,
      employeeId: employee.id,
      workDate: input.date,
      acceptedLastInPunchId: lastAccepted.id,
      approvedCheckoutAt: checkoutAt,
      reason: input.reason.trim(),
      approvedByUserId,
      approvedAt: nowMs,
      originalStateJson,
    });
    return {
      id,
      employeeId: employee.id,
      workDate: input.date,
      approvedCheckoutAt: checkoutAt,
      approvedAt: nowMs,
    };
  });
}

/** One bounded correction query for a full employee recomputation range. The database error is intentionally propagated. */
export async function loadCheckoutCorrectionsForRange(params: {
  storeId: string;
  employeeId: string;
  from: string;
  to: string;
}) {
  return db
    .select()
    .from(attendanceCheckoutCorrections)
    .where(
      and(
        eq(attendanceCheckoutCorrections.storeId, params.storeId),
        eq(attendanceCheckoutCorrections.employeeId, params.employeeId),
        gte(attendanceCheckoutCorrections.workDate, params.from),
        lte(attendanceCheckoutCorrections.workDate, params.to)
      )
    )
    .orderBy(asc(attendanceCheckoutCorrections.workDate));
}
