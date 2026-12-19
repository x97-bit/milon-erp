import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { canManageStaffAccounts, type StaffAccountsPrincipal } from "./hrStaffAccountsAccess";

const HRStaffAccountsPanel = lazy(() => import("@/components/hr/workspace/HRStaffAccountsPanel"));

/** Store HR accounts belong to the verified store owner; platform administration stays separate. */
export function isHRPeopleAccountPrincipal(principal: unknown): principal is StaffAccountsPrincipal {
  return canManageStaffAccounts(principal as StaffAccountsPrincipal | null | undefined);
}

/** No principal/account queries mount until the existing HR grants are verified. */
export function HRPeopleAccountAccess({ grantsReady, showState = false, children }: {
  grantsReady: boolean;
  showState?: boolean;
  children: (principal: StaffAccountsPrincipal, sessionKey: string) => ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  if (!grantsReady) return showState ? <OperationalQueryState kind="error" title={text("إدارة الحسابات غير متاحة", "Account management unavailable")} description={text("يتطلب هذا الإجراء صلاحيات HR مؤكدة وحساب مالك المتجر. إدارة المنصة تبقى مستقلة.", "This task requires verified HR permissions and the store owner account. Platform administration stays separate.")} /> : null;
  return <HRPeopleAccountVerifiedAccess showState={showState}>{children}</HRPeopleAccountVerifiedAccess>;
}

function HRPeopleAccountVerifiedAccess({ showState, children }: {
  showState: boolean;
  children: (principal: StaffAccountsPrincipal, sessionKey: string) => ReactNode;
}) {
  const { text } = useWorkspaceLanguage();
  const { client } = trpc.useUtils();
  const generation = useRef(0);
  const [retry, setRetry] = useState(0);
  const [verification, setVerification] = useState<{ status: "pending" | "denied" | "error" | "allowed"; principal?: StaffAccountsPrincipal; stamp: string; revision: number }>({ status: "pending", stamp: "", revision: 0 });
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { controller?.abort(); if (timeout) clearTimeout(timeout); };
    const verify = async () => {
      stop();
      const revision = ++generation.current;
      const stamp = sessionChangeStamp();
      controller = new AbortController();
      const current = () => !disposed && revision === generation.current && stamp === sessionChangeStamp();
      setVerification({ status: "pending", stamp, revision });
      timeout = setTimeout(() => {
        if (!current()) return;
        generation.current += 1;
        controller?.abort();
        setVerification({ status: "error", stamp, revision: generation.current });
      }, 15_000);
      try {
        // Same live, uncached cookie-bound identity as StaffAccountsAccess.
        const principal = await client.users.me.query(undefined, { signal: controller.signal });
        if (!current()) return;
        if (timeout) clearTimeout(timeout);
        setVerification({ status: isHRPeopleAccountPrincipal(principal) ? "allowed" : "denied", principal, stamp, revision });
      } catch {
        if (!current()) return;
        if (timeout) clearTimeout(timeout);
        setVerification({ status: "error", stamp, revision });
      }
    };
    const close = () => {
      stop();
      generation.current += 1;
      setVerification({ status: "pending", stamp: sessionChangeStamp(), revision: generation.current });
    };
    // Ordinary focus/visibility is not a session handoff: retain child drafts.
    // Cookie handoffs close immediately, and BFCache restores verify afresh.
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void verify(); };
    const unsubscribe = subscribeToSessionChanges(() => void verify());
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("pagehide", close);
    void verify();
    return () => {
      disposed = true;
      generation.current += 1;
      stop(); unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", close);
    };
  }, [client, retry]);
  const pending = verification.status === "pending" || verification.stamp !== sessionChangeStamp();
  if (!pending && verification.status === "allowed" && verification.revision === generation.current && verification.principal) {
    const principal = verification.principal;
    return <>{children(principal, JSON.stringify([principal.openId, principal.storeId, verification.stamp]))}</>;
  }
  if (!showState) return null;
  if (pending) return <OperationalQueryState kind="loading" title={text("جارٍ التحقق من صلاحية إدارة الحسابات", "Verifying account management access")} />;
  if (verification.status === "error") return <OperationalQueryState kind="error" title={text("تعذر التحقق من حسابك الحالي", "Unable to verify your current account")} description={text("لم تُفتح بيانات الحسابات أو الصلاحيات.", "Account and permission data has not been opened.")} onRetry={() => setRetry((value) => value + 1)} />;
  return <OperationalQueryState kind="error" title={text("لا تملك صلاحية إدارة حسابات الموظفين", "No permission to manage staff accounts")} description={text("هذه المهمة لمالك المتجر فقط. صلاحية HR أو الحضور وإدارة المنصة لا تمنح إدارة حسابات المتجر هنا.", "This task is only for the store owner. HR, attendance and platform administration do not grant store account management here.")} />;
}

/** Fresh identity verification on every principal/store/account entry, not query cache. */
export function HRPeopleAccountPanel({ employeeId, storeId }: { employeeId?: string; storeId: string }) {
  const { text } = useWorkspaceLanguage();
  const { client } = trpc.useUtils();
  const [retry, setRetry] = useState(0);
  const [verification, setVerification] = useState<{ status: "pending" | "ready" | "error"; scope?: string }>({ status: "pending" });
  const scope = `${storeId}:${employeeId || "store"}`;
  useEffect(() => {
    if (!employeeId) return;
    let disposed = false;
    const controller = new AbortController();
    setVerification({ status: "pending" });
    const timeout = setTimeout(() => { if (!disposed) { controller.abort(); setVerification({ status: "error", scope }); } }, 15_000);
    void client.hr.employees.getById.query({ id: employeeId }, { signal: controller.signal }).then((employee) => {
      if (disposed || controller.signal.aborted) return;
      // Server scopes getById; compare returned store too rather than trusting old cache.
      setVerification({ status: employee?.id === employeeId && employee.storeId === storeId ? "ready" : "error", scope });
    }).catch(() => { if (!disposed) setVerification({ status: "error", scope }); }).finally(() => clearTimeout(timeout));
    return () => { disposed = true; controller.abort(); clearTimeout(timeout); };
  }, [client, employeeId, storeId, retry]);
  if (employeeId) {
    if (verification.status === "pending" || verification.scope !== scope) return <OperationalQueryState kind="loading" title={text("جارٍ التحقق من ملف الموظف", "Verifying employee record")} />;
    if (verification.status !== "ready") return <OperationalQueryState kind="error" title={text("ملف الموظف غير متاح", "Employee record unavailable")} description={text("لم تُفتح حسابات لملف غير مؤكد أو تابع لمتجر آخر.", "No accounts were opened for an unverified or other-store record.")} onRetry={() => setRetry((value) => value + 1)} />;
  }
  return <Suspense fallback={<OperationalQueryState kind="loading" title={text("جارٍ فتح الحساب والصلاحيات", "Opening account and permissions")} />}>
    <HRStaffAccountsPanel {...(employeeId ? { employeeId } : {})} />
  </Suspense>;
}

/** Keep opaque database IDs intact; reject empty, whitespace or >64-char IDs. */
export function hrPeopleAccountEmployeeId(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 64 ? value : null;
}
