import { renewalStates, type OwnerRequest } from "@shared/renewalRequests";
import { SESSION_CHANGE_STORAGE_KEY, subscribeToSessionChanges } from "@/lib/sessionEvents";

export type OwnerAttempt =
  | { operation: "submit"; input: { key: string } }
  | { operation: "reply"; input: { id: string; version: number; key: string; message: string } };

const OWNER_ATTEMPT_PREFIX = "milon:owner-renewal:pending:";
let privacyCleanupInstalled = false;
function sessionNonce(): string {
  return localStorage.getItem(SESSION_CHANGE_STORAGE_KEY) || "";
}
function discardOtherOwnerAttempts(keep?: string): void {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(OWNER_ATTEMPT_PREFIX) && key !== keep) sessionStorage.removeItem(key);
    }
  } catch { /* Storage blocked: a new command also refuses to send without durable storage. */ }
}

/** Registered only after opt-in capable owner mounts. Survives a paused/unmounted
 * panel so later explicit logout/account-switch still erases private reply text.
 * Ordinary reload retains the same account's pending command for explicit retry. */
export function guardOwnerAttemptPrivacy(storageKey: string): void {
  discardOtherOwnerAttempts(storageKey);
  if (privacyCleanupInstalled) return;
  privacyCleanupInstalled = true;
  subscribeToSessionChanges(() => discardOtherOwnerAttempts());
}

export function ownerAttemptStorageKey(actorId: string, storeId: string): string {
  return `${OWNER_ATTEMPT_PREFIX}${JSON.stringify([actorId, storeId])}`;
}

/** Never retain an operator DTO or render unknown response fields. */
export function ownerRequestFromResponse(value: unknown): OwnerRequest {
  const item = value as Partial<OwnerRequest> | null;
  const iso = (date: unknown) => typeof date === "string" && Number.isFinite(new Date(date).getTime());
  if (!item || typeof item.id !== "string" || !item.id || typeof item.reference !== "string" || !item.reference ||
    !["activation", "renewal", "access"].includes(item.kind ?? "") ||
    !renewalStates.includes(item.status as OwnerRequest["status"]) ||
    !Number.isSafeInteger(item.version) || (item.version ?? -1) < 0 || !iso(item.createdAt) || !iso(item.updatedAt) ||
    !(item.publicReason === null || typeof item.publicReason === "string") || !(item.endDate === null || iso(item.endDate))) {
    throw new Error("Invalid owner renewal response");
  }
  return {
    id: item.id, reference: item.reference, kind: item.kind!, status: item.status!, version: item.version!,
    createdAt: item.createdAt!, updatedAt: item.updatedAt!, publicReason: item.publicReason!, endDate: item.endDate!,
  };
}

export function readOwnerAttempt(storageKey: string): { attempt: OwnerAttempt | null; unavailable: boolean } {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return { attempt: null, unavailable: false };
    const envelope = JSON.parse(raw) as { attempt: OwnerAttempt; sessionNonce: string };
    if (typeof envelope.sessionNonce !== "string") throw new Error("Invalid attempt scope");
    if (envelope.sessionNonce !== sessionNonce()) {
      sessionStorage.removeItem(storageKey);
      return { attempt: null, unavailable: false };
    }
    const value = envelope.attempt;
    const input = value?.input;
    if (!input || typeof input.key !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(input.key)) throw new Error("Invalid attempt");
    if (value.operation === "submit" && Object.keys(input).length === 1) return { attempt: value, unavailable: false };
    if (value.operation === "reply" && typeof value.input.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value.input.id) &&
      Number.isSafeInteger(value.input.version) && value.input.version > 0 && typeof value.input.message === "string" &&
      value.input.message.trim().length > 0 && value.input.message.length <= 2000 && Object.keys(input).length === 4) {
      return { attempt: value, unavailable: false };
    }
    throw new Error("Invalid attempt");
  } catch {
    // Do not discard a potentially committed attempt and silently generate a new key.
    return { attempt: null, unavailable: true };
  }
}

export function persistOwnerAttempt(storageKey: string, attempt: OwnerAttempt): boolean {
  try {
    const raw = JSON.stringify({ attempt, sessionNonce: sessionNonce() });
    sessionStorage.setItem(storageKey, raw);
    return sessionStorage.getItem(storageKey) === raw;
  } catch { return false; }
}

export function clearOwnerAttempt(storageKey: string, key: string): void {
  try {
    const stored = readOwnerAttempt(storageKey).attempt;
    if (stored?.input.key === key) sessionStorage.removeItem(storageKey);
  } catch { /* A retained key is safe to replay, unlike a silently replaced key. */ }
}

/** A historical activation is not an access grant, nor a reason to block the next expired period forever. */
export function ownerCanRequestNextPeriod(request: OwnerRequest, confirmedEndDate?: Date | string | null): boolean {
  if (request.status === "closed") return true;
  if (request.status !== "activated" || !request.endDate || !confirmedEndDate) return false;
  const effectEnd = new Date(request.endDate).getTime();
  const confirmedEnd = new Date(confirmedEndDate).getTime();
  return Number.isFinite(effectEnd) && Number.isFinite(confirmedEnd) &&
    effectEnd <= Date.now() && confirmedEnd <= Date.now() &&
    Math.floor(confirmedEnd / 1000) >= Math.floor(effectEnd / 1000);
}
