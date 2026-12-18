// Ported unchanged from Dawam (github.com/x97-bit/dawam @082ab22, shared/engine/day.ts).
// Keep in sync with Dawam; Milon-specific rules live in shared/attendance/*.ts, not here.
import { addDays, hhmmToMinutes, localParts, weekdayOf, zonedToUtc } from "./time";

export type ShiftDef = {
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  breakMinutes: number;
  graceMinutes?: number | null;
  weekendDays?: number[] | null;
};

export type DayRules = {
  timezone: string;
  weekendDays: number[];
  graceMinutes: number;
  lateCountMode: "after_grace" | "from_start";
  halfDayLateMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeMinMinutes: number;
  missingOutAfterHours: number;
};

export type PunchLite = { kind: "in" | "out"; time: number };

export type DayStatus =
  | "present"
  | "absent"
  | "leave"
  | "holiday"
  | "weekend"
  | "missing_out"
  | "in_progress"
  | "upcoming"
  | "no_shift"
  | "not_employed"
  /** Before attendance tracking started for this employee (go-live / added to the system): paid, never absent. */
  | "untracked";

export type DayResult = {
  date: string;
  status: DayStatus;
  leaveType: string | null;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  scheduledMinutes: number;
  firstIn: number | null;
  lastOut: number | null;
  workedMinutes: number;
  lateMinutes: number;
  /** Raw minutes after scheduled start (before grace), informative. */
  rawLateMinutes: number;
  halfDayAbsence: boolean;
  earlyLeaveMinutes: number;
  /** Minutes out of the office during the shift (check-out → next check-in) beyond the allowed break. */
  outsideMinutes: number;
  overtimeMinutes: number;
  /** True when the day counts as a scheduled working day (not weekend / holiday). */
  isWorkingDay: boolean;
};

export type DayContext = {
  date: string;
  nowMs: number;
  isHoliday: boolean;
  leaveType: string | null;
  /** Day is before hire date or after the employee became inactive. */
  notEmployed?: boolean;
  /** Day is before attendance tracking started (system go-live or employee added later). */
  untracked?: boolean;
};

const MIN = 60_000;

export function shiftWindow(date: string, shift: ShiftDef, tz: string) {
  const start = zonedToUtc(date, shift.startTime, tz);
  const crosses = hhmmToMinutes(shift.endTime) <= hhmmToMinutes(shift.startTime);
  const end = zonedToUtc(crosses ? addDays(date, 1) : date, shift.endTime, tz);
  return { start, end, crosses };
}

export function scheduledMinutes(shift: ShiftDef): number {
  let m = hhmmToMinutes(shift.endTime) - hhmmToMinutes(shift.startTime);
  if (m <= 0) m += 24 * 60;
  return Math.max(0, m - (shift.breakMinutes ?? 0));
}

/**
 * Work date a punch belongs to. Day shifts: the local calendar date.
 * Night shifts (crossing midnight): early-morning punches up to (end + 6h) belong to the previous date.
 */
export function workDateFor(ms: number, shift: ShiftDef | null, tz: string): string {
  const p = localParts(ms, tz);
  if (!shift) return p.date;
  const startM = hhmmToMinutes(shift.startTime);
  const endM = hhmmToMinutes(shift.endTime);
  const crosses = endM <= startM;
  if (!crosses) return p.date;
  const windowOpen = Math.max(0, startM - 4 * 60);
  if (p.minutesOfDay >= windowOpen) return p.date;
  if (p.minutesOfDay <= Math.min(endM + 6 * 60, windowOpen)) return addDays(p.date, -1);
  return p.date;
}

function empty(date: string, status: DayStatus, extra: Partial<DayResult> = {}): DayResult {
  return {
    date,
    status,
    leaveType: null,
    scheduledStart: null,
    scheduledEnd: null,
    scheduledMinutes: 0,
    firstIn: null,
    lastOut: null,
    workedMinutes: 0,
    lateMinutes: 0,
    rawLateMinutes: 0,
    halfDayAbsence: false,
    earlyLeaveMinutes: 0,
    outsideMinutes: 0,
    overtimeMinutes: 0,
    isWorkingDay: false,
    ...extra,
  };
}

/** Compute one employee-day from accepted punches belonging to that work date. */
export function computeDay(shift: ShiftDef | null, punches: PunchLite[], rules: DayRules, ctx: DayContext): DayResult {
  const { date } = ctx;
  if (ctx.notEmployed) return empty(date, "not_employed");
  if (ctx.untracked) return empty(date, "untracked");

  const sorted = [...punches].sort((a, b) => a.time - b.time);
  const firstIn = sorted.find(p => p.kind === "in")?.time ?? null;
  const lastOutCandidate = [...sorted].reverse().find(p => p.kind === "out")?.time ?? null;
  const lastOut = lastOutCandidate !== null && firstIn !== null && lastOutCandidate > firstIn ? lastOutCandidate : null;

  // Mid-day exits: every check-out followed by a check-in inside the day's span.
  const gaps: { from: number; to: number }[] = [];
  if (firstIn !== null && lastOut !== null) {
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (a.kind === "out" && b.kind === "in" && a.time >= firstIn && b.time <= lastOut && b.time > a.time) gaps.push({ from: a.time, to: b.time });
    }
  }
  const gapMinutes = Math.floor(gaps.reduce((t, g) => t + (g.to - g.from), 0) / MIN);

  if (!shift) {
    const worked = firstIn && lastOut ? Math.max(0, Math.floor((lastOut - firstIn) / MIN) - gapMinutes) : 0;
    return empty(date, firstIn ? "present" : "no_shift", { firstIn, lastOut, workedMinutes: worked });
  }

  const weekend = (shift.weekendDays ?? rules.weekendDays).includes(weekdayOf(date));
  const win = shiftWindow(date, shift, rules.timezone);
  const sched = scheduledMinutes(shift);
  const base: Partial<DayResult> = {
    scheduledStart: win.start,
    scheduledEnd: win.end,
    scheduledMinutes: sched,
    firstIn,
    lastOut,
  };

  // Time away counts against worked minutes; the allowed break is deducted on long days either way.
  const span = firstIn !== null && lastOut !== null ? Math.floor((lastOut - firstIn) / MIN) : 0;
  const breakAllowance = span > 5 * 60 ? shift.breakMinutes : 0;
  const worked = firstIn !== null && lastOut !== null ? Math.max(0, span - Math.max(breakAllowance, gapMinutes)) : 0;
  // Away time that overlaps the scheduled window, beyond the allowed break, is "outside during shift".
  const gapInShift = Math.floor(gaps.reduce((t, g) => t + Math.max(0, Math.min(g.to, win.end) - Math.max(g.from, win.start)), 0) / MIN);
  const rawOutside = Math.max(0, gapInShift - shift.breakMinutes);
  const outside = rawOutside > rules.earlyLeaveGraceMinutes ? rawOutside : 0;

  // Weekend / holiday: no obligation; any completed work is overtime.
  if (weekend || ctx.isHoliday) {
    const status: DayStatus = ctx.isHoliday ? "holiday" : "weekend";
    const ot = worked >= rules.overtimeMinMinutes ? worked : 0;
    return empty(date, status, { ...base, workedMinutes: worked, overtimeMinutes: ot, isWorkingDay: false });
  }

  if (ctx.leaveType && firstIn === null) {
    return empty(date, "leave", { ...base, leaveType: ctx.leaveType, isWorkingDay: true });
  }

  if (firstIn === null) {
    if (ctx.nowMs < win.start) return empty(date, "upcoming", { ...base, isWorkingDay: true });
    if (ctx.nowMs < win.end) return empty(date, "in_progress", { ...base, isWorkingDay: true });
    return empty(date, "absent", { ...base, isWorkingDay: true });
  }

  // Lateness
  const grace = shift.graceMinutes ?? rules.graceMinutes;
  const rawLate = Math.max(0, Math.floor((firstIn - win.start) / MIN));
  let late = 0;
  if (rawLate > grace) late = rules.lateCountMode === "after_grace" ? rawLate - grace : rawLate;
  const halfDay = rules.halfDayLateMinutes > 0 && rawLate > rules.halfDayLateMinutes;
  if (halfDay) late = 0;

  if (lastOut === null) {
    const missing = ctx.nowMs > win.end + rules.missingOutAfterHours * 3_600_000;
    return empty(date, missing ? "missing_out" : "in_progress", {
      ...base,
      lateMinutes: late,
      rawLateMinutes: rawLate,
      halfDayAbsence: halfDay,
      isWorkingDay: true,
    });
  }

  const rawEarly = Math.max(0, Math.floor((win.end - lastOut) / MIN));
  const early = rawEarly > rules.earlyLeaveGraceMinutes ? rawEarly : 0;
  const rawOt = Math.max(0, Math.floor((lastOut - win.end) / MIN));
  // Overtime counts only after the day's required minutes are complete: staying late to make up
  // for a late arrival is not paid as overtime.
  const extra = Math.min(rawOt, Math.max(0, worked - sched));
  const ot = extra >= rules.overtimeMinMinutes ? extra : 0;

  return empty(date, "present", {
    ...base,
    workedMinutes: worked,
    lateMinutes: late,
    rawLateMinutes: rawLate,
    halfDayAbsence: halfDay,
    earlyLeaveMinutes: early,
    outsideMinutes: outside,
    overtimeMinutes: ot,
    isWorkingDay: true,
  });
}

export const DAY_STATUS_AR: Record<DayStatus, string> = {
  present: "حاضر",
  absent: "غائب",
  leave: "إجازة",
  holiday: "عطلة رسمية",
  weekend: "عطلة أسبوعية",
  missing_out: "انصراف مفقود",
  in_progress: "في الدوام",
  upcoming: "لم يبدأ",
  no_shift: "بلا وردية",
  not_employed: "خارج فترة التوظيف",
  untracked: "قبل بدء التتبع",
};
