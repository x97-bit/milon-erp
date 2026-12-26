import { and, eq } from 'drizzle-orm';
import type { db } from './db';
import { supplierOpeningProofs as t } from '../drizzle/rem24opening';

export async function supplierOpening(executor: Pick<typeof db, 'select'>, storeId: string, supplierId: string) {
  const rows = await executor.select().from(t).where(and(eq(t.storeId,storeId),eq(t.supplierId,supplierId))).limit(2);
  if (rows.length === 0) return undefined;
  const row = rows[0];
  if (rows.length !== 1 || row.storeId !== storeId || row.supplierId !== supplierId ||
      !row.id?.trim() || !row.approvedBy?.trim() || !row.reference?.trim() ||
      !(row.approvedAt instanceof Date) || !Number.isFinite(row.approvedAt.getTime()) || row.approvedAt.getTime() > Date.now() ||
      !Number.isSafeInteger(row.amountIQD) || !/^-?\d{1,10}(\.\d{1,2})?$/.test(row.amountUSD)) {
    throw new Error('INVALID_SUPPLIER_OPENING_PROOF');
  }
  return { IQD: row.amountIQD, USD: Number(row.amountUSD), proofId: row.id };
}
