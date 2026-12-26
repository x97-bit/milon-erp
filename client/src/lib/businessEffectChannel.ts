import { sessionChangeStamp, subscribeToSessionChanges } from "./sessionEvents";

export type BusinessFreshnessScope = { user: string; store: string; revision: string };
export type BusinessEffectNotice = { version: 1; nonce: string; store: string; paths: string[] };
export interface BusinessEffectEnvironment {
  scope: () => BusinessFreshnessScope | null;
  canRefetch: () => boolean;
  session: (listener: () => void) => () => void;
  publish: (notice: BusinessEffectNotice) => void;
  subscribe: (listener: (notice: BusinessEffectNotice) => void) => () => void;
  dispose: () => void;
}
export const BUSINESS_EFFECT_CHANNEL = "milon:business-effects:v3";
export const BUSINESS_EFFECT_STORAGE_KEY = "milon:business-effects:v3";

export function businessScopeKey(scope: BusinessFreshnessScope | null): string | null {
  return scope ? JSON.stringify([scope.user, scope.store, scope.revision]) : null;
}
export function readBusinessFreshnessScope(): BusinessFreshnessScope | null {
  try {
    const user = sessionStorage.getItem("authOpenId"), store = sessionStorage.getItem("currentStoreId");
    return user && store ? { user, store, revision: sessionChangeStamp() } : null;
  } catch { return null; }
}
export function isBusinessEffectNotice(value: unknown): value is BusinessEffectNotice {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const notice = value as Partial<BusinessEffectNotice>;
  return notice.version === 1 && typeof notice.nonce === "string" && notice.nonce.length > 0 && notice.nonce.length <= 128 &&
    typeof notice.store === "string" && notice.store.length > 0 && notice.store.length <= 128 &&
    Array.isArray(notice.paths) && notice.paths.length > 0 && notice.paths.length <= 64 &&
    notice.paths.every(path => typeof path === "string" && path.length <= 160 && /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/.test(path));
}

/** Same-origin read hints only: no query data, credentials, personal identity,
 * financial input, operation id or draft is broadcast. Never an authorization channel. */
export function createBrowserBusinessEffectEnvironment(canRefetch: () => boolean): BusinessEffectEnvironment | undefined {
  if (typeof window === "undefined" || typeof document === "undefined") return undefined;
  let channel: BroadcastChannel | undefined;
  try { if (typeof BroadcastChannel !== "undefined") channel = new BroadcastChannel(BUSINESS_EFFECT_CHANNEL); } catch { /* Storage fallback below. */ }
  const listeners = new Set<(notice: BusinessEffectNotice) => void>();
  const deliver = (value: unknown) => { if (isBusinessEffectNotice(value)) for (const listener of listeners) listener(value); };
  const onMessage = (event: MessageEvent) => deliver(event.data);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== BUSINESS_EFFECT_STORAGE_KEY || !event.newValue || event.newValue.length > 12000) return;
    try { deliver(JSON.parse(event.newValue)); } catch { /* Untrusted/malformed hint. */ }
  };
  channel?.addEventListener("message", onMessage);
  window.addEventListener("storage", onStorage);
  return {
    scope: readBusinessFreshnessScope,
    canRefetch: () => document.visibilityState === "visible" && navigator.onLine !== false && canRefetch(),
    session: subscribeToSessionChanges,
    publish: notice => {
      if (channel) { try { channel.postMessage(notice); } catch { /* Fall back without failing the committed write. */ } }
      // Some tabs may not support the channel. The receiver deduplicates the
      // shared nonce when both transports deliver the same hint.
      try { localStorage.setItem(BUSINESS_EFFECT_STORAGE_KEY, JSON.stringify(notice)); localStorage.removeItem(BUSINESS_EFFECT_STORAGE_KEY); } catch { /* Polling remains the independent-client fallback. */ }
    },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose: () => {
      listeners.clear();
      channel?.removeEventListener("message", onMessage);
      channel?.close();
      window.removeEventListener("storage", onStorage);
    },
  };
}
