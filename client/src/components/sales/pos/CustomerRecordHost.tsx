import { createContext, createElement, useContext, type ComponentType, type ReactNode } from "react";

export const recordView = {
  statement: "accounting", debt: "debts", installment: "installments",
  warranty: "maintenance", repair: "maintenance", invoice: "sales", loyalty: "loyalty",
} as const;
export type RecordKind = keyof typeof recordView;
export type RecordTarget = { kind: RecordKind; id: string; payment?: boolean };
export type EmbeddedRecordProps = { id: string; payment?: boolean; onClose: () => void };
export type CustomerRecordViews = Readonly<Record<RecordKind, ComponentType<EmbeddedRecordProps>>>;

/** Supplied by a composition root ABOVE routes, never by the detail consumer.
 * Pass React.lazy adapters to retain authorization-before-load. Reuses the
 * existing query/auth/store providers; this host must not create its own. */
const CustomerRecordContext = createContext<CustomerRecordViews | null>(null);
export function CustomerRecordHost({ views, children }: { views: CustomerRecordViews; children: ReactNode }) {
  return createElement(CustomerRecordContext.Provider, { value: views }, children);
}
export function useCustomerRecordViews(): CustomerRecordViews | null {
  return useContext(CustomerRecordContext);
}

/** Pure permission boundary, evaluated before a lazy view can be mounted. */
export function mayOpenCustomerRecord(target: RecordTarget, access: {
  loading: boolean; error: boolean; canView: (section: typeof recordView[RecordKind]) => boolean;
  debtsManage: boolean; installmentsManage: boolean;
}): boolean {
  return Boolean(target.id) && !access.loading && !access.error && access.canView(recordView[target.kind]) &&
    (!target.payment || (target.kind === "debt" && access.debtsManage) ||
      (target.kind === "installment" && access.installmentsManage));
}
