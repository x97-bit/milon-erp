import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

type ExposureData = {
  items: Array<{ supplierId: string; available: { IQD: string; USD: string }; returnCreditsAvailable?: boolean; returnCredits?: Record<'IQD'|'USD', { current: string }>; currentAsOf?: string }>;
};
type ExposureSnapshot = {
  scope: string;
  data: ExposureData | undefined;
  isError: boolean;
  isFetching: boolean;
  isLoading: boolean;
  isPlaceholderData: boolean;
};
const ExposureContext = createContext<ExposureSnapshot | null>(null);

/** Mounted only for an authorized, capability-enabled advance workflow.
 * Keeping this observer separate leaves the register's hooks and DOM stable. */
function AdvanceExposureObserver({ supplierIds, scope, onSnapshot }: {
  supplierIds: string[];
  scope: string;
  onSnapshot: (snapshot: ExposureSnapshot) => void;
}) {
  const query = trpc.v2advances.exposure.useQuery({ supplierIds }, {
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // Publish before paint, including fetching/error transitions. A changed scope
  // is rejected synchronously by the provider, never shown as a cached balance.
  useLayoutEffect(() => {
    onSnapshot({
      scope,
      data: query.data,
      isError: query.isError,
      isFetching: query.isFetching,
      isLoading: query.isLoading,
      isPlaceholderData: query.isPlaceholderData,
    });
  }, [scope, query.data, query.isError, query.isFetching, query.isLoading, query.isPlaceholderData, onSnapshot]);
  return null;
}

/** One bounded query shared by directory, purchase and payment summaries.
 * The context provider and its children never change type when grants change. */
export function SupplierAdvanceSummaryProvider({ enabled, supplierIds, children }: {
  enabled: boolean;
  supplierIds: string[];
  children: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<ExposureSnapshot | null>(null);
  const scope = supplierIds.join("\u001f");
  const active = enabled && supplierIds.length > 0;
  useLayoutEffect(() => {
    if (!active) setSnapshot(null);
  }, [active]);
  const current = active && snapshot?.scope === scope ? snapshot : null;
  return (
    <ExposureContext.Provider value={current}>
      {active && <AdvanceExposureObserver supplierIds={supplierIds} scope={scope} onSnapshot={setSnapshot} />}
      {children}
    </ExposureContext.Provider>
  );
}

export function SupplierAdvanceSummary({ supplierId }: { supplierId: string }) {
  const snapshot = useContext(ExposureContext);
  const { text } = useWorkspaceLanguage();
  const item = snapshot && !snapshot.isError && !snapshot.isFetching &&
    !snapshot.isLoading && !snapshot.isPlaceholderData
    ? snapshot.data?.items.find(entry => entry.supplierId === supplierId)
    : undefined;
  return <p className="pearl05-muted" role="status">{item
    ? <>{text("السلف غير المخصصة حالياً", "Current unallocated advances")}: <bdi dir="ltr">{item.available.IQD} IQD · {item.available.USD} USD</bdi>{item.returnCreditsAvailable&&item.returnCredits?<>{" — "}{text("ائتمان المرتجعات غير المخصص", "Unallocated return credit")}: <bdi dir="ltr">{item.returnCredits.IQD.current} IQD · {item.returnCredits.USD.current} USD</bdi></>:<>{" — "}{text("ائتمان المرتجعات غير متاح؛ الإجمالي الاقتصادي غير مكتمل وليس صفراً", "Return credit unavailable; economic total is incomplete, not zero")}</>}{item.currentAsOf&&<> — {item.currentAsOf}</>} — {text("أصل مستقل؛ لا خصم أو تخصيص تلقائي ولا إضافة مرتين", "Separate asset; never automatically deducted, allocated or counted twice")}</>
    : text("رصيد السلف غير متاح حالياً؛ ليس صفراً. حدّث الكشف قبل التخصيص.", "Advance balance is unavailable, not zero. Refresh the statement before allocation.")}</p>;
}
