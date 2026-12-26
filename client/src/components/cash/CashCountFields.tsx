import { useDisplayCopy } from "@/lib/displayCopy";
import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { IQD_DENOMINATIONS, normalizeCashInput, parseCashInput, cashCountTotals, formatIqd, formatUsd, type CashCount } from "@/lib/cashCount";

type Props = {
  count: CashCount;
  onChange: (next: CashCount) => void;
  idPrefix: string;
  disabled?: boolean;
};

/** IQD banknote counter (or a typed total) plus a USD total. No session balance enters this component. */
export function CashCountFields({ count, onChange, idPrefix, disabled }: Props) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const result = cashCountTotals(count);
  const setMode = (mode: CashCount["mode"]) => onChange({ ...count, mode });
  const setNote = (denomination: number, value: string) =>
    onChange({
      ...count,
      notes: {
        ...count.notes,
        [String(denomination)]: normalizeCashInput(value),
      },
    });
  const modes = [
    ["notes", text("عدّ بالفئات", "Count banknotes")],
    ["total", text("إدخال المجموع", "Enter total")],
  ] as const;
  const focusMode = (event: React.KeyboardEvent<HTMLButtonElement>, mode: CashCount["mode"]) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "notes" : event.key === "End" ? "total" : mode === "notes" ? "total" : "notes";
    setMode(next);
    const group = event.currentTarget.parentElement;
    group?.querySelector<HTMLButtonElement>(`[data-count-mode="${next}"]`)?.focus();
  };
  // Translate validation for display only; the count parser and stored note stay unchanged.
  const displayError =
    result.error &&
    text(
      result.error,
      result.error.startsWith("عدد أوراق فئة ")
        ? result.error
            .replace("عدد أوراق فئة ", "Banknote quantity for ")
            .replace(" يجب أن يكون رقماً صحيحاً", " must be a whole number")
        : result.error === "المبلغ بالدينار يجب أن يكون رقماً صحيحاً بلا فواصل"
          ? "The IQD amount must be a whole number without separators"
          : result.error === "المبلغ بالدولار يجب أن يكون رقماً (حتى منزلتين عشريتين)"
            ? "The USD amount must be a number with up to two decimal places"
            : result.error === "المبلغ المعدود أكبر من المسموح"
              ? "The counted amount exceeds the allowed limit"
              : result.error
    );

  return (
    <div className="pearl-cash-count" data-testid={`${idPrefix}-count`} dir={isRtl ? "rtl" : "ltr"}>
      <div
        role="radiogroup"
        aria-label={text("طريقة عدّ الدينار", "IQD counting method")}
        aria-describedby={`${idPrefix}-count-help`}
        className="pearl-cash-count-modes"
      >
        {modes.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            data-count-mode={mode}
            aria-checked={count.mode === mode}
            tabIndex={count.mode === mode ? 0 : -1}
            disabled={disabled}
            onClick={() => setMode(mode)}
            onKeyDown={event => focusMode(event, mode)}
            className={cn("pearl-cash-count-mode", count.mode === mode && "is-selected")}
          >
            {label}
          </button>
        ))}
      </div>

      {count.mode === "notes" ? (
        <div className="pearl-cash-denominations">
          <div className="pearl-cash-denomination-row pearl-cash-denomination-heading">
            <span>{text("الفئة (IQD)", "Note (IQD)")}</span>
            <span className="pearl-cash-center">{text("عدد الأوراق", "Quantity")}</span>
            <span className="pearl-cash-end">{text("المجموع", "Subtotal")}</span>
          </div>
          <div>
            {IQD_DENOMINATIONS.map(denomination => {
              const raw = count.notes[String(denomination)] ?? "";
              const pieces = parseCashInput(raw, "IQD") ?? 0;
              const inputId = `${idPrefix}-note-${denomination}`;
              return (
                <div key={denomination} className="pearl-cash-denomination-row">
                  <label htmlFor={inputId} className="pearl-cash-note-value">
                    <bdi dir="ltr">{denomination.toLocaleString("en-US")}</bdi>
                  </label>
                  <Input
                    id={inputId}
                    inputMode="numeric"
                    autoComplete="off"
                    value={raw}
                    disabled={disabled}
                    onChange={event => setNote(denomination, event.target.value)}
                    placeholder="0"
                    aria-label={text(
                      uiCopy`عدد أوراق فئة ${denomination.toLocaleString("en-US")} دينار`,
                      `Quantity of ${denomination.toLocaleString("en-US")} IQD banknotes`
                    )}
                    aria-describedby={`${idPrefix}-count-help${displayError ? ` ${idPrefix}-count-error` : ""}`}
                    aria-invalid={Boolean(result.error && result.error.startsWith(`عدد أوراق فئة ${denomination.toLocaleString("en-US")}`))}
                    className="pearl-cash-quantity"
                    dir="ltr"
                  />
                  <span className="pearl-cash-end pearl-cash-muted">
                    <bdi dir="ltr">{pieces > 0 ? (denomination * pieces).toLocaleString("en-US") : "—"}</bdi>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="pearl-cash-field">
          <label htmlFor={`${idPrefix}-total-iqd`}>
            {text("المبلغ المعدود بالدينار (IQD)", "Counted amount in Iraqi dinars (IQD)")}
          </label>
          <Input
            id={`${idPrefix}-total-iqd`}
            inputMode="numeric"
            autoComplete="off"
            value={count.totalIQD}
            disabled={disabled}
            onChange={event =>
              onChange({
                ...count,
                totalIQD: normalizeCashInput(event.target.value),
              })
            }
            placeholder="0"
            className="pearl-cash-input"
            aria-describedby={`${idPrefix}-count-help${displayError ? ` ${idPrefix}-count-error` : ""}`}
            aria-invalid={Boolean(result.error && result.error !== "المبلغ بالدولار يجب أن يكون رقماً (حتى منزلتين عشريتين)")}
            dir="ltr"
          />
        </div>
      )}

      <div className="pearl-cash-field">
        <label htmlFor={`${idPrefix}-usd`}>
          {text("المبلغ المعدود بالدولار (USD)", "Counted amount in US dollars (USD)")}
        </label>
        <Input
          id={`${idPrefix}-usd`}
          inputMode="decimal"
          autoComplete="off"
          value={count.usd}
          disabled={disabled}
          onChange={event =>
            onChange({
              ...count,
              usd: normalizeCashInput(event.target.value),
            })
          }
          placeholder="0"
          className="pearl-cash-input"
          aria-describedby={`${idPrefix}-count-help${displayError ? ` ${idPrefix}-count-error` : ""}`}
          aria-invalid={result.error === "المبلغ بالدولار يجب أن يكون رقماً (حتى منزلتين عشريتين)"}
          dir="ltr"
        />
      </div>
      <p id={`${idPrefix}-count-help`} className="pearl-cash-count-help milon-v8-muted">
        {text(
          "IQD عدد صحيح؛ USD حتى منزلتين. العملات منفصلة، دون تحويل أو مجموع مشترك.",
          "IQD: whole numbers. USD: up to two decimal places. Currencies stay separate, with no conversion or combined total."
        )}
      </p>

      <div className="pearl-cash-count-total" aria-live="polite" aria-atomic="true">
        <span>{text("المجموع المعدود", "Counted total")}</span>
        <span className="pearl-cash-count-currencies" dir="ltr">
          <bdi dir="ltr" className="milon-v8-number">{formatIqd(result.iqd)}</bdi>
          <bdi dir="ltr" className="milon-v8-number">{formatUsd(result.usd)}</bdi>
        </span>
      </div>
      {displayError ? (
        <p id={`${idPrefix}-count-error`} role="alert" className="pearl-cash-count-error milon-v8-status--danger">
          {displayError}
        </p>
      ) : null}
    </div>
  );
}
