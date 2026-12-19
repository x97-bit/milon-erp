import {
  isCanonicalCheckoutCorrectionDate,
  overlayApprovedCheckout,
} from "../shared/attendance/checkoutCorrection";

/**
 * The narrow finalization rule for this release.
 *
 * A payroll is blocked only when an accepted work-date timeline actually ends
 * in an open IN and no valid manager-approved checkout overlay closes that
 * same terminal IN. It deliberately does not infer a checkout, trust a saved
 * marker as proof, or require a particular evidence version for old payroll.
 */
export type PayrollGuardPunch = {
  id: string;
  workDate: string;
  kind: string;
  serverTime: number;
};

export type PayrollGuardCheckoutCorrection = {
  id: string;
  workDate: string;
  acceptedLastInPunchId: string;
  approvedCheckoutAt: number;
  reason: string;
  approvedByUserId: string;
  approvedAt: number;
};

export type PayrollGuardPayroll = {
  month: number;
  year: number;
  calculationSnapshot: unknown;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function periodBounds(year: number, month: number): { from: string; through: string } | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const through = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { from, through };
}

/**
 * Select the source-inspection range for a payroll: the first day of the month
 * through the earlier of month end and today. Never inspect a future date. A future payroll has no source range and therefore cannot be blocked
 * by this fresh guard.
 */
export function payrollMissingCheckoutSourceRange(input: {
  payroll: PayrollGuardPayroll;
  today: string;
}): { from: string; through: string } | null {
  const bounds = periodBounds(input.payroll.year, input.payroll.month);
  if (!bounds || !isCanonicalCheckoutCorrectionDate(input.today)) return null;
  if (input.today < bounds.from) return null;

  // The whole non-future month is always inspected. A cutoff stored in the draft's
  // evidence describes what the draft looked at when it was built; it is never
  // proof that a later open check-in was resolved, so it must not narrow this range.
  const through = bounds.through < input.today ? bounds.through : input.today;
  return { from: bounds.from, through };
}

function acceptedTimeline(punches: PayrollGuardPunch[]): PayrollGuardPunch[] {
  return punches
    .filter((punch): punch is PayrollGuardPunch & { kind: "in" | "out" } =>
      (punch.kind === "in" || punch.kind === "out") &&
      typeof punch.id === "string" &&
      Number.isFinite(punch.serverTime)
    )
    .slice()
    .sort((left, right) => left.serverTime - right.serverTime || left.id.localeCompare(right.id));
}

/**
 * Return only actual open terminal-IN work dates. A correction closes a date
 * only when the shared overlay validator can apply it to that exact final
 * accepted IN; a marker row on its own is never enough.
 */
export function unresolvedPayrollMissingCheckoutDates(input: {
  punches: PayrollGuardPunch[];
  corrections: PayrollGuardCheckoutCorrection[];
}): string[] {
  const punchesByDate = new Map<string, PayrollGuardPunch[]>();
  for (const punch of input.punches) {
    if (!isCanonicalCheckoutCorrectionDate(punch.workDate)) continue;
    const rows = punchesByDate.get(punch.workDate) || [];
    rows.push(punch);
    punchesByDate.set(punch.workDate, rows);
  }
  const correctionsByDate = new Map<string, PayrollGuardCheckoutCorrection[]>();
  for (const correction of input.corrections) {
    if (!isCanonicalCheckoutCorrectionDate(correction.workDate)) continue;
    const rows = correctionsByDate.get(correction.workDate) || [];
    rows.push(correction);
    correctionsByDate.set(correction.workDate, rows);
  }

  const unresolved: string[] = [];
  for (const [workDate, datePunches] of [...punchesByDate.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const rawTimeline = acceptedTimeline(datePunches);
    if (rawTimeline.at(-1)?.kind !== "in") continue;

    const correctionClosesTerminalIn = (correctionsByDate.get(workDate) || []).some(correction =>
      overlayApprovedCheckout({
        rawAcceptedPunches: rawTimeline,
        correction,
      }).state === "applied"
    );
    if (!correctionClosesTerminalIn) unresolved.push(workDate);
  }
  return unresolved;
}

export function missingCheckoutGuardMessage(dates: string[]): string {
  return `انصراف غير مسجل — يحتاج معالجة للتواريخ: ${dates.join("، ")}. لا يمكن اعتماد أو صرف المسير قبل وجود انصراف مقبول نهائي أو تصحيح إداري صالح.`;
}
