import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { partyObligations } from "../drizzle/rem24party";
import { requireParty } from "./partyAccess";
import { userHasPermission } from "./permissionMiddleware";
import type { TRPCContext } from "./trpc";
import { xmPartyEvents } from "../drizzle/partyDirectory";

/** Expansion remains opt-in and non-production until migration and source-ledger integration pass. */
export function partyFinanceEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.MILON_PARTY_FINANCE === "1";
}
export function assertPartyFinanceEnabled() {
  if (!partyFinanceEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دورة تمويل الطرف غير مفعلة؛ يلزم اعتماد التوسعة والتحقق من دفاتر المصادر" });
}
export async function authorizeFinancialParty(tx: any, ctx: TRPCContext, partyId: string, write = true) {
  assertPartyFinanceEnabled();
  const party = await requireParty(tx, ctx, `party:${partyId}`, write);
  if (party.storeId !== ctx.user!.storeId) throw new TRPCError({ code: "NOT_FOUND", message: "الطرف غير موجود في متجرك" });
  return party;
}
export async function attachPartyObligation(tx: any, ctx: TRPCContext, input: {
  partyId: string; debtId: string; customerProfileId?: string | null;
  relationship: string; sourceReference: string; reason: string;
}) {
  if (!(await userHasPermission(ctx.user, "debtsManage")) || !(await userHasPermission(ctx.user, "accountingManage")))
    throw new TRPCError({ code: "FORBIDDEN", message: "يلزم إذن إدارة الديون والحسابات لربط الالتزام" });
  await authorizeFinancialParty(tx, ctx, input.partyId);
  const storeId = ctx.user!.storeId;
  if (input.customerProfileId) {
    const [links] = await tx.execute(sql`SELECT party_id FROM xm_party_links WHERE store_id=${storeId}
      AND BINARY source_key=BINARY ${`customer:${input.customerProfileId}`} FOR UPDATE`);
    if (!Array.isArray(links) || links.length !== 1 || links[0].party_id !== input.partyId)
      throw new TRPCError({ code: "CONFLICT", message: "ملف العميل غير مرتبط حصراً بالطرف المحدد" });
  }
  const [existing] = await tx.select().from(partyObligations).where(and(eq(partyObligations.storeId, storeId), eq(partyObligations.debtId, input.debtId))).limit(1).for("update");
  if (existing) {
    if (existing.partyId !== input.partyId || existing.relationship !== input.relationship || existing.sourceReference !== input.sourceReference) throw new TRPCError({ code: "CONFLICT", message: "الالتزام مرتبط بطرف آخر؛ لا تنقل التاريخ المالي" });
    return existing.id as string;
  }
  const id = nanoid();
  await tx.insert(partyObligations).values({ id, storeId, partyId: input.partyId, debtId: input.debtId,
    relationship: input.relationship, sourceReference: input.sourceReference, reason: input.reason, userId: ctx.user!.userId });
  await tx.insert(xmPartyEvents).values({ id: nanoid(), storeId, partyKey: `party:${input.partyId}`, action: "obligation_link",
    details: JSON.stringify({ debtId: input.debtId, relationship: input.relationship, sourceReference: input.sourceReference, reason: input.reason }), userId: ctx.user!.userId });
  return id;
}
