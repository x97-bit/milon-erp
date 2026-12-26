import { DesktopSessionBridge } from "./DesktopSessionBridge";
import { Spinner } from "@/components/ui/spinner";
import { createContext, lazy, type ReactNode, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { usePermissionLanguage } from "@/hooks/usePermissionLanguage";
import { WorkspaceLocaleProvider, useWorkspaceLanguage, readWorkspaceLocale } from "@/contexts/WorkspaceLocale";
import { clearTabSession } from "@/lib/sessionQueryCache";
import { rememberStoreReturn } from "@/lib/sessionReturn";
import { ACCOUNT_SWITCH_LOGIN, sessionChangeStamp, sessionFailureFromError, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { ConnectionLost } from "./AccessPlaceholder";
import { warmProtectedRouteCode } from "@/lib/routeWarming";
import { acquireStoreAccessGate, READ_CONNECTION_LOST } from "@/lib/storeAccessGate";
import { RetainedStoreTree } from "./RetainedStoreTree";
import { StoreAccessDisabled, isStoreAccessDisabled } from "@/components/StoreAccessDisabled";
import { SESSION_ENDED_EXPIRED, SESSION_ENDED_REASON_KEY } from "@shared/sessionExpiry";
import { RefreshCw, ShieldX } from "lucide-react";

const SubscriptionBlocked = lazy(() => import("@/pages/SubscriptionBlocked"));

type Subscription = {
  status: "active" | "expired" | "suspended" | "cancelled";
  reason: string | null;
  endDate: string | Date | null;
  storeName: string | null;
  actorId: string;
  storeId: string;
  audience: "owner" | "employee" | "platform";
  expiryOrigin: "trial" | "paid" | "unknown";
};
type VerifyResult = "inactive" | "active" | "error";
type AccessState = {
  access: "pending" | "rechecking" | "active" | "inactive" | "disabled" | "unavailable" | "permissions-unavailable" | "unauthenticated" | "platform";
  subscription?: Subscription;
  stamp: string;
  generation: number;
  requestScopePaused?: boolean;
  permissionRevision?: number;
};
const StoreAccessContext = createContext<Subscription | null>(null);

function PendingAccess() {
  const language = readWorkspaceLocale();
  const label = language === "ckb" ? "شوێنی کارەکەت ئامادە دەکرێت" : language === "ar" ? "جاري تجهيز مساحة العمل" : "Preparing your workspace";
  return <div data-launcher-route-pending className="xm-access-surface flex min-h-[100dvh] items-center justify-center" lang={language} dir={language === "en" ? "ltr" : "rtl"} role="status" aria-live="polite" aria-label={label} aria-busy="true">
    <div className="flex w-full max-w-md flex-col items-center gap-3 p-5">
      <Spinner className="xm-transit-spinner" size={80} aria-hidden="true" />
      <span className="xm-transit-caption text-sm font-semibold">{label}</span>
    </div>
  </div>;
}

function AccessFailure({ permissions = false, retry }: { permissions?: boolean; retry: () => void }) {
  const { text, isRtl } = usePermissionLanguage();
  return <div data-launcher-route-blocked className="xm-access-surface flex min-h-[100dvh] items-center justify-center p-5" dir={isRtl ? "rtl" : "ltr"}>
    <section className="xm-access-message w-full max-w-md rounded-2xl border p-7 text-center" role="alert" aria-live="assertive" aria-label={permissions ? text("تعذر التحقق من صلاحيات الوصول", "Unable to verify access permissions") : text("تعذر التحقق من الاشتراك", "Unable to verify store access")}>
      <ShieldX className="xm-access-icon mx-auto mb-4 h-7 w-7" aria-hidden="true" />
      <h2 className="text-xl font-bold">{permissions ? text("تعذر التحقق من صلاحياتك", "We couldn't verify your permissions") : text("تعذر التحقق من الاشتراك", "We couldn't verify store access")}</h2>
      <p className="xm-transit-caption mt-2 text-sm leading-6">{text("لم تُفتح هذه الصفحة حفاظاً على بيانات المتجر. تحقق من الاتصال ثم أعد المحاولة.", "This page remains closed to protect store data. Check your connection and try again.")}</p>
      <button type="button" onClick={retry} className="xm-access-retry mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold" aria-label={permissions ? text("إعادة محاولة التحقق من الصلاحيات", "Retry permission verification") : text("إعادة محاولة التحقق من الاشتراك", "Retry store access verification")}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />{text("إعادة المحاولة", "Try again")}
      </button>
    </section>
  </div>;
}

function DisabledStoreAccess({ retry }: { retry: () => void }) {
  const { language, text, isRtl } = useWorkspaceLanguage();
  const [, setLocation] = useLocation();
  return <div data-launcher-route-blocked dir={isRtl ? "rtl" : "ltr"}>
    <StoreAccessDisabled locale={language} onRetry={retry} />
    <div className="pb-6 text-center"><button type="button" onClick={() => setLocation(ACCOUNT_SWITCH_LOGIN)} className="min-h-11 rounded-xl border px-5 py-2">
      {text("تسجيل الدخول بحساب آخر", "Sign in with another account")}
    </button></div>
  </div>;
}

/** Identity + subscription boundary: nothing in the store shell mounts before a live answer. */
export function StoreAccessBoundary({ children }: { children: ReactNode }) {
  const [location, setLocation] = useLocation();
  const locationRef = useRef(location);
  locationRef.current = location;
  const queryClient = useQueryClient();
  const utils = trpc.useUtils();
  const client = utils.client;
  const [state, setState] = useState<AccessState>({ access: "pending", stamp: sessionChangeStamp(), generation: 0 });
  const [disconnected, setDisconnected] = useState(false);
  const verifyRef = useRef<() => Promise<VerifyResult>>(async () => "error");

  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: Promise<VerifyResult> | undefined;
    let lastStarted = 0;
    let confirmedIdentity: string | undefined;
    let confirmedGrants: string | undefined;
    let permissionRevision = 0;
    let confirmedDeadline: number | null = null;
    let current: AccessState = { access: "pending", stamp: sessionChangeStamp(), generation: 0 };
    const gate = acquireStoreAccessGate();
    const commit = (next: AccessState) => { current = next; setState(next); };
    const stop = () => {
      controller?.abort();
      clearTimeout(timeout);
    };
    const lock = (access: AccessState["access"] = "pending") => {
      gate.close();
      generation += 1;
      stop();
      clearTimeout(deadlineTimer);
      confirmedDeadline = null;
      inFlight = undefined;
      commit({ access, stamp: sessionChangeStamp(), generation });
    };
    const pause = () => {
      gate.close();
      generation += 1;
      stop();
      inFlight = undefined;
      const stamp = sessionChangeStamp();
      const retain = ["active", "rechecking"].includes(current.access) && current.stamp === stamp &&
        (confirmedDeadline === null || confirmedDeadline > Date.now());
      commit(retain ? { ...current, access: "rechecking", generation } : { access: "pending", stamp, generation });
    };
    // Close synchronously, detach private DOM and cancel reads only. Reopening
    // goes through the live subscription and employee permission checks below.
    const disconnect = () => {
      pause();
      setDisconnected(true);
      void queryClient.cancelQueries();
      queryClient.removeQueries();
    };
    const armDeadline = (deadline: number | null) => {
      clearTimeout(deadlineTimer);
      confirmedDeadline = deadline;
      if (deadline === null) return;
      const schedule = () => {
        if (disposed || confirmedDeadline !== deadline) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          lock(); // Hard discard even if a routine verification is unresolved.
          if (document.visibilityState !== "hidden") void verify();
        } else deadlineTimer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
      };
      schedule();
    };
    const verify = (): Promise<VerifyResult> => {
      if (navigator.onLine === false) { disconnect(); return Promise.resolve("error"); }
      if (inFlight) return inFlight;
      setDisconnected(false);
      const requestGeneration = ++generation;
      const stamp = sessionChangeStamp();
      stop();
      controller = new AbortController();
      const signal = controller.signal;
      lastStarted = Date.now();
      const isCurrent = () => !disposed && generation === requestGeneration && stamp === sessionChangeStamp();
      gate.close(); // Synchronous interlock precedes React's detached/paused tree.
      // Keep only an already confirmed same-session tree. Cold start never mounts it.
      if (current.access !== "inactive" || current.stamp !== stamp) {
        const retain = ["active", "rechecking"].includes(current.access) && current.stamp === stamp &&
          (confirmedDeadline === null || confirmedDeadline > Date.now());
        commit(retain ? { ...current, access: "rechecking", generation: requestGeneration } : { access: "pending", stamp, generation: requestGeneration });
      } else {
        // Keep Batch 1 contact/retry available, but never a prior request or owner message.
        commit({ ...current, requestScopePaused: true, generation: requestGeneration });
      }
      const set = (access: AccessState["access"], subscription?: Subscription) => {
        if (!isCurrent()) return;
        if (access !== "active") { clearTimeout(deadlineTimer); confirmedDeadline = null; }
        if ((access === "unavailable" || access === "permissions-unavailable") && current.access === "inactive" && current.stamp === stamp) return;
        commit({ access, subscription, stamp, generation: requestGeneration, permissionRevision });
      };
      let rejectTimeout!: (error: Error) => void;
      const timedOut = new Promise<never>((_resolve, reject) => { rejectTimeout = reject; });
      timeout = setTimeout(() => {
        if (!isCurrent()) return;
        rejectTimeout(new Error("Access verification timed out"));
        controller?.abort();
      }, 15_000);
      const work = async (): Promise<VerifyResult> => {
        try {
          // Direct tRPC reads bypass the identity-independent query cache. There
          // is no automatic retry; main.tsx supplies HTTP cache: no-store.
          const subscription = await Promise.race([client.users.checkSubscription.query(undefined, { signal }), timedOut]) as Subscription;
          if (!isCurrent()) return "error";
          if (!subscription?.actorId || typeof subscription.storeId !== "string" ||
            !["owner", "employee", "platform"].includes(subscription.audience) ||
            !["active", "expired", "suspended", "cancelled"].includes(subscription.status) ||
            !["trial", "paid", "unknown"].includes(subscription.expiryOrigin)) throw new Error("Invalid access response");
          // Refresh chrome hints only from the confirmed account, never from a
          // login name or persisted role. They are not authorization inputs.
          const identity = `${subscription.actorId}:${subscription.storeId}:${subscription.audience}`;
          if (confirmedIdentity && confirmedIdentity !== identity) {
            commit({ access: "pending", stamp, generation: requestGeneration });
            await queryClient.cancelQueries();
            if (!isCurrent()) return "error";
            queryClient.clear();
          }
          confirmedIdentity = identity;
          try {
            if (sessionStorage.getItem("authOpenId") !== subscription.actorId) clearTabSession();
            sessionStorage.setItem("isAuthenticated", "true");
            sessionStorage.setItem("authOpenId", subscription.actorId);
            sessionStorage.setItem("authRole", subscription.audience === "owner" ? "store_admin" : subscription.audience === "platform" ? "admin" : "user");
            sessionStorage.setItem("currentStoreId", subscription.storeId);
            sessionStorage.setItem("authStoreName", subscription.storeName || "");
            sessionStorage.setItem("currentStoreName", subscription.storeName || "");
          } catch { /* The cookie-backed decision works without storage. */ }
          utils.users.checkSubscription.setData(undefined, subscription);
          if (subscription.audience === "platform") { set("platform", subscription); return "inactive"; }
          if (subscription.status !== "active") {
            if (subscription.status === "expired" && subscription.audience === "owner") gate.expiredOwnerOnly();
            set("inactive", subscription);
            return "inactive";
          }
          const deadline = subscription.endDate ? new Date(subscription.endDate).getTime() : null;
          if (deadline !== null && (!Number.isFinite(deadline) || deadline <= Date.now())) {
            // Client/server clock skew is not a server-confirmed expiry. Stay
            // closed, with manual/lifecycle retry, rather than a zero-delay loop.
            set("unavailable");
            return "error";
          }
          if (subscription.audience === "employee") {
            try {
              const permissions = await Promise.race([client.permissions.get.query(undefined, { signal }), timedOut]);
              if (!isCurrent()) return "error";
              if (!permissions) throw new Error("Missing permissions");
              // A retained observer may still hold the pre-disconnect result.
              // A different grant set must start with a fresh tree, never that observer.
              const grants = JSON.stringify(permissions);
              if (confirmedGrants !== undefined && confirmedGrants !== grants) permissionRevision++;
              confirmedGrants = grants;
              utils.permissions.get.setData(undefined, permissions);
            } catch (error) {
              if (sessionFailureFromError(error) === "unauthenticated" || isStoreAccessDisabled(error)) throw error;
              set("permissions-unavailable", subscription);
              return "error";
            }
          }
          if (!isCurrent()) return "error";
          if (deadline !== null && deadline <= Date.now()) { set("unavailable"); return "error"; }
          gate.open(deadline);
          set("active", subscription);
          armDeadline(deadline);
          return "active";
        } catch (error) {
          if (!isCurrent()) return "error";
          if (isStoreAccessDisabled(error)) {
            set("disabled"); // Discard any old renewal/owner support and private draft tree.
          } else if (sessionFailureFromError(error) === "unauthenticated") {
            clearTabSession();
            try { sessionStorage.setItem(SESSION_ENDED_REASON_KEY, SESSION_ENDED_EXPIRED); } catch { /* Optional notice. */ }
            set("unauthenticated");
          } else set("unavailable");
          return "error";
        } finally {
          if (isCurrent()) { clearTimeout(timeout); inFlight = undefined; }
        }
      };
      inFlight = work();
      // Do not block the authorization request on JS, or JS on authorization.
      warmProtectedRouteCode(locationRef.current);
      return inFlight;
    };
    verifyRef.current = verify;
    const resetSession = () => {
      confirmedIdentity = undefined;
      lock();
      void queryClient.cancelQueries();
      queryClient.clear();
      void verify();
    };
    const onOnline = () => {
      if (document.visibilityState !== "hidden") void verify();
    };
    const onFocus = () => {
      if (document.visibilityState !== "hidden" && Date.now() - lastStarted > 1_000) void verify();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") pause();
      else void verify();
    };
    const unsubscribe = subscribeToSessionChanges(resetSession);
    const unsubscribeCache = queryClient.getQueryCache().subscribe(event => {
      if (event.type === "updated" && event.action.type === "error" &&
        Array.isArray(event.query.queryKey[0]) && event.query.queryKey[0].join(".") === "users.checkSubscription") {
        // React Query may retain old active data after a background read fails.
        // Its error must close the tree; it can never turn into confirmed expiry.
        lock(isStoreAccessDisabled(event.action.error) ? "disabled" : sessionFailureFromError(event.action.error) === "unauthenticated" ? "unauthenticated" : "unavailable");
      }
    });
    window.addEventListener("offline", disconnect);
    window.addEventListener(READ_CONNECTION_LOST, disconnect);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    // Business cache keys are not account-scoped; discard stale previous-account
    // data before the first confirmed tree can mount.
    void queryClient.cancelQueries();
    queryClient.removeQueries();
    if (document.visibilityState !== "hidden") void verify();
    return () => {
      disposed = true;
      stop();
      clearTimeout(deadlineTimer);
      gate.release();
      unsubscribe();
      unsubscribeCache();
      window.removeEventListener("offline", disconnect);
      window.removeEventListener(READ_CONNECTION_LOST, disconnect);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [client, queryClient]);

  const access = state.stamp === sessionChangeStamp() ? state.access : "pending";
  useEffect(() => {
    if (access === "platform") setLocation("/super-admin");
    if (access === "unauthenticated") {
      rememberStoreReturn(locationRef.current + window.location.search + window.location.hash);
      setLocation("/login");
    }
  }, [access, setLocation]);
  const onVerify = useCallback(() => verifyRef.current(), []);
  const waiting = disconnected ? <ConnectionLost retry={() => { void onVerify(); }} /> : <PendingAccess />;
  if ((access === "active" || access === "rechecking") && state.subscription) return <>
    <RetainedStoreTree key={`${state.stamp}:${state.subscription.actorId}:${state.subscription.storeId}:${state.subscription.audience}:${state.permissionRevision}`} active={access === "active"}>
      <StoreAccessContext.Provider value={state.subscription}>{access === "active" && typeof window !== "undefined" && "electronAPI" in window && <DesktopSessionBridge actor={state.subscription.actorId} store={state.subscription.storeId} owner={state.subscription.audience === "owner"} revision={`${state.stamp}:${state.permissionRevision}`} />}{children}</StoreAccessContext.Provider>
    </RetainedStoreTree>
    {access === "rechecking" ? waiting : null}
  </>;
  if (disconnected) return waiting;
  if (access === "inactive" && state.subscription && state.subscription.audience !== "platform" && state.subscription.status !== "active") {
    const subscription = state.subscription;
    const status = state.subscription.status;
    return <WorkspaceLocaleProvider><Suspense fallback={<PendingAccess />}>
      <SubscriptionBlocked key={`${state.stamp}:${subscription.actorId}:${subscription.storeId}:${subscription.audience}`} status={status} audience={subscription.audience as "owner" | "employee"} expiryOrigin={subscription.expiryOrigin} reason={subscription.reason} endDate={subscription.endDate} storeName={subscription.storeName} onVerify={onVerify}
        actorId={state.requestScopePaused ? undefined : subscription.actorId} storeId={state.requestScopePaused ? undefined : subscription.storeId} />
    </Suspense></WorkspaceLocaleProvider>;
  }
  if (access === "disabled") return <WorkspaceLocaleProvider><DisabledStoreAccess retry={() => { void onVerify(); }} /></WorkspaceLocaleProvider>;
  if (access === "unavailable" || access === "permissions-unavailable") return <WorkspaceLocaleProvider><AccessFailure permissions={access === "permissions-unavailable"} retry={() => { void onVerify(); }} /></WorkspaceLocaleProvider>;
  return <PendingAccess />;
}

interface ProtectedRouteProps {
  children: ReactNode;
  storeAdminOnly?: boolean;
  requiredPermission?: string;
}

// Keep the existing scoped permission matrix and fallback order.
const pageOrder = [
  { path: "/dashboard", permission: "home" },
  { path: "/sales", permission: "sales" },
  { path: "/purchases", permission: "purchases" },
  { path: "/suppliers", permission: "suppliers" },
  { path: "/inventory", permission: "inventory" },
  { path: "/maintenance", permission: "maintenance" },
  { path: "/returns", permission: "returns" },
  { path: "/accessories", permission: "accessories" },
  { path: "/reports", permission: "reports" },
  { path: "/accounting", permission: "accounting" },
  { path: "/debts", permission: "debts" },
  { path: "/installments", permission: "installments" },
  { path: "/loyalty", permission: "loyalty" },
  { path: "/settings", permission: "settings" },
  { path: "/trash", permission: "trash" },
];
function checkPermission(permission: string, perms: any): boolean {
  if (!perms) return false;
  switch (permission) {
    case "home": return true;
    case "sales": return perms.salesView === true;
    case "newSale": return perms.salesAdd === true;
    case "inventory": return perms.inventoryView === true;
    case "purchases": return perms.purchasesView === true;
    case "suppliers": return perms.suppliersView === true;
    case "maintenance": return perms.maintenanceView === true;
    case "accessories": return perms.accessoriesView === true;
    case "accounting": return perms.accountingView === true;
    case "journal": return perms.journalView === true;
    case "cashRegister": return perms.accountingView === true || perms.cashRegisterOperate === true;
    case "returns": return perms.returnsView === true;
    case "debts": return perms.debtsView === true;
    case "installments": return perms.installmentsView === true;
    case "loyalty": return perms.loyaltyView === true;
    case "games": return perms.gamesView === true;
    case "users": return perms.usersView === true;
    case "reports": return perms.reportsView === true;
    case "settings": return perms.settingsAccess === true;
    case "trash": return perms.trashAccess === true;
    case "backup": return perms.backupAccess === true;
    case "hr": return perms.hrView === true;
    default: return false;
  }
}
function findFirstAvailablePage(perms: any): string {
  for (const page of pageOrder) if (checkPermission(page.permission, perms)) return page.path;
  return "/profile";
}

export function ProtectedRoute(props: ProtectedRouteProps) {
  const access = useContext(StoreAccessContext);
  // Standalone callers/tests still get the same live boundary, not a bypass.
  if (!access) return <StoreAccessBoundary><ProtectedStorePage {...props} /></StoreAccessBoundary>;
  return <ProtectedStorePage {...props} />;
}
function ProtectedStorePage({ children, storeAdminOnly = false, requiredPermission }: ProtectedRouteProps) {
  const account = useContext(StoreAccessContext)!;
  const [location, setLocation] = useLocation();
  const { logout } = useSessionLogout();
  const { text } = useWorkspaceLanguage();
  const isStoreAdmin = account.audience === "owner";
  const { data: permsData, isLoading: permsLoading, isError: permsError, refetch: refetchPermissions } = trpc.permissions.get.useQuery(undefined, {
    enabled: !isStoreAdmin, staleTime: 120_000, gcTime: 300_000, retry: false,
  });
  let target: string | undefined;
  if (!isStoreAdmin && !permsLoading && !permsError && permsData &&
    (storeAdminOnly || (requiredPermission && !checkPermission(requiredPermission, permsData)))) target = findFirstAvailablePage(permsData);
  useEffect(() => { if (target && target !== location) setLocation(target); }, [target, location, setLocation]);
  if (isStoreAdmin) return <>{children}</>;
  if (permsLoading) return <PendingAccess />;
  if (permsError || !permsData) return <AccessFailure permissions retry={() => { void refetchPermissions(); }} />;
  if (target && target !== location) return null;
  if (target) return <div data-launcher-route-blocked className="min-h-screen flex items-center justify-center bg-background">
    <section className="text-center p-8 bg-card rounded-2xl border max-w-md" role="alert">
      <ShieldX className="mx-auto mb-4 h-8 w-8 text-red-500" />
      <h2 className="text-xl font-bold">{text("غير مصرح بالوصول", "Access denied")}</h2>
      <p className="my-4">{text("ليس لديك صلاحية للوصول إلى أي صفحة. يرجى التواصل مع المسؤول للحصول على الصلاحيات المطلوبة.", "No pages are available to you. Contact your administrator for access.")}</p>
      <button type="button" onClick={() => { void logout(); }} className="px-4 py-2 bg-primary text-primary-foreground rounded-lg">{text("تسجيل الخروج", "Sign out")}</button>
    </section>
  </div>;
  return <>{children}</>;
}
