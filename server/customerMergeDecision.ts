import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema, type db } from "./db";

export const mergeHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const MERGE_ACTION = "customer_receivable.merged";
export const MERGE_REQUEST = "customer_receivable.confirmed";
export const MAX_MEMBERS = 40;
// A choice for one exact set is not authority for another set. Limit the lookup to
// the rare multi-account path. Missing proof (including a partial restore) blocks reuse.
export function memberKey(
  store: string,
  profile: string,
  currency: string,
  members: string[],
) {
  return mergeHash([
    "customer-receivable/v1",
    store,
    profile,
    "receivable",
    currency,
    [...members].sort(),
  ]);
}
export async function approvedPrimary(
  tx: Pick<typeof db, "select">,
  store: string,
  profile: string,
  currency: string,
  ids: string[],
  lock = true,
) {
  if (
    ids.length < 2 ||
    ids.length > MAX_MEMBERS ||
    new Set(ids).size !== ids.length
  )
    return null;
  const key = memberKey(store, profile, currency, ids);
  const a = schema.auditLog;
  const recordQuery = tx
    .select()
    .from(a)
    .where(
      and(
        eq(a.id, key),
        eq(a.storeId, store),
        eq(a.action, MERGE_ACTION),
        eq(a.resourceId, profile),
      ),
    )
    .limit(1);
  const [record] = lock ? await recordQuery.for("update") : await recordQuery;
  if (
    !record ||
    record.id !== key ||
    record.storeId !== store ||
    record.action !== MERGE_ACTION ||
    record.resource !== "store_customers" ||
    record.resourceId !== profile ||
    !record.userId
  )
    return null;
  try {
    const proof = JSON.parse(record.details || "");
    if (
      proof.v !== 1 ||
      proof.currency !== currency ||
      !ids.includes(proof.primaryId) ||
      !ids.includes(proof.debtId) ||
      proof.primaryId === proof.debtId ||
      JSON.stringify(proof.members) !== JSON.stringify([...ids].sort()) ||
      !/^[a-f0-9]{64}$/.test(proof.receipt)
    )
      return null;
    const receiptQuery = tx
      .select()
      .from(a)
      .where(
        and(
          eq(a.id, proof.receipt),
          eq(a.storeId, store),
          eq(a.action, MERGE_REQUEST),
        ),
      )
      .limit(1);
    const [receipt] = lock
      ? await receiptQuery.for("update")
      : await receiptQuery;
    if (
      !receipt ||
      receipt.id !== proof.receipt ||
      receipt.userId !== record.userId ||
      receipt.storeId !== store ||
      receipt.resource !== "debts" ||
      receipt.resourceId !== proof.debtId ||
      receipt.action !== MERGE_REQUEST ||
      receipt.details !==
        JSON.stringify([key, mergeHash([key, record.details])])
    )
      return null;
    return proof.primaryId as string;
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}
