import { lazy, type ReactNode } from "react";
import { CustomerRecordHost, type CustomerRecordViews } from "@/components/sales/pos/CustomerRecordHost";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

// Transitional route adapters belong ONLY at this composition root. A domain
// owner may replace one with a reusable detail without changing CustomerRecord.
const Statement = lazy(() => import("@/pages/AccountStatements").then(m => ({ default: m.CustomerStatement })));
const Debt = lazy(() => import("@/pages/Debts"));
const Contract = lazy(() => import("@/pages/Installments"));
const Warranty = lazy(() => import("@/pages/Warranties"));
const Service = lazy(() => import("@/pages/ExternalMaintenanceTab"));
const Invoice = lazy(() => import("@/pages/Home"));
const Points = lazy(() => import("@/pages/Loyalty").then(m => ({ default: m.CustomerLoyaltyPoints })));

function Membership({ id, onClose }: { id: string; onClose: () => void }) {
  const { text } = useWorkspaceLanguage();
  const detail = trpc.customerDirectory.detail.useQuery({ id }, { retry: false, gcTime: 0 });
  if (detail.isError || detail.data?.id !== id)
    return <p role="status">{detail.isLoading ? text("جارٍ التحميل…", "Loading…") : text("الملف غير متاح", "Profile unavailable")}</p>;
  return <Points customer={{ ...detail.data, customerProfileId: id }} onClose={onClose} />;
}
export const operationalCustomerRecordViews: CustomerRecordViews = {
  statement: ({ id }) => <Statement profileId={id} />,
  debt: ({ id, payment, onClose }) => <Debt targetId={id} startPayment={payment} onSettled={onClose} />,
  installment: ({ id, payment, onClose }) => <Contract targetId={id} startPayment={payment} onSettled={onClose} />,
  warranty: ({ id, onClose }) => <Warranty targetId={id} onDismiss={onClose} />,
  repair: ({ id }) => <Service repairId={id} />,
  invoice: ({ id }) => <Invoice targetId={id} />,
  loyalty: Membership,
};

/** Parent integration: wrap the existing routed subtree INSIDE its existing
 * locale/auth/query providers. Do not add providers, remount the cart, or use a
 * target-dependent key. Suspense in CustomerRecord owns the authorized detail. */
export function OperationalCustomerRecordHost({ children }: { children: ReactNode }) {
  return <CustomerRecordHost views={operationalCustomerRecordViews}>{children}</CustomerRecordHost>;
}
