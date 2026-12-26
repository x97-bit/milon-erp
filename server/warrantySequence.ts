import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { settings, warranties } from "../drizzle/schema";
import { businessDate } from "../shared/businessDate";
import type { db } from "./db";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const systemStore = "system";
// Keep the counter out of the tenant-editable settings namespace, as for SN.
// The prefix plus SHA-256 hex digest would exceed settings.id's 64 characters.
export const warrantyStoreDigest = (storeId: string) => createHash("sha256").update(storeId).digest("hex");
function sequenceKey(storeId: string, year: string) {
  const hash = warrantyStoreDigest(storeId);
  return { id: `sys:wr:${year}:${hash.slice(0, 48)}`, key: `warranty_sequence:${year}:${hash}` };
}

export function warrantyRange(year: string, previous: number, size: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 200 || !Number.isSafeInteger(previous) || previous < 0 || previous + size > 9_999_999_999) {
    // Public verification accepts at most ten digits. Never wrap or issue a number it cannot verify.
    throw new TRPCError({ code: "CONFLICT", message: "تعذر حجز أرقام الضمان ضمن النطاق المسموح" });
  }
  return Array.from({ length: size }, (_, i) => `WR-${year}-${String(previous + i + 1).padStart(4, "0")}`);
}

/** Use only inside the caller's transaction, after the sale locks. All issuers
 * reserve the entire batch once; a rollback releases both numbers and records.
 * Issuance year is Baghdad's business year, independent of a backdated sale. */
export async function reserveWarrantyNumbers(tx: Transaction, storeId: string, size: number): Promise<string[]> {
  const year = businessDate().slice(0, 4);
  const { id, key } = sequenceKey(storeId, year);
  await tx.execute(sql`INSERT INTO ${settings} (id, store_id, \`key\`, value)
    VALUES (${id}, ${systemStore}, ${key}, NULL) ON DUPLICATE KEY UPDATE id = id`);
  const [counter] = await tx.select({ store: settings.storeId, key: settings.key, value: settings.value })
    .from(settings).where(eq(settings.id, id)).limit(1).for("update");
  if (!counter || counter.store !== systemStore || counter.key !== key ||
      (counter.value !== null && !/^\d{1,10}$/.test(counter.value))) {
    throw new TRPCError({ code: "CONFLICT", message: "تعذر التحقق من تسلسل الضمانات لهذا المتجر" });
  }

  // Include voided and imported numbers too. A locking read sees the latest
  // committed state even when checkout already established a MySQL snapshot.
  // One numeric lookup for the entire invoice, not one scan per device.
  const number = warranties.warrantyNumber;
  const [highest] = await tx.select({ number }).from(warranties).where(and(
    eq(warranties.storeId, storeId),
    sql`UPPER(TRIM(${number})) REGEXP ${`^WR-${year}-[0-9]+$`}`,
  )).orderBy(desc(sql`CAST(SUBSTRING(TRIM(${number}), 9) AS DECIMAL(22,0))`)).limit(1).for("update");
  const previous = Math.max(Number(counter.value ?? 0), Number(highest?.number.trim().slice(8) ?? 0));
  const numbers = warrantyRange(year, previous, size);
  await tx.update(settings).set({ value: String(previous + size) }).where(eq(settings.id, id));
  return numbers;
}
