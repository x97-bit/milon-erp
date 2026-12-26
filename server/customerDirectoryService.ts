import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, or, sql } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { stores, auditLog } from "../drizzle/schema";
import {
  CUSTOMER_DIRECTORY_PAGE_SIZE,
  customerNameKey,
  customerPhoneKey,
  escapeCustomerLike,
  type CustomerDirectoryItem,
  type CustomerDirectorySearchResult,
  type customerDirectoryCreateSchema,
  type CustomerDirectorySearchInput,
  normalizeNewCustomerPhone,
  type customerDirectoryUpdateSchema,
  type customerDirectoryExactPhoneSchema,
} from "../shared/customerDirectory";
import type { z } from "zod";
import type { db } from "./db";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { requireDirectoryDecision } from "./customerIdentityGuard";

type DirectoryDatabase = Pick<typeof db, "select" | "transaction">;
type CreatePayload = z.output<typeof customerDirectoryCreateSchema>;

// Explicit projection: never leak store ids, private hashes, totals or balances.
const itemFields = {
  id: storeCustomers.id,
  publicCode: storeCustomers.publicCode,
  name: storeCustomers.name,
  phone: storeCustomers.phone,
  note: storeCustomers.note,
};
const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function generateCustomerPublicCode(): string {
  const characters = Array.from(randomBytes(10), byte => CODE_ALPHABET[byte & 31]).join("");
  return `C-${characters.slice(0, 5)}-${characters.slice(5)}`;
}
class PublicCodeCollision extends Error {}

export async function searchCustomerDirectory(
  database: DirectoryDatabase,
  storeId: string,
  input: CustomerDirectorySearchInput,
  alias?: import("drizzle-orm").SQL,
): Promise<CustomerDirectorySearchResult> {
  const nameKey = customerNameKey(input.query);
  if (!nameKey) return { items: [], exactNameCount: 0, hasMore: false };
  const phoneKey = customerPhoneKey(input.query);
  const exactName = sql`${storeCustomers.nameKey} COLLATE utf8mb4_bin = ${nameKey}`;
  // Prefix lookup can use the store/name, store/phone and store/code indexes.
  // Do not perform unbounded leading-wildcard scans over all tenant profiles.
  const match = or(
    sql`${storeCustomers.nameKey} LIKE ${`${escapeCustomerLike(nameKey)}%`} ESCAPE '!'`,
    alias, eq(storeCustomers.id, input.query.trim()),
    phoneKey ? sql`${storeCustomers.phoneKey} LIKE ${`${escapeCustomerLike(phoneKey)}%`} ESCAPE '!'` : undefined,
    sql`${storeCustomers.publicCode} LIKE ${`${escapeCustomerLike(input.query.trim().toUpperCase())}%`} ESCAPE '!'`,
  );
  const [rows, totals] = await Promise.all([
    database.select({ id: itemFields.id, publicCode: itemFields.publicCode, name: itemFields.name, phone: itemFields.phone }).from(storeCustomers)
      .where(and(eq(storeCustomers.storeId, storeId), match))
      .orderBy(desc(exactName), asc(storeCustomers.nameKey), asc(storeCustomers.id))
      .limit(CUSTOMER_DIRECTORY_PAGE_SIZE + 1).offset(input.offset ?? 0),
    // Independent full-name total, NOT page length and NOT all matching names.
    database.select({ total: count() }).from(storeCustomers)
      .where(and(eq(storeCustomers.storeId, storeId), exactName)),
  ]);
  return {
    items: rows.slice(0, CUSTOMER_DIRECTORY_PAGE_SIZE),
    exactNameCount: Number(totals[0]?.total ?? 0),
    hasMore: rows.length > CUSTOMER_DIRECTORY_PAGE_SIZE,
  };
}

function retryableTransactionError(error: unknown): boolean {
  let cause: unknown = error;
  for (let depth = 0; depth < 5 && cause && typeof cause === "object"; depth++) {
    const current = cause as { code?: string; errno?: number; cause?: unknown };
    if (current.code === "ER_LOCK_DEADLOCK" || current.code === "ER_LOCK_WAIT_TIMEOUT" ||
      current.errno === 1213 || current.errno === 1205 || current.errno === 9007) return true;
    cause = current.cause;
  }
  return false;
}

export async function createDirectoryCustomer(
  database: DirectoryDatabase,
  storeId: string,
  input: CreatePayload,
  actorId?: string,
  checkParties = false,
): Promise<CustomerDirectoryItem> {
  const phone = input.phone || null;
  const note = input.note || null;
  // Compare canonical DISPLAY payload, not nameKey/phoneKey: those aren't identity.
  const payloadHash = hash(JSON.stringify({ name: input.name, phone, note }));
  const requestKeyHash = hash(input.requestId);
  const id = randomUUID();
  let codeCollisions = 0;
  let transactionRetries = 0;
  let publicCode = generateCustomerPublicCode();

  for (;;) {
    try {
      return await database.transaction(async transaction => {
        // Share the parent lock used by deletion/deactivation. Preflight alone races
        // teardown; a profile must never be inserted after its store disappeared.
        const [store] = await transaction.select({ id: stores.id }).from(stores)
          .where(and(eq(stores.id, storeId), eq(stores.isActive, true))).limit(1).for("update");
        if (!store) throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير فعّال" });
        // Replays must not conflict with their own already committed profile. Serialize
        // different request IDs (including different tills) on the same parent lock.
        let reviewed = null;
        if (customerWorkflowEnabled()) {
          const [replay] = await transaction.select({ ...itemFields, payloadHash: storeCustomers.payloadHash })
            .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.requestKeyHash, requestKeyHash)))
            .limit(1).for("update");
          if (replay) {
            if (replay.payloadHash !== payloadHash) throw new TRPCError({ code: "CONFLICT", message: "استُخدم معرّف الطلب لبيانات مختلفة. استخدم طلباً جديداً." });
            return { id: replay.id, publicCode: replay.publicCode, name: replay.name, phone: replay.phone, note: replay.note };
          }
          reviewed = await requireDirectoryDecision(transaction, storeId, actorId, input, checkParties);
        }
        // INSERT obtains the unique create-key lock. The no-op never overwrites
        // the first payload. Unlike pre-read/insert, this survives concurrent
        // requests and lost responses, including REPEATABLE READ snapshots.
        await transaction.insert(storeCustomers).values({
          id, storeId, publicCode, name: input.name, nameKey: customerNameKey(input.name),
          phone, phoneKey: phone ? customerPhoneKey(phone) : null, note,
          requestKeyHash, payloadHash,
        }).onDuplicateKeyUpdate({ set: { id: sql`${storeCustomers.id}` } });
        const [stored] = await transaction.select({ ...itemFields, payloadHash: storeCustomers.payloadHash })
          .from(storeCustomers)
          .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.requestKeyHash, requestKeyHash)))
          .limit(1).for("update");
        if (!stored) throw new PublicCodeCollision();
        if (stored.payloadHash !== payloadHash) {
          throw new TRPCError({ code: "CONFLICT", message: "استُخدم معرّف الطلب لبيانات مختلفة. استخدم طلباً جديداً." });
        }
        if (reviewed && actorId && stored.id === id) {
          await transaction.insert(auditLog).values({ id: randomUUID(), storeId, userId: actorId,
            action: "customer_profile.distinct_confirmed", resource: "store_customer", resourceId: id,
            details: JSON.stringify({ ...reviewed, scope: input.scope ?? "sale" }) });
        }
        return { id: stored.id, publicCode: stored.publicCode, name: stored.name, phone: stored.phone, note: stored.note };
      });
    } catch (error) {
      if (error instanceof PublicCodeCollision) {
        if (++codeCollisions >= 5) throw new TRPCError({ code: "CONFLICT", message: "تعذر إصدار رمز الزبون. أعد المحاولة." });
        publicCode = generateCustomerPublicCode();
        continue;
      }
      if (retryableTransactionError(error)) {
        // TiDB may reject the outer COMMIT, after the callback has returned.
        // Check a fresh committed view, never the failed transaction's result.
        const [committed] = await database.select({ ...itemFields, payloadHash: storeCustomers.payloadHash })
          .from(storeCustomers)
          .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.requestKeyHash, requestKeyHash)))
          .limit(1);
        if (committed) {
          if (committed.payloadHash !== payloadHash) throw new TRPCError({ code: "CONFLICT", message: "استُخدم معرّف الطلب لبيانات مختلفة. استخدم طلباً جديداً." });
          return { id: committed.id, publicCode: committed.publicCode, name: committed.name, phone: committed.phone, note: committed.note };
        }
        // Only the idempotent directory insert is retried. No sale or debt is replayed.
        if (transactionRetries++ < 2) continue;
      }
      throw error;
    }
  }
}

/** Opaque concurrency token; no identity inference or modification of snapshots. */
export function directoryProfileVersion(profile: CustomerDirectoryItem): string {
  return hash(JSON.stringify([profile.id, profile.publicCode, profile.name, profile.phone, profile.note ?? null]));
}

export async function readDirectoryCustomer(database: DirectoryDatabase, storeId: string, id: string) {
  const [profile] = await database.select(itemFields).from(storeCustomers)
    .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, id))).limit(1);
  if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "ملف الزبون غير متاح" });
  return { ...profile, version: directoryProfileVersion(profile) };
}

/** Intake selection is an exact same-store read, not permission to open profile details. */
export async function readMaintenanceDirectoryCustomer(database: DirectoryDatabase, storeId: string, id: string) {
  const [profile] = await database.select({ id: itemFields.id, publicCode: itemFields.publicCode, name: itemFields.name, phone: itemFields.phone })
    .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, id))).limit(1);
  if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "ملف الزبون غير متاح" });
  return { id: profile.id, publicCode: profile.publicCode, name: profile.name, phone: profile.phone };
}

/** Exact-phone lookup is store-wide and independently paginated, never a suggestion-page heuristic. */
export async function exactDirectoryPhone(database: DirectoryDatabase, storeId: string, input: z.input<typeof customerDirectoryExactPhoneSchema>) {
  const key = customerPhoneKey(input.phone);
  if (!key) return { items: [], total: 0, hasMore: false };
  const where = and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.phoneKey, key));
  const [rows, totals] = await Promise.all([
    database.select({ id: itemFields.id, publicCode: itemFields.publicCode, name: itemFields.name, phone: itemFields.phone })
      .from(storeCustomers).where(where).orderBy(asc(storeCustomers.id))
      .limit(CUSTOMER_DIRECTORY_PAGE_SIZE + 1).offset(input.offset ?? 0),
    database.select({ total: count() }).from(storeCustomers).where(where),
  ]);
  return { items: rows.slice(0, CUSTOMER_DIRECTORY_PAGE_SIZE), total: Number(totals[0]?.total ?? 0), hasMore: rows.length > CUSTOMER_DIRECTORY_PAGE_SIZE };
}

export async function updateDirectoryCustomer(database: DirectoryDatabase, storeId: string, userId: string, input: z.output<typeof customerDirectoryUpdateSchema>, rights?: import('./customerIdentityGuard').IdentityPartyRights) {
  return database.transaction(async transaction => {
    const [store] = await transaction.select({ id: stores.id, owner: stores.ownerOpenId }).from(stores)
      .where(and(eq(stores.id, storeId), eq(stores.isActive, true))).limit(1).for("update");
    if (!store || store.owner !== userId) throw new TRPCError({ code: "FORBIDDEN", message: "تعديل الملف مخصص لمالك المتجر" });
    const [profile] = await transaction.select(itemFields).from(storeCustomers)
      .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, input.id))).limit(1).for("update");
    if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "ملف الزبون غير متاح" });
    // Preserve an unchanged historical phone exactly; validate only new input.
    const requestedPhone = input.phone?.trim() || null;
    const phone = requestedPhone === profile.phone ? profile.phone : normalizeNewCustomerPhone(requestedPhone || "");
    if (phone === null && requestedPhone) throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل رقم هاتف عراقي صحيح" });
    const updated = { ...profile, name: input.name, phone: phone || null, note: input.note || null };
    // A retry after a lost acknowledgement succeeds only for the exact already-saved payload.
    if (directoryProfileVersion(profile) !== input.version) {
      if (directoryProfileVersion(profile) === directoryProfileVersion(updated)) return { ...profile, canEdit: true, version: directoryProfileVersion(profile) };
      throw new TRPCError({ code: "CONFLICT", message: "تغير الملف؛ أعد تحميله قبل الحفظ" });
    }
    // Historical duplicates must not prevent a note-only change. Never rewrite another profile.
    const identityChanged = customerNameKey(profile.name) !== customerNameKey(updated.name) ||
      customerPhoneKey(profile.phone || "") !== customerPhoneKey(updated.phone || "");
    const decision = identityChanged ? await requireDirectoryDecision(transaction, storeId, userId, input, rights ?? false) : null;
    await transaction.update(storeCustomers).set({ name: updated.name, nameKey: customerNameKey(updated.name), phone: updated.phone, phoneKey: updated.phone ? customerPhoneKey(updated.phone) : null, note: updated.note })
      .where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, profile.id)));
    // Same transaction as the edit: a missing audit write cannot silently succeed.
    await transaction.insert(auditLog).values({ id: randomUUID(), storeId, userId, action: "customer_profile.updated", resource: "store_customer", resourceId: profile.id,
      details: JSON.stringify({ ...decision, fields: ["name", "phone", "note"].filter(field => profile[field as keyof typeof profile] !== updated[field as keyof typeof updated]), previousVersion: input.version, version: directoryProfileVersion(updated) }) });
    return { ...updated, canEdit: true, version: directoryProfileVersion(updated) };
  });
}
