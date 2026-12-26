import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { SupplierAdvanceSummary, SupplierAdvanceSummaryProvider } from './SupplierAdvanceSummary';

const Visible = createContext(false);
function PermissionObserver({ publish }: { publish: (allowed: boolean) => void }) {
  const { permissions: p, isAdmin } = usePermissions();
  const allowed = Boolean(isAdmin || (p.accountingView && p.purchasesView && p.suppliersView));
  useLayoutEffect(() => { publish(allowed); return () => publish(false); }, [allowed, publish]);
  return null;
}

export function SupplierAdvanceScope({ children }: { children: ReactNode }) {
  const capable = import.meta.env.MODE === 'development' || import.meta.env.MODE === 'test' || import.meta.env.VITE_XM_DOCUMENT_WORKFLOWS === 'approved';
  const grant = trpc.v2Capabilities?.useQuery?.(undefined, { enabled: capable, retry: false, staleTime: 30000, refetchOnWindowFocus: true });
  const [allowed, setAllowed] = useState(false);
  const [stamp] = useState(sessionChangeStamp);
  const [stale, setStale] = useState(false);
  useLayoutEffect(() => subscribeToSessionChanges(() => setStale(true)), []);
  const ready = Boolean(capable && !stale && stamp === sessionChangeStamp() && !grant?.isError && !grant?.isFetching && !grant?.isPlaceholderData && grant?.data?.includes('advances'));
  return <Visible.Provider value={ready && allowed}>
    {ready && <PermissionObserver publish={setAllowed} />}
    {children}
  </Visible.Provider>;
}

// A disclosure reads just one authorized supplier, never every row of a directory.
export function CurrentSupplierAdvance({ supplierId }: { supplierId: string }) {
  const visible = useContext(Visible);
  const { text } = useWorkspaceLanguage();
  const [opened, setOpened] = useState('');
  if (!visible || !supplierId) return null;
  return <details key={supplierId} onToggle={event => setOpened(event.currentTarget.open ? supplierId : '')}>
    <summary>{text('سلف المورد الحالية', 'Current supplier advances')}</summary>
    {opened === supplierId && <SupplierAdvanceSummaryProvider enabled supplierIds={[supplierId]}>
      <p>{text('رصيد اليوم مستقل عن إغلاق الفترة وتصديرها.', 'Current balance, separate from period closing and export.')}</p>
      <SupplierAdvanceSummary supplierId={supplierId} />
    </SupplierAdvanceSummaryProvider>}
  </details>;
}
