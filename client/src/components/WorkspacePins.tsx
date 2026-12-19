import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { NavItem } from '@/config/storeNavigation';

// The access boundary refreshes these hints and remounts its tree when the confirmed account changes.
// A preference never grants access: resolve every path against the current permission-filtered menu.
export function workspacePinKey() {
  try {
    const actor = sessionStorage.getItem('authOpenId');
    const store = sessionStorage.getItem('currentStoreId');
    return actor && store ? `xm-workspace-pins-v1:${JSON.stringify([store, actor])}` : null;
  } catch { return null; }
}
export const pinLimit = 6;
function readPins(storageKey: string | null): string[] {
  if (!storageKey) return [];
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) || '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
export function allowedPins(paths: string[], items: NavItem[]) {
  const available = new Set(items.filter(item => item.href !== '/dashboard').map(item => item.href));
  return [...new Set(paths)].filter(href => available.has(href)).slice(0, pinLimit);
}
const Context = createContext<{pins:string[]; save:(next:string[])=>void}>({pins:[],save:()=>{}});
export const usePins = () => useContext(Context);
export function WorkspacePins({items, children}: {items: NavItem[]; children: ReactNode}) {
  const storageKey = workspacePinKey();
  return <ScopedPins key={storageKey ?? 'memory'} storageKey={storageKey} items={items}>{children}</ScopedPins>;
}
function ScopedPins({storageKey,items,children}: {storageKey:string | null;items:NavItem[];children:ReactNode}) {
  const [stored, setStored] = useState(() => readPins(storageKey));
  const value = useMemo(() => ({
    pins: allowedPins(stored, items),
    save(next:string[]) {
      const filtered = allowedPins(next,items);
      setStored(filtered);
      try { if (storageKey && workspacePinKey() === storageKey) sessionStorage.setItem(storageKey,JSON.stringify(filtered)); } catch { /* memory-only */ }
    },
  }), [stored,items,storageKey]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
