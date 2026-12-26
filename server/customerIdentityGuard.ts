import { unlinkedMatches } from './accountAlias';
import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, ne, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { storeCustomers as profiles } from '../drizzle/customerDirectorySchema';
import { xmParties as parties } from '../drizzle/partyDirectory';
import { customerNameKey, customerPhoneKey, type customerIdentityReviewSchema } from '../shared/customerDirectory';
import type { db } from './db';

type Input = z.output<typeof customerIdentityReviewSchema>;
type Reader = Pick<typeof db,'select'>;
export type IdentityPartyRights = { store: string; manage: boolean; phone: boolean; employee: boolean; delivery: boolean };
const maximum = 50;
const requireReview = (): never => {
  throw new TRPCError({code:'PRECONDITION_FAILED',message:'IDENTITY_REVIEW_REQUIRED'});
};

// Deliberately two bounded index ranges instead of a fuzzy search or a scan of the store.
// The write path has already locked the parent store and uses current reads even under RR.
export async function reviewDirectoryIdentity(database: Reader, storeId: string, actor: string, input: Input, lock = false, checkParties: boolean | IdentityPartyRights = false) {
  const name=customerNameKey(input.name), phone=customerPhoneKey(input.phone??'');
  const select = async (key: typeof profiles.nameKey | typeof profiles.phoneKey, value: string) => {
    const query=database.select({id:profiles.id,publicCode:profiles.publicCode,name:profiles.name,phone:profiles.phone,...(input.id ? {note:profiles.note} : {})})
      .from(profiles).where(and(eq(profiles.storeId,storeId),eq(key,value),input.id?ne(profiles.id,input.id):undefined))
      .orderBy(asc(profiles.id)).limit(maximum+1);
    return lock ? await query.for('update') : await query;
  };
  const byName = await select(profiles.nameKey,name);
  const byPhone = phone ? await select(profiles.phoneKey,phone) : [];
  const candidates = new Map([...byName,...byPhone].map(row=>[row.id,row]));
  if(checkParties && !input.id) {
    for(const row of await unlinkedMatches(database,storeId,name,phone,lock))candidates.set(row.id,row);
  }
  if(input.id && typeof checkParties === 'object' && checkParties.store === storeId && checkParties.manage && checkParties.phone) {
    // Editing must include other linked accounts, not just unassigned cards.
    // A correct own customer link is the same identity; sensitive roles stay hidden.
    const outer = sql.raw('`xm_parties`.`id`');
    const query = database.select({id:parties.id,publicCode:parties.code,name:parties.name,phone:parties.phone,version:parties.version}).from(parties)
      .where(and(eq(parties.storeId,storeId),eq(parties.archived,false),
        sql`NOT EXISTS (SELECT 1 FROM xm_party_links own WHERE own.store_id=${storeId} AND own.party_id=${outer} AND own.role='customer' AND BINARY own.source_key=BINARY ${'customer:'+input.id})`,
        sql`NOT EXISTS (SELECT 1 FROM xm_party_links hidden WHERE hidden.store_id=${storeId} AND hidden.party_id=${outer} AND ((${checkParties.employee?1:0}=0 AND hidden.role='employee') OR (${checkParties.delivery?1:0}=0 AND hidden.role='delivery')))`,
        or(eq(parties.nameKey,name),phone?eq(parties.phone,phone):undefined)))
      .orderBy(asc(parties.id)).limit(maximum+1);
    for(const row of lock ? await query.for('update') : await query)candidates.set('party:'+row.id,{...row,id:'party:'+row.id});
  }
  if(candidates.size>maximum) throw new TRPCError({code:'PRECONDITION_FAILED',message:'توجد ملفات كثيرة متشابهة. راجع الدليل برمز الزبون قبل إنشاء ملف آخر.'});
  const sorted = [...candidates.values()].sort((a,b)=> a.id===b.id ? 0 : a.id<b.id ? -1 : 1);
  // Not a permission or an ownership key. Authorize the caller independently on BOTH operations.
  const version=createHash('sha256').update(JSON.stringify(['identity-check-v1',storeId,actor,input.id??null,input.id?'edit':input.scope??'sale',name,phone,sorted.map(p=>[p.id,p.publicCode,p.name,p.phone,...("version" in p ? [p.version] : []),...(input.id && "note" in p ? [p.note] : [])])])).digest('hex');
  return {version,items:sorted.map(({id,publicCode,name,phone})=>({id,publicCode,name,last4:customerPhoneKey(phone??'')?.slice(-4)??null}))};
}

/** A conflicting identity never becomes a write without a second, explicit decision. */
export async function requireDirectoryDecision(database: Reader,storeId:string,actor:string|undefined,input: Input & {identityReviewVersion?:string},checkParties: boolean | IdentityPartyRights = false) {
  const result=await reviewDirectoryIdentity(database,storeId,actor??'',input,true,checkParties);
  if(!result.items.length && !input.identityReviewVersion)return null;
  // Internal account-review creates have no operator acknowledgement: they may only create on no match.
  if(!actor || !result.items.length || result.version!==input.identityReviewVersion)return requireReview();
  return {identityReviewVersion:result.version, candidateIds:result.items.map(item=>item.id)};
}
