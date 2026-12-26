import React, { useState } from 'react';
import PreturnPanel from './preturn';
import { usePermissions } from '@/hooks/usePermissions';

/** Mount next to a normal supplier-purchase row; parent owns the capability query and selected receipt. */
export default function PreturnPurchaseAction({ purchaseId, enabled = false, bankEnabled = false }: { purchaseId: string; enabled?: boolean; bankEnabled?: boolean }) {
  const { permissions, isAdmin } = usePermissions();
  const [opened, setOpened] = useState(false);
  if (!enabled || !purchaseId || (!isAdmin && (!permissions.purchasesView || !permissions.accountingView))) return null;
  return <section dir="rtl" aria-label="مرتجع من فاتورة الشراء" className="rounded border p-3">
    <button type="button" aria-expanded={opened} onClick={() => setOpened(v => !v)}>مرتجع الفاتورة المحددة</button>
    {opened && <PreturnPanel key={purchaseId} enabled bankEnabled={bankEnabled} initialPurchaseId={purchaseId} />}
  </section>;
}
