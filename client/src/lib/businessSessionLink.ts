import { TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { AppRouter } from "../../../server/routers";
import { sessionChangeStamp } from "./sessionEvents";

function requestScope(): string {
  let identity: (string | null)[] = [];
  try { identity = [sessionStorage.getItem("authOpenId"), sessionStorage.getItem("currentStoreId")]; } catch { /* Cookie checks remain authoritative. */ }
  return JSON.stringify([sessionChangeStamp(), ...identity]);
}

/** Unlike the access gate, this also guards verification responses. The check
 * runs after decoding, not only when HTTP headers arrive. No mutation is replayed. */
export const businessSessionLink: TRPCLink<AppRouter> = () => ({ op, next }) => observable(observer => {
  const scope = requestScope();
  const assert = () => { if (scope !== requestScope()) throw new DOMException("Session changed", "AbortError"); };
  const subscription = next(op).subscribe({
    next(value) { try { assert(); observer.next(value); } catch (error) { observer.error(TRPCClientError.from<AppRouter>(error as Error)); } },
    error(error) { try { assert(); observer.error(error); } catch (interruption) { observer.error(TRPCClientError.from<AppRouter>(interruption as Error)); } },
    complete() { observer.complete(); },
  });
  return () => subscription.unsubscribe();
});
