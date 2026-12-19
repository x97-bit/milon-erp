import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { ADMIN_SESSION_FAILURE_EVENT, sessionChangeStamp, sessionFailureFromError, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { clearSupportDraftMemory, verifySupportDraftAccount } from "@/lib/supportDraftMemory";

type Verification = ReturnType<typeof verifySupportDraftAccount>;
export function useSupportDraftAccount() {
  const { client } = trpc.useUtils();
  const [verified, setVerified] = useState<Verification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let controller: AbortController | undefined;
    const verify = async () => {
      const current = ++generation;
      controller?.abort();
      controller = new AbortController();
      const requestController = controller;
      const signal = requestController.signal;
      const stamp = sessionChangeStamp();
      setVerified(null);
      setError(null);
      const timer = setTimeout(() => requestController.abort(), 15_000);
      try {
        const identity = await client.users.me.query(undefined, { signal });
        if (disposed || current !== generation || stamp !== sessionChangeStamp()) return;
        if (!identity?.openId || !identity.storeId || !identity.role) {
          clearSupportDraftMemory();
          throw new Error("تعذر تأكيد هوية مدير الدعم / Support admin identity not confirmed");
        }
        setVerified(verifySupportDraftAccount(identity));
      } catch (cause) {
        if (disposed || current !== generation || stamp !== sessionChangeStamp()) return;
        const failure = sessionFailureFromError(cause);
        if (failure === "unauthenticated" || failure === "restricted") clearSupportDraftMemory();
        setError(cause instanceof Error ? cause.message : "تعذر التحقق / Verification failed");
      } finally { clearTimeout(timer); }
    };
    const onFailure = (event: Event) => {
      ++generation;
      controller?.abort();
      setVerified(null);
      const failure = (event as CustomEvent<string>).detail;
      if (failure === "unauthenticated" || failure === "restricted") clearSupportDraftMemory();
    };
    const unsubscribe = subscribeToSessionChanges(() => { clearSupportDraftMemory(); void verify(); });
    window.addEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure);
    retry.current = () => void verify();
    void verify();
    return () => { disposed = true; ++generation; controller?.abort(); unsubscribe(); window.removeEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure); };
  }, [client]);
  return { verified, error, retry: () => retry.current() };
}
