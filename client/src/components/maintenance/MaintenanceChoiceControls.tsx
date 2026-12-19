import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Choice controls for the structured maintenance diagnosis. Every option is a
 * native checkbox/radio inside a <label>, so keyboard, screen-reader and form
 * semantics come from the browser; only the visual is custom.
 */
import React, { type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  CHECK_VALUE_LABELS,
  DEVICE_CHECK_KEYS,
  DEVICE_CHECK_LABELS,
  type CheckValue,
  type Choice,
  type DeviceCheckKey,
  type DeviceChecks,
} from "@/lib/maintenanceDiagnosis";

const focusRing = "has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/45 has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-background";

export function ChoiceGroup({ id, title, hint, required, aside, error, children, className }: {
  id: string;
  title: string;
  hint?: string;
  required?: boolean;
  aside?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <div className={cn("milon-v8-panel rounded-xl border border-[var(--milon-line)] bg-[var(--milon-surface)] p-4 sm:p-5", error && "border-amber-300", className)}>
      <fieldset className="min-w-0" aria-describedby={hint || error ? `${id}-hint` : undefined}>
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <legend className="text-[0.9375rem] font-bold text-foreground">
            {title}
            {required ? <span className="ms-1 text-[var(--milon-warning)]" aria-hidden="true">*</span> : <span className="ms-2 text-sm font-medium text-muted-foreground">{text("اختياري", "Optional")}</span>}
            {required && <span className="sr-only"> {text("(مطلوب)", "(required)")}</span>}
          </legend>
          {aside}
        </div>
        {(hint || error) && (
          <p id={`${id}-hint`} className={cn("-mt-1 mb-3 text-[0.8125rem] leading-6", error ? "font-medium text-amber-800" : "text-muted-foreground")}>{error || hint}</p>
        )}
        {children}
      </fieldset>
    </div>
  );
}

const chipClass = (checked: boolean, disabled?: boolean) => cn(
  "relative inline-flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-xl border px-3.5 py-1.5 text-base font-medium leading-6 transition-[background-color,border-color,color,box-shadow] duration-150 motion-reduce:transition-none",
  focusRing,
  checked
    ? "border-primary bg-primary text-primary-foreground"
    : "border-border bg-background text-foreground hover:border-[var(--milon-focus)] hover:bg-accent",
  disabled && "cursor-not-allowed opacity-60 hover:border-border hover:bg-background",
);

/** Multi-select chips (checkboxes). */
export function ChoiceChips({ name, choices, values, onToggle, disabled, autoValues }: {
  name: string;
  choices: Choice[];
  values: string[];
  onToggle: (value: string) => void;
  disabled?: boolean;
  /** Values preselected from intake data; marked so the technician knows why. */
  autoValues?: string[];
}) {
  const uiCopy = useDisplayCopy();
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((choice) => {
        const checked = values.includes(choice.value);
        return (
          <label key={choice.value} className={chipClass(checked, disabled)} data-choice={choice.value}>
            <input type="checkbox" className="sr-only" name={name} value={choice.value} checked={checked} disabled={disabled} onChange={() => onToggle(choice.value)} />
            <span aria-hidden="true" className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", checked ? "border-primary-foreground/70 bg-primary-foreground/15" : "border-muted-foreground/40")}>
              {checked && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
            <span>{choice.label}</span>
            {autoValues?.includes(choice.value) && <span className={cn("rounded-full px-1.5 text-[0.6875rem] font-semibold", checked ? "bg-primary-foreground/15" : "bg-muted text-muted-foreground")}>{uiCopy("من الاستلام")}</span>}
          </label>
        );
      })}
    </div>
  );
}

/** Single-select chips (radios). */
export function ChoiceRadios({ name, choices, value, onChange, disabled }: {
  name: string;
  choices: Choice[];
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((choice) => {
        const checked = value === choice.value;
        return (
          <label key={choice.value} className={chipClass(checked, disabled)} data-choice={choice.value}>
            <input type="radio" className="sr-only" name={name} value={choice.value} checked={checked} disabled={disabled} onChange={() => onChange(choice.value)} />
            <span aria-hidden="true" className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", checked ? "border-primary-foreground/80" : "border-muted-foreground/40")}>
              {checked && <span className="h-2 w-2 rounded-full bg-primary-foreground" />}
            </span>
            <span>{choice.label}</span>
          </label>
        );
      })}
    </div>
  );
}

/** Larger single-select cards with a one-line explanation. */
export function RadioCards({ name, choices, value, onChange, disabled, columns = 3, tone }: {
  name: string;
  choices: Array<Choice & { icon?: ReactNode; disabled?: boolean }>;
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  columns?: 2 | 3;
  tone?: (value: string) => string;
}) {
  return (
    <div className={cn("grid gap-2", columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {choices.map((choice) => {
        const checked = value === choice.value;
        const optionDisabled = Boolean(disabled || choice.disabled);
        return (
          <label
            key={choice.value}
            data-choice={choice.value}
            data-disabled={optionDisabled ? "true" : undefined}
            className={cn(
              "relative flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border bg-[var(--milon-surface)] p-3 transition-[border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none",
              focusRing,
              checked ? cn("border-primary bg-primary/[0.04] ring-1 ring-primary", tone?.(choice.value)) : optionDisabled ? "border-border" : "border-border hover:border-[var(--milon-focus)] hover:bg-accent/60",
              optionDisabled && "cursor-not-allowed opacity-60",
            )}
          >
            <input type="radio" className="sr-only" name={name} value={choice.value} checked={checked} disabled={optionDisabled} onChange={() => onChange(choice.value)} />
            <span aria-hidden="true" className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2", checked ? "border-primary" : "border-muted-foreground/35")}>
              {checked && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-[0.9375rem] font-bold text-foreground">{choice.icon}{choice.label}</span>
              {choice.hint && <span className="mt-0.5 block text-[0.8125rem] leading-5 text-muted-foreground">{choice.hint}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

const checkTone: Record<CheckValue, string> = {
  pass: "border-emerald-600 bg-emerald-600 text-white",
  fail: "border-red-600 bg-red-600 text-white",
  not_tested: "border-slate-400 bg-slate-500 text-white dark:border-slate-500 dark:bg-slate-600",
};

/** Eight required pre-repair checks, each Pass / Fault / Not tested. */
export function CheckMatrix({ idPrefix, checks, onChange, disabled }: {
  idPrefix: string;
  checks: DeviceChecks;
  onChange: (key: DeviceCheckKey, value: CheckValue) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {DEVICE_CHECK_KEYS.map((key) => (
        <div
          key={key}
          role="radiogroup"
          aria-labelledby={`${idPrefix}-${key}-label`}
          data-check={key}
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border bg-[var(--milon-surface)] px-3 py-2",
            checks[key] === "fail" ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20" : "border-border",
          )}
        >
          <span id={`${idPrefix}-${key}-label`} className="text-[0.875rem] font-semibold text-foreground">{DEVICE_CHECK_LABELS[key]}</span>
          <span className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
            {(["pass", "fail", "not_tested"] as CheckValue[]).map((value) => {
              const checked = checks[key] === value;
              return (
                <label
                  key={value}
                  className={cn(
                    "relative inline-flex min-h-11 cursor-pointer select-none items-center rounded-lg border border-transparent px-3 text-sm font-semibold transition-colors motion-reduce:transition-none",
                    focusRing,
                    checked ? checkTone[value] : "text-muted-foreground hover:bg-background hover:text-foreground",
                    disabled && "cursor-not-allowed opacity-60",
                  )}
                >
                  <input type="radio" className="sr-only" name={`${idPrefix}-${key}`} value={value} checked={checked} disabled={disabled} onChange={() => onChange(key, value)} />
                  {CHECK_VALUE_LABELS[value]}
                </label>
              );
            })}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Read-only check result chips for saved diagnoses. */
export function CheckResultList({ checks }: { checks: DeviceChecks }) {
  const uiCopy = useDisplayCopy();
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={uiCopy("نتائج فحوص ما قبل الإصلاح")}>
      {DEVICE_CHECK_KEYS.map((key) => (
        <li
          key={key}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold",
            checks[key] === "pass" && "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300",
            checks[key] === "fail" && "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300",
            checks[key] === "not_tested" && "border-border bg-muted text-muted-foreground",
          )}
        >
          {uiCopy(DEVICE_CHECK_LABELS[key])}: {CHECK_VALUE_LABELS[checks[key]] ? uiCopy(CHECK_VALUE_LABELS[checks[key]]) : CHECK_VALUE_LABELS[checks[key]]}
        </li>
      ))}
    </ul>
  );
}
