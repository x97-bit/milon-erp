import { TRPCError } from "@trpc/server";
import { and, asc, eq, gt } from "drizzle-orm";
import { customerNameKey, customerPhoneKey } from "../shared/customerDirectory";
import { schema } from "./db";
import { lockStoreFinance } from "./storeFinanceLock";

// Suppliers have a global id PK and a store_id index (with InnoDB's implicit
// PK suffix), but no persisted name/phone lookup keys. Read bounded keyset
// pages in that tenant, never OFFSET pages, per-row lookups or a global scan.
export const SUPPLIER_IDENTITY_PAGE_SIZE = 250;

type SupplierIdentity = { name: string; phone?: string | null };
type SupplierIdentityPatch = { name?: string; phone?: string | null };

function phoneKey(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  // The lookup helper returns null for non-phone historical text too. Keep that
  // text distinct from an absent phone (and from other unparseable contacts).
  return customerPhoneKey(value) ?? `raw:${value.normalize("NFC").trim()}`;
}

function sameIdentity(left: SupplierIdentity, right: SupplierIdentity): boolean {
  return customerNameKey(left.name) === customerNameKey(right.name)
    && phoneKey(left.phone) === phoneKey(right.phone);
}

function lookupFailed(cause?: unknown): never {
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "تعذر إكمال التحقق من عدم تكرار المورد. لم يتم الحفظ؛ أعد المحاولة، وإذا استمرت المشكلة تواصل مع مسؤول النظام.",
    cause,
  });
}

/**
 * Call ONLY inside the transaction that performs the supplier create/update.
 * Store -> supplier locks serialize identity decisions and writes for a tenant.
 * Locking reads see committed predecessors even under MySQL REPEATABLE READ.
 * Comparison keys never rewrite display values, link accounts or touch balances.
 */
export async function assertSupplierIdentityAvailable(
  tx: any,
  storeId: string,
  input: SupplierIdentityPatch,
  supplierId?: string,
): Promise<void> {
  await lockStoreFinance(storeId, tx);
  let identity: SupplierIdentity;
  if (supplierId !== undefined) {
    const [current] = await tx.select({
      id: schema.suppliers.id, name: schema.suppliers.name, phone: schema.suppliers.phone,
    }).from(schema.suppliers).where(and(
      eq(schema.suppliers.id, supplierId), eq(schema.suppliers.storeId, storeId),
    )).limit(1).for("update");
    // Preserve the existing route's store-scoped no-op for missing/foreign ids.
    if (!current) return;
    identity = {
      name: input.name === undefined ? current.name : input.name,
      phone: input.phone === undefined ? current.phone : input.phone,
    };
    // Historical duplicates must remain editable, including formatting-only
    // changes and descriptive/currency edits that leave lookup identity intact.
    if (sameIdentity(current, identity)) return;
  } else {
    identity = { name: input.name!, phone: input.phone };
  }

  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  while (true) {
    let candidates: Array<SupplierIdentity & { id: string; storeId: string }>;
    try {
      candidates = await tx.select({
        id: schema.suppliers.id, storeId: schema.suppliers.storeId,
        name: schema.suppliers.name, phone: schema.suppliers.phone,
      }).from(schema.suppliers).where(and(
        eq(schema.suppliers.storeId, storeId),
        cursor === undefined ? undefined : gt(schema.suppliers.id, cursor),
      )).orderBy(asc(schema.suppliers.id)).limit(SUPPLIER_IDENTITY_PAGE_SIZE).for("update");
    } catch (cause) {
      lookupFailed(cause);
    }
    if (candidates.some(candidate => candidate.storeId === storeId
      && candidate.id !== supplierId && sameIdentity(candidate, identity))) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "يوجد مورد بالاسم ورقم الهاتف نفسيهما في متجرك (ويشمل ذلك عدم وجود رقم لكليهما). افتح سجل المورد الموجود أو صحّح الاسم أو رقم الهاتف؛ لم يتم حفظ التكرار.",
      });
    }
    if (candidates.length === 0) return;
    const nextCursor = candidates[candidates.length - 1].id;
    // SQL owns collation/order; do not compare ids with JS lexical semantics.
    // A repeated/missing cursor is unsafe even on the final partial page.
    if (!nextCursor || seenCursors.has(nextCursor)) lookupFailed();
    if (candidates.length < SUPPLIER_IDENTITY_PAGE_SIZE) return;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
}
