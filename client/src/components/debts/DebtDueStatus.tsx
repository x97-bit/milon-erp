import * as React from "react";
import { debtDueDay } from "./DebtAgingModel";
import { useDebtAgingLocale } from "./DebtAgingReport";

export type DebtDueState = "no_due" | "today" | "overdue" | "future" | "paid";
type DueRow = { dueDate?: unknown; status?: string | null };

/** Presentation only: never infer a payment or invent a missing due date. */
export function debtDueState(row: DueRow, today: string): DebtDueState {
  if (row.status === "paid") return "paid";
  const due = debtDueDay(row.dueDate);
  if (!due) return "no_due";
  return due < today ? "overdue" : due === today ? "today" : "future";
}

export function DebtDueStatus({ row, today }: { row: DueRow; today: string }) {
  const { copy } = useDebtAgingLocale();
  const state = debtDueState(row, today);
  const labels: Record<DebtDueState, string> = {
    no_due: copy("بلا موعد استحقاق", "No due date", "بێ بەرواری شایستەبوون"),
    today: copy("يستحق اليوم", "Due today", "ئەمڕۆ شایستەیە"),
    overdue: copy("متأخر", "Overdue", "دواخراو"),
    future: copy("لم يستحق بعد", "Not yet due", "هێشتا شایستە نەبووە"),
    paid: copy("مسدد", "Settled", "دراوەتەوە"),
  };
  const color = state === "overdue" ? "milon-v8-status--danger"
    : state === "today" ? "milon-v8-status--warning"
    : state === "paid" ? "milon-v8-status--success" : "milon-v8-status--neutral";
  const due = debtDueDay(row.dueDate);
  return (
    <span className={`counter-status inline-flex max-w-full flex-wrap gap-1 border text-xs ${color}`} data-debt-due={state}>
      <span>{labels[state]}</span>
      {due && state !== "paid" && <time dateTime={due} dir="ltr">{due}</time>}
    </span>
  );
}
