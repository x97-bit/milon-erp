import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { schema } from "./db";
import { lockStoreFinance } from "./storeFinanceLock";

/**
 * DBP-10: a portable import with clearExisting deletes the store's sales, supplier
 * payments, customer purchases, payment terms and returns. The portable format does
 * not carry the posted money evidence those rows are linked to (till transactions,
 * journal entries, debts, installments, financial reversals), so clearing them in a
 * store that already has posted finance would leave that evidence pointing at
 * deleted sources. Such a store must use the complete encrypted restore instead.
 *
 * The check runs inside the import transaction, after the store finance lock, so no
 * posting can land between the check and the deletes.
 */
export const CLEAR_EXISTING_EVIDENCE_TABLES = [
  ["cashRegisterTransactions", "حركات الصندوق"],
  ["journalEntries", "القيود المحاسبية"],
  ["debts", "الديون"],
  ["installments", "الأقساط"],
  ["financialReversals", "العكوس المالية"],
] as const;

export const CLEAR_EXISTING_REFUSED_MESSAGE =
  "لا يمكن مسح بيانات متجر لديه حركات مالية مسجلة عبر الاستيراد المحمول. استخدم الاستعادة الكاملة المشفرة، أو استورد دون مسح البيانات الحالية.";

export async function assertStoreClearableForPortableImport(tx: any, storeId: string): Promise<void> {
  await lockStoreFinance(storeId, tx);
  const found: string[] = [];
  for (const [key, label] of CLEAR_EXISTING_EVIDENCE_TABLES) {
    const table = (schema as any)[key];
    const rows = await tx.select({ id: table.id }).from(table).where(eq(table.storeId, storeId)).limit(1);
    if (Array.isArray(rows) && rows.length > 0) found.push(label);
  }
  if (found.length > 0) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${CLEAR_EXISTING_REFUSED_MESSAGE} (${found.join("، ")})` });
  }
}
