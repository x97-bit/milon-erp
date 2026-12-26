import { TRPCError } from '@trpc/server';
import { and, eq, or, sql } from 'drizzle-orm';
import { freightAllocations as A, freightDocuments as D } from '../drizzle/v2freight';
import { v2Enabled } from './v2Gate';
import type { TransactionExecutor } from './financePostingExecutor';

/** Caller must hold lockStoreFinance before business rows, in the same transaction.
 * No date/net-value shortcut: even a zero-value allocation protects its source until
 * the posted document has an actual, store-scoped reversal document. Query errors
 * deliberately propagate; an enabled store must never fall back to legacy writes.
 */
export async function assertNoActiveFreight(tx: Pick<TransactionExecutor, 'select'>, storeId: string, source: {purchaseId?: string | null; inventoryId?: string | null}): Promise<void> {
  if (!v2Enabled(storeId, 'freight')) return;
  const targets = [source.purchaseId ? eq(A.purchaseId, source.purchaseId) : undefined, source.inventoryId ? eq(A.inventoryId, source.inventoryId) : undefined].filter(Boolean);
  if (!targets.length) throw new TRPCError({code:'PRECONDITION_FAILED',message:'تعذر تحديد مصدر التكلفة للتحقق من مستند الوصول'});
  const [active] = await tx.select({id:D.id}).from(A).innerJoin(D, and(eq(D.id,A.documentId),eq(D.storeId,A.storeId)))
    .where(and(eq(A.storeId,storeId),eq(D.storeId,storeId),eq(D.kind,'post'),or(...targets),
      sql`NOT EXISTS (SELECT 1 FROM xm_v2_freight_documents freight_reversal WHERE freight_reversal.store_id = ${storeId} AND freight_reversal.reverses_id = ${D.id} AND freight_reversal.kind = 'reverse')`)).limit(1);
  if (active) throw new TRPCError({code:'CONFLICT',message:'للشراء أو الصنف مستند تكلفة وصول فعال؛ اعكسه بإجراء مخول قبل تصحيح التكلفة أو إرجاع الشراء'});
}
