import { useEffect, useMemo, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import {
  RENEWAL_REQUESTS_CLIENT,
  useRenewalRequestsFeature,
} from "@/hooks/useRenewalRequestsFeature";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  sessionChangeStamp,
  subscribeToSessionChanges,
} from "@/lib/sessionEvents";
import type { OperatorRole } from "@shared/renewalRequests";
import { OperatorWorkspace } from "./OperatorWorkspace";
import type { OperatorApi } from "./operatorSupport";

/** OFF never mounts the capability, identity or request-data hooks. */
export function OperatorRenewals({ role }: { role: OperatorRole }) {
  return RENEWAL_REQUESTS_CLIENT ? (
    <OperatorIdentityBoundary role={role} />
  ) : null;
}

type Verification = {
  identity: string;
  role: OperatorRole;
  stamp: string;
  generation: number;
};
function OperatorIdentityBoundary({ role }: { role: OperatorRole }) {
  const { client } = trpc.useUtils();
  const { text } = useWorkspaceLanguage();
  const [verified, setVerified] = useState<Verification | null>(null);
  const [state, setState] = useState<"pending" | "denied" | "error">("pending");
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      controller?.abort();
      if (timer) clearTimeout(timer);
    };
    const suspend = () => {
      ++generation;
      stop();
      setVerified(null);
      setState("pending");
    };
    const verify = async () => {
      const current = ++generation;
      stop();
      setVerified(null);
      setState("pending");
      const stamp = sessionChangeStamp();
      controller = new AbortController();
      const signal = controller.signal;
      const isCurrent = () =>
        !disposed && generation === current && stamp === sessionChangeStamp();
      timer = setTimeout(() => {
        if (!isCurrent()) return;
        ++generation;
        controller?.abort();
        setState("error");
      }, 15_000);
      try {
        const account =
          role === "admin"
            ? await client.users.me.query(undefined, { signal })
            : await client.agent.me.query(undefined, { signal });
        if (!isCurrent()) return;
        if (timer) clearTimeout(timer);
        const identity =
          role === "admin"
            ? account &&
              "role" in account &&
              account.role === "admin" &&
              "openId" in account
              ? account.openId
              : null
            : account &&
                "isActive" in account &&
                account.isActive &&
                "id" in account
              ? account.id
              : null;
        if (!identity) {
          setState("denied");
          return;
        }
        setVerified({
          identity: `${role}:${identity}`,
          role,
          stamp,
          generation: current,
        });
      } catch {
        if (!isCurrent()) return;
        if (timer) clearTimeout(timer);
        setState("error");
      }
    };
    retry.current = () => void verify();
    const onVisible = () =>
      document.visibilityState === "hidden" ? suspend() : void verify();
    const onFocus = () => {
      if (document.visibilityState !== "hidden") void verify();
    };
    const unsubscribe = subscribeToSessionChanges(() => void verify());
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    window.addEventListener("pagehide", suspend);
    document.addEventListener("visibilitychange", onVisible);
    void verify();
    return () => {
      disposed = true;
      stop();
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      window.removeEventListener("pagehide", suspend);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, role]);
  if (
    verified &&
    verified.role === role &&
    verified.stamp === sessionChangeStamp()
  ) {
    return (
      <OperatorCapability
        key={`${verified.identity}:${verified.generation}`}
        role={role}
        identity={verified.identity}
      />
    );
  }
  return (
    <section
      className="milon-v8-panel my-4 rounded-xl border border-border p-4"
      data-testid="operator-verification"
    >
      <p role={state === "pending" ? "status" : "alert"}>
        {state === "pending"
          ? text(
              "جارٍ التحقق من حساب الطلبات…",
              "Verifying the request account…",
            )
          : state === "denied"
            ? text(
                "طلبات التجديد غير متاحة لهذا الحساب.",
                "Renewal requests are unavailable for this account.",
              )
            : text(
                "تعذر التحقق من حساب الطلبات. بقية الصفحة مستقلة.",
                "Unable to verify the request account. The rest of this page is independent.",
              )}
      </p>
      {state !== "pending" && (
        <button
          type="button"
          className="counter-action-secondary mt-3 min-h-11 px-4"
          onClick={() => retry.current()}
        >
          {text("إعادة التحقق", "Verify again")}
        </button>
      )}
    </section>
  );
}

function OperatorCapability({
  role,
  identity,
}: {
  role: OperatorRole;
  identity: string;
}) {
  // Parent-owned server capability hook. It is mounted only after live identity verification.
  const enabled = useRenewalRequestsFeature();
  const { client } = trpc.useUtils();
  const api = useMemo<OperatorApi>(
    () =>
      role === "admin"
        ? {
            queue: (filter, signal) =>
              client.renewals.queue.query(filter, { signal }),
            detail: (id, signal) =>
              client.renewals.detail.query({ id }, { signal }),
            decide: (decision) => client.renewals.decide.mutate(decision),
          }
        : {
            queue: (filter, signal) =>
              client.agent.renewalQueue.query(filter, { signal }),
            detail: (id, signal) =>
              client.agent.renewalDetail.query({ id }, { signal }),
            decide: (decision) => client.agent.renewalDecide.mutate(decision),
          },
    [client, role],
  );
  return enabled ? (
    <OperatorIsolatedWorkspace role={role} identity={identity} api={api} />
  ) : null;
}

function OperatorIsolatedWorkspace({
  role,
  identity,
  api,
}: {
  role: OperatorRole;
  identity: string;
  api: OperatorApi;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            staleTime: 0,
            refetchOnWindowFocus: false,
            gcTime: 0,
          },
          mutations: { retry: false },
        },
      }),
  );
  useEffect(
    () => () => {
      void queryClient.cancelQueries();
      queryClient.clear();
    },
    [queryClient],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <OperatorWorkspace
        key={identity}
        role={role}
        identity={identity}
        api={api}
      />
    </QueryClientProvider>
  );
}
