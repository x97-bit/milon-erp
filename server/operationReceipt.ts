import superjson from "superjson";
import { createHash, randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { is } from 'drizzle-orm/entity';
import { MySqlDatabase } from 'drizzle-orm/mysql2';
import { z } from 'zod';
import { operationReceipts as receipts } from '../drizzle/operationReceipts';
import type { db } from './db';
import { assertPostingTransaction, runPostingTransaction } from './v6GFinanceOwnership';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = { storeId:string; userId:string };
export const operationRequestId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9:_-]{7,127}$/);
function normalize(value:unknown):unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value==='object') return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,normalize(v)]));
  if (typeof value==='bigint'||(typeof value==='number'&&!Number.isFinite(value))) throw new TRPCError({code:'BAD_REQUEST',message:'قيمة غير صالحة للعملية'});
  return value;
}
export function operationFingerprint(input:object) {
  return createHash('sha256').update(JSON.stringify(normalize({version:1,input}))).digest('hex');
}
function scope(user:Actor,kind:string,requestId:string) {
  return and(eq(receipts.storeId,user.storeId),eq(receipts.kind,kind),eq(receipts.requestId,requestId));
}
function decodeReceipt(encoded:string) {
  try {
    const data=JSON.parse(encoded);
    if(!data || typeof data!=='object' || Array.isArray(data)) throw new Error('invalid receipt');
    if(data.cancelled===true) return {cancelled:true as const};
    if(!Object.prototype.hasOwnProperty.call(data,'value')) throw new Error('missing result');
    return {cancelled:false as const,value:receiptValue(data)};
  } catch {
    throw new TRPCError({code:'CONFLICT',message:'إيصال العملية غير صالح؛ لا تُعد الترحيل قبل مراجعة السجل.'});
  }
}
function receiptValue(data: {value: unknown; meta?: ReturnType<typeof superjson.serialize>["meta"]}) {
  return data.meta ? superjson.deserialize({ json: data.value as ReturnType<typeof superjson.serialize>["json"], meta: data.meta }) : data.value;
}
/** Call only behind the same authorization and ownership guards as the corresponding command. */
export async function readOperation(executor:Tx|typeof db,user:Actor,kind:string,requestId:string){
  const [r]=await executor.select().from(receipts).where(and(scope(user,kind,requestId),eq(receipts.actorId,user.userId))).limit(1);
  if(!r?.result || r.storeId!==user.storeId || r.actorId!==user.userId || r.kind!==kind || r.requestId!==requestId) return {state:'unknown' as const};
  const decoded=decodeReceipt(r.result);
  if(decoded.cancelled) return {state:'cancelled' as const};
  return {state:'committed' as const,result:decoded.value};
}
/** Same transaction as every business effect. Never infer identity from amount or date. Legacy callers without a key intentionally have no replay guarantee. Only JSON DTOs, not internal rows. */
export async function withOperation<T>(tx:Tx,user:Actor,kind:string,input:object & {requestId?:string},execute:()=>Promise<T>):Promise<T>{
  // Real Drizzle executors must be transactional, including legacy keyless calls.
  // Structural injected adapters stay compatible; never import/initialize db here.
  if (is(tx, MySqlDatabase)) assertPostingTransaction(tx);
  return runPostingTransaction(tx, async () => {
  if(input.requestId===undefined) return execute();
  const requestId=operationRequestId.parse(input.requestId);
  const id=randomUUID(),fingerprint=operationFingerprint(input);
  // An existing unique scope waits for the owner to commit or roll back. Never replace its payload.
  await tx.insert(receipts).values({id,storeId:user.storeId,kind,requestId,actorId:user.userId,fingerprint}).onDuplicateKeyUpdate({set:{id:sql`id`}});
  const [receipt]=await tx.select().from(receipts).where(scope(user,kind,requestId)).limit(1).for('update');
  if(!receipt || receipt.storeId!==user.storeId || receipt.kind!==kind || receipt.requestId!==requestId || receipt.actorId!==user.userId || receipt.fingerprint!==fingerprint) throw new TRPCError({code:'CONFLICT',message:'مرجع العملية مستخدم لطلب مختلف. تحقق من الإيصال السابق.'});
  if(receipt.id!==id){
    if(receipt.result===null) throw new TRPCError({code:'CONFLICT',message:'لم تتأكد نتيجة العملية بعد. راجع سجلها قبل أي إجراء.'});
    const decoded=decodeReceipt(receipt.result);
    if(decoded.cancelled) throw new TRPCError({code:'CONFLICT',message:'أُلغيت هوية العملية؛ لا يمكن ترحيلها مجدداً.'});
    return decoded.value as T;
  }
  const result=await execute();
  const {json:value,meta}=superjson.serialize(result);
  const encoded=JSON.stringify({value,meta});
  if(Buffer.byteLength(encoded)>65535) throw new TRPCError({code:'INTERNAL_SERVER_ERROR',message:'تعذر حفظ إيصال العملية'});
  const [updated]=await tx.update(receipts).set({result:encoded}).where(and(scope(user,kind,requestId),eq(receipts.id,id),isNull(receipts.result)));
  if(updated.affectedRows!==1) throw new TRPCError({code:'CONFLICT',message:'تعذر اعتماد إيصال العملية'});
  return result;
  });
}
