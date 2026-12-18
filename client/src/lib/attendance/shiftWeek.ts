export const WEEK_DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

export type ShiftDayDraft = {
  dayOfWeek: number;
  isWorkDay: boolean;
  customStartTime?: string;
  customEndTime?: string;
  customOfficialHours?: number;
  /** UI only: never sent to the scheduling API. */
  hasCustomTime?: boolean;
};

export type WeekDayAction = { mode: "custom" | "base" | "rest"; startTime?: string; endTime?: string };

export function isShiftClockTime(value: string | undefined): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function assertWeekDay(dayOfWeek: number): void {
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) throw new Error("اختر يوماً صالحاً من أيام الأسبوع.");
}

export function getShiftDay(days: ShiftDayDraft[], dayOfWeek: number): ShiftDayDraft {
  assertWeekDay(dayOfWeek);
  return days.find(day => day.dayOfWeek === dayOfWeek) ?? { dayOfWeek, isWorkDay: false, hasCustomTime: false };
}

export function patchShiftDay(days: ShiftDayDraft[], dayOfWeek: number, patch: Partial<ShiftDayDraft>): ShiftDayDraft[] {
  assertWeekDay(dayOfWeek);
  const exists = days.some(day => day.dayOfWeek === dayOfWeek);
  const next = { ...getShiftDay(days, dayOfWeek), ...patch, dayOfWeek };
  return (exists ? days.map(day => day.dayOfWeek === dayOfWeek ? next : day) : [...days, next])
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
}

/** Atomic form-draft operation; not a database write and never changes unselected days. */
export function applyWeekDays(days: ShiftDayDraft[], selected: number[], action: WeekDayAction): ShiftDayDraft[] {
  if (selected.length === 0) throw new Error("اختر يوماً واحداً على الأقل قبل التطبيق.");
  const chosen = [...new Set(selected)];
  chosen.forEach(assertWeekDay);
  if (action.mode !== "custom" && action.mode !== "base" && action.mode !== "rest") throw new Error("اختر طريقة تطبيق صالحة.");
  if (action.mode === "custom") {
    if (!isShiftClockTime(action.startTime) || !isShiftClockTime(action.endTime)) throw new Error("حدّد وقت البداية والانصراف للأيام المختارة.");
    if (action.startTime === action.endTime) throw new Error("يجب أن يختلف وقت البداية عن وقت الانصراف.");
  }
  return chosen.reduce((current, dayOfWeek) => patchShiftDay(current, dayOfWeek, action.mode === "custom" ? {
    isWorkDay: true, hasCustomTime: true, customStartTime: action.startTime, customEndTime: action.endTime,
  } : {
    isWorkDay: action.mode === "base", hasCustomTime: false,
    customStartTime: undefined, customEndTime: undefined, customOfficialHours: undefined,
  }), days);
}
