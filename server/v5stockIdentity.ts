import { TRPCError } from '@trpc/server';

/** Historical reads only. Never hand this snapshot to a mutation as a live, locked row. */
export function historicalStockItem(storeId: string, identity: string, opening: any, ledger: any[]) {
  if (!opening || opening.storeId !== storeId || opening.identity !== identity) {
    throw new TRPCError({code:'NOT_FOUND',message:'لا يوجد افتتاح معتمد لهذه الهوية المحذوفة في متجرك'});
  }
  let snapshot: any;
  try { snapshot = JSON.parse(opening.snapshot); }
  catch { throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة الهوية التاريخية تالفة'}); }
  const id = identity.slice(identity.indexOf(':') + 1);
  if (!snapshot?.item || snapshot.item.id !== id || (snapshot.item.storeId !== undefined && snapshot.item.storeId !== storeId)) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'لقطة الهوية لا تطابق المتجر والسجل'});
  }
  // No fabricated current balance: reconciliation exposes actual:null and requires a documented close.
  return {...snapshot.item, id, storeId, historicalOnly:true,
    historicalClosure: ledger.some(l => {
      if (l.storeId !== storeId || l.inventoryIdentity !== identity) return false;
      if (l.sourceType === 'inventory_archive' || l.eventType === 'legacy_reconciliation') return true;
      // New opening cancellations preserve the terminal after-snapshot before
      // removing the operational row. A purchase label alone proves no closure.
      if (l.sourceType !== 'purchase' || l.eventType !== 'out' || l.quantityAfter !== 0 || l.ownershipDelta >= 0 || l.physicalDelta >= 0) return false;
      try { const s=JSON.parse(l.snapshot); return s.inventoryId === id && s.after?.status === 'voided'; }
      catch { return false; }
    })};
}

export function stockLocation(status: string) {
  if (status === 'in_maintenance') return 'maintenance';
  if (['sold','used','returned','written_off','voided','migrated','archived'].includes(status)) return 'outside_inventory';
  return 'inventory'; // Logical custody only; no warehouse/location column exists in the operational schema.
}
