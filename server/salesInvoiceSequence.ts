import { TRPCError } from "@trpc/server";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { sales, settings } from "../drizzle/schema";

const MUTEX_ID = "system:sales:SN:sequence";
const MUTEX_STORE = "system";
const MUTEX_KEY = "sales_sn_sequence_lock";

/** Call FIRST inside the sale transaction, before store/till/business locks.
 * settings is an existing core table. The fixed primary key makes this one
 * GLOBAL mutex, including when sales is empty; no new table/migration is needed.
 * Replays never advance it. Actual counter writes and sales commit together;
 * an optimistic conflict must abort both, never issue an uncommitted number.
 */
export async function lockSalesInvoiceSequence(tx: any): Promise<string | null> {
  await tx.execute(sql`INSERT INTO ${settings} (id, store_id, \`key\`, value)
    VALUES (${MUTEX_ID}, ${MUTEX_STORE}, ${MUTEX_KEY}, NULL)
    ON DUPLICATE KEY UPDATE id = id`);
  const [mutex] = await tx.select({ storeId: settings.storeId, key: settings.key, value: settings.value })
    .from(settings).where(eq(settings.id, MUTEX_ID)).limit(1).for("update");
  if (mutex?.storeId !== MUTEX_STORE || mutex?.key !== MUTEX_KEY ||
      !(mutex.value === null || (typeof mutex.value === "string" && /^[0-9]{1,18}$/.test(mutex.value)))) {
    throw new TRPCError({ code: "CONFLICT", message: "تعذر قفل تسلسل أرقام الفواتير" });
  }
  return mutex.value;
}

// Only initialize or recover on collision. Locking reads see the latest commit.
async function numericHighWater(tx: any, includeExchanges: boolean): Promise<string> {
  const [latest] = await tx.select({ invoiceNumber: sales.invoiceNumber }).from(sales)
    .where(includeExchanges ? sql`${sales.invoiceNumber} REGEXP '^S[NE][0-9]*$'`
      : sql`${sales.invoiceNumber} REGEXP '^SN[0-9]*$' AND LEFT(${sales.invoiceNumber}, 2) = BINARY 'SN'`)
    .orderBy(desc(sql`CASE WHEN CHAR_LENGTH(${sales.invoiceNumber}) = 2 THEN 0 ELSE CAST(SUBSTRING(${sales.invoiceNumber}, 3) AS DECIMAL(65, 0)) END`), asc(sales.invoiceNumber))
    .limit(1).for("update");
  const previous = latest?.invoiceNumber?.slice(2) || "0";
  if (!/^[0-9]+$/.test(previous)) {
    throw new TRPCError({ code: "CONFLICT", message: "تعذر قراءة تسلسل أرقام الفواتير" });
  }
  return previous;
}

function increment(previous: string) {
  const suffix = (BigInt(previous) + 1n).toString().padStart(4, "0");
  if (suffix.length > 18) {
    throw new TRPCError({ code: "CONFLICT", message: "تجاوز تسلسل أرقام الفواتير الحد المتاح" });
  }
  return suffix;
}

export async function nextSalesInvoiceNumber(tx: any, last: string | null): Promise<string> {
  let suffix = increment(last ?? await numericHighWater(tx, false));
  // An exchange renames SN to SE in place. Check both unique keys rather
  // than scanning and locking sales on every invoice, including after rollback.
  const [collision] = await tx.select({ invoiceNumber: sales.invoiceNumber }).from(sales)
    .where(inArray(sales.invoiceNumber, [`SN${suffix}`, `SE${suffix}`])).limit(1).for("update");
  if (collision) suffix = increment(await numericHighWater(tx, true));
  await tx.update(settings).set({ value: suffix }).where(eq(settings.id, MUTEX_ID));
  return `SN${suffix}`;
}
