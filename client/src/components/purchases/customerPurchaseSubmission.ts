/** Customer-purchase submission only. No network, receipt store, or financial
 * arithmetic: operation identity/recovery remains the central client link. */
export type CustomerPurchaseSubmissionState =
  | { phase: "editing" }
  | { phase: "submitting" }
  | { phase: "uncertain" }
  | { phase: "committed"; refresh: "pending" | "fresh" | "failed" }
  | { phase: "failed" };
export type CustomerPurchaseSubmissionEvent =
  | { type: "submit" } | { type: "rejected" } | { type: "unknown" }
  | { type: "committed" } | { type: "refresh"; ok: boolean } | { type: "another" };

export function customerPurchaseSubmissionTransition(state: CustomerPurchaseSubmissionState, event: CustomerPurchaseSubmissionEvent): CustomerPurchaseSubmissionState {
  switch (event.type) {
    case "submit": return state.phase === "editing" || state.phase === "failed" ? { phase: "submitting" } : state;
    case "rejected": return state.phase === "submitting" ? { phase: "failed" } : state;
    case "unknown": return state.phase === "submitting" ? { phase: "uncertain" } : state;
    case "committed": return state.phase === "submitting" ? { phase: "committed", refresh: "pending" } : state;
    case "refresh": return state.phase === "committed" ? { phase: "committed", refresh: event.ok ? "fresh" : "failed" } : state;
    case "another": return state.phase === "committed" || state.phase === "failed" ? { phase: "editing" } : state;
  }
}

/** Synchronous latch also covers async photo encoding before mutateAsync starts. */
export class CustomerPurchaseSubmission {
  state: CustomerPurchaseSubmissionState = { phase: "editing" };
  constructor(private readonly changed: (state: CustomerPurchaseSubmissionState) => void = () => {}) {}
  send(event: CustomerPurchaseSubmissionEvent): boolean {
    const next = customerPurchaseSubmissionTransition(this.state, event);
    if (next === this.state) return false;
    this.state = next;
    this.changed(next);
    return true;
  }
}

export function isDefinitePurchaseRejection(error: unknown): boolean {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return typeof code === "string" && ["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED", "CONFLICT", "PAYLOAD_TOO_LARGE", "UNPROCESSABLE_CONTENT"].includes(code);
}

/** Called AFTER a confirmed commit, never inside the write rejection boundary. */
export async function refreshCommittedCustomerPurchase(refresh: () => unknown | Promise<unknown>): Promise<boolean> {
  try { await refresh(); return true; } catch { return false; }
}
