import { TRPCError } from "@trpc/server";
import bcrypt from "bcryptjs";
import { eq, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { auditLog, storeMembers, stores, users } from "../drizzle/schema";
import type { db } from "./db";

type NewStoreInput = {
  name: string;
  slug: string;
  ownerUsername: string;
  ownerPassword: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  currency: string;
  secondaryCurrency: string;
  exchangeRate: string;
  taxNumber?: string;
};

class NewStoreCollision extends Error {}

function isDuplicateKey(error: unknown): boolean {
  // Drizzle wraps driver errors in `cause`. Never include the query, params, or
  // driver error in the public error or its cause (they can contain the hash).
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: string; errno?: number; cause?: unknown };
    if (candidate.code === "ER_DUP_ENTRY" || candidate.errno === 1062) return true;
    current = candidate.cause;
  }
  return false;
}

/** Only creates new records. The caller may notify only after this resolves. */
export async function createNewStoreOwner(
  database: Pick<typeof db, "transaction">,
  input: NewStoreInput,
  actor: { userId: string; name?: string | null },
): Promise<{ id: string; success: true }> {
  try {
    const id = nanoid();
    const openId = `owner_${nanoid()}`;
    const now = new Date();
    const password = await bcrypt.hash(input.ownerPassword, 12);

    await database.transaction(async tx => {
      // Match the canonical login even for older mixed-case/space-padded rows.
      // Existing unique indexes on username, openId, and slug are the final
      // concurrency guards; never upsert/reuse a pre-existing identity.
      const [existingUser] = await tx.select({ openId: users.openId }).from(users)
        .where(or(sql`lower(trim(${users.username})) = ${input.ownerUsername}`, eq(users.openId, openId))).limit(1);
      const [existingStore] = await tx.select({ id: stores.id }).from(stores)
        .where(or(eq(stores.slug, input.slug), eq(stores.ownerOpenId, openId))).limit(1);
      const [existingMembership] = await tx.select({ id: storeMembers.id }).from(storeMembers)
        .where(eq(storeMembers.userOpenId, openId)).limit(1);
      if (existingUser || existingStore || existingMembership) throw new NewStoreCollision();

      await tx.insert(stores).values({
        id,
        name: input.name,
        slug: input.slug,
        ownerOpenId: openId,
        phone: input.phone || null,
        email: input.email || null,
        address: input.address || null,
        city: input.city || null,
        country: input.country || null,
        currency: input.currency,
        secondaryCurrency: input.secondaryCurrency,
        exchangeRate: input.exchangeRate,
        taxNumber: input.taxNumber || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(users).values({
        openId,
        storeId: id,
        employeeId: null,
        name: input.name,
        displayName: input.name,
        email: null,
        loginMethod: "credentials",
        username: input.ownerUsername,
        password,
        role: "store_admin",
        isActive: true,
        storeName: input.name,
        createdAt: now,
        updatedAt: now,
        lastSignedIn: now,
        lastLogin: null,
      });
      await tx.insert(storeMembers).values({
        id: nanoid(),
        storeId: id,
        userOpenId: openId,
        role: "owner",
        displayName: input.name,
        isActive: true,
        joinedAt: now,
        updatedAt: now,
      });
      await tx.insert(auditLog).values({
        id: nanoid(),
        storeId: id,
        userId: actor.userId,
        action: "store_created",
        resource: "stores",
        resourceId: id,
        details: JSON.stringify({ name: input.name, createdBy: actor.name }),
        createdAt: now,
      });
    });
    return { id, success: true };
  } catch (error) {
    if (error instanceof NewStoreCollision || isDuplicateKey(error)) {
      throw new TRPCError({ code: "CONFLICT", message: "اسم المستخدم أو رابط المتجر مستخدم مسبقاً. اختر قيماً أخرى" });
    }
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إنشاء المتجر وحساب المالك. لم يتم حفظ أي بيانات جزئية" });
  }
}
