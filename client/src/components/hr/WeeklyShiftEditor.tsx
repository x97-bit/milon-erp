import { useDisplayCopy } from "@/lib/displayCopy";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, Clock3, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  applyWeekDays,
  getShiftDay,
  patchShiftDay,
  WEEK_DAY_NAMES,
  type ShiftDayDraft,
} from "@/lib/attendance/shiftWeek";

export type WeeklyShiftEditorProps = {
  days: ShiftDayDraft[];
  startTime: string;
  endTime: string;
  disabled?: boolean;
  onChange: (next: ShiftDayDraft[]) => void;
};

type BulkMode = "custom" | "base" | "rest";

function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isOvernight(startTime: string, endTime: string): boolean {
  return isClockTime(startTime) && isClockTime(endTime) && startTime > endTime;
}

function selectedDaysLabel(count: number): string {
  if (count === 0) return "لم يُحدّد أي يوم";
  if (count === 1) return "يوم واحد محدد";
  if (count === 2) return "يومان محددان";
  if (count <= 10) return `${count} أيام محددة`;
  return `${count} يوماً محدداً`;
}

function effectiveTimeLabel(startTime: string, endTime: string): string {
  if (!isClockTime(startTime) || !isClockTime(endTime)) return "لم تُدخل الأوقات بعد";
  return `${startTime} — ${endTime}`;
}

/**
 * محرر محلي لمسودة أيام الوردية. لا يحفظ أو يطلب أي بيانات؛ الحفظ يبقى مسؤولية النموذج الأب.
 */
export function WeeklyShiftEditor({
  days,
  startTime,
  endTime,
  disabled = false,
  onChange,
}: WeeklyShiftEditorProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const dayNames = isRtl ? WEEK_DAY_NAMES : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const [selectedDays, setSelectedDays] = useState<number[]>([]);
  const [bulkMode, setBulkMode] = useState<BulkMode>("base");
  const [bulkStartTime, setBulkStartTime] = useState(startTime);
  const [bulkEndTime, setBulkEndTime] = useState(endTime);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const bulkTimesEdited = useRef(false);

  // Base times belong to the parent shift form. Keep the bulk custom-time draft aligned with them
  // until the manager intentionally edits the bulk fields.
  useEffect(() => {
    if (!bulkTimesEdited.current) {
      setBulkStartTime(startTime);
      setBulkEndTime(endTime);
    }
  }, [startTime, endTime]);

  const currentWorkDays = useMemo(
    () => WEEK_DAY_NAMES
      .map((_, dayOfWeek) => dayOfWeek)
      .filter((dayOfWeek) => getShiftDay(days, dayOfWeek).isWorkDay),
    [days],
  );

  const selectedSet = useMemo(() => new Set(selectedDays), [selectedDays]);
  const selectedCount = selectedDays.length;

  const chooseDays = (next: number[]) => {
    if (disabled) return;
    setSelectedDays([...new Set(next)].sort((first, second) => first - second));
    setBulkError(null);
    setBulkNotice(null);
  };

  const toggleSelectedDay = (dayOfWeek: number, checked: boolean) => {
    if (disabled) return;
    chooseDays(checked
      ? [...selectedDays, dayOfWeek]
      : selectedDays.filter((day) => day !== dayOfWeek));
  };

  const patchDay = (dayOfWeek: number, patch: Partial<ShiftDayDraft>) => {
    if (disabled) return;
    onChange(patchShiftDay(days, dayOfWeek, patch));
    setBulkNotice(null);
  };

  const changeWorkDay = (dayOfWeek: number, checked: boolean) => {
    if (checked) {
      patchDay(dayOfWeek, { isWorkDay: true });
      return;
    }

    // A rest day intentionally has no override to accidentally restore later.
    patchDay(dayOfWeek, {
      isWorkDay: false,
      hasCustomTime: false,
      customStartTime: undefined,
      customEndTime: undefined,
      customOfficialHours: undefined,
    });
  };

  const changeCustomTime = (dayOfWeek: number, checked: boolean) => {
    const day = getShiftDay(days, dayOfWeek);
    if (checked) {
      // Prefill from the actual base-shift fields only. Empty base fields remain empty by design.
      patchDay(dayOfWeek, {
        hasCustomTime: true,
        customStartTime: day.customStartTime || startTime,
        customEndTime: day.customEndTime || endTime,
      });
      return;
    }

    patchDay(dayOfWeek, {
      hasCustomTime: false,
      customStartTime: undefined,
      customEndTime: undefined,
      customOfficialHours: undefined,
    });
  };

  const applyBulkChange = () => {
    if (disabled) return;
    setBulkError(null);
    setBulkNotice(null);

    if (selectedCount === 0) {
      setBulkError(text("اختر يوماً واحداً على الأقل قبل تطبيق الإجراء.", "Select at least one day before applying."));
      return;
    }

    try {
      const next = bulkMode === "custom"
        ? applyWeekDays(days, selectedDays, {
            mode: "custom",
            startTime: bulkStartTime,
            endTime: bulkEndTime,
          })
        : applyWeekDays(days, selectedDays, { mode: bulkMode });

      // applyWeekDays validates first, so no parent draft changes if its Arabic validation throws.
      onChange(next);
      setBulkNotice(text(uiCopy`تم تطبيق الإعداد في مسودة الوردية. ${selectedDaysLabel(selectedCount)}.`, `Applied to the shift draft. ${selectedCount} days selected.`));
    } catch (error) {
      setBulkError(error instanceof Error && error.message
        ? error.message
        : "تعذر تطبيق الإعداد على الأيام المختارة. راجع الأوقات وحاول مرة أخرى.");
    }
  };

  return (
    <section className="space-y-5" dir={isRtl ? "rtl" : "ltr"} aria-labelledby="weekly-shift-editor-title">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-[12px] bg-[var(--milon-selected)] text-[var(--milon-action)]">
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 id="weekly-shift-editor-title" className="text-sm font-bold text-[var(--milon-ink)]">{text("أيام العمل والأوقات الخاصة", "Work days and custom times")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground" style={{ textWrap: "pretty" }}>{text("طبّق إعداداً على مجموعة أيام، أو عدّل كل يوم بصورة مستقلة.", "Apply settings to a group of days, or edit each day independently.")}
            </p>
          </div>
        </div>
      </div>

      <fieldset disabled={disabled} className="counter-panel rounded-[12px] bg-[var(--counter-bar)] p-4 sm:p-5">
        <legend className="sr-only">{text("تطبيق سريع على أيام مختارة", "Quick apply to selected days")}</legend>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h4 className="text-sm font-bold text-[var(--milon-ink)]">{text("تطبيق سريع على أيام مختارة", "Quick apply to selected days")}</h4>
              <p className="mt-1 text-xs leading-5 text-muted-foreground" style={{ textWrap: "pretty" }}>{text("اختر الأيام أولاً، ثم طبّق وقت الوردية الأساسي أو وقتاً خاصاً أو يوم راحة.", "Select days first, then apply base shift times, custom times or rest days.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="h-11 rounded-[12px] px-3 text-xs" onClick={() => chooseDays(WEEK_DAY_NAMES.map((_, index) => index))} disabled={disabled}>{text("كل الأيام", "All days")}
              </Button>
              <Button type="button" variant="outline" className="h-11 rounded-[12px] px-3 text-xs" onClick={() => chooseDays(currentWorkDays)} disabled={disabled}>{text("أيام العمل الحالية", "Current work days")}
              </Button>
              <Button type="button" variant="ghost" className="h-11 rounded-[12px] px-3 text-xs text-muted-foreground hover:text-[var(--milon-ink)]" onClick={() => chooseDays([])} disabled={disabled}>
                <RotateCcw className="ms-1.5 h-3.5 w-3.5" aria-hidden="true" />{text("مسح التحديد", "Clear selection")}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2" aria-label={text("الأيام المختارة للتطبيق السريع", "Selected days for quick apply")}>
            {dayNames.map((dayName, dayOfWeek) => {
              const checkboxId = `shift-week-select-${dayOfWeek}`;
              return (
                <label key={dayOfWeek} htmlFor={checkboxId} className={`flex h-11 cursor-pointer items-center gap-2 rounded-[12px] border px-3 text-sm font-medium transition-colors ${selectedSet.has(dayOfWeek) ? "border-[var(--milon-action)] bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
                  <Checkbox id={checkboxId} checked={selectedSet.has(dayOfWeek)} onCheckedChange={(checked) => toggleSelectedDay(dayOfWeek, checked === true)} disabled={disabled} />
                  {dayName}
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-[var(--milon-line)] pt-4  lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label={text("نوع التطبيق السريع", "Quick apply mode")}>
                {([
                  ["base", text("استخدام وقت الوردية", "Use shift times")],
                  ["custom", text("وقت خاص", "Custom times")],
                  ["rest", text("تعيين كراحة", "Set as rest")],
                ] as Array<[BulkMode, string]>).map(([mode, label]) => (
                  <Button
                    key={mode}
                    type="button"
                    variant="outline"
                    aria-pressed={bulkMode === mode}
                    onClick={() => { if (!disabled) { setBulkMode(mode); setBulkError(null); } }}
                    disabled={disabled}
                    className={`h-11 justify-center rounded-[12px] px-3 text-sm ${bulkMode === mode ? "border-[var(--milon-action)] bg-[var(--milon-action)] text-[var(--milon-action-ink)] hover:bg-[var(--milon-action)]" : ""}`}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {bulkMode === "custom" ? (
                <div className="grid grid-cols-1 gap-3 rounded-[12px] bg-[var(--milon-selected)] p-3 sm:grid-cols-2 ">
                  <div>
                    <Label htmlFor="shift-week-bulk-start" className="text-xs">{text("وقت البداية الخاص", "Custom start time")}</Label>
                    <Input id="shift-week-bulk-start" type="time" dir="ltr" value={bulkStartTime} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { bulkTimesEdited.current = true; setBulkStartTime(event.target.value); }} className="mt-1 h-12 text-base text-left" disabled={disabled} />
                  </div>
                  <div>
                    <Label htmlFor="shift-week-bulk-end" className="text-xs">{text("وقت الانصراف الخاص", "Custom checkout time")}</Label>
                    <Input id="shift-week-bulk-end" type="time" dir="ltr" value={bulkEndTime} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { bulkTimesEdited.current = true; setBulkEndTime(event.target.value); }} className="mt-1 h-12 text-base text-left" disabled={disabled} />
                  </div>
                </div>
              ) : (
                <p className="rounded-[12px] bg-muted/55 px-3 py-2.5 text-xs leading-5 text-muted-foreground" style={{ textWrap: "pretty" }}>
                  {bulkMode === "base"
                    ? text("سيزيل هذا الإجراء أي وقت خاص في الأيام المختارة ويعيدها إلى وقت الوردية الأساسي.", "This removes custom times for selected days and restores the base shift times.")
                    : text("سيجعل هذا الإجراء الأيام المختارة أيام راحة ويمسح أي وقت خاص فيها.", "This sets selected days as rest days and clears their custom times.")}
                </p>
              )}
            </div>

            <Button id="shift-week-bulk-apply" type="button" onClick={applyBulkChange} disabled={disabled || selectedCount === 0} className="counter-action-primary h-11 px-4">
              <Check className="ms-1.5 h-4 w-4" aria-hidden="true" />{text("تطبيق على الأيام المحددة", "Apply to selected days")}
            </Button>
          </div>

          <div className="space-y-2" aria-live="polite">
            <p className="text-xs font-medium text-[var(--milon-ink)]">{text(uiCopy`${selectedDaysLabel(selectedCount)} من أصل 7`, `${selectedCount} of 7 days selected`)}</p>
            {bulkError && <p role="alert" className="rounded-[12px] border milon-v8-status--danger border-[var(--milon-danger)] bg-[var(--milon-surface)] px-3 py-2.5 text-sm text-[var(--milon-danger)]">{bulkError}</p>}
            {bulkNotice && <p className="rounded-[12px] border milon-v8-status--success border-[var(--milon-success)] bg-[var(--milon-surface)] px-3 py-2.5 text-sm text-[var(--milon-success)]">{bulkNotice}</p>}
            <p className="text-xs leading-5 text-muted-foreground" style={{ textWrap: "pretty" }}>{text("هذه التغييرات في مسودة الوردية فقط؛ احفظ الوردية من النموذج لتثبيتها.", "These changes are only in the shift draft. Save the shift from its form to persist them.")}</p>
          </div>
        </div>
      </fieldset>

      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[var(--milon-ink)]">{text("تفاصيل كل يوم", "Daily details")}</h4>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{text("وقت خاص ليوم الجمعة أو لأي يوم آخر لا يغيّر بقية الأيام.", "Custom times for Friday or any other day do not change the remaining days.")}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-[12px] bg-[var(--milon-hover)] px-2.5 py-1 text-xs font-semibold text-[var(--milon-ink)]">
            <Clock3 className="h-3.5 w-3.5 text-[var(--milon-muted)]" aria-hidden="true" />{text("اضبط حسب الحاجة", "Adjust as needed")}
          </span>
        </div>

        <div className="space-y-3">
          {dayNames.map((dayName, dayOfWeek) => {
            const day = getShiftDay(days, dayOfWeek);
            const hasCustomTime = Boolean(day.hasCustomTime);
            const effectiveStart = hasCustomTime ? day.customStartTime ?? "" : startTime;
            const effectiveEnd = hasCustomTime ? day.customEndTime ?? "" : endTime;
            const overnight = isOvernight(effectiveStart, effectiveEnd);
            const workDayId = `shift-day-${dayOfWeek}`;
            const customTimeId = `shift-day-custom-${dayOfWeek}`;

            return (
              <article key={dayOfWeek} className={`rounded-[12px] border p-4 transition-colors ${day.isWorkDay ? "border-[var(--milon-line)] bg-[var(--milon-surface)] " : "border-[var(--milon-line)] bg-card "}`}>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(9rem,0.75fr)_auto_minmax(0,2.2fr)] md:items-start">
                  <div className="flex min-w-0 items-center justify-between gap-3 md:justify-start">
                    <Label htmlFor={workDayId} className={`min-h-11 cursor-pointer content-center text-base font-bold ${disabled ? "cursor-not-allowed" : ""}`}>{dayName}</Label>
                    <span className={`rounded-md px-2 py-1 text-xs font-semibold ${day.isWorkDay ? "bg-[var(--milon-selected)] text-[var(--milon-ink)]" : "bg-muted text-muted-foreground"}`}>{day.isWorkDay ? text("يوم عمل", "Work day") : text("راحة", "Rest")}</span>
                  </div>

                  <div className="flex min-h-11 items-center gap-3 md:border-x md:border-[var(--milon-line)] md:px-4">
                    <Switch id={workDayId} checked={day.isWorkDay} onCheckedChange={(checked) => changeWorkDay(dayOfWeek, checked)} disabled={disabled} className="h-6 w-11 data-[state=checked]:bg-[var(--milon-action)]" />
                    <Label htmlFor={workDayId} className={`cursor-pointer text-sm text-muted-foreground ${disabled ? "cursor-not-allowed" : ""}`}>{day.isWorkDay ? text("مُفعّل", "Enabled") : text("غير مُفعّل", "Disabled")}</Label>
                  </div>

                  {day.isWorkDay ? (
                    <div className="min-w-0 space-y-3 border-t border-[var(--milon-line)] pt-3  md:border-t-0 md:pt-0">
                      <div className="flex flex-col gap-2 rounded-[12px] bg-[var(--milon-surface)] p-3  sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-muted-foreground">{hasCustomTime ? text("وقت خاص لهذا اليوم", "Custom times for this day") : text("وقت الوردية الأساسي", "Base shift times")}</p>
                          <p className="mt-1 font-semibold text-[var(--milon-ink)]" dir="ltr">{isClockTime(effectiveStart) && isClockTime(effectiveEnd) ? effectiveTimeLabel(effectiveStart, effectiveEnd) : text("لم تُدخل الأوقات بعد", "Times not entered yet")}</p>
                        </div>
                      </div>

                      {overnight && <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--milon-warning)]"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{text("الانصراف في اليوم التالي", "Checkout is on the next day")}</p>}

                      <label htmlFor={customTimeId} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-[12px] px-1 text-sm font-medium text-[var(--milon-ink)] ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
                        <Checkbox id={customTimeId} checked={hasCustomTime} onCheckedChange={(checked) => changeCustomTime(dayOfWeek, checked === true)} disabled={disabled} />{text("استخدام وقت خاص لهذا اليوم", "Use custom times for this day")}
                      </label>

                      {hasCustomTime && (
                        <div className="grid grid-cols-1 gap-3 rounded-[12px] border border-[var(--milon-line)] bg-[var(--milon-selected)] p-3 sm:grid-cols-2 lg:grid-cols-3  ">
                          <div>
                            <Label htmlFor={`shift-day-start-${dayOfWeek}`} className="text-xs">{text("وقت البداية", "Start time")}</Label>
                            <Input id={`shift-day-start-${dayOfWeek}`} type="time" dir="ltr" value={day.customStartTime ?? ""} onChange={(event: React.ChangeEvent<HTMLInputElement>) => patchDay(dayOfWeek, { customStartTime: event.target.value })} className="mt-1 h-12 text-base text-left" disabled={disabled} />
                          </div>
                          <div>
                            <Label htmlFor={`shift-day-end-${dayOfWeek}`} className="text-xs">{text("وقت الانصراف", "Checkout time")}</Label>
                            <Input id={`shift-day-end-${dayOfWeek}`} type="time" dir="ltr" value={day.customEndTime ?? ""} onChange={(event: React.ChangeEvent<HTMLInputElement>) => patchDay(dayOfWeek, { customEndTime: event.target.value })} className="mt-1 h-12 text-base text-left" disabled={disabled} />
                          </div>
                          <div>
                            <Label htmlFor={`shift-day-hours-${dayOfWeek}`} className="text-xs">{text("ساعات رسمية خاصة", "Custom official hours")} <span className="font-normal text-muted-foreground">{text("(اختياري)", "(optional)")}</span></Label>
                            <Input id={`shift-day-hours-${dayOfWeek}`} type="number" min={1} max={24} step="0.5" value={day.customOfficialHours ?? ""} onChange={(event: React.ChangeEvent<HTMLInputElement>) => patchDay(dayOfWeek, { customOfficialHours: event.target.value === "" ? undefined : Number(event.target.value) })} className="mt-1 h-11" disabled={disabled} />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="min-h-11 content-center text-sm leading-6 text-muted-foreground" style={{ textWrap: "pretty" }}>{text("فعّل اليوم لإضافة وقت الوردية أو وقت خاص له.", "Enable the day to add base shift times or custom times.")}</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default WeeklyShiftEditor;
