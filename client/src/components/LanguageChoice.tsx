import { useId, useRef, useState, type CSSProperties } from "react";
import { Languages } from "lucide-react";
import type { Locale } from "@/contexts/WorkspaceLocale";

const choices: { value: Locale; label: string; dir: "rtl" | "ltr" }[] = [
  { value: "ar", label: "العربية", dir: "rtl" },
  { value: "en", label: "English", dir: "ltr" },
  { value: "ckb", label: "کوردی (سۆرانی)", dir: "rtl" },
];

type LanguageChoiceProps = {
  locale: Locale;
  onChange: (locale: Locale) => void | Promise<void>;
  className?: string;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
  style?: CSSProperties;
};

/** A real select uses the platform's keyboard and mobile language menu. */
export function LanguageChoice({ locale, onChange, className = "", disabled = false, label = "Language / اللغة / زمان", compact = false, style }: LanguageChoiceProps) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const selected = choices.find(choice => choice.value === locale)!;
  const change = async (next: Locale) => {
    const current = ++request.current;
    setPending(true);
    setFailed(false);
    try { await onChange(next); }
    catch { if (current === request.current) setFailed(true); }
    finally { if (current === request.current) setPending(false); }
  };
  return (
    <span className={className} data-language-choice data-locale={locale} style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "0.4rem", minHeight: 44, minWidth: 44, flexShrink: 0, ...style }}>
      <Languages size={18} strokeWidth={1.8} aria-hidden="true" />
      {!compact && <span lang={locale} dir={selected.dir} aria-hidden="true">{selected.label}</span>}
      <select
        id={id}
        value={locale}
        onChange={event => { void change(event.target.value as Locale); }}
        disabled={disabled || pending}
        aria-label={label}
        aria-busy={pending || undefined}
        aria-invalid={failed || undefined}
        aria-describedby={failed ? `${id}-error` : undefined}
        lang={locale}
        dir={selected.dir}
        title={label}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: disabled || pending ? "not-allowed" : "pointer", fontSize: 16 }}
        onFocus={event => { event.currentTarget.parentElement!.style.outline = "2px solid var(--pearl-accent, var(--public-accent, var(--milon-action, currentColor)))"; event.currentTarget.parentElement!.style.outlineOffset = "2px"; }}
        onBlur={event => { event.currentTarget.parentElement!.style.outline = ""; event.currentTarget.parentElement!.style.outlineOffset = ""; }}
      >
        {choices.map(choice => <option key={choice.value} value={choice.value} lang={choice.value} dir={choice.dir}>{choice.label}</option>)}
      </select>
      {failed && <span id={`${id}-error`} role="alert" className="sr-only">{locale === "en" ? "Could not load the language. Please try again." : "تعذّر تحميل اللغة. يرجى المحاولة مجدداً."}</span>}
    </span>
  );
}
