import { TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { AppRouter } from "../../../server/routers";
import { sessionChangeStamp } from "./sessionEvents";

export const READ_CONNECTION_LOST = "milon:read-connection-lost";
const INTERRUPTED = "Store access verification interrupted";
const VERIFICATION_PATHS = new Set(["users.me", "users.checkSubscription", "permissions.get", "users.logout"]);
const OWNER_REQUEST_PATHS = new Set(["renewals.mine", "renewals.submit", "renewals.reply"]);
type Lease = { active: boolean; deadline: number | null; expiredOwner: boolean };
const leases = new Set<Lease>();
let revision = 0;

/** A client-side interlock only. The cookie and server remain authoritative. */
export function acquireStoreAccessGate() {
  const lease: Lease = { active: false, deadline: null, expiredOwner: false };
  leases.add(lease);
  revision += 1;
  return {
    close() { lease.active = false; lease.expiredOwner = false; revision += 1; },
    expiredOwnerOnly() { lease.active = false; lease.expiredOwner = true; lease.deadline = null; revision += 1; },
    open(deadline: number | null) { lease.deadline = deadline; lease.active = true; lease.expiredOwner = false; },
    release() { leases.delete(lease); revision += 1; },
  };
}
function interrupted() { return new DOMException(INTERRUPTED, "AbortError"); }
export function isStoreAccessInterrupted(error: unknown): boolean {
  const value = error as { message?: string; cause?: unknown } | null;
  return value?.message === INTERRUPTED || (value?.cause != null && value.cause !== error && isStoreAccessInterrupted(value.cause));
}

/** Capture once per operation, so neither a late response nor a 419 retry can cross a lock. */
export function storeAccessTicket(path: string): () => void {
  const verification = VERIFICATION_PATHS.has(path);
  const started = revision;
  const stamp = sessionChangeStamp();
  const assert = () => {
    if (verification) return;
    if (started !== revision || stamp !== sessionChangeStamp()) throw interrupted();
    const ownerOperation = OWNER_REQUEST_PATHS.has(path);
    if (ownerOperation && leases.size === 0) throw interrupted();
    for (const lease of leases) {
      if (lease.expiredOwner && (ownerOperation || path === "renewals.enabled")) continue;
      if (ownerOperation || !lease.active || (lease.deadline !== null && lease.deadline <= Date.now())) throw interrupted();
    }
  };
  assert();
  return assert;
}

/** Validate after tRPC has decoded the body too, before query/mutation callbacks. */
export const storeAccessLink: TRPCLink<AppRouter> = () => ({ op, next }) => observable(observer => {
  let assert: () => void;
  try { assert = storeAccessTicket(op.path); } catch (error) { observer.error(TRPCClientError.from<AppRouter>(error as Error)); return; }
  const subscription = next(op).subscribe({
    next(value) { try { assert(); observer.next(value); } catch (error) { observer.error(TRPCClientError.from<AppRouter>(error as Error)); } },
    error(error) { try { assert(); observer.error(error); } catch (interruption) { observer.error(TRPCClientError.from<AppRouter>(interruption as Error)); } },
    complete() { observer.complete(); },
  });
  return () => subscription.unsubscribe();
});

function guardedResponse(response: Response, assert: () => void): Response {
  return new Proxy(response, {
    get(target, property) {
      if (property === "clone") return () => guardedResponse(target.clone(), assert);
      const value = Reflect.get(target, property, target);
      if (["json", "text", "blob", "arrayBuffer", "formData", "bytes"].includes(String(property)) && typeof value === "function") {
        return async (...args: unknown[]) => { assert(); const result = await value.apply(target, args); assert(); return result; };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Also cover existing native store API calls (e.g. image uploads), without changing forms. */
export function installStoreAccessFetchGuard() {
  const original = globalThis.fetch;
  const csrfRetries = new Map<string, { body: BodyInit | null | undefined; assert: () => void; expires: number }>();
  globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return original(input, options);
    const path = url.pathname.startsWith("/api/trpc/") ? decodeURIComponent(url.pathname.slice("/api/trpc/".length)) : url.pathname;
    const nativeWrite = !url.pathname.startsWith("/api/trpc/") && !["GET", "HEAD"].includes((options?.method || (input instanceof Request ? input.method : "GET")).toUpperCase());
    // Native uploads already retry 419 once outside this wrapper. Preserve that
    // first attempt's ticket, rather than interpreting a retry as a new write.
    const retry = csrfRetries.get(url.href);
    if (nativeWrite && retry) {
      csrfRetries.delete(url.href);
      if (retry.expires > Date.now() && retry.body === options?.body) retry.assert();
    }
    const assert = storeAccessTicket(path);
    // Never turn a failed write into a retry or a business denial into an outage.
    // Verification calls have their own generation-aware failure screens.
    const method = (options?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const signal = options?.signal ?? (input instanceof Request ? input.signal : undefined);
    const read = method === "GET" && url.pathname.startsWith("/api/trpc/") && !VERIFICATION_PATHS.has(path);
    let response: Response;
    try { response = await original(input, options); }
    catch (error) {
      assert();
      if (read && !signal?.aborted && error instanceof TypeError) window.dispatchEvent(new Event(READ_CONNECTION_LOST));
      throw error;
    }
    assert();
    if (read && !signal?.aborted && [502, 503, 504].includes(response.status)) {
      window.dispatchEvent(new Event(READ_CONNECTION_LOST));
      assert();
    }
    if (nativeWrite && response.status === 419) csrfRetries.set(url.href, { body: options?.body, assert, expires: Date.now() + 15_000 });
    return guardedResponse(response, assert);
  };
  return () => { globalThis.fetch = original; };
}
