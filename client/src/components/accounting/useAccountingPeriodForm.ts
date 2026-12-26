import { financialRange } from "@shared/financialRange";
import { useState } from "react";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { businessDate } from "@shared/businessDate";

export function useAccountingPeriodForm(
  text: (ar: string, en: string) => string
) {
  const [periodStart, setPeriodStart] = useState(
    () => financialRange("month").startDate
  );
  const [periodEnd, setPeriodEnd] = useState(() => businessDate());
  const [closingNotes, setClosingNotes] = useState("");
  useWorkspaceLeaveGuard(
    Boolean(closingNotes.trim()),
    text(
      "ملاحظات إقفال الفترة غير محفوظة. هل تريد مغادرة الصفحة؟",
      "Your period-close notes are unsaved. Leave this page?"
    )
  );
  return {
    periodStart,
    setPeriodStart,
    periodEnd,
    setPeriodEnd,
    closingNotes,
    setClosingNotes,
  };
}
