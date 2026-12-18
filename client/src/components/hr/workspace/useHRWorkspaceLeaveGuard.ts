import { useEffect } from "react";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";

/** HR search-only exits are checked here; cross-page exits use the shared guard. */
export function useHRWorkspaceLeaveGuard(dirty: boolean, message: string, pending = false): void {
  useWorkspaceLeaveGuard(dirty || pending, message, pending);
  useEffect(() => {
    if (!dirty && !pending) return;
    const beforeNavigation = (event: Event) => {
      if (!event.cancelable || event.defaultPrevented) return;
      if (pending || !window.confirm(message)) {
        event.preventDefault();
        const detail = (event as CustomEvent<{ handled?: boolean }>).detail;
        if (detail) detail.handled = true;
      }
    };
    window.addEventListener("milon:hr-before-navigation", beforeNavigation);
    return () => window.removeEventListener("milon:hr-before-navigation", beforeNavigation);
  }, [dirty, message, pending]);
}
