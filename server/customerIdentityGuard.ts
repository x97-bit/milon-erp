import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { storeCustomers as profiles } from '../drizzle/customerDirectorySchema';
import { customerNameKey, customerPhoneKey, type customerIdentityReviewSchema } from '../shared/customerDirectory';
import type { db } from './db';

type Input = z.output<typeof customerIdentityReviewSchema>;
type Reader = Pick<typeof db,'select'>;
const maximum = 50;
const requireReview = (): never => {
  throw new TRPCError({code:'PRECONDITION_FAILED',message:'IDENTITY_REVIEW_REQUIRED'});
};

// Deliberately two bounded index ranges instead of a fuzzy search or a scan of the store.
// The write path has already locked the parent store and uses current reads even under RR.
export async function reviewDirectoryIdentity(database: Reader, storeId: string, actor: string, input: Input, lock = false) {
  const name=customerNameKey(input.name), phone=customerPhoneKey(input.phone??'');
  const select = async (key: typeof profiles.nameKey | typeof profiles.phoneKey, value: string) => {
    const query=database.select({id:profiles.id,publicCode:profiles.publicCode,name:profiles.name,phone:profiles.phone})
      .from(profiles).where(and(eq(profiles.storeId,storeId),eq(key,value),input.id?ne(profiles.id,input.id):undefined))
      .orderBy(asc(profiles.id)).limit(maximum+1);
    return lock ? await query.for('update') : await query;
  };
  const byName = await select(profiles.nameKey,name);
  const byPhone = phone ? await select(profiles.phoneKey,phone) : [];
  const candidates = new Map([...byName,...byPhone].map(row=>[row.id,row]));
  if(candidates.size>maximum) throw new TRPCError({code:'PRECONDITION_FAILED',message:'توجد ملفات كثيرة متشابهة. راجع الدليل برمز الزبون قبل إنشاء ملف آخر.'});
  const sorted = [...candidates.values()].sort((a,b)=> a.id===b.id ? 0 : a.id<b.id ? -1 : 1);
  // Not a permission or an ownership key. Authorize the caller independently on BOTH operations.
  const version=createHash('sha256').update(JSON.stringify(['identity-check-v1',storeId,actor,input.id??null,input.id?'edit':input.scope??'sale',name,phone,sorted.map(p=>[p.id,p.publicCode,p.name,p.phone])])).digest('hex');
  return {version,items:sorted.map(({id,publicCode,name,phone})=>({id,publicCode,name,last4:customerPhoneKey(phone??'')?.slice(-4)??null}))};
}

/** A conflicting identity never becomes a write without a second, explicit decision. */
export async function requireDirectoryDecision(database: Reader,storeId:string,actor:string|undefined,input: Input & {identityReviewVersion?:string}) {
  const result=await reviewDirectoryIdentity(database,storeId,actor??'',input,true);
  if(!result.items.length && !input.identityReviewVersion)return null;
  // Internal account-review creates have no operator acknowledgement: they may only create on no match.
  if(!actor || !result.items.length || result.version!==input.identityReviewVersion)return requireReview();
  return {identityReviewVersion:result.version, candidateIds:result.items.map(item=>item.id)};
}
