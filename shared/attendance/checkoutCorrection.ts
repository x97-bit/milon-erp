import { addDays, HHMM_RE, zonedToUtc } from "./engine/time";

/** This overlay is never persisted as an accepted biometric punch. */
export type ApprovedCheckoutOverlay = {
  id: string;
  workDate: string;
  acceptedLastInPunchId: string;
  approvedCheckoutAt: number;
  /** Immutable manager explanation carried as safe report/projection metadata. */
  reason: string;
  approvedByUserId: string;
  approvedAt: number;
};

export type RawAcceptedPunchForCorrection = {
  id: string;
  kind: string;
  serverTime: number;
  workDate: string;
};

/**
 * Dawam's immutable engine pairs the first IN with the latest OUT. In a raw sequence such as
 * IN 09:00 / OUT 12:00 / IN 13:00, that historical break OUT would otherwise look like a final
 * checkout. Present no OUT to computeDay only while the actual terminal raw event is IN. This
 * is a pure computation adapter, never a punch mutation. A valid approved overlay uses the full
 * raw sequence plus its synthetic OUT, so historical breaks still count in worked-time gaps.
 */
export function enginePunchInputForRawTerminalState(rawPunches: RawAcceptedPunchForCorrection[]): Array<{ kind: "in" | "out"; time: number }> {
  const raw = rawPunches
    .filter((p): p is RawAcceptedPunchForCorrection & { kind: "in" | "out" } => (p.kind === "in" || p.kind === "out") && Number.isFinite(p.serverTime))
    .slice()
    .sort((a, b) => a.serverTime - b.serverTime || a.id.localeCompare(b.id));
  const terminalIsOpenIn = raw[raw.length - 1]?.kind === "in";
  return raw
    .filter(p => !terminalIsOpenIn || p.kind !== "out")
    .map(p => ({ kind: p.kind, time: p.serverTime }));
}

export type CheckoutOverlayResult =
  | { state: "none"; punchInput: Array<{ kind: "in" | "out"; time: number }> }
  | { state: "applied"; correction: ApprovedCheckoutOverlay; punchInput: Array<{ kind: "in" | "out"; time: number }> }
  | { state: "suppressed_anchor_missing" | "suppressed_raw_out" | "suppressed_anchor_not_final" | "suppressed_invalid_time"; correction: ApprovedCheckoutOverlay; punchInput: Array<{ kind: "in" | "out"; time: number }> };

export const CHECKOUT_CORRECTION_REASON_MAX = 1000;

/** Strict real calendar-date validation, not only a regular-expression check. */
export function isCanonicalCheckoutCorrectionDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function assertCheckoutCorrectionRequest(input: {
  date: string;
  checkOutTime: string;
  checkoutDate?: string;
  nextDay?: boolean;
  reason: string;
}): void {
  if (!isCanonicalCheckoutCorrectionDate(input.date)) throw new RangeError("Invalid work date");
  if (!HHMM_RE.test(input.checkOutTime)) throw new RangeError("Invalid checkout time");
  if (input.checkoutDate !== undefined && !isCanonicalCheckoutCorrectionDate(input.checkoutDate)) {
    throw new RangeError("Invalid checkout date");
  }
  if (input.checkoutDate !== undefined && input.nextDay !== undefined) {
    throw new RangeError("Choose checkoutDate or nextDay, not both");
  }
  const checkoutDate = input.checkoutDate ?? (input.nextDay ? addDays(input.date, 1) : input.date);
  if (checkoutDate !== input.date && checkoutDate !== addDays(input.date, 1)) {
    throw new RangeError("Checkout date must be the work date or its next calendar day");
  }
  const reason = input.reason.trim();
  if (!reason || reason.length > CHECKOUT_CORRECTION_REASON_MAX) throw new RangeError("Invalid correction reason");
}

/** Resolve the request's Baghdad local date/time to the one approved UTC instant. */
export function requestedCheckoutUtc(input: {
  date: string;
  checkOutTime: string;
  checkoutDate?: string;
  nextDay?: boolean;
  timezone: string;
}): { checkoutDate: string; checkoutAt: number } {
  const checkoutDate = input.checkoutDate ?? (input.nextDay ? addDays(input.date, 1) : input.date);
  return { checkoutDate, checkoutAt: zonedToUtc(checkoutDate, input.checkOutTime, input.timezone) };
}

/**
 * Creates computeDay input without mutating or relabelling raw punch history.
 * A raw accepted OUT after the stored anchor always wins and suppresses the
 * correction. Stale/corrupt anchors also fail closed (no synthetic out).
 */
export function overlayApprovedCheckout(params: {
  rawAcceptedPunches: RawAcceptedPunchForCorrection[];
  correction?: ApprovedCheckoutOverlay | null;
}): CheckoutOverlayResult {
  const raw = params.rawAcceptedPunches
    .filter((p): p is RawAcceptedPunchForCorrection & { kind: "in" | "out" } => (p.kind === "in" || p.kind === "out") && Number.isFinite(p.serverTime))
    .map(p => ({ ...p }))
    .sort((a, b) => a.serverTime - b.serverTime || a.id.localeCompare(b.id));
  const punchInput = raw.map(p => ({ kind: p.kind, time: p.serverTime }));
  const correction = params.correction;
  if (!correction) return { state: "none", punchInput };

  const anchor = raw.find(p => p.id === correction.acceptedLastInPunchId && p.kind === "in");
  if (!anchor) return { state: "suppressed_anchor_missing", correction, punchInput };
  // A historical mid-shift OUT is legitimate when the current final raw event is a later IN.
  // What matters is whether this exact IN remains the final accepted raw event. If a raw OUT
  // later arrives, it is authoritative and no approved overlay may override it.
  const finalRaw = raw[raw.length - 1];
  if (!finalRaw || finalRaw.id !== anchor.id || finalRaw.kind !== "in") {
    return { state: finalRaw?.kind === "out" ? "suppressed_raw_out" : "suppressed_anchor_not_final", correction, punchInput };
  }
  if (!Number.isFinite(correction.approvedCheckoutAt) || correction.approvedCheckoutAt <= anchor.serverTime) {
    return { state: "suppressed_invalid_time", correction, punchInput };
  }
  return {
    state: "applied",
    correction,
    // A new array ensures callers cannot accidentally write a synthetic event back to raw history.
    punchInput: [...punchInput, { kind: "out", time: correction.approvedCheckoutAt }],
  };
}
