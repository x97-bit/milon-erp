import { EXISTING_STOCK_SUPPLIER_ID as opening, EXISTING_STOCK_JOURNAL_TYPE, EXISTING_STOCK_VOID_JOURNAL_TYPE } from '../shared/existingStock';
import { backupMinor, type BackupRow } from './backupValidation';

type Rows = (name: string) => BackupRow[];
function check(value: unknown): asserts value {
  if (!value) throw new Error('Restore reconciliation failed: inventory opening source/store');
}
/** An opening is not a payable to a fictitious supplier. Full backup only:
 * prove the item, unique opening line, batch and exact dual-currency journals first. */
export function openingStockReferences(rows: Rows) {
  const entries = rows('inventory_manual_entries');
  const purchases = rows('supplier_purchases').filter(p => p.supplierId === opening);
  const byPurchase = new Map<unknown, BackupRow>();
  const batches = new Map(rows('inventory_manual_batches').map(b => [b.id, b]));
  const totals = new Map<unknown, {iqd:bigint;usd:bigint;count:number}>();
  const journal = new Map(rows('journal_entries').map(j => [j.id, j]));
  const amount = (v: unknown) => backupMinor(v, 'inventory opening');
  for (const e of entries) {
    const b = batches.get(e.batchId);
    check(b && b.storeId === e.storeId && b.journalEntryId === e.journalEntryId && e.purchaseId && !byPurchase.has(e.purchaseId));
    check(typeof e.quantity === 'number' && Number.isSafeInteger(e.quantity) && e.quantity > 0 && (e.currency === 'IQD' || e.currency === 'USD'));
    const cost = amount(e.unitCost) * BigInt(e.quantity);
    const iqd = amount(e.totalCostIqd), usd = amount(e.totalCostUsd);
    check(cost >= 0n && iqd === (e.currency === 'IQD' ? cost : 0n) && usd === (e.currency === 'USD' ? cost : 0n));
    const sum = totals.get(b.id) ?? {iqd:0n,usd:0n,count:0};
    sum.iqd += iqd; sum.usd += usd; sum.count++; totals.set(b.id,sum);
    check(e.status === 'active' || e.status === 'voided');
    if (e.status === 'voided') {
      const v = journal.get(e.voidJournalEntryId);
      check(v && v.storeId === b.storeId && v.entryType === EXISTING_STOCK_VOID_JOURNAL_TYPE && v.referenceType === 'inventory_manual_entry' && v.referenceId === e.id &&
        amount(v.creditAmountIQD) === iqd && amount(v.creditAmountUSD) === usd && amount(v.debitAmountIQD) === 0n && amount(v.debitAmountUSD) === 0n);
    } else check(e.voidJournalEntryId == null);
    byPurchase.set(e.purchaseId,e);
  }
  check(byPurchase.size === purchases.length && totals.size === batches.size);
  for (const p of purchases) {
    const e = byPurchase.get(p.id);
    check(e && e.storeId === p.storeId && p.purchaseCurrency === e.currency && amount(p.priceOriginal) === amount(e.unitCost) &&
      p.productType === e.productType && p.quantity === e.quantity && (p.status === 'voided') === (e.status === 'voided'));
  }
  for (const [id,sum] of totals) {
    const b = batches.get(id)!, j = journal.get(b.journalEntryId);
    check(j && j.storeId === b.storeId && j.entryType === EXISTING_STOCK_JOURNAL_TYPE && j.referenceType === 'inventory_manual_batch' && j.referenceId === id &&
      sum.count === b.itemCount && sum.iqd === amount(b.totalIqd) && sum.usd === amount(b.totalUsd) &&
      amount(j.debitAmountIQD) === sum.iqd && amount(j.debitAmountUSD) === sum.usd && amount(j.creditAmountIQD) === 0n && amount(j.creditAmountUSD) === 0n);
  }
  return (child: string, row: BackupRow) => {
    if (row.supplierId !== opening) return false;
    if (child === 'supplierPurchases') return true;
    const e = byPurchase.get(row.purchaseId);
    check(child === 'inventory' && e && e.storeId === row.storeId && e.status === 'active' &&
      (e.inventoryId === row.id || (e.inventoryId == null && e.destination === 'maintenance' && rows('maintenance').some(m =>
        m.storeId === row.storeId && m.purchaseId === row.purchaseId && m.inventoryId === row.id && m.status === 'completed'))));
    return true;
  };
}
