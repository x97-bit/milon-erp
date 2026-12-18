import { AccessSkeleton, ConnectionLost } from "./AccessPlaceholder";
import { READ_CONNECTION_LOST } from "@/lib/storeAccessGate";
import { useDisplayCopy } from "@/lib/displayCopy";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { RefreshCw, ShieldX } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { clearTabSession, cancelAndClearSessionQueryCache } from "@/lib/sessionQueryCache";
import {
  ACCOUNT_SWITCH_LOGIN,
  ADMIN_SESSION_FAILURE_EVENT,
  sessionChangeStamp,
  sessionFailureFromError,
  subscribeToSessionChanges,
  type AdminSessionFailure,
} from "@/lib/sessionEvents";

interface SuperAdminRouteProps {
  children: ReactNode;
}

type Access = "disconnected" | "pending" | "allowed" | "restricted" | "unauthenticated" | "unavailable";
type Verification = { access: Access; path: string; generation: number };

/** The whole admin shell (including its queries) must be inside this boundary. */
export function SuperAdminRoute({ children }: SuperAdminRouteProps) {
  const uiCopy = useDisplayCopy();
  const [location] = useLocation();
  const queryClient = useQueryClient();
  const { client } = trpc.useUtils();
  const [verification, setVerification] = useState<Verification>({ access: "pending", path: location, generation: 0 });
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const stopRequest = () => {
      controller?.abort();
      if (timeout) clearTimeout(timeout);
    };
    const deny = (access: Access) => {
      generation += 1;
      stopRequest();
      clearTabSession();
      setVerification({ access, path: location, generation });
      void cancelAndClearSessionQueryCache(queryClient);
    };
    const disconnect = () => deny("disconnected");
    let pendingGeneration: number | undefined;
    const verify = async () => {
      if (navigator.onLine === false) return disconnect();
      const requestGeneration = ++generation;
      pendingGeneration = requestGeneration;
      stopRequest();
      controller = new AbortController();
      const signal = controller.signal;
      const stamp = sessionChangeStamp();
      const isCurrent = () => !disposed && requestGeneration === generation && stamp === sessionChangeStamp();
      setVerification({ access: "pending", path: location, generation });
      // All keys are identity-independent today. Discard both query and mutation
      // caches before mounting anything for a newly confirmed cookie identity.
      await cancelAndClearSessionQueryCache(queryClient);
      if (!isCurrent()) return;
      timeout = setTimeout(() => {
        if (!isCurrent()) return;
        generation += 1;
        controller?.abort();
        setVerification({ access: "unavailable", path: location, generation });
      }, 15_000);
      try {
        // A direct tRPC client request deliberately bypasses React Query's global
        // five-minute cache. main.tsx also uses HTTP no-store for this endpoint.
        const account = await client.users.me.query(undefined, { signal });
        if (!isCurrent()) return;
        clearTimeout(timeout);
        if (!account?.openId || !account.role) throw new Error("Invalid session response");
        // UI hints only; these values never authorize the admin boundary. Update
        // them from this server response so returning to the store cannot bounce
        // back here using an obsolete locally remembered admin role.
        clearTabSession();
        try {
          const hints = {
            isAuthenticated: "true",
            authOpenId: account.openId,
            authUser: account.username || "",
            authRole: account.role,
            authDisplayName: account.displayName || account.username || "",
            authStoreName: account.storeName || "",
            authLogoUrl: account.logoUrl || "",
            currentStoreId: account.storeId,
            currentStoreName: account.storeName || "",
          };
          Object.entries(hints).forEach(([key, value]) => sessionStorage.setItem(key, value));
        } catch { /* The live server decision still works with storage disabled. */ }
        setVerification({ access: account.role === "admin" || account.platformOwner === true ? "allowed" : "restricted", path: location, generation });
      } catch (error) {
        if (!isCurrent()) return;
        clearTimeout(timeout);
        const failure = sessionFailureFromError(error);
        if (failure) clearTabSession();
        setVerification({ access: failure || "unavailable", path: location, generation });
      } finally {
        if (pendingGeneration === requestGeneration) pendingGeneration = undefined;
      }
    };
    retry.current = () => void verify();
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
      else deny("pending"); // No old protected tree survives a background handoff.
    };
    const onPageHide = () => deny("pending");
    const onFocus = () => { if (document.visibilityState !== "hidden" && pendingGeneration !== generation) void verify(); };
    const onFailure = (event: Event) => {
      // Do not auto-remount/refetch a refused child: that creates redirect/retry
      // loops if the cookie changed or a particular admin query is forbidden.
      const failure = (event as CustomEvent<AdminSessionFailure>).detail;
      if (failure === "unauthenticated" || failure === "restricted" || failure === "unavailable") deny(failure);
    };
    const unsubscribe = subscribeToSessionChanges(() => void verify());
    window.addEventListener("offline", disconnect);
    window.addEventListener(READ_CONNECTION_LOST, disconnect);
    window.addEventListener("online", onFocus);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure);
    void verify();
    return () => {
      disposed = true;
      stopRequest();
      unsubscribe();
      window.removeEventListener("offline", disconnect);
      window.removeEventListener(READ_CONNECTION_LOST, disconnect);
      window.removeEventListener("online", onFocus);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure);
    };
  }, [client, location, queryClient]);

  // A route transition is closed synchronously, before the new child's effects
  // can run; the effect above must verify the cookie for that destination first.
  const access = verification.path === location ? verification.access : "pending";
  if (access === "allowed") return <Fragment key={verification.generation}>{children}</Fragment>;

  if (access === "disconnected") return <ConnectionLost retry={() => retry.current()} />;
  if (access === "pending") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" role="status" aria-live="polite" aria-busy="true">
        <div className="flex w-full max-w-md flex-col items-center gap-4 p-5">
          <AccessSkeleton />
          <div className="w-10 h-10 border-3 border-primary/30 border-t-primary rounded-full animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span className="text-muted-foreground text-sm">{uiCopy("جاري التحقق من الجلسة...")}</span>
        </div>
      </div>
    );
  }

  const unavailable = access === "unavailable";
  const unauthenticated = access === "unauthenticated";
  const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-5" dir="rtl">
      <section className={`text-center p-8 bg-card rounded-2xl border max-w-md ${unavailable ? "border-border" : "border-destructive/20"}`} role="alert" aria-labelledby="admin-session-title">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-muted flex items-center justify-center" aria-hidden="true">
          <ShieldX className="w-8 h-8 text-muted-foreground" />
        </div>
        <h1 id="admin-session-title" className="text-xl font-bold text-foreground mb-2">
          {unavailable ? uiCopy("تعذر التحقق من الجلسة") : unauthenticated ? uiCopy("يرجى تسجيل الدخول مجدداً") : uiCopy("غير مصرح بالوصول")}
        </h1>
        <p className="text-muted-foreground mb-4">
          {unavailable
            ? uiCopy("لم نتمكن من تأكيد الجلسة. تحقق من الاتصال وأعد المحاولة؛ لم يتم تحديد صلاحيات حسابك.")
            : unauthenticated
              ? uiCopy("انتهت الجلسة أو لم تعد صالحة. سجّل الدخول لمتابعة العمل.")
              : uiCopy("هذه الصفحة مخصصة لمدير النظام فقط. يمكنك تسجيل الدخول بحساب آخر أو العودة إلى مساحة عمل المتجر.")}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => retry.current()} className={`${buttonClass} bg-primary hover:bg-primary/90 text-primary-foreground`}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />{uiCopy("إعادة المحاولة")}</button>
          <Link href={ACCOUNT_SWITCH_LOGIN} onClick={() => {
            // Local navigation, not logout: never revoke a newer other-tab cookie
            // session or delete that tab's remembered-account storage.
            clearTabSession();
            void cancelAndClearSessionQueryCache(queryClient);
          }} className={`${buttonClass} border border-border hover:bg-muted text-foreground`}>
            {unauthenticated ? uiCopy("تسجيل الدخول") : uiCopy("تسجيل الدخول بحساب آخر")}
          </Link>
          {access === "restricted" && <Link href="/dashboard" className={`${buttonClass} text-foreground hover:bg-muted`}>{uiCopy("العودة للرئيسية")}</Link>}
        </div>
      </section>
    </main>
  );
}
