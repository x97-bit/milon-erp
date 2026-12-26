import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { userHasPermission } from "./permissionMiddleware";
import { partyDenied, requirePartyStore } from "./partyAccess";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";
import { isUnifiedOn } from "./unifiedGate";
import type { TRPCContext } from "./trpc";
import {
  customerNameKey,
  customerPhoneKey,
  escapeCustomerLike,
} from "../shared/customerDirectory";
import { partyRoles, type UnifiedHit, type PartyRole } from "../shared/unified";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const identityId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const pagination = {
  q: z.string().trim().max(140).default(""),
  page: z.number().int().min(1).max(1000000).default(1),
  limit: z.number().int().min(1).max(50).default(20),
};
export const lookupSchema = z
  .object({
    ...pagination,
    role: z.enum(partyRoles).optional(),
    kind: z.enum(["person", "company"]).optional(),
  })
  .strict();
export const selectionContext = z.literal("delivery-settlement").optional();
export const searchSchema = lookupSchema.extend({ context: selectionContext })
  .superRefine((input, ctx) => {
    if (input.context && ((input.role && input.role !== "delivery") ||
      (input.kind && input.kind !== "company")))
      ctx.addIssue({ code: "custom", message: "Delivery settlement requires a company delivery profile" });
  });
type SelectionHit = UnifiedHit & { deliveryInactive?: boolean };
export async function access(ctx: TRPCContext) {
  const has = (key: Parameters<typeof userHasPermission>[1]) =>
    userHasPermission(ctx.user, key);
  const [
    account,
    manage,
    phone,
    sale,
    sv,
    pv,
    sm,
    maintenance,
    debt,
    installment,
    he,
    hp,
    ha,
    hr,
    hm,
  ] = await Promise.all(
    (
      [
        "accountingView",
        "accountingManage",
        "salesAdd",
        "salesView",
        "suppliersView",
        "purchasesView",
        "suppliersManage",
        "maintenanceView",
        "debtsView",
        "installmentsView",
        "hrEmployeesView",
        "hrPayrollView",
        "hrAdvancesView",
        "hrRewardsView",
        "hrEmployeesManage",
      ] as const
    ).map(has)
  );
  const enabled =
    isUnifiedOn(ctx.user?.storeId, "read") &&
    account &&
    !!ctx.user?.storeId &&
    ctx.user.storeId !== "default";
  const write = enabled && isUnifiedOn() && manage && customerDirectoryWritesEnabled();
  const visible = {
    customer: phone || sale || maintenance || debt || installment,
    supplier: sv && pv,
    delivery: sale,
    employee: he && hp && ha && hr,
  };
  const roles = partyRoles.filter(
    r =>
      write &&
      visible[r] &&
      (r === "supplier" ? sm : r === "employee" ? hm : phone)
  );
  return {
    enabled,
    write,
    roles,
    visible,
    phone,
    deliverySettlement: enabled && manage && visible.delivery,
    can: {
      sale,
      maintenance,
      debt,
      installment,
      supplier: visible.supplier,
      delivery: sale,
      voucher: account,
    },
  };
}
export type Access = Awaited<ReturnType<typeof access>>;
export async function authorized(tx: Tx, ctx: TRPCContext, write = false) {
  if (!isUnifiedOn(ctx.user?.storeId, "read")) return partyDenied();
  const rights = await access(ctx);
  if (!rights.enabled || (write && !rights.write)) return partyDenied();
  const storeId = await requirePartyStore(tx, ctx, write);
  return { storeId, rights };
}
export async function rows<T>(tx: Tx, query: SQL): Promise<T[]> {
  const [data] = await tx.execute(query);
  if (!Array.isArray(data)) throw Error("Invalid query result");
  return data as T[];
}
// Only static SQL identifiers; source lookup and authorization always use the same mapping.
const source = {
  customer: sql`store_customers`,
  supplier: sql`suppliers`,
  delivery: sql`delivery_companies`,
  employee: sql`hr_employees`,
};
const active = (role: PartyRole) =>
  role === "employee"
    ? sql`s.is_archived=0`
    : role === "delivery"
      ? sql`s.is_active=1`
      : sql`1=1`;
// Settlement selection is read-only and uses the existing IQD settlement balance.
// Never use this predicate for source creation or ordinary/new-order lookup.
const selectable = (role: PartyRole, settlement: boolean) =>
  settlement && role === "delivery" ? sql`s.pending_balance_dinar<>0` : active(role);
const sourceCode = (r: PartyRole) =>
  r === "customer" ? sql`s.public_code` : sql`s.id`;
const like = (v: string) => `%${escapeCustomerLike(v)}%`;
function sourceMatch(role: PartyRole, q: string, phone: boolean) {
  const pat = like(q);
  const ph = customerPhoneKey(q);
  return sql`(s.name LIKE ${pat} ESCAPE '!' OR s.id LIKE ${pat} ESCAPE '!' OR ${sourceCode(role)} LIKE ${pat} ESCAPE '!' ${role === "customer" ? sql`OR s.name_key LIKE ${like(customerNameKey(q))} ESCAPE '!'` : sql``} ${phone && role !== "employee" ? sql`OR s.phone LIKE ${like(ph || q)} ESCAPE '!'` : sql``})`;
}
export async function sourcePage(
  tx: Tx,
  store: string,
  rights: Access,
  input: z.output<typeof lookupSchema> & { role: PartyRole }
) {
  const { q, role, page, limit } = input;
  if (!rights.roles.includes(role)) return partyDenied();
  const data = await rows<{
    sourceKey: string;
    name: string;
    code: string;
    owner: string | null;
  }>(
    tx,
    sql`SELECT CONCAT(${role + ":"},s.id) sourceKey,s.name,${sourceCode(role)} code,l.party_id owner FROM ${source[role]} s LEFT JOIN xm_party_links l ON l.store_id=s.store_id AND l.source_key=CONCAT(${role + ":"},s.id) WHERE s.store_id=${store} AND ${active(role)} AND ${sourceMatch(role, q, rights.phone)} ORDER BY s.name,s.id LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`
  );
  return { items: data.slice(0, limit), more: data.length > limit };
}
export async function directory(
  tx: Tx,
  store: string,
  rights: Access,
  input: z.output<typeof searchSchema>,
  exact?: string
) {
  const { q, page, limit } = input;
  const settlement = input.context === "delivery-settlement";
  if (settlement && (!rights.deliverySettlement ||
    (input.role && input.role !== "delivery") || (input.kind && input.kind !== "company")))
    return partyDenied();
  const role = settlement ? "delivery" : input.role;
  const kind = settlement ? "company" : input.kind;
  if (role && !rights.visible[role]) return partyDenied();
  const permitted = partyRoles.filter(r => rights.visible[r]);
  const pat = like(q);
  const ph = like(customerPhoneKey(q) || q);
  const match = permitted.map(
    r =>
      sql`EXISTS(SELECT 1 FROM xm_party_links l JOIN ${source[r]} s ON s.store_id=l.store_id AND BINARY l.source_key=BINARY CONCAT(${r + ":"},s.id) WHERE l.store_id=p.store_id AND l.party_id=p.id AND l.role=${r} AND ${sourceMatch(r, q, rights.phone)})`
  );
  const data = await rows<Omit<UnifiedHit, "links">>(
    tx,
    sql`SELECT p.id,p.name,p.kind,p.code,p.version,${rights.phone ? sql`p.phone` : sql`NULL`} phone FROM xm_parties p WHERE p.store_id=${store} AND p.archived=0
 ${rights.visible.employee ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM xm_party_links h WHERE h.store_id=p.store_id AND h.party_id=p.id AND h.role='employee')`}
 ${rights.visible.delivery ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM xm_party_links h WHERE h.store_id=p.store_id AND h.party_id=p.id AND h.role='delivery')`}
 ${role ? sql`AND EXISTS(SELECT 1 FROM xm_party_links l JOIN ${source[role]} s ON s.store_id=l.store_id AND BINARY l.source_key=BINARY CONCAT(${role + ":"},s.id) WHERE l.store_id=p.store_id AND l.party_id=p.id AND l.role=${role} AND ${selectable(role, settlement)})` : sql``}
 ${kind ? sql`AND p.kind=${kind}` : sql``}
 ${exact ? sql`AND p.id=${exact} AND BINARY p.id=BINARY ${exact}` : sql``}
 ${q ? sql`AND (p.name_key LIKE ${like(customerNameKey(q))} ESCAPE '!' OR p.id LIKE ${pat} ESCAPE '!' OR p.code LIKE ${pat} ESCAPE '!' ${rights.phone ? sql`OR p.phone LIKE ${ph} ESCAPE '!' ${isUnifiedOn() ? sql`OR p.secondary_phone LIKE ${ph} ESCAPE '!'` : sql``}` : sql``} ${match.length ? sql`OR ${sql.join(match, sql` OR `)}` : sql``})` : sql``}
 ORDER BY p.name_key,p.id LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`
  );
  const items: SelectionHit[] = data
    .slice(0, limit)
    .map(p => ({ ...p, links: [] }));
  if (items.length && permitted.length) {
    const ids = sql.join(
      items.map(p => sql`${p.id}`),
      sql`, `
    );
    const links = await rows<{
      partyId: string;
      role: PartyRole;
      sourceKey: string;
      name: string | null;
      usable: number;
      inactive: number;
    }>(
      tx,
      sql.join(
        permitted.map(
          r =>
            sql`SELECT l.party_id partyId,l.role,l.source_key sourceKey,s.name,(${selectable(r, settlement)}) usable,${settlement && r === "delivery" ? sql`(s.is_active=0)` : sql`0`} inactive FROM xm_party_links l LEFT JOIN ${source[r]} s ON s.store_id=l.store_id AND BINARY l.source_key=BINARY CONCAT(${r + ":"},s.id) WHERE l.store_id=${store} AND l.role=${r} AND l.party_id IN (${ids})`
        ),
        sql` UNION ALL `
      )
    );
    const map = new Map(items.map(p => [p.id, p]));
    for (const l of links) {
      const p = map.get(l.partyId);
      if (
        !p ||
        !l.name ||
        !l.sourceKey.startsWith(l.role + ":") ||
        !permitted.includes(l.role) ||
        p.links.some(a => a.role === l.role)
      )
        return partyDenied();
      if ((!exact || settlement) && !Number(l.usable)) continue;
      p.links.push({ role: l.role, sourceKey: l.sourceKey, name: l.name });
      if (settlement && l.role === "delivery") p.deliveryInactive = !!Number(l.inactive);
    }
  }
  return { items, more: data.length > limit };
}
export async function byId(tx: Tx, store: string, rights: Access, id: string, context?: "delivery-settlement") {
  const [item] = (
    await directory(tx, store, rights, { q: "", page: 1, limit: 1, context }, id)
  ).items;
  if (!item || item.id !== id) return partyDenied();
  return item;
}
