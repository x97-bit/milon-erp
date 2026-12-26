import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { PartyRole } from "../shared/unified";
import { authorized, rows, type Access, type Tx } from "./unifiedDirectory";
import { userHasPermission } from "./permissionMiddleware";
import { partyDenied } from "./partyAccess";
import type { TRPCContext } from "./trpc";

export const reviewSchema = z.object({
  page: z.number().int().min(1).max(1000000).default(1),
  limit: z.number().int().min(1).max(50).default(20),
  section: z.enum(["similar", "customer", "supplier", "debt"]).default("similar"),
}).strict();
export type ReviewSection = z.output<typeof reviewSchema>["section"];
type ReviewLink = { role: PartyRole; sourceKey: string; name: string };
type Identity = { id: string; name: string; code: string; links: ReviewLink[] };
export type ReviewItem = Identity & {
  sourceKey: string | null;
  other: Identity | null;
};
const sources = {
  customer: sql`store_customers`, supplier: sql`suppliers`,
  delivery: sql`delivery_companies`, employee: sql`hr_employees`,
};
const roles: PartyRole[] = ["customer", "supplier", "delivery", "employee"];
const active = (role: PartyRole) => role === "employee" ? sql`s.is_archived=0`
  : role === "delivery" ? sql`s.is_active=1` : sql`1=1`;

// Apply to BOTH members before counting or pagination. Even the existence of an
// HR/delivery identity must not leak through a duplicate count or a peer link.
function visibleIdentity(alias: "p" | "peer", rights: Access): SQL {
  const a = sql.identifier(alias);
  const hidden = roles.filter(role => !rights.visible[role]);
  return sql`${a}.archived=0 ${hidden.length ? sql`AND NOT EXISTS (
    SELECT 1 FROM xm_party_links hidden WHERE hidden.store_id=${a}.store_id
    AND BINARY hidden.party_id=BINARY ${a}.id AND hidden.role IN (${sql.join(hidden.map(role => sql`${role}`), sql`, `)}))` : sql``}`;
}
function similarFrom(store: string, rights: Access) {
  return sql`FROM xm_parties p JOIN xm_parties peer ON peer.store_id=p.store_id
    AND BINARY p.id < BINARY peer.id
    AND ((NULLIF(p.name_key,'') IS NOT NULL AND BINARY peer.name_key=BINARY p.name_key)
      ${rights.phone ? sql`OR (NULLIF(p.phone,'') IS NOT NULL AND BINARY peer.phone=BINARY p.phone)` : sql``})
    WHERE p.store_id=${store} AND ${visibleIdentity("p", rights)} AND ${visibleIdentity("peer", rights)}`;
}
function sourceFrom(store: string, role: "customer" | "supplier") {
  return sql`FROM ${sources[role]} s WHERE s.store_id=${store}
    AND NOT EXISTS (SELECT 1 FROM xm_party_links l WHERE l.store_id=s.store_id
      AND BINARY l.source_key=BINARY CONCAT(${role + ":"},s.id))`;
}
function debtFrom(store: string) {
  // A debt account is unresolved if no same-store customer profile is linked to
  // a central identity. Never infer ownership from its historical name/phone.
  return sql`FROM debts d LEFT JOIN store_customers s ON s.store_id=d.store_id
    AND BINARY s.id=BINARY d.customer_profile_id WHERE d.store_id=${store}
    AND (s.id IS NULL OR NOT EXISTS (SELECT 1 FROM xm_party_links l
      WHERE l.store_id=d.store_id AND BINARY l.source_key=BINARY CONCAT('customer:',s.id)))`;
}
async function attachLinks(tx: Tx, store: string, rights: Access, items: ReviewItem[]) {
  const identities = items.flatMap(item => item.other ? [item, item.other] : [item]);
  if (!identities.length) return;
  const permitted = roles.filter(role => rights.visible[role]);
  if (!permitted.length) return;
  const ids = sql.join([...new Set(identities.map(item => item.id))].map(id => sql`${id}`), sql`, `);
  const links = await rows<ReviewLink & { partyId: string }>(tx, sql.join(permitted.map(role => sql`
    SELECT l.party_id partyId,l.source_key sourceKey,${role} role,s.name
    FROM xm_party_links l JOIN ${sources[role]} s ON s.store_id=l.store_id
    AND BINARY l.source_key=BINARY CONCAT(${role + ":"},s.id)
    WHERE l.store_id=${store} AND l.role=${role} AND l.party_id IN (${ids}) AND ${active(role)}`), sql` UNION ALL `));
  for (const item of identities) item.links = links.filter(link => link.partyId === item.id
    && permitted.includes(link.role) && link.sourceKey.startsWith(link.role + ":"))
    .map(({ role, sourceKey, name }) => ({ role, sourceKey, name }));
}

export async function readReview(tx: Tx, ctx: TRPCContext, input: z.output<typeof reviewSchema>) {
  const { storeId, rights } = await authorized(tx, ctx);
  if (!(await userHasPermission(ctx.user, "accountingManage"))) return partyDenied();
  const allowed: Record<ReviewSection, boolean> = {
    similar: true, customer: rights.visible.customer,
    supplier: rights.visible.supplier, debt: rights.can.debt,
  };
  if (!allowed[input.section]) return partyDenied();
  const fragments = {
    similar: similarFrom(storeId, rights), customer: sourceFrom(storeId, "customer"),
    supplier: sourceFrom(storeId, "supplier"), debt: debtFrom(storeId),
  };
  const counts: Record<ReviewSection, number | null> = {
    similar: null, customer: null, supplier: null, debt: null,
  };
  for (const section of ["similar", "customer", "supplier", "debt"] as const) {
    if (!allowed[section]) continue;
    const [count] = await rows<{ total: number | string }>(tx, sql`SELECT COUNT(*) total ${fragments[section]}`);
    const value = Number(count?.total);
    if (!Number.isSafeInteger(value) || value < 0) throw Error("Invalid review count");
    counts[section] = value;
  }
  type Raw = { id: string; name: string; code: string; sourceKey: string | null;
    otherId: string | null; otherName: string | null; otherCode: string | null };
  const selection = input.section === "similar"
    ? sql`p.id,p.name,p.code,NULL sourceKey,peer.id otherId,peer.name otherName,peer.code otherCode`
    : input.section === "debt"
      ? sql`d.id,COALESCE(s.name,d.customer_name) name,d.id code,CONCAT('debt:',d.id) sourceKey,NULL otherId,NULL otherName,NULL otherCode`
      : sql`s.id,s.name,${input.section === "customer" ? sql`s.public_code` : sql`s.id`} code,CONCAT(${input.section + ":"},s.id) sourceKey,NULL otherId,NULL otherName,NULL otherCode`;
  const order = input.section === "similar" ? sql`p.name_key,p.id,peer.id`
    : input.section === "debt" ? sql`d.id` : sql`s.name,s.id`;
  const data = await rows<Raw>(tx, sql`SELECT ${selection} ${fragments[input.section]}
    ORDER BY ${order} LIMIT ${input.limit + 1} OFFSET ${(input.page - 1) * input.limit}`);
  const items: ReviewItem[] = data.slice(0, input.limit).map(item => ({
    id: item.id, name: item.name, code: item.code, sourceKey: item.sourceKey, links: [],
    other: item.otherId && item.otherName && item.otherCode
      ? { id: item.otherId, name: item.otherName, code: item.otherCode, links: [] } : null,
  }));
  if (input.section === "similar") await attachLinks(tx, storeId, rights, items);
  return { counts, items, section: input.section, page: input.page, limit: input.limit,
    more: data.length > input.limit };
}
