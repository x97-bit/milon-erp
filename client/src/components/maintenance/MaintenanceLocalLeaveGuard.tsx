import React, { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";

type Entry = { dirty: boolean; pending: boolean; message: string };
type LocalLeaveGuard = { entries: Map<symbol, Entry>; confirm: () => boolean };
const Context = createContext<LocalLeaveGuard | null>(null);

/** Local switches do not pass through the shell's cross-page leave guard.
 * This provider owns boolean metadata only, for the lifetime of this page.
 * Approved switches still unmount their drafts; auth never retains them here.
 */
export function MaintenanceLocalLeaveProvider({ children }: { children: ReactNode }) {
  const guard = useRef<LocalLeaveGuard | null>(null);
  if (!guard.current) {
    const entries = new Map<symbol, Entry>();
    guard.current = { entries, confirm: () => {
      if ([...entries.values()].some(entry => entry.pending)) return false;
      const dirty = [...entries.values()].filter(entry => entry.dirty).at(-1);
      return !dirty || window.confirm(dirty.message);
    } };
  }
  return <Context.Provider value={guard.current}>{children}</Context.Provider>;
}

export function useMaintenanceLocalLeave() {
  return useContext(Context);
}

export function useMaintenanceLocalDraft(dirty: boolean, message: string, pending = false) {
  const guard = useMaintenanceLocalLeave();
  useLayoutEffect(() => {
    if (!guard || (!dirty && !pending)) return;
    const key = Symbol("maintenance-local-draft");
    guard.entries.set(key, { dirty, pending, message });
    return () => { guard.entries.delete(key); };
  }, [guard, dirty, message, pending]);
}
