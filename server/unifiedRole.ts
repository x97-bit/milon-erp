import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import {
  xmParties as p,
  xmPartyLinks as links,
  xmPartyEvents as events,
} from "../drizzle/partyDirectory";
import {
  customerNameKey,
  customerPhoneKey,
  normalizeNewCustomerPhone,
} from "../shared/customerDirectory";
import { createDirectoryCustomer } from "./customerDirectoryService";
import { assertSupplierIdentityAvailable } from "./supplierIdentityGuard";
import { partyDenied, requireParty } from "./partyAccess";
import type { TRPCContext } from "./trpc";
import { authorized, identityId, type Tx } from "./unifiedDirectory";
import { assertDeliveryDistinct } from "./unifiedDeliveryGuard";

export const addRoleSchema = z
  .object({
    id: identityId,
    version: z.number().int().positive(),
    role: z.enum(["customer", "supplier", "delivery"]),
    confirmed: z.literal(true),
    requestId: z.string().uuid(),
  })
  .strict();
function conflict(message = "ACCOUNT_CHANGED"): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
export async function createRole(
  tx: Tx,
  ctx: TRPCContext,
  input: z.output<typeof addRoleSchema>
) {
  const { rights, storeId } = await authorized(tx, ctx, true);
  const { role, id, version } = input;
  if (!ctx.user || !rights.roles.includes(role)) return partyDenied();
  const userId = ctx.user.userId,
    partyKey = "party:" + id;
  await requireParty(tx, ctx, partyKey, true);
  const [party] = await tx
    .select()
    .from(p)
    .where(and(eq(p.storeId, storeId), eq(p.id, id), eq(p.archived, false)))
    .limit(1)
    .for("update");
  if (
    !party ||
    party.id !== id ||
    (role === "delivery" && party.kind !== "company")
  )
    return partyDenied();
  // Durable receipt in the existing append-only event log. A replay after unlink never relinks.
  const token = createHash("sha256")
    .update(JSON.stringify(["unified-role-v1", storeId, input.requestId]))
    .digest("hex");
  const [receipt] = await tx
    .select()
    .from(events)
    .where(and(eq(events.id, token), eq(events.storeId, storeId)))
    .limit(1)
    .for("update");
  if (receipt) {
    if (
      receipt.userId !== userId ||
      receipt.partyKey !== partyKey ||
      receipt.action !== "role_created"
    )
      return conflict();
    const saved = z
      .object({ role: z.string(), version: z.number(), sourceKey: z.string() })
      .parse(JSON.parse(receipt.details));
    if (saved.role !== role || saved.version !== version) return conflict();
    return { id, sourceKey: saved.sourceKey };
  }
  if (party.version !== version) return conflict();
  const [prior] = await tx
    .select()
    .from(links)
    .where(
      and(
        eq(links.storeId, storeId),
        eq(links.partyId, id),
        eq(links.role, role)
      )
    )
    .limit(1)
    .for("update");
  if (prior) return conflict("ROLE_IN_USE");
  const name = party.name,
    phone = normalizeNewCustomerPhone(party.phone ?? "");
  if (phone === null || !customerNameKey(name))
    return conflict("IDENTITY_REVIEW_REQUIRED");
  let profile: string = randomUUID();
  if (role === "customer") {
    // Reuse the existing customer match policy, public code and scoped request guard in a savepoint.
    const item = await createDirectoryCustomer(
      tx,
      storeId,
      { name, phone, scope: "sale", requestId: "party:" + token },
      userId
    );
    profile = item.id;
  } else if (role === "supplier") {
    await assertSupplierIdentityAvailable(tx, storeId, { name, phone });
    const t = schema.suppliers;
    const [similar] = await tx
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.storeId, storeId),
          or(
            eq(t.name, name),
            phone ? eq(t.phone, customerPhoneKey(phone)!) : undefined
          )
        )
      )
      .limit(1)
      .for("update");
    if (similar) return conflict("IDENTITY_REVIEW_REQUIRED");
    await tx
      .insert(t)
      .values({
        id: profile,
        storeId,
        name,
        phone: phone || null,
        userId,
        address: party.address,
      });
  } else {
    await assertDeliveryDistinct(tx, storeId, { name, phone });
    await tx
      .insert(schema.deliveryCompanies)
      .values({ id: profile, storeId, name, phone: phone || null });
  }
  const sourceKey = role + ":" + profile;
  await tx
    .insert(links)
    .values({
      id: randomUUID(),
      storeId,
      partyId: id,
      sourceKey,
      role,
      userId,
    });
  await tx
    .update(p)
    .set({ version: version + 1 })
    .where(and(eq(p.storeId, storeId), eq(p.id, id), eq(p.version, version)));
  await tx
    .insert(events)
    .values({
      id: token,
      storeId,
      userId,
      partyKey,
      action: "role_created",
      details: JSON.stringify({ role, version, sourceKey }),
    });
  return { id, sourceKey };
}
