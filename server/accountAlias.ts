import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { xmParties as party } from '../drizzle/partyDirectory';
import { customerNameKey, customerPhoneKey, escapeCustomerLike } from '../shared/customerDirectory';
import type { db } from './db';
import type { TRPCContext } from './trpc';
import { isUnifiedOn } from './unifiedGate';
import { userHasPermission } from './permissionMiddleware';

// Keep the outer qualifier inside correlated subqueries even for single-table Drizzle selects.
const outerCustomer = () => sql.raw('`store_customers`.`id`');
const outerStore = () => sql.raw('`store_customers`.`store_id`');
const outerParty = () => sql.raw('`xm_parties`.`id`');

// The operational directory stays available without accounting rights. Aliases
// are an extra, permission-scoped search term, never a substitute for a link.
export async function directoryRights(ctx: TRPCContext) {
  const store = ctx.user?.storeId;
  if (!ctx.user || !store || !isUnifiedOn(store, 'read') || !await userHasPermission(ctx.user,'accountingView')) return;
  const [phone, manage, delivery, he, hp, ha, hr] = await Promise.all((['salesAdd','accountingManage','salesView','hrEmployeesView','hrPayrollView','hrAdvancesView','hrRewardsView'] as const).map(k=>userHasPermission(ctx.user!,k)));
  return { store, phone, manage, delivery, employee: he && hp && ha && hr };
}
type Rights = NonNullable<Awaited<ReturnType<typeof directoryRights>>>;
function protectedLinks(r: Rights, id: SQL) {
  // Physical links, even stale ones, remain sensitive. Only customer links
  // to an active card in this store may contribute an alternative spelling.
  return sql`NOT EXISTS (SELECT 1 FROM xm_party_links h WHERE h.store_id=${r.store} AND h.party_id=${id}
    AND ((${r.employee?1:0}=0 AND h.role='employee') OR (${r.delivery?1:0}=0 AND h.role='delivery')))`;
}
function prefix(s:string){return `${escapeCustomerLike(s)}%`;}
export function linkedAlias(r: Rights, query: string): SQL | undefined {
  const q=customerNameKey(query), phone=customerPhoneKey(query);
  if (!q) return;
  return sql`EXISTS (SELECT 1 FROM xm_party_links al INNER JOIN xm_parties ap
    ON ap.store_id=al.store_id AND ap.id=al.party_id AND ap.archived=0
    WHERE al.store_id=${r.store} AND al.role='customer' AND al.source_key=CONCAT('customer:',${outerCustomer()})
      AND BINARY al.source_key=BINARY CONCAT('customer:',${outerCustomer()}) AND ${outerStore()}=${r.store}
      AND ${protectedLinks(r,sql`ap.id`)} AND (ap.name_key LIKE ${prefix(q)} ESCAPE '!'
       OR ap.code LIKE ${prefix(query.trim().toUpperCase())} ESCAPE '!' OR ap.id=${query.trim()}
       ${r.phone && phone?sql`OR ap.phone LIKE ${prefix(phone)} ESCAPE '!'`:sql``}))`;
}
export async function aliasMatch(ctx:TRPCContext,query:string): Promise<SQL | undefined> {
  const r=await directoryRights(ctx);
  return r ? linkedAlias(r,query) : undefined;
}
export async function unassignedParties(reader:Pick<typeof db,'select'>,r:Rights,query:string,offset:number) {
  const key=customerNameKey(query), phone=customerPhoneKey(query);
  if(!key || !r.phone || !r.manage) return { unlinked: [], unlinkedHasMore: false };
  // Independent from customer pages; one bounded lookahead reveals continuation.
  const rows = await reader.select({id:party.id,name:party.name,code:party.code,version:party.version,phone:party.phone})
    .from(party).where(and(eq(party.storeId,r.store),eq(party.archived,false),
      protectedLinks(r,outerParty()),
      sql`NOT EXISTS (SELECT 1 FROM xm_party_links l WHERE l.store_id=${r.store} AND l.party_id=${outerParty()} AND l.role IN ('customer','employee','delivery'))`,
      or(sql`${party.nameKey} LIKE ${prefix(key)} ESCAPE '!'`,sql`${party.code} LIKE ${prefix(query.trim().toUpperCase())} ESCAPE '!'`,eq(party.id,query.trim()),phone?sql`${party.phone} LIKE ${prefix(phone)} ESCAPE '!'`:undefined)))
    .orderBy(party.nameKey,party.id).limit(7).offset(offset);
  return { unlinked: rows.slice(0,6), unlinkedHasMore: rows.length > 6 };
}

// Called during preflight and again after the existing store lock. A match
// adds an explicit review candidate; it cannot select or combine two people.
export async function unlinkedMatches(reader:Pick<typeof db,'select'>, store:string,name:string,phone:string|null,lock:boolean) {
  const q=reader.select({id:party.id,publicCode:party.code,name:party.name,phone:party.phone,version:party.version}).from(party)
    .where(and(eq(party.storeId,store),eq(party.archived,false),
      sql`NOT EXISTS (SELECT 1 FROM xm_party_links l WHERE l.store_id=${store} AND l.party_id=${outerParty()} AND l.role IN ('customer','employee','delivery'))`,
      or(eq(party.nameKey,name),phone?eq(party.phone,phone):undefined)))
    .orderBy(party.id).limit(21);
  const rows=lock?await q.for('update'):await q;
  if(rows.length>20) throw new TRPCError({code:'PRECONDITION_FAILED',message:'راجع الحسابات المتشابهة في الدليل'});
  return rows.map(x=>({...x,id:`party:${x.id}`}));
}
