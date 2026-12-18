import { and, desc, eq } from "drizzle-orm";
import { attendanceCheckoutCorrections } from "../../drizzle/attendanceCorrectionsSchema";
import { overlayApprovedCheckout, type ApprovedCheckoutOverlay } from "../../shared/attendance/checkoutCorrection";
import { shiftWindow } from "../../shared/attendance/engine/day";
import { addDays } from "../../shared/attendance/engine/time";
import { db, schema } from "../db";
import {
  ATTENDANCE_TZ,
  dayRules,
  shiftDefFor,
  todayInBaghdad,
  workDateNow,
  type AttendanceSettings,
  type EmployeeShift,
  type PunchRow,
} from "./service";

const HOUR_MS = 3_600_000;
export const OPEN_PUNCH_MAX_MS = 24 * HOUR_MS;
export const OPEN_PUNCH_END_ALLOWANCE_MS = 6 * HOUR_MS;
export const NEXT_SHIFT_EARLY_IN_MS = 4 * HOUR_MS;

type TerminalPunch = Pick<PunchRow, "id" | "storeId" | "employeeId" | "status" | "kind" | "workDate" | "serverTime">;
type ScopedCorrection = ApprovedCheckoutOverlay & { storeId: string; employeeId: string };
type ContextInput = {
  storeId: string;
  employeeId: string;
  employeeShift: EmployeeShift | null;
  settings: AttendanceSettings;
  nowMs: number;
};

/**
 * Only the latest accepted raw terminal can be open. Never search backward for an IN:
 * an OUT (including an OUT-only legacy day) closes the sequence, rejected attempts do not.
 * The unchanged night engine remains the fallback for a new IN.
 */
export function punchContextForTerminal(input: ContextInput & {
  latestAccepted: TerminalPunch | null;
  correction?: ScopedCorrection | null;
}): { workDate: string; nextKind: "in" | "out" } {
  const { storeId, employeeId, employeeShift, settings, nowMs, latestAccepted: last } = input;
  const fallback = { workDate: workDateNow(employeeShift, settings, nowMs), nextKind: "in" as const };
  const today = todayInBaghdad(nowMs);
  if (!last || last.storeId !== storeId || last.employeeId !== employeeId || last.status !== "accepted" || last.kind !== "in") return fallback;
  // Both the original work date and elapsed time are bounded, even for a late/new IN
  // on an ancient work date. Future or malformed raw instants cannot become an open IN.
  if ((last.workDate !== today && last.workDate !== addDays(today, -1)) ||
    !Number.isFinite(last.serverTime) || last.serverTime > nowMs || nowMs > last.serverTime + OPEN_PUNCH_MAX_MS) return fallback;

  const rules = dayRules(settings);
  const originalShift = shiftDefFor(employeeShift, last.workDate, rules);
  if (originalShift && nowMs > shiftWindow(last.workDate, originalShift, ATTENDANCE_TZ).end + OPEN_PUNCH_END_ALLOWANCE_MS) return fallback;
  // Do not steal the next shift's IN, including when a weekday override changes the
  // next start. Checking the next calendar date is bounded and conservative even on
  // a day off (employees can still punch then). No shift: explicitly the 24h cap only.
  const nextShift = shiftDefFor(employeeShift, addDays(last.workDate, 1), rules);
  if (nextShift && nowMs >= shiftWindow(addDays(last.workDate, 1), nextShift, ATTENDANCE_TZ).start - NEXT_SHIFT_EARLY_IN_MS) return fallback;

  const correction = input.correction;
  if (correction && correction.storeId === storeId && correction.employeeId === employeeId && correction.workDate === last.workDate) {
    // A global raw terminal is necessarily also its work date's terminal. A singleton
    // therefore suffices for the existing exact-anchor/final-IN/time integrity checks.
    // Read only the overlay state; never use its synthetic OUT as a biometric punch.
    const overlay = overlayApprovedCheckout({ rawAcceptedPunches: [last], correction });
    if (overlay.state === "applied") return fallback;
  }
  return { workDate: last.workDate, nextKind: "out" };
}

/**
 * Bounded reads: one raw accepted terminal and, only for an IN, one scoped correction.
 * Use locking/current reads under the existing employee serializer, including for the
 * correction, so an approval committed during face verification cannot be missed by a
 * transaction's older consistent-read snapshot. Database errors deliberately propagate.
 */
export async function resolvePunchContext(input: ContextInput & {
  executor?: Pick<typeof db, "select">;
  lock?: boolean;
}): Promise<{ workDate: string; nextKind: "in" | "out"; latestAccepted: PunchRow | null }> {
  const executor = input.executor ?? db;
  const terminalQuery = executor.select().from(schema.attendancePunches).where(and(
    eq(schema.attendancePunches.storeId, input.storeId),
    eq(schema.attendancePunches.employeeId, input.employeeId),
    eq(schema.attendancePunches.status, "accepted"),
  )).orderBy(desc(schema.attendancePunches.serverTime), desc(schema.attendancePunches.id)).limit(1);
  const [last] = await (input.lock ? terminalQuery.for("update") : terminalQuery);
  let correction: ScopedCorrection | null = null;
  if (last?.kind === "in") {
    const correctionQuery = executor.select().from(attendanceCheckoutCorrections).where(and(
      eq(attendanceCheckoutCorrections.storeId, input.storeId),
      eq(attendanceCheckoutCorrections.employeeId, input.employeeId),
      eq(attendanceCheckoutCorrections.workDate, last.workDate),
    )).limit(1);
    const [row] = await (input.lock ? correctionQuery.for("update") : correctionQuery);
    correction = row ?? null;
  }
  return {
    ...punchContextForTerminal({ ...input, latestAccepted: last ?? null, correction }),
    latestAccepted: last ?? null,
  };
}
