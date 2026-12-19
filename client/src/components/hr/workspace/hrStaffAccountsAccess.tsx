import { useEffect, useRef, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";

export type StaffAccountsPrincipal = { openId: string; role: string; storeId: string; username?: string | null };

/** The store HR editor belongs to its verified owner. Platform administration stays separate. */
export function canManageStaffAccounts(principal: StaffAccountsPrincipal | null | undefined): boolean {
  return Boolean(principal?.openId && principal.storeId && principal.role === "store_admin");
}

export function StaffAccountsAccess({ children }: {
  children: (principal: StaffAccountsPrincipal, sessionKey: string, isCurrent: () => boolean) => ReactNode;
}) {
  const { client } = trpc.useUtils();
  const { text, isRtl } = useWorkspaceLanguage();
  const [verification, setVerification] = useState<{ status: "pending" | "denied" | "error" | "allowed"; principal?: StaffAccountsPrincipal; stamp: string; generation: number }>({ status: "pending", stamp: "", generation: 0 });
  const generation = useRef(0);
  const retry = useRef(() => {});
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
      const signal = controller.signal;
      const current = () => !disposed && generation.current === revision && stamp === sessionChangeStamp();
      setVerification({ status: "pending", stamp, generation: revision });
      timeout = setTimeout(() => {
        if (!current()) return;
        generation.current += 1;
        controller?.abort();
        setVerification({ status: "error", stamp, generation: generation.current });
      }, 15_000);
      try {
        // Direct, uncached live-session endpoint, just as SuperAdminRoute verifies.
        const principal = await client.users.me.query(undefined, { signal });
        if (!current()) return;
        if (timeout) clearTimeout(timeout);
        setVerification({ status: canManageStaffAccounts(principal) ? "allowed" : "denied", principal, stamp, generation: revision });
      } catch {
        if (!current()) return;
        if (timeout) clearTimeout(timeout);
        setVerification({ status: "error", stamp, generation: revision });
      }
    };
    const close = () => {
      stop();
      generation.current += 1;
      setVerification({ status: "pending", stamp: sessionChangeStamp(), generation: generation.current });
    };
    // Ordinary focus/visibility changes are not identity changes and must not
    // discard account/password/permission drafts. Published cookie handoffs do
    // close immediately; a restored document also verifies before mounting.
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void verify(); };
    retry.current = () => void verify();
    const unsubscribe = subscribeToSessionChanges(() => void verify());
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("pagehide", close);
    void verify();
    return () => {
      disposed = true;
      generation.current += 1;
      stop();
      unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("pagehide", close);
    };
  }, [client]);
  const isCurrent = () => verification.status === "allowed" && verification.generation === generation.current && verification.stamp === sessionChangeStamp();
  if (isCurrent() && verification.principal) {
    const principal = verification.principal;
    return children(principal, `${principal.openId}:${principal.storeId}:${verification.generation}`, isCurrent);
  }
  const pending = verification.status === "pending" || verification.stamp !== sessionChangeStamp();
  return <section className="hr-staff-accounts-access milon-v8-state min-w-0 space-y-3 p-4" dir={isRtl ? "rtl" : "ltr"} role={pending ? "status" : "alert"} aria-busy={pending}>
    <p>{pending ? text("جارٍ التحقق من صلاحية إدارة الحسابات…", "Verifying account-management access…") : verification.status === "denied" ? text("إدارة حسابات الموظفين متاحة لمالك المتجر فقط.", "Staff account management is only available to the store owner.") : text("تعذّر التحقق من الجلسة. لا تُعرض بيانات الحسابات.", "Could not verify the session. Account data is not displayed.")}</p>
    {verification.status === "error" && !pending && <button type="button" className="counter-action-secondary min-h-11 rounded-lg border px-4 py-2" onClick={() => retry.current()}>{text("إعادة المحاولة", "Retry")}</button>}
  </section>;
}
